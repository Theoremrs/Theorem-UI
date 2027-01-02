// Explicit canvas / selection target contract for the Spaces floating composer (`MM-06`).
//
// A message sent from Spaces goes with the canvas that is open and the nodes selected on
// it, as a `kind: "canvas"` context reference. Core reads that canvas from its owner
// (`theorem_agent_stream/conversation_canvas.rs`), shows the assistant a summary of it,
// and lets the assistant read, change and run it. Every Spaces turn stays pinned to the
// canvas it was sent from, so navigating from Canvas A to Canvas B never misattributes
// Canvas A's reply to Canvas B.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'
import { openCanvasSaved, openCanvasSnapshot, useOpenCanvas } from '@/lib/patch/open-canvas'

/** The `objectType` Core reads as "a canvas the assistant can work on". */
export const CANVAS_OBJECT_TYPE = 'theorem.canvas.patch'

export type SpacesScopeMode = 'canvas' | 'general'

export type SpacesTurnTarget = {
  mode: SpacesScopeMode
  canvasId?: string
  canvasName?: string
  selectedNodeIds: Array<string>
  selectedNodeLabel?: string
  sentAtMs: number
  promptPreview?: string
}

type SpacesAssistantScopeState = {
  mode: SpacesScopeMode
  /** Targets keyed by `${threadId}:${messageId}` or `${threadId}:idx:${userTurnIndex}` */
  turnTargets: Record<string, SpacesTurnTarget>
  /** Most recent target sent on a thread (covers replies while streaming before durable ids settle). */
  latestByThread: Record<string, SpacesTurnTarget>
  /** Target captured right as the user hits send in Spaces (before a new thread receives its remoteId). */
  pendingTarget: SpacesTurnTarget | undefined
  setMode: (mode: SpacesScopeMode) => void
  toggleMode: () => void
  recordSendTarget: (
    threadId: string | undefined,
    messageId: string | undefined,
    userTurnIndex: number,
    target: SpacesTurnTarget,
  ) => void
  bindThreadTarget: (threadId: string, target: SpacesTurnTarget) => void
  clearPending: () => void
}

export const useSpacesAssistantScope = create<SpacesAssistantScopeState>((set) => ({
  mode: 'canvas',
  turnTargets: {},
  latestByThread: {},
  pendingTarget: undefined,
  setMode: (mode) => set({ mode }),
  toggleMode: () =>
    set((state) => ({ mode: state.mode === 'canvas' ? 'general' : 'canvas' })),
  recordSendTarget: (threadId, messageId, userTurnIndex, target) =>
    set((state) => {
      const nextTurnTargets = { ...state.turnTargets }
      const nextLatest = { ...state.latestByThread }
      if (threadId) {
        if (messageId) nextTurnTargets[`${threadId}:${messageId}`] = target
        nextTurnTargets[`${threadId}:idx:${userTurnIndex}`] = target
        nextLatest[threadId] = target
      }
      return {
        turnTargets: nextTurnTargets,
        latestByThread: nextLatest,
        pendingTarget: target,
      }
    }),
  bindThreadTarget: (threadId, target) =>
    set((state) => ({
      latestByThread: { ...state.latestByThread, [threadId]: target },
    })),
  clearPending: () => set({ pendingTarget: undefined }),
}))

/** The open canvas and what is selected on it, for display or for sending. */
export function currentSpacesTargetSnapshot(
  mode: SpacesScopeMode = useSpacesAssistantScope.getState().mode,
): SpacesTurnTarget {
  const open = mode === 'canvas' ? openCanvasSnapshot() : undefined
  if (!open) {
    return {
      mode: 'general',
      selectedNodeIds: [],
      sentAtMs: Date.now(),
    }
  }
  return {
    mode: 'canvas',
    canvasId: open.canvasId,
    canvasName: open.title,
    selectedNodeIds: open.selectedNodeIds,
    selectedNodeLabel: open.selectedLabel,
    sentAtMs: Date.now(),
  }
}

/**
 * Build the `kind: "canvas"` context reference Core admits when a message is sent from
 * `/spaces` with a canvas open. It names the canvas and the selected nodes and nothing
 * of their contents: Core reads the canvas itself, as the person, when the turn starts.
 * No revision is pinned; the sender waits for the canvas to be saved instead
 * (`openCanvasSaved`), so what Core reads is what the person sees.
 */
export function buildSpacesCanvasContextReference(
  mode: SpacesScopeMode = useSpacesAssistantScope.getState().mode,
): { reference?: TheoremContextReference; target: SpacesTurnTarget } {
  const open = mode === 'canvas' ? openCanvasSnapshot() : undefined
  const target = currentSpacesTargetSnapshot(mode)
  if (target.mode !== 'canvas' || !target.canvasId) return { target }
  const label = target.selectedNodeLabel
    ? `Canvas: ${target.canvasName} · ${target.selectedNodeLabel}`
    : `Canvas: ${target.canvasName}`
  const excerptPayload = {
    selectedNodeIds: target.selectedNodeIds,
    ...(open?.selectedNodes?.length
      ? { selectedNodes: open.selectedNodes }
      : {}),
  }
  const reference = {
    location: {
      resource: {
        kind: 'canvas',
        objectId: target.canvasId,
        objectType: open?.objectType ?? CANVAS_OBJECT_TYPE,
      },
    },
    label,
    excerpt: JSON.stringify(excerptPayload),
  } as unknown as TheoremContextReference
  return { reference, target }
}

export async function prepareSpacesCanvasContextReference() {
  const { store } = useOpenCanvas.getState()
  const scope = buildSpacesCanvasContextReference()
  if (scope.reference && store) await openCanvasSaved(undefined, store)
  return scope
}

/** Look up the origin canvas target for a rendered message in `SpacesAssistantPanel`. */
export function resolveMessageTarget(
  state: Pick<SpacesAssistantScopeState, 'turnTargets' | 'latestByThread' | 'pendingTarget'>,
  threadId: string | undefined,
  messageId: string | undefined,
  userTurnIndex: number,
): SpacesTurnTarget | undefined {
  if (threadId) {
    if (messageId && state.turnTargets[`${threadId}:${messageId}`]) {
      return state.turnTargets[`${threadId}:${messageId}`]
    }
    if (state.turnTargets[`${threadId}:idx:${userTurnIndex}`]) {
      return state.turnTargets[`${threadId}:idx:${userTurnIndex}`]
    }
    if (state.latestByThread[threadId]) {
      return state.latestByThread[threadId]
    }
  }
  return state.pendingTarget
}
