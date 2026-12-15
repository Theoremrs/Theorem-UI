// SOURCING: zustand + zustand/middleware persist (as components/shell/shell-state and lib/workbench/activity/arrangement keep per-browser preferences); implements AGENT-PRESENCE-REDESIGN-BRIEF.md §5 and SPEC-UNIFIED-AGENT-EXPERIENCE-1.0.md Rev 1.1 (CP-02, CP-03, WS-04, PRES-02, PRES-03, PRES-06, PRES-10). Binds an inline command call to its canonical command/run/session/workspace/thread identity without creating a second execution registry or inferring targets from command text or labels.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CallState } from '@/components/chat/theorem-parts'
import { useShell } from '@/components/shell/shell-state'
import type { PlacementChoice } from '@/components/workbench/placement'
import { useActivityView } from './activity/arrangement'
import { activitySource, activitySources } from './activity/sources'
import type { ActivitySource } from './activity/sources'

/**
 * Authoritative continuity mode for an inline command entering the workspace.
 * Never fabricates an interactive PTY when none exists (AGENT-PRESENCE-REDESIGN-BRIEF.md §5).
 */
export type CommandWorkMode =
  | 'interactive-terminal'
  | 'live-command'
  | 'completed-command'
  | 'agent-session'
  | 'observation'

export interface CommandWorkBinding {
  /** Canonical command-call or host-call part identifier; never derived from command text. */
  commandCallId: string
  /** Canonical parent run identifier when carried by the message or call. */
  runId?: string
  /** Canonical agent session or side-chat identifier when backed by one. */
  agentSessionId?: string
  /** Canonical interactive terminal session resource (`workspace/session` or session id). */
  terminalSessionId?: string
  /** Canonical workspace identifier when carried by the call or owner. */
  workspaceId?: string
  /** Originating conversation thread identifier. */
  threadId?: string
  /** Project scope identifier. */
  projectId?: string
  /** Honest expansion behavior mode for this originating work. */
  mode: CommandWorkMode
  /** Retained command snapshot for honest non-PTY, completed, or observational views. */
  command: string
  stdout: string
  stderr: string
  exitCode?: number
  state: CallState
  /** When this snapshot was observed, in ms. */
  observedAt?: number
}

export type ExpansionPreference = 'full' | 'drawer'

export interface ReturnContext {
  origin: HTMLElement | null
  scrollContainer: HTMLElement | null
  scrollTop: number
  previousPlacement: PlacementChoice | undefined
}

type Json = Record<string, unknown>

const asObject = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined

/**
 * Determines the honest expansion mode for an inline command without fabricating
 * an interactive PTY or pretending a completed/saved record is live.
 */
export function resolveCommandWorkMode({
  state,
  terminalSessionId,
  agentSessionId,
  observationOnly,
}: {
  state: CallState
  terminalSessionId?: string
  agentSessionId?: string
  observationOnly?: boolean
}): CommandWorkMode {
  if (observationOnly) return 'observation'
  const live = state === 'running' || state === 'awaiting'
  if (live && terminalSessionId) return 'interactive-terminal'
  if (live) return 'live-command'
  if (agentSessionId && !terminalSessionId) return 'agent-session'
  return 'completed-command'
}

/**
 * Stable canonical key for identity continuity verification (PRES-03).
 * Never derives identity from command text, display label, or pane position.
 */
export function workIdentityKey(binding: CommandWorkBinding): string {
  if (binding.terminalSessionId) return `terminal:${binding.terminalSessionId}`
  if (binding.agentSessionId) return `sideChat:${binding.agentSessionId}`
  return `command:${binding.commandCallId}`
}

/**
 * Extracts canonical work identifiers from a tool-call part and its surrounding
 * message/thread context. Returns undefined when no canonical call ID exists.
 */
