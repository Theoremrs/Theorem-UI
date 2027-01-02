// SOURCING: @theoremharness/sdk (TheoremClient, adopted as-is; same-origin cookie mode behind the server proxy)
import { Theorem, TheoremClient, TheoremError } from '@theoremharness/sdk'
import {
  RefusedSend,
  createSendRecovery,
  modelCannotStart,
} from './send-recovery'

let client: TheoremClient | undefined
let sendRecovery: ReturnType<typeof createSendRecovery> | undefined
/** Browser client. Requests go to this origin; the server route injects the bearer. */
export function theorem(): TheoremClient {
  sendRecovery ??= createSendRecovery(
    window.sessionStorage,
    Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        window.fetch(input, init),
      { preconnect: window.fetch.preconnect },
    ),
  )
  client ??= new TheoremClient({
    fetch: sendRecovery.fetch,
    baseUrl: () => window.location.origin,
    auth: false,
    // Fern's default is 60s; model turns with tools can hold a send longer.
    timeoutInSeconds: 600,
  })
  return client
}

/** Recover the exact saved send before the SDK's pending-turn guard runs. */
export async function recoverPendingSend(
  threadId: string,
  text?: string,
  abortSignal?: AbortSignal,
  verifyOwner = false,
) {
  theorem()
  if (!sendRecovery?.has(threadId)) return undefined
  const owner = sendRecovery.pendingOwner(threadId)
  if (verifyOwner && !owner) {
    throw new Error('The owner of this saved send could not be verified.')
  }
  const session = await theorem().session.bootstrap(
    {},
    { abortSignal, timeoutInSeconds: 30, maxRetries: 0 },
  )
  if (owner && (session.tenantId !== owner.tenantId || session.principalId !== owner.principalId)) {
    throw new Error('The signed-in account for this saved send has changed.')
  }
  return sendRecovery.resume(
    threadId,
    window.location.origin,
    session.csrfToken,
    text,
    abortSignal,
  )
}

/** The idempotency key of the send saved for recovery on this thread, if any. */
export function pendingSendKey(threadId: string) {
  theorem()
  return sendRecovery?.pendingKey(threadId)
}

/** The text of the send saved for recovery on this thread, once that write has happened. */
export function pendingSendText(threadId: string) {
  theorem()
  return sendRecovery?.pendingText(threadId)
}

export function pendingSendHasOwner(threadId: string) {
  theorem()
  return sendRecovery?.pendingOwner(threadId) !== undefined
}

export function pendingSendResponseStyle(threadId: string) {
  theorem()
  return sendRecovery?.pendingResponseStyle(threadId)
}

/** Keeps a refused send's text under its thread until that chat can take it. */
export function holdRefusedText(threadId: string, text: string, agent?: string) {
  theorem()
  sendRecovery?.holdRefused(threadId, text, agent)
}

export function takeRefusedText(threadId: string, agent?: string) {
  theorem()
  return sendRecovery?.takeRefused(threadId, agent)
}

/** Only public event descriptions reach the UI; raw diagnostics stay server-side. */
export function describeRunFailure(payload: Record<string, unknown>): string {
  // Switching models off stops a turn already running.
  if (payload.error_code === 'generative_models_disabled')
    return 'Generative models were switched off, so this reply stopped here. Turn them on in Settings.'
  const message =
    typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : 'The response was interrupted. Reload the conversation to check its saved history.'
  const reference = payload.correlation_id ?? payload.correlationId
  return typeof reference === 'string' && reference
    ? `${message} Reference: ${reference}`
    : message
}

/** The events a run's event stream ends on. */
export const TERMINAL_RUN_EVENTS: ReadonlySet<string> = new Set([
  'RUN.CLOSED',
  'RUN.FAILED',
  'RUN.CANCELLED',
])

