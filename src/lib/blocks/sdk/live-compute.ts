// SOURCING: none: live computation orchestration over `@theorem/sdk`'s existing
// `Construction`, `RunCoordinator`, `Activation`, `DurableConstruction`, and
// `PortDescriptor` owners (THEOREM-LIVE-COMPUTATION 1.0, LC-AC-01, 04–11, 14–16).
//
// Everything here is pure TypeScript with zero external dependencies (only
// `@theorem/runtime` and sibling SDK modules), so it serves directly inside
// `@theorem/sdk` for every generated App as well as the host workbench.
//
// Key invariants enforced:
// 1. General N-dimensional diagonal-quadratic CPU execution (no fixed demo
//    constants or hidden resets); objective and gradient follow f(x)=Σ a_i(x_i-c_i)^2.
// 2. Explicit model/render clocks: rendering never steps the model, and N views
//    observe one canonical worldId/runId without multiplying model ticks.
// 3. Dual-fence prepared activation: checks BOTH expectedConstructionRevision
//    AND expectedActiveBindingRevision; observer activation preserves live state
//    and runId; stateful mathematical changes without migration require explicit
//    successorRun lineage (`parentRunId`).
// 4. Typed vector port graph: enforces dtype, shape, unit, frame, clock,
//    freshness, effects, single-writer policy, explicit converters, and delay
//    boundaries for feedback cycles; rejected writes leave state/revisions intact.
// 5. Async computation & cancellation binding: out-of-order and cancelled late
//    completions remain inspectable under original bindings and cannot overwrite
//    current activeComputationId.
// 6. Durable assets & idempotent external effects: settled receipts reconcile
//    on retry without duplicate provider submission; changed inputs conflict.
// 7. Capability readiness taxonomy & reusable authored component catalog.
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestOf,
} from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  EngineCapability,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import { ADAPTER_SCHEMA } from './adapters/contract'
import type {
  AdapterCheckpoint,
  AdapterLimits,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
  SampledState,
} from './adapters/contract'
import { Construction } from './construction'
import type { Receipt, SemanticCall, SemanticOperation } from './operations'
import {
  BUILTIN_PORT_CONVERTERS,
  connectionVerdict,
  hasInstantaneousCycle,
} from './port'
import type { PortConverter } from './port'
import { refuse } from './refusal'
import type {
  ComponentDefinition,
  ObjectRef,
  PortDescriptor,
  PortDtype,
  PortEffectClass,
  PortFreshness,
} from './types'

export const LIVE_COMPUTE_SCHEMA = 'theorem.live-computation/1'

// ── 1. Capability Readiness Taxonomy (LC-AC-02, LC-AC-15, LC-AC-16) ─────────

export type CapabilityReadiness =
  | 'registered'
  | 'installed'
  | 'dependency-ready'
  | 'target-ready'
  | 'authorized'
  | 'executable'
  | 'unavailable'

export interface LiveCapabilityDescriptor {
  readonly id: string
  readonly version: string
  readonly kind: 'cpu' | 'luma-webgpu' | 'cables' | 'science' | 'image' | 'geometry' | 'authored'
  readonly readiness: CapabilityReadiness
  readonly fallbackKind?: 'cpu' | null
  readonly unavailableReason?: string
  readonly sourceSha256?: string
  readonly dependencyClosure?: ReadonlyArray<string>
  readonly ports?: ReadonlyArray<PortDescriptor>
  readonly effects: PortEffectClass
  readonly target: string
  readonly statePolicy: 'stateless' | 'resident-mutable' | 'durable-snapshot'
  readonly timeSemantics: 'model-tick' | 'reactive' | 'async-boundary' | 'render-frame'
}

// ── 2. Shifted Diagonal Quadratic Model & CPU Engine (LC-AC-01, LC-AC-05) ──

export interface QuadraticProblem {
  readonly name?: string
  readonly coefficients: ReadonlyArray<number>
  readonly center: ReadonlyArray<number>
  readonly initial: ReadonlyArray<number>
  readonly alpha: number
  readonly dt?: number
}

export interface QuadraticWorldState {
  readonly step: number
  readonly modelTime: number
  readonly position: Array<number>
  readonly objective: number
  readonly gradient: Array<number>
  readonly coefficients: Array<number>
  readonly center: Array<number>
  readonly initial: Array<number>
  readonly alpha: number
  readonly dt: number
  readonly extensions?: Record<string, unknown>
}

export function validateQuadraticProblem(problem: QuadraticProblem): void {
  const n = problem.coefficients.length
  if (!Number.isInteger(n) || n < 1 || n > 1024) {
    throw refuse('invalid-quadratic', `Dimension must be an integer in [1, 1024]; got ${n}.`)
  }
  if (problem.center.length !== n || problem.initial.length !== n) {
    throw refuse(
      'invalid-quadratic',
      `Dimension mismatch: coefficients=${n}, center=${problem.center.length}, initial=${problem.initial.length}.`,
    )
  }
  for (let i = 0; i < n; i++) {
    const a = problem.coefficients[i]!
    const c = problem.center[i]!
    const x = problem.initial[i]!
    if (!Number.isFinite(a) || a <= 0) {
      throw refuse('invalid-quadratic', `Coefficient[${i}] must be finite positive; got ${a}.`)
    }
    if (!Number.isFinite(c) || !Number.isFinite(x)) {
      throw refuse('invalid-quadratic', `Center/initial[${i}] must be finite.`)
    }
  }
  if (!Number.isFinite(problem.alpha) || problem.alpha < 0) {
    throw refuse('invalid-quadratic', `Step size alpha must be finite >= 0; got ${problem.alpha}.`)
  }
}

/** Exact objective value f(x) = Σ a_i (x_i − c_i)^2. */
export function evaluateQuadraticObjective(
  coefficients: ReadonlyArray<number>,
  center: ReadonlyArray<number>,
  position: ReadonlyArray<number>,
): number {
  let sum = 0
  for (let i = 0; i < coefficients.length; i++) {
    const diff = position[i]! - center[i]!
    sum += coefficients[i]! * diff * diff
  }
  return sum
}

/** Exact gradient ∇f(x)_i = 2 a_i (x_i − c_i). */
export function evaluateQuadraticGradient(
  coefficients: ReadonlyArray<number>,
  center: ReadonlyArray<number>,
  position: ReadonlyArray<number>,
): Array<number> {
  const out = new Array<number>(coefficients.length)
  for (let i = 0; i < coefficients.length; i++) {
    out[i] = 2 * coefficients[i]! * (position[i]! - center[i]!)
  }
  return out
}

