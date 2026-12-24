// SOURCING: composable Code panels (Editor, Review, Files, Terminal, Diagnostics)
// and the optional standalone Terminal Workbench built-in modules. Every panel
// acquires the shared account- and workspace-scoped WorkspaceRuntime so placing
// panels independently across a page shares one Environment, Documents, Files,
// Scm, Delegations, and TerminalHost without embedding monolithic nested apps.
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import {
  focusComposer,
  useComposerReferences,
} from '@/components/chat/composer-references'
import type { ComposerReference } from '@/components/chat/composer-references'
import { CodeEditorPane } from '@/components/code/code-editor-pane'
import { DebugModule } from '@/components/code/debug-module'
import type { EditorTarget } from '@/components/code/code-editor-pane'
import { CodeReviewPanel } from '@/components/code/code-review-panel'
import { PreparedEvidence } from '@/components/code/prepared-evidence'
import type {
  ActiveRunTarget,
  ReviewSourceKind,
} from '@/components/code/code-review-panel'
import { toComposerReference } from '@/components/code/review-comments'
import type { ReviewFeedbackItem } from '@/components/code/review-comments'
import {
  useChatRuns,
  useFollow,
  useFollowRuns,
  workspaceIdOf,
} from '@/components/ide/follow'
import type {
  RevealAcknowledgement,
  RevealIntent,
} from '@/components/ide/follow'
import { useActiveProject } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { PanelSurface } from '@/components/workbench/panel-surface'
import type {
  PanelHostEvent,
  PanelHostHandle,
} from '@/components/workbench/panel-surface'
import { FolderTrustNotice } from '@/components/workbench/folder-trust-notice'
import { useFolderTrustRevision } from '@/components/workbench/use-folder-trust-revision'
import { Workbench } from '@/components/workbench/workbench'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import type { ReviewContinuity } from '@/lib/workbench/workspace-runtime'
import type { Item } from '@/lib/modules/contract'
import { builtin } from '@/lib/modules/registry'
import type { ModuleDefinition, ModuleViewProps } from '@/lib/modules/registry'
import { isItem, isReference } from '@/lib/modules/values'
import { useHasEventRoute, useModuleAction } from './page-runtime'
import { usePanelSlot, useReportPanelTab } from './panel-chrome'

export function Empty({ children }: { children: string }) {
  return <p className="p-3 text-sm text-ink-muted">{children}</p>
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

function basenameOf(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.at(-1) ?? path
}

export function isSafeWorkspacePath(path: string): boolean {
  return Boolean(path) && !path.startsWith('/') && !path.split('/').includes('..')
}

export function fileItem(
  workspaceId: string,
  path: string,
  line?: number,
): Item {
  return {
    id: path,
    label: basenameOf(path),
    kind: 'file',
    resource: {
      kind: 'file',
      workspaceId,
      path,
      ...(line !== undefined ? { line } : {}),
    },
  }
}

function extractFileLocation(
  payload: unknown,
): { path: string; line?: number } | undefined {
  if (typeof payload === 'string' && payload.trim()) {
    return { path: payload.trim() }
  }
  if (!payload || typeof payload !== 'object') return undefined
  if (isItem(payload)) {
    const resource = payload.resource
    const path =
      typeof resource?.path === 'string' && resource.path
        ? resource.path
        : payload.id
    if (!path) return undefined
    const rawLine = resource?.line ?? resource?.startLine
    const line = typeof rawLine === 'number' ? rawLine : undefined
    return { path, line }
  }
  const record = payload as Record<string, unknown>
  if (typeof record.path === 'string' && record.path) {
    const rawLine = record.line ?? record.startLine
    const line = typeof rawLine === 'number' ? rawLine : undefined
    return { path: record.path, line }
  }
  return undefined
}

function toFileReference(
  workspaceId: string,
  raw: Record<string, unknown>,
): ComposerReference | undefined {
  if (isReference(raw)) return raw
  const path = typeof raw.path === 'string' ? raw.path : undefined
  if (!path) return undefined
  const rawRange =
    raw.range && typeof raw.range === 'object'
      ? (raw.range as {
          start: { line: number; character: number }
          end: { line: number; character: number }
        })
      : undefined
  return {
    ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
    ...(typeof raw.excerpt === 'string' ? { excerpt: raw.excerpt } : {}),
    location: {
      resource: { kind: 'file', workspaceId, path },
      ...(rawRange
        ? {
            range: {
              start: rawRange.start,
              end: rawRange.end,
              unit: 'utf16' as const,
            },
          }
        : {}),
    },
  }
}

export function useCodeWorkspace() {
  const { project } = useActiveProject()
  const { runtime, access, loading } = useWorkspaceRuntime(project?.projectId)
  const projectId = runtime?.projectId ?? project?.projectId
  const workspaceId =
    runtime?.workspaceId ?? (projectId ? workspaceIdOf(projectId) : undefined)
  const projectTitle = project?.title ?? 'Workspace'
  return { projectId, workspaceId, projectTitle, runtime, access, loading }
}

export function WorkspaceUnavailable({
  access,
  loading,
}: {
  access?: { code: 'signed_out' | 'forbidden'; reason: string }
  loading: boolean
}) {
  if (access) {
    return (
      <div
        role="alert"
        className="flex h-full items-center justify-center p-4 text-sm text-ink-muted"
      >
        {access.code === 'signed_out'
          ? 'Sign in to access this workspace.'
          : access.reason || 'Workspace access forbidden.'}
      </div>
    )
  }
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center p-4 text-sm text-ink-muted"
    >
      {loading ? 'Opening workspace…' : 'Choose a project to open this panel.'}
    </div>
  )
}