let bootstrapPromise: Promise<Theorem.Bootstrap> | undefined
// Keep the latest outcome for overlapping identity checks even after a failed
// request has been evicted from the cache. A new caller can still retry.
let latestCheck: Promise<Theorem.Bootstrap> | undefined
let latestCsrfToken: string | undefined
let forgetsOnLeave = false
let bootstrapGeneration = 0
let authoritativeBootstrap: Theorem.Bootstrap | undefined

type SessionOwner = Pick<Theorem.Bootstrap, 'tenantId' | 'principalId'> & {
  /**
   * The same for one person across sign-ins, which `principalId` is not. An
   * engine may not send it, and the vendored SDK does not type it yet.
   */
  personKey?: string
}

function sessionOwner(session: Theorem.Bootstrap): SessionOwner | null {
  const { tenantId, principalId, personKey } =
    session as Theorem.Bootstrap & SessionOwner
  return tenantId && principalId ? { tenantId, principalId, personKey } : null
}

type SessionListener = (owner: SessionOwner | null, failure?: unknown) => void
const sessionOwnerListeners = new Set<SessionListener>()

export function subscribeSessionOwner(listener: SessionListener): () => void {
  sessionOwnerListeners.add(listener)
  if (authoritativeBootstrap) listener(sessionOwner(authoritativeBootstrap))
  return () => { sessionOwnerListeners.delete(listener) }
}

/**
 * Tells when the signed-in owner stops being who it was: another account, or
 * nobody. What one person had open is not the next one's.
 */
export function subscribeOwnerChange(listener: () => void): () => void {
  let known: string | undefined
  return subscribeSessionOwner((owner) => {
    const key = owner ? `${owner.tenantId}:${owner.principalId}` : undefined
    const changed = known !== undefined && key !== known
    known = key
    if (changed) listener()
  })
}

export function isCurrentBootstrap(session: Theorem.Bootstrap): boolean {
  return session === authoritativeBootstrap
}

function publishSessionOwner(owner: SessionOwner | null, failure?: unknown): void {
  for (const listener of sessionOwnerListeners) listener(owner, failure)
}

/** Returns the most recently fetched CSRF token without triggering a network call. */
export function cachedCsrfToken(): string | undefined {
  return latestCsrfToken
}

/** Clears the cached session bootstrap and CSRF token (on page leave or fake-server swap). */
export function resetSessionBootstrap(): void {
  bootstrapGeneration++
  authoritativeBootstrap = undefined
  bootstrapPromise = undefined
  latestCheck = undefined
  latestCsrfToken = undefined
}

/**
 * A page the browser leaves keeps no session. One it restores from the
 * back/forward cache may be signed in as someone else by then, and a send made
 * under the old session would be saved for recovery under the old account. The
 * cached CSRF token belongs to that session, so it goes too.
 */
function forgetSessionOnLeave() {
  if (forgetsOnLeave || typeof window === 'undefined') return
  forgetsOnLeave = true
  window.addEventListener('pagehide', resetSessionBootstrap)
}

// Session subscribers still receive null for every failure. Only reports
// retain their author while waiting for a new proof after a service outage.
let unverifiedGeneration: number | undefined
function restorePageSession(event: PageTransitionEvent) {
  // Let synchronous return handlers start their forced check first.
  if (event.persisted) queueMicrotask(() => void bootstrap().catch(() => {}))
}

async function requestSession(generation: number) {
  if (typeof window !== 'undefined') window.addEventListener('pageshow', restorePageSession)
  try {
    return await theorem().session.bootstrap({}, { timeoutInSeconds: 30, maxRetries: 0 })
  } catch (error) {
    if (generation === bootstrapGeneration && !hasStatus(error, 401, 403))
      unverifiedGeneration = generation
    throw error
  }
}

