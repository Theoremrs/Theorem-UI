// SOURCING: the loss model of the gradient-descent exemplar, unchanged
// (`gradient-descent-kit/model.ts`: the bowl, its gradient, the exemplar's own
// start and step), and the SDK's one validated act path. What is new here is
// the SCENE as a construction (PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md
// DR-01/DR-02, TR-20): the iterate is an object with a durable identity and an
// intervention operation, the path is the run's own ordered observations, and
// the settings are the run's declared parameters. Nothing draws it: the
// component beside this file does, from this model alone.
import { ARTIFACT_RUNTIME_SCHEMA, digestOf } from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  EngineRef,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import { Construction } from '@/lib/blocks/sdk/construction'
import type {
  SemanticCall,
  SemanticOperation,
} from '@/lib/blocks/sdk/operations'
import type { ComponentDefinition } from '@/lib/blocks/sdk/types'
import { bowl, gradAt, lossAt } from '../gradient-descent-kit/model'
import type { Bowl, Point, Settings } from '../gradient-descent-kit/model'

/** The iterate's definition: one point of the loss landscape. */
export const DESCENT_POINT = 'theorem.example/descent-point'

/** The one act the iterate offers: an input applied inside the run. */
export const DESCENT_PLACE = 'descent.place'

/** How far from the minimum the landscape is drawn and accepted, on either
 * axis. */
export const DESCENT_BOUNDS = 3.2

/** The exemplar's own start: up and to the left of the minimum. */
export const DESCENT_START: Point = [-1.7, 1.35]

/** The exemplar's zig-zag: η 1.6 flips the steep error's sign every step while
 * the flat one keeps 0.8. */
export const DESCENT_SETTINGS: Settings = { kappa: 8, eta: 1.6, beta: 0 }

/** How many steps one Play runs to, unless the person stops it first. */
export const DESCENT_STEPS = 24

/** What a step point is: where the iterate stands, in the bowl's own axes. */
export interface PointState {
  x: number
  y: number
}

/** A coordinate as the model keeps it: never a signed zero. */
const clean = (value: number): number => (value === 0 ? 0 : value)

/** The point's state, written as the two coordinates it is. */
export const pointCodec: StateCodec<PointState> = {
  name: 'theorem.example/descent-point',
  version: '1',
  encode: (state) => ({ x: state.x, y: state.y }),
  decode: (encoded) => {
    const { x, y } = (encoded ?? {}) as Partial<PointState>
    if (typeof x !== 'number' || typeof y !== 'number')
      throw new Error('A step point is two coordinates of the loss landscape.')
    return { x, y }
  },
}

/**
 * Puts the iterate at a point of the landscape. An `intervention`: the input is
 * applied inside the run as it arrives and recorded in order, so it is not an
 * undoable edit and cancelling a drag cannot pretend it did not happen.
 */
export const descentPlace: SemanticOperation<PointState> = {
  name: DESCENT_PLACE,
  version: '1',
  summary:
    'Puts the iterate at a point of the loss landscape, in the bowl\u2019s own axes.',
  effect: 'intervention',
  target: DESCENT_POINT,
  units: { x: '\u03b8', y: '\u03b8' },
  input: {
    type: 'object',
    required: ['x', 'y'],
    additionalProperties: false,
    properties: {
      x: {
        type: 'number',
        description: 'the flat axis, in the bowl\u2019s own units',
      },
      y: {
        type: 'number',
        description: 'the steep axis, in the bowl\u2019s own units',
      },
    },
  },
  output: { type: 'object', description: 'The iterate, at its new point.' },
  representation: {
    schema: 'theorem.example/descent-point-state',
    version: '1',
  },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  examples: [{ input: { x: 0, y: 0 }, note: 'the minimum itself' }],
  preconditions: [
    {
      kind: 'in-range',
      argument: 'x',
      min: -DESCENT_BOUNDS,
      max: DESCENT_BOUNDS,
    },
    {
      kind: 'in-range',
      argument: 'y',
      min: -DESCENT_BOUNDS,
      max: DESCENT_BOUNDS,
    },
  ],
  accepts: (input): input is SemanticCall<PointState> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { x: clean(call.args.x), y: clean(call.args.y) },
  }),
}

