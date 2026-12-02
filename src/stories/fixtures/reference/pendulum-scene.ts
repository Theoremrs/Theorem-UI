// SOURCING: @dimforge/rapier2d-compat@0.21.0 (an isolated 2D world with inlined
// WebAssembly), the runtime's own refs and digests (`@theorem/runtime`), and the
// `ExecutionAdapter` contract the adapters layer owns
// (`lib/blocks/sdk/adapters/contract.ts`, DR-02): this is a second
// IMPLEMENTATION of that interface, not a second contract. It exists because the
// Rapier adapter's binding seam (`RapierBinding`: a body, a collider, a state, a
// write) has no way to say "these two bodies are joined", so a pendulum cannot be
// expressed through it; the seam to add is recorded in the hand-off.
//
// As the contract requires: the world is bound to the objects by durable
// identity, it is stepped by this adapter alone, its object state is read at bind
// time and written back only through `Construction.dispatch` (`commit` takes the
// model for exactly that call), and a checkpoint is verified by reconstructing it
// and comparing what the reconstruction shows.
import * as RAPIER from '@dimforge/rapier2d-compat'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestBytes,
  digestOf,
} from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  Digest,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import { Construction } from '@/lib/blocks/sdk/construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from '@/lib/blocks/sdk/construction-ops'
import { place } from '@/lib/blocks/sdk/mass'
import type { Point } from '@/lib/blocks/sdk/mass'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import type {
  Receipt,
  SemanticCall,
  SemanticOperation,
} from '@/lib/blocks/sdk/operations'
import { refuse } from '@/lib/blocks/sdk/refusal'
import type { ShapeOptions } from '@/lib/blocks/sdk/participation'
import type { ComponentDefinition, ObjectRef } from '@/lib/blocks/sdk/types'
import {
  RAPIER_ENGINE,
  RAPIER_LIMITS,
  RAPIER_SNAPSHOT_CODEC,
  rapierAxis,
} from '@/lib/blocks/sdk/adapters/rapier'
import { modelView } from '@/lib/blocks/sdk/adapters/contract'
import type {
  AdapterCheckpoint,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
  SampledState,
} from '@/lib/blocks/sdk/adapters/contract'

/** The bob's definition: one body hanging from a pivot. */
export const PENDULUM_BOB = 'theorem.example/pendulum-bob'

/** The rod's definition: the length the bob hangs at. */
export const PENDULUM_ROD = 'theorem.example/pendulum-rod'

/** The support's definition: the beam a rod hangs from, and its two points. */
export const PENDULUM_SUPPORT = 'theorem.example/pendulum-support'

/** The bob's one act: an input applied inside the run. */
export const BOB_PLACE = 'bob.place'

/** The rod's one act: a construction edit, because a length is not an input. */
export const ROD_LENGTH = 'rod.length'

/** How far from the origin the bob may be placed, in metres, on either axis. */
export const PENDULUM_BOUNDS = 4

/** The shortest and longest rod, in metres. */
export const ROD_SHORTEST = 0.6
export const ROD_LONGEST = 2.4

/** Where the first rod hangs from, in the workspace frame (`y` grows up). */
export const PIVOT: Point = { x: 0, y: 2.2 }

/** The two points a support offers a rod, by the name a relationship uses. */
export const PIVOT_POINTS = ['pivot/a', 'pivot/b'] as const
export type PivotPoint = (typeof PIVOT_POINTS)[number]

/** How wide a support's beam is, in metres: its two points sit at its ends. */
export const SUPPORT_SPAN = 2.2

/**
 * Where the reference support stands. Its first point is `PIVOT` exactly, so a
 * scene built by the reference construction hangs where it always did, and its
 * second point is the one a second pendulum goes on.
 */
export const SUPPORT_AT: Point = { x: PIVOT.x + SUPPORT_SPAN / 2, y: PIVOT.y }

/** How heavy a swing may get, in rad, before it is no longer a small one. */
export const SMALL_ANGLE = 0.09

/** The radius a bob is drawn and collided at, in metres. */
export const BOB_RADIUS = 0.09

/** How far the bob starts from straight down, in radians. */
export const RELEASE = 0.9

/** Gravity the reference world is declared with, in metres per second squared. */
export const GRAVITY = 9.81

/** What a bob is: where it hangs. */
export interface BobState {
  position: Point
}

/** What a rod is: how long it is. */
export interface RodState {
  length: number
}

export const bobCodec: StateCodec<BobState> = {
  name: PENDULUM_BOB,
  version: '1',
  encode: (state) => ({
    position: { x: state.position.x, y: state.position.y },
  }),
  decode: (encoded) => {
    const position = (encoded as BobState | undefined)?.position
    if (
      !position ||
      typeof position.x !== 'number' ||
      typeof position.y !== 'number'
    )
      throw new Error('A bob state is a position in metres.')
    return { position: { x: position.x, y: position.y } }
  },
}

