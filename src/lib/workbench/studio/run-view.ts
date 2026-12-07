// SOURCING: none upstream — the run view of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §6, §7, §11 and §16. A pure read-model over what the run owner reports (the owner's event stream, shaped like ../activity/projection's events, whose epoch/seq/gap rules it reuses rather than repeats) and the owner's answers to requests (the outcome words of ../environment/result, and `Runner.stop` from ../run/run). It owns no execution, journal or run state machine: the lifecycle shown is the owner's last word, and a request of ours changes only what we say we are waiting for. Counts and ticks are `IntegerText` from ../../blocks/artifact-runtime.

import type {
  CheckpointRef,
  IntegerText,
  ObservationRef,
} from '../../blocks/artifact-runtime/types'
import { createActivityProjection, keyOf } from '../activity/projection'
import type {
  ActivityProjection,
  Execution,
  Observation,
} from '../activity/projection'
import type { Completion } from '../environment/result'
import type { Runner } from '../run/run'

// ---------------------------------------------------------------------------------------------
// What the owner says (§7)

/** The run states of §7. `unknown` means the host cannot establish the outcome: it is never "stopped". */
export type RunState =
  | 'preparing'
  | 'running'
  | 'pause_requested'
  | 'paused'
  | 'resume_requested'
  | 'cancel_requested'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'unknown'

const TERMINAL: ReadonlySet<RunState> = new Set([
  'completed',
  'cancelled',
  'failed',
])

/** Whether the run has ended by the owner's word. `unknown` has not: it is not shown as stopped. */
export const hasEnded = (state: RunState) => TERMINAL.has(state)

/**
 * What the owner may move a run to from each state. The owner serializes the changes; this only
 * lets the view refuse a report that cannot follow (an ended run starting again), keeping what it
 * showed and noting the anomaly. `unknown` may be left for anything but `preparing`.
 */
export const RUN_NEXT: Readonly<Record<RunState, readonly RunState[]>> = {
  preparing: ['running', 'cancel_requested', 'cancelled', 'failed', 'unknown'],
  running: [
    'pause_requested',
    'paused',
    'cancel_requested',
    'cancelled',
    'completed',
    'failed',
    'unknown',
  ],
  pause_requested: [
    'paused',
    'running',
    'cancel_requested',
    'cancelled',
    'completed',
    'failed',
    'unknown',
  ],
  paused: [
    'resume_requested',
    'running',
    'cancel_requested',
    'cancelled',
    'failed',
    'unknown',
  ],
  resume_requested: [
    'running',
    'paused',
    'cancel_requested',
    'cancelled',
    'completed',
    'failed',
    'unknown',
  ],
  cancel_requested: ['cancelled', 'completed', 'failed', 'unknown'],
  completed: [],
  cancelled: [],
  failed: [],
  unknown: [
    'running',
    'paused',
    'cancel_requested',
    'cancelled',
    'completed',
    'failed',
  ],
}

/** A value a run input may carry. */
export type InputValue = string | number | boolean | null

/** An input the owner validated and sequenced (§7): it is accepted only once it appears here. */
export interface AcceptedInput {
  /** The owner's sequence; the order of the run's input history. */
  sequence: IntegerText
  /** The request we sent, so a pending value can be matched to its acknowledgement. */
  requestId: string
  path: string
  value: InputValue
  /** The tick or event boundary from which the value is in force. */
  effectiveTick: IntegerText
  at: number
}

/** How the owner says a run ended, so a budget stop is reported, not inferred (§16). */
export interface OwnerOutcome {
  reason: 'finished' | 'requested' | 'budget' | 'error' | 'other'
  /** Which declared budget, when `reason` is `budget`. */
  budget?: string
  /** What the host did about it: stopped the run, held it, or cannot say. */
  enforcement?: 'terminated' | 'suspended' | 'unknown'
  detail?: string
}

/** A frame as the owner sends it. `revision` is the accepted input sequence it was produced under. */
export interface WireFrame {
  id: IntegerText
  tick: IntegerText
  revision?: IntegerText | null
  ref?: ObservationRef
}

export interface Frame extends WireFrame {
  /** The input sequence in force (null: none yet). */
  revision: IntegerText | null
  /** The view worked the revision out from the accepted history because the owner sent none. */
  derived: boolean
}

/** A durable result the owner published; kept listed whatever else happens to the run. */
export interface ArtifactReceipt {
  id: string
  label?: string
  observation?: ObservationRef
  checkpoint?: CheckpointRef
}

