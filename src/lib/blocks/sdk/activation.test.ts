// SOURCING: bun:test over TR-08/AC-08's activation half: a runtime keeps moving
// while an edit is staged — a person selects something, the run advances, a
// timer fires — and the edit is activated against the basis it was prepared on.
// Each test below fails in the way that matters: a migration that restarts the
// run instead of keeping its moments, a fork that applies the edit to the scene
// which moved, a callback the retired runtime still holds reaching its
// successor, and an input at the boundary landing in two runs or twice in one.
//
// The world here is a recorder, not an engine: it holds a run, the moments it
// sampled and the inputs it applied, which is exactly what the boundary reads
// from any runtime (`RunCoordinator` included).
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_RUNTIME_SCHEMA, digestOf } from '@theorem/runtime'
import type { ObservationRef, RunRef } from '@theorem/runtime'
import { ADAPTER_SCHEMA } from './adapters/contract'
import type { Intervention } from './adapters/contract'
import { Activation } from './activation'
import type { RuntimePort } from './activation'
import type { StateCodec } from './codec'
import { Construction } from './construction'
import type { Point } from './mass'
import type { SemanticOperation } from './operations'
import { prepare } from './prepared'
import type { Preparation, PreparedEdit } from './prepared'
import { reasonOf } from './refusal'
import type { Reason } from './refusal'
import type { RunCoordinator } from './run'
import type { ComponentDefinition, ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'activation',
  position: '1',
  contentDigest: 'sha256:activation',
}

const DOMAIN = 'x-staged'

/** A staged mass: where it is (the model) and whether it is selected (the view). */
interface Staged {
  position: Point
  selected: boolean
}

const stagedCodec: StateCodec<Staged> = {
  name: 'theorem.test/staged',
  version: '1',
  encode: (state) => ({
    position: { x: state.position.x, y: state.position.y },
    selected: state.selected,
  }),
  decode: (encoded) => {
    const held = encoded as Staged
    return {
      position: { x: held.position.x, y: held.position.y },
      selected: held.selected === true,
    }
  },
}

const STAGED_MOVE = 'staged.move'
const STAGED_SELECT = 'staged.select'

/** The construction edit a boundary activates: it moves the mass. */
const stagedMove: SemanticOperation<Point> = {
  name: STAGED_MOVE,
  version: '1',
  summary: 'Moves the staged mass.',
  effect: 'construction',
  target: 'theorem.test/staged',
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: 'theorem.test/staged-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  accepts: (input): input is never =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { ...(call.state as Staged), position: call.args },
  }),
}

/** A presentation change of the same object: what is selected is the view's. */
const stagedSelect: SemanticOperation<{ selected: boolean }> = {
  name: STAGED_SELECT,
  version: '1',
  summary: 'Selects the staged mass: a presentation change.',
  effect: 'presentation',
  target: 'theorem.test/staged',
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: 'theorem.test/staged-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  accepts: (input): input is never =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { ...(call.state as Staged), selected: call.args.selected },
  }),
}

const STAGED: ComponentDefinition<Staged> = {
  id: 'theorem.test/staged',
  version: '1',
  state: { schema: 'theorem.test/staged-state', codec: stagedCodec },
  operations: [STAGED_MOVE, STAGED_SELECT],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => ({ position: { x: 0, y: 0 }, selected: false }),
  accessibility: { role: 'figure', label: 'Staged mass' },
}

const MASS = 'staged/a'
const REF: ObjectRef = {
  id: MASS,
  definition: { id: STAGED.id, version: STAGED.version },
}

/** The run a world here drives, with the capabilities a run that takes inputs keeps. */
const runOver = (id: string): RunRef => ({
  schema: ARTIFACT_RUNTIME_SCHEMA,
  id,
  engine: {
    kind: 'theorem.test-staged',
    version: '1',
    adapter: { schema: ADAPTER_SCHEMA, version: '1' },
    observation: { schema: 'theorem.test-staged/1', version: '1' },
    capabilities: ['step', 'schedule-input'],
  },
  domains: [DOMAIN],
  reproducibility: 'deterministic',
})

