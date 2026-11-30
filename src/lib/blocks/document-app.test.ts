import { expect, test } from 'bun:test'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { AppDocument } from '../theorem/apps'
import type { AppDocuments } from '../theorem/apps'
import {
  AppStateRefused,
  documentAppHost,
  documentAppState,
  pinnedAppHost,
  pinnedAppState,
} from './document-app'
import { serveBridge } from './bridge'
import { call, rpcOver } from './sandbox/protocol'
import type { PageMethods } from './sandbox/protocol'

test('a sandbox state edit persists through the document owner and a fresh replica', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const replica = documentAppState(app)
  await replica.ready
  const host = documentAppHost(
    app,
    snapshot,
    replica.state,
  )
  const channel = new MessageChannel()
  const stop = serveBridge(rpcOver(channel.port1), host)
  const frame = rpcOver(channel.port2)
  try {
    await call<PageMethods, 'state.set'>(frame, 'state.set', {
      name: 'rows',
      key: 'firefox',
      value: { privacy: 'Edited' },
    })
    expect(store.saved().summary.revision.position).toBe(2)
    const reopened = documentAppState(
      new AppDocument('app-document', store.api, store.change),
    )
    try {
      await reopened.ready
      expect(reopened.state.snapshot('rows')).toEqual({
        firefox: { privacy: 'Edited' },
      })
    } finally {
      reopened.dispose()
    }
    const outside = await host.client.read('other-document.html').then(
      () => false,
      () => true,
    )
    expect(outside).toBe(true)
    expect(
      new TextDecoder().decode((await host.client.read('index.html')).bytes),
    ).toBe('<p>Original</p>')
  } finally {
    stop()
    replica.dispose()
    channel.port1.close()
    channel.port2.close()
  }
})

test('a pinned revision reads its saved state, keeps edits in the frame and refuses writes', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const saved = documentAppState(app)
  await saved.ready
  await saved.state.set('rows', 'firefox', { privacy: 'Saved' })
  saved.dispose()
  const before = store.saved().summary.revision.position

  const seed = (await app.load()).canonical
  const pinned = pinnedAppState(seed)
  await pinned.ready
  const host = pinnedAppHost(
    '<p>Pinned</p>',
    'app-document',
    pinned.state,
  )
  const channel = new MessageChannel()
  const stop = serveBridge(rpcOver(channel.port1), host)
  const frame = rpcOver(channel.port2)
  try {
    expect(pinned.state.snapshot('rows')).toEqual({
      firefox: { privacy: 'Saved' },
    })
    await call<PageMethods, 'state.set'>(frame, 'state.set', {
      name: 'rows',
      key: 'firefox',
      value: { privacy: 'Tried' },
    })
    expect(pinned.state.snapshot('rows')).toEqual({
      firefox: { privacy: 'Tried' },
    })
    expect(store.saved().summary.revision.position).toBe(before)
    const write = await call<PageMethods, 'files.write'>(frame, 'files.write', {
      path: 'index.html',
      text: '<p>Replaced</p>',
    }).then(
      () => 'written',
      (error: Error) => error.message,
    )
    expect(write).toContain('saved revision')
    expect(
      new TextDecoder().decode((await host.client.read('index.html')).bytes),
    ).toBe('<p>Pinned</p>')
  } finally {
    stop()
    pinned.dispose()
    channel.port1.close()
    channel.port2.close()
  }
})

// ── State writes are fenced by the page the frame renders (IMP-COR-017) ──────

/** One host over a fixture's App document, and the replica a view of it holds. */
async function sandboxOver(
  store: Awaited<ReturnType<typeof appDocumentFixture>>,
  api: AppDocuments = store.api,
) {
  const app = new AppDocument('app-document', api, store.change)
  const snapshot = await app.load()
  const replica = documentAppState(app)
  await replica.ready
  return { app, snapshot, replica, host: documentAppHost(app, snapshot, replica.state) }
}

const refusalOf = (attempt: Promise<void> | void) =>
  Promise.resolve(attempt).then(
    () => undefined,
    (error: unknown) => error,
  )

