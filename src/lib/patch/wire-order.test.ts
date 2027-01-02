import { describe, expect, test } from 'bun:test'
import { compareWires, compareByBytes } from './wire-order'

const bytes = (a: string, b: string) =>
  Math.sign(Buffer.compare(Buffer.from(a), Buffer.from(b)))

describe('X7: wires are ordered as the engine orders them (order, then the id by bytes)', () => {
  const pairs = [
    ['w-10', 'w-2'],
    ['w-batch-1', 'w-1'],
    ['B', 'a'],
    ['wire-B', 'wire-a'],
    ['w_1', 'w-1'],
    ['w-1', 'w1'],
    ['Z-1', 'a-1'],
    // Past the BMP: UTF-16 order and UTF-8 order differ here.
    ['a\u{1F600}', 'a\uFFFF'],
    ['é', 'z'],
  ] as const
  test.each(pairs)('%s vs %s agrees with the engine byte comparison', (a, b) => {
    expect(Math.sign(compareByBytes(a, b))).toBe(bytes(a, b))
    expect(Math.sign(compareByBytes(b, a))).toBe(bytes(b, a))
  })

  test('the order field comes first, a missing one is 0, and equal orders fall back to the id', () => {
    const wires = [
      { id: 'w-b', order: 1 },
      { id: 'w-a' },
      { id: 'B', order: 0 },
      { id: 'a', order: 0 },
    ]
    expect([...wires].sort(compareWires).map((wire) => wire.id)).toEqual([
      'B',
      'a',
      'w-a',
      'w-b',
    ])
  })
})
