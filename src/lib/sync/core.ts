// SOURCING: docs/plans/document-engine-v2/STAGE-3-SYNC.md "The two sharpest traps", "Recommended boundary +
// records" and "Domain adapter seam": one core for two payload kinds, owning only what does not depend on
// what the bytes mean - the record family, one atomic commit per decision, coalescing, idempotency freezing,
// refusal retention and the status a host reads. The store comes from the host (the account's database, not
// a new one), the transport is an interface (S2 fills it with the typed native routes), and nothing here
// imports React, a CRDT binding, or MCP.
//
// The two traps this file is shaped around:
// 1. `acceptedCursor` is the SERVER's version vector from the last pull or accepted push. The adapter's own
//    `cursor()` is never sent as `since`: after a local push the server may not hold those ops, and the pull
//    would be refused `stale_update_cursor`.
// 2. A push is prepared by pulling to the head, folding, and freezing exactly those bytes under one key
//    BEFORE the first attempt. A head conflict pulls, folds again and retries with a NEW key; a lost answer
//    re-sends the SAME key and bytes, so a delivery that already landed cannot land twice.

import type { Outcome } from '../workbench/environment/result'
import { reason as readableReason } from '../workbench/environment/workspace-recovery'
import type { LocalStore, StoreWrite } from '../workbench/layout/checkpoint'
import type {
  SyncDomainAdapter,
  SyncPending,
  SyncPull,
  SyncPushResult,
  SyncRefusal,
  SyncRevision,
} from './adapter'
import type {
  SyncHead,
  SyncInflight,
  SyncKey,
  SyncRefused,
  SyncSegment,
  SyncSegmentRef,
  SyncStatus,
} from './records'
import {
  base64Bytes,
  decodeHead,
  decodeSegment,
  headId,
  headWrite,
  newSegmentId,
  positionOf,
  readRecord,
  refusedWrite,
  segmentId,
  segmentWrite,
} from './records'

/** The head's standing, plus the two states that are about this device rather than about the record. */
export type SyncStateName = SyncStatus | 'unknown' | 'empty'

/** What a host reads: what this device holds, as of the last completed operation. */
export interface SyncState {
  key: SyncKey
  status: SyncStateName
  /** The head was read back from this device rather than written in this session. */
  recovered: boolean
  segments: { count: number; bytes: number }
  acceptedCursor?: string
  revision?: { position: string; digest: string }
  inflight?: { key: string; startedAtMs: number }
  refused?: { code: string; reason: string; atMs: number; alone?: boolean }
  savedAtMs?: number
}

export interface SyncAppendInput {
  /** base64 of one committed local batch. */
  payload: string
  /**
   * The batch's stable id. The same id again is the same batch, not a second one: a shared database answers
   * a commit again when the page holding the file goes, and a caller that retries keeps its id.
   */
  id?: string
  /**
   * The domain's own records that this batch makes durable (a layout checkpoint, a draft record): committed
   * in the same batch as the segment, so a crash cannot leave the checkpoint without its outbox entry.
   */
  together?: StoreWrite[]
  /**
   * This batch REPLACES material the authority refused, so the refusal no longer stands and a later cycle
   * may push again.
   *
   * Only a domain whose batch is a whole value on its own can say that: a save that carries the record it
   * replaces (the `revisioned` layout) is judged on its own bytes. A CRDT batch is a delta on top of what
   * is held, so it carries the refused operations with it and cannot be judged apart from them: left
   * unsaid, the refusal stands and every later batch is kept beside it.
   */
  supersedes?: boolean
}

/** When the held segments are folded into the base. */
export interface SyncCoalesce {
  segments?: number
  bytes?: number
}

/**
 * How long a cycle waits before trying again after an answer it could not read (a lost reply, a server that
 * could not answer). The first wait is `baseMs`, each later one doubles up to `maxMs`, and a cycle that is
 * answered clears the wait: a server that comes back is not kept at arm's length by an old failure.
 */
export interface SyncBackoff {
  baseMs?: number
  maxMs?: number
}

export interface SyncOptions<T = unknown> {
  /** The account's store, given by the host: this module never opens a database of its own. */
  store: LocalStore
  adapter: SyncDomainAdapter<T>
  now?: () => number
  newKey?: () => string
  coalesce?: SyncCoalesce
  /** Pull-and-retry rounds one flush may spend on head conflicts. */
  attempts?: number
  backoff?: SyncBackoff
  /** Override the device's local critical section (for non-browser hosts and tests). */
  lock?: <R>(name: string, task: () => Promise<R>) => Promise<R>
}

