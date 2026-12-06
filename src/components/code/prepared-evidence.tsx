// SOURCING: lib/theorem/dependency-watch (the dependency-watch owner's native read and explicit run over /graphql), lib/workbench/search/maintained (the view's typed reading, freshness and limits), ui/button. Hand-rolled only here: the read-only section that lays the owner's rows, receipt and limits out under Review; no upstream component models a dependency watch.
import { createContext, useContext, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { readWatches, runWatch } from '@/lib/theorem/dependency-watch'
import type { RunAnswer } from '@/lib/theorem/dependency-watch'
import { freshnessOf, limitsOf } from '@/lib/workbench/search/maintained'
import type { WatchRead, WatchView } from '@/lib/workbench/search/maintained'

/** Where prepared intelligence comes from: the owner in the product, committed fixtures in stories. */
export interface PreparedIntelligence {
  readWatches: (
    signal: AbortSignal,
    extra?: readonly string[],
  ) => Promise<WatchRead[]>
  runWatch: (topicId: string) => Promise<RunAnswer>
  /** Topics named explicitly, by a shared link (`?watch=<topicId>`), read whether or not this account lists them. */
  explicit: () => string[]
}

const watchIdsFromLocation = () =>
  typeof window === 'undefined'
    ? []
    : new URLSearchParams(window.location.search)
        .getAll('watch')
        .filter(Boolean)

export const PreparedIntelligenceContext = createContext<PreparedIntelligence>({
  readWatches,
  runWatch,
  explicit: watchIdsFromLocation,
})

export const usePreparedIntelligence = () =>
  useContext(PreparedIntelligenceContext)

/** A time the owner stated, in UTC so every reader sees the same text. */
export const utc = (ms: number | undefined) =>
  ms === undefined
    ? 'unknown'
    : `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`

const short = (basis: string | undefined) =>
  basis ? basis.slice(0, 12) : 'none'

type RunState =
  | { state: 'running' }
  | { state: 'ran'; stage: string; commit?: string }
  | { state: 'failed'; reason: string }

interface Entry {
  read: WatchRead
  run?: RunState
}

/** The watches relevant to this workspace: bound to one of its files, or named explicitly. Every refusal is kept. */
function relevant(reads: WatchRead[], workspaceId: string, explicit: string[]) {
  return reads.filter((read) =>
    read.type === 'refused'
      ? true
      : (read.view.object.kind === 'file' &&
          read.view.object.workspaceId === workspaceId) ||
        explicit.includes(read.view.topicId),
  )
}

/**
 * Review's prepared evidence: what the dependency-watch owner has committed for this workspace's files, with its
 * receipt, basis, staleness and limits, and an explicit Run now that asks the owner to run the watch whatever any
 * automatic score would say (IDE-072). Read-only with respect to Git: nothing here stages, commits or reverts.
 * Suggestions stay here and in Search Everywhere; Diagnostics never shows them.
 */
export function PreparedEvidence({ workspaceId }: { workspaceId: string }) {
  const source = usePreparedIntelligence()
  const [entries, setEntries] = useState<Entry[]>()
  const [failure, setFailure] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    const explicit = source.explicit()
    source.readWatches(controller.signal, explicit).then(
      (reads) => {
        if (controller.signal.aborted) return
        setEntries(
          relevant(reads, workspaceId, explicit).map((read) => ({ read })),
        )
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(error instanceof Error ? error.message : String(error))
      },
    )
    return () => controller.abort()
  }, [source, workspaceId])

  const runNow = async (topicId: string) => {
    const set = (patch: (entry: Entry) => Entry) =>
      setEntries((all) =>
        all?.map((entry) =>
          topicOf(entry.read) === topicId ? patch(entry) : entry,
        ),
      )
    set((entry) => ({ ...entry, run: { state: 'running' } }))
    try {
      const answer = await source.runWatch(topicId)
      if (answer.type === 'refused') return set(() => ({ read: answer }))
      set(() => ({
        read: { type: 'view', view: answer.view },
        run: {
          state: 'ran',
          stage: answer.stage,
          ...(answer.commit ? { commit: answer.commit } : {}),
        },
      }))
    } catch (error) {
      set((entry) => ({
        ...entry,
        run: {
          state: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        },
      }))
    }
  }

  return (
    <section
      aria-label="Prepared evidence"
      data-prepared-evidence=""
      className="flex max-h-[45%] min-h-0 shrink-0 flex-col overflow-y-auto border-t border-separator bg-sheet px-3 py-2 text-xs"
    >
      <h2 className="pb-1 text-[11px] font-semibold tracking-wide text-ink-muted uppercase">
        Prepared evidence
      </h2>
      {failure ? (
        <p role="alert" data-prepared-failure="" className="text-ink-muted">
          Prepared evidence could not be read: {failure}
        </p>
      ) : !entries ? (
        <p role="status" className="text-ink-faint">
          Reading prepared evidence…
        </p>
      ) : entries.length === 0 ? (
        <p role="status" className="text-ink-faint">
          No dependency watch is bound to this workspace.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={topicOf(entry.read)}>
              {entry.read.type === 'refused' ? (
                <Refusal
                  topicId={entry.read.topicId}
                  reason={entry.read.reason}
                />
              ) : (
                <Watch
                  view={entry.read.view}
                  run={entry.run}
                  onRunNow={() => void runNow(topicOf(entry.read))}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const topicOf = (read: WatchRead) =>
  read.type === 'refused' ? read.topicId : read.view.topicId

/** The owner's refusal and nothing else: no rows, no receipt, no status of the watch. */
function Refusal({ topicId, reason }: { topicId: string; reason: string }) {
  return (
    <article
      role="alert"
      data-watch={topicId}
      data-watch-refused=""
      className="text-ink-muted"
    >
      <p className="font-medium text-ink">{topicId}</p>
      <p>{reason}</p>
    </article>
  )
}

function Watch({
  view,
  run,
  onRunNow,
}: {
  view: WatchView
  run?: RunState
  onRunNow: () => void
}) {
  const receipt = view.receipt
  const rows = view.result?.rows ?? []
  return (
    <article
      data-watch={view.topicId}
      data-watch-status={view.status}
      className="flex flex-col gap-1.5"
    >
      <header className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-ink">
          {view.topicId}
          {view.object.kind === 'file' ? (
            <span className="font-normal text-ink-muted">
              {' '}
              · {view.object.path}
            </span>
          ) : null}
        </span>
        <span
          data-watch-freshness=""
          className={
            view.status === 'current'
              ? 'text-ink-muted'
              : 'font-medium text-redwood'
          }
        >
          {view.status}
        </span>
        <Button
          variant="outline"
          size="xs"
          data-watch-run=""
          disabled={run?.state === 'running'}
          onClick={onRunNow}
        >
          {run?.state === 'running' ? 'Running…' : 'Run now'}
        </Button>
      </header>
      <p className="text-ink-muted">{freshnessOf(view)}</p>
      {run?.state === 'ran' ? (
        <p role="status" data-watch-ran="" className="text-ink">
          Ran now: stage {run.stage}
          {run.commit ? `, commit ${run.commit}` : ''}
          {receipt
            ? `; receipt ${receipt.receiptId}, generation ${receipt.generation ?? '?'}`
            : ''}
        </p>
      ) : run?.state === 'failed' ? (
        <p role="alert" data-watch-run-failed="" className="text-redwood">
          Run now failed: {run.reason}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul
          aria-label={`Evidence for ${view.topicId}`}
          className="flex flex-col gap-1"
        >
          {rows.map((row) => (
            <li
              key={row.itemId}
              data-watch-row={row.itemId}
              className="flex flex-col"
            >
              <a
                href={row.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="truncate text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink"
              >
                {row.sourceUrl}
              </a>
              <span className="truncate text-ink-faint">
                {row.kept === undefined
                  ? ''
                  : row.kept
                    ? 'kept · '
                    : 'not kept · '}
                {row.fetchReceipt} · {row.contentHash} · fetched{' '}
                {utc(row.fetchedAtMs)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-faint">No committed rows.</p>
      )}
      {receipt ? (
        <dl
          data-watch-receipt={receipt.receiptId}
          className="grid grid-cols-[auto_1fr] gap-x-2 text-ink-muted"
        >
          <dt>Receipt</dt>
          <dd className="truncate">
            {receipt.receiptId} · generation {receipt.generation ?? '?'} ·{' '}
            {receipt.explicit ? 'explicit run' : 'automatic run'}
          </dd>
          <dt>Basis</dt>
          <dd className="truncate">
            committed {short(view.committedBasis)} · live{' '}
            {short(view.liveBasis)}
          </dd>
          <dt>Committed</dt>
          <dd>{utc(receipt.committedAtMs ?? view.committedAtMs)}</dd>
          {receipt.engine ? (
            <>
              <dt>Engine</dt>
              <dd className="truncate">{receipt.engine}</dd>
            </>
          ) : null}
        </dl>
      ) : null}
      <ul
        aria-label="Limits"
        data-watch-limits=""
        className="list-disc ps-4 text-ink-faint"
      >
        {limitsOf(view).map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
    </article>
  )
}