/** The one object of this scene: a point of the landscape a person drags. */
export const DESCENT_DEFINITION: ComponentDefinition<PointState> = {
  id: DESCENT_POINT,
  version: '1',
  state: { schema: 'theorem.example/descent-point-state', codec: pointCodec },
  operations: [DESCENT_PLACE],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const at = (args ?? { x: 0, y: 0 }) as Partial<PointState>
    return { x: clean(at.x ?? 0), y: clean(at.y ?? 0) }
  },
  // What the iterate is to a person who cannot see it: the words are the
  // definition's own, in the units its state is written in.
  accessibility: {
    role: 'figure',
    roleDescription: 'step point',
    label: 'Step point',
    summary:
      'The iterate of a gradient-descent run on a loss landscape. Drag it, or use the arrow keys, to apply an input inside the run.',
    describe: (state) =>
      `at \u03b8\u2081 ${state.x.toFixed(2)}, \u03b8\u2082 ${state.y.toFixed(2)}`,
    // The iterate moving IS the run, not an animation of it.
    motion: 'meaningful',
    announce: 'polite',
  },
}

/** The engine a descent run is produced by, as a run reference names it. */
export const DESCENT_ENGINE: EngineRef = {
  kind: 'theorem.example/descent',
  version: '1',
  adapter: { schema: 'theorem.adapters/1', version: '1' },
  observation: { schema: 'theorem.example/descent-state/1', version: '1' },
  // Nothing here can be restored from a reference alone: a checkpoint names
  // bytes, and this run's are the iterate it stood at.
  capabilities: ['reset', 'step', 'inspect', 'schedule-input'],
}

/** One moment of the run: the iterate, and what it cost. */
export interface DescentObservation {
  at: ObservationRef
  /** Where the iterate stood, in the bowl's own axes. */
  point: Point
  /** The loss there, as the run's own model computes it. */
  loss: number
}

/** One input applied inside the run, at the moment it was applied. */
export interface DescentInput {
  at: ObservationRef
  point: Point
}

/** What a run is told: whose it is, and the two settings it is declared with. */
export interface DescentRunOptions {
  /** The run's own identity, so two runs of one scene are two records. */
  id: string
  source?: ArtifactSourceRef
  settings?: Settings
  start?: Point
}

/**
 * The descent run: the SDK's own run record over an object of the scene. It
 * holds no model of its own — the construction is the authority, the iterate is
 * one of its objects, and every step is written back through
 * `Construction.dispatch`. What it adds is what a run adds: ordered
 * observations, the inputs applied in order, and a parameter set a person can
 * change (which starts a new run, because a step size is not an edit).
 */
export class DescentRun {
  readonly run: RunRef
  private settings: Settings
  private readonly start: Point
  private samples: Array<DescentObservation> = []
  private inputs: Array<DescentInput> = []

  constructor(given: DescentRunOptions) {
    this.settings = { ...DESCENT_SETTINGS, ...given.settings }
    this.start = given.start ?? DESCENT_START
    this.run = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      id: given.id,
      ...(given.source && { source: given.source }),
      engine: DESCENT_ENGINE,
      // One count is one step: an event index, not a clock.
      domains: ['event'],
      reproducibility: 'deterministic',
    }
  }

  /** The settings the run is declared with, as the picture reads them. */
  get parameters(): Settings {
    return { ...this.settings }
  }

  /** Where the run has reached, in the bowl's own axes. */
  get point(): Point {
    return this.samples.at(-1)?.point ?? this.start
  }

  /** The loss at the point the run has reached. */
  get loss(): number {
    return this.samples.at(-1)?.loss ?? this.cost(this.start)
  }

  observations(): ReadonlyArray<DescentObservation> {
    return this.samples.map((sample) => structuredClone(sample))
  }

  /** The inputs applied so far, in order: the run's own history. */
  interventions(): ReadonlyArray<DescentInput> {
    return this.inputs.map((input) => structuredClone(input))
  }

  /** The loss at a point of the landscape, as this run's settings compute it. */
  cost(point: Point): number {
    return lossAt(point, bowl(this.settings.kappa))
  }
  /** Starts the run at its start point: a new run, with its own first moment. */
  async reset(): Promise<DescentObservation> {
    this.samples = []
    this.inputs = []
    return this.sample(this.start)
  }

  /**
   * Takes one step of gradient descent from where the model stands, writes the
   * new iterate back through the one validated path, and samples it. A refused
   * write moves nothing: the run keeps the moment it had.
   */
  async advance(
    model: Construction,
    target: { id: string },
  ): Promise<DescentObservation> {
    const from = this.point
    const gradient = gradAt(from, bowl(this.settings.kappa))
    const next: Point = [
      clean(from[0] - this.settings.eta * gradient[0]),
      clean(from[1] - this.settings.eta * gradient[1]),
    ]
    const instance = model.object(target.id)
    if (!instance) throw new Error(`there is no object ${target.id} to step`)
    const receipt = await model.dispatch(DESCENT_PLACE, {
      target: { id: target.id, definition: instance.definition },
      args: { x: next[0], y: next[1] },
      // The iterate is where the run left it: a scene that moved on refuses
      // this step rather than stepping from somewhere else.
      expectedRevision: instance.revision,
      // A program writing to the model is the vocabulary's own word for an
      // agent; it is not a pointer, a key or a precise entry.
      entry: 'agent',
    })
    if (receipt.outcome !== 'accepted')
      throw new Error(
        receipt.refusal?.message ??
          `the step was ${receipt.outcome} and was not applied`,
      )
    return this.sample(next)
  }

  /**
   * Records an input the model applied outside the run — a drag or a key — at
   * the moment the run now stands, and samples where it put the iterate. This
   * is what makes a drag an intervention rather than an edit: the run keeps it
   * in order, and the path shows the jump it made.
   */
  async applied(point: Point): Promise<DescentObservation> {
    const sample = await this.sample(point)
    this.record(sample)
    return sample
  }

  /**
   * Declares new settings. A step size is not an edit to the construction: the
   * run starts again from its start point, with the same identity.
   */
  reconfigure(settings: Partial<Settings>): Promise<DescentObservation> {
    this.settings = { ...this.settings, ...settings }
    return this.reset()
  }

  private record(sample: DescentObservation) {
    this.inputs.push({ at: structuredClone(sample.at), point: sample.point })
  }

  private async sample(point: Point): Promise<DescentObservation> {
    const sample = await this.moment(point)
    this.samples.push(sample)
    return structuredClone(sample)
  }

  private async moment(point: Point): Promise<DescentObservation> {
    const loss = this.cost(point)
    return {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: this.run.id,
        index: String(this.samples.length),
        domain: 'event',
        time: String(this.samples.length),
        stateDigest: await digestOf({ point: [point[0], point[1]], loss }),
      },
      point: [point[0], point[1]],
      loss,
    }
  }
}