/** One exact gradient-descent step x' = x − α ∇f(x). */
export function stepQuadraticCpu(
  coefficients: ReadonlyArray<number>,
  center: ReadonlyArray<number>,
  position: ReadonlyArray<number>,
  alpha: number,
): Array<number> {
  const next = new Array<number>(position.length)
  for (let i = 0; i < position.length; i++) {
    const grad = 2 * coefficients[i]! * (position[i]! - center[i]!)
    next[i] = position[i]! - alpha * grad
  }
  return next
}

export const QUADRATIC_DEF_ID = 'theorem.live-compute/diagonal-quadratic'
export const QUADRATIC_STEP_OP = 'live-compute.step'
export const QUADRATIC_SET_ALPHA_OP = 'live-compute.set-step-size'
export const QUADRATIC_SET_POSITION_OP = 'live-compute.set-position'
export const QUADRATIC_RESET_OP = 'live-compute.reset'

export function createQuadraticDefinition(): ComponentDefinition<QuadraticWorldState> {
  return {
    id: QUADRATIC_DEF_ID,
    version: '1',
    state: {
      schema: `${QUADRATIC_DEF_ID}/state`,
      codec: {
        name: QUADRATIC_DEF_ID,
        version: '1',
        encode: (s) => structuredClone(s),
        decode: (raw) => {
          const s = raw as QuadraticWorldState
          if (!s || !Array.isArray(s.position) || !Array.isArray(s.coefficients) || !Array.isArray(s.center)) {
            throw refuse('invalid-state', 'QuadraticWorldState is missing required vector fields.')
          }
          return structuredClone(s)
        },
      },
    },
    operations: [
      QUADRATIC_STEP_OP,
      QUADRATIC_SET_ALPHA_OP,
      QUADRATIC_SET_POSITION_OP,
      QUADRATIC_RESET_OP,
    ],
    ports: [
      {
        id: 'position',
        shapeId: 'vector:f64',
        dtype: 'f64',
        unit: '1',
        clock: 'model',
        freshness: 'current',
        effects: 'pure',
        direction: 'out',
        carries: 'value',
        frame: 'world',
        sampling: 'hold',
        writer: { kind: 'owner' },
      },
      {
        id: 'gradient',
        shapeId: 'vector:f64',
        dtype: 'f64',
        unit: '1',
        clock: 'model',
        freshness: 'current',
        effects: 'pure',
        direction: 'out',
        carries: 'value',
        frame: 'world',
        sampling: 'hold',
        writer: { kind: 'owner' },
      },
    ],
    dependencies: { definitions: [] },
    initial: (args) => {
      const given = (args ?? {}) as Partial<QuadraticProblem> & {
        extensions?: Record<string, unknown>
      }
      const problem: QuadraticProblem = {
        coefficients: given.coefficients ?? [1, 4],
        center: given.center ?? [0, 0],
        initial: given.initial ?? [3, 2],
        alpha: given.alpha ?? 0.1,
        dt: given.dt ?? 1 / 60,
      }
      validateQuadraticProblem(problem)
      const position = [...problem.initial]
      return {
        step: 0,
        modelTime: 0,
        position,
        objective: evaluateQuadraticObjective(problem.coefficients, problem.center, position),
        gradient: evaluateQuadraticGradient(problem.coefficients, problem.center, position),
        coefficients: [...problem.coefficients],
        center: [...problem.center],
        initial: [...problem.initial],
        alpha: problem.alpha,
        dt: problem.dt ?? 1 / 60,
        ...(given.extensions !== undefined && {
          extensions: structuredClone(given.extensions),
        }),
      }
    },
    accessibility: {
      role: 'application',
      roleDescription: 'gradient descent model',
      label: 'Diagonal quadratic optimization world',
      describe: (s) =>
        `Step ${s.step}, objective ${s.objective.toFixed(4)}, alpha ${s.alpha}, position (${s.position.map((v) => v.toFixed(3)).join(', ')})`,
      motion: 'meaningful',
      announce: 'polite',
    },
  }
}

export function registerQuadraticOperations(construction: Construction): void {
  const stepOp: SemanticOperation<{ count?: number }> = {
    name: QUADRATIC_STEP_OP,
    version: '1',
    summary: 'Advance the diagonal-quadratic gradient descent model by count exact steps.',
    effect: 'intervention',
    target: QUADRATIC_DEF_ID,
    input: { type: 'object' },
    output: { type: 'object' },
    representation: { schema: `${QUADRATIC_DEF_ID}/step`, version: '1' },
    reproducibility: 'deterministic',
    recovery: ['rerun', 'reopen'],
    preconditions: [],
    accepts: (input): input is SemanticCall<{ count?: number }> =>
      typeof input === 'object' && input !== null && 'args' in input,
    run: (call) => {
      const prev = call.state as QuadraticWorldState
      const count = call.args.count ?? 1
      if (!Number.isInteger(count) || count < 0 || count > 100_000) {
        throw refuse('invalid-step-count', `Step count must be an integer in [0, 100000]; got ${count}.`)
      }
      let position = [...prev.position]
      for (let i = 0; i < count; i++) {
        position = stepQuadraticCpu(prev.coefficients, prev.center, position, prev.alpha)
      }
      const step = prev.step + count
      const modelTime = step * prev.dt
      return {
        state: {
          ...prev,
          step,
          modelTime,
          position,
          objective: evaluateQuadraticObjective(prev.coefficients, prev.center, position),
          gradient: evaluateQuadraticGradient(prev.coefficients, prev.center, position),
        },
      }
    },
  }

  const setAlphaOp: SemanticOperation<{ value: number }> = {
    name: QUADRATIC_SET_ALPHA_OP,
    version: '1',
    summary: 'Update the gradient-descent learning rate alpha (construction edit).',
    effect: 'construction',
    target: QUADRATIC_DEF_ID,
    input: { type: 'object' },
    output: { type: 'object' },
    representation: { schema: `${QUADRATIC_DEF_ID}/set-step-size`, version: '1' },
    reproducibility: 'deterministic',
    recovery: ['rerun', 'reopen'],
    preconditions: [],
    accepts: (input): input is SemanticCall<{ value: number }> =>
      typeof input === 'object' && input !== null && 'args' in input,
    run: (call) => {
      const prev = call.state as QuadraticWorldState
      const value = call.args.value
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw refuse('invalid-alpha', `Step size alpha must be a finite number >= 0; got ${String(value)}.`)
      }
      return { state: { ...prev, alpha: value } }
    },
  }

  const setPositionOp: SemanticOperation<{ position: ReadonlyArray<number>; resetStep?: boolean }> = {
    name: QUADRATIC_SET_POSITION_OP,
    version: '1',
    summary: 'Directly reposition the optimization iterate.',
    effect: 'construction',
    target: QUADRATIC_DEF_ID,
    input: { type: 'object' },
    output: { type: 'object' },
    representation: { schema: `${QUADRATIC_DEF_ID}/set-position`, version: '1' },
    reproducibility: 'deterministic',
    recovery: ['rerun', 'reopen'],
    preconditions: [],
    accepts: (input): input is SemanticCall<{ position: ReadonlyArray<number>; resetStep?: boolean }> =>
      typeof input === 'object' && input !== null && 'args' in input,
    run: (call) => {
      const prev = call.state as QuadraticWorldState
      const nextPos = call.args.position
      if (
        !Array.isArray(nextPos) ||
        nextPos.length !== prev.coefficients.length ||
        !nextPos.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        throw refuse('invalid-position', 'Position vector must match problem dimension with finite numbers.')
      }
      const position = [...nextPos]
      const resetStep = call.args.resetStep ?? true
      return {
        state: {
          ...prev,
          position,
          ...(resetStep && { initial: [...position], step: 0, modelTime: 0 }),
          objective: evaluateQuadraticObjective(prev.coefficients, prev.center, position),
          gradient: evaluateQuadraticGradient(prev.coefficients, prev.center, position),
        },
      }
    },
  }

  const resetOp: SemanticOperation<Record<string, never>> = {
    name: QUADRATIC_RESET_OP,
    version: '1',
    summary: 'Reset the iterate to its initial position and step 0.',
    effect: 'intervention',
    target: QUADRATIC_DEF_ID,
    input: { type: 'object' },
    output: { type: 'object' },
    representation: { schema: `${QUADRATIC_DEF_ID}/reset`, version: '1' },
    reproducibility: 'deterministic',
    recovery: ['rerun', 'reopen'],
    preconditions: [],
    accepts: (input): input is SemanticCall<Record<string, never>> =>
      typeof input === 'object' && input !== null && 'args' in input,
    run: (call) => {
      const prev = call.state as QuadraticWorldState
      const position = [...prev.initial]
      return {
        state: {
          ...prev,
          step: 0,
          modelTime: 0,
          position,
          objective: evaluateQuadraticObjective(prev.coefficients, prev.center, position),
          gradient: evaluateQuadraticGradient(prev.coefficients, prev.center, position),
        },
      }
    },
  }

  if (!construction.operations.describe(stepOp.name)) construction.define(stepOp)
  if (!construction.operations.describe(setAlphaOp.name)) construction.define(setAlphaOp)
  if (!construction.operations.describe(setPositionOp.name)) construction.define(setPositionOp)
  if (!construction.operations.describe(resetOp.name)) construction.define(resetOp)
}

