import { TheoremError } from '@theoremharness/sdk'
import { outgoingOrigin } from './message-origin'

const PREFIX = 'theorem.pending-send:'
const REFUSED_PREFIX = 'theorem.refused-send:'
const REFUSED_ORIGIN_PREFIX = 'theorem.refused-origin:'
/** The model a turn names cannot run, so replaying that turn fails the same way. */
const MODEL_SETUP_FAILURES = new Set([
  'chat_model_credential_missing',
  'chat_model_catalog_invalid',
  'chat_model_credential_undeclared',
  'chat_model_endpoint_undeclared',
  'chat_model_unconfigured',
  'chat_model_not_configured',
  'chat_model_unknown',
])
/**
 * Answers that say a call's effect may have happened and its owner has not said
 * whether it did. Such a send is neither refused nor done: only the owner's
 * reconciliation, asked under the original key, can settle it, and a replacement
 * under a new key would apply the effect a second time.
 *
 * `run_owner_mismatch` is the same kind of answer. A send's run is accepted once
 * and has one recorded owner; this answer means the adapter that took the replay
 * is not that owner. It says nothing against the send, and the recorded owner has
 * not yet answered for it. Treating it as a refusal would drop a send whose run
 * exists and hand its text back for a new key, which starts a competing owner.
 * The send stays saved under its original key and body until the recorded owner
 * answers with the accepted run.
 */
const OUTCOME_UNRESOLVED = new Set([
  'invocation_effect_unknown',
  'invocation_outcome_unknown',
  'invocation_owner_changed',
  'gateway_invocation_outcome_unknown',
  'run_owner_mismatch',
])
/**
 * Answered before Theorem looks at the send, or a request to try later: these
 * say nothing about the send itself.
 */
const NO_VERDICT = new Set([401, 403, 408, 425, 429])
export type SendOwner = { tenantId: string; principalId: string }

/** A refused App or card send retained in session storage for its account and thread. */
export interface StoredRefusedOriginSend extends RefusedOriginItem {
  readonly owner?: SendOwner
  readonly waiting?: ReadonlyArray<RefusedOriginItem>
}
export const REFUSED_LIMIT = 8
const REFUSED_BYTES = 1024 * 1024

interface RefusedOriginItem {
  readonly checkHistory?: boolean
  readonly retryBody?: string
  readonly retryRevision?: string
  readonly retryKey?: string
  readonly text: string
  readonly reason: string
  readonly origin: unknown
  readonly agent?: string
  readonly contextReferences?: ReadonlyArray<unknown>
}
// Only a retry still in preparation is known never to have reached the server.
export class DismissedRetry extends Error {}

// Reuse the exact request or leave it for the person to copy and dismiss.
// A confirmed App or card message never authorizes elevated access on retry.
export function canReplaySend(body: string | undefined, origin?: unknown) {
  if (!body) return false
  try {
    const request: unknown = JSON.parse(body)
    if (!isRecord(request)) return false
    if (!outgoingOrigin(origin) && !outgoingOrigin(request.origin)) return true
    if (request.regime === 'acp') return true
    return (
      (request.permissionMode === 'ask' || request.permissionMode === 'auto') &&
      (request.webMode === 'off' || request.webMode === 'auto') &&
      request.webResearch !== true
    )
  } catch {
    return false
  }
}

type PendingSend = {
  retryPhase?: 'preparing' | 'submitted'
  dismissed?: true
  body: string
  key: string
  revision: string
  text?: string
  originalBody?: string
  owner?: SendOwner
}
type Answer = Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
type TurnPayload = {
  role?: unknown
  clientSurface?: Record<string, unknown>
  clientOperations?: Array<{ name: string }>
}

const LEGACY_OPERATION_LIMIT = 16
// These names identify Theo's optional group on the client-operation wire.
const FACE_OPERATIONS = new Set(['face.read', 'face.perform', 'face.define'])

function withoutFaceOperations(operations: TurnPayload['clientOperations']) {
  if (!Array.isArray(operations) || operations.length <= LEGACY_OPERATION_LIMIT)
    return undefined
  const names = new Set(operations.map((operation) => operation.name))
  if ([...FACE_OPERATIONS].some((name) => !names.has(name))) return undefined
  const remaining = operations.filter(
    (operation) => !FACE_OPERATIONS.has(operation.name),
  )
  if (
    remaining.length <= LEGACY_OPERATION_LIMIT &&
    operations.length - remaining.length === FACE_OPERATIONS.size
  )
    return remaining
  return undefined
}