export type RunDelta =
  | {
      type: 'lifecycle'
      state: RunState
      tick?: IntegerText
      outcome?: OwnerOutcome
    }
  | { type: 'input'; input: AcceptedInput }
  | { type: 'input_rejected'; requestId: string; reason: string }
  | { type: 'frame'; frame: WireFrame }
  | { type: 'step'; requested: number; applied: number; tick: IntegerText }
  | { type: 'artifact'; artifact: ArtifactReceipt }

/** The owner's whole account of the run at one cursor. */
export interface RunSnapshot {
  state: RunState
  tick: IntegerText
  outcome?: OwnerOutcome
  accepted: AcceptedInput[]
  frame?: WireFrame
  artifacts: ArtifactReceipt[]
}

export type RunEvent = {
  runId: string
  epoch: number
  seq: number
  at: number
} & (
  | { kind: 'snapshot'; snapshot: RunSnapshot }
  | { kind: 'change'; delta: RunDelta }
)

/** Where the owner's stream stands: the owner's generation and the last sequence applied. */
export interface Cursor {
  epoch: number
  seq: number
}

export interface FeedSink {
  event: (event: RunEvent) => void
  /** The stream dropped. The last state stays, marked stale. */
  lost: () => void
  /** The stream is reachable again; current comes only with the next snapshot. */
  reconnected: () => void
}

/** The owner's subscription (the run owner's `run.subscribe`, or an adapter over activity events). */
export interface RunFeed {
  subscribe: (runId: string, sink: FeedSink) => () => void
  /** Ask for a snapshot, then events after it. `from` is the cursor held, if any. */
  resync: (runId: string, from?: Cursor) => void
}

// ---------------------------------------------------------------------------------------------
// What we ask, and how the owner answers (§6)

/** The seven outcomes of an SDK operation, separate from the run's lifecycle. */
export type OperationOutcome =
  | 'completed'
  | 'accepted'
  | 'rejected'
  | 'conflict'
  | 'cancelled'
  | 'failed'
  | 'uncertain'

export interface OperationAnswer {
  outcome: OperationOutcome
  reason?: string
}

/** The four outcomes of the environment's completion, read as the SDK's: refused is rejected. */
export function answerOf(done: Completion<unknown>): OperationAnswer {
  switch (done.outcome) {
    case 'accepted':
      return { outcome: 'accepted' }
    case 'refused':
      return { outcome: 'rejected', reason: done.reason }
    case 'uncertain':
      return { outcome: 'uncertain', reason: done.reason }
    case 'failed':
      return { outcome: 'failed', reason: done.reason }
  }
}

/** A mutation names the generation it was made against, so the owner can refuse a stale one. */
export interface ControlRequest {
  runId: string
  requestId: string
  expected?: Cursor
}

/** What the owner can be asked. The owner serializes and acknowledges; nothing here assumes success. */
export interface RunControlPort {
  pause: (request: ControlRequest) => Promise<OperationAnswer>
  resume: (request: ControlRequest) => Promise<OperationAnswer>
  step: (request: ControlRequest & { n: number }) => Promise<OperationAnswer>
  cancel: (request: ControlRequest) => Promise<OperationAnswer>
  submitInput: (
    request: ControlRequest & { path: string; value: InputValue },
  ) => Promise<OperationAnswer>
}

/** Cancel through the run owner's own stop, whose lost answer is `uncertain` and is not sent again. */
export const cancelThrough =
  (runner: Pick<Runner, 'stop'>, handle: string): RunControlPort['cancel'] =>
  async ({ requestId }) =>
    answerOf(await runner.stop({ requestId, handle }))

/** What the provider's descriptor declares; an absent claim is unsupported (§6). */
export interface ProviderCapabilities {
  pause?: boolean
  /** Stepping while paused, at most this many ticks in one request. */
  step?: { max: number }
  cancel?: boolean
  scheduleInput?: boolean
}

// ---------------------------------------------------------------------------------------------
// What the view shows

type RequestKind = 'pause' | 'resume' | 'step' | 'cancel'

export interface RequestState {
  requestId: string
  /** `awaiting_owner`: the owner took the request but has not said the run changed. */
  phase: 'sending' | 'awaiting_owner' | 'uncertain' | 'declined' | 'failed'
  outcome?: OperationOutcome
  reason?: string
  n?: number
}

export interface InFlightInput {
  requestId: string
  path: string
  value: InputValue
  phase: 'sending' | 'awaiting_owner' | 'uncertain'
}

