// SOURCING: Unified Sources surface (SPEC §1, §2, §3.5, §10; M13, M14) composing StartingChoices, TransportDisclosure, SourcePreviewPanel, SourceConnectionRow, and ArchivePanel over lib/theorem/memory
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Cpu, Filter, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import { useMachinePairing } from '@/lib/machine/machine'
import { describeError } from '@/lib/theorem/client'
import {
  connectSource,
  controlSource,
  listSources,
  observeSourceRun,
  previewSource,
  syncSource,
} from '@/lib/theorem/memory'
import type {
  ProcessingMode,
  SourceConnectionView,
  SourceControlCommand,
  SourceGrants,
  SourceListFilter,
  SourcePreviewResponse,
  SourceRunEvent,
  StartingPreset,
} from '@/lib/theorem/memory'
import {
  pendingProcessorAnalyses,
  useGenerativeModelsMode,
} from '@/lib/theorem/memory-session'
import { isNotServed } from '@/lib/theorem/passthrough'
import { ArchivePanel } from './archive-panel'
import {
  DEFAULT_GRANTS,
  STARTING_CHOICES,
  resolveTransportGuard,
} from './model'
import { SourceConnectionRow } from './source-detail-drawer'
import { SourcePreviewPanel } from './source-preview-panel'
import { StartingChoices } from './starting-choices'
import { TransportDisclosure } from './transport-disclosure'

function ActiveFilterStrip({ filter }: { filter: SourceListFilter }) {
  const labels = [
    filter.personId && `Filtered by person: ${filter.personId}`,
    filter.projectId && `Filtered by project: ${filter.projectId}`,
    filter.accountRef && `Filtered by account: ${filter.accountRef}`,
  ].filter(Boolean) as string[]
  if (!labels.length) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
      <Filter aria-hidden className="size-3.5" />
      {labels.map((label) => (
        <Badge key={label} variant="outline" size="sm">
          {label}
        </Badge>
      ))}
    </div>
  )
}

function DeterministicModeBanner() {
  const disabled = useGenerativeModelsMode((s) => s.disabled)
  const setDisabled = useGenerativeModelsMode((s) => s.setDisabled)
  const pending = pendingProcessorAnalyses(disabled)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-raised px-3.5 py-2.5 text-xs">
      <div className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 font-medium text-ink">
          <Cpu aria-hidden className="size-3.5 text-ink-muted" />
          Deterministic mode (generative models disabled)
        </span>
        <span className="text-ink-muted">
          CRM tables, field edits, archive restore, and provenance history stay
          usable offline without generative models.
        </span>
        {pending.length > 0 && (
          <span className="text-ochre-ink">
            Awaiting processor: {pending.join(' · ')}
          </span>
        )}
      </div>
      <Switch
        aria-label="Disable generative models"
        checked={disabled}
        onCheckedChange={setDisabled}
      />
    </div>
  )
}

