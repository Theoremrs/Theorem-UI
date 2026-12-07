// What a Rapier world does for a construction (TR-10/11, DR-02): it owns the run
// — its time, its observations, its inputs and its checkpoints — and it owns no
// state of the model. Every write to a mass goes through `Construction.dispatch`,
// so an engine's position is refused exactly where a pointer's is.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import type { MassState } from '../mass'
import { Refused } from '../refusal'
import { modelView } from './contract'
import type { ModelView } from './contract'
import {
  RAPIER_CAPABILITIES,
  RAPIER_DOMAIN,
  rapierExecution,
  rapierMass,
} from './rapier'

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

const source = {
  kind: 'document' as const,
  documentId: 'rapier',
  position: '1',
  contentDigest: 'sha256:rapier',
}

/** A construction of masses, at the places given, each under its own identity. */
function scene(places: Record<string, { x: number; y: number }>) {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  for (const [id, args] of Object.entries(places))
    construction.instantiate({ id, definition: MASS, args })
  return construction
}

const at = (construction: Construction, id: string) =>
  (construction.state(id) as MassState).position

const open = (model: ModelView, sceneGiven = {}) =>
  rapierExecution({
    model,
    run: { id: 'run/1' },
    bindings: { [MASS_DEFINITION.id]: rapierMass },
    scene: sceneGiven,
  })

