// SOURCING: the Documents v2 native routes through the SDK alpha.17 client --
// `client.documents.get` / `.snapshot` (bootstrap), `.transact` (commit) and
// `.blocks` (the registration this session's adapter projects) -- plus
// `theorem-surface-contracts::DocumentSessionTransaction` for the commit's shape
// (`updatesBase64` + `expectedRevision{contentDigest,position}` + idempotency
// key) and the server's `transact_document` handler
// (rustyred-thg-server/src/theorem_documents.rs:1632-1705), which reads the
// revision from `If-Match` and refuses unless the body agrees with it.
//
// The session commits INCREMENTAL update bytes: what this peer authored since the
// last acknowledged revision, never a whole-document snapshot. A whole snapshot
// per edit is what the UI did before (every write was a `revise`), and it is
// exactly what TR-B02/P01 forbid on an ordinary edit path.
import { LoroDoc } from 'loro-crdt/base64'
import { LoroEditorSession } from '@theorem/loro-editorjs'
import type { SessionUndoOptions, VersionVector } from '@theorem/loro-editorjs'
import type { Theorem } from '@theoremharness/sdk'
import { contentDigest, fromBase64, toBase64 } from './bytes.ts'
import type { BlockRegistration } from './registry.ts'
import { DOCUMENT_SCHEMA } from './registry.ts'
import {
  checkedPosition,
  DocumentEngineRefusal,
  positionHeader,
} from './revision.ts'
import { TheoremSchemaAdapter } from './schema.ts'

/**
 * The three native document routes this package needs, as the SDK types them.
 *
 * Structural, not a client type: `client.documents` satisfies it, and so does a
 * test double. Nothing here reaches for a transport of its own -- a Theorem-owned
 * client goes through the native API, never through MCP (AGENTS.md native-first).
 */
