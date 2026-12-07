// SOURCING: bun:test over TR-15's port contract as the scene declares it: a
// connection validates direction, value-or-event, type, unit, coordinate frame,
// clock and sampling by identity — never an inferred alias — and each
// authoritative quantity has exactly one writer.
import { describe, expect, test } from 'bun:test'
import { MASS_DEFINITION } from './mass'
import { connectionVerdict, writerConflicts } from './port'
import type { PortDescriptor } from './types'

const port = (
  given: Partial<PortDescriptor> & { id: string },
): PortDescriptor => ({
  shapeId: 'theorem.vec2@1',
  scalar: {
    valueType: 'number',
    unit: 'm',
    clock: 'settlement',
    rate: { kind: 'event-driven' },
  },
  direction: 'out',
  carries: 'value',
  frame: 'workspace',
  sampling: 'hold',
  writer: { kind: 'owner' },
  ...given,
})

const into: Partial<PortDescriptor> = {
  direction: 'in',
  writer: { kind: 'connection' },
}

describe('a connection validates what two ports declare (TR-15)', () => {
  test('a matching pair is allowed, and names no conversion', () => {
    expect(
      connectionVerdict(port({ id: 'a' }), port({ id: 'b', ...into })),
    ).toEqual({ ok: true })
  })

  test('a unit another unit is not converted silently, and both are named', () => {
    const verdict = connectionVerdict(
      port({ id: 'position' }),
      port({
        id: 'target',
        ...into,
        scalar: {
          valueType: 'number',
          unit: 'px',
          clock: 'settlement',
          rate: { kind: 'event-driven' },
        },
      }),
    )
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.refusals[0]).toMatchObject({ code: 'unit-mismatch' })
    expect(verdict.refusals[0]!.message).toContain('m')
    expect(verdict.refusals[0]!.message).toContain('px')
  })

  test('an event into a held value, another frame, another clock and another type are each refused', () => {
    const out = port({ id: 'out' })
    const codes = (to: PortDescriptor) => {
      const verdict = connectionVerdict(out, to)
      return verdict.ok ? [] : verdict.refusals.map((refusal) => refusal.code)
    }
    expect(codes(port({ id: 'in', ...into, carries: 'event' }))).toEqual([
      'kind-mismatch',
    ])
    expect(codes(port({ id: 'in', ...into, frame: 'screen' }))).toEqual([
      'frame-mismatch',
    ])
    expect(
      codes(
        port({
          id: 'in',
          ...into,
          scalar: {
            valueType: 'number',
            unit: 'm',
            clock: 'physical-time',
            rate: { kind: 'periodic', periodNs: '16000000' },
          },
        }),
      ),
    ).toEqual(['clock-mismatch'])
    expect(
      codes(
        port({
          id: 'in',
          ...into,
          scalar: {
            valueType: 'integer',
            unit: 'm',
            clock: 'settlement',
            rate: { kind: 'event-driven' },
          },
        }),
      ),
    ).toEqual(['type-mismatch'])
  })

  test('two outputs do not feed each other, and a port is never its own source', () => {
    const verdict = connectionVerdict(port({ id: 'a' }), port({ id: 'b' }))
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.refusals.map((refusal) => refusal.code)).toEqual([
      'direction-mismatch',
    ])
  })

  test('one authoritative quantity has exactly one writer', () => {
    const mass = { id: 'theorem.example/mass', version: '1' }
    const a = { id: 'mass/a', definition: mass }
    const b = { id: 'mass/b', definition: mass }
    // The definition declares `target` as written by a connection.
    const target = MASS_DEFINITION.ports.find((held) => held.id === 'target')!
    expect(target.writer).toEqual({ kind: 'connection' })
    const conflicts = writerConflicts([
      { object: a, port: 'target' },
      { object: a, port: 'target' },
      { object: b, port: 'target' },
    ])
    expect(conflicts).toEqual([
      { address: { object: a, port: 'target' }, writers: 2 },
    ])
  })
})
