// SOURCING: zustand per-thread state (same pattern as composer-tools.tsx) for Incognito mode, active MemoryFork, and generativeModelsDisabled deterministic mode
import type { AssistantRuntime } from '@assistant-ui/react'
import { TheoremError } from '@theoremharness/sdk'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { cachedCsrfToken, subscribeSessionOwner } from './client'
import { closeIncognitoSession } from './memory'
import { dismissRunInput, useRunInputs } from './run-input-store'
import type { ForkIsolationMode } from './memory'

export interface ActiveMemoryFork {
  readonly forkId: string
  readonly label: string
  readonly isolationMode: ForkIsolationMode
  readonly excludedSummary: string
  /** When the server drops the fork; past it, a turn must not name it. */
  readonly expiresAt: string
}

interface IncognitoState {
  byThread: Readonly<Record<string, true>>
  /** Threads a turn was sent on while Incognito, so the server holds a session to destroy. */
  live: Readonly<Record<string, true>>
  /** Threads the server refused a normal turn on because their Incognito session is still there. */
  conflicts: Readonly<Record<string, true>>
  /** Which durable id each new chat's Incognito moved to. */
  movedTo: Readonly<Record<string, string>>
  set: (threadKey: string, on: boolean) => void
  adopt: (from: string, to: string) => void
  clearAll: () => void
}

interface ActiveForkState {
  byThread: Readonly<Record<string, ActiveMemoryFork>>
  /** A fork chosen outside any conversation: the next new conversation takes it, once. */
  nextNewThreadFork: ActiveMemoryFork | null
  set: (threadKey: string, fork: ActiveMemoryFork | null) => void
  setNextNewThreadFork: (fork: ActiveMemoryFork | null) => void
  /** Removes a fork wherever it is held: it was discarded or has expired. */
  forget: (forkId: string) => void
  adopt: (from: string, to: string) => void
}

const isExpired = (fork: ActiveMemoryFork, now = Date.now()) =>
  Date.parse(fork.expiresAt) <= now

interface GenerativeModelsModeState {
  disabled: boolean
  /** The analyses the server last said were waiting for a processor. */
  pending: readonly string[]
  /** What each account chose, so one person's switch is not the next one's. */
  disabledFor: Readonly<Record<string, boolean>>
  ownerKey?: string
  setDisabled: (disabled: boolean) => void
  notePending: (pending: readonly string[]) => void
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
  live: {},
  conflicts: {},
  movedTo: {},
  set: (threadKey, on) =>
    set(({ byThread }) => ({
      byThread: on
        ? { ...byThread, [threadKey]: true }
        : omitKey(byThread, threadKey),
    })),
  adopt: (from, to) =>
    set(({ byThread, movedTo }) =>
      byThread[from]
        ? {
            byThread: { ...omitKey(byThread, from), [to]: true },
            movedTo: { ...movedTo, [from]: to },
          }
        : {},
    ),
  clearAll: () => set({ byThread: {}, live: {}, conflicts: {}, movedTo: {} }),
}))

/** Per-thread active MemoryFork for "Try without" isolated conversations. */
export const useActiveMemoryFork = create<ActiveForkState>()((set) => ({
  byThread: {},
  nextNewThreadFork: null,
  set: (threadKey, fork) =>
    set(({ byThread }) => ({
      byThread: fork
        ? { ...byThread, [threadKey]: fork }
        : omitKey(byThread, threadKey),
    })),
  setNextNewThreadFork: (fork) => set({ nextNewThreadFork: fork }),
  forget: (forkId) =>
    set(({ byThread, nextNewThreadFork }) => ({
      byThread: Object.fromEntries(
        Object.entries(byThread).filter(([, fork]) => fork.forkId !== forkId),
      ),
      nextNewThreadFork:
        nextNewThreadFork?.forkId === forkId ? null : nextNewThreadFork,
    })),
  adopt: (from, to) =>
    set(({ byThread }) => {
      const existing = byThread[from]
      return existing
        ? { byThread: { ...omitKey(byThread, from), [to]: existing } }
        : {}
    }),
}))

const isLocalThreadKey = (threadKey: string) => threadKey.startsWith('__LOCALID_')

/** The fork a conversation runs under; a new conversation shows the one waiting for it. */
export function activeForkFor(
  state: Pick<ActiveForkState, 'byThread' | 'nextNewThreadFork'>,
  threadKey: string,
): ActiveMemoryFork | null {
  const fork =
    state.byThread[threadKey] ??
    (isLocalThreadKey(threadKey) ? state.nextNewThreadFork : null)
  return fork && !isExpired(fork) ? fork : null
}

/** Deterministic mode: CRM tables, edits, archive, and provenance stay usable without generative models. */
export const useGenerativeModelsMode = create<GenerativeModelsModeState>()(
  persist(
    (set) => ({
      disabled: false,
      pending: [],
      disabledFor: {},
      setDisabled: (disabled) =>
        set(({ ownerKey, disabledFor }) => ({
          disabled,
          ...(ownerKey
            ? { disabledFor: { ...disabledFor, [ownerKey]: disabled } }
            : {}),
        })),
      notePending: (pending) => set({ pending }),
    }),
    {
      name: 'theorem.generative-models',
      partialize: ({ disabled, disabledFor }) => ({ disabled, disabledFor }),
    },
  ),
)

// The account arrives after the page does; until then the last choice stands.
// Subscribed a tick later: the client imports this module through send recovery.
queueMicrotask(() => subscribeSessionOwner((owner) => {
  if (!owner) return
  const ownerKey = `${owner.tenantId}:${owner.principalId}`
  useGenerativeModelsMode.setState(({ ownerKey: earlier, disabled, disabledFor }) => {
    const chosen = disabledFor[ownerKey] ?? (earlier === undefined && disabled)
    return {
      ownerKey,
      disabled: chosen,
      pending: [],
      disabledFor: { ...disabledFor, [ownerKey]: chosen },
    }
  })
}))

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

