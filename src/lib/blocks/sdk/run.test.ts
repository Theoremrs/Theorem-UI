// What a run promises its watcher (AC-07, TR-07): how many discrete steps it has
// taken, which moment it is at, and what a fork from an earlier moment is. Each
// test below fails when the behavior is broken in the way that matters: a step
// count tied to rendering, a seek that overwrites the recorded future, an update
// past the requested stop, and a seek performed by a provider that cannot rewind.
//
// The world here is a settlement toy, not Rapier: one mass whose place is its
// state, one count per settle. It implements `ExecutionAdapter` the way the real
// adapters do — state only through the adapter, checkpoints verified by
// reconstruction — so the coordinator is exercised against the contract rather
// than against an engine.
import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestBytes,
  digestOf,
} from '@theorem/runtime'
import type {
  EngineCapability,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import { ADAPTER_SCHEMA, modelView } from './adapters/contract'
import type {
  AdapterCheckpoint,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
} from './adapters/contract'
import { Construction } from './construction'
import { MASS_DEFINITION, MASS_MOVE, massMove } from './mass'
import type { Point } from './mass'
import { forkRun } from './prepared'
import { reasonOf, refuse } from './refusal'
import type { Reason } from './refusal'
import { RunCoordinator } from './run'
import type { ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'run',
  position: '1',
  contentDigest: 'sha256:run',
}

const MASS = 'mass/a'
const OBJECT: ObjectRef = {
  id: MASS,
  definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
}
const DOMAIN = 'x-settlement'

/** The capabilities every world here keeps unless a test takes one away. */
const REWIND: ReadonlyArray<EngineCapability> = [
  'step',
  'reset',
  'inspect',
  'schedule-input',
  'checkpoint',
  'restore',
]

const settlementRun = (given: {
  id: string
  capabilities: ReadonlyArray<EngineCapability>
}): RunRef => {
  const engine: EngineRef = {
    kind: 'theorem.test-settlement',
    version: '1',
    adapter: { schema: ADAPTER_SCHEMA, version: '1' },
    observation: { schema: 'theorem.test-settlement/1', version: '1' },
    capabilities: [...given.capabilities],
  }
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: given.id,
    engine,
    domains: [DOMAIN],
    reproducibility: 'deterministic',
  }
}

const stateOf = (x: number) => ({
  position: { x, y: 0 },
})

/**
 * One mass settled by counts: each count moves it one metre right. Deterministic,
 * so two worlds advanced by the same declared counts hold the same state — which
 * is what lets a test tell a declared step from a drawn one.
 */
class SettlementWorld implements ExecutionAdapter {
  readonly engine: EngineRef
  readonly limits = {
    staticExport: 'nothing: a settling toy is its own bytes.',
    sessionOnly: [] as ReadonlyArray<EngineCapability>,
  }
  readonly run: RunRef
  /** How many times this world was advanced: a test counts these. */
  advances = 0
  disposed = false
  private ticks = 0n
  private next = 0n
  private x = 0
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []

  private constructor(run: RunRef) {
    this.run = run
    this.engine = run.engine
  }

  /** Opens a world at the origin and samples where it starts. */
  static async open(given: { run: RunRef }): Promise<SettlementWorld> {
    const world = new SettlementWorld(given.run)
    await world.sample()
    return world
  }

