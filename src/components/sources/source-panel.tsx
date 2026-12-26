// SOURCING: Twenty's record side panel (title, label and value rows, then what can be done), as crm/side-panel draws it for the Index; SPEC §1 & §3.1 coverage, stage counts, gaps, actionable errors, run events, Import a newer export and lifecycle controls (Pause, Resume, Disconnect retain/remove, Stop using, Remove imported data)
import {
  AlertCircle,
  AtSign,
  Calendar,
  CircleDot,
  ClipboardCheck,
  Cpu,
  Database,
  Pause,
  Play,
  RefreshCw,
  ShieldOff,
  Trash2,
  Unplug,
  Upload,
} from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { useMemoryNavigate } from '@/components/crm/navigation'
import { SidePanel } from '@/components/crm/side-panel'
import { DetailsRow } from '@/components/crm/twenty/details-row'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import type {
  SourceActionableError,
  SourceConnectionView,
  SourceControlCommand,
  SourceRunEvent,
} from '@/lib/theorem/memory'
import {
  describeControlOutcome,
  describeLocation,
  formatStageCounts,
} from './model'
import {
  useSourceActions,
  useSourceAdapters,
  useSourceRun,
  useSources,
} from './source-actions'
import { CAN_SYNC, SourceStatusTag, useOnline } from './source-status'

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
      className="flex flex-col gap-2 rounded-md border border-separator p-2.5"
    >
      <p className="font-medium text-ink">{question}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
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
}: {
  source: SourceConnectionView
  label: string
  fileOnly: boolean
}) {
  const offline = !useOnline()
  const { sync, control } = useSourceActions()
  const run = useSourceRun(source.id)
  const { openReview, openSources } = useMemoryNavigate()
  const [pending, setPending] = useState<Pending>(null)
  const [outcome, setOutcome] = useState<string | null>(null)
  const busy = sync.isPending || control.isPending
  const send = async (command: SourceControlCommand, retain?: boolean) => {
    setPending(null)
    // A refusal is shown by the mutation below.
    const res = await control
      .mutateAsync({ source, command, retainAllowedHistory: retain })
      .catch(() => undefined)
    if (res) setOutcome(describeControlOutcome(command, res))
  }
  const ask = (next: Pending) => setPending((now) => (now === next ? null : next))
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
            {source.lastSuccessAt ?? 'Not yet checked'}
            {offline ? ' (offline — last known coverage)' : ''}
          </span>
        </DetailsRow>
        {latest && (
          <DetailsRow label="Covered" startIcon={<Calendar />}>
            {latest.start} – {latest.end}
          </DetailsRow>
        )}
        {source.nextCheckAt && (
          <DetailsRow label="Next check" startIcon={<Calendar />}>
            {source.nextCheckAt}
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
        onRetry={() => void send('retry')}
      />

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

      {run.error && (
        <p role="alert" className="text-error-ink">
          Could not read what the last run did: {describeError(run.error)}
        </p>
      )}
      {run.data && run.data.events.length > 0 && (
        <RunEvents events={run.data.events} />
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-t border-separator pt-3">
        <Button
          size="xs"
          disabled={busy || !CAN_SYNC.has(source.status)}
          onClick={() => sync.mutate(source)}
        >
          <RefreshCw aria-hidden />
          Sync
        </Button>
        {fileOnly && (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => openSources(`newer:${source.id}`)}
          >
            <Upload aria-hidden />
            Import a newer export
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={openReview}>
          <ClipboardCheck aria-hidden />
          Review assumptions
        </Button>
        <span className="basis-full" />
        {source.status === 'paused' ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void send('resume')}>
            <Play aria-hidden />
            Resume
          </Button>
        ) : (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void send('pause')}>
            <Pause aria-hidden />
            Pause
          </Button>
        )}
        <Button size="xs" variant="outline" disabled={busy} onClick={() => ask('disconnect')}>
          <Unplug aria-hidden />
          Disconnect
        </Button>
        <Button size="xs" variant="outline" disabled={busy} onClick={() => ask('stop_using')}>
          <ShieldOff aria-hidden />
          Stop using
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-error-ink hover:text-error-ink"
          disabled={busy}
          onClick={() => ask('remove_imported_data')}
        >
          <Trash2 aria-hidden />
          Remove imported data
        </Button>
      </div>

      {pending === 'disconnect' && (
        <ConfirmRegion
          label="Disconnect options"
          question={`Disconnect ${label}: what should happen to previously allowed history?`}
        >
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void send('disconnect', true)}>
            Retain allowed history
          </Button>
          <Button size="xs" variant="destructive" disabled={busy} onClick={() => void send('disconnect', false)}>
            Remove its contributions
          </Button>
        </ConfirmRegion>
      )}
      {(pending === 'stop_using' || pending === 'remove_imported_data') && (
        <ConfirmRegion label="Confirm" question={CONFIRMATIONS[pending].question}>
          <Button size="xs" variant="destructive" disabled={busy} onClick={() => void send(pending)}>
            {CONFIRMATIONS[pending].yes}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
        </ConfirmRegion>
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
  return (
    <SidePanel
      kind="Source"
      label={label ? `Source: ${label}` : 'Source'}
      onClose={onClose}
      className={className}
    >
      {source && label ? (
        <SourceBody
          source={source}
          label={label}
          fileOnly={adapter?.transport === 'file_only'}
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