/** The bowl's own axes, as unit vectors in the landscape's coordinates. */
export interface DescentAxes {
  /** The direction of the largest curvature: the error that flips sign. */
  steep: Point
  /** The direction of the smallest curvature: the one the path creeps along. */
  flat: Point
}

/**
 * The eigenvectors of the loss matrix, from the matrix itself. The exemplar's
 * own `AXES` constant is the reflection of these across the x axis (and its
 * contour routine is rotated the same way), so this reference derives them
 * rather than restating them: a steep axis that is not the steep one is worse
 * than no label at all.
 */
export function descentAxes(matrix: Bowl): DescentAxes {
  const across = matrix.a12
  const down = matrix.lSteep - matrix.a11
  const length = Math.hypot(across, down)
  const steep: Point =
    length < 1e-9
      ? matrix.a11 >= matrix.a22
        ? [1, 0]
        : [0, 1]
      : [across / length, down / length]
  return { steep, flat: [-steep[1], steep[0]] }
}

/** The scene a component draws: the construction, its one object and its run. */
export interface RunningDescent {
  construction: Construction
  run: DescentRun
  /** The object every act on this scene reaches, by identity. */
  id: string
  settings: Settings
}

/** Starts the reference construction: one iterate, and the run that walks it. */
export function startDescent(
  given: {
    settings?: Settings
    start?: Point
    /** The artifact revision its calls keep their results under. */
    source?: { documentId: string; position: string; contentDigest: string }
  } = {},
): RunningDescent {
  const settings = { ...DESCENT_SETTINGS, ...given.settings }
  const start = given.start ?? DESCENT_START
  const source: ArtifactSourceRef = given.source
    ? {
        kind: 'document',
        documentId: given.source.documentId,
        position: given.source.position,
        contentDigest: given.source.contentDigest,
      }
    : {
        kind: 'document',
        documentId: 'reference-gradient-descent',
        position: '1',
        contentDigest: 'sha256:reference-gradient-descent',
      }
  const construction = new Construction({
    definitions: [DESCENT_DEFINITION],
    source,
  })
  construction.define(descentPlace)
  construction.instantiate({
    id: 'descent/point',
    definition: {
      id: DESCENT_DEFINITION.id,
      version: DESCENT_DEFINITION.version,
    },
    args: { x: start[0], y: start[1] },
  })
  return {
    construction,
    run: new DescentRun({
      id: 'run/gradient-descent',
      source,
      settings,
      start,
    }),
    id: 'descent/point',
    settings,
  }
}