/**
 * A runtime that records what it was given: the four members an activation
 * moves. It is not an engine — it holds a run, the moments it sampled and the
 * inputs it applied, which is all the boundary reads.
 */
class RunWorld implements RuntimePort {
  readonly run: RunRef
  private samples: Array<ObservationRef> = []
  private history: Array<Intervention> = []

  constructor(run: RunRef) {
    this.run = run
  }

  /** Opens a world over a run and samples where it starts, as an adapter does. */
  static async open(run: RunRef): Promise<RunWorld> {
    const world = new RunWorld(run)
    await world.sample()
    return world
  }

  observations(): ReadonlyArray<{ at: ObservationRef }> {
    return this.samples.map((at) => ({ at: structuredClone(at) }))
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  async apply(object: ObjectRef, input: unknown): Promise<Intervention> {
    const at = await this.sample()
    const applied: Intervention = {
      object: structuredClone(object),
      at,
      input: structuredClone(input),
    }
    this.history.push(applied)
    return structuredClone(applied)
  }

  /** One moment recorded, as an advance would: the next index in the same run. */
  async sample(): Promise<ObservationRef> {
    const index = String(this.samples.length)
    const at: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: this.run.id,
      index,
      domain: DOMAIN,
      time: index,
      stateDigest: await digestOf({ run: this.run.id, index }),
    }
    this.samples.push(at)
    return structuredClone(at)
  }
}

/** A scene of one staged mass, and a run over it. */
const bench = async () => {
  const construction = new Construction({ definitions: [STAGED], source })
  construction.define(stagedMove)
  construction.define(stagedSelect)
  construction.instantiate({ id: MASS, definition: REF.definition })
  const world = await RunWorld.open(runOver('staged/1'))
  return { construction, world }
}

