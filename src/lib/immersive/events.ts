// SOURCING: zod (an envelope is parsed before any reducer sees it). The rules
// are CONTRACTS.md C5, `theorem.immersive-events/1`: per epoch in `seq` order,
// a duplicate ignored, a gap held until it fills or a snapshot arrives, an
// older epoch dropped, and a replayed event updating the projection without
// producing an operation intent. Nothing here reaches a network or calls an
// operation: the host adapter delivers envelopes and snapshots, and it alone
// decides what to do with the intents it is handed.
import { z } from 'zod'
import { deepFreeze, isRecord, issueLines, jsonBytes } from './bounds'

export const IMMERSIVE_EVENTS_SCHEMA = 'theorem.immersive-events/1'
/** The `v` every envelope carries. A reader refuses another. */
export const IMMERSIVE_EVENTS_VERSION = 1

export const IMMERSIVE_EVENT_KINDS = [
  'message.admitted',
  'message.settled',
  'branch.created',
  'run.status',
  'artifact.changed',
  'object.selected',
] as const
export type ImmersiveEventKind = (typeof IMMERSIVE_EVENT_KINDS)[number]

/** `replay` is history re-read (rehydration, reconnect): it updates a projection and never asks for work. */
export const IMMERSIVE_EVENT_ORIGINS = ['user', 'agent', 'replay'] as const
export type ImmersiveEventOrigin = (typeof IMMERSIVE_EVENT_ORIGINS)[number]

/** The most `refs` may be, as JSON. */
export const MAX_EVENT_REFS_BYTES = 8 * 1024
/** The most `data` may be, as JSON. */
export const MAX_EVENT_DATA_BYTES = 8 * 1024
/** The most a whole envelope may be, as JSON: both maps and the header. */
export const MAX_EVENT_BYTES = 20 * 1024
/** How many out-of-order envelopes a projector holds before it asks for a snapshot instead. */
export const DEFAULT_MAX_HELD = 256

/**
 * An opaque handle as the host minted it. It is never a raw thread, branch,
 * workspace, tenant or principal ID; this pattern only bounds its shape.
 */
export const OPAQUE_HANDLE = /^[A-Za-z0-9._:~-]{1,256}$/

const opaque = z.string().regex(OPAQUE_HANDLE)
const fieldName = z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/)
const within = (limit: number) => (value: unknown) => {
  const bytes = jsonBytes(value)
  return bytes !== null && bytes <= limit
}

export const ImmersiveEventSchema = z.strictObject({
  v: z.literal(IMMERSIVE_EVENTS_VERSION),
  /** The host's opaque handle for the workspace the event belongs to. */
  workspace: opaque,
  epoch: z.int().nonnegative(),
  /** From 1 within an epoch. */
  seq: z.int().positive(),
  kind: z.enum(IMMERSIVE_EVENT_KINDS),
  origin: z.enum(IMMERSIVE_EVENT_ORIGINS),
  operationId: opaque.optional(),
  causationId: opaque.optional(),
  /** Opaque handles only, by role: `{ branch, message, run, artifact, revision, object }`. */
  refs: z
    .record(fieldName, opaque)
    .refine(
      within(MAX_EVENT_REFS_BYTES),
      `refs are at most ${MAX_EVENT_REFS_BYTES} bytes of JSON`,
    ),
  /** Kind-specific; work-projection.ts reads the kinds it knows. */
  data: z
    .record(fieldName, z.json())
    .refine(
      within(MAX_EVENT_DATA_BYTES),
      `data is at most ${MAX_EVENT_DATA_BYTES} bytes of JSON`,
    ),
})

/** A parsed envelope. Projectors hand reducers a deep-frozen one. */
export type ImmersiveEvent = Readonly<z.infer<typeof ImmersiveEventSchema>>

export type EventRejection = 'invalid_envelope' | 'unsupported_version'

export type ParsedEvent =
  | { ok: true; event: ImmersiveEvent }
  | { ok: false; reason: EventRejection; issues: ReadonlyArray<string> }

