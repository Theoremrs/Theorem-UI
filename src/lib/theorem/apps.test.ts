import { beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { TheoremError } from '@theoremharness/sdk'
import type { PageRoot } from '@theorem/automerge-editorjs'
import { fromBase64 } from '@/lib/sync/base64'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { AppDocument, createAppDocument } from './apps'
import { appMarkdown, noteMarkdown, readAppPage } from './note-canonical'
import {
  appDocumentFixture as fixture,
  savedArtifactBody,
} from '../../../test/blocks/app-documents'

beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

type AppDoc = PageRoot & {
  appState?: Record<string, Record<string, unknown>>
}

const load = (bytes: Uint8Array) => A.load<AppDoc>(bytes)

/** One App-state edit as the change bytes `pushState` accepts. */
function stateChange(
  canonical: Uint8Array,
  collection: string,
  key: string,
  value: unknown,
): Uint8Array {
  const before = load(canonical)
  const after = A.change(before, (draft) => {
    const state = draft.appState ?? (draft.appState = {})
    if (state[collection] === undefined) state[collection] = {}
    // Re-read the map: a map just assigned is a plain object until Automerge
    // hands back its proxy.
    state[collection][key] = value
  })
  const [change] = A.getChanges(before, after)
  if (!change) throw new Error('the state edit made no change')
  return change
}

const stateValue = (canonical: Uint8Array, collection: string, key: string) =>
  load(canonical).appState?.[collection]?.[key]

test('a new App is a page with its source code block and appState map', async () => {
  let body:
    | {
        body: {
          canonical: { bytesBase64: string }
          markdownProjection: string
        }
      }
    | undefined
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't', principalId: 'person' }),
    'POST /api/documents/v2/documents': async (_params, request) => {
      body = (await request.json()) as typeof body
      return {
        document: {
          documentId: 'app-new',
          title: 'New App',
          revision: { position: 1, contentDigest: 'sha256:new' },
          origin: { kind: 'user_authored' },
        },
      }
    },
  })
  try {
    const made = await createAppDocument('New App', '<p>Hello</p>')
    expect(made.documentId).toBe('app-new')
    const bytes = fromBase64(body!.body.canonical.bytesBase64)
    expect(readAppPage(bytes)).toMatchObject({
      source: '<p>Hello</p>',
      form: 'html-app',
    })
    expect(A.load<AppDoc>(bytes).appState).toEqual({})
    // The server projects the page; an empty projection asks it to.
    expect(body!.body.markdownProjection).toBe('')
  } finally {
    restore()
  }
})

test('editing an App persists the same document and survives a new view', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  await app.saveSource('<p>Editable categories</p>', original.revision)
  const reopened = await new AppDocument(
    'app-document',
    server.api,
    server.change,
  ).load()
  expect(reopened.documentId).toBe(original.documentId)
  expect(reopened.html).toBe('<p>Editable categories</p>')
  expect(reopened.revision.position).toBe(2)
  expect(server.saved().summary.documentKind).toBe('theorem.app')
  expect(server.writes[0]?.['If-Match']).toBe('1')
  await expect(
    app.saveSource('stale editor', original.revision),
  ).rejects.toThrow()
  expect(server.saved().markdownProjection).toBe(
    appMarkdown('html-app', '<p>Editable categories</p>'),
  )
})

test('App state merges into a newer source revision without replacing its HTML', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const update = stateChange(
    original.canonical,
    'categories',
    'row-1',
    'Editable',
  )
  await server.remote('<p>New design</p>')
  await app.pushState(update)
  const saved = await app.load()
  expect(noteMarkdown(saved.canonical)).toBe('<p>New design</p>')
  expect(stateValue(saved.canonical, 'categories', 'row-1')).toBe('Editable')
  expect(saved.revision.position).toBe(3)
  const count = server.writes.length
  await app.flush()
  expect(server.writes).toHaveLength(count)
})

