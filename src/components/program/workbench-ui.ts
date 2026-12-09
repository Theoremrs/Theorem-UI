// Shared UI state for the Spaces Computational Workbench (on-demand inspector,
// pin toggle, and jumping from an inline node preview straight to Split Output).
import { create } from 'zustand'
import { useProgramDoc } from '@/lib/program/store'

type WorkbenchUiState = {
  inspectorOpen: boolean
  inspectorPinned: boolean
  /** Counter + target node bumped whenever a node asks to open Split Output. */
  outputFocusNonce: number
  outputFocusNodeId: string | undefined
  openInspector: (nodeId?: string) => void
  closeInspector: () => void
  toggleInspector: () => void
  togglePin: () => void
  requestSplitOutput: (nodeId: string) => void
  reset: () => void
}

export const useWorkbenchUi = create<WorkbenchUiState>()((set) => ({
  inspectorOpen: false,
  inspectorPinned: false,
  outputFocusNonce: 0,
  outputFocusNodeId: undefined,
  openInspector: (nodeId) => {
    if (nodeId) {
      useProgramDoc.getState().select(nodeId)
    }
    set({ inspectorOpen: true })
  },
  closeInspector: () => set({ inspectorOpen: false }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  togglePin: () => set((s) => ({ inspectorPinned: !s.inspectorPinned })),
  requestSplitOutput: (nodeId) => {
    useProgramDoc.getState().select(nodeId)
    set((s) => ({
      outputFocusNonce: s.outputFocusNonce + 1,
      outputFocusNodeId: nodeId,
    }))
  },
  reset: () =>
    set({
      inspectorOpen: false,
      inspectorPinned: false,
      outputFocusNonce: 0,
      outputFocusNodeId: undefined,
    }),
}))
