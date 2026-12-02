// SOURCING: bun:test over the pendulum's measurement (AC-07/AC-20, TR-10 and
// TR-20): the gate a bob crosses, the period consecutive same-direction passes
// give, the small-angle prediction beside it with its assumption said, and the
// measured period's provenance. The large-amplitude leg is the point: the two
// numbers differ, and they differ because the formula assumes what the run does
// not do.
import { afterAll, describe, expect, test } from 'bun:test'
import { bindingProblems } from '@/lib/blocks/annotate'
import type {
  ExecutionAdapter,
  Sample,
} from '@/lib/blocks/sdk/adapters/contract'
import { comparison } from '@/lib/blocks/sdk/feedback/compare'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import {
  PIVOT,
  RELEASE,
  SMALL_ANGLE_ASSUMPTION,
  startPendulum,
} from './pendulum-scene'
import type { RodState } from './pendulum-scene'
import {
  crossingsOf,
  isSmallSwing,
  measuredPeriod,
  periodInstrument,
  periodsOf,
  predictedPeriodInstrument,
} from './pendulum-measure'

const opened: Array<ExecutionAdapter> = []
afterAll(() => {
  for (const adapter of opened) adapter.dispose()
})

const MASS = { id: 'theorem.example/pendulum-bob', version: '1' }
const BOB = { id: 'pendulum/bob', definition: MASS }

/** A run the test made: a bob's angle, one sample per third of a second. */
function run(angles: ReadonlyArray<number>): {
  observations: () => Array<Sample>
} {
  const samples: Array<Sample> = angles.map((angle, index) => ({
    at: {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: 'run/gate',
      index: String(index),
      domain: 'physical-time' as const,
      time: String(index * 20),
      stateDigest: `sha256:${String(index).padStart(64, '0')}`,
    },
    state: {
      objects: [
        {
          id: BOB.id,
          definition: MASS,
          state: {
            position: {
              x: PIVOT.x + Math.sin(angle),
              y: PIVOT.y - Math.cos(angle),
            },
          },
        },
      ],
    },
  }))
  return { observations: () => samples }
}

const crossingsIn = (angles: ReadonlyArray<number>) =>
  crossingsOf({
    observations: run(angles).observations(),
    bob: BOB,
    pivot: PIVOT,
    hertz: 60,
  })

/** The reference scene, stepped far enough for three swings at `angle`. */
async function swung(angle: number, steps: number) {
  const given = startPendulum({ angle })
  const world = await given.open()
  opened.push(world)
  // One step at a time: a run samples an observation per advance, and the gate
  // is crossed between heartbeats, so the measurement needs them.
  for (let step = 0; step < steps; step++) await world.advance('1')
  return { given, world }
}

const ref = (given: ReturnType<typeof startPendulum>, id: string) => {
  const instance = given.construction.object(id)!
  return { id: instance.id, definition: instance.definition }
}