/**
 * Chromeless single-panel Rust/Ratzilla file editor over the shared workspace
 * runtime. Supports multiple simultaneous Editor instances on the same file
 * with independent cursors/selections and live shared document synchronization.
 */
function EditorModule(props: ModuleViewProps) {
  const workspace = useCodeWorkspace()
  // The view's own state (its file, draft mark, history target) belongs to one account and workspace's
  // runtime (TR-I04-03): another workspace's runtime, or the runtime arriving after the view mounted (a
  // reopened tab waits for its lease), starts the view afresh from that runtime's continuity.
  return (
    <EditorView key={workspace.runtime?.key ?? ''} {...props} workspace={workspace} />
  )
}

function EditorView({
  path: instancePath,
  settings,
  inputs,
  output,
  emit,
  arranging,
  workspace,
}: ModuleViewProps & { workspace: ReturnType<typeof useCodeWorkspace> }) {
  const { projectId, workspaceId, runtime, access, loading } = workspace
  const threadId = useShell((s) => s.chatThreadId)
  const draftKey = threadId
    ? `thread:${threadId}`
    : `project:${projectId ?? 'default'}`
  const hasAddedRoute = useHasEventRoute('added')
  const { visible, activateTab } = usePanelSlot()

  const configuredPath = useMemo(() => {
    const fromFile = extractFileLocation(inputs.file)?.path
    const fromInput = text(inputs.path).trim()
    const fromSetting = text(settings.path).trim()
    return fromFile || fromInput || fromSetting || ''
  }, [inputs.file, inputs.path, settings.path])

  const [activePath, setActivePath] = useState<string>(
    () =>
      runtime?.getPanelContinuity(instancePath)?.filePath ?? configuredPath,
  )
  const [tabInfo, setTabInfo] = useState<{
    title?: string
    modified?: boolean
  }>({})
  const [historicalTarget, setHistoricalTarget] = useState<
    EditorTarget | undefined
  >()

  const hostRef = useRef<PanelHostHandle | undefined>(undefined)
  const [hostReady, setHostReady] = useState(false)
  // An explicit open (Files, Review's Edit file, Edit current working copy) hands the keyboard to
  // this editor once its tab shows (SPEC 15.8 expected focus target, IDE-028). A preview or agent
  // follow reveal never takes focus (SPEC 10.2, presence never steals focus).
  const focusPendingRef = useRef(false)
  const [focusRequest, setFocusRequest] = useState(0)
  const requestFocus = useCallback(() => {
    focusPendingRef.current = true
    setFocusRequest((n) => n + 1)
  }, [])
  const pendingRevealRef = useRef<
    { workspaceId: string; path: string; line?: number } | undefined
  >(undefined)

  useReportPanelTab({
    label: historicalTarget
      ? basenameOf(historicalTarget.path)
      : tabInfo.title && tabInfo.title !== 'Untitled'
        ? tabInfo.title
        : activePath
          ? basenameOf(activePath)
          : 'Editor',
    modified: historicalTarget ? false : Boolean(tabInfo.modified),
    readOnly: Boolean(historicalTarget?.historical),
  })

  const openFileInHost = useCallback(
    (targetWorkspaceId: string, filePath: string, line?: number) => {
      if (!isSafeWorkspacePath(filePath)) return false
      setHistoricalTarget(undefined)
      setActivePath(filePath)
      runtime?.setPanelContinuity(instancePath, { filePath })
      output('file', fileItem(targetWorkspaceId, filePath, line))
      const host = hostRef.current
      if (host) {
        const opened = host.revealFile(
          targetWorkspaceId,
          filePath,
          line,
          line !== undefined ? 1 : undefined,
        )
        if (!opened) {
          pendingRevealRef.current = {
            workspaceId: targetWorkspaceId,
            path: filePath,
            line,
          }
        }
      } else {
        pendingRevealRef.current = {
          workspaceId: targetWorkspaceId,
          path: filePath,
          line,
        }
      }
      return true
    },
    [instancePath, output, runtime],
  )

  const handleHost = useCallback((host: PanelHostHandle | undefined) => {
    hostRef.current = host
    setHostReady(Boolean(host))
    const pending = pendingRevealRef.current
    if (host && pending) {
      pendingRevealRef.current = undefined
      host.revealFile(
        pending.workspaceId,
        pending.path,
        pending.line,
        pending.line !== undefined ? 1 : undefined,
      )
    }
  }, [])

  // Sync configured/bound file path into the live editor only when it changes
  // after initial mount (initial mount already passes `configuredPath` in `initialStateJson`).
  const lastConfiguredRef = useRef<string>(configuredPath)
  useEffect(() => {
    if (!workspaceId || !configuredPath) return
    if (lastConfiguredRef.current === configuredPath) return
    lastConfiguredRef.current = configuredPath
    const line = extractFileLocation(inputs.file)?.line
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) openFileInHost(workspaceId, configuredPath, line)
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId, configuredPath, inputs.file, openFileInHost])

  useModuleAction('open', (payload) => {
    if (!workspaceId) return
    const loc = extractFileLocation(payload)
    if (!loc || !isSafeWorkspacePath(loc.path)) return
    openFileInHost(workspaceId, loc.path, loc.line)
    activateTab()
    requestFocus()
  })

  useModuleAction('reveal', (payload) => {
    if (!workspaceId || !payload || typeof payload !== 'object') return
    const record = payload as Record<string, unknown>
    const filePath = typeof record.path === 'string' ? record.path : ''
    if (!isSafeWorkspacePath(filePath)) return
    const line =
      typeof record.line === 'number'
        ? record.line
        : typeof record.startLine === 'number'
          ? record.startLine
          : undefined
    if (
      typeof record.revisionLabel === 'string' &&
      typeof record.text === 'string'
    ) {
      setHistoricalTarget({
        workspaceId,
        path: filePath,
        ...(line !== undefined ? { startLine: line, endLine: line } : {}),
        historical: {
          revisionLabel: record.revisionLabel,
          text: record.text,
        },
      })
      activateTab()
      return
    }
    openFileInHost(workspaceId, filePath, line)
    activateTab()
  })

  useModuleAction('focus', () => {
    activateTab()
    hostRef.current?.focus()
  })

  // Register file-reveal handler with the native Follow/Reveal bridge.
  useEffect(() => {
    if (!workspaceId || !projectId || !runtime) return
    useFollow.getState().setScope(projectId, workspaceId)
    return useFollow.getState().registerHandler({
      workspaceId,
      projectId,
      supports: (target) => target.kind === 'file',
      reveal: async (intent: RevealIntent): Promise<RevealAcknowledgement> => {
        const { target } = intent
        if (target.kind !== 'file') {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'unsupported',
            reason: 'Editor handles file reveals only.',
            retryable: false,
          }
        }
        if (target.workspaceId !== workspaceId) {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'scope_mismatch',
            reason: `Target workspace ${target.workspaceId} does not match active workspace ${workspaceId}.`,
            retryable: false,
          }
        }
        if (!isSafeWorkspacePath(target.path)) {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'invalid_path',
            reason: `Refused to open path outside workspace: ${target.path}`,
            retryable: false,
          }
        }
        if (target.historical && target.revision) {
          const shown = await runtime.scm.show({
            requestId: `reveal-hist-${intent.intentId}`,
            path: target.path,
            reference: target.revision,
          })
          if (shown.outcome !== 'accepted' || !shown.value.exists) {
            return {
              ok: false,
              intentId: intent.intentId,
              code: 'historical_unavailable',
              reason:
                shown.outcome === 'accepted'
                  ? `${target.path} did not exist at ${target.revision}.`
                  : shown.reason,
              retryable: true,
            }
          }
          setHistoricalTarget({
            workspaceId,
            path: target.path,
            startLine: target.startLine,
            endLine: target.endLine,
            historical: {
              revisionLabel: target.revision,
              text: shown.value.text,
            },
          })
          activateTab()
          return { ok: true, intentId: intent.intentId, viewId: instancePath }
        }
        openFileInHost(workspaceId, target.path, target.startLine)
        activateTab()
        if (!target.preview) requestFocus()
        return { ok: true, intentId: intent.intentId, viewId: instancePath }
      },
    })
  }, [
    workspaceId,
    projectId,
    runtime,
    instancePath,
    openFileInHost,
    activateTab,
    requestFocus,
  ])

  useEffect(() => {
    if (!focusPendingRef.current || !visible || historicalTarget || !hostReady)
      return
    focusPendingRef.current = false
    hostRef.current?.focus()
  }, [focusRequest, visible, historicalTarget, hostReady])

  const routeReference = useCallback(
    (targetDraftKey: string, reference: ComposerReference) => {
      if (hasAddedRoute()) {
        emit('added', reference)
        return
      }
      useComposerReferences.getState().addForDraft(targetDraftKey, reference)
      focusComposer()
    },
    [hasAddedRoute, emit],
  )

  const handleHostEvent = useCallback(
    (event: PanelHostEvent) => {
      if (event.type === 'tabLabel') {
        setTabInfo({ title: event.title, modified: event.modified })
        return
      }
      if (event.type === 'reference' && workspaceId) {
        const ref = toFileReference(workspaceId, event.reference)
        if (ref) routeReference(draftKey, ref)
      }
    },
    [workspaceId, draftKey, routeReference],
  )

  const handleHistoricalFeedback = useCallback(
    (item: ReviewFeedbackItem) => {
      routeReference(item.draftKey, toComposerReference(item))
    },
    [routeReference],
  )

  const initialStateJson = useMemo(() => {
    const startPath = activePath || configuredPath
    if (workspaceId && startPath && isSafeWorkspacePath(startPath)) {
      return JSON.stringify({ workspace: workspaceId, path: startPath })
    }
    return 'null'
  }, [workspaceId, activePath, configuredPath])

  if (arranging) {
    return (
      <Empty>
        {configuredPath
          ? `Editor (${basenameOf(configuredPath)}) opens while the page is in use.`
          : 'Workspace file editor opens while the page is in use.'}
      </Empty>
    )
  }
  if (!runtime || !workspaceId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  const showLiveEditor = visible && !historicalTarget

  return (
    <div
      data-code-module="editor"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      data-editor-path={historicalTarget?.path ?? activePath}
      data-editor-modified={
        !historicalTarget && tabInfo.modified ? 'true' : 'false'
      }
      data-editor-historical={historicalTarget ? 'true' : 'false'}
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <FolderTrustNotice trust={runtime.folderTrust} surface="editor" />
      <div
        hidden={Boolean(historicalTarget)}
        className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
      >
        <PanelSurface
          kind="document"
          runtime={runtime}
          continuityKey={instancePath}
          initialStateJson={initialStateJson}
          label={activePath ? `Editor (${basenameOf(activePath)})` : 'Editor'}
          shown={showLiveEditor}
          focusOnMount={showLiveEditor}
          onHost={handleHost}
          onHostEvent={handleHostEvent}
        />
      </div>
      {historicalTarget && (
        <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
          <CodeEditorPane
            documents={runtime.documents}
            target={historicalTarget}
            draftKey={draftKey}
            onAttachFeedback={handleHistoricalFeedback}
            onEditCurrentWorkingCopy={(filePath, line) => {
              openFileInHost(workspaceId, filePath, line)
              requestFocus()
            }}
          />
        </div>
      )}
    </div>
  )
}

