// SOURCING: `@theorem/automerge-editorjs`'s `PageSession` and page codec
// (`loadPage`), the shared sync core (`@/lib/sync`: `createSync`)
// over the Automerge page adapter (`@/lib/sync/automerge`: `createPageAdapter`
// and the page's head cursor `pageCursor`), the shared Documents v2 transport
// (`@/lib/sync/document-transport`), and the host glue this surface gives that
// core (./sync: the account's store, its scope, the typed native routes).
//
// One open page per note, kept while a pane is showing it. Opening reads the
// head and its snapshot once; navigating away and back reuses the same session,
// so a pane's note does not re-bootstrap ("cached opening"). The last pane to
// let go disposes it. There is no Loro session and no Loro fallback: a note is
// an `automerge/1` page or it is not opened here.
//
// Saving is the sync core's, not a bare `transact`: every batch the editor
// commits is first written to this account's store as an outbox segment (durable
// before anything is claimed), and the push is the core's coalesced delta from
// the cursor the SERVER last named, never this session's own heads and never a
// whole snapshot. That is what makes the difference a person can see: an edit
// taken while the authority is unreachable is still on the device, still there
// after a reload, and goes out when it is reachable again -- and the status chip
// only says `saved` once the authority has the bytes.
//
// Inbound bytes are the core's `applyRemote` -> `PageSession.importRemote` path:
// an import, never a local change, so a note that arrived from another client
// cannot be undone as if it were typed here, and is never pushed back.
import * as A from '@automerge/automerge'
import { decodeHeads, loadPage, PageSession } from '@theorem/automerge-editorjs'
import { createSync, decodeHead, headId, readRecord } from '@/lib/sync'
import type { Sync, SyncRevision, SyncScope, SyncState } from '@/lib/sync'
import { createPageAdapter, pageCursor } from '@/lib/sync/automerge'
import { fromBase64, toBase64 } from '@/lib/sync/base64'
import { createDocumentTransport } from '@/lib/sync/document-transport'
import type {
  DocumentRoutes,
  DocumentTransport,
} from '@/lib/sync/document-transport'
import type { Outcome } from '@/lib/workbench/environment/result'
import type { LocalStore } from '@/lib/workbench/layout/checkpoint'
import { bootstrap } from '@/lib/theorem/client'
import { contentDigest } from '@/lib/theorem/note-canonical'
import { useNoteStatus } from '@/lib/theorem/notes'
import type { SaveStatus } from '@/lib/theorem/notes'
import {
  appSyncScope,
  borrowed,
  documentRoutes,
  noteStore,
  retryDelay,
  saveStatusOf,
  whenReachable,
} from './sync'

/** The Documents v2 schema every note is read and written under. */
const DOCUMENT_SCHEMA = 'theorem-document/2'

/**
 * A canonical snapshot that is not an Automerge document at all. Tagged so the
 * open path can tell it from a server that could not answer: a malformed page
 * is never a reason to open the device's older copy instead.
 */
class PageFormatError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PageFormatError'
  }
}

/** `pageCursor`, with a decode failure named as a format failure. */
function pageCursorForOpen(bytes: Uint8Array): string {
  try {
    return pageCursor(bytes)
  } catch (error) {
    throw new PageFormatError('The note’s canonical bytes are not a page', {
      cause: error,
    })
  }
}

/** How long an edit waits for the next one before it is committed. */
export const COMMIT_DELAY_MS = 800

/**
 * How often an open note asks the authority whether another client changed it.
 *
 * There is no subscription to a document's bytes (STAGE-3-SYNC D6 leaves that a
 * server/scaling decision), so a note that has nothing to push reads the head on
 * this interval instead -- one `updates` request per open note, skipped while the
 * tab is hidden. A flush and a focus both refresh too, so the interval bounds
 * how stale an idle pane can be rather than when it starts noticing.
 */
export const POLL_INTERVAL_MS = 4_000

/**
 * Where the note's work is kept and who it belongs to: the durable side of a
 * save. The core never opens a database, so the host names the account's store,
 * the scope its records are under, and the routes they go out on.
 */
export interface NoteSyncDeps {
  /** The typed native document routes (`documents.updates`/`snapshot`/`transact`). */
  readonly routes: DocumentRoutes
  /** The account's store, opened on demand and shared by every open note. */
  readonly store: (account: string) => LocalStore
  /** The signed-in account and tenant these records belong to. */
  readonly scope: () => Promise<SyncScope>
}

