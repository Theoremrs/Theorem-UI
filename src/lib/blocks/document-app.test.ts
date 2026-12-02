import { expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { AppDocument } from '../theorem/apps'
import type { AppDocuments } from '../theorem/apps'
import type { Theorem, mutate } from '../theorem/client'
import { contentDigest, encodeNote, reviseNote } from '../theorem/note-canonical'
import {
  AppEditRefused,
  AppStateRefused,
  appDocumentOwner,
  appRevision,
  documentAppHost,
  documentAppState,
  editAppSource,
  pinnedAppHost,
  pinnedAppState,
} from './document-app'
import type { EditAndSelectionReceipt } from './artifact-runtime/context'
import {
  OwnerConflict,
  OwnerRefusal,
  stage,
  stageEffects,
} from './artifact-runtime/edit-fence'
import { serveBridge } from './bridge'
import { call, rpcOver } from './sandbox/protocol'
import type { PageMethods } from './sandbox/protocol'
import { fromBase64, toBase64 } from './state'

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

// ── RC-11 / Defect C2: uncertain document saves and original mutation identity ──

/**
 * Realistic native Documents API fixture matching theorem_documents.rs +
 * theorem-doc-store/src/product.rs (PUT /api/documents/v2/documents/:document_id).
 */
async function nativeDocumentsFixture(initialHtml = '<p>Original</p>') {
  const canonical = encodeNote(initialHtml)
  const digest = await contentDigest(canonical)
  const documentId = 'app-document'
  let saved: Theorem.DocumentSnapshot = {
    schema: 'theorem-document/2',
    summary: {
      schema: 'theorem-document/2',
      documentId,
      documentKind: 'theorem.app',
      title: 'Comparison',
      revision: { position: 1, contentDigest: digest },
      readOnly: false,
      createdPosition: 1,
      updatedPosition: 1,
      actors: [],
      collectionIds: [],
      origin: {
        kind: 'user_authored',
        actorId: 'builder',
        originSurface: 'conversation',
      },
      projectionDigest: await contentDigest(new TextEncoder().encode(initialHtml)),
    },
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest,
    },
    markdownProjection: initialHtml,
  }

  const history: Array<{
    revision: Theorem.DocumentRevision
    html: string
    idempotencyKey?: string
  }> = [{ revision: structuredClone(saved.summary.revision), html: initialHtml }]
  const idempotency = new Map<
    string,
    {
      fingerprint: string
      expectedRevision: Theorem.DocumentRevision
      receipt: Theorem.DocumentCommitReceipt
    }
  >()
  const requests: Array<Theorem.ReviseDocumentRequest> = []

  let nextPostCommitError: (() => Error) | undefined
  let nextPreCommitError: (() => Promise<Error> | Error) | undefined
  let forbidden = false

  const problem = (
    statusCode: number,
    code: string,
    title: string,
    detail: string,
    currentRevision?: Theorem.DocumentRevision,
  ) =>
    new TheoremError({
      statusCode,
      body: {
        schema: 'theorem-document/2',
        code,
        status: statusCode,
        title,
        detail,
        correlationId: 'doc-test-corr',
        ...(currentRevision ? { currentRevision } : {}),
      },
    })

  const writeFingerprint = async (request: Theorem.ReviseDocumentRequest) =>
    JSON.stringify({
      operation: 'revise',
      documentId: request.documentId,
      title: request.body.title,
      documentKind: request.body.documentKind,
      canonicalDigest: request.body.canonical.digest,
      markdownDigest: await contentDigest(
        new TextEncoder().encode(request.body.markdownProjection),
      ),
      collectionIds: request.body.collectionIds ?? [],
    })

  const api: AppDocuments = {
    async get() {
      return structuredClone(saved)
    },
    async snapshot() {
      return structuredClone(saved)
    },
    async revise(request) {
      requests.push(structuredClone(request))
      if (nextPreCommitError) {
        const makeError = nextPreCommitError
        nextPreCommitError = undefined
        throw await makeError()
      }
      if (String(request['If-Match']) !== String(request.expectedRevision.position)) {
        throw problem(
          412,
          'revision_conflict',
          'Revision precondition mismatch',
          'If-Match and expectedRevision.position must agree',
        )
      }
      if (forbidden) {
        throw problem(
          403,
          'tenant_scope',
          'Document mutation authority refused',
          'Document write scope is required',
        )
      }
      const headerKey = request['Idempotency-Key'].trim()
      if (!headerKey || headerKey !== request.idempotencyKey.trim()) {
        throw problem(
          409,
          'idempotency_conflict',
          'Idempotency key mismatch',
          'Idempotency-Key and request idempotencyKey must agree',
        )
      }
      const fingerprint = await writeFingerprint(request)
      const prior = idempotency.get(headerKey)
      if (prior) {
        if (prior.fingerprint !== fingerprint) {
          throw problem(
            409,
            'idempotency_conflict',
            'Idempotency conflict',
            'the idempotency key is already bound to another operation',
          )
        }
        if (
          String(prior.expectedRevision.position) !==
            String(request.expectedRevision.position) ||
          prior.expectedRevision.contentDigest !==
            request.expectedRevision.contentDigest
        ) {
          throw problem(
            409,
            'idempotency_conflict',
            'Idempotency conflict',
            'the revision key is already bound to another expected document revision',
          )
        }
        return structuredClone(prior.receipt)
      }
      if (
        String(saved.summary.revision.position) !==
          String(request.expectedRevision.position) ||
        saved.summary.revision.contentDigest !==
          request.expectedRevision.contentDigest
      ) {
        throw problem(
          409,
          'revision_conflict',
          'Document revision conflict',
          'the document changed after the supplied revision',
          structuredClone(saved.summary.revision),
        )
      }

      const previousRevision = structuredClone(saved.summary.revision)
      const nextPosition = Number(previousRevision.position) + 1
      saved = {
        ...saved,
        canonical: structuredClone(request.body.canonical),
        markdownProjection: request.body.markdownProjection,
        summary: {
          ...saved.summary,
          title: request.body.title,
          documentKind: request.body.documentKind,
          revision: {
            position: nextPosition,
            contentDigest: request.body.canonical.digest,
          },
          updatedPosition: nextPosition,
          projectionDigest: await contentDigest(
            new TextEncoder().encode(request.body.markdownProjection),
          ),
        },
      }
      history.push({
        revision: structuredClone(saved.summary.revision),
        html: request.body.markdownProjection,
        idempotencyKey: headerKey,
      })
      const receipt: Theorem.DocumentCommitReceipt = {
        schema: 'theorem-document/2',
        idempotencyKey: headerKey,
        document: structuredClone(saved.summary),
        previousRevision,
        memoryProjection: {
          memoryDocId: 'projection',
          derivationRef: 'document',
          contentAddress: 'content',
          projectionDigest: saved.summary.projectionDigest,
        },
      }
      idempotency.set(headerKey, {
        fingerprint,
        expectedRevision: structuredClone(request.expectedRevision),
        receipt: structuredClone(receipt),
      })
      if (nextPostCommitError) {
        const makeError = nextPostCommitError
        nextPostCommitError = undefined
        throw makeError()
      }
      return receipt
    },
  }

  const change: typeof mutate = async (run, options) =>
    run({
      'X-CSRF-Token': 'test-csrf',
      'Idempotency-Key': options?.idempotencyKey ?? crypto.randomUUID(),
    })

  return {
    api,
    change,
    requests,
    history,
    saved: () => saved,
    failAfterCommit: (factory: () => Error) => {
      nextPostCommitError = factory
    },
    failBeforeCommit: (factory: () => Promise<Error> | Error) => {
      nextPreCommitError = factory
    },
    setForbidden: (value: boolean) => {
      forbidden = value
    },
    async remote(html: string) {
      if (saved.canonical.placement !== 'inline')
        throw new Error('fixture must be inline')
      const bytes = reviseNote(fromBase64(saved.canonical.bytesBase64), html)
      const nextDigest = await contentDigest(bytes)
      const nextPosition = Number(saved.summary.revision.position) + 1
      saved = {
        ...saved,
        markdownProjection: html,
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(bytes),
          digest: nextDigest,
          size: bytes.length,
        },
        summary: {
          ...saved.summary,
          revision: {
            position: nextPosition,
            contentDigest: nextDigest,
          },
          updatedPosition: nextPosition,
          projectionDigest: await contentDigest(new TextEncoder().encode(html)),
        },
      }
      history.push({
        revision: structuredClone(saved.summary.revision),
        html,
      })
    },
  }
}

