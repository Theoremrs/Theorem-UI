// SOURCING: SPEC §1 & §2 source setup over lib/theorem/memory (adapter list, preview, connect), lib/theorem/imports uploadFile (the existing chat upload client), coss Input and Checkbox
import type { ComponentProps } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Code2, MessagesSquare, Upload } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { useSourcePairing } from '@/lib/machine/source-pairing'
import { describeError } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { uploadFile } from '@/lib/theorem/imports'
import {
  connectSource,
  cancelSourcePreview,
  getSourcePreview,
  previewSource,
} from '@/lib/theorem/memory'
import type { PairedNode } from '@/lib/theorem/memory'
import { usePairedAdapters } from './source-actions'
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
  unavailableByReason,
  validateConnectGuard,
} from './model'
import { OnboardingCard, STEPS } from './onboarding-card'
import { useHeld } from '@/components/crm/held-state'
import { SourcePreviewPanel } from './source-preview-panel'
import { StartingChoices } from './starting-choices'
import { TransportDisclosure } from './transport-disclosure'

/** What "Import a newer export" starts from: the source already connected. */
export interface NewerExport {
  readonly adapter: string
  readonly accountRef?: string
  readonly pairedNode?: PairedNode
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
    <div
      role="group"
      aria-label="Source"
      className="flex flex-col gap-1.5 text-xs"
    >
      <div className="flex flex-wrap gap-1.5">
        {adapters.map((adapter) => {
          const Mark = adapter.kind === 'coding' ? Code2 : MessagesSquare
          return (
            <label
              key={adapter.id}
              className="flex h-6 cursor-pointer items-center gap-1.5 rounded-sm border border-control px-2 text-ink has-checked:bg-selected has-disabled:cursor-default has-disabled:text-ink-muted has-focus-visible:outline-2 has-focus-visible:outline-focus"
            >
              <input
                type="radio"
                name="source-adapter"
                aria-label={adapter.label}
                className="sr-only"
                disabled={!adapter.available}
                checked={chosen === adapter.id}
                onChange={() => onChoose(adapter.id)}
              />
              <Mark aria-hidden className="size-3.5" />
              {adapter.label}
            </label>
          )
        })}
      </div>
      <Unavailable adapters={adapters} />
    </div>
  )
}

/** How many readers cannot be used; which, and why, when asked. */
function Unavailable({ adapters }: { adapters: readonly SourceAdapterView[] }) {
  const reasons = unavailableByReason(adapters)
  if (!reasons.length) return null
  const count = adapters.filter((a) => !a.available && a.unavailableReason).length
  return (
    <details className="text-ink-muted">
      <summary className="cursor-pointer">
        {count === 1 ? '1 reader is' : `${count} readers are`} not available here
      </summary>
      {reasons.map(({ reason, labels }) => (
        <p key={reason} className="mt-1 wrap-anywhere">
          {labels}: {reason}
        </p>
      ))}
    </details>
  )
}