export const CPU_QUADRATIC_CAPABILITIES: ReadonlyArray<EngineCapability> = [
  'reset',
  'step',
  'inspect',
  'schedule-input',
  'checkpoint',
  'restore',
]

export const CPU_QUADRATIC_ENGINE: EngineRef = {
  kind: 'theorem.cpu-quadratic',
  version: '1',
  adapter: { schema: ADAPTER_SCHEMA, version: '1' },
  observation: { schema: 'theorem.cpu-quadratic-state/1', version: '1' },
  checkpoint: { name: 'theorem.cpu-quadratic-json', version: '1' },
  capabilities: [...CPU_QUADRATIC_CAPABILITIES],
}

export const CPU_QUADRATIC_LIMITS: AdapterLimits = {
  staticExport:
    'A saved CPU trajectory preserves exact numerical parameters and positions; reopening reconstructs the deterministic recurrence cleanly.',
  sessionOnly: [],
}

/**
 * ExecutionAdapter over `Construction` for exact N-dimensional diagonal-quadratic
 * gradient descent on CPU (LC-AC-01).
 */
export class CpuQuadraticExecution implements ExecutionAdapter {
  readonly engine = CPU_QUADRATIC_ENGINE
  readonly limits = CPU_QUADRATIC_LIMITS
  readonly run: RunRef
  private readonly objectRef: ObjectRef
  private readonly initial: QuadraticWorldState
  private current: QuadraticWorldState
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []
  private nextIndex = 0n

  private constructor(given: {
    run: RunRef
    objectRef: ObjectRef
    state: QuadraticWorldState
  }) {
    this.run = given.run
    this.objectRef = given.objectRef
    this.initial = structuredClone(given.state)
    this.current = structuredClone(given.state)
  }

