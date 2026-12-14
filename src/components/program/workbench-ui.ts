// Shared UI state for the Spaces Computational Workbench (on-demand inspector,
// pin toggle, minimap visibility, hovered node link reveal, keyboard run trigger,
// unified canvas block-picker requests for Objects/Documents/Artifacts, and
// jumping from an inline node preview straight to Split Output).
import { create } from 'zustand'
import type { BlockRequest } from '@/components/notes/kinds/pickers'
import { useProgramDoc } from '@/lib/program/store'

export type CanvasBlockPick = {
  nonce: number
  request: BlockRequest
  at?: { x: number; y: number }
}

type WorkbenchUiState = {
  inspectorOpen: boolean
  inspectorPinned: boolean
  minimapOpen: boolean
  hoveredNodeId: string | undefined
  /** Counter + target node bumped whenever a node asks to open Split Output. */
  outputFocusNonce: number
  outputFocusNodeId: string | undefined
  /** Counter bumped by keyboard shortcut (Cmd/Ctrl+Enter) to trigger canonical run. */
  runNonce: number
  /** Pending Object / Document / Artifact / Media picker request handled by ProgramCanvas. */
  pendingBlockPick: CanvasBlockPick | undefined
  openInspector: (nodeId?: string) => void
  closeInspector: () => void
  toggleInspector: () => void
  togglePin: () => void
  toggleMinimap: () => void
  setMinimapOpen: (open: boolean) => void
  setHoveredNodeId: (nodeId: string | undefined) => void
  requestSplitOutput: (nodeId: string) => void
  requestRun: () => void
  requestBlockPick: (
    request: BlockRequest,
    at?: { x: number; y: number },
  ) => void
  clearBlockPick: () => void
  reset: () => void
}

export const useWorkbenchUi = create<WorkbenchUiState>()((set) => ({
  inspectorOpen: false,
  inspectorPinned: false,
  minimapOpen: false,
  hoveredNodeId: undefined,
  outputFocusNonce: 0,
  outputFocusNodeId: undefined,
  runNonce: 0,
  pendingBlockPick: undefined,
  openInspector: (nodeId) => {
    if (nodeId) {
      useProgramDoc.getState().select(nodeId)
    }
    set({ inspectorOpen: true })
  },
  closeInspector: () => set({ inspectorOpen: false }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  togglePin: () => set((s) => ({ inspectorPinned: !s.inspectorPinned })),
  toggleMinimap: () => set((s) => ({ minimapOpen: !s.minimapOpen })),
  setMinimapOpen: (open) => set({ minimapOpen: open }),
  setHoveredNodeId: (nodeId) => set({ hoveredNodeId: nodeId }),
  requestSplitOutput: (nodeId) => {
    useProgramDoc.getState().select(nodeId)
    set((s) => ({
      outputFocusNonce: s.outputFocusNonce + 1,
      outputFocusNodeId: nodeId,
    }))
  },
  requestRun: () => set((s) => ({ runNonce: s.runNonce + 1 })),
  requestBlockPick: (request, at) =>
    set((s) => ({
      pendingBlockPick: {
        nonce: (s.pendingBlockPick?.nonce ?? 0) + 1,
        request,
        at,
      },
    })),
  clearBlockPick: () => set({ pendingBlockPick: undefined }),
  reset: () =>
    set({
      inspectorOpen: false,
      inspectorPinned: false,
      hoveredNodeId: undefined,
      outputFocusNonce: 0,
      outputFocusNodeId: undefined,
      pendingBlockPick: undefined,
    }),
}))