async function nativeHostOver(
  store: Awaited<ReturnType<typeof nativeDocumentsFixture>>,
  edits: { idempotencyKey?: string | (() => string) } = {},
) {
  const app = new AppDocument('app-document', store.api, store.change)
  const snapshot = await app.load()
  const replica = documentAppState(app)
  await replica.ready
  const receipts: Array<EditAndSelectionReceipt> = []
  const host = documentAppHost(app, snapshot, replica.state, undefined, {
    onReceipt: (receipt) => receipts.push(receipt),
    ...edits,
  })
  return { app, snapshot, replica, host, receipts }
}

const PERSON = { id: 'person', origin: 'editor' } as const

test('RC-11 case 1: commit then lose reply (connection reset & 502) stays unknown and resolves via original key without OwnerConflict', async () => {
  for (const [label, makeFault] of [
    ['connection reset', () => new Error('connection reset')],
    [
      '502 Bad Gateway',
      () =>
        new TheoremError({
          statusCode: 502,
          body: '<html>502 Bad Gateway</html>',
        }),
    ],
  ] as const) {
    const store = await nativeDocumentsFixture('<p>Original</p>')
    const { replica, host, receipts } = await nativeHostOver(store)
    const channel = new MessageChannel()
    const stop = serveBridge(rpcOver(channel.port1), host)
    const frame = rpcOver(channel.port2)
    try {
      store.failAfterCommit(makeFault)
      const failure = await call<PageMethods, 'files.write'>(
        frame,
        'files.write',
        { path: 'index.html', text: `<p>Committed before ${label}</p>` },
      ).then(
        () => undefined,
        (error: unknown) => error,
      )
      // The write committed on the owner before the reply was lost.
      expect(store.saved().summary.revision.position).toBe(2)
      expect(store.saved().markdownProjection).toBe(
        `<p>Committed before ${label}</p>`,
      )
      // The outcome stays uncertain: NEVER converted into OwnerConflict / rejected receipt.
      expect(failure).toBeInstanceOf(Error)
      expect(failure).not.toBeInstanceOf(AppEditRefused)
      expect(receipts).toEqual([])

      // Retrying the exact unresolved save replays the EXACT original key & body and resolves applied.
      await call<PageMethods, 'files.write'>(frame, 'files.write', {
        path: 'index.html',
        text: `<p>Committed before ${label}</p>`,
      })
      expect(store.requests).toHaveLength(2)
      expect(store.requests[1]?.['Idempotency-Key']).toBe(
        store.requests[0]?.['Idempotency-Key'],
      )
      expect(store.requests[1]?.body.canonical.digest).toBe(
        store.requests[0]?.body.canonical.digest,
      )
      expect(store.history).toHaveLength(2)
      expect(receipts).toHaveLength(1)
      expect(receipts[0]?.disposition).toEqual({ kind: 'applied' })
      expect(receipts[0]?.expectedRevision.revision).toBe(1)
      expect(receipts[0]?.resultingRevision?.revision).toBe(2)
    } finally {
      stop()
      replica.dispose()
      channel.port1.close()
      channel.port2.close()
    }
  }
})

