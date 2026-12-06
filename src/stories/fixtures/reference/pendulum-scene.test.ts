// SOURCING: bun:test over the pendulum's execution (TR-10/TR-20): a Rapier world
// holding the scene's objects, stepped by the adapter alone, sampled into a run,
// checked point by a checkpoint, and written back to the model only through
// `Construction.dispatch`. The rendered half is
// `reference-pendulum.test.tsx`.
import { afterAll, describe, expect, test } from 'bun:test'
import type { ExecutionAdapter } from '@/lib/blocks/sdk/adapters/contract'
import { modelView } from '@/lib/blocks/sdk/adapters/contract'
import {
  BOB_PLACE,
  PIVOT,
  ROD_LENGTH,
  angleOf,
  bobPlace,
  periodOf,
  releasedAt,
  rodLength,
  startPendulum,
} from './pendulum-scene'
import type { BobState, RodState } from './pendulum-scene'

const opened: Array<ExecutionAdapter> = []
afterAll(() => {
  for (const adapter of opened) adapter.dispose()
})

/** The reference scene, with its world opened and registered for disposal. */
const scene = async (length = 1.6) => {
  const given = startPendulum({ length })
  const world = await given.open()
  opened.push(world)
  return { given, world }
}

const bobOf = (given: ReturnType<typeof startPendulum>): BobState =>
  given.construction.state(given.id) as BobState

const rodOf = (given: ReturnType<typeof startPendulum>): RodState =>
  given.construction.state(given.rod) as RodState

describe('the pendulum reference construction', () => {
  test('opens a world bound to the scene and samples where it starts', async () => {
    const { given, world } = await scene()
    const first = world.observations()[0]!
    expect(first.at.index).toBe('0')
    expect(first.at.domain).toBe('physical-time')
    const held = first.state.objects.find((one) => one.id === given.id)!
    const at = (held.state as BobState).position
    const expected = releasedAt(1.6)
    expect(at.x).toBeCloseTo(expected.x, 6)
    expect(at.y).toBeCloseTo(expected.y, 6)
  })

  test('stepping swings the bob, and the rod keeps its length', async () => {
    const { given, world } = await scene()
    const before = bobOf(given).position
    await world.advance('30')
    const after = world.observations().at(-1)!
    const at = (
      after.state.objects.find((one) => one.id === given.id)!.state as BobState
    ).position
    expect(at.x).not.toBeCloseTo(before.x, 6)
    // A rod is a rod: the bob stays one length from the pivot.
    const reach = Math.hypot(at.x - PIVOT.x, at.y - PIVOT.y)
    expect(reach).toBeCloseTo(1.6, 2)
    // The world moves; the model does not until the run is kept.
    expect(bobOf(given).position).toEqual(before)
  })

  test('a dragged bob is an input of the run, not an edit of the construction', async () => {
    const { given, world } = await scene()
    const at = releasedAt(1.6, -0.7)
    const revision = given.construction.revision
    const applied = await world.intervene(
      {
        id: given.id,
        definition: given.construction.object(given.id)!.definition,
      },
      at,
    )
    expect(world.interventions()).toHaveLength(1)
    expect(applied.object.id).toBe(given.id)
    // The construction's revision did not move: an input is not an edit.
    expect(given.construction.revision).toBe(revision)
    const sampled = world.observations().at(-1)!
    const held = (
      sampled.state.objects.find((one) => one.id === given.id)!
        .state as BobState
    ).position
    expect(held.x).toBeCloseTo(at.x, 6)
  })

  test('a checkpoint restores the moment it names, and nothing else', async () => {
    const { given, world } = await scene()
    await world.advance('45')
    const checkpoint = await world.capture(modelView(given.construction))
    expect(checkpoint.ref.verified).toBe('restored')
    expect(checkpoint.ref.objects.map((one) => one.id).sort()).toEqual([
      given.id,
      given.rod,
    ])
    const at = world.observations().at(-1)!

    // The world moves on, then goes back: what it shows is the moment the
    // checkpoint named, digest and all.
    await world.advance('30')
    expect(world.observations().at(-1)!.at.stateDigest).not.toBe(
      at.at.stateDigest,
    )
    const restored = await world.restore(checkpoint)
    expect(restored.at.index).toBe(at.at.index)
    expect(restored.at.time).toBe(at.at.time)
    expect(restored.at.stateDigest).toBe(at.at.stateDigest)

    // Bytes that are not the checkpoint are refused rather than guessed at.
    await expect(
      world.restore({
        ref: checkpoint.ref,
        bytes: checkpoint.bytes.slice(0, -1),
      }),
    ).rejects.toThrow()
  })

  test('keeping what the run shows writes the model through the one path', async () => {
    const { given, world } = await scene()
    await world.advance('40')
    const before = given.construction.object(given.id)!.revision
    const receipt = await world.commit(given.construction, {
      id: given.id,
      definition: given.construction.object(given.id)!.definition,
    })
    expect(receipt.outcome).toBe('accepted')
    expect(given.construction.object(given.id)!.revision).not.toBe(before)
    const sampled = (
      world
        .observations()
        .at(-1)!
        .state.objects.find((one) => one.id === given.id)!.state as BobState
    ).position
    expect(bobOf(given).position.x).toBeCloseTo(sampled.x, 6)
  })

  test('the rod is a construction edit, and the period follows its length', async () => {
    const { given } = await scene()
    expect(rodOf(given).length).toBe(1.6)
    const instance = given.construction.object(given.rod)!
    const receipt = await given.construction.dispatch(ROD_LENGTH, {
      target: { id: instance.id, definition: instance.definition },
      args: { length: 2.2 },
      entry: 'precision',
    })
    expect(receipt.outcome).toBe('accepted')
    expect(rodOf(given).length).toBe(2.2)
    // One construction edit: the undoable kind, unlike the bob's input.
    expect(given.construction.describe(ROD_LENGTH)?.effect).toBe('construction')
    expect(given.construction.describe(BOB_PLACE)?.effect).toBe('intervention')
    expect(periodOf(2.2)).toBeCloseTo(2 * Math.PI * Math.sqrt(2.2 / 9.81), 9)
    // The angle is measured from straight down, from the pivot above.
    expect(angleOf(releasedAt(1.6), 1.6)).toBeCloseTo(0.9, 6)
    expect(given.construction.describe(bobPlace.name)?.name).toBe(BOB_PLACE)
    expect(given.construction.describe(rodLength.name)?.name).toBe(ROD_LENGTH)
  })
})