/** The prepared edit a boundary activates: the mass moved to `at`. */
const staged = (construction: Construction, at: Point): PreparedEdit => {
  const preparation: Preparation = prepare({
    construction,
    acts: [
      { name: STAGED_MOVE, request: { target: REF, args: at, entry: 'agent' } },
    ],
  })
  if (preparation.status !== 'prepared')
    throw new Error(`expected a prepared edit: ${preparation.reason.message}`)
  return preparation.prepared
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

const FORK = { change: 'staged.move to (3, 0)', branch: 'staged' }

test('a run coordinator is a runtime port as it stands', () => {
  // Compile-time, and `bun run typecheck` is what runs it: the boundary moves the
  // run a page already drives — `RunCoordinator` answers `run`, `observations`,
  // `interventions` and `apply` — so the shell needs no adapter of its own.
  const stands: RunCoordinator extends RuntimePort ? true : false = true
  expect(stands).toBe(true)
})

describe('a runtime migrates to the next basis at a safe boundary', () => {
  test('a presentation change and a run advancing keep the boundary, and the edit lands', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    // While the edit is staged: a person puts a hand on the object, an input is
    // applied inside the run, and the run advances. None of that is a change to
    // the model the edit names.
    await world.apply(REF, { x: 1, y: 0 })
    await world.sample()
    const selected = await construction.dispatch(STAGED_SELECT, {
      target: REF,
      args: { selected: true },
      entry: 'pointer',
    })
    expect(selected.outcome).toBe('accepted')
    expect(construction.revision).toBe(prepared.at)

    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    const outcome = await activation.activate()

    // Preserved: the same run, further on. Nothing restarted, nothing dropped.
    expect(outcome.migration).toBe('preserved')
    if (outcome.migration !== 'preserved') return
    expect(outcome.preserved.run.id).toBe(world.run.id)
    expect(outcome.preserved.at?.index).toBe('2')
    expect(outcome.preserved.observations).toBe('3')
    expect(outcome.preserved.interventions).toBe('1')
    expect(world.observations()).toHaveLength(3)
    expect(world.interventions()).toHaveLength(1)

    // The edit lands through the one validated path, and the presentation change
    // it found is the view's: the act's revision is read again, not refused.
    expect(outcome.prepared?.outcome).toBe('accepted')
    expect(construction.object(MASS)?.state).toMatchObject({
      position: { x: 3, y: 0 },
      selected: true,
    })
  })

  test('a construction edit since preparation is answered with an explicit branch', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    // Someone else edits the model while the edit is staged: the scene the edit
    // names is no longer the one here.
    const edited = await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    expect(edited.outcome).toBe('accepted')
    const moved = construction.revision
    const here = world.observations().at(-1)!.at

    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    const outcome = await activation.activate()

    // Forked, explicitly: the successor is a branch whose parent names the run,
    // the moment it forked at and what it carries.
    expect(outcome.migration).toBe('forked')
    if (outcome.migration !== 'forked') return
    expect(outcome.branch.id).toBe(`${world.run.id}/${FORK.branch}`)
    expect(outcome.branch.parent?.runId).toBe(world.run.id)
    expect(outcome.branch.parent?.at.index).toBe(here.index)
    expect(outcome.branch.parent?.at.stateDigest).toBe(here.stateDigest)
    expect(outcome.branch.parent?.change).toBe(FORK.change)
    expect(outcome.moved).toEqual({ from: prepared.at, to: moved })
    expect(outcome.conflict?.changed.map((change) => change.why)).toEqual([
      'stale-revision',
    ])
    expect(outcome.retired.run.id).toBe(world.run.id)

    // Nothing of the edit was applied to the scene that moved: it still holds
    // the other person's edit, at the revision that edit made.
    expect(construction.revision).toBe(moved)
    expect(construction.object(MASS)?.state).toMatchObject({
      position: { x: 5, y: 0 },
    })
  })

  test('a boundary that cannot name the moment it forks at is refused, not restarted in place', async () => {
    const { construction } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    const moved = construction.revision
    // A runtime that has sampled no moment has nothing to fork at: a branch that
    // named an index it never recorded would name a moment it is not at.
    const silent = new RunWorld(runOver('staged/0'))
    const activation = new Activation({
      construction,
      runtime: silent,
      prepared,
      fork: FORK,
    })
    const reason = await refused(activation.activate())
    expect(reason.code).toBe('no-boundary-moment')
    expect(reason.detail).toMatchObject({
      runId: silent.run.id,
      revision: moved,
    })
    // Refused, not restarted: the scene is where the other edit left it.
    expect(construction.revision).toBe(moved)
  })

  test('a successor that does not continue in the branch is refused, and the boundary stays open', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    const reason = await refused(
      activation.activate({
        open: async () => RunWorld.open(runOver('elsewhere')),
      }),
    )
    expect(reason.code).toBe('branch-moved')
    // The crossing did not happen, so the runtime in force is still the one the
    // edit was staged against: an input is not routed into a world that is not
    // the branch.
    const landed = await activation.intervene({
      name: 'press-1',
      object: REF,
      input: { x: 2, y: 0 },
    })
    expect(landed.at.runId).toBe(world.run.id)
  })
})

describe('a retired runtime cannot reach its successor', () => {
  test('a callback it still holds is refused by name, and its act never runs', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    // A queued input the old runtime still holds: it was issued before the
    // boundary was crossed.
    const queued = activation.hold('queued-input/press-1')
    expect(queued.live).toBe(true)

    let successor: RunWorld | undefined
    const outcome = await activation.activate({
      open: async (run) => {
        successor = await RunWorld.open(run)
        return successor
      },
    })
    expect(outcome.migration).toBe('forked')
    expect(successor?.run.id).toBe(`${world.run.id}/${FORK.branch}`)

    // The callback is refused by name, and what it would have done is never
    // called — so nothing can reach the successor through it.
    expect(queued.live).toBe(false)
    let ran = false
    const reason = await refused(
      queued.run(async () => {
        ran = true
        await activation.intervene({
          name: 'press-1',
          object: REF,
          input: { x: 2, y: 0 },
        })
      }),
    )
    expect(reason.code).toBe('stale-callback')
    expect(reason.detail).toMatchObject({
      callback: 'queued-input/press-1',
      runId: world.run.id,
    })
    expect(ran).toBe(false)
    expect(successor?.interventions()).toHaveLength(0)

    // A callback issued after the crossing belongs to the successor, and works.
    const fresh = activation.hold('queued-input/press-2')
    expect(fresh.live).toBe(true)
    const landed = await fresh.run(() =>
      activation.intervene({
        name: 'press-2',
        object: REF,
        input: { x: 1, y: 0 },
      }),
    )
    expect(landed.at.runId).toBe(successor!.run.id)
    expect(successor?.interventions()).toHaveLength(1)
  })
})