  static async open(given: {
    model: ModelView
    objectId: string
    run: Pick<RunRef, 'id'> & Partial<Pick<RunRef, 'source' | 'parent'>>
  }): Promise<CpuQuadraticExecution> {
    const instance = given.model.object(given.objectId)
    if (!instance) {
      throw refuse('unknown-target', `Object ${given.objectId} is not present in the construction.`)
    }
    const runRef: RunRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      id: given.run.id,
      ...(given.run.source && { source: given.run.source }),
      ...(given.run.parent && { parent: given.run.parent }),
      engine: CPU_QUADRATIC_ENGINE,
      domains: ['x-model-step'],
      reproducibility: 'deterministic',
    }
    const adapter = new CpuQuadraticExecution({
      run: runRef,
      objectRef: { id: instance.id, definition: instance.definition },
      state: instance.state as QuadraticWorldState,
    })
    await adapter.sample()
    return adapter
  }

  observations(): ReadonlyArray<Sample> {
    return structuredClone(this.samples)
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  state(): QuadraticWorldState {
    return structuredClone(this.current)
  }

  async advance(count: IntegerText = '1'): Promise<Sample> {
    const steps = Number(count)
    if (!Number.isInteger(steps) || steps < 1 || steps > 100_000) {
      throw refuse('invalid-interval', `Step count must be an integer in [1, 100000]; got ${count}.`)
    }
    let position = [...this.current.position]
    for (let i = 0; i < steps; i++) {
      position = stepQuadraticCpu(
        this.current.coefficients,
        this.current.center,
        position,
        this.current.alpha,
      )
    }
    const step = this.current.step + steps
    this.current = {
      ...this.current,
      step,
      modelTime: step * this.current.dt,
      position,
      objective: evaluateQuadraticObjective(
        this.current.coefficients,
        this.current.center,
        position,
      ),
      gradient: evaluateQuadraticGradient(
        this.current.coefficients,
        this.current.center,
        position,
      ),
    }
    return this.sample()
  }

  async intervene(object: ObjectRef, input: unknown): Promise<Intervention> {
    if (object.id !== this.objectRef.id) {
      throw refuse('unbound-object', `${object.id} is not bound to this execution.`)
    }
    const patch = (input ?? {}) as Partial<{ alpha: number; position: ReadonlyArray<number> }>
    if (typeof patch.alpha === 'number' && Number.isFinite(patch.alpha) && patch.alpha >= 0) {
      this.current = { ...this.current, alpha: patch.alpha }
    }
    if (Array.isArray(patch.position) && patch.position.length === this.current.coefficients.length) {
      const position = [...patch.position]
      this.current = {
        ...this.current,
        position,
        objective: evaluateQuadraticObjective(
          this.current.coefficients,
          this.current.center,
          position,
        ),
        gradient: evaluateQuadraticGradient(
          this.current.coefficients,
          this.current.center,
          position,
        ),
      }
    }
    const sample = await this.sample()
    const record: Intervention = { object: this.objectRef, at: sample.at, input: structuredClone(input) }
    this.history.push(record)
    return structuredClone(record)
  }

  async reset(): Promise<Sample> {
    this.current = structuredClone(this.initial)
    this.samples = []
    this.history = []
    this.nextIndex = 0n
    return this.sample()
  }

  async capture(model: ModelView): Promise<Checkpoint> {
    const last = this.samples.at(-1)
    if (!last) {
      throw refuse('no-observation', 'Cannot capture checkpoint before first sample.')
    }
    const bytes = new TextEncoder().encode(canonicalJson(this.current))
    const blob = await digestOf(this.current)
    const ref: AdapterCheckpoint = {
      engine: { kind: this.engine.kind, version: this.engine.version },
      codec: { name: 'theorem.cpu-quadratic-json', version: '1' },
      blob,
      bytes: String(bytes.byteLength),
      runId: this.run.id,
      index: last.at.index,
      time: last.at.time,
      inputHistory: await digestOf(this.history),
      verified: 'restored',
      construction: model.revision,
      objects: [this.objectRef],
    }
    return { ref, bytes }
  }

  async restore(checkpoint: Checkpoint): Promise<Sample> {
    const decoded = JSON.parse(new TextDecoder().decode(checkpoint.bytes)) as QuadraticWorldState
    this.current = structuredClone(decoded)
    return this.sample()
  }

  async commit(model: Construction, object: ObjectRef): Promise<Receipt> {
    const inst = model.object(object.id)
    if (!inst) {
      throw refuse('unknown-target', `Object ${object.id} is not present in construction.`)
    }
    return model.dispatch(QUADRATIC_SET_POSITION_OP, {
      target: this.objectRef,
      args: { position: this.current.position, resetStep: false },
      expectedRevision: inst.revision,
      entry: 'agent',
    })
  }

  dispose(): void {
    this.samples = []
    this.history = []
  }

  private async sample(): Promise<Sample> {
    const state: SampledState = {
      objects: [
        {
          id: this.objectRef.id,
          definition: this.objectRef.definition,
          state: structuredClone(this.current),
        },
      ],
    }
    const index = String(this.nextIndex++)
    const at: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: this.run.id,
      index,
      domain: 'x-model-step',
      time: String(this.current.step),
      stateDigest: await digestOf(state),
    }
    const s: Sample = { at, state }
    this.samples.push(s)
    return structuredClone(s)
  }
}

// ── 3. Typed Vector Port Graph with Explicit Conversion & Delay (LC-AC-04) ─

export interface TypedPortSpec {
  readonly id: string
  readonly direction: 'in' | 'out'
  readonly dtype: PortDtype
  readonly shape: ReadonlyArray<number>
  readonly unit: string
  readonly frame: string
  readonly clock: string
  readonly freshness?: PortFreshness
  readonly effects?: PortEffectClass
}

export interface TypedPortEdge {
  readonly id: string
  readonly from: string
  readonly to: string
  readonly converter?: string
  readonly delay?: { modelTicks: number }
}

export interface TypedConnectRequest {
  readonly from: string
  readonly to: string
  readonly sourceOverride?: Partial<Omit<TypedPortSpec, 'id' | 'direction'>>
  readonly converter?: string
  readonly replace?: boolean
  readonly instantaneous?: boolean
  readonly delay?: { modelTicks: number }
}

export interface TypedConnectOutcome {
  readonly status: 'applied' | 'rejected' | 'conflict'
  readonly operationId: string
  readonly edge?: TypedPortEdge
  readonly reasons?: ReadonlyArray<{ code: string; message: string }>
}

function toPortDescriptor(spec: TypedPortSpec): PortDescriptor {
  return {
    id: spec.id,
    shapeId: `tensor:${spec.dtype}[${spec.shape.join(',')}]`,
    dtype: spec.dtype,
    shape: spec.shape,
    unit: spec.unit,
    clock: spec.clock,
    freshness: spec.freshness ?? 'current',
    effects: spec.effects ?? 'pure',
    direction: spec.direction,
    carries: 'value',
    frame: spec.frame,
    sampling: 'hold',
    writer: spec.direction === 'out' ? { kind: 'owner' } : { kind: 'connection' },
  }
}

/**
 * Authoritative typed port graph enforcing LC-AC-04:
 * - dtype, shape, unit, frame, clock, freshness, effects identity checks
 * - explicit converter support (`cm-to-m`, etc.)
 * - single-writer policy with explicit `replace`
 * - instantaneous feedback cycle refusal + explicit `delay: { modelTicks >= 1 }` admission & tick evaluation
 * - zero mutation on rejected writes
 */
export class TypedPortGraph {
  private readonly ports = new Map<string, TypedPortSpec>()
  private readonly values = new Map<string, Array<number>>()
  private readonly edges: Array<TypedPortEdge> = []
  private readonly delayedBuffers = new Map<string, Array<Array<number>>>()
  private readonly converters: Record<string, PortConverter> = { ...BUILTIN_PORT_CONVERTERS }
  private revisionCounter = 1
  private opCounter = 0

  constructor(
    initialPorts: ReadonlyArray<TypedPortSpec>,
    initialValues?: Record<string, ReadonlyArray<number>>,
  ) {
    for (const spec of initialPorts) {
      this.ports.set(spec.id, { ...spec, shape: [...spec.shape] })
    }
    if (initialValues) {
      for (const [portId, value] of Object.entries(initialValues)) {
        this.values.set(portId, [...value])
      }
    }
  }

  get revision(): string {
    return String(this.revisionCounter)
  }

  registerConverter(converter: PortConverter): void {
    this.converters[converter.id] = converter
  }

  addPort(spec: TypedPortSpec, initialValue?: ReadonlyArray<number>): void {
    this.ports.set(spec.id, { ...spec, shape: [...spec.shape] })
    if (initialValue) this.values.set(spec.id, [...initialValue])
  }

  listPorts(): Array<TypedPortSpec> {
    return [...this.ports.values()].map((p) => ({ ...p, shape: [...p.shape] }))
  }

