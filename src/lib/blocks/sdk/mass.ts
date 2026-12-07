// SOURCING: none: the reference object of the layer (SPEC 4.1, TR-01/02): a
// point with a mass, whose position in a 10 m workspace IS its domain state.
// Every way of moving it — a pointer drag, an arrow key, a precise entry, an
// agent — calls `mass.move`; nothing else can change where it is, and a place
// outside the workspace is refused rather than clamped.
import type { StateCodec } from './codec'
import type { SemanticCall, SemanticOperation } from './operations'
import type { ComponentDefinition, PortDescriptor } from './types'

/** A place in the workspace, in metres. `y` grows up. */
export interface Point {
  x: number
  y: number
}

/** What a mass is: where it is. */
export interface MassState {
  position: Point
}

/**
 * A coordinate as the model keeps it: never a signed zero. `-0` and `0` are one
 * place, and JSON has one form for them, so the model does too — a drag that
 * comes back to the origin and a key that nudges there agree exactly.
 */
export const place = (value: number): number => (value === 0 ? 0 : value)

/** How far from the origin a mass may be placed, in metres, on either axis. */
export const MASS_BOUNDS = 10

/** The operation that moves a mass. */
export const MASS_MOVE = 'mass.move'

/** The mass's state, written as the place it is at. */
export const massCodec: StateCodec<MassState> = {
  name: 'theorem.example/mass',
  version: '1',
  encode: (state) => ({
    position: { x: state.position.x, y: state.position.y },
  }),
  decode: (encoded) => {
    const position = (encoded as MassState | undefined)?.position
    if (
      !position ||
      typeof position.x !== 'number' ||
      typeof position.y !== 'number'
    )
      throw new Error('A mass state is a position in metres.')
    return { position: { x: position.x, y: position.y } }
  },
}

/** Where a connection asks a mass to go; the operation a step would invoke reads it. */
const ports: ReadonlyArray<PortDescriptor> = [
  {
    id: 'position',
    shapeId: 'theorem.vec2@1',
    scalar: {
      valueType: 'number',
      unit: 'm',
      clock: 'settlement',
      rate: { kind: 'event-driven' },
    },
    direction: 'out',
    carries: 'value',
    frame: 'workspace',
    sampling: 'hold',
    writer: { kind: 'owner' },
  },
  {
    id: 'target',
    shapeId: 'theorem.vec2@1',
    scalar: {
      valueType: 'number',
      unit: 'm',
      clock: 'settlement',
      rate: { kind: 'event-driven' },
    },
    direction: 'in',
    carries: 'value',
    frame: 'workspace',
    sampling: 'hold',
    writer: { kind: 'connection' },
  },
]

/**
 * The reference component: one mass at a place in the workspace. A second mass
 * is a second instance of this definition, never a second kind of object.
 */
export const MASS_DEFINITION: ComponentDefinition<MassState> = {
  id: 'theorem.example/mass',
  version: '1',
  state: { schema: 'theorem.example/mass-state', codec: massCodec },
  operations: [MASS_MOVE],
  ports,
  dependencies: { definitions: [] },
  initial: (args) => {
    const at = (args ?? { x: 0, y: 0 }) as Partial<Point>
    return { position: { x: place(at.x ?? 0), y: place(at.y ?? 0) } }
  },
  // What the mass is to a person who cannot see it (TR-22): the words are the
  // definition's own, in the same units as its state, and `semantics.ts`
  // projects them over the scene rather than a second description being written
  // by hand.
  accessibility: {
    role: 'figure',
    roleDescription: 'mass',
    label: 'Mass',
    summary: 'A point mass in a ten metre workspace. Arrow keys move it.',
    describe: (state) =>
      `at ${state.position.x} m right, ${state.position.y} m up`,
    // The mass moving IS the simulation, not an animation of it.
    motion: 'meaningful',
    announce: 'polite',
  },
}

/**
 * Moves the mass to a place in the workspace. A construction edit: one
 * completed drag is one undoable change, its preview is transient, and the
 * result the artifact store keeps names exactly the target, the state it was
 * applied to and the place it went to.
 */
export const massMove: SemanticOperation<Point> = {
  name: MASS_MOVE,
  version: '1',
  summary:
    'Moves the mass to a place in the workspace, given in metres from the origin.',
  effect: 'construction',
  target: MASS_DEFINITION.id,
  units: { x: 'm', y: 'm' },
  input: {
    type: 'object',
    required: ['x', 'y'],
    additionalProperties: false,
    properties: {
      x: { type: 'number', description: 'metres right of the origin' },
      y: { type: 'number', description: 'metres above the origin' },
    },
  },
  output: {
    type: 'object',
    description: 'The mass, at its new position.',
  },
  representation: { schema: 'theorem.example/mass-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  examples: [{ input: { x: 1, y: 2 }, note: 'one metre right, two metres up' }],
  preconditions: [
    { kind: 'in-range', argument: 'x', min: -MASS_BOUNDS, max: MASS_BOUNDS },
    { kind: 'in-range', argument: 'y', min: -MASS_BOUNDS, max: MASS_BOUNDS },
  ],
  accepts: (input): input is SemanticCall<Point> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { position: { x: place(call.args.x), y: place(call.args.y) } },
  }),
}