export const rodCodec: StateCodec<RodState> = {
  name: PENDULUM_ROD,
  version: '1',
  encode: (state) => ({ length: state.length }),
  decode: (encoded) => {
    const length = (encoded as RodState | undefined)?.length
    if (typeof length !== 'number')
      throw new Error('A rod state is a length in metres.')
    return { length }
  },
}

/** Where a bob hangs for a rod of this length, released from `angle`, at `pivot`. */
export function releasedAt(
  length: number,
  angle = RELEASE,
  pivot: Point = PIVOT,
): Point {
  return {
    x: pivot.x + length * Math.sin(angle),
    y: pivot.y - length * Math.cos(angle),
  }
}

/** The angle a bob's position is at, from straight down, in radians. */
export function angleOf(
  position: Point,
  length: number,
  pivot: Point = PIVOT,
): number {
  const across = position.x - pivot.x
  const down = pivot.y - position.y
  return Math.atan2(across, down) * (length > 0 ? 1 : 0)
}

/**
 * The rotation a bob's body is given so its joint anchor points at the pivot:
 * the anchor is `length` from the centre, so the body turns until it does.
 * Setting it is what makes a bob placed anywhere on its arc a bob at rest there,
 * rather than one the solver drags onto the arc when the world first steps.
 */
export function hangingAngle(
  position: Point,
  length: number,
  pivot: Point = PIVOT,
): number {
  return angleOf(position, length, pivot)
}

/** The period a small swing's formula predicts, for a rod of this length. */
export const predictionOf = (length: number): number => periodOf(length)

/** What the small-angle prediction assumes, in the instrument's own words. */
export const SMALL_ANGLE_ASSUMPTION =
  'small angle: 2π√(L/g) is exact only as the swing approaches 0°'

/**
 * A place on a rod's own arc: a bob's radius is its rod's length, so a place
 * handed to the world keeps its ANGLE and takes the rod's reach. It is the rule
 * that makes shortening a rod move its bob outward on the same line, instead of
 * leaving the joint over-stretched for the solver to drag.
 */
export function onArc(at: Point, pivot: Point, length: number): Point {
  const across = at.x - pivot.x
  const down = pivot.y - at.y
  const reach = Math.hypot(across, down)
  if (reach < 0.01) return { x: pivot.x, y: pivot.y - length }
  return {
    x: pivot.x + (across / reach) * length,
    y: pivot.y - (down / reach) * length,
  }
}

/** The period of a small swing, in seconds: T = 2π√(L/g). */
export function periodOf(length: number): number {
  return 2 * Math.PI * Math.sqrt(length / GRAVITY)
}

/**
 * Moves the bob to a place in the workspace. An `intervention`: applied inside
 * the run as it arrives and recorded in order, so it is not an undoable edit.
 */
export const bobPlace: SemanticOperation<Point> = {
  name: BOB_PLACE,
  version: '1',
  summary:
    'Puts the bob at a place in the workspace, in metres from the origin.',
  effect: 'intervention',
  target: PENDULUM_BOB,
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
  output: { type: 'object', description: 'The bob, at its new place.' },
  representation: {
    schema: 'theorem.example/pendulum-bob-state',
    version: '1',
  },
  reproducibility: 'deterministic',
  recovery: ['rerun', 'reopen'],
  examples: [{ input: { x: 1.2, y: 1.2 }, note: 'half a metre out, at rest' }],
  preconditions: [
    {
      kind: 'in-range',
      argument: 'x',
      min: -PENDULUM_BOUNDS,
      max: PENDULUM_BOUNDS,
    },
    {
      kind: 'in-range',
      argument: 'y',
      min: -PENDULUM_BOUNDS,
      max: PENDULUM_BOUNDS,
    },
  ],
  accepts: (input): input is SemanticCall<Point> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { position: { x: place(call.args.x), y: place(call.args.y) } },
  }),
}

/** Sets how long the rod is: a construction edit, one undo, one revision. */
export const rodLength: SemanticOperation<{ length: number }> = {
  name: ROD_LENGTH,
  version: '1',
  summary: 'Sets the length the bob hangs at, in metres.',
  effect: 'construction',
  target: PENDULUM_ROD,
  units: { length: 'm' },
  input: {
    type: 'object',
    required: ['length'],
    additionalProperties: false,
    properties: {
      length: { type: 'number', description: 'metres from the pivot' },
    },
  },
  output: { type: 'object', description: 'The rod, at its new length.' },
  representation: {
    schema: 'theorem.example/pendulum-rod-state',
    version: '1',
  },
  reproducibility: 'deterministic',
  recovery: ['reopen'],
  examples: [{ input: { length: 1.6 }, note: 'the reference length' }],
  preconditions: [
    {
      kind: 'in-range',
      argument: 'length',
      min: ROD_SHORTEST,
      max: ROD_LONGEST,
    },
  ],
  accepts: (input): input is SemanticCall<{ length: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({ state: { length: call.args.length } }),
}

export const BOB_DEFINITION: ComponentDefinition<BobState> = {
  id: PENDULUM_BOB,
  version: '1',
  state: { schema: 'theorem.example/pendulum-bob-state', codec: bobCodec },
  operations: [BOB_PLACE],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const at = (args ?? { x: 0, y: 0 }) as Partial<Point>
    return { position: { x: place(at.x ?? 0), y: place(at.y ?? 0) } }
  },
  accessibility: {
    role: 'figure',
    roleDescription: 'pendulum bob',
    label: 'Bob',
    summary:
      'The bob of a pendulum, hanging from the pivot above it. Drag it to swing it, or use the arrow keys.',
    describe: (state) =>
      `at ${state.position.x.toFixed(2)} m right, ${state.position.y.toFixed(2)} m up`,
    // The bob swinging IS the simulation, not an animation of it.
    motion: 'meaningful',
    announce: 'polite',
  },
}

