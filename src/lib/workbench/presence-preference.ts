// SOURCING: zustand + zustand/middleware persist (per-browser view preferences, as lib/workbench/activity/arrangement keeps the activity view's). How each agent's representation moves in the immersive workspace, SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.3 and §8 ("hide the agent presence layer", "disable movement", persisted with the person's other workspace preferences). Keyed by agent so each representation is configured on its own (§7); the mode an agent has never been given is `free`.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { PRESENCE_MODES } from './presence'
import type { PresenceMode } from './presence'

export const DEFAULT_PRESENCE: PresenceMode = 'free'

type PresencePreferenceState = {
  /** Agent id → its mode, for the agents someone changed. */
  modes: Record<string, PresenceMode>
  setMode: (agent: string, mode: PresenceMode) => void
  /** Back to the default for that agent. */
  reset: (agent: string) => void
}

export const usePresencePreference = create<PresencePreferenceState>()(
  persist(
    (set) => ({
      modes: {},
      setMode: (agent, mode) =>
        set((state) => ({ modes: { ...state.modes, [agent]: mode } })),
      reset: (agent) =>
        set((state) => {
          const { [agent]: _gone, ...modes } = state.modes
          return { modes }
        }),
    }),
    {
      name: 'theorem.workspace-presence',
      version: 1,
      partialize: (state) => ({ modes: state.modes }),
      // A mode a later build no longer knows reads as the default, not as a broken preference.
      merge: (stored, current) => {
        const modes: Record<string, PresenceMode> = {}
        const held = (stored as { modes?: Record<string, unknown> } | undefined)
          ?.modes
        for (const [agent, mode] of Object.entries(held ?? {}))
          if (PRESENCE_MODES.includes(mode as PresenceMode))
            modes[agent] = mode as PresenceMode
        return { ...current, modes }
      },
    },
  ),
)

/** An agent's mode: what was chosen for it, else the default. */
export const presenceModeOf = (
  modes: Record<string, PresenceMode>,
  agent: string,
): PresenceMode => modes[agent] ?? DEFAULT_PRESENCE