/** Explicit record when a legacy fallback drops advertised artifact capabilities (TR-09 / D-05). */
export interface CapabilityDegradationRecord {
  readonly threadId: string
  readonly idempotencyKey: string
  readonly reason: string
  readonly droppedCapabilities: ReadonlyArray<string>
  readonly droppedOperations: ReadonlyArray<string>
  readonly at: string
}

const degradations: Array<CapabilityDegradationRecord> = []

function recordCapabilityDegradation(entry: CapabilityDegradationRecord): void {
  degradations.push(entry)
  const g = globalThis as unknown as {
    __theoremCapabilityDegradations?: Array<CapabilityDegradationRecord>
  }
  if (!Array.isArray(g.__theoremCapabilityDegradations)) {
    g.__theoremCapabilityDegradations = []
  }
  g.__theoremCapabilityDegradations.push(entry)
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(
      `[theorem] Capability degradation recorded on thread ${entry.threadId}: ${entry.reason}`,
      entry,
    )
  }
}

export function readCapabilityDegradations(): ReadonlyArray<CapabilityDegradationRecord> {
  return [...degradations]
}

export function clearCapabilityDegradations(): void {
  degradations.length = 0
  const g = globalThis as unknown as {
    __theoremCapabilityDegradations?: Array<CapabilityDegradationRecord>
  }
  if (Array.isArray(g.__theoremCapabilityDegradations)) {
    g.__theoremCapabilityDegradations.length = 0
  }
}

interface LegacyRetryPlan {
  readonly body: string
  readonly reason: string
  readonly droppedCapabilities: ReadonlyArray<string>
  readonly droppedOperations: ReadonlyArray<string>
}

function legacyTurnBody(
  payload: TurnPayload,
  answer: Answer | undefined,
): LegacyRetryPlan | undefined {
  const surface = payload.clientSurface
  if (
    surface &&
    Array.isArray(surface.capabilities) &&
    answer?.code === 'invalid_chat_request' &&
    answer.detail === 'unknown field `capabilities`, expected `revision`'
  ) {
    // Servers before the artifact capability registry accept only the surface
    // revision and cap operation declarations at sixteen.
    const { capabilities: dropped, ...clientSurface } = surface
    const clientOperations = withoutFaceOperations(payload.clientOperations)
    const droppedOps = clientOperations
      ? (payload.clientOperations ?? [])
          .filter((op) => !clientOperations.includes(op))
          .map((op) => op.name)
      : []
    return {
      body: JSON.stringify({
        ...payload,
        clientSurface,
        ...(clientOperations ? { clientOperations } : {}),
      }),
      reason: answer.detail,
      droppedCapabilities: dropped.filter((item): item is string => typeof item === 'string'),
      droppedOperations: droppedOps,
    }
  }
  if (
    answer?.code === 'client_operations_invalid' &&
    answer.detail ===
      `at most ${LEGACY_OPERATION_LIMIT} client operations may be declared`
  ) {
    const clientOperations = withoutFaceOperations(payload.clientOperations)
    if (clientOperations) {
      const droppedOps = (payload.clientOperations ?? [])
        .filter((op) => !clientOperations.includes(op))
        .map((op) => op.name)
      return {
        body: JSON.stringify({ ...payload, clientOperations }),
        reason: answer.detail,
        droppedCapabilities: [],
        droppedOperations: droppedOps,
      }
    }
  }
  return undefined
}

const turnAnswer = async (response: Response): Promise<Answer | undefined> => {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined)
  return isRecord(body) ? body : undefined
}

/** Theorem refused a saved send for good, so its message never went in. */
export class RefusedSend extends TheoremError {
  constructor(
    readonly text: string,
    statusCode: number,
    body: unknown,
    readonly agent?: string,
    readonly origin?: unknown,
    readonly contextReferences?: ReadonlyArray<unknown>,
    readonly owner?: SendOwner,
    readonly retryBody?: string,
  ) {
    super({ statusCode, body })
  }
}

/**
 * A turn that went in but whose run did not start, for a reason replaying cannot
 * change. Theorem words the run's failure as `cause: detail`.
 */
