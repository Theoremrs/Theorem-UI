import { describe, expect, test } from 'bun:test'
import { parseEndingTable, selectEnding } from './ending'
import type { EndingTable } from './ending'
import { createRng } from './testing/prng'
import { EMPTY_VISITOR_WORK, RUN_STATUSES } from './work-projection'
import type { RunReading, VisitorWorkProjection } from './work-projection'

function table(raw: unknown): EndingTable {
  const parsed = parseEndingTable(raw)
  if (!parsed.ok) throw new Error(parsed.issues.join('\n'))
  return parsed.table
}

const TABLE = table({
  v: 1,
  default: 'visitor',
  rules: [
    { ending: 'cancelled', when: { anyRunStatus: ['cancelled', 'failed'] } },
    {
      ending: 'builder',
      when: { atLeast: { branches: 2, artifactChanges: 1 } },
    },
    { ending: 'explorer', when: { atLeast: { branches: 1 } } },
    {
      ending: 'inspector',
      when: { objectSelected: true, atMost: { branches: 0 } },
    },
  ],
})

const work = (
  overrides: Partial<VisitorWorkProjection> = {},
): VisitorWorkProjection => ({
  ...EMPTY_VISITOR_WORK,
  ...overrides,
})
const run = (status: RunReading['status'], seq = 1): RunReading => ({
  status,
  epoch: 0,
  seq,
})

describe('ending selection', () => {
  test('no work selects the default', () => {
    expect(selectEnding(EMPTY_VISITOR_WORK, TABLE)).toEqual({
      ending: 'visitor',
      rule: null,
    })
  })

  test('the first rule that holds wins, in authored order', () => {
    const both = work({
      branches: ['b-1', 'b-2'],
      artifact: { changes: 1, lastRevision: 'rev-1' },
    })
    expect(selectEnding(both, TABLE)).toEqual({ ending: 'builder', rule: 1 })
    const cancelled = { ...both, runs: { 'r-1': run('cancelled') } }
    expect(selectEnding(cancelled, TABLE)).toEqual({
      ending: 'cancelled',
      rule: 0,
    })
    expect(selectEnding(work({ branches: ['b-1'] }), TABLE)).toEqual({
      ending: 'explorer',
      rule: 2,
    })
  })

  test('every clause of a rule must hold', () => {
    expect(selectEnding(work({ selectedObject: 'o-1' }), TABLE)).toMatchObject({
      ending: 'inspector',
    })
    // Selected, but with a branch: the inspector rule's atMost fails and explorer came first anyway.
    expect(
      selectEnding(work({ selectedObject: 'o-1', branches: ['b-1'] }), TABLE),
    ).toMatchObject({
      ending: 'explorer',
    })
  })

  test('the same work and table always select the same ending, whatever the key order', () => {
    const forward = work({
      runs: { 'r-1': run('running'), 'r-2': run('failed', 2) },
      messages: {
        'm-1': { admitted: true, settled: true },
        'm-2': { admitted: true, settled: false },
      },
    })
    const backward = work({
      runs: { 'r-2': run('failed', 2), 'r-1': run('running') },
      messages: {
        'm-2': { admitted: true, settled: false },
        'm-1': { admitted: true, settled: true },
      },
    })
    const first = selectEnding(forward, TABLE)
    for (let i = 0; i < 5; i++)
      expect(selectEnding(forward, TABLE)).toEqual(first)
    expect(selectEnding(backward, TABLE)).toEqual(first)
  })

  test('selection is total: 500 random works and tables always give a declared ending', () => {
    const rng = createRng(42)
    for (let i = 0; i < 500; i++) {
      const rules = Array.from({ length: rng.int(0, 5) }, (_, r) => ({
        ending: `rule-${r}`,
        when: {
          ...(rng.chance(0.5)
            ? { atLeast: { branches: rng.int(0, 3), settled: rng.int(0, 2) } }
            : {}),
          ...(rng.chance(0.3) ? { atMost: { runs: rng.int(0, 2) } } : {}),
          ...(rng.chance(0.3)
            ? { anyRunStatus: [rng.pick(RUN_STATUSES)] }
            : {}),
          ...(rng.chance(0.3) ? { objectSelected: rng.chance(0.5) } : {}),
        },
      }))
      const random = table({ v: 1, default: 'fallback', rules })
      const runs: Record<string, RunReading> = {}
      for (let r = 0; r < rng.int(0, 3); r++)
        runs[`r-${r}`] = run(rng.pick(RUN_STATUSES), r + 1)
      const visitor = work({
        branches: Array.from({ length: rng.int(0, 4) }, (_, b) => `b-${b}`),
        runs,
        selectedObject: rng.chance(0.5) ? 'o-1' : null,
      })
      const declared = new Set([
        'fallback',
        ...rules.map((rule) => rule.ending),
      ])
      const selected = selectEnding(visitor, random)
      expect(declared.has(selected.ending)).toBe(true)
      expect(selectEnding(visitor, random)).toEqual(selected)
    }
  })
})

describe('ending tables', () => {
  test.each([
    ['no default', { v: 1, rules: [] }],
    ['another version', { v: 2, default: 'a', rules: [] }],
    [
      'an unknown clause',
      {
        v: 1,
        default: 'a',
        rules: [{ ending: 'b', when: { prompt: 'happy?' } }],
      },
    ],
    [
      'an unknown run status',
      {
        v: 1,
        default: 'a',
        rules: [{ ending: 'b', when: { anyRunStatus: ['done'] } }],
      },
    ],
    [
      'a negative count',
      {
        v: 1,
        default: 'a',
        rules: [{ ending: 'b', when: { atLeast: { branches: -1 } } }],
      },
    ],
  ])('a table with %s is refused', (_label, raw) => {
    expect(parseEndingTable(raw).ok).toBe(false)
  })
})
