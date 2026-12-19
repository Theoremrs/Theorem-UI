// SOURCING: native Theorem Code surface composing the Rust/Ratzilla Terminal
// IDE (Workbench), the T3-derived Review panel (CodeReviewPanel), read-only
// historical snapshot viewer (CodeEditorPane), and accessible tab controls
// (CodePanelTabs) over Theorem's native Scm, Documents, and Delegations owners
// (SPEC-THEOREM-CODE-1.0, D02, D04, D05, CODE-02..CODE-09).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  focusComposer,
  useComposerReferences,
} from '@/components/chat/composer-references'
import type { ComposerReference } from '@/components/chat/composer-references'
import { CodeEditorPane } from '@/components/code/code-editor-pane'
import type { EditorTarget } from '@/components/code/code-editor-pane'
import { CodePanelTabs } from '@/components/code/code-panel-tabs'
import type {
  CodeLayoutMode,
  CodeTabDescriptor,
  CodeTabId,
} from '@/components/code/code-panel-tabs'
import { CodeReviewPanel } from '@/components/code/code-review-panel'
import type {
  ActiveRunTarget,
  ReviewSourceKind,
  ReviewWork,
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
import {
  WorkspaceNotice,
  WorkspaceUnavailable,
} from '@/components/workbench/workspace-unavailable'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import type { UseWorkspaceRuntimeResult } from '@/lib/workbench/workspace-runtime'

/** A file-backed reference added from Code review or editor to the composer. */
export type IdeFileReference = Extract<
  ComposerReference,
  { location: { resource: { kind: 'file' } } }
>

export interface TerminalIdeSurfaceProps {
  /** Mounted inside the right-hand dock beside the conversation. */
  docked?: boolean
  /** What the surface follows: the open conversation's runs, terminal, or none. */
  follows?: 'chat' | 'terminal' | 'none'
  /** Optional explicit callback for references added to chat. */
  onAddToChat?: (reference: ComposerReference) => void
}

/** Which run Review shows and what was typed into it, for one account and project. */
interface HeldReview {
  owner?: string
  target?: ActiveRunTarget
  implicitRunId?: string
  work?: ReviewWork
}

/**
 * The canonical Theorem Code surface (`/code`):
 * - T3-derived Review panel (Working tree / Staged / Branch / Agent run)
 * - Real Rust/Ratzilla Terminal IDE (`Workbench`) as the live Editor tab
 *   (kept mounted across tab switches so PTYs, open buffers, and undo state survive)
 * - Read-only historical snapshot sheet when inspecting immutable past revisions
 * - Wired native Reveal / Follow bridge, live workspace refresh, and draft-scoped Add to chat
 */
export function TerminalIdeSurface(props: TerminalIdeSurfaceProps) {
  const { project } = useActiveProject()
  const workspace = useWorkspaceRuntime(project?.projectId)
  // What one account had open here is gone when another one's workspace arrives. The same account's
  // workspace coming back under a new authority epoch finds it all again.
  const account = workspace.runtime?.account
  const [seen, setSeen] = useState<{ account?: string; turn: number }>({
    turn: 0,
  })
  if (account && account !== seen.account) {
    setSeen({ account, turn: seen.account ? seen.turn + 1 : seen.turn })
  }
  return (
    <IdeSurface
      key={seen.turn}
      {...props}
      {...workspace}
      activeProjectId={project?.projectId}
    />
  )
}

function IdeSurface({
  docked = false,
  follows = 'chat',
  onAddToChat,
  activeProjectId,
  runtime,
  access,
  retry,
}: TerminalIdeSurfaceProps &
  UseWorkspaceRuntimeResult & { activeProjectId?: string }) {
  const threadId = useShell((s) => s.chatThreadId)
  const projectId = runtime?.projectId ?? activeProjectId
  const workspaceId =
    runtime?.workspaceId ?? (projectId ? workspaceIdOf(projectId) : undefined)
  const draftKey = threadId
    ? `thread:${threadId}`
    : `project:${projectId ?? 'default'}`

  const chatRunsRaw = useChatRuns()
  useFollowRuns(follows === 'chat' ? chatRunsRaw : '')
  const chatRuns = chatRunsRaw ?? ''

  const [activeTab, setActiveTab] = useState<CodeTabId>('review')
  const [layoutMode, setLayoutMode] = useState<CodeLayoutMode>('tabbed')
  const [reviewSource, setReviewSource] = useState<ReviewSourceKind>('working')
  // Review's run and typing belong to the account and project they were made in (TR-I04-03): another
  // workspace never shows them, and a new authority epoch for the same one does not lose them.
  const owner = runtime && `${runtime.account}\0${runtime.projectId}`
  const [held, setHeld] = useState<HeldReview>({})
  const own: HeldReview = held.owner === owner ? held : {}
  const runTarget = own.target
  const implicitRunId = own.implicitRunId
  const keepReview = useCallback(
    (patch: (before: HeldReview) => Omit<HeldReview, 'owner'>) =>
      setHeld((latest) => {
        const before = latest.owner === owner ? latest : {}
        return { ...before, ...patch(before), owner }
      }),
    [owner],
  )
  const setRunTarget = useCallback(
    (target: ActiveRunTarget) => keepReview(() => ({ target })),
    [keepReview],
  )
  const [historicalTarget, setHistoricalTarget] = useState<
    EditorTarget | undefined
  >()
  const [activeFilePath, setActiveFilePath] = useState<string | undefined>()
  const [editorTabMeta, setEditorTabMeta] = useState<{
    title?: string
    modified?: boolean
  }>({})
  const [refreshSignal, setRefreshSignal] = useState(0)

  const panelHostRef = useRef<PanelHostHandle | undefined>(undefined)
  const pendingFileRevealRef = useRef<
    { workspaceId: string; path: string; line?: number } | undefined
  >(undefined)

  // The conversation's working run becomes the implicit run only when it starts while this workspace's
  // Review is mounted; a run already working when the workspace changes is not taken over.
  const firstChatRun = chatRuns.split(' ').filter(Boolean)[0]
  const seenRuns = useRef<{ owner?: string; runs: string }>({ runs: '' })
  useEffect(() => {
    if (!owner) return
    const seen = seenRuns.current
    seenRuns.current = { owner, runs: chatRuns }
    if (seen.owner !== owner || seen.runs === chatRuns) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      if (firstChatRun) {
        keepReview(() => ({ implicitRunId: firstChatRun }))
      } else if (seen.runs) {
        // Agent run just finished: refresh Review diff from the live checkout.
        setRefreshSignal((n) => n + 1)
      }
    })
    return () => {
      cancelled = true
    }
  }, [owner, chatRuns, firstChatRun, keepReview])

  const effectiveRunTarget = useMemo(() => {
    if (runTarget) return runTarget
    return implicitRunId ? { runId: implicitRunId } : undefined
  }, [runTarget, implicitRunId])

  // Sync active project/workspace scope with the Follow/Reveal bridge.
  useEffect(() => {
    useFollow.getState().setScope(projectId, workspaceId)
  }, [projectId, workspaceId])

  // Live-refresh Review whenever files change or documents save on the shared runtime.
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

  const openInTerminalIde = useCallback(
    (targetWorkspaceId: string, path: string, line?: number) => {
      setHistoricalTarget(undefined)
      setActiveFilePath(path)
      const host = panelHostRef.current
      if (host) {
        const opened = host.revealFile(
          targetWorkspaceId,
          path,
          line,
          line !== undefined ? 1 : undefined,
        )
        if (!opened) {
          pendingFileRevealRef.current = {
            workspaceId: targetWorkspaceId,
            path,
            line,
          }
        }
      } else {
        pendingFileRevealRef.current = {
          workspaceId: targetWorkspaceId,
          path,
          line,
        }
      }
      if (layoutMode !== 'split') {
        setActiveTab('editor')
      }
    },
    [layoutMode],
  )

  const handlePanelHost = useCallback((host: PanelHostHandle | undefined) => {
    panelHostRef.current = host
    const pending = pendingFileRevealRef.current
    if (host && pending) {
      pendingFileRevealRef.current = undefined
      host.revealFile(
        pending.workspaceId,
        pending.path,
        pending.line,
        pending.line !== undefined ? 1 : undefined,
      )
    }
  }, [])

  // Register the native reveal handler for this project's workspace (CODE-03, AC-04, AC-05).
  useEffect(() => {
    if (!workspaceId || !projectId) return
    const unregister = useFollow.getState().registerHandler({
      workspaceId,
      projectId,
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
          setActiveTab('review')
          return { ok: true, intentId: intent.intentId, viewId: 'review' }
        }
        if (target.kind === 'diff') {
          if (target.source === 'run' && target.runId) {
            setRunTarget({
              runId: target.runId,
              delegationId: target.delegationId,
            })
          }
          setReviewSource(target.source)
          setActiveTab('review')
          return { ok: true, intentId: intent.intentId, viewId: 'review' }
        }
        // File reveal: validate path containment and historical immutability.
        if (
          !target.path ||
          target.path.startsWith('/') ||
          target.path.split('/').includes('..')
        ) {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'invalid_path',
            reason: `Refused to open path outside workspace: ${target.path}`,
            retryable: false,
          }
        }
        if (target.historical && target.revision) {
          if (!runtime?.scm) {
            return {
              ok: false,
              intentId: intent.intentId,
              code: 'unavailable',
              reason: 'SCM owner unavailable to read historical revision.',
              retryable: true,
            }
          }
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
          setActiveTab('editor')
          return { ok: true, intentId: intent.intentId, viewId: 'editor' }
        }
        openInTerminalIde(workspaceId, target.path, target.startLine)
        return { ok: true, intentId: intent.intentId, viewId: 'editor' }
      },
    })
    return unregister
  }, [workspaceId, projectId, runtime, openInTerminalIde, setRunTarget])

  const handleAttachToDraft = useCallback(
    (targetDraftKey: string, reference: ComposerReference) => {
      if (onAddToChat) {
        onAddToChat(reference)
        return
      }
      useComposerReferences.getState().addForDraft(targetDraftKey, reference)
      focusComposer()
    },
    [onAddToChat],
  )

  const handleEditorFeedback = useCallback(
    (item: ReviewFeedbackItem) => {
      handleAttachToDraft(item.draftKey, toComposerReference(item))
    },
    [handleAttachToDraft],
  )

  const handleEditFile = useCallback(
    (path: string, line?: number) => {
      if (!workspaceId) return
      // Manual file inspection/editing suspends auto-follow without losing data (CODE-04).
      if (useFollow.getState().following) {
        useFollow.getState().pause('manual-navigation')
      }
      openInTerminalIde(workspaceId, path, line)
    },
    [workspaceId, openInTerminalIde],
  )

  const handleInspectHistorical = useCallback(
    (input: {
      path: string
      revisionLabel: string
      text: string
      line?: number
    }) => {
      if (!workspaceId) return
      setHistoricalTarget({
        workspaceId,
        path: input.path,
        ...(input.line !== undefined
          ? { startLine: input.line, endLine: input.line }
          : {}),
        historical: {
          revisionLabel: input.revisionLabel,
          text: input.text,
        },
      })
      if (layoutMode !== 'split') {
        setActiveTab('editor')
      }
    },
    [workspaceId, layoutMode],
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
        activePath: activeFilePath,
        activeView: layoutMode === 'split' ? 'split' : activeTab,
        connection: 'ready',
      })
    },
    [workspaceId, projectId, activeFilePath, layoutMode, activeTab],
  )

  const handleEditorHostEvent = useCallback((event: PanelHostEvent) => {
    if (event.type === 'tabLabel') {
      setEditorTabMeta({ title: event.title, modified: event.modified })
    }
  }, [])

  const tabs = useMemo((): CodeTabDescriptor[] => {
    const editorLabel = historicalTarget
      ? (historicalTarget.path.split('/').at(-1) ?? 'Snapshot')
      : editorTabMeta.title && editorTabMeta.title !== 'Untitled'
        ? editorTabMeta.title
        : activeFilePath
          ? (activeFilePath.split('/').at(-1) ?? 'Editor')
          : 'Editor'
    return [
      { id: 'review', label: 'Review' },
      {
        id: 'editor',
        label: editorLabel,
        dirty: historicalTarget ? false : Boolean(editorTabMeta.modified),
        readOnly: Boolean(historicalTarget?.historical),
      },
    ]
  }, [historicalTarget, editorTabMeta, activeFilePath])

  if (access && !runtime) {
    return (
      <div
        data-ide-surface="terminal-ide"
        data-ide-docked={docked ? 'true' : 'false'}
        className="h-full min-h-0 min-w-0 flex-1"
      >
        <WorkspaceUnavailable access={access} loading={false} retry={retry} />
      </div>
    )
  }
  if (!projectId || !workspaceId || !runtime) {
    return (
      <div
        data-ide-surface="terminal-ide"
        data-ide-docked={docked ? 'true' : 'false'}
        role="status"
        className="flex h-full min-h-0 min-w-0 flex-1 items-center justify-center p-3 text-sm text-ink-muted"
      >
        Opening workspace…
      </div>
    )
  }

  const showSplit = layoutMode === 'split'
  const showReview = activeTab === 'review' || showSplit
  const showEditor = activeTab === 'editor' || showSplit
  const showTerminalIde = showEditor && !historicalTarget

  return (
    <div
      data-ide-surface="terminal-ide"
      data-code-surface="theorem-code"
      data-ide-docked={docked ? 'true' : 'false'}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <WorkspaceNotice access={access} retry={retry} />
      <CodePanelTabs
        tabs={tabs}
        activeTab={activeTab}
        layoutMode={layoutMode}
        canSplit
        onSelectTab={(next) => {
          setActiveTab(next)
          if (next === 'editor' && historicalTarget) {
            setHistoricalTarget(undefined)
          }
        }}
        onToggleSplit={() =>
          setLayoutMode((mode) => (mode === 'split' ? 'tabbed' : 'split'))
        }
        onDismissTab={
          historicalTarget
            ? () => {
                setHistoricalTarget(undefined)
              }
            : undefined
        }
      />

      <div
        className={
          showSplit
            ? 'relative grid min-h-0 flex-1 grid-cols-1 divide-y divide-separator overflow-hidden lg:grid-cols-2 lg:divide-x lg:divide-y-0'
            : 'relative flex min-h-0 flex-1 overflow-hidden'
        }
      >
        <div
          role="tabpanel"
          aria-labelledby="code-tab-review"
          hidden={!showReview}
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          <CodeReviewPanel
            key={runtime.key}
            workspaceId={workspaceId}
            draftKey={draftKey}
            scm={runtime.scm}
            delegations={runtime.delegations}
            runTarget={effectiveRunTarget}
            source={reviewSource}
            onSourceChange={setReviewSource}
            refreshSignal={refreshSignal}
            work={own.work}
            onWorkChange={(patch) =>
              keepReview(({ work }) => ({ work: { ...work, ...patch } }))
            }
            onEditFile={handleEditFile}
            onInspectHistorical={handleInspectHistorical}
            onAttachToDraft={handleAttachToDraft}
            onStatusSummary={handleStatusSummary}
          />
        </div>

        <div
          role="tabpanel"
          aria-labelledby="code-tab-editor"
          hidden={!showEditor}
          className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        >
          {/* Chromeless single-panel Rust/Ratzilla Editor over the shared workspace runtime. */}
          <div
            hidden={!showTerminalIde}
            className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
          >
            <PanelSurface
              kind="document"
              runtime={runtime}
              continuityKey={`terminal-ide-editor:${workspaceId}`}
              label="Editor"
              shown={showTerminalIde}
              focusOnMount={showTerminalIde}
              onHost={handlePanelHost}
              onHostEvent={handleEditorHostEvent}
            />
          </div>

          {/* Read-only historical snapshot viewer (never mutates immutable snapshots; "Edit current working copy" routes to the live Editor). */}
          {historicalTarget && (
            <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
              <CodeEditorPane
                documents={runtime.documents}
                target={historicalTarget}
                draftKey={draftKey}
                onAttachFeedback={handleEditorFeedback}
                onEditCurrentWorkingCopy={(path, line) =>
                  handleEditFile(path, line)
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