test('a saved notebook reads as its form, and saving its state keeps what search reads', async () => {
  const notebook = {
    form: 'observable',
    title: 'Rents',
    cells: [{ id: 'rent', kind: 'js', source: 'rent = 1200' }],
  }
  const server = await fixture({
    canonical: savedArtifactBody(notebook),
    markdownProjection: '# Rents\n\n```js\nrent = 1200\n```\n',
  })
  const app = new AppDocument('app-document', server.api, server.change)
  const loaded = await app.load()
  expect(loaded.form).toBe('observable')
  expect(loaded.publication).toEqual(notebook as never)
  expect(loaded.unreadable).toBeUndefined()

  const update = stateChange(loaded.canonical, 'notebook', 'saved', {
    params: { city: 'Austin' },
  })
  await app.pushState(update)
  // The projection is the page's code block, which the server computes.
  expect(server.saved().markdownProjection).toBe(
    appMarkdown('observable', JSON.stringify(notebook)),
  )
  expect(server.saved().summary.documentKind).toBe('theorem.app')
  const reopened = await new AppDocument(
    'app-document',
    server.api,
    server.change,
  ).load()
  expect(reopened.form).toBe('observable')
  expect(reopened.publication).toEqual(notebook as never)

  // Its source is revised as a notebook, never replaced by a page.
  await expect(
    app.saveSource('<p>page</p>', reopened.revision),
  ).rejects.toThrow('observable')
})

test('a saved artifact this build cannot read says why instead of passing as a page', async () => {
  const server = await fixture({
    canonical: savedArtifactBody({ form: 'observable', title: 'Half' }),
  })
  const loaded = await new AppDocument(
    'app-document',
    server.api,
    server.change,
  ).load()
  expect(loaded.form).toBe('observable')
  expect(loaded.publication).toBeUndefined()
  expect(loaded.unreadable).toContain('observable notebook')
})

test('failed state saves report failure and retain the update for retry', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const update = stateChange(original.canonical, 'rows', 'one', 'kept')
  server.fail(true)
  await expect(app.pushState(update)).rejects.toThrow()
  expect(app.getSnapshot()?.saveError).toContain('unavailable')
  expect(server.saved().summary.revision.position).toBe(1)
  server.fail(false)
  await app.flush()
  const saved = await app.load()
  expect(saved.saveError).toBeUndefined()
  expect(stateValue(saved.canonical, 'rows', 'one')).toBe('kept')
})

test.each([
  ['foreign kind', { documentKind: 'authored' }],
  ['read-only App', { readOnly: true }],
  [
    'mismatched bytes',
    { revision: { position: 1, contentDigest: 'sha256:wrong' } },
  ],
])('App admission refuses %s', async (_name, summary) => {
  const server = await fixture()
  const original = server.api.get
  server.api.get = async (request) => {
    const snapshot = await original(request)
    return { ...snapshot, summary: { ...snapshot.summary, ...summary } }
  }
  await expect(
    new AppDocument('app-document', server.api, server.change).load(),
  ).rejects.toThrow()
  expect(server.writes).toHaveLength(0)
})

test('a source save requires both admitted position and digest', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  await expect(
    app.saveSource('wrong digest', {
      ...original.revision,
      contentDigest: 'sha256:other',
    }),
  ).rejects.toThrow()
  await expect(
    app.saveSource('wrong position', { ...original.revision, position: 2 }),
  ).rejects.toThrow()
  expect(server.writes).toHaveLength(0)
})

test('state retries revision conflicts with a bounded number of fresh reads', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const update = stateChange(original.canonical, 'rows', 'one', 'kept')
  let attempts = 0
  server.api.revise = async () => {
    attempts++
    throw new TheoremError({ statusCode: 412, message: 'Revision conflict' })
  }
  await expect(app.pushState(update)).rejects.toThrow()
  expect(attempts).toBe(3)
  expect(server.saved().summary.revision.position).toBe(1)
})

