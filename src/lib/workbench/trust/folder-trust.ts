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

export function createFolderTrust(env: Source): FolderTrust {
  const route = `/api/environment/v1/workspaces/${encodeURIComponent(env.workspaceId)}/checkout/trust`
  const listeners = new Set<() => void>()
  let state: FolderTrustState = { status: 'loading' }
  let saving: string | undefined
  let raised: FolderTrustSnapshot['raised']
  let raisedCount = 0
  let unsaved: readonly string[] = []
  let revision = 0
  let current: FolderTrustSnapshot = { ...state, revision }
  /** A newer read or answer makes an older one's result stale. */
  let turn = 0
  /** Coalesces panel refreshes so one bump happens after the latest answer's capabilities read ends. */
  let pendingRefresh = 0
  let disposed = false
  const isDisposed = () => disposed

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

  function refreshPanels() {
    if (isDisposed()) return
    const mine = ++pendingRefresh
    const done = () => {
      if (isDisposed() || mine !== pendingRefresh) return
      revision += 1
      publish()
    }
    const reading = env.refreshCapabilities?.()
    if (reading) void reading.then(done, done)
    else done()
  }

  async function refresh(options?: { keepOnError?: boolean }): Promise<void> {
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
    if (options?.keepOnError && next.status === 'failed') return
    state = next
    if (next.status === 'ready') {
      // One the record no longer holds restricted has nothing left to save.
      const held = [next.folder, ...next.asked]
      unsaved = unsaved.filter((path) =>
        held.some(
          (entry) => entry.path === path && entry.trust === 'restricted',
        ),
      )
      if (
        raised &&
        !held.some(
          (entry) => entry.path === raised!.path && entry.trust !== 'trusted',
        )
      ) {
        raised = undefined
      }
    } else if (next.status === 'none' || next.status === 'unsupported') {
      raised = undefined
      unsaved = []
    }
    publish()
  }

  /** What a refused or lost answer means; any follow-up read runs in the background. */
  function refusal(
    path: string,
    error: unknown,
  ): { problem?: string; followUp: 'none' | 'refresh' | 'unsaved' } {
    const status = statusOf(error)
    const code = codeOf(error)
    if (status === 403 && code === 'folder_trust_needs_person') {
      if (state.status === 'ready') state = { ...state, canDecide: false }
      return { followUp: 'none' }
    }
    if (code === 'folder_restriction_unsaved') {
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
      return { followUp: 'unsaved' }
    }
    let problem: string
    if (code === 'folder_changed') problem = PROBLEMS.changed
    else if (code === 'folder_unavailable') problem = PROBLEMS.unavailable
    else if (code === 'folder_trust_not_asked') problem = PROBLEMS.notAsked
    else if (code === 'workspace_not_open') problem = PROBLEMS.closed
    else if (code === 'folder_trust_unavailable') problem = PROBLEMS.storage
    else if (code === 'execution_context_refused') problem = PROBLEMS.terminal
    else if (status === undefined || status >= 500 || status === 408)
      problem = PROBLEMS.uncertain
    else problem = reason(error)
    return { problem, followUp: 'refresh' }
  }

  async function answer(path: string, trusted: boolean): Promise<AnswerResult> {
    if (disposed || saving !== undefined || state.status !== 'ready')
      return { saved: false }
    saving = path
    turn += 1
    publish()
    let outcome: { ok: true; body: unknown } | { ok: false; error: unknown }
    try {
      const headers = env.headers(crypto.randomUUID())
      outcome = {
        ok: true,
        body: await call({
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-CSRF-Token': headers['X-CSRF-Token'],
            'Idempotency-Key': headers['Idempotency-Key'],
          },
          body: JSON.stringify({ path, trusted }),
        }),
      }
    } catch (error) {
      outcome = { ok: false, error }
    }
    // Single release point: `saving` lives only across the POST; follow-ups run in the background.
    saving = undefined
    if (isDisposed()) return { saved: false }
    if (!outcome.ok) {
      const { problem, followUp } = refusal(path, outcome.error)
      publish()
      if (followUp === 'unsaved') {
        refreshPanels()
        void refresh({ keepOnError: true })
      } else if (followUp === 'refresh') {
        void refresh()
      }
      return { saved: false, problem }
    }
    const next = readyOf(outcome.body)
    if (!next) {
      publish()
      void refresh()
      return { saved: false, problem: PROBLEMS.uncertain }
    }
    // A read started while the answer was on its way is older than the answer.
    turn += 1
    if (raised?.path === path) raised = undefined
    unsaved = unsaved.filter((other) => other !== path)
    state = next
    publish()
    refreshPanels()
    return { saved: true }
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
    refresh: () => refresh(),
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
      pendingRefresh += 1
      stop()
      listeners.clear()
    },
  }
}