/**
 * What an open page needs from its surroundings.
 */
export interface EngineDocumentDeps {
  /** Where the note's durable outbox lives; see `NoteSyncDeps`. */
  readonly sync: NoteSyncDeps
  /** A CSRF token, asked for per commit because it expires. */
  readonly csrfToken: () => Promise<string>
  /** Reports the note's save status where the Notes surface shows it. */
  readonly status?: (documentId: string, status: SaveStatus) => void
  /**
   * The authority's head for this note moved: a push it accepted, or another
   * client's work this device read. The note's projection and title are the
   * authority's to recompute, so a view showing them reads the note again.
   */
  readonly onCommitted?: (documentId: string) => void
}

/**
 * A note's page, open over Documents v2 and edited through the binding.
 *
 * `retain()` returns the release: while any pane holds the document it stays
 * open, and the last release disposes it.
 */
export class NoteEngineDocument {
  readonly documentId: string
  readonly session: PageSession

  private readonly deps: EngineDocumentDeps
  /** This note's outbox, its frozen pushes and its status: the shared sync core. */
  private readonly sync: Sync
  /** The authority revision the page was opened at, for the first `adopt`. */
  private readonly openedRevision: SyncRevision | undefined
  private holders = 0
  private readonly committed = new Set<(documentId: string) => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private retry: ReturnType<typeof setTimeout> | undefined
  /** The next read of the authority's head, while the note is open. */
  private poll: ReturnType<typeof setInterval> | undefined
  /** The wait before the next retry, doubling from the floor to the ceiling. */
  private waitMs = 0
  /**
   * Batches the device would not keep: work that exists in this tab's memory and
   * nowhere else. It is never counted as saved while it is above zero, and a push
   * that carries it to the authority is what settles it -- that is the only other
   * durable place the bytes can go.
   */
  private unretained = 0
  /** Authored batches the device has not answered for yet. */
  private unacknowledged = 0
  private chain: Promise<void> = Promise.resolve()
  /** The batches authored so far, in the order they were committed. */
  private appends: Promise<void> = Promise.resolve()
  private stopUpdates: (() => void) | undefined
  private stopReachable: (() => void) | undefined
  private disposed = false

  private constructor(
    documentId: string,
    session: PageSession,
    sync: Sync,
    deps: EngineDocumentDeps,
    openedRevision: SyncRevision | undefined,
  ) {
    this.documentId = documentId
    this.session = session
    this.sync = sync
    this.deps = deps
    this.openedRevision = openedRevision
  }

  static async open(
    documentId: string,
    deps: EngineDocumentDeps,
  ): Promise<NoteEngineDocument> {
    const scope = await deps.sync.scope()
    // One account's records: the store, and the copy this device may have kept.
    const store = borrowed(deps.sync.store(scope.account))
    const transport = createDocumentTransport({
      documentId,
      schema: DOCUMENT_SCHEMA,
      routes: deps.sync.routes,
      csrf: deps.csrfToken,
      // A page's cursor is its Automerge heads, never a Loro version vector.
      cursorOf: pageCursorForOpen,
    })
    const { session, revision } = await openPage(
      transport,
      store,
      scope,
      documentId,
    )
    // One page as the core's `crdt` payload kind: the Automerge adapter reads
    // and applies to the live page session, and the SDK transport is the only
    // way its bytes leave or arrive. A core's `dispose` closes its store, and
    // this store is the account's -- shared with every other open note.
    const sync = createSync<Uint8Array>({
      store,
      adapter: createPageAdapter(
        { scope, recordId: documentId, session },
        transport,
      ),
    })
    const note = new NoteEngineDocument(
      documentId,
      session,
      sync,
      deps,
      revision,
    )
    await note.start()
    return note
  }

