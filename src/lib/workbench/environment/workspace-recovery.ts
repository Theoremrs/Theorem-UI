// SOURCING: none — request handling around @theoremharness/sdk's transport for answers only this
// host gives: the SDK has no recovery from a host that restarted, and takes a 404 on its live
// stream as final. Keep this file free of Theia imports so its tests run outside the workbench.
// *****************************************************************************
// Copyright (C) 2026 Theorem UI contributors.
//
// SPDX-License-Identifier: EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0
// *****************************************************************************

import { readable } from './redact'

export type Send = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>

/** The host's refusal of a request for a workspace it has not opened since it started. */
async function isNotOpen(response: Response): Promise<boolean> {
  if (response.status !== 404) {
    return false
  }
  try {
    return (
      ((await response.clone().json()) as { code?: unknown }).code ===
      'workspace_not_open'
    )
  } catch {
    return false
  }
}

interface StaleRevision {
  code?: unknown
  detail?: {
    base_revision?: unknown
    current_revision?: unknown
    resource_id?: unknown
  }
}

/**
 * A refused edit saying the authority holds an older revision than the session that sent it. A
 * stale edit normally means the session is behind and reads what it missed; here there is nothing
 * to read, so the SDK would send the same edit again without end. A host that restarted answers
 * this for a document it has not seated again.
 */
async function authorityBehind(
  response: Response,
): Promise<{ resource: string; body: StaleRevision } | undefined> {
  if (response.status !== 409) {
    return undefined
  }
  try {
    const body = (await response.clone().json()) as StaleRevision
    const {
      base_revision: base,
      current_revision: current,
      resource_id: resource,
    } = body.detail ?? {}
    const behind =
      body.code === 'stale_revision' &&
      typeof base === 'number' &&
      typeof current === 'number' &&
      current < base
    return behind && typeof resource === 'string'
      ? { resource, body }
      : undefined
  } catch {
    return undefined
  }
}

export interface WorkspaceRecovery {
  /** Open the workspace again and seat its open documents. Every caller may share one attempt. */
  reopen: () => Promise<void>
  /** Ask the host to seat one document again from the authority's head. */
  seat: (resourceId: string) => Promise<unknown>
}

/**
 * Sends a request, recovering once from a restarted host: reopen the workspace when it says it is
 * not open, and seat a document again when its authority is behind. SDK requests carry an
 * `Idempotency-Key`, so repeating one is safe. An authority still behind afterwards is answered
 * under a code the SDK does not take as "catch up", so the session drops the edit and says so.
 */
export function recoveringSend(send: Send, recovery: WorkspaceRecovery): Send {
  return async (input, init) => {
    let response = await send(input, init)
    if (await isNotOpen(response)) {
      await recovery.reopen()
      response = await send(input, init)
    }
    const behind = await authorityBehind(response)
    if (!behind) {
      return response
    }
    await recovery.seat(behind.resource)
    const again = await send(input, init)
    const still = await authorityBehind(again)
    return still
      ? Response.json(
          { ...still.body, code: 'authority_behind' },
          { status: 409 },
        )
      : again
  }
}

/**
 * Keeps one failing consumer from holding the live stream. The SDK awaits every resync listener
 * inside the loop that reads the stream and takes a rejection as the stream failing, so it
 * reconnects at the same cursor, gets the same resync, and never delivers another event. A terminal
 * whose shell died with the host does exactly that.
 */
export function isolateResyncListeners<TResync>(
  live: {
    onResync: (
      listener: (resync: TResync) => void | Promise<void>,
    ) => () => void
  },
  failed: (error: unknown) => void,
): void {
  const register = live.onResync.bind(live)
  live.onResync = (listener: (resync: TResync) => void | Promise<void>) =>
    register(async (resync: TResync) => {
      try {
        await listener(resync)
      } catch (error) {
        failed(error)
      }
    })
}

/** How opening the workspace stands: trying, open, or failed and waiting `retryInMs` to try again. */
export type OpeningState =
  | { state: 'opening' }
  | { state: 'open' }
  | {
      state: 'failed'
      error: string
      retryInMs: number
      permanent?: boolean
      manualRetryRequired?: boolean
    }