test('RC-11 case 2: concurrent third-party write advancing head while our reply is lost stays unknown until resolved by original key', async () => {
  // Variant A: our write did NOT commit; a third party advanced head before our transport failed.
  const storeA = await nativeDocumentsFixture('<p>Original</p>')
  const hostA = await nativeHostOver(storeA)
  try {
    storeA.failBeforeCommit(async () => {
      await storeA.remote('<p>Third party</p>')
      return new Error('connection reset')
    })
    const uncertain = await hostA.host.client
      .write('index.html', '<p>Agent</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(storeA.saved().summary.revision.position).toBe(2)
    expect(uncertain).toBeInstanceOf(Error)
    expect(uncertain).not.toBeInstanceOf(AppEditRefused)
    expect((uncertain as Error).message).toContain('connection reset')
    expect(hostA.receipts).toEqual([])

    // Resolving via the original key gets an explicit 409 revision_conflict from the owner.
    const resolved = await hostA.host.client
      .write('index.html', '<p>Agent</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(storeA.requests).toHaveLength(2)
    expect(storeA.requests[1]?.['Idempotency-Key']).toBe(
      storeA.requests[0]?.['Idempotency-Key'],
    )
    expect(resolved).toBeInstanceOf(AppEditRefused)
    const { receipt } = resolved as AppEditRefused
    expect(receipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'read_set_changed' },
    })
    expect(receipt.headRevision.revision).toBe(2)
    expect(storeA.saved().markdownProjection).toBe('<p>Third party</p>')
  } finally {
    hostA.replica.dispose()
  }

  // Variant B: our write DID commit rev 2 before connection reset, THEN a third party committed rev 3.
  const storeB = await nativeDocumentsFixture('<p>Original</p>')
  const hostB = await nativeHostOver(storeB)
  try {
    storeB.failAfterCommit(() => new Error('connection reset'))
    const uncertain = await hostB.host.client
      .write('index.html', '<p>Agent</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(uncertain).toBeInstanceOf(Error)
    expect(uncertain).not.toBeInstanceOf(AppEditRefused)
    expect(hostB.receipts).toEqual([])

    // A third party writes rev 3 on top of our rev 2 before we retry.
    await storeB.remote('<p>Third party after us</p>')
    await hostB.app.load()
    expect(storeB.saved().summary.revision.position).toBe(3)

    // Resolving via the original key returns OUR committed rev 2 without overwriting rev 3 or adding rev 4.
    await hostB.host.client.write('index.html', '<p>Agent</p>')
    expect(storeB.requests).toHaveLength(2)
    expect(storeB.requests[1]?.['Idempotency-Key']).toBe(
      storeB.requests[0]?.['Idempotency-Key'],
    )
    expect(storeB.history).toHaveLength(3)
    expect(storeB.saved().summary.revision.position).toBe(3)
    expect(storeB.saved().markdownProjection).toBe('<p>Third party after us</p>')
    expect(hostB.app.getSnapshot()?.revision.position).toBe(3)
    expect(hostB.receipts).toHaveLength(1)
    expect(hostB.receipts[0]?.disposition).toEqual({ kind: 'applied' })
    expect(hostB.receipts[0]?.resultingRevision?.revision).toBe(2)
  } finally {
    hostB.replica.dispose()
  }
})

test('RC-11 case 3: matching-content ambiguity stays unknown until resolved by original key and never infers commit from content equality', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { app, snapshot, replica, host, receipts } = await nativeHostOver(store)
  try {
    // Our write never commits; a third party independently writes identical HTML.
    store.failBeforeCommit(async () => {
      await store.remote('<p>Identical page</p>')
      return new Error('connection reset')
    })
    const uncertain = await host.client
      .write('index.html', '<p>Identical page</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(store.saved().summary.revision.position).toBe(2)
    expect(store.saved().markdownProjection).toBe('<p>Identical page</p>')
    // Never inferred as applied or rejected from head content equality!
    expect(uncertain).toBeInstanceOf(Error)
    expect(uncertain).not.toBeInstanceOf(AppEditRefused)
    expect(receipts).toEqual([])

    // Resolving with the original key proves to the owner our key never committed -> refused, not applied.
    const refused = await host.client
      .write('index.html', '<p>Identical page</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(store.requests).toHaveLength(2)
    expect(store.requests[1]?.['Idempotency-Key']).toBe(
      store.requests[0]?.['Idempotency-Key'],
    )
    expect(refused).toBeInstanceOf(AppEditRefused)
    expect((refused as AppEditRefused).receipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'read_set_changed' },
    })

    // Same under strict editAppSource (reconcile: 'none') with explicit key.
    const strict = await editAppSource(app, snapshot, '<p>Identical page</p>', {
      actor: PERSON,
      idempotencyKey: 'strict-matching-content-key',
    })
    expect(strict.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'revision_conflict' },
    })
    expect(store.history).toHaveLength(2)
  } finally {
    replica.dispose()
  }
})

