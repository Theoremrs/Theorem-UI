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
// let go disposes it. A note is an `automerge/1` page or it is not opened here.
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
// A page that goes (a reload, a closed tab) cannot wait for the device's worker. What has not been
// acknowledged by the store is written synchronously to localStorage (`keepForLeaving`), under the account,
// the tenant and the note, and put back by the next open of the note (`recoverLeaving`) before anything else
// is asked: an edit is never only in a tab's memory when the tab goes, and a record found twice applies once
// (an Automerge change is its own hash, and a batch already in the page is skipped).
//
// Inbound bytes are the core's `applyRemote` -> `PageSession.importRemote` path:
// an import, never a local change, so a note that arrived from another client
// cannot be undone as if it were typed here, and is never pushed back.
import * as A from '@automerge/automerge'
import {
  decodeHeads,
  loadPage,
  pageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  RegistrationLike,
} from '@theorem/automerge-editorjs'
import { capturedRegistration } from '@/lib/pages/registry/captured'
import { pageOwner } from '@/lib/pages/editorcn-owner'
import type { PageOwner, SyncReport } from '@/lib/pages/editorcn-owner'
import { NOTE_KIND_TOOLS } from '../page/kind-tools'
import type { NoteKindToolRegistry } from '../page/kind-tools'
import {
  createSync,
  decodeHead,
  headId,
  newSegmentId,
  readRecord,
} from '@/lib/sync'
import type {
  Sync,
  SyncHead,
  SyncRevision,
  SyncScope,
  SyncState,
} from '@/lib/sync'
import { createPageAdapter, pageCursor } from '@/lib/sync/automerge'
import { fromBase64, toBase64 } from '@/lib/sync/base64'
import { createDocumentTransport } from '@/lib/sync/document-transport'
import type {
  DocumentRoutes,
  DocumentTransport,
} from '@/lib/sync/document-transport'
import type { Outcome } from '@/lib/workbench/environment/result'
import type { LocalStore } from '@/lib/workbench/layout/checkpoint'
import { bootstrap, theorem } from '@/lib/theorem/client'
import { contentDigest } from '@/lib/theorem/note-canonical'
import { useNoteStatus } from '@/lib/theorem/notes'
import type { SaveStatus } from '@/lib/theorem/notes'
import {
  appSyncScope,
  borrowed,
  documentRoutes,
  noteStore,
  onNoteStoreReplaced,
  retryDelay,
  saveStatusOf,
  whenReachable,
} from './sync'

/**
 * The part of `localStorage` the last write uses: synchronous, and scoped by the key it is given. A host
 * without one (a worker, a test) has no last write, and a page that goes keeps only what the device took.
 */
export type LeavingStore = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>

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
  /** Where a page that is going writes what the device has not yet answered for (`keepForLeaving`). */
  readonly leaving?: LeavingStore
  /**
   * Hear that the account's store was replaced because its file could not be committed to. When the old file
   * could not be read, what only it held is gone, and a note does not say saved over that.
   */
  readonly replaced?: (
    listener: (event: { complete: boolean }) => void,
  ) => () => void
}

/**
 * What an open page needs from its surroundings.
 */
export interface EngineDocumentDeps {
  /** Where the note's durable outbox lives; see `NoteSyncDeps`. */
  readonly sync: NoteSyncDeps
  /** A CSRF token, asked for per commit because it expires. */
  readonly csrfToken: () => Promise<string>
  /** Optional block registration provider (`GET /api/documents/v2/blocks`); defaults to capturedRegistration when omitted in unit tests. */
  readonly registration?: () => Promise<RegistrationLike>
  /** Hosted Editor.js tools shared by every mounted view of this document. */
  readonly kindTools?: NoteKindToolRegistry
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
 * open, and the last release disposes it once its work is durable. Edits the
 * device could not keep stay in this session until a later save or account
 * disposal.
 */
export class NoteEngineDocument {
  readonly documentId: string
  readonly session: PageSession
  readonly capabilities: PageCapabilities
  readonly kindTools: NoteKindToolRegistry
  readonly owner: PageOwner

