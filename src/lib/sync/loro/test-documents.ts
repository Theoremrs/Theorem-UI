// SOURCING: @theoremharness/sdk alpha.17's own request, answer and error types (so a test exercises the shapes
// the real routes have, not this folder's idea of them), loro-crdt (a real server-side document, so a pull
// really is `export(from)`, a refused cursor really is one the document cannot place, and a stale
// per-keystroke segment really is refused as a pending dependency) and ../test-transport.ts for the
// precedent of a test double living beside the module it stands in for.
//
// The rules this server keeps, because the protocol depends on them being kept: one answer per idempotency
// key however often the key arrives, a transaction only at the exact revision it names, a batch refused
// whole when its dependencies are missing, and a cursor refused when the document cannot place it.

import { Theorem, TheoremError } from '@theoremharness/sdk'
import { LoroDoc, VersionVector } from 'loro-crdt'
import type { DocumentRoutes } from './transport'
import { fromBase64, isPending, toBase64 } from './session'
import type { LoroSyncSession } from './session'

export const SCHEMA = 'theorem-document/2'

export type ServerCall =
  | { method: 'updates'; request: Theorem.UpdatesDocumentsRequest }
  | { method: 'snapshot'; request: Theorem.SnapshotDocumentsRequest }
  | { method: 'transact'; request: Theorem.DocumentSessionTransaction }

export interface DocumentsServer extends DocumentRoutes {
  /** The authority's document: what its bytes and version vector come from. */
  readonly doc: LoroDoc
  position: bigint
  digest: string
  /** The answer already given for a key: a delivery of the same key answers again and appends nothing. */
  readonly keys: Map<
    string,
    { body: string; receipt: Theorem.DocumentCommitReceipt }
  >
  /** Every call made, in order: what proves which route was used and with what. */
  readonly calls: ServerCall[]
  /** The payloads every accepted transaction applied, in order. */
  readonly applied: string[]
  /** The session token it accepts; a mismatch is a 403, as a expired token is. */
  csrf: string
  /** The next transaction is applied and then answered with a lost connection. */
  loseAnswer: boolean
  /** The next transaction is refused as a head conflict, before anything is applied. */
  conflict: boolean
  /** The next transaction is refused as a projection that disagrees with its body. */
  mismatch: boolean
  /** The next call fails before it is answered, as a connection that never reached the server. */
  offline: boolean
  /** The next pull is refused: the document cannot place what the cursor names. */
  forgetCursor: boolean
  /** Answers the whole state as an artifact, as a document too large to inline is stored. */
  artifact: boolean
  /** Another writer commits: the document changes and its head moves. */
  write: (text: string) => void
  /** Replaces the document, as a rebuilt authority that no longer holds what a cursor names. */
  replace: () => void
}

/** A fresh authority-side document, at its own peer id. */
const freshDoc = (peerId?: bigint): LoroDoc => {
  const doc = new LoroDoc()
  if (peerId !== undefined) doc.setPeerId(peerId)
  return doc
}

