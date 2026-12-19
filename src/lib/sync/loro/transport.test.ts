// SOURCING: @theoremharness/sdk alpha.17's generated types and error classes (`TheoremClient['documents']`,
// `DocumentSessionTransaction`, `DocumentProblem`, the per-status error classes) and
// docs/plans/document-engine-v2/STAGE-3-SYNC.md "The two sharpest traps" / §8 D1/D4.
//
// Two contracts, one file: the SHAPE the transport builds is checked against the SDK's own declarations (a
// change to `documents.transact`'s request breaks this file at compile time, not at runtime in the field),
// and the ANSWER it makes of every refusal the server can give is checked against the SDK's error classes.
import { describe, expect, test } from 'bun:test'
import { Theorem, TheoremError } from '@theoremharness/sdk'
import type { TheoremClient } from '@theoremharness/sdk'
import { LoroDoc } from 'loro-crdt/base64'
import type { SyncRefusalClass } from '../adapter'
import { createDocumentTransport } from './transport'
import type { DocumentRoutes } from './transport'
import { documentsServer, edit, SCHEMA, testSession } from './test-documents'
import { fromBase64, toBase64 } from './session'

const DOC = 'doc-1'

/** The SDK's own client satisfies the routes this transport asks for: the shapes are the SDK's, not ours. */
type ClientRoutes = TheoremClient['documents'] extends DocumentRoutes
  ? true
  : never
const satisfiesTheSdk: ClientRoutes = true

test('the routes this transport builds are the SDK methods it calls', () => {
  // A compile-time check with a runtime witness: deleting a parameter or renaming a field above breaks
  // `ClientRoutes`, and this assertion is where that shows up as a failing test rather than as a type.
  expect(satisfiesTheSdk).toBe(true)
})

const REFUSAL = (code: string, status: number): Theorem.DocumentProblem => ({
  schema: SCHEMA,
  code,
  status,
  title: `${code} from the document authority`,
  correlationId: 'corr-1',
})

const transport = (
  routes: DocumentRoutes,
  csrf: () => Promise<string> = async () => 'csrf',
) => createDocumentTransport({ documentId: DOC, schema: SCHEMA, routes, csrf })

/** A routes double that answers a receipt and keeps the request it was given. */
function recorder(): {
  routes: DocumentRoutes
  sent: () => Theorem.DocumentSessionTransaction
  attempts: () => number
} {
  let sent: Theorem.DocumentSessionTransaction | undefined
  let attempts = 0
  const routes: DocumentRoutes = {
    async updates() {
      throw new Error('unused')
    },
    async snapshot() {
      throw new Error('unused')
    },
    async transact(input) {
      attempts += 1
      sent = input
      return {
        schema: SCHEMA,
        idempotencyKey: input.idempotencyKey,
        document: {
          schema: SCHEMA,
          documentId: DOC,
          title: 'Document',
          documentKind: 'theorem.document',
          actors: [],
          collectionIds: [],
          createdPosition: 0n,
          updatedPosition: 1n,
          origin: {
            kind: 'user_authored',
            actorId: 'actor-1',
            originSurface: 'test',
          },
          projectionDigest: 'd1',
          readOnly: false,
          legacyReadOnly: false,
          retired: false,
          revision: { position: 1n, contentDigest: 'd1' },
        },
        memoryProjection: {
          memoryDocId: 'memory-1',
          derivationRef: 'derivation-1',
          contentAddress: 'content-1',
          projectionDigest: 'd1',
        },
      }
    },
  }
  return {
    routes,
    sent: () => {
      if (sent === undefined) throw new Error('no transaction was made')
      return sent
    },
    attempts: () => attempts,
  }
}