export const ROD_DEFINITION: ComponentDefinition<RodState> = {
  id: PENDULUM_ROD,
  version: '1',
  state: { schema: 'theorem.example/pendulum-rod-state', codec: rodCodec },
  operations: [ROD_LENGTH],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const length = (args ?? { length: 1.6 }) as Partial<RodState>
    return { length: length.length ?? 1.6 }
  },
  accessibility: {
    role: 'slider',
    roleDescription: 'rod length',
    label: 'Rod length',
    summary:
      'How far the bob hangs from the pivot. A longer rod swings slower.',
    describe: (state) => `${state.length.toFixed(2)} metres`,
    motion: 'decorative',
    announce: 'polite',
  },
}

// The support: a beam with two attachment points. Its state is where it stands
// and how wide it is, and the two points are derived from it — so a rod hangs
// from a point of a support, and no second copy of the geometry exists anywhere.
export interface SupportState {
  at: Point
  span: number
}

export const supportCodec: StateCodec<SupportState> = {
  name: PENDULUM_SUPPORT,
  version: '1',
  encode: (state) => ({
    at: { x: state.at.x, y: state.at.y },
    span: state.span,
  }),
  decode: (encoded) => {
    const held = encoded as Partial<SupportState> | undefined
    const at = held?.at
    if (
      !at ||
      typeof at.x !== 'number' ||
      typeof at.y !== 'number' ||
      typeof held.span !== 'number'
    )
      throw new Error('A support state is where it stands and how wide it is.')
    return { at: { x: at.x, y: at.y }, span: held.span }
  },
}

/** Where one of a support's points is, in the workspace frame. */
export function pivotAt(support: SupportState, point: string): Point {
  const side = point.endsWith('/b') ? 1 : -1
  return { x: support.at.x + (side * support.span) / 2, y: support.at.y }
}

export const SUPPORT_DEFINITION: ComponentDefinition<SupportState> = {
  id: PENDULUM_SUPPORT,
  version: '1',
  state: {
    schema: 'theorem.example/pendulum-support-state',
    codec: supportCodec,
  },
  operations: [],
  ports: [],
  dependencies: { definitions: [] },
  initial: (args) => {
    const given = (args ?? {}) as Partial<SupportState>
    return {
      at: {
        x: place(given.at?.x ?? SUPPORT_AT.x),
        y: place(given.at?.y ?? SUPPORT_AT.y),
      },
      span: given.span ?? SUPPORT_SPAN,
    }
  },
  accessibility: {
    role: 'figure',
    roleDescription: 'support',
    label: 'Support',
    summary:
      'The beam a pendulum hangs from. It offers two points, and a rod takes one of them.',
    describe: (state) =>
      `${state.span.toFixed(2)} m wide at ${state.at.x.toFixed(2)} m right, ${state.at.y.toFixed(2)} m up, with two points for rods`,
    motion: 'decorative',
    announce: 'polite',
  },
}

/** What one object's body is, and what its state is as the world holds it. */
interface Bound {
  ref: ObjectRef
  handle: number
  state: (body: RAPIER.RigidBody) => unknown
  write: { operation: string; args: (state: unknown) => unknown }
}

/** The most counts one advance may ask for, so a typo cannot spin forever. */
const MOST_STEPS = 100_000n

const countsOf = (text: IntegerText): bigint => {
  if (!/^\d+$/.test(text))
    throw refuse('invalid-interval', `${text} is not a count of steps.`, {
      text,
    })
  return BigInt(text)
}

/** One pendulum: the rod, the bob it holds, and where the rod hangs. */
export interface PendulumArm {
  rod: ObjectRef
  bob: ObjectRef
  length: number
  /** Where the rod hangs, in metres: a point of a support, or the default. */
  at: Point
  /** The support and the point it took, when the scene says which. */
  support?: { object: ObjectRef; point: string }
}

/** Every pendulum a scene holds, as the world binds them. */
export interface PendulumPlan {
  arms: ReadonlyArray<PendulumArm>
}

/** A point a rod may hang from, and the rod already there (if any). */
export interface FreePivot {
  support: ObjectRef
  point: string
  at: Point
  /** The rod that took this point, by identity. */
  taken?: ObjectRef
}

const isOf = (construction: Construction, ref: ObjectRef, id: string) =>
  construction.object(ref.id)?.definition.id === id