  /**
   * Read what this device kept for the note, put the person's unaccepted edits
   * back into the document, and ask the authority for the rest.
   *
   * Nothing here waits for the network: the records are the device's own, and a
   * recovered copy is restored before the authority is asked anything. A record
   * this version cannot read is reported, not overwritten -- what it holds is the
   * only copy of work the authority never accepted.
   */
  private async start(): Promise<void> {
    const opened = await this.sync.open()
    const readable = this.record(opened)
    const state = this.sync.state()
    if (readable) {
      if (state.status === 'empty') {
        // The head this session just opened is the base of the device's copy,
        // at the revision it was read at: without it, a batch kept here would
        // be a delta from history this device never wrote down.
        this.record(await this.sync.adopt(this.openedRevision))
      } else if (state.status !== 'idle') {
        // The copy is a state (base folded with every held batch): importing it
        // is a merge into the head just read, so an edit made before another
        // client's lands beside it rather than replacing it.
        this.record(await this.sync.restore())
      }
    }
    this.stopUpdates = this.followLocalChanges()
    // Coming back online is what a held push waits for, so the first thing asked
    // is a cycle that can send it; the head is then read so a note with nothing
    // to send still sees what another client did.
    this.stopReachable = whenReachable(() => {
      void this.flush().then(() => this.refresh())
    })
    this.poll = setInterval(() => {
      // A hidden tab does not read: it is refreshed when it is shown again.
      if (document.visibilityState === 'hidden') return
      void this.refresh()
    }, POLL_INTERVAL_MS)
    // Whatever a previous session left is asked about now rather than on the
    // first edit; a device with nothing held sends nothing.
    void this.flush()
  }

  /**
   * Hear that the authority's head for this note moved: an accepted push, or
   * another client's work this device read.
   *
   * The note's projection and title are the authority's to recompute, so a view
   * that shows them re-reads the note once its blocks are in.
   */
  onCommitted(listener: (documentId: string) => void): () => void {
    this.committed.add(listener)
    return () => {
      this.committed.delete(listener)
    }
  }