  observations(): ReadonlyArray<Sample> {
    return structuredClone(this.samples)
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  async advance(count: IntegerText = '1'): Promise<Sample> {
    const steps = BigInt(count)
    if (steps < 1n)
      throw refuse(
        'invalid-interval',
        `One advance is at least one step; ${count} is not.`,
      )
    this.advances += 1
    this.ticks += steps
    this.x += Number(steps)
    return this.sample()
  }

  async intervene(object: ObjectRef, input: unknown): Promise<Intervention> {
    this.x += (input as Point).x
    const sample = await this.sample()
    const applied: Intervention = {
      object,
      at: structuredClone(sample.at),
      input: structuredClone(input),
    }
    this.history.push(applied)
    return structuredClone(applied)
  }

  async reset(): Promise<Sample> {
    this.ticks = 0n
    this.next = 0n
    this.x = 0
    this.samples = []
    this.history = []
    return this.sample()
  }

  async capture(model: ModelView): Promise<Checkpoint> {
    const last = this.samples.at(-1)
    if (!last)
      throw refuse(
        'no-observation',
        'A checkpoint names a moment, and this world has sampled none.',
      )
    const bytes = new TextEncoder().encode(
      JSON.stringify({ x: this.x, ticks: this.ticks.toString() }),
    )
    // The bytes are a checkpoint only if they reconstruct what this world shows.
    const decoded = JSON.parse(new TextDecoder().decode(bytes)) as { x: number }
    const rebuilt = {
      objects: [{ ...structuredClone(OBJECT), state: stateOf(decoded.x) }],
    }
    if ((await digestOf(rebuilt)) !== last.at.stateDigest)
      throw refuse(
        'checkpoint-unverifiable',
        'These bytes do not reconstruct the state this world shows.',
      )
    const ref: AdapterCheckpoint = {
      engine: { kind: this.engine.kind, version: this.engine.version },
      codec: { name: 'theorem.test-settlement-json', version: '1' },
      blob: await digestBytes(bytes),
      bytes: String(bytes.length),
      runId: this.run.id,
      index: last.at.index,
      time: last.at.time,
      inputHistory: await digestOf(this.history),
      verified: 'restored',
      construction: model.revision,
      objects: [structuredClone(OBJECT)],
    }
    return { ref, bytes }
  }

  async restore(checkpoint: Checkpoint): Promise<Sample> {
    const blob = await digestBytes(checkpoint.bytes)
    if (blob !== checkpoint.ref.blob)
      throw refuse(
        'checkpoint-mismatch',
        `These bytes digest to ${blob}, and the checkpoint names ${checkpoint.ref.blob}.`,
      )
    const decoded = JSON.parse(new TextDecoder().decode(checkpoint.bytes)) as {
      x: number
      ticks: string
    }
    this.x = decoded.x
    this.ticks = BigInt(decoded.ticks)
    this.next = BigInt(checkpoint.ref.index)
    this.samples = []
    return this.sample()
  }

  async commit(model: Construction, object: ObjectRef) {
    return model.dispatch(MASS_MOVE, {
      target: object,
      args: { x: this.x, y: 0 },
      entry: 'agent',
    })
  }

  dispose(): void {
    this.disposed = true
  }

  private async sample(): Promise<Sample> {
    const index = this.next
    this.next += 1n
    const state = {
      objects: [{ ...structuredClone(OBJECT), state: stateOf(this.x) }],
    }
    const at: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: this.run.id,
      index: String(index),
      domain: DOMAIN,
      time: this.ticks.toString(),
      stateDigest: await digestOf(state),
    }
    const taken: Sample = { at, state }
    this.samples.push(taken)
    return structuredClone(taken)
  }
}

/** A scene for a checkpoint to be taken of, one world over the toy, and a run over it. */
const bench = async (
  given: { capabilities?: ReadonlyArray<EngineCapability> } = {},
) => {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({
    id: MASS,
    definition: OBJECT.definition,
    args: { x: 0, y: 0 },
  })
  const capabilities = given.capabilities ?? REWIND
  const run = settlementRun({ id: 'settle/1', capabilities })
  const world = await SettlementWorld.open({ run })
  const coordinator = new RunCoordinator({
    adapter: world,
    model: modelView(construction),
    // A fork is a new run, so it resumes in a world of its own: this is the
    // adapter's own constructor, as a host passes it in.
    open: async (forked: RunRef) => SettlementWorld.open({ run: forked }),
  })
  return { construction, world, coordinator }
}

/** The refusal a call made, so a test asserts the code a caller branches on. */
const refused = async (call: Promise<unknown>): Promise<Reason> => {
  try {
    await call
  } catch (error) {
    return reasonOf(error)
  }
  throw new Error('the call was expected to be refused')
}

describe('a run counts declared steps, not drawn ones', () => {
  test('the same declared counts reach one step and one state under any display schedule', async () => {
    // The same six counts, declared three ways, watched at three cadences: a
    // display reads the run 60, 7 or 1 times per pass. What it reads is the
    // authority; how often it reads cannot be.
    const drive = async (
      counts: ReadonlyArray<IntegerText>,
      renders: number,
    ) => {
      const { coordinator } = await bench()
      const read: Array<IntegerText> = []
      for (const count of counts) {
        await coordinator.step(count)
        for (let frame = 0; frame < renders; frame++)
          read.push(coordinator.steps)
        coordinator.latest()
      }
      return { coordinator, read }
    }
    const oneByOne = await drive(['1', '1', '1', '1', '1', '1'], 60)
    const inThrees = await drive(['3', '3'], 7)
    const inOne = await drive(['6'], 1)

    for (const driven of [oneByOne, inThrees, inOne]) {
      expect(driven.coordinator.steps).toBe('6')
      expect(driven.coordinator.latest()?.at.time).toBe('6')
    }
    const digest = oneByOne.coordinator.latest()?.at.stateDigest
    expect(typeof digest).toBe('string')
    expect(inThrees.coordinator.latest()?.at.stateDigest).toBe(digest)
    expect(inOne.coordinator.latest()?.at.stateDigest).toBe(digest)

    // How many observations a run happened to sample is not its step count:
    // one is sampled per advance, and the domain time says how far it went.
    expect(oneByOne.coordinator.observations()).toHaveLength(7)
    expect(inThrees.coordinator.observations()).toHaveLength(3)
    expect(inOne.coordinator.observations()).toHaveLength(2)
  })

  test('drawing the run advances nothing', async () => {
    const { world, coordinator } = await bench()
    await coordinator.step('2')
    const advances = world.advances
    const samples = coordinator.observations().length
    for (let frame = 0; frame < 120; frame++) {
      expect(coordinator.steps).toBe('2')
      coordinator.latest()
      coordinator.observations()
    }
    expect(world.advances).toBe(advances)
    expect(coordinator.observations()).toHaveLength(samples)
  })

  test('an input applied inside the run is recorded where it was applied', async () => {
    const { coordinator } = await bench()
    await coordinator.step('2')
    const applied = await coordinator.apply(OBJECT, { x: 5, y: 0 })
    expect(applied.at.runId).toBe('settle/1')
    expect(applied.at.time).toBe('2')
    expect(coordinator.interventions()).toHaveLength(1)
    // An input is not a step: the run is still at count 2.
    expect(coordinator.steps).toBe('2')
  })
})