/** Session bootstrap carries the CSRF token. It lives in server memory, so refresh on 403. */
export function bootstrap(force = false): Promise<Theorem.Bootstrap> {
  if (leaving) return Promise.reject(accountChanged())
  forgetSessionOnLeave()
  if (force || !bootstrapPromise) {
    const generation = ++bootstrapGeneration
    authoritativeBootstrap = undefined
    bootstrapPromise = Promise.resolve()
      .then(() => requestSession(generation))
      .then((session) => {
        if (leaving) throw accountChanged()
        const verified = sessionOwner(session)
        // Even a superseded first response can be used by its caller.
        pageOwner ??= verified ?? undefined
        if (verified && pageOwner && !samePerson(pageOwner, verified)) {
          // A superseded response cannot decide which page to load.
          if (generation !== bootstrapGeneration)
            throw new Error('A newer session check replaced this one. Try again.')
          leaving = true
          reportOwner = null
          latestCsrfToken = undefined
          reloadPage()
          throw accountChanged()
        }
        if (generation === bootstrapGeneration) {
          if (verified) pageOwner = verified
          authoritativeBootstrap = session
          latestCsrfToken = session.csrfToken
          publishSessionOwner(sessionOwner(session))
        }
        return session
      })
      .catch((error: unknown) => {
        if (generation === bootstrapGeneration) {
          bootstrapPromise = undefined
          latestCsrfToken = undefined
          publishSessionOwner(null, error)
        }
        throw error
      })
    latestCheck = bootstrapPromise
  }
  return bootstrapPromise
}

/** Identity observers follow newer checks. Writes must use their own proof. */
export async function refreshSessionOwner(): Promise<Theorem.Bootstrap> {
  let check = bootstrap(true)
  for (;;) {
    try {
      const session = await check
      if (check === latestCheck) return session
    } catch (error) {
      if (leaving) throw accountChanged()
      if (check === latestCheck) throw error
    }
    if (!latestCheck) throw new Error('The session check expired. Try again.')
    check = latestCheck
  }
}

// A token refresh replaces the session proof without ending ownership of App
// reports. A sign-out ends that continuity even if the same person returns.
let reportOwner: SessionOwner | null = null
// A session proof expires on leave or sign-out. The last verified person
// stays with this document until navigation actually replaces it.
let pageOwner: SessionOwner | undefined
let leaving = false
let reloadPage = () => window.location.reload()

/** A test browser reuses this module across otherwise independent pages. */
export function startSessionPage(reload: () => void) {
  pageOwner = undefined
  reportOwner = null
  leaving = false
  reloadPage = reload
}

// As in Personal Context, malformed keys cannot establish continuity.
const personKey = /^sha256:[0-9a-f]{64}$/

function samePerson(previous: SessionOwner, next: SessionOwner) {
  if (previous.tenantId !== next.tenantId) return false
  return typeof previous.personKey === 'string' && personKey.test(previous.personKey) &&
    typeof next.personKey === 'string' && personKey.test(next.personKey)
    ? previous.personKey === next.personKey
    : previous.principalId === next.principalId
}

// A canceled navigation leaves this document permanently retired.
export function sessionPageChanged() {
  return leaving
}

function accountChanged() {
  const title = 'Another account is signed in. Reload this page to continue.'
  const error = new TheoremError({ statusCode: 401, body: { title } })
  // Some owners read Error.message directly. The SDK includes the raw body there.
  error.message = title
  return error
}

// A page restored from history must verify its session again, but a finding
// can still be used if the same person returns.
sessionOwnerListeners.add((owner) => {
  if (!owner && unverifiedGeneration === bootstrapGeneration) return
  // Keep the guard identity while updating the credential it describes.
  if (owner && reportOwner && samePerson(reportOwner, owner))
    Object.assign(reportOwner, owner)
  else reportOwner = owner && { ...owner }
})

export type MutationHeaders = {
  'X-CSRF-Token': string
  'Idempotency-Key': string
}

export class SessionOwnerChangedError extends Error {}

export class StaleRequestError extends Error {}

export type MutationGuard = {
  owner: Pick<Theorem.Bootstrap, 'tenantId' | 'principalId'>
  isCurrent: () => boolean
}

