// SOURCING: Unified Sources surface (SPEC §1, §2, §3.5, §10; M13, M14) composing StartingChoices, SourceSetupFlow, SourceConnectionRow and ArchivePanel over lib/theorem/memory
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Cpu, Filter, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  controlSource,
  listSourceAdapters,
  listSources,
  syncSource,
} from '@/lib/theorem/memory'
import type {
  SourceAdapterView,
  SourceAdaptersResponse,
  SourceConnectResponse,
  SourceConnectionView,
  SourceControlCommand,
  SourceControlResponse,
  SourceListFilter,
  StartingPreset,
} from '@/lib/theorem/memory'
import { useGenerativeModelsMode } from '@/lib/theorem/memory-session'
import { isNotServed } from '@/lib/theorem/passthrough'
import { ArchivePanel } from './archive-panel'
import { SourceConnectionRow } from './source-detail-drawer'
import { SourceSetupFlow } from './source-setup'
import { StartingChoices } from './starting-choices'

function ActiveFilterStrip({ filter }: { filter: SourceListFilter }) {
  const labels = [
    filter.personId && 'Showing one person’s sources',
    filter.projectId && 'Showing one space’s sources',
    filter.accountRef && `Showing ${filter.accountRef}`,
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
  const pending = useGenerativeModelsMode((s) => s.pending)
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-raised px-3.5 py-2.5 text-xs">
      <div className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 font-medium text-ink">
          <Cpu aria-hidden className="size-3.5 text-ink-muted" />
          Generative models off
        </span>
        {disabled && pending.length > 0 && (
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

function SourcesListBody({
  isPending,
  error,
  sources,
  adapters,
  busy,
  runs,
  onSync,
  onControl,
  onImportNewerExport,
}: {
  isPending: boolean
  error: unknown
  sources: readonly SourceConnectionView[] | undefined
  adapters: readonly SourceAdapterView[]
  busy: boolean
  runs: Readonly<Record<string, string>>
  onSync: (source: SourceConnectionView) => void
  onControl: (
    source: SourceConnectionView,
    command: SourceControlCommand,
    retain?: boolean,
  ) => Promise<SourceControlResponse>
  onImportNewerExport: (source: SourceConnectionView) => void
}) {
  if (isPending)
    return <p className="p-3 text-xs text-ink-muted">Loading sources…</p>
  if (error) {
    return (
      <p role="alert" className="p-3 text-xs text-error-ink">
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
      {sources.map((source) => {
        const adapter = adapters.find((item) => item.id === source.adapter)
        return (
          <SourceConnectionRow
            key={source.id}
            source={source}
            label={adapter?.label ?? source.adapter}
            fileOnly={adapter?.transport === 'file_only'}
            runId={runs[source.id]}
            busy={busy}
            onSync={onSync}
            onControl={onControl}
            onImportNewerExport={onImportNewerExport}
          />
        )
      })}
    </>
  )
}

function ConnectedSourcesList({
  filter,
  adapters,
  runs,
  onRun,
  onImportNewerExport,
}: {
  filter: SourceListFilter
  adapters: readonly SourceAdapterView[]
  runs: Readonly<Record<string, string>>
  onRun: (sourceId: string, runId: string) => void
  onImportNewerExport: (source: SourceConnectionView) => void
}) {
  const queryClient = useQueryClient()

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
    mutationFn: (source: SourceConnectionView) =>
      syncSource(source.id, { expectedGrantRevision: source.grantRevision }),
    onSuccess: (res, source) => {
      onRun(source.id, res.runId)
      void refresh()
    },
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
          adapters={adapters}
          busy={syncMut.isPending || controlMut.isPending}
          runs={runs}
          onSync={(item) => syncMut.mutate(item)}
          onImportNewerExport={onImportNewerExport}
          onControl={(item, command, retain) =>
            controlMut.mutateAsync({
              source: item,
              command,
              retainAllowedHistory: retain,
            })
          }
        />
      </div>
    </section>
  )
}

/** The setup for the chosen start: what the server offers, or why it cannot be listed. */
function SourceSetupSection({
  preset,
  newer,
  uploadProjectId,
  adapters,
  onConnected,
}: {
  preset: StartingPreset
  newer: SourceConnectionView | null
  uploadProjectId?: string
  adapters: UseQueryResult<SourceAdaptersResponse>
  onConnected: (response: SourceConnectResponse) => void
}) {
  if (preset === 'start_fresh') {
    return (
      <p role="status" className="text-xs text-ink-muted">
        Nothing will be imported.{' '}
        <Link to="/" className="font-medium text-ink underline underline-offset-2">
          Start a conversation
        </Link>
      </p>
    )
  }
  if (adapters.error) {
    return (
      <p role="alert" className="text-xs text-error-ink">
        Could not list the sources: {describeError(adapters.error)}
      </p>
    )
  }
  if (!adapters.data) {
    return <p className="text-xs text-ink-muted">Loading sources…</p>
  }
  return (
    <SourceSetupFlow
      key={newer?.id ?? 'new'}
      preset={preset}
      adapters={adapters.data.adapters}
      localProcessorAvailable={adapters.data.localProcessorAvailable}
      newerExport={newer ?? undefined}
      uploadProjectId={uploadProjectId}
      onRecheck={() => void adapters.refetch()}
      onConnected={onConnected}
    />
  )
}

export function SourcesSurface({
  filter = {},
  initialPreset = 'coding_history',
  uploadProjectId,
}: {
  filter?: SourceListFilter
  initialPreset?: StartingPreset
  /** The project an uploaded chat export belongs to. */
  uploadProjectId?: string
}) {
  const queryClient = useQueryClient()
  const [preset, setPreset] = useState<StartingPreset>(initialPreset)
  const [newer, setNewer] = useState<SourceConnectionView | null>(null)
  const [runs, setRuns] = useState<Record<string, string>>({})
  const adaptersQuery = useQuery({
    queryKey: ['theorem', 'memory', 'source-adapters'],
    queryFn: listSourceAdapters,
    retry: false,
  })
  const onRun = (sourceId: string, runId: string) =>
    setRuns((prev) => ({ ...prev, [sourceId]: runId }))

  return (
    <div className="flex flex-col gap-5">
      <ActiveFilterStrip filter={filter} />
      <DeterministicModeBanner />
      <StartingChoices
        selected={preset}
        onSelect={(next) => {
          setNewer(null)
          setPreset(next)
        }}
      />
      <SourceSetupSection
        preset={preset}
        newer={newer}
        uploadProjectId={uploadProjectId}
        adapters={adaptersQuery}
        onConnected={({ connection, initialRunId }) => {
          setNewer(null)
          onRun(connection.id, initialRunId)
          void queryClient.invalidateQueries({
            queryKey: ['theorem', 'memory', 'sources'],
          })
        }}
      />
      <ConnectedSourcesList
        filter={filter}
        adapters={adaptersQuery.data?.adapters ?? []}
        runs={runs}
        onRun={onRun}
        onImportNewerExport={(source) => {
          setNewer(source)
          setPreset(source.preset === 'coding_history' ? 'coding_history' : 'full_history')
        }}
      />
      <ArchivePanel />
    </div>
  )
}
