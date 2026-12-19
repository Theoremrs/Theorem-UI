// SOURCING: @theoremharness/sdk alpha.21's own request, answer and error types
// (the shapes the real routes have), `@automerge/automerge` 3.5.0-nteract.1
// (a real server-side page, so a pull is `saveSince` from the cursor and a
// batch with missing dependencies is refused whole) and
// `@theorem/automerge-editorjs` (the page codec and head cursor).
//
// A test double, not a second implementation of the server: it keeps the rules
// the sync protocol depends on -- one answer per idempotency key, a transaction
// only at the exact revision it names, a batch refused whole when its
// dependencies are missing, and a cursor refused when the page cannot place it.
import { Theorem, TheoremError } from '@theoremharness/sdk'
import * as A from '@automerge/automerge'
import {
  createPage,
  decodeHeads,
  encodeHeads,
  loadPage,
  PageSession,
} from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type { DocumentRoutes } from '@/lib/sync/document-transport'
import { fromBase64, toBase64 } from '@/lib/sync/base64'

export const SCHEMA = 'theorem-document/2'

export type PageServerCall =
  | { method: 'get'; request: Theorem.GetDocumentsRequest }
  | { method: 'updates'; request: Theorem.UpdatesDocumentsRequest }
  | { method: 'snapshot'; request: Theorem.SnapshotDocumentsRequest }
  | { method: 'transact'; request: Theorem.DocumentSessionTransaction }

