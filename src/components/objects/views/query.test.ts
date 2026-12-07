// SOURCING: bun:test over the pure view logic (query.ts) with plain object entries; no Theorem, no DOM
import { describe, expect, test } from 'bun:test'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'
import type { FilterGroup } from '@/lib/objects/views'
import {
  groupKeys,
  groupValue,
  matchesFilter,
  moveGroup,
  newObjectValues,
  orderGroups,
  reorder,
  resolveDate,
  sortEntries,
  withDay,
} from './query'
import type { ViewField } from './query'

const cls = { id: 'book', label: 'Book', plural: 'Books' } as ObjectClass
const entry = (
  ref: string,
  values: Record<string, unknown>,
  extra: Partial<ObjectEntry> = {},
): ObjectEntry => ({
  ref,
  cls,
  title: String(values.name ?? ref),
  record: { id: ref, values, relations: {} },
  origin: 'unknown',
  ...extra,
})
const fields: ViewField[] = [
  { key: 'title', label: 'Title', kind: 'text', virtual: true },
  { key: 'rating', label: 'Rating', kind: 'number' },
  {
    key: 'status',
    label: 'Status',
    kind: 'choice',
    options: ['Reading', 'Done'],
  },
  { key: 'due', label: 'Due', kind: 'date' },
  { key: 'tags', label: 'Tags', kind: 'multi' },
  { key: 'updated', label: 'Last updated', kind: 'date', virtual: true },
]
// A Sunday, so "this week" starts the Monday before.
const clock = { now: new Date(2026, 10, 29, 12) }

const group = (
  op: 'and' | 'or',
  ...items: FilterGroup['items']
): FilterGroup => ({ kind: 'group', op, items })
const is = (field: string, value: unknown, op: 'is' | 'gte' = 'is') =>
  ({ kind: 'condition', field, op, value }) as const

describe('NP-QUERY-01: the filter builder tree', () => {
  const books = [
    entry('a', { rating: 5, status: 'Reading' }),
    entry('b', { rating: 3, status: 'Reading' }),
    entry('c', { rating: 4, status: 'Done' }),
    entry('d', { rating: 4, status: 'Reading' }),
  ]
  const keep = (g: FilterGroup) =>
    books.filter((b) => matchesFilter(b, g, fields, clock)).map((b) => b.ref)

  test('rating >= 4 AND status is Reading keeps only those rows', () => {
    expect(
      keep(group('and', is('rating', 4, 'gte'), is('status', 'Reading'))),
    ).toEqual(['a', 'd'])
  })
  test('an OR group and nested groups', () => {
    expect(keep(group('or', is('rating', 3), is('status', 'Done')))).toEqual([
      'b',
      'c',
    ])
    expect(
      keep(
        group(
          'and',
          is('status', 'Reading'),
          group('or', is('rating', 5), is('rating', 3)),
        ),
      ),
    ).toEqual(['a', 'b'])
  })
  test('an empty filter keeps everything', () => {
    expect(keep(group('and'))).toHaveLength(4)
  })
  test('empty and multi-choice conditions', () => {
    const e = entry('x', { tags: ['q4', 'ml'] })
    const c = (op: 'contains' | 'empty', value?: string) =>
      matchesFilter(
        e,
        group('and', { kind: 'condition', field: 'tags', op, value }),
        fields,
        clock,
      )
    expect(c('contains', 'ML')).toBe(true)
    expect(c('empty')).toBe(false)
  })
})

describe('NP-QUERY-07: relative dates resolve at query time', () => {
  test('tokens', () => {
    expect(resolveDate('today', clock)).toEqual({
      start: '2026-11-29',
      end: '2026-11-29',
    })
    expect(resolveDate('-7d', clock)?.start).toBe('2026-11-22')
    expect(resolveDate('+2w', clock)?.start).toBe('2026-12-13')
    expect(resolveDate('this-week', clock)).toEqual({
      start: '2026-11-23',
      end: '2026-11-29',
    })
    expect(resolveDate('last-month', clock)).toEqual({
      start: '2026-10-01',
      end: '2026-10-31',
    })
    expect(resolveDate('2026-12-01', clock)?.start).toBe('2026-12-01')
    expect(resolveDate('this-week', { ...clock, weekStart: 0 })?.start).toBe(
      '2026-11-29',
    )
  })
  test('"edited in the last 7 days" changes membership as the clock moves', () => {
    const filter = group('and', {
      kind: 'condition',
      field: 'updated',
      op: 'gte',
      value: '-7d',
    })
    const day = (d: number) => new Date(2026, 10, d, 9)
    const e = entry('n', {}, { updatedAt: new Date(2026, 10, 20, 9).getTime() })
    const inView = (d: number) =>
      matchesFilter(e, filter, fields, { now: day(d) })
    expect(inView(22)).toBe(true)
    expect(inView(27)).toBe(true)
    // The filter stored is unchanged; only the clock moved.
    expect(inView(28)).toBe(false)
    expect(filter.items[0]).toMatchObject({ value: '-7d' })
  })
})