export function documentsServer(options: {
  documentId: string
  schema?: string
}): DocumentsServer {
  const { documentId, schema = SCHEMA } = options
  const state = { doc: freshDoc(), position: 0n, digest: 'd0' }

  const problem = (
    code: string,
    status: number,
    title: string,
  ): Theorem.DocumentProblem => ({
    schema,
    code,
    status,
    title,
    correlationId: `corr-${code}`,
  })

  const refuse = (code: string, status: number, title: string): never => {
    const body = problem(code, status, title)
    switch (status) {
      case 401:
        throw new Theorem.documents.UnauthorizedError(body)
      case 403:
        throw new Theorem.documents.ForbiddenError(body)
      case 409:
        throw new Theorem.documents.ConflictError(body)
      case 422:
        throw new Theorem.documents.UnprocessableEntityError(body)
      case 503:
        throw new Theorem.documents.ServiceUnavailableError(body)
      default:
        // 412 has no class of its own in the generated client: it arrives as a TheoremError.
        throw new TheoremError({ statusCode: status, body })
    }
  }

  /** A connection that never reached the server: no status, no refusal code. */
  const unplugged = (): never => {
    throw new TypeError('Failed to fetch')
  }

  const summary = (): Theorem.DocumentSummary => ({
    schema,
    documentId,
    title: 'Document',
    documentKind: 'theorem.document',
    actors: [],
    collectionIds: [],
    createdPosition: 0n,
    updatedPosition: state.position,
    origin: {
      kind: 'user_authored',
      actorId: 'actor-1',
      originSurface: 'test',
    },
    projectionDigest: state.digest,
    readOnly: false,
    retired: false,
    revision: { position: state.position, contentDigest: state.digest },
  })

  const server: DocumentsServer = {
    get doc() {
      return state.doc
    },
    get position() {
      return state.position
    },
    set position(value: bigint) {
      state.position = value
    },
    get digest() {
      return state.digest
    },
    set digest(value: string) {
      state.digest = value
    },
    keys: new Map(),
    calls: [],
    applied: [],
    csrf: 'csrf',
    loseAnswer: false,
    conflict: false,
    mismatch: false,
    offline: false,
    forgetCursor: false,
    artifact: false,

    write(text) {
      const body = state.doc.getText('body')
      body.insert(body.length, text)
      state.doc.commit()
      state.position += 1n
      state.digest = `d${state.position}`
    },

    replace() {
      state.doc = freshDoc()
      state.position += 1n
      state.digest = `d${state.position}`
    },

    async updates(request) {
      server.calls.push({ method: 'updates', request })
      if (server.offline) {
        server.offline = false
        unplugged()
      }
      const cursor = VersionVector.decode(fromBase64(request.since))
      const head = state.doc.version()
      const placed = cursor.compare(head)
      // A cursor naming ops this document does not hold is refused whole (`updates_since`).
      if (server.forgetCursor || placed === undefined || placed > 0) {
        server.forgetCursor = false
        refuse(
          'stale_update_cursor',
          412,
          'The cursor is not one this document holds',
        )
      }
      // Zero bytes mean the caller is current: Loro always encodes a header, so the empty answer is the
      // server's own statement rather than an empty export.
      return {
        schema,
        documentId,
        updateBase64:
          placed === 0
            ? ''
            : toBase64(state.doc.export({ mode: 'update', from: cursor })),
        versionVectorBase64: toBase64(head.encode()),
        revision: { position: state.position, contentDigest: state.digest },
      }
    },

    async snapshot(request) {
      server.calls.push({ method: 'snapshot', request })
      if (server.offline) {
        server.offline = false
        unplugged()
      }
      const bytes = state.doc.export({ mode: 'snapshot' })
      return {
        schema,
        documentId,
        summary: summary(),
        canonical: server.artifact
          ? {
              placement: 'artifact',
              contentRef: `artifact:${state.digest}`,
              size: bytes.length,
              digest: state.digest,
            }
          : {
              placement: 'inline',
              bytesBase64: toBase64(bytes),
              size: bytes.length,
              digest: state.digest,
            },
        markdownProjection: '',
      }
    },

    async transact(request) {
      server.calls.push({ method: 'transact', request })
      if (server.offline) {
        server.offline = false
        unplugged()
      }
      if (request['X-CSRF-Token'] !== server.csrf) {
        refuse('csrf_expired', 403, 'This session token has expired')
      }
      const body = JSON.stringify([
        request.updatesBase64,
        String(request.expectedRevision.position),
        request.expectedRevision.contentDigest,
      ])
      const answered = server.keys.get(request.idempotencyKey)
      if (answered) {
        if (answered.body !== body) {
          refuse(
            'idempotency_conflict',
            409,
            'That key was used for other bytes',
          )
        }
        return answered.receipt
      }
      if (server.mismatch) {
        server.mismatch = false
        refuse(
          'projection_mismatch',
          422,
          'The projection does not agree with the body it was saved with',
        )
      }
      const expected = String(request.expectedRevision.position)
      if (
        server.conflict ||
        expected !== state.position.toString() ||
        request.expectedRevision.contentDigest !== state.digest
      ) {
        server.conflict = false
        refuse(
          'revision_conflict',
          409,
          'The document is not at the revision named',
        )
      }
      const batch = request.updatesBase64.map(fromBase64)
      // `try_import_connected_batch`: bytes whose dependencies the document lacks are refused whole, so a
      // stale per-keystroke segment can never land.
      const probe = LoroDoc.fromSnapshot(state.doc.export({ mode: 'snapshot' }))
      for (const bytes of batch) {
        if (isPending(probe.import(bytes))) {
          refuse(
            'pending_dependency',
            422,
            'The batch depends on operations this document does not hold',
          )
        }
      }
      const previous = { position: state.position, contentDigest: state.digest }
      for (const bytes of batch) state.doc.import(bytes)
      server.applied.push(...request.updatesBase64)
      state.position += 1n
      state.digest = `d${state.position}`
      const receipt: Theorem.DocumentCommitReceipt = {
        schema,
        idempotencyKey: request.idempotencyKey,
        document: summary(),
        memoryProjection: {
          memoryDocId: 'memory-1',
          derivationRef: 'derivation-1',
          contentAddress: 'content-1',
          projectionDigest: state.digest,
        },
        previousRevision: previous,
      }
      server.keys.set(request.idempotencyKey, { body, receipt })
      if (server.loseAnswer) {
        server.loseAnswer = false
        unplugged()
      }
      return receipt
    },
  }

  return server
}

/** The sync half of a session over one document: what `LoroEditorSession` offers, without the editor. */
export function testSession(doc: LoroDoc): LoroSyncSession {
  return {
    doc,
    exportUpdate: (from) =>
      doc.export({ mode: 'update', ...(from === undefined ? {} : { from }) }),
    importRemote: (bytes) => doc.import(bytes),
    versionVector: () => doc.version(),
  }
}

/** One local edit, as the bytes a host reports to the outbox and the live document holding it. */
export function edit(doc: LoroDoc, text: string): string {
  const before = doc.version()
  const body = doc.getText('body')
  body.insert(body.length, text)
  doc.commit()
  return toBase64(doc.export({ mode: 'update', from: before }))
}