/**
 * The scene as a world reads it: every support, every rod, and which bob each
 * rod holds. It is derived from the construction's own objects and its
 * relationship graph — a rod hangs from a support's point because a
 * `physical-constraint` says so, and a bob hangs from a rod the same way — so
 * there is no second description of the scene anywhere.
 */
export function planOf(construction: Construction): PendulumPlan {
  const supports = new Map<string, { ref: ObjectRef; state: SupportState }>()
  const rods = new Map<string, { ref: ObjectRef; length: number }>()
  const bobs = new Map<string, ObjectRef>()
  for (const instance of construction.objects()) {
    const ref: ObjectRef = { id: instance.id, definition: instance.definition }
    if (instance.definition.id === PENDULUM_SUPPORT)
      supports.set(instance.id, {
        ref,
        state: instance.state as SupportState,
      })
    else if (instance.definition.id === PENDULUM_ROD)
      rods.set(instance.id, {
        ref,
        length: (instance.state as RodState).length,
      })
    else if (instance.definition.id === PENDULUM_BOB) bobs.set(instance.id, ref)
  }
  const heldBy = new Map<string, string>()
  const hang = new Map<string, { support: ObjectRef; point: string }>()
  for (const constraint of construction.constraints()) {
    if (constraint.between.length !== 2) continue
    const [first, second] = constraint.between as [ObjectRef, ObjectRef]
    const rod = isOf(construction, first, PENDULUM_ROD)
      ? first
      : isOf(construction, second, PENDULUM_ROD)
        ? second
        : undefined
    if (!rod) continue
    const other = rod.id === first.id ? second : first
    if (isOf(construction, other, PENDULUM_BOB)) heldBy.set(other.id, rod.id)
    else if (isOf(construction, other, PENDULUM_SUPPORT)) {
      const point = String(constraint.parameters?.pivot ?? PIVOT_POINTS[0])
      hang.set(rod.id, { support: structuredClone(other), point })
    }
  }
  const arms: Array<PendulumArm> = []
  for (const [bobId, rodId] of [...heldBy].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const rod = rods.get(rodId)
    const bob = bobs.get(bobId)
    if (!rod || !bob) continue
    const hangs = hang.get(rodId)
    const state = hangs ? supports.get(hangs.support.id)?.state : undefined
    const at = hangs && state ? pivotAt(state, hangs.point) : PIVOT
    arms.push({
      rod: rod.ref,
      bob,
      length: rod.length,
      at,
      ...(hangs && {
        support: { object: hangs.support, point: hangs.point },
      }),
    })
  }
  return { arms }
}

/** Every point a scene's supports offer, with the rod that has taken it. */
export function freePivots(construction: Construction): Array<FreePivot> {
  const taken = new Map<string, ObjectRef>()
  for (const arm of planOf(construction).arms)
    if (arm.support)
      taken.set(`${arm.support.object.id}/${arm.support.point}`, arm.rod)
  const points: Array<FreePivot> = []
  for (const instance of construction.objects()) {
    if (instance.definition.id !== PENDULUM_SUPPORT) continue
    const ref: ObjectRef = { id: instance.id, definition: instance.definition }
    const state = instance.state as SupportState
    for (const point of PIVOT_POINTS) {
      const rod = taken.get(`${instance.id}/${point}`)
      points.push({
        support: ref,
        point,
        at: pivotAt(state, point),
        ...(rod && { taken: rod }),
      })
    }
  }
  return points
}

/** Where a rod hangs, from the scene as it stands. */
export function pivotOf(construction: Construction, rod: string): Point {
  const arm = planOf(construction).arms.find((one) => one.rod.id === rod)
  return arm?.at ?? PIVOT
}

/**
 * A Rapier world holding every pendulum of a scene: one fixed body per place a
 * rod hangs from, one dynamic bob per arm, and the revolute joint between them
 * that makes a rod a rod. Bound to the construction's objects by durable
 * identity, stepped by this adapter alone, and reconstructible from the bytes
 * `takeSnapshot` writes.
 */
class PendulumWorld implements ExecutionAdapter {
  readonly engine = RAPIER_ENGINE
  readonly limits = RAPIER_LIMITS
  readonly run: RunRef
  private readonly plan: PendulumPlan
  private readonly hertz: number
  private readonly bound = new Map<string, Bound>()
  /** Each rod's pivot body, by the place it hangs from. */
  private readonly pivots = new Map<string, RAPIER.RigidBody>()
  /** Each bob's arm, by the bob's identity: what an input needs. */
  private readonly arms = new Map<string, PendulumArm>()
  private world: RAPIER.World
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []
  private inputFrom: Digest | null = null
  private steps = 0n
  private next = 0n

  private constructor(given: {
    plan: PendulumPlan
    run: RunRef
    hertz: number
    /** Where each bob starts, as the model holds it. */
    starts: ReadonlyMap<string, Point>
  }) {
    this.plan = given.plan
    this.run = given.run
    this.hertz = given.hertz
    this.world = this.build(given.starts)
  }