export function readToolCommandBinding({
  toolCallId,
  args,
  result,
  command,
  stdout,
  stderr,
  exitCode,
  state,
  runId,
  threadId,
  projectId,
  observationOnly,
}: {
  toolCallId?: string
  args: unknown
  result: unknown
  command: string
  stdout: string
  stderr: string
  exitCode?: number
  state: CallState
  runId?: string
  threadId?: string
  projectId?: string
  observationOnly?: boolean
}): CommandWorkBinding | undefined {
  const argObj = asObject(args)
  const resObj = asObject(result)
  const commandCallId =
    nonEmpty(toolCallId) ??
    nonEmpty(resObj.commandCallId) ??
    nonEmpty(resObj.callId) ??
    nonEmpty(argObj.callId)
  if (!commandCallId) return undefined

  const workspaceId =
    nonEmpty(resObj.workspaceId) ??
    nonEmpty(resObj.workspace) ??
    nonEmpty(argObj.workspaceId) ??
    nonEmpty(argObj.workspace)
  const rawSession =
    nonEmpty(resObj.terminalSessionId) ??
    nonEmpty(resObj.terminalSession) ??
    nonEmpty(resObj.sessionId) ??
    nonEmpty(argObj.terminalSessionId) ??
    nonEmpty(argObj.sessionId)
  const terminalSessionId =
    rawSession && workspaceId && !rawSession.includes('/')
      ? `${workspaceId}/${rawSession}`
      : rawSession
  const agentSessionId =
    nonEmpty(resObj.agentSessionId) ??
    nonEmpty(resObj.sideChatId) ??
    nonEmpty(argObj.agentSessionId)
  const resolvedRunId =
    nonEmpty(resObj.runId) ?? nonEmpty(argObj.runId) ?? nonEmpty(runId)

  return {
    commandCallId,
    ...(resolvedRunId ? { runId: resolvedRunId } : {}),
    ...(agentSessionId ? { agentSessionId } : {}),
    ...(terminalSessionId ? { terminalSessionId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(projectId ? { projectId } : {}),
    mode: resolveCommandWorkMode({
      state,
      terminalSessionId,
      agentSessionId,
      observationOnly,
    }),
    command,
    stdout,
    stderr,
    ...(exitCode !== undefined ? { exitCode } : {}),
    state,
  }
}

/**
 * Extracts canonical work identifiers from a `theorem-host_call` data part.
 * Returns undefined when no canonical call/part identifier is present.
 */
export function readHostCommandBinding(
  call: unknown,
  {
    command,
    stdout,
    stderr,
    exitCode,
    state,
    runId,
    threadId,
    projectId,
    observationOnly,
  }: {
    command: string
    stdout: string
    stderr: string
    exitCode?: number
    state: CallState
    runId?: string
    threadId?: string
    projectId?: string
    observationOnly?: boolean
  },
): CommandWorkBinding | undefined {
  const obj = asObject(call)
  const terminal = asObject(obj.terminal)
  const commandCallId =
    nonEmpty(obj.partId) ??
    nonEmpty(obj.callId) ??
    nonEmpty(obj.id) ??
    nonEmpty(terminal.callId)
  if (!commandCallId) return undefined

  const workspaceId =
    nonEmpty(terminal.workspaceId) ??
    nonEmpty(terminal.workspace) ??
    nonEmpty(obj.workspaceId) ??
    nonEmpty(obj.workspace)
  const rawSession =
    nonEmpty(terminal.terminalSessionId) ??
    nonEmpty(terminal.sessionId) ??
    nonEmpty(terminal.session) ??
    nonEmpty(obj.terminalSessionId) ??
    nonEmpty(obj.sessionId)
  const terminalSessionId =
    rawSession && workspaceId && !rawSession.includes('/')
      ? `${workspaceId}/${rawSession}`
      : rawSession
  const agentSessionId =
    nonEmpty(obj.agentSessionId) ?? nonEmpty(terminal.agentSessionId)
  const resolvedRunId = nonEmpty(obj.runId) ?? nonEmpty(runId)

  return {
    commandCallId,
    ...(resolvedRunId ? { runId: resolvedRunId } : {}),
    ...(agentSessionId ? { agentSessionId } : {}),
    ...(terminalSessionId ? { terminalSessionId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(projectId ? { projectId } : {}),
    mode: resolveCommandWorkMode({
      state,
      terminalSessionId,
      agentSessionId,
      observationOnly,
    }),
    command,
    stdout,
    stderr,
    ...(exitCode !== undefined ? { exitCode } : {}),
    state,
  }
}

/** Finds the nearest scrollable ancestor around an inline terminal so return restores reading position. */
function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
  let cursor = element?.parentElement ?? null
  while (cursor) {
    const style = getComputedStyle(cursor)
    if (
      /(auto|scroll)/.test(style.overflowY) &&
      cursor.scrollHeight > cursor.clientHeight
    )
      return cursor
    cursor = cursor.parentElement
  }
  return null
}

/** Honest human-readable label for the originating work's continuity mode. */
export function commandWorkModeLabel(binding: CommandWorkBinding): string {
  switch (binding.mode) {
    case 'interactive-terminal':
      return 'Live terminal session'
    case 'live-command':
      return 'Running · no interactive PTY'
    case 'completed-command':
      if (binding.state === 'failed' || (binding.exitCode !== undefined && binding.exitCode !== 0))
        return binding.exitCode !== undefined
          ? `Failed · exit ${binding.exitCode}`
          : 'Failed · retained output'
      if (binding.state === 'interrupted') return 'Interrupted · retained output'
      return binding.exitCode !== undefined
        ? `Completed · exit ${binding.exitCode}`
        : 'Completed · retained output'
    case 'agent-session':
      return 'Agent session'
    case 'observation':
      return 'Saved observation · read-only'
  }
}

export type RevealStatus =
  | 'idle'
  | 'waiting_for_host'
  | 'revealing'
  | 'revealed'
  | 'unavailable'

export interface OwnerRevealReceipt {
  target: string
  owner: 'terminal' | 'sideChat'
  outcome: 'revealed' | 'unavailable'
  observedAt: number
}

let pendingCleanup: (() => void) | undefined

function cancelPendingReveal() {
  pendingCleanup?.()
  pendingCleanup = undefined
}

async function performOwnerReveal(
  binding: CommandWorkBinding,
  source: ActivitySource,
  isCurrent: () => boolean,
  onDone: (status: 'revealed' | 'unavailable', receipt: OwnerRevealReceipt) => void,
) {
  const controller = new AbortController()
  const prevCleanup = pendingCleanup
  pendingCleanup = () => {
    prevCleanup?.()
    controller.abort()
  }
  const target = binding.terminalSessionId ?? binding.agentSessionId ?? binding.commandCallId
  const owner: 'terminal' | 'sideChat' = binding.terminalSessionId
    ? 'terminal'
    : 'sideChat'
  try {
    const shown =
      binding.terminalSessionId && source.revealTerminal
        ? await source.revealTerminal(binding.terminalSessionId, controller.signal)
        : binding.agentSessionId && source.revealSideChat
          ? await source.revealSideChat(binding.agentSessionId, controller.signal)
          : false
    if (controller.signal.aborted || !isCurrent()) return
    const outcome = shown ? 'revealed' : 'unavailable'
    onDone(outcome, { target, owner, outcome, observedAt: Date.now() })
  } catch {
    if (controller.signal.aborted || !isCurrent()) return
    onDone('unavailable', {
      target,
      owner,
      outcome: 'unavailable',
      observedAt: Date.now(),
    })
  }
}

interface WorkspaceOriginState {
  /** The canonical work currently focused in the expanded workspace from an inline terminal. */
  originatingWork: CommandWorkBinding | null
  /** Saved conversation location & focus target so Return restores the prior state (PRES-10). */
  returnContext: ReturnContext | null
  /** User's explicit expansion preference; defaults to direct immersive workspace ('full', CP-02). */
  preferredExpansion: ExpansionPreference
  /** Last owner reveal status for honest local feedback without fabricating live connectivity. */
  revealStatus: RevealStatus
  /** Inspectable receipt from the last owner reveal call. */
  lastOwnerReceipt: OwnerRevealReceipt | null
  /** Open the originating inline work directly in the workspace without starting a new run. */
  openFromInline: (
    binding: CommandWorkBinding,
    options?: { origin?: HTMLElement | null; placement?: ExpansionPreference },
  ) => Promise<void>
  /** Run a human-initiated built-in workbench action via the mounted project ActivitySource. */
  invokeWorkbenchAction: (action: string, projectId?: string) => boolean
  /** Open the optional bottom drawer over conversation to check a second agent without leaving chat. */
  openDrawerCheck: (selectKey?: string, origin?: HTMLElement | null) => void
  /** Keep the expanded view synced with live updates from the same canonical command call. */
  syncOriginatingWork: (binding: CommandWorkBinding) => void
  /** Restore the originating conversation, scroll position, and focus without stopping execution. */
  returnToConversation: () => void
  /** Clear originating work banner without altering execution. */
  clearOriginatingWork: () => void
  setPreferredExpansion: (preference: ExpansionPreference) => void
}

export const useWorkspaceOrigin = create<WorkspaceOriginState>()(
  persist(
    (set, get) => ({
      originatingWork: null,
      returnContext: null,
      preferredExpansion: 'full',
      revealStatus: 'idle',
      lastOwnerReceipt: null,
      openFromInline: async (binding, options = {}) => {
        cancelPendingReveal()
        const origin =
          options.origin === undefined
            ? document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null
            : options.origin
        const scrollContainer = findScrollContainer(origin)
        const shell = useShell.getState()
        const targetMode = options.placement ?? get().preferredExpansion
        const needsOwnerReveal = Boolean(
          binding.terminalSessionId || binding.agentSessionId,
        )

        set({
          originatingWork: binding,
          returnContext: {
            origin,
            scrollContainer,
            scrollTop: scrollContainer?.scrollTop ?? 0,
            previousPlacement: shell.workbench,
          },
          revealStatus: needsOwnerReveal ? 'revealing' : 'idle',
          lastOwnerReceipt: null,
        })

        // Close any open Activity overlay so the real immersive workbench owns the area (CP-02, WS-01).
        if (useActivityView.getState().open) {
          useActivityView.setState({ open: false, expanded: false })
        }

        // Open directly into immersive full workspace by default, or the saved drawer preference.
        if (targetMode === 'drawer') {
          shell.setWorkbench(shell.lastCompanion)
        } else {
          shell.setWorkbench('full')
        }

        if (!needsOwnerReveal) return

        const project = binding.projectId ?? shell.projectId
        if (!project) {
          set({ revealStatus: 'unavailable' })
          return
        }

        const isCurrent = () =>
          get().originatingWork?.commandCallId === binding.commandCallId
        const onDone = (
          outcome: 'revealed' | 'unavailable',
          receipt: OwnerRevealReceipt,
        ) => {
          set({ revealStatus: outcome, lastOwnerReceipt: receipt })
        }

        const immediate = activitySource(project)
        if (immediate) {
          await performOwnerReveal(binding, immediate, isCurrent, onDone)
          return
        }

        // Workbench mounts lazily on first expansion: wait for its real ActivitySource
        // registration rather than falsely declaring the session unavailable.
        set({ revealStatus: 'waiting_for_host' })
        const unsubscribe = activitySources.subscribe(() => {
          const registered = activitySource(project)
          if (!registered) return
          unsubscribe()
          pendingCleanup = undefined
          if (!isCurrent()) return
          set({ revealStatus: 'revealing' })
          void performOwnerReveal(binding, registered, isCurrent, onDone)
        })
        pendingCleanup = unsubscribe
      },
      invokeWorkbenchAction: (action, projectId) => {
        const project =
          projectId ??
          get().originatingWork?.projectId ??
          useShell.getState().projectId
        if (!project) return false
        const source = activitySource(project)
        if (!source?.act) return false
        try {
          const reply = JSON.parse(source.act(action)) as { outcome?: string }
          return reply.outcome === 'accepted'
        } catch {
          return false
        }
      },
      openDrawerCheck: (selectKey, origin) => {
        const shell = useShell.getState()
        if (shell.workbench === 'full') shell.setWorkbench('closed')
        useActivityView.getState().openView({
          ...(origin !== undefined ? { origin } : {}),
          ...(selectKey ? { select: selectKey } : {}),
        })
      },
      syncOriginatingWork: (binding) => {
        const current = get().originatingWork
        if (!current || current.commandCallId !== binding.commandCallId) return
        if (
          current.stdout === binding.stdout &&
          current.stderr === binding.stderr &&
          current.state === binding.state &&
          current.exitCode === binding.exitCode &&
          current.mode === binding.mode
        )
          return
        set({ originatingWork: { ...current, ...binding } })
      },
      returnToConversation: () => {
        cancelPendingReveal()
        const { returnContext } = get()
        const shell = useShell.getState()
        // Never stops or cancels execution — detaches/hides the workspace view only (UX-02, IN-06).
        const restoreTo =
          returnContext?.previousPlacement &&
          returnContext.previousPlacement !== 'full'
            ? returnContext.previousPlacement
            : 'closed'
        shell.setWorkbench(restoreTo)
        set({
          originatingWork: null,
          returnContext: null,
          revealStatus: 'idle',
        })

        requestAnimationFrame(() => {
          if (returnContext?.scrollContainer?.isConnected) {
            returnContext.scrollContainer.scrollTop = returnContext.scrollTop
          }
          if (returnContext?.origin?.isConnected) {
            returnContext.origin.focus({ preventScroll: true })
          }
        })
      },
      clearOriginatingWork: () => {
        cancelPendingReveal()
        set({ originatingWork: null, revealStatus: 'idle' })
      },
      setPreferredExpansion: (preferredExpansion) => set({ preferredExpansion }),
    }),
    {
      name: 'theorem.workspace-origin',
      version: 1,
      partialize: (state) => ({
        preferredExpansion: state.preferredExpansion,
      }),
    },
  ),
)
