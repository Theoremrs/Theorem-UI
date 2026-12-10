// SOURCING: lazy-mounted React renderer bridging Theorem's registered artifact
// and Page surfaces to the pinned @nteract/output-frame isolated iframe host
// (packages/output-frame, BSD-3-Clause) and Theorem's canonical source owners
// (src/lib/output-frame/source-resolver.ts). Loads @nteract/output-frame and
// frame-runtime.gen.ts strictly on demand in the browser; SSR renders a safe
// non-executing placeholder.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import {
  createOutputSourceCache,
  createOutputViewController,
} from '@/lib/output-frame/source-resolver'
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
  OutputViewMediaType,
} from '@/lib/output-frame/spec'
import {
  outputViewComposerReference,
  summarizePinModes,
  useOutputViewStore,
} from '@/lib/output-frame/view-state'
import type { OutputViewSourceRecord } from '@/lib/output-frame/view-state'
import { cn } from '@/lib/utils'
import type { RendererProps } from './artifact-registry'
import { useArtifactView } from './artifact-view'
import { useOutputFrameHostEnvironment } from './output-frame-context'

type LoadedOutputFrameRuntime = {
  mountModuleOutput: typeof MountModuleOutputFn
  readHostContext: typeof ReadHostContextFn
  runtimeText: string
}

let runtimeLoader: Promise<LoadedOutputFrameRuntime> | null = null

function loadOutputFrameRuntime(): Promise<LoadedOutputFrameRuntime> {
  runtimeLoader ??= Promise.all([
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
  )
  return runtimeLoader
}

const defaultCache = createOutputSourceCache()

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
  owners: ownersProp,
  frameUrl: frameUrlProp,
  threadId,
  messageId,
  className,
  onAsk: onAskProp,
}) => {
  const hostEnv = useOutputFrameHostEnvironment()
  const owners = useMemo<TheoremSourceOwners>(
    () =>
      ownersProp ??
      hostEnv.owners ?? {
        scopeKey: 'default',
        cache: defaultCache,
      },
    [ownersProp, hostEnv.owners],
  )
  const effectiveFrameUrl = frameUrlProp ?? hostEnv.frameUrl
  const onAsk = onAskProp ?? hostEnv.onAsk

  const compiledResult = useMemo(
    () => compileOutputViewSpec(spec, { defaultMediaType }),
    [spec, defaultMediaType],
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<OutputHandle | null>(null)
  const mountedCodeKeyRef = useRef<string | null>(null)
  const latestReadyRef = useRef<Extract<
    OutputViewControllerSnapshot,
    { status: 'ready' }
  > | null>(null)

  const [uiState, setUiState] = useState<FrameUiState>({
    status: 'loading',
    detail: 'Resolving sources…',
  })
  const [mountCount, setMountCount] = useState(0)
  const [dataUpdates, setDataUpdates] = useState(0)
  const [remountNonce, setRemountNonce] = useState(0)
  const [dataDigestSummary, setDataDigestSummary] = useState<string>('')

  const persisted = useOutputViewStore((s) => s.views[viewId])

  const destroyHandle = useCallback(() => {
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
        loadOutputFrameRuntime(),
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
        const handle = loaded.mountModuleOutput(container, output, {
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
                reason: error || 'The isolated output frame failed to render.',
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
          executionModel: compiled.executionModel,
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
    titleOverride,
    artifactId,
    artifactRevision,
    runIdOverride,
    remountNonce,
    destroyHandle,
  ])

  const effectiveUiState: FrameUiState = compiledResult.ok
    ? uiState
    : {
        status: 'unavailable',
        code: 'invalid_spec',
        reason: compiledResult.error,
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
      data-execution-model="local-afm"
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
            title="Standalone local AFM sandbox: save_changes() is a no-op and send() has no notebook kernel."
          >
            Local AFM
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
        )}
      />
    </figure>
  )
}

/**
 * Registered ArtifactView renderer (`theorem-output`) for AFM, Pages anywidget
 * v2, and Pages module view artifacts.
 */
export const OutputFrameArtifact: FC<RendererProps> = ({ artifact }) => {
  const hostEnv = useOutputFrameHostEnvironment()
  const storeThreadId = useArtifactView((s) => s.threadId)
  const threadId = hostEnv.threadId ?? storeThreadId
  const messageId = hostEnv.messageId ?? artifact.partId
  const viewId = `artifact:${artifact.artifactId}`

  const defaultMediaType = useMemo<OutputViewMediaType | undefined>(() => {
    const lang = artifact.language?.toLowerCase()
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
      lang === 'application/vnd.nteract.anywidget.v2+json'
    ) {
      return 'application/vnd.nteract.anywidget.v2+json'
    }
    if (artifact.kind === 'module-view') {
      return 'application/vnd.nteract.module-view.v1+json'
    }
    return undefined
  }, [artifact.kind, artifact.language])

  return (
    <OutputFrameView
      viewId={viewId}
      spec={artifact.content}
      defaultMediaType={defaultMediaType}
      title={artifact.title}
      artifactId={artifact.artifactId}
      artifactRevision={artifact.revision}
      runId={artifact.runId}
      threadId={threadId}
      messageId={messageId}
    />
  )
}