  private readonly deps: EngineDocumentDeps
  private readonly scope: SyncScope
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
   * Batches the device would not keep (and, for a replaced page, work whose
   * bytes cannot be exported): work that exists in this tab's memory and
   * nowhere else. It is never counted as saved while it is above zero. A batch
   * leaves this count when the store accepts it; a replaced page's bytes never
   * can, so they stay until the account is disposed.
   */
  private unretained = 0
  /** Text the editor holds that the page does not yet: the person is typing. */
  private editing = false
  /** Records of this note that the last write left in localStorage and this page could not apply. */
  private unapplied = 0
  /** The device's store was replaced by an empty one: what it held for this note, unsent, is not known to be anywhere. */
  private deviceLost = false
  /** Records of an earlier page that were put back and wait for the device to have what they held. */
  private readonly recovered: Array<{ key: string; raw: string }> = []
  private stopReplaced: (() => void) | undefined
  /** The last write of this page's memory-only batches is in localStorage. */
  private keptForLeaving = false
  /** The session's heads as the batches stand for them: everything up to here is in `pending`, the outbox or the page's base. */
  private covered: A.Heads | undefined
  /** This tab's own record of what it kept for leaving; two tabs of one note never share one. */
  private readonly tab = crypto.randomUUID()
  private chain: Promise<void> = Promise.resolve()
  /**
   * Authored batches the device has not accepted, in order. They stay here
   * until the store takes them, so a quota failure does not lose the edits and
   * later batches cannot pass an earlier one into the outbox. Every batch is
   * here from the moment it is authored, so the last write of a page that is
   * going has all of them in hand.
   */
  private pending: Array<{
    id: string
    bytes: Uint8Array
    /** This batch has failed to reach the store; it counts as unretained. */
    failed?: boolean
  }> = []
  /** One drain of `pending` at a time. */
  private draining: Promise<void> = Promise.resolve()
  private stopUpdates: (() => void) | undefined
  private stopReachable: (() => void) | undefined
  private readonly ownerSyncListeners = new Set<(report: SyncReport) => void>()
  private lastSyncReport: SyncReport = { pendingLocal: 0, refusal: null }
  private disposed = false

  private constructor(
    documentId: string,
    session: PageSession,
    capabilities: PageCapabilities,
    kindTools: NoteKindToolRegistry,
    owner: PageOwner,
    sync: Sync,
    deps: EngineDocumentDeps,
    scope: SyncScope,
    openedRevision: SyncRevision | undefined,
  ) {
    this.scope = scope
    this.documentId = documentId
    this.session = session
    this.capabilities = capabilities
    this.kindTools = kindTools
    this.owner = owner
    this.sync = sync
    this.deps = deps
    this.openedRevision = openedRevision
  }