function SetupActionRow({
  guard,
  waitingLocal,
  previewPending,
  onPreview,
}: {
  guard: ReturnType<typeof resolveTransportGuard>
  waitingLocal: boolean
  previewPending: boolean
  onPreview: () => void
}) {
  return (
    <>
      {waitingLocal && (
        <p role="status" className="text-xs text-ink-muted">
          Waiting for a local processor. No data has been sent remotely.
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={guard.blocked || previewPending}
          onClick={onPreview}
        >
          {previewPending ? 'Previewing…' : 'Preview source'}
        </Button>
        {guard.reason === 'server_storage_permission_required' && (
          <span className="text-xs text-ink-muted">
            Check “Allow server storage” above to opt into hosted ingestion.
          </span>
        )}
      </div>
    </>
  )
}

function SourceSetupFlow({
  preset,
  localProcessorAvailable,
  onConnected,
}: {
  preset: StartingPreset
  localProcessorAvailable: boolean
  onConnected: () => void
}) {
  const pairing = useMachinePairing()
  const [mode, setMode] = useState<ProcessingMode>(
    pairing ? 'paired_device' : 'local_only',
  )
  const [grants, setGrants] = useState<SourceGrants>(DEFAULT_GRANTS)
  const [waitingLocal, setWaitingLocal] = useState(false)
  const [preview, setPreview] = useState<SourcePreviewResponse | null>(null)
  const [excludedItems, setExcludedItems] = useState<Set<string>>(new Set())
  const [keepUpToDate, setKeepUpToDate] = useState(false)

  const choice =
    STARTING_CHOICES.find((item) => item.preset === preset) ??
    STARTING_CHOICES[0]!
  const guard = resolveTransportGuard({
    mode,
    hasPairedDevice: Boolean(pairing),
    localProcessorAvailable,
    grants,
  })

  const previewMut = useMutation({
    mutationFn: () =>
      previewSource({
        adapter: choice.defaultAdapter,
        preset,
        deviceRef: pairing?.url,
        processingMode: mode,
        allowRemoteModel: grants.allowRemoteModel,
      }),
    onSuccess: (res) => {
      setPreview(res)
      setKeepUpToDate(false)
      setExcludedItems(
        new Set(
          res.mixedContentWarnings
            .filter((item) => item.suggestedExclusion)
            .map((item) => item.itemRef),
        ),
      )
    },
  })

  const connectMut = useMutation({
    mutationFn: () =>
      connectSource({
        previewId: preview!.previewId,
        grants: { ...grants, purposes: [...choice.defaultPurposes] },
        keepUpToDate,
        excludedItems: [...excludedItems],
        retention: 'standard',
      }),
    onSuccess: () => {
      setPreview(null)
      onConnected()
    },
  })

  const toggleExclusion = (itemRef: string) =>
    setExcludedItems((prev) => {
      const next = new Set(prev)
      if (next.has(itemRef)) next.delete(itemRef)
      else next.add(itemRef)
      return next
    })

  const error = previewMut.error ?? connectMut.error

  return (
    <>
      <TransportDisclosure
        mode={mode}
        onModeChange={(next) => {
          setWaitingLocal(false)
          setMode(next)
        }}
        pairing={pairing}
        grants={grants}
        onGrantsChange={setGrants}
        guard={guard}
        onWaitForLocal={() => setWaitingLocal(true)}
      />
      <SetupActionRow
        guard={guard}
        waitingLocal={waitingLocal}
        previewPending={previewMut.isPending}
        onPreview={() => previewMut.mutate()}
      />
      {preview && (
        <SourcePreviewPanel
          preview={preview}
          excludedItems={excludedItems}
          onToggleExclude={toggleExclusion}
          keepUpToDate={keepUpToDate}
          onKeepUpToDateChange={setKeepUpToDate}
          onConnect={() => connectMut.mutate()}
          connecting={connectMut.isPending}
          onCancel={() => setPreview(null)}
        />
      )}
      {error && (
        <p role="alert" className="text-xs text-error-ink">
          {describeError(error)}
        </p>
      )}
    </>
  )
}

function SourcesListBody({
  isPending,
  error,
  sources,
  busy,
  eventsBySource,
  onSync,
  onControl,
  onReviewAssumptions,
}: {
  isPending: boolean
  error: unknown
  sources: readonly SourceConnectionView[] | undefined
  busy: boolean
  eventsBySource: Readonly<Record<string, SourceRunEvent[]>>
  onSync: (source: SourceConnectionView) => void
  onControl: (
    source: SourceConnectionView,
    command: SourceControlCommand,
    retain?: boolean,
  ) => Promise<import('@/lib/theorem/memory').SourceControlResponse>
  onReviewAssumptions?: (source: SourceConnectionView) => void
}) {
  if (isPending)
    return <p className="p-3 text-xs text-ink-muted">Loading sources…</p>
  if (error) {
    return (
      <p className="p-3 text-xs text-ink-muted">
        {isNotServed(error)
          ? 'Native memory sources are not served by this Theorem build yet.'
          : describeError(error)}
      </p>
    )
  }
  if (!sources?.length) {
    return (
      <p className="p-3 text-xs text-ink-muted">
        No sources connected yet. Choose a starting option above when ready.
      </p>
    )
  }
  return (
    <>
      {sources.map((source) => (
        <SourceConnectionRow
          key={source.id}
          source={source}
          busy={busy}
          onSync={onSync}
          onControl={onControl}
          onReviewAssumptions={onReviewAssumptions}
          recentEvents={eventsBySource[source.id]}
        />
      ))}
    </>
  )
}

function ConnectedSourcesList({
  filter,
  onReviewAssumptions,
}: {
  filter: SourceListFilter
  onReviewAssumptions?: (source: SourceConnectionView) => void
}) {
  const queryClient = useQueryClient()
  const [eventsBySource, setEventsBySource] = useState<
    Record<string, SourceRunEvent[]>
  >({})

  const sourcesQuery = useQuery({
    queryKey: ['theorem', 'memory', 'sources', filter],
    queryFn: async () => (await listSources(filter)).sources,
    retry: (count, error) => !isNotServed(error) && count < 1,
  })

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['theorem', 'memory', 'sources'],
    })

  const syncMut = useMutation({
    mutationFn: async (source: SourceConnectionView) => {
      const res = await syncSource(source.id, {
        expectedGrantRevision: source.grantRevision,
      })
      const observed = await observeSourceRun(res.runId, 0).catch(() => null)
      if (observed?.events) {
        setEventsBySource((prev) => ({ ...prev, [source.id]: observed.events }))
      }
      return res
    },
    onSuccess: refresh,
  })

  const controlMut = useMutation({
    mutationFn: ({
      source,
      command,
      retainAllowedHistory,
    }: {
      source: SourceConnectionView
      command: SourceControlCommand
      retainAllowedHistory?: boolean
    }) =>
      controlSource(source.id, {
        command,
        ...(retainAllowedHistory !== undefined ? { retainAllowedHistory } : {}),
        basisRevision: source.grantRevision,
      }),
    onSuccess: refresh,
  })

  const error = syncMut.error ?? controlMut.error

  return (
    <section aria-label="Connected sources" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-ink">Connected sources</h3>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => void sourcesQuery.refetch()}
        >
          <RefreshCw aria-hidden className="size-3" />
          Refresh
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-error-ink">
          {describeError(error)}
        </p>
      )}
      <div className="rounded-lg border border-separator bg-raised">
        <SourcesListBody
          isPending={sourcesQuery.isPending}
          error={sourcesQuery.error}
          sources={sourcesQuery.data}
          busy={syncMut.isPending || controlMut.isPending}
          eventsBySource={eventsBySource}
          onSync={(item) => syncMut.mutate(item)}
          onControl={(item, command, retain) =>
            controlMut.mutateAsync({
              source: item,
              command,
              retainAllowedHistory: retain,
            })
          }
          onReviewAssumptions={onReviewAssumptions}
        />
      </div>
    </section>
  )
}

export function SourcesSurface({
  filter = {},
  localProcessorAvailable = true,
  onReviewAssumptions,
}: {
  filter?: SourceListFilter
  localProcessorAvailable?: boolean
  onReviewAssumptions?: (source: SourceConnectionView) => void
}) {
  const queryClient = useQueryClient()
  const [preset, setPreset] = useState<StartingPreset>('coding_history')
  return (
    <div className="flex flex-col gap-5">
      <ActiveFilterStrip filter={filter} />
      <DeterministicModeBanner />
      <StartingChoices selected={preset} onSelect={setPreset} />
      {preset !== 'start_fresh' && (
        <SourceSetupFlow
          preset={preset}
          localProcessorAvailable={localProcessorAvailable}
          onConnected={() =>
            void queryClient.invalidateQueries({
              queryKey: ['theorem', 'memory', 'sources'],
            })
          }
        />
      )}
      <ConnectedSourcesList
        filter={filter}
        onReviewAssumptions={onReviewAssumptions}
      />
      <ArchivePanel />
    </div>
  )
}
