// SOURCING: the CRM table frame (crm/table-frame, TanStack Table V9) after Twenty's record table, one row per connected source, opening in the side panel (./source-panel) and acted on by its menu (./source-menu); the stacked-card first run (./onboarding-card) around SourceSetupFlow; the archive sections (./archive-panel) in the view's options menu, in the app's Dialog; coss Menu; the ported Twenty InlineBanner and SkeletonLine; @tanstack/react-query over lib/theorem/memory
import { useRef } from 'react'
import { releaseUnder, useHeld } from '@/components/crm/held-state'
import { useOnline } from '@/components/crm/use-online'
import { useQueryClient } from '@tanstack/react-query'
import {
  AtSign,
  Calendar,
  CircleDot,
  Cpu,
  CloudOff,
  Download,
  Filter,
  FolderInput,
  Inbox,
  PauseCircle,
  Plug,
  Plus,
  RefreshCw,
  Upload,
  Zap,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { MenuItem } from '@/components/coss/menu'
import { formatDay } from '@/components/crm/belief-model'
import { useCrmPanelItem, useMemoryNavigate } from '@/components/crm/navigation'
import { useKeepFocus } from '@/components/crm/focus-origin'
import { ListTable, PageHeader } from '@/components/crm/table-frame'
import type { ListColumn } from '@/components/crm/table-frame'
import { InlineBanner } from '@/components/crm/twenty/inline-banner'
import { SkeletonLine } from '@/components/crm/twenty/skeleton-line'
import { Tag } from '@/components/crm/twenty/tag'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { describeError } from '@/lib/theorem/client'
import type {
  SourceAdapterView,
  SourceConnectionView,
  SourceListFilter,
  StartingPreset,
} from '@/lib/theorem/memory'
import { isNotServed } from '@/lib/theorem/passthrough'
import { ExportArchiveSection, RestoreArchiveSection } from './archive-panel'
import {
  SOURCE_TROUBLE,
  describeAccount,
  describeLocation,
  formatStageCounts,
  parsePreset,
} from './model'
import { OnboardingCard, STEPS } from './onboarding-card'
import {
  noteRun,
  sourceKey,
  useSourceActions,
  useSourceAdapters,
  useSourceRun,
  useSources,
} from './source-actions'
import { SurvivingRecords } from './surviving-records'
import { SourceMenu } from './source-menu'
import type { SourceOutcome } from './source-menu'
import { SourceSetupFlow } from './source-setup'
import { SourceStatusTag } from './source-status'

/**
 * What the view's address asks for, after `default:sources`: a starting
 * choice to add with, `person:<id>` to narrow the list, `newer:<sourceId>`
 * to import a newer export, or nothing.
 */
export function readRequest(request: string) {
  const at = request.indexOf(':')
  const head = at < 0 ? request : request.slice(0, at)
  const rest = at < 0 ? '' : request.slice(at + 1)
  return {
    preset: parsePreset(head),
    newerId: head === 'newer' ? rest : undefined,
    filter: (head === 'person' && rest
      ? { personId: rest }
      : {}) as SourceListFilter,
  }
}

const FILTERS = [
  { label: 'All sources', keeps: () => true },
  {
    label: 'Active',
    keeps: (s: SourceConnectionView) => s.status === 'active',
  },
  {
    label: 'Paused',
    keeps: (s: SourceConnectionView) => s.status === 'paused',
  },
  {
    label: 'Needs attention',
    keeps: (s: SourceConnectionView) =>
      s.actionableErrors.length > 0 || s.status === 'error',
  },
  {
    label: 'Disconnected or stopped',
    keeps: (s: SourceConnectionView) =>
      s.status === 'disconnected' || s.status === 'stopped',
  },
]

/** The last card: what the run has done with what it read. */
function Arriving({
  sourceId,
  onDone,
}: {
  sourceId: string
  onDone: () => void
}) {
  const source = useSources().data?.find((s) => sourceKey(s) === sourceId)
  const run = useSourceRun(source)
  return (
    <OnboardingCard
      {...STEPS.arrive}
      help={
        run.data?.completed
          ? 'Everything read has been dealt with.'
          : 'You can leave; this carries on without you.'
      }
    >
      {run.error ? (
        <p role="alert" className="text-xs text-error-ink">
          Could not read what the run did: {describeError(run.error)}
        </p>
      ) : !source ? (
        <SkeletonLine label="Waiting for the first records" />
      ) : (
        <dl
          role="status"
          className="grid grid-cols-3 gap-2 text-center text-xs text-ink-muted"
        >
          {formatStageCounts(source.counts)
            .filter((stage) => stage.value > 0)
            .map((stage) => (
              <div key={stage.key} className="flex flex-col">
                <dd className="text-base font-medium text-ink tabular-nums">
                  {stage.value}
                </dd>
                <dt>{stage.label}</dt>
              </div>
            ))}
        </dl>
      )}
      <Button size="sm" className="self-center" onClick={onDone}>
        See your sources
      </Button>
    </OnboardingCard>
  )
}

/** The cards from what to bring to watching it arrive. */
function Onboarding({
  start,
  newer,
  onArriving,
  onDone,
}: {
  start: StartingPreset | undefined
  newer: SourceConnectionView | undefined
  onArriving: (sourceId: string) => void
  /** Skipped: back to the list. */
  onDone: () => void
}) {
  const adapters = useSourceAdapters()
  const { project } = useActiveProject()
  const queryClient = useQueryClient()
  const [preset, setPreset] = useHeld<StartingPreset>(
    'setup:preset',
    start ??
      (newer && newer.preset !== 'coding_history'
        ? 'full_history'
        : 'coding_history'),
  )
  if (!adapters.data)
    return (
      <OnboardingCard
        {...STEPS.bring}
        help="Choose what Theorem may learn from."
        onSkip={onDone}
      >
        {adapters.error ? (
          <p role="alert" className="text-xs text-error-ink">
            Could not list the sources: {describeError(adapters.error)}
          </p>
        ) : (
          <SkeletonLine label="Loading sources" />
        )}
      </OnboardingCard>
    )
  return (
    <SourceSetupFlow
      key={newer?.id ?? 'new'}
      preset={preset}
      onPreset={setPreset}
      adapters={adapters.data.adapters}
      localProcessorAvailable={adapters.data.localProcessorAvailable}
      newerExport={newer}
      uploadProjectId={project?.projectId}
      onRecheck={() => void adapters.refetch()}
      onSkip={onDone}
      onConnected={({ connection, initialRunId }) => {
        releaseUnder('setup:')
        noteRun(sourceKey(connection), initialRunId)
        onArriving(sourceKey(connection))
        void queryClient.invalidateQueries({
          queryKey: ['theorem', 'memory', 'sources'],
        })
      }}
    />
  )
}

function ArchiveDialog({
  open,
  onClose,
}: {
  open: 'export' | 'restore' | undefined
  onClose: () => void
}) {
  return (
    <Dialog
      open={Boolean(open)}
      onOpenChange={(next) => {
        if (next) return
        // What is closed is not brought back.
        releaseUnder('archive:')
        onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {open === 'restore'
              ? 'Restore from an archive'
              : 'Export an archive'}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-xs">
          {open === 'export' && <ExportArchiveSection />}
          {open === 'restore' && <RestoreArchiveSection />}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const covers = (source: SourceConnectionView) => {
  const latest = source.coveredIntervals.at(-1)
  return latest
    ? `${formatDay(latest.start)} to ${formatDay(latest.end)}`
    : 'Nothing yet'
}

/** A run still going, said in the row; one that cannot be read, said too. */
function RunState({ source }: { source: SourceConnectionView }) {
  const run = useSourceRun(source)
  if (run.error)
    return (
      <span className="truncate text-xs text-error-ink">
        Run log unavailable
      </span>
    )
  if (!run.data || run.data.completed) return null
  return <span className="text-xs text-ink-muted">Reading now</span>
}

function StateCell({ source }: { source: SourceConnectionView }) {
  const [problem] = source.actionableErrors
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 align-middle">
      <SourceStatusTag status={source.status} />
      <RunState source={source} />
      {problem && (
        <span className="basis-full text-xs break-words whitespace-normal text-error-ink">
          {problem.message ?? SOURCE_TROUBLE}
        </span>
      )}
    </span>
  )
}

function Day({ at, none }: { at: string | null | undefined; none: string }) {
  return (
    <span className="text-ink-muted tabular-nums">
      {at ? formatDay(at) : none}
    </span>
  )
}

function useColumns(
  adapters: readonly SourceAdapterView[],
  actions: ReturnType<typeof useSourceActions>,
  onOutcome: (outcome: SourceOutcome) => void,
) {
  const { openSource } = useMemoryNavigate()
  const adapterOf = (s: SourceConnectionView) =>
    adapters.find((a) => a.id === s.adapter)
  const nameOf = (s: SourceConnectionView) => adapterOf(s)?.label ?? s.adapter
  const number = (value: number) => (
    <span className="tabular-nums">{value}</span>
  )
  const columns: ListColumn<SourceConnectionView>[] = [
    {
      key: 'source',
      label: 'Source',
      icon: Plug,
      width: 160,
      text: nameOf,
      sort: nameOf,
      cell: (source) => (
        <button
          type="button"
          onClick={() => openSource(sourceKey(source))}
          className="max-w-full truncate rounded-sm text-start font-medium text-ink outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
        >
          {nameOf(source)}
        </button>
      ),
    },
    {
      key: 'account',
      label: 'Account',
      icon: AtSign,
      width: 150,
      sort: (s) => s.accountRef ?? '',
      cell: (s) => <Tag tone="neutral">{describeAccount(s.accountRef)}</Tag>,
    },
    {
      key: 'state',
      label: 'State',
      icon: CircleDot,
      width: 160,
      narrow: 'line',
      sort: (s) => s.status,
      cell: (s) => <StateCell source={s} />,
    },
    {
      key: 'checked',
      label: 'Last checked',
      icon: Calendar,
      narrow: 'inline',
      width: 115,
      sort: (s) => s.lastSuccessAt ?? '',
      cell: (s) => <Day at={s.lastSuccessAt} none="Not yet checked" />,
    },
    {
      key: 'next',
      label: 'Next check',
      icon: Calendar,
      narrow: 'inline',
      width: 105,
      sort: (s) => s.nextCheckAt ?? '',
      cell: (s) => <Day at={s.nextCheckAt} none="None set" />,
    },
    {
      key: 'location',
      label: 'Read on',
      icon: Cpu,
      width: 110,
      sort: (s) => s.processingLocation,
      cell: (s) => (
        <span className="break-words whitespace-normal text-ink-muted">
          {describeLocation(s.processingLocation)}
        </span>
      ),
    },
    {
      key: 'covers',
      label: 'Covers',
      icon: Calendar,
      narrow: 'inline',
      width: 150,
      sort: (s) => s.coveredIntervals.at(-1)?.end ?? '',
      cell: (s) => (
        <span className="break-words whitespace-normal text-ink-muted tabular-nums">
          {covers(s)}
        </span>
      ),
    },
    {
      key: 'filed',
      label: 'Filed',
      icon: Inbox,
      narrow: 'inline',
      width: 66,
      sort: (s) => s.counts.filed,
      cell: (s) => number(s.counts.filed),
    },
    {
      key: 'held',
      label: 'Held',
      icon: PauseCircle,
      narrow: 'inline',
      width: 66,
      sort: (s) => s.counts.held,
      cell: (s) => number(s.counts.held),
    },
    {
      key: 'actions',
      label: 'Actions',
      icon: Zap,
      width: 44,
      quiet: true,
      pinned: true,
      cell: (source) => (
        <SourceMenu
          source={source}
          label={nameOf(source)}
          fileOnly={adapterOf(source)?.transport === 'file_only'}
          actions={actions}
          onOutcome={onOutcome}
        />
      ),
    },
  ]
  return columns
}

function SourceOptions({
  onArchive,
  onRefresh,
}: {
  onArchive: (which: 'export' | 'restore') => void
  onRefresh: () => void
}) {
  return (
    <>
      <MenuItem onClick={() => onArchive('export')}>
        <Download aria-hidden />
        Export an archive…
      </MenuItem>
      <MenuItem onClick={() => onArchive('restore')}>
        <Upload aria-hidden />
        Restore from an archive…
      </MenuItem>
      <MenuItem onClick={onRefresh}>
        <RefreshCw aria-hidden />
        Refresh
      </MenuItem>
    </>
  )
}

/** What is worth knowing before reading the list. */
function Notices({
  narrowed,
  outcome,
  error,
}: {
  /** The list is of one person's sources. */
  narrowed: boolean
  outcome: SourceOutcome | undefined
  error: unknown
}) {
  const online = useOnline()
  const { openSources } = useMemoryNavigate()
  return (
    <div className="flex shrink-0 flex-col gap-1 px-3 py-1 empty:hidden">
      {!online && (
        <InlineBanner icon={<CloudOff />} tone="attention">
          You are offline. Showing what was read last.
        </InlineBanner>
      )}
      {narrowed && (
        <InlineBanner
          icon={<Filter />}
          action={
            <Button size="xs" variant="outline" onClick={() => openSources()}>
              Show all
            </Button>
          }
        >
          Showing one person’s sources
        </InlineBanner>
      )}
      {outcome && (
        <InlineBanner>
          {outcome.words}
          <SurvivingRecords records={outcome.surviving} paired={outcome.paired} />
        </InlineBanner>
      )}
      {Boolean(error) && (
        <InlineBanner tone="error">{describeError(error)}</InlineBanner>
      )}
    </div>
  )
}

function ListFailure({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => void
}) {
  // Asking again cannot help a server that has no such thing.
  const absent = isNotServed(error)
  return (
    <div className="px-3 py-3">
      <InlineBanner
        tone="error"
        action={
          absent ? undefined : (
            <Button data-retry size="xs" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          )
        }
      >
        {absent
          ? 'This server does not support imports.'
          : describeError(error)}
      </InlineBanner>
    </div>
  )
}

/** The first run, or one more source: the cards, or what the last one reads. */
function Adding({
  arriving,
  onRestore,
  ...cards
}: Parameters<typeof Onboarding>[0] & {
  arriving: string | undefined
  /** Offered only while there is nothing here yet. */
  onRestore: (() => void) | undefined
}) {
  if (arriving)
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Arriving sourceId={arriving} onDone={cards.onDone} />
      </div>
    )
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <Onboarding {...cards} />
      {/* Restoring into an empty memory is part of starting. */}
      {onRestore && (
        <div className="flex justify-center pb-6">
          <Button size="xs" variant="ghost" onClick={onRestore}>
            Restore from an archive instead
          </Button>
        </div>
      )}
    </div>
  )
}

function SourceList({
  rows,
  adapters,
  actions,
  options,
  onOutcome,
}: {
  rows: readonly SourceConnectionView[]
  adapters: readonly SourceAdapterView[]
  actions: ReturnType<typeof useSourceActions>
  options: ReactNode
  onOutcome: (outcome: SourceOutcome) => void
}) {
  const columns = useColumns(adapters, actions, onOutcome)
  const openId = useCrmPanelItem('source:')
  const { openSource } = useMemoryNavigate()
  return (
    <ListTable
      label="sources"
      rows={rows}
      rowId={sourceKey}
      rowLabel={(s) => describeAccount(s.accountRef)}
      columns={columns}
      filters={FILTERS}
      openId={openId}
      onOpen={(s) => openSource(sourceKey(s))}
      options={options}
      empty={
        <p className="px-3 py-3 text-ink-muted">No sources connected yet.</p>
      }
    />
  )
}

/** Where the cards are up to, and whether they stand in for the list. */
function useAdding(request: string, sources: ReturnType<typeof useSources>) {
  const { preset, newerId, filter } = readRequest(request)
  const { openSources } = useMemoryNavigate()
  const [skipped, setSkipped] = useHeld('sources:skipped', false)
  // Held here: the first connection fills the list the cards stand in for.
  const [arriving, setArriving] = useHeld<string | undefined>(
    'sources:arriving',
    undefined,
  )
  const newer = sources.data?.find((s) => sourceKey(s) === newerId)
  const firstRun = sources.data?.length === 0 && !skipped && !filter.personId
  const done = () => {
    releaseUnder('setup:')
    setSkipped(true)
    setArriving(undefined)
    if (request) openSources()
  }
  return {
    preset,
    newer,
    firstRun,
    arriving,
    setArriving,
    done,
    adding: Boolean(preset || newer || arriving) || firstRun,
  }
}

/** Loading, the failure, the first-run cards or the list: one at a time. */
function SourcesBody({
  request,
  sources,
  cards,
  adapters,
  actions,
  onOutcome,
  onArchive,
}: {
  request: string
  sources: ReturnType<typeof useSources>
  cards: ReturnType<typeof useAdding>
  adapters: readonly SourceAdapterView[]
  actions: ReturnType<typeof useSourceActions>
  onOutcome: (outcome: SourceOutcome) => void
  onArchive: (mode: 'export' | 'restore') => void
}) {
  if (sources.isPending)
    return (
      <div className="px-3 py-3">
        <SkeletonLine label="Loading sources" />
      </div>
    )
  if (sources.error)
    return (
      <ListFailure
        error={sources.error}
        onRetry={() => void sources.refetch()}
      />
    )
  if (cards.adding)
    return (
      <Adding
        key={request}
        start={cards.preset}
        newer={cards.newer}
        arriving={cards.arriving}
        onArriving={cards.setArriving}
        onDone={cards.done}
        onRestore={cards.firstRun ? () => onArchive('restore') : undefined}
      />
    )
  return (
    <SourceList
      rows={sources.data ?? []}
      adapters={adapters}
      actions={actions}
      onOutcome={onOutcome}
      options={
        <SourceOptions
          onArchive={onArchive}
          onRefresh={() => void sources.refetch()}
        />
      }
    />
  )
}

export function SourcesView({ request = '' }: { request?: string }) {
  const section = useRef<HTMLElement>(null)
  useKeepFocus(section)
  const { filter } = readRequest(request)
  const sources = useSources(filter)
  const adapters = useSourceAdapters()
  const actions = useSourceActions()
  const { openSources } = useMemoryNavigate()
  const [archive, setArchive] = useHeld<'export' | 'restore' | undefined>(
    'sources:archive',
    undefined,
  )
  const [outcome, setOutcome] = useHeld<
    SourceOutcome | undefined
  >('sources:outcome', undefined)
  const cards = useAdding(request, sources)
  const { adding } = cards

  return (
    <section
      ref={section}
      aria-label="Sources"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <PageHeader icon={<FolderInput aria-hidden />} title="Sources">
        {!adding && !isNotServed(sources.error) && (
          <Button size="sm" onClick={() => openSources('coding_history')}>
            <Plus aria-hidden />
            Add source
          </Button>
        )}
      </PageHeader>
      <Notices
        narrowed={Boolean(filter.personId)}
        outcome={outcome}
        error={actions.sync.error ?? actions.control.error}
      />
      {sources.pairedError && (
        <p role="alert" className="px-4 py-2 text-xs text-error-ink">
          Local Sources are unavailable. Check the node in Platinum and pair again in Settings.
        </p>
      )}
      <SourcesBody
        request={request}
        sources={sources}
        cards={cards}
        adapters={adapters.data?.adapters ?? []}
        actions={actions}
        onOutcome={setOutcome}
        onArchive={setArchive}
      />
      <ArchiveDialog open={archive} onClose={() => setArchive(undefined)} />
    </section>
  )
}
