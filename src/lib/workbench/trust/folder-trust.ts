// SOURCING: none — the workspace host's folder-trust record, read and answered over the environment's own request path (CSRF, idempotency key, one reopen); no SDK client covers the route yet.

import type { Environment } from '../environment/environment'
import { codeOf, restrictionOf, statusOf } from '../environment/result'
import type { Restriction } from '../environment/result'
import { reason } from '../environment/workspace-recovery'

export type Trust = 'unasked' | 'trusted' | 'restricted'

/** One folder, by its full path, and how the host stands on it. An answer covers this path only. */
export interface FolderEntry {
  path: string
  trust: Trust
  /** Why a folder other than the opened one is listed. An older host sends none, and a newer one may send a value not known here. */
  reason?: string
  /** Whether this folder blocks starts in the opened folder. Absent on older hosts. */
  blocksFolder?: boolean
}

export type FolderTrustState =
  /** Not read yet, or the account may not read it: nothing is shown. */
  | { status: 'loading' }
  /** A host with no such route. Nothing is shown, and the workspace behaves as it did. */
  | { status: 'unsupported' }
  /** The host has the route and the read failed, so nothing here may read as trusted. */
  | { status: 'failed' }
  /** The workspace has no folder bound, so there is nothing to decide about. */
  | { status: 'none' }
  | {
      status: 'ready'
      /** The folder that was opened. */
      folder: FolderEntry
      /** Repositories around it, and other folders a start was refused for, still not trusted. */
      asked: readonly FolderEntry[]
      canDecide: boolean
    }

export type FolderTrustSnapshot = FolderTrustState & {
  /** The path whose answer is being saved. */
  saving?: string
  /** The folder the last refused start named; `count` moves on every refusal. */
  raised?: Restriction & { count: number }
  /** Paths that are restricted now although the choice could not be saved. */
  unsaved?: readonly string[]
  /** Moves whenever an answer takes effect, so a panel can read again what it could not before. */
  revision: number
}

/** Whether the host saved the answer; `problem` says why not, when there is something to say. */
export type AnswerResult = { saved: true } | { saved: false; problem?: string }

export const PROBLEMS = {
  changed:
    'The folder changed before your answer was saved. Check the path and answer again.',
  unavailable: 'That folder is not available right now, so nothing was saved.',
  notAsked:
    'This server does not take answers about folders, so nothing was saved.',
  terminal:
    'This was sent with a terminal\u2019s access, which cannot decide for you, so nothing was saved.',
  closed:
    'The workspace was closed before your answer was saved. Answer again.',
  storage: 'Your answer could not be saved. Try again later.',
  uncertain:
    'Your answer may not have been saved. This shows what the host says now.',
} as const

type Source = Pick<
  Environment,
  'workspaceId' | 'settled' | 'headers' | 'subscribe' | 'request'
> &
  Partial<Pick<Environment, 'refreshCapabilities'>>

const isTrust = (value: unknown): value is Trust =>
  value === 'unasked' || value === 'trusted' || value === 'restricted'

function entryOf(value: unknown): FolderEntry | undefined {
  const {
    path,
    trust,
    reason: entryReason,
    blocks_folder: blocksFolder,
  } = (value ?? {}) as {
    path?: unknown
    trust?: unknown
    reason?: unknown
    blocks_folder?: unknown
  }
  if (typeof path !== 'string' || !path || !isTrust(trust)) return undefined
  return {
    path,
    trust,
    ...(typeof entryReason === 'string' ? { reason: entryReason } : {}),
    ...(typeof blocksFolder === 'boolean' ? { blocksFolder } : {}),
  }
}

function readyOf(body: unknown): FolderTrustState | undefined {
  const folder = entryOf(body)
  if (!folder) return undefined
  const { asked, can_decide } = body as {
    asked?: unknown
    can_decide?: unknown
  }
  const others = new Map<string, FolderEntry>()
  for (const value of Array.isArray(asked) ? asked : []) {
    const entry = entryOf(value)
    if (entry && entry.path !== folder.path) others.set(entry.path, entry)
  }
  return {
    status: 'ready',
    folder,
    asked: [...others.values()],
    canDecide: can_decide === true,
  }
}