/** Pause, resume, step, cancel and input, each honest about capability and pending state. */
export interface Control {
  enabled: boolean
  reason?:
    'unsupported' | 'not_current' | 'state' | 'pending' | 'uncertain' | 'ended'
}

/** The three-way cancel view of SIM-008, plus the states around it. `unknown` is never `confirmed`. */
export type CancelView =
  | 'none'
  | 'sending'
  | 'pending'
  | 'confirmed'
  | 'uncertain'
  | 'declined'
  | 'failed'

export interface ParameterView {
  path: string
  /** What the person has set and the owner has not been asked for, or has not yet acknowledged. */
  pending?: { value: InputValue; changes: number }
  inFlight: InFlightInput[]
  /** The newest value the owner accepted, with where it takes effect. */
  acknowledged?: {
    value: InputValue
    sequence: IntegerText
    effectiveTick: IntegerText
  }
  /** The value in force at the tick the run is at. */
  effective?: { value: InputValue; sequence: IntegerText }
}

export interface RunViewState {
  runId: string
  /** `connecting` before the first snapshot; the owner's observation after. */
  observation: Observation
  cursor?: Cursor
  /** The owner's lifecycle word, absent before the first snapshot. */
  state?: RunState
  tick: IntegerText
  outcome?: OwnerOutcome
  accepted: readonly AcceptedInput[]
  rejected: readonly { requestId: string; reason: string }[]
  frame?: Frame
  /** Frames the owner has sent in all; the view shows only the newest (§16). */
  frames: number
  lastStep?: {
    requested: number
    applied: number
    exact: boolean
    tick: IntegerText
  }
  artifacts: readonly ArtifactReceipt[]
  lifecycle: readonly LifecycleNote[]
  anomalies: readonly string[]
  parameters: readonly ParameterView[]
  requests: Partial<Record<RequestKind, RequestState>>
  cancel: CancelView
  controls: Record<RequestKind | 'input', Control>
  /** Waiting on a snapshot because a gap or a new epoch was seen. */
  resyncing: boolean
}

export interface LifecycleNote {
  n: number
  state: RunState
  tick: IntegerText
  at: number
  outcome?: OwnerOutcome
  via: 'change' | 'snapshot'
}

// ---------------------------------------------------------------------------------------------
// The reduction over the owner's words (pure)

export interface OwnerModel {
  state?: RunState
  tick: IntegerText
  outcome?: OwnerOutcome
  accepted: AcceptedInput[]
  rejected: { requestId: string; reason: string }[]
  frame?: Frame
  frames: number
  lastStep?: RunViewState['lastStep']
  artifacts: ArtifactReceipt[]
  lifecycle: LifecycleNote[]
  anomalies: string[]
}

const emptyModel = (): OwnerModel => ({
  tick: '0',
  accepted: [],
  rejected: [],
  frames: 0,
  artifacts: [],
  lifecycle: [],
  anomalies: [],
})

/** Order of two integer texts, without a number's precision limit. */
export const compareText = (a: IntegerText, b: IntegerText): number => {
  const x = BigInt(a)
  const y = BigInt(b)
  return x < y ? -1 : x > y ? 1 : 0
}

const later = (a: IntegerText, b: IntegerText) =>
  compareText(a, b) >= 0 ? a : b

/** The newest accepted input in force at `tick`, by owner sequence. */
function revisionAt(
  accepted: readonly AcceptedInput[],
  tick: IntegerText,
): IntegerText | null {
  let found: IntegerText | null = null
  for (const input of accepted) {
    if (
      compareText(input.effectiveTick, tick) <= 0 &&
      (found === null || compareText(input.sequence, found) > 0)
    ) {
      found = input.sequence
    }
  }
  return found
}

function toFrame(wire: WireFrame, accepted: readonly AcceptedInput[]): Frame {
  const stated = wire.revision !== undefined
  return {
    ...wire,
    revision: stated ? wire.revision! : revisionAt(accepted, wire.tick),
    derived: !stated,
  }
}

/** Accepted inputs stay in the owner's sequence order, once each, and are never removed. */
function addAccepted(
  list: AcceptedInput[],
  input: AcceptedInput,
): AcceptedInput[] {
  if (list.some((a) => a.sequence === input.sequence)) return list
  return [...list, input].sort((a, b) => compareText(a.sequence, b.sequence))
}