/**
 * T3-derived Git & Agent Review panel over the shared workspace runtime.
 * Routes feedback exclusively through configured `added` connections when wired,
 * preventing cross-talk into unrelated conversations on the page.
 */
function ReviewModule({
  path: instancePath,
  inputs,
  output,
  emit,
  arranging,
}: ModuleViewProps) {
  const { projectId, workspaceId, runtime, access, loading } =
    useCodeWorkspace()
  const threadId = useShell((s) => s.chatThreadId)
  const draftKey = threadId
    ? `thread:${threadId}`
    : `project:${projectId ?? 'default'}`

  const hasAddedRoute = useHasEventRoute('added')
  const hasEditFileRoute = useHasEventRoute('editFile')
  const hasInspectHistoricalRoute = useHasEventRoute('inspectHistorical')
  const trustRevision = useFolderTrustRevision(runtime?.folderTrust)
  const { activateTab } = usePanelSlot()

  const chatRunsRaw = useChatRuns()
  useFollowRuns(chatRunsRaw)
  const chatRuns = chatRunsRaw ?? ''

  // What Review shows belongs to the workspace runtime, under this module's instance (TR-I04-03): a
  // move keeps it, and another workspace's Review starts with none of it.
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const kept = runtime?.getPanelContinuity(instancePath)?.review
  const reviewSource: ReviewSourceKind = kept?.source ?? 'working'
  const runTarget: ActiveRunTarget | undefined = kept?.runTarget
  const keepReview = useCallback(
    (patch: Partial<ReviewContinuity>) => {
      if (!runtime) return
      const previous = runtime.getPanelContinuity(instancePath)?.review
      runtime.setPanelContinuity(instancePath, {
        review: { source: 'working', ...previous, ...patch },
      })
      rerender()
    },
    [runtime, instancePath],
  )
  const setReviewSource = useCallback(
    (source: ReviewSourceKind) => keepReview({ source }),
    [keepReview],
  )
  const setRunTarget = useCallback(
    (target: ActiveRunTarget) => keepReview({ runTarget: { ...target } }),
    [keepReview],
  )
  const [refreshSignal, setRefreshSignal] = useState(0)

  useReportPanelTab({ label: 'Review' })

  // The conversation's working run becomes Review's implicit run only when it starts while this
  // workspace's Review is mounted, and it is kept with this runtime's instance, not in the component:
  // another workspace never inherits it, and a run already working in another project's thread when
  // this Review opens is not taken (TR-I04-03).
  const implicitRunId = kept?.implicitRunId
  const firstChatRun = chatRuns.split(' ').filter(Boolean)[0]
  const seenRuns = useRef<{ runtime?: string; runs: string }>({ runs: '' })
  useEffect(() => {
    if (!runtime) return
    const seen = seenRuns.current
    seenRuns.current = { runtime: runtime.key, runs: chatRuns }
    if (seen.runtime !== runtime.key || seen.runs === chatRuns) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      if (firstChatRun) keepReview({ implicitRunId: firstChatRun })
      else if (seen.runs) setRefreshSignal((n) => n + 1)
    })
    return () => {
      cancelled = true
    }
  }, [runtime, chatRuns, firstChatRun, keepReview])

  const inputRunTarget = useMemo((): ActiveRunTarget | undefined => {
    const raw = inputs.run
    if (!raw || typeof raw !== 'object') return undefined
    const record = raw as Record<string, unknown>
    if (typeof record.runId !== 'string' || !record.runId) return undefined
    return {
      runId: record.runId,
      ...(typeof record.delegationId === 'string'
        ? { delegationId: record.delegationId }
        : {}),
    }
  }, [inputs.run])

  const effectiveRunTarget = useMemo(() => {
    if (runTarget) return runTarget
    if (inputRunTarget) return inputRunTarget
    return implicitRunId ? { runId: implicitRunId } : undefined
  }, [runTarget, inputRunTarget, implicitRunId])

  // Live-refresh Review whenever files change or documents save on the shared environment.
  useEffect(() => {
    if (!runtime) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const scheduleRefresh = () => {
      if (!active) return
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        if (active) setRefreshSignal((n) => n + 1)
      }, 250)
    }
    const liveLease = runtime.environment.acquireLive()
    liveLease.on('document.saved', scheduleRefresh)
    liveLease.on('file.changed', scheduleRefresh)
    liveLease.on('document.moved', scheduleRefresh)
    liveLease.on('document.retired', scheduleRefresh)
    liveLease.onReconnected(scheduleRefresh)
    return () => {
      active = false
      if (timer !== undefined) clearTimeout(timer)
      liveLease.release()
    }
  }, [runtime])

  useModuleAction('showDiff', (payload) => {
    if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>
      if (
        record.source === 'working' ||
        record.source === 'staged' ||
        record.source === 'branch' ||
        record.source === 'run'
      ) {
        setReviewSource(record.source)
      }
      if (typeof record.runId === 'string' && record.runId) {
        setRunTarget({
          runId: record.runId,
          ...(typeof record.delegationId === 'string'
            ? { delegationId: record.delegationId }
            : {}),
        })
      }
    }
    activateTab()
  })

  useModuleAction('refresh', () => {
    setRefreshSignal((n) => n + 1)
  })

  // Register diff / delegation-changes reveal handler.
  useEffect(() => {
    if (!workspaceId || !projectId) return
    useFollow.getState().setScope(projectId, workspaceId)
    return useFollow.getState().registerHandler({
      workspaceId,
      projectId,
      supports: (target) =>
        target.kind === 'diff' || target.kind === 'delegation-changes',
      reveal: async (intent: RevealIntent): Promise<RevealAcknowledgement> => {
        const { target } = intent
        if (target.workspaceId !== workspaceId) {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'scope_mismatch',
            reason: `Target workspace ${target.workspaceId} does not match active workspace ${workspaceId}.`,
            retryable: false,
          }
        }
        if (target.kind === 'delegation-changes') {
          setRunTarget({
            runId: target.runId,
            delegationId: target.delegationId,
          })
          setReviewSource('run')
          activateTab()
          return { ok: true, intentId: intent.intentId, viewId: instancePath }
        }
        if (target.kind === 'diff') {
          if (target.source === 'run' && target.runId) {
            setRunTarget({
              runId: target.runId,
              delegationId: target.delegationId,
            })
          }
          setReviewSource(target.source)
          activateTab()
          return { ok: true, intentId: intent.intentId, viewId: instancePath }
        }
        return {
          ok: false,
          intentId: intent.intentId,
          code: 'unsupported',
          reason: 'Review handles diff and delegation-changes reveals only.',
          retryable: false,
        }
      },
    })
  }, [
    workspaceId,
    projectId,
    instancePath,
    activateTab,
    setReviewSource,
    setRunTarget,
  ])

  const handleAttachToDraft = useCallback(
    (targetDraftKey: string, reference: ComposerReference) => {
      // Exclusive routing: when connected to a target via `added`, never also
      // mutate the global active conversation composer.
      if (hasAddedRoute()) {
        emit('added', reference)
        return
      }
      useComposerReferences.getState().addForDraft(targetDraftKey, reference)
      focusComposer()
    },
    [hasAddedRoute, emit],
  )

  const handleEditFile = useCallback(
    (filePath: string, line?: number) => {
      if (!workspaceId) return
      if (useFollow.getState().following) {
        useFollow.getState().pause('manual-navigation')
      }
      const item = fileItem(workspaceId, filePath, line)
      output('selectedFile', item)
      if (hasEditFileRoute()) {
        emit('editFile', item)
        return
      }
      void useFollow.getState().requestReveal({
        kind: 'file',
        workspaceId,
        projectId,
        path: filePath,
        ...(line !== undefined ? { startLine: line, endLine: line } : {}),
      })
    },
    [workspaceId, projectId, output, hasEditFileRoute, emit],
  )

  const handleInspectHistorical = useCallback(
    (input: {
      path: string
      revisionLabel: string
      text: string
      line?: number
    }) => {
      if (!workspaceId) return
      if (hasInspectHistoricalRoute()) {
        emit('inspectHistorical', input)
        return
      }
      void useFollow.getState().requestReveal({
        kind: 'file',
        workspaceId,
        projectId,
        path: input.path,
        ...(input.line !== undefined
          ? { startLine: input.line, endLine: input.line }
          : {}),
        revision: input.revisionLabel,
        historical: true,
      })
    },
    [workspaceId, projectId, hasInspectHistoricalRoute, emit],
  )

  const handleStatusSummary = useCallback(
    (summary: { branch: string | null; head: string; dirtyCount: number }) => {
      if (!workspaceId) return
      useFollow.getState().setWorkbenchStatus({
        workspaceId,
        projectId,
        branch: summary.branch,
        head: summary.head,
        dirtyCount: summary.dirtyCount,
        activeView: 'review',
        connection: 'ready',
      })
    },
    [workspaceId, projectId],
  )

  if (arranging) {
    return <Empty>Git and agent diff review opens while the page is in use.</Empty>
  }
  if (!runtime || !workspaceId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="review"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <FolderTrustNotice trust={runtime.folderTrust} surface="review" />
      <CodeReviewPanel
        key={runtime.key}
        workspaceId={workspaceId}
        draftKey={draftKey}
        scm={runtime.scm}
        delegations={runtime.delegations}
        runTarget={effectiveRunTarget}
        source={reviewSource}
        onSourceChange={setReviewSource}
        refreshSignal={refreshSignal + trustRevision}
        onEditFile={handleEditFile}
        onInspectHistorical={handleInspectHistorical}
        onAttachToDraft={handleAttachToDraft}
        onStatusSummary={handleStatusSummary}
      />
      <PreparedEvidence workspaceId={workspaceId} />
    </div>
  )
}

