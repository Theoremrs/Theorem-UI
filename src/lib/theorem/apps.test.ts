import { expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { TheoremError } from '@theoremharness/sdk'
import { AppDocument } from './apps'
import { noteMarkdown } from './note-canonical'
import {
  appDocumentFixture as fixture,
  savedArtifactBody,
} from '../../../test/blocks/app-documents'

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
  expect(server.saved().markdownProjection).toBe('<p>Editable categories</p>')
})

test('App state merges into a newer source revision without replacing its HTML', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const local = LoroDoc.fromSnapshot(original.canonical)
  const before = local.oplogVersion()
  local.getMap('app-state:categories').set('row-1', 'Editable')
  local.commit()
  const update = local.export({ mode: 'update', from: before })
  await server.remote('<p>New design</p>')
  await app.pushState(update)
  const saved = await app.load()
  expect(noteMarkdown(saved.canonical)).toBe('<p>New design</p>')
  expect(
    LoroDoc.fromSnapshot(saved.canonical)
      .getMap('app-state:categories')
      .get('row-1'),
  ).toBe('Editable')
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

  const local = LoroDoc.fromSnapshot(loaded.canonical)
  const before = local.oplogVersion()
  local.getMap('app-state:notebook').set('saved', { params: { city: 'Austin' } })
  local.commit()
  await app.pushState(local.export({ mode: 'update', from: before }))
  // The projection is the writer's reading of the notebook, not its JSON.
  expect(server.saved().markdownProjection).toBe('# Rents\n\n```js\nrent = 1200\n```\n')
  expect(server.saved().summary.documentKind).toBe('theorem.app')
  const reopened = await new AppDocument('app-document', server.api, server.change).load()
  expect(reopened.form).toBe('observable')
  expect(reopened.publication).toEqual(notebook as never)

  // Its source is revised as a notebook, never replaced by a page.
  await expect(app.saveSource('<p>page</p>', reopened.revision)).rejects.toThrow('observable')
})

test('a saved artifact this build cannot read says why instead of passing as a page', async () => {
  const doc = LoroDoc.fromSnapshot(savedArtifactBody({ form: 'observable', title: 'Half' }))
  const server = await fixture({ canonical: doc.export({ mode: 'snapshot' }) })
  const loaded = await new AppDocument('app-document', server.api, server.change).load()
  expect(loaded.form).toBe('observable')
  expect(loaded.publication).toBeUndefined()
  expect(loaded.unreadable).toContain('observable notebook')
})

test('failed state saves report failure and retain the update for retry', async () => {
  const server = await fixture()
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const local = LoroDoc.fromSnapshot(original.canonical)
  const before = local.oplogVersion()
  local.getMap('app-state:rows').set('one', 'kept')
  local.commit()
  server.fail(true)
  await expect(
    app.pushState(local.export({ mode: 'update', from: before })),
  ).rejects.toThrow()
  expect(app.getSnapshot()?.saveError).toContain('unavailable')
  expect(server.saved().summary.revision.position).toBe(1)
  server.fail(false)
  await app.flush()
  const saved = await app.load()
  expect(saved.saveError).toBeUndefined()
  expect(
    LoroDoc.fromSnapshot(saved.canonical).getMap('app-state:rows').get('one'),
  ).toBe('kept')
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
  const local = LoroDoc.fromSnapshot(original.canonical)
  const before = local.oplogVersion()
  local.getMap('app-state:rows').set('one', 'kept')
  local.commit()
  let attempts = 0
  server.api.revise = async () => {
    attempts++
    throw new TheoremError({ statusCode: 412, message: 'Revision conflict' })
  }
  await expect(
    app.pushState(local.export({ mode: 'update', from: before })),
  ).rejects.toThrow()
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

test('saveSource preserves original Idempotency-Key and canonical digest across uncertain retries even with a 1-arg change wrapper', async () => {
  const server = await fixture()
  const sent: Array<{ headerKey: string; bodyKey: string; digest: string }> = []
  const originalRevise = server.api.revise
  let failOnce = true
  server.api.revise = async (request) => {
    sent.push({
      headerKey: request['Idempotency-Key'],
      bodyKey: request.idempotencyKey,
      digest: request.body.canonical.digest,
    })
    if (failOnce) {
      failOnce = false
      throw new Error('connection reset')
    }
    return originalRevise(request)
  }
  // 1-arg change wrapper (like nativeChange) that ignores MutateOptions and mints a fresh UUID.
  const oneArgChange = async <T>(
    run: (headers: { 'X-CSRF-Token': string; 'Idempotency-Key': string }) => Promise<T>,
  ): Promise<T> =>
    run({ 'X-CSRF-Token': 'test-csrf', 'Idempotency-Key': crypto.randomUUID() })

  const app = new AppDocument('app-document', server.api, oneArgChange)
  const original = await app.load()
  await expect(
    app.saveSource('<p>Saved once</p>', original.revision),
  ).rejects.toThrow('connection reset')
  const receipt = await app.saveSource('<p>Saved once</p>', original.revision)
  expect(receipt.document.revision.position).toBe(2)
  expect(sent).toHaveLength(2)
  expect(sent[0]?.headerKey).toBe(sent[0]?.bodyKey)
  expect(sent[1]).toEqual(sent[0])
})

test('state flush preserves original Idempotency-Key across uncertain failure and does not retry 409 idempotency_conflict', async () => {
  const server = await fixture()
  const sent: Array<{ key: string; digest: string }> = []
  const originalRevise = server.api.revise
  let failOnce = true
  server.api.revise = async (request) => {
    sent.push({
      key: request['Idempotency-Key'],
      digest: request.body.canonical.digest,
    })
    if (failOnce) {
      failOnce = false
      throw new Error('connection reset')
    }
    return originalRevise(request)
  }
  const app = new AppDocument('app-document', server.api, server.change)
  const original = await app.load()
  const local = LoroDoc.fromSnapshot(original.canonical)
  const before = local.oplogVersion()
  local.getMap('app-state:rows').set('k', 'v')
  local.commit()
  await expect(
    app.pushState(local.export({ mode: 'update', from: before })),
  ).rejects.toThrow('connection reset')
  await app.flush()
  expect(sent).toHaveLength(2)
  expect(sent[1]).toEqual(sent[0])

  // 409 idempotency_conflict must NOT trigger the revision-conflict retry loop.
  let attempts = 0
  server.api.revise = async () => {
    attempts += 1
    throw new TheoremError({
      statusCode: 409,
      body: {
        schema: 'theorem-document/2',
        code: 'idempotency_conflict',
        status: 409,
        title: 'Idempotency conflict',
        detail: 'the idempotency key is already bound to another operation',
        correlationId: 'corr-1',
      },
    })
  }
  const second = LoroDoc.fromSnapshot((await app.load()).canonical)
  const beforeSecond = second.oplogVersion()
  second.getMap('app-state:rows').set('k2', 'v2')
  second.commit()
  await expect(
    app.pushState(second.export({ mode: 'update', from: beforeSecond })),
  ).rejects.toThrow()
  expect(attempts).toBe(1)
})
