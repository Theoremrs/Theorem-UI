// Shared UI state for the Spaces Computational Workbench (on-demand inspector,
// pin toggle, minimap visibility, hovered node link reveal, keyboard run trigger,
// and jumping from an inline node preview straight to Split Output).
import { create } from 'zustand'
import { useProgramDoc } from '@/lib/program/store'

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
  openInspector: (nodeId?: string) => void
  closeInspector: () => void
  toggleInspector: () => void
  togglePin: () => void
  toggleMinimap: () => void
  setMinimapOpen: (open: boolean) => void
  setHoveredNodeId: (nodeId: string | undefined) => void
  requestSplitOutput: (nodeId: string) => void
  requestRun: () => void
  reset: () => void
}

export const useWorkbenchUi = create<WorkbenchUiState>()((set) => ({
  inspectorOpen: false,
  inspectorPinned: false,
  minimapOpen: true,
  hoveredNodeId: undefined,
  outputFocusNonce: 0,
  outputFocusNodeId: undefined,
  runNonce: 0,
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
  reset: () =>
    set({
      inspectorOpen: false,
      inspectorPinned: false,
      hoveredNodeId: undefined,
      outputFocusNonce: 0,
      outputFocusNodeId: undefined,
    }),
}))