/**
 * Chromeless single-panel Rust/Ratzilla workspace file tree. Selection and
 * expanded folders survive moves between page regions via shared runtime
 * continuity state.
 */
function FilesModule({
  path: instancePath,
  output,
  emit,
  arranging,
}: ModuleViewProps) {
  const { projectId, workspaceId, runtime, access, loading } =
    useCodeWorkspace()
  const hasOpenedRoute = useHasEventRoute('opened')
  const { visible } = usePanelSlot()

  useReportPanelTab({ label: 'Files' })

  // Re-publish restored selection on mount/remount after moving regions.
  useEffect(() => {
    if (!runtime || !workspaceId) return
    const saved = runtime.getPanelContinuity(instancePath)
    if (saved?.filePath) {
      output('selected', fileItem(workspaceId, saved.filePath))
    }
  }, [runtime, workspaceId, instancePath, output])

  const handleHostEvent = useCallback(
    (event: PanelHostEvent) => {
      if (event.type !== 'open' || !workspaceId) return
      const filePath =
        typeof event.state.path === 'string' ? event.state.path : ''
      if (!isSafeWorkspacePath(filePath)) return
      const line = event.reveal?.line
      const item = fileItem(workspaceId, filePath, line)
      runtime?.setPanelContinuity(instancePath, { filePath })
      output('selected', item)
      if (hasOpenedRoute()) {
        emit('opened', item)
        return
      }
      emit('opened', item)
      void useFollow.getState().requestReveal({
        kind: 'file',
        workspaceId,
        projectId,
        path: filePath,
        ...(line !== undefined ? { startLine: line, endLine: line } : {}),
      })
    },
    [workspaceId, projectId, runtime, instancePath, output, hasOpenedRoute, emit],
  )

  if (arranging) {
    return <Empty>Workspace files open while the page is in use.</Empty>
  }
  if (!runtime || !workspaceId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="files"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <PanelSurface
        kind="files"
        runtime={runtime}
        continuityKey={instancePath}
        label="Files"
        shown={visible}
        onHostEvent={handleHostEvent}
      />
    </div>
  )
}

