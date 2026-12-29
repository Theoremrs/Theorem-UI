import {
  lazy,
  Suspense,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import type { SearchRun, SearchScope } from '@/lib/theorem/rustyweb'
import {
  facetOptions,
  facets,
  filteredResults,
  replayRows,
} from './search-results'
import type { Facet, Filters, SearchResult } from './search-results'
import { replayIssue, scopeNames } from './search-text'
import { rememberSearch } from './search-bookmark'
import type { SearchBookmark } from './search-bookmark'
import type { ReactNode } from 'react'
import { rerankSearch } from '@/lib/theorem/rustyweb-replay'
import type { ReplayCommand, ReplayResult } from '@/lib/theorem/rustyweb-replay'
import { useReplayAction } from './use-replay-action'
import { SearchTeaching } from './search-teaching'
import { MissingSource, SearchAnswer, SourceReplay } from './search-replay-view'

const SearchCanvas = lazy(() => import('./search-canvas'))
const pageSize = 10
const facetNames = Object.keys(facets) as Facet[]
const linkStyle =
  'block w-full font-medium text-foreground max-sm:flex max-sm:min-h-11 max-sm:items-center underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring'

function SourceRow({
  row,
  bookmark,
  restore,
  actions,
}: {
  row: SearchResult
  actions?: ReactNode
  bookmark: (details: boolean) => void
  restore?: SearchBookmark
}) {
  const [open, setOpen] = useState(restore?.details ?? false)
  const link = useRef<HTMLAnchorElement>(null)
  useLayoutEffect(() => {
    if (!restore || !link.current) return
    link.current
      .closest('[data-search-scroll]')
      ?.scrollTo({ top: restore.offset })
    link.current.focus({ preventScroll: true })
  }, [restore])
  const [copyStatus, setCopyStatus] = useState('')
  const detailId = useId()
  const source = row.domain || row.providers.join(', ')
  const meta = [source, row.type, row.date].filter(Boolean)
  return (
    <li className="grid min-w-0 gap-1.5 border-b border-border py-4 [overflow-wrap:anywhere]">
      <h3 className="text-base">
        {row.href ? (
          <a
            ref={link}
            href={row.href}
            rel="noreferrer"
            className={linkStyle}
            onClick={(event) => {
              if (
                event.button === 0 &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey
              )
                bookmark(open)
            }}
          >
            {row.title}
          </a>
        ) : (
          <span className="font-medium">{row.title}</span>
        )}
      </h3>
      {meta.length > 0 && (
        <p className="text-sm text-muted-foreground">{meta.join(' · ')}</p>
      )}
      {row.excerpt && (
        <p className="max-w-prose text-sm leading-relaxed">{row.excerpt}</p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="link"
          className="max-sm:min-h-11 aria-expanded:underline"
          aria-label={`Source details for ${row.title}`}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen(!open)}
        >
          Source details
        </Button>
        {row.href && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Copy link to ${row.title}`}
            onClick={async () => {
              if (!row.href) return
              try {
                await navigator.clipboard.writeText(row.href)
                setCopyStatus('Link copied.')
              } catch {
                setCopyStatus('Could not copy the link.')
              }
            }}
          >
            Copy link
          </Button>
        )}
        <span className="text-sm text-muted-foreground" role="status">
          {copyStatus}
        </span>
      </div>
      <div
        id={detailId}
        hidden={!open}
        className="rounded-lg border border-border bg-muted/30 p-3 text-sm"
      >
        {open && (
          <dl className="grid gap-2">
            <div>
              <dt className="font-medium">Evidence</dt>
              <dd>{row.evidence}</dd>
            </div>
            {row.providers.length > 0 && (
              <div>
                <dt className="font-medium">Providers</dt>
                <dd>{row.providers.join(', ')}</dd>
              </div>
            )}
            {row.snapshot && (
              <div>
                <dt className="font-medium">Recorded passage</dt>
                <dd>Snapshot {row.snapshot.snapshot_id}</dd>
                <dd>
                  Passage {row.snapshot.passage_id}, bytes{' '}
                  {row.snapshot.byte_start}–{row.snapshot.byte_end}
                </dd>
              </div>
            )}
            <div>
              <dt className="font-medium">Resource ID</dt>
              <dd className="font-mono text-xs">{row.id}</dd>
            </div>
          </dl>
        )}
        {open && actions}
      </div>
    </li>
  )
}

function SearchFacets({
  rows,
  filters,
  onFilter,
}: {
  rows: SearchResult[]
  filters: Filters
  onFilter: (filters: Filters) => void
}) {
  const id = useId()
  const groups = facetNames
    .map((facet) => ({
      facet,
      options: facetOptions(rows, facet).map(([value, count]) => ({
        value,
        count,
        key: JSON.stringify([facet, value]),
      })),
    }))
    .filter(({ options }) => options.length > 1)
  if (!groups.length) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={id}>
        Filter loaded results
      </label>
      <select
        className="min-h-9 max-w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        id={id}
        value=""
        onChange={(event) => {
          const key = event.currentTarget.value
          for (const { facet, options } of groups) {
            const option = options.find((candidate) => candidate.key === key)
            if (option) onFilter({ ...filters, [facet]: option.value })
          }
        }}
      >
        <option value="">Filter loaded results</option>
        {groups.map(({ facet, options }) => (
          <optgroup key={facet} label={facets[facet]}>
            {options.map(({ value, count, key }) => (
              <option key={key} value={key}>
                {value} ({count})
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {facetNames.map(
        (facet) =>
          filters[facet] && (
            <Button
              key={facet}
              type="button"
              variant="outline"
              size="lg"
              className="max-w-full"
              aria-label={`Remove ${facets[facet]} filter: ${filters[facet]}`}
              onClick={() => onFilter({ ...filters, [facet]: undefined })}
            >
              <span className="truncate">{filters[facet]}</span>{' '}
              <span aria-hidden="true">×</span>
            </Button>
          ),
      )}
    </div>
  )
}

export function SearchResults({
  rows,
  result,
  status,
  catalog,
  onAccessLost,
  onRefresh,
  refreshDisabled,
  onBroaden,
}: {
  rows: SearchResult[]
  result: {
    runId: string
    run?: SearchRun
    intent: { query: string; scope: SearchScope; broad?: boolean }
    resume?: SearchBookmark
  }
  status: string
  catalog: ReadonlySet<string>
  onAccessLost: () => void
  onBroaden?: () => void
  onRefresh?: () => void
  refreshDisabled: boolean
}) {
  const id = useId()
  const { runId, run, intent, resume } = result
  const container = useRef<HTMLElement>(null)
  const [view, setView] = useState<SearchBookmark['view']>(
    resume?.view ?? 'results',
  )
  const ranking = useReplayAction<ReplayResult<'rerank'>>(onAccessLost)
  const ordered = useMemo(
    () => (ranking.data ? replayRows(ranking.data) : rows),
    [ranking.data, rows],
  )
  const canAnswer = Boolean(run && catalog.has('answer'))
  const canRank = Boolean(run && catalog.has('rerank'))
  const answerView = view === 'answer' && canAnswer
  const canvasView = view === 'canvas' && Boolean(run)
  const [canvasOpened, openCanvas] = useState(canvasView)
  const [shown, setShown] = useState(resume?.visible ?? pageSize)
  const pool =
    view === 'evidence'
      ? rows.filter((row) => row.snapshot && row.evidence === 'Passage located')
      : ordered
  const [filters, setFilters] = useState<Filters>(() =>
    Object.fromEntries(
      (resume?.filters ?? []).map(([facet, index]) => [
        facet,
        facetOptions(pool, facet)[index]?.[0],
      ]),
    ),
  )
  const filtered = filteredResults(pool, filters)
  const visible = filtered.slice(0, shown)

  function bookmark(row: SearchResult, details: boolean) {
    if (!run || ranking.data) return
    rememberSearch({
      runId,
      scope: intent.scope,
      broad: intent.broad ?? false,
      offset:
        container.current?.closest('[data-search-scroll]')?.scrollTop ?? 0,
      row: rows.indexOf(row),
      view,
      visible: shown,
      filters: facetNames.flatMap((facet) => {
        const index = facetOptions(pool, facet).findIndex(
          ([value]) => value === filters[facet],
        )
        return index < 0 ? [] : [[facet, index] as const]
      }),
      details,
    })
  }

  function rerank(command: Extract<ReplayCommand, { operation: 'rerank' }>) {
    if (!canRank) return
    setFilters({})
    setShown(pageSize)
    void ranking.request((signal) => rerankSearch(runId, command, signal))
  }

  function resetRanking() {
    ranking.clear()
    setFilters({})
    setShown(pageSize)
  }

  function changeView(next: typeof view) {
    setView(next)
    if (next === 'canvas') openCanvas(true)
    setFilters({})
    setShown(pageSize)
  }

  return (
    <section
      ref={container}
      aria-labelledby={id}
      className="grid min-w-0 gap-4"
    >
      <div className="grid gap-1">
        <h2 id={id} className="text-base font-medium [overflow-wrap:anywhere]">
          Results for {intent.query}
        </h2>
        <p className="text-sm text-muted-foreground">
          {scopeNames[intent.scope]}
          {intent.broad && ' · Broader search'}
        </p>
      </div>
      <div
        className="flex flex-wrap items-center gap-2"
        aria-label="Search views"
        role="group"
      >
        <Button
          type="button"
          size="lg"
          variant={view === 'results' ? 'secondary' : 'ghost'}
          aria-pressed={view === 'results'}
          onClick={() => changeView('results')}
        >
          Results
        </Button>
        <Button
          type="button"
          size="lg"
          variant={view === 'evidence' ? 'secondary' : 'ghost'}
          aria-pressed={view === 'evidence'}
          onClick={() => changeView('evidence')}
        >
          Evidence
        </Button>
        {canAnswer && (
          <Button
            type="button"
            size="lg"
            variant={answerView ? 'secondary' : 'ghost'}
            aria-pressed={answerView}
            onClick={() => changeView('answer')}
          >
            Answer
          </Button>
        )}
        {run && rows.length > 0 && (
          <Button
            type="button"
            size="lg"
            variant={canvasView ? 'secondary' : 'ghost'}
            aria-pressed={canvasView}
            onClick={() => changeView('canvas')}
          >
            Canvas
          </Button>
        )}
      </div>
      {canAnswer && (
        <div hidden={!answerView}>
          <SearchAnswer runId={runId} onAccessLost={onAccessLost} />
        </div>
      )}
      {run && canvasOpened && (
        <div hidden={!canvasView}>
          <Suspense
            fallback={
              <p role="status" className="text-sm">
                Opening canvas…
              </p>
            }
          >
            <SearchCanvas
              rows={rows}
              query={intent.query}
              details={(row) => (
                <ol className="min-w-0">
                  <SourceRow
                    key={row.id}
                    row={row}
                    bookmark={() => {}}
                    actions={
                      <SourceReplay
                        row={row}
                        runId={runId}
                        catalog={catalog}
                        onAccessLost={onAccessLost}
                        onPrefer={(domain) =>
                          rerank({ operation: 'rerank', prefer: [{ domain }] })
                        }
                      />
                    }
                  />
                </ol>
              )}
            />
          </Suspense>
        </div>
      )}
      {!answerView && !canvasView && (
        <>
          {canRank && view === 'results' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={ranking.pending}
                onClick={() => rerank({ operation: 'rerank', my_web: 'off' })}
              >
                Compare without My Web
              </Button>
              {ranking.data && (
                <Button type="button" variant="ghost" onClick={resetRanking}>
                  Restore original order
                </Button>
              )}
            </div>
          )}
          {(ranking.pending || ranking.error || ranking.data) &&
            view === 'results' && (
              <p role="status" className="text-sm text-muted-foreground">
                {ranking.pending
                  ? 'Reordering results…'
                  : ranking.error
                    ? replayIssue(ranking.error)
                    : ranking.data?.coverage.comparison === 'incomplete'
                      ? 'The My Web comparison is incomplete.'
                      : `Ranking used ${ranking.data!.coverage.retained} recorded candidates.`}
              </p>
            )}
          <SearchFacets
            rows={pool}
            filters={filters}
            onFilter={(next) => {
              setFilters(next)
              setShown(pageSize)
            }}
          />
          <p
            role="status"
            aria-atomic="true"
            className="text-sm leading-relaxed text-muted-foreground"
          >
            {status && <>{status} </>}
            {pool.length > 0 &&
              `Showing ${visible.length} of ${pool.length} loaded ${view === 'evidence' ? 'evidence sources' : 'results'}.`}
            {pool.length > 0 &&
              filtered.length === 0 &&
              ' No results match these filters.'}
            {view === 'evidence' &&
              pool.length === 0 &&
              'No captured passages were located in this run.'}
          </p>
          {visible.length > 0 && (
            <ol
              aria-label={
                view === 'evidence' ? 'Evidence sources' : 'Ranked results'
              }
              className="-mt-2 min-w-0"
            >
              {visible.map((row) => (
                <SourceRow
                  key={row.id}
                  row={row}
                  bookmark={(open) => bookmark(row, open)}
                  restore={
                    resume && rows[resume.row] === row ? resume : undefined
                  }
                  actions={
                    run && (
                      <SourceReplay
                        row={row}
                        runId={runId}
                        catalog={catalog}
                        onAccessLost={onAccessLost}
                        onPrefer={(domain) =>
                          rerank({ operation: 'rerank', prefer: [{ domain }] })
                        }
                      />
                    )
                  }
                />
              ))}
            </ol>
          )}
          {(shown < filtered.length || onBroaden || onRefresh) && (
            <div className="flex flex-wrap gap-2">
              {shown < filtered.length && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={() => setShown(shown + pageSize)}
                >
                  Show more loaded results
                </Button>
              )}
              {onRefresh && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="max-sm:min-h-11"
                  disabled={refreshDisabled}
                  focusableWhenDisabled
                  onClick={onRefresh}
                >
                  Refresh results
                </Button>
              )}
              {onBroaden && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={onBroaden}
                >
                  Search more broadly
                </Button>
              )}
            </div>
          )}
          {run && catalog.has('explain') && (
            <MissingSource
              runId={runId}
              onAccessLost={onAccessLost}
              onApply={
                canRank
                  ? (prefer) => rerank({ operation: 'rerank', prefer })
                  : undefined
              }
            />
          )}
        </>
      )}
      {run && catalog.has('teach') && (
        <SearchTeaching
          rows={ordered}
          runId={runId}
          onAccessLost={onAccessLost}
          onReset={resetRanking}
          onApply={(revision) =>
            rerank({
              operation: 'rerank',
              approved_preference: { scope: 'run', revision },
            })
          }
        />
      )}
      {run && (
        <details className="min-w-0 border-t border-border pt-2 text-sm [overflow-wrap:anywhere]">
          <summary className="w-full cursor-pointer rounded-sm py-2 max-sm:min-h-11 max-sm:leading-7 focus-visible:outline-2 focus-visible:outline-ring">
            Run details
          </summary>
          <dl className="grid gap-2 pb-2">
            <div>
              <dt className="font-medium">Run ID</dt>
              <dd className="font-mono text-xs">{run.run_id}</dd>
            </div>
            <div>
              <dt className="font-medium">Ranking profile</dt>
              <dd>
                {run.plan.change.profile.id} · revision{' '}
                {run.plan.change.profile.revision}
              </dd>
            </div>
            {run.plan.physical.providers.length > 0 && (
              <div>
                <dt className="font-medium">Web providers</dt>
                <dd>{run.plan.physical.providers.join(', ')}</dd>
              </div>
            )}
          </dl>
        </details>
      )}
    </section>
  )
}
