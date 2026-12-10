// Explicit canvas / selection target contract for the Spaces floating composer (`MM-06`).
//
// Makes the assistant's target predictable BEFORE sending (showing the open canvas and
// selected node vs General chat), transmits a verified `kind: "canvas"` context reference
// to Core, and pins every Spaces turn to the canvas where it was sent so navigating from
// Canvas A to Canvas B never misattributes Canvas A's reply to Canvas B.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { useProgramDoc } from '@/lib/program/store'

export type SpacesScopeMode = 'canvas' | 'general'

export type SpacesTurnTarget = {
  mode: SpacesScopeMode
  canvasNodeId?: string
  canvasName?: string
  contentId?: string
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

/** Resolve the live canvas & selection snapshot from `useProgramDoc` for UI display or transmission. */
export function currentSpacesTargetSnapshot(
  mode: SpacesScopeMode = useSpacesAssistantScope.getState().mode,
): SpacesTurnTarget {
  const doc = useProgramDoc.getState()
  if (mode !== 'canvas' || !doc.nodeId || !doc.program) {
    return {
      mode: 'general',
      selectedNodeIds: [],
      sentAtMs: Date.now(),
    }
  }
  const selectedProgramNodes = doc.selection
    .map((id) => doc.program!.nodes.find((n) => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
  const selectedNodeIds = selectedProgramNodes.map((n) => n.id)
  const selectedNodeLabel =
    selectedProgramNodes.length === 1
      ? selectedProgramNodes[0]!.contract?.name ||
        formatDisplayLabel(selectedProgramNodes[0]!.id)
      : selectedProgramNodes.length > 1
        ? `${selectedProgramNodes.length} selected nodes`
        : undefined
  return {
    mode: 'canvas',
    canvasNodeId: doc.nodeId,
    canvasName: doc.program.name || 'Untitled canvas',
    contentId: doc.contentId,
    selectedNodeIds,
    selectedNodeLabel,
    sentAtMs: Date.now(),
  }
}

/**
 * Build the canonical `kind: "canvas"` context reference admitted by Core
 * (`conversation_work/inputs.rs`) when sending from `/spaces` with Canvas scope active.
 */
export function buildSpacesCanvasContextReference(
  mode: SpacesScopeMode = useSpacesAssistantScope.getState().mode,
): { reference?: TheoremContextReference; target: SpacesTurnTarget } {
  const target = currentSpacesTargetSnapshot(mode)
  const doc = useProgramDoc.getState()
  if (target.mode !== 'canvas' || !target.canvasNodeId || !doc.program) {
    return { target }
  }
  // Only pin `revision` when local edits have already been confirmed saved to Core;
  // unsaved local edits omit `revision` so Core admits the saved canvas by `objectId`
  // without spuriously rejecting an in-flight autosave.
  const pinnedRevision =
    doc.contentId && doc.definitionRevision === doc.savedDefinition
      ? doc.contentId
      : undefined
  const label = target.selectedNodeLabel
    ? `Canvas: ${target.canvasName} · ${target.selectedNodeLabel}`
    : `Canvas: ${target.canvasName}`
  const reference = {
    location: {
      resource: {
        kind: 'canvas',
        objectId: target.canvasNodeId,
        objectType: 'theorem.canvas',
      },
      ...(pinnedRevision ? { revision: pinnedRevision } : {}),
    },
    label,
    excerpt: JSON.stringify({
      canvasNodeId: target.canvasNodeId,
      canvasName: target.canvasName,
      selectedNodeIds: target.selectedNodeIds,
      selectedNodeLabel: target.selectedNodeLabel,
    }),
  } as unknown as TheoremContextReference
  return { reference, target }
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