  /** Keep the document open; the return lets go of it. */
  retain(): () => void {
    this.holders += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.holders -= 1
      if (this.holders > 0) return
      // Only this document's own entry: an account switch may already have put a
      // document of the same id down here, and this pane letting go later must
      // not forget the one in use now.
      const entry = openDocuments.get(this.documentId)
      if (entry?.document === this) openDocuments.delete(this.documentId)
      // The work is already on the device: closing a pane does not have to wait
      // for the authority. One attempt is made, and a note whose attempt fails
      // stays durable and goes out the next time it is opened, so nothing here
      // depends on this round trip finishing.
      void this.flush().finally(() => this.dispose())
    }
  }

  /** The document holds work the authority has not accepted. */
  get dirty(): boolean {
    const state = this.sync.state()
    return state.segments.count > 0 || state.inflight !== undefined
  }

  /** What this device holds for the note, as of the last completed operation. */
  state(): SyncState {
    return this.sync.state()
  }

  /** An edit happened: push it once the typing settles. */
  schedule(): void {
    if (this.disposed) return
    // A new edit is new work: the next attempt is due now, not after a wait for
    // an answer that was lost before it.
    this.waitMs = 0
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), COMMIT_DELAY_MS)
  }

  /** One sync cycle: pull where the head says it must, push what is held once. */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.clearRetry()
    // Everything authored up to the ask is on the device before the cycle
    // starts, so a flush asked for by a page going away covers the last
    // keystrokes rather than the ones that happened to have landed.
    const authored = this.appends
    return this.enqueue(async () => {
      await authored
      await this.cycle()
    })
  }

  /** A completed sync cycle can still leave work on the device. A caller
   * about to retire this revision needs acceptance, not just an attempt. */
  async settle(): Promise<void> {
    await this.flush()
    if (
      this.disposed ||
      this.unretained > 0 ||
      this.unacknowledged > 0 ||
      this.dirty ||
      saveStatusOf(this.sync.state()) !== 'saved'
    )
      throw new Error('The latest text is not saved yet, so the note stays.')
  }

  /**
   * Read the authority's head without sending anything: how an open note that
   * has nothing to push sees another client's work.
   */
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const authored = this.appends
    return this.enqueue(async () => {
      await authored
      if (this.disposed) return
      const before = this.sync.state()
      this.settled(before, await this.sync.poll())
    })
  }

  /**
   * One operation at a time, in the order asked for. A step that throws does not
   * poison the queue: the next ask still runs, the note says it is not saved, and
   * work still held is asked about again. A push frozen before a reload is
   * carried by a later cycle, which is the only thing that can deliver it.
   */
  private enqueue(step: () => Promise<void>): Promise<void> {
    const run = () =>
      step().catch((error: unknown) => {
        this.report('error')
        this.follow(this.sync.state())
        void error
      })
    this.chain = this.chain.then(run, run)
    return this.chain
  }

  /**
   * One answered operation: what it makes the note's status, how long a held
   * push waits before it is asked about again, and whether the head moved.
   */
  private settled(before: SyncState, done: Outcome<SyncState>): void {
    const accepted = this.record(done)
    const after = this.sync.state()
    // Work is still held after whatever the answer was -- including an answer
    // this device could not record -- so it is asked about again later.
    this.follow(after)
    // A push the authority accepted moves the revision; a pull that brought
    // another client's work moves it too. Either way the note's projection and
    // title are the authority's to recompute from blocks it now holds.
    if (
      accepted &&
      (before.acceptedCursor !== after.acceptedCursor ||
        before.revision?.position !== after.revision?.position)
    ) {
      this.deps.onCommitted?.(this.documentId)
      for (const listener of this.committed) listener(this.documentId)
    }
  }

  private async cycle(): Promise<void> {
    if (this.disposed) return
    const before = this.sync.state()
    // A push carries durable batches only. An acceptance cannot settle bytes
    // the device refused to keep.
    const done = await this.sync.flush()
    this.settled(before, done)
  }

  /**
   * One batch of this peer's edits, made durable before anything claims it.
   *
   * The batch is written to the account's store as an outbox segment first; the
   * note is `pending` only once that commit is acknowledged, and the push that
   * carries it follows on the debounce. A store that will not take it leaves the
   * note `error`, never `saved`: the edit exists in this tab's memory only.
   */
  private authored(bytes: Uint8Array): void {
    if (this.disposed || bytes.length === 0) return
    // Until the device answers, the edit is being saved rather than saved.
    this.unacknowledged += 1
    this.report('saving')
    this.appends = this.appends
      .then(() => this.append(bytes))
      // A batch the device would not take is already reported by `append`; the
      // next one is still worth trying rather than wedging the queue.
      .catch(() => undefined)
  }

  private async append(bytes: Uint8Array): Promise<void> {
    try {
      let done: Outcome<SyncState>
      try {
        done = await this.sync.append({ payload: toBase64(bytes) })
      } catch {
        // A failure before the store could form an outcome is still not a
        // durability acknowledgement.
        done = {
          outcome: 'failed',
          reason: 'The device could not keep the edit',
        }
      }
      if (this.disposed) return
      if (!this.record(done)) {
        // The bytes are in the live document and nowhere durable: the note is
        // not saved until they are, whatever the record says next.
        this.unretained += 1
        return
      }
      this.schedule()
    } finally {
      this.unacknowledged -= 1
    }
  }

  /** Reads an operation's answer into the note's status; false when it was not accepted. */
  private record(done: Outcome<SyncState>): boolean {
    if (done.outcome === 'accepted') {
      // The record as it stands NOW, not as the operation left it: an edit that
      // landed while an answer was in flight is newer than that answer, and a
      // chip that went back to `saved` over it would be claiming more than the
      // device holds.
      const status = saveStatusOf(this.sync.state())
      if (status !== undefined) this.report(status)
      return true
    }
    // The device could not keep the work, or could not read what it kept: the
    // note is not saved, and that is the only truthful thing to show.
    this.report('error')
    return false
  }

  /**
   * Unretained work remains `error` even when a different delivery succeeds.
   * A status is never issued on the strength of memory alone.
   */
  private report(status: SaveStatus): void {
    const shown: SaveStatus =
      this.unretained > 0 && status !== 'saving'
        ? 'error'
        : status === 'saved' && this.unacknowledged > 0
          ? 'saving'
          : status
    try {
      this.deps.status?.(this.documentId, shown)
    } catch {
      // The chip is the surface's: a surface that throws while drawing it must
      // not take the note's sync -- or the edit that reported into it -- with it.
    }
  }

  /**
   * Work the authority has not taken is asked about again after a doubling wait,
   * so a device that is offline keeps its copy and keeps trying without spinning
   * against a server that is not there.
   */
  private follow(state: SyncState): void {
    const held =
      state.status === 'pending' ||
      state.status === 'inflight' ||
      state.status === 'conflicted' ||
      state.status === 'uncertain'
    if (!held) {
      this.clearRetry()
      this.waitMs = 0
      return
    }
    // A periodic read can observe the very same pending delivery. It must not
    // keep postponing that delivery's retry.
    if (this.retry !== undefined) return
    this.waitMs = retryDelay(this.waitMs)
    this.retry = setTimeout(() => void this.flush(), this.waitMs)
  }

  private clearRetry(): void {
    if (this.retry === undefined) return
    clearTimeout(this.retry)
    this.retry = undefined
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.timer)
    clearInterval(this.poll)
    this.poll = undefined
    this.clearRetry()
    this.stopUpdates?.()
    this.stopReachable?.()
    // The core is let go rather than disposed: it was given a borrowed view of
    // the account's store, and closing that would take the records of every
    // other note open in this app with it. A PageSession owns no resource of
    // its own; dropping the last reference is its disposal.
  }

  /**
   * The local changes this session authored, as the bytes the outbox stores.
   *
   * `PageSession` reports a change after it lands and names its origin. The heads
   * before it are the ones this listener last saw, so a local/undo/redo change
   * exports exactly its own bytes. A remote import moves the same heads but is not
   * this device's work: it is skipped, never re-queued, and never pushed back.
   */
  private followLocalChanges(): () => void {
    let heads = this.session.heads()
    return this.session.onChange((change) => {
      const before = heads
      heads = this.session.heads()
      if (change.origin === 'remote') return
      let bytes: Uint8Array
      try {
        bytes = this.session.exportSince(before)
      } catch {
        // A replaced document (origin `reset`) has no history in common with the
        // heads before it. Notes never replaces a page; if one ever is, its bytes
        // are in this tab's memory and nowhere durable, which is an error, never
        // a save.
        this.unretained += 1
        this.report('error')
        return
      }
      if (bytes.length > 0) this.authored(bytes)
    })
  }
}

