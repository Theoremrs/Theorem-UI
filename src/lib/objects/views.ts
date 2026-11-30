// SOURCING: Theorem's saved Data Views (rustyred-thg-mcp graphql/data.rs `dataViews`, `upsertDataView`: a tenant-scoped DataView node whose `query` is any object) through lib/theorem/graphql and @tanstack/react-query; a Notes view is that node with the library's scope, filter, sort and layout in its query, so a view saved here is the same record an agent or the SDK can read
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mutate } from '@/lib/theorem/client'
import { graphql } from '@/lib/theorem/graphql'

/** What a Library pane shows and how; the same shape is a saved view's query. */
export type LibraryQuery = {
  /** `all`, `class:<id>` or `collection:<id>`. */
  scope: string
  /** Classes to keep, when narrowed; empty keeps all. */
  classes: string[]
  search: string
  /** `property` sorts by `orderBy`; `manual` keeps `order`, set by dragging. */
  sort: 'updated' | 'created' | 'title' | 'property' | 'manual'
  /** `board` only where the class has one on (classes.ts boardField). */
  layout: 'gallery' | 'list' | 'board' | 'table' | 'calendar'
  /** NP-QUERY-01: the filter, as AND and OR groups. Absent means no filter. */
  filter?: FilterGroup
  /** NP-QUERY-02: rows grouped by one property. */
  groupBy?: GroupBy
  /** NP-QUERY-07: the property `sort: 'property'` orders by. */
  orderBy?: { field: string; direction: 'asc' | 'desc' }
  /** NP-QUERY-07: at most this many rows, after filter and sort. */
  limit?: number
  /** NP-QUERY-07: the properties shown, in order; absent means the class's own choice. */
  visible?: string[]
  /** NP-QUERY-09: column widths of the table, by property. */
  widths?: Record<string, number>
  /** NP-QUERY-09: object references in the order the person dragged them to. */
  order?: string[]
  /** NP-QUERY-09: the date property a calendar places rows on. */
  dateField?: string
  /** NP-TYPE-04: the classes this view is pinned to as a tab of their page. */
  pinnedTo?: string[]
  /** NP-QUERY-07: the first day of a week: 1 is Monday, 0 is Sunday. */
  weekStart?: 0 | 1
  /** NP-QUERY-04: where rows come from, as the contract names them; absent means the scope. */
  sources?: QuerySource[]
  /** NP-QUERY-08: computed columns, evaluated by Theorem. */
  formulas?: FormulaColumn[]
  /** NP-QUERY-08: footer figures, evaluated by Theorem. */
  summaries?: Summary[]
}

/** NP-QUERY-04: one source of a query: a class's records, or document blocks. */
export type QuerySource = { class: string } | { blocks: true }

/** NP-QUERY-08: `{ "formula": "pages / 30", "name": "weeks" }`. */
export type FormulaColumn = { name: string; formula: string }

export const SUMMARY_FUNCTIONS = [
  'sum',
  'avg',
  'min',
  'max',
  'count',
  'count_empty',
] as const
export type SummaryFn = (typeof SUMMARY_FUNCTIONS)[number]

/** NP-QUERY-08: a footer figure over one column. */
export type Summary = { column: string; fn: SummaryFn }

/** NP-QUERY-01: how a property is compared. */
export type FilterOperator =
  | 'is'
  | 'is_not'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'empty'
  | 'not_empty'
  | 'is_true'
  | 'is_false'
  /** NP-QUERY-05: evaluated by Theorem over the link projection and relations. */
  | 'links_to'
  | 'linked_from'
  | 'has_tag'

/**
 * One comparison. A date's `value` is a day (`2026-12-01`) or a relative
 * value that is resolved when the view runs: `today`, `-7d`, `+2w`,
 * `this-week` (see query.ts).
 */
export type FilterCondition = {
  kind: 'condition'
  field: string
  op: FilterOperator
  /** NP-QUERY-06: `{ $this: true }` is the object the query is embedded in. */
  value?: unknown
}

/** NP-QUERY-06: the value that names the embedding object. */
export const THIS_OBJECT = { $this: true } as const
export const isThisObject = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (value as Record<string, unknown>).$this === true

/** Operators only Theorem can evaluate: they need the link projection. */
export const THEOREM_OPERATORS: ReadonlySet<FilterOperator> = new Set([
  'links_to',
  'linked_from',
  'has_tag',
])

export type FilterGroup = {
  kind: 'group'
  op: 'and' | 'or'
  items: (FilterCondition | FilterGroup)[]
}

/** NP-QUERY-02: dates group by day, week or month; numbers by a width. */
export type GroupStep = 'day' | 'week' | 'month' | 'year' | number
export type GroupBy = {
  field: string
  step?: GroupStep
  /** Group keys in the order the person put them; others follow. */
  order?: string[]
}

