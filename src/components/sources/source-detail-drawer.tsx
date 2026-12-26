// SOURCING: @tanstack/react-query onlineManager and refetchInterval; crm ReviewQueue and IssueBeliefInspector. SPEC §1 & §3.1 active source row and expandable detail panel with stage counts, gaps, actionable errors, Review assumptions link, Import a newer export, and lifecycle controls (Pause, Resume, Disconnect retain/remove, Stop using, Remove imported data)
import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  RefreshCw,
  ShieldOff,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/coss/badge'
import { IssueBeliefInspector } from '@/components/crm/belief-inspector'
import { ReviewQueue } from '@/components/crm/review-queue'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { observeSourceRun } from '@/lib/theorem/memory'
import type {
  SourceActionableError,
  SourceConnectionView,
  SourceControlCommand,
  SourceControlResponse,
  SourceRunEvent,
  SourceStatus,
} from '@/lib/theorem/memory'
import {
  describeControlOutcome,
  describeLocation,
  formatStageCounts,
} from './model'

const STATUS_BADGE: Record<
  SourceStatus,
  { label: string; variant: 'success' | 'warning' | 'secondary' | 'error' }
> = {
  active: { label: 'Active', variant: 'success' },
  paused: { label: 'Paused', variant: 'warning' },
  disconnected: { label: 'Disconnected', variant: 'secondary' },
  stopped: { label: 'Stopped', variant: 'warning' },
  erasing: { label: 'Erasing', variant: 'warning' },
  error: { label: 'Needs attention', variant: 'error' },
}

const useOnline = () =>
  useSyncExternalStore(
    (changed) => onlineManager.subscribe(changed),
    () => onlineManager.isOnline(),
  )

function SourceCoverageLine({ source }: { source: SourceConnectionView }) {
  // An offline tab keeps the last answer it had; say that is what this is.
  const offline = !useOnline()
  const latestInterval = source.coveredIntervals.at(-1)
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 ps-5 text-ink-muted tabular-nums">
      <span>
        Last check: {source.lastSuccessAt ?? 'Not yet checked'}
        {offline ? ' (offline — last known coverage)' : ''}
      </span>
      {latestInterval && (
        <span>
          Covered: {latestInterval.start} – {latestInterval.end}
        </span>
      )}
      {source.gaps.length > 0 && (
        <span className="text-ochre-ink">
          {source.gaps.length} gap{source.gaps.length === 1 ? '' : 's'}
        </span>
      )}
      {source.nextCheckAt && <span>Next check: {source.nextCheckAt}</span>}
    </div>
  )
}

