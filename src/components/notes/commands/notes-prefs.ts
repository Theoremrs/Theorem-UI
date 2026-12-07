// SOURCING: zustand + zustand/middleware persist (per-device person settings, as lib/theorem/models keeps the picked models and lib/objects/prefs the class order); a later lane moves these into the workspace layout document's `preferences`
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const DEFAULT_PEEK_DELAY_MS = 450

type NotesPrefs = {
  /** Hovering a link shows a peek card of its target. */
  peekOnHover: boolean
  /** How long the pointer rests on a link before the card shows. */
  peekDelayMs: number
  /** A command's own shortcut, by command id; `null` unbinds it. A command not here keeps its default. */
  bindings: Readonly<Record<string, string | null>>
  setPeekOnHover: (on: boolean) => void
  setPeekDelayMs: (ms: number) => void
  rebind: (id: string, hotkey: string | null) => void
  resetBinding: (id: string) => void
}

export const useNotesPrefs = create<NotesPrefs>()(
  persist(
    (set) => ({
      peekOnHover: true,
      peekDelayMs: DEFAULT_PEEK_DELAY_MS,
      bindings: {},
      setPeekOnHover: (peekOnHover) => set({ peekOnHover }),
      setPeekDelayMs: (peekDelayMs) =>
        set({ peekDelayMs: Math.max(0, Math.min(5000, peekDelayMs)) }),
      rebind: (id, hotkey) =>
        set((s) => ({ bindings: { ...s.bindings, [id]: hotkey } })),
      resetBinding: (id) =>
        set((s) => {
          const { [id]: _removed, ...bindings } = s.bindings
          return { bindings }
        }),
    }),
    {
      name: 'theorem-ui:notes-prefs',
      partialize: ({ peekOnHover, peekDelayMs, bindings }) => ({
        peekOnHover,
        peekDelayMs,
        bindings,
      }),
    },
  ),
)
