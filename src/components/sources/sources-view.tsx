// SOURCING: the CRM table frame (crm/table-frame) after Twenty's record table, one row per connected source, opening in the side panel (./source-panel); the stacked-card first run (./onboarding-card) around StartingChoices and SourceSetupFlow; the archive sections (./archive-panel) in the view's options menu, in the app's Dialog; coss Menu; @tanstack/react-query over lib/theorem/memory
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AtSign,
  Calendar,
  CircleDot,
  Cpu,
  Database,
  Download,
  Filter,
  FolderInput,
  Plug,
  Plus,
  RefreshCw,
  Upload,
  Zap,
} from 'lucide-react'
import { useState } from 'react'
import { MenuCheckboxItem, MenuItem } from '@/components/coss/menu'
import { useMemoryNavigate, useCrmPanelItem } from '@/components/crm/navigation'
import { ListTable, PageHeader } from '@/components/crm/table-frame'
import type { ListColumn } from '@/components/crm/table-frame'
import { Tag } from '@/components/crm/twenty/tag'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useActiveProject } from '@/components/shell/projects'
import { describeError } from '@/lib/theorem/client'
import type {
  SourceAdapterView,
  SourceConnectionView,
  SourceListFilter,
  StartingPreset,
} from '@/lib/theorem/memory'
import { useGenerativeModelsMode } from '@/lib/theorem/memory-session'
import { isNotServed } from '@/lib/theorem/passthrough'
import { ExportArchiveSection, RestoreArchiveSection } from './archive-panel'
import { describeLocation, parsePreset } from './model'
import { OnboardingCard, STEPS } from './onboarding-card'
import {
  noteRun,
  useSourceActions,
  useSourceAdapters,
  useSources,
} from './source-actions'
import { SourceSetupFlow } from './source-setup'
import { CAN_SYNC, SourceStatusTag, useOnline } from './source-status'
import { StartingChoices } from './starting-choices'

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

const NEEDS_ATTENTION = (s: SourceConnectionView) =>
  s.actionableErrors.length > 0 || s.status === 'error'

const FILTERS = [
  { label: 'All sources', keeps: () => true },
  { label: 'Active', keeps: (s: SourceConnectionView) => s.status === 'active' },
  { label: 'Paused', keeps: (s: SourceConnectionView) => s.status === 'paused' },
  { label: 'Needs attention', keeps: NEEDS_ATTENTION },
  {
    label: 'Disconnected or stopped',
    keeps: (s: SourceConnectionView) =>
      s.status === 'disconnected' || s.status === 'stopped',
  },
]

