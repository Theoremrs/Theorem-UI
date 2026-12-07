// SOURCING: bun:test over the visible half of measurement (AC-07/TR-10, TR-20):
// an instrument exposes its subject, its sampling state, its readings and where
// each came from — a moment of a run, not a number a view made up — and the
// reading is a structured observation with an evidence binding the annotation
// layer reads.
import { describe, expect, test } from 'bun:test'
import { bindingProblems, evaluateClaim } from '@/lib/blocks/annotate'
import type { EvidenceBinding } from '@/lib/blocks/annotate'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import type { ObservationRef } from '@theorem/runtime'
import type { Sample } from '../adapters/contract'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'

import { instrument } from './measure'

const source = {
  kind: 'document' as const,
  documentId: 'feedback-measure',
  position: '1',
  contentDigest: 'sha256:measure',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
/** The one object the instrument watches. */
const OBJECT = { id: 'mass/a', definition: MASS }

function scene(): Construction {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({ id: 'mass/a', definition: MASS })
  return construction
}

/** A run the test made: moments of one mass, in its own domain. */
function run(positions: ReadonlyArray<{ x: number; y: number }>) {
  const samples: Array<Sample> = positions.map((position, index) => {
    const at: ObservationRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: 'run/measured',
      index: String(index),
      domain: 'physical-time',
      time: String(index * 3),
      stateDigest: `sha256:${String(index).padStart(64, '0')}`,
    }
    return {
      at,
      state: {
        objects: [{ id: 'mass/a', definition: MASS, state: { position } }],
      },
    }
  })
  return { observations: () => samples }
}

/** A distance from the origin, in metres — an instrument over the mass's state. */
const distance = () =>
  instrument<number>({
    id: 'distance',
    name: 'Distance',
    unit: 'm',
    subject: OBJECT,
    read: ({ state }) => {
      const position = (state as { position: { x: number; y: number } })
        .position
      return Math.hypot(position.x, position.y)
    },
  })

describe('an instrument shows its subject, its sampling and its provenance (TR-10/TR-20)', () => {
  test('it is idle until armed, and says how many readings a run supports', () => {
    const construction = scene()
    const idle = instrument<number>(
      {
        id: 'distance',
        name: 'Distance',
        unit: 'm',
        subject: OBJECT,
        read: ({ state }) =>
          Math.hypot(
            (state as { position: { x: number } }).position.x,
            (state as { position: { y: number } }).position.y,
          ),
      },
      { sampling: false },
    )
    const site = { run: run([{ x: 3, y: 4 }]), construction }
    expect(idle.look(site).sampling).toBe('idle')
    // Not armed: it does not report readings, though the run supports them.
    idle.arm()
    expect(idle.look(site).sampling).toBe('reading')
    expect(idle.look(site).readings).toBe(1)
    expect(idle.look(site).words).toBe('5 m')
  })

  test('armed with nothing to read yet, it is sampling and has no number', () => {
    const construction = scene()
    const site = { run: run([]), construction }
    const look = distance().look(site)
    expect(look.sampling).toBe('sampling')
    expect(look.readings).toBe(0)
    expect(look.latest).toBeUndefined()
    expect(look.words).toBeUndefined()
  })

  test('a reading names the moment it came from, and the state it read', () => {
    const construction = scene()
    const site = {
      run: run([
        { x: 3, y: 4 },
        { x: 0, y: 2 },
      ]),
      construction,
    }
    const latest = distance().latest(site)!
    expect(latest.value).toBe(2)
    expect(latest.at).toMatchObject({
      runId: 'run/measured',
      index: '1',
      time: '3',
      domain: 'physical-time',
    })
    expect(latest.construction).toBe(construction.revision)
    // The state the moment showed, as canonical JSON: the evidence itself.
    expect(JSON.parse(latest.state)).toEqual({ position: { x: 0, y: 2 } })
    expect(latest.subject).toEqual(OBJECT)
    expect(latest.instrument).toEqual({
      id: 'distance',
      name: 'Distance',
      unit: 'm',
    })
  })

  test('it is a structured observation for an agent: JSON, with its provenance', () => {
    const construction = scene()
    const site = { run: run([{ x: 3, y: 4 }]), construction }
    const latest = distance().latest(site)!
    expect(JSON.parse(JSON.stringify(latest))).toEqual(
      JSON.parse(JSON.stringify(latest)),
    )
    expect(JSON.parse(JSON.stringify(latest)).at.stateDigest).toStartWith(
      'sha256:',
    )
    expect(latest.evidence.subject).toEqual({
      kind: 'moment',
      observation: latest.at,
    })
  })

  test('the evidence binding is one the annotation layer accepts and reads', () => {
    const construction = scene()
    const site = {
      run: run([
        { x: 3, y: 4 },
        { x: 0, y: 5 },
      ]),
      construction,
    }
    const height = instrument<number>({
      id: 'height',
      name: 'Height',
      unit: 'm',
      subject: OBJECT,
      assumes: 'the mass is not moving',
      read: ({ state }) => (state as { position: { y: number } }).position.y,
    })
    const reading = height.latest(site)!
    const binding: EvidenceBinding = height.binding(reading)
    expect(bindingProblems(binding)).toEqual([])
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('current')
    expect(verdict.reading?.value).toBe(5)
    expect(verdict.anchor).toBe('moment:run/measured#1')
    // The assumption is said with the reading, not hidden in a legend.
    expect(reading.instrument.assumes).toBe('the mass is not moving')
  })

  test('a moment that yields nothing yields no reading, not zero', () => {
    const construction = scene()
    // Before the first crossing there is no period: the instrument skips it.
    const period = instrument<number>({
      id: 'period',
      name: 'Period',
      unit: 's',
      subject: OBJECT,
      read: ({ state }) =>
        (state as { crosses?: number }).crosses === undefined
          ? undefined
          : Number((state as { crosses?: number }).crosses),
    })
    const site = {
      run: run([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ]),
      construction,
    }
    expect(period.look(site).readings).toBe(0)
    expect(period.look(site).sampling).toBe('sampling')
  })

  test('an instrument put down keeps what it took and takes nothing more', () => {
    const construction = scene()
    const site = {
      run: run([
        { x: 3, y: 4 },
        { x: 0, y: 1 },
      ]),
      construction,
    }
    const held = distance()
    held.stop()
    expect(held.look(site).sampling).toBe('stopped')
    expect(held.look(site).readings).toBe(2)
    expect(held.look(site).latest?.value).toBe(1)
  })

  test('a declaration without a unit is refused: a number says what it is', () => {
    expect(() =>
      instrument({
        id: 'unmeasured',
        name: 'Unmeasured',
        unit: ' ',
        subject: OBJECT,
        read: () => 1,
      }),
    ).toThrow(/unit/)
  })
})
