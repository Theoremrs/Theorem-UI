// SOURCING: the SDK's own construction acts (`construction-ops.ts`:
// create/duplicate/delete/extract, registered as semantic operations) and its
// port contract (`port.ts`: two ports agree by identity, one writer per input).
// What this file adds is the SCENE: a small spring network whose knots are
// objects, whose springs are the scene's own signal connections, and whose acts
// are the four the framework declares — a scene a person can build on, not a
// picture of one.
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import { Construction } from '@/lib/blocks/sdk/construction'
import { defineConstructionOperations } from '@/lib/blocks/sdk/construction-ops'
import { place } from '@/lib/blocks/sdk/mass'
import type { Point } from '@/lib/blocks/sdk/mass'
import type {
  SemanticCall,
  SemanticOperation,
} from '@/lib/blocks/sdk/operations'
import type {
  ComponentDefinition,
  PortDescriptor,
  SignalConnection,
} from '@/lib/blocks/sdk/types'

/** The knot's definition: one node of the network. */
export const KNOT = 'theorem.example/knot'

/** The knot's one act: where it stands. A construction edit, one undo. */
export const KNOT_MOVE = 'knot.move'

/** How far from the origin a knot may be placed, in metres, on either axis. */
export const TOY_BOUNDS = 5

/** What a knot is: where it stands in the network. */
export interface KnotState {
  position: Point
}

export const knotCodec: StateCodec<KnotState> = {
  name: KNOT,
  version: '1',
  encode: (state) => ({
    position: { x: state.position.x, y: state.position.y },
  }),
  decode: (encoded) => {
    const position = (encoded as KnotState | undefined)?.position
    if (
      !position ||
      typeof position.x !== 'number' ||
      typeof position.y !== 'number'
    )
      throw new Error('A knot state is a position in metres.')
    return { position: { x: position.x, y: position.y } }
  },
}

/**
 * The two ports a spring reads and writes: what the knot pulls with, and what it
 * is pulled by. One shape, one unit, one clock and one frame, so a connection
 * between two knots agrees by identity and nothing has to be converted.
 */
const PULL = {
  shapeId: 'theorem.scalar@1',
  scalar: {
    valueType: 'number' as const,
    unit: 'N',
    clock: 'settlement' as const,
    rate: { kind: 'event-driven' as const },
  },
  carries: 'value' as const,
  frame: 'workspace' as const,
  sampling: 'hold' as const,
}

const ports: ReadonlyArray<PortDescriptor> = [
  {
    id: 'tension',
    ...PULL,
    direction: 'out',
    writer: { kind: 'owner' },
  },
  {
    id: 'pull',
    ...PULL,
    direction: 'in',
    writer: { kind: 'connection' },
  },
]

/** Moves a knot to a place in the network. One completed drag is one edit. */
export const knotMove: SemanticOperation<Point> = {
  name: KNOT_MOVE,
  version: '1',
  summary: 'Moves a knot to a place in the network, in metres from the origin.',
  effect: 'construction',
  target: KNOT,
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
  output: { type: 'object', description: 'The knot, at its new place.' },
  representation: { schema: 'theorem.example/knot-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  examples: [{ input: { x: 1, y: 1 }, note: 'a metre up and to the right' }],
  preconditions: [
    { kind: 'in-range', argument: 'x', min: -TOY_BOUNDS, max: TOY_BOUNDS },
    { kind: 'in-range', argument: 'y', min: -TOY_BOUNDS, max: TOY_BOUNDS },
  ],
  accepts: (input): input is SemanticCall<Point> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { position: { x: place(call.args.x), y: place(call.args.y) } },
  }),
}

export const KNOT_DEFINITION: ComponentDefinition<KnotState> = {
  id: KNOT,
  version: '1',
  state: { schema: 'theorem.example/knot-state', codec: knotCodec },
  operations: [KNOT_MOVE],
  ports,
  dependencies: { definitions: [] },
  initial: (args) => {
    const at = (args ?? { x: 0, y: 0 }) as Partial<Point>
    return { position: { x: place(at.x ?? 0), y: place(at.y ?? 0) } }
  },
  accessibility: {
    role: 'figure',
    roleDescription: 'knot',
    label: 'Knot',
    summary:
      'A knot in a spring network. Drag it, or use the arrow keys, to move it; the springs it is in follow it.',
    describe: (state) =>
      `at ${state.position.x.toFixed(2)} m right, ${state.position.y.toFixed(2)} m up`,
    motion: 'meaningful',
    announce: 'polite',
  },
}

