// SOURCING: lazy-mounted React renderer bridging Theorem's registered artifact
// and Page surfaces to the pinned @nteract/output-frame isolated iframe host
// (packages/output-frame, BSD-3-Clause) and Theorem's canonical source owners
// (src/lib/output-frame/source-resolver.ts). Loads @nteract/output-frame and
// frame-runtime.gen.ts strictly on demand in the browser; SSR renders a safe
// non-executing placeholder.
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { FC } from 'react'
import type {
  AnywidgetOutput,
  FileInput,
  ModuleOutput,
  OutputAsset,
  OutputHandle,
  OutputHostContext,
  OutputState,
  mountModuleOutput as MountModuleOutputFn,
  readHostContext as ReadHostContextFn,
} from '@nteract/output-frame'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { askAbout } from '@/components/chat/composer-references'
import { Button } from '@/components/ui/button'
import { resolveOutputFrameUrl } from '@/lib/output-frame/bootstrap-url'
import { createLiveKernelCommClient } from '@/lib/output-frame/live-comm-client'
import type { LiveKernelCommClient } from '@/lib/output-frame/live-comm-client'
import type { mountLiveCommOutput as MountLiveCommOutputFn } from '@/lib/output-frame/live-comm-host'
import type { LiveCommStatus } from '@/lib/output-frame/live-comm-protocol'
import { createOutputViewController } from '@/lib/output-frame/source-resolver'
import type {
  OutputSourceErrorCode,
  OutputViewController,
  OutputViewControllerSnapshot,
  ResolvedSourceAsset,
  TheoremSourceOwners,
} from '@/lib/output-frame/source-resolver'
import {
  bindingModeOf,
  compileOutputViewSpec,
} from '@/lib/output-frame/spec'
import type {
  CompiledOutputView,
  OutputExecutionModel,
  OutputKernelCommSpec,
  OutputViewMediaType,
} from '@/lib/output-frame/spec'
import {
  outputViewComposerReference,
  summarizePinModes,
  outputViewParticipantScope,
  useOutputViewStore,
} from '@/lib/output-frame/view-state'
import type { OutputViewSourceRecord } from '@/lib/output-frame/view-state'
import { cn } from '@/lib/utils'
import type { RendererProps } from './artifact-registry'
import { useArtifactView } from './artifact-view'
import { RuntimeSurfaceContext, useOutputFrameHostEnvironment } from './output-frame-context'
import { bootstrap } from '@/lib/theorem/client'
import { useSavedArtifact } from './saved-artifact'

type LoadedOutputFrameRuntime = {
  mountModuleOutput: typeof MountModuleOutputFn
  readHostContext: typeof ReadHostContextFn
  runtimeText: string
  mountLiveCommOutput?: typeof MountLiveCommOutputFn
  liveRuntimeText?: string
}

let runtimeLoader: Promise<LoadedOutputFrameRuntime> | null = null
let liveRuntimeLoader: Promise<{
  mountLiveCommOutput: typeof MountLiveCommOutputFn
  liveRuntimeText: string
}> | null = null

function loadOutputFrameRuntime(
  needsLiveComm = false,
): Promise<LoadedOutputFrameRuntime> {
  const basePromise = (runtimeLoader ??= Promise.all([
    import('@nteract/output-frame'),
    import('@/lib/output-frame/frame-runtime.gen'),
  ]).then(
    ([hostMod, genMod]) => ({
      mountModuleOutput: hostMod.mountModuleOutput,
      readHostContext: hostMod.readHostContext,
      runtimeText: genMod.FRAME_RUNTIME,
    }),
    (error: unknown) => {
      runtimeLoader = null
      throw error
    },
  ))
  if (!needsLiveComm) return basePromise
  const livePromise = (liveRuntimeLoader ??= Promise.all([
    import('@/lib/output-frame/live-comm-host'),
    import('@/lib/output-frame/live-comm-runtime.gen'),
  ]).then(
    ([liveHostMod, liveGenMod]) => ({
      mountLiveCommOutput: liveHostMod.mountLiveCommOutput,
      liveRuntimeText: liveGenMod.LIVE_COMM_FRAME_RUNTIME,
    }),
    (error: unknown) => {
      liveRuntimeLoader = null
      throw error
    },
  ))
  return Promise.all([basePromise, livePromise]).then(([base, live]) => ({
    ...base,
    ...live,
  }))
}

