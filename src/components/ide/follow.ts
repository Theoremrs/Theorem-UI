// SOURCING: zustand (native Workbench navigation, reveal queue, follow state,
// and live status bridge replacing the retired Penpal/Theia proxy),
// assistant-ui useAuiState (working runs), @tanstack/react-router useNavigate
// (canonical /code route), and active project scope. Zero Penpal dependency.
import { useAuiState } from '@assistant-ui/react'
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { create } from 'zustand'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { useActiveProject } from '@/components/shell/projects'
import { workingRuns } from '@/lib/theorem/working-runs'
import type { DelegationChanges } from './ide-contract'

export type WorkbenchRevealTarget =
  | {
      kind: 'file'
      workspaceId: string
      projectId?: string
      path: string
      /** One-based inclusive line range. */
      startLine?: number
      endLine?: number
      /** Optional historical/immutable revision identity; never silently replaced with current file. */
      revision?: string
      historical?: boolean
      preview?: boolean
    }
  | {
      kind: 'diff'
      workspaceId: string
      projectId?: string
      source: 'working' | 'staged' | 'branch' | 'run'
      path?: string
      baseRef?: string
      runId?: string
      delegationId?: string
      commit?: string
    }
  | {
      kind: 'delegation-changes'
      workspaceId: string
      projectId?: string
      runId: string
      delegationId: string
      path?: string
    }

export interface RevealIntent {
  readonly intentId: string
  readonly workspaceId: string
  readonly projectId?: string
  readonly target: WorkbenchRevealTarget
  readonly createdAt: number
  readonly attempts: number
}

export type RevealAcknowledgement =
  | { readonly ok: true; readonly intentId: string; readonly viewId?: string }
  | {
      readonly ok: false
      readonly intentId: string
      readonly code: string
      readonly reason: string
      readonly retryable?: boolean
    }

export interface RevealFailure {
  readonly intent: RevealIntent
  readonly code: string
  readonly reason: string
  readonly retryable: boolean
}

export interface WorkbenchStatusSummary {
  readonly workspaceId: string
  readonly projectId?: string
  readonly branch?: string | null
  readonly head?: string | null
  readonly dirtyCount?: number
  readonly activePath?: string
  readonly activeView?: 'review' | 'editor' | 'workbench' | 'split'
  readonly connection?: 'connecting' | 'ready' | 'unavailable' | 'error'
  readonly errorMessage?: string
}

export interface WorkbenchRevealHandler {
  readonly workspaceId: string
  readonly projectId?: string
  readonly epoch?: string
  /** Optional predicate narrowing which reveal target kinds this panel owns. */
  readonly supports?: (target: WorkbenchRevealTarget) => boolean
  reveal: (intent: RevealIntent) => Promise<RevealAcknowledgement>
  setFollowedRuns?: (runIds: readonly string[]) => void
}

export type FollowPauseReason = 'user' | 'manual-navigation' | 'dirty-edit'

const MAX_ACKED_IDS = 128

function nextIntentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `reveal-${crypto.randomUUID()}`
  }
  return `reveal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

type FollowState = {
  following: boolean
  pausedReason: FollowPauseReason | undefined
  followedRuns: readonly string[]
  /** Active scope generation incremented whenever workspace/project scope switches. */
  scopeGeneration: number
  activeWorkspaceId: string | undefined
  activeProjectId: string | undefined
  /** Mounted native Workbench handler for the active workspace, if ready. */
  handler: WorkbenchRevealHandler | undefined
  /** All mounted composable panel reveal handlers (Editor, Review, etc.). */
  handlers: readonly WorkbenchRevealHandler[]
  /** Pending reveal intent queued before mount/readiness; cleared only after acknowledgement. */
  pendingIntent: RevealIntent | undefined
  /** Intent currently being delivered to the mounted Workbench. */
  inFlightIntentId: string | undefined
  /** Bounded set of acknowledged intent IDs so retries/replays never apply twice. */
  acknowledgedIds: readonly string[]
  /** Visible, retryable error from the most recent reveal refusal in the current scope. */
  lastRevealError: RevealFailure | undefined
  /** Truthful live status published by the mounted native Workbench owner. */
  workbenchStatus: WorkbenchStatusSummary | undefined
  pause: (reason?: FollowPauseReason) => void
  resume: () => void
  setScope: (projectId: string | undefined, workspaceId: string | undefined) => void
  registerHandler: (handler: WorkbenchRevealHandler) => () => void
  setWorkbenchStatus: (status: WorkbenchStatusSummary | undefined) => void
  setFollowedRuns: (runs: readonly string[]) => void
  requestReveal: (
    target: WorkbenchRevealTarget,
    options?: { intentId?: string },
  ) => Promise<RevealAcknowledgement | undefined>
  retryLastReveal: () => Promise<RevealAcknowledgement | undefined>
  dismissRevealError: () => void
  /**
   * Notifies the bridge of an authorized agent document edit in `workspaceId`.
   * Advances the Workbench only when Follow is enabled and `runId` is in `followedRuns`.
   */
  notifyAgentEdit: (event: {
    workspaceId: string
    projectId?: string
    runId: string
    path: string
    startLine?: number
    endLine?: number
    hasDirtyUserBuffer?: boolean
  }) => Promise<boolean>
}

function activeHandlers(
  state: FollowState,
): readonly WorkbenchRevealHandler[] {
  if (!state.handler) return []
  return state.handlers.length > 0 ? state.handlers : [state.handler]
}

function selectHandler(
  state: FollowState,
  intent: RevealIntent,
): WorkbenchRevealHandler | undefined {
  const candidates = activeHandlers(state).filter(
    (h) =>
      h.workspaceId === intent.workspaceId &&
      (!h.supports || h.supports(intent.target)),
  )
  if (candidates.length === 0) return undefined
  // Prefer a specialized panel handler (e.g. Editor for `file`, Review for `diff`)
  // over a catch-all handler; break ties by most recently registered.
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (candidates[i]?.supports) return candidates[i]
  }
  return candidates[candidates.length - 1]
}

async function deliverIntent(
  get: () => FollowState,
  set: (
    partial:
      | Partial<FollowState>
      | ((state: FollowState) => Partial<FollowState>),
  ) => void,
  intent: RevealIntent,
): Promise<RevealAcknowledgement | undefined> {
  const state = get()
  if (state.acknowledgedIds.includes(intent.intentId)) {
    if (state.pendingIntent?.intentId === intent.intentId) {
      set({ pendingIntent: undefined })
    }
    return { ok: true, intentId: intent.intentId }
  }
  const handler = selectHandler(state, intent)
  if (!handler) {
    // Queue until a matching panel handler for the target workspace mounts.
    set({ pendingIntent: intent, lastRevealError: undefined })
    return undefined
  }
  const startGen = state.scopeGeneration
  const startWorkspace = state.activeWorkspaceId ?? handler.workspaceId
  set({
    pendingIntent: intent,
    inFlightIntentId: intent.intentId,
    lastRevealError: undefined,
  })
  let ack: RevealAcknowledgement
  try {
    ack = await handler.reveal(intent)
  } catch (error) {
    ack = {
      ok: false,
      intentId: intent.intentId,
      code: 'reveal_failed',
      reason: error instanceof Error ? error.message : String(error),
      retryable: true,
    }
  }
  const now = get()
  // Race & scope guard (CODE-03, AC-05): discard late responses if scope moved
  // or a newer intent superseded this one.
  const stillRegistered = activeHandlers(now).includes(handler)
  const scopeChanged =
    now.scopeGeneration !== startGen ||
    (now.activeWorkspaceId !== undefined &&
      now.activeWorkspaceId !== startWorkspace) ||
    !stillRegistered
  const superseded =
    now.pendingIntent !== undefined &&
    now.pendingIntent.intentId !== intent.intentId
  if (scopeChanged || superseded) {
    if (now.inFlightIntentId === intent.intentId) {
      set({ inFlightIntentId: undefined })
    }
    return undefined
  }
  if (ack.ok) {
    const nextAcked = [...now.acknowledgedIds, intent.intentId].slice(
      -MAX_ACKED_IDS,
    )
    set({
      pendingIntent: undefined,
      inFlightIntentId: undefined,
      acknowledgedIds: nextAcked,
      lastRevealError: undefined,
    })
  } else {
    set({
      pendingIntent: undefined,
      inFlightIntentId: undefined,
      lastRevealError: {
        intent,
        code: ack.code,
        reason: ack.reason,
        retryable: ack.retryable ?? true,
      },
    })
  }
  return ack
}

export const useFollow = create<FollowState>()((set, get) => ({
  following: true,
  pausedReason: undefined,
  followedRuns: [],
  scopeGeneration: 0,
  activeWorkspaceId: undefined,
  activeProjectId: undefined,
  handler: undefined,
  handlers: [],
  pendingIntent: undefined,
  inFlightIntentId: undefined,
  acknowledgedIds: [],
  lastRevealError: undefined,
  workbenchStatus: undefined,

  pause: (reason = 'user') => set({ following: false, pausedReason: reason }),
  resume: () => set({ following: true, pausedReason: undefined }),

  setScope: (projectId, workspaceId) => {
    const current = get()
    if (
      current.activeProjectId === projectId &&
      current.activeWorkspaceId === workspaceId
    ) {
      return
    }
    // Scope switch invalidates any stale errors or foreign-workspace pending intents.
    const keepPending =
      current.pendingIntent &&
      workspaceId !== undefined &&
      current.pendingIntent.workspaceId === workspaceId
        ? current.pendingIntent
        : undefined
    set({
      scopeGeneration: current.scopeGeneration + 1,
      activeProjectId: projectId,
      activeWorkspaceId: workspaceId,
      pendingIntent: keepPending,
      inFlightIntentId: undefined,
      lastRevealError: undefined,
      workbenchStatus:
        current.workbenchStatus?.workspaceId === workspaceId
          ? current.workbenchStatus
          : undefined,
    })
  },

  registerHandler: (handler) => {
    const current = get()
    const baseHandlers = activeHandlers(current)
    const nextHandlers = [...baseHandlers.filter((h) => h !== handler), handler]
    const scopeChanged =
      current.activeWorkspaceId !== undefined &&
      current.activeWorkspaceId !== handler.workspaceId
    set({
      handler,
      handlers: nextHandlers,
      activeWorkspaceId: handler.workspaceId,
      activeProjectId: handler.projectId ?? current.activeProjectId,
      ...(scopeChanged
        ? {
            scopeGeneration: current.scopeGeneration + 1,
            lastRevealError: undefined,
            inFlightIntentId: undefined,
          }
        : {}),
    })
    if (current.followedRuns.length > 0) {
      handler.setFollowedRuns?.(current.followedRuns)
    }
    const pending = get().pendingIntent
    if (
      pending &&
      pending.workspaceId === handler.workspaceId &&
      (!handler.supports || handler.supports(pending.target))
    ) {
      void deliverIntent(get, set, pending)
    }
    return () => {
      const latest = get()
      const remaining = activeHandlers(latest).filter((h) => h !== handler)
      if (remaining.length !== activeHandlers(latest).length) {
        set({
          handlers: remaining,
          handler: remaining[remaining.length - 1],
          inFlightIntentId:
            remaining.length === 0 ? undefined : latest.inFlightIntentId,
        })
      }
    }
  },

  setWorkbenchStatus: (status) => {
    const current = get()
    if (
      status &&
      current.activeWorkspaceId &&
      status.workspaceId !== current.activeWorkspaceId
    ) {
      return
    }
    set({ workbenchStatus: status })
  },

  setFollowedRuns: (runs) => {
    const prev = get().followedRuns
    if (
      prev.length === runs.length &&
      prev.every((id, index) => id === runs[index])
    ) {
      return
    }
    set({ followedRuns: runs })
    for (const h of activeHandlers(get())) {
      h.setFollowedRuns?.(runs)
    }
  },

  requestReveal: async (target, options) => {
    const intentId = options?.intentId ?? nextIntentId()
    const current = get()
    if (current.acknowledgedIds.includes(intentId)) {
      return { ok: true, intentId }
    }
    const intent: RevealIntent = {
      intentId,
      workspaceId: target.workspaceId,
      projectId: target.projectId,
      target,
      createdAt: Date.now(),
      attempts: 1,
    }
    return deliverIntent(get, set, intent)
  },

  retryLastReveal: async () => {
    const state = get()
    const failed = state.lastRevealError
    if (!failed || !failed.retryable) return undefined
    if (
      state.activeWorkspaceId &&
      failed.intent.workspaceId !== state.activeWorkspaceId
    ) {
      return {
        ok: false,
        intentId: failed.intent.intentId,
        code: 'scope_mismatch',
        reason: 'Workspace changed; cannot apply an older reveal to this workspace.',
        retryable: false,
      }
    }
    const retried: RevealIntent = {
      ...failed.intent,
      attempts: failed.intent.attempts + 1,
    }
    return deliverIntent(get, set, retried)
  },

  dismissRevealError: () => set({ lastRevealError: undefined }),

  notifyAgentEdit: async (event) => {
    const state = get()
    if (!state.following) return false
    if (!state.followedRuns.includes(event.runId)) return false
    if (
      state.activeWorkspaceId &&
      event.workspaceId !== state.activeWorkspaceId
    ) {
      return false
    }
    if (event.hasDirtyUserBuffer) {
      // Never clobber or lose a human's dirty edit; suspend auto-follow instead.
      state.pause('dirty-edit')
      return false
    }
    const ack = await state.requestReveal({
      kind: 'file',
      workspaceId: event.workspaceId,
      projectId: event.projectId,
      path: event.path,
      startLine: event.startLine,
      endLine: event.endLine,
      preview: true,
    })
    return Boolean(ack?.ok)
  },
}))

/** Opens an artifact the working turn wrote, unless the person paused Follow. */
export function followArtifact(artifactId: string) {
  if (useFollow.getState().following)
    useArtifactView.getState().open(artifactId)
}

/**
 * The project's workspace on the host. Host workspace ids are directory names
 * of ASCII letters, digits, `_` and `-`; project ids carry a `:`.
 */
export const workspaceIdOf = (projectId: string) =>
  projectId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80)

/** Opens a delegation's changes in Code mode, queueing if Code is cold. */
export function useOpenChanges() {
  const navigate = useNavigate()
  const { project } = useActiveProject()
  return (target: DelegationChanges) => {
    if (!project) return
    const workspaceId = workspaceIdOf(project.projectId)
    void useFollow.getState().requestReveal({
      kind: 'delegation-changes',
      workspaceId,
      projectId: project.projectId,
      runId: target.runId,
      delegationId: target.delegationId,
      ...(target.path ? { path: target.path } : {}),
    })
    void navigate({ to: '/code' })
  }
}

/**
 * Opens a file of the active project's workspace in Code mode with its
 * one-based inclusive lines highlighted. Explicitly requested by the person, so
 * it navigates to `/code` whether Follow is paused or enabled.
 */
export function useRevealFile() {
  const navigate = useNavigate()
  const { project } = useActiveProject()
  return (
    path: string,
    start?: number,
    end?: number,
    options?: { revision?: string; historical?: boolean },
  ) => {
    if (!project) return
    const workspaceId = workspaceIdOf(project.projectId)
    void useFollow.getState().requestReveal({
      kind: 'file',
      workspaceId,
      projectId: project.projectId,
      path,
      ...(start !== undefined ? { startLine: start } : {}),
      ...(end !== undefined ? { endLine: end } : {}),
      ...(options?.revision !== undefined
        ? { revision: options.revision }
        : {}),
      ...(options?.historical ? { historical: true } : {}),
      preview: true,
    })
    void navigate({ to: '/code' })
  }
}

export { workingRuns }

/** The conversation's working runs, as `workingRuns` joins them, or `undefined` when no thread runtime is mounted. */
export const useChatRuns = (): string | undefined =>
  useAuiState((s) =>
    s.optional.thread ? workingRuns(s.optional.thread.messages) : undefined,
  )

/** Syncs the conversation's working runs into the native Workbench Follow state. */
export function useFollowRuns(runs: string | undefined) {
  useEffect(() => {
    if (runs === undefined) return
    const list = runs ? runs.split(' ').filter(Boolean) : []
    useFollow.getState().setFollowedRuns(list)
  }, [runs])
}
