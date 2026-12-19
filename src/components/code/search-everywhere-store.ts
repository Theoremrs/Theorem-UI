import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** The chord that opens Search Everywhere until the person remaps it. ⌘K is the command palette's. */
export const DEFAULT_SEARCH_CHORD = 'Mod+Shift+E'

export const useSearchEverywhere = create<{
  open: boolean
  setOpen: (open: boolean) => void
}>()((set) => ({ open: false, setOpen: (open) => set({ open }) }))

/** The remapped chord, per device; `null` unbinds it (the rail entry still opens the picker). */
export const useSearchChord = create<{
  chord: string | null | undefined
  rebind: (chord: string | null) => void
  reset: () => void
}>()(
  persist(
    (set) => ({
      chord: undefined,
      rebind: (chord) => set({ chord }),
      reset: () => set({ chord: undefined }),
    }),
    { name: 'theorem-ui:search-everywhere-chord' },
  ),
)

export const currentChord = (chord: string | null | undefined) =>
  chord === undefined ? DEFAULT_SEARCH_CHORD : chord