function currentThemeMode(doc: Document): 'light' | 'dark' {
  return doc.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function buildHostContext(
  element: HTMLElement,
  readHostContext: LoadedOutputFrameRuntime['readHostContext'],
): OutputHostContext {
  const doc = element.ownerDocument
  const mode = currentThemeMode(doc)
  const base = readHostContext(element, mode)
  const rootStyle = (doc.defaultView ?? window).getComputedStyle(
    doc.documentElement,
  )
  const vars: Record<string, string> = { ...base.styles.variables }
  const uiFont = rootStyle.getPropertyValue('--font-sans').trim()
  const monoFont = rootStyle.getPropertyValue('--font-mono').trim()
  if (uiFont && !vars['--output-ui-font']) vars['--output-ui-font'] = uiFont
  if (monoFont && !vars['--output-mono-font'])
    vars['--output-mono-font'] = monoFont
  return {
    theme: mode,
    styles: { variables: vars },
  }
}

function toFileInput(asset: ResolvedSourceAsset): FileInput {
  const owned = new Uint8Array(asset.bytes)
  return {
    mimeType: asset.mediaType,
    byteLength: owned.byteLength,
    async read(offset, length, signal) {
      signal?.throwIfAborted()
      const start = Math.max(0, Math.min(offset, owned.byteLength))
      const end = Math.max(start, Math.min(start + length, owned.byteLength))
      return new Uint8Array(owned.subarray(start, end))
    },
    async bytes(signal) {
      signal.throwIfAborted()
      return new Uint8Array(owned)
    },
  }
}

function buildMountPayload(
  compiled: CompiledOutputView,
  resolved: Readonly<Record<string, ResolvedSourceAsset>>,
): {
  output: AnywidgetOutput | ModuleOutput
  files?: Record<string, FileInput>
} {
  const imports: Record<string, OutputAsset> = {}
  const assets: Record<string, OutputAsset> = {}
  const files: Record<string, FileInput> = {}

  for (const [name, item] of Object.entries(resolved)) {
    if (name.startsWith('data/')) {
      files[name] = toFileInput(item)
    } else if (name.startsWith('import/')) {
      imports[name.slice('import/'.length)] = {
        bytes: new Uint8Array(item.bytes),
        mediaType: item.mediaType,
        assetId: item.digest,
      }
    } else {
      assets[name] = {
        bytes: new Uint8Array(item.bytes),
        mediaType: item.mediaType,
        assetId: item.digest,
      }
    }
  }

  const hasImports = Object.keys(imports).length > 0
  if (compiled.format === 'pages-module') {
    const entry = assets.entry
    if (!entry) {
      throw new Error('Module view is missing its resolved entry asset.')
    }
    return {
      output: {
        kind: 'module',
        title: compiled.title,
        assets: { entry },
        ...(hasImports && { imports }),
      },
      files,
    }
  }

  if (!compiled.anywidgetSpec) {
    throw new Error('Anywidget view is missing its compiled spec.')
  }
  return {
    output: {
      title: compiled.title,
      spec: compiled.anywidgetSpec,
      assets,
      ...(hasImports && { imports }),
    },
  }
}

export interface OutputFrameViewProps {
  /** Stable logical view/placement ID (separate from iframe mount lifetime). */
  viewId: string
  /** Raw JSON string or object conforming to AFM, Pages anywidget v2, or Pages module view. */
  spec: unknown
  defaultMediaType?: OutputViewMediaType
  title?: string
  artifactId?: string
  artifactRevision?: string
  runId?: string
  /** Optional explicit live kernel comm session binding (disabled when `pinnedRevision` is true). */
  liveComm?: OutputKernelCommSpec
  /** Historical/pinned revisions strictly run as read-only `local-afm` and never join live kernel comms. */
  pinnedRevision?: boolean
  owners?: TheoremSourceOwners
  frameUrl?: string
  threadId?: string
  messageId?: string
  className?: string
  onAsk?: (reference: TheoremContextReference) => void
}

type FrameUiState =
  | { status: 'loading'; detail: string }
  | { status: 'ready'; frameState: OutputState }
  | { status: 'unavailable'; code: OutputSourceErrorCode | 'invalid_spec' | 'frame_failed'; reason: string }

export const OutputFrameView: FC<OutputFrameViewProps> = ({
  viewId,
  spec,
  defaultMediaType,
  title: titleOverride,
  artifactId,
  artifactRevision,
  runId: runIdOverride,
  liveComm: liveCommProp,
  pinnedRevision = false,
  owners: ownersProp,
  frameUrl: frameUrlProp,
  threadId,
  messageId,
  className,
  onAsk: onAskProp,
}) => {
  const hostEnv = useOutputFrameHostEnvironment()
  // The owner-less fallback deliberately has no cache. Artifact/document owners
  // may enforce authorization only when read, so a cache hit here would bypass
  // that check after a grant is revoked. Hosts that reauthorize every read can
  // provide owners.authorize together with a scoped owners.cache.
  const owners = useMemo<TheoremSourceOwners>(
    () =>
      ownersProp ??
      hostEnv.owners ?? {
        scopeKey: 'default',
      },
    [ownersProp, hostEnv.owners],
  )
  const effectiveFrameUrl = frameUrlProp ?? hostEnv.frameUrl
  const onAsk = onAskProp ?? hostEnv.onAsk

  const compiledResult = useMemo(
    () => compileOutputViewSpec(spec, { defaultMediaType }),
    [spec, defaultMediaType],
  )

  const effectiveLiveComm = useMemo<OutputKernelCommSpec | undefined>(() => {
    if (pinnedRevision || !compiledResult.ok) return undefined
    if (compiledResult.compiled.format === 'pages-module') return undefined
    return liveCommProp ?? compiledResult.compiled.kernelComm
  }, [compiledResult, liveCommProp, pinnedRevision])

  const effectiveExecutionModel: OutputExecutionModel = effectiveLiveComm
    ? 'live-kernel-comm'
    : 'local-afm'

  const containerRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<OutputHandle | null>(null)
  const commClientRef = useRef<LiveKernelCommClient | null>(null)
  const mountedCodeKeyRef = useRef<string | null>(null)
  const latestReadyRef = useRef<Extract<
    OutputViewControllerSnapshot,
    { status: 'ready' }
  > | null>(null)

  const [uiState, setUiState] = useState<FrameUiState>({
    status: 'loading',
    detail: 'Resolving sources…',
  })
  const [commStatus, setCommStatus] = useState<LiveCommStatus>({
    state: 'connecting',
  })
  const [writeRefused, setWriteRefused] = useState(false)
  const [mountCount, setMountCount] = useState(0)
  const [dataUpdates, setDataUpdates] = useState(0)
  const [remountNonce, setRemountNonce] = useState(0)
  const [dataDigestSummary, setDataDigestSummary] = useState<string>('')

  const persisted = useOutputViewStore((s) => s.views[viewId])

  const destroyHandle = useCallback(() => {
    const commClient = commClientRef.current
    commClientRef.current = null
    commClient?.dispose()
    const existing = handleRef.current
    handleRef.current = null
    mountedCodeKeyRef.current = null
    if (existing) {
      existing.destroy()
    }
    if (containerRef.current) {
      containerRef.current.replaceChildren()
    }
  }, [])

  useEffect(() => {
    if (!compiledResult.ok) {
      destroyHandle()
      return
    }
    if (typeof window === 'undefined') return

    const compiled = compiledResult.compiled
    const lifecycle = { cancelled: false }
    const isCancelled = () => lifecycle.cancelled
    let themeObserver: MutationObserver | null = null
    let runtimePromise: Promise<{
      loaded: LoadedOutputFrameRuntime
      frameUrl: string
    }> | null = null

    const ensureRuntime = () => {
      runtimePromise ??= Promise.all([
        loadOutputFrameRuntime(Boolean(effectiveLiveComm)),
        resolveOutputFrameUrl({ explicitUrl: effectiveFrameUrl }),
      ]).then(([loaded, frameUrl]) => ({ loaded, frameUrl }))
      return runtimePromise
    }

    const mountFresh = async (
      snap: Extract<OutputViewControllerSnapshot, { status: 'ready' }>,
    ) => {
      const container = containerRef.current
      if (!container || lifecycle.cancelled) return
      destroyHandle()
      setUiState({ status: 'loading', detail: 'Starting isolated output…' })
      try {
        const { loaded, frameUrl } = await ensureRuntime()
        if (isCancelled() || latestReadyRef.current !== snap) return
        const { output, files } = buildMountPayload(compiled, snap.resolved)
        const hostContext = buildHostContext(container, loaded.readHostContext)

        let handle: OutputHandle
        if (
          effectiveLiveComm &&
          !('kind' in output) &&
          loaded.mountLiveCommOutput &&
          loaded.liveRuntimeText
        ) {
          setWriteRefused(false)
          setCommStatus({ state: 'connecting' })
          let liveHandle: ReturnType<typeof MountLiveCommOutputFn> | null = null
          const commClient = createLiveKernelCommClient({
            ...effectiveLiveComm,
            readBlobBytes: owners.artifacts
              ? async (digest) => owners.artifacts!.blob(digest as never)
              : undefined,
            onRemoteUpdate: (delta, buffers, bufferPaths) => {
              if (!isCancelled()) {
                liveHandle?.applyRemoteUpdate(delta, buffers, bufferPaths)
              }
            },
            onRemoteCustom: (content, buffers) => {
              if (!isCancelled()) {
                liveHandle?.deliverCustomMessage(content, buffers)
              }
            },
            onWriteRefused: () => {
              if (!isCancelled() && commClientRef.current === commClient)
                setWriteRefused(true)
            },
            onStatusChange: (status) => {
              if (isCancelled()) return
              setCommStatus(status)
              if (status.state === 'superseded' || status.state === 'error')
                setWriteRefused(false)
              if (
                status.state === 'closed' ||
                status.state === 'superseded' ||
                status.state === 'error'
              ) {
                liveHandle?.markCommClosed(status.reason)
              }
            },
          })
          commClientRef.current = commClient

          liveHandle = loaded.mountLiveCommOutput(container, output, {
            frameUrl,
            runtime: loaded.liveRuntimeText,
            hostContext,
            onState: (frameState, error) => {
              if (lifecycle.cancelled) return
              if (frameState === 'failed') {
                setUiState({
                  status: 'unavailable',
                  code: 'frame_failed',
                  reason:
                    error || 'The isolated live widget frame failed to render.',
                })
              } else if (frameState === 'ready') {
                setUiState({ status: 'ready', frameState })
              } else if (frameState !== 'disposed') {
                setUiState({
                  status: 'loading',
                  detail: `Output ${frameState}…`,
                })
              }
            },
            onUnhandledData: () => {
              if (lifecycle.cancelled) return
              const latest = latestReadyRef.current
              if (latest) void mountFresh(latest)
            },
            onSaveChanges: ({ patch, buffers, bufferPaths }) => {
              if (!lifecycle.cancelled) {
                commClient.queueStateUpdate(patch, buffers, bufferPaths)
              }
            },
            onCustomSend: (content, buffers) => {
              if (!lifecycle.cancelled) {
                void commClient.sendCustom(content, buffers).catch(() => {})
              }
            },
          })
          commClient.connectEvents()
          handle = liveHandle
        } else {
          handle = loaded.mountModuleOutput(container, output, {
            frameUrl,
            runtime: loaded.runtimeText,
            hostContext,
            ...(files && { files }),
            onState: (frameState, error) => {
              if (lifecycle.cancelled) return
              if (frameState === 'failed') {
                setUiState({
                  status: 'unavailable',
                  code: 'frame_failed',
                  reason:
                    error || 'The isolated output frame failed to render.',
                })
              } else if (frameState === 'ready') {
                setUiState({ status: 'ready', frameState })
              } else if (frameState !== 'disposed') {
                setUiState({
                  status: 'loading',
                  detail: `Output ${frameState}…`,
                })
              }
            },
            onUnhandledData: () => {
              if (lifecycle.cancelled) return
              const latest = latestReadyRef.current
              if (latest) {
                void mountFresh(latest)
              }
            },
          })
        }
        handleRef.current = handle
        mountedCodeKeyRef.current = snap.plan.codeKey
        setMountCount((n) => n + 1)

        if (!themeObserver) {
          themeObserver = new MutationObserver(() => {
            const active = handleRef.current
            const hostEl = containerRef.current
            if (!active || !hostEl || lifecycle.cancelled) return
            active.setHostContext(
              buildHostContext(hostEl, loaded.readHostContext),
            )
          })
          themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-theme', 'data-palette'],
          })
        }
      } catch (error) {
        if (isCancelled()) return
        destroyHandle()
        setUiState({
          status: 'unavailable',
          code: 'frame_failed',
          reason:
            error instanceof Error
              ? error.message
              : 'Failed to mount isolated output frame.',
        })
      }
    }

    const controller: OutputViewController = createOutputViewController({
      viewId,
      compiled,
      owners,
      onUpdate: (snap) => {
        if (lifecycle.cancelled) return
        if (snap.status === 'loading') {
          setUiState({ status: 'loading', detail: 'Resolving sources…' })
          return
        }
        if (snap.status === 'unavailable') {
          latestReadyRef.current = null
          destroyHandle()
          setUiState({
            status: 'unavailable',
            code: snap.code,
            reason: snap.reason,
          })
          return
        }

        latestReadyRef.current = snap
        const sourceRecords: Array<OutputViewSourceRecord> =
          compiled.dependencies.flatMap((dep) => {
            const item = snap.resolved[dep.name]
            if (!item) return []
            return [
              {
                name: dep.name,
                role: dep.role,
                mode: bindingModeOf(dep.binding),
                canonicalId: item.canonicalId,
                digest: item.digest,
                revision: item.revision,
                mediaType: item.mediaType,
                ...(item.sourceRef && { sourceRef: item.sourceRef }),
                ...(item.resultRef && { resultRef: item.resultRef }),
              },
            ]
          })

        const resolvedRunId =
          runIdOverride ??
          compiled.runId ??
          Object.values(snap.resolved).find((item) => item.runId)?.runId

        useOutputViewStore.getState().upsert({
          viewId,
          title: titleOverride || compiled.title,
          mediaType: compiled.mediaType,
          executionModel: effectiveExecutionModel,
          pinSummary: summarizePinModes(sourceRecords),
          ...(resolvedRunId && { runId: resolvedRunId }),
          ...(artifactId && { artifactId }),
          ...(artifactRevision && { artifactRevision }),
          sources: sourceRecords,
        })

        const dataDigest = Object.values(snap.plan.dataAssets)
          .map((d) => d.digest.slice(7, 15))
          .join(',')
        setDataDigestSummary(dataDigest)

        const activeHandle = handleRef.current
        if (
          activeHandle &&
          mountedCodeKeyRef.current === snap.plan.codeKey &&
          snap.diff?.kind === 'data'
        ) {
          try {
            for (const name of snap.diff.changedData) {
              const updated = snap.resolved[name]
              if (!updated) continue
              if (compiled.format === 'pages-module') {
                activeHandle.setData(name, toFileInput(updated))
              } else {
                activeHandle.setData(name, new Uint8Array(updated.bytes))
              }
            }
            setDataUpdates((n) => n + 1)
            return
          } catch {
            // Fall through to clean remount of the same verified code.
          }
        }

        if (
          activeHandle &&
          mountedCodeKeyRef.current === snap.plan.codeKey &&
          snap.diff &&
          (snap.diff.kind === 'none' || snap.diff.kind === 'title')
        ) {
          return
        }

        void mountFresh(snap)
      },
    })

    void controller.start()

    return () => {
      lifecycle.cancelled = true
      themeObserver?.disconnect()
      themeObserver = null
      controller.dispose()
      destroyHandle()
    }
  }, [
    compiledResult,
    viewId,
    owners,
    effectiveFrameUrl,
    effectiveLiveComm,
    effectiveExecutionModel,
    titleOverride,
    artifactId,
    artifactRevision,
    runIdOverride,
    remountNonce,
    destroyHandle,
  ])

  let effectiveUiState: FrameUiState = uiState
  if (!compiledResult.ok) {
    effectiveUiState = {
      status: 'unavailable',
      code: 'invalid_spec',
      reason: compiledResult.error,
    }
  } else if (effectiveLiveComm && commStatus.state === 'connecting' && uiState.status === 'ready') {
    effectiveUiState = { status: 'loading', detail: 'Connecting to the notebook session…' }
  } else if (effectiveLiveComm && commStatus.state !== 'connected' && commStatus.state !== 'connecting') {
    effectiveUiState = {
      status: 'unavailable',
      code: 'frame_failed',
      reason: commStatus.reason ?? 'Notebook session unavailable.',
    }
  }

  const displayTitle =
    titleOverride ||
    (compiledResult.ok ? compiledResult.compiled.title : 'Interactive output')
  const pinSummary = persisted?.pinSummary ?? 'static'
  const selection = persisted?.selection

  const handleTogglePinSelection = () => {
    if (!persisted) return
    if (selection) {
      useOutputViewStore.getState().setSelection(viewId, undefined)
      return
    }
    useOutputViewStore.getState().setSelection(viewId, {
      label: `${displayTitle} (${pinSummary})`,
      entityId: viewId,
      summary: dataDigestSummary
        ? `data ${dataDigestSummary}`
        : `view ${viewId}`,
    })
  }

  const handleAsk = () => {
    if (!persisted) return
    const reference = outputViewComposerReference(persisted, {
      threadId: threadId ?? 'local',
      messageId: messageId ?? viewId,
    })
    if (onAsk) {
      onAsk(reference)
    } else {
      askAbout(reference)
    }
  }

  return (
    <figure
      data-slot="theorem-output-frame"
      data-view-id={viewId}
      data-output-state={effectiveUiState.status}
      data-pin-mode={pinSummary}
      data-execution-model={effectiveExecutionModel}
      {...(effectiveLiveComm && {
        'data-comm-state': commStatus.state,
        'data-comm-id': effectiveLiveComm.commId,
      })}
      data-mount-count={String(mountCount)}
      data-data-updates={String(dataUpdates)}
      data-data-digest={dataDigestSummary}
      {...(effectiveUiState.status === 'unavailable' && {
        'data-error-code': effectiveUiState.code,
      })}
      aria-label={displayTitle}
      className={cn(
        'flex flex-col overflow-hidden rounded-lg border border-separator bg-raised',
        className,
      )}
    >
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-separator px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-ink">{displayTitle}</span>
          <span
            data-slot="execution-badge"
            className="rounded border border-separator bg-background px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
            title={
              effectiveLiveComm
                ? 'Live notebook kernel comm: bidirectional save_changes() and send() over isolated MessagePort.'
                : 'Standalone local AFM sandbox: save_changes() is a no-op and send() has no notebook kernel.'
            }
          >
            {effectiveLiveComm ? 'Live Kernel' : 'Local AFM'}
          </span>
          <span
            data-slot="pin-badge"
            className="rounded border border-separator bg-background px-1.5 py-0.5 font-mono text-[11px] text-ink-muted"
          >
            {pinSummary === 'follow'
              ? 'Follow'
              : pinSummary === 'pin'
                ? 'Pinned'
                : pinSummary === 'mixed'
                  ? 'Mixed'
                  : 'Static'}
          </span>
          {dataDigestSummary ? (
            <span
              data-slot="data-digest"
              className="font-mono text-[11px] text-ink-faint"
            >
              {dataDigestSummary}
            </span>
          ) : null}
          {persisted?.runId ? (
            <span
              data-slot="run-ref"
              className="font-mono text-[11px] text-ink-faint"
            >
              run:{persisted.runId}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {persisted ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-action="toggle-selection"
                onClick={handleTogglePinSelection}
              >
                {selection ? 'Selected' : 'Select'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-action="ask-output"
                onClick={handleAsk}
              >
                Ask
              </Button>
            </>
          ) : null}
          {effectiveUiState.status === 'unavailable' ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-action="retry-output"
              onClick={() => setRemountNonce((n) => n + 1)}
            >
              Retry
            </Button>
          ) : null}
        </div>
      </figcaption>

      {effectiveLiveComm &&
      (commStatus.state === 'superseded' ||
        commStatus.state === 'closed' ||
        commStatus.state === 'error') ? (
        <div
          role="alert"
          data-slot="output-comm-status"
          data-comm-status={commStatus.state}
          className="flex flex-col gap-0.5 border-b border-separator bg-error-container/25 px-3 py-2 text-xs text-error-ink"
        >
          <p className="font-medium">
            Live kernel comm {commStatus.state}
          </p>
          {commStatus.reason ? (
            <p className="text-ink-muted">{commStatus.reason}</p>
          ) : null}
        </div>
      ) : null}

      {effectiveLiveComm && writeRefused && effectiveUiState.status !== 'loading' ? (
        <p role="alert" data-slot="output-comm-write-refusal" className="border-b border-separator px-3 py-2 text-sm text-error-ink">
          The notebook kernel refused a widget change.
        </p>
      ) : null}

      {effectiveUiState.status === 'loading' ? (
        <div
          role="status"
          className="px-3 py-2 text-xs text-ink-muted"
          data-slot="output-loading"
        >
          {effectiveUiState.detail}
        </div>
      ) : null}

      {effectiveUiState.status === 'unavailable' ? (
        <div
          role="alert"
          data-slot="output-unavailable"
          className="flex flex-col gap-1 bg-error-container/30 px-3 py-3 text-xs text-error-ink"
        >
          <p className="font-medium">
            Interactive output unavailable ({effectiveUiState.code})
          </p>
          <p className="text-ink-muted">{effectiveUiState.reason}</p>
        </div>
      ) : null}

      <div
        ref={containerRef}
        data-slot="output-frame-mount"
        className={cn(
          'w-full bg-background',
          effectiveUiState.status === 'unavailable' && 'hidden',
          effectiveLiveComm && commStatus.state === 'connecting' && 'invisible',
        )}
      />
    </figure>
  )
}

