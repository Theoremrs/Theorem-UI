// SOURCING: zustand store holding attributed reciprocal control receipts (Spec §2.3)
// emitted when an agent or deterministic program invokes `app.control` on a live App.
import { create } from 'zustand'
import type { FrameHandoffSnapshot } from './sandbox/protocol'

export type ReciprocalActorKind = 'agent' | 'deterministic_program'

export interface ReciprocalControlReceipt {
  id: string
  documentId: string
  /** The open view the action was made in: an undo reaches that view or nothing. */
  viewId?: string
  actorKind: ReciprocalActorKind
  actorLabel: string
  action: string
  summary: string
  controlName?: string
  priorControlValue?: unknown
  nextValue?: unknown
  state?: Record<string, unknown>
  priorSnapshot?: FrameHandoffSnapshot | null
  createdAtMs: number
}

type ReciprocalControlState = {
  receiptsByDocument: Readonly<Record<string, ReciprocalControlReceipt>>
  recordReceipt: (receipt: ReciprocalControlReceipt) => void
  clearReceipt: (documentId: string) => void
  reset: () => void
}

export const useReciprocalControl = create<ReciprocalControlState>()((set) => ({
  receiptsByDocument: {},
  recordReceipt: (receipt) =>
    set((state) => ({
      receiptsByDocument: {
        ...state.receiptsByDocument,
        [receipt.documentId]: receipt,
      },
    })),
  clearReceipt: (documentId) =>
    set((state) => {
      if (!(documentId in state.receiptsByDocument)) return state
      const { [documentId]: _, ...rest } = state.receiptsByDocument
      return { receiptsByDocument: rest }
    }),
  reset: () => set({ receiptsByDocument: {} }),
}))