export interface Sync {
  /**
   * Reads what the device holds and checks that every segment it lists is there. Sends nothing: restored
   * material is restored, never pushed. Answers a refusal when a record is not one this version can read.
   */
  open: () => Promise<Outcome<SyncState>>
  /** The state as of the last completed operation; `unknown` before `open`. */
  state: () => SyncState
  /** One durable outbox append, with the records whose saving it makes durable. */
  append: (input: SyncAppendInput) => Promise<Outcome<SyncState>>
  /**
   * Puts what this device kept back into the live document: the base folded with the held segments. Sends
   * nothing. A host calls this after `open` on a device whose live document did not survive the reload; the
   * restored bytes are still unpushed, and only an explicit `flush` sends them.
   */
  restore: () => Promise<Outcome<SyncState>>
  /**
   * Takes the authority's head, which the host has just read, as the base of this device's copy. Sends
   * nothing, and never replaces batches this device holds. A device that only ever appended could not
   * restore them otherwise: a batch is a delta, and the history it is a delta from is this base.
   */
  adopt: (revision?: SyncRevision) => Promise<Outcome<SyncState>>
  /**
   * Reads the authority's head into this device without sending anything: what a surface calls to see
   * another client's work where the transport offers no subscription.
   */
  poll: () => Promise<Outcome<SyncState>>
  /**
   * One protocol cycle: pull where the head says it must, freeze, push once, record the answer. A cycle that
   * follows an answer it could not read waits out the backoff first, and answers without sending anything.
   */
  flush: () => Promise<Outcome<SyncState>>
  /** One atomic mutate: fold the held segments into the base, leaving none. */
  coalesce: () => Promise<Outcome<SyncState>>
  /**
   * Gives a refusal a second look, once: material the server refused as one push (an older version of this device
   * sent changes together that must be judged apart) goes back to pending, to be sent apart by the next flush. A
   * refusal of a single segment that cannot be taken apart stands: only its owner decides it. Sends nothing.
   */
  retryRefused: () => Promise<Outcome<SyncState>>
  /** Forgets the head and its segments on this device. Refused material stays, unread, for its owner. */
  discard: () => Promise<Outcome<SyncState>>
  /** Closes the database if this core's store opened it. */
  dispose: () => Promise<void>
}

const DEFAULT_SEGMENTS = 64
const DEFAULT_BYTES = 1 << 20
const DEFAULT_ATTEMPTS = 3
const DEFAULT_BACKOFF_MS = 500
const DEFAULT_MAX_BACKOFF_MS = 30_000

