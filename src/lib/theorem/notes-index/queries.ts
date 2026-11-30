// SOURCING: Theorem's GraphQL Data door through lib/theorem/graphql (`dataView(id, run: true)` for a saved query, `dataQuery` for one not yet saved, as the contract's "Queries over dataViews" names them) and @tanstack/react-query for the reads, kept live by the register's own cache events; the saved view is lib/objects/views' record. The contract's spec shape (sources, filter operators, `$this`, formula columns and summaries) is built and read here and evaluated by Theorem, never by the browser. Nothing upstream models Notes' query spec, so the spec and its reader are the app's own. NP-QUERY-03, 04, 05, 06, 08, 11
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { graphql } from '@/lib/theorem/graphql'
import { SUMMARY_SET, isThisObject } from '@/lib/objects/views'
import type {
  DataViewSpec,
  FilterCondition,
  FilterGroup,
  LibraryQuery,
  SummaryFn,
} from '@/lib/objects/views'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

// ---------------------------------------------------------------- result

/** One row Theorem returned. A block comes from the Files index, a record from the register. */
export type QueryRow = {
  /** Unique within the result. */
  key: string
  kind: 'record' | 'block' | 'document'
  /** The reference that opens it, when one exists. */
  ref: string
  title: string
  /** The class name, for a record. */
  className?: string
  /** Every id this row answers to, for matching it to a loaded object. */
  ids: string[]
  /** Property values by key, and computed columns by their name. */
  values: Record<string, unknown>
  /** A block's text and the headings above it. */
  text?: string
  headingPath?: string
  /** The note a block or document row belongs to. */
  documentId?: string
}

/** A figure Theorem computed over a column. */
export type SummaryValue = { column: string; fn: SummaryFn; value: unknown }

export type QueryResult = {
  rows: QueryRow[]
  summaries: SummaryValue[]
  /** Computed column names, in the order Theorem returned them. */
  formulas: string[]
}

function decodeRow(raw: unknown, at: number): QueryRow | undefined {
  if (!isObject(raw)) return undefined
  const fields = isObject(raw.fields)
    ? raw.fields
    : isObject(raw.properties)
      ? raw.properties
      : {}
  const computed = isObject(raw.computed) ? raw.computed : {}
  const values = { ...fields, ...computed }
  const kind =
    raw.kind === 'block' || fields.kind === 'block'
      ? 'block'
      : raw.kind === 'document'
        ? 'document'
        : 'record'
  const id = text(raw.id) ?? text(raw.record_id)
  const entry = text(raw.entry_id) ?? text(fields.entry_id)
  const block = text(raw.block_id) ?? text(fields.block_id)
  const blockText = text(raw.text) ?? text(fields.text)
  const className = text(raw.class) ?? text(raw.object_type) ?? text(raw.type)
  const ref =
    text(raw.ref) ??
    (kind === 'block'
      ? `${entry ?? ''}#^${block ?? ''}`
      : (id ?? entry ?? String(at)))
  const title =
    text(raw.title) ??
    text(fields.title) ??
    text(fields.name) ??
    (kind === 'block' ? (blockText ?? '').split('\n')[0] : undefined) ??
    ref
  return {
    key: `${ref}:${at}`,
    kind,
    ref,
    title: title ?? ref,
    ...(className && kind === 'record' ? { className } : {}),
    ids: [ref, ...(id ? [id] : []), ...(entry ? [entry] : [])],
    values,
    ...(blockText ? { text: blockText } : {}),
    ...((text(raw.heading_path) ?? text(fields.heading_path))
      ? { headingPath: text(raw.heading_path) ?? text(fields.heading_path) }
      : {}),
    ...(kind !== 'record' && entry ? { documentId: entry } : {}),
  }
}

/** What Theorem answered, read as rows, summaries and computed column names. */
export function decodeQueryResult(raw: unknown): QueryResult {
  const body = isObject(raw) ? raw : {}
  const records = Array.isArray(body.records) ? body.records : []
  const rows = records.flatMap((record, at) => {
    const row = decodeRow(record, at)
    return row ? [row] : []
  })
  const list = Array.isArray(body.summaries) ? body.summaries : []
  const summaries = list.flatMap((s): SummaryValue[] =>
    isObject(s) && text(s.column) && SUMMARY_SET.has(String(s.fn))
      ? [{ column: s.column as string, fn: s.fn as SummaryFn, value: s.value }]
      : [],
  )
  const formulas = Array.isArray(body.formulas)
    ? body.formulas.filter((n): n is string => typeof n === 'string')
    : Array.isArray(body.columns)
      ? body.columns.flatMap((c) =>
          isObject(c) && text(c.formula) && text(c.name)
            ? [c.name as string]
            : [],
        )
      : []
  return { rows, summaries, formulas }
}

// ------------------------------------------------------------------ runs

/** `host` is the object a query is embedded in, which `{ "$this": true }` names. */
export async function runSavedQuery(
  id: string,
  host?: string,
): Promise<QueryResult> {
  const data = await graphql<{ dataView: unknown }>(
    `
      query RunQuery($id: String!, $this: String) {
        dataView(id: $id, run: true, this: $this)
      }
    `,
    { id, this: host ?? null },
  )
  return decodeQueryResult(data.dataView)
}

/** A spec not yet saved, run as it stands: what a library page asks for. */
export async function runSpec(
  spec: DataViewSpec,
  host?: string,
): Promise<QueryResult> {
  const data = await graphql<{ dataQuery: unknown }>(
    `
      query RunSpec($input: JSON) {
        dataQuery(input: $input)
      }
    `,
    { input: { ...spec, ...(host ? { this: host } : {}) } },
  )
  return decodeQueryResult(data.dataQuery)
}

/** Whether a spec names the host object, which needs one to run against. */
export const namesHost = (query: Pick<LibraryQuery, 'filter'>): boolean => {
  const walk = (item: FilterCondition | FilterGroup): boolean =>
    item.kind === 'group' ? item.items.some(walk) : isThisObject(item.value)
  return !!query.filter && walk(query.filter)
}

const RECORDS_KEY = 'records'

/**
 * Re-reads a query when any record changes, so an embed shows a book gone
 * done without a reload: the register invalidates its rows on every write,
 * and the same event reaches the queries that ran over them.
 */
function useRecordWrites(key: readonly unknown[]) {
  const client = useQueryClient()
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'invalidate')
          return
        const at = event.query.queryKey
        if (at[0] === 'theorem' && at[1] === RECORDS_KEY)
          void client.invalidateQueries({ queryKey: key })
      }),
    // The key is rebuilt each render and equal in content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, JSON.stringify(key)],
  )
}

/** A saved query's rows, kept live. */
export function useSavedQueryRun(id: string | undefined, host?: string) {
  const key = ['theorem', 'queries', 'run', id ?? '', host ?? ''] as const
  useRecordWrites(key)
  return useQuery({
    queryKey: key,
    queryFn: () => runSavedQuery(id!, host),
    enabled: !!id,
    staleTime: 5_000,
  })
}

/** A spec's rows, kept live; nothing runs while `enabled` is false. */
export function useSpecRun(
  spec: DataViewSpec,
  { host, enabled }: { host?: string; enabled: boolean },
) {
  const key = ['theorem', 'queries', 'spec', JSON.stringify(spec), host ?? '']
  useRecordWrites(key)
  return useQuery({
    queryKey: key,
    queryFn: () => runSpec(spec, host),
    enabled,
    staleTime: 5_000,
  })
}
