// SOURCING: @dimforge/rapier2d-compat@0.21.0 — an isolated 2D physics world,
// inlined WebAssembly and no native build. The world is the execution detail
// DR-02 names: it is bound to the objects a construction holds, stepped by this
// adapter alone, and reconstructible from the bytes `takeSnapshot` writes. The
// objects' durable identity and acknowledged state stay the construction's; the
// world reads them at bind time and never writes one — `commit` is
// `Construction.dispatch`, with the model handed in for exactly that call.
import * as RAPIER from '@dimforge/rapier2d-compat'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestBytes,
  digestOf,
} from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  Digest,
  EngineCapability,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
  TimeAxis,
  TimeDomain,
} from '@theorem/runtime'
import type { Construction } from '../construction'
import { MASS_MOVE, place } from '../mass'
import type { MassState, Point } from '../mass'
import type { Receipt } from '../operations'
import { refuse } from '../refusal'
import { sameObject } from '../types'
import type { ObjectRef } from '../types'
import { requireCapability } from './contract'
import type {
  AdapterCheckpoint,
  AdapterLimits,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
  SampledState,
} from './contract'

/** What the counts of a Rapier run's time are: runs of the world's own steps. */
export const RAPIER_DOMAIN: TimeDomain = 'physical-time'

/** The codec a checkpoint's bytes are written by. */
export const RAPIER_SNAPSHOT_CODEC = 'theorem.rapier2d-snapshot'

/** What one object's world state is written as, in a run's observations. */
export const RAPIER_STATE_SCHEMA = 'theorem.rapier2d-state/1'

/**
 * What this adapter keeps. Each entry has a method that asks for it before it
 * runs, so a capability taken off this list stops its method rather than being
 * performed anyway; nothing on it is claimed and unimplemented.
 */
export const RAPIER_CAPABILITIES: ReadonlyArray<EngineCapability> = [
  'reset',
  'step',
  'inspect',
  'schedule-input',
  'checkpoint',
  'restore',
]

/** The engine a Rapier run is produced by, as a run reference names it. */
export const RAPIER_ENGINE: EngineRef = {
  kind: 'theorem.rapier2d',
  version: '1',
  adapter: { schema: 'theorem.adapters/1', version: '1' },
  observation: { schema: RAPIER_STATE_SCHEMA, version: '1' },
  checkpoint: { name: RAPIER_SNAPSHOT_CODEC, version: '1' },
  capabilities: [...RAPIER_CAPABILITIES],
}

/** What a static export of a Rapier run cannot carry (TR-12). */
export const RAPIER_LIMITS: AdapterLimits = {
  staticExport:
    'A run exports as its observations, not as a world: resuming needs a checkpoint, and a checkpoint needs its bytes. The reference alone names a blob nothing can rebuild.',
  sessionOnly: [],
}

/** What the world is stepped with: its gravity, its clock, and what it stands on. */
export interface RapierScene {
  /** Metres per second squared, in the workspace frame `y` grows up in. */
  gravity: Point
  /** Counts of the run's time in one second: the world's one fixed step. */
  hertz: number
  /** A ground the objects come to rest on, a metre line of the workspace's own. */
  ground?: { at: number }
}

/** The world a run is reproduced in, as its author declares it. */
export const RAPIER_SCENE: RapierScene = {
  gravity: { x: 0, y: -9.81 },
  hertz: 60,
}

/** One count of the run's time, as the run's axis reads it. */
export const rapierAxis = (hertz: number): TimeAxis => ({
  unit: 's',
  scale: { numerator: '1', denominator: String(hertz) },
})

/**
 * What one definition's objects are in the world: the body an instance is bound
 * to, the state the world holds it in, and the act that makes that state the
 * model's. A definition with no binding is refused rather than guessed at.
 */
export interface RapierBinding {
  /** The body a new instance is given, from the state it was read at. */
  body: (state: unknown) => RAPIER.RigidBodyDesc
  /** Its collider, when it has one. */
  collider?: () => RAPIER.ColliderDesc
  /** Its state as the world now holds it, in the definition's own shape. */
  state: (body: RAPIER.RigidBody) => unknown
  /** The operation that writes it back to the model, and its arguments. */
  write: { operation: string; args: (state: unknown) => unknown }
}

/**
 * The reference object in the world: a mass is a body where it stands, its state
 * is where it is, and `mass.move` is the one act that writes it back — so an
 * engine's position reaches the model on the path a pointer's does, and is
 * refused the same way when it lands outside the workspace.
 */
export const rapierMass: RapierBinding = {
  body: (state) => {
    const { position } = state as MassState
    return RAPIER.RigidBodyDesc.dynamic().setTranslation(position.x, position.y)
  },
  collider: () => RAPIER.ColliderDesc.ball(0.25),
  state: (body) => ({
    position: {
      x: place(body.translation().x),
      y: place(body.translation().y),
    },
  }),
  write: {
    operation: MASS_MOVE,
    args: (state) => (state as MassState).position,
  },
}