  listConnections(): Array<TypedPortEdge> {
    return this.edges.map((e) => ({ ...e }))
  }

  readPort(portId: string): Array<number> {
    const value = this.values.get(portId)
    if (!value) {
      const spec = this.ports.get(portId)
      if (!spec) throw refuse('unknown-port', `Port "${portId}" does not exist.`)
      const length = spec.shape.reduce((acc, d) => acc * d, 1)
      return new Array<number>(length).fill(0)
    }
    return [...value]
  }

  setPort(portId: string, value: ReadonlyArray<number>): void {
    const spec = this.ports.get(portId)
    if (!spec) throw refuse('unknown-port', `Port "${portId}" does not exist.`)
    const expectedLen = spec.shape.reduce((acc, d) => acc * d, 1)
    if (!Array.isArray(value) || value.length !== expectedLen || !value.every(Number.isFinite)) {
      throw refuse(
        'invalid-port-value',
        `Port "${portId}" expects finite vector of length ${expectedLen}.`,
      )
    }
    this.values.set(portId, [...value])
    this.propagateInstantaneous(portId)
  }

  /** Advance one model tick, flushing any admitted delayed feedback edges. */
  tickModel(): void {
    const pending: Array<{ to: string; value: Array<number> }> = []
    for (const edge of this.edges) {
      const ticks = edge.delay?.modelTicks ?? 0
      if (ticks < 1) continue
      const currentFrom = this.readPort(edge.from)
      const queue = this.delayedBuffers.get(edge.id) ?? []
      queue.push(this.applyConverter(edge.converter, currentFrom))
      if (queue.length >= ticks) {
        const delivered = queue.shift()!
        pending.push({ to: edge.to, value: delivered })
      }
      this.delayedBuffers.set(edge.id, queue)
    }
    for (const item of pending) {
      this.values.set(item.to, item.value)
      this.propagateInstantaneous(item.to)
    }
  }

  connect(request: TypedConnectRequest): TypedConnectOutcome {
    const operationId = `connect-op-${++this.opCounter}`
    const baseSource = this.ports.get(request.from)
    const targetSpec = this.ports.get(request.to)
    if (!baseSource || !targetSpec) {
      return {
        status: 'rejected',
        operationId,
        reasons: [
          {
            code: 'unknown-port',
            message: `Missing port: from=${request.from} (${Boolean(baseSource)}), to=${request.to} (${Boolean(targetSpec)}).`,
          },
        ],
      }
    }

    const effectiveSource: TypedPortSpec = request.sourceOverride
      ? {
          ...baseSource,
          ...request.sourceOverride,
          shape: request.sourceOverride.shape
            ? [...request.sourceOverride.shape]
            : [...baseSource.shape],
        }
      : baseSource

    // For feedback edges (sink -> source), permit routing a readable port back
    // into a source ONLY when an explicit delay boundary (>= 1 modelTick) is declared.
    const delayTicks = request.delay?.modelTicks ?? 0
    const isFeedbackDirection =
      effectiveSource.direction === 'in' && targetSpec.direction === 'out'

    if (request.instantaneous && delayTicks < 1) {
      const wouldCycle = hasInstantaneousCycle(
        this.edges.map((e) => ({
          from: e.from,
          to: e.to,
          delayTicks: e.delay?.modelTicks ?? 0,
        })),
        { from: request.from, to: request.to, delayTicks: 0 },
      )
      if (wouldCycle || isFeedbackDirection) {
        return {
          status: 'rejected',
          operationId,
          reasons: [
            {
              code: 'instantaneous-cycle',
              message: `Instantaneous feedback from ${request.from} to ${request.to} is forbidden without an explicit delay boundary.`,
            },
          ],
        }
      }
    }

    // Validate contract compatibility
    const fromDesc: PortDescriptor = isFeedbackDirection && delayTicks >= 1
      ? { ...toPortDescriptor(effectiveSource), direction: 'out' }
      : toPortDescriptor(effectiveSource)
    const toDesc: PortDescriptor = isFeedbackDirection && delayTicks >= 1
      ? { ...toPortDescriptor(targetSpec), direction: 'in' }
      : toPortDescriptor(targetSpec)

    const verdict = connectionVerdict(fromDesc, toDesc, {
      ...(request.converter !== undefined && { converter: request.converter }),
      converters: this.converters,
    })
    if (!verdict.ok) {
      return {
        status: 'rejected',
        operationId,
        reasons: verdict.refusals.map((r) => ({ code: r.code, message: r.message })),
      }
    }

    // Cycle check for general non-delayed edges
    if (delayTicks < 1) {
      const remaining = request.replace
        ? this.edges.filter((e) => e.to !== request.to)
        : this.edges
      if (
        hasInstantaneousCycle(
          remaining.map((e) => ({
            from: e.from,
            to: e.to,
            delayTicks: e.delay?.modelTicks ?? 0,
          })),
          { from: request.from, to: request.to, delayTicks: 0 },
        )
      ) {
        return {
          status: 'rejected',
          operationId,
          reasons: [
            {
              code: 'instantaneous-cycle',
              message: `Adding ${request.from} -> ${request.to} creates an instantaneous cycle.`,
            },
          ],
        }
      }
    }

    // Single-writer check
    const existingWriterIdx = this.edges.findIndex((e) => e.to === request.to)
    if (existingWriterIdx !== -1 && !request.replace) {
      return {
        status: 'conflict',
        operationId,
        reasons: [
          {
            code: 'multiple-writers',
            message: `Port "${request.to}" already has a writer; pass replace: true to atomically replace it.`,
          },
        ],
      }
    }

    // Commit atomically (only reached after ALL checks pass)
    if (existingWriterIdx !== -1 && request.replace) {
      const removed = this.edges.splice(existingWriterIdx, 1)[0]
      if (removed) this.delayedBuffers.delete(removed.id)
    }

    const edge: TypedPortEdge = {
      id: `wire/${this.edges.length + 1}-${this.revisionCounter}`,
      from: request.from,
      to: request.to,
      ...(request.converter !== undefined && { converter: request.converter }),
      ...(delayTicks >= 1 && { delay: { modelTicks: delayTicks } }),
    }
    this.edges.push(edge)
    this.revisionCounter += 1

    if (delayTicks < 1) {
      this.propagateInstantaneous(request.from)
    }

    return { status: 'applied', operationId, edge }
  }

  private applyConverter(converterId: string | undefined, value: Array<number>): Array<number> {
    if (!converterId) return [...value]
    const conv = this.converters[converterId]
    if (!conv) return [...value]
    const out = conv.convert(value)
    return Array.isArray(out) ? out.map(Number) : [...value]
  }

