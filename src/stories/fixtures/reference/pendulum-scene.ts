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
import { defineConstructionOperations } from '@/lib/blocks/sdk/construction-ops'
import { place } from '@/lib/blocks/sdk/mass'
import type { Point } from '@/lib/blocks/sdk/mass'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import type {
  Receipt,
  SemanticCall,
  SemanticOperation,
} from '@/lib/blocks/sdk/operations'
import { refuse } from '@/lib/blocks/sdk/refusal'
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

/** The bob's one act: an input applied inside the run. */
export const BOB_PLACE = 'bob.place'

/** The rod's one act: a construction edit, because a length is not an input. */
export const ROD_LENGTH = 'rod.length'

/** How far from the origin the bob may be placed, in metres, on either axis. */
export const PENDULUM_BOUNDS = 4

/** The shortest and longest rod, in metres. */
export const ROD_SHORTEST = 0.6
export const ROD_LONGEST = 2.4

/** Where the rod hangs from, in the workspace frame (`y` grows up). */
export const PIVOT: Point = { x: 0, y: 2.2 }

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

/** Where the bob hangs for a rod of this length, released from `RELEASE`. */
export function releasedAt(length: number, angle = RELEASE): Point {
  return {
    x: PIVOT.x + length * Math.sin(angle),
    y: PIVOT.y - length * Math.cos(angle),
  }
}

/** The angle a bob's position is at, from straight down, in radians. */
export function angleOf(position: Point, length: number): number {
  const across = position.x - PIVOT.x
  const down = PIVOT.y - position.y
  return Math.atan2(across, down) * (length > 0 ? 1 : 0)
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

/**
 * A Rapier world holding a pendulum: a fixed pivot, a dynamic bob, and the
 * revolute joint between them that makes the rod a rod. Bound to the
 * construction's objects by durable identity, stepped by this adapter alone, and
 * reconstructible from the bytes `takeSnapshot` writes.
 */
class PendulumWorld implements ExecutionAdapter {
  readonly engine = RAPIER_ENGINE
  readonly limits = RAPIER_LIMITS
  readonly run: RunRef
  private readonly pivot: Point
  private readonly hertz: number
  private readonly bound = new Map<string, Bound>()
  private world: RAPIER.World
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []
  private inputFrom: Digest | null = null
  private steps = 0n
  private next = 0n

  private constructor(given: {
    model: ModelView
    run: RunRef
    pivot: Point
    hertz: number
  }) {
    this.run = given.run
    this.pivot = given.pivot
    this.hertz = given.hertz
    this.world = this.build(given.model)
  }

  static async open(given: {
    model: ModelView
    run: RunRef
    pivot: Point
    hertz: number
  }): Promise<PendulumWorld> {
    await RAPIER.init()
    const world = new PendulumWorld(given)
    await world.sample('0')
    return world
  }

  /** A world with the pivot, every bob at the state the model holds, and the rod. */
  private build(model: ModelView): RAPIER.World {
    const world = new RAPIER.World({ x: 0, y: -GRAVITY })
    world.timestep = 1 / this.hertz
    const pivot = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(this.pivot.x, this.pivot.y),
    )
    this.bound.clear()
    // Identity order, so two pages binding one scene build one world.
    const objects = model.objects().sort((a, b) => a.id.localeCompare(b.id))
    const length = objects
      .filter((instance) => instance.definition.id === PENDULUM_ROD)
      .map((instance) => (instance.state as RodState).length)[0]
    if (length === undefined)
      throw refuse(
        'unknown-binding',
        'This world hangs its bobs from a rod, and the scene holds none.',
      )
    for (const instance of objects) {
      const ref: ObjectRef = { id: instance.id, definition: instance.definition }
      if (instance.definition.id === PENDULUM_BOB) {
        const at = (instance.state as BobState).position
        const bob = world.createRigidBody(
          RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y),
        )
        world.createCollider(RAPIER.ColliderDesc.ball(0.09), bob)
        // The rod is the joint's own length: the bob's anchor is where the bob
        // would be if the rod hung straight down, so every bob hangs at `length`.
        world.createImpulseJoint(
          RAPIER.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: length }),
          pivot,
          bob,
          true,
        )
        this.bound.set(instance.id, {
          ref,
          handle: bob.handle,
          state: (body) => ({
            position: {
              x: place(body.translation().x),
              y: place(body.translation().y),
            },
          }),
          write: { operation: BOB_PLACE, args: (state) => (state as BobState).position },
        })
        continue
      }
      if (instance.definition.id === PENDULUM_ROD) {
        this.bound.set(instance.id, {
          ref,
          handle: pivot.handle,
          state: () => ({ length }),
          write: { operation: ROD_LENGTH, args: (state) => state },
        })
        continue
      }
      throw refuse(
        'unknown-binding',
        `${instance.id} is a ${instance.definition.id}, which this world has no binding for.`,
        { definition: instance.definition },
      )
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
    body.setTranslation({ x: at.x, y: at.y }, true)
    // Let go of the swing: the person put it here, and it starts from rest.
    body.setLinvel({ x: 0, y: 0 }, true)
    const sample = await this.sample()
    const applied: Intervention = {
      object: bound.ref,
      at: sample.at,
      input: { x: at.x, y: at.y },
    }
    this.history.push(applied)
    return structuredClone(applied)
  }

  async reset(): Promise<Sample> {
    const first = this.samples[0]?.state.objects ?? []
    this.world.free()
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY })
    this.world.timestep = 1 / this.hertz
    const pivot = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(this.pivot.x, this.pivot.y),
    )
    let length = 1.6
    for (const held of first)
      if (held.definition.id === PENDULUM_ROD)
        length = (held.state as RodState).length
    for (const held of this.bound.values()) {
      if (held.ref.definition.id === PENDULUM_ROD) {
        held.handle = pivot.handle
        continue
      }
      const at = (
        first.find((one) => one.id === held.ref.id)?.state as BobState | undefined
      )?.position ?? releasedAt(length)
      const bob = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y),
      )
      this.world.createCollider(RAPIER.ColliderDesc.ball(0.09), bob)
      this.world.createImpulseJoint(
        RAPIER.JointData.revolute({ x: 0, y: 0 }, { x: 0, y: length }),
        pivot,
        bob,
        true,
      )
      held.handle = bob.handle
    }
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
        {
          object,
        },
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
            {
              object: held.ref,
            },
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
 * A Rapier world holding one pendulum, bound to the objects a construction
 * holds. The same `ExecutionAdapter` the adapters layer declares, over a scene
 * its binding seam cannot express.
 */