/** Capture the signed-in author synchronously, before any wait or retry. */
export function captureReportOwner(): MutationGuard | undefined {
  const owner = reportOwner
  if (!owner) return undefined
  return { owner, isCurrent: () => reportOwner === owner }
}

export class ReportVerificationError extends Error {
  constructor() {
    super('We could not verify your account. Your action was not sent. Try again.')
  }
}

/** Follow superseded proofs, including rejected ones, until dispatch is safe. */
async function verifiedReportSession(guard: MutationGuard, refresh: boolean, budget: { remaining: number }) {
  let request = bootstrap(refresh)
  for (;;) {
    const generation = bootstrapGeneration
    const session = await request.catch(() => undefined)
    if (!guard.isCurrent()) throw new SessionOwnerChangedError()
    if (--budget.remaining < 0) throw new ReportVerificationError()
    if (generation !== bootstrapGeneration && bootstrapPromise) {
      request = bootstrapPromise
      continue
    }
    if (!session || !isCurrentBootstrap(session)) throw new ReportVerificationError()
    const verified = sessionOwner(session)
    if (!verified || !samePerson(guard.owner, verified))
      throw new SessionOwnerChangedError()
    return session
  }
}

export async function mutateReport<T>(
  run: (headers: MutationHeaders) => Promise<T>,
  guard: MutationGuard,
  key: string = crypto.randomUUID(),
): Promise<T> {
  // Share the limit across supersessions, the dispatch gap and the 403 retry.
  const budget = { remaining: 8 }
  let refused: Theorem.Bootstrap | undefined
  for (;;) {
    if (!guard.isCurrent()) throw new SessionOwnerChangedError()
    const session = await verifiedReportSession(guard, !!refused && isCurrentBootstrap(refused), budget)
    // A refresh may start in the microtask between verification and dispatch.
    if (!isCurrentBootstrap(session)) continue
    if (!guard.isCurrent()) throw new SessionOwnerChangedError()
    try {
      const result = await run({ 'X-CSRF-Token': session.csrfToken, 'Idempotency-Key': key })
      if (!guard.isCurrent()) throw new SessionOwnerChangedError()
      return result
    } catch (error) {
      if (!guard.isCurrent()) throw new SessionOwnerChangedError()
      if (refused || !hasStatus(error, 403)) throw error
      refused = session
    }
  }
}

/**
 * Runs one mutation with fresh CSRF and a stable idempotency key, re-bootstrapping once on 403.
 * A caller that must make a repeat of the same submission idempotent (a dialog that can be
 * submitted again after a failure) passes the key it keeps for that submission.
 */
export async function mutate<T>(
  run: (headers: MutationHeaders) => Promise<T>,
  guard?: MutationGuard,
  verifiedSession?: Theorem.Bootstrap,
  idempotencyKey?: string,
  /** Which refusals are worth a fresh session and one more try. */
  refreshable: (error: unknown) => boolean = (error) => hasStatus(error, 403),
): Promise<T> {
  const key = idempotencyKey ?? crypto.randomUUID()
  const checkCurrent = () => {
    if (guard && !guard.isCurrent())
      throw new StaleRequestError('The canvas request is no longer current.')
  }
  const checkSession = (session: Theorem.Bootstrap) => {
    checkCurrent()
    if ((guard || verifiedSession) && !isCurrentBootstrap(session))
      throw new StaleRequestError('The canvas request is no longer current.')
  }
  const dispatch = async (session: Theorem.Bootstrap) => {
    checkSession(session)
    if (guard && (
      !guard.owner.tenantId || !guard.owner.principalId ||
      session.tenantId !== guard.owner.tenantId ||
      session.principalId !== guard.owner.principalId
    )) throw new SessionOwnerChangedError('The canvas account changed before the request could finish.')
    return run({ 'X-CSRF-Token': session.csrfToken, 'Idempotency-Key': key })
  }
  checkCurrent()
  const session = verifiedSession ?? await bootstrap()
  const result = await dispatch(session).catch((error: unknown) => {
    // Only a refusal from the dispatch itself can trigger a retry.
    if (!refreshable(error)) throw error
    checkSession(session)
    return bootstrap(true).then(dispatch)
  })
  checkCurrent()
  if (verifiedSession) {
    // A successful write used a valid proof at dispatch. An unrelated refresh
    // can replace that proof, but only continuity of the verified owner can
    // make the acknowledgment applicable to this view.
    const latest = await bootstrap()
    checkSession(latest)
    if (!guard || latest.tenantId !== guard.owner.tenantId ||
        latest.principalId !== guard.owner.principalId) {
      throw new StaleRequestError('The canvas request is no longer current.')
    }
  }
  return result
}