/** The cards from choosing how to start to connecting. */
function Onboarding({
  start,
  newer,
  onConnected,
}: {
  /** A choice already made opens at the second card. */
  start: StartingPreset | undefined
  newer: SourceConnectionView | undefined
  onConnected: () => void
}) {
  const adapters = useSourceAdapters()
  const { project } = useActiveProject()
  const [preset, setPreset] = useState<StartingPreset>(
    start ??
      (newer
        ? newer.preset === 'coding_history'
          ? 'coding_history'
          : 'full_history'
        : 'coding_history'),
  )
  const [adding, setAdding] = useState(Boolean(start || newer))

  if (!adding || preset === 'start_fresh')
    return (
      <OnboardingCard
        {...STEPS.choose}
        help="You decide what Theorem may read before anything is read."
        later={[STEPS.add, STEPS.check]}
      >
        <StartingChoices selected={preset} onSelect={setPreset} />
        {preset === 'start_fresh' ? (
          <p role="status" className="text-xs text-ink-muted">
            Nothing will be imported.{' '}
            <Link to="/" className="font-medium text-ink underline underline-offset-2">
              Start a conversation
            </Link>
          </p>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="self-center"
            onClick={() => setAdding(true)}
          >
            Next
          </Button>
        )}
      </OnboardingCard>
    )
  const back = (
    <Button
      size="xs"
      variant="ghost"
      className="mx-auto mb-6"
      onClick={() => setAdding(false)}
    >
      Back to how to start
    </Button>
  )
  if (adapters.error || !adapters.data)
    return (
      <OnboardingCard {...STEPS.add} help="Choose where it is read, and from what.">
        {adapters.error ? (
          <p role="alert" className="text-xs text-error-ink">
            Could not list the sources: {describeError(adapters.error)}
          </p>
        ) : (
          <p className="text-xs text-ink-muted">Loading sources…</p>
        )}
      </OnboardingCard>
    )
  return (
    <div className="flex flex-col">
      <SourceSetupFlow
        key={`${preset}:${newer?.id ?? 'new'}`}
        preset={preset}
        adapters={adapters.data.adapters}
        localProcessorAvailable={adapters.data.localProcessorAvailable}
        newerExport={newer}
        uploadProjectId={project?.projectId}
        onRecheck={() => void adapters.refetch()}
        onConnected={({ connection, initialRunId }) => {
          noteRun(connection.id, initialRunId)
          onConnected()
        }}
      />
      {back}
    </div>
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
    <Dialog open={Boolean(open)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {open === 'restore' ? 'Restore from an archive' : 'Export an archive'}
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

function useColumns(
  adapters: readonly SourceAdapterView[],
  actions: ReturnType<typeof useSourceActions>,
) {
  const { openSource, openSources } = useMemoryNavigate()
  const offline = !useOnline()
  const nameOf = (s: SourceConnectionView) =>
    adapters.find((a) => a.id === s.adapter)?.label ?? s.adapter
  const busy = actions.sync.isPending || actions.control.isPending
  const columns: ListColumn<SourceConnectionView>[] = [
    {
      key: 'source',
      label: 'Source',
      icon: Plug,
      width: 180,
      text: nameOf,
      sort: nameOf,
      cell: (source) => (
        <button
          type="button"
          onClick={() => openSource(source.id)}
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
      sort: (s) => s.accountRef,
      cell: (s) => <Tag tone="neutral">{s.accountRef}</Tag>,
    },
    {
      key: 'status',
      label: 'Status',
      icon: CircleDot,
      width: 140,
      sort: (s) => s.status,
      cell: (s) => (
        <span className="flex items-center gap-1">
          <SourceStatusTag status={s.status} />
          {s.actionableErrors.length > 0 && (
            <span className="truncate text-xs text-error-ink">
              {s.actionableErrors[0]!.message}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'where',
      label: 'Read on',
      icon: Cpu,
      width: 140,
      sort: (s) => describeLocation(s.processingLocation),
      cell: (s) => (
        <span className="text-ink-muted">
          {describeLocation(s.processingLocation)}
        </span>
      ),
    },
    {
      key: 'checked',
      label: 'Last check',
      icon: Calendar,
      width: 130,
      sort: (s) => s.lastSuccessAt ?? '',
      cell: (s) => (
        <span className="text-ink-muted tabular-nums">
          {s.lastSuccessAt
            ? new Date(s.lastSuccessAt).toLocaleDateString()
            : 'Not yet checked'}
          {offline ? ' (offline)' : ''}
        </span>
      ),
    },
    {
      key: 'records',
      label: 'Records',
      icon: Database,
      width: 90,
      sort: (s) => s.counts.read,
      cell: (s) => <span className="tabular-nums">{s.counts.read}</span>,
    },
    {
      key: 'actions',
      label: 'Actions',
      icon: Zap,
      width: 250,
      quiet: true,
      cell: (source) => (
        <span className="flex items-center justify-end gap-1">
          {adapters.find((a) => a.id === source.adapter)?.transport ===
            'file_only' && (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => openSources(`newer:${source.id}`)}
            >
              <Upload aria-hidden />
              Import a newer export
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy || !CAN_SYNC.has(source.status)}
            onClick={() => actions.sync.mutate(source)}
          >
            <RefreshCw aria-hidden />
            Sync
          </Button>
        </span>
      ),
    },
  ]
  return columns
}

export function SourcesView({ request = '' }: { request?: string }) {
  const { preset, newerId, filter } = readRequest(request)
  const queryClient = useQueryClient()
  const sources = useSources(filter)
  const adapters = useSourceAdapters()
  const actions = useSourceActions()
  const openId = useCrmPanelItem('source:')
  const { openSource, openSources } = useMemoryNavigate()
  const [archive, setArchive] = useState<'export' | 'restore'>()
  const modelsOff = useGenerativeModelsMode((s) => s.disabled)
  const setModelsOff = useGenerativeModelsMode((s) => s.setDisabled)
  const pending = useGenerativeModelsMode((s) => s.pending)
  const columns = useColumns(adapters.data?.adapters ?? [], actions)
  const rows = sources.data ?? []
  const newer = rows.find((s) => s.id === newerId)
  const adding = Boolean(preset || newer)
  const error = actions.sync.error ?? actions.control.error
  const connected = () => {
    openSources()
    void queryClient.invalidateQueries({
      queryKey: ['theorem', 'memory', 'sources'],
    })
  }
  const options = (
    <>
      <MenuItem onClick={() => setArchive('export')}>
        <Download aria-hidden />
        Export an archive…
      </MenuItem>
      <MenuItem onClick={() => setArchive('restore')}>
        <Upload aria-hidden />
        Restore from an archive…
      </MenuItem>
      <MenuItem onClick={() => void sources.refetch()}>
        <RefreshCw aria-hidden />
        Refresh
      </MenuItem>
      <MenuCheckboxItem
        variant="switch"
        checked={modelsOff}
        onCheckedChange={setModelsOff}
      >
        Generative models off
      </MenuCheckboxItem>
    </>
  )

  return (
    <section
      aria-label="Sources"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      <PageHeader icon={<FolderInput aria-hidden />} title="Sources">
        <Button size="sm" onClick={() => openSources('coding_history')}>
          <Plus aria-hidden />
          Add source
        </Button>
      </PageHeader>
      {(filter.personId || (modelsOff && pending.length > 0) || error) && (
        <div className="flex shrink-0 flex-col gap-1 border-b border-separator px-3 py-1.5 text-xs">
          {filter.personId && (
            <span className="flex items-center gap-1.5 text-ink-muted">
              <Filter aria-hidden className="size-3.5" />
              Showing one person’s sources
              <Button size="xs" variant="ghost" onClick={() => openSources()}>
                Show all
              </Button>
            </span>
          )}
          {modelsOff && pending.length > 0 && (
            <span className="text-ochre-ink">
              Awaiting processor: {pending.join(' · ')}
            </span>
          )}
          {error && (
            <p role="alert" className="text-error-ink">
              {describeError(error)}
            </p>
          )}
        </div>
      )}
      {adding ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {rows.length > 0 && (
            <div className="flex justify-end px-3 pt-2">
              <Button size="xs" variant="ghost" onClick={() => openSources()}>
                Back to the list
              </Button>
            </div>
          )}
          <Onboarding
            key={request}
            start={preset}
            newer={newer}
            onConnected={connected}
          />
        </div>
      ) : sources.isPending ? (
        <p role="status" className="px-3 py-3 text-[13px] text-ink-muted">
          Loading sources…
        </p>
      ) : sources.error ? (
        <p role="alert" className="px-3 py-3 text-[13px] text-error-ink">
          {isNotServed(sources.error)
            ? 'Native memory sources are not served by this Theorem build yet.'
            : describeError(sources.error)}
        </p>
      ) : (
        <ListTable
          label="sources"
          rows={rows}
          rowId={(s) => s.id}
          rowLabel={(s) => s.accountRef}
          columns={columns}
          filters={FILTERS}
          openId={openId}
          onOpen={(s) => openSource(s.id)}
          options={options}
          empty={
            <div className="overflow-y-auto">
              <Onboarding start={undefined} newer={undefined} onConnected={connected} />
            </div>
          }
        />
      )}
      <ArchiveDialog open={archive} onClose={() => setArchive(undefined)} />
    </section>
  )
}
