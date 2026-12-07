import { expect, test } from 'bun:test'
import { aggregatePoints, inspectPointBin, shadeField } from './point-aggregate'
import type { PointTable } from './point-aggregate'

const table: PointTable = {
  kind: 'table',
  sourceId: 'fixture',
  revision: '1',
  frame: 'plane',
  axisUnits: 'm',
  valueUnits: 'K',
  origin: 'simulated',
  chunks: [
    {
      x: [0, 1, 2, 1, -1, NaN],
      y: [0, 0, 2, 0, 0, 1],
      value: [4, -3, 6, 1, 12, 3],
    },
  ],
}
const options = {
  width: 2,
  height: 2,
  bounds: [0, 0, 2, 2] as const,
  frame: 'plane',
  axisUnits: 'm',
  reduction: 'mean' as const,
}

test('EPG-A04 lower edge, interior boundary and closed maximum, signed mean and empty cell', () => {
  const field = aggregatePoints(table, options, 'bin')
  expect([...field.counts]).toEqual([1, 2, 0, 1])
  expect([...field.sums]).toEqual([4, -2, 0, 6])
  expect([...field.values]).toEqual([4, -1, NaN, 6])
  const selection = inspectPointBin(field, 1, 0, 1)
  expect(selection.count).toBe(2)
  expect(selection.rows).toEqual([{ row: 1, x: 1, y: 0, value: -3 }])
  expect(selection.truncated).toBe(true)
  expect(
    shadeField(field, { domain: [-1, 6], transfer: 'linear' }).rgba[11],
  ).toBe(0)
})
test('EPG-A05 independent bin enumeration, chunking, order and conservation', () => {
  for (let seed = 1; seed <= 19; seed++) {
    const x = Array.from(
      { length: 199 },
      (_, i) => ((i * 73 + seed * 13) % 251) / 100 - 0.2,
    )
    const y = x.map((_, i) => x[(i * 101) % x.length]!)
    const value = x.map((_, i) => (i % 23) - 11)
    const counts = [],
      sums = []
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 2; i++) {
        const inside = x.map(
          (a, k) =>
            a >= i &&
            (i === 1 ? a <= 2 : a < 1) &&
            y[k]! >= j &&
            (j === 1 ? y[k]! <= 2 : y[k]! < 1),
        )
        counts.push(inside.filter(Boolean).length)
        sums.push(value.reduce((n, v, k) => n + (inside[k] ? v : 0), 0))
      }
    const chunks = [
      { x: x.slice(0, 49), y: y.slice(0, 49), value: value.slice(0, 49) },
      { x: x.slice(49), y: y.slice(49), value: value.slice(49) },
    ]
    for (const partition of [[{ x, y, value }], chunks, chunks.toReversed()]) {
      const field = aggregatePoints(
        { ...table, chunks: partition },
        options,
        'bin',
      )
      expect([...field.counts]).toEqual(counts)
      expect([...field.sums]).toEqual(sums)
      expect(field.ledger.accepted).toBe(counts.reduce((a, b) => a + b, 0))
    }
  }
})
test('EPG-A06 budgets, dimensional and unit mismatches, cancellation and category cardinality refuse', () => {
  for (const patch of [
    { width: 1.5 },
    { height: 0 },
    { width: 2 ** 24 },
    { axisUnits: 'ft' },
    { frame: 'other' },
    { bounds: [1, 0, 1, 1] },
  ]) {
    expect(() =>
      aggregatePoints(table, { ...options, ...patch } as typeof options, 'bin'),
    ).toThrow()
  }
  expect(() =>
    aggregatePoints(
      { ...table, chunks: [{ x: [0, 1], y: [0], value: [1, 2] }] },
      options,
      'bin',
    ),
  ).toThrow()
  expect(() =>
    aggregatePoints(table, options, 'bin', AbortSignal.abort()),
  ).toThrow()
  expect(() =>
    aggregatePoints(
      {
        ...table,
        chunks: [{ x: [0, 0], y: [0, 0], value: [1, 1], category: ['a', 'b'] }],
      },
      { ...options, categories: ['a'] },
      'bin',
    ),
  ).toThrow()
})
