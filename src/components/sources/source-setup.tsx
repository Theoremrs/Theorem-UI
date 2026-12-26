// SOURCING: SPEC §1 & §2 source setup over lib/theorem/memory (adapter list, preview, connect), lib/theorem/imports uploadFile (the existing chat upload client), coss Input and Checkbox
import { useMutation } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { useMachinePairing } from '@/lib/machine/machine'
import { describeError } from '@/lib/theorem/client'
import { uploadFile } from '@/lib/theorem/imports'
import { connectSource, previewSource } from '@/lib/theorem/memory'
import type {
  ProcessingMode,
  SourceAdapterView,
  SourceConnectResponse,
  SourceGrants,
  SourcePreviewRequest,
  SourcePreviewResponse,
  StartingPreset,
} from '@/lib/theorem/memory'
import {
  DEFAULT_GRANTS,
  STARTING_CHOICES,
  adaptersForPreset,
  effectiveAllowRemoteModel,
  parseRoots,
  resolveTransportGuard,
  validateConnectGuard,
} from './model'
import { SourcePreviewPanel } from './source-preview-panel'
import { TransportDisclosure } from './transport-disclosure'

/** What "Import a newer export" starts from: the source already connected. */
export interface NewerExport {
  readonly adapter: string
  readonly accountRef: string
}

interface Selection {
  account: string
  folders: string
  since: string
  until: string
  file: File | undefined
}

function AdapterChoice({
  adapters,
  chosen,
  onChoose,
}: {
  adapters: readonly SourceAdapterView[]
  chosen: string | undefined
  onChoose: (id: string) => void
}) {
  if (!adapters.length) {
    return (
      <p className="text-xs text-ink-muted">
        This Theorem offers no source for that choice.
      </p>
    )
  }
  return (
    <div role="group" aria-label="Source" className="flex flex-col gap-1 text-xs">
      {adapters.map((adapter) => (
        <div key={adapter.id} className="flex items-center gap-2">
          <input
            type="radio"
            name="source-adapter"
            aria-label={adapter.label}
            disabled={!adapter.available}
            checked={chosen === adapter.id}
            onChange={() => onChoose(adapter.id)}
          />
          <span className="font-medium text-ink">{adapter.label}</span>
          {!adapter.available && adapter.unavailableReason && (
            <span className="text-ink-muted">{adapter.unavailableReason}</span>
          )}
        </div>
      ))}
    </div>
  )
}

function SelectionFields({
  selection,
  onChange,
  showFolders,
  showFile,
}: {
  selection: Selection
  onChange: (next: Partial<Selection>) => void
  showFolders: boolean
  showFile: boolean
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Input
        size="sm"
        aria-label="Account"
        placeholder="Account"
        value={selection.account}
        onChange={(e) => onChange({ account: e.target.value })}
      />
      {showFolders && (
        <Input
          size="sm"
          aria-label="Folders to read"
          placeholder="Folders to read, separated by commas"
          value={selection.folders}
          onChange={(e) => onChange({ folders: e.target.value })}
        />
      )}
      <Input
        size="sm"
        type="date"
        aria-label="From date"
        value={selection.since}
        onChange={(e) => onChange({ since: e.target.value })}
      />
      <Input
        size="sm"
        type="date"
        aria-label="To date"
        value={selection.until}
        onChange={(e) => onChange({ until: e.target.value })}
      />
      {showFile && (
        <Input
          size="sm"
          type="file"
          aria-label="Chat export file"
          onChange={(e) => onChange({ file: e.target.files?.[0] })}
        />
      )}
    </div>
  )
}

function suggestedExclusions(res: SourcePreviewResponse): Set<string> {
  return new Set(
    res.mixedContentWarnings
      .filter((item) => item.suggestedExclusion)
      .map((item) => item.itemRef),
  )
}

function toggleItem(prev: Set<string>, itemRef: string): Set<string> {
  const next = new Set(prev)
  if (next.has(itemRef)) next.delete(itemRef)
  else next.add(itemRef)
  return next
}

const optional = <TKey extends keyof SourcePreviewRequest>(
  key: TKey,
  value: SourcePreviewRequest[TKey] | '',
) => (value ? { [key]: value } : {})

