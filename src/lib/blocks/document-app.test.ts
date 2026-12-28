import { expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { AppDocument } from '../theorem/apps'
import {
  checkedAppHost,
  documentAppHost,
  documentAppState,
  pinnedAppHost,
  pinnedAppState,
} from './document-app'
import { serveBridge } from './bridge'
import { appStateCodec } from './state-codec'
import { fromBase64 } from './state'
import { call, rpcOver } from './sandbox/protocol'
import type { PageMethods } from './sandbox/protocol'

test('a sandbox state edit persists through the document owner and a fresh replica', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const replica = documentAppState(app)
  await replica.ready
  const host = documentAppHost(app, snapshot, replica.state)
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
    // The state is in the App's own Automerge page bytes, not a side store.
    const saved = store.saved()
    if (saved.canonical.placement !== 'inline')
      throw new Error('the App fixture must be inline')
    const page = A.load<Record<string, unknown>>(
      fromBase64(saved.canonical.bytesBase64),
    )
    expect(appStateCodec.read(page, 'rows')).toEqual({
      firefox: { privacy: 'Edited' },
    })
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
  const host = pinnedAppHost('<p>Pinned</p>', 'app-document', pinned.state)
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

test('an App being checked is refused every computation, recording and write', async () => {
  const state = pinnedAppState(null)
  await state.ready
  const db = { call: async () => null, subscribe: () => () => {} }
  const host = checkedAppHost('<p>Draft</p>', state.state, db)
  // What the check lends is named; anything more an opened App is given stays out.
  expect(Object.keys(host).sort()).toEqual([
    'client',
    'compute',
    'db',
    'recording',
    'run',
    'state',
  ])
  const channel = new MessageChannel()
  const stop = serveBridge(rpcOver(channel.port1), host)
  const frame = rpcOver(channel.port2)
  const said = (asked: Promise<unknown>) =>
    asked.then(
      () => 'answered',
      (error: Error) => error.message,
    )
  try {
    for (const action of ['run', 'submit', 'status'])
      expect(
        await said(
          call<PageMethods, 'compute.call'>(frame, 'compute.call', {
            request: { action },
          }),
        ),
      ).toContain('being checked')
    expect(
      await said(
        call<PageMethods, 'compute.output'>(frame, 'compute.output', {
          job: 'job',
          name: 'out',
        }),
      ),
    ).toContain('being checked')
    expect(
      await said(
        call<PageMethods, 'trace.recording'>(frame, 'trace.recording', {
          recordingId: 'run',
          frames: [],
        }),
      ),
    ).toContain('being checked')
    expect(
      await said(
        call<PageMethods, 'files.write'>(frame, 'files.write', {
          path: 'index.html',
          text: '<p>Replaced</p>',
        }),
      ),
    ).toContain('saved revision')
  } finally {
    stop()
    state.dispose()
    channel.port1.close()
    channel.port2.close()
  }
})