/** Parses one envelope; never throws. The result is a fresh deep-frozen object. */
export function parseImmersiveEvent(raw: unknown): ParsedEvent {
  const bytes = jsonBytes(raw)
  if (bytes === null || bytes > MAX_EVENT_BYTES) {
    return {
      ok: false,
      reason: 'invalid_envelope',
      issues: [`an envelope is JSON of at most ${MAX_EVENT_BYTES} bytes`],
    }
  }
  if (isRecord(raw) && 'v' in raw && raw.v !== IMMERSIVE_EVENTS_VERSION) {
    return {
      ok: false,
      reason: 'unsupported_version',
      issues: [
        `v: ${JSON.stringify(raw.v)} is not ${IMMERSIVE_EVENTS_VERSION}`,
      ],
    }
  }
  const parsed = ImmersiveEventSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'invalid_envelope',
      issues: issueLines(parsed.error.issues),
    }
  }
  return { ok: true, event: deepFreeze(parsed.data) }
}

/**
 * Turns a live event into the operation intents an authored binding asks for.
 * It receives only the event: it cannot read or change a projection, and what
 * it returns is a request the host checks against grants, never a call.
 */
export type IntentBinding<TIntent> = (
  event: ImmersiveEvent,
) => ReadonlyArray<TIntent>

/**
 * The intents a binding asks for on one event. A `replay` event asks for
 * none, whatever the binding says; so does a binding that throws.
 */
export function intentsFor<TIntent>(
  event: ImmersiveEvent,
  binding: IntentBinding<TIntent> | undefined,
): ReadonlyArray<TIntent> {
  if (event.origin === 'replay' || binding === undefined) return []
  try {
    return Object.freeze([...binding(event)])
  } catch {
    return []
  }
}

/**
 * Folds one event into a state. It returns the next state and nothing else:
 * there is no dispatch, no context and no intent channel. A reducer must not
 * mutate its arguments (both arrive frozen).
 */
export type EventReducer<TState> = (
  state: TState,
  event: ImmersiveEvent,
) => TState

/** What a host reads back from its own server to resume: the state as of `cursor` in `epoch`. */
export interface ProjectionSnapshot<TState> {
  epoch: number
  /** The `seq` of the last event the state includes; 0 when none. */
  cursor: number
  state: TState
}

export interface EventProjectorOptions<TState, TIntent = never> {
  /** The one workspace handle this projector reads; another workspace's envelope is refused. */
  workspace: string
  reduce: EventReducer<TState>
  initial: TState
  /** Where the initial state stands; defaults to epoch 0, cursor 0. */
  epoch?: number
  cursor?: number
  maxHeld?: number
  intents?: IntentBinding<TIntent>
}

export interface ProjectorCounts {
  applied: number
  duplicate: number
  stale: number
  overflow: number
  rejected: number
  failed: number
}

export interface ProjectorView<TState> {
  workspace: string
  state: TState
  epoch: number
  cursor: number
  /**
   * True while a gap, a newer epoch, an envelope dropped for want of room or a
   * failed reduction waits on a snapshot (or, for a gap or a drop, on redelivery).
   */
  needsSnapshot: boolean
  /** How many envelopes are held out of order. */
  held: number
  counts: Readonly<ProjectorCounts>
}

export type ApplyResult<TIntent> =
  | { status: 'applied'; applied: number; intents: ReadonlyArray<TIntent> }
  | { status: 'held'; reason: 'gap' | 'future_epoch' }
  | { status: 'ignored'; reason: 'duplicate' }
  | { status: 'dropped'; reason: 'stale_epoch' | 'buffer_full' }
  | {
      status: 'rejected'
      reason: EventRejection | 'workspace_mismatch' | 'reducer_failed'
      issues?: ReadonlyArray<string>
    }