describe('NP-QUERY-02: grouping steps and order', () => {
  const key = (value: unknown, by: Parameters<typeof groupKeys>[1]) =>
    groupKeys(entry('m', { due: value }), by, fields[3], clock)[0]!
  test('dates group by day, week or month', () => {
    expect(key('2026-11-25', { field: 'due', step: 'day' })).toEqual({
      key: '2026-11-25',
      label: '2026-11-25',
    })
    expect(key('2026-11-25', { field: 'due', step: 'week' })).toEqual({
      key: '2026-11-23',
      label: 'This week',
    })
    expect(key('2026-11-02', { field: 'due', step: 'week' }).label).toBe(
      'Week of 2026-11-02',
    )
    expect(key('2026-10-15', { field: 'due', step: 'month' })).toEqual({
      key: '2026-10',
      label: 'October 2026',
    })
    expect(key(undefined, { field: 'due', step: 'month' }).label).toBe('No due')
  })
  test('numbers group by a width', () => {
    const k = groupKeys(
      entry('n', { rating: 17 }),
      { field: 'rating', step: 10 },
      fields[1],
      clock,
    )[0]
    expect(k).toEqual({ key: '10', label: '10 to 19' })
  })
  test('a multi-choice object sits in each of its groups', () => {
    const ks = groupKeys(
      entry('t', { tags: ['a', 'b'] }),
      { field: 'tags' },
      fields[4],
      clock,
    )
    expect(ks.map((g) => g.key)).toEqual(['a', 'b'])
  })
  test('groups reorder, the empty group stays last', () => {
    const gs = [
      { key: 'b', label: 'b' },
      { key: '', label: 'none' },
      { key: 'a', label: 'a' },
      { key: 'c', label: 'c' },
    ]
    const natural = orderGroups(gs, { field: 'status' }, fields[2]).map(
      (g) => g.key,
    )
    expect(natural).toEqual(['a', 'b', 'c', ''])
    const mine = moveGroup(natural.filter(Boolean), 'c', -1)
    expect(
      orderGroups(gs, { field: 'status', order: mine }, fields[2]).map(
        (g) => g.key,
      ),
    ).toEqual(['a', 'c', 'b', ''])
  })
  test('New inside "this week" gets a date in this week', () => {
    const by = { field: 'due', step: 'week' } as const
    const thisWeek = groupKeys(
      entry('m', { due: '2026-11-25' }),
      by,
      fields[3],
      clock,
    )[0]!.key
    expect(groupValue(by, fields[3], thisWeek, clock)).toBe('2026-11-29')
    // Another week starts on its first day.
    expect(groupValue(by, fields[3], '2026-11-02', clock)).toBe('2026-11-02')
    expect(
      groupValue({ field: 'due', step: 'month' }, fields[3], '2026-11', clock),
    ).toBe('2026-11-29')
    expect(newObjectValues({ groupBy: by }, fields, clock, thisWeek)).toEqual({
      due: '2026-11-29',
    })
  })
})

describe('NP-QUERY-10: new from a view', () => {
  test('takes the values the filter names', () => {
    const filter = group(
      'and',
      is('status', 'Reading'),
      is('rating', 4, 'gte'),
      is('due', 'today'),
    )
    expect(newObjectValues({ filter }, fields, clock)).toEqual({
      status: 'Reading',
      due: '2026-11-29',
    })
  })
  test('an OR group names no value', () => {
    expect(
      newObjectValues(
        { filter: group('or', is('status', 'Reading')) },
        fields,
        clock,
      ),
    ).toEqual({})
  })
})

describe('NP-QUERY-09: order and calendar helpers', () => {
  const rows = ['a', 'b', 'c', 'd'].map((r) =>
    entry(r, { rating: { a: 3, b: 1, c: 2, d: undefined }[r] }),
  )
  test('sort by property keeps empty last either way', () => {
    const q = (direction: 'asc' | 'desc') =>
      sortEntries(
        rows,
        { sort: 'property', orderBy: { field: 'rating', direction } },
        fields,
      ).map((e) => e.ref)
    expect(q('asc')).toEqual(['b', 'c', 'a', 'd'])
    expect(q('desc')).toEqual(['a', 'c', 'b', 'd'])
  })
  test('manual order puts dragged rows first and keeps new ones after', () => {
    const next = reorder(['a', 'b', 'c', 'd'], undefined, 'd', 'a')
    expect(next).toEqual(['d', 'a', 'b', 'c'])
    expect(
      sortEntries(rows, { sort: 'manual', order: next }, fields).map(
        (e) => e.ref,
      ),
    ).toEqual(next)
    const more = [...rows, entry('e', {})]
    expect(
      sortEntries(more, { sort: 'manual', order: next }, fields)
        .map((e) => e.ref)
        .at(-1),
    ).toBe('e')
  })
  test('a dragged date keeps its time of day', () => {
    expect(withDay('2026-11-20', '2026-11-25')).toBe('2026-11-25')
    expect(withDay('2026-11-20T09:30:00Z', '2026-11-25')).toBe(
      '2026-11-25T09:30:00Z',
    )
  })
})