  private propagateInstantaneous(changedPortId: string): void {
    const queue: Array<string> = [changedPortId]
    const visited = new Set<string>()
    while (queue.length > 0) {
      const current = queue.shift()!
      if (visited.has(current)) continue
      visited.add(current)
      const val = this.readPort(current)
      for (const edge of this.edges) {
        if (edge.from !== current) continue
        if ((edge.delay?.modelTicks ?? 0) >= 1) continue
        const converted = this.applyConverter(edge.converter, val)
        this.values.set(edge.to, converted)
        queue.push(edge.to)
      }
    }
  }
}

// ── 4. Dual-Fence Prepared Activation (LC-AC-06) ───────────────────────────

export interface PreparedObserverSlot {
  readonly slot: string
  readonly variant: string
  readonly buildId: string
  readonly evaluate?: (state: QuadraticWorldState) => unknown
}

export interface PrepareBuildRequest {
  readonly kind: 'observer-build' | 'stateful-algorithm-change'
  readonly slot?: string
  readonly variant?: string
  readonly expectedConstructionRevision?: string
  readonly expectedActiveBindingRevision?: string
  readonly migration?: string | null
  readonly successorRun?: boolean
  readonly evaluate?: (state: QuadraticWorldState) => unknown
  readonly failPreparation?: boolean
}

export interface PrepareBuildResult {
  readonly status: 'prepared' | 'rejected'
  readonly preparedId?: string
  readonly reason?: string
  readonly capturedConstructionRevision: string
  readonly capturedActiveBindingRevision: string
}

export interface ActivateBuildResult {
  readonly status: 'applied' | 'conflict' | 'rejected'
  readonly reason?: string
  readonly activeBindingRevision: string
  readonly constructionRevision: string
  readonly runId: string
  readonly parentRunId?: string | null
  readonly activatedSlot?: PreparedObserverSlot
}

interface StoredPreparation {
  readonly id: string
  readonly request: PrepareBuildRequest
  readonly expectedConstructionRevision: string
  readonly expectedActiveBindingRevision: string
  readonly createdAt: string
}

/**
 * Dual-fence prepared activation coordinator (LC-AC-06, CDF-LIF-05):
 * Checks BOTH construction revision AND active binding revision at activation.
 * Preserves live model step/position/runId on observer activation, and enforces
 * explicit migration or successorRun lineage for mathematical model changes.
 */
export class PreparedActivationCoordinator {
  private activeBindingVersion = 1
  private prepCounter = 0
  private readonly preparations = new Map<string, StoredPreparation>()
  private readonly activeSlots = new Map<string, PreparedObserverSlot>()
  private readonly history: Array<{
    preparedId: string
    kind: string
    status: string
    atConstructionRevision: string
    activeBindingRevision: string
  }> = []

  get activeBindingRevision(): string {
    return `binding-${this.activeBindingVersion}`
  }

  slots(): Record<string, PreparedObserverSlot> {
    const out: Record<string, PreparedObserverSlot> = {}
    for (const [k, v] of this.activeSlots) out[k] = v
    return out
  }

  activationHistory() {
    return structuredClone(this.history)
  }

  restoreState(given: { activeBindingRevision: string; slots?: Record<string, PreparedObserverSlot> }): void {
    const m = /^binding-(\d+)$/.exec(given.activeBindingRevision)
    this.activeBindingVersion = m ? Number(m[1]) : this.activeBindingVersion + 1
    this.activeSlots.clear()
    if (given.slots) {
      for (const [k, v] of Object.entries(given.slots)) this.activeSlots.set(k, v)
    }
  }

  prepare(
    request: PrepareBuildRequest,
    current: { constructionRevision: string },
  ): PrepareBuildResult {
    const capturedConstructionRevision =
      request.expectedConstructionRevision ?? current.constructionRevision
    const capturedActiveBindingRevision =
      request.expectedActiveBindingRevision ?? this.activeBindingRevision

    if (request.failPreparation) {
      return {
        status: 'rejected',
        reason: 'preparation-compilation-failed',
        capturedConstructionRevision,
        capturedActiveBindingRevision,
      }
    }

    if (request.kind === 'stateful-algorithm-change') {
      if (!request.migration && !request.successorRun) {
        return {
          status: 'rejected',
          reason:
            'Stateful mathematical kernel change without declared migration requires successorRun: true to preserve scientific history.',
          capturedConstructionRevision,
          capturedActiveBindingRevision,
        }
      }
    }

    const preparedId = `prep-${++this.prepCounter}`
    this.preparations.set(preparedId, {
      id: preparedId,
      request,
      expectedConstructionRevision: capturedConstructionRevision,
      expectedActiveBindingRevision: capturedActiveBindingRevision,
      createdAt: new Date().toISOString(),
    })
    return {
      status: 'prepared',
      preparedId,
      capturedConstructionRevision,
      capturedActiveBindingRevision,
    }
  }