export function modelCannotStart(
  problem: { code?: unknown; detail?: unknown } | undefined,
) {
  return (
    problem?.code === 'chat_run_start_pending' &&
    typeof problem.detail === 'string' &&
    MODEL_SETUP_FAILURES.has(problem.detail.split(':', 1)[0] ?? '')
  )
}

/**
 * Whether the answer leaves the send's effect unresolved. Theorem words a run's
 * failure as `cause: detail`, so the cause may arrive as the detail's prefix.
 */
function outcomeUnresolved(answer: Answer | undefined) {
  const code = typeof answer?.code === 'string' ? answer.code : undefined
  const prefix =
    typeof answer?.detail === 'string'
      ? answer.detail.split(':', 1)[0]
      : undefined
  return [code, prefix].some(
    (name) => name !== undefined && OUTCOME_UNRESOLVED.has(name),
  )
}

/** A model problem that would recur if this turn were replayed unchanged. */
export function isModelSetupFailure(problem: { code?: unknown; detail?: unknown } | undefined) {
  return (typeof problem?.code === 'string' && MODEL_SETUP_FAILURES.has(problem.code)) ||
    modelCannotStart(problem)
}

/**
 * Whether Theorem's answer settles a send, so it is not replayed. Unknown outcomes
 * stay replayable, under the key they were first sent with. A first send's refusal
 * cannot have gone in; a replay's can only be taken from Theorem itself, as a
 * proxy's 404 knows nothing of the send.
 */
function settles(
  response: Response,
  answer: Answer | undefined,
  replay: boolean,
) {
  if (response.ok)
    return isRecord(answer?.run) && typeof answer.run.runId === 'string'
  if (outcomeUnresolved(answer)) return false
  if (isModelSetupFailure(answer)) return true
  if (response.status < 400 || response.status >= 500) return false
  if (answer?.code === 'chat_run_start_pending') return false
  return (
    !replay ||
    (typeof answer?.code === 'string' &&
      answer.code.length > 0 &&
      !NO_VERDICT.has(response.status))
  )
}

/** Use the SDK's supported fetch hook to retain its exact send identity.
 * Session storage survives reloads without persisting credentials or CSRF.
 */