/**
 * The page for the note: the authority's head when it can be read, and this
 * device's copy of it when the authority cannot be reached at all.
 *
 * The distinction is the whole point of the fallback. "I could not reach the
 * server" is a reason to show what the person already has. "The server says you
 * may not" is not: a copy on the device is not a way around a refusal, so a
 * sign-out, a forbidden read, a removed or retired document still fails loudly
 * and shows nothing. There is no second document format to fall back to.
 */
async function openPage(
  transport: DocumentTransport,
  store: LocalStore,
  scope: SyncScope,
  documentId: string,
): Promise<{ session: PageSession; revision: SyncRevision | undefined }> {
  // One actor per open: two tabs of one account must not write as the same
  // Automerge actor. The actor names this session's changes, not the person.
  const actor = crypto.randomUUID()
  let head
  try {
    head = await transport.bootstrap()
  } catch (error) {
    // A malformed canonical is a format answer, not an unreachable server: it
    // must never be replaced by a different page this device happens to hold.
    if (error instanceof PageFormatError) throw error
    const why = transport.classify(error, 'pull')
    // Only a server that could not answer: `uncertain` (no answer, a 5xx, a
    // timeout) and `retry` (rate limited). A refusal is the authority's answer.
    if (why.class !== 'uncertain' && why.class !== 'retry') throw error
    const copy = await heldCopy(store, scope, documentId)
    // Nothing kept, nothing to fall back to: the open fails as it always did.
    if (copy === undefined) throw error
    const session = new PageSession(loadPage(copy.bytes, actor))
    // A kept copy is not the server's bytes and is not compared to the server's
    // digest: coalescing folds this device's own unpushed changes into the base
    // while the revision stays at the last accepted one. What it must be is a
    // page that decodes and still holds the accepted head it names.
    if (!A.hasHeads(session.doc, decodeHeads(fromBase64(copy.cursor)))) {
      throw new Error('The kept copy does not hold the head it names')
    }
    return { session, revision: copy.revision }
  }
  // A page that is not a page is not an offline condition: it is a format this
  // build cannot edit, and the caller shows the note's readable fallback. No
  // empty or missing canonical is ever replaced by a fresh page's history.
  const bytes = head.remote
  if (bytes === undefined || bytes.length === 0) {
    throw new Error('The note has no page state to open')
  }
  if (head.revision === undefined) {
    throw new Error('The note’s page has no revision to verify')
  }
  await verifyPage(bytes, head.revision)
  return {
    session: new PageSession(loadPage(bytes, actor)),
    revision: head.revision,
  }
}

/**
 * The bytes are the state the revision names. A server (or a device copy) whose
 * bytes and digest disagree is not a page this editor may write on top of.
 */
async function verifyPage(
  bytes: Uint8Array,
  revision: SyncRevision,
): Promise<void> {
  const digest = await contentDigest(bytes)
  if (digest !== revision.digest) {
    throw new Error('The note’s page bytes do not match their revision')
  }
}