describe('a run stops at the moment it was asked to', () => {
  test('stops exactly there, and makes no update it was not asked for', async () => {
    const { world, coordinator } = await bench()
    await coordinator.step('2')
    const advances = world.advances
    const stopped = await coordinator.stop('6')
    expect(stopped.at.time).toBe('6')
    expect(world.advances - advances).toBe(1)
    expect(coordinator.observations()).toHaveLength(3)

    // Already there: a stop asks for nothing, so nothing is advanced.
    const quiet = world.advances
    expect((await coordinator.stop('6')).at.time).toBe('6')
    expect(world.advances).toBe(quiet)
    expect(coordinator.observations()).toHaveLength(3)
  })

  test('a moment already behind the run is refused, not stepped back to', async () => {
    const { coordinator } = await bench()
    await coordinator.step('4')
    const reason = await refused(coordinator.stop('3'))
    expect(reason.code).toBe('past-the-moment')
    expect(coordinator.steps).toBe('4')
  })
})

describe('a run seeks by branching, never by overwriting', () => {
  test('a seek then an input makes a distinct continuation and keeps the recorded future', async () => {
    const { world, coordinator } = await bench()
    await coordinator.step('2')
    const checkpoint = await coordinator.capture()
    await coordinator.step('2')
    await coordinator.step('2')
    const original = coordinator.run
    const recorded = world.observations()
    expect(recorded.map((sample) => sample.at.time)).toEqual([
      '0',
      '2',
      '4',
      '6',
    ])
    const moment = recorded[1]!

    // Seek to the moment the checkpoint names: a new run whose parent names the
    // moment it forked at, resolved from the checkpoint's own bytes.
    const continuation = await coordinator.seek(moment.at, {
      change: 'the person put the mass back where it was',
      branch: 'settled',
    })
    expect(continuation.run.id).toBe(`${original.id}/settled`)
    expect(continuation.run.id).not.toBe(original.id)
    expect(continuation.run.parent?.runId).toBe(original.id)
    expect(continuation.run.parent?.at).toEqual(moment.at)
    expect(continuation.run.parent?.change).toBe(
      'the person put the mass back where it was',
    )
    // The branch shows the moment the original recorded, by its own digest.
    expect(continuation.at.at.time).toBe('2')
    expect(continuation.at.at.index).toBe('1')
    expect(continuation.at.at.stateDigest).toBe(moment.at.stateDigest)
    expect(continuation.at.at.runId).toBe(continuation.run.id)

    // The original world is untouched: its four moments are still recorded.
    expect(world.observations()).toEqual(recorded)
    expect(world.interventions()).toHaveLength(0)
    expect(coordinator.generations()).toHaveLength(2)
    expect(coordinator.generations()[0]?.observations).toEqual(recorded)

    // The input lands in the branch's run, at the moment it forked.
    const applied = await coordinator.apply(OBJECT, { x: 1, y: 0 })
    expect(applied.at.runId).toBe(continuation.run.id)
    expect(applied.at.time).toBe('2')
    expect(world.interventions()).toHaveLength(0)
    expect(coordinator.run.id).toBe(continuation.run.id)

    // And stepping the branch goes on from the fork, not from the future.
    expect((await coordinator.step('2')).at.time).toBe('4')
    expect(coordinator.steps).toBe('4')
    expect(checkpoint.ref.index).toBe('1')
  })

  test('a seek with no checkpoint at that moment is refused by name', async () => {
    const { coordinator } = await bench()
    await coordinator.step('2')
    const reason = await refused(
      coordinator.seek(coordinator.latest()!.at, {
        change: 'again',
        branch: 'again',
      }),
    )
    expect(reason.code).toBe('no-checkpoint')
    expect(coordinator.generations()).toHaveLength(1)
  })

  test('a branch that resumed somewhere else is refused, not claimed', async () => {
    const { coordinator } = await bench()
    await coordinator.step('2')
    await coordinator.capture()
    await coordinator.step('2')
    // A checkpoint taken now names index 2; seeking to index 1 with it would put
    // a different moment under a parent that says 1.
    const later = await coordinator.capture()
    const earlier = coordinator.generations()[0]!.observations[1]!
    const reason = await refused(
      coordinator.seek(earlier.at, {
        change: 'wrong moment',
        branch: 'wrong',
        checkpoint: later,
      }),
    )
    expect(reason.code).toBe('checkpoint-moment')
    expect(coordinator.generations()).toHaveLength(1)
  })

  test('a provider that keeps replay seeks by replaying the inputs it was given', async () => {
    const { coordinator } = await bench({
      capabilities: ['step', 'reset', 'inspect', 'schedule-input', 'replay'],
    })
    await coordinator.step('2')
    await coordinator.apply(OBJECT, { x: 1, y: 0 })
    await coordinator.step('3')
    const recorded = coordinator.observations()
    expect(recorded.map((sample) => sample.at.time)).toEqual([
      '0',
      '2',
      '2',
      '5',
    ])
    const moment = recorded[2]!

    const continuation = await coordinator.seek(moment.at, {
      change: 'from the moment the input was applied',
      branch: 'replayed',
    })
    expect(continuation.run.parent?.at).toEqual(moment.at)
    expect(continuation.at.at.stateDigest).toBe(moment.at.stateDigest)
    expect(continuation.at.at.time).toBe('2')
    // The branch's own history is the replay: the input was applied again.
    expect(continuation.adapter.interventions()).toHaveLength(1)
    expect((continuation.adapter.interventions()[0]?.input as Point).x).toBe(1)
    expect(coordinator.generations()[0]?.observations).toEqual(recorded)
  })
})