function note(
  model: OwnerModel,
  state: RunState,
  tick: IntegerText,
  at: number,
  via: LifecycleNote['via'],
  outcome?: OwnerOutcome,
): LifecycleNote[] {
  return [
    ...model.lifecycle,
    {
      n: model.lifecycle.length + 1,
      state,
      tick,
      at,
      via,
      ...(outcome ? { outcome } : {}),
    },
  ]
}

/** The state the view will show for a reported one: the report, unless it cannot follow. */
export function followed(
  from: RunState | undefined,
  to: RunState,
): RunState | undefined {
  if (from === undefined || from === to) return to
  return RUN_NEXT[from].includes(to) ? to : undefined
}

/** Applies one in-order change the owner reported. Snapshots go through `fromSnapshot`. */
export function applyDelta(
  model: OwnerModel,
  delta: RunDelta,
  at: number,
): OwnerModel {
  switch (delta.type) {
    case 'lifecycle': {
      const next = followed(model.state, delta.state)
      if (next === undefined) {
        return {
          ...model,
          anomalies: [...model.anomalies, `${model.state} -> ${delta.state}`],
        }
      }
      const tick = delta.tick ? later(model.tick, delta.tick) : model.tick
      return {
        ...model,
        state: next,
        tick,
        // The outcome is the owner's own word; none is ever worked out here.
        outcome: delta.outcome ?? model.outcome,
        lifecycle: note(model, next, tick, at, 'change', delta.outcome),
      }
    }
    case 'input':
      return { ...model, accepted: addAccepted(model.accepted, delta.input) }
    case 'input_rejected':
      return {
        ...model,
        rejected: [
          ...model.rejected,
          { requestId: delta.requestId, reason: delta.reason },
        ],
      }
    case 'frame':
      return {
        ...model,
        frame: toFrame(delta.frame, model.accepted),
        frames: model.frames + 1,
        tick: later(model.tick, delta.frame.tick),
      }
    case 'step':
      return {
        ...model,
        tick: later(model.tick, delta.tick),
        lastStep: {
          requested: delta.requested,
          applied: delta.applied,
          exact: delta.requested === delta.applied,
          tick: delta.tick,
        },
      }
    case 'artifact':
      return model.artifacts.some((a) => a.id === delta.artifact.id)
        ? model
        : { ...model, artifacts: [...model.artifacts, delta.artifact] }
  }
}

/** A snapshot is canonical: it replaces what the owner reported, and keeps what this view saw. */
export function fromSnapshot(
  model: OwnerModel,
  snapshot: RunSnapshot,
  at: number,
): OwnerModel {
  const accepted = [...snapshot.accepted].sort((a, b) =>
    compareText(a.sequence, b.sequence),
  )
  return {
    ...emptyModel(),
    state: snapshot.state,
    tick: snapshot.tick,
    outcome: snapshot.outcome,
    accepted,
    frame: snapshot.frame ? toFrame(snapshot.frame, accepted) : undefined,
    frames: model.frames + (snapshot.frame ? 1 : 0),
    artifacts: snapshot.artifacts,
    lifecycle: note(
      model,
      snapshot.state,
      snapshot.tick,
      at,
      'snapshot',
      snapshot.outcome,
    ),
    anomalies: model.anomalies,
  }
}

/** The activity projection's word for a run state, so its cursor rules can carry the run. */
const EXECUTION: Record<RunState, Execution> = {
  preparing: 'starting',
  running: 'running',
  pause_requested: 'running',
  paused: 'paused',
  resume_requested: 'paused',
  cancel_requested: 'running',
  completed: 'succeeded',
  cancelled: 'cancelled',
  failed: 'failed',
  unknown: 'unknown',
}
const executionOf = (state: RunState): Execution => EXECUTION[state]

// ---------------------------------------------------------------------------------------------
// One run, shared by its views (§2: one authoritative run, many observers)

export interface PresentationClock {
  visible: boolean
  /** Decorative and scientific animation off, or reduced motion on: presentation only, never the run (§11). */
  animation: 'on' | 'off'
  reducedMotion: boolean
}

/** What a view takes when it paints: the newest frame and what happened since its last paint. */
export interface Paint {
  /** Absent while hidden, or when no frame is newer than the last paint. */
  frame?: Frame
  /** Frames the owner sent since the last paint that were not painted, kept only as a count (§16). */
  coalesced: number
  /** Running total for this view. */
  dropped: number
  /** Lossless since the last paint: accepted inputs, lifecycle changes and artifact receipts. */
  accepted: AcceptedInput[]
  lifecycle: LifecycleNote[]
  artifacts: ArtifactReceipt[]
}

