// SOURCING: bun:test over the reference construction's own model (TR-20,
// DR-01): the iterate is an object of the scene, every step is written back
// through the one validated path, and what a person does to the run — a drag, a
// key — is recorded in order rather than as an edit. Nothing here draws:
// `reference-gradient-descent.test.tsx` is the rendered half.
import { describe, expect, test } from 'bun:test'
import { along, bowl } from '../gradient-descent-kit/model'
import {
  DESCENT_BOUNDS,
  DESCENT_PLACE,
  DESCENT_START,
  descentAxes,
  startDescent,
} from './descent-scene'
import type { PointState } from './descent-scene'

const pointOf = (given: ReturnType<typeof startDescent>): PointState =>
  given.construction.state(given.id) as PointState

const place = async (
  given: ReturnType<typeof startDescent>,
  x: number,
  y: number,
) => {
  const instance = given.construction.object(given.id)!
  const receipt = await given.construction.dispatch(DESCENT_PLACE, {
    target: { id: instance.id, definition: instance.definition },
    args: { x, y },
    entry: 'pointer',
  })
  return receipt
}

describe('the gradient-descent reference construction', () => {
  test('starts at the exemplar start, with the run holding no moment yet', () => {
    const given = startDescent()
    expect(pointOf(given)).toEqual({ x: DESCENT_START[0], y: DESCENT_START[1] })
    expect(given.construction.objects().map((one) => one.id)).toEqual([
      'descent/point',
    ])
    expect(given.run.observations().length).toBe(0)
  })

  test('a step is written through the one validated path, and zig-zags', async () => {
    const given = startDescent()
    await given.run.reset()
    const before = given.construction.object(given.id)!.revision
    const first = await given.run.advance(given.construction, { id: given.id })
    // The write landed in the model, at a new revision of that one object.
    expect(pointOf(given)).toEqual({ x: first.point[0], y: first.point[1] })
    expect(given.construction.object(given.id)!.revision).not.toBe(before)

    // η 1.6 against a steep curvature of 1 flips the steep-axis error's sign
    // every step: the path crosses the valley instead of running along it.
    const steep = descentAxes(bowl(given.settings.kappa)).steep
    const signs: Array<number> = []
    for (let step = 0; step < 6; step++) {
      const sample = await given.run.advance(given.construction, {
        id: given.id,
      })
      signs.push(Math.sign(along(sample.point, steep)))
    }
    expect(
      signs.filter((sign, index) => index > 0 && sign !== signs[index - 1]),
    ).toHaveLength(5)
  })

  test('an input applied outside the run is recorded, in order, and jumps the path', async () => {
    const given = startDescent()
    await given.run.reset()
    await given.run.advance(given.construction, { id: given.id })
    const receipt = await place(given, 1.4, -1.1)
    expect(receipt.outcome).toBe('accepted')

    // The scene tells the run what the model applied; the run keeps it in
    // order rather than inventing a step of its own.
    const applied = await given.run.applied([1.4, -1.1])
    expect(applied.point).toEqual([1.4, -1.1])
    const inputs = given.run.interventions()
    expect(inputs).toHaveLength(1)
    expect(inputs[0]!.at.index).toBe(String(applied.at.index))
    expect(given.run.point).toEqual([1.4, -1.1])
    expect(given.run.observations()).toHaveLength(3)
    expect(given.run.observations().at(-1)!.point).toEqual([1.4, -1.1])
  })

  test('a step the landscape refuses moves nothing, and the run keeps its moment', async () => {
    const given = startDescent()
    // A step size past 2/λ makes the iterate grow: from the edge of the
    // landscape the next point is off it, and the same validated path refuses
    // it rather than clamping.
    await given.run.reconfigure({ eta: 17 })
    expect((await place(given, DESCENT_BOUNDS - 0.01, 0)).outcome).toBe(
      'accepted',
    )
    await given.run.applied([DESCENT_BOUNDS - 0.01, 0])
    const before = given.run.observations().length
    await expect(
      given.run.advance(given.construction, { id: given.id }),
    ).rejects.toThrow()
    expect(given.run.observations().length).toBe(before)
    expect(pointOf(given).x).toBe(DESCENT_BOUNDS - 0.01)
  })

  test('new settings start the run again from its start, at the same identity', async () => {
    const given = startDescent()
    await given.run.reset()
    await given.run.advance(given.construction, { id: given.id })
    const again = await given.run.reconfigure({ eta: 0.4 })
    expect(given.run.observations()).toHaveLength(1)
    expect(given.run.interventions()).toHaveLength(0)
    expect(again.point).toEqual([DESCENT_START[0], DESCENT_START[1]])
    expect(given.run.parameters.eta).toBe(0.4)
  })
})