export function createSendRecovery(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> &
    Partial<Pick<Storage, 'length' | 'key'>>,
  transport: typeof fetch,
) {
  const slot = (threadId: string) => `${PREFIX}${threadId}`
  const refusedSlot = (threadId: string, agent?: string) => agent
    ? `${REFUSED_PREFIX}recipient:${JSON.stringify([threadId, agent])}`
    : `${REFUSED_PREFIX}${threadId}`
  const refusedOriginSlot = (threadId: string) =>
    `${REFUSED_ORIGIN_PREFIX}${threadId}`
  const parseItem = (parsed: unknown): RefusedOriginItem | undefined => {
    if (
      !isRecord(parsed) ||
      typeof parsed.text !== 'string' ||
      typeof parsed.reason !== 'string'
    )
      return undefined
    return {
      ...(parsed.checkHistory === true ? { checkHistory: true } : {}),
      ...(typeof parsed.retryBody === 'string'
        ? { retryBody: parsed.retryBody }
        : {}),
      ...(typeof parsed.retryRevision === 'string'
        ? { retryRevision: parsed.retryRevision }
        : {}),
      ...(typeof parsed.retryKey === 'string'
        ? { retryKey: parsed.retryKey }
        : {}),
      text: parsed.text,
      reason: parsed.reason,
      origin: parsed.origin,
      ...(typeof parsed.agent === 'string' ? { agent: parsed.agent } : {}),
      ...(Array.isArray(parsed.contextReferences)
        ? { contextReferences: parsed.contextReferences }
        : {}),
    }
  }
  const parseRefusedOrigin = (
    raw: string,
  ): (StoredRefusedOriginSend & { owner: SendOwner }) | undefined => {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (!isRecord(parsed)) return undefined
      const first = parseItem(parsed)
      if (!first) return undefined
      const waiting = Array.isArray(parsed.waiting)
        ? parsed.waiting.map(parseItem).filter((item) => item !== undefined)
        : []
      const storedOwner =
        isRecord(parsed.owner) &&
        typeof parsed.owner.tenantId === 'string' &&
        parsed.owner.tenantId.length > 0 &&
        typeof parsed.owner.principalId === 'string' &&
        parsed.owner.principalId.length > 0
          ? {
              tenantId: parsed.owner.tenantId,
              principalId: parsed.owner.principalId,
            }
          : undefined
      if (!storedOwner) return undefined
      return {
        ...first,
        ...(waiting.length ? { waiting } : {}),
        owner: storedOwner,
      }
    } catch {
      return undefined
    }
  }
  const read = (threadId: string): PendingSend | undefined => {
    const value = storage.getItem(slot(threadId))
    return value ? (JSON.parse(value) as PendingSend) : undefined
  }
  // Map a live CSRF token to the principal that obtained it. Only the owner,
  // never the token, travels with a pending send in session storage.
  const owners = new Map<string, SendOwner>()
  const rememberOwner = async (response: Response) => {
    if (!response.ok) return
    const session = await response.clone().json().catch(() => undefined)
    if (typeof session?.csrfToken !== 'string' || !session.csrfToken) return
    // The latest answer for a token says who holds it. One that names no
    // account leaves the token with no known owner, not with the last one's.
    owners.delete(session.csrfToken)
    if (typeof session.tenantId !== 'string' || !session.tenantId ||
        typeof session.principalId !== 'string' || !session.principalId) return
    owners.set(session.csrfToken, { tenantId: session.tenantId, principalId: session.principalId })
    const oldest = owners.keys().next().value
    if (owners.size > 32 && oldest !== undefined) owners.delete(oldest)
  }
  const trackedFetch = async (input: RequestInfo | URL, init?: RequestInit, replay = false) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (request.method === 'GET' && path === '/api/chat/v1/bootstrap') {
      const response = await transport(request)
      await rememberOwner(response)
      return response
    }
    // The adapter decides between edit and regenerate after reading history.
    // Regenerate uses the stored message's attribution, so send only turn options.
    if (
      request.method === 'POST' &&
      /^\/api\/chat\/v1\/messages\/[^/]+\/retry$/.test(path)
    ) {
      const payload = (await request.clone().json()) as Record<string, unknown>
      if ('origin' in payload) {
        delete payload.origin
        return transport(
          new Request(request, { body: JSON.stringify(payload) }),
        )
      }
      return transport(request)
    }
    const match = /^\/api\/chat\/v1\/threads\/([^/]+)\/messages$/.exec(path)
    if (request.method !== 'POST' || !match?.[1]) return transport(request)
    const body = await request.clone().text()
    const payload = JSON.parse(body) as TurnPayload
    if ('role' in payload) return transport(request)
    // A send with no key has no identity to replay under, and a replay would be a
    // new invocation: leave it unsaved rather than let recovery invent one.
    const key = request.headers.get('Idempotency-Key')
    if (!key) return transport(request)
    const threadId = decodeURIComponent(match[1])
    const owner = owners.get(request.headers.get('X-CSRF-Token') ?? '')
    const pending = {
      body,
      key,
      revision: request.headers.get('If-Match') ?? '',
      owner,
    }
    const existing = read(threadId)
    // Dismiss may have removed the journal while the request body was read.
    if (replay && !existing)
      throw new DismissedRetry('This saved send was dismissed.')
    if (existing?.owner && (
      owner?.tenantId !== existing.owner.tenantId || owner.principalId !== existing.owner.principalId
    )) {
      throw new Error('The signed-in account for this saved send has changed.')
    }
    if (existing && (
      existing.key !== pending.key ||
      existing.revision !== pending.revision ||
      (existing.body !== body && existing.originalBody !== body)
    )) {
      throw new Error(
        'A previous message is awaiting recovery. Reload this conversation to resume it.',
      )
    }
    if (existing && !canReplaySend(existing.body))
      throw new Error('This saved message cannot be sent again from here.')
    // Persist before transport. A lost answer still needs the exact key,
    // even when the person has since dismissed the refusal card.
    if (existing?.retryPhase === 'preparing') existing.retryPhase = 'submitted'
    storage.setItem(slot(threadId), JSON.stringify(existing ?? pending))
    // The SDK can retry its original request after the compatibility rewrite.
    // Keep the already-selected wire body paired with this idempotency key.
    let response = await transport(
      existing && existing.body !== body ? new Request(request, { body: existing.body }) : request,
    )
    let answer = await turnAnswer(response)
    const retryPlan =
      !existing && response.status === 422
        ? legacyTurnBody(payload, answer)
        : undefined
    if (retryPlan) {
      // Explicit degradation record (D-05 / TR-09): a fallback that drops
      // artifact capabilities must be observable and excluded from framework passes.
      recordCapabilityDegradation({
        threadId,
        idempotencyKey: pending.key,
        reason: retryPlan.reason,
        droppedCapabilities: retryPlan.droppedCapabilities,
        droppedOperations: retryPlan.droppedOperations,
        at: new Date().toISOString(),
      })
      // These old-contract refusals come from validation before the turn commits.
      // Persist the exact retry body before it can be accepted under this key.
      storage.setItem(
        slot(threadId),
        JSON.stringify({
          ...pending,
          body: retryPlan.body,
          originalBody: body,
          degraded: true,
        }),
      )
      response = await transport(new Request(request, { body: retryPlan.body }))
      answer = await turnAnswer(response)
    }
    if (settles(response, answer, existing !== undefined) && read(threadId)?.key === key)
      storage.removeItem(slot(threadId))
    return response
  }
  return {
    fetch: Object.assign(trackedFetch, { preconnect: transport.preconnect }),
    async resume(
      threadId: string,
      origin: string,
      csrfToken: string,
      text?: string,
      abortSignal?: AbortSignal,
    ) {
      const pending = read(threadId)
      if (!pending) return undefined
      if (!canReplaySend(pending.body))
        throw new Error('This saved message cannot be sent again from here.')
      if (text !== undefined && JSON.parse(pending.body).text !== text) {
        throw new Error(
          'Your previous message is awaiting recovery. Reload this conversation to resume it before sending another message.',
        )
      }
      const response = await trackedFetch(
        `${origin}/api/chat/v1/threads/${encodeURIComponent(threadId)}/messages`,
        {
          method: 'POST',
          signal: AbortSignal.any([
            AbortSignal.timeout(30_000),
            ...(abortSignal ? [abortSignal] : []),
          ]),
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken,
            'Idempotency-Key': pending.key,
            'If-Match': pending.revision,
          },
          body: pending.body,
        },
        true,
      )
      const body = await response.json().catch(() => undefined)
      if (!response.ok) {
        if (!read(threadId) && body?.code !== 'chat_run_start_pending') {
          const {
            text: refused,
            agent,
            origin: refusedOrigin,
            contextReferences,
          } = JSON.parse(pending.body) as {
            text: string
            agent?: string
            origin?: unknown
            contextReferences?: ReadonlyArray<unknown>
          }
          throw new RefusedSend(
            refused,
            response.status,
            body,
            agent,
            refusedOrigin,
            Array.isArray(contextReferences) ? contextReferences : undefined,
            pending.owner,
            pending.body,
          )
        }
        throw new TheoremError({ statusCode: response.status, body })
      }
      if (typeof body?.run?.runId !== 'string') {
        throw new Error(
          'The response did not include a run. Reload the conversation to check its status.',
        )
      }
      return body.run.runId as string
    },
    has(threadId: string) {
      return read(threadId) !== undefined
    },
    /** The idempotency key of the send saved for this thread. */
    pendingKey(threadId: string) {
      return read(threadId)?.key
    },
    pendingDismissed(threadId: string, key: string) {
      const pending = read(threadId)
      return pending?.key === key && pending.dismissed === true
    },
    dismissPending(threadId: string, key: string, owner: SendOwner) {
      const pending = read(threadId)
      if (
        pending?.key !== key ||
        pending.owner?.tenantId !== owner.tenantId ||
        pending.owner.principalId !== owner.principalId
      )
        return false
      // Only an unsent retry can be cancelled. Otherwise retain the exact
      // request for recovery and remember that its card was dismissed.
      if (!canReplaySend(pending.body)) return false
      if (pending.retryPhase !== 'preparing') {
        storage.setItem(
          slot(threadId),
          JSON.stringify({ ...pending, dismissed: true }),
        )
        return false
      }
      storage.removeItem(slot(threadId))
      return true
    },
    discardBlocked(threadId: string, key: string, owner: SendOwner) {
      const pending = read(threadId)
      if (
        pending?.key !== key ||
        pending.owner?.tenantId !== owner.tenantId ||
        pending.owner.principalId !== owner.principalId ||
        canReplaySend(pending.body)
      )
        return false
      storage.removeItem(slot(threadId))
      return true
    },
    pendingOwner(threadId: string) {
      return read(threadId)?.owner
    },
    pendingBody(threadId: string) {
      return read(threadId)?.body
    },
    pendingResponseStyle(threadId: string) {
      const pending = read(threadId)
      if (!pending) return
      if (!pending.body) return
      const { responseStyle } = JSON.parse(pending.body) as {
        responseStyle?: unknown
      }
      return typeof responseStyle === 'string' ? responseStyle : undefined
    },
    /** The text of the send saved for this thread, once that write has happened. */
    pendingText(threadId: string) {
      const pending = read(threadId)
      if (!pending) return
      if (!pending.body)
        return typeof pending.text === 'string' ? pending.text : undefined
      try {
        const text = (JSON.parse(pending.body) as { text?: unknown }).text
        return typeof text === 'string' ? text : undefined
      } catch {
        return
      }
    },
    /** Keeps a refused send's text, which only this holds, for its chat's composer. */
    holdRefused(threadId: string, text: string, agent?: string) {
      const held = storage.getItem(refusedSlot(threadId, agent))
      storage.setItem(
        refusedSlot(threadId, agent),
        held ? `${held}\n\n${text}` : text,
      )
    },
    takeRefused(threadId: string, agent?: string) {
      const text = storage.getItem(refusedSlot(threadId, agent))
      if (text !== null) storage.removeItem(refusedSlot(threadId, agent))
      return text ?? undefined
    },
    pendingOrigin(threadId: string) {
      const pending = read(threadId)
      return (
        pending?.body &&
        (JSON.parse(pending.body) as { origin?: unknown }).origin
      )
    },
    // Use the existing journal and replay path, including its owner checks.
    stageRetry(threadId: string, pending: PendingSend) {
      if (read(threadId)) throw new Error('Finish the saved send first.')
      storage.setItem(
        slot(threadId),
        JSON.stringify({ ...pending, retryPhase: 'preparing' }),
      )
    },
    /** Keeps a refused originated send in session storage for its thread and account. */
    holdRefusedOrigin(threadId: string, record: StoredRefusedOriginSend) {
      if (!record.owner?.tenantId || !record.owner.principalId) return false
      const raw = JSON.stringify(record)
      if (
        (record.waiting?.length ?? 0) >= REFUSED_LIMIT ||
        new TextEncoder().encode(raw).length > REFUSED_BYTES
      )
        return false
      try {
        storage.setItem(refusedOriginSlot(threadId), raw)
        return true
      } catch {
        return false
      }
    },
    /** Reads a refused originated send only when the signed-in account matches its owner. */
    readRefusedOrigin(
      threadId: string,
      owner?: SendOwner | null,
    ): StoredRefusedOriginSend | undefined {
      const slotKey = refusedOriginSlot(threadId)
      let raw: string | null
      try {
        raw = storage.getItem(slotKey)
      } catch {
        return undefined
      }
      if (raw === null) return undefined
      const parsed = parseRefusedOrigin(raw)
      if (!parsed) {
        try {
          storage.removeItem(slotKey)
        } catch {
          // Ignore restricted storage failures.
        }
        return undefined
      }
      if (
        !owner ||
        owner.tenantId !== parsed.owner.tenantId ||
        owner.principalId !== parsed.owner.principalId
      ) {
        return undefined
      }
      return parsed
    },
    clearRefusedOrigin(threadId: string) {
      try {
        storage.removeItem(refusedOriginSlot(threadId))
      } catch {
        // Ignore restricted storage failures.
      }
    },
    /** Removes stored refused originated sends that do not belong to `owner`, or all when `null`. */
    sweepRefusedOrigins(owner: SendOwner | null) {
      try {
        if (
          typeof storage.length !== 'number' ||
          typeof storage.key !== 'function'
        ) {
          return
        }
        const keys: string[] = []
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i)
          if (key?.startsWith(REFUSED_ORIGIN_PREFIX)) keys.push(key)
        }
        for (const key of keys) {
          if (!owner) {
            storage.removeItem(key)
            continue
          }
          const raw = storage.getItem(key)
          const parsed = raw !== null ? parseRefusedOrigin(raw) : undefined
          if (
            !parsed ||
            parsed.owner.tenantId !== owner.tenantId ||
            parsed.owner.principalId !== owner.principalId
          ) {
            storage.removeItem(key)
          }
        }
      } catch {
        // Storage access errors must never break session lifecycle.
      }
    },
  }
}
