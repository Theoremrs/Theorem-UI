import { useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { scopeNames, issueText, resultStatus } from './search-text'
import { SearchResults } from './search-results-view'
import { previewResults, resultsOf } from './search-results'
import { useWebSearch } from './use-web-search'
import type { SearchScope } from '@/lib/theorem/rustyweb'

const control =
  'min-h-9 max-w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'

export default function SearchSurface() {
  const search = useWebSearch()
  return <SearchWorkspace key={search.ownerVersion} search={search} />
}

function SearchWorkspace({
  search,
}: {
  search: ReturnType<typeof useWebSearch>
}) {
  const [draftQuery, setQuery] = useState<string>()
  const [draftScope, setScope] = useState<SearchScope>()
  const recalled = search.result?.resume ? search.result.intent : undefined
  const query = draftQuery ?? recalled?.query ?? ''
  const scope = draftScope ?? recalled?.scope ?? 'saved'
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const intent = { query, scope }
  const canPreview = search.catalog.has('preview')
  const canSearch = canPreview && search.catalog.has('run')
  const pending = search.pending !== null
  const pendingText = {
    preview: 'Checking search sources…',
    run: 'Searching…',
    inspect: 'Reopening results…',
    refresh: 'Refreshing results…',
  }
  const activePreview =
    search.preview?.intent.query === query &&
    search.preview.intent.scope === scope
      ? search.preview.plan
      : undefined
  const preview = search.progress?.hits.length ? search.progress : undefined
  const rows = useMemo(
    () =>
      preview
        ? previewResults(preview.hits)
        : search.result
          ? resultsOf(search.result.run)
          : [],
    [preview, search.result],
  )
  const visibleRun =
    preview ??
    (search.result && { ...search.result, runId: search.result.run.run_id })
  const suggestions = search.history.filter(
    (previous) =>
      previous !== query &&
      previous.toLowerCase().startsWith(query.toLowerCase()),
  )
  const finished = search.result
  const broadenIntent =
    canSearch &&
    !pending &&
    finished &&
    finished.intent.scope === scope &&
    finished.intent.query === query &&
    !finished.intent.broad
      ? { ...finished.intent, broad: true }
      : undefined

  return (
    <section
      data-search-scroll=""
      aria-labelledby={`${id}-title`}
      className="h-full overflow-y-auto text-foreground"
    >
      <div className="mx-auto grid max-w-4xl min-w-0 gap-5 px-3 py-5 sm:gap-6 sm:px-8 sm:py-8">
        <h1 id={`${id}-title`} className="font-heading text-xl font-medium">
          Search
        </h1>
        <form
          role="search"
          aria-label="Search sources"
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (query.trim() && canSearch && !pending)
              void search.execute(intent)
          }}
        >
          <label htmlFor={`${id}-query`} className="sr-only">
            Search query
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={`${id}-query`}
              ref={input}
              type="search"
              name="query"
              value={query}
              placeholder="Search terms, phrases or domains…"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
              className="h-9 min-w-24 flex-1"
            />
            <Button
              type="submit"
              size="lg"
              disabled={!query.trim() || !canSearch || pending}
            >
              Search
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label htmlFor={`${id}-scope`} className="text-sm">
              Search in
            </label>
            <select
              id={`${id}-scope`}
              className={control}
              value={scope}
              onChange={(event) =>
                setScope(event.currentTarget.value as SearchScope)
              }
            >
              <option value="saved">{scopeNames.saved}</option>
              <option value="web">{scopeNames.web}</option>
              <option value="both">{scopeNames.both}</option>
            </select>
            {canPreview && (
              <Button
                type="button"
                size="lg"
                variant="ghost"
                disabled={!query.trim() || pending}
                onClick={() => void search.execute(intent, true)}
              >
                Check sources
              </Button>
            )}
          </div>
        </form>
        {suggestions.length > 0 && (
          <div
            aria-label="Recent queries in this search"
            className="flex flex-wrap items-center gap-1"
          >
            <span className="px-1 text-sm text-muted-foreground">Recent</span>
            {suggestions.slice(0, 4).map((previous) => (
              <Button
                key={previous}
                type="button"
                variant="outline"
                size="sm"
                className="max-w-full overflow-hidden"
                onClick={() => {
                  setQuery(previous)
                  input.current?.focus()
                }}
              >
                <span className="truncate">{previous}</span>
              </Button>
            ))}
          </div>
        )}
        {activePreview && (
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <span className="font-medium text-foreground">
              Sources available
            </span>
            {' · '}
            {[
              ...(activePreview.physical.retained ? ['Saved sources'] : []),
              ...activePreview.physical.providers,
            ].join(', ')}
          </p>
        )}
        {search.catalogError && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="text-sm">
              {issueText(search.catalogError, scope)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={search.retryCatalog}
            >
              Retry connection
            </Button>
          </div>
        )}
        <div
          role="status"
          aria-atomic="true"
          className="text-sm text-muted-foreground empty:hidden"
        >
          {search.pending
            ? pendingText[search.pending]
            : !search.catalogError && !search.catalogReady
              ? 'Checking search availability…'
              : search.catalogReady && !canSearch
                ? 'Search is unavailable on this server.'
                : search.error
                  ? issueText(search.error.code, search.error.intent.scope)
                  : null}
        </div>
        {search.progress && search.catalog.has('cancel') && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={search.stopping}
              onClick={() => void search.stop()}
            >
              {search.stopping ? 'Stopping…' : 'Stop search'}
            </Button>
            {search.stopFailed && (
              <p role="status" className="text-sm">
                Could not stop the search. Try again.
              </p>
            )}
          </div>
        )}
        {visibleRun && (
          <SearchResults
            key={visibleRun.runId}
            rows={rows}
            result={visibleRun}
            catalog={search.catalog}
            onAccessLost={search.accessLost}
            refreshDisabled={pending}
            onRefresh={
              finished && !preview && search.catalog.has('refresh')
                ? () => {
                    setQuery(finished.intent.query)
                    setScope(finished.intent.scope)
                    void search.refresh()
                  }
                : undefined
            }
            status={
              preview
                ? 'Preview from saved sources. Search is still running.'
                : resultStatus(
                    search.result!.run.observation.reason,
                    search.result!.intent.scope,
                    rows.length,
                  )
            }
            onBroaden={
              broadenIntent
                ? () => void search.execute(broadenIntent)
                : undefined
            }
          />
        )}
      </div>
    </section>
  )
}