test('RC-11 case 4: explicit stale revision refusal (409 revision_conflict) maps to OwnerConflict and rejected receipt cleanly', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { app, snapshot, replica, host, receipts } = await nativeHostOver(store)
  try {
    await store.remote('<p>Person</p>')

    // Direct owner contract: explicit 409 revision_conflict -> OwnerConflict carrying current head.
    const owner = appDocumentOwner(app, snapshot)
    const conflict = await owner
      .commit(
        { html: '<p>Stale</p>' },
        appRevision('app-document', snapshot.revision),
        PERSON,
      )
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(conflict).toBeInstanceOf(OwnerConflict)
    expect((conflict as OwnerConflict).current?.revision).toBe(2)

    // Strict editAppSource -> rejected revision_conflict receipt.
    const strictReceipt = await editAppSource(app, snapshot, '<p>Stale</p>', {
      actor: PERSON,
    })
    expect(strictReceipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'revision_conflict' },
    })
    expect(strictReceipt.headRevision.revision).toBe(2)

    // Host files.write (reconcile: read_set_untouched) -> rejected read_set_changed receipt.
    const refusal = await host.client.write('index.html', '<p>Stale</p>').then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(refusal).toBeInstanceOf(AppEditRefused)
    expect((refusal as AppEditRefused).receipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'read_set_changed' },
    })
    expect(receipts).toHaveLength(1)
    expect(store.saved().markdownProjection).toBe('<p>Person</p>')
    expect(store.history).toHaveLength(2)
  } finally {
    replica.dispose()
  }
})