  static async open(given: {
    plan: PendulumPlan
    run: RunRef
    hertz: number
    starts: ReadonlyMap<string, Point>
  }): Promise<PendulumWorld> {
    await RAPIER.init()
    const world = new PendulumWorld(given)
    await world.sample('0')
    return world
  }

  /** A world with every arm at the place its bob starts, joined by its rod. */
  private build(starts: ReadonlyMap<string, Point>): RAPIER.World {
    const world = new RAPIER.World({ x: 0, y: -GRAVITY })
    world.timestep = 1 / this.hertz
    this.bound.clear()
    this.pivots.clear()
    this.arms.clear()
    // Identity order, so two pages binding one scene build one world.
    const arms = [...this.plan.arms].sort((a, b) =>
      a.rod.id.localeCompare(b.rod.id),
    )
    for (const arm of arms) {
      const key = `${arm.at.x},${arm.at.y}`
      let pivot = this.pivots.get(key)
      if (!pivot) {
        pivot = world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(arm.at.x, arm.at.y),
        )
        this.pivots.set(key, pivot)
      }
      // The rod: the joint's own length, and the pivot it hangs from.
      this.bound.set(arm.rod.id, {
        ref: arm.rod,
        handle: pivot.handle,
        state: () => ({ length: arm.length }),
        write: { operation: ROD_LENGTH, args: (state) => state },
      })
      const at =
        starts.get(arm.bob.id) ?? releasedAt(arm.length, RELEASE, arm.at)
      const bob = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(at.x, at.y)
          // The joint holds the bob by a point `length` from its centre, so the
          // body turns to face its pivot: a bob placed anywhere on its arc is a
          // bob at rest there, not one the solver drags onto it.
          .setRotation(hangingAngle(at, arm.length, arm.at)),
      )
      world.createCollider(RAPIER.ColliderDesc.ball(BOB_RADIUS), bob)
      world.createImpulseJoint(
        RAPIER.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: arm.length }),
        pivot,
        bob,
        true,
      )
      this.arms.set(arm.bob.id, arm)
      this.bound.set(arm.bob.id, {
        ref: arm.bob,
        handle: bob.handle,
        state: (body) => ({
          position: {
            x: place(body.translation().x),
            y: place(body.translation().y),
          },
        }),
        write: {
          operation: BOB_PLACE,
          args: (state) => (state as BobState).position,
        },
      })
    }
    return world
  }

  observations(): ReadonlyArray<Sample> {
    return this.samples.map((sample) => structuredClone(sample))
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  async advance(count: IntegerText = '1'): Promise<Sample> {
    const steps = countsOf(count)
    if (steps < 1n || steps > MOST_STEPS)
      throw refuse(
        'invalid-interval',
        `One advance is 1 to ${MOST_STEPS} steps; ${count} is not.`,
        { count },
      )
    for (let step = 0n; step < steps; step++) this.world.step()
    this.steps += steps
    return this.sample()
  }

  async intervene(object: ObjectRef, input: unknown): Promise<Intervention> {
    const bound = this.holder(object)
    const arm = this.arms.get(object.id)
    if (!arm)
      throw refuse(
        'unbound-object',
        `${object.id} is not a bob of this world, so there is nothing to place.`,
        { object },
      )
    const at = input as Partial<Point>
    if (typeof at.x !== 'number' || typeof at.y !== 'number')
      throw refuse('invalid-input', 'An input is a place in metres.', { input })
    const body: RAPIER.RigidBody | undefined = this.world.getRigidBody(
      bound.handle,
    )
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!body)
      throw refuse(
        'unbound-object',
        `${object.id} has no body in this world.`,
        {
          object,
        },
      )
    const placed = onArc({ x: at.x, y: at.y }, arm.at, arm.length)
    body.setTranslation(placed, true)
    // The joint holds the bob by a point `length` from its centre, so the body
    // turns to face the pivot before it is let go: a bob placed anywhere but
    // straight down is otherwise dragged onto its arc by the solver.
    body.setRotation(
      hangingAngle({ x: at.x, y: at.y }, arm.length, arm.at),
      true,
    )
    // Let go of the swing: the person put it here, and it starts from rest.
    body.setLinvel({ x: 0, y: 0 }, true)
    const sample = await this.sample()
    const applied: Intervention = {
      object: bound.ref,
      at: sample.at,
      input: placed,
    }
    this.history.push(applied)
    return structuredClone(applied)
  }

  async reset(): Promise<Sample> {
    const first = this.samples[0]?.state.objects ?? []
    const starts = new Map<string, Point>()
    for (const held of first)
      if (this.arms.has(held.id))
        starts.set(held.id, (held.state as BobState).position)
    this.world.free()
    this.world = this.build(starts)
    this.samples = []
    this.history = []
    this.inputFrom = null
    this.steps = 0n
    this.next = 0n
    return this.sample('0', '0')
  }

  async capture(model: ModelView): Promise<Checkpoint> {
    const last = this.samples.at(-1)
    if (!last)
      throw refuse(
        'no-observation',
        'A checkpoint names a moment, and this world has sampled none.',
      )
    const bytes = this.world.takeSnapshot()
    // What the bytes reconstruct must show what this world shows, or they are
    // bytes, not a checkpoint: the check is the reconstruction itself.
    const rebuilt = RAPIER.World.restoreSnapshot(bytes)
    const restored = await digestOf(this.sampled(rebuilt))
    if (restored !== last.at.stateDigest)
      throw refuse(
        'checkpoint-unverifiable',
        `These bytes reconstruct a world showing ${restored}, not ${last.at.stateDigest}.`,
        { digest: restored, expected: last.at.stateDigest },
      )
    const ref: AdapterCheckpoint = {
      engine: { kind: this.engine.kind, version: this.engine.version },
      codec: { name: RAPIER_SNAPSHOT_CODEC, version: '1' },
      blob: await digestBytes(bytes),
      bytes: String(bytes.length),
      runId: this.run.id,
      index: last.at.index,
      time: last.at.time,
      inputHistory: await digestOf({
        from: this.inputFrom,
        inputs: this.history,
      }),
      verified: 'restored',
      construction: model.revision,
      objects: [...this.bound.values()].map((held) => held.ref),
    }
    return { ref, bytes }
  }

  async restore(checkpoint: Checkpoint): Promise<Sample> {
    const { ref, bytes } = checkpoint
    const blob = await digestBytes(bytes)
    if (blob !== ref.blob)
      throw refuse(
        'checkpoint-mismatch',
        `These bytes digest to ${blob}, and the checkpoint names ${ref.blob}.`,
        { digest: blob, expected: ref.blob },
      )
    const world = RAPIER.World.restoreSnapshot(bytes)
    world.timestep = this.world.timestep
    for (const held of this.bound.values()) {
      const body: RAPIER.RigidBody | undefined = world.getRigidBody(held.handle)
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!body)
        throw refuse(
          'checkpoint-incomplete',
          `${held.ref.id} is not in the world these bytes reconstruct.`,
          { object: held.ref },
        )
    }
    this.world = world
    this.inputFrom = ref.inputHistory
    this.steps = BigInt(ref.time)
    this.next = BigInt(ref.index) + 1n
    this.samples = []
    this.history = []
    // The moment the checkpoint named is the run's newest observation: what it
    // shows now is what it showed then, and the next step continues from here.
    const resumed = await this.moment(ref.index, ref.time)
    this.samples.push(resumed)
    return structuredClone(resumed)
  }

  async commit(model: Construction, object: ObjectRef): Promise<Receipt> {
    const bound = this.holder(object)
    const last = this.samples.at(-1)
    if (!last)
      throw refuse(
        'no-observation',
        'There is no run state to write to the model yet.',
      )
    const held = last.state.objects.find((one) => one.id === object.id)
    if (!held)
      throw refuse('unbound-object', `${object.id} is not in this world.`, {
        object,
      })
    const instance = model.object(object.id)
    if (!instance)
      throw refuse(
        'unknown-target',
        `There is no object ${object.id} in this model.`,
        { object },
      )
    return model.dispatch(bound.write.operation, {
      target: bound.ref,
      args: bound.write.args(held.state),
      expectedRevision: instance.revision,
      // A program writing to the model is the vocabulary's own word for an
      // agent: it is not a pointer, a key or a precise entry.
      entry: 'agent',
    })
  }

  dispose(): void {
    this.world.free()
    this.samples = []
    this.history = []
    this.bound.clear()
    this.arms.clear()
    this.pivots.clear()
  }

  /** Who an object is here, or why it is not: identity and version, never a place. */
  private holder(object: ObjectRef): Bound {
    const bound = this.bound.get(object.id)
    if (!bound)
      throw refuse(
        'unbound-object',
        `${object.id} is not in this world; it holds ${[...this.bound.keys()].join(', ') || 'nothing'}.`,
        { object },
      )
    if (
      bound.ref.definition.id !== object.definition.id ||
      bound.ref.definition.version !== object.definition.version
    )
      throw refuse(
        'target-moved',
        `${object.id} is here as ${bound.ref.definition.id}@${bound.ref.definition.version}, not ${object.definition.id}@${object.definition.version}.`,
        { object, here: bound.ref },
      )
    return bound
  }

  /** The world as it stands, in the definitions' own states, in identity order. */
  private sampled(world: RAPIER.World): SampledState {
    const objects = [...this.bound.values()]
      .map((held) => {
        const body: RAPIER.RigidBody | undefined = world.getRigidBody(
          held.handle,
        )
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!body)
          throw refuse(
            'unbound-object',
            `${held.ref.id} has no body in this world.`,
            { object: held.ref },
          )
        return {
          id: held.ref.id,
          definition: held.ref.definition,
          state: held.state(body),
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
    return { objects }
  }

  private async sample(
    index = String(this.next),
    time = String(this.steps),
  ): Promise<Sample> {
    this.next = BigInt(index) + 1n
    const sample = await this.moment(index, time)
    this.samples.push(sample)
    return structuredClone(sample)
  }

  private async moment(index: IntegerText, time: IntegerText): Promise<Sample> {
    const state = this.sampled(this.world)
    const at: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: this.run.id,
      index,
      domain: 'physical-time',
      time,
      stateDigest: await digestOf(state),
    }
    return { at, state }
  }
}

