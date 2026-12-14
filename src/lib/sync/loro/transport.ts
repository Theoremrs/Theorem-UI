// SOURCING: @theoremharness/sdk alpha.17 generated types (`documents.updates` -> `DocumentUpdates` with the
// D1 `revision`, `documents.snapshot` -> `DocumentSnapshot`, `documents.transact(DocumentSessionTransaction)`
// -> `DocumentCommitReceipt`), Theorem's `DocumentProblem` refusal body, the CSRF/idempotency header
// discipline of `src/lib/theorem/client.ts` (`X-CSRF-Token` refreshed on 403, the key in the header and the
// body) and docs/plans/document-engine-v2/STAGE-3-SYNC.md "The two sharpest traps". Never MCP.
//
// The two traps, as this file enforces them:
// 1. `since` is only ever the cursor the core stored (server-derived). A pull without one is a bootstrap
//    from `documents.snapshot`, which also answers with the revision pair a transaction needs.
// 2. A push names the head it was folded on (`expectedRevision`, exact) and sends the frozen coalesced
//    delta. A transaction's receipt carries no version vector, so the cursor it answers with is the one
//    frozen beside the bytes - not the live session's, which may already hold edits the payload does not.

import { TheoremError } from '@theoremharness/sdk'
import type { Theorem } from '@theoremharness/sdk'
import type {
  SyncPull,
  SyncPullInput,
  SyncPushInput,
  SyncPushResult,
  SyncRefusal,
  SyncRefusalClass,
  SyncRevision,
  SyncTransport,
} from '../adapter'
import { positionOf } from '../records'
import { fromBase64, snapshotCursor } from './session'

/**
 * The SDK's typed document routes, as this transport needs them. `theorem().documents` is one; a test's
 * server is another, and both are checked against the SDK's own request and answer types.
 */
