// SOURCING: lib/theorem/notes-index/queries (the spec Theorem runs and its result, kept live over @tanstack/react-query) beside the library's own scope read: a filter on links, tags or the host object, a computed column and a footer figure are Theorem's to evaluate (contract "Queries over dataViews", D18), so a library page that uses one asks Theorem which objects pass and what the figures are, and the browser only draws them. NP-QUERY-04, 05, 06, 08
import { useCallback, useMemo } from 'react'
import { usesTheorem } from '@/components/objects/views/query'
import type { ObjectEntry } from '@/lib/objects/library'
import { dataViewSpec } from '@/lib/objects/views'
import type { LibraryQuery, QuerySource } from '@/lib/objects/views'
import { useSpecRun } from '@/lib/theorem/notes-index/queries'
import type { QueryRow } from '@/lib/theorem/notes-index/queries'

const idsOf = (entry: ObjectEntry) => [
  entry.ref,
  ...(entry.record ? [entry.record.id] : []),
  ...(entry.documentId ? [entry.documentId] : []),
]

/**
 * What Theorem says of a library page that needs it: which objects pass the
 * filter, each one's computed columns, and the footer figures. A page that
 * needs nothing of Theorem runs nothing.
 */
export function useRemoteView(
  query: LibraryQuery,
  {
    fallback,
    host,
  }: {
    /** Where rows come from when the query names no source. */
    fallback?: QuerySource[]
    /** The object a page is embedded in, which `$this` names. */
    host?: string
  } = {},
) {
  const active = usesTheorem(query)
  const spec = useMemo(() => dataViewSpec(query, fallback), [query, fallback])
  const run = useSpecRun(spec, { host, enabled: active })
  const byId = useMemo(() => {
    const map = new Map<string, QueryRow>()
    for (const row of run.data?.rows ?? [])
      for (const id of row.ids) map.set(id, row)
    return map
  }, [run.data])
  const rowOf = useCallback(
    (entry: ObjectEntry) =>
      idsOf(entry)
        .map((id) => byId.get(id))
        .find((row) => !!row),
    [byId],
  )
  const hasAnswer = !!run.data
  const keeps = useCallback(
    (entry: ObjectEntry) => !active || !hasAnswer || !!rowOf(entry),
    [active, hasAnswer, rowOf],
  )
  const computed = useCallback(
    (entries: readonly ObjectEntry[]) =>
      new Map(
        entries.flatMap((entry) => {
          const row = rowOf(entry)
          return row ? [[entry.ref, row.values] as const] : []
        }),
      ),
    [rowOf],
  )
  return {
    active,
    /** True until Theorem has answered; the page waits rather than show every object. */
    pending: active && run.isPending,
    error: active ? run.error : null,
    /** Whether an object passes; every object does while nothing is asked. */
    keeps,
    /** The computed columns of the objects shown, by their reference. */
    computed,
    summaries: run.data?.summaries ?? [],
    formulas: query.formulas ?? [],
  }
}