test('App saves show the public problem detail and reference instead of the SDK JSON dump', async () => {
  const store = await fixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const original = await app.load()
  store.api.revise = async () => {
    throw new TheoremError({
      statusCode: 412,
      body: {
        code: 'document_revision_conflict',
        title: 'App changed',
        detail: 'This App was updated elsewhere. Reload before saving.',
        correlationId: 'app-save-reference',
      },
    })
  }
  await app.saveSource('new source', original.revision).catch(() => {})
  expect(app.getSnapshot()?.saveError).toBe(
    'This App was updated elsewhere. Reload before saving. Reference: app-save-reference',
  )
  expect(app.getSnapshot()?.saveError).not.toContain('Status code:')
})

test('anywidget and module-view publications roundtrip and watchHead reloads on SSE document.head events', async () => {
  const widgetPub = {
    form: 'anywidget',
    title: 'Counter',
    mediaType: 'application/vnd.anywidget.afm+json',
    spec: {
      _esm: 'export default { render({ el }) { el.textContent = "ok"; } }',
      _esmDigest: `sha256:${'a'.repeat(64)}`,
      state: { count: 1 },
    },
  }
  const server = await fixture({
    canonical: savedArtifactBody(widgetPub),
    markdownProjection: '# Counter',
  })
  const listeners = new Map<string, Set<(event: MessageEvent) => void>>()
  let closed = false
  const streamState = { readyState: 1 }
  const fakeEventSource = (url: string) => {
    expect(url).toContain('/api/documents/v2/documents/app-document/events')
    return {
      get readyState() {
        return streamState.readyState
      },
      addEventListener(type: string, fn: (event: MessageEvent) => void) {
        const set = listeners.get(type) ?? new Set()
        set.add(fn)
        listeners.set(type, set)
      },
      removeEventListener(type: string, fn: (event: MessageEvent) => void) {
        listeners.get(type)?.delete(fn)
      },
      close() {
        closed = true
      },
    }
  }
  const app = new AppDocument(
    'app-document',
    server.api,
    server.change,
    fakeEventSource,
  )
  const first = await app.load()
  expect(first.form).toBe('anywidget')
  expect(first.publication).toEqual(widgetPub as never)

  const headErrors: unknown[] = []
  const unsub = app.watchHead((err) => headErrors.push(err))
  await server.remote(JSON.stringify({ ...widgetPub, title: 'Counter v2' }))
  for (const fn of listeners.get('document.head') ?? []) {
    fn({
      data: JSON.stringify({
        schema: 'theorem-document-head/1',
        documentId: 'app-document',
        revision: {
          position: server.saved().summary.revision.position,
          contentDigest: server.saved().summary.revision.contentDigest,
        },
        retired: false,
        operation: 'revise',
      }),
    } as MessageEvent)
  }
  await new Promise((r) => setTimeout(r, 20))
  expect(app.getSnapshot()?.revision.position).toBe(2)

  // Fatal SSE stream closure (readyState === 2, e.g. HTTP 403 revocation) reloads and surfaces error.
  server.api.get = async () => {
    throw new TheoremError({ statusCode: 403, body: { code: 'tenant_scope' } })
  }
  streamState.readyState = 2
  for (const fn of listeners.get('error') ?? []) {
    fn({} as MessageEvent)
  }
  await new Promise((r) => setTimeout(r, 20))
  expect(headErrors).toHaveLength(1)

  unsub()
  expect(closed).toBe(true)
})

test('an old App cannot publish its source under the next account', async () => {
  const { bootstrap } = await import('./client')
  let principalId = 'first'
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't', principalId }),
  })
  try {
    await bootstrap()
    const server = await fixture()
    const first = new AppDocument('app-document', server.api, server.change)
    const original = await first.load()
    await bootstrap(true)
    expect(first.forCurrentAccount()).toBe(first)
    principalId = 'next'
    await bootstrap(true)
    expect(first.getSnapshot()).toBeNull()
    const next = first.forCurrentAccount()
    expect(next.getSnapshot()).toBeNull()
    await expect(first.saveSource('<p>Private</p>', original.revision)).rejects.toThrow(/account changed/)
    const current = await next.load()
    expect(current.html).toBe(original.html)
    await next.saveSource('<p>Next</p>', current.revision)
    expect(next.getSnapshot()?.html).toBe('<p>Next</p>')
  } finally {
    restore()
  }
})