export interface DocumentRoutes {
  updates: (
    request: Theorem.UpdatesDocumentsRequest,
  ) => Promise<Theorem.DocumentUpdates>
  snapshot: (
    request: Theorem.SnapshotDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  transact: (
    request: Theorem.DocumentSessionTransaction,
  ) => Promise<Theorem.DocumentCommitReceipt>
}

export interface DocumentTransportOptions {
  /** The resource: the document's id, which is also the adapter's `recordId`. */
  documentId: string
  schema: string
  /** The SDK's typed native routes. Never MCP. */
  routes: DocumentRoutes
  /** A fresh CSRF token for one mutation: same-origin product routes require it. */
  csrf: () => Promise<string>
  /**
   * The cursor the server holds for a snapshot's own bytes. The routes are the same for both document
   * formats; only what a cursor is differs: a Loro version vector (the default), or a page's heads
   * (`../automerge`). One document has one format, so one transport never mixes them.
   */
  cursorOf?: (bytes: Uint8Array) => string
}

/** The wire half of the Loro adapter, plus the whole-state read a bootstrap is made of. */
export interface DocumentTransport extends SyncTransport<Uint8Array> {
  /** The server's head, whole. What a pull with no cursor answers, and what fills a document behind it. */
  bootstrap: () => Promise<SyncPull<Uint8Array>>
}

/** A named error of this transport's own: one no server sent, so no status code is attached. */
export function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

const statusOf = (error: unknown): number | undefined =>
  error instanceof TheoremError ? error.statusCode : undefined

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** The machine code of a refusal body, when the server named one. */
export function problemCode(error: unknown): string | undefined {
  if (!isObject(error)) return undefined
  const body = (error as { body?: unknown }).body
  if (isObject(body))
    return typeof body.code === 'string' ? body.code : undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** The most specific sentence the refusal carries, for a host to show. */
function describe(error: unknown): string {
  if (isObject(error)) {
    const body = (error as { body?: unknown }).body
    if (isObject(body)) {
      for (const field of ['title', 'detail', 'message'] as const) {
        const value = body[field]
        if (typeof value === 'string' && value.trim()) return value.trim()
      }
    }
  }
  return error instanceof Error ? error.message : String(error ?? 'unknown')
}

/**
 * What a document refusal was, which decides what the core records. A head conflict and a reused key both
 * mean "pull, fold again, retry under a new key"; a cursor or projection the server cannot place means
 * "bootstrap"; a signed-out session retains the material for its owner.
 */
const CODES: Record<string, SyncRefusalClass> = {
  revision_conflict: 'conflict',
  idempotency_conflict: 'conflict',
  stale_update_cursor: 'stale_cursor',
  missing_head_revision: 'stale_cursor',
  missing_cursor_after: 'refused',
  snapshot_not_inline: 'refused',
}

export function createDocumentTransport(
  options: DocumentTransportOptions,
): DocumentTransport {
  const { documentId, schema, routes } = options
  const cursorOf = options.cursorOf ?? snapshotCursor

  const revisionOf = (value: Theorem.DocumentRevision): SyncRevision => ({
    // Carried verbatim: the SDK answers a `number` while it is exact and a `bigint` past 2^53.
    position: value.position,
    digest: value.contentDigest,
  })

  /** One mutation with a fresh CSRF token; a token the server has forgotten is refreshed once, not twice. */
  async function withCsrf<TResult>(
    run: (csrf: string) => Promise<TResult>,
  ): Promise<TResult> {
    try {
      return await run(await options.csrf())
    } catch (error) {
      if (statusOf(error) !== 403) throw error
      return await run(await options.csrf())
    }
  }

  async function bootstrap(): Promise<SyncPull<Uint8Array>> {
    const snapshot = await routes.snapshot({ documentId, schema })
    if (snapshot.canonical.placement !== 'inline') {
      throw codedError(
        'snapshot_not_inline',
        'The document is stored as an artifact, so its state could not be read whole',
      )
    }
    const canonical = snapshot.canonical.bytesBase64
    const bytes = fromBase64(canonical)
    return {
      cursor: cursorOf(bytes),
      payload: canonical,
      revision: revisionOf(snapshot.summary.revision),
      remote: bytes,
    }
  }

  async function pull(input: SyncPullInput): Promise<SyncPull<Uint8Array>> {
    // No cursor is a bootstrap. A device's own version vector is never sent as `since`.
    if (input.since === undefined) return await bootstrap()
    const answer = await routes.updates({
      documentId,
      schema,
      since: input.since,
    })
    const revision = revisionOf(answer.revision)
    // No bytes mean this device is current: nothing to apply, nothing to fold, but the cursor and the
    // revision pair are still the answer - they are what the next transaction names.
    if (answer.updateBase64 === '') {
      return { cursor: answer.versionVectorBase64, revision }
    }
    return {
      cursor: answer.versionVectorBase64,
      payload: answer.updateBase64,
      revision,
      remote: fromBase64(answer.updateBase64),
    }
  }

  async function push(input: SyncPushInput): Promise<SyncPushResult> {
    const expected = input.expected
    // A receipt names no version vector, so the cursor the server is left at is the one frozen with the
    // bytes. Without it the device would have to guess, and a guessed cursor is a pull the server refuses.
    if (input.cursorAfter === undefined) {
      throw codedError(
        'missing_cursor_after',
        'The frozen push does not say what the server cursor becomes, so its answer could not be recorded',
      )
    }
    if (expected === undefined) {
      // A transaction names the head it was folded on. A document nobody has read has none: the next pull
      // (a bootstrap) brings it, and the retry under a new key names it.
      throw codedError(
        'missing_head_revision',
        'The document has no revision to build on, so it has to be read before it is written',
      )
    }
    // A u64 carried as a decimal string, never narrowed to a JS number.
    const position = positionOf(expected.position)
    const receipt = await withCsrf((csrf) =>
      routes.transact({
        documentIdPath: documentId,
        documentId,
        schema,
        'If-Match': position,
        'X-CSRF-Token': csrf,
        'Idempotency-Key': input.key,
        idempotencyKey: input.key,
        expectedRevision: {
          position: BigInt(position),
          contentDigest: expected.digest,
        },
        updatesBase64: [input.payload],
      }),
    )
    return {
      cursor: input.cursorAfter,
      revision: revisionOf(receipt.document.revision),
    }
  }

  function classify(
    error: unknown,
    direction: 'pull' | 'push' = 'pull',
  ): SyncRefusal {
    const code = problemCode(error)
    const reason = describe(error)
    const as = (klass: SyncRefusalClass, named = code): SyncRefusal => ({
      class: klass,
      ...(named !== undefined ? { code: named } : {}),
      reason,
    })
    // On a read these describe a cursor the server cannot place. On a write
    // the server has already checked the revision and rejected the operation
    // history or canonical state. Bootstrapping cannot make that edit valid.
    if (code === 'projection_mismatch' || code === 'pending_dependency') {
      return as(direction === 'pull' ? 'stale_cursor' : 'refused')
    }
    const named = code === undefined ? undefined : CODES[code]
    if (named !== undefined) return as(named)
    const status = statusOf(error)
    if (status === 401 || status === 403) return as('refused', 'signed_out')
    // The head the write named was not the head: pull, fold again, retry under a new key.
    if (status === 409 || status === 412 || status === 428) {
      return as('conflict')
    }
    if (status === 400 || status === 404 || status === 413 || status === 422) {
      return as('refused')
    }
    if (status === 429) return as('retry')
    // A 5xx, a timeout, or no answer at all: the bytes may be on the server already, so the frozen key and
    // bytes are sent again rather than replaced by a new delivery.
    return as('uncertain')
  }

  return { pull, push, classify, bootstrap }
}