describe('a transaction names the head it was folded on, and the key it was frozen under', () => {
  test('headers and body carry one key, and the revision is a BigInt, never a Number', async () => {
    const { routes, sent } = recorder()
    const page = transport(routes)
    const answered = await page.push({
      key: 'key-1',
      payload: toBase64(new LoroDoc().export({ mode: 'snapshot' })),
      cursorAfter: toBase64(new LoroDoc().version().encode()),
      expected: { position: '9007199254740993', digest: 'd7' },
    })

    const made = sent()
    expect(made.documentIdPath).toBe(DOC)
    expect(made.documentId).toBe(DOC)
    expect(made.schema).toBe(SCHEMA)
    expect(made['If-Match']).toBe('9007199254740993')
    expect(made['Idempotency-Key']).toBe('key-1')
    expect(made.idempotencyKey).toBe('key-1')
    expect(typeof made.expectedRevision.position).toBe('bigint')
    expect(made.expectedRevision).toEqual({
      position: 9007199254740993n,
      contentDigest: 'd7',
    })
    expect(made.updatesBase64).toHaveLength(1)
    expect(answered.revision).toEqual({ position: 1n, digest: 'd1' })
  })

  test('the cursor it answers with is the one frozen beside the bytes', async () => {
    const { routes, sent } = recorder()
    const page = transport(routes)
    const doc = new LoroDoc()
    edit(doc, 'a')
    const payload = toBase64(doc.export({ mode: 'update' }))
    // The freeze named what the server holds once these bytes land; a receipt names no version vector, so
    // this is the only cursor the device can record without guessing.
    const answered = await page.push({
      key: 'key-1',
      payload,
      cursorAfter: toBase64(doc.version().encode()),
      expected: { position: '1', digest: 'd1' },
    })
    expect(sent().updatesBase64).toEqual([payload])
    expect(answered.cursor).toBe(toBase64(doc.version().encode()))
  })

  test('a frozen push that names no cursor is reported rather than answered with a guess', async () => {
    const { routes, attempts } = recorder()
    const page = transport(routes)
    const doc = new LoroDoc()
    edit(doc, 'a')
    try {
      await page.push({
        key: 'key-1',
        payload: toBase64(doc.export({ mode: 'update' })),
        expected: { position: '1', digest: 'd1' },
      })
      throw new Error('a push without a cursor was sent')
    } catch (error) {
      expect(page.classify(error).class).toBe('refused')
    }
    // Nothing was sent: the check is before the request.
    expect(attempts()).toBe(0)
  })

  test('a token the server has forgotten is refreshed once, under the same frozen key', async () => {
    const server = documentsServer({ documentId: DOC })
    server.csrf = 'fresh'
    // The page's token was minted before the server forgot it.
    let token = 'stale'
    const page = transport(server, async () => {
      const held = token
      token = server.csrf
      return held
    })
    const doc = new LoroDoc()
    edit(doc, 'a')

    const answered = await page.push({
      key: 'key-1',
      payload: toBase64(testSession(doc).exportUpdate()),
      cursorAfter: toBase64(doc.version().encode()),
      expected: { position: '0', digest: 'd0' },
    })
    expect(answered.revision).toEqual({ position: 1n, digest: 'd1' })

    const sent = server.calls.flatMap((call) =>
      call.method === 'transact' ? [call.request] : [],
    )
    expect(sent.map((each) => each['X-CSRF-Token'])).toEqual(['stale', 'fresh'])
    expect(sent.map((each) => each.idempotencyKey)).toEqual(['key-1', 'key-1'])
    // The first attempt was refused before anything was applied.
    expect(server.keys.size).toBe(1)
  })
})

describe('a pull is a bootstrap, or the stored cursor', () => {
  test('no cursor answers the whole head, and the cursor it answers is one the server can place', async () => {
    const server = documentsServer({ documentId: DOC })
    server.write('B')
    const page = transport(server)
    const answered = await page.pull({})

    expect(server.calls.map((call) => call.method)).toEqual(['snapshot'])
    expect(answered.remote).toBeInstanceOf(Uint8Array)
    expect(answered.cursor).toBe(toBase64(server.doc.version().encode()))
    expect(answered.revision).toEqual({
      position: server.position,
      digest: server.digest,
    })
    // The bytes it delivered are the whole state.
    const restored = new LoroDoc()
    restored.import(fromBase64(answered.payload as string))
    expect(restored.getText('body').toString()).toBe('B')
  })

  test('an empty delta is an answer with a cursor and a revision, not a failure', async () => {
    const server = documentsServer({ documentId: DOC })
    server.write('B')
    const page = transport(server)
    const answered = await page.pull({
      since: toBase64(server.doc.version().encode()),
    })
    expect(answered.remote).toBeUndefined()
    expect(answered.payload).toBeUndefined()
    expect(answered.cursor).toBe(toBase64(server.doc.version().encode()))
  })
})

