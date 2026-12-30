// SOURCING: zustand + its persist middleware (the person's own per-device settings, as lib/objects/prefs keeps the sidebar's). The editing setting is read-only by default (owner, 2026-11-29: read-only is a setting, not a rule).
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** The note being presented, if any. */
export const useSlides = create<{
  documentId: string | undefined
  present: (documentId: string) => void
  close: () => void
}>()((set) => ({
  documentId: undefined,
  present: (documentId) => set({ documentId }),
  close: () => set({ documentId: undefined }),
}))

type SlidesPrefs = {
  /** Whether a slide can be edited while presenting. */
  editable: boolean
  /** The last slide each note was left on, by document id. */
  last: Record<string, number>
  setEditable: (editable: boolean) => void
  leftAt: (documentId: string, slide: number) => void
}

export const useSlidesPrefs = create<SlidesPrefs>()(
  persist(
    (set) => ({
      editable: false,
      last: {},
      setEditable: (editable) => set({ editable }),
      leftAt: (documentId, slide) =>
        set((s) => ({ last: { ...s.last, [documentId]: slide } })),
    }),
    {
      name: 'theorem-ui:notes-slides',
      // Presenting always starts read-only by default; only the last slide position persists per note.
      partialize: (state) => ({ last: state.last }),
    },
  ),
)