export function SourceSetupFlow({
  preset,
  adapters,
  localProcessorAvailable,
  newerExport,
  uploadProjectId,
  onRecheck,
  onConnected,
}: {
  preset: StartingPreset
  adapters: readonly SourceAdapterView[]
  localProcessorAvailable: boolean
  newerExport?: NewerExport
  /** The project chat uploads belong to; without one a file cannot be uploaded. */
  uploadProjectId?: string
  onRecheck: () => void
  onConnected: (response: SourceConnectResponse) => void
}) {
  const pairing = useMachinePairing()
  const [mode, setMode] = useState<ProcessingMode>(
    newerExport ? 'hosted_opt_in' : pairing ? 'paired_device' : 'local_only',
  )
  const [grants, setGrants] = useState<SourceGrants>(DEFAULT_GRANTS)
  const [waitingLocal, setWaitingLocal] = useState(false)
  const [chosenId, setChosenId] = useState(newerExport?.adapter)
  const [selection, setSelection] = useState<Selection>({
    account: newerExport?.accountRef ?? '',
    folders: '',
    since: '',
    until: '',
    file: undefined,
  })
  const [previewed, setPreviewed] = useState<{
    scope: string
    preview: SourcePreviewResponse
  } | null>(null)
  const [excludedItems, setExcludedItems] = useState<Set<string>>(new Set())
  const [keepUpToDate, setKeepUpToDate] = useState(false)
  // A file is uploaded once, however many times it is previewed.
  const uploads = useRef(new WeakMap<File, string>())

  const offered = adaptersForPreset(preset, adapters)
  const adapter =
    offered.find((item) => item.id === chosenId && item.available) ??
    offered.find((item) => item.available)
  const choice =
    STARTING_CHOICES.find((item) => item.preset === preset) ??
    STARTING_CHOICES[0]!
  const hosted = mode === 'hosted_opt_in'
  const needsFile = hosted && adapter?.transport === 'file_only'
  const guard = resolveTransportGuard({
    mode,
    hasPairedDevice: Boolean(pairing),
    localProcessorAvailable,
    grants,
  })
  const allowRemoteModel = effectiveAllowRemoteModel(mode, grants)
  // Everything a preview describes. Change any of it and the preview no longer
  // says what would be read, so it is not shown or connected.
  const scope = JSON.stringify([
    preset,
    mode,
    adapter?.id,
    selection.account,
    selection.folders,
    selection.since,
    selection.until,
    selection.file && [selection.file.name, selection.file.size, selection.file.lastModified],
    pairing?.url,
    localProcessorAvailable,
    grants.allowServerStorage,
    grants.allowRemoteModel,
  ])
  const preview = previewed?.scope === scope ? previewed.preview : null
  const setPreview = (next: SourcePreviewResponse | null) =>
    setPreviewed(next && { scope, preview: next })
  const connectGuard = preview
    ? validateConnectGuard({ mode, guard, preview })
    : { blocked: guard.blocked }

  const uploadIdFor = async (file: File) => {
    const held = uploads.current.get(file)
    if (held) return held
    if (!uploadProjectId) {
      throw new Error('Create a project first; an uploaded file belongs to one.')
    }
    const { uploadId } = await uploadFile(uploadProjectId, file)
    uploads.current.set(file, uploadId)
    return uploadId
  }

  const previewMut = useMutation({
    mutationFn: async () => {
      if (guard.blocked || !adapter) {
        throw new Error('Nothing can be previewed with these choices.')
      }
      const roots = hosted ? [] : parseRoots(selection.folders)
      return previewSource({
        adapter: adapter.id,
        preset,
        processingMode: mode,
        allowRemoteModel,
        ...optional('deviceRef', pairing?.url ?? ''),
        ...optional('accountRef', selection.account.trim()),
        ...optional('since', selection.since),
        ...optional('until', selection.until),
        ...(roots.length ? { roots } : {}),
        ...(needsFile ? { uploadIds: [await uploadIdFor(selection.file!)] } : {}),
      })
    },
    onSuccess: (res) => {
      setPreview(res)
      setKeepUpToDate(false)
      setExcludedItems(suggestedExclusions(res))
    },
  })

  const connectMut = useMutation({
    mutationFn: async () => {
      if (!preview || connectGuard.blocked) {
        throw new Error('Preview first, within the boundary chosen above.')
      }
      return connectSource({
        previewId: preview.previewId,
        grants: {
          ...grants,
          allowRemoteModel,
          purposes: [...choice.defaultPurposes],
        },
        keepUpToDate,
        excludedItems: [...excludedItems],
        retention: 'standard',
      })
    },
    onSuccess: (res) => {
      setPreview(null)
      onConnected(res)
    },
  })

  const error = previewMut.error ?? connectMut.error
  const fileReady =
    !needsFile || (selection.file !== undefined && grants.allowServerStorage)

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
        onWaitForLocal={() => {
          setWaitingLocal(true)
          onRecheck()
        }}
      />
      <AdapterChoice adapters={offered} chosen={adapter?.id} onChoose={setChosenId} />
      <SelectionFields
        selection={selection}
        onChange={(next) => setSelection((prev) => ({ ...prev, ...next }))}
        showFolders={!hosted}
        showFile={needsFile && grants.allowServerStorage}
      />
      {waitingLocal && guard.blocked && (
        <p role="status" className="text-xs text-ink-muted">
          Waiting for a local processor. No data has been sent remotely.
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={guard.blocked || !adapter || !fileReady || previewMut.isPending}
          onClick={() => previewMut.mutate()}
        >
          {previewMut.isPending ? 'Previewing…' : 'Preview source'}
        </Button>
        {guard.reason === 'server_storage_permission_required' && (
          <span className="text-xs text-ink-muted">
            Check “Allow server storage” above to opt into hosted ingestion.
          </span>
        )}
      </div>
      {preview && (
        <SourcePreviewPanel
          preview={preview}
          label={
            adapters.find((item) => item.id === preview.adapter)?.label ??
            preview.adapter
          }
          excludedItems={excludedItems}
          onToggleExclude={(itemRef) =>
            setExcludedItems((prev) => toggleItem(prev, itemRef))
          }
          keepUpToDate={keepUpToDate}
          onKeepUpToDateChange={setKeepUpToDate}
          onConnect={() => connectMut.mutate()}
          connecting={connectMut.isPending}
          connectDisabled={connectGuard.blocked}
          connectBlockedReason={connectGuard.message}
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
