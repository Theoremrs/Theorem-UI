// SOURCING: zustand persist over sessionStorage, as lib/theorem keeps a tab's unfinished work
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { DEFAULT_LIMITS } from '@/lib/theorem/automatic-runs'
import type { LimitDraft } from '@/lib/theorem/automatic-runs'

type State = {
  open: boolean
  /** The run being looked at; undefined shows the list and the form. */
  runId: string | undefined
  /** The run just left, whose row the list gives focus back to. */
  returnedFrom: string | undefined
  goal: string
  limits: LimitDraft
  /** Whose run and goal these are. */
  owner: string | undefined
  /** Said on the list: an account change takes away the view that asked. */
  notice: string | undefined
  setNotice: (notice: string | undefined) => void
  setOpen: (open: boolean) => void
  show: (runId: string | undefined) => void
  back: () => void
  setGoal: (goal: string) => void
  setLimit: (name: keyof LimitDraft, value: number) => void
  /** Another person signed in to this tab starts with nothing of the last one. */
  claim: (owner: string) => void
}

/** This tab keeps the dialog through a reload. */
export const useAutomaticRunsDialog = create<State>()(
  persist(
    (set) => ({
      open: false,
      runId: undefined,
      returnedFrom: undefined,
      goal: '',
      limits: { ...DEFAULT_LIMITS },
      owner: undefined,
      notice: undefined,
      setNotice: (notice) => set({ notice }),
      setOpen: (open) =>
        set(
          open
            ? { open }
            : { open, returnedFrom: undefined, notice: undefined },
        ),
      show: (runId) =>
        set({ runId, returnedFrom: undefined, notice: undefined }),
      back: () =>
        set(({ runId }) => ({ runId: undefined, returnedFrom: runId })),
      setGoal: (goal) => set({ goal }),
      setLimit: (name, value) =>
        set(({ limits }) => ({ limits: { ...limits, [name]: value } })),
      claim: (owner) =>
        set((state) =>
          state.owner === owner
            ? state
            : state.owner === undefined
              ? { owner }
              : {
                  owner,
                  runId: undefined,
                  returnedFrom: undefined,
                  notice: undefined,
                  goal: '',
                  limits: { ...DEFAULT_LIMITS },
                },
        ),
    }),
    {
      name: 'theorem-ui:automatic-runs',
      storage: createJSONStorage(() => window.sessionStorage),
    },
  ),
)