  activate(
    preparedId: string,
    live: {
      constructionRevision: string
      runId: string
      createSuccessorRun: (parentRunId: string) => string
    },
  ): ActivateBuildResult {
    const prep = this.preparations.get(preparedId)
    if (!prep) {
      return {
        status: 'rejected',
        reason: `Unknown preparation ${preparedId}.`,
        activeBindingRevision: this.activeBindingRevision,
        constructionRevision: live.constructionRevision,
        runId: live.runId,
      }
    }

    // Fence 1: Construction revision must match what was prepared against
    if (prep.expectedConstructionRevision !== live.constructionRevision) {
      this.history.push({
        preparedId,
        kind: prep.request.kind,
        status: 'conflict:stale-construction-revision',
        atConstructionRevision: live.constructionRevision,
        activeBindingRevision: this.activeBindingRevision,
      })
      return {
        status: 'conflict',
        reason: `Stale construction revision: prepared against ${prep.expectedConstructionRevision}, live is ${live.constructionRevision}.`,
        activeBindingRevision: this.activeBindingRevision,
        constructionRevision: live.constructionRevision,
        runId: live.runId,
      }
    }

    // Fence 2: Active binding revision must match (prevents concurrent observer overwrites)
    if (prep.expectedActiveBindingRevision !== this.activeBindingRevision) {
      this.history.push({
        preparedId,
        kind: prep.request.kind,
        status: 'conflict:stale-active-binding-revision',
        atConstructionRevision: live.constructionRevision,
        activeBindingRevision: this.activeBindingRevision,
      })
      return {
        status: 'conflict',
        reason: `Stale active binding revision: prepared against ${prep.expectedActiveBindingRevision}, live is ${this.activeBindingRevision}.`,
        activeBindingRevision: this.activeBindingRevision,
        constructionRevision: live.constructionRevision,
        runId: live.runId,
      }
    }

    this.preparations.delete(preparedId)

    if (prep.request.kind === 'observer-build') {
      this.activeBindingVersion += 1
      const slotName = prep.request.slot ?? 'measurement'
      const variant = prep.request.variant ?? `observer-${this.activeBindingVersion}`
      const activatedSlot: PreparedObserverSlot = {
        slot: slotName,
        variant,
        buildId: `build:${slotName}:${variant}:${this.activeBindingVersion}`,
        ...(prep.request.evaluate && { evaluate: prep.request.evaluate }),
      }
      this.activeSlots.set(slotName, activatedSlot)
      this.history.push({
        preparedId,
        kind: prep.request.kind,
        status: 'applied',
        atConstructionRevision: live.constructionRevision,
        activeBindingRevision: this.activeBindingRevision,
      })
      return {
        status: 'applied',
        activeBindingRevision: this.activeBindingRevision,
        constructionRevision: live.constructionRevision,
        runId: live.runId,
        activatedSlot,
      }
    }

    // Stateful algorithm change with explicit successorRun
    if (prep.request.successorRun) {
      this.activeBindingVersion += 1
      const parentRunId = live.runId
      const nextRunId = live.createSuccessorRun(parentRunId)
      this.history.push({
        preparedId,
        kind: prep.request.kind,
        status: 'applied:successor-run',
        atConstructionRevision: live.constructionRevision,
        activeBindingRevision: this.activeBindingRevision,
      })
      return {
        status: 'applied',
        activeBindingRevision: this.activeBindingRevision,
        constructionRevision: live.constructionRevision,
        runId: nextRunId,
        parentRunId,
      }
    }

    // Stateful algorithm change with explicit migration codec
    this.activeBindingVersion += 1
    this.history.push({
      preparedId,
      kind: prep.request.kind,
      status: 'applied:migrated',
      atConstructionRevision: live.constructionRevision,
      activeBindingRevision: this.activeBindingRevision,
    })
    return {
      status: 'applied',
      activeBindingRevision: this.activeBindingRevision,
      constructionRevision: live.constructionRevision,
      runId: live.runId,
    }
  }
}

// ── 5. Async Scientific Computation & Cancellation Coordinator (LC-AC-07) ──

export interface ComputationEvidenceRef {
  readonly path: string
  readonly sha256: string
  readonly mediaType: string
}

export interface BoundComputationRecord {
  readonly jobId: string
  readonly runId: string
  readonly constructionRevision: string
  readonly activeBindingRevision: string
  readonly inputDigest: string
  readonly environmentDigest: string
  readonly sequence: number
  status: 'pending' | 'completed' | 'cancelled' | 'failed'
  visibility: 'active' | 'historical'
  cancelRequested: boolean
  value?: number
  providerEvidenceRefs: Array<ComputationEvidenceRef>
}

export class AsyncComputationCoordinator {
  private readonly records = new Map<string, BoundComputationRecord>()
  private activeId: string | null = null
  private activeSequence = -1
  private sequenceCounter = 0
  readonly maxConcurrent: number

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = maxConcurrent
  }

  get activeComputationId(): string | null {
    return this.activeId
  }

  outstandingCount(): number {
    let count = 0
    for (const r of this.records.values()) {
      if (r.status === 'pending' && !r.cancelRequested) count += 1
    }
    return count
  }

  list(): Array<BoundComputationRecord> {
    return [...this.records.values()].map((r) => structuredClone(r))
  }

  registerSubmission(given: {
    jobId: string
    runId: string
    constructionRevision: string
    activeBindingRevision: string
    inputDigest: string
    environmentDigest: string
  }): BoundComputationRecord {
    const rec: BoundComputationRecord = {
      ...given,
      sequence: ++this.sequenceCounter,
      status: 'pending',
      visibility: 'historical',
      cancelRequested: false,
      providerEvidenceRefs: [],
    }
    this.records.set(given.jobId, rec)
    return structuredClone(rec)
  }

  cancel(jobId: string): { status: 'cancelled' | 'unknown'; jobId: string } {
    const rec = this.records.get(jobId)
    if (!rec) return { status: 'unknown', jobId }
    rec.cancelRequested = true
    rec.visibility = 'historical'
    if (rec.status === 'pending') {
      rec.status = 'cancelled'
    }
    return { status: 'cancelled', jobId }
  }

  /**
   * Deliver a completed provider result while enforcing strict revision/order
   * attribution and cancellation authority revocation (LC-AC-07).
   */
  deliverCompletion(given: {
    jobId: string
    value: number
    providerEvidenceRefs: ReadonlyArray<ComputationEvidenceRef>
  }): BoundComputationRecord {
    const rec = this.records.get(given.jobId)
    if (!rec) {
      throw refuse('unknown-computation', `No computation registered for jobId ${given.jobId}.`)
    }
    rec.value = given.value
    rec.providerEvidenceRefs = [...given.providerEvidenceRefs]

    // Revoked/cancelled completion NEVER becomes active; retained as historical with original bindings.
    if (rec.cancelRequested) {
      rec.status = 'cancelled'
      rec.visibility = 'historical'
      return structuredClone(rec)
    }

    rec.status = 'completed'
    // Only a newer submission may become active; out-of-order older completions remain historical.
    if (rec.sequence > this.activeSequence) {
      if (this.activeId) {
        const prior = this.records.get(this.activeId)
        if (prior) prior.visibility = 'historical'
      }
      rec.visibility = 'active'
      this.activeId = rec.jobId
      this.activeSequence = rec.sequence
    } else {
      rec.visibility = 'historical'
    }
    return structuredClone(rec)
  }
}

// ── 6. Durable Assets & Idempotent Effect Ledger (LC-AC-08, LC-AC-11, 12) ──

export interface DurableAssetRecord {
  readonly id: string
  readonly kind: 'native-source' | 'derived-glb' | 'generated-image' | 'cables-patch' | 'custom-op'
  readonly category: 'source' | 'derived-geometry' | 'appearance' | 'scientific-evidence'
  readonly sha256: string
  readonly mediaType: string
  readonly bytesLength: number
  readonly license?: string
  readonly provenance?: Record<string, unknown>
}

export interface SettledEffectRecord {
  readonly operationId: string
  readonly receiptId: string
  readonly inputDigest: string
  readonly providerSubmissionId: string
  readonly physicalEffectId: string
  readonly assetId?: string
  readonly settledAt: string
}

export class DurableAssetEffectLedger {
  private readonly assets = new Map<string, DurableAssetRecord>()
  private readonly effects = new Map<string, SettledEffectRecord>()

  addAsset(asset: DurableAssetRecord): void {
    this.assets.set(asset.id, structuredClone(asset))
  }