describe('a Rapier world as an execution adapter', () => {
  test('samples an intervention to the run, and leaves the construction alone', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 4 } })
    const before = construction.revision
    const world = await open(modelView(construction), { ground: { at: 0 } })
    const applied = await world.intervene(
      { id: 'mass/a', definition: MASS },
      { x: 2, y: 3 },
    )

    // The input is in the run, at the moment it was applied, in order.
    expect(world.interventions()).toHaveLength(1)
    expect(applied.at.runId).toBe('run/1')
    expect(applied.at.domain).toBe(RAPIER_DOMAIN)
    expect(applied.input).toEqual({ x: 2, y: 3 })
    const sampled = world.observations().at(-1)!
    expect(sampled.state.objects[0]!.state).toEqual({
      position: { x: 2, y: 3 },
    })

    // Undo-edit is not seek-run: no construction revision, no undo entry.
    expect(construction.revision).toBe(before)
    expect(construction.undo()).toBeUndefined()
    expect(at(construction, 'mass/a')).toEqual({ x: 0, y: 4 })
  })

  test('advances its own time, and each advance is one observation of it', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 4 } })
    const world = await open(modelView(construction))
    const start = world.observations()
    expect(start).toHaveLength(1)
    expect(start[0]!.at.index).toBe('0')
    expect(start[0]!.at.time).toBe('0')
    expect(world.run.domains).toEqual([RAPIER_DOMAIN])
    expect(world.run.axes?.[RAPIER_DOMAIN]).toEqual({
      unit: 's',
      scale: { numerator: '1', denominator: '60' },
    })

    const first = await world.advance('30')
    expect(world.observations()).toHaveLength(2)
    expect(first.at.index).toBe('1')
    expect(first.at.time).toBe('30')
    // Gravity did the moving, and the run shows it: the model was not touched.
    const fell = first.state.objects[0]!.state as MassState
    expect(fell.position.y).toBeLessThan(4)
    expect(at(construction, 'mass/a')).toEqual({ x: 0, y: 4 })
  })

  test('binds bodies by durable identity, never by their place in a list', async () => {
    const construction = scene({
      'mass/a': { x: -3, y: 2 },
      'mass/b': { x: 4, y: 1 },
    })
    // The same scene, read back to front: an engine that bound by position would
    // put a's body where b stands.
    const view = modelView(construction)
    const shuffled: ModelView = {
      ...view,
      objects: () => view.objects().reverse(),
    }
    const world = await open(shuffled, { gravity: { x: 0, y: 0 } })
    const sample = world.observations()[0]!
    const stateOf = (id: string) =>
      sample.state.objects.find((one) => one.id === id)!.state
    expect(stateOf('mass/a')).toEqual({ position: { x: -3, y: 2 } })
    expect(stateOf('mass/b')).toEqual({ position: { x: 4, y: 1 } })

    // An object that is not in the world is refused, and never rebound onto
    // whichever body holds its place.
    await expect(
      world.intervene({ id: 'mass/c', definition: MASS }, { x: 0, y: 0 }),
    ).rejects.toBeInstanceOf(Refused)

    // A reference that has moved to another definition version is refused too.
    await expect(
      world.intervene(
        { id: 'mass/a', definition: { ...MASS, version: '2' } },
        { x: 0, y: 0 },
      ),
    ).rejects.toThrow(/mass\/a is here as/)
  })

  test('a checkpoint reconstructs the world, moment by moment', async () => {
    const construction = scene({ 'mass/a': { x: 1, y: 5 } })
    const world = await open(modelView(construction), { ground: { at: 0 } })
    await world.advance('40')
    const checkpoint = await world.capture(modelView(construction))

    // The reference names the construction revision, the run moment and the
    // digest of the engine state's own bytes.
    expect(checkpoint.ref.construction).toBe(construction.revision)
    expect(checkpoint.ref.runId).toBe('run/1')
    expect(checkpoint.ref.index).toBe('1')
    expect(checkpoint.ref.time).toBe('40')
    expect(checkpoint.ref.codec.name).toBe('theorem.rapier2d-snapshot')
    expect(checkpoint.ref.bytes).toBe(String(checkpoint.bytes.length))
    expect(checkpoint.ref.verified).toBe('restored')
    expect(checkpoint.ref.objects.map((one) => one.id)).toEqual(['mass/a'])

    // The run it was taken from, kept by the reader: what the restored world has
    // to match, at that moment and at the next one.
    const kept = world.observations()
    const moment = kept.find((one) => one.at.index === checkpoint.ref.index)!
    const next = await world.advance('1')

    await world.advance('20')
    const restored = await world.restore(checkpoint)
    expect(restored.at.stateDigest).toBe(moment.at.stateDigest)
    expect(restored.at.index).toBe('1')
    expect(restored.state).toEqual(moment.state)

    // And it runs on from where it was, not from wherever it stopped.
    const carried = await world.advance('1')
    expect(carried.at.index).toBe('2')
    expect(carried.at.stateDigest).toBe(next.at.stateDigest)
  })

  test('refuses a checkpoint whose bytes are not the ones it names', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 3 } })
    const world = await open(modelView(construction))
    const checkpoint = await world.capture(modelView(construction))
    await expect(
      world.restore({ ref: checkpoint.ref, bytes: checkpoint.bytes.slice(1) }),
    ).rejects.toThrow(/digest to/)
  })

  test('writes a state to the model only through Construction.dispatch', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 6 } })
    const world = await open(modelView(construction), { ground: { at: 0 } })
    await world.advance('200')
    const target = { id: 'mass/a', definition: MASS }
    const receipt = await world.commit(construction, target)

    expect(receipt.outcome).toBe('accepted')
    expect(receipt.operation.name).toBe('mass.move')
    expect(receipt.entry).toBe('agent')
    // The construction now holds what the run showed, at the revision the write
    // made — one edit, on the path every other edit takes.
    const settled = at(construction, 'mass/a')
    const sampled = world.observations().at(-1)!.state.objects[0]!
      .state as MassState
    expect(settled).toEqual(sampled.position)
    expect(construction.revision).toBe('1')
    expect(construction.undo()).toBeDefined()
  })

  test("a run state the model refuses stays the run's, refused with a reason", async () => {
    // Far above the workspace, in free fall: by this time the simulation is
    // below the workspace's own floor of -10 m.
    const construction = scene({ 'mass/a': { x: 0, y: 9 } })
    const world = await open(modelView(construction))
    await world.advance('200')
    expect(
      (world.observations().at(-1)!.state.objects[0]!.state as MassState)
        .position.y,
    ).toBeLessThan(-10)
    const receipt = await world.commit(construction, {
      id: 'mass/a',
      definition: MASS,
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('out-of-range')
    expect(construction.revision).toBe('0')
    expect(at(construction, 'mass/a')).toEqual({ x: 0, y: 9 })
  })

  test('advertises the capabilities it keeps, and refuses the rest', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 1 } })
    const world = await open(modelView(construction))
    expect([...world.engine.capabilities].sort()).toEqual(
      [...RAPIER_CAPABILITIES].sort(),
    )
    // Every capability on the list has a method that runs it.
    const perCapability: Record<string, () => Promise<unknown> | unknown> = {
      reset: () => world.reset(),
      step: () => world.advance('1'),
      inspect: () => world.observations(),
      'schedule-input': () =>
        world.intervene({ id: 'mass/a', definition: MASS }, { x: 0, y: 1 }),
      checkpoint: () => world.capture(modelView(construction)),
      restore: async () => {
        const checkpoint = await world.capture(modelView(construction))
        return world.restore(checkpoint)
      },
    }
    for (const capability of RAPIER_CAPABILITIES)
      expect(typeof perCapability[capability]).toBe('function')
    // Nothing is claimed that is not on the list: replay and run-until are not
    // kept, and asking for one says so rather than pretending.
    expect(world.engine.capabilities).not.toContain('replay')
    expect(world.engine.capabilities).not.toContain('run-until')
    // What a static export loses is said out loud.
    expect(world.limits.staticExport).toContain('checkpoint')
    expect(world.limits.sessionOnly).toEqual([])
  })

  test('reset puts the world back where it was bound', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 5 } })
    const world = await open(modelView(construction), { ground: { at: 0 } })
    const start = world.observations()[0]!
    await world.advance('30')
    await world.intervene({ id: 'mass/a', definition: MASS }, { x: 1, y: 1 })
    const again = await world.reset()
    expect(again.at.stateDigest).toBe(start.at.stateDigest)
    expect(again.at.index).toBe('0')
    expect(world.observations()).toHaveLength(1)
    expect(world.interventions()).toEqual([])
  })

  test('refuses an object of a definition it has no binding for', async () => {
    const construction = scene({ 'mass/a': { x: 0, y: 1 } })
    await expect(
      rapierExecution({
        model: modelView(construction),
        run: { id: 'run/2' },
        bindings: {},
      }),
    ).rejects.toThrow(/no binding/)
  })
})