export const defaultLibraryQuery = (scope: string): LibraryQuery => ({
  scope,
  classes: [],
  search: '',
  sort: 'updated',
  layout: 'gallery',
})

/** Where this browser keeps how each scope was last laid out and sorted. */
const shapeKey = (scope: string) => `theorem.notes.shape.${scope}`
const LAYOUTS = new Set(['gallery', 'list', 'board', 'table', 'calendar'])
const SORTS = new Set(['updated', 'created', 'title', 'property', 'manual'])

/**
 * A scope as this person last left it: its layout and sort come back after
 * a reload. Only a convenience for this browser; a saved view is the record.
 */
export function rememberedLibraryQuery(scope: string): LibraryQuery {
  const query = defaultLibraryQuery(scope)
  try {
    const kept = JSON.parse(localStorage.getItem(shapeKey(scope)) ?? '{}')
    if (LAYOUTS.has(kept?.layout)) query.layout = kept.layout
    if (SORTS.has(kept?.sort)) query.sort = kept.sort
  } catch {
    // Storage can be blocked or empty; the defaults stand.
  }
  return query
}

export function rememberLibraryShape(query: LibraryQuery) {
  try {
    localStorage.setItem(
      shapeKey(query.scope),
      JSON.stringify({ layout: query.layout, sort: query.sort }),
    )
  } catch {
    // Nothing to keep it in; the pane still works.
  }
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

// ------------------------------------------------------------------ spec

/** The `dataView` spec Theorem runs: the contract's own names. */
export type DataViewSpec = {
  sources?: QuerySource[]
  filter?: FilterGroup
  sort?: { field: string; direction: 'asc' | 'desc' }
  limit?: number
  /** Property keys, and `{ formula, name }` for a computed column. */
  columns?: (string | FormulaColumn)[]
  summaries?: Summary[]
}

/**
 * The spec of a library query, as Theorem's Data door reads it. `sources`
 * names where rows come from; a query that names none leaves it to the
 * `fallback` the caller knows (the class a library page is of).
 */
export function dataViewSpec(
  query: LibraryQuery,
  fallback?: QuerySource[],
): DataViewSpec {
  const sources = query.sources?.length ? query.sources : fallback
  const columns = [...(query.visible ?? []), ...(query.formulas ?? [])]
  return {
    ...(sources?.length ? { sources } : {}),
    ...(query.filter?.items.length ? { filter: query.filter } : {}),
    ...(query.sort === 'property' && query.orderBy
      ? { sort: query.orderBy }
      : {}),
    ...(query.limit ? { limit: query.limit } : {}),
    ...(columns.length ? { columns } : {}),
    ...(query.summaries?.length ? { summaries: query.summaries } : {}),
  }
}

const OPERATORS = new Set<string>([
  'is',
  'is_not',
  'contains',
  'not_contains',
  'starts_with',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'empty',
  'not_empty',
  'is_true',
  'is_false',
  'links_to',
  'linked_from',
  'has_tag',
])

/** A filter as an agent or another surface wrote it, in the library's tree. */
function readFilter(raw: unknown): FilterGroup | FilterCondition | undefined {
  if (!isObject(raw)) return undefined
  const items = raw.items ?? raw.and ?? raw.or
  if (Array.isArray(items)) {
    const op = raw.op === 'or' || 'or' in raw ? 'or' : 'and'
    return {
      kind: 'group',
      op,
      items: items.flatMap((item) => {
        const read = readFilter(item)
        return read ? [read] : []
      }),
    }
  }
  const field = text(raw.field) ?? text(raw.field_key)
  const op = text(raw.op) ?? text(raw.operator)
  if (!field || !op || !OPERATORS.has(op)) return undefined
  return {
    kind: 'condition',
    field,
    op: op as FilterOperator,
    ...(raw.value !== undefined ? { value: raw.value } : {}),
  }
}

export const SUMMARY_SET = new Set<string>(SUMMARY_FUNCTIONS)

/**
 * A saved dataView spec as a library query, so a view an agent wrote through
 * its class tools opens, reads and edits like one made here (NP-QUERY-11).
 * Undefined when the object is not a spec this reads.
 */
export function queryFromSpec(raw: unknown): LibraryQuery | undefined {
  if (!isObject(raw)) return undefined
  const sources = Array.isArray(raw.sources)
    ? raw.sources.flatMap((source): QuerySource[] =>
        isObject(source) && typeof source.class === 'string'
          ? [{ class: source.class }]
          : isObject(source) && source.blocks === true
            ? [{ blocks: true }]
            : [],
      )
    : []
  const filter = readFilter(raw.filter ?? raw.filters)
  if (!sources.length && !filter) return undefined
  const columns = Array.isArray(raw.columns) ? raw.columns : []
  const formulas = columns.flatMap((column): FormulaColumn[] =>
    isObject(column) && text(column.formula) && text(column.name)
      ? [{ name: column.name as string, formula: column.formula as string }]
      : [],
  )
  const visible = columns.filter((c): c is string => typeof c === 'string')
  const summaries = Array.isArray(raw.summaries)
    ? raw.summaries.flatMap((s): Summary[] =>
        isObject(s) && text(s.column) && SUMMARY_SET.has(String(s.fn))
          ? [{ column: s.column as string, fn: s.fn as SummaryFn }]
          : [],
      )
    : []
  const sort = isObject(raw.sort) ? raw.sort : undefined
  return {
    scope: 'all',
    classes: [],
    search: '',
    sort: sort ? 'property' : 'updated',
    layout: 'table',
    ...(sources.length ? { sources } : {}),
    ...(filter
      ? {
          filter:
            filter.kind === 'group'
              ? filter
              : { kind: 'group', op: 'and', items: [filter] },
        }
      : {}),
    ...(sort && text(sort.field)
      ? {
          orderBy: {
            field: sort.field as string,
            direction: sort.direction === 'desc' ? 'desc' : 'asc',
          },
        }
      : {}),
    ...(typeof raw.limit === 'number' ? { limit: raw.limit } : {}),
    ...(visible.length ? { visible } : {}),
    ...(formulas.length ? { formulas } : {}),
    ...(summaries.length ? { summaries } : {}),
  }
}

/** The key a Notes view keeps its query under, beside anything else a view holds. */
const NOTES_QUERY = 'theorem.notes.library'

export type SavedView = {
  id: string
  title: string
  description?: string
  query: LibraryQuery
  updatedAt?: number
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function decodeView(raw: unknown): SavedView | undefined {
  if (!isObject(raw)) return undefined
  const values = isObject(raw.fields)
    ? raw.fields
    : isObject(raw.properties)
      ? raw.properties
      : {}
  const kept = isObject(values.query) ? values.query[NOTES_QUERY] : undefined
  // A dataView an agent wrote through its class tools holds the contract's
  // spec and no Notes key; it opens as the same kind of view (NP-QUERY-11).
  const query = isObject(kept) ? kept : queryFromSpec(values.query)
  if (!isObject(query) || typeof query.scope !== 'string') return undefined
  const id =
    typeof values.view_id === 'string' ? values.view_id : String(raw.id)
  return {
    id,
    title: typeof values.title === 'string' ? values.title : id,
    description:
      typeof values.description === 'string' ? values.description : undefined,
    query: {
      ...defaultLibraryQuery(query.scope),
      ...(query as Partial<LibraryQuery>),
    },
    updatedAt:
      typeof values.updated_at_ms === 'number'
        ? values.updated_at_ms
        : undefined,
  }
}

const viewsKey = ['theorem', 'objects', 'views'] as const

/** The saved views Notes made; views other surfaces saved are left to them. */
export function useSavedViews() {
  return useQuery({
    queryKey: viewsKey,
    queryFn: async () => {
      const data = await graphql<{ dataViews: unknown }>(
        `
          query Views($limit: Int) {
            dataViews(limit: $limit)
          }
        `,
        { limit: 200 },
      )
      const records = isObject(data.dataViews) ? data.dataViews.records : []
      return (Array.isArray(records) ? records : [])
        .map(decodeView)
        .filter((view): view is SavedView => !!view)
    },
    staleTime: 30_000,
  })
}

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'view'

/** Save a view, or replace the one named by `id`. */
export function useSaveView() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      title,
      query,
      sources,
    }: {
      id?: string
      title: string
      query: LibraryQuery
      /** Where rows come from when the query names none (the class a page is of). */
      sources?: QuerySource[]
    }) =>
      mutate((headers) =>
        graphql(
          `
            mutation SaveView($id: String!, $query: JSON!, $title: String) {
              upsertDataView(id: $id, query: $query, title: $title)
            }
          `,
          {
            id: id ?? `notes-${slug(title)}-${Date.now().toString(36)}`,
            title,
            // The spec Theorem runs, beside the shape this app reads back.
            query: { ...dataViewSpec(query, sources), [NOTES_QUERY]: query },
          },
          headers,
        ),
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: viewsKey }),
  })
}

/**
 * Remove a saved view from every list. Theorem keeps it retired, so saving
 * under the same id brings it back.
 */
export function useRemoveView() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      mutate((headers) =>
        graphql(
          `
            mutation RemoveView($id: String!) {
              deleteDataView(id: $id)
            }
          `,
          { id },
          headers,
        ),
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: viewsKey }),
  })
}
