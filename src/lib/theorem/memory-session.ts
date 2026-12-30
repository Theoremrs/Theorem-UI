// SOURCING: zustand per-thread state (same pattern as composer-tools.tsx) for Incognito mode and the active MemoryFork
import type { AssistantRuntime } from '@assistant-ui/react'
import { TheoremError } from '@theoremharness/sdk'
import { create } from 'zustand'
import { cachedCsrfToken, subscribeOwnerChange } from './client'
import { closeIncognitoSession } from './memory'
import { dropPrivateRunInputs } from './run-input-store'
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
  /** The number of each thread's session: turning Incognito on again is a new one. */
  sessions: Readonly<Record<string, number>>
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

function omitKey<T>(
  map: Readonly<Record<string, T>>,
  key: string,
): Record<string, T> {
  const { [key]: _dropped, ...rest } = map
  return rest
}

let sessionCount = 0
/** Every chat that has had a private session on this page. */
const privateChats = new Set<string>()

/** Per-thread Incognito state (ephemeral, never written to localStorage/sessionStorage). */
export const useIncognitoMode = create<IncognitoState>()((set) => ({
  byThread: {},
  sessions: {},
  live: {},
  conflicts: {},
  movedTo: {},
  set: (threadKey, on) =>
    set(({ byThread, sessions }) => {
      if (!on)
        return {
          byThread: omitKey(byThread, threadKey),
          sessions: omitKey(sessions, threadKey),
        }
      if (byThread[threadKey]) return {}
      privateChats.add(threadKey)
      return {
        byThread: { ...byThread, [threadKey]: true },
        sessions: { ...sessions, [threadKey]: ++sessionCount },
      }
    }),
  adopt: (from, to) =>
    set(({ byThread, sessions, movedTo }) => {
      if (privateChats.has(from)) privateChats.add(to)
      return byThread[from]
        ? {
            byThread: { ...omitKey(byThread, from), [to]: true },
            sessions: { ...omitKey(sessions, from), [to]: sessions[from]! },
            movedTo: { ...movedTo, [from]: to },
          }
        : {}
    }),
  clearAll: () =>
    set({ byThread: {}, sessions: {}, live: {}, conflicts: {}, movedTo: {} }),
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

const isLocalThreadKey = (threadKey: string) =>
  threadKey.startsWith('__LOCALID_')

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

/** The sessions closing now. */
const closing = new Map<string, Promise<void>>()

/** The ids one chat's session can be held under. */
const sessionKeys = (localId: string, remoteId?: string) => [
  ...new Set([
    localId,
    useIncognitoMode.getState().movedTo[localId] ?? localId,
    remoteId ?? localId,
  ]),
]

/** The number of the session open on a chat, if one is. */
export function openSession(
  localId: string,
  remoteId?: string,
): number | undefined {
  const { byThread, sessions } = useIncognitoMode.getState()
  const held = sessionKeys(localId, remoteId).find((key) => byThread[key])
  return held === undefined ? undefined : sessions[held]
}

/** Whether a chat, by either id it goes under, is in a private session now. */
export const isPrivateChat = (chat: { id: string; remoteId?: string }) =>
  openSession(chat.id, chat.remoteId) !== undefined

/** A private or comparison chat cannot upload attachments or fetch saved history. */
export const isIsolatedChat = (chat: { id: string; remoteId?: string }) =>
  isPrivateChat(chat) ||
  activeForkFor(useActiveMemoryFork.getState(), chat.remoteId ?? chat.id) !== null

/** A new chat's Incognito moves to its durable id before the chat's state has it. */
export const isPrivateThread = (threadKey: string | undefined): boolean =>
  !!threadKey && openSession(threadKey) !== undefined

/*
 * A message made in a private session is private for good, by its own id,
 * wherever it is held. Whether the switch is on decides nothing about it: its
 * words may leave the page only while that same session is still open.
 */
/** Where each message was made: its session's number, or 0 outside any. */
const madeIn = new Map<string, number>()

const hadPrivate = (localId: string, remoteId?: string) =>
  sessionKeys(localId, remoteId).some((key) => privateChats.has(key))

export const sessionOfMessage = (id: string | undefined) =>
  (id === undefined ? undefined : madeIn.get(id)) || undefined

/** Records messages made in `session`; one already recorded stays as it was. */
export function keepPrivate(
  ids: ReadonlyArray<string | undefined>,
  session: number,
): void {
  for (const id of ids)
    if (id !== undefined && !madeIn.has(id)) madeIn.set(id, session)
}

const keepPublic = (ids: ReadonlyArray<string>) => keepPrivate(ids, 0)

/**
 * Messages read from Theorem, under the ids it gave them. It never stores a
 * private turn, so these are not private, whenever they arrive.
 */
export function keepStored(ids: ReadonlyArray<string>): void {
  for (const id of ids) madeIn.set(id, 0)
}

/**
 * The gate: whether a message's words may be sent or written from this chat now.
 * In a chat that has had a private session, a message nothing is known about
 * may not.
 */
export function mayLeave(
  messageId: string | undefined,
  localId: string,
  remoteId?: string,
): boolean {
  const made = messageId === undefined ? undefined : madeIn.get(messageId)
  if (made === undefined) return !hadPrivate(localId, remoteId)
  return made === 0 || made === openSession(localId, remoteId)
}

/** What may be kept of a transcript, such as for a title: nothing private, open or not. */
export const shareable = <T extends { readonly id?: string }>(
  messages: readonly T[],
  threadId: string,
) =>
  messages.filter((message) =>
    hadPrivate(threadId)
      ? message.id !== undefined && madeIn.get(message.id) === 0
      : sessionOfMessage(message.id) === undefined,
  )

/**
 * The private session something was typed in, held from that moment. `over`
 * waits for a cleanup in progress and says whether that session has ended,
 * in which case what was typed is dropped, never sent.
 */
export function privateSession(localId: string, remoteId?: string) {
  const session = openSession(localId, remoteId)
  if (session === undefined) return
  return {
    session,
    async over() {
      for (const key of sessionKeys(localId, remoteId))
        await closing.get(key)?.catch(() => undefined)
      return openSession(localId, remoteId) !== session
    },
  }
}

/**
 * Incognito and a comparison exclude each other: whether the chat a comparison
 * would join, this one or else a new one, is in Incognito.
 */
export const incognitoHolds = (
  state: Pick<IncognitoState, 'byThread'>,
  threadKey: string | undefined,
) =>
  threadKey
    ? state.byThread[threadKey] === true
    : Object.keys(state.byThread).some(isLocalThreadKey)

/** What a chat's run-input queue needs to know about its session. */
export const inputPrivacy = (
  localId: string,
  remoteId: () => string | undefined,
  /** The reply now being written, which says whose run takes the input. */
  runningMessage: () => string | undefined = () => undefined,
) => ({
  session: () => openSession(localId, remoteId()),
  runSession: () => sessionOfMessage(runningMessage()),
  ending: () =>
    sessionKeys(localId, remoteId()).some((key) => closing.has(key)),
})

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
  dropPrivateRunInputs()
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
export function endIncognito(threadKey: string): Promise<void> {
  const running = closing.get(threadKey)
  if (running) return running
  const done = (async () => {
    if (useIncognitoMode.getState().live[threadKey]) {
      await closeIncognitoSession(threadKey)
    }
    useIncognitoMode.setState(withoutKey(threadKey))
    clearIncognitoSession(threadKey)
  })().finally(() => closing.delete(threadKey))
  closing.set(threadKey, done)
  return done
}

type Repository = ReturnType<AssistantRuntime['thread']['export']>

/** The transcript without the messages `gone` names; what hung under one moves up. */
function without(
  repository: Repository,
  gone: (id: string) => boolean,
): Repository {
  const parents = new Map(
    repository.messages.map((entry) => [entry.message.id, entry.parentId]),
  )
  const kept = (id: string | null | undefined): string | null => {
    let at = id ?? null
    while (at !== null && gone(at)) at = parents.get(at) ?? null
    return at
  }
  return {
    headId: kept(repository.headId),
    messages: repository.messages.flatMap((entry) =>
      gone(entry.message.id)
        ? []
        : [{ ...entry, parentId: kept(entry.parentId) }],
    ),
  }
}

/** The session each chat's unsent words may come from. */
const draftSessions = new Map<string, number>()
/** Sessions whose chat has been looked at once, so what predates them is known. */
const startedSessions = new Set<number>()

/** An open edit box holds words as a composer does. */
function cancelEdits(thread: AssistantRuntime['thread']): void {
  for (let index = 0; index < thread.getState().messages.length; index += 1) {
    const { composer } = thread.getMessageByIndex(index)
    if (composer.getState().isEditing) composer.cancel()
  }
}

/**
 * Holds one chat's transcript to its sessions, on every change to either, so it
 * does not matter which chat is on screen or when a request comes back: nothing
 * from a session that is not open stays in it. What was private is taken out,
 * the unsent drafts and open edits go, and `rebuild` reads the chat again from
 * what Theorem stored.
 */
export function bindIncognitoExit(
  runtime: Pick<AssistantRuntime, 'thread'>,
  ids: () => { localId: string; remoteId?: string },
  dropDraft: () => void,
  rebuild: () => void = () => {},
): () => void {
  let busy = false
  const follow = () => {
    const { localId, remoteId } = ids()
    if (busy || !hadPrivate(localId, remoteId)) return
    const session = openSession(localId, remoteId)
    const drafted = draftSessions.get(localId)
    busy = true
    try {
      const present = runtime.thread
        .export()
        .messages.map((entry) => entry.message.id)
      if (session === undefined) keepPublic(present)
      else {
        if (startedSessions.has(session)) keepPrivate(present, session)
        else keepPublic(present)
        startedSessions.add(session)
        draftSessions.set(localId, session)
      }
      if (drafted !== undefined && drafted !== session) {
        if (session === undefined) draftSessions.delete(localId)
        cancelEdits(runtime.thread)
        void runtime.thread.composer.reset()
        dropDraft()
      }
      const gone = (id: string) => {
        const made = sessionOfMessage(id)
        return made !== undefined && made !== session
      }
      if (present.some(gone)) {
        if (runtime.thread.getState().isRunning) runtime.thread.cancelRun()
        runtime.thread.import(without(runtime.thread.export(), gone))
        rebuild()
      }
    } finally {
      busy = false
    }
  }
  follow()
  const stopSession = useIncognitoMode.subscribe(follow)
  const stopThread = runtime.thread.subscribe(follow)
  return () => {
    stopSession()
    stopThread()
  }
}

let heldCsrfToken: string | undefined
let watchingLifecycle = false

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
  subscribeOwnerChange(() => endAllIncognitoSessions(false))
}

export function markIncognitoSessionLive(threadKey: string): void {
  heldCsrfToken = cachedCsrfToken() ?? heldCsrfToken
  useIncognitoMode.setState(({ live }) => ({
    live: { ...live, [threadKey]: true },
  }))
  watchIncognitoLifecycle()
}

/** Records the refusal of a normal turn on a thread whose Incognito session is still live. */
export function noteIncognitoConflict(
  error: unknown,
  threadKey: string,
): boolean {
  const code =
    error instanceof TheoremError &&
    error.statusCode === 409 &&
    error.body &&
    typeof error.body === 'object'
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
  // A private chat takes no comparison; it stays for one that can.
  if (!waiting || isPrivateThread(remoteId)) return
  forks.setNextNewThreadFork(null)
  if (!isExpired(waiting)) forks.set(remoteId, waiting)
}

function dropExpiredFork(threadKey: string): void {
  const forks = useActiveMemoryFork.getState()
  const held = forks.byThread[threadKey]
  if (held && isExpired(held)) forks.forget(held.forkId)
}

/**
 * Turn options contributed by Incognito and the active MemoryFork for `theoremTurnOptions` in `runtime.tsx`.
 */
export function memoryTurnOptions(
  localId: string,
  remoteId: string | undefined,
): {
  incognito?: true
  memoryForkId?: string
} {
  if (remoteId && remoteId !== localId) adoptLocalThread(localId, remoteId)
  const key = remoteId ?? localId
  dropExpiredFork(key)
  const incognito = useIncognitoMode.getState().byThread[key] === true
  if (incognito) markIncognitoSessionLive(key)
  // Never both: the server refuses such a turn, and the private one wins.
  const fork = incognito
    ? null
    : activeForkFor(useActiveMemoryFork.getState(), key)
  return {
    ...(incognito ? { incognito: true as const } : {}),
    ...(fork ? { memoryForkId: fork.forkId } : {}),
  }
}