/** Revisioned thread mutation: read the current revision, retry once on a stale If-Match. */
export async function mutateThread<T>(
  threadId: string,
  run: (headers: MutationHeaders & { 'If-Match': string }) => Promise<T>,
): Promise<T> {
  const attempt = async () => {
    const { thread } = await theorem().chat.threads.get({ threadId })
    return mutate((headers) =>
      run({ ...headers, 'If-Match': String(thread.revision) }),
    )
  }
  try {
    return await attempt()
  } catch (error) {
    if (
      error instanceof Theorem.ConflictError ||
      error instanceof Theorem.PreconditionError
    )
      return attempt()
    throw error
  }
}

/** The project, read from every page of the list until it turns up. */
async function findProject(projectId: string) {
  let cursor: string | undefined
  do {
    const page = await theorem().chat.projects.list({ limit: 100, cursor })
    const project = page.items.find((item) => item.projectId === projectId)
    if (project) return project
    cursor = page.nextCursor
  } while (cursor)
  return undefined
}

/**
 * As mutateThread, for a project. Projects have no single read, so the
 * revision comes from the list.
 */
export async function mutateProject<T>(
  projectId: string,
  run: (headers: MutationHeaders & { 'If-Match': string }) => Promise<T>,
): Promise<T> {
  const attempt = async () => {
    const project = await findProject(projectId)
    if (!project) throw new Error('That section is no longer there')
    return mutate((headers) =>
      run({ ...headers, 'If-Match': String(project.revision) }),
    )
  }
  try {
    return await attempt()
  } catch (error) {
    if (
      error instanceof Theorem.ConflictError ||
      error instanceof Theorem.PreconditionError
    )
      return attempt()
    throw error
  }
}

/** A 401 ends this page’s session, including a verified change of account. */
export const isSignedOut = (error: unknown) =>
  error instanceof TheoremError && error.statusCode === 401

export function hasStatus(error: unknown, ...codes: number[]): boolean {
  return (
    error instanceof TheoremError &&
    error.statusCode !== undefined &&
    codes.includes(error.statusCode)
  )
}
// The details a request refused for want of room carries: a refused write, and
// a read the server has no room to load. A removal answers 429, or 500 on an
// older server. The match is on the detail alone, so it applies to any request
// that answers with one.
const STORAGE_LIMIT_DETAIL =
  /^(tenant memory quota exceeded:|cannot rehydrate .*: resident \d+ >= quota \d+$)/

/** Whether Theorem refused the request because it is at its storage limit. */
export function isStorageLimit(error: unknown): boolean {
  if (!(error instanceof TheoremError)) return false
  const detail = (error.body as { detail?: unknown } | null | undefined)?.detail
  return typeof detail === 'string' && STORAGE_LIMIT_DETAIL.test(detail.trim())
}

/** The server's own identifier for a failed request, to quote when reporting it. */
export function errorReference(error: unknown): string | undefined {
  if (!(error instanceof TheoremError)) return undefined
  const id = (error.body as { correlationId?: unknown } | null | undefined)
    ?.correlationId
  return typeof id === 'string' && id.trim() ? id.trim() : undefined
}

