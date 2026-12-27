// SOURCING: Twenty's record side panel (title, label and value rows, then what can be done), as crm/side-panel draws it for the Index; SPEC §1 & §3.1 coverage, stage counts, gaps, actionable errors, run events, Import a newer export and lifecycle controls (Pause, Resume, Disconnect retain/remove, Stop using, Remove imported data)
import { predicateWords } from '@/components/crm/belief-panel'
import { useOnline } from '@/components/crm/use-online'
import {
  AlertCircle,
  AtSign,
  Calendar,
  CircleDot,
  Cpu,
  Database,
} from 'lucide-react'
import { useState } from 'react'
import { formatDay } from '@/components/crm/belief-model'
import { useMemoryNavigate } from '@/components/crm/navigation'
import { SidePanel } from '@/components/crm/side-panel'
import { DetailsRow } from '@/components/crm/twenty/details-row'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import type {
  SourceActionableError,
  SourceConnectionView,
  SourceRunEvent,
} from '@/lib/theorem/memory'
import {
  describeAccount,
  describeBackups,
  describeLocation,
  formatStageCounts,
} from './model'
import {
  useErasure,
  useSourceActions,
  useSourceAdapters,
  useSourceRun,
  useSources,
} from './source-actions'
import { SourceMenu } from './source-menu'
import { SourceStatusTag } from './source-status'
import { SurvivingRecords } from './surviving-records'

const REMOVAL_WORDS = {
  running: 'Removal is running.',
  done: 'Removed.',
  failed: 'Removal failed.',
} as const

/**
 * How far a removal has got, as the server has it; nothing when none is known.
 * A status that cannot be read is said so for a source being erased: silence
 * would look like there was nothing to wait for.
 */
function Removal({ source }: { source: SourceConnectionView }) {
  const { erasure, failed, checking, retry } = useErasure(source.id)
  const unread = failed && (erasure !== undefined || source.status === 'erasing')
  if (!erasure && !unread) return null
  return (
    <div role="status" className="flex flex-col items-start gap-0.5 text-ink">
      {unread && (
        <>
          <span className="text-error-ink">
            {erasure
              ? 'The removal could not be checked again. Last known:'
              : 'The removal could not be checked. It may not be finished.'}
          </span>
          <Button data-retry size="xs" variant="outline" disabled={checking} onClick={retry}>
            Try again
          </Button>
        </>
      )}
      {erasure && (
        <>
          <span>
            {REMOVAL_WORDS[erasure.state]}
            {erasure.attempts > 1 && ` ${erasure.attempts} attempts so far.`}
          </span>
          {erasure.error && <span className="text-error-ink">{erasure.error}</span>}
          <span className="text-ink-muted">
            {erasure.derivativesCleared
              ? 'Derived items cleared.'
              : 'Derived items not yet cleared.'}{' '}
            {describeBackups(erasure.pendingBackups)}
          </span>
        </>
      )}
    </div>
  )
}

