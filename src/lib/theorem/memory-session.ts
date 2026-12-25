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
  /** Fork activated from CRM (RecordPage / RecordPreview) for the current or next chat. */
  defaultFork: ActiveMemoryFork | null
  set: (threadKey: string, fork: ActiveMemoryFork | null) => void
  setDefaultFork: (fork: ActiveMemoryFork | null) => void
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

/** Per-thread and default active MemoryFork for "Try without" isolated conversations. */
export const useActiveMemoryFork = create<ActiveForkState>()((set) => ({
  byThread: {},
  defaultFork: null,
  set: (threadKey, fork) =>
    set(({ byThread }) => ({
      byThread: fork
        ? { ...byThread, [threadKey]: fork }
        : omitKey(byThread, threadKey),
    })),
  setDefaultFork: (fork) => set({ defaultFork: fork }),
  adopt: (from, to) =>
    set(({ byThread }) => {
      const existing = byThread[from]
      return existing
        ? { byThread: { ...omitKey(byThread, from), [to]: existing } }
        : {}
    }),
}))

export function activeForkFor(
  state: Pick<ActiveForkState, 'byThread' | 'defaultFork'>,
  threadKey: string,
): ActiveMemoryFork | null {
  return state.byThread[threadKey] ?? state.defaultFork
}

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

/** True when a turn must run without durable thread title or local persistence writes. */
export function isIncognitoTurn(
  threadId: string,
  turnOptions?: unknown,
  configured?: unknown,
): boolean {
  const flag = (obj: unknown) =>
    typeof obj === 'object' &&
    obj !== null &&
    (obj as { incognito?: unknown }).incognito === true
  return (
    shouldSuppressLocalPersistence(threadId) ||
    flag(turnOptions) ||
    flag(configured)
  )
}

function shouldSweepIncognitoKey(key: string, threadKey: string): boolean {
  const recipientPrefix = `theorem.refused-send:recipient:[${JSON.stringify(threadKey)},`
  return (
    key === `theorem.pending-send:${threadKey}` ||
    key === `theorem.refused-send:${threadKey}` ||
    key.startsWith(`theorem.refused-send:${threadKey}:`) ||
    key.startsWith(recipientPrefix) ||
    key.startsWith(`theorem.run-input.${threadKey}`) ||
    key.startsWith('theorem.run-input.pending:')
  )
}

function collectStorageKeys(storage: Storage): string[] {
  const keys: string[] = []
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key !== null) keys.push(key)
  }
  return keys
}

/** Destroys transient Incognito state for a thread on exit/close without queuing catch-up. */
export function clearIncognitoSession(threadKey: string): void {
  useIncognitoMode.getState().set(threadKey, false)
  if (typeof window === 'undefined') return
  try {
    const storage = window.sessionStorage
    for (const key of collectStorageKeys(storage)) {
      if (shouldSweepIncognitoKey(key, threadKey)) {
        storage.removeItem(key)
      }
    }
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export type MinimalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * Storage proxy for run-input queues: suppresses sessionStorage reads/writes
 * whenever the bound thread is in Incognito mode.
 */
export function createIncognitoAwareStorage(
  threadKey: string,
  threadId: () => string | undefined,
  backing: MinimalStorage,
): MinimalStorage {
  const suppressed = () =>
    shouldSuppressLocalPersistence(threadKey) ||
    shouldSuppressLocalPersistence(threadId())
  return {
    getItem(key) {
      return suppressed() ? null : backing.getItem(key)
    },
    setItem(key, value) {
      if (suppressed()) return
      backing.setItem(key, value)
    },
    removeItem(key) {
      backing.removeItem(key)
    },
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
  const fork = activeForkFor(useActiveMemoryFork.getState(), key)
  const disabled = useGenerativeModelsMode.getState().disabled
  return {
    ...(incognito ? { incognito: true as const } : {}),
    ...(fork ? { memoryForkId: fork.forkId } : {}),
    ...(disabled ? { generativeModelsDisabled: true as const } : {}),
  }
}