/** This public store error identifies capacity exhaustion, not commit status. */
function explainStorageCapacity(
  code: unknown,
  detail: string | undefined,
): string | undefined {
  if (
    (code === 'chat_store_unavailable' || code === 'store_unavailable') &&
    detail === 'store_not_ready'
  ) {
    return 'Theorem is starting up after a restart. Try again in a moment.'
  }
  if (
    code === 'chat_store_error' &&
    detail?.startsWith('tenant_memory_quota_exceeded:')
  ) {
    return 'The chat store reached its configured memory budget. The server operator must restore capacity before this request can succeed.'
  }
  if (
    code === 'chat_store_error' &&
    detail?.startsWith('chunk_store_journal_io:') &&
    detail.includes('No space left on device (os error 28)')
  ) {
    return 'The server ran out of storage while processing this request. Retry after server storage capacity is restored. Code: chat_store_error / chunk_store_journal_io.'
  }
  if (detail && STORAGE_LIMIT_DETAIL.test(detail)) {
    return "Theorem has reached its storage limit, so it refused this. Deleting notes may not help. Ask whoever runs your Theorem server to raise the limit, then try again. If you run it yourself, the limit is the memory allowed to each account: raise RUSTY_RED_TENANT_MEMORY_QUOTA_BYTES, or the account's own limit in the tenant config if it has one, which wins. Then restart the server."
  }
  return detail
}

export function describeError(
  error: unknown,
  service: 'chat' | 'document' | 'Files' = 'chat',
): string {
  if (error instanceof TheoremError) {
    const body =
      error.body && typeof error.body === 'object'
        ? (error.body as Record<string, unknown>)
        : undefined
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() ? value.trim() : undefined
    const detail = explainStorageCapacity(body?.code, text(body?.detail))
    let message =
      detail ?? text(body?.title) ?? text(body?.message) ?? text(body?.error)
    if (body?.code === 'incognito_session_active') {
      message = 'This conversation is still in Incognito, so your message was not sent.'
    } else if (body?.code === 'generative_models_disabled') {
      message =
        'Generative models are off, so your message was not sent. Turn them on in Settings.'
    } else if (body?.code === 'incognito_fork_conflict') {
      message =
        'Incognito and a comparison can’t be used together. End one of them and send again.'
    } else if (error instanceof RefusedSend) {
      // The title, as the detail talks in revision numbers.
      const reason = text(body?.title) ?? detail
      message = reason
        ? `Your message was not sent. ${reason}`
        : 'Your message was not sent.'
    } else if (body?.code === 'program_run_busy') {
      // The server's own words name a request header, which means nothing to a person.
      message =
        'Theorem is running as many programs as it can, so this one was not started. Run it again in a moment.'
    } else if (body?.code === 'chat_run_start_pending') {
      message = modelCannotStart(body)
        ? 'Your message was saved, but its model could not start. Fix the model or pick another, then send it again.'
        : 'Your message was saved, but its response could not start.'
      if (detail) message += ` ${detail}`
    }
    if (!message) {
      switch (error.statusCode) {
        case 401:
          message = 'Sign in to continue.'
          break
        case 403:
          message = 'You do not have permission to perform this action.'
          break
        case 413:
          message =
            service === 'document'
              ? 'The document is too large.'
              : service === 'Files'
                ? 'The file is too large.'
                : 'The message or attachment is too large.'
          break
        case 429:
          message = 'Too many requests. Try again shortly.'
          break
        case 502:
        case 503:
        case 504:
          message = `The ${service} service is unavailable. Try again shortly.`
          break
        default:
          message = error.statusCode
            ? 'The request could not be completed.'
            : `The ${service} service could not be reached. Check your connection.`
      }
    }
    const reference = errorReference(error)
    return reference ? `${message} Reference: ${reference}` : message
  }
  return error instanceof Error ? error.message : String(error)
}

export { Theorem }

/**
 * A backend message without the machine code it can lead with:
 * "agent_iteration_limit: worker reached its step limit" reads
 * "Worker reached its step limit".
 */
export function withoutCode(message: string): string {
  const plain = message.replace(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+:\s+/, '')
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}
