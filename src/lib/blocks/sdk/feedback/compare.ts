// SOURCING: `measure.ts`'s readings (each naming the moment, the run and the
// construction it came from) and nothing else. A comparison is two outcomes kept
// side by side, and what it adds is exactly two things: which construction and
// which run each number belongs to, and how far apart the numbers are in the
// instrument's own unit. It keeps no run of its own and takes no reading itself —
// a side is a set of measurements, so a comparison cannot disagree with the
// runs it compares.
//
// Keeping is deliberate: a person who keeps one outcome while trying another
// still has the kept side when the other is replaced (the model is the person's,
// and so is the baseline).
import type { Digest, IntegerText } from '@theorem/runtime'
import { refuse } from '../refusal'
import type { Measurement } from './measure'
import { format } from './measure'

/** The version every comparison of this layer is written in. */
export const COMPARISON_SCHEMA = 'theorem.artifact-sdk/comparison/1'

/** Which side of a comparison an outcome is on. */
export type SideName = 'left' | 'right'

/** One outcome, with the construction and the run it belongs to. */
export interface ComparedSide<TValue = number> {
  side: SideName
  /** The construction revision its scene was at when its readings were taken. */
  construction: { revision: IntegerText; digest?: Digest }
  /** The runs its readings came from, in the order they were read. */
  runs: ReadonlyArray<{ id: string; moments: number }>
  /** What it read, per instrument, newest last. */
  measurements: ReadonlyArray<Measurement<TValue>>
}

/** One instrument's two outcomes, and what can be said about them. */
export interface Difference<TValue = number> {
  instrument: {
    id: string
    name: string
    unit: string
    assumes?: string
    /** What the two readings are compared as, where they declare one. */
    key?: string
  }
  /** The name the two sides were paired under: the instrument's `key`, or its id. */
  comparable: string
  left?: Measurement<TValue>
  right?: Measurement<TValue>
  /** Whether both sides read the same value. */
  same: boolean
  /** Right minus left, when both sides read a number. */
  delta?: number
  /** The difference as a share of the left reading, when both are numbers and left is not zero. */
  share?: number
  /** The sentence a person reads: each side's number with the construction and run it belongs to. */
  words: string
}

/** What a comparison shows. */
export interface ComparisonLook<TValue = number> {
  sides: { left?: ComparedSide<TValue>; right?: ComparedSide<TValue> }
  /** The side a person kept as the baseline, while the other is tried again. */
  kept?: SideName
  differences: ReadonlyArray<Difference<TValue>>
  /** One sentence for the whole comparison, or nothing before both sides are held. */
  words?: string
  'x-compare'?: unknown
}

/**
 * Two outcomes kept side by side. Holding a side replaces that side and nothing
 * else: the other side — kept or not — is untouched, so trying a third run costs
 * nothing already read.
 */
export class Comparison<TValue = number> {
  private held: { left?: ComparedSide<TValue>; right?: ComparedSide<TValue> } =
    {}
  private keptSide: SideName | undefined

  constructor(private readonly given: { 'x-compare'?: unknown } = {}) {}

  /** Holds one side: its readings, and the scene they were read at. */
  hold(
    side: SideName,
    measurements: ReadonlyArray<Measurement<TValue>>,
    given: { digest?: Digest } = {},
  ): ComparedSide<TValue> {
    if (measurements.length === 0)
      throw refuse(
        'nothing-to-compare',
        `The ${side} side has no reading yet: a comparison is of two outcomes, and one of them is not there.`,
      )
    const held: ComparedSide<TValue> = {
      side,
      construction: {
        revision: measurements[0]!.construction,
        ...(given.digest && { digest: given.digest }),
      },
      runs: runsOf(measurements),
      measurements: structuredClone(measurements),
    }
    this.held = { ...this.held, [side]: held }
    return structuredClone(held)
  }

  /** The side a person holds as the baseline while the other is tried again. */
  keep(side: SideName): ComparedSide<TValue> | undefined {
    if (!this.held[side]) return undefined
    this.keptSide = side
    return structuredClone(this.held[side])
  }

  /** Drops a side. A kept side is the person's baseline: it is not dropped. */
  release(side: SideName): boolean {
    if (this.keptSide === side) return false
    const had = this.held[side] !== undefined
    this.held = { ...this.held, [side]: undefined }
    return had
  }

  sides(): { left?: ComparedSide<TValue>; right?: ComparedSide<TValue> } {
    return structuredClone(this.held)
  }

