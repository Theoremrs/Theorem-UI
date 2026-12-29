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
export const NOT_OPEN = 'workspace_not_open'

async function isNotOpen(response: Response): Promise<boolean> {
  if (response.status !== 404) {
    return false
  }
  try {
    return (
      ((await response.clone().json()) as { code?: unknown }).code === NOT_OPEN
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
  /** How many times the workspace has been opened so far. */
  openings: () => number
  /** Ask the host to seat one document again from the authority's head. */
  seat: (resourceId: string) => Promise<unknown>
}

/**
 * Sends a request, recovering once from a restarted host: reopen the workspace when it says it is
 * not open, and seat a document again when its authority is behind. An answer that was on its way
 * while the workspace was opened for someone else is about the time before, so it opens nothing. SDK requests carry an
 * `Idempotency-Key`, so repeating one is safe. An authority still behind afterwards is answered
 * under a code the SDK does not take as "catch up", so the session drops the edit and says so.
 */
export function recoveringSend(send: Send, recovery: WorkspaceRecovery): Send {
  return async (input, init) => {
    const openings = recovery.openings()
    let response = await send(input, init)
    if (await isNotOpen(response)) {
      if (recovery.openings() === openings) await recovery.reopen()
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
  // The host is there and only lost the workspace, so opening it again is the answer.
  if (code === NOT_OPEN) return false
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
    if (Number.isFinite(numeric)) {
      return Math.max(0, Math.round(unit === 'ms' ? numeric : numeric * 1000))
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

/**
 * An SDK error's message is its own words, then `Status code:` and `Body:` lines that dump the raw
 * response. Only the words stay, and the error's class name (`NotFoundError`) is not one of them.
 */
function ownWords(message: string): string {
  const lines = message.split('\n')
  const dump = lines.findIndex((line) => /^(Status code|Body):/.test(line))
  const words = (dump === -1 ? lines : lines.slice(0, dump)).join(' ').trim()
  return /^\w*Error$/.test(words) ? '' : words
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