const withoutKey = (key: string) => (state: IncognitoState) => ({
  live: omitKey(state.live, key),
  conflicts: omitKey(state.conflicts, key),
})

/**
 * Destroys the server's Incognito session for a thread, then the client's own
 * state. If the server cannot be reached the thread stays in Incognito, so a
 * person is never told it ended when it did not.
 */
export async function endIncognito(threadKey: string): Promise<void> {
  if (useIncognitoMode.getState().live[threadKey]) {
    await closeIncognitoSession(threadKey)
  }
  useIncognitoMode.setState(withoutKey(threadKey))
  clearIncognitoSession(threadKey)
}

/**
 * Holds the chat as it was when Incognito began, and puts it back when it ends:
 * the private turns, the unsent draft and any message still waiting for a run
 * all go, however it ended.
 */
export function bindIncognitoExit(
  runtime: Pick<AssistantRuntime, 'thread'>,
  threadKey: () => string,
  dropDraft: () => void,
): () => void {
  const inputs = () => useRunInputs.getState()[threadKey()] ?? []
  // The turn can move a new chat's Incognito to its durable id before the chat's state has it.
  const isPrivate = () => {
    const key = threadKey()
    const { byThread, movedTo } = useIncognitoMode.getState()
    return byThread[key] === true || byThread[movedTo[key] ?? ''] === true
  }
  let before: { messages: ReturnType<AssistantRuntime['thread']['export']>; inputs: Set<string> } | undefined
  const follow = () => {
    if (isPrivate()) {
      before ??= { messages: runtime.thread.export(), inputs: new Set(inputs().map((item) => item.id)) }
      return
    }
    if (!before) return
    const kept = before
    before = undefined
    for (const item of inputs()) {
      if (!kept.inputs.has(item.id)) dismissRunInput(threadKey(), item.id)
    }
    if (runtime.thread.getState().isRunning) runtime.thread.cancelRun()
    runtime.thread.import(kept.messages)
    void runtime.thread.composer.reset()
    dropDraft()
  }
  follow()
  return useIncognitoMode.subscribe(follow)
}

let heldCsrfToken: string | undefined
let watchingLifecycle = false
let knownOwnerKey: string | undefined

/** Page close and an account change end every session held; neither can wait for an answer. */
function endAllIncognitoSessions(keepalive: boolean): void {
  const { live } = useIncognitoMode.getState()
  for (const threadKey of Object.keys(live)) {
    void closeIncognitoSession(threadKey, {
      keepalive,
      csrfToken: heldCsrfToken,
    }).catch(() => undefined)
    useIncognitoMode.setState(withoutKey(threadKey))
    clearIncognitoSession(threadKey)
  }
}

function watchIncognitoLifecycle(): void {
  if (watchingLifecycle || typeof window === 'undefined') return
  watchingLifecycle = true
  // The client forgets its CSRF token on this event, so the one held here is what leaves with the page.
  window.addEventListener('pagehide', () => endAllIncognitoSessions(true))
  subscribeSessionOwner((owner) => {
    const key = owner ? `${owner.tenantId}:${owner.principalId}` : undefined
    if (knownOwnerKey !== undefined && key !== knownOwnerKey) {
      endAllIncognitoSessions(false)
    }
    knownOwnerKey = key
  })
}

function markIncognitoSessionLive(threadKey: string): void {
  heldCsrfToken = cachedCsrfToken() ?? heldCsrfToken
  useIncognitoMode.setState(({ live }) => ({ live: { ...live, [threadKey]: true } }))
  watchIncognitoLifecycle()
}

/** Records the refusal of a normal turn on a thread whose Incognito session is still live. */
export function noteIncognitoConflict(error: unknown, threadKey: string): boolean {
  const code =
    error instanceof TheoremError && error.statusCode === 409 &&
    error.body && typeof error.body === 'object'
      ? (error.body as { code?: unknown }).code
      : undefined
  if (code !== 'incognito_session_active') return false
  useIncognitoMode.setState(({ conflicts }) => ({
    conflicts: { ...conflicts, [threadKey]: true },
  }))
  return true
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

/** A new conversation now has its server id: what was chosen for it moves there. */
function adoptLocalThread(localId: string, remoteId: string): void {
  useIncognitoMode.getState().adopt(localId, remoteId)
  const forks = useActiveMemoryFork.getState()
  forks.adopt(localId, remoteId)
  // The fork waiting for the next new conversation goes to this one, and only this one.
  const waiting = forks.nextNewThreadFork
  if (!waiting) return
  forks.setNextNewThreadFork(null)
  if (!isExpired(waiting)) forks.set(remoteId, waiting)
}

function dropExpiredFork(threadKey: string): void {
  const forks = useActiveMemoryFork.getState()
  const held = forks.byThread[threadKey]
  if (held && isExpired(held)) forks.forget(held.forkId)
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
  if (remoteId && remoteId !== localId) adoptLocalThread(localId, remoteId)
  const key = remoteId ?? localId
  dropExpiredFork(key)
  const incognito = useIncognitoMode.getState().byThread[key] === true
  if (incognito) markIncognitoSessionLive(key)
  const fork = activeForkFor(useActiveMemoryFork.getState(), key)
  const disabled = useGenerativeModelsMode.getState().disabled
  return {
    ...(incognito ? { incognito: true as const } : {}),
    ...(fork ? { memoryForkId: fork.forkId } : {}),
    ...(disabled ? { generativeModelsDisabled: true as const } : {}),
  }
}