export interface Opening {
  /** Resolves once an attempt succeeds; never resolves on failure or disposal. */
  readonly ready: Promise<void>
  /** True when no automatic retry timer is pending or paused in the background. */
  readonly idle: boolean
  /** Try again now instead of waiting out a delay, or start a fresh manual retry cycle. */
  retryNow: () => void
  /** Cancel pending timers, background listeners, in-flight attempt signals, and retained callbacks. */
  dispose: () => void
}

/** RW02 B03: 1 initial open + at most 3 shared automatic retries within 30 seconds in the foreground. */
export const MAX_AUTOMATIC_RETRIES = 3
export const AUTOMATIC_RETRY_WINDOW_MS = 30_000
export const DEFAULT_BOUNDED_RETRY_DELAYS = [1000, 2500, 6000]
export const RETRY_DELAYS = DEFAULT_BOUNDED_RETRY_DELAYS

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

export interface OpenUntilReadyOptions {
  delays?: readonly number[]
  maxRetries?: number
  retryWindowMs?: number
  jitterRatio?: number
  isPermanent?: (error: unknown) => boolean
  clock?: RetryClock
  visibility?: VisibilityMonitor
}

const DEFAULT_CLOCK: RetryClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
  random: () => Math.random(),
}

const DEFAULT_VISIBILITY: VisibilityMonitor = {
  isHidden: () =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  subscribe: (onChange) => {
    if (
      typeof document === 'undefined' ||
      typeof document.addEventListener !== 'function'
    ) {
      return () => {}
    }
    const handler = () => onChange(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', handler)
    return () => document.removeEventListener('visibilitychange', handler)
  },
}

export function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const record = error as { statusCode?: unknown; status?: unknown }
  if (typeof record.statusCode === 'number') return record.statusCode
  if (typeof record.status === 'number') return record.status
  return undefined
}

/** The machine code in a problem body, such as `workspace_not_open` or `already_exists`. */
export function codeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const record = error as { body?: unknown; code?: unknown }
  const bodyCode =
    record.body && typeof record.body === 'object'
      ? (record.body as { code?: unknown }).code
      : undefined
  if (typeof bodyCode === 'string' && bodyCode) return bodyCode
  if (typeof record.code === 'string' && record.code) return record.code
  return undefined
}

const PERMANENT_FAILURE_CODES: ReadonlySet<string> = new Set([
  'theorem_unconfigured',
  'environment_unconfigured',
  'environment_exempt',
  'environment_not_configured',
  'environment_unsupported',
  'environment_execution_not_granted',
  'environment_supervisor_only',
])

/**
 * True when an open failure represents permanent absence, denial, or legacy unsupported surface
 * (`B02`). Permanent failures stop immediately after 1 attempt with zero automatic retry timers.
 */
export function isPermanentOpenFailure(error: unknown): boolean {
  if (
    error &&
    typeof error === 'object' &&
    (error as { permanent?: unknown }).permanent === true
  ) {
    return true
  }
  const code = codeOf(error)
  if (code && PERMANENT_FAILURE_CODES.has(code)) return true
  const status = statusOf(error)
  if (status === 401 || status === 403 || status === 404 || status === 501) {
    return true
  }
  if (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  ) {
    return true
  }
  return false
}

function readHeaderValue(headers: unknown, targetLower: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  if (typeof (headers as { get?: unknown }).get === 'function') {
    const found = (headers as { get: (name: string) => string | null }).get(
      targetLower,
    )
    return typeof found === 'string' && found.trim() ? found.trim() : undefined
  }
  for (const [key, value] of Object.entries(
    headers as Record<string, unknown>,
  )) {
    if (key.toLowerCase() === targetLower && typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return undefined
}

function parseRetryAfterValue(
  raw: unknown,
  nowMs: number,
  unit: 'seconds' | 'ms',
): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.round(unit === 'ms' ? raw : raw * 1000)
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return undefined
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric) && numeric >= 0) {
      return Math.round(unit === 'ms' ? numeric : numeric * 1000)
    }
    const parsedDate = Date.parse(trimmed)
    if (Number.isFinite(parsedDate)) {
      return Math.max(0, Math.round(parsedDate - nowMs))
    }
  }
  return undefined
}

