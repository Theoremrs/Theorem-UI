// SOURCING: none — the rule for asking an optional workspace host again, over the page's clock and
// visibility; what a failure means comes from ./workspace-recovery.

import { isPermanentOpenFailure, parseRetryAfterMs } from './workspace-recovery'

/** Automatic retries after one loss, and in any `AUTOMATIC_RETRY_WINDOW_MS`, beyond the request that failed. */
export const MAX_AUTOMATIC_RETRIES = 3
/** How long one loss may be spent trying, counting only time the page is shown. */
export const AUTOMATIC_RETRY_WINDOW_MS = 30_000
/**
 * Automatic tries in any hour, however many losses they follow. A host that answers promptly after a
 * cut is working, so each loss has its own retries: a cut every two minutes for an hour is mended every
 * time. Past that the connection is not usable, and it waits for a person. One person on one page has
 * one such hour (`createHourlyAllowance`): another owner, project or authority epoch brings no other.
 */
export const MAX_AUTOMATIC_RETRIES_PER_HOUR = 30
/**
 * A host that stayed up this long has recovered for good: a changing authority epoch may reopen it by
 * itself again (`MAX_AUTOMATIC_REKEYS`), within what is left of the hour. The retries above do not wait
 * for it.
 */
export const RECOVERED_AFTER_MS = 10 * 60_000
/** How long a request that found the workspace closed waits for a try before it is refused. */
export const ANSWER_WITHIN_MS = AUTOMATIC_RETRY_WINDOW_MS

const HOUR_MS = 60 * 60_000
/** Tries near 1, 6 and 21 seconds; at most 25.2 with the spread, so the last still falls inside the window. */
const RETRY_DELAYS: readonly number[] = [1_000, 5_000, 15_000]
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
  /** The hour this owner shares with the same person's others; its own unless given. */
  hour?: HourlyAllowance
  /**
   * The page made this owner, not a person. Its first try is one of the hour's as well, and is spread:
   * what brought it about, a new authority epoch or a sign-in, may have reached many pages at once.
   */
  byItself?: boolean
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

/** What is left of `MAX_AUTOMATIC_RETRIES_PER_HOUR`, for all the owners that share it. */
export interface HourlyAllowance {
  readonly spent: boolean
  /** One try the page makes without a person, just before it is sent. */
  spend: () => void
  /** A person asked: the hour starts over. */
  renew: () => void
}