/**
 * Chromeless single-panel Rust/Ratzilla PTY terminal over the shared runtime.
 * Moving Terminal between regions detaches without killing the PTY and
 * reattaches to the exact same session ID on mount.
 */
function TerminalPanelModule({
  path: instancePath,
  settings,
  output,
  arranging,
}: ModuleViewProps) {
  const { workspaceId, runtime, access, loading } = useCodeWorkspace()
  const { visible } = usePanelSlot()
  const configuredSession = text(settings.session).trim()
  const [tabTitle, setTabTitle] = useState<string>('Terminal')

  useReportPanelTab({ label: tabTitle })

  const initialStateJson = useMemo(() => {
    if (configuredSession && workspaceId) {
      return JSON.stringify({
        v: 1,
        session: configuredSession,
        workspace: workspaceId,
        backend: 'native',
      })
    }
    return 'null'
  }, [configuredSession, workspaceId])

  const handleHost = useCallback(
    (host: PanelHostHandle | undefined) => {
      if (!host) return
      const raw = host.panelState()
      if (!raw) return
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>
        if (typeof parsed.session === 'string' && parsed.session) {
          output('session', parsed.session)
          runtime?.setPanelContinuity(instancePath, {
            stateJson: raw,
            terminalSessionId: parsed.session,
            terminalBackend: parsed.backend === 'herdr' ? 'herdr' : 'native',
          })
        }
      } catch {
        // Ignore non-JSON state snapshots.
      }
    },
    [instancePath, output, runtime],
  )

  const handleHostEvent = useCallback((event: PanelHostEvent) => {
    if (event.type === 'tabLabel' && event.title) {
      setTabTitle(event.title)
    }
  }, [])

  if (arranging) {
    return <Empty>Workspace terminal opens while the page is in use.</Empty>
  }
  if (!runtime || !workspaceId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="terminal"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-term"
    >
      <FolderTrustNotice
        trust={runtime.folderTrust}
        surface="terminal"
        tone="term"
      />
      <PanelSurface
        kind="shell"
        runtime={runtime}
        continuityKey={instancePath}
        initialStateJson={initialStateJson}
        label="Terminal"
        shown={visible}
        focusOnMount={visible}
        onHost={handleHost}
        onHostEvent={handleHostEvent}
      />
    </div>
  )
}