export interface RunView {
  readonly viewId: string
  readonly runId: string
  state: () => RunViewState
  subscribe: (listener: () => void) => () => void
  setPresentation: (clock: Partial<PresentationClock>) => void
  presentation: () => PresentationClock
  /** Paint: returns the newest frame and the lossless notices since the last visible paint. */
  take: () => Paint
  /** Detach this view only. The run, its feed and the other views are untouched. */
  close: () => void
  setPending: (path: string, value: InputValue) => void
  submitInput: (path: string) => Promise<OperationAnswer | Control>
  pause: () => Promise<OperationAnswer | Control>
  resume: () => Promise<OperationAnswer | Control>
  step: (n: number) => Promise<OperationAnswer | Control>
  cancel: () => Promise<OperationAnswer | Control>
}

export interface RunViewStoreOptions {
  feed: RunFeed
  control: (runId: string) => RunControlPort
  /** Ids for requests: the owner's idempotency key. */
  requestId: () => string
  capabilities?: (runId: string) => ProviderCapabilities
  /** Injected so tests can share one projection with an activity view. */
  projection?: ActivityProjection
}

export interface RunViewStore {
  open: (runId: string, viewId: string) => RunView
  /** How many views are attached to the run's shared read-model. */
  views: (runId: string) => number
  dispose: () => void
}

interface Shared {
  runId: string
  model: OwnerModel
  pending: Map<string, { value: InputValue; changes: number }>
  inFlight: Map<string, InFlightInput>
  requests: Partial<Record<RequestKind, RequestState>>
  resyncing: boolean
  asked: boolean
  listeners: Set<() => void>
  views: Map<string, ViewCursor>
  stop: () => void
}

interface ViewCursor {
  clock: PresentationClock
  paintedFrames: number
  dropped: number
  acceptedSeen: IntegerText | undefined
  lifecycleSeen: number
  artifactsSeen: Set<string>
  listeners: Set<() => void>
}