/** The 2D wasm every world runs in, started once for the page. */
let starting: Promise<void> | undefined
const start = () => (starting ??= RAPIER.init())

/** The most recent counts one advance may ask for, so a typo cannot spin forever. */
const MOST_STEPS = 100_000n

const countsOf = (text: IntegerText): bigint => {
  if (!/^\d+$/.test(text))
    throw refuse('invalid-interval', `${text} is not a count of steps.`, {
      text,
    })
  return BigInt(text)
}

const pointOf = (input: unknown): Point => {
  const { x, y } = (input ?? {}) as Partial<Point>
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    throw refuse(
      'invalid-input',
      `An input is a place in metres; ${JSON.stringify(input)} is not.`,
      {
        input,
      },
    )
  return { x, y }
}

/**
 * A Rapier world bound to a construction's objects (TR-10/11). Every object is
 * bound by its durable identity, so an array reordering or another object's
 * arrival never moves a reading onto the wrong body; each observation names
 * objects by identity for the same reason.
 */
class RapierWorld implements ExecutionAdapter {
  readonly engine = RAPIER_ENGINE
  readonly limits = RAPIER_LIMITS
  readonly run: RunRef
  private readonly scene: RapierScene
  private readonly bindings: Record<string, RapierBinding>
  /** Who is in the world: the object, its definition's binding, and its body's handle. */
  private readonly bound = new Map<
    string,
    { ref: ObjectRef; binding: RapierBinding; handle: number }
  >()
  private world: RAPIER.World
  /** Where each object was bound: what `reset` puts the world back to. */
  private readonly initial = new Map<
    string,
    { ref: ObjectRef; binding: RapierBinding; state: unknown }
  >()
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []
  /** What the histories before a restore digest to, when this world was resumed from a checkpoint. */
  private inputFrom: Digest | null = null
  private steps = 0n
  private next = 0n

  private constructor(given: {
    model: ModelView
    run: RunRef
    bindings: Record<string, RapierBinding>
    scene: RapierScene
  }) {
    this.run = given.run
    this.bindings = given.bindings
    this.scene = given.scene
    this.world = this.build(given.model)
  }

  /** Opens a world bound to the objects the model has now, and samples where it starts. */
  static async open(given: {
    model: ModelView
    run: RunRef
    bindings: Record<string, RapierBinding>
    scene: RapierScene
  }): Promise<RapierWorld> {
    await start()
    const world = new RapierWorld(given)
    await world.sample('0')
    return world
  }

  /** A world with the objects bound where the model holds them, and what they stand on. */
  private build(model: ModelView): RAPIER.World {
    const world = new RAPIER.World({
      x: this.scene.gravity.x,
      y: this.scene.gravity.y,
    })
    world.timestep = 1 / this.scene.hertz
    // Identity order, so two pages binding one scene build one world.
    const objects = model.objects().sort((a, b) => a.id.localeCompare(b.id))
    this.bound.clear()
    this.initial.clear()
    for (const instance of objects) {
      const binding = this.bindings[instance.definition.id]
      if (!binding)
        throw refuse(
          'unknown-binding',
          `${instance.id} is a ${instance.definition.id}, which this world has no binding for; it binds ${Object.keys(this.bindings).join(', ') || 'nothing'}.`,
          { definition: instance.definition },
        )
      const ref: ObjectRef = {
        id: instance.id,
        definition: instance.definition,
      }
      const body = world.createRigidBody(binding.body(instance.state))
      if (binding.collider) world.createCollider(binding.collider(), body)
      this.bound.set(instance.id, { ref, binding, handle: body.handle })
      this.initial.set(instance.id, { ref, binding, state: instance.state })
    }
    this.floor(world)
    return world
  }

  /** A world as the objects were bound, for a reset: the same identities, at the same states. */
  private rebuild(): RAPIER.World {
    const world = new RAPIER.World({
      x: this.scene.gravity.x,
      y: this.scene.gravity.y,
    })
    world.timestep = 1 / this.scene.hertz
    this.bound.clear()
    for (const [id, held] of this.initial) {
      const body = world.createRigidBody(held.binding.body(held.state))
      if (held.binding.collider)
        world.createCollider(held.binding.collider(), body)
      this.bound.set(id, {
        ref: held.ref,
        binding: held.binding,
        handle: body.handle,
      })
    }
    this.floor(world)
    return world
  }

