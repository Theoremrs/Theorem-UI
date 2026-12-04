// SOURCING: zustand + its persist middleware (a draft survives a reload, as the shell keeps its other per-device state)
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type Capture = {
  open: boolean
  /** The text typed and not yet sent: kept when the box closes, until it is sent or discarded. */
  draft: string
  show: () => void
  setDraft: (draft: string) => void
  /** Closes the box and keeps what was typed. */
  keep: () => void
  /** Closes the box and drops what was typed. */
  discard: () => void
}

export const useCapture = create<Capture>()(
  persist(
    (set) => ({
      open: false,
      draft: '',
      show: () => set({ open: true }),
      setDraft: (draft) => set({ draft }),
      keep: () => set({ open: false }),
      discard: () => set({ open: false, draft: '' }),
    }),
    {
      name: 'theorem-ui:notes-capture',
      partialize: ({ draft }) => ({ draft }),
    },
  ),
)