/** The large dashed place a file is dropped, or chosen from. */
function DropArea({
  file,
  onFile,
}: {
  file: File | undefined
  onFile: (file: File | undefined) => void
}) {
  const [over, setOver] = useState(false)
  return (
    <label
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        onFile(event.dataTransfer.files[0])
      }}
      className={cn(
        'col-span-full flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-control px-4 py-6 text-center text-[13px] text-ink-muted hover:bg-hover has-focus-visible:outline-2 has-focus-visible:outline-focus',
        over && 'bg-selected',
      )}
    >
      <Upload aria-hidden className="size-5" />
      <span className="text-ink">
        {file ? file.name : 'Drop an export file here, or choose one'}
      </span>
      <input
        type="file"
        className="sr-only"
        aria-label="Chat export file"
        onChange={(event) => onFile(event.target.files?.[0])}
      />
    </label>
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
      <label className="flex items-center gap-2 text-xs text-ink-muted">
        <span className="w-9 shrink-0">From</span>
        <Input
          size="sm"
          type="date"
          aria-label="From date"
          value={selection.since}
          onChange={(e) => onChange({ since: e.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-ink-muted">
        <span className="w-9 shrink-0">To</span>
        <Input
          size="sm"
          type="date"
          aria-label="To date"
          value={selection.until}
          onChange={(e) => onChange({ until: e.target.value })}
        />
      </label>
      {showFile && (
        <DropArea file={selection.file} onFile={(file) => onChange({ file })} />
      )}
    </div>
  )
}

/** The server's name for why it refused, when it gave one. */
const errorCode = (error: unknown) =>
  (error as { body?: { code?: unknown } } | null)?.body?.code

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

const adapterLabel = (adapters: readonly SourceAdapterView[], id: string) =>
  adapters.find((item) => item.id === id)?.label ?? id

/** The adapter chosen if it can be used, else the first that can. */
function usableAdapter(
  offered: readonly SourceAdapterView[],
  chosenId: string | undefined,
) {
  return (
    offered.find((item) => item.id === chosenId && item.available) ??
    offered.find((item) => item.available)
  )
}

/** A file is uploaded once, however many times it is previewed. */
function useUploadIds(uploadProjectId: string | undefined) {
  const uploads = useRef(new WeakMap<File, string>())
  return async (file: File) => {
    const held = uploads.current.get(file)
    if (held) return held
    if (!uploadProjectId) {
      throw new Error(
        'Create a project first; an uploaded file belongs to one.',
      )
    }
    const { uploadId } = await uploadFile(uploadProjectId, file)
    uploads.current.set(file, uploadId)
    return uploadId
  }
}

/** A preview held only while what it described is unchanged. */
function useScopedPreview(key: string, described: readonly unknown[]) {
  const scope = JSON.stringify(described)
  const [held, setHeld] = useHeld<{
    scope: string
    preview: SourcePreviewResponse
    node?: PairedNode
  } | null>(`${key}:preview`, null)
  const requestScope = useMemo(() => ({ scope }), [scope])
  const liveScope = useRef<typeof requestScope | undefined>(undefined)
  useLayoutEffect(() => {
    liveScope.current = requestScope
    return () => { liveScope.current = undefined }
  }, [requestScope])

  const selected = held?.scope === scope ? held : null
  useEffect(() => {
    if (!held || held.scope === scope) return
    void cancelSourcePreview(held.preview.previewId, held.node).catch(() => {})
    setHeld(null)
  }, [held, scope, setHeld])

  return {
    preview: selected?.preview ?? null,
    node: selected?.node,
    requestScope,
    current: (candidate: typeof requestScope) => liveScope.current === candidate,
    keep: (preview: SourcePreviewResponse | null, node?: PairedNode) =>
      setHeld(preview && { scope, preview, node }),
  }
}

function buildPreviewRequest(args: {
  adapter: string
  preset: StartingPreset
  mode: ProcessingMode
  allowRemoteModel: boolean
  deviceRef: string | undefined
  selection: Selection
  uploadId: string | undefined
}): SourcePreviewRequest {
  const { selection, uploadId } = args
  // A hosted server cannot read folders, so none are named to it.
  const roots =
    args.mode === 'hosted_opt_in' ? [] : parseRoots(selection.folders)
  return {
    adapter: args.adapter,
    preset: args.preset,
    processingMode: args.mode,
    allowRemoteModel: args.allowRemoteModel,
    ...optional('deviceRef', args.deviceRef ?? ''),
    ...optional('accountRef', selection.account.trim()),
    ...optional('since', selection.since),
    ...optional('until', selection.until),
    ...(roots.length ? { roots } : {}),
    ...(uploadId ? { uploadIds: [uploadId] } : {}),
  }
}

/** Where the bytes go: the mode, the permissions and whether that boundary allows a read at all. */
function useTransport(
  key: string,
  newerExport: NewerExport | undefined,
  localProcessorAvailable: boolean,
) {
  const paired = useSourcePairing()
  // Offered only once its own node has answered for the sources it can read.
  const node = usePairedAdapters(paired)
  const pairing = node ? paired : undefined
  const [mode, setMode] = useHeld<ProcessingMode>(
    `${key}:mode`,
    initialMode(newerExport, Boolean(pairing)),
  )
  const [grants, setGrants] = useHeld<SourceGrants>(
    `${key}:grants`,
    DEFAULT_GRANTS,
  )
  const [waiting, setWaiting] = useState(false)
  const guard = resolveTransportGuard({
    mode,
    hasPairedDevice: Boolean(pairing),
    localProcessorAvailable:
      node && mode === 'paired_device'
        ? node.localProcessorAvailable
        : localProcessorAvailable,
    grants,
  })
  return {
    pairing,
    /** Where this setup's calls go: the paired computer's node, else this one. */
    node: mode === 'paired_device' ? paired : undefined,
    adapters: mode === 'paired_device' ? node?.adapters : undefined,
    mode,
    changeMode: (next: ProcessingMode) => {
      setWaiting(false)
      setMode(next)
    },
    grants,
    setGrants,
    waiting: waiting && guard.blocked,
    wait: () => setWaiting(true),
    guard,
    allowRemoteModel: effectiveAllowRemoteModel(mode, grants),
    hosted: mode === 'hosted_opt_in',
  }
}

type Transport = ReturnType<typeof useTransport>

function initialMode(
  newerExport: NewerExport | undefined,
  paired: boolean,
): ProcessingMode {
  if (newerExport) return newerExport.pairedNode ? 'paired_device' : 'hosted_opt_in'
  return paired ? 'paired_device' : 'local_only'
}

/** What is to be read: the adapter and the account, folders, dates or file. */
function useSelection(
  key: string,
  newerExport: NewerExport | undefined,
  offered: readonly SourceAdapterView[],
  { mode, node }: Transport,
) {
  const boundary = `${mode}:${node?.id ?? ''}`
  const previousSourceMatches = newerExport?.pairedNode
    ? mode === 'paired_device' && node?.id === newerExport.pairedNode.id
    : mode === 'hosted_opt_in'
  const preferredAdapter = previousSourceMatches ? newerExport?.adapter : undefined
  const account = previousSourceMatches ? newerExport?.accountRef ?? '' : ''
  const fresh = useMemo(() => ({
    boundary,
    adapter: preferredAdapter,
    selection: { account, folders: '', since: '', until: '', file: undefined } as Selection,
  }), [boundary, preferredAdapter, account])
  const [held, setHeld] = useHeld(`${key}:selection`, fresh)
  const current = held.boundary === boundary ? held : fresh
  useLayoutEffect(() => {
    if (held.boundary !== boundary) setHeld(fresh)
  }, [boundary, fresh, held.boundary, setHeld])
  return {
    selection: current.selection,
    change: (next: Partial<Selection>) =>
      setHeld({ ...current, selection: { ...current.selection, ...next } }),
    adapter: usableAdapter(offered, current.adapter),
    choose: (adapter: string | undefined) => setHeld({ ...current, adapter }),
  }
}

/** Connects what was previewed, under the permissions and exclusions chosen. */
function useConnect({
  preset,
  preview,
  grants,
  keepUpToDate,
  excluded,
  onConnected,
  node,
}: {
  /** The paired computer the preview was read on, when it was. */
  node: PairedNode | undefined
  preset: StartingPreset
  /** Null when there is nothing the boundary lets through. */
  preview: SourcePreviewResponse | null
  grants: SourceGrants
  keepUpToDate: boolean
  excluded: ReadonlySet<string>
  onConnected: (response: SourceConnectResponse) => void
}) {
  return useMutation({
    mutationFn: async (acceptUnchecked: boolean) => {
      if (!preview) {
        throw new Error('Preview first, within the boundary chosen above.')
      }
      const choice =
        STARTING_CHOICES.find((item) => item.preset === preset) ??
        STARTING_CHOICES[0]!
      return connectSource(
        {
          previewId: preview.previewId,
          grants: { ...grants, purposes: [...choice.defaultPurposes] },
          keepUpToDate,
          excludedItems: [...excluded],
          ...(acceptUnchecked ? { acceptUnchecked: true as const } : {}),
          retention: 'standard',
        },
        node,
      )
    },
    onSuccess: onConnected,
  })
}

/** A hosted server reads an export-only source from a file the person uploads. */
const readsFile = (
  transport: Transport,
  adapter: SourceAdapterView | undefined,
) => transport.hosted && adapter?.transport === 'file_only'

const isFileReady = (
  needsFile: boolean,
  selection: Selection,
  grants: SourceGrants,
) => !needsFile || (selection.file !== undefined && grants.allowServerStorage)

const connectGuardFor = (
  { mode, guard }: Transport,
  preview: SourcePreviewResponse | null,
) =>
  preview
    ? validateConnectGuard({ mode, guard, preview })
    : { blocked: guard.blocked, message: undefined }

function usePreview({
  preset,
  transport,
  selection,
  adapter,
  uploadIdFor,
  scope,
  onPreviewed,
}: {
  scope: { scope: string }
  preset: StartingPreset
  transport: Transport
  selection: Selection
  adapter: SourceAdapterView | undefined
  uploadIdFor: (file: File) => Promise<string>
  onPreviewed: (result: { preview: SourcePreviewResponse; node?: PairedNode; scope: { scope: string } }) => void
}) {
  return useMutation({
    mutationFn: async () => {
      if (transport.guard.blocked || !adapter ||
          transport.mode === 'paired_device' && !transport.node) {
        throw new Error('Nothing can be previewed with these choices.')
      }
      const node = transport.node
      const preview = await previewSource(
        buildPreviewRequest({
          adapter: adapter.id,
          preset,
          mode: transport.mode,
          allowRemoteModel: transport.allowRemoteModel,
          deviceRef: node?.url,
          selection,
          uploadId: readsFile(transport, adapter)
            ? await uploadIdFor(selection.file!)
            : undefined,
        }),
        node,
      )
      return { preview, node, scope }
    },
    onSuccess: onPreviewed,
  })
}

/** A preview of the selection, what to leave out of it, and the connection made from it. */
function useSetupRequests({
  heldKey,
  preset,
  transport,
  selection,
  adapter,
  localProcessorAvailable,
  uploadProjectId,
  onConnected,
}: {
  heldKey: string
  preset: StartingPreset
  transport: Transport
  selection: Selection
  adapter: SourceAdapterView | undefined
  localProcessorAvailable: boolean
  uploadProjectId: string | undefined
  onConnected: (response: SourceConnectResponse) => void
}) {
  const { pairing, mode, grants, guard, allowRemoteModel } = transport
  const [excluded, setExcluded] = useHeld<Set<string>>(
    `${heldKey}:excluded`,
    new Set(),
  )
  const [keepUpToDate, setKeepUpToDate] = useHeld(`${heldKey}:keep`, false)
  const uploadIdFor = useUploadIds(uploadProjectId)
  const needsFile = readsFile(transport, adapter)
  // Everything a preview describes. Change any of it and the preview no longer
  // says what would be read, so it is not shown or connected.
  const staged = useScopedPreview(heldKey, [
    preset,
    mode,
    adapter?.id,
    selection.account,
    selection.folders,
    selection.since,
    selection.until,
    selection.file && [
      selection.file.name,
      selection.file.size,
      selection.file.lastModified,
    ],
    pairing?.id,
    transport.node?.id,
    localProcessorAvailable,
    grants.allowServerStorage,
    grants.allowRemoteModel,
  ])
  const preview = staged.preview
  const connectGuard = connectGuardFor(transport, preview)

  const previewMut = usePreview({
    preset,
    transport,
    selection,
    adapter,
    uploadIdFor,
    scope: staged.requestScope,
    onPreviewed: (result) => {
      if (!staged.current(result.scope)) {
        void cancelSourcePreview(result.preview.previewId, result.node).catch(() => {})
        return
      }
      if (preview) void cancelSourcePreview(preview.previewId, staged.node).catch(() => {})
      staged.keep(result.preview, result.node)
      setKeepUpToDate(false)
      setExcluded(suggestedExclusions(result.preview))
    },
  })

  const unread = preview?.reading?.done === false
  const stopped = unread && preview.reading?.stopped === true
  const reading = unread && !stopped
  const followed = useQuery({
    queryKey: ['theorem', 'memory', 'source-preview', staged.node?.id, preview?.previewId],
    queryFn: () => getSourcePreview(preview!.previewId, staged.node),
    enabled: reading,
    refetchInterval: 1000,
    retry: false,
  })
  useEffect(() => {
    const next = followed.data
    // An answer already taken up is not taken up again.
    if (!preview || !reading || next === preview) return
    if (next?.previewId !== preview.previewId) return
    // Suggestions found later are left out as the first were; what the person
    // has already ticked or unticked stays as they left it.
    const seen = new Set(preview.mixedContentWarnings.map((w) => w.itemRef))
    const found = [...suggestedExclusions(next)].filter((ref) => !seen.has(ref))
    if (found.length) setExcluded((prev) => new Set([...prev, ...found]))
    staged.keep(next, staged.node)
    // Only a new answer moves this on; the rest is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followed.data])

  const connectMut = useConnect({
    node: staged.node,
    preset,
    preview: connectGuard.blocked ? null : preview,
    grants: { ...grants, allowRemoteModel },
    keepUpToDate,
    excluded,
    onConnected: (res) => {
      staged.keep(null)
      onConnected(res)
    },
  })

  return {
    showFile: needsFile && grants.allowServerStorage,
    canPreview:
      !guard.blocked &&
      adapter !== undefined &&
      isFileReady(needsFile, selection, grants) &&
      !previewMut.isPending,
    previewMut,
    connectMut,
    preview,
    connectGuard,
    reading,
    stopped,
    /** Leaves the preview, and tells the server not to read the rest of it. */
    cancel: () => {
      if (preview)
        void cancelSourcePreview(preview.previewId, staged.node).catch(() => {})
      staged.keep(null)
      connectMut.reset()
    },
    readingError: reading ? followed.error : null,
    excluded,
    toggleExcluded: (itemRef: string) =>
      setExcluded((prev) => toggleItem(prev, itemRef)),
    keepUpToDate,
    setKeepUpToDate,
  }
}

function PreviewedSource({
  requests,
  adapters,
}: {
  requests: ReturnType<typeof useSetupRequests>
  adapters: readonly SourceAdapterView[]
}) {
  const { preview, connectMut, connectGuard, previewMut } = requests
  const error =
    previewMut.error ?? connectMut.error ?? requests.readingError
  // Connecting what was not all checked is the person's to accept.
  const unchecked =
    requests.stopped ||
    errorCode(connectMut.error) === 'preview_unfinished'
  return (
    <>
      {preview && (
        <SourcePreviewPanel
          preview={preview}
          label={adapterLabel(adapters, preview.adapter)}
          excludedItems={requests.excluded}
          onToggleExclude={requests.toggleExcluded}
          keepUpToDate={requests.keepUpToDate}
          onKeepUpToDateChange={requests.setKeepUpToDate}
          onConnect={() => connectMut.mutate(unchecked)}
          unchecked={unchecked}
          connecting={connectMut.isPending}
          connectDisabled={connectGuard.blocked || requests.reading}
          connectBlockedReason={connectGuard.message}
          onCancel={requests.cancel}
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

type Step = 'bring' | 'place' | 'read'

function BringStep({
  preset,
  onPreset,
  offered,
  chosen,
  onChoose,
  onNext,
  onSkip,
}: {
  preset: StartingPreset
  onPreset: (preset: StartingPreset) => void
  offered: readonly SourceAdapterView[]
  chosen: string | undefined
  onChoose: Parameters<typeof AdapterChoice>[0]['onChoose']
  onNext: () => void
  onSkip: () => void
}) {
  return (
    <OnboardingCard
      {...STEPS.bring}
      help="Choose what Theorem may learn from."
      later={[STEPS.place, STEPS.read]}
      onSkip={onSkip}
      actions={
        preset !== 'start_fresh' && (
          <Button
            size="sm"
            disabled={!offered.some((adapter) => adapter.available)}
            onClick={onNext}
          >
            Next
          </Button>
        )
      }
    >
      <StartingChoices selected={preset} onSelect={onPreset} />
      {preset === 'start_fresh' ? (
        <p role="status" className="text-xs text-ink-muted">
          Nothing will be imported.{' '}
          <Link
            to="/"
            className="font-medium text-ink underline underline-offset-2"
          >
            Start a conversation
          </Link>
        </p>
      ) : (
        <>
          <AdapterChoice
            adapters={offered}
            chosen={chosen}
            onChoose={onChoose}
          />
          {!offered.some((adapter) => adapter.available) && (
            <p role="status" className="text-xs text-ink-muted">
              Nothing here can be read by this server. Run Theorem on your own
              computer, or choose your full history and upload an export.
            </p>
          )}
        </>
      )}
    </OnboardingCard>
  )
}

function PlaceStep({
  transport,
  onRecheck,
  onBack,
  onNext,
  onSkip,
}: {
  transport: ReturnType<typeof useTransport>
  onRecheck: () => void
  onBack: () => void
  onNext: () => void
  onSkip: () => void
}) {
  return (
    <OnboardingCard
      {...STEPS.place}
      help="Nothing has been read or sent yet."
      later={[STEPS.read]}
      onSkip={onSkip}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
          <Button size="sm" disabled={transport.guard.blocked} onClick={onNext}>
            Next
          </Button>
        </>
      }
    >
      <TransportDisclosure
        mode={transport.mode}
        onModeChange={transport.changeMode}
        pairing={transport.pairing}
        grants={transport.grants}
        onGrantsChange={transport.setGrants}
        guard={transport.guard}
        onWaitForLocal={() => {
          transport.wait()
          onRecheck()
        }}
      />
      {transport.waiting && (
        <p role="status" className="text-xs text-ink-muted">
          Waiting for a local processor. No data has been sent remotely.
        </p>
      )}
      {transport.guard.reason === 'server_storage_permission_required' && (
        <p className="text-xs text-ink-muted">
          Tick “Allow server storage” to upload.
        </p>
      )}
    </OnboardingCard>
  )
}

/** The last step: what to read, its preview, and connecting. */
function ReadStep({
  requests,
  selection,
  onChange,
  hosted,
  adapters,
  onBack,
  onSkip,
}: {
  requests: ReturnType<typeof useSetupRequests>
  selection: ComponentProps<typeof SelectionFields>['selection']
  onChange: ComponentProps<typeof SelectionFields>['onChange']
  hosted: boolean
  adapters: readonly SourceAdapterView[]
  onBack: () => void
  onSkip: () => void
}) {
  return (
    <OnboardingCard
      {...STEPS.read}
      help="Preview it first, and leave out what should not be read."
      onSkip={onSkip}
      actions={
        <>
          {/* Changing where it is read means previewing again. */}
          <Button size="sm" variant="ghost" onClick={onBack}>
            Back
          </Button>
          {!requests.preview && (
            <Button
              size="sm"
              disabled={!requests.canPreview}
              onClick={() => requests.previewMut.mutate()}
            >
              {requests.previewMut.isPending ? 'Previewing…' : 'Preview source'}
            </Button>
          )}
        </>
      }
    >
      {!requests.preview && (
        <SelectionFields
          selection={selection}
          onChange={onChange}
          showFolders={!hosted}
          showFile={requests.showFile}
        />
      )}
      <PreviewedSource requests={requests} adapters={adapters} />
    </OnboardingCard>
  )
}

export function SourceSetupFlow({
  preset,
  onPreset,
  adapters,
  localProcessorAvailable,
  newerExport,
  uploadProjectId,
  onRecheck,
  onConnected,
  onSkip,
}: {
  preset: StartingPreset
  onPreset: (preset: StartingPreset) => void
  adapters: readonly SourceAdapterView[]
  localProcessorAvailable: boolean
  newerExport?: NewerExport
  /** The project chat uploads belong to; without one a file cannot be uploaded. */
  uploadProjectId?: string
  onRecheck: () => void
  onConnected: (response: SourceConnectResponse) => void
  onSkip: () => void
}) {
  // What has been filled in is held, so a change of width loses none of it.
  const heldKey = `setup:${newerExport?.accountRef ?? 'new'}`
  const transport = useTransport(heldKey, newerExport, localProcessorAvailable)
  const offered = adaptersForPreset(
    preset,
    transport.mode === 'paired_device' ? transport.adapters ?? [] : adapters,
  )
  const { selection, change, adapter, choose } = useSelection(
    heldKey,
    newerExport,
    offered,
    transport,
  )
  const requests = useSetupRequests({
    heldKey,
    preset,
    transport,
    selection,
    adapter,
    localProcessorAvailable,
    uploadProjectId,
    onConnected,
  })
  // A newer export is of a source already chosen.
  const [step, setStep] = useHeld<Step>(
    `${heldKey}:step`,
    newerExport ? 'place' : 'bring',
  )

  if (step === 'bring')
    return (
      <BringStep
        preset={preset}
        onPreset={onPreset}
        offered={offered}
        chosen={adapter?.id}
        onChoose={choose}
        onNext={() => setStep('place')}
        onSkip={onSkip}
      />
    )
  if (step === 'place')
    return (
      <PlaceStep
        transport={transport}
        onRecheck={onRecheck}
        onBack={() => setStep('bring')}
        onNext={() => setStep('read')}
        onSkip={onSkip}
      />
    )
  return (
    <ReadStep
      requests={requests}
      selection={selection}
      onChange={change}
      hosted={transport.hosted}
      adapters={adapters}
      onBack={() => setStep('place')}
      onSkip={onSkip}
    />
  )
}
