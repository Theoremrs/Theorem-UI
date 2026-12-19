// SOURCING: none — the rule for asking an optional workspace host again, over the page's clock and
// visibility; what a failure means comes from ./workspace-recovery.

import { isPermanentOpenFailure, parseRetryAfterMs } from './workspace-recovery'

/** Automatic retries one allowance holds, beyond the request that failed. */
export const MAX_AUTOMATIC_RETRIES = 3
/** How long one allowance may be spent trying, counting only time the page is shown. */
export const AUTOMATIC_RETRY_WINDOW_MS = 30_000
/**
 * A host that stayed up this long has recovered, and losing it starts a fresh allowance. Anything
 * shorter goes on spending the old one, so a host that keeps going away is asked at most three times
 * in ten minutes and then not until a person asks.
 */
export const RECOVERED_AFTER_MS = 10 * 60_000

const RETRY_DELAYS: readonly number[] = [1_000, 2_500, 6_000]
/** Each delay is spread by this share either way, so the pages that lost one host do not return together. */
const JITTER = 0.2

export interface RetryClock {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void
  random?: () => number
}

export interface VisibilityMonitor {
  isHidden: () => boolean
  subscribe: (onChange: (hidden: boolean) => void) => () => void
}

export interface HostOwnerOptions {
  delays?: readonly number[]
  clock?: RetryClock
  visibility?: VisibilityMonitor
}

const PAGE_CLOCK: RetryClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
}