export function createRunViewStore(options: RunViewStoreOptions): RunViewStore {
  const projection = options.projection ?? createActivityProjection()
  const runs = new Map<string, Shared>()

  const notify = (shared: Shared) => {
    for (const l of [...shared.listeners]) l()
    for (const v of [...shared.views.values()])
      for (const l of [...v.listeners]) l()
  }

  const entry = (runId: string) => projection.get(keyOf('run', runId))

  const cursorOf = (runId: string): Cursor | undefined => {
    const e = entry(runId)
    return e ? { epoch: e.epoch, seq: e.seq } : undefined
  }

  const askSnapshot = (shared: Shared) => {
    shared.resyncing = true
    if (shared.asked) return
    shared.asked = true
    options.feed.resync(shared.runId, cursorOf(shared.runId))
  }

  /** A request we made is settled by what the owner then reports. */
  const settle = (
    shared: Shared,
    before: RunState | undefined,
    after: RunState | undefined,
    delta?: RunDelta,
  ) => {
    const r = shared.requests
    const ended = after !== undefined && hasEnded(after)
    if (r.pause && r.pause.phase !== 'sending') {
      if (after === 'paused' || ended) delete r.pause
      else if (after === 'running' && before === 'pause_requested') {
        r.pause = {
          ...r.pause,
          phase: 'declined',
          reason: 'The run is running again; the pause was not applied',
        }
      }
    }
    if (
      r.resume &&
      r.resume.phase !== 'sending' &&
      (after === 'running' || ended)
    )
      delete r.resume
    if (
      r.step &&
      r.step.phase !== 'sending' &&
      (delta?.type === 'step' || ended)
    )
      delete r.step
    if (r.cancel && r.cancel.phase !== 'sending' && ended) delete r.cancel
  }

  const fold = (shared: Shared, event: RunEvent) => {
    const before = shared.model.state
    if (event.kind === 'snapshot') {
      shared.model = fromSnapshot(shared.model, event.snapshot, event.at)
      shared.resyncing = false
      shared.asked = false
      // The snapshot is authoritative: a request the owner never took shows back as unsent input;
      // one that is acknowledged is already in `accepted`.
      for (const [id, sent] of shared.inFlight) {
        if (sent.phase === 'sending') continue
        shared.inFlight.delete(id)
        if (
          !shared.model.accepted.some((a) => a.requestId === id) &&
          !shared.pending.has(sent.path)
        ) {
          shared.pending.set(sent.path, { value: sent.value, changes: 1 })
        }
      }
      for (const kind of Object.keys(shared.requests) as RequestKind[]) {
        if (shared.requests[kind]?.phase !== 'sending')
          delete shared.requests[kind]
      }
      return
    }
    const { delta } = event
    shared.model = applyDelta(shared.model, delta, event.at)
    if (delta.type === 'input') shared.inFlight.delete(delta.input.requestId)
    if (delta.type === 'input_rejected') shared.inFlight.delete(delta.requestId)
    settle(shared, before, shared.model.state, delta)
  }

  const receive = (shared: Shared, event: RunEvent) => {
    const known = shared.model.state
    const execution: Execution | undefined =
      event.kind === 'snapshot'
        ? executionOf(event.snapshot.state)
        : event.delta.type === 'lifecycle'
          ? executionOf(
              followed(known, event.delta.state) ?? known ?? event.delta.state,
            )
          : undefined
    const applied = projection.apply({
      kind: event.kind,
      source: 'run',
      resource: event.runId,
      epoch: event.epoch,
      seq: event.seq,
      at: event.at,
      state: execution ? { execution } : {},
    })
    if (applied === 'applied') {
      fold(shared, event)
      notify(shared)
    } else if (applied === 'gap' || applied === 'needs_snapshot') {
      // Never guessed across: hold what was shown, say so, and ask for the owner's snapshot.
      askSnapshot(shared)
      notify(shared)
    }
  }

  const open = (runId: string, viewId: string): RunView => {
    let shared = runs.get(runId)
    if (!shared) {
      const created: Shared = {
        runId,
        model: emptyModel(),
        pending: new Map(),
        inFlight: new Map(),
        requests: {},
        resyncing: true,
        asked: false,
        listeners: new Set(),
        views: new Map(),
        stop: () => {},
      }
      created.stop = options.feed.subscribe(runId, {
        event: (e) => receive(created, e),
        lost: () => {
          projection.lost('run', runId)
          notify(created)
        },
        reconnected: () => {
          projection.recovering('run', runId)
          created.asked = false
          askSnapshot(created)
          notify(created)
        },
      })
      runs.set(runId, created)
      shared = created
      askSnapshot(created)
    }
    const run = shared
    if (run.views.has(viewId))
      throw new Error(`view ${viewId} is already attached to ${runId}`)
    const cursor: ViewCursor = {
      clock: { visible: true, animation: 'on', reducedMotion: false },
      paintedFrames: run.model.frames,
      dropped: 0,
      acceptedSeen: undefined,
      lifecycleSeen: 0,
      artifactsSeen: new Set(),
      listeners: new Set(),
    }
    run.views.set(viewId, cursor)

    const caps = () => options.capabilities?.(runId) ?? {}
    const port = () => options.control(runId)

    const controls = (): RunViewState['controls'] => {
      const c = caps()
      const state = run.model.state
      const observed = entry(runId)?.observation === 'current' && !run.resyncing
      const gate = (
        supported: boolean,
        allowed: boolean,
        kind: RequestKind | 'input',
      ): Control => {
        if (!supported) return { enabled: false, reason: 'unsupported' }
        if (state !== undefined && hasEnded(state))
          return { enabled: false, reason: 'ended' }
        if (!observed) return { enabled: false, reason: 'not_current' }
        const req = kind === 'input' ? undefined : run.requests[kind]
        if (req?.phase === 'uncertain')
          return { enabled: false, reason: 'uncertain' }
        if (req && (req.phase === 'sending' || req.phase === 'awaiting_owner'))
          return { enabled: false, reason: 'pending' }
        return allowed ? { enabled: true } : { enabled: false, reason: 'state' }
      }
      return {
        pause: gate(c.pause === true, state === 'running', 'pause'),
        resume: gate(c.pause === true, state === 'paused', 'resume'),
        step: gate(c.step !== undefined, state === 'paused', 'step'),
        cancel: gate(
          c.cancel === true,
          state !== undefined && state !== 'cancel_requested',
          'cancel',
        ),
        input: gate(
          c.scheduleInput === true,
          state === 'running' || state === 'paused',
          'input',
        ),
      }
    }

    const cancelView = (): CancelView => {
      const state = run.model.state
      const req = run.requests.cancel
      if (state === 'cancelled') return 'confirmed'
      if (
        req?.phase === 'uncertain' ||
        (req !== undefined && state === 'unknown')
      )
        return 'uncertain'
      if (state === 'cancel_requested' || req?.phase === 'awaiting_owner')
        return 'pending'
      if (req?.phase === 'sending') return 'sending'
      if (req?.phase === 'declined') return 'declined'
      if (req?.phase === 'failed') return 'failed'
      return 'none'
    }

    const parameters = (): ParameterView[] => {
      const paths = new Set<string>([
        ...run.pending.keys(),
        ...[...run.inFlight.values()].map((i) => i.path),
        ...run.model.accepted.map((a) => a.path),
      ])
      return [...paths].sort().map((path) => {
        const mine = run.model.accepted.filter((a) => a.path === path)
        const newest = mine[mine.length - 1]
        const inForce = mine
          .filter((a) => compareText(a.effectiveTick, run.model.tick) <= 0)
          .pop()
        const pending = run.pending.get(path)
        return {
          path,
          ...(pending ? { pending } : {}),
          inFlight: [...run.inFlight.values()].filter((i) => i.path === path),
          ...(newest
            ? {
                acknowledged: {
                  value: newest.value,
                  sequence: newest.sequence,
                  effectiveTick: newest.effectiveTick,
                },
              }
            : {}),
          ...(inForce
            ? {
                effective: { value: inForce.value, sequence: inForce.sequence },
              }
            : {}),
        }
      })
    }

    const state = (): RunViewState => {
      const e = entry(runId)
      const m = run.model
      return {
        runId,
        observation: e?.observation ?? 'connecting',
        ...(e ? { cursor: { epoch: e.epoch, seq: e.seq } } : {}),
        ...(m.state ? { state: m.state } : {}),
        tick: m.tick,
        ...(m.outcome ? { outcome: m.outcome } : {}),
        accepted: m.accepted,
        rejected: m.rejected,
        ...(m.frame ? { frame: m.frame } : {}),
        frames: m.frames,
        ...(m.lastStep ? { lastStep: m.lastStep } : {}),
        artifacts: m.artifacts,
        lifecycle: m.lifecycle,
        anomalies: m.anomalies,
        parameters: parameters(),
        requests: { ...run.requests },
        cancel: cancelView(),
        controls: controls(),
        resyncing: run.resyncing,
      }
    }

    const request = (
      kind: RequestKind,
      n?: number,
    ): ControlRequest & { n?: number } => {
      const requestId = options.requestId()
      run.requests[kind] = {
        requestId,
        phase: 'sending',
        ...(n !== undefined ? { n } : {}),
      }
      notify(run)
      return {
        runId,
        requestId,
        expected: cursorOf(runId),
        ...(n !== undefined ? { n } : {}),
      }
    }

    /** Records the owner's answer. Nothing is sent twice: an uncertain answer stays uncertain. */
    const answered = (
      kind: RequestKind,
      requestId: string,
      answer: OperationAnswer,
    ): OperationAnswer => {
      const current = run.requests[kind]
      if (current?.requestId === requestId) {
        const base = {
          ...current,
          outcome: answer.outcome,
          ...(answer.reason ? { reason: answer.reason } : {}),
        }
        if (answer.outcome === 'accepted' || answer.outcome === 'completed') {
          // Taken is not done: the lifecycle moves only on the owner's own report.
          run.requests[kind] = { ...base, phase: 'awaiting_owner' }
        } else if (answer.outcome === 'uncertain') {
          run.requests[kind] = { ...base, phase: 'uncertain' }
        } else if (answer.outcome === 'failed') {
          run.requests[kind] = { ...base, phase: 'failed' }
        } else {
          run.requests[kind] = { ...base, phase: 'declined' }
        }
        notify(run)
      }
      return answer
    }

    const send = async (
      kind: RequestKind,
      n?: number,
    ): Promise<OperationAnswer | Control> => {
      const control = controls()[kind]
      if (!control.enabled) return control
      const req = request(kind, n)
      const p = port()
      try {
        const answer =
          kind === 'pause'
            ? await p.pause(req)
            : kind === 'resume'
              ? await p.resume(req)
              : kind === 'cancel'
                ? await p.cancel(req)
                : await p.step({ ...req, n: n ?? 0 })
        return answered(kind, req.requestId, answer)
      } catch (error) {
        // A throw is a lost answer: the request may have been applied.
        return answered(kind, req.requestId, {
          outcome: 'uncertain',
          reason:
            error instanceof Error ? error.message : 'The owner did not answer',
        })
      }
    }

    return {
      viewId,
      runId,
      state,
      subscribe(listener) {
        cursor.listeners.add(listener)
        return () => void cursor.listeners.delete(listener)
      },
      setPresentation(clock) {
        // Presentation only: nothing here reaches the owner or the model (§11, SIM-006).
        cursor.clock = { ...cursor.clock, ...clock }
        notify(run)
      },
      presentation: () => ({ ...cursor.clock }),
      take() {
        const m = run.model
        if (!cursor.clock.visible) {
          return {
            coalesced: 0,
            dropped: cursor.dropped,
            accepted: [],
            lifecycle: [],
            artifacts: [],
          }
        }
        const fresh = m.frames - cursor.paintedFrames
        const paintFrame = fresh > 0 && m.frame !== undefined
        const coalesced = paintFrame ? fresh - 1 : 0
        cursor.paintedFrames = m.frames
        cursor.dropped += coalesced
        const accepted = m.accepted.filter(
          (a) =>
            cursor.acceptedSeen === undefined ||
            compareText(a.sequence, cursor.acceptedSeen) > 0,
        )
        if (accepted.length > 0)
          cursor.acceptedSeen = accepted[accepted.length - 1]!.sequence
        const lifecycle = m.lifecycle.filter((l) => l.n > cursor.lifecycleSeen)
        if (lifecycle.length > 0)
          cursor.lifecycleSeen = lifecycle[lifecycle.length - 1]!.n
        const artifacts = m.artifacts.filter(
          (a) => !cursor.artifactsSeen.has(a.id),
        )
        for (const a of artifacts) cursor.artifactsSeen.add(a.id)
        return {
          ...(paintFrame ? { frame: m.frame } : {}),
          coalesced,
          dropped: cursor.dropped,
          accepted,
          lifecycle,
          artifacts,
        }
      },
      close() {
        if (!run.views.delete(viewId)) return
        if (run.views.size > 0) return
        // The last observer leaves: the feed is released. No stop, cancel or pause is sent: the
        // run is the owner's, and a pane closing does not change it (§7).
        run.stop()
        projection.remove('run', runId)
        runs.delete(runId)
      },
      setPending(path, value) {
        const was = run.pending.get(path)
        // Rapid changes coalesce here only while unaccepted; accepted history is never touched.
        run.pending.set(path, { value, changes: (was?.changes ?? 0) + 1 })
        notify(run)
      },
      async submitInput(path) {
        const control = controls().input
        const staged = run.pending.get(path)
        if (!control.enabled) return control
        if (!staged) return { enabled: false, reason: 'state' }
        if (
          [...run.inFlight.values()].some(
            (i) => i.path === path && i.phase === 'sending',
          )
        ) {
          return { enabled: false, reason: 'pending' }
        }
        const requestId = options.requestId()
        run.pending.delete(path)
        run.inFlight.set(requestId, {
          requestId,
          path,
          value: staged.value,
          phase: 'sending',
        })
        notify(run)
        const settleInput = (answer: OperationAnswer): OperationAnswer => {
          const sent = run.inFlight.get(requestId)
          if (sent) {
            if (
              answer.outcome === 'accepted' ||
              answer.outcome === 'completed'
            ) {
              // Admitted, not acknowledged: it is accepted only when the owner reports its sequence.
              run.inFlight.set(requestId, { ...sent, phase: 'awaiting_owner' })
            } else if (answer.outcome === 'uncertain') {
              run.inFlight.set(requestId, { ...sent, phase: 'uncertain' })
            } else {
              run.inFlight.delete(requestId)
              run.model = {
                ...run.model,
                rejected: [
                  ...run.model.rejected,
                  { requestId, reason: answer.reason ?? answer.outcome },
                ],
              }
            }
            notify(run)
          }
          return answer
        }
        try {
          return settleInput(
            await port().submitInput({
              runId,
              requestId,
              expected: cursorOf(runId),
              path,
              value: staged.value,
            }),
          )
        } catch (error) {
          return settleInput({
            outcome: 'uncertain',
            reason:
              error instanceof Error
                ? error.message
                : 'The owner did not answer',
          })
        }
      },
      pause: () => send('pause'),
      resume: () => send('resume'),
      cancel: () => send('cancel'),
      async step(n) {
        const max = caps().step?.max
        // Bounded and explicit: a step is a whole number of ticks within the provider's bound.
        if (max === undefined || !Number.isSafeInteger(n) || n < 1 || n > max) {
          return {
            enabled: false,
            reason: max === undefined ? 'unsupported' : 'state',
          }
        }
        return send('step', n)
      },
    }
  }

  return {
    open,
    views: (runId) => runs.get(runId)?.views.size ?? 0,
    dispose() {
      for (const shared of runs.values()) shared.stop()
      runs.clear()
    },
  }
}