test('RC-11 case 5: definite permission refusal (403) maps to OwnerRefusal and rejected receipt cleanly', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { app, snapshot, replica, host, receipts } = await nativeHostOver(store)
  try {
    store.setForbidden(true)

    // Direct owner contract: explicit 403 -> OwnerRefusal with code tenant_scope.
    const owner = appDocumentOwner(app, snapshot)
    const direct = await owner
      .commit(
        { html: '<p>Denied</p>' },
        appRevision('app-document', snapshot.revision),
        PERSON,
      )
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(direct).toBeInstanceOf(OwnerRefusal)
    expect((direct as OwnerRefusal).code).toBe('tenant_scope')

    // Host files.write -> rejected owner_refused receipt.
    const refusal = await host.client.write('index.html', '<p>Denied</p>').then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(refusal).toBeInstanceOf(AppEditRefused)
    expect((refusal as AppEditRefused).receipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'owner_refused' },
    })
    expect((refusal as AppEditRefused).message).toContain(
      'Document write scope is required',
    )
    expect(receipts).toHaveLength(1)
    expect(store.history).toHaveLength(1)
    expect(store.saved().markdownProjection).toBe('<p>Original</p>')
  } finally {
    replica.dispose()
  }
})

test('RC-11 case 6: same Idempotency-Key + same body replay returns exact same committed revision without another history entry', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { replica, host, receipts } = await nativeHostOver(store, {
    idempotencyKey: 'op-same-body-replay',
  })
  try {
    await host.client.write('index.html', '<p>Replayed</p>')
    await host.client.write('index.html', '<p>Replayed</p>')

    expect(store.requests).toHaveLength(2)
    expect(store.requests[0]?.['Idempotency-Key']).toBe('op-same-body-replay')
    expect(store.requests[1]?.['Idempotency-Key']).toBe('op-same-body-replay')
    expect(store.requests[1]?.body.canonical.digest).toBe(
      store.requests[0]?.body.canonical.digest,
    )
    expect(store.history).toHaveLength(2)
    expect(receipts).toHaveLength(2)
    expect(receipts[0]?.disposition).toEqual({ kind: 'applied' })
    expect(receipts[1]?.disposition).toEqual({ kind: 'applied' })
    expect(receipts[1]?.resultingRevision).toEqual(receipts[0]?.resultingRevision)
    expect(store.saved().summary.revision.position).toBe(2)
  } finally {
    replica.dispose()
  }
})