  /** Each instrument's two outcomes, oldest comparison first, by instrument id. */
  differences(): Array<Difference<TValue>> {
    const keys = new Set<string>()
    for (const side of [this.held.left, this.held.right])
      for (const measurement of side?.measurements ?? [])
        keys.add(comparable(measurement))
    return [...keys].sort().map((key) => this.differenceOf(key))
  }

  look(): ComparisonLook<TValue> {
    const differences = this.differences()
    return {
      sides: structuredClone(this.held),
      ...(this.keptSide && { kept: this.keptSide }),
      differences,
      ...(differences.length > 0 && {
        words: differences.map((difference) => difference.words).join(' '),
      }),
      ...(this.given['x-compare'] !== undefined && {
        'x-compare': this.given['x-compare'],
      }),
    }
  }

  /** One comparable quantity's two sides, with the newest reading of each. */
  private differenceOf(key: string): Difference<TValue> {
    const latest = (side: ComparedSide<TValue> | undefined) =>
      [...(side?.measurements ?? [])]
        .reverse()
        .find((measurement) => comparable(measurement) === key)
    const left = latest(this.held.left)
    const right = latest(this.held.right)
    const instrument = (left ?? right)!.instrument
    const numbers =
      typeof left?.value === 'number' && typeof right?.value === 'number'
    const delta = numbers
      ? (right.value as number) - (left.value as number)
      : undefined
    const share =
      delta !== undefined && (left!.value as number) !== 0
        ? delta / (left!.value as number)
        : undefined
    const same = left !== undefined && right !== undefined && delta === 0
    return {
      instrument,
      comparable: key,
      ...(left && { left }),
      ...(right && { right }),
      same,
      ...(delta !== undefined && { delta }),
      ...(share !== undefined && { share }),
      words: wordsOf(instrument, this.held, left, right, delta, share),
    }
  }
}

/** The runs a side's readings came from, in order, with how many moments each named. */
function runsOf<TValue>(
  measurements: ReadonlyArray<Measurement<TValue>>,
): Array<{ id: string; moments: number }> {
  const runs: Array<{ id: string; moments: number }> = []
  for (const measurement of measurements) {
    const held = runs.find((run) => run.id === measurement.at.runId)
    if (held) held.moments += 1
    else runs.push({ id: measurement.at.runId, moments: 1 })
  }
  return runs
}

const label = (side: SideName) => (side === 'left' ? 'first' : 'second')

/** The name two readings are comparable under: the instrument's key, or its id. */
const comparable = (measurement: Measurement<unknown>): string =>
  measurement.instrument.key ?? measurement.instrument.id

/**
 * One sentence per instrument, naming which construction and which run each
 * number belongs to — a change of construction and a change of input look
 * different here, which is the point of keeping both.
 */
function wordsOf<TValue>(
  instrument: Difference<TValue>['instrument'],
  sides: { left?: ComparedSide<TValue>; right?: ComparedSide<TValue> },
  left: Measurement<TValue> | undefined,
  right: Measurement<TValue> | undefined,
  delta: number | undefined,
  share: number | undefined,
): string {
  const unit = instrument.unit
  const said = (
    side: SideName,
    measurement: Measurement<TValue> | undefined,
  ) => {
    if (!measurement) return `the ${label(side)} has no reading`
    const held = sides[side]
    return `${format(measurement.value)} ${unit} (the ${label(side)} of ${held?.construction.revision === undefined ? 'unknown' : `revision ${held.construction.revision}`}, from ${measurement.at.runId} at ${measurement.at.index})`
  }
  if (!left || !right)
    return `${instrument.name}: ${said('left', left)}, and ${said('right', right)}.`
  if (delta === undefined)
    return `${instrument.name}: ${said('left', left)} against ${said('right', right)}.`
  const direction = delta === 0 ? 'the same' : delta > 0 ? 'longer' : 'shorter'
  const howMuch =
    share === undefined
      ? `${format(Math.abs(delta))} ${unit}`
      : `${format(Math.abs(delta))} ${unit}, ${format(Math.abs(share) * 100)}%`
  return delta === 0
    ? `${instrument.name}: ${said('right', right)}, the same as ${said('left', left)}.`
    : `${instrument.name}: the second is ${howMuch} ${direction} than the first — ${said('right', right)} against ${said('left', left)}.`
}

/** Opens a comparison: two outcomes, each with where it came from. */
export function comparison<TValue = number>(given?: {
  'x-compare'?: unknown
}): Comparison<TValue> {
  return new Comparison<TValue>(given)
}