export interface FolderTrust {
  snapshot: () => FolderTrustSnapshot
  subscribe: (listener: () => void) => () => void
  /** Read the host's record again. */
  refresh: () => Promise<void>
  answer: (path: string, trusted: boolean) => Promise<AnswerResult>
  /** For a request that did not go through the environment: raises the question its 409 names. */
  noteRefusal: (error: unknown) => void
  dispose: () => void
}

export interface FolderTrustOptions {
  /** Maximum time to wait for capabilities to refresh after an answer (defaults to 5 s). */
  capabilitiesTimeoutMs?: number
}

export function createFolderTrust(
  env: Source,
  options?: FolderTrustOptions,
): FolderTrust {
  const route = `/api/environment/v1/workspaces/${encodeURIComponent(env.workspaceId)}/checkout/trust`
  const capabilitiesTimeoutMs = options?.capabilitiesTimeoutMs ?? 5_000
  const listeners = new Set<() => void>()
  let state: FolderTrustState = { status: 'loading' }
  let lastFolderPath: string | undefined
  let saving: string | undefined
  let raised: FolderTrustSnapshot['raised']
  let raisedCount = 0
  let unsaved: readonly string[] = []
  let revision = 0
  let current: FolderTrustSnapshot = { ...state, revision }
  /** A newer read or answer makes an older one's result stale. */
  let turn = 0
  let disposed = false
  const isDisposed = () => disposed
  const disposeAbort = new AbortController()

  const snapshot = () => current

  function publish() {
    if (disposed) return
    current = {
      ...state,
      revision,
      ...(saving === undefined ? {} : { saving }),
      ...(raised ? { raised } : {}),
      ...(unsaved.length ? { unsaved } : {}),
    }
    for (const listener of [...listeners]) listener()
  }

  async function call(init?: RequestInit): Promise<unknown> {
    const response = await env.request(route, init)
    const body: unknown = await response.json().catch(() => undefined)
    if (!response.ok)
      throw Object.assign(new Error(`The host answered ${response.status}`), {
        statusCode: response.status,
        body,
      })
    return body
  }

  async function syncCapabilities(): Promise<void> {
    if (isDisposed()) return
    try {
      await env.refreshCapabilities?.({
        timeoutMs: capabilitiesTimeoutMs,
        signal: disposeAbort.signal,
      })
    } catch {
      // A failed or timed-out capabilities read is only a missed refresh.
    }
  }

  async function refresh(): Promise<void> {
    if (disposed) return
    const mine = ++turn
    let next: FolderTrustState
    try {
      next = readyOf(
        await call({ headers: { Accept: 'application/json' } }),
      ) ?? { status: 'failed' }
    } catch (error) {
      const status = statusOf(error)
      if (
        status === 405 ||
        (status === 404 && codeOf(error) !== 'workspace_not_open')
      )
        next = { status: 'unsupported' }
      else if (status === 409 && codeOf(error) === 'folder_unavailable')
        next = { status: 'none' }
      // A sign-in or access refusal is the workspace's to say, not this notice's.
      else if (status === 401 || status === 403) next = { status: 'loading' }
      else next = { status: 'failed' }
    }
    // Disposal moves the turn on too, so a late answer is dropped either way.
    if (mine !== turn) return
    state = next
    if (next.status === 'ready') {
      const folderChanged =
        lastFolderPath !== undefined && lastFolderPath !== next.folder.path
      lastFolderPath = next.folder.path
      // One the record no longer holds restricted has nothing left to save.
      const held = [next.folder, ...next.asked]
      unsaved = unsaved.filter((path) =>
        held.some(
          (entry) => entry.path === path && entry.trust === 'restricted',
        ),
      )
      if (
        raised &&
        (folderChanged ||
          !held.some(
            (entry) => entry.path === raised!.path && entry.trust !== 'trusted',
          ))
      ) {
        raised = undefined
      }
    } else if (next.status === 'none' || next.status === 'unsupported') {
      lastFolderPath = undefined
      raised = undefined
      unsaved = []
    }
    publish()
  }

  /** The host restricted the folder and could not save that. It is restricted all the same. */
  async function restrictedUnsaved(path: string) {
    unsaved = [...unsaved.filter((other) => other !== path), path]
    if (raised?.path === path) raised = undefined
    if (state.status === 'ready') {
      const marked = (entry: FolderEntry): FolderEntry =>
        entry.path === path ? { ...entry, trust: 'restricted' } : entry
      state = {
        ...state,
        folder: marked(state.folder),
        asked: state.asked.map(marked),
      }
    }
    // Publish "restricted, not saved" at once and unlock actions before any follow-up reads.
    saving = undefined
    publish()
    await syncCapabilities()
    if (isDisposed()) return
    revision += 1
    publish()
    const told = state
    await refresh()
    // A read that fails takes nothing back from what the host has already said.
    if (!isDisposed() && snapshot().status === 'failed') {
      state = told
      publish()
    }
  }

  /** What a refused or lost answer means; the record is read again wherever it may have moved. */
  async function refusal(
    path: string,
    error: unknown,
  ): Promise<string | undefined> {
    const status = statusOf(error)
    const code = codeOf(error)
    if (status === 403 && code === 'folder_trust_needs_person') {
      if (state.status === 'ready') state = { ...state, canDecide: false }
      return undefined
    }
    if (code === 'folder_restriction_unsaved') {
      await restrictedUnsaved(path)
      return undefined
    }
    await refresh()
    if (code === 'folder_changed') return PROBLEMS.changed
    if (code === 'folder_unavailable') return PROBLEMS.unavailable
    if (code === 'folder_trust_not_asked') return PROBLEMS.notAsked
    if (code === 'workspace_not_open') return PROBLEMS.closed
    if (code === 'folder_trust_unavailable') return PROBLEMS.storage
    if (code === 'execution_context_refused') return PROBLEMS.terminal
    if (status === undefined || status >= 500 || status === 408)
      return PROBLEMS.uncertain
    return reason(error)
  }

  async function answer(path: string, trusted: boolean): Promise<AnswerResult> {
    if (disposed || saving !== undefined || state.status !== 'ready')
      return { saved: false }
    saving = path
    turn += 1
    publish()
    let committed = false
    try {
      const headers = env.headers(crypto.randomUUID())
      const next = readyOf(
        await call({
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-Token': headers['X-CSRF-Token'],
            'Idempotency-Key': headers['Idempotency-Key'],
          },
          body: JSON.stringify({ path, trusted }),
        }),
      )
      if (isDisposed()) return { saved: false }
      if (!next) {
        saving = undefined
        publish()
        await refresh()
        return { saved: false, problem: PROBLEMS.uncertain }
      }
      // Commit everything the POST decided at once so a slow capabilities read
      // never hides the saved answer or overwrites a refusal arriving afterwards.
      turn += 1
      if (raised?.path === path) raised = undefined
      unsaved = unsaved.filter((other) => other !== path)
      state = next
      if (next.status === 'ready') lastFolderPath = next.folder.path
      saving = undefined
      committed = true
      publish()
      // Capabilities can change with folder trust; read them with a time limit before refreshing panels.
      await syncCapabilities()
      if (isDisposed()) return { saved: true }
      revision += 1
      publish()
      return { saved: true }
    } catch (error) {
      if (isDisposed()) return { saved: false }
      return { saved: false, problem: await refusal(path, error) }
    } finally {
      if (!committed) {
        saving = undefined
        publish()
      }
    }
  }

  /** A start was refused: show its folder at once, then read the record, which says what can be answered. */
  function raise(restriction: Restriction) {
    if (disposed) return
    raisedCount += 1
    raised = { ...restriction, count: raisedCount }
    if (state.status === 'ready') {
      const marked = (entry: FolderEntry) =>
        entry.path === restriction.path
          ? { ...entry, trust: restriction.trust }
          : entry
      const { path, trust } = restriction
      const listed =
        state.folder.path === path ||
        state.asked.some((entry) => entry.path === path)
      state = {
        ...state,
        folder: marked(state.folder),
        asked: listed
          ? state.asked.map(marked)
          : [...state.asked, { path, trust }],
      }
    }
    publish()
    void refresh()
  }

  const stop = env.subscribe((event) => {
    if (event.type === 'restricted')
      raise({ path: event.path, trust: event.trust })
    else if (
      event.type === 'reopened' ||
      (event.type === 'availability' &&
        event.availability.status === 'available')
    )
      void refresh()
  })
  void env.settled().then((availability) => {
    if (availability.status === 'available') void refresh()
  })

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh,
    answer,
    noteRefusal(error) {
      const restriction = restrictionOf(
        statusOf(error),
        (error as { body?: unknown } | undefined)?.body,
      )
      if (restriction) raise(restriction)
    },
    dispose() {
      disposed = true
      turn += 1
      disposeAbort.abort()
      stop()
      listeners.clear()
    },
  }
}