  getAsset(id: string): DurableAssetRecord | undefined {
    const found = this.assets.get(id)
    return found ? structuredClone(found) : undefined
  }

  listAssets(): Array<DurableAssetRecord> {
    return [...this.assets.values()].map((a) => structuredClone(a))
  }

  recordSettledEffect(effect: SettledEffectRecord): void {
    this.effects.set(effect.operationId, structuredClone(effect))
  }

  listEffects(): Array<SettledEffectRecord> {
    return [...this.effects.values()].map((e) => structuredClone(e))
  }

  /**
   * Reconciles a retry against settled effects:
   * - Matching `operationId` + matching `inputDigest` returns the settled receipt without re-invoking the provider.
   * - Matching `operationId` + changed `inputDigest` refuses with `conflict`.
   */
  reconcileEffect(given: {
    operationId: string
    inputDigest: string
  }):
    | { status: 'reconciled'; receiptId: string; effect: SettledEffectRecord }
    | { status: 'conflict'; reason: string }
    | { status: 'not-found' } {
    const existing = this.effects.get(given.operationId)
    if (!existing) return { status: 'not-found' }
    if (existing.inputDigest !== given.inputDigest) {
      return {
        status: 'conflict',
        reason: `Idempotency key "${given.operationId}" was settled with inputDigest ${existing.inputDigest}, not ${given.inputDigest}.`,
      }
    }
    return {
      status: 'reconciled',
      receiptId: existing.receiptId,
      effect: structuredClone(existing),
    }
  }
}

// ── 7. Multi-View World Projection & Resource Accounting (LC-AC-05, LC-AC-15)

export interface LiveViewProjection {
  readonly viewId: string
  readonly kind: 'scene' | 'table' | 'cables' | 'scenery' | 'inspector'
  readonly canvasId: string
  readonly worldId: string
  readonly runId: string
  readonly position: Array<number>
  readonly step: number
  readonly renderFramesObserved: number
}

export interface OwnedResourceEntry {
  readonly id: string
  readonly type: string
  readonly owner: string
}

export class MultiViewWorldHost {
  readonly worldId: string
  readonly artifactId: string
  readonly constructionId: string
  private readonly views = new Map<
    string,
    { viewId: string; kind: LiveViewProjection['kind']; canvasId: string; renders: number }
  >()
  private readonly ownedResources = new Map<string, OwnedResourceEntry>()
  private viewSeq = 0

  constructor(given: { artifactId: string; constructionId: string; worldId: string }) {
    this.artifactId = given.artifactId
    this.constructionId = given.constructionId
    this.worldId = given.worldId
  }

  trackResource(entry: OwnedResourceEntry): void {
    this.ownedResources.set(entry.id, entry)
  }

  releaseResource(id: string): void {
    this.ownedResources.delete(id)
  }

  liveOwnedResources(): Array<OwnedResourceEntry> {
    return [...this.ownedResources.values()].sort((a, b) => a.id.localeCompare(b.id))
  }

  openView(given: { kind: LiveViewProjection['kind']; canvasId: string }): { viewId: string } {
    const viewId = `view-${++this.viewSeq}-${given.canvasId}`
    this.views.set(viewId, {
      viewId,
      kind: given.kind,
      canvasId: given.canvasId,
      renders: 0,
    })
    this.trackResource({
      id: `resource:${viewId}`,
      type: `view:${given.kind}`,
      owner: given.canvasId,
    })
    return { viewId }
  }

  recordRenderFrames(count: number): void {
    for (const view of this.views.values()) {
      view.renders += count
    }
  }

  readView(
    viewId: string,
    liveState: { runId: string; step: number; position: ReadonlyArray<number> },
  ): LiveViewProjection {
    const view = this.views.get(viewId)
    if (!view) {
      throw refuse('unknown-view', `View "${viewId}" is not mounted.`)
    }
    return {
      viewId: view.viewId,
      kind: view.kind,
      canvasId: view.canvasId,
      worldId: this.worldId,
      runId: liveState.runId,
      position: [...liveState.position],
      step: liveState.step,
      renderFramesObserved: view.renders,
    }
  }

  closeView(viewId: string): void {
    this.views.delete(viewId)
    this.releaseResource(`resource:${viewId}`)
  }

  openViewIds(): Array<string> {
    return [...this.views.keys()]
  }
}

// ── 8. Authorable Reusable Measurement Component Catalog (LC-AC-09) ────────

export interface ReusableComponentEntry {
  readonly id: string
  readonly version: string
  readonly name: string
  readonly description: string
  readonly source: string
  readonly sourceSha256: string
  readonly ports: ReadonlyArray<PortDescriptor>
  readonly authoredAt: string
  readonly authoringPrompt?: string
}

/**
 * Evaluates a published pure JavaScript/TypeScript measurement component's
 * executable source (`export default function measure(input)` or
 * `function measure(input)`) cleanly on arbitrary finite vector inputs.
 */
export function compileReusableMeasurement(source: string): (input: ReadonlyArray<number>) => number {
  const normalized = source
    .replace(/export\s+default\s+function\s+/, 'function ')
    .replace(/export\s+function\s+/, 'function ')
    .replace(/export\s+const\s+/, 'const ')
  const factory = new Function(
    'input',
    `"use strict";\n${normalized}\nif (typeof measure === 'function') return measure(input);\nif (typeof compute === 'function') return compute(input);\nif (typeof evaluate === 'function') return evaluate(input);\nthrow new Error('Component source must define measure(input), compute(input), or evaluate(input).');`,
  ) as (input: ReadonlyArray<number>) => unknown
  return (input: ReadonlyArray<number>) => {
    if (!Array.isArray(input) || !input.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw refuse('invalid-measurement-input', 'Input must be a finite numeric vector.')
    }
    const result = factory(input)
    if (typeof result !== 'number' || !Number.isFinite(result)) {
      throw refuse('invalid-measurement-output', `Measurement returned non-finite output: ${String(result)}`)
    }
    return result
  }
}

export function createLiveConstruction(given: {
  source: ArtifactSourceRef
  problem: QuadraticProblem
  objectId?: string
  extensions?: Record<string, unknown>
}): { construction: Construction; objectId: string; definition: ComponentDefinition<QuadraticWorldState> } {
  const definition = createQuadraticDefinition()
  const construction = new Construction({
    definitions: [definition],
    source: given.source,
  })
  registerQuadraticOperations(construction)
  const objectId = given.objectId ?? 'quadratic:world'
  construction.instantiate({
    id: objectId,
    definition: { id: definition.id, version: definition.version },
    args: {
      ...given.problem,
      ...(given.extensions !== undefined && { extensions: given.extensions }),
    },
  })
  return { construction, objectId, definition }
}
