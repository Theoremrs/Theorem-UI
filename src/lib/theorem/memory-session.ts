// SOURCING: zustand per-thread state (same pattern as composer-tools.tsx) for Incognito mode, active MemoryFork, and generativeModelsDisabled deterministic mode
import { create } from 'zustand'
import type { ForkIsolationMode } from './memory'

export interface ActiveMemoryFork {
  readonly forkId: string
  readonly label: string
  readonly isolationMode: ForkIsolationMode
  readonly excludedSummary: string
}

interface IncognitoState {
  byThread: Readonly<Record<string, true>>
  set: (threadKey: string, on: boolean) => void
  adopt: (from: string, to: string) => void
  clearAll: () => void
}

interface ActiveForkState {
  byThread: Readonly<Record<string, ActiveMemoryFork>>
  set: (threadKey: string, fork: ActiveMemoryFork | null) => void
  adopt: (from: string, to: string) => void
}

interface GenerativeModelsModeState {
  disabled: boolean
  setDisabled: (disabled: boolean) => void
}

function omitKey<T>(
  map: Readonly<Record<string, T>>,
  key: string,
): Record<string, T> {
  const { [key]: _dropped, ...rest } = map
  return rest
}

/** Per-thread Incognito state (ephemeral, never written to localStorage/sessionStorage). */
export const useIncognitoMode = create<IncognitoState>()((set) => ({
  byThread: {},
  set: (threadKey, on) =>
    set(({ byThread }) => ({
      byThread: on
        ? { ...byThread, [threadKey]: true }
        : omitKey(byThread, threadKey),
    })),
  adopt: (from, to) =>
    set(({ byThread }) =>
      byThread[from]
        ? { byThread: { ...omitKey(byThread, from), [to]: true } }
        : {},
    ),
  clearAll: () => set({ byThread: {} }),
}))

/** Per-thread active MemoryFork for "Try without" isolated conversations. */
export const useActiveMemoryFork = create<ActiveForkState>()((set) => ({
  byThread: {},
  set: (threadKey, fork) =>
    set(({ byThread }) => ({
      byThread: fork
        ? { ...byThread, [threadKey]: fork }
        : omitKey(byThread, threadKey),
    })),
  adopt: (from, to) =>
    set(({ byThread }) => {
      const existing = byThread[from]
      return existing
        ? { byThread: { ...omitKey(byThread, from), [to]: existing } }
        : {}
    }),
}))

/** Deterministic mode: CRM tables, edits, archive, and provenance stay usable without generative models. */
export const useGenerativeModelsMode = create<GenerativeModelsModeState>()(
  (set) => ({
    disabled: false,
    setDisabled: (disabled) => set({ disabled }),
  }),
)

/** Analyses that await a generative processor while deterministic CRM/provenance work stays usable. */
export const PENDING_PROCESSOR_ANALYSES = [
  'Open discovery synthesis',
  'Automatic hypothesis extraction from newly imported text',
  'Conversational summaries and draft generation',
] as const

export function pendingProcessorAnalyses(disabled: boolean): readonly string[] {
  return disabled ? PENDING_PROCESSOR_ANALYSES : []
}

/** Whether local durable draft or send-recovery storage must be suppressed for this thread. */
export function shouldSuppressLocalPersistence(
  threadKey: string | undefined,
): boolean {
  if (!threadKey) return false
  return useIncognitoMode.getState().byThread[threadKey] === true
}

/** Destroys transient Incognito state for a thread on exit/close without queuing catch-up. */
export function clearIncognitoSession(threadKey: string): void {
  useIncognitoMode.getState().set(threadKey, false)
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(`theorem.pending-send:${threadKey}`)
    window.sessionStorage.removeItem(`theorem.refused-send:${threadKey}`)
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

/**
 * Turn options contributed by Incognito, active MemoryFork, and
 * generativeModelsDisabled for `theoremTurnOptions` in `runtime.tsx`.
 */
export function memoryTurnOptions(
  localId: string,
  remoteId: string | undefined,
): {
  incognito?: true
  memoryForkId?: string
  generativeModelsDisabled?: true
} {
  if (remoteId && remoteId !== localId) {
    useIncognitoMode.getState().adopt(localId, remoteId)
    useActiveMemoryFork.getState().adopt(localId, remoteId)
  }
  const key = remoteId ?? localId
  const incognito = useIncognitoMode.getState().byThread[key] === true
  const fork = useActiveMemoryFork.getState().byThread[key]
  const disabled = useGenerativeModelsMode.getState().disabled
  return {
    ...(incognito ? { incognito: true as const } : {}),
    ...(fork ? { memoryForkId: fork.forkId } : {}),
    ...(disabled ? { generativeModelsDisabled: true as const } : {}),
  }
}
