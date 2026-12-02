// SOURCING: the scene's own geometry and physics (`./pendulum-scene.ts`: where a
// rod hangs, what a bob's angle is, what 2π√(L/g) predicts) and the feedback
// layer's instrument (`sdk/feedback/measure.ts`). What is new here is the one
// thing only this artifact knows: what it is measuring and how. The gate is the
// vertical line through a pivot — the line a bob crosses twice a swing — and the
// period is the time between two crossings in the SAME direction. Nothing here
// keeps a series: a reading is taken from the run's own observations every time
// it is asked for, so a number on screen is always the run's.
import { canonicalJson } from '@theorem/runtime'
import type { ObservationRef } from '@theorem/runtime'
import type { Sample } from '@/lib/blocks/sdk/adapters/contract'
import { instrument } from '@/lib/blocks/sdk/feedback/measure'
import type { MeasurementInstrument } from '@/lib/blocks/sdk/feedback/measure'
import type { Point } from '@/lib/blocks/sdk/mass'
import type { ObjectRef } from '@/lib/blocks/sdk/types'
import { SMALL_ANGLE_ASSUMPTION, angleOf, periodOf } from './pendulum-scene'
import type { BobState, RodState } from './pendulum-scene'

/** The name the gate of one bob is drawn and measured under. */
export const gateName = (bobId: string) => `gate:${bobId}`

/** One pass through the gate: the bob going through the equilibrium line. */
export interface Crossing {
  /** When it happened, in the run's own time, in seconds. */
  time: number
  /** The observation it happened between (`at.index`), and the moment itself. */
  at: ObservationRef
  /** Which way the bob was going. */
  direction: 1 | -1
  /** How big the swing was in that pass, in radians: the extent it reached. */
  amplitude: number
}

/** The bob's angle at one observation, and the moment it was sampled. */
interface Angle {
  angle: number
  at: ObservationRef
  seconds: number
}

/** Seconds of the run's own time: counts over the run's declared rate. */
const secondsOf = (time: string, hertz: number): number =>
  Number(time) / (hertz > 0 ? hertz : 60)

/**
 * The gate as a running instrument: it takes one observation at a time and
 * answers the pass it made, so a page that advances sixty times a second never
 * re-reads the whole run to find out whether the bob went through. `crossingsOf`
 * is the same rule over a whole run, through this class.
 */
export class Gate {
  private readonly found: Array<Crossing> = []
  private before: Angle | undefined
  private extent = 0

  constructor(
    private readonly given: { bob: ObjectRef; pivot: Point; hertz: number },
  ) {}

  /** One observation: where the bob is, and which moment it was sampled at. */
  add(at: ObservationRef, position: Point): Array<Crossing> {
    const now: Angle = {
      angle: angleOf(position, 1, this.given.pivot),
      at,
      seconds: secondsOf(at.time, this.given.hertz),
    }
    const made: Array<Crossing> = []
    const before = this.before
    this.before = now
    if (!before) return made
    this.extent = Math.max(this.extent, Math.abs(before.angle))
    if (before.angle === 0 || Math.sign(before.angle) === Math.sign(now.angle))
      return made
    const share =
      Math.abs(before.angle) / (Math.abs(before.angle) + Math.abs(now.angle))
    const crossing: Crossing = {
      time: before.seconds + (now.seconds - before.seconds) * share,
      at: now.at,
      direction: now.angle > 0 ? 1 : -1,
      amplitude: Math.max(this.extent, Math.abs(now.angle)),
    }
    this.found.push(crossing)
    this.extent = Math.abs(now.angle)
    made.push(crossing)
    return made
  }

  crossings(): ReadonlyArray<Crossing> {
    return this.found.map((one) => ({ ...one }))
  }

  /** Starts again from nothing: a new run, or a new rod, is a new gate. */
  reset(): void {
    this.found.length = 0
    this.before = undefined
    this.extent = 0
  }
}

/**
 * Every pass through the gate so far, oldest first. A crossing is found where
 * the angle changes sign between two observations; the instant between them is
 * interpolated, so the measured period is not quantized to the step.
 */