describe('every refusal the authority can give is one the core can act on', () => {
  const mapping: Array<
    [string, unknown, SyncRefusalClass, string | undefined]
  > = [
    [
      'a head conflict',
      new Theorem.documents.ConflictError(REFUSAL('revision_conflict', 409)),
      'conflict',
      'revision_conflict',
    ],
    [
      'a reused idempotency key',
      new Theorem.documents.ConflictError(REFUSAL('idempotency_conflict', 409)),
      'conflict',
      'idempotency_conflict',
    ],
    [
      'a cursor the document cannot place',
      new TheoremError({
        statusCode: 412,
        body: REFUSAL('stale_update_cursor', 412),
      }),
      'stale_cursor',
      'stale_update_cursor',
    ],
    [
      'a projection that disagrees with the body',
      new Theorem.documents.UnprocessableEntityError(
        REFUSAL('projection_mismatch', 422),
      ),
      'stale_cursor',
      'projection_mismatch',
    ],
    [
      'a batch whose dependencies are missing',
      new Theorem.documents.UnprocessableEntityError(
        REFUSAL('pending_dependency', 422),
      ),
      'stale_cursor',
      'pending_dependency',
    ],
    [
      'nobody signed in',
      new Theorem.documents.UnauthorizedError(REFUSAL('unauthorized', 401)),
      'refused',
      'signed_out',
    ],
    [
      'no permission',
      new Theorem.documents.ForbiddenError(REFUSAL('forbidden', 403)),
      'refused',
      'signed_out',
    ],
    [
      'material the server will not hold',
      new Theorem.documents.UnprocessableEntityError(
        REFUSAL('document_too_large', 422),
      ),
      'refused',
      'document_too_large',
    ],
    [
      'a server out of service',
      new Theorem.documents.ServiceUnavailableError(
        REFUSAL('unavailable', 503),
      ),
      'uncertain',
      'unavailable',
    ],
    [
      'a rate limit',
      new TheoremError({ statusCode: 429, body: REFUSAL('rate_limited', 429) }),
      'retry',
      'rate_limited',
    ],
    [
      'a connection that never reached the server',
      new TypeError('Failed to fetch'),
      'uncertain',
      undefined,
    ],
  ]

  for (const [what, error, klass, code] of mapping) {
    test(`${what} is ${klass}`, () => {
      const refusal = transport(documentsServer({ documentId: DOC })).classify(
        error,
      )
      expect(refusal.class).toBe(klass)
      expect(refusal.code).toBe(code)
      expect(refusal.reason.length).toBeGreaterThan(0)
    })
  }

  test('the refusal names the sentence the server sent, not a status code', () => {
    const refusal = transport(documentsServer({ documentId: DOC })).classify(
      new Theorem.documents.ConflictError(REFUSAL('revision_conflict', 409)),
    )
    expect(refusal.reason).toBe('revision_conflict from the document authority')
  })
})

describe('a per-keystroke segment is refused, and a coalesced delta is not', () => {
  test('bytes whose dependency the server lacks are a stale cursor; the merged delta lands', async () => {
    const server = documentsServer({ documentId: DOC })
    const page = transport(server)
    const doc = new LoroDoc()

    edit(doc, 'a')
    const afterFirst = doc.version()
    edit(doc, 'b')
    // The second keystroke on its own, as a client that pushed each one would send it: its dependency (the
    // first keystroke) is not in the bytes and is not on the server either.
    const segment = toBase64(doc.export({ mode: 'update', from: afterFirst }))
    const expected = { position: '0', digest: 'd0' }

    try {
      await page.push({
        key: 'key-1',
        payload: segment,
        cursorAfter: toBase64(doc.version().encode()),
        expected,
      })
      throw new Error('a stale segment was accepted')
    } catch (error) {
      expect(page.classify(error)).toMatchObject({
        class: 'stale_cursor',
        code: 'pending_dependency',
      })
    }
    expect(server.applied).toHaveLength(0)

    // `exportUpdate(acceptedCursor)`: every local op and its dependencies, so the batch is connected.
    const answered = await page.push({
      key: 'key-2',
      payload: toBase64(testSession(doc).exportUpdate()),
      cursorAfter: toBase64(doc.version().encode()),
      expected,
    })
    expect(answered.revision).toEqual({ position: 1n, digest: 'd1' })
    expect(server.doc.getText('body').toString()).toBe('ab')
  })
})