/**
 * Extracts `Retry-After` in milliseconds from HTTP response headers (delta-seconds or HTTP-date)
 * or structured problem bodies (`retryAfter`, `retry_after`, `retryAfterMs`, `retryAfterSeconds`).
 */
export function parseRetryAfterMs(
  error: unknown,
  nowMs = Date.now(),
): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const record = error as {
    headers?: unknown
    rawResponse?: { headers?: unknown }
    body?: unknown
    retryAfter?: unknown
    retry_after?: unknown
    retryAfterMs?: unknown
    retry_after_ms?: unknown
    retryAfterSeconds?: unknown
    retry_after_seconds?: unknown
  }
  const headerHint =
    readHeaderValue(record.rawResponse?.headers, 'retry-after') ??
    readHeaderValue(record.headers, 'retry-after')
  if (headerHint !== undefined) {
    const parsed = parseRetryAfterValue(headerHint, nowMs, 'seconds')
    if (parsed !== undefined) return parsed
  }

  const body =
    record.body && typeof record.body === 'object'
      ? (record.body as Record<string, unknown>)
      : undefined
  const msField =
    body?.retryAfterMs ??
    body?.retry_after_ms ??
    record.retryAfterMs ??
    record.retry_after_ms
  if (msField !== undefined) {
    const parsed = parseRetryAfterValue(msField, nowMs, 'ms')
    if (parsed !== undefined) return parsed
  }

  const secField =
    body?.retryAfterSeconds ??
    body?.retry_after_seconds ??
    record.retryAfterSeconds ??
    record.retry_after_seconds ??
    body?.retryAfter ??
    body?.retry_after ??
    record.retryAfter ??
    record.retry_after
  if (secField !== undefined) {
    const parsed = parseRetryAfterValue(secField, nowMs, 'seconds')
    if (parsed !== undefined) return parsed
  }
  return undefined
}

/** The fields a problem body or an error object keeps its words in, in the order they are read. */
const WORDS = [
  'detail',
  'title',
  'message',
  'cause',
  'reason',
  'error',
] as const

/** The first readable sentence in `value`, looking a few levels into nested bodies and errors. */
function wordsIn(value: unknown, depth = 0): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined
  if (!value || typeof value !== 'object' || depth > 3) return undefined
  const record = value as Record<string, unknown>
  for (const name of WORDS) {
    const found = wordsIn(record[name], depth + 1)
    if (found) return found
  }
  return wordsIn(record.body, depth + 1)
}

/** An SDK error's message is its own words, then `Status code:` and `Body:` lines that dump the raw response. Only the words stay. */
function ownWords(message: string): string {
  const lines = message.split('\n')
  const dump = lines.findIndex((line) => /^(Status code|Body):/.test(line))
  return (dump === -1 ? lines : lines.slice(0, dump)).join(' ').trim()
}

/**
 * What went wrong, in words a person can read: a problem body's detail or title, as the Theorem UI
 * describes its own errors, rather than the SDK's dump of the status and raw body. The line is one
 * short sentence with credential-shaped text masked (R42): an error that echoes what was sent never
 * carries the content or a key into an outcome or a log. An object with no words of its own is
 * described by its code and status, never as `[object Object]`, and a stack is never included.
 */
export function reason(error: unknown): string {
  const { statusCode, status, code } = (error ?? {}) as Record<string, unknown>
  const answered = typeof statusCode === 'number' ? statusCode : status
  const body = (error as { body?: unknown } | undefined)?.body
  const bodyCode = (body as { code?: unknown } | undefined)?.code
  const named = typeof bodyCode === 'string' ? bodyCode : code
  // A string body is a raw page or payload, never words to show.
  const words =
    (body && typeof body === 'object' ? wordsIn(body) : undefined) ??
    (error instanceof Error
      ? ownWords(error.message)
      : typeof error === 'string'
        ? error
        : wordsIn(error))
  const text =
    words ||
    [
      typeof answered === 'number'
        ? `The host answered ${answered}`
        : 'The request failed',
      typeof named === 'string' && named ? `(${named})` : '',
    ]
      .join(' ')
      .trim()
  return readable(text)
}