  static async open(
    documentId: string,
    deps: EngineDocumentDeps,
  ): Promise<NoteEngineDocument> {
    const [scope, registration] = await Promise.all([
      deps.sync.scope(),
      deps.registration
        ? deps.registration()
        : Promise.resolve(capturedRegistration() as unknown as RegistrationLike),
    ])
    const registeredKinds = new Set(registration.blocks.map(({ kind }) => kind))
    const kindTools = Object.fromEntries(
      Object.entries(deps.kindTools ?? NOTE_KIND_TOOLS).filter(([kind]) => registeredKinds.has(kind)),
    )
    const capabilities = pageCapabilities(registration, new Set(Object.keys(kindTools)))
    // One account's records: the store, and the copy this device may have kept.
    const store = borrowed(deps.sync.store(scope.account))
    const transport = createDocumentTransport({
      documentId,
      schema: DOCUMENT_SCHEMA,
      routes: deps.sync.routes,
      csrf: deps.csrfToken,
      // A page's cursor is its Automerge heads.
      cursorOf: pageCursorForOpen,
    })
    const { session, revision } = await openPage(
      transport,
      store,
      scope,
      documentId,
    )
    const owner = pageOwner({ session, capabilities })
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
      capabilities,
      kindTools,
      owner,
      sync,
      deps,
      scope,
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
    // A push the server refused as a whole (an older version sent together changes it must judge apart) is judged
    // again, a change at a time, by the cycle below; a change refused alone stays refused.
    if (readable && this.sync.state().status === 'refused') this.record(await this.sync.retryRefused())
    // What a page that went before the device answered kept for this note: back before anything is asked.
    if (readable) await this.recoverLeaving()
    this.stopUpdates = this.followLocalChanges()
    this.stopReplaced = this.deps.sync.replaced?.((event) => {
      if (event.complete) return
      this.deviceLost = true
      this.report('error')
    })
    // Coming back online is what a held push waits for, so the first thing asked
    // is a cycle that can send it; the head is then read so a note with nothing
    // to send still sees what another client did.
    this.stopReachable = whenReachable(() => {
      void this.flush().then(() => this.refresh())
    })
    this.startPolling()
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

  /** Subscribe a mounted editor's `PageOwner` to live sync pending/refusal updates. */
  subscribeOwnerSync(listener: (report: SyncReport) => void): () => void {
    this.ownerSyncListeners.add(listener)
    listener(this.lastSyncReport)
    return () => {
      this.ownerSyncListeners.delete(listener)
    }
  }

  /**
   * Keep the document open; the return lets go of it and resolves once the
   * last pane's final flush has been attempted.
   */
  retain(): () => Promise<void> {
    if (this.disposed)
      throw new Error('The note closed before it could be shown.')
    this.holders += 1
    this.startPolling()
    // A document kept for unretained edits gets another chance when a pane
    // comes back to it.
    if (this.unretained > 0) this.schedule()
    let released = false
    return () => {
      if (released) return Promise.resolve()
      released = true
      this.holders -= 1
      if (this.holders > 0) return Promise.resolve()
      // The entry stays until the close's flush has decided: a pane that opens
      // during this close reuses the same session (and cancels the release by
      // holding it) rather than starting a second one over the same outbox.
      // The work is already on the device, or the document is kept for this
      // session because it is not.
      const done = this.flush().then(() => this.releaseIfIdle())
      trackClosing(this.documentId, done)
      return done
    }
  }

  /**
   * Let a closed document go once its work is durable. A document whose edits
   * the device refused to keep stays in `openDocuments`, session and all, so a
   * later pane or settlement still has the only copy of them. Account disposal
   * (`releaseAll`) is the only other way it goes.
   */
  private releaseIfIdle(): void {
    if (this.disposed || this.holders > 0) return
    if (this.unretained > 0 || this.pending.length > 0) {
      // Kept for the session, but not worth a polling timer while no pane is
      // showing it. The reachability listeners stay: coming back online is a
      // retry, and reopening restarts the poll.
      clearInterval(this.poll)
      this.poll = undefined
      return
    }
    // Only this document's own entry: an account switch may already have put a
    // document of the same id down here, and this pane letting go later must
    // not forget the one in use now.
    const entry = openDocuments.get(this.documentId)
    if (entry?.document !== this) return
    openDocuments.delete(this.documentId)
    this.dispose()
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
    this.catchUp()
    clearTimeout(this.timer)
    this.timer = undefined
    this.clearRetry()
    return this.enqueue(async () => {
      // Everything authored up to the ask is on the device before the cycle
      // starts, so a flush asked for by a page going away covers the last
      // keystrokes rather than the ones that happened to have landed. A
      // previous attempt may also have left the store refusing the edit: this
      // is the retry that a reopened pane or a Trash settlement asks for. Skip
      // the await when there is nothing to write, so an ordinary cycle keeps
      // the timing it had before the retry queue.
      if (this.pending.length > 0) await this.drainPending()
      if (this.disposed) return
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
      this.pending.length > 0 ||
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
    this.catchUp()
    return this.enqueue(async () => {
      if (this.pending.length > 0) await this.drainPending()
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
   * It is in `pending` from this moment, in authored order, so whatever happens to the page the batch is in
   * hand: the store takes it (one outbox segment, with whatever was authored while a write was under way),
   * or a page that is going writes it down at once (`keepForLeaving`). The note is `pending` only once the
   * store's commit is acknowledged, and the push that carries it follows on the debounce. A store that will
   * not take it leaves the note `error`, never `saved`: the edit exists in this tab's memory only.
   */
  private authored(bytes: Uint8Array): void {
    if (this.disposed || bytes.length === 0) return
    this.pending.push({ id: newSegmentId(), bytes })
    // Until the device answers, the edit is being saved rather than saved.
    this.report('saving')
    void this.drainPending()
  }

  /** One drain at a time, so the outbox sees the batches in authored order. */
  private drainPending(): Promise<void> {
    const run = () => this.drain().catch(() => undefined)
    this.draining = this.draining.then(run, run)
    return this.draining
  }

  private async drain(): Promise<void> {
    while (!this.disposed && this.pending.length > 0) {
      this.joinPending()
      const batch = this.pending[0]!
      let done: Outcome<SyncState>
      try {
        // A stable id makes a retry idempotent: the core sees the batch if an
        // earlier answer was lost, rather than appending it twice.
        done = await this.sync.append({
          id: batch.id,
          payload: toBase64(batch.bytes),
        })
      } catch {
        // A failure before the store could form an outcome is still not a
        // durability acknowledgement.
        done = {
          outcome: 'failed',
          reason: 'The device could not keep the edit',
        }
      }
      if (this.isDisposed()) return
      if (!this.record(done)) {
        if (batch.failed !== true) {
          batch.failed = true
          this.unretained += 1
        }
        // The bytes are in this session and nowhere durable. Stop here: later
        // batches are kept behind this one, not written past it.
        return
      }
      this.pending.shift()
      if (batch.failed === true) this.unretained -= 1
      // The batch is on the device: what is still held, if anything, is the only thing in memory.
      const status = saveStatusOf(this.sync.state())
      if (status !== undefined) this.report(status)
      // The batch is on the device; the push follows the typing debounce.
      this.schedule()
    }
    // A page that has been let go keeps its record: the batches it held are the record's now.
    if (!this.disposed && this.pending.length === 0) {
      this.forgetLeaving()
      this.releaseRecovered()
    }
  }

  /**
   * Everything authored while the last write was under way becomes the next one. A store write costs about
   * the same whatever it carries, and typing is faster than the store: one write per key would leave seconds
   * of work in memory on a busy machine. A batch is a run of Automerge changes, and runs written one after
   * another are one run. A batch the store has already been asked for once keeps its id and its bytes, so
   * asking again is the same write.
   */
  private joinPending(): void {
    if (this.pending.length < 2 || this.pending[0]!.failed === true) return
    const all = this.pending.splice(0)
    const bytes = new Uint8Array(all.reduce((sum, entry) => sum + entry.bytes.length, 0))
    let at = 0
    for (const entry of all) {
      bytes.set(entry.bytes, at)
      at += entry.bytes.length
    }
    this.pending.push({ id: all[0]!.id, bytes })
  }

  /**
   * The person is typing: Editor.js holds text the page does not yet, so the note is not saved. The host says
   * so when the editor is touched and unsays it once the editor has written what it held.
   */
  setEditing(on: boolean): void {
    if (this.disposed || this.editing === on) return
    this.editing = on
    if (on) return this.report('saving')
    const status = saveStatusOf(this.sync.state())
    if (status !== undefined) this.report(status)
  }

  /**
   * The last write of a page that is going: whatever the store has not acknowledged, as one record in
   * localStorage, synchronously. True when nothing is left that only this page's memory holds. The record is
   * this tab's own, under the account, the tenant and the note, and goes once the store has the batches.
   */
  keepForLeaving(): boolean {
    this.catchUp()
    if (this.disposed) return this.pending.length === 0
    if (this.pending.length === 0) {
      this.forgetLeaving()
      return true
    }
    const storage = this.deps.sync.leaving
    if (storage === undefined) return false
    try {
      storage.setItem(
        leavingKey(this.scope, this.documentId, this.tab),
        JSON.stringify({
          v: 1,
          account: this.scope.account,
          tenant: this.scope.tenant,
          documentId: this.documentId,
          batches: this.pending.map((entry) => ({
            id: entry.id,
            payload: toBase64(entry.bytes),
          })),
        }),
      )
      this.keptForLeaving = true
      return true
    } catch {
      // A full or refused browser store leaves what it already holds as it was: an earlier record of this tab
      // still has the batches it kept, and is only dropped once the device has them. The newest work is not
      // kept, so the page says so by still asking before it goes.
      this.keptForLeaving = false
      return false
    }
  }

  /**
   * Work that only this page's memory holds: the store has not taken it and the last write has not kept it.
   * The page going now would lose it, so it asks first.
   */
  get exposed(): boolean {
    return this.unretained > 0 && !this.keptForLeaving
  }

  /** The record this tab wrote is not needed once the store has everything it held. */
  private forgetLeaving(): void {
    this.keptForLeaving = false
    try {
      this.deps.sync.leaving?.removeItem(
        leavingKey(this.scope, this.documentId, this.tab),
      )
    } catch {
      // Nothing to forget.
    }
  }

  /**
   * Put back what a page that went before the device answered kept for this note, then make it durable the
   * way any edit is. A batch the page already holds (the device had it after all, or the authority did) is
   * skipped, so a record read twice applies once. A record of another account or another note is not read:
   * the key says whose it is, and so does what it holds.
   */
  private async recoverLeaving(): Promise<void> {
    const storage = this.deps.sync.leaving
    if (storage === undefined) return
    const found = leftBehind(storage, this.scope, this.documentId)
    if (found.length === 0) return
    const wanted: Array<{ id: string; bytes: Uint8Array }> = []
    const applied: Array<{ key: string; raw: string }> = []
    for (const record of found) {
      // One record that cannot be read holds back neither the batches before it nor any other record.
      let readable = true
      for (const batch of record.batches) {
        const before = headsKey(this.session.heads())
        try {
          // Bytes that carry no change at all are not a batch (Automerge reads them as nothing, which would
          // look like a batch the page already holds): such a record is kept, not forgotten.
          if (!carriesChanges(fromBase64(batch.payload))) throw new Error('not a batch')
          this.session.importRemote(fromBase64(batch.payload))
        } catch {
          readable = false
          break
        }
        // A batch that waits for history this device does not hold is not applied.
        if (A.getMissingDeps(this.session.doc, []).length > 0) {
          readable = false
          break
        }
        if (headsKey(this.session.heads()) !== before) {
          wanted.push({ id: batch.id, bytes: fromBase64(batch.payload) })
        }
      }
      if (readable && record.whole) applied.push({ key: record.key, raw: record.raw })
    }
    // What applied is on the page now, so it is made durable like any edit; a record that did not apply stays
    // where it is, and the note does not say saved while it does.
    this.unapplied = found.length - applied.length
    this.pending.push(...wanted)
    if (this.unapplied > 0) this.report('error')
    await this.drainPending()
    // Forgotten only once the device has them (or they were already in the page).
    this.recovered.push(...applied)
    if (this.pending.length === 0) this.releaseRecovered()
  }

  /**
   * The records put back are not needed once the device has what they held. A record is removed only while it
   * still says what was read: its own tab may have written again under the same key since, and that is not this
   * page's to delete.
   */
  private releaseRecovered(): void {
    const storage = this.deps.sync.leaving
    for (const { key, raw } of this.recovered.splice(0)) {
      try {
        if (storage?.getItem(key) === raw) storage.removeItem(key)
      } catch {
        // Read again next time, and skipped.
      }
    }
  }

  /** Keep the EditorCN page owner informed of pending outbox batches and server admission refusals. */
  private syncOwner(): void {
    const state = this.sync.state()
    const pendingLocal =
      state.segments.count +
      this.pending.length +
      (state.inflight !== undefined ? 1 : 0)
    const refusal =
      state.status === 'refused' && state.refused !== undefined
        ? {
            code: state.refused.code,
            reason: state.refused.reason,
          }
        : null
    const report: SyncReport = { pendingLocal, refusal }
    this.lastSyncReport = report
    this.owner.sync(report)
    for (const listener of this.ownerSyncListeners) listener(report)
  }

  /** Reads an operation's answer into the note's status; false when it was not accepted. */
  private record(done: Outcome<SyncState>): boolean {
    this.syncOwner()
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
    // Anything only in memory is not saved, whatever the device last said: a batch waiting for the store,
    // or text the editor has not written.
    const unwritten = this.pending.length > 0 || this.editing
    const shown: SaveStatus =
      (this.unretained > 0 || this.unapplied > 0 || this.deviceLost) &&
      status !== 'saving'
        ? 'error'
        : unwritten && (status === 'saved' || status === 'pending')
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

  /** Whether this document has been let go; read through a call so a loop cannot narrow it. */
  private isDisposed(): boolean {
    return this.disposed
  }

  /** Start the idle head read, once; a retained document restarts it on reopen. */
  private startPolling(): void {
    if (this.poll !== undefined || this.disposed) return
    this.poll = setInterval(() => {
      // A hidden tab does not read: it is refreshed when it is shown again.
      if (document.visibilityState === 'hidden') return
      void this.refresh()
    }, POLL_INTERVAL_MS)
  }

  dispose(): void {
    if (this.disposed) return
    // What only this tab holds goes with the tab, unless the browser will keep it for the account's next open.
    this.keepForLeaving()
    this.disposed = true
    clearTimeout(this.timer)
    clearInterval(this.poll)
    this.poll = undefined
    this.clearRetry()
    this.stopUpdates?.()
    this.stopReplaced?.()
    this.stopReachable?.()
    this.ownerSyncListeners.clear()
    this.owner.dispose()
    // In-memory-only edits go with an explicit account disposal (sign-out or an
    // account switch). A pane close keeps them; this is not one.
    this.pending = []
    // The core is let go rather than disposed: it was given a borrowed view of
    // the account's store, and closing that would take the records of every
    // other note open in this app with it. A PageSession owns no resource of
    // its own; dropping the last reference is its disposal.
  }

  /**
   * The local changes this session authored, as the bytes the outbox stores.
   *
   * `PageSession` reports a change after it lands and names its origin. The page does not trust to be told:
   * it keeps the heads its batches cover (`covered`) and, whenever it is told of a change, asked to flush,
   * asked to keep what it holds for leaving, or about to take another client's bytes, it compares them with
   * the session's own and exports the difference (`catchUp`). A change nobody was told of (a listener that
   * threw, a path that never reported) is found by the next of those, and sent. A remote import moves the
   * same heads but is not this device's work: it is not exported, and never pushed back.
   */
  private followLocalChanges(): () => void {
    this.covered = this.session.heads()
    // What was written and never reported is found before another client's bytes are applied over it.
    const stopBefore = this.session.onBeforeRemote(() => this.catchUp())
    const stop = this.session.onChange((change) => {
      if (change.origin === 'remote') {
        this.covered = this.session.heads()
        return
      }
      this.catchUp()
    })
    return () => {
      stopBefore()
      stop()
    }
  }

  /**
   * Whatever the session holds that no batch covers, as one batch: the page's own heads against the ones the
   * batches stand for. Cheap when there is nothing (a comparison of heads); the difference only, never the page.
   */
  private catchUp(): void {
    if (this.disposed || this.covered === undefined) return
    const now = this.session.heads()
    if (headsKey(now) === headsKey(this.covered)) return
    const before = this.covered
    this.covered = now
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

/** The key this tab's last write of one note lives under: the account, the tenant and the note come first. */
function leavingKey(scope: SyncScope, documentId: string, tab: string): string {
  return `${leavingPrefix(scope, documentId)}${tab}`
}

function leavingPrefix(scope: SyncScope, documentId: string): string {
  return `theorem-note-leaving/${encodeURIComponent(scope.account)}/${encodeURIComponent(scope.tenant)}/${encodeURIComponent(documentId)}/`
}

/** Whether bytes hold at least one Automerge change, whatever they depend on. */
function carriesChanges(bytes: Uint8Array): boolean {
  const probe = A.loadIncremental(A.init<unknown>(), bytes)
  return A.getAllChanges(probe).length > 0 || A.getMissingDeps(probe, []).length > 0
}

/** A page's heads as one comparable string. */
const headsKey = (heads: readonly string[]): string => [...heads].sort().join(',')

interface LeftBehind {
  readonly key: string
  /** The text that was read under the key: a record is released only while it still says this. */
  readonly raw: string
  readonly batches: ReadonlyArray<{ id: string; payload: string }>
  /** Every batch the record lists could be read as one; a record that lists others is kept, not used up. */
  readonly whole: boolean
}

/**
 * The records a page left for this account's note: by key, and by what each one says it is for. A record
 * that does not say the same account, tenant and note as its key, or that cannot be read, is not used.
 */
function leftBehind(
  storage: LeavingStore,
  scope: SyncScope,
  documentId: string,
): LeftBehind[] {
  const prefix = leavingPrefix(scope, documentId)
  const keys: string[] = []
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null && key.startsWith(prefix)) keys.push(key)
    }
  } catch {
    return []
  }
  const found: LeftBehind[] = []
  for (const key of keys) {
    try {
      const raw = storage.getItem(key) ?? 'null'
      const record = JSON.parse(raw) as {
        v?: unknown
        account?: unknown
        tenant?: unknown
        documentId?: unknown
        batches?: unknown
      } | null
      if (
        record === null ||
        record.v !== 1 ||
        record.account !== scope.account ||
        record.tenant !== scope.tenant ||
        record.documentId !== documentId ||
        !Array.isArray(record.batches)
      ) {
        continue
      }
      const batches = record.batches.filter(
        (batch): batch is { id: string; payload: string } =>
          typeof batch?.id === 'string' && typeof batch?.payload === 'string',
      )
      found.push({ key, raw, batches, whole: batches.length === record.batches.length })
    } catch {
      // A record this version cannot read is not this version's to use or to delete.
    }
  }
  return found
}

/** The documents open in this app session: one account's, by note. */
interface OpenNote {
  /** The open, which a second pane joins rather than repeating. */
  readonly promise: Promise<NoteEngineDocument>
  /** Once it answered: whose entry this is, so a release forgets only its own. */
  document?: NoteEngineDocument
}

const openDocuments = new Map<string, OpenNote>()

/**
 * The last write of every note this page has open, whether or not a pane shows it: what a page that is
 * going does for notes whose editor is already closed. (A mounted editor does its own after it has written
 * what it held; this one is for the batches a closed pane left waiting for the store.)
 */
export function keepOpenNotesForLeaving(): void {
  for (const entry of openDocuments.values()) entry.document?.keepForLeaving()
}

let watchingLeaving = false

/** The browser's last words, once: the page is hidden or going. */
function watchLeaving(): void {
  if (watchingLeaving || typeof window === 'undefined') return
  watchingLeaving = true
  window.addEventListener('pagehide', keepOpenNotesForLeaving)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') keepOpenNotesForLeaving()
  })
}

/**
 * The last pane's final flush, while it is still running. A settlement that
 * opens the note again must not race the close it is settling.
 */
const closing = new Map<string, Set<Promise<unknown>>>()

function trackClosing(documentId: string, done: Promise<unknown>): void {
  let pending = closing.get(documentId)
  if (pending === undefined) {
    pending = new Set()
    closing.set(documentId, pending)
  }
  pending.add(done)
  const forget = () => {
    pending.delete(done)
    if (pending.size === 0) closing.delete(documentId)
  }
  // The flush is written to resolve, but a rejected close must not surface as
  // an unhandled rejection either.
  void done.then(forget, forget)
}

/** Wait for every close already underway for this note. */
async function whenClosed(documentId: string): Promise<void> {
  for (;;) {
    const pending = closing.get(documentId)
    if (pending === undefined || pending.size === 0) return
    await Promise.allSettled([...pending])
  }
}

/** Whether the device's head for a note names work the authority has not accepted. */
function holdsUnaccepted(head: SyncHead): boolean {
  return (
    head.segmentCount > 0 ||
    head.inflight !== undefined ||
    head.status !== 'idle'
  )
}

/**
 * Deliver a note's held work before an operation acts on the server's revision.
 *
 * A mounted editor's handover flushes its DOM first (`settleNote`). This covers
 * what a handover cannot: the last pane already closed, the editor failed to
 * open, or the app relaunched. It waits for a close in progress, settles an open
 * document, and otherwise reads the durable head; a note with nothing held is
 * not opened. Throws when the held work cannot be confirmed at the authority.
 */
export async function settleClosedEngineNote(
  documentId: string,
  deps: EngineDocumentDeps = appDeps(),
): Promise<void> {
  const scope = await deps.sync.scope()
  await claim(scope.account)
  await whenClosed(documentId)
  requireAccount(scope.account)
  const open = openDocuments.get(documentId)
  if (open !== undefined) {
    const document =
      open.document ?? (await open.promise.catch(() => undefined))
    requireAccount(scope.account)
    if (document !== undefined) {
      // Hold a reference while settling so a clean document cannot be disposed
      // between the check and the use; the release is the last word.
      const release = document.retain()
      try {
        await document.settle()
      } finally {
        await release()
      }
      requireAccount(scope.account)
      return
    }
  }
  const store = borrowed(deps.sync.store(scope.account))
  const held = await store.read(
    headId({ tenant: scope.tenant, kind: 'crdt', recordId: documentId }),
  )
  requireAccount(scope.account)
  // A caller about to retire the server's revision must not pass work the
  // device cannot account for.
  if (held.outcome !== 'accepted')
    throw new Error('The latest text is not saved yet, so the note stays.')
  if (held.value === undefined) return
  let head: SyncHead
  try {
    head = decodeHead(held.value)
  } catch {
    throw new Error('The latest text is not saved yet, so the note stays.')
  }
  if (!holdsUnaccepted(head)) return
  const document = await openClaimedDocument(documentId, deps, scope)
  requireAccount(scope.account)
  const release = document.retain()
  try {
    await document.settle()
  } finally {
    await release()
  }
  requireAccount(scope.account)
}

/** The account those documents belong to: one account at a time, by scope. */
let openAccount: string | undefined

function requireAccount(account: string) {
  if (openAccount !== account)
    throw new Error('The account changed while opening this note.')
}

let cachedBlocksRegistration: Promise<RegistrationLike> | undefined

function appBlocksRegistration(): Promise<RegistrationLike> {
  cachedBlocksRegistration ??= theorem()
    .documents.blocks({ schema: DOCUMENT_SCHEMA })
    .then((answer) => answer as unknown as RegistrationLike)
    .catch(() => {
      cachedBlocksRegistration = undefined
      return capturedRegistration()
    })
  return cachedBlocksRegistration
}

/** The browser's localStorage, when it has one and lets this page use it. */
function browserStorage(): LeavingStore | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

/** The app's own dependencies: the SDK's document routes and CSRF bootstrap. */
function appDeps(): EngineDocumentDeps {
  return {
    // The account's store, its scope and the typed update routes: the durable
    // side of a save, shared with every other open note of this account.
    sync: {
      routes: documentRoutes(),
      store: noteStore,
      scope: appSyncScope,
      ...(browserStorage() === undefined ? {} : { leaving: browserStorage()! }),
      replaced: onNoteStoreReplaced,
    },
    registration: appBlocksRegistration,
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
  return openClaimedDocument(documentId, deps, scope)
}

/** Never reclaim an account on behalf of an operation that had to wait. */
async function openClaimedDocument(
  documentId: string,
  deps: EngineDocumentDeps,
  scope: SyncScope,
): Promise<NoteEngineDocument> {
  requireAccount(scope.account)
  // A close leaves its entry until its final flush has decided, so a pane that
  // opens during it reuses the same session. Only when no entry is left can a
  // close still be finishing (an account switch cleared the map): wait for it
  // before opening a second session over the same outbox.
  const held = openDocuments.get(documentId)
  if (held !== undefined) return held.promise
  await whenClosed(documentId)
  requireAccount(scope.account)
  const again = openDocuments.get(documentId)
  if (again !== undefined) return again.promise
  watchLeaving()
  const entry: OpenNote = {
    promise: NoteEngineDocument.open(documentId, {
      ...deps,
      sync: { ...deps.sync, scope: async () => scope },
    })
      .then((document) => {
        if (openDocuments.get(documentId) !== entry) {
          document.dispose()
          throw new Error('The account changed while opening this note.')
        }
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
