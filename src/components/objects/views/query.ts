// SOURCING: none: the library's view logic as pure functions over lib/objects/views' saved shape (NP-QUERY-01, 02, 07, 09, 10 of the Notes port plan). Nothing upstream models a typed AND/OR filter over Theorem's mixed owners (documents and register records); the register's find_many takes only a flat AND of eq, contains and is_not_empty, so the tree is evaluated here over the rows an owner returned, and the register's own filters stay a search aid. Dates are plain calendar days as strings, so no time-zone or DST arithmetic is done on them.
import type { FieldSpec } from '@/components/records/contract'
import type {
  FilterCondition,
  FilterGroup,
  FilterOperator,
  GroupBy,
  GroupStep,
  LibraryQuery,
} from '@/lib/objects/views'
import { THEOREM_OPERATORS, isThisObject } from '@/lib/objects/views'
import type { ObjectClass } from '@/lib/objects/classes'
import type { ObjectEntry } from '@/lib/objects/library'

// ---------------------------------------------------------------- fields

/** How a property is compared, shown and grouped. */
export type FieldKind =
  | 'text'
  | 'number'
  | 'date'
  | 'boolean'
  | 'choice'
  | 'multi'
  | 'relation'
  /** NP-QUERY-05: the object's links, which only Theorem can read. */
  | 'link'
  /** NP-QUERY-05: the object's tags, nested tags included. */
  | 'tag'

export type ViewField = {
  key: string
  label: string
  kind: FieldKind
  options?: string[]
  /** A property no class declares: the title, the class, the times. */
  virtual?: boolean
  /** NP-QUERY-08: a computed column, whose values Theorem returns. */
  formula?: boolean
}

const KIND: Record<string, FieldKind> = {
  text: 'text',
  long_text: 'text',
  integer: 'number',
  number: 'number',
  boolean: 'boolean',
  timestamp: 'date',
  date: 'date',
  enum: 'choice',
  enum_many: 'multi',
  relation: 'relation',
}

export const viewField = (field: FieldSpec): ViewField => ({
  key: field.key,
  label: field.label,
  kind: KIND[field.field_type.kind] ?? 'text',
  ...(field.field_type.kind === 'enum' || field.field_type.kind === 'enum_many'
    ? { options: field.field_type.variants }
    : {}),
})

const VIRTUAL: ViewField[] = [
  { key: 'title', label: 'Title', kind: 'text', virtual: true },
  { key: 'updated', label: 'Last updated', kind: 'date', virtual: true },
  { key: 'created', label: 'Created', kind: 'date', virtual: true },
]

/** NP-QUERY-05: filters on what an object links to and is tagged with. */
const LINKS: ViewField[] = [
  { key: 'links', label: 'Links', kind: 'link', virtual: true },
  { key: 'tag', label: 'Tags', kind: 'tag', virtual: true },
]

/**
 * The properties a view can filter, group and sort by: the title and the
 * times of every object, the class's own declared fields when the view is of
 * one class, and the class itself when it is of several.
 */
export function viewFields(cls: ObjectClass | undefined): ViewField[] {
  const own =
    cls && !cls.native
      ? cls.type.fields
          .filter((f) => f.key !== cls.type.label_identifier_field)
          .filter((f) => !f.system)
          .map(viewField)
      : []
  return [
    VIRTUAL[0]!,
    ...(cls
      ? []
      : [
          { key: 'class', label: 'Type', kind: 'text' as const, virtual: true },
        ]),
    ...own,
    ...VIRTUAL.slice(1),
    ...LINKS,
  ]
}

/** The value of a property on an object, as stored. */
export function valueOf(entry: ObjectEntry, key: string): unknown {
  switch (key) {
    case 'title':
      return entry.title
    case 'class':
      return entry.cls.label
    case 'updated':
      return entry.updatedAt ?? entry.record?.values.updated_at
    case 'created':
      return entry.createdAt ?? entry.record?.values.created_at
    default:
      return entry.record?.values[key]
  }
}

export const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0)

