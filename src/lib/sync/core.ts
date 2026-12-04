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
  refused?: { code: string; reason: string; atMs: number }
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
   * One protocol cycle: pull where the head says it must, freeze, push once, record the answer. A cycle that
   * follows an answer it could not read waits out the backoff first, and answers without sending anything.
   */
  flush: () => Promise<Outcome<SyncState>>
  /** One atomic mutate: fold the held segments into the base, leaving none. */
  coalesce: () => Promise<Outcome<SyncState>>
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

  /** One operation at a time per core: a second append waits rather than preparing bytes the first changed. */
  function serial<TResult>(task: () => Promise<TResult>): Promise<TResult> {
    const next = queue.then(task, task)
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
      const done = await load()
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
      const next: SyncHead = {
        ...(held ?? {}),
        // A push that is out stays out: the head still has to say a delivery is in flight.
        status: held?.inflight !== undefined ? 'inflight' : 'pending',
        segments,
        segmentCount: segments.length,
        segmentBytes: segments.reduce((sum, entry) => sum + entry.bytes, 0),
        savedAtMs: now(),
      }
      delete next.refused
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
      const done = await load()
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

  /** Coalesce when the held segments are over the threshold. `foldHeld` decides whether it may. */
  async function maybeCoalesce(): Promise<Outcome<SyncState>> {
    const held = head
    if (!held) return here()
    if (held.segmentCount < maxSegments && held.segmentBytes < maxBytes) {
      return here()
    }
    return await foldHeld(held, {})
  }

  /**
   * One atomic mutate: every segment the head lists is folded into the base and retired in the same commit
   * that replaces the base. There is no moment when the segments are gone and the base does not hold them,
   * which is why a crash on either side of a coalesce still reconstructs.
   */
  async function foldHeld(
    held: SyncHead,
    update: {
      /** base64 the pull delivered: folded with the base, before the held segments. */
      payload?: string
      cursor?: string
      revision?: SyncRevision
      status?: SyncStatus
    },
  ): Promise<Outcome<SyncState>> {
    // Nothing is folded under a frozen push: its bytes cover the segments listed when it was frozen and no
    // others, so a fold here would leave the base holding bytes the frozen payload cannot account for.
    if (held.inflight !== undefined) return here()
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
      status: update.status ?? (segments.value.length > 0 ? 'pending' : 'idle'),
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
   * A pull, then the fold that makes this device's recoverable copy agree with the server's head. `since` is
   * always the stored `acceptedCursor`; a server that no longer holds it is asked for a bootstrap and the
   * new cursor replaces it. Nothing local is dropped: the held segments are folded, not discarded.
   */
  async function pullToHead(): Promise<Outcome<SyncState>> {
    const held = head
    if (!held) return here()
    let answered: SyncPull<T>
    try {
      answered = await adapter.pull(
        held.acceptedCursor !== undefined ? { since: held.acceptedCursor } : {},
      )
    } catch (error) {
      const why = adapter.classify(error)
      if (why.class !== 'stale_cursor') return await record(why)
      try {
        answered = await adapter.pull({})
      } catch (bootstrap) {
        return await record(adapter.classify(bootstrap))
      }
    }
    // Inbound bytes are remote by transport definition: applied to the live document, never committed here.
    if (answered.remote !== undefined) {
      try {
        await adapter.applyRemote(answered.remote)
      } catch (error) {
        return { outcome: 'failed', reason: readableReason(error) }
      }
    }
    return await foldHeld(held, {
      ...(answered.payload !== undefined ? { payload: answered.payload } : {}),
      cursor: answered.cursor,
      ...(answered.revision !== undefined
        ? { revision: answered.revision }
        : {}),
      status: 'pending',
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
    inflight = again.value.inflight ?? inflight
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
      status: kept.length > 0 ? 'pending' : 'idle',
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

  /** What a failed attempt leaves behind. Nothing here resends anything on its own. */
  async function record(why: SyncRefusal): Promise<Outcome<SyncState>> {
    const held = head
    if (!held) return here()
    if (why.class === 'retry') return here()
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
    const summary = {
      code: why.code ?? 'sync_refused',
      reason: why.reason,
      atMs: now(),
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
   * The bytes a push carries and the key it goes under, frozen on the device before the first attempt. A
   * head that already holds a frozen push reuses it verbatim: the same key and the same bytes.
   */
  async function prepare(held: SyncHead): Promise<Outcome<SyncInflight>> {
    if (held.inflight) return { outcome: 'accepted', value: held.inflight }
    let carried: SyncPending
    try {
      carried = await adapter.pending(held.acceptedCursor)
    } catch (error) {
      return { outcome: 'failed', reason: readableReason(error) }
    }
    const through = held.segments.at(-1)?.id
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

  /** What a flush does next, decided with the records held still. */
  type Step =
    /** Nothing is sent: this is the cycle's answer. */
    | { kind: 'done'; answer: Outcome<SyncState> }
    | { kind: 'send'; inflight: SyncInflight }

  /** Read the head, pull when a conflict says to, and freeze the bytes - all before anything leaves. */
  async function prepareStep(): Promise<Step> {
    const done = await load()
    if (done.outcome !== 'accepted') return { kind: 'done', answer: done }
    if (stopped !== undefined) return { kind: 'done', answer: gone() }
    let held = head
    if (!held) return { kind: 'done', answer: here() }
    // Refused material is retained for its owner to decide (D8): a flush never resends it.
    if (held.status === 'refused') return { kind: 'done', answer: here() }
    // Nothing held: the server accepted everything local, so there is no push to make.
    if (held.status === 'idle') return { kind: 'done', answer: here() }
    if (held.status === 'conflicted') {
      const pulled = await pullToHead()
      if (pulled.outcome !== 'accepted') return { kind: 'done', answer: pulled }
      held = head
      if (!held) return { kind: 'done', answer: here() }
    }
    const prepared = await prepare(held)
    if (prepared.outcome !== 'accepted') {
      return { kind: 'done', answer: prepared }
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
      const step = await serial(prepareStep)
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
        const why = adapter.classify(error)
        const kept = await serial(() => record(why))
        if (kept.outcome !== 'accepted') return kept
        // A conflict is answered by pulling to the head and retrying under a new key.
        if (why.class === 'conflict' || why.class === 'stale_cursor') continue
        // The bytes may be on the server already: wait before sending the same key and bytes again.
        if (why.class === 'uncertain' || why.class === 'retry') holdOff()
        return kept
      }
      settled()
      return await serial(() => accept(inflight, answered))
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
      const done = await load()
      if (done.outcome !== 'accepted') return done
      if (!head) return here()
      return await foldHeld(head, {})
    })
  }

  async function discard(): Promise<Outcome<SyncState>> {
    return serial(async () => {
      const done = await load()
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
    flush,
    coalesce,
    discard,
    dispose: () => store.dispose(),
  }
}