export async function pendulumExecution(given: {
  model: ModelView
  run: Pick<RunRef, 'id'> & Partial<Pick<RunRef, 'source' | 'parent'>>
  pivot?: Point
  hertz?: number
}): Promise<ExecutionAdapter> {
  const pivot = given.pivot ?? PIVOT
  const hertz = given.hertz ?? 60
  return PendulumWorld.open({
    model: given.model,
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
    pivot,
    hertz,
  })
}

/** The scene a component draws: the construction, its two objects and its run. */
export interface RunningPendulum {
  construction: Construction
  /** The run, once the world it is reproduced in has been opened. */
  open: () => Promise<ExecutionAdapter>
  /** The bob, which every pointer and key act reaches. */
  id: string
  /** The rod, which the length control edits. */
  rod: string
  length: number
}

/** Whether the scene has what a pendulum needs: a rod, and at least one bob. */
export function readyToSwing(construction: Construction): boolean {
  const objects = construction.objects()
  return (
    objects.some((one) => one.definition.id === PENDULUM_ROD) &&
    objects.some((one) => one.definition.id === PENDULUM_BOB)
  )
}

/** Where a bob released at `angle` on a rod of `length` starts. */
export const releasedOn = (length: number, angle: number): Point =>
  releasedAt(length, angle)

/**
 * Starts the reference construction: a pivot, a rod and a bob, released — or,
 * with `empty`, the scene's definitions and acts and nothing else, which is what
 * a person builds in.
 */
export function startPendulum(
  given: {
    length?: number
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
    definitions: [BOB_DEFINITION, ROD_DEFINITION],
    source,
  })
  construction.define(bobPlace)
  construction.define(rodLength)
  defineConstructionOperations(construction)
  if (given.empty)
    return {
      construction,
      open: () =>
        pendulumExecution({
          model: modelView(construction),
          run: { id: 'run/pendulum', source },
        }),
      id: 'pendulum/bob',
      rod: 'pendulum/rod',
      length,
    }
  construction.instantiate({
    id: 'pendulum/rod',
    definition: {
      id: ROD_DEFINITION.id,
      version: ROD_DEFINITION.version,
    },
    args: { length },
  })
  const start = releasedAt(length)
  construction.instantiate({
    id: 'pendulum/bob',
    definition: {
      id: BOB_DEFINITION.id,
      version: BOB_DEFINITION.version,
    },
    args: { x: start.x, y: start.y },
  })
  return {
    construction,
    open: () =>
      pendulumExecution({
        model: modelView(construction),
        run: { id: 'run/pendulum', source },
      }),
    id: 'pendulum/bob',
    rod: 'pendulum/rod',
    length,
  }
}
