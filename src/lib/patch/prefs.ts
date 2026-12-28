// SOURCING: zustand + zustand/middleware persist, as lib/theorem/sidebar-prefs keeps
// its per-browser preferences. Theorem has no per-user preference route for this yet,
// so it lives in this browser.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

type CanvasPrefs = {
  /**
   * Off (the default): a file added to a canvas is only used there. On: everything
   * added is also saved to the library.
   */
  saveWhatIAdd: boolean
  setSaveWhatIAdd: (on: boolean) => void
}

export const useCanvasPrefs = create<CanvasPrefs>()(
  persist(
    (set) => ({
      saveWhatIAdd: false,
      setSaveWhatIAdd: (saveWhatIAdd) => set({ saveWhatIAdd }),
    }),
    { name: 'theorem.canvas.prefs' },
  ),
)