/**
 * Chromeless single-panel Rust/Ratzilla diagnostics list over the shared runtime.
 */
function DiagnosticsModule({
  path: instancePath,
  emit,
  arranging,
}: ModuleViewProps) {
  const { projectId, workspaceId, runtime, access, loading } =
    useCodeWorkspace()
  const hasOpenedRoute = useHasEventRoute('opened')
  const { visible } = usePanelSlot()

  useReportPanelTab({ label: 'Diagnostics' })

  const handleHostEvent = useCallback(
    (event: PanelHostEvent) => {
      if (event.type !== 'open' || !workspaceId) return
      const filePath =
        typeof event.state.path === 'string' ? event.state.path : ''
      if (!isSafeWorkspacePath(filePath)) return
      const line = event.reveal?.line
      const item = fileItem(workspaceId, filePath, line)
      if (hasOpenedRoute()) {
        emit('opened', item)
        return
      }
      emit('opened', item)
      void useFollow.getState().requestReveal({
        kind: 'file',
        workspaceId,
        projectId,
        path: filePath,
        ...(line !== undefined ? { startLine: line, endLine: line } : {}),
      })
    },
    [workspaceId, projectId, hasOpenedRoute, emit],
  )

  if (arranging) {
    return <Empty>Workspace diagnostics open while the page is in use.</Empty>
  }
  if (!runtime || !workspaceId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="diagnostics"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <FolderTrustNotice trust={runtime.folderTrust} surface="diagnostics" />
      <PanelSurface
        kind="diagnostics"
        runtime={runtime}
        continuityKey={instancePath}
        label="Diagnostics"
        shown={visible}
        onHostEvent={handleHostEvent}
      />
    </div>
  )
}