describe('a provider without rewind offers only what it keeps', () => {
  test('says what it supports, restarts, and refuses a seek by naming what is missing', async () => {
    const { coordinator } = await bench({
      capabilities: ['step', 'reset', 'inspect', 'schedule-input'],
    })
    expect(coordinator.supported()).toEqual({
      step: true,
      input: true,
      restart: true,
      checkpoint: false,
      seek: false,
      replay: false,
    })

    await coordinator.step('2')
    const moment = coordinator.latest()!.at
    const reason = await refused(
      coordinator.seek(moment, { change: 'back', branch: 'back' }),
    )
    expect(reason.code).toBe('unsupported-capability')
    expect(reason.message).toContain('restore')
    expect(reason.message).toContain('replay')
    expect(reason.message).toContain('step, reset')
    // Refused before anything happened: the run is where it was, in one world.
    expect(coordinator.steps).toBe('2')
    expect(coordinator.generations()).toHaveLength(1)

    // Restart is the rewind it does keep.
    const restarted = await coordinator.restart()
    expect(restarted.at.time).toBe('0')
    expect(coordinator.steps).toBe('0')
  })

  test('a capability taken off the list stops the method that needed it', async () => {
    const { coordinator } = await bench({ capabilities: ['reset', 'inspect'] })
    expect(coordinator.supported().step).toBe(false)
    expect((await refused(coordinator.step('1'))).code).toBe(
      'unsupported-capability',
    )
  })
})

describe('the lineage a coordinator holds', () => {
  test('every world it drove is kept, and disposing them disposes each', async () => {
    const { world, coordinator } = await bench()
    await coordinator.step('1')
    await coordinator.capture()
    const continuation = await coordinator.seek(coordinator.latest()!.at, {
      change: 'a fork',
      branch: 'fork',
    })
    expect(coordinator.run.id).toBe(continuation.run.id)
    expect(coordinator.adapter).toBe(continuation.adapter)
    coordinator.dispose()
    expect(world.disposed).toBe(true)
    expect((continuation.adapter as SettlementWorld).disposed).toBe(true)
  })

  test('a fork keeps the run it forked from, and names the branch in its own id', () => {
    const run = settlementRun({ id: 'settle/9', capabilities: REWIND })
    const at = settlementRef(run, '3')
    const forked = forkRun({ from: run, at, change: 'a change', branch: 'b' })
    expect(forked.parent).toEqual({ runId: 'settle/9', at, change: 'a change' })
    expect(forked.id).toBe('settle/9/b')
    expect(run.parent).toBeUndefined()
  })
})

/** An observation reference of a run, for the branch record alone. */
function settlementRef(run: RunRef, index: string): ObservationRef {
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: run.id,
    index,
    domain: DOMAIN,
    time: index,
    stateDigest:
      'sha256:0000000000000000000000000000000000000000000000000000000000000000',
  }
}