export interface PagesServer extends DocumentRoutes {
  /** The whole state as a document read answers it (`documents.get`). */
  get: (
    request: Theorem.GetDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  /** The authority's page: what its bytes and heads come from. */
  doc: PageDocument
  position: bigint
  digest: string
  readonly contentDigest: boolean
  readonly keys: Map<
    string,
    { body: string; receipt: Theorem.DocumentCommitReceipt }
  >
  readonly calls: PageServerCall[]
  readonly applied: string[]
  csrf: string
  loseAnswer: boolean
  conflict: boolean
  mismatch: boolean
  refuse?: { code: string; status: number; title: string }
  refuseRead?: { code: string; status: number; title: string }
  offline: boolean
  down: boolean
  forgetCursor: boolean
  artifact: boolean
  /** Another writer commits: the page changes and its head moves. */
  write: (block: string, text: string) => void
  /** Replaces the page, as a rebuilt authority that no longer holds a cursor. */
  replace: () => void
}

const actor = 'page-authority'

/** `revision.contentDigest` as the wire states it: `sha256:` over the bytes. */
async function digestOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

const headsOf = (doc: PageDocument): A.Heads => A.getHeads(doc)
const cursorOf = (doc: PageDocument): string =>
  toBase64(encodeHeads(headsOf(doc)))

export function pagesServer(options: {
  documentId: string
  schema?: string
  /** State real `sha256:` content digests, as the authority does. */
  contentDigest?: boolean
  /** The page the authority starts with. Defaults to an empty page. */
  page?: PageDocument
}): PagesServer {
  const { documentId, schema = SCHEMA } = options
  const contentDigests = options.contentDigest ?? false
  const state = {
    doc: options.page ?? createPage(actor),
    position: 0n,
    digest: 'd0',
  }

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
        throw new TheoremError({ statusCode: status, body })
    }
  }

  const unplugged = (): never => {
    throw new TypeError('Failed to fetch')
  }

  const revision = async (
    bytes?: Uint8Array,
  ): Promise<Theorem.DocumentRevision> => ({
    position: state.position,
    contentDigest: contentDigests
      ? await digestOf(bytes ?? A.save(state.doc))
      : state.digest,
  })

  const summary = (
    head: Theorem.DocumentRevision,
  ): Theorem.DocumentSummary => ({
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
    projectionDigest: head.contentDigest,
    readOnly: false,
    retired: false,
    revision: head,
  })

  const answer = async (): Promise<Theorem.DocumentSnapshot> => {
    const bytes = A.save(state.doc)
    const head = await revision(bytes)
    return {
      schema,
      summary: summary(head),
      canonical: server.artifact
        ? {
            placement: 'artifact',
            contentRef: `artifact:${head.contentDigest}`,
            size: bytes.length,
            digest: head.contentDigest,
          }
        : {
            placement: 'inline',
            bytesBase64: toBase64(bytes),
            size: bytes.length,
            digest: head.contentDigest,
          },
      markdownProjection: '',
    }
  }

  const reachable = (): void => {
    if (server.down) unplugged()
    if (server.offline) {
      server.offline = false
      unplugged()
    }
  }

  const server: PagesServer = {
    get doc() {
      return state.doc
    },
    set doc(value: PageDocument) {
      state.doc = value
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
    contentDigest: contentDigests,
    keys: new Map(),
    calls: [],
    applied: [],
    csrf: 'csrf',
    loseAnswer: false,
    conflict: false,
    mismatch: false,
    refuse: undefined,
    refuseRead: undefined,
    offline: false,
    down: false,
    forgetCursor: false,
    artifact: false,

    write(block, text) {
      const session = new PageSession(state.doc)
      const at = session.doc.blocks[block]?.richText.length ?? 0
      session.insertText(block, at, text)
      state.doc = session.doc
      state.position += 1n
      state.digest = `d${state.position}`
    },

    replace() {
      state.doc = createPage(actor)
      state.position += 1n
      state.digest = `d${state.position}`
    },

    async updates(request) {
      server.calls.push({ method: 'updates', request })
      reachable()
      if (server.refuseRead !== undefined) {
        const named = server.refuseRead
        refuse(named.code, named.status, named.title)
      }
      const heads = decodeHeads(fromBase64(request.since))
      const current = headsOf(state.doc)
      const placed =
        heads.length === current.length &&
        heads.every((head) => current.includes(head))
      if (server.forgetCursor || !A.hasHeads(state.doc, heads)) {
        server.forgetCursor = false
        refuse(
          'stale_update_cursor',
          412,
          'The cursor is not one this document holds',
        )
      }
      return {
        schema,
        documentId,
        updateBase64: placed ? '' : toBase64(A.saveSince(state.doc, heads)),
        versionVectorBase64: cursorOf(state.doc),
        revision: await revision(),
      }
    },

    async get(request) {
      server.calls.push({ method: 'get', request })
      reachable()
      if (server.refuseRead !== undefined) {
        const named = server.refuseRead
        refuse(named.code, named.status, named.title)
      }
      return await answer()
    },

    async snapshot(request) {
      server.calls.push({ method: 'snapshot', request })
      reachable()
      if (server.refuseRead !== undefined) {
        const named = server.refuseRead
        refuse(named.code, named.status, named.title)
      }
      return await answer()
    },

    async transact(request) {
      server.calls.push({ method: 'transact', request })
      reachable()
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
      if (server.refuse !== undefined) {
        const named = server.refuse
        refuse(named.code, named.status, named.title)
      }
      const expected = String(request.expectedRevision.position)
      const head = await revision()
      if (
        server.conflict ||
        expected !== state.position.toString() ||
        request.expectedRevision.contentDigest !== head.contentDigest
      ) {
        server.conflict = false
        refuse(
          'revision_conflict',
          409,
          'The document is not at the revision named',
        )
      }
      const batch = request.updatesBase64.map(fromBase64)
      // A batch whose dependencies the page lacks is refused whole, so a stale
      // per-keystroke segment can never land.
      let probe = state.doc
      for (const bytes of batch) {
        probe = A.loadIncremental(probe, bytes)
        if (A.getMissingDeps(probe, []).length > 0) {
          refuse(
            'pending_dependency',
            422,
            'The batch depends on changes this document does not hold',
          )
        }
      }
      const previous = {
        position: state.position,
        contentDigest: head.contentDigest,
      }
      state.doc = probe
      server.applied.push(...request.updatesBase64)
      state.position += 1n
      state.digest = `d${state.position}`
      const accepted = await revision()
      const receipt: Theorem.DocumentCommitReceipt = {
        schema,
        idempotencyKey: request.idempotencyKey,
        document: summary(accepted),
        memoryProjection: {
          memoryDocId: 'memory-1',
          derivationRef: 'derivation-1',
          contentAddress: 'content-1',
          projectionDigest: accepted.contentDigest,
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

/** A page with one paragraph block, as a note's first block. */
export function pageWithParagraph(
  id: string,
  text: string,
  actorName = actor,
): PageDocument {
  const session = new PageSession(createPage(actorName))
  session.createBlock(id, { kind: 'paragraph' }, null, { at: 'last' })
  if (text.length > 0) session.insertText(id, 0, text)
  return session.doc
}

/** The text of one block, as the page holds it. */
export function blockText(doc: PageDocument, id: string): string {
  const block = doc.blocks[id]
  return typeof block?.richText === 'string' ? block.richText : ''
}

/** Load a page's bytes as a fresh session (a second client). */
export function loadAs(bytes: Uint8Array, actorName: string): PageSession {
  return new PageSession(loadPage(bytes, actorName))
}