/**
 * Registered ArtifactView renderer (`theorem-output`) for AFM, Pages anywidget
 * v2, and Pages module view artifacts.
 */
export const OutputFrameArtifact: FC<RendererProps> = ({
  artifact,
  latest,
}) => {
  const saved = useSavedArtifact(artifact, latest)
  const shown = saved.artifact
  const hostEnv = useOutputFrameHostEnvironment()
  const storeThreadId = useArtifactView((s) => s.threadId)
  const threadId = hostEnv.threadId ?? storeThreadId
  const messageId = hostEnv.messageId ?? shown.partId
  const surface = useContext(RuntimeSurfaceContext)
  const mountId = useId()
  const [participant, setParticipant] = useState<string | null>()
  useEffect(() => {
    let active = true
    void Promise.resolve()
      .then(() => bootstrap())
      .then(
        ({ tenantId, principalId }) => {
          if (active)
            setParticipant(
              tenantId && principalId
                ? outputViewParticipantScope(tenantId, principalId)
                : null,
            )
        },
        () => {
          if (active) setParticipant(null)
        },
      )
    return () => {
      active = false
    }
  }, [])

  const placement = hostEnv.canvasPlacement
  const viewId = JSON.stringify([
    'artifact',
    participant ?? mountId,
    placement
      ? ['canvas', placement.spaceId, placement.placementId]
      : [surface, threadId, messageId],
    shown.artifactId,
  ])

  const defaultMediaType = useMemo<OutputViewMediaType | undefined>(() => {
    const lang = shown.language?.toLowerCase()
    if (lang === 'afm' || lang === 'application/vnd.anywidget.afm+json') {
      return 'application/vnd.anywidget.afm+json'
    }
    if (
      lang === 'module-view' ||
      lang === 'application/vnd.nteract.module-view.v1+json'
    ) {
      return 'application/vnd.nteract.module-view.v1+json'
    }
    if (
      lang === 'anywidget' ||
      lang === 'application/vnd.nteract.anywidget.v2+json' ||
      shown.form === 'anywidget'
    ) {
      return 'application/vnd.nteract.anywidget.v2+json'
    }
    if (shown.kind === 'module-view' || shown.form === 'module-view') {
      return 'application/vnd.nteract.module-view.v1+json'
    }
    return undefined
  }, [shown.form, shown.kind, shown.language])

  if (saved.pending || participant === undefined) {
    return (
      <div
        role="status"
        data-slot="output-loading"
        className="px-3 py-2 text-xs text-ink-muted"
      >
        Opening interactive output…
      </div>
    )
  }

  if (saved.error) {
    return (
      <div
        role="alert"
        data-slot="output-unavailable"
        className="flex flex-col gap-1 rounded-md border border-separator bg-error-container/30 px-3 py-3 text-xs text-error-ink"
      >
        <p className="font-medium">
          Interactive output unavailable (saved_document_unreadable)
        </p>
        <p className="text-ink-muted">{saved.error}</p>
      </div>
    )
  }

  return (
    <OutputFrameView
      viewId={viewId}
      spec={shown.content}
      defaultMediaType={defaultMediaType}
      title={shown.title}
      artifactId={shown.artifactId}
      artifactRevision={
        shown.documentPosition !== undefined
          ? String(shown.documentPosition)
          : shown.revision
      }
      pinnedRevision={!latest}
      runId={shown.runId}
      threadId={threadId}
      messageId={messageId}
    />
  )
}