export function createHourlyAllowance(
  now: RetryClock['now'] = PAGE_CLOCK.now,
): HourlyAllowance {
  let tries: number[] = []
  return {
    get spent() {
      tries = tries.filter((at) => at > now() - HOUR_MS)
      return tries.length >= MAX_AUTOMATIC_RETRIES_PER_HOUR
    },
    spend: () => void tries.push(now()),
    renew() {
      tries = []
    },
  }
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
 * Where each workspace this page holds stands with its account, workspace and authority epoch. A request the owner does
 * not make itself, such as the activity view's terminal listing, asks here first. Kept apart from the
 * environment so the chat page can read it without loading one.
 */
export const workspaceHosts = {
  stateOf: (scopeKey: string) => pageHosts.get(scopeKey),
  subscribe(listener: () => void) {
    pageHostListeners.add(listener)
    return () => void pageHostListeners.delete(listener)
  },
  /** `undefined` once nothing on the page holds the workspace. */
  set(scopeKey: string, state: HostState['state'] | undefined) {
    if (pageHosts.get(scopeKey) === state) return
    if (state) pageHosts.set(scopeKey, state)
    else pageHosts.delete(scopeKey)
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
   * A request found the workspace closed on a host that does answer, and settles with the outcome of
   * the next try. With the host up that try is made at once, as one of the same retries. One already
   * under way or waited for is joined as it stands: the wait is the host's own `Retry-After`, or the
   * spread that keeps pages apart, and no request shortens it. A request still waiting after
   * `ANSWER_WITHIN_MS` is refused with `error`.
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
 * - the first try runs at once, or when a hidden page is next shown. One the page makes by itself comes
 *   within the first delay instead, at a time of its own;
 * - a transient failure is tried again at most `MAX_AUTOMATIC_RETRIES` times, within
 *   `AUTOMATIC_RETRY_WINDOW_MS` of foreground time, and never before a `Retry-After`;
 * - an absent host or a refusal is not tried again;
 * - losing a host that was up starts again, but never with more than `MAX_AUTOMATIC_RETRIES` in any
 *   `AUTOMATIC_RETRY_WINDOW_MS`;
 * - whatever made the try necessary, the page sends at most `MAX_AUTOMATIC_RETRIES_PER_HOUR` in any hour
 *   without a person. Only a first try that a person's own act called for is not counted.
 */
export function createHostOwner(
  ask: (signal: AbortSignal) => Promise<void>,
  report: (state: HostState) => void,
  options: HostOwnerOptions = {},
): HostOwner {
  const delays = options.delays?.length ? options.delays : RETRY_DELAYS
  const clock = options.clock ?? PAGE_CLOCK
  const visibility = options.visibility ?? PAGE_VISIBILITY
  const hour = options.hour ?? createHourlyAllowance(clock.now)
  const random = () => (clock.random ?? Math.random)()

  let current: HostState = { state: 'trying' }
  let disposed = false
  let asked = false
  let recovered = false
  /** Since the host was last up, or a person asked. */
  let retries = 0
  let spentMs = 0
  /** When each automatic retry of the last `AUTOMATIC_RETRY_WINDOW_MS` was made. */
  let retriedAt: number[] = []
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
      startByItself()
      return
    }
    const { leftMs } = wait
    wait.timer = clock.setTimeout(() => {
      // A computer that slept wakes long after the wait was over. Only the wait itself was spent on the
      // host: the first try on waking often comes before the network does, and needs the rest.
      shownSince = Math.max(shownSince ?? 0, clock.now() - leftMs)
      count()
      startByItself()
    }, leftMs)
  }

  function startByItself() {
    wait = undefined
    if (asked || options.byItself) {
      // Read at the last moment: another owner of the same person may have used the rest since.
      if (hour.spent) {
        stop(
          current.state === 'waiting'
            ? current.error
            : new Error('This page has asked for the workspace too often.'),
        )
        return
      }
      hour.spend()
    }
    if (asked) retriedAt = [...recentRetries(), clock.now()]
    start()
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

  const recentRetries = () =>
    retriedAt.filter((at) => at > clock.now() - AUTOMATIC_RETRY_WINDOW_MS)
  /** The retries this loss has used, or the last half minute has when that is more. */
  const used = () => Math.max(retries, recentRetries().length)
  const spent = () =>
    used() >= MAX_AUTOMATIC_RETRIES ||
    spentMs >= AUTOMATIC_RETRY_WINDOW_MS ||
    hour.spent

  /** How long until the next automatic retry, or undefined when there is none. */
  function retryIn(error: unknown): number | undefined {
    if (isPermanentOpenFailure(error) || spent()) return undefined
    const base = delays[Math.min(used(), delays.length - 1)]!
    const spread = 1 + (random() * 2 - 1) * JITTER
    // A `Retry-After` that names no time to come (0, negative, past) asks for no wait: the usual one holds.
    const waitMs =
      parseRetryAfterMs(error, clock.now()) || Math.round(base * spread)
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
    if (clock.now() - upSince >= RECOVERED_AFTER_MS) recovered = true
    renew()
    watch()
  }

  watch()
  wait = {
    leftMs: options.byItself ? Math.round(random() * delays[0]!) : 0,
  }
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
      const outcome = new Promise<void>((resolve, reject) => {
        const late = clock.setTimeout(() => {
          answers = answers.filter((waiting) => waiting !== mine)
          reject(error)
        }, ANSWER_WITHIN_MS)
        const mine: (typeof answers)[number] = {
          resolve() {
            clock.clearTimeout(late)
            resolve()
          },
          reject(told) {
            clock.clearTimeout(late)
            reject(told)
          },
        }
        answers.push(mine)
      })
      if (current.state === 'up') {
        leaveUp()
        if (spent()) {
          stop(error)
        } else {
          retries += 1
          wait = { leftMs: 0 }
          set({ state: 'waiting', error, retryInMs: 0 })
          resume()
        }
      }
      return outcome
    },
    retryNow() {
      if (disposed || current.state === 'up') return
      count()
      renew()
      retriedAt = []
      hour.renew()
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