export function crossingsOf(given: {
  observations: ReadonlyArray<Sample>
  bob: ObjectRef
  pivot: Point
  hertz: number
}): Array<Crossing> {
  const angles: Array<Angle> = []
  for (const sample of given.observations) {
    const held = sample.state.objects.find((one) => one.id === given.bob.id)
    if (!held) continue
    const position = (held.state as BobState).position
    angles.push({
      angle: angleOf(position, 1, given.pivot),
      at: sample.at,
      seconds: secondsOf(sample.at.time, given.hertz),
    })
  }
  const crossings: Array<Crossing> = []
  let extent = 0
  for (let index = 1; index < angles.length; index++) {
    const before = angles[index - 1]!
    const after = angles[index]!
    extent = Math.max(extent, Math.abs(before.angle))
    if (
      before.angle === 0 ||
      Math.sign(before.angle) === Math.sign(after.angle)
    )
      continue
    const share =
      Math.abs(before.angle) / (Math.abs(before.angle) + Math.abs(after.angle))
    crossings.push({
      time: before.seconds + (after.seconds - before.seconds) * share,
      at: after.at,
      direction: after.angle > 0 ? 1 : -1,
      amplitude: Math.max(extent, Math.abs(after.angle)),
    })
    extent = Math.abs(after.angle)
  }
  return crossings
}

/** One period the run has shown: two passes the same way, and their interval. */
export interface Period {
  seconds: number
  /** The pass the period starts at, and the one it ends at. */
  from: Crossing
  to: Crossing
  /** The swing the period was measured at, in radians. */
  amplitude: number
}

/**
 * The periods consecutive passes the same way give, oldest first. Two passes the
 * same way are one full swing; two adjacent passes are only half of one, which is
 * why they are paired two apart.
 */
export function periodsOf(crossings: ReadonlyArray<Crossing>): Array<Period> {
  const periods: Array<Period> = []
  for (let index = 2; index < crossings.length; index++) {
    const from = crossings[index - 2]!
    const to = crossings[index]!
    if (from.direction !== to.direction) continue
    periods.push({
      seconds: to.time - from.time,
      from,
      to,
      amplitude: Math.max(from.amplitude, to.amplitude),
    })
  }
  return periods
}

/** The newest period the run has shown, or nothing before one swing has ended. */
export function measuredPeriod(
  crossings: ReadonlyArray<Crossing>,
): Period | undefined {
  return periodsOf(crossings).at(-1)
}

/**
 * The measured period, as an instrument over the bob: a reading per completed
 * swing, resting on the pass that completed it, with that moment's state as its
 * evidence. A run that has not completed a swing yet reads nothing — not zero.
 */
export function periodInstrument(given: {
  bob: ObjectRef
  pivot: Point
  hertz: number
}): MeasurementInstrument<number> {
  return instrument<number>({
    id: 'period',
    name: 'Period, measured',
    unit: 's',
    key: 'period',
    subject: given.bob,
    'x-instrument': { gate: gateName(given.bob.id) },
    series: ({ observations, subject }) => {
      const crossings = crossingsOf({
        observations,
        bob: subject,
        pivot: given.pivot,
        hertz: given.hertz,
      })
      return periodsOf(crossings).map((period) => {
        const sample = observations.find(
          (one) => one.at.index === period.to.at.index,
        )
        const held = sample?.state.objects.find((one) => one.id === subject.id)
        return {
          value: period.seconds,
          at: period.to.at,
          state: canonicalJson(held?.state ?? {}),
        }
      })
    },
  })
}

/**
 * The period the small-angle formula predicts for a rod, as an instrument over
 * the rod: it reads the rod's LENGTH at each moment, so the prediction moves
 * when the construction does, and its assumption travels with every reading.
 */
export function predictedPeriodInstrument(
  rod: ObjectRef,
): MeasurementInstrument<number> {
  return instrument<number>({
    id: 'period-prediction',
    name: 'Period, predicted',
    unit: 's',
    key: 'period',
    subject: rod,
    assumes: SMALL_ANGLE_ASSUMPTION,
    'x-instrument': { formula: '2π√(L/g)' },
    read: ({ state }) => periodOf((state as RodState).length),
  })
}

/** How far the bob is from straight down, in radians: the swing's own size. */
export function swingInstrument(given: {
  bob: ObjectRef
  pivot: Point
}): MeasurementInstrument<number> {
  return instrument<number>({
    id: 'swing',
    name: 'Swing',
    unit: 'rad',
    subject: given.bob,
    read: ({ state }) => {
      const position = (state as BobState).position
      return Math.abs(angleOf(position, 1, given.pivot))
    },
  })
}

/** Whether the swing this run shows is inside what the formula assumes. */
export function isSmallSwing(amplitude: number): boolean {
  return Math.abs(amplitude) <= 0.09
}