// ----------------------------------------------------------------- dates

const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** A local calendar day, `YYYY-MM-DD`. */
export const dayOfDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

const parts = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return { y, m, d }
}
const utc = (day: string) => {
  const { y, m, d } = parts(day)
  return Date.UTC(y, m - 1, d)
}
const fromUtc = (ms: number) => {
  const date = new Date(ms)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export const addDays = (day: string, n: number) =>
  fromUtc(utc(day) + n * 86_400_000)

export function addMonths(day: string, n: number) {
  const { y, m, d } = parts(day)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate()
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`
}

/** The first day of the week holding `day`; `weekStart` 1 is Monday, 0 Sunday. */
export function startOfWeek(day: string, weekStart: 0 | 1 = 1) {
  const weekday = new Date(utc(day)).getUTCDay()
  return addDays(day, -((weekday - weekStart + 7) % 7))
}
const startOfMonth = (day: string) => `${day.slice(0, 7)}-01`
const startOfYear = (day: string) => `${day.slice(0, 4)}-01-01`
const endOfMonth = (day: string) => addDays(addMonths(startOfMonth(day), 1), -1)

/** A stored value as a calendar day, when it is a date or a time. */
export function dayOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return fromUtc(value)
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value))
    return value.slice(0, 10)
  return undefined
}

export type Clock = { now: Date; weekStart?: 0 | 1 }

const RELATIVE =
  /^(today|yesterday|tomorrow)$|^([+-])(\d+)([dwmy])$|^(this|last|next)-(week|month|year)$/

export const isRelativeDate = (value: unknown): value is string =>
  typeof value === 'string' && RELATIVE.test(value)

/**
 * A date value as the days it covers. A relative value is read against the
 * clock when the view runs, so what is stored stays `-7d`; a single day
 * covers itself, and `this-week` covers its seven days.
 */
export function resolveDate(
  value: unknown,
  clock: Clock,
): { start: string; end: string } | undefined {
  const today = dayOfDate(clock.now)
  if (typeof value !== 'string') {
    const day = dayOf(value)
    return day ? { start: day, end: day } : undefined
  }
  const match = RELATIVE.exec(value)
  if (!match) {
    const day = dayOf(value)
    return day ? { start: day, end: day } : undefined
  }
  const [, word, sign, amount, unit, which, span] = match
  const one = (day: string) => ({ start: day, end: day })
  if (word)
    return one(
      addDays(today, word === 'today' ? 0 : word === 'tomorrow' ? 1 : -1),
    )
  if (sign) {
    const n = Number(amount) * (sign === '-' ? -1 : 1)
    return one(
      unit === 'd'
        ? addDays(today, n)
        : unit === 'w'
          ? addDays(today, n * 7)
          : addMonths(today, unit === 'm' ? n : n * 12),
    )
  }
  const shift = which === 'this' ? 0 : which === 'last' ? -1 : 1
  if (span === 'week') {
    const start = addDays(startOfWeek(today, clock.weekStart ?? 1), shift * 7)
    return { start, end: addDays(start, 6) }
  }
  if (span === 'month') {
    const start = addMonths(startOfMonth(today), shift)
    return { start, end: endOfMonth(start) }
  }
  const start = addMonths(startOfYear(today), shift * 12)
  return { start, end: `${start.slice(0, 4)}-12-31` }
}

/** The relative values a picker offers, in the order it shows them. */
export const RELATIVE_CHOICES: { value: string; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: '-7d', label: '7 days ago' },
  { value: '-30d', label: '30 days ago' },
  { value: '+7d', label: 'In 7 days' },
  { value: 'this-week', label: 'This week' },
  { value: 'last-week', label: 'Last week' },
  { value: 'next-week', label: 'Next week' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-year', label: 'This year' },
]

// ---------------------------------------------------------------- filter

export const OPERATORS: Record<
  FieldKind,
  { op: FilterOperator; label: string; takesValue: boolean }[]
> = {
  text: [
    { op: 'contains', label: 'contains', takesValue: true },
    { op: 'not_contains', label: 'does not contain', takesValue: true },
    { op: 'is', label: 'is', takesValue: true },
    { op: 'is_not', label: 'is not', takesValue: true },
    { op: 'starts_with', label: 'starts with', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
  number: [
    { op: 'is', label: '=', takesValue: true },
    { op: 'is_not', label: '≠', takesValue: true },
    { op: 'gt', label: '>', takesValue: true },
    { op: 'gte', label: '≥', takesValue: true },
    { op: 'lt', label: '<', takesValue: true },
    { op: 'lte', label: '≤', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
  date: [
    { op: 'is', label: 'is', takesValue: true },
    { op: 'lt', label: 'is before', takesValue: true },
    { op: 'gt', label: 'is after', takesValue: true },
    { op: 'lte', label: 'is on or before', takesValue: true },
    { op: 'gte', label: 'is on or after', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
  boolean: [
    { op: 'is_true', label: 'is checked', takesValue: false },
    { op: 'is_false', label: 'is not checked', takesValue: false },
  ],
  choice: [
    { op: 'is', label: 'is', takesValue: true },
    { op: 'is_not', label: 'is not', takesValue: true },
    { op: 'in', label: 'is any of', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
  multi: [
    { op: 'contains', label: 'has', takesValue: true },
    { op: 'not_contains', label: 'does not have', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
  link: [
    { op: 'links_to', label: 'links to', takesValue: true },
    { op: 'linked_from', label: 'is linked from', takesValue: true },
  ],
  tag: [{ op: 'has_tag', label: 'has tag', takesValue: true }],
  relation: [
    { op: 'contains', label: 'includes', takesValue: true },
    { op: 'not_contains', label: 'does not include', takesValue: true },
    { op: 'empty', label: 'is empty', takesValue: false },
    { op: 'not_empty', label: 'is not empty', takesValue: false },
  ],
}

export const emptyGroup = (op: 'and' | 'or' = 'and'): FilterGroup => ({
  kind: 'group',
  op,
  items: [],
})

/** A new condition on `field`, its first operator and no value yet. */
export const newCondition = (field: ViewField): FilterCondition => ({
  kind: 'condition',
  field: field.key,
  op: OPERATORS[field.kind][0]!.op,
})

const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : isEmpty(value) ? [] : [value]
const lower = (value: unknown) => String(value ?? '').toLowerCase()

/** Whether one condition holds for an object. */
export function matchesCondition(
  entry: ObjectEntry,
  condition: FilterCondition,
  field: ViewField | undefined,
  clock: Clock,
): boolean {
  const stored = valueOf(entry, condition.field)
  const { op, value } = condition
  // The link projection and the host object are Theorem's: it returns the
  // objects that pass, and the library keeps only those (remote-view).
  if (THEOREM_OPERATORS.has(op) || isThisObject(value)) return true
  if (op === 'empty') return isEmpty(stored)
  if (op === 'not_empty') return !isEmpty(stored)
  if (op === 'is_true') return stored === true
  if (op === 'is_false') return stored !== true
  const kind = field?.kind ?? 'text'
  if (kind === 'date') {
    const day = dayOf(stored)
    const range = resolveDate(value, clock)
    if (!day || !range) return false
    if (op === 'is') return day >= range.start && day <= range.end
    if (op === 'lt') return day < range.start
    if (op === 'lte') return day <= range.end
    if (op === 'gt') return day > range.end
    if (op === 'gte') return day >= range.start
    return false
  }
  if (kind === 'number') {
    const n = typeof stored === 'number' ? stored : Number(stored)
    const m = Number(value)
    if (isEmpty(stored) || Number.isNaN(n) || Number.isNaN(m)) return false
    if (op === 'is') return n === m
    if (op === 'is_not') return n !== m
    if (op === 'gt') return n > m
    if (op === 'gte') return n >= m
    if (op === 'lt') return n < m
    if (op === 'lte') return n <= m
    return false
  }
  if (kind === 'multi' || kind === 'relation') {
    const has = asList(stored).some((item) => lower(item) === lower(value))
    return op === 'not_contains' ? !has : has
  }
  const text = lower(stored)
  const needle = lower(value)
  switch (op) {
    case 'is':
      return text === needle
    case 'is_not':
      return text !== needle
    case 'contains':
      return text.includes(needle)
    case 'not_contains':
      return !text.includes(needle)
    case 'starts_with':
      return text.startsWith(needle)
    case 'in':
      return asList(value).some((item) => lower(item) === text)
    default:
      return false
  }
}

/** An empty group keeps everything. */
export function matchesFilter(
  entry: ObjectEntry,
  group: FilterGroup | undefined,
  fields: readonly ViewField[],
  clock: Clock,
): boolean {
  if (!group?.items.length) return true
  const test = (item: FilterCondition | FilterGroup) =>
    item.kind === 'group'
      ? matchesFilter(entry, item, fields, clock)
      : matchesCondition(
          entry,
          item,
          fields.find((f) => f.key === item.field),
          clock,
        )
  return group.op === 'and' ? group.items.every(test) : group.items.some(test)
}

export const hasFilter = (group: FilterGroup | undefined): boolean =>
  !!group?.items.length

const needsRemote = (item: FilterCondition | FilterGroup): boolean =>
  item.kind === 'group'
    ? item.items.some(needsRemote)
    : THEOREM_OPERATORS.has(item.op) || isThisObject(item.value)

/**
 * Whether Theorem must run the view: a filter on links, tags or the host
 * object, a computed column or a footer figure (NP-QUERY-04..06, 08). The
 * browser never computes these.
 */
export const usesTheorem = (
  query: Pick<LibraryQuery, 'filter' | 'formulas' | 'summaries' | 'sources'>,
): boolean =>
  !!query.formulas?.length ||
  !!query.summaries?.length ||
  !!query.sources?.length ||
  (!!query.filter && needsRemote(query.filter))

// -------------------------------------------------------------- grouping

export type GroupKey = { key: string; label: string }
export const NO_VALUE = ''

/** The groups an object belongs to under `by`: one, or one per value of a multi-choice. */
export function groupKeys(
  entry: ObjectEntry,
  by: GroupBy,
  field: ViewField | undefined,
  clock: Clock,
): GroupKey[] {
  const stored = valueOf(entry, by.field)
  const none = [
    { key: NO_VALUE, label: `No ${field?.label.toLowerCase() ?? by.field}` },
  ]
  if (isEmpty(stored)) return none
  const kind = field?.kind ?? 'text'
  if (kind === 'date') {
    const day = dayOf(stored)
    if (!day) return none
    const step = typeof by.step === 'number' ? 'day' : (by.step ?? 'day')
    const today = dayOfDate(clock.now)
    const weekStart = clock.weekStart ?? 1
    if (step === 'day')
      return [
        {
          key: day,
          label:
            day === today
              ? 'Today'
              : day === addDays(today, -1)
                ? 'Yesterday'
                : day === addDays(today, 1)
                  ? 'Tomorrow'
                  : day,
        },
      ]
    if (step === 'week') {
      const start = startOfWeek(day, weekStart)
      return [
        {
          key: start,
          label:
            start === startOfWeek(today, weekStart)
              ? 'This week'
              : `Week of ${start}`,
        },
      ]
    }
    if (step === 'month') {
      const key = day.slice(0, 7)
      return [
        {
          key,
          label:
            key === today.slice(0, 7)
              ? 'This month'
              : `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`,
        },
      ]
    }
    const key = day.slice(0, 4)
    return [{ key, label: key === today.slice(0, 4) ? 'This year' : key }]
  }
  if (kind === 'number') {
    const n = Number(stored)
    if (Number.isNaN(n)) return none
    const width = typeof by.step === 'number' && by.step > 0 ? by.step : 0
    if (!width) return [{ key: String(n), label: String(n) }]
    const low = Math.floor(n / width) * width
    return [{ key: String(low), label: `${low} to ${low + width - 1}` }]
  }
  if (kind === 'boolean')
    return [
      {
        key: String(stored === true),
        label: stored === true ? 'Checked' : 'Not checked',
      },
    ]
  return asList(stored).map((item) => ({
    key: String(item),
    label: String(item),
  }))
}

/**
 * Group keys in the order shown: the person's own order first, then dates and
 * numbers ascending, other values alphabetically, and the empty group last.
 */
export function orderGroups<T extends GroupKey>(
  groups: readonly T[],
  by: GroupBy,
  field: ViewField | undefined,
): T[] {
  const mine = by.order ?? []
  const rank = (key: string) => {
    const at = mine.indexOf(key)
    return at < 0 ? Infinity : at
  }
  const natural = (a: string, b: string) =>
    field?.kind === 'number'
      ? Number(a) - Number(b)
      : a.localeCompare(b, undefined, { numeric: true })
  return [...groups].sort((a, b) => {
    if (rank(a.key) !== rank(b.key)) return rank(a.key) - rank(b.key)
    if (a.key === NO_VALUE || b.key === NO_VALUE)
      return a.key === NO_VALUE ? 1 : -1
    return natural(a.key, b.key)
  })
}

/** `order` with `key` moved one place; every key shown is named, so the order sticks. */
export function moveGroup(
  shown: readonly string[],
  key: string,
  direction: -1 | 1,
): string[] {
  const at = shown.indexOf(key)
  const to = at + direction
  if (at < 0 || to < 0 || to >= shown.length) return [...shown]
  const next = [...shown]
  next.splice(to, 0, next.splice(at, 1)[0]!)
  return next
}

/**
 * The value a new object takes when it is made inside a group, so it lands
 * there. A week or month that is the current one takes today; another takes
 * its first day.
 */
export function groupValue(
  by: GroupBy,
  field: ViewField | undefined,
  key: string,
  clock: Clock,
): unknown {
  if (key === NO_VALUE) return undefined
  const kind = field?.kind ?? 'text'
  if (kind === 'date') {
    const today = dayOfDate(clock.now)
    const step: GroupStep =
      typeof by.step === 'number' ? 'day' : (by.step ?? 'day')
    const first =
      step === 'day'
        ? key
        : step === 'month'
          ? `${key}-01`
          : step === 'year'
            ? `${key}-01-01`
            : key
    const last =
      step === 'week'
        ? addDays(first, 6)
        : step === 'month'
          ? endOfMonth(first)
          : step === 'year'
            ? `${key}-12-31`
            : first
    return today >= first && today <= last ? today : first
  }
  if (kind === 'number') return Number(key)
  if (kind === 'boolean') return key === 'true'
  if (kind === 'multi' || kind === 'relation') return [key]
  return key
}

// --------------------------------------------------------- new from view

/**
 * What a new object takes from a view's filter: the values its `is`
 * conditions name at the top of an AND group, so a book made in
 * "status is Reading" is Reading. An OR group names no one value, so it
 * gives none. A relative date resolves to its first day.
 */
export function valuesFromFilter(
  group: FilterGroup | undefined,
  fields: readonly ViewField[],
  clock: Clock,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!group || group.op !== 'and') return out
  for (const item of group.items) {
    if (item.kind === 'group') {
      Object.assign(out, valuesFromFilter(item, fields, clock))
      continue
    }
    const field = fields.find((f) => f.key === item.field)
    if (!field || field.virtual || isEmpty(item.value)) continue
    const names =
      item.op === 'is' ||
      (item.op === 'in' && asList(item.value).length === 1) ||
      ((field.kind === 'multi' || field.kind === 'relation') &&
        item.op === 'contains')
    if (item.op === 'is_true') out[field.key] = true
    else if (item.op === 'is_false') out[field.key] = false
    else if (names) {
      const raw = item.op === 'in' ? asList(item.value)[0] : item.value
      out[field.key] =
        field.kind === 'date'
          ? resolveDate(raw, clock)?.start
          : field.kind === 'number'
            ? Number(raw)
            : field.kind === 'multi' || field.kind === 'relation'
              ? [raw]
              : raw
    }
  }
  return out
}

/** The values a new object takes in a view: its filter's, then its group's. */
export function newObjectValues(
  query: Pick<LibraryQuery, 'filter' | 'groupBy' | 'weekStart'>,
  fields: readonly ViewField[],
  clock: Clock,
  groupKey?: string,
): Record<string, unknown> {
  const withStart = { ...clock, weekStart: clock.weekStart ?? query.weekStart }
  const values = valuesFromFilter(query.filter, fields, withStart)
  if (query.groupBy && groupKey !== undefined) {
    const field = fields.find((f) => f.key === query.groupBy!.field)
    const value = groupValue(query.groupBy, field, groupKey, withStart)
    if (value !== undefined && !field?.virtual)
      values[query.groupBy.field] = value
  }
  return values
}

// ------------------------------------------------------- sort and limit

const compareValues = (a: unknown, b: unknown, kind: FieldKind | undefined) => {
  if (isEmpty(a) || isEmpty(b)) return Number(isEmpty(a)) - Number(isEmpty(b))
  if (kind === 'number') return Number(a) - Number(b)
  if (kind === 'date') return (dayOf(a) ?? '').localeCompare(dayOf(b) ?? '')
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

/**
 * Objects in the order a view asks for: by a property, or as the person
 * dragged them (anything new keeps its place after the dragged ones). Other
 * sorts are the owners' and are left as they come.
 */
export function sortEntries(
  entries: ObjectEntry[],
  query: Pick<LibraryQuery, 'sort' | 'orderBy' | 'order'>,
  fields: readonly ViewField[],
): ObjectEntry[] {
  if (query.sort === 'manual') {
    const place = new Map((query.order ?? []).map((ref, at) => [ref, at]))
    return [...entries].sort(
      (a, b) => (place.get(a.ref) ?? Infinity) - (place.get(b.ref) ?? Infinity),
    )
  }
  if (query.sort === 'property' && query.orderBy) {
    const { field, direction } = query.orderBy
    const kind = fields.find((f) => f.key === field)?.kind
    const sign = direction === 'desc' ? -1 : 1
    return [...entries].sort((a, b) => {
      const a0 = valueOf(a, field)
      const b0 = valueOf(b, field)
      // Empty values stay last either way round.
      if (isEmpty(a0) || isEmpty(b0)) return compareValues(a0, b0, kind)
      return sign * compareValues(a0, b0, kind)
    })
  }
  return entries
}

/** Whether a view needs every page read before it can show its rows. */
export const needsEveryPage = (
  query: Pick<LibraryQuery, 'filter' | 'groupBy' | 'sort' | 'limit' | 'layout'>,
) =>
  hasFilter(query.filter) ||
  !!query.groupBy ||
  query.sort === 'property' ||
  query.sort === 'manual' ||
  !!query.limit ||
  query.layout === 'calendar'

/** `order` after `active` is dropped on `over`, naming every object shown. */
export function reorder(
  shown: readonly string[],
  order: readonly string[] | undefined,
  active: string,
  over: string,
): string[] {
  const place = new Map((order ?? []).map((ref, at) => [ref, at]))
  const base = [...shown].sort(
    (a, b) => (place.get(a) ?? Infinity) - (place.get(b) ?? Infinity),
  )
  const from = base.indexOf(active)
  const to = base.indexOf(over)
  if (from < 0 || to < 0 || from === to) return base
  base.splice(to, 0, base.splice(from, 1)[0]!)
  return base
}

// ------------------------------------------------------------- calendar

/** `value` with its day replaced, keeping a time of day it carried. */
export function withDay(value: unknown, day: string): string | number {
  if (
    typeof value === 'string' &&
    value.length > 10 &&
    /^\d{4}-\d{2}-\d{2}T/.test(value)
  )
    return `${day}${value.slice(10)}`
  if (typeof value === 'number') {
    const time = value % 86_400_000
    return utc(day) + (time < 0 ? time + 86_400_000 : time)
  }
  return day
}