  /** What the objects stand on, when the scene declares a floor. */
  private floor(world: RAPIER.World): void {
    if (!this.scene.ground) return
    const ground = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(
        0,
        this.scene.ground.at - 0.05,
      ),
    )
    world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.05), ground)
  }

  observations(): ReadonlyArray<Sample> {
    return this.samples.map((sample) => structuredClone(sample))
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  async advance(count: IntegerText = '1'): Promise<Sample> {
    requireCapability(this.engine, 'step')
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
    requireCapability(this.engine, 'schedule-input')
    const bound = this.holder(object)
    const at = pointOf(input)
    const body: RAPIER.RigidBody | undefined = this.world.getRigidBody(
      bound.handle,
    )
    // Rapier types a body as always there; a handle this world no longer holds
    // reads as nothing, and a write onto nothing is refused rather than thrown.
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
    const sample = await this.sample()
    const applied: Intervention = {
      object: bound.ref,
      at: sample.at,
      input: at,
    }
    this.history.push(applied)
    return structuredClone(applied)
  }

  async reset(): Promise<Sample> {
    requireCapability(this.engine, 'reset')
    this.world = this.rebuild()
    this.samples = []
    this.history = []
    this.inputFrom = null
    this.steps = 0n
    this.next = 0n
    return this.sample()
  }

  async capture(model: ModelView): Promise<Checkpoint> {
    requireCapability(this.engine, 'checkpoint')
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
      inputHistory: await this.inputHistory(),
      verified: 'restored',
      construction: model.revision,
      objects: [...this.bound.values()].map((held) => held.ref),
    }
    return { ref, bytes }
  }

  async restore(checkpoint: Checkpoint): Promise<Sample> {
    requireCapability(this.engine, 'restore')
    const { ref, bytes } = checkpoint
    const blob = await digestBytes(bytes)
    if (blob !== ref.blob)
      throw refuse(
        'checkpoint-mismatch',
        `These bytes digest to ${blob}, and the checkpoint names ${ref.blob}.`,
        { digest: blob, expected: ref.blob },
      )
    const here = [...this.bound.values()].map((held) => held.ref)
    const named = ref.objects
    const same =
      here.length === named.length &&
      named.every((one) => here.some((mine) => sameObject(mine, one)))
    if (!same)
      throw refuse(
        'checkpoint-incompatible',
        `This checkpoint holds ${named.map((one) => one.id).join(', ') || 'nothing'}; this world holds ${here.map((one) => one.id).join(', ') || 'nothing'}.`,
        { named, here },
      )
    const world = RAPIER.World.restoreSnapshot(bytes)
    world.timestep = this.world.timestep
    // The bodies keep their handles through a snapshot, which is what lets the
    // identity map survive; a body the snapshot did not carry is refused, never
    // looked up by position.
    for (const held of this.bound.values()) {
      const body: RAPIER.RigidBody | undefined = world.getRigidBody(held.handle)
      // Rapier types a body as always there; a snapshot that did not carry one
      // reads as nothing.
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
    return this.moment(ref.index, ref.time)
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
    return model.dispatch(bound.binding.write.operation, {
      target: bound.ref,
      args: bound.binding.write.args(held.state),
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
  private holder(object: ObjectRef) {
    const bound = this.bound.get(object.id)
    if (!bound)
      throw refuse(
        'unbound-object',
        `${object.id} is not in this world; it holds ${[...this.bound.keys()].join(', ') || 'nothing'}.`,
        { object },
      )
    if (!sameObject(bound.ref, object))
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
        // Rapier types a body as always there; one this world did not make reads
        // as nothing.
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
          state: held.binding.state(body),
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
    return { objects }
  }

  /** A moment of this world, sampled at the engine's clock, and kept in the run. */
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
      domain: RAPIER_DOMAIN,
      time,
      stateDigest: await digestOf(state),
    }
    return { at, state }
  }

  /** The inputs applied before now, chained with whatever a restore resumed from. */
  private inputHistory(): Promise<Digest> {
    return digestOf({ from: this.inputFrom, inputs: this.history })
  }
}

/**
 * A Rapier world, bound to the objects a construction holds and stepped by this
 * adapter alone.
 */
export async function rapierExecution(given: {
  model: ModelView
  /** The run these observations belong to. */
  run: Pick<RunRef, 'id'> & Partial<Pick<RunRef, 'source' | 'parent'>>
  /** What each definition is in the world; an object of any other definition is refused. */
  bindings: Record<string, RapierBinding>
  scene?: Partial<RapierScene>
}): Promise<ExecutionAdapter> {
  const scene = { ...RAPIER_SCENE, ...given.scene }
  return RapierWorld.open({
    model: given.model,
    run: runOf(given.run, scene),
    bindings: given.bindings,
    scene,
  })
}

/** The run a world produces: its own source when it has one, its axis, and what it claims. */
function runOf(
  given: Pick<RunRef, 'id'> &
    Partial<Pick<RunRef, 'source'> & { parent?: RunRef['parent'] }>,
  scene: RapierScene,
): RunRef {
  const source: ArtifactSourceRef | undefined = given.source
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: given.id,
    ...(source && { source }),
    ...(given.parent && { parent: given.parent }),
    engine: RAPIER_ENGINE,
    domains: [RAPIER_DOMAIN],
    axes: { [RAPIER_DOMAIN]: rapierAxis(scene.hertz) },
    // A fixed step over declared inputs and one engine version: the run is
    // reproduced from those, which is what `deterministic` claims.
    reproducibility: 'deterministic',
  }
}