test('RC-11 case 7: same Idempotency-Key + different body refuses with idempotency conflict without overwriting or minting a new key', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { app, snapshot, replica, host, receipts } = await nativeHostOver(store, {
    idempotencyKey: 'op-collision-key',
  })
  try {
    await host.client.write('index.html', '<p>First body</p>')
    expect(store.saved().summary.revision.position).toBe(2)

    // Reusing the exact same Idempotency-Key with a DIFFERENT body against the original snapshot:
    const refusal = await host.client
      .write('index.html', '<p>Different body</p>')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(refusal).toBeInstanceOf(AppEditRefused)
    const { receipt } = refusal as AppEditRefused
    expect(receipt.disposition).toMatchObject({
      kind: 'rejected',
      refusal: { code: 'owner_refused' },
    })
    expect(receipt.disposition.kind === 'rejected' && receipt.disposition.refusal.detail).toContain(
      'idempotency key is already bound',
    )
    // Never minted a new key, never silently overwrote, never created rev 3.
    expect(store.requests).toHaveLength(2)
    expect(store.requests[0]?.['Idempotency-Key']).toBe('op-collision-key')
    expect(store.requests[1]?.['Idempotency-Key']).toBe('op-collision-key')
    expect(store.saved().markdownProjection).toBe('<p>First body</p>')
    expect(store.history).toHaveLength(2)
    expect(receipts).toHaveLength(2)

    // Also verify direct owner throws OwnerRefusal (code: idempotency_conflict), NOT OwnerConflict,
    // even against the current head revision.
    const currentHead = await app.load()
    const direct = await appDocumentOwner(app, currentHead)
      .commit(
        { html: '<p>Third body</p>' },
        appRevision('app-document', currentHead.revision),
        PERSON,
        { idempotencyKey: 'op-collision-key' },
      )
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(direct).toBeInstanceOf(OwnerRefusal)
    expect(direct).not.toBeInstanceOf(OwnerConflict)
    expect((direct as OwnerRefusal).code).toBe('idempotency_conflict')
    expect(store.requests[2]?.['Idempotency-Key']).toBe('op-collision-key')
    expect(store.saved().markdownProjection).toBe('<p>First body</p>')
    expect(store.history).toHaveLength(2)
    // Original snapshot still intact and replay with original body still returns rev 2.
    const replayed = await editAppSource(app, snapshot, '<p>First body</p>', {
      actor: PERSON,
      idempotencyKey: 'op-collision-key',
    })
    expect(replayed.disposition).toEqual({ kind: 'applied' })
    expect(replayed.resultingRevision?.revision).toBe(2)
  } finally {
    replica.dispose()
  }
})

test('RC-11 case 8: ordinary successful save (positive control) commits cleanly', async () => {
  const store = await nativeDocumentsFixture('<p>Original</p>')
  const { replica, host, receipts } = await nativeHostOver(store)
  try {
    const written = await host.client.write('index.html', '<p>Updated</p>')
    expect(written.hash).toBe(
      await contentDigest(new TextEncoder().encode('<p>Updated</p>')),
    )
    expect(store.saved().markdownProjection).toBe('<p>Updated</p>')
    expect(store.saved().summary.revision.position).toBe(2)
    expect(store.history).toHaveLength(2)
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.disposition).toEqual({ kind: 'applied' })
    expect(receipts[0]?.expectedRevision.revision).toBe(1)
    expect(receipts[0]?.resultingRevision?.revision).toBe(2)
  } finally {
    replica.dispose()
  }
})

test('RC-11 staged effects: a document save whose reply is lost after commit is never compensated around', async () => {
  const firstStore = await nativeDocumentsFixture('<p>First A</p>')
  const secondStore = await nativeDocumentsFixture('<p>Second A</p>')
  const firstApp = new AppDocument('app-1', firstStore.api, firstStore.change)
  const secondApp = new AppDocument('app-2', secondStore.api, secondStore.change)
  const firstSnap = await firstApp.load()
  const secondSnap = await secondApp.load()
  secondStore.failAfterCommit(() => new Error('connection reset'))

  const staged = await stageEffects([
    stage(
      appDocumentOwner(firstApp, firstSnap),
      {
        actor: PERSON,
        edit: { html: '<p>First B</p>' },
        expectedRevision: appRevision('app-1', firstSnap.revision),
      },
      () => ({ actor: PERSON, edit: { html: '<p>First A</p>' } }),
    ),
    stage(
      appDocumentOwner(secondApp, secondSnap),
      {
        actor: PERSON,
        edit: { html: '<p>Second B</p>' },
        expectedRevision: appRevision('app-2', secondSnap.revision),
      },
      () => ({ actor: PERSON, edit: { html: '<p>Second A</p>' } }),
    ),
  ])

  expect(staged.status).toBe('partially_applied')
  expect(staged.unresolved).toEqual({ stage: 1, detail: 'connection reset' })
  expect(staged.stages).toHaveLength(1)
  expect(staged.stages[0]?.compensation).toBeUndefined()
  expect(firstStore.saved().markdownProjection).toBe('<p>First B</p>')
  expect(secondStore.saved().markdownProjection).toBe('<p>Second B</p>')
})