describe('the pendulum measures a period at a gate, and says what it assumes (TR-10/TR-20)', () => {
  test('a crossing is where the angle changes sign, interpolated between samples', () => {
    // One second of samples at 60 Hz, passing the gate left, right, left.
    const crossings = crossingsIn([-0.1, 0.1, 0.1, -0.1, -0.1, 0.1])
    expect(crossings.map((one) => one.direction)).toEqual([1, -1, 1])
    // Halfway between the two samples: a sample is 20 steps at 60 Hz.
    expect(crossings[0]!.time).toBeCloseTo(1 / 6, 6)
    expect(crossings[0]!.at.index).toBe('1')
    // Two passes the same way are one full swing.
    const periods = periodsOf(crossings)
    expect(periods).toHaveLength(1)
    expect(periods[0]!.seconds).toBeCloseTo(4 / 3, 6)
  })

  test('a run that has not completed a swing has no period, not zero', () => {
    const crossings = crossingsIn([0.4, 0.3, 0.2, 0.1, 0.05])
    expect(crossings).toHaveLength(0)
    expect(measuredPeriod(crossings)).toBeUndefined()
  })

  test('the measured period names the moment it completed, and rests on evidence', async () => {
    const { given, world } = await swung(RELEASE, 600)
    const site = { run: world, construction: given.construction }
    const reading = periodInstrument({
      bob: ref(given, given.id),
      pivot: PIVOT,
      hertz: 60,
    }).latest(site)!
    expect(reading.value).toBeGreaterThan(2)
    expect(reading.value).toBeLessThan(3)
    expect(reading.at.runId).toBe('run/pendulum')
    expect(reading.at.index).toBeDefined()
    expect(reading.instrument.name).toBe('Period, measured')
    // The binding is one the annotation layer reads, with the state it read.
    const period = periodInstrument({
      bob: ref(given, given.id),
      pivot: PIVOT,
      hertz: 60,
    })
    expect(bindingProblems(period.binding(reading))).toEqual([])
    expect(reading.state).toContain('position')
  })

  test('at a large amplitude the measurement differs from the small-angle prediction', async () => {
    const { given, world } = await swung(RELEASE, 600)
    const site = { run: world, construction: given.construction }
    const measured = periodInstrument({
      bob: ref(given, given.id),
      pivot: PIVOT,
      hertz: 60,
    }).latest(site)!
    const predicted = predictedPeriodInstrument(ref(given, given.rod)).latest(
      site,
    )!
    // The prediction is the formula it names, for the rod the scene holds.
    expect(predicted.value).toBeCloseTo(2 * Math.PI * Math.sqrt(1.6 / 9.81), 6)
    expect(predicted.instrument.assumes).toBe(SMALL_ANGLE_ASSUMPTION)
    // Swinging from ~0.9 rad the real period is longer: the run is not doing
    // what the assumption needs.
    expect(isSmallSwing(RELEASE)).toBe(false)
    expect(measured.value).toBeGreaterThan(predicted.value * 1.03)
    // And the comparison says so, naming what each number came from.
    const difference = comparison<number>()
    difference.hold('left', [predicted])
    difference.hold('right', [measured])
    const [said] = difference.differences()
    expect(said?.words).toContain('longer')
    expect(said?.instrument.assumes).toBe(SMALL_ANGLE_ASSUMPTION)
    expect(said?.delta).toBeCloseTo(measured.value - predicted.value, 6)
  })

  test('at a small amplitude the measurement and the prediction agree', async () => {
    const { given, world } = await swung(0.06, 600)
    const site = { run: world, construction: given.construction }
    const measured = periodInstrument({
      bob: ref(given, given.id),
      pivot: PIVOT,
      hertz: 60,
    }).latest(site)!
    const predicted = predictedPeriodInstrument(ref(given, given.rod)).latest(
      site,
    )!
    expect(
      Math.abs(measured.value - predicted.value) / predicted.value,
    ).toBeLessThan(0.01)
  })

  test('the prediction is a reading of the rod: a longer rod predicts longer', async () => {
    const { given } = await swung(0.2, 1)
    const rod = ref(given, given.rod)
    const predictedAt = (length: number) => {
      const sample: Sample = {
        at: {
          schema: ARTIFACT_RUNTIME_SCHEMA,
          runId: 'run/rod',
          index: '0',
          domain: 'physical-time',
          time: '0',
          stateDigest: `sha256:${'0'.padStart(64, '0')}`,
        },
        state: {
          objects: [
            {
              id: rod.id,
              definition: rod.definition,
              state: { length } satisfies RodState,
            },
          ],
        },
      }
      return predictedPeriodInstrument(rod).latest({
        run: { observations: () => [sample] },
        construction: given.construction,
      })!.value
    }
    expect(predictedAt(1.6)).toBeLessThan(predictedAt(2.4))
    expect(predictedAt(2.4)).toBeCloseTo(2 * Math.PI * Math.sqrt(2.4 / 9.81), 6)
  })
})
