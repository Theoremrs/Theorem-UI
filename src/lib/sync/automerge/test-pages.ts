// SOURCING: @theoremharness/sdk's own request, answer and error types (so a test exercises the shapes the
// real routes have), @automerge/automerge (a real server-side page, so a pull really is `saveSince` from
// the caller's heads, a cursor the page cannot place really is refused, and a batch whose dependencies are
// missing really is refused whole).
//
// The rules this server keeps, because the protocol depends on them: one answer per idempotency key
// however often the key arrives, a transaction only at the exact revision it names, a batch refused whole
// when its dependencies are missing, and a cursor refused when the page does not hold its heads.
import * as A from '@automerge/automerge'
import { Theorem, TheoremError } from '@theoremharness/sdk'
import {
  blockView,
  createBlock,
  createPage,
  decodeHeads,
  editText,
  encodeHeads,
} from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { fromBase64, toBase64 } from '../base64'
import type { DocumentRoutes } from '../document-transport'

export const SCHEMA = 'theorem-document/2'

export type PageServerCall =
  | { method: 'get'; request: Theorem.GetDocumentsRequest }
  | { method: 'updates'; request: Theorem.UpdatesDocumentsRequest }
  | { method: 'snapshot'; request: Theorem.SnapshotDocumentsRequest }
  | { method: 'transact'; request: Theorem.DocumentSessionTransaction }

export interface PagesServer extends DocumentRoutes {
  /** The page as the authority holds it. */
  readonly doc: PageDocument
  position: bigint
  /** The head, as `documents.get` answers it. */
  get: (request: Theorem.GetDocumentsRequest) => Promise<Theorem.DocumentSnapshot>
  readonly calls: PageServerCall[]
  csrf: string
  /** The next transaction is refused with this problem (and `admission`, when set). Cleared when used. */
  refuse?: { code: string; status: number; title: string; admission?: string }
  /** Every call fails as an unreachable network until cleared. */
  down: boolean
  /** The next transaction is applied and then answered with a lost connection. Cleared when used. */
  loseAnswer: boolean
  /** The payloads every accepted transaction applied, in order. */
  readonly applied: string[]
  /** How many idempotency keys the authority has answered. */
  readonly answered: number
  /** Another writer's edit, made at the authority: a new revision. */
  write: (block: string, text: string) => void
  /** The text of a block as the authority holds it. */
  textOf: (block: string) => string
}

const cursorOf = (heads: A.Heads) => toBase64(encodeHeads(heads))

async function digestOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** A page with one paragraph `block` holding `text`, made by an agent actor, as a note would start. */
export function seedPage(block = 'p1', text = 'Body'): PageDocument {
  return A.change(createPage('seed'), (doc) => {
    createBlock(doc, block, { kind: 'paragraph', text }, null, { at: 'last' })
  })
}

export function pagesServer(options: {
  documentId: string
  page?: PageDocument
}): PagesServer {
  const { documentId } = options
  const state = { doc: options.page ?? seedPage(), position: 1n }
  const keys = new Map<
    string,
    { body: string; receipt: Theorem.DocumentCommitReceipt }
  >()

  const refuse = (
    code: string,
    status: number,
    title: string,
    admission?: string,
  ): never => {
    const body = {
      schema: SCHEMA,
      code,
      status,
      title,
      correlationId: `corr-${code}`,
      ...(admission === undefined ? {} : { admission }),
    } as Theorem.DocumentProblem
    switch (status) {
      case 403:
        throw new Theorem.documents.ForbiddenError(body)
      case 409:
        throw new Theorem.documents.ConflictError(body)
      case 422:
        throw new Theorem.documents.UnprocessableEntityError(body)
      default:
        throw new TheoremError({ statusCode: status, body })
    }
  }

  const reachable = () => {
    if (server.down) throw new TypeError('Failed to fetch')
  }

  const revision = async (): Promise<Theorem.DocumentRevision> => ({
    position: state.position,
    contentDigest: await digestOf(A.save(state.doc)),
  })

  const summary = (
    head: Theorem.DocumentRevision,
  ): Theorem.DocumentSummary => ({
    schema: SCHEMA,
    documentId,
    title: 'Note',
    documentKind: 'authored',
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
    const head = await revision()
    return {
      schema: SCHEMA,
      summary: summary(head),
      canonical: {
        placement: 'inline',
        bytesBase64: toBase64(bytes),
        size: bytes.length,
        digest: head.contentDigest,
      },
      markdownProjection: '',
    }
  }

  const server: PagesServer = {
    get doc() {
      return state.doc
    },
    get position() {
      return state.position
    },
    set position(value: bigint) {
      state.position = value
    },
    calls: [],
    csrf: 'csrf',
    refuse: undefined,
    down: false,
    loseAnswer: false,
    applied: [],
    get answered() {
      return keys.size
    },

    write(block, text) {
      state.doc = A.change(A.clone(state.doc, { actor: '0a0b0c0d' }), (doc) => {
        editText(doc, block, blockView(doc, block).text.length, 0, text)
      })
      state.position += 1n
    },

    textOf(block) {
      return blockView(state.doc, block).text
    },

    async get(request) {
      server.calls.push({ method: 'get', request })
      reachable()
      return answer()
    },

    async snapshot(request) {
      server.calls.push({ method: 'snapshot', request })
      reachable()
      return answer()
    },

    async updates(request) {
      server.calls.push({ method: 'updates', request })
      reachable()
      const heads = decodeHeads(fromBase64(request.since))
      if (!A.hasHeads(state.doc, heads)) {
        refuse(
          'stale_update_cursor',
          412,
          'The cursor is not one this page holds',
        )
      }
      const now = A.getHeads(state.doc)
      const current = cursorOf(now) === request.since
      return {
        schema: SCHEMA,
        documentId,
        updateBase64: current ? '' : toBase64(A.saveSince(state.doc, heads)),
        versionVectorBase64: cursorOf(now),
        revision: await revision(),
      }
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
      const answered = keys.get(request.idempotencyKey)
      if (answered) {
        if (answered.body !== body)
          refuse(
            'idempotency_conflict',
            409,
            'That key was used for other bytes',
          )
        return answered.receipt
      }
      if (server.refuse !== undefined) {
        const named = server.refuse
        server.refuse = undefined
        refuse(named.code, named.status, named.title, named.admission)
      }
      const head = await revision()
      if (
        String(request.expectedRevision.position) !==
          state.position.toString() ||
        request.expectedRevision.contentDigest !== head.contentDigest
      ) {
        refuse(
          'revision_conflict',
          409,
          'The page is not at the revision named',
        )
      }
      // A clone, because loading into a document hands back a newer one and spends the older.
      let next = A.clone(state.doc)
      for (const payload of request.updatesBase64) {
        const bytes = fromBase64(payload)
        if (bytes.length > 0) next = A.loadIncremental(next, bytes)
      }
      if (A.getMissingDeps(next, []).length > 0) {
        refuse(
          'pending_dependency',
          422,
          'The batch depends on changes this page does not hold',
        )
      }
      const previous = {
        position: state.position,
        contentDigest: head.contentDigest,
      }
      state.doc = next
      state.position += 1n
      const accepted = await revision()
      const receipt: Theorem.DocumentCommitReceipt = {
        schema: SCHEMA,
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
      keys.set(request.idempotencyKey, { body, receipt })
      server.applied.push(...request.updatesBase64)
      if (server.loseAnswer) {
        server.loseAnswer = false
        throw new TypeError('Failed to fetch')
      }
      return receipt
    },
  }
  return server
}