/** The knots the reference network starts with, and where they are. */
export const TOY_LAYOUT: ReadonlyArray<{ id: string; at: Point }> = [
  { id: 'knot/a', at: { x: -2.6, y: 0.9 } },
  { id: 'knot/b', at: { x: -0.4, y: 1.7 } },
  { id: 'knot/c', at: { x: 1.6, y: 0.6 } },
  { id: 'knot/d', at: { x: 2.9, y: -0.9 } },
]

/**
 * The springs the reference network starts with: which knot pulls which. Each
 * knot's `pull` has ONE writer — a chain, not a mesh — because the framework's
 * own port rule says one quantity has one writer, and a scene that broke it
 * would be refused by the first act that re-reads it.
 */
export const TOY_WIRES: ReadonlyArray<{
  id: string
  from: string
  to: string
}> = [
  { id: 'spring/1', from: 'knot/a', to: 'knot/b' },
  { id: 'spring/2', from: 'knot/b', to: 'knot/c' },
  { id: 'spring/3', from: 'knot/c', to: 'knot/d' },
]

/**
 * The distance a spring rests at, against the distance it was strung at: a
 * little shorter, so the network starts under tension and a drag changes it.
 */
export const SPRING_REST = 0.82

/** The scene a component draws: the construction and the springs' rest lengths. */
export interface RunningTrustToy {
  construction: Construction
  /** The knot a press starts on: the first one the scene holds. */
  id: string
  /** The distance each spring was strung at, by wire identity. */
  rest: ReadonlyMap<string, number>
}

/** How far apart two places are, in metres. */
export const apart = (a: Point, b: Point): number =>
  Math.hypot(a.x - b.x, a.y - b.y)

/**
 * What a spring is doing, from the two places it joins: how far it is stretched
 * against the distance it was strung at. Zero is slack, one is twice as long as
 * it was. Nothing here moves anything: it is what the picture says about a
 * connection the model already has.
 */
export function stretchOf(from: Point, to: Point, rest: number): number {
  return rest <= 0 ? 0 : Math.max(0, apart(from, to) / rest - 1)
}

/** Starts the reference network: four knots, four springs, and the four acts. */
export function startTrustToy(
  given: {
    source?: { documentId: string; position: string; contentDigest: string }
  } = {},
): RunningTrustToy {
  const construction = new Construction({
    definitions: [KNOT_DEFINITION],
    source: given.source
      ? {
          kind: 'document',
          documentId: given.source.documentId,
          position: given.source.position,
          contentDigest: given.source.contentDigest,
        }
      : {
          kind: 'document',
          documentId: 'reference-trust-toy',
          position: '1',
          contentDigest: 'sha256:reference-trust-toy',
        },
  })
  construction.define(knotMove)
  defineConstructionOperations(construction)
  const definition = { id: KNOT, version: KNOT_DEFINITION.version }
  for (const knot of TOY_LAYOUT)
    construction.instantiate({
      id: knot.id,
      definition,
      args: { x: knot.at.x, y: knot.at.y },
    })
  const rest = new Map<string, number>()
  for (const wire of TOY_WIRES) {
    construction.relate({
      kind: 'signal-connection',
      id: wire.id,
      from: { object: { id: wire.from, definition }, port: 'tension' },
      to: { object: { id: wire.to, definition }, port: 'pull' },
    })
    const from = TOY_LAYOUT.find((one) => one.id === wire.from)!.at
    const to = TOY_LAYOUT.find((one) => one.id === wire.to)!.at
    rest.set(wire.id, apart(from, to) * SPRING_REST)
  }
  return { construction, id: TOY_LAYOUT[0]!.id, rest }
}

/** A wire as the picture reads it: the two places it joins and what it carries. */
export interface SpringView {
  id: string
  from: string
  to: string
  a: Point
  b: Point
  stretch: number
}

/** Every spring the scene holds, in the order it was strung. */
export function springsOf(scene: RunningTrustToy): Array<SpringView> {
  return scene.construction.connections().map((wire: SignalConnection) => {
    const a = (scene.construction.state(wire.from.object.id) as KnotState)
      .position
    const b = (scene.construction.state(wire.to.object.id) as KnotState)
      .position
    return {
      id: wire.id,
      from: wire.from.object.id,
      to: wire.to.object.id,
      a,
      b,
      stretch: stretchOf(a, b, scene.rest.get(wire.id) ?? apart(a, b)),
    }
  })
}
