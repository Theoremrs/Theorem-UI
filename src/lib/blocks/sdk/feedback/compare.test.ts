// SOURCING: bun:test over comparing two outcomes (TR-07/TR-10): each number keeps
// the construction revision and the run it came from, so a change of
// construction and a change of input cannot be mistaken for each other; holding
// one side while the other is tried again keeps what was kept.
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import type { ObservationRef } from '@theorem/runtime'
import type { Measurement } from './measure'
import { MEASUREMENT_SCHEMA } from './measure'
import { comparison } from './compare'

const MASS = { id: 'theorem.example/mass', version: '1' }

/** One reading, as an instrument would make it. */
function reading(given: {
  value: number
  runId: string
  index: string
  revision: string
  unit?: string
  id?: string
}): Measurement<number> {
  const at: ObservationRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: given.runId,
    index: given.index,
    domain: 'physical-time',
    time: given.index,
    stateDigest: `sha256:${given.index.padStart(64, '0')}`,
  }
  return {
    schema: MEASUREMENT_SCHEMA,
    instrument: {
      id: given.id ?? 'period',
      name: 'Period',
      unit: given.unit ?? 's',
      assumes: 'small angle',
    },
    subject: { id: 'mass/a', definition: MASS },
    value: given.value,
    at,
    construction: given.revision,
    state: JSON.stringify({ position: { x: 0, y: 0 } }),
    evidence: {
      subject: { kind: 'moment', observation: at },
      evidence: { observation: at, state: '{"position":{"x":0,"y":0}}' },
    },
  }
}

describe('a comparison keeps which construction and run each outcome belongs to (TR-07)', () => {
  test('each side names its construction revision and the runs it read', () => {
    const held = comparison<number>()
    const left = held.hold('left', [
      reading({
        value: 2.67,
        runId: 'run/pendulum/1',
        index: '3',
        revision: '4',
      }),
      reading({
        value: 2.67,
        runId: 'run/pendulum/1',
        index: '5',
        revision: '4',
      }),
    ])
    expect(left.construction.revision).toBe('4')
    expect(left.runs).toEqual([{ id: 'run/pendulum/1', moments: 2 }])
    expect(Object.keys(held.look().sides)).toEqual(['left'])
  })

  test('the difference says which is longer, by how much, and where each came from', () => {
    const held = comparison<number>()
    held.hold('left', [
      reading({
        value: 2.54,
        runId: 'run/pendulum/2',
        index: '1',
        revision: '4',
      }),
    ])
    held.hold('right', [
      reading({
        value: 2.67,
        runId: 'run/pendulum/7',
        index: '2',
        revision: '5',
      }),
    ])
    const [difference] = held.differences()
    expect(difference!.same).toBe(false)
    expect(difference!.delta).toBeCloseTo(0.13, 6)
    expect(difference!.words).toContain('5.12%')
    // Which construction, and which run: both said, for both sides.
    expect(difference!.words).toContain('revision 4')
    expect(difference!.words).toContain('revision 5')
    expect(difference!.words).toContain('run/pendulum/2')
    expect(difference!.words).toContain('run/pendulum/7')
    expect(difference!.left?.at.runId).toBe('run/pendulum/2')
    expect(difference!.right?.at.runId).toBe('run/pendulum/7')
  })

  test('two instruments are compared one at a time, each with its own unit', () => {
    const held = comparison<number>()
    held.hold('left', [
      reading({ value: 2.54, runId: 'run/1', index: '1', revision: '1' }),
      reading({
        value: 0.15,
        runId: 'run/1',
        index: '1',
        revision: '1',
        id: 'amplitude',
        unit: 'rad',
      }),
    ])
    held.hold('right', [
      reading({ value: 2.54, runId: 'run/2', index: '1', revision: '1' }),
      reading({
        value: 0.9,
        runId: 'run/2',
        index: '1',
        revision: '1',
        id: 'amplitude',
        unit: 'rad',
      }),
    ])
    const differences = held.differences()
    expect(differences.map((one) => one.instrument.id)).toEqual([
      'amplitude',
      'period',
    ])
    const period = differences.find((one) => one.instrument.id === 'period')!
    expect(period.same).toBe(true)
    expect(period.words).toContain('the same')
    const amplitude = differences.find(
      (one) => one.instrument.id === 'amplitude',
    )!
    expect(amplitude.instrument.unit).toBe('rad')
    expect(amplitude.delta).toBeCloseTo(0.75, 6)
  })

  test('one outcome is kept while the other is tried again', () => {
    const held = comparison<number>()
    held.hold('left', [
      reading({ value: 2.67, runId: 'run/1', index: '1', revision: '1' }),
    ])
    held.hold('right', [
      reading({ value: 2.54, runId: 'run/2', index: '1', revision: '1' }),
    ])
    expect(held.keep('left')?.side).toBe('left')
    // The other side is replaced by a third run, and the kept one is untouched.
    held.hold('right', [
      reading({ value: 2.6, runId: 'run/3', index: '1', revision: '2' }),
    ])
    const look = held.look()
    expect(look.kept).toBe('left')
    expect(look.sides.left?.runs[0]?.id).toBe('run/1')
    expect(look.sides.right?.runs[0]?.id).toBe('run/3')
    // A kept side is the baseline: dropping it is refused, the other drops.
    expect(held.release('left')).toBe(false)
    expect(held.release('right')).toBe(true)
    expect(held.sides().left?.runs[0]?.id).toBe('run/1')
    expect(held.sides().right).toBeUndefined()
  })

  test('a side with no reading is not a comparison', () => {
    expect(() => comparison<number>().hold('left', [])).toThrow(/no reading/)
  })
})