/**
 * Opens the workspace with bounded foreground retries (`RW02` `B02`/`B03`):
 * - 1 initial open + at most 3 automatic retries within 30 seconds of foreground time.
 * - Permanent failures (`401`, `403`, `404`, `501`, `unconfigured`) stop after 1 attempt with 0 timers.
 * - Respects `Retry-After`; if `Retry-After` exceeds the remaining 30-second foreground window, stops automatic retries.
 * - Pauses retry timers while hidden (`visibilitychange`) and resumes cleanly within budget when foregrounded.
 * - Supports explicit manual `retryNow()` and cancels timers, listeners, and in-flight requests on `dispose()`.
 */
export function openUntilReady(
  attempt: (signal?: AbortSignal) => Promise<void>,
  report: (state: OpeningState) => void,
  optionsOrDelays?: readonly number[] | OpenUntilReadyOptions,
): Opening {
  const explicitArray = Array.isArray(optionsOrDelays)
  const opts: OpenUntilReadyOptions = explicitArray
    ? { delays: optionsOrDelays }
    : ((optionsOrDelays as OpenUntilReadyOptions | undefined) ?? {})
  const delays =
    opts.delays && opts.delays.length > 0
      ? opts.delays
      : DEFAULT_BOUNDED_RETRY_DELAYS
  const maxRetries = opts.maxRetries ?? MAX_AUTOMATIC_RETRIES
  const jitterRatio = opts.jitterRatio ?? (opts.delays ? 0 : 0.2)
  const explicitDelaySum = explicitArray
    ? delays
        .slice(0, maxRetries)
        .reduce((sum, value) => sum + Math.max(0, value), 0)
    : 0
  const retryWindowMs =
    opts.retryWindowMs ??
    (explicitArray
      ? Math.max(AUTOMATIC_RETRY_WINDOW_MS, explicitDelaySum + 5_000)
      : AUTOMATIC_RETRY_WINDOW_MS)
  const isPermanent = opts.isPermanent ?? isPermanentOpenFailure
  const clock = opts.clock ?? DEFAULT_CLOCK
  const visibility = opts.visibility ?? DEFAULT_VISIBILITY

  let disposed = false
  let opened = false
  let idle = false
  let runGeneration = 0
  let inFlightController: AbortController | undefined
  let activeTimer: ReturnType<typeof setTimeout> | undefined
  let unsubscribeVisibility: (() => void) | undefined
  let cancelBackoff: (() => void) | undefined

  let readyResolvers: Array<() => void> = []
  const ready = new Promise<void>((resolve) => {
    readyResolvers.push(resolve)
  })

  function waitForegroundBackoff(
    initialWaitMs: number,
    generation: number,
    recordSpentAndRemainingWindow: (spentMs: number) => number,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let remainingWaitMs = initialWaitMs
      let timerStartedAt: number | undefined
      let settled = false

      const cleanup = () => {
        if (activeTimer !== undefined) {
          clock.clearTimeout(activeTimer)
          activeTimer = undefined
        }
        if (unsubscribeVisibility) {
          unsubscribeVisibility()
          unsubscribeVisibility = undefined
        }
        cancelBackoff = undefined
      }

      const finish = (proceed: boolean) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(proceed)
      }

      cancelBackoff = () => finish(false)

      const armTimer = () => {
        if (settled || disposed || generation !== runGeneration) {
          finish(false)
          return
        }
        const remWindow = recordSpentAndRemainingWindow(0)
        if (remWindow <= 0 || remainingWaitMs > remWindow) {
          finish(false)
          return
        }
        timerStartedAt = clock.now()
        activeTimer = clock.setTimeout(() => {
          activeTimer = undefined
          const spent =
            timerStartedAt !== undefined
              ? Math.max(0, clock.now() - timerStartedAt)
              : remainingWaitMs
          timerStartedAt = undefined
          recordSpentAndRemainingWindow(spent)
          finish(true)
        }, remainingWaitMs)
      }

      const pauseTimer = () => {
        if (activeTimer !== undefined) {
          clock.clearTimeout(activeTimer)
          activeTimer = undefined
        }
        if (timerStartedAt !== undefined) {
          const spent = Math.max(0, clock.now() - timerStartedAt)
          timerStartedAt = undefined
          remainingWaitMs = Math.max(0, remainingWaitMs - spent)
          recordSpentAndRemainingWindow(spent)
        }
      }

      unsubscribeVisibility = visibility.subscribe((hidden) => {
        if (settled || disposed || generation !== runGeneration) return
        if (hidden) {
          pauseTimer()
        } else if (activeTimer === undefined) {
          armTimer()
        }
      })

      if (!visibility.isHidden()) {
        armTimer()
      }
    })
  }

  function startCycle() {
    if (disposed || opened) return
    const generation = ++runGeneration
    idle = false
    let autoRetriesUsed = 0
    let foregroundElapsedMs = 0

    void (async () => {
      while (!disposed && !opened && generation === runGeneration) {
        const controller = new AbortController()
        inFlightController = controller
        const attemptStartedAt = clock.now()
        const startedHidden = visibility.isHidden()
        report({ state: 'opening' })
        try {
          await attempt(controller.signal)
          if (
            disposed ||
            generation !== runGeneration ||
            controller.signal.aborted
          ) {
            return
          }
          inFlightController = undefined
          opened = true
          idle = true
          report({ state: 'open' })
          const resolvers = readyResolvers
          readyResolvers = []
          for (const resolve of resolvers) resolve()
          return
        } catch (error) {
          if (inFlightController === controller) {
            inFlightController = undefined
          }
          if (
            disposed ||
            generation !== runGeneration ||
            controller.signal.aborted
          ) {
            return
          }
          if (!startedHidden && !visibility.isHidden()) {
            foregroundElapsedMs += Math.max(0, clock.now() - attemptStartedAt)
          }
          const errText = reason(error)
          if (isPermanent(error)) {
            idle = true
            report({
              state: 'failed',
              error: errText,
              retryInMs: 0,
              permanent: true,
              manualRetryRequired: true,
            })
            return
          }
          if (autoRetriesUsed >= maxRetries) {
            idle = true
            report({
              state: 'failed',
              error: errText,
              retryInMs: 0,
              manualRetryRequired: true,
            })
            return
          }

          const remainingWindowMs = retryWindowMs - foregroundElapsedMs
          const hintedMs = parseRetryAfterMs(error, clock.now())
          let waitMs: number
          if (hintedMs !== undefined) {
            if (remainingWindowMs <= 0 || hintedMs > remainingWindowMs) {
              idle = true
              report({
                state: 'failed',
                error: errText,
                retryInMs: 0,
                manualRetryRequired: true,
              })
              return
            }
            waitMs = hintedMs
          } else {
            const base =
              delays[Math.min(autoRetriesUsed, delays.length - 1)] ?? 1_000
            const rand = clock.random ? clock.random() : Math.random()
            const factor =
              jitterRatio > 0 ? 1 + (rand * 2 - 1) * jitterRatio : 1
            waitMs = Math.max(0, Math.round(base * factor))
            if (remainingWindowMs <= 0 || waitMs > remainingWindowMs) {
              idle = true
              report({
                state: 'failed',
                error: errText,
                retryInMs: 0,
                manualRetryRequired: true,
              })
              return
            }
          }

          autoRetriesUsed += 1
          report({ state: 'failed', error: errText, retryInMs: waitMs })

          const proceed = await waitForegroundBackoff(
            waitMs,
            generation,
            (spentMs) => {
              foregroundElapsedMs += spentMs
              return retryWindowMs - foregroundElapsedMs
            },
          )
          if (!proceed || disposed || generation !== runGeneration) {
            if (!disposed && generation === runGeneration && !proceed) {
              idle = true
              report({
                state: 'failed',
                error: errText,
                retryInMs: 0,
                manualRetryRequired: true,
              })
            }
            return
          }
        }
      }
    })()
  }

  startCycle()

  return {
    ready,
    get idle() {
      return idle
    },
    retryNow() {
      if (disposed || opened || inFlightController !== undefined) return
      cancelBackoff?.()
      startCycle()
    },
    dispose() {
      if (disposed) return
      disposed = true
      runGeneration += 1
      idle = true
      cancelBackoff?.()
      inFlightController?.abort()
      inFlightController = undefined
      readyResolvers = []
    },
  }
}