describe('an intervention at the boundary is counted once', () => {
  test('an input applied while the edit is staged lands in one run, once', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    const first = await activation.intervene({
      name: 'press-1',
      object: REF,
      input: { x: 2, y: 0 },
    })
    expect(first.at.runId).toBe(world.run.id)
    expect(world.interventions()).toHaveLength(1)

    await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    let successor: RunWorld | undefined
    const outcome = await activation.activate({
      open: async (run) => {
        successor = await RunWorld.open(run)
        return successor
      },
    })
    expect(outcome.migration).toBe('forked')

    // The successor's queue replays the input it already took: it landed in the
    // run the branch starts from, so applying it again would apply it twice.
    const reason = await refused(
      activation.intervene({
        name: 'press-1',
        object: REF,
        input: { x: 2, y: 0 },
      }),
    )
    expect(reason.code).toBe('already-applied')
    expect(reason.detail).toMatchObject({
      name: 'press-1',
      runId: world.run.id,
    })
    expect(successor?.interventions()).toHaveLength(0)

    // A fresh input lands in the successor, once.
    const second = await activation.intervene({
      name: 'press-2',
      object: REF,
      input: { x: 1, y: 0 },
    })
    expect(second.at.runId).toBe(successor!.run.id)
    expect(successor?.interventions()).toHaveLength(1)
    // One run each: the input applied before the boundary is in the retired run
    // alone, and the one after it is in the branch alone.
    expect(world.interventions().map((one) => one.at.index)).toEqual(['1'])
  })

  test('the same input handed over twice at once lands once', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    const both = await Promise.allSettled([
      activation.intervene({
        name: 'press-1',
        object: REF,
        input: { x: 2, y: 0 },
      }),
      activation.intervene({
        name: 'press-1',
        object: REF,
        input: { x: 2, y: 0 },
      }),
    ])
    expect(both.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
    const refusedOne = both.find((one) => one.status === 'rejected')
    expect(
      refusedOne?.status === 'rejected'
        ? reasonOf(refusedOne.reason).code
        : undefined,
    ).toBe('already-applied')
    expect(world.interventions()).toHaveLength(1)
  })

  test('an input handed over during the crossing lands in the successor, never in both', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    await construction.dispatch(STAGED_MOVE, {
      target: REF,
      args: { x: 5, y: 0 },
      entry: 'pointer',
    })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    let successor: RunWorld | undefined
    // Handed over exactly at the boundary: the crossing has begun and has not
    // settled. It waits for the crossing, so it lands after it, in the branch.
    const crossing = activation.activate({
      open: async (run) => {
        successor = await RunWorld.open(run)
        return successor
      },
    })
    const input = activation.intervene({
      name: 'press-1',
      object: REF,
      input: { x: 2, y: 0 },
    })
    // The same input again, at the same boundary: only one of the two lands.
    const second = refused(
      activation.intervene({
        name: 'press-1',
        object: REF,
        input: { x: 2, y: 0 },
      }),
    )
    expect((await crossing).migration).toBe('forked')
    const landed = await input
    expect(landed.at.runId).toBe(successor!.run.id)
    expect((await second).code).toBe('already-applied')
    expect(successor?.interventions()).toHaveLength(1)
    expect(world.interventions()).toHaveLength(0)
  })

  test('a prepared edit is activated once', async () => {
    const { construction, world } = await bench()
    const prepared = staged(construction, { x: 3, y: 0 })
    const activation = new Activation({
      construction,
      runtime: world,
      prepared,
      fork: FORK,
    })
    expect((await activation.activate()).migration).toBe('preserved')
    const reason = await refused(activation.activate())
    expect(reason.code).toBe('already-activated')
  })
})