/**
 * A Rapier world holding a scene's pendulums, bound to the objects a
 * construction holds. The same `ExecutionAdapter` the adapters layer declares,
 * over a scene its binding seam cannot express.
 */
export async function pendulumExecution(given: {
  model: ModelView
  run: Pick<RunRef, 'id'> & Partial<Pick<RunRef, 'source' | 'parent'>>
  /** The pendulums to bind, as `planOf` reads them from the scene. */
  plan: PendulumPlan
  hertz?: number
}): Promise<ExecutionAdapter> {
  const hertz = given.hertz ?? 60
  const plan = given.plan
  // Every bob starts where the model says it is: the scene is the truth, and the
  // world's first moment is the scene's own.
  const starts = new Map<string, Point>()
  for (const arm of plan.arms) {
    const state = given.model.state(arm.bob.id) as BobState | undefined
    if (state) starts.set(arm.bob.id, state.position)
  }
  return PendulumWorld.open({
    starts,
    plan: {
      arms: plan.arms.map((arm) => ({
        ...arm,
        length:
          (given.model.state(arm.rod.id) as RodState | undefined)?.length ??
          arm.length,
      })),
    },
    run: {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      id: given.run.id,
      ...(given.run.source && { source: given.run.source }),
      ...(given.run.parent && { parent: given.run.parent }),
      engine: RAPIER_ENGINE,
      domains: ['physical-time'],
      axes: { 'physical-time': rapierAxis(hertz) },
      reproducibility: 'deterministic',
    },
    hertz,
  })
}

