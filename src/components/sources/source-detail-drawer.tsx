// SOURCING: SPEC §1 & §3.1 active source row and expandable detail panel with stage counts, gaps, actionable errors, Review assumptions link, Import a newer export, and lifecycle controls (Pause, Resume, Disconnect retain/remove, Stop using, Remove imported data)
import { Link } from '@tanstack/react-router'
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
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import type {
  SourceActionableError,
  SourceConnectionView,
  SourceControlCommand,
  SourceControlResponse,
  SourceRunEvent,
  SourceStatus,
} from '@/lib/theorem/memory'
import { describeControlOutcome, formatStageCounts } from './model'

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

function SourceCoverageLine({
  source,
  offline,
}: {
  source: SourceConnectionView
  offline?: boolean
}) {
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

function SourceRowActions({
  source,
  busy,
  onSync,
  onImportNewerExport,
  onReviewAssumptions,
}: {
  source: SourceConnectionView
  busy: boolean
  onSync: (source: SourceConnectionView) => void
  onImportNewerExport?: (source: SourceConnectionView) => void
  onReviewAssumptions?: (source: SourceConnectionView) => void
}) {
  const isFileOnly = !source.keepUpToDate && source.adapter.includes('archive')
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {onReviewAssumptions ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onReviewAssumptions(source)}
        >
          Review assumptions
        </Button>
      ) : (
        <Link
          to="/index"
          className="rounded-md px-2 py-1 text-xs font-medium text-ink hover:bg-hover"
        >
          Review assumptions
        </Link>
      )}
      {isFileOnly && onImportNewerExport && (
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
        disabled={busy || source.status === 'paused'}
        onClick={() => onSync(source)}
      >
        <RefreshCw aria-hidden className="size-3" />
        Sync
      </Button>
    </div>
  )
}

export function SourceConnectionRow({
  source,
  busy,
  onSync,
  onControl,
  onImportNewerExport,
  onReviewAssumptions,
  recentEvents,
  offline,
}: {
  source: SourceConnectionView
  busy: boolean
  onSync: (source: SourceConnectionView) => void
  onControl: (
    source: SourceConnectionView,
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => Promise<SourceControlResponse>
  onImportNewerExport?: (source: SourceConnectionView) => void
  onReviewAssumptions?: (source: SourceConnectionView) => void
  recentEvents?: readonly SourceRunEvent[]
  offline?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const [disconnectPrompt, setDisconnectPrompt] = useState(false)
  const [outcome, setOutcome] = useState<string | null>(null)
  const badge = STATUS_BADGE[source.status]

  const runControl = async (
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => {
    const res = await onControl(source, command, retainAllowedHistory)
    setDisconnectPrompt(false)
    setOutcome(describeControlOutcome(command, res))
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
          <span className="font-medium text-ink">{source.adapter}</span>
          <span className="text-ink-muted">· {source.accountRef}</span>
          <Badge variant={badge.variant} size="sm">
            {badge.label}
          </Badge>
          <Badge variant="outline" size="sm">
            {source.processingLocation}
          </Badge>
        </button>

        <SourceRowActions
          source={source}
          busy={busy}
          onSync={onSync}
          onImportNewerExport={onImportNewerExport}
          onReviewAssumptions={onReviewAssumptions}
        />
      </div>

      <SourceCoverageLine source={source} offline={offline} />
      <SourceErrorList
        errors={source.actionableErrors}
        busy={busy}
        onRetry={() => void runControl('retry')}
      />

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
          busy={busy}
          disconnectPrompt={disconnectPrompt}
          onToggleDisconnectPrompt={setDisconnectPrompt}
          onRunControl={runControl}
          recentEvents={recentEvents}
        />
      )}
    </div>
  )
}

function SourceDetailBody({
  source,
  busy,
  disconnectPrompt,
  onToggleDisconnectPrompt,
  onRunControl,
  recentEvents,
}: {
  source: SourceConnectionView
  busy: boolean
  disconnectPrompt: boolean
  onToggleDisconnectPrompt: (open: boolean) => void
  onRunControl: (
    command: SourceControlCommand,
    retainAllowedHistory?: boolean,
  ) => Promise<void>
  recentEvents?: readonly SourceRunEvent[]
}) {
  const stages = formatStageCounts(source.counts)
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

      {recentEvents && recentEvents.length > 0 && (
        <div>
          <p className="font-medium text-ink">Examples of recent changes</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-ink-muted">
            {recentEvents.slice(0, 5).map((ev) => (
              <li key={ev.seq}>
                [{ev.stage}] {ev.itemRef ?? 'item'} — {ev.disposition}
                {ev.detail ? `: ${ev.detail}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-2.5">
        {source.status === 'paused' ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void onRunControl('resume')}
          >
            <Play aria-hidden className="size-3" />
            Resume
          </Button>
        ) : (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void onRunControl('pause')}
          >
            <Pause aria-hidden className="size-3" />
            Pause
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => onToggleDisconnectPrompt(!disconnectPrompt)}
        >
          <Unplug aria-hidden className="size-3" />
          Disconnect
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => void onRunControl('stop_using')}
        >
          <ShieldOff aria-hidden className="size-3" />
          Stop using
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-error-ink hover:text-error-ink"
          disabled={busy}
          onClick={() => void onRunControl('remove_imported_data')}
        >
          <Trash2 aria-hidden className="size-3" />
          Remove imported data
        </Button>
      </div>

      {disconnectPrompt && (
        <div
          role="region"
          aria-label="Disconnect options"
          className="flex flex-col gap-2 rounded-md border border-separator bg-raised p-2.5"
        >
          <p className="font-medium text-ink">
            Disconnect {source.adapter}: what should happen to previously
            allowed history?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void onRunControl('disconnect', true)}
            >
              Retain allowed history
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => void onRunControl('disconnect', false)}
            >
              Remove its contributions
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