export interface TheoremDocumentsTransport {
  get: (
    request: Theorem.documents.GetDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  snapshot: (
    request: Theorem.documents.SnapshotDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  transact: (
    request: Theorem.documents.DocumentSessionTransaction,
  ) => Promise<Theorem.DocumentCommitReceipt>
}

/**
 * The origin namespace inbound work carries.
 *
 * Loro's undo excludes an origin by prefix, and the canonical engine excludes
 * `theorem.inbound.` (lib.rs:187) so a local undo never reverts work that arrived
 * from another writer. The binding already excludes its own `remote` and
 * `system`; this is the third one, and it is the document's.
 */
export const INBOUND_ORIGIN_PREFIX = 'theorem.inbound.'

/** How the session was opened. */
export interface OpenTheoremDocumentOptions {
  readonly transport: TheoremDocumentsTransport
  /**
   * The effective block registration, from `client.documents.blocks()`. The one
   * authority for kinds, marks and declared fields.
   */
  readonly registration: BlockRegistration
  readonly documentId: string
  /**
   * The CSRF token a same-origin product write requires. Asked for per commit,
   * because it expires.
   */
  readonly csrfToken: () => string | Promise<string>
  /** Peer label used in transaction origins (defaults to the document's). */
  readonly peer?: string
  /** Undo configuration for this session. */
  readonly undo?: SessionUndoOptions | false
  /**
   * Who delivers this session's committed bytes.
   *
   * `session` (the default): the session queues every local batch itself, and
   * `commit()` is the one way its work leaves. `host`: a durable owner outside
   * this session takes each batch as the editor commits it (the sync core keeps
   * its own outbox), so the session queues nothing and `commit()` is not a
   * delivery path -- it refuses rather than sending a second copy of work the
   * host already owns. Say which one owns delivery; a session that queued bytes
   * nobody was going to send costs the whole document's worth of memory on a long
   * session, and a session that refused to say leaves its caller guessing.
   */
  readonly delivery?: 'session' | 'host'
}

/** What a commit hands back. */
export interface CommitResult {
  /** The revision the authority accepted, carried verbatim. */
  readonly revision: Theorem.DocumentRevision
  /** The receipt the route answered with. */
  readonly receipt: Theorem.DocumentCommitReceipt
  /** How many incremental updates the commit carried. */
  readonly updates: number
}

/** What a cached open needs: the bytes this device kept, and the revision they are. */
export interface HeldDocument {
  /** base64-free: the exact canonical snapshot bytes the device kept. */
  readonly bytes: Uint8Array
  /** The revision those bytes were read at, carried verbatim. */
  readonly revision: Theorem.DocumentRevision
}

/**
 * One document, opened over Documents v2 and edited through the binding.
 *
 * Owns the Loro document and the binding session; the adapter and the editor
 * session are its surface. Commits carry only this peer's authored bytes, and
 * the revision precondition is the head the bootstrap (or the last commit) returned.
 */
export class TheoremDocumentSession {
  readonly documentId: string
  readonly adapter: TheoremSchemaAdapter
  readonly editor: LoroEditorSession
  /** The revision this session's local state is based on. */
  revision: Theorem.DocumentRevision

  private readonly transport: TheoremDocumentsTransport
  private readonly csrfToken: () => string | Promise<string>
  /** The version vector the last acknowledged revision corresponds to. */
  private acknowledged: VersionVector
  /** Local update bytes not yet accepted by the authority. */
  private pendingUpdates: Uint8Array[] = []
  private readonly unsubscribeUpdates: () => void
  private disposed = false

  /** Whether this session queues its own batches, or a host delivers them. */
  private readonly delivers: boolean

  private constructor(
    options: OpenTheoremDocumentOptions,
    doc: LoroDoc,
    revision: Theorem.DocumentRevision,
  ) {
    this.delivers = options.delivery !== 'host'
    this.transport = options.transport
    this.csrfToken = options.csrfToken
    this.documentId = options.documentId
    this.revision = revision
    this.adapter = new TheoremSchemaAdapter({
      registration: options.registration,
    })
    this.editor = new LoroEditorSession({
      doc,
      adapter: this.adapter,
      peer: options.peer,
      undo:
        options.undo === false
          ? false
          : {
              ...options.undo,
              excludeOriginPrefixes: [
                INBOUND_ORIGIN_PREFIX,
                ...(options.undo?.excludeOriginPrefixes ?? []),
              ],
            },
    })
    this.acknowledged = doc.version()
    // Local bytes only: an inbound update is not this peer's work and is never
    // handed back to the authority as if it were. A host-delivered session keeps
    // none of them: the host already has each batch, and a second queue would
    // hold the session's whole authored history for nothing.
    this.unsubscribeUpdates = this.delivers
      ? this.editor.subscribeUpdates((bytes) => {
          if (bytes.length > 0) this.pendingUpdates.push(bytes)
        })
      : () => undefined
  }

  /**
   * Open a document: read the head, bootstrap its snapshot, verify it, and bind.
   *
   * The head is read first so the snapshot can state the revision it expects
   * (`expectedPosition`/`expectedDigest`), which is what keeps a slow open from
   * binding a snapshot the document has already moved past.
   */
  static async open(
    options: OpenTheoremDocumentOptions,
  ): Promise<TheoremDocumentSession> {
    const head = await options.transport.get({
      documentId: options.documentId,
      schema: DOCUMENT_SCHEMA,
    })
    const revision = head.summary.revision
    const snapshot = await options.transport.snapshot({
      documentId: options.documentId,
      schema: DOCUMENT_SCHEMA,
      expectedPosition: checkedPosition(revision.position),
      expectedDigest: revision.contentDigest,
    })
    if (snapshot.summary.documentId !== options.documentId)
      throw new DocumentEngineRefusal(
        'document-id-mismatch',
        `asked for ${options.documentId} and read ${snapshot.summary.documentId}`,
      )
    const actual = snapshot.summary.revision
    if (
      positionHeader(actual.position) !== positionHeader(revision.position) ||
      actual.contentDigest !== revision.contentDigest
    )
      throw new DocumentEngineRefusal(
        'snapshot-revision-mismatch',
        'the returned snapshot is not the document revision requested',
      )
    const body = snapshot.canonical
    if (body.placement !== 'inline')
      throw new DocumentEngineRefusal(
        'snapshot-not-inline',
        'the canonical snapshot is an artifact reference, not the bytes',
      )
    const bytes = fromBase64(body.bytesBase64)
    const digest = await contentDigest(bytes)
    if (digest !== actual.contentDigest)
      throw new DocumentEngineRefusal(
        'snapshot-digest-mismatch',
        `snapshot bytes digest ${digest} is not the revision's ${actual.contentDigest}`,
      )
    const doc = LoroDoc.fromSnapshot(bytes)
    return new TheoremDocumentSession(options, doc, actual)
  }

  /**
   * Open the copy this device kept, without reading the authority.
   *
   * This is the cached open: a device that already holds a document's canonical
   * bytes can bind them while the authority cannot be reached, so a note the
   * person already has opens instead of failing. Nothing is verified here, and
   * nothing can be: there is no head to compare the bytes with. That is why the
   * caller decides -- the copy is this account's record for this document, kept
   * after an authorized read -- and why a REFUSAL is never a reason to call this:
   * a copy on the device is not a way around the authority's answer about who
   * may read the document.
   */
  static openFrom(
    options: OpenTheoremDocumentOptions,
    held: HeldDocument,
  ): TheoremDocumentSession {
    return new TheoremDocumentSession(
      options,
      LoroDoc.fromSnapshot(held.bytes),
      held.revision,
    )
  }

  /**
   * How many local updates are waiting for this session to commit them. A
   * host-delivered session holds none: its batches are the host's from the moment
   * the editor commits them.
   */
  pending(): number {
    return this.pendingUpdates.length
  }

  /** Whether this session is the one that delivers its batches. */
  get ownsDelivery(): boolean {
    return this.delivers
  }

  /**
   * Commit this peer's authored updates against the revision it is based on.
   *
   * The payload is the incremental bytes Loro emitted for local transactions --
   * not a snapshot, and not a re-export of everything since the document was
   * created. A commit with nothing authored is refused here rather than sent: the
   * route refuses an empty update set anyway, and asking the authority to confirm
   * an empty change would spend a revision for nothing.
   *
   * On a refusal the bytes are kept, so a caller that re-bootstraps and retries
   * sends the same work rather than losing it.
   */
  async commit(idempotencyKey: string): Promise<CommitResult> {
    if (this.disposed)
      throw new DocumentEngineRefusal(
        'no-local-updates',
        'session is disposed; reopen the document to commit',
      )
    if (!this.delivers)
      throw new DocumentEngineRefusal(
        'no-local-updates',
        'this session is delivered by its host; its bytes are not committed here',
      )
    if (this.pendingUpdates.length === 0)
      throw new DocumentEngineRefusal(
        'no-local-updates',
        'this session has authored nothing since the last accepted revision',
      )
    // The bytes leave the queue now, not when the answer arrives: a person keeps
    // typing while the authority reads (and this commit waits for a CSRF token
    // first), and those characters are the next commit's work rather than this
    // one's to throw away.
    const updates = this.pendingUpdates
    this.pendingUpdates = []
    try {
      const csrfToken = await this.csrfToken()
      const receipt = await this.transport.transact({
        documentIdPath: this.documentId,
        documentId: this.documentId,
        schema: DOCUMENT_SCHEMA,
        // Verbatim, never re-derived: the value the authority stated is the
        // value it is asked to accept.
        expectedRevision: {
          contentDigest: this.revision.contentDigest,
          position: this.revision.position,
        },
        updatesBase64: updates.map((bytes) => toBase64(bytes)),
        idempotencyKey,
        'If-Match': positionHeader(this.revision.position),
        'X-CSRF-Token': csrfToken,
        'Idempotency-Key': idempotencyKey,
      })
      this.acknowledged = this.editor.versionVector()
      this.revision = receipt.document.revision
      return {
        revision: receipt.document.revision,
        receipt,
        updates: updates.length,
      }
    } catch (error) {
      // A refusal keeps the work: what this commit took goes back in front of
      // anything authored while it was in flight.
      this.pendingUpdates = [...updates, ...this.pendingUpdates]
      throw error
    }
  }

  /** The version vector the last accepted revision corresponds to. */
  acknowledgedVersion(): VersionVector {
    return this.acknowledged
  }

  /**
   * Everything this document has seen since the last acknowledged revision.
   *
   * Diagnostics and a checkpoint read, not a commit payload: it includes inbound
   * work as well as this peer's, while a commit sends only the local bytes
   * (committing someone else's operations back to the authority would graft them).
   */
  exportUpdate(): Uint8Array {
    return this.editor.exportUpdate(this.acknowledged)
  }

  /**
   * Apply an inbound change.
   *
   * Import is not an authored edit: it never re-enters the gesture path, and its
   * origin is the one local undo excludes.
   */
  receive(bytes: Uint8Array): void {
    this.editor.importRemote(bytes)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeUpdates()
    this.editor.dispose()
  }
}