interface Outcome {
  words: string
  surviving: readonly string[]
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
            <Button
              data-retry
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={onRetry}
            >
              Retry
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Where each record of a run went, with the explanation behind any one of them. */
function RunEvents({ events }: { events: readonly SourceRunEvent[] }) {
  const { openBelief } = useMemoryNavigate()
  return (
    <div>
      <p className="font-medium text-ink">Where recent records went</p>
      <ul className="mt-1 flex flex-col gap-1 text-ink-muted">
        {events.slice(0, 5).map((event) => (
          <li key={event.seq} className="flex flex-wrap items-center gap-2">
            <span>
              {predicateWords(event.stage)}
              {event.disposition === event.stage
                ? ''
                : `: ${predicateWords(event.disposition)}`}
              {event.detail ? ` — ${event.detail}` : ''}
              {event.title ? ` · ${event.title}` : ''}
            </span>
            {event.explainId && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => openBelief(event.explainId!)}
              >
                Explain
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function SourceRows({ source }: { source: SourceConnectionView }) {
  const offline = !useOnline()
  const latest = source.coveredIntervals.at(-1)
  return (
    <dl className="flex flex-col">
      <DetailsRow label="Account" startIcon={<AtSign />}>
        {describeAccount(source.accountRef)}
      </DetailsRow>
      <DetailsRow label="Status" startIcon={<CircleDot />}>
        <SourceStatusTag status={source.status} />
      </DetailsRow>
      <DetailsRow label="Read on" startIcon={<Cpu />}>
        {describeLocation(source.processingLocation)}
      </DetailsRow>
      <DetailsRow label="Last check" startIcon={<Calendar />}>
        <span className="tabular-nums">
          {source.lastSuccessAt
            ? formatDay(source.lastSuccessAt)
            : 'Not yet checked'}
          {offline ? ' (offline — last known coverage)' : ''}
        </span>
      </DetailsRow>
      {latest && (
        <DetailsRow label="Covered" startIcon={<Calendar />}>
          {formatDay(latest.start)} – {formatDay(latest.end)}
        </DetailsRow>
      )}
      {source.nextCheckAt && (
        <DetailsRow label="Next check" startIcon={<Calendar />}>
          {formatDay(source.nextCheckAt)}
        </DetailsRow>
      )}
      {formatStageCounts(source.counts).map((stage) => (
        <DetailsRow
          key={stage.key}
          label={stage.label}
          startIcon={<Database />}
        >
          <span className="tabular-nums">{stage.value}</span>
        </DetailsRow>
      ))}
    </dl>
  )
}

function CoverageGaps({ gaps }: { gaps: SourceConnectionView['gaps'] }) {
  if (!gaps.length) return null
  return (
    <div>
      <p className="font-medium text-ink">Coverage gaps</p>
      <ul className="mt-1 flex flex-col gap-0.5 text-ink-muted">
        {gaps.map((gap) => (
          <li key={`${gap.start}:${gap.end}`}>
            {formatDay(gap.start)} to {formatDay(gap.end)} · {gap.reason}
          </li>
        ))}
      </ul>
    </div>
  )
}

function LastRun({ source }: { source: SourceConnectionView }) {
  const run = useSourceRun(source.id, source.lastRunId)
  if (run.error)
    return (
      <p role="alert" className="text-error-ink">
        Could not read what the last run did: {describeError(run.error)}
      </p>
    )
  return run.data?.events.length ? <RunEvents events={run.data.events} /> : null
}

/** What the last change did, or why it did not happen. */
function ChangeLines({
  outcome,
  error,
}: {
  outcome: Outcome | null
  error: unknown
}) {
  return (
    <>
      {outcome && (
        <div role="status" className="flex flex-col gap-1 text-ink">
          <p>{outcome.words}</p>
          <SurvivingRecords records={outcome.surviving} />
        </div>
      )}
      {Boolean(error) && (
        <p role="alert" className="text-error-ink">
          {describeError(error)}
        </p>
      )}
    </>
  )
}

function SourceBody({
  source,
  label,
  fileOnly,
  actions,
  outcome,
}: {
  source: SourceConnectionView
  label: string
  fileOnly: boolean
  actions: ReturnType<typeof useSourceActions>
  outcome: Outcome | null
}) {
  const { sync, control } = actions
  return (
    <div className="flex flex-col gap-3 px-4 py-4 text-[13px]">
      <h2 className="text-base font-medium text-ink">{label}</h2>
      <SourceRows source={source} />
      <Removal source={source} />
      <SourceErrorList
        errors={source.actionableErrors}
        busy={sync.isPending || control.isPending}
        onRetry={() => control.mutate({ source, command: 'retry' })}
      />
      <CoverageGaps gaps={source.gaps} />
      <LastRun source={source} />
      {fileOnly && (
        <p className="text-ink-muted">
          New material arrives only as another export.
        </p>
      )}
      <ChangeLines outcome={outcome} error={sync.error ?? control.error} />
    </div>
  )
}

/** Why there is no source to show. */
function Absent({ sources }: { sources: ReturnType<typeof useSources> }) {
  if (sources.error)
    return (
      <p role="alert" className="px-4 py-4 text-[13px] text-error-ink">
        {describeError(sources.error)}
      </p>
    )
  return (
    <p role="status" className="px-4 py-4 text-[13px] text-ink-muted">
      {sources.isPending ? 'Loading source' : 'This source is not here.'}
    </p>
  )
}

/** The source a panel is of, with its adapter's name for it. */
function useNamedSource(connectionId: string) {
  const sources = useSources()
  const adapters = useSourceAdapters()
  const source = sources.data?.find((item) => item.id === connectionId)
  if (!source) return { sources, found: undefined }
  const adapter = adapters.data?.adapters.find((a) => a.id === source.adapter)
  return {
    sources,
    found: {
      source,
      label: adapter?.label ?? source.adapter,
      fileOnly: adapter?.transport === 'file_only',
    },
  }
}

export function SourcePanel({
  connectionId,
  onClose,
  className,
}: {
  connectionId: string
  onClose: () => void
  className?: string
}) {
  const { sources, found } = useNamedSource(connectionId)
  const actions = useSourceActions()
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  return (
    <SidePanel
      item={`source:${connectionId}`}
      actions={
        found && (
          <SourceMenu
            {...found}
            actions={actions}
            onOutcome={(words, surviving) => setOutcome({ words, surviving })}
          />
        )
      }
      kind="Source"
      label={found ? `Source: ${found.label}` : 'Source'}
      onClose={onClose}
      className={className}
    >
      {found ? (
        <SourceBody {...found} actions={actions} outcome={outcome} />
      ) : (
        <Absent sources={sources} />
      )}
    </SidePanel>
  )
}