test('a state write from a frame whose page changed is refused and the newer revision stands', async () => {
  const store = await appDocumentFixture()
  const { app, replica, host } = await sandboxOver(store)
  const channel = new MessageChannel()
  const stop = serveBridge(rpcOver(channel.port1), host)
  const frame = rpcOver(channel.port2)
  try {
    // Controls: the frame's own saves move the head, and so does another view's
    // state write; neither changes the page, so neither refuses the next write.
    await host.state.set('rows', 'firefox', { privacy: 'Edited' })
    await replica.state.set('rows', 'safari', { privacy: 'Other view' })
    await host.state.set('rows', 'chrome', { privacy: 'Second' })
    expect(store.saved().summary.revision.position).toBe(4)

    // A person changes the page the frame was built from.
    await store.remote('<p>Person</p>')
    const before = replica.state.snapshot('rows')
    const writes = store.writes.length
    const head = store.saved().summary.revision

    const refused = await refusalOf(
      host.state.set('rows', 'firefox', { privacy: 'Stale frame' }),
    )
    expect(refused).toBeInstanceOf(AppStateRefused)
    const { read, now } = refused as AppStateRefused
    expect(read.anchor).toEqual({ kind: 'region', id: 'source' })
    expect(now.anchor).toEqual({ kind: 'region', id: 'source' })
    expect(read.contentDigest).not.toBe(now.contentDigest)
    expect(Number(now.revision)).toBe(Number(head.position))
    expect(Number(read.revision)).toBe(1)

    const deleted = await refusalOf(host.state.delete('rows', 'firefox'))
    expect(deleted).toBeInstanceOf(AppStateRefused)

    // The sandbox hears why, through the bridge, in words.
    const message = await call<PageMethods, 'state.set'>(frame, 'state.set', {
      name: 'rows',
      key: 'firefox',
      value: { privacy: 'Stale frame' },
    }).then(
      () => 'written',
      (error: Error) => error.message,
    )
    expect(message).toContain('changed since the page in this view loaded')

    // Nothing was applied over the newer revision, saved or in the replica.
    expect(store.writes).toHaveLength(writes)
    expect(store.saved().summary.revision).toEqual(head)
    expect(store.saved().markdownProjection).toBe('<p>Person</p>')
    expect(replica.state.snapshot('rows')).toEqual(before)
    expect(host.state.snapshot('rows')).toEqual(before)
    expect(app.hasPendingState()).toBe(false)

    // Control: a frame built from the page as it is now saves the same write.
    const current = documentAppHost(app, await app.load(), replica.state)
    await current.state.set('rows', 'firefox', { privacy: 'Current frame' })
    expect(store.saved().summary.revision.position).toBe(Number(head.position) + 1)
    expect(replica.state.snapshot('rows')).toEqual({
      ...before,
      firefox: { privacy: 'Current frame' },
    })
    expect(store.saved().markdownProjection).toBe('<p>Person</p>')
  } finally {
    stop()
    replica.dispose()
    channel.port1.close()
    channel.port2.close()
  }
})

test('a page changed and changed back is the page the frame read, so its state writes stand', async () => {
  const store = await appDocumentFixture()
  const { replica, host } = await sandboxOver(store)
  try {
    await store.remote('<p>Person</p>')
    expect(await refusalOf(host.state.set('rows', 'a', 1))).toBeInstanceOf(AppStateRefused)
    await store.remote('<p>Original</p>')
    await host.state.set('rows', 'a', 1)
    expect(replica.state.snapshot('rows')).toEqual({ a: 1 })
    expect(store.saved().markdownProjection).toBe('<p>Original</p>')
  } finally {
    replica.dispose()
  }
})

test('an owner head that cannot be read is thrown, never read as the page unchanged', async () => {
  const store = await appDocumentFixture()
  let offline = false
  const api: AppDocuments = {
    ...store.api,
    get: async (request) => {
      if (offline) throw new Error('The Documents owner is unreachable')
      return store.api.get(request)
    },
  }
  const { replica, host } = await sandboxOver(store, api)
  try {
    const writes = store.writes.length
    offline = true
    const failure = await refusalOf(host.state.set('rows', 'a', 1))
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(AppStateRefused)
    expect((failure as Error).message).toContain('unreachable')
    expect(store.writes).toHaveLength(writes)
    expect(replica.state.snapshot('rows')).toEqual({})
    // Control: once the owner answers, the same write is saved.
    offline = false
    await host.state.set('rows', 'a', 1)
    expect(store.writes).toHaveLength(writes + 1)
    expect(replica.state.snapshot('rows')).toEqual({ a: 1 })
  } finally {
    replica.dispose()
  }
})
