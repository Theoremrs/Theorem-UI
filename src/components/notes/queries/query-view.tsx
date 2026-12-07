// SOURCING: lib/theorem/notes-index/queries (the saved query Theorem runs, kept live over @tanstack/react-query) and ui/table for the rows, beside the library's saved views (lib/objects/views); the rows, computed columns and footer figures are Theorem's answer drawn as it came (contract "Queries over dataViews": Theorem evaluates the spec, never the UI). NP-QUERY-03, 04, 06, 08
import { useOpenObject } from '@/components/objects/object-actions'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useSavedViews } from '@/lib/objects/views'
import type { SummaryFn } from '@/lib/objects/views'
import { useSavedQueryRun } from '@/lib/theorem/notes-index/queries'
import type { QueryRow } from '@/lib/theorem/notes-index/queries'

const FN_LABEL: Record<SummaryFn, string> = {
  sum: 'Sum',
  avg: 'Average',
  min: 'Min',
  max: 'Max',
  count: 'Count',
  count_empty: 'Count empty',
}

const show = (value: unknown) =>
  value === null || value === undefined || value === ''
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value)

/**
 * A saved query's rows: records and blocks together, with the computed
 * columns and the footer Theorem returned. `host` is the object the query is
 * embedded in, which `{ "$this": true }` in its filter names.
 */
export function QueryView({
  id,
  host,
  title,
}: {
  id: string
  host?: string
  title?: string
}) {
  const views = useSavedViews()
  const view = views.data?.find((v) => v.id === id)
  const run = useSavedQueryRun(id, host)
  const open = useOpenObject()
  const rows = run.data?.rows ?? []
  const summaries = run.data?.summaries ?? []
  // The view names what it shows; a column Theorem computed is shown too.
  const named = [
    ...(view?.query.visible ?? []),
    ...(view?.query.formulas?.map((f) => f.name) ?? []),
  ]
  const columns = named.length
    ? named
    : [...new Set(rows.flatMap((r) => Object.keys(r.values)))]
  const label = title ?? view?.title ?? id

  const openRow = (row: QueryRow) =>
    void open(
      { ref: row.documentId ?? row.ref, documentId: row.documentId },
      false,
    )

  return (
    <section
      aria-label={label}
      data-query-view={id}
      className="flex min-w-0 flex-col gap-2 py-1"
    >
      <header className="flex items-center gap-2">
        <span className="min-w-0 truncate text-[15px] font-semibold">
          {label}
        </span>
        <span className="text-xs text-ink-faint tabular-nums">
          {rows.length}
        </span>
      </header>
      {run.error ? (
        <p role="alert" className="text-sm text-error-ink">
          {run.error instanceof Error ? run.error.message : 'The query failed.'}
        </p>
      ) : run.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading…
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              {columns.map((c) => (
                <TableHead key={c}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} data-row-kind={row.kind}>
                <TableCell className="max-w-96">
                  <button
                    type="button"
                    onClick={() => openRow(row)}
                    className="flex min-w-0 items-center gap-1.5 rounded-sm text-start outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span className="min-w-0 truncate">{row.title}</span>
                    {row.className && (
                      <span className="shrink-0 text-xs text-ink-faint">
                        {row.className}
                      </span>
                    )}
                  </button>
                  {row.kind === 'block' && row.headingPath && (
                    <span className="block truncate text-xs text-ink-faint">
                      {row.headingPath}
                    </span>
                  )}
                </TableCell>
                {columns.map((c) => (
                  <TableCell key={c} data-column={c}>
                    {show(row.values[c])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          {summaries.length > 0 && (
            <TableFooter>
              <TableRow>
                <TableCell />
                {columns.map((c) => (
                  <TableCell key={c} data-summary={c}>
                    {summaries
                      .filter((s) => s.column === c)
                      .map((s) => `${FN_LABEL[s.fn]} ${show(s.value)}`)
                      .join(' · ')}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          )}
        </Table>
      )}
    </section>
  )
}