export function createSync<T>(options: SyncOptions<T>): Sync {
  const { store, adapter } = options
  const now = options.now ?? Date.now
  const newKey = options.newKey ?? (() => crypto.randomUUID())
  const maxSegments = options.coalesce?.segments ?? DEFAULT_SEGMENTS
  const maxBytes = options.coalesce?.bytes ?? DEFAULT_BYTES
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS
  const backoffBaseMs = options.backoff?.baseMs ?? DEFAULT_BACKOFF_MS
  const backoffMaxMs = options.backoff?.maxMs ?? DEFAULT_MAX_BACKOFF_MS
  const key: SyncKey = {
    tenant: adapter.scope.tenant,
    kind: adapter.kind,
    recordId: adapter.recordId,
  }
  const headIdOf = headId(key)
  const lockName = JSON.stringify([
    'theorem-sync',
    adapter.scope.account,
    headIdOf,
  ])
  const segmentIdOf = (id: string) => segmentId(key, id)

  let head: SyncHead | undefined
  let loaded = false
  let recovered = false
  /** Why this device stopped taking writes for its account, once a commit said the account is gone. */
  let stopped: string | undefined
  let queue: Promise<unknown> = Promise.resolve()
  /** When this device may try again after an answer it could not read, and how many such answers it has had. */
  let retryAtMs = 0
  let lost = 0
  /** While a refused push is being taken apart: the most segments the next push may carry (`delivery`'s limit). */
  let maxTake: number | undefined

  /** One local decision at a time per device record. Never hold it over a network call. */
  function serial<TResult>(task: () => Promise<TResult>): Promise<TResult> {
    const run = () => {
      if (options.lock) return options.lock(lockName, task)
      const locks = globalThis.navigator?.locks
      // Shared OPFS itself requires Web Locks. A non-sharing host only needs
      // this core's serialization, or may supply its own lock.
      return locks ? locks.request(lockName, task) : task()
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return next
  }

  function view(): SyncState {
    const held = head
    return {
      key,
      status: !loaded
        ? 'unknown'
        : !held
          ? 'empty'
          : // A head written before this session began says `inflight`, but the answer was lost with
            // that session: what this device knows is that the push is uncertain.
            held.status === 'inflight' && recovered
            ? 'uncertain'
            : held.status,
      recovered,
      segments: {
        count: held?.segmentCount ?? 0,
        bytes: held?.segmentBytes ?? 0,
      },
      ...(held?.acceptedCursor !== undefined
        ? { acceptedCursor: held.acceptedCursor }
        : {}),
      ...(held?.revisionPosition !== undefined &&
      held.revisionDigest !== undefined
        ? {
            revision: {
              position: held.revisionPosition,
              digest: held.revisionDigest,
            },
          }
        : {}),
      ...(held?.inflight !== undefined
        ? {
            inflight: {
              key: held.inflight.key,
              startedAtMs: held.inflight.startedAtMs,
            },
          }
        : {}),
      ...(held?.refused !== undefined ? { refused: held.refused } : {}),
      ...(held !== undefined ? { savedAtMs: held.savedAtMs } : {}),
    }
  }

  /** The state as an answer: a cycle that ran and changed nothing is still an answer, not a failure. */
  const here = (): Outcome<SyncState> => ({
    outcome: 'accepted',
    value: view(),
  })

  /** What every later call answers once the device belongs to another account. */
  const gone = (): Outcome<never> => ({
    outcome: 'refused',
    code: 'account_changed',
    reason: stopped ?? 'Another account is signed in',
  })

  async function load(): Promise<Outcome<SyncHead | undefined>> {
    if (stopped !== undefined) return gone()
    if (loaded) return { outcome: 'accepted', value: head }
    const done = holds(await readRecord(store, headIdOf, decodeHead))
    if (done.outcome !== 'accepted') return done
    head = done.value
    recovered = done.value !== undefined
    loaded = true
    return done
  }

  /** Any call the store answers `account_changed` stops this core for good, read or write. */
  function holds<TResult>(done: Outcome<TResult>): Outcome<TResult> {
    if (done.outcome === 'refused' && done.code === 'account_changed') {
      stopped = done.reason
    }
    return done
  }

  /** The head as the device has it now, deciding a commit whose answer was lost. */
  async function refresh(): Promise<Outcome<SyncHead | undefined>> {
    const done = holds(await readRecord(store, headIdOf, decodeHead))
    if (done.outcome !== 'accepted') return done
    head = done.value
    loaded = true
    return done
  }

  /**
   * The head as it stands right now, before a decision is made from it.
   *
   * A device's store is shared by every tab of the app: another one can append, freeze or retire between
   * this core's last read and this operation. Deciding on the cached copy would then write a head that
   * forgets the other tab's work, so every operation that reads-then-writes re-reads first. (The write
   * itself still races another tab's; narrowing that window is the per-record lock, below.)
   */
  async function fresh(): Promise<Outcome<SyncHead | undefined>> {
    return await refresh()
  }

  /** Every segment of one list, in its order: a missing one is a gap, not an empty list. */
  async function readSegments(
    refs: SyncSegmentRef[],
  ): Promise<Outcome<SyncSegment[]>> {
    const segments: SyncSegment[] = []
    for (const ref of refs) {
      const done = await readRecord(store, segmentIdOf(ref.id), (properties) =>
        decodeSegment(properties, ref.id),
      )
      if (done.outcome !== 'accepted') return done
      if (!done.value) {
        return {
          outcome: 'refused',
          code: 'checkpoint_corrupt',
          reason: `The sync head lists a segment this device does not have (${ref.id})`,
        }
      }
      segments.push(done.value)
    }
    return { outcome: 'accepted', value: segments }
  }

  /** One commit: the head and whatever else the decision retires or makes durable. */
  async function commit(
    next: SyncHead,
    retires: string[] = [],
    together: StoreWrite[] = [],
  ): Promise<Outcome<undefined>> {
    const done = await write({
      ...(retires.length > 0 ? { delete: retires } : {}),
      upsert: [headWrite(key, next), ...together],
    })
    if (done.outcome === 'accepted') head = next
    return done
  }

  /** Every write goes through here, so the store saying the account is gone stops this core for good. */
  async function write(batch: {
    delete?: string[]
    upsert?: StoreWrite[]
  }): Promise<Outcome<undefined>> {
    return holds(await store.writeBatch(batch))
  }

  async function open(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await load()
      if (done.outcome !== 'accepted') return done
      if (!done.value) return here()
      const segments = await readSegments(done.value.segments)
      if (segments.outcome !== 'accepted') return segments
      return here()
    })
  }

  /**
   * The device may hold an append whose answer was lost. Reading the head back decides it - the segment is
   * listed or it is not - and either way the caller's next attempt reuses the same id.
   */
  async function append(input: SyncAppendInput): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      const segment: SyncSegment = {
        id: input.id ?? newSegmentId(),
        payload: input.payload,
        bytes: base64Bytes(input.payload),
        atMs: now(),
      }
      const listed = held?.segments.some((entry) => entry.id === segment.id)
      const segments = listed
        ? (held as SyncHead).segments
        : [...(held?.segments ?? []), { id: segment.id, bytes: segment.bytes }]
      // A refusal stands until its owner decides (D8). A new local batch that
      // depends on the refused operations cannot be judged apart from them, so
      // the head keeps saying what happened rather than turning itself back to
      // `pending` -- which would re-send the declined material on the next
      // keystroke. The batch itself is still kept: it is the person's work, and
      // it is what a recovery would carry.
      const setAside = held?.refused !== undefined && input.supersedes !== true
      const next: SyncHead = {
        ...(held ?? {}),
        // A push that is out stays out: the head still has to say a delivery is in flight.
        status: setAside
          ? 'refused'
          : held?.inflight !== undefined
            ? 'inflight'
            : 'pending',
        segments,
        segmentCount: segments.length,
        segmentBytes: segments.reduce((sum, entry) => sum + entry.bytes, 0),
        savedAtMs: now(),
      }
      if (!setAside) delete next.refused
      const written = await write({
        upsert: [
          segmentWrite(key, segment),
          headWrite(key, next),
          ...(input.together ?? []),
        ],
      })
      if (written.outcome === 'accepted') {
        head = next
      } else if (written.outcome === 'uncertain') {
        // The commit may or may not have landed. Read it back rather than guess, and keep the same id.
        const again = await refresh()
        if (
          again.outcome === 'accepted' &&
          again.value?.segments.some((entry) => entry.id === segment.id)
        ) {
          return await maybeCoalesce()
        }
        return written
      } else {
        return written
      }
      return await maybeCoalesce()
    })
  }

  /**
   * The recovered copy, folded: the base and every held segment in commit order. This is what `restore`
   * hands to the live document.
   */
  async function restore(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      if (!held) return here()
      const segments = await readSegments(held.segments)
      if (segments.outcome !== 'accepted') return segments
      if (held.baseB64 === undefined && segments.value.length === 0)
        return here()
      try {
        await adapter.restore(
          await adapter.fold(
            held.baseB64,
            segments.value.map((segment) => segment.payload),
          ),
        )
      } catch (error) {
        return { outcome: 'failed', reason: readableReason(error) }
      }
      return here()
    })
  }

  /**
   * The device has read the authority's head: that state is what its recoverable copy is based on,
   * at the revision it was read at.
   *
   * Nothing is sent. A device whose head lists batches of its own keeps them: its copy is a state of
   * its own and is not replaced by the head. This is what makes a first batch restorable: a batch is a
   * delta, and a copy with no base is a delta whose history the device never kept.
   */
  async function adopt(revision?: SyncRevision): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      if (
        held !== undefined &&
        (held.status !== 'idle' ||
          held.segments.length > 0 ||
          (held.revisionPosition !== undefined &&
            (revision === undefined ||
              BigInt(held.revisionPosition) >=
                BigInt(positionOf(revision.position)))))
      ) {
        return here()
      }
      let base: string
      try {
        base = await adapter.fold(undefined, [await adapter.snapshot()])
      } catch (error) {
        return { outcome: 'failed', reason: readableReason(error) }
      }
      const cursor = adapter.cursor()
      const next: SyncHead = {
        status: 'idle',
        baseB64: base,
        segments: [],
        segmentCount: 0,
        segmentBytes: 0,
        savedAtMs: now(),
        ...(cursor !== undefined ? { acceptedCursor: cursor } : {}),
        ...(revision !== undefined
          ? {
              revisionPosition: positionOf(revision.position),
              revisionDigest: revision.digest,
            }
          : {}),
      }
      const written = await commit(next)
      return written.outcome === 'accepted' ? here() : written
    })
  }

  /**
   * Reads the authority's head into this device: inbound bytes are applied to the live document and
   * folded into its copy, and nothing is sent. This is how a device with nothing to push learns what
   * another client did, where the transport offers no subscription.
   */
  async function poll(): Promise<Outcome<SyncState>> {
    const viewed = await serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      // A frozen push is the authority's to answer before anything is read over
      // it: the answer is what says whether its bytes landed.
      // Refused material is its owner's to decide (D8). Reading the head over it
      // would re-open the batches the authority declined, and the next cycle
      // would send them again.
      return {
        outcome: 'accepted' as const,
        value:
          held?.inflight !== undefined || held?.status === 'refused'
            ? undefined
            : held,
      }
    })
    if (viewed.outcome !== 'accepted') return viewed
    if (!viewed.value) return here()
    const pulled = await pullToHead(viewed.value)
    return pulled.at ? here() : pulled.answer
  }

  /** Coalesce when the held segments are over the threshold. `foldHeld` decides whether it may. */
  async function maybeCoalesce(): Promise<Outcome<SyncState>> {
    const read = await fresh()
    if (read.outcome !== 'accepted') return read
    const held = head
    if (!held) return here()
    if (held.segmentCount < maxSegments && held.segmentBytes < maxBytes) {
      return here()
    }
    return await foldHeld({})
  }

  /**
   * One atomic mutate: every segment the head lists is folded into the base and retired in the same commit
   * that replaces the base. There is no moment when the segments are gone and the base does not hold them,
   * which is why a crash on either side of a coalesce still reconstructs.
   */
  async function foldHeld(update: {
    /** base64 the pull delivered: folded with the base, before the held segments. */
    payload?: string
    cursor?: string
    revision?: SyncRevision
    status?: SyncStatus
  }): Promise<Outcome<SyncState>> {
    // Folded on the head as it stands, not on the one captured before a pull: another tab may have
    // appended or retired in between, and a head that is gone stays gone.
    const read = await fresh()
    if (read.outcome !== 'accepted') return read
    const held = head
    if (held === undefined) return here()
    // Nothing is folded under a frozen push: its bytes cover the segments listed when it was frozen and no
    // others, so a fold here would leave the base holding bytes the frozen payload cannot account for.
    if (held.inflight !== undefined) return here()
    if (
      held.status === 'refused' ||
      (key.kind === 'revisioned' && held.status !== 'idle')
    )
      return here()
    const segments = await readSegments(held.segments)
    if (segments.outcome !== 'accepted') return segments
    // Everything the fold takes, oldest first: the pulled bytes, then the batches this device committed.
    // The base is only ever what `fold` answered - never the payload as it arrived - so a base is a whole
    // state (a snapshot) whatever the wire carried.
    const parts = [
      ...(update.payload !== undefined ? [update.payload] : []),
      ...segments.value.map((segment) => segment.payload),
    ]
    let base = held.baseB64
    if (parts.length > 0) {
      try {
        base = await adapter.fold(base, parts)
      } catch (error) {
        return { outcome: 'failed', reason: readableReason(error) }
      }
    }
    const position =
      update.revision !== undefined
        ? positionOf(update.revision.position)
        : held.revisionPosition
    const digest =
      update.revision !== undefined
        ? update.revision.digest
        : held.revisionDigest
    const next: SyncHead = {
      status: update.status ?? (held.status === 'idle' ? 'idle' : 'pending'),
      segments: [],
      segmentCount: 0,
      segmentBytes: 0,
      savedAtMs: now(),
      ...(base !== undefined ? { baseB64: base } : {}),
      ...(update.cursor !== undefined
        ? { acceptedCursor: update.cursor }
        : held.acceptedCursor !== undefined
          ? { acceptedCursor: held.acceptedCursor }
          : {}),
      ...(position !== undefined && digest !== undefined
        ? { revisionPosition: position, revisionDigest: digest }
        : {}),
    }
    const done = await commit(
      next,
      held.segments.map((entry) => segmentIdOf(entry.id)),
    )
    return done.outcome === 'accepted' ? here() : done
  }

  /**
   * What bringing this device to the server's head answered: `at` when it is there, and the cycle's
   * answer when it is not.
   */
  type Pulled = { at: true } | { at: false; answer: Outcome<SyncState> }

  /**
   * A pull, then the fold that makes this device's recoverable copy agree with the server's head. `since` is
   * always the stored `acceptedCursor`; a server that no longer holds it is asked for a bootstrap and the
   * new cursor replaces it. Nothing local is dropped: the held segments are folded, not discarded.
   *
   * A pull that could not be answered leaves the device where it was: the caller must not go on to push,
   * because the head it would name is the one it just failed to read.
   */
  async function pullToHead(held: SyncHead): Promise<Pulled> {
    let answered: SyncPull<T>
    try {
      if (held.baseB64 !== undefined && held.acceptedCursor !== undefined) {
        await adapter.applyCheckpoint?.(held.baseB64, held.acceptedCursor)
      }
    } catch (error) {
      return {
        at: false,
        answer: { outcome: 'failed', reason: readableReason(error) },
      }
    }
    try {
      answered = await adapter.pull(
        held.acceptedCursor !== undefined ? { since: held.acceptedCursor } : {},
      )
    } catch (error) {
      const why = adapter.classify(error, 'pull')
      if (why.class !== 'stale_cursor') return await failedPull(why, held)
      try {
        answered = await adapter.pull({})
      } catch (bootstrap) {
        return await failedPull(adapter.classify(bootstrap, 'pull'), held)
      }
    }
    // Inbound bytes are remote by transport definition: applied to the live document, never committed here.
    if (answered.remote !== undefined) {
      try {
        await adapter.applyRemote(answered.remote)
      } catch (error) {
        return {
          at: false,
          answer: { outcome: 'failed', reason: readableReason(error) },
        }
      }
    }
    // The pull was asked for the head this device had; that head must still be the one it has. Another
    // tab may have accepted a delivery or frozen one while the answer was in flight, and folding this
    // answer's cursor over that would record a state the device is no longer at. Only batches appended
    // onto the same head are allowed through: they are held work, not a different state.
    return serial(async () => {
      const moved = await fresh()
      if (moved.outcome !== 'accepted') return { at: false, answer: moved }
      if (!sameReadBase(head, held)) return { at: false, answer: here() }
      const folded = await foldHeld({
        ...(answered.payload !== undefined
          ? { payload: answered.payload }
          : {}),
        cursor: answered.cursor,
        ...(answered.revision !== undefined
          ? { revision: answered.revision }
          : {}),
      })
      return folded.outcome === 'accepted'
        ? { at: true }
        : { at: false, answer: folded }
    })
  }

  function sameReadBase(
    current: SyncHead | undefined,
    captured: SyncHead,
  ): boolean {
    return (
      current !== undefined &&
      current.status !== 'refused' &&
      current.acceptedCursor === captured.acceptedCursor &&
      current.revisionPosition === captured.revisionPosition &&
      current.revisionDigest === captured.revisionDigest &&
      current.inflight?.key === captured.inflight?.key
    )
  }

  /**
   * A pull that could not be answered: recorded as the cycle's answer, and a server that may come back
   * is left alone for the backoff rather than asked again at once.
   */
  async function failedPull(
    why: SyncRefusal,
    captured: SyncHead,
  ): Promise<Pulled> {
    // The read was asked for the head this device had. If that head is gone or moved while the answer
    // was out, the failure is not this device's to record: another tab has already decided its own.
    return serial(async () => {
      const read = await fresh()
      if (read.outcome !== 'accepted') return { at: false, answer: read }
      if (!sameReadBase(head, captured)) return { at: false, answer: here() }
      if (why.class === 'uncertain' || why.class === 'retry') holdOff()
      return { at: false, answer: await record(why) }
    })
  }

  /**
   * An attempt's answer, recorded in one commit. This is the boundary a crash can fall on either side of.
   * The head is read again first: batches committed while the push was out are not in its frozen bytes and
   * have to stay held.
   */
  async function accept(
    inflight: SyncInflight,
    answered: SyncPushResult,
  ): Promise<Outcome<SyncState>> {
    const again = await refresh()
    if (again.outcome !== 'accepted' || !again.value) {
      return {
        outcome: 'uncertain',
        reason:
          'The push was answered but the device could not be read back to record it',
      }
    }
    const held = again.value
    // The answer is only this device's to record while the head still names the
    // delivery it answers. Another tab may have frozen (or accepted) its own in
    // the meantime, and recording this one over that would retire the other tab's
    // batches under a cursor they never contributed to.
    if (held.inflight?.key !== inflight.key) {
      // Unless it is the same delivery, answered twice: a retry after a crash
      // between the answer and the record it makes leaves exactly this, and the
      // cursor it named is the head's.
      if (
        held.inflight === undefined &&
        held.acceptedCursor === answered.cursor
      ) {
        return here()
      }
      return {
        outcome: 'uncertain',
        reason:
          'The head this device holds is not the one this delivery was frozen on',
      }
    }
    inflight = held.inflight ?? inflight
    const reached = inflight.through
    let dropped = 0
    if (reached !== undefined) {
      const at = held.segments.findIndex((entry) => entry.id === reached)
      if (at < 0) {
        return {
          outcome: 'refused',
          code: 'checkpoint_corrupt',
          reason: `The held push covers a segment this device does not list (${reached})`,
        }
      }
      dropped = at + 1
    }
    const kept = held.segments.slice(dropped)
    // What the copy gains is the segments the push covered, folded into the base in the same commit that
    // retires them: the frozen bytes are what went on the wire — for a CRDT, the delta from the cursor they
    // were exported from — and hold only what this device did not already have.
    let base = held.baseB64
    if (dropped > 0) {
      const covered = await readSegments(held.segments.slice(0, dropped))
      if (covered.outcome !== 'accepted') return covered
      try {
        base = await adapter.fold(
          base,
          covered.value.map((segment) => segment.payload),
        )
      } catch (error) {
        return { outcome: 'failed', reason: readableReason(error) }
      }
    }
    const next: SyncHead = {
      ...(base !== undefined ? { baseB64: base } : {}),
      acceptedCursor: answered.cursor,
      // Parts the push did not carry are still unsent, whatever segments are left.
      status: kept.length > 0 || inflight.more === true ? 'pending' : 'idle',
      segments: kept,
      segmentCount: kept.length,
      segmentBytes: kept.reduce((sum, entry) => sum + entry.bytes, 0),
      savedAtMs: now(),
      // A revision the server did not name is not known: a stale pair would be a wrong precondition.
      ...(answered.revision !== undefined
        ? {
            revisionPosition: positionOf(answered.revision.position),
            revisionDigest: answered.revision.digest,
          }
        : {}),
    }
    const done = await commit(
      next,
      held.segments.slice(0, dropped).map((entry) => segmentIdOf(entry.id)),
    )
    if (done.outcome === 'accepted') return await maybeCoalesce()
    // The server answered but this device could not record it: whether it holds the bytes is not known
    // here, and the frozen key stays, so the next attempt is the same delivery rather than a new one.
    return {
      outcome: 'uncertain',
      reason: `The push was answered but this device could not record it: ${done.reason}`,
    }
  }

  /**
   * What a failed attempt leaves behind. Nothing here resends anything on its own.
   *
   * `sent` is the delivery the answer belongs to. A failure that arrives after the head has moved on (the
   * tab that froze it recorded a new one, or its delivery was answered) must not reach into the head:
   * clearing a replacement key or relabelling its status would strand or misreport another tab's work.
   */
  async function record(
    why: SyncRefusal,
    sent?: SyncInflight,
  ): Promise<Outcome<SyncState>> {
    if (why.class === 'retry') return here()
    const read = await fresh()
    if (read.outcome !== 'accepted') return read
    const held = head
    if (!held) return here()
    const mine = sent === undefined || held.inflight?.key === sent.key
    if (!mine) return await retain(why, sent)
    if (why.class === 'uncertain') {
      // The key and the bytes stay frozen: sending them again cannot apply anything twice.
      return await commit({
        ...held,
        status: 'uncertain',
        savedAtMs: now(),
      }).then(async (done) => (done.outcome === 'accepted' ? here() : done))
    }
    if (why.class === 'conflict' || why.class === 'stale_cursor') {
      const next: SyncHead = { ...held, status: 'conflicted', savedAtMs: now() }
      delete next.inflight
      if (why.class === 'stale_cursor') {
        // A cursor the server no longer holds is not a cursor: forgetting it makes the next pull a
        // bootstrap, which answers with both the state and the revision pair the retry has to name.
        delete next.acceptedCursor
        delete next.revisionPosition
        delete next.revisionDigest
      }
      return await commit(next).then((done) =>
        done.outcome === 'accepted' ? here() : done,
      )
    }
    // A push the domain says is one part (one change) that was refused stands: nothing smaller can be sent.
    const covered = held.inflight?.parts
    const summary = {
      code: why.code ?? 'sync_refused',
      reason: why.reason,
      atMs: now(),
      ...(covered === 1 ? { alone: true } : {}),
    }
    const next: SyncHead = {
      ...held,
      status: 'refused',
      refused: summary,
      savedAtMs: now(),
    }
    delete next.inflight
    // The material itself is retained whole, beside the head, so its owner can decide what becomes of it.
    const retained: SyncRefused[] =
      held.inflight !== undefined
        ? [{ ...summary, inflight: held.inflight }]
        : []
    const done = await write({
      upsert: [
        headWrite(key, next),
        ...retained.map((refused) => refusedWrite(key, refused)),
      ],
    })
    if (done.outcome !== 'accepted') return done
    head = next
    return here()
  }

  /**
   * A failure for material the head no longer names: what the authority refused is still kept whole (it is
   * this device's work and nobody else's record covers it), and the head is left exactly as another tab
   * left it -- no status, no key, no cursor of ours lands on it.
   */
  async function retain(
    why: SyncRefusal,
    sent: SyncInflight | undefined,
  ): Promise<Outcome<SyncState>> {
    if (why.class !== 'refused' || sent === undefined) return here()
    const summary = {
      code: why.code ?? 'sync_refused',
      reason: why.reason,
      atMs: now(),
    }
    const done = await write({
      upsert: [refusedWrite(key, { ...summary, inflight: sent })],
    })
    return done.outcome === 'accepted' ? here() : done
  }

  /**
   * The bytes a push carries and the key it goes under, frozen on the device before the first attempt. A
   * head that already holds a frozen push reuses it verbatim: the same key and the same bytes.
   *
   * The bytes are the STORED batches -- the base and exactly the segments this freeze names (`delivery`)
   * -- so the push delivers what accepting it will retire, and nothing it will not. That is what keeps one
   * device's tabs honest to each other: a tab's live document may hold operations no batch of this
   * device's covers, and freezing those would deliver them and then retire another owner's segments under
   * a cursor they never contributed to. A `revisioned` domain is frozen from its own live value, which IS
   * its batch.
   */
  async function prepare(): Promise<Outcome<SyncInflight | undefined>> {
    // The freeze is the decision that must be made on the device's head as it
    // stands: a tab that froze from a stale one could name a `through` this
    // device no longer lists. A head that is gone (another tab discarded it) is
    // gone: reviving the copy this core remembers would resurrect it.
    const read = await fresh()
    if (read.outcome !== 'accepted') return read
    const held = head
    // Nothing left to freeze: another tab discarded the record.
    if (held === undefined) return { outcome: 'accepted', value: undefined }
    if (held.inflight) return { outcome: 'accepted', value: held.inflight }
    let carried: SyncPending
    try {
      if (adapter.delivery !== undefined) {
        const stored = await readSegments(held.segments)
        if (stored.outcome !== 'accepted') return stored
        carried = await adapter.delivery(
          held.baseB64,
          stored.value.map((segment) => segment.payload),
          held.acceptedCursor,
          maxTake,
        )
      } else if (adapter.kind === 'crdt') {
        return {
          outcome: 'failed',
          reason:
            'This domain freezes only its live document, so a push could deliver operations the device never kept',
        }
      } else {
        // A whole-value domain needs no fold: the batch it delivers is the last
        // value this device stored for the record, which is the one the push
        // replaces. Never the live value, which may be another owner's.
        const last = held.segments.at(-1)
        if (last === undefined) {
          return {
            outcome: 'failed',
            reason:
              'This device holds no stored value of the record to deliver',
          }
        }
        const stored = await readSegments([last])
        if (stored.outcome !== 'accepted') return stored
        carried = { payload: stored.value[0]!.payload }
      }
    } catch (error) {
      return { outcome: 'failed', reason: readableReason(error) }
    }
    // The segments the bytes carry: all of them, unless the domain or a refused push taken apart said fewer.
    const covers = Math.min(held.segments.length, carried.covers ?? held.segments.length)
    const through = held.segments[covers - 1]?.id
    const inflight: SyncInflight = {
      key: newKey(),
      payload: carried.payload,
      ...(carried.cursorAfter !== undefined
        ? { cursorAfter: carried.cursorAfter }
        : {}),
      ...(held.revisionPosition !== undefined &&
      held.revisionDigest !== undefined
        ? {
            expectedPosition: held.revisionPosition,
            expectedDigest: held.revisionDigest,
          }
        : {}),
      ...(through !== undefined ? { through } : {}),
      ...(carried.parts !== undefined ? { parts: carried.parts } : {}),
      ...(carried.more === true ? { more: true } : {}),
      startedAtMs: now(),
    }
    const next: SyncHead = {
      ...held,
      status: 'inflight',
      inflight,
      savedAtMs: now(),
    }
    const done = await commit(next)
    if (done.outcome !== 'accepted') return done
    return { outcome: 'accepted', value: inflight }
  }

  /**
   * A frozen push of several segments that the server refused is thawed, so the next freeze can carry fewer: how
   * many it may carry, half of what this one did. Undefined for a push of one segment (nothing to take apart), or
   * one this head no longer names.
   */
  async function takeApart(sent: SyncInflight): Promise<number | undefined> {
    const read = await fresh()
    if (read.outcome !== 'accepted') return undefined
    const held = head
    if (!held || held.inflight?.key !== sent.key) return undefined
    const parts = partsOf(held, sent)
    // One part is the smallest push; and a domain that does not take the limit would be asked for ever.
    if (parts <= 1 || (maxTake !== undefined && parts > maxTake)) return undefined
    const next: SyncHead = { ...held, status: 'pending', savedAtMs: now() }
    delete next.inflight
    const done = await commit(next)
    return done.outcome === 'accepted' ? Math.floor(parts / 2) : undefined
  }

  /** What a frozen push is made of: the parts the domain says it carries, else the segments it covers. */
  function partsOf(held: SyncHead, sent: SyncInflight): number {
    if (sent.parts !== undefined) return sent.parts
    return sent.through === undefined ? 0 : held.segments.findIndex((entry) => entry.id === sent.through) + 1
  }

  async function retryRefused(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      if (!held || held.status !== 'refused' || held.refused?.alone === true || held.segments.length < 1) return here()
      const next: SyncHead = { ...held, status: 'pending', savedAtMs: now() }
      delete next.refused
      const written = await commit(next)
      return written.outcome === 'accepted' ? here() : written
    })
  }

  /** What a flush does next, decided with the records held still. */
  type Step =
    /** Nothing is sent: this is the cycle's answer. */
    | { kind: 'done'; answer: Outcome<SyncState> }
    | { kind: 'pull'; head: SyncHead }
    | { kind: 'send'; inflight: SyncInflight }

  /** Read the head, pull when a conflict says to, and freeze the bytes - all before anything leaves. */
  async function prepareStep(): Promise<Step> {
    const done = await fresh()
    if (done.outcome !== 'accepted') return { kind: 'done', answer: done }
    if (stopped !== undefined) return { kind: 'done', answer: gone() }
    const held = head
    if (!held) return { kind: 'done', answer: here() }
    // Refused material is retained for its owner to decide (D8): a flush never resends it.
    if (held.status === 'refused') return { kind: 'done', answer: here() }
    // Nothing held: the server accepted everything local, so there is no push to make.
    if (held.status === 'idle') return { kind: 'done', answer: here() }
    if (held.status === 'conflicted') return { kind: 'pull', head: held }
    const prepared = await prepare()
    if (prepared.outcome !== 'accepted') {
      return { kind: 'done', answer: prepared }
    }
    if (prepared.value === undefined) {
      return { kind: 'done', answer: here() }
    }
    return { kind: 'send', inflight: prepared.value }
  }

  /**
   * One protocol cycle. The device is only held still while a decision is recorded: the push itself is
   * awaited with the queue free, so a batch committed while it is out is written at once rather than after
   * a round trip, and is kept as the next push's work.
   */
  async function flushOnce(): Promise<Outcome<SyncState>> {
    for (let round = 0; round < attempts; round++) {
      let step = await serial(prepareStep)
      if (step.kind === 'pull') {
        const pulled = await pullToHead(step.head)
        if (!pulled.at) return pulled.answer
        step = await serial(prepareStep)
        if (step.kind === 'pull') continue
      }
      if (step.kind === 'done') {
        // Nothing was sent: whatever was lost before does not hold this cycle back any longer.
        settled()
        return step.answer
      }
      const { inflight } = step
      let answered: SyncPushResult
      try {
        answered = await adapter.push({
          key: inflight.key,
          payload: inflight.payload,
          ...(inflight.cursorAfter !== undefined
            ? { cursorAfter: inflight.cursorAfter }
            : {}),
          ...(inflight.expectedPosition !== undefined &&
          inflight.expectedDigest !== undefined
            ? {
                expected: {
                  position: inflight.expectedPosition,
                  digest: inflight.expectedDigest,
                },
              }
            : {}),
        })
      } catch (error) {
        const why = adapter.classify(error, 'push')
        // Several segments refused together may each be fine alone (the server judges a push as a whole): the
        // push is halved and sent again under new keys, down to one segment, and only a segment refused alone is
        // a refusal.
        if (why.class === 'refused') {
          const half = await serial(() => takeApart(inflight))
          if (half !== undefined) {
            maxTake = half
            round -= 1
            continue
          }
        }
        // The answer belongs to the delivery that was sent: a failure that
        // arrives after the head moved on must not reach into it.
        maxTake = undefined
        const kept = await serial(() => record(why, inflight))
        if (kept.outcome !== 'accepted') return kept
        // A conflict is answered by pulling to the head and retrying under a new key.
        if (why.class === 'conflict' || why.class === 'stale_cursor') continue
        // The bytes may be on the server already: wait before sending the same key and bytes again.
        if (why.class === 'uncertain' || why.class === 'retry') holdOff()
        return kept
      }
      settled()
      const accepted = await serial(() => accept(inflight, answered))
      // What is left of a push that was taken apart, or that a domain sent in parts, goes on at once.
      const goOn = accepted.outcome === 'accepted' && head !== undefined && head.status === 'pending' && (maxTake !== undefined || inflight.more === true)
      if (goOn) {
        if (maxTake !== undefined) maxTake *= 2
        round -= 1
        continue
      }
      maxTake = undefined
      return accepted
    }
    // Every round was spent on conflicts: the head says so, and the next flush pulls again.
    settled()
    return here()
  }

  let flushing: Promise<Outcome<SyncState>> | undefined

  /** A cycle was answered: the next one may try at once, however many were lost before it. */
  function settled(): void {
    lost = 0
    retryAtMs = 0
  }

  /** An answer may be lost: wait before sending the same bytes under the same key again. */
  function holdOff(): void {
    retryAtMs = now() + Math.min(backoffMaxMs, backoffBaseMs * 2 ** lost)
    lost += 1
  }

  /** One cycle at a time: a second caller joins the one running rather than starting another. */
  function flush(): Promise<Outcome<SyncState>> {
    if (flushing) return flushing
    // Nothing is sent while a lost answer is still recent: the frozen key stays, and so does the wait.
    if (retryAtMs > now()) return Promise.resolve(here())
    const cycle = flushOnce().finally(() => {
      if (flushing === cycle) flushing = undefined
    })
    flushing = cycle
    return cycle
  }

  async function coalesce(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      if (!head) return here()
      return await foldHeld({})
    })
  }

  async function discard(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await fresh()
      if (done.outcome !== 'accepted') return done
      const held = head
      if (!held) return here()
      const written = await write({
        delete: [
          ...held.segments.map((entry) => segmentIdOf(entry.id)),
          headIdOf,
        ],
      })
      if (written.outcome !== 'accepted') return written
      head = undefined
      return here()
    })
  }

  return {
    open,
    state: view,
    append,
    restore,
    adopt,
    poll,
    flush,
    coalesce,
    retryRefused,
    discard,
    dispose: () => store.dispose(),
  }
}