/** The scene a component draws: the construction, its objects and its run. */
export interface RunningPendulum {
  construction: Construction
  /** The run, once the world it is reproduced in has been opened. */
  open: () => Promise<ExecutionAdapter>
  /** The bob, which every pointer and key act reaches. */
  id: string
  /** The rod, which the length control edits. */
  rod: string
  /** The support the first rod hangs from. */
  support: string
  length: number
  /** Every pendulum the scene holds now, as the world binds them. */
  arms: () => ReadonlyArray<PendulumArm>
}

/**
 * What the bench's world is bound to, as the scene's own SHAPE
 * (`sdk/participation.ts`): every object, and the part of a state a world reads
 * when it binds — a rod's length, a support's place — never a bob's position,
 * which is the run's own. A shape rather than a list of identities, because an
 * arm an agent hangs after the page loaded changes it too: the rod, the bob and
 * the two relationships that join them arrive one act at a time.
 */
export const PENDULUM_WORLD: ShapeOptions = {
  structure: {
    [PENDULUM_ROD]: (state) => (state as RodState).length,
    [PENDULUM_SUPPORT]: (state) => (state as SupportState).at,
  },
}

/** The bob of each arm: what a pointer takes and the arrow keys move. */
export const PENDULUM_BOBS: ShapeOptions = {
  include: (instance) => instance.definition.id === PENDULUM_BOB,
}

/** Each rod: the one a person picked out is the one whose end is a handle. */
export const PENDULUM_RODS: ShapeOptions = {
  include: (instance) => instance.definition.id === PENDULUM_ROD,
}

/** Whether the scene has what a pendulum needs: a support, a rod and a bob. */
export function readyToSwing(construction: Construction): boolean {
  const objects = construction.objects()
  return (
    objects.some((one) => one.definition.id === PENDULUM_SUPPORT) &&
    planOf(construction).arms.length > 0
  )
}

/** Where a bob released at `angle` on a rod of `length` starts. */
export const releasedOn = (
  length: number,
  angle: number,
  pivot = PIVOT,
): Point => releasedAt(length, angle, pivot)

const jointId = (bob: string) => `joint/${bob}`
const hangId = (rod: string) => `hang/${rod}`

/**
 * Hangs one more pendulum from a support's point: the two acts a person's
 * attach makes (a rod, a bob), and the two relationships that make them a
 * pendulum. It refuses a point that already holds a rod, by name, before
 * anything is created.
 */