const PAGE_VISIBILITY: VisibilityMonitor = {
  isHidden: () =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  subscribe: (onChange) => {
    if (typeof document === 'undefined') return () => {}
    const handler = () => onChange(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  },
}

/** Where the host stands: being asked, up, about to be asked again, or left alone until a person asks. */
export type HostState =
  | { state: 'trying' }
  | { state: 'up' }
  | { state: 'waiting'; error: unknown; retryInMs: number }
  | { state: 'stopped'; error: unknown }

const pageHosts = new Map<string, HostState['state']>()
const pageHostListeners = new Set<() => void>()

/**
 * Where each workspace this page holds stands with its owner, by workspace. A request the owner does
 * not make itself, such as the activity view's terminal listing, asks here first. Kept apart from the
 * environment so the chat page can read it without loading one.
 */
export const workspaceHosts = {
  stateOf: (workspaceId: string) => pageHosts.get(workspaceId),
  subscribe(listener: () => void) {
    pageHostListeners.add(listener)
    return () => void pageHostListeners.delete(listener)
  },
  /** `undefined` once nothing on the page holds the workspace. */
  set(workspaceId: string, state: HostState['state'] | undefined) {
    if (pageHosts.get(workspaceId) === state) return
    if (state) pageHosts.set(workspaceId, state)
    else pageHosts.delete(workspaceId)
    for (const listener of [...pageHostListeners]) listener()
  },
}

export interface HostOwner {
  readonly state: HostState['state']
  /** Whether the host has been asked at all. A page that was hidden from the start has not asked. */
  readonly asked: boolean
  /** Whether the host stayed up for `RECOVERED_AFTER_MS`, now or before it was last lost. */
  readonly recovered: boolean
  /** A connection to a host that was up has ended: this is the failure the retries follow. */
  lost: (error: unknown) => void
  /**
   * A request found the workspace closed on a host that does answer. The next try is made at once, as
   * one of the same retries, and this settles with that try's outcome.
   */
  askAgain: (error: unknown) => Promise<void>
  /** A person asked: a fresh allowance, starting now. */
  retryNow: () => void
  dispose: () => void
}

/**
 * The one owner of automatic requests to a workspace host. `ask` does whatever is missing (open the
 * workspace, connect its live stream); this decides whether and when it may run:
 *
 * - the first try runs at once, or when a hidden page is next shown;
 * - a transient failure is tried again at most `MAX_AUTOMATIC_RETRIES` times, within
 *   `AUTOMATIC_RETRY_WINDOW_MS` of foreground time, and never before a `Retry-After`;
 * - an absent host or a refusal is not tried again;
 * - losing a host that was up spends what is left of the same allowance, unless it had recovered.
 */
export function createHostOwner(
  ask: (signal: AbortSignal) => Promise<void>,
  report: (state: HostState) => void,
  options: HostOwnerOptions = {},
): HostOwner {
  const delays = options.delays?.length ? options.delays : RETRY_DELAYS
  const clock = options.clock ?? PAGE_CLOCK
  const visibility = options.visibility ?? PAGE_VISIBILITY

  let current: HostState = { state: 'trying' }
  let disposed = false
  let asked = false
  let recovered = false
  let retries = 0
  let spentMs = 0
  let upSince = 0
  /** Set while the page is shown and the host is being tried or waited for. */
  let shownSince: number | undefined
  let stopWatching: (() => void) | undefined
  let wait:
    { leftMs: number; timer?: ReturnType<typeof setTimeout> } | undefined
  let inFlight: AbortController | undefined
  let answers: { resolve: () => void; reject: (error: unknown) => void }[] = []

  function set(next: HostState) {
    current = next
    report(next)
  }

  function answer(settle: (waiting: (typeof answers)[number]) => void) {
    const told = answers
    answers = []
    told.forEach(settle)
  }

  /** Counts the foreground time since the last count against the allowance and the wait in progress. */
  function count() {
    if (shownSince === undefined) return
    const now = clock.now()
    const passed = Math.max(0, now - shownSince)
    shownSince = now
    spentMs += passed
    if (wait) wait.leftMs = Math.max(0, wait.leftMs - passed)
  }

  function pause() {
    if (wait?.timer === undefined) return
    clock.clearTimeout(wait.timer)
    wait.timer = undefined
  }

  function watch() {
    if (stopWatching) return
    shownSince = visibility.isHidden() ? undefined : clock.now()
    stopWatching = visibility.subscribe((hidden) => {
      count()
      if (hidden) {
        shownSince = undefined
        pause()
      } else {
        shownSince ??= clock.now()
        resume()
      }
    })
  }

  function unwatch() {
    stopWatching?.()
    stopWatching = undefined
    shownSince = undefined
  }

  /** Runs out what is left of the wait, while the page is shown. */
  function resume() {
    if (!wait || wait.timer !== undefined || shownSince === undefined) return
    if (wait.leftMs <= 0) {
      start()
      return
    }
    wait.timer = clock.setTimeout(() => {
      count()
      start()
    }, wait.leftMs)
  }

  function start() {
    wait = undefined
    asked = true
    const mine = new AbortController()
    inFlight = mine
    set({ state: 'trying' })
    if (inFlight !== mine) return
    ask(mine.signal).then(
      () => {
        if (inFlight !== mine) return
        inFlight = undefined
        unwatch()
        upSince = clock.now()
        set({ state: 'up' })
        answer(({ resolve }) => resolve())
      },
      (error: unknown) => {
        if (inFlight !== mine) return
        inFlight = undefined
        failed(error)
      },
    )
  }

  const spent = () =>
    retries >= MAX_AUTOMATIC_RETRIES || spentMs >= AUTOMATIC_RETRY_WINDOW_MS

  /** How long until the next automatic retry, or undefined when there is none. */
  function retryIn(error: unknown): number | undefined {
    if (isPermanentOpenFailure(error) || spent()) return undefined
    const base = delays[Math.min(retries, delays.length - 1)]!
    const spread = 1 + ((clock.random ?? Math.random)() * 2 - 1) * JITTER
    const waitMs =
      parseRetryAfterMs(error, clock.now()) ?? Math.round(base * spread)
    return waitMs <= AUTOMATIC_RETRY_WINDOW_MS - spentMs ? waitMs : undefined
  }

  function stop(error: unknown) {
    unwatch()
    set({ state: 'stopped', error })
    answer(({ reject }) => reject(error))
  }

  function failed(error: unknown) {
    count()
    const retryInMs = retryIn(error)
    if (retryInMs === undefined) {
      stop(error)
      return
    }
    retries += 1
    wait = { leftMs: retryInMs }
    set({ state: 'waiting', error, retryInMs })
    answer(({ reject }) => reject(error))
    resume()
  }

  function renew() {
    retries = 0
    spentMs = 0
  }

  /** A host that was up no longer is. */
  function leaveUp() {
    if (clock.now() - upSince >= RECOVERED_AFTER_MS) {
      recovered = true
      renew()
    }
    watch()
  }

  watch()
  wait = { leftMs: 0 }
  resume()

  return {
    get state() {
      return current.state
    },
    get asked() {
      return asked
    },
    get recovered() {
      return (
        recovered ||
        (current.state === 'up' && clock.now() - upSince >= RECOVERED_AFTER_MS)
      )
    },
    lost(error) {
      if (disposed || current.state !== 'up') return
      leaveUp()
      failed(error)
    },
    askAgain(error) {
      if (disposed) {
        return Promise.reject(new DOMException('Disposed', 'AbortError'))
      }
      if (current.state === 'stopped') return Promise.reject(current.error)
      const outcome = new Promise<void>((resolve, reject) =>
        answers.push({ resolve, reject }),
      )
      if (current.state === 'up') {
        leaveUp()
        if (spent()) {
          stop(error)
        } else {
          retries += 1
          wait = { leftMs: 0 }
          set({ state: 'waiting', error, retryInMs: 0 })
        }
      } else if (wait) {
        pause()
        wait.leftMs = 0
      }
      resume()
      return outcome
    },
    retryNow() {
      if (disposed || current.state === 'up') return
      count()
      renew()
      if (inFlight) return
      watch()
      pause()
      start()
    },
    dispose() {
      if (disposed) return
      disposed = true
      pause()
      wait = undefined
      unwatch()
      const open = inFlight
      inFlight = undefined
      open?.abort()
      answer(({ reject }) => reject(new DOMException('Disposed', 'AbortError')))
    },
  }
}
