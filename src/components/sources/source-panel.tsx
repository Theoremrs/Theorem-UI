// SOURCING: Twenty's record side panel (title, label and value rows, then what can be done), as crm/side-panel draws it for the Index; SPEC §1 & §3.1 coverage, stage counts, gaps, actionable errors, run events, Import a newer export and lifecycle controls (Pause, Resume, Disconnect retain/remove, Stop using, Remove imported data)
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
  describeLocation,
  formatStageCounts,
} from './model'
import {
  useSourceActions,
  useSourceAdapters,
  useSourceRun,
  useSources,
} from './source-actions'
import { SourceMenu } from './source-menu'
import { SourceStatusTag, useOnline } from './source-status'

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

const words = (code: string) => {
  const spaced = code.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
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
              {words(event.stage)}: {words(event.disposition)}
              {event.detail ? ` — ${event.detail}` : ''}
            </span>
            {event.itemRef && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => openBelief(event.itemRef!)}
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
  outcome: string | null
}) {
  const offline = !useOnline()
  const { sync, control } = actions
  const run = useSourceRun(source.id)
  const busy = sync.isPending || control.isPending
  const latest = source.coveredIntervals.at(-1)
  const error = sync.error ?? control.error

  return (
    <div className="flex flex-col gap-3 px-4 py-4 text-[13px]">
      <h2 className="text-base font-medium text-ink">{label}</h2>
      <dl className="flex flex-col">
        <DetailsRow label="Account" startIcon={<AtSign />}>
          {source.accountRef}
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
          <DetailsRow key={stage.key} label={stage.label} startIcon={<Database />}>
            <span className="tabular-nums">{stage.value}</span>
          </DetailsRow>
        ))}
      </dl>

      <SourceErrorList
        errors={source.actionableErrors}
        busy={busy}
        onRetry={() =>
          control.mutate({ source, command: 'retry' })
        }
      />

      {source.gaps.length > 0 && (
        <div>
          <p className="font-medium text-ink">Coverage gaps</p>
          <ul className="mt-1 flex flex-col gap-0.5 text-ink-muted">
            {source.gaps.map((gap) => (
              <li key={`${gap.start}:${gap.end}`}>
                {formatDay(gap.start)} to {formatDay(gap.end)} · {gap.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {run.error && (
        <p role="alert" className="text-error-ink">
          Could not read what the last run did: {describeError(run.error)}
        </p>
      )}
      {run.data && run.data.events.length > 0 && (
        <RunEvents events={run.data.events} />
      )}

      {fileOnly && (
        <p className="text-ink-muted">
          New material arrives only as another export.
        </p>
      )}
      {outcome && (
        <p role="status" className="text-ink">
          {outcome}
        </p>
      )}
      {error && (
        <p role="alert" className="text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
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
  const sources = useSources()
  const adapters = useSourceAdapters()
  const source = sources.data?.find((item) => item.id === connectionId)
  const adapter = adapters.data?.adapters.find((a) => a.id === source?.adapter)
  const label = adapter?.label ?? source?.adapter
  const actions = useSourceActions()
  const [outcome, setOutcome] = useState<string | null>(null)
  const fileOnly = adapter?.transport === 'file_only'
  return (
    <SidePanel
      actions={
        source && label ? (
          <SourceMenu
            source={source}
            label={label}
            fileOnly={fileOnly}
            actions={actions}
            onOutcome={setOutcome}
          />
        ) : undefined
      }
      kind="Source"
      label={label ? `Source: ${label}` : 'Source'}
      onClose={onClose}
      className={className}
    >
      {source && label ? (
        <SourceBody
          source={source}
          label={label}
          fileOnly={fileOnly}
          actions={actions}
          outcome={outcome}
        />
      ) : sources.error ? (
        <p role="alert" className="px-4 py-4 text-[13px] text-error-ink">
          {describeError(sources.error)}
        </p>
      ) : (
        <p role="status" className="px-4 py-4 text-[13px] text-ink-muted">
          {sources.isPending ? 'Loading source' : 'This source is not here.'}
        </p>
      )}
    </SidePanel>
  )
}