/**
 * Optional full terminal-native Workbench workspace over the shared runtime.
 * Kept available for users who explicitly want the complete terminal-native
 * multi-panel Workbench instead of individual composable panels.
 */
function WorkbenchModule({ arranging }: ModuleViewProps) {
  const { projectId, projectTitle, access, loading } = useCodeWorkspace()
  const { visible } = usePanelSlot()

  useReportPanelTab({ label: 'Terminal Workbench' })

  if (arranging) {
    return (
      <Empty>
        Standalone Terminal Workbench opens while the page is in use.
      </Empty>
    )
  }
  if (!projectId) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="workbench"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <Workbench
        projectId={projectId}
        projectTitle={projectTitle}
        shown={visible}
        companion={false}
        immersive
      />
    </div>
  )
}

const itemPort = (name: string, label: string) => ({
  name,
  label,
  type: 'item' as const,
})

export const CODE_MODULES: ReadonlyArray<ModuleDefinition> = [
  builtin({
    id: 'theorem.code.editor',
    label: 'Editor',
    description:
      'A live workspace file editor backed by the shared workspace runtime. Place multiple Editors to view or edit the same file with independent selections.',
    settings: [
      {
        name: 'path',
        label: 'File path',
        kind: 'text',
        default: '',
      },
    ],
    inputs: [
      itemPort('file', 'File'),
      { name: 'path', label: 'Path', type: 'text' },
    ],
    outputs: [itemPort('file', 'Open file')],
    events: [{ name: 'added', label: 'Added to chat', type: 'reference' }],
    actions: [
      itemPort('open', 'Open a file'),
      { name: 'reveal', label: 'Reveal a file or snapshot', type: 'json' },
      { name: 'focus', label: 'Focus editor', type: 'json' },
    ],
    Component: EditorModule,
  }),
  builtin({
    id: 'theorem.code.review',
    label: 'Review',
    description:
      'Git and agent diff review (Working tree, Staged, Branch, Agent run) with inline comments, staging, and commit over the shared workspace runtime.',
    inputs: [{ name: 'run', label: 'Agent run', type: 'json' }],
    outputs: [itemPort('selectedFile', 'Selected file')],
    events: [
      { name: 'added', label: 'Added to chat', type: 'reference' },
      itemPort('editFile', 'Edit file'),
      {
        name: 'inspectHistorical',
        label: 'Inspect historical revision',
        type: 'json',
      },
    ],
    actions: [
      { name: 'showDiff', label: 'Show diff', type: 'json' },
      { name: 'refresh', label: 'Refresh diff', type: 'json' },
    ],
    Component: ReviewModule,
  }),
  builtin({
    id: 'theorem.code.files',
    label: 'Files',
    description:
      'Workspace file explorer over the shared runtime. Opening a file routes to any connected Editor and selection survives moving regions.',
    outputs: [itemPort('selected', 'Selected file')],
    events: [itemPort('opened', 'Opened a file')],
    Component: FilesModule,
  }),
  builtin({
    id: 'theorem.code.terminal',
    label: 'Terminal',
    description:
      'Interactive workspace shell terminal over the shared runtime. Moving it to another region keeps the same PTY running.',
    settings: [
      {
        name: 'autoStart',
        label: 'Start shell automatically',
        kind: 'boolean',
        default: true,
      },
      {
        name: 'session',
        label: 'Session ID',
        kind: 'text',
        default: '',
      },
    ],
    outputs: [{ name: 'session', label: 'Session ID', type: 'text' }],
    Component: TerminalPanelModule,
  }),
  builtin({
    id: 'theorem.code.diagnostics',
    label: 'Diagnostics',
    description:
      'Workspace diagnostics list over the shared runtime. Opening an entry jumps to its file and line.',
    events: [itemPort('opened', 'Opened a diagnostic')],
    Component: DiagnosticsModule,
  }),
  builtin({
    id: 'theorem.code.debug',
    label: 'Debug',
    description:
      "Launch and debug a program through the workspace host's debug adapter: breakpoints, threads, call stack, variables, stepping, pause and continue. The session lives in the host, so moving the panel keeps it.",
    settings: [
      { name: 'adapter', label: 'Debug adapter', kind: 'text', default: '' },
      { name: 'program', label: 'Program', kind: 'text', default: '' },
      {
        name: 'stopOnEntry',
        label: 'Stop on entry',
        kind: 'boolean',
        default: false,
      },
    ],
    events: [itemPort('opened', 'Opened a stack frame')],
    Component: DebugModule,
  }),
  builtin({
    id: 'theorem.workbench',
    label: 'Terminal Workbench',
    description:
      'Full standalone terminal-native multi-panel Workbench over the shared workspace runtime.',
    Component: WorkbenchModule,
  }),
]