export async function hangArm(given: {
  construction: Construction
  id: string
  /** The support to hang from; a scene with none is given one. */
  support?: ObjectRef
  point?: string
  length?: number
  angle?: number
  /** What the scene calls the acts. */
  entry?: 'pointer' | 'keyboard' | 'agent' | 'precision' | 'touch'
}): Promise<{ rod: ObjectRef; bob: ObjectRef }> {
  const construction = given.construction
  const length = given.length ?? 1.6
  const entry = given.entry ?? 'pointer'
  // A scene with no support yet is given the reference one: the beam comes
  // first, because a rod hangs from a point and a point belongs to a support.
  let support = given.support
  if (!support || !construction.object(support.id)) {
    support = {
      id: 'pendulum/support',
      definition: { id: PENDULUM_SUPPORT, version: '1' },
    }
    if (!construction.object(support.id)) {
      const made = await construction.dispatch(CONSTRUCTION_ACTS.create, {
        target: support,
        args: { at: SUPPORT_AT, span: SUPPORT_SPAN },
        entry,
      })
      if (made.outcome !== 'accepted')
        throw refuse(
          'create-refused',
          made.refusal?.message ?? 'The support was not created.',
        )
    }
  }
  const point = given.point ?? PIVOT_POINTS[0]
  const supportAt = freePivots(construction).find(
    (one) => one.support.id === support.id && one.point === point,
  )
  if (!supportAt)
    throw refuse('unknown-point', `${support.id} offers no point ${point}.`)
  if (supportAt.taken)
    throw refuse(
      'point-taken',
      `${point} already holds ${supportAt.taken.id}; one rod to a point.`,
      { taken: supportAt.taken },
    )
  const rod: ObjectRef = {
    id: `${given.id}/rod`,
    definition: { id: PENDULUM_ROD, version: '1' },
  }
  const bob: ObjectRef = {
    id: `${given.id}/bob`,
    definition: { id: PENDULUM_BOB, version: '1' },
  }
  const at = releasedAt(length, given.angle ?? RELEASE, supportAt.at)
  const madeRod = await construction.dispatch(CONSTRUCTION_ACTS.create, {
    target: rod,
    args: { length },
    entry,
  })
  if (madeRod.outcome !== 'accepted')
    throw refuse(
      'create-refused',
      madeRod.refusal?.message ?? 'The rod was not created.',
    )
  const madeBob = await construction.dispatch(CONSTRUCTION_ACTS.create, {
    target: bob,
    args: { x: at.x, y: at.y },
    entry,
  })
  if (madeBob.outcome !== 'accepted')
    throw refuse(
      'create-refused',
      madeBob.refusal?.message ?? 'The bob was not created.',
    )
  // The rod hangs from the point, and the bob from the rod: two relationships,
  // each its own act of the scene's own graph.
  for (const relationship of [
    {
      kind: 'physical-constraint' as const,
      id: hangId(rod.id),
      between: [support, rod],
      parameters: { pivot: point },
    },
    {
      kind: 'physical-constraint' as const,
      id: jointId(bob.id),
      between: [rod, bob],
    },
  ]) {
    const related = await construction.dispatch(CONSTRUCTION_ACTS.connect, {
      target: support,
      args: { relationship },
      entry,
    })
    if (related.outcome !== 'accepted')
      throw refuse(
        'relate-refused',
        related.refusal?.message ?? `${relationship.id} was not related.`,
      )
  }
  return { rod, bob }
}

/**
 * Starts the reference construction: a support, a rod and a bob, released — or,
 * with `empty`, the scene's definitions and acts and nothing else, which is what
 * a person builds in.
 */
export function startPendulum(
  given: {
    length?: number
    angle?: number
    empty?: boolean
    source?: { documentId: string; position: string; contentDigest: string }
  } = {},
): RunningPendulum {
  const length = given.length ?? 1.6
  const source: ArtifactSourceRef = given.source
    ? {
        kind: 'document',
        documentId: given.source.documentId,
        position: given.source.position,
        contentDigest: given.source.contentDigest,
      }
    : {
        kind: 'document',
        documentId: 'reference-pendulum',
        position: '1',
        contentDigest: 'sha256:reference-pendulum',
      }
  const construction = new Construction({
    definitions: [BOB_DEFINITION, ROD_DEFINITION, SUPPORT_DEFINITION],
    source,
  })
  construction.define(bobPlace)
  construction.define(rodLength)
  defineConstructionOperations(construction)
  const support: ObjectRef = {
    id: 'pendulum/support',
    definition: { id: PENDULUM_SUPPORT, version: '1' },
  }
  const rod: ObjectRef = {
    id: 'pendulum/rod',
    definition: { id: PENDULUM_ROD, version: '1' },
  }
  const bob: ObjectRef = {
    id: 'pendulum/bob',
    definition: { id: PENDULUM_BOB, version: '1' },
  }
  if (!given.empty) {
    construction.instantiate({
      id: support.id,
      definition: support.definition,
      args: { at: SUPPORT_AT, span: SUPPORT_SPAN },
    })
    construction.instantiate({
      id: rod.id,
      definition: rod.definition,
      args: { length },
    })
    const start = releasedAt(length, given.angle ?? RELEASE, PIVOT)
    construction.instantiate({
      id: bob.id,
      definition: bob.definition,
      args: { x: start.x, y: start.y },
    })
    construction.relate({
      kind: 'physical-constraint',
      id: hangId(rod.id),
      between: [support, rod],
      parameters: { pivot: PIVOT_POINTS[0] },
    })
    construction.relate({
      kind: 'physical-constraint',
      id: jointId(bob.id),
      between: [rod, bob],
    })
  }
  return {
    construction,
    open: () =>
      pendulumExecution({
        model: modelView(construction),
        plan: planOf(construction),
        run: { id: 'run/pendulum', source },
      }),
    id: bob.id,
    rod: rod.id,
    support: support.id,
    length,
    arms: () => planOf(construction).arms,
  }
}