export type SnapshotResult<TIntent> =
  | { status: 'applied'; applied: number; intents: ReadonlyArray<TIntent> }
  | {
      status: 'rejected'
      reason: 'invalid_snapshot' | 'stale_snapshot'
      issues?: ReadonlyArray<string>
    }

export interface EventProjector<TState, TIntent = never> {
  /** Applies one envelope (raw, from the adapter). Never throws. */
  apply: (raw: unknown) => ApplyResult<TIntent>
  /** Replaces state, epoch and cursor, then applies held envelopes past the cursor. Never throws. */
  applySnapshot: (
    snapshot: ProjectionSnapshot<TState>,
  ) => SnapshotResult<TIntent>
  read: () => ProjectorView<TState>
  /** What the binding would ask for on this envelope: none for `replay` or an invalid envelope. */
  intentsFor: (raw: unknown) => ReadonlyArray<TIntent>
}

const SnapshotPosition = z.object({
  epoch: z.int().nonnegative(),
  cursor: z.int().nonnegative(),
})

/** A per-workspace, per-epoch, in-order projection over `theorem.immersive-events/1`. */
export function createEventProjector<TState, TIntent = never>(
  options: EventProjectorOptions<TState, TIntent>,
): EventProjector<TState, TIntent> {
  const { workspace, reduce, intents: binding } = options
  const maxHeld = options.maxHeld ?? DEFAULT_MAX_HELD
  const start = SnapshotPosition.parse({
    epoch: options.epoch ?? 0,
    cursor: options.cursor ?? 0,
  })
  if (!OPAQUE_HANDLE.test(workspace))
    throw new TypeError('A projector reads one opaque workspace handle.')
  if (!Number.isInteger(maxHeld) || maxHeld < 0)
    throw new TypeError('maxHeld is a non-negative integer.')

  let state = deepFreeze(structuredClone(options.initial))
  let epoch = start.epoch
  let cursor = start.cursor
  /** Out-of-order envelopes by epoch, then seq. */
  const held = new Map<number, Map<number, ImmersiveEvent>>()
  let heldCount = 0
  /** Set by a failed reduction: only a snapshot clears it. */
  let failedReduction = false
  /**
   * The furthest envelope dropped for want of room. Until the cursor passes
   * it (redelivered and applied in order) or a snapshot covers it, the
   * projection cannot know what it held.
   */
  let lost: { epoch: number; seq: number } | null = null
  const losing = () =>
    lost !== null &&
    (lost.epoch > epoch || (lost.epoch === epoch && lost.seq > cursor))
  const counts: ProjectorCounts = {
    applied: 0,
    duplicate: 0,
    stale: 0,
    overflow: 0,
    rejected: 0,
    failed: 0,
  }

  /** Applies the next event in order. False when the reducer threw: the cursor stays and a snapshot is needed. */
  const step = (event: ImmersiveEvent, collected: Array<TIntent>): boolean => {
    let next: TState
    try {
      next = reduce(state, event)
    } catch {
      counts.failed += 1
      failedReduction = true
      return false
    }
    state = deepFreeze(next)
    cursor = event.seq
    counts.applied += 1
    collected.push(...intentsFor(event, binding))
    return true
  }

  /** Applies held events that are now next in order; returns how many. */
  const drain = (collected: Array<TIntent>): number => {
    const bucket = held.get(epoch)
    if (!bucket) return 0
    let applied = 0
    for (
      let next = bucket.get(cursor + 1);
      next;
      next = bucket.get(cursor + 1)
    ) {
      bucket.delete(next.seq)
      heldCount -= 1
      if (!step(next, collected)) break
      applied += 1
    }
    if (bucket.size === 0) held.delete(epoch)
    return applied
  }

  const isHeld = (event: ImmersiveEvent) =>
    held.get(event.epoch)?.has(event.seq) === true

  const hold = (event: ImmersiveEvent) => {
    let bucket = held.get(event.epoch)
    if (!bucket) {
      bucket = new Map()
      held.set(event.epoch, bucket)
    }
    bucket.set(event.seq, event)
    heldCount += 1
  }

  /** Forgets held events a new position has made irrelevant: older epochs, and seqs at or before the cursor. */
  const prune = () => {
    for (const [heldEpoch, bucket] of held) {
      if (heldEpoch < epoch) {
        heldCount -= bucket.size
        held.delete(heldEpoch)
      } else if (heldEpoch === epoch) {
        for (const seq of [...bucket.keys()]) {
          if (seq <= cursor) {
            bucket.delete(seq)
            heldCount -= 1
          }
        }
        if (bucket.size === 0) held.delete(heldEpoch)
      }
    }
  }

  const apply = (raw: unknown): ApplyResult<TIntent> => {
    const parsed = parseImmersiveEvent(raw)
    if (!parsed.ok) {
      counts.rejected += 1
      return {
        status: 'rejected',
        reason: parsed.reason,
        issues: parsed.issues,
      }
    }
    const { event } = parsed
    if (event.workspace !== workspace) {
      counts.rejected += 1
      return { status: 'rejected', reason: 'workspace_mismatch' }
    }
    if (event.epoch < epoch) {
      counts.stale += 1
      return { status: 'dropped', reason: 'stale_epoch' }
    }
    if ((event.epoch === epoch && event.seq <= cursor) || isHeld(event)) {
      counts.duplicate += 1
      return { status: 'ignored', reason: 'duplicate' }
    }
    if (event.epoch === epoch && event.seq === cursor + 1) {
      const collected: Array<TIntent> = []
      if (!step(event, collected))
        return { status: 'rejected', reason: 'reducer_failed' }
      const applied = 1 + drain(collected)
      return { status: 'applied', applied, intents: Object.freeze(collected) }
    }
    if (heldCount >= maxHeld) {
      counts.overflow += 1
      if (
        !lost ||
        event.epoch > lost.epoch ||
        (event.epoch === lost.epoch && event.seq > lost.seq)
      ) {
        lost = { epoch: event.epoch, seq: event.seq }
      }
      return { status: 'dropped', reason: 'buffer_full' }
    }
    hold(event)
    return {
      status: 'held',
      reason: event.epoch === epoch ? 'gap' : 'future_epoch',
    }
  }

  const applySnapshot = (
    snapshot: ProjectionSnapshot<TState>,
  ): SnapshotResult<TIntent> => {
    const position = SnapshotPosition.safeParse(
      isRecord(snapshot)
        ? { epoch: snapshot.epoch, cursor: snapshot.cursor }
        : null,
    )
    if (!position.success) {
      return {
        status: 'rejected',
        reason: 'invalid_snapshot',
        issues: issueLines(position.error.issues),
      }
    }
    const next = position.data
    if (next.epoch < epoch || (next.epoch === epoch && next.cursor < cursor)) {
      return { status: 'rejected', reason: 'stale_snapshot' }
    }
    let nextState: TState
    try {
      nextState = deepFreeze(structuredClone(snapshot.state))
    } catch {
      return {
        status: 'rejected',
        reason: 'invalid_snapshot',
        issues: ['state is not structured-cloneable'],
      }
    }
    state = nextState
    epoch = next.epoch
    cursor = next.cursor
    failedReduction = false
    if (!losing()) lost = null
    prune()
    const collected: Array<TIntent> = []
    const applied = drain(collected)
    return { status: 'applied', applied, intents: Object.freeze(collected) }
  }

  const read = (): ProjectorView<TState> =>
    Object.freeze({
      workspace,
      state,
      epoch,
      cursor,
      needsSnapshot: failedReduction || losing() || heldCount > 0,
      held: heldCount,
      counts: Object.freeze({ ...counts }),
    })

  return {
    apply,
    applySnapshot,
    read,
    intentsFor: (raw) => {
      const parsed = parseImmersiveEvent(raw)
      return parsed.ok ? intentsFor(parsed.event, binding) : []
    },
  }
}