function SourceErrorList({
  errors,
  busy,
  onRetry,
}: {
  errors: readonly SourceActionableError[]
  busy: boolean
  onRetry: () => void
}) {
  if (!errors.length) return null
  return (
    <ul
      aria-label="Actionable source errors"
      className="ms-5 flex flex-col gap-1 rounded-md border border-separator bg-background px-2.5 py-2"
    >
      {errors.map((err) => (
        <li
          key={`${err.code}:${err.message}`}
          className="flex items-center gap-1.5 text-error-ink"
        >
          <AlertCircle aria-hidden className="size-3.5 shrink-0" />
          <span className="flex-1">{err.message}</span>
          {err.retryRef && (
            <Button size="xs" variant="ghost" disabled={busy} onClick={onRetry}>
              Retry
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** A source that is paused, cut off or being erased has nothing left to read. */
const CAN_SYNC: ReadonlySet<SourceStatus> = new Set(['active', 'error'])

function SourceRowActions({
  source,
  busy,
  fileOnly,
  reviewing,
  onSync,
  onImportNewerExport,
  onToggleReview,
}: {
  source: SourceConnectionView
  busy: boolean
  fileOnly: boolean
  reviewing: boolean
  onSync: (source: SourceConnectionView) => void
  onImportNewerExport: (source: SourceConnectionView) => void
  onToggleReview: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="xs"
        variant="ghost"
        aria-expanded={reviewing}
        onClick={onToggleReview}
      >
        Review assumptions
      </Button>
      {fileOnly && (
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => onImportNewerExport(source)}
        >
          <Upload aria-hidden className="size-3" />
          Import a newer export
        </Button>
      )}
      <Button
        size="xs"
        variant="outline"
        disabled={busy || !CAN_SYNC.has(source.status)}
        onClick={() => onSync(source)}
      >
        <RefreshCw aria-hidden className="size-3" />
        Sync
      </Button>
    </div>
  )
}

const words = (code: string) => {
  const spaced = code.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** Where each record of a run went, with the explanation behind any one of them. */
function RunEvents({ events }: { events: readonly SourceRunEvent[] }) {
  const [explained, setExplained] = useState<string | null>(null)
  return (
    <div>
      <p className="font-medium text-ink">Where recent records went</p>
      <ul className="mt-1 flex flex-col gap-1 text-ink-muted">
        {events.slice(0, 5).map((event) => (
          <li key={event.seq} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <span>
                {words(event.stage)}: {words(event.disposition)}
                {event.detail ? ` — ${event.detail}` : ''}
              </span>
              {event.itemRef && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() =>
                    setExplained((open) =>
                      open === event.itemRef ? null : event.itemRef!,
                    )
                  }
                >
                  Explain
                </Button>
              )}
            </span>
            {explained !== null && explained === event.itemRef && (
              <IssueBeliefInspector issueKey={explained} />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Follows a run until its records have durable outcomes. */
function useSourceRun(runId: string | undefined) {
  const queryClient = useQueryClient()
  const run = useQuery({
    queryKey: ['theorem', 'memory', 'source-run', runId],
    queryFn: () => observeSourceRun(runId!, 0),
    enabled: runId !== undefined,
    retry: false,
    refetchInterval: (query) =>
      query.state.data && !query.state.data.completed ? 2_000 : false,
  })
  const completed = run.data?.completed === true
  useEffect(() => {
    if (completed) {
      void queryClient.invalidateQueries({
        queryKey: ['theorem', 'memory', 'sources'],
      })
    }
  }, [completed, queryClient])
  return run
}

export function SourceConnectionRow({
  source,
  label,
  fileOnly,
  runId,
  busy,
  onSync,
  onControl,
  onImportNewerExport,
}: {
  source: SourceConnectionView
  /** The adapter's name as the server lists it. */
  label: string
  /** Whether new material only arrives as another file. */
  fileOnly: boolean
  runId?: string
  busy: boolean
  onSync: (source: SourceConnectionView) => void
  onControl: (
    source: SourceConnectionView,
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => Promise<SourceControlResponse>
  onImportNewerExport: (source: SourceConnectionView) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [outcome, setOutcome] = useState<string | null>(null)
  const run = useSourceRun(runId)
  const badge = STATUS_BADGE[source.status]

  const runControl = async (
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => {
    // A refusal is shown above the list by the mutation that made the request.
    const res = await onControl(source, command, retainAllowedHistory).catch(
      () => undefined,
    )
    if (res) setOutcome(describeControlOutcome(command, res))
  }

  return (
    <div className="flex flex-col gap-2 border-b border-separator p-3 text-xs last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-2 text-start outline-none focus-visible:outline-2 focus-visible:outline-focus"
        >
          {expanded ? (
            <ChevronDown aria-hidden className="size-3.5 text-ink-muted" />
          ) : (
            <ChevronRight aria-hidden className="size-3.5 text-ink-muted" />
          )}
          <span className="font-medium text-ink">{label}</span>
          <span className="text-ink-muted">· {source.accountRef}</span>
          <Badge variant={badge.variant} size="sm">
            {badge.label}
          </Badge>
          <Badge variant="outline" size="sm">
            {describeLocation(source.processingLocation)}
          </Badge>
        </button>

        <SourceRowActions
          source={source}
          busy={busy}
          fileOnly={fileOnly}
          reviewing={reviewing}
          onSync={onSync}
          onImportNewerExport={onImportNewerExport}
          onToggleReview={() => setReviewing((prev) => !prev)}
        />
      </div>

      <SourceCoverageLine source={source} />
      <SourceErrorList
        errors={source.actionableErrors}
        busy={busy}
        onRetry={() => void runControl('retry')}
      />

      {run.error && (
        <p role="alert" className="ms-5 text-error-ink">
          Could not read what the last run did: {describeError(run.error)}
        </p>
      )}
      {outcome && (
        <p
          role="status"
          className="ms-5 rounded-md border border-separator bg-background px-2.5 py-1.5 text-ink"
        >
          {outcome}
        </p>
      )}

      {expanded && (
        <SourceDetailBody
          source={source}
          label={label}
          busy={busy}
          onRunControl={runControl}
          events={run.data?.events}
        />
      )}
      {reviewing && (
        <div className="ms-5">
          <ReviewQueue />
        </div>
      )}
    </div>
  )
}

/** The commands that take something away, each asked once more before it is sent. */
const CONFIRMATIONS = {
  stop_using: {
    question: 'Stop using everything from this source, including what was derived from it?',
    yes: 'Yes, stop using it',
  },
  remove_imported_data: {
    question: 'Remove the imported data and schedule it for erasure?',
    yes: 'Yes, remove it',
  },
} as const

type Pending = keyof typeof CONFIRMATIONS | 'disconnect' | null

function ConfirmRegion({
  label,
  question,
  children,
}: {
  label: string
  question: string
  children: ReactNode
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className="flex flex-col gap-2 rounded-md border border-separator bg-raised p-2.5"
    >
      <p className="font-medium text-ink">{question}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

function SourceDetailBody({
  source,
  label,
  busy,
  onRunControl,
  events,
}: {
  source: SourceConnectionView
  label: string
  busy: boolean
  onRunControl: (
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => Promise<void>
  events?: readonly SourceRunEvent[]
}) {
  const [pending, setPending] = useState<Pending>(null)
  const stages = formatStageCounts(source.counts)
  const send = (command: SourceControlCommand, retain?: boolean) => {
    setPending(null)
    void onRunControl(command, retain)
  }
  const ask = (next: Pending) => setPending((now) => (now === next ? null : next))
  return (
    <div className="ms-5 flex flex-col gap-3 rounded-md border border-separator bg-background p-3">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {stages.map((stage) => (
          <div
            key={stage.key}
            className="flex flex-col rounded-sm border border-separator px-2 py-1"
          >
            <span className="text-[11px] text-ink-muted">{stage.label}</span>
            <span className="text-sm font-medium text-ink tabular-nums">
              {stage.value}
            </span>
          </div>
        ))}
      </div>

      {source.gaps.length > 0 && (
        <div>
          <p className="font-medium text-ink">Coverage gaps</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-ink-muted">
            {source.gaps.map((gap) => (
              <li key={`${gap.start}:${gap.end}`}>
                {gap.start} to {gap.end} · {gap.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {events && events.length > 0 && <RunEvents events={events} />}

      <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-2.5">
        {source.status === 'paused' ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => send('resume')}>
            <Play aria-hidden className="size-3" />
            Resume
          </Button>
        ) : (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => send('pause')}>
            <Pause aria-hidden className="size-3" />
            Pause
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={busy} onClick={() => ask('disconnect')}>
          <Unplug aria-hidden className="size-3" />
          Disconnect
        </Button>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => ask('stop_using')}>
          <ShieldOff aria-hidden className="size-3" />
          Stop using
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-error-ink hover:text-error-ink"
          disabled={busy}
          onClick={() => ask('remove_imported_data')}
        >
          <Trash2 aria-hidden className="size-3" />
          Remove imported data
        </Button>
      </div>

      {pending === 'disconnect' && (
        <ConfirmRegion
          label="Disconnect options"
          question={`Disconnect ${label}: what should happen to previously allowed history?`}
        >
          <Button size="xs" variant="outline" disabled={busy} onClick={() => send('disconnect', true)}>
            Retain allowed history
          </Button>
          <Button size="xs" variant="destructive" disabled={busy} onClick={() => send('disconnect', false)}>
            Remove its contributions
          </Button>
        </ConfirmRegion>
      )}
      {(pending === 'stop_using' || pending === 'remove_imported_data') && (
        <ConfirmRegion label="Confirm" question={CONFIRMATIONS[pending].question}>
          <Button size="xs" variant="destructive" disabled={busy} onClick={() => send(pending)}>
            {CONFIRMATIONS[pending].yes}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
        </ConfirmRegion>
      )}
    </div>
  )
}