/**
 * The copy this device kept for one document: the bytes of its recoverable base,
 * and the revision they were read at. Absent when the device kept nothing that is
 * a whole state, or a record this version cannot read.
 */
async function heldCopy(
  store: LocalStore,
  scope: SyncScope,
  documentId: string,
): Promise<
  { bytes: Uint8Array; cursor: string; revision: SyncRevision } | undefined
> {
  const done = await readRecord(
    store,
    headId({ tenant: scope.tenant, kind: 'crdt', recordId: documentId }),
    decodeHead,
  )
  if (done.outcome !== 'accepted' || done.value === undefined) return undefined
  const head = done.value
  if (
    head.baseB64 === undefined ||
    head.acceptedCursor === undefined ||
    head.revisionPosition === undefined ||
    head.revisionDigest === undefined
  ) {
    return undefined
  }
  return {
    bytes: fromBase64(head.baseB64),
    cursor: head.acceptedCursor,
    revision: {
      position: exactPositionOf(head.revisionPosition),
      digest: head.revisionDigest,
    },
  }
}

/** A record's decimal position as the wire carries one: exact, a number while it is safe. */
function exactPositionOf(text: string): number | bigint {
  const value = BigInt(text)
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value
}

/** The documents open in this app session: one account's, by note. */
interface OpenNote {
  /** The open, which a second pane joins rather than repeating. */
  readonly promise: Promise<NoteEngineDocument>
  /** Once it answered: whose entry this is, so a release forgets only its own. */
  document?: NoteEngineDocument
}

const openDocuments = new Map<string, OpenNote>()

/** The account those documents belong to: one account at a time, by scope. */
let openAccount: string | undefined

/** The app's own dependencies: the SDK's document routes and CSRF bootstrap. */
function appDeps(): EngineDocumentDeps {
  return {
    // The account's store, its scope and the typed update routes: the durable
    // side of a save, shared with every other open note of this account.
    sync: {
      routes: documentRoutes(),
      store: noteStore,
      scope: appSyncScope,
    },
    csrfToken: async () => (await bootstrap()).csrfToken,
    // The same status the Markdown editor's saves report, so the note's chip
    // speaks for this editor too. `error` is the one status that asks the note's
    // banner for attention; a head race is not it (the core pulls and retries),
    // so an engine note never shows the Markdown editor's merge banner.
    status: (documentId, status) =>
      useNoteStatus.getState().set(documentId, status),
  }
}

/**
 * The open document for `documentId`, opened on first use and reused after.
 *
 * The cache is the ACCOUNT's, and a change of account puts the previous one's
 * documents down first: a note opened under one scope is never handed to
 * another, whatever the document id says (TR-S07). A failed open is not
 * remembered: the next pane to ask tries again.
 */
export async function openEngineDocument(
  documentId: string,
  deps: EngineDocumentDeps = appDeps(),
): Promise<NoteEngineDocument> {
  // Read once, for the account and for the records: the document is opened
  // inside the scope it was keyed by.
  const scope = await deps.sync.scope()
  await claim(scope.account)
  const held = openDocuments.get(documentId)
  if (held !== undefined) return held.promise
  const entry: OpenNote = {
    promise: NoteEngineDocument.open(documentId, {
      ...deps,
      sync: { ...deps.sync, scope: async () => scope },
    })
      .then((document) => {
        entry.document = document
        return document
      })
      .catch((error: unknown) => {
        // Only this entry: another account's open under the same id is not this
        // one's to forget.
        if (openDocuments.get(documentId) === entry)
          openDocuments.delete(documentId)
        throw error
      }),
  }
  openDocuments.set(documentId, entry)
  return entry.promise
}

/**
 * The account whose documents are open, closing the ones of any other.
 *
 * The records of the account left behind stay on the device under its own
 * directory: they are its work, and they go out when it is signed in again.
 */
async function claim(account: string): Promise<void> {
  if (openAccount === account) return
  openAccount = account
  await releaseAll()
}

/** Let go of every open document, whether it answered yet or not. */
async function releaseAll(): Promise<void> {
  const held = [...openDocuments.values()]
  openDocuments.clear()
  for (const entry of held) {
    const document = entry.document ?? (await entry.promise.catch(() => null))
    document?.dispose()
  }
}

/** Forget every open document (tests, and a signed-out app). */
export async function closeEngineDocuments(): Promise<void> {
  openAccount = undefined
  await releaseAll()
}
