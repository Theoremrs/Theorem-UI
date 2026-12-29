// SOURCING: @assistant-ui/react (useRemoteThreadListRuntime + useLocalRuntime) with @theoremharness/sdk/assistant-ui (createTheoremChatAdapter, toAssistantMessages); each thread runtime also reports to Kit (lib/kit) and reads replies aloud through lib/speech (on request, or as they stream in when narration is on)
//
// Theorem owns durable history, execution and approvals. assistant-ui owns the
// view state. The thread list maps onto Theorem threads in the active project;
// per-thread history is the selected branch from threads.get; turns run through
// the SDK adapter. The hand-written pieces are live-run resume and mid-turn
// reconnect: an event stream that ends before a terminal event is a disconnect
// the contract resumes from the last durable sequence, not a completion (it
// reuses the SDK's part mapping via toAssistantMessages).
import {
  AssistantRuntimeProvider,
  ExportedMessageRepository,
  useAui,
  useAuiState,
  useLocalRuntime,
  useRemoteThreadListRuntime,
} from '@assistant-ui/react'
import type {
  ChatModelAdapter,
  ChatModelRunOptions,
  ChatModelRunResult,
  RemoteThreadListAdapter,
  ThreadAssistantMessagePart,
  ThreadHistoryAdapter,
} from '@assistant-ui/react'
import {
  createTheoremChatAdapter,
  toAssistantMessages,
} from '@theoremharness/sdk/assistant-ui'
import type { TheoremChatAdapterOptions } from '@theoremharness/sdk/assistant-ui'
import { TheoremError } from '@theoremharness/sdk'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { QueryClientContext } from '@tanstack/react-query'
import { createAssistantStream } from 'assistant-stream'
import { useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'
import { refreshConversation } from './conversation-refresh'
import type { RefreshCursor } from './conversation-refresh'
import type { ReactNode } from 'react'
import { toastManager } from '@/components/coss/toast'
import { useComposerReferences } from '@/components/chat/composer-references'
import { codingTurnOptions, planningTurnOptions, useCodeMode, usePlanning } from '@/components/chat/composer-tools'
import { acpTurnOptions, chosenRuntime, useChosenRuntime } from './agent-runtime'
import { skillTurnOptions } from './skill-selection'
import { connectionTurnOptions } from './tool-selection'
import { DRAFT_PLAN } from './plans'
import {
  consumePendingStyle,
  conversationStyleSettled,
  holdPendingStyle,
  styleTurnOptions,
} from './response-styles'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { useShell } from '@/components/shell/shell-state'
import {
  prepareSpacesCanvasContextReference,
  useSpacesAssistantScope,
} from '@/lib/canvas/assistant-scope'
import { documentThreadIds } from '@/lib/documents/ask-store'
import { settleKitExpression, useKitClock, useKitSource } from '@/lib/kit/store'
import {
  clearRefusedOriginSend,
  currentSessionOwner,
  retireRefusedOrigin,
  stageRefusedRetry,
  pendingOrigin,
  pendingDismissed,
  dismissPendingRetry,
  confirmCurrentSession,
  describeError,
  describeRunFailure,
  holdRefusedOriginSend,
  saveHiddenRefusal,
  holdRefusedText,
  matchesCurrentSession,
  hasStatus,
  mutate,
  mutateThread,
  pendingSendKey,
  pendingSendBody,
  discardBlockedSend,
  pendingSendHasOwner,
  pendingSendOwner,
  pendingSendResponseStyle,
  readRefusedOriginSend,
  recoverPendingSend,
  subscribeRefusedOriginCleared,
  subscribeSessionOwner,
  takeRefusedText,
  TERMINAL_RUN_EVENTS,
  theorem,
} from './client'
import type { Theorem } from './client'
import {
  ORIGIN_METADATA,
  outgoingOrigin,
  readDisplayOrigin,
} from './message-origin'
import type { DisplayOrigin, MessageOrigin } from './message-origin'
import { chatAttachments, turnUploads } from './chat-attachments'
import {
  canReplaySend,
  DismissedRetry,
  isModelSetupFailure,
  RefusedSend,
  REFUSED_LIMIT,
} from './send-recovery'
import type { StoredRefusedOriginSend } from './send-recovery'
import { generationTurnOptions, requestedEffort, useGenerationOverrides } from './generation'
import { saveThreadGeneration, takeThreadGeneration } from './thread-generation'
import {
  accessTurnOptions,
  saveThreadAccess,
  takeThreadAccess,
  useAccessOverrides,
} from './access'
import { modelTurnOptions } from './models'
import { bindRunInput } from './run-input-runtime'

import { toHistoryMessages } from './message-history'
import { isUntitledTitle, recoveredTitle, rememberTitle, threadTitle } from './thread-title'

import { Figures } from '@/components/face/figures'
import { useKitRequests } from '@/lib/kit/operations'
import { usePresentRequests } from '@/lib/generative/operations'
import { useAppRequests } from '@/lib/blocks/app-operations'
import { usePythonRequests } from '@/lib/python/operations'
import { useFaceRequests } from '@/lib/face/operations'
import { useWorkbenchRequests } from '@/lib/workbench/agent/operations'
import { useSessionNoticeDelivery } from '@/lib/workbench/agent/deliver'
import { speechAdapter } from '@/lib/speech/adapter'
import { dictationAdapter } from '@/lib/speech/dictation'
import { useNarrateReplies } from '@/lib/speech/narrate'
import { clientSurfaceTurnOptions } from './client-surface'
import { agentTurnOptions, chosenAgentId, recipientDraftKey, useChosenAgent } from './organization-agents'

type RemoteThreadMetadata = Awaited<
  ReturnType<RemoteThreadListAdapter['fetch']>
>

function toMetadata(
  thread: Theorem.Thread,
  title = thread.title,
): RemoteThreadMetadata {
  return {
    status: thread.status === 'archived' ? 'archived' : 'regular',
    remoteId: thread.threadId,
    title: title || undefined,
    lastMessageAt:
      thread.lastMessageAtMs !== undefined
        ? new Date(thread.lastMessageAtMs)
        : undefined,
    // The sidebar nests a forked or continued thread under its source.
    custom: thread.origin ? { origin: thread.origin } : undefined,
  }
}

/** Title writes belong before the SDK reads the revision for its send. */
async function titleUntitledThread(
  threadId: string,
  messages: ChatModelRunOptions['messages'],
  abortSignal: AbortSignal,
) {
  const client = theorem()
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = await client.chat.threads.get({ threadId }, admissionReadOptions(abortSignal))
    const title = threadTitle(snapshot, messages)
    if (!isUntitledTitle(snapshot.thread.title) || isUntitledTitle(title))
      return
    try {
      await mutate((headers) =>
        client.chat.threads.update({
          threadId,
          title,
          ...headers,
          'If-Match': String(snapshot.thread.revision),
        }, admissionReadOptions(abortSignal)),
      )
      return
    } catch (error) {
      // Re-read both title and revision: a concurrent custom rename wins.
      if (!hasStatus(error, 409, 412)) throw error
    }
  }
}

/** Per-turn run settings, such as the agent terminal's coding execution mode. */
export type TurnOptions = TheoremChatAdapterOptions['turnOptions']
/**
 * One SDK adapter per durable thread; it remembers local-to-durable message
 * ids. A thread keeps the turn options it was first run with.
 */
const chatAdapters = new Map<string, ChatModelAdapter>()
const runFailures = new Map<string, string>()

/**
 * The run each thread has going, by thread id, from its stream's first event
 * until its terminal one: what mid-run input is sent to. A message's run id
 * arrives only with its first part, which may be a model step away.
 */
export const useLiveRuns = create<Partial<Record<string, string>>>(() => ({}))

function noteLiveRun(threadId: string, runId: string | undefined) {
  if (useLiveRuns.getState()[threadId] === runId) return
  useLiveRuns.setState({ [threadId]: runId })
}
function chatAdapterFor(
  threadId: string,
): ChatModelAdapter {
  let adapter = chatAdapters.get(threadId)
  if (!adapter) {
    adapter = createTheoremChatAdapter({
      client: theorem(),
      threadId,
      emitAdmission: true,
      retryAdmission: recoverAdmission,
      retryAmbiguousWrites: false,
      onEvent(event) {
        if (event.sourceEventType === 'RUN.FAILED') {
          runFailures.set(threadId, describeRunFailure(event.payload))
        }
        noteLiveRun(
          threadId,
          TERMINAL_RUN_EVENTS.has(event.sourceEventType)
            ? undefined
            : event.runId,
        )
      },
    })
    chatAdapters.set(threadId, adapter)
  }
  return adapter
}

/**
 * An edit or regenerate in assistant-ui carries a local id for the user turn.
 * Map it onto the durable message at the same position of the selected branch
 * so the SDK issues edit/retry against Theorem instead of appending a new turn.
 */
async function alignWithDurableBranch(
  threadId: string,
  messages: ChatModelRunOptions['messages'],
  abortSignal: AbortSignal,
): Promise<{
  messages: ChatModelRunOptions['messages']
  uploadIds: string[]
  projectId?: string
}> {
  const user = messages.at(-1)
  if (!user || user.role !== 'user') return { messages, uploadIds: [] }
  const { messages: durable, thread } = await theorem().chat.threads.get(
    { threadId },
    admissionReadOptions(abortSignal),
  )
  const slot = durable[messages.length - 1]
  const id = durable.some((message) => message.messageId === user.id)
    ? user.id
    : slot?.role === 'user'
      ? slot.messageId
      : user.id
  // The SDK's adapter takes text turns; what they carry goes as upload ids.
  const content = user.content.filter((part) => part.type === 'text')
  // A quote carried in from a reply rides the message's metadata; the text
  // turn must still carry the passage, or the question loses its subject.
  // Older saved turns and test fixtures may carry no metadata at all.
  const custom = (user as { metadata?: { custom?: unknown } }).metadata?.custom
  const quoteText = (custom as { quote?: { text?: string } } | undefined)?.quote
    ?.text
  const quoted =
    quoteText && !content.some((part) => part.text.includes(quoteText))
      ? [{ type: 'text' as const, text: `> ${quoteText.replace(/\n/g, '\n> ')}` }]
      : []
  const text = [...quoted, ...content].map((part) => part.text).join('\n')
  return {
    messages: [
      ...messages.slice(0, -1),
      { ...user, id, content: [...quoted, ...content], attachments: [] },
    ],
    projectId: thread.projectId,
    uploadIds: turnUploads(
      text,
      user.attachments.map((attachment) => attachment.id),
      durable.find((message) => message.messageId === id),
    ),
  }
}

function contentOf(parts: Map<string, Theorem.StoredPart>) {
  const [message] = toAssistantMessages([
    {
      schema: 'theorem.chat.message.v1',
      messageId: 'live',
      tenantId: '',
      threadId: '',
      originBranchId: '',
      role: 'assistant',
      parts: [...parts.values()],
      createdAtMs: Date.now(),
    },
  ])
  return (message?.content ?? []) as ThreadAssistantMessagePart[]
}

/**
 * Whether an abort only detached the view (thread switch, panel close, unmount).
 * assistant-ui aborts with `{ detach: true }` when a thread runtime detaches
 * and `{ detach: false }` when the person explicitly stops the run.
 */
export function isDetachedAbort(signal: AbortSignal): boolean {
  const reason: unknown = signal.reason
  return (
    typeof reason === 'object' &&
    reason !== null &&
    (reason as { detach?: unknown }).detach === true
  )
}

/**
 * Continuous disconnect budget before a live tail gives up. Resets whenever
 * durable events arrive again, so brief drops across a long run do not
 * accumulate against one lifetime counter.
 */
const RECONNECT_BUDGET_MS = 10 * 60_000
const RECONNECT_BASE_DELAY_MS = 250
const RECONNECT_MAX_DELAY_MS = 5_000
const RECONCILE_TIMEOUT_SECS = 15
const RECONCILE_MAX_PAGES = 20

type RunStatus = NonNullable<ChatModelRunResult['status']>

export type TailRunOptions = {
  /** Continuous disconnect duration before giving up. */
  budgetMs?: number
  /** Initial backoff delay between reconnect attempts. */
  baseDelayMs?: number
  /** Ceiling on exponential backoff between reconnect attempts. */
  maxDelayMs?: number
  /** Starting durable sequence cursor; 0 replays from the start of the run. */
  afterSeq?: number
  /** The client is resuming a stream that failed before it could settle. */
  recovering?: boolean
  /** Clock override for deterministic tests. */
  now?: () => number
  /** Sleep override for deterministic tests. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function reconnectDelayMs(
  failureCount: number,
  baseDelayMs: number,
  maxDelayMs: number,
  error?: unknown,
): number {
  const exponential = Math.min(
    baseDelayMs * 2 ** Math.min(failureCount, 10),
    maxDelayMs,
  )
  const retryAfter = retryAfterMs(error)
  if (retryAfter !== undefined) {
    return Math.min(Math.max(exponential, retryAfter), maxDelayMs)
  }
  return exponential
}

function retryAfterMs(error: unknown): number | undefined {
  if (!(error instanceof TheoremError)) return undefined
  const raw = (
    error as {
      rawResponse?: {
        headers?:
          | { get?: (name: string) => string | null }
          | Record<string, string | undefined>
      }
    }
  ).rawResponse
  const headers = raw?.headers
  if (!headers) return undefined
  const value =
    typeof (headers as { get?: unknown }).get === 'function'
      ? (headers as { get: (name: string) => string | null }).get('retry-after')
      : Object.entries(headers as Record<string, string | undefined>).find(
          ([key]) => key.toLowerCase() === 'retry-after',
        )?.[1]
  if (!value) return undefined
  const seconds = Number(value.trim())
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

function isRetryableTailError(error: unknown): boolean {
  if (!(error instanceof TheoremError) || error.statusCode === undefined) {
    return true
  }
  const status = error.statusCode
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500
  )
}

function admissionMayBeCommitted(error: unknown): boolean {
  if (!(error instanceof TheoremError)) return error instanceof TypeError
  const problem = error.body as { code?: unknown; detail?: unknown } | undefined
  return !isModelSetupFailure(problem) && (
    error.statusCode === undefined || error.statusCode >= 500 ||
    problem?.code === 'chat_run_start_pending'
  )
}

function admissionReadOptions(abortSignal: AbortSignal) {
  return { abortSignal, timeoutInSeconds: RECONCILE_TIMEOUT_SECS, maxRetries: 0 }
}

/** Bound continuous unavailability while replaying an exact write or retrying a read. */
async function recoverAdmission<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const deadline = Date.now() + RECONNECT_BUDGET_MS
  for (let failures = 0; ; failures++) {
    signal.throwIfAborted()
    try {
      return await operation()
    } catch (error) {
      signal.throwIfAborted()
      const problem = error instanceof TheoremError
        ? error.body as { code?: unknown; detail?: unknown } | undefined
        : undefined
      if (isModelSetupFailure(problem)) throw error
      const pending = problem?.code === 'chat_run_start_pending'
      const remaining = deadline - Date.now()
      const transient = error instanceof TheoremError
        ? isRetryableTailError(error) && error.statusCode !== 429
        : (error instanceof DOMException && error.name === 'TimeoutError') ||
          error instanceof TypeError
      if (remaining <= 0 || (!pending && !transient)) throw error
      await sleepWithAbort(
        Math.min(remaining, reconnectDelayMs(failures, RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS, error)),
        signal,
      )
    }
  }
}

function statusFromSnapshot(
  snapshotStatus: string,
  interrupted: boolean,
): RunStatus {
  const normalized = snapshotStatus.trim().toLowerCase()
  if (normalized === 'cancelled' || normalized === 'canceled') {
    return { type: 'incomplete', reason: 'cancelled' }
  }
  if (
    normalized === 'failed' ||
    normalized === 'interrupted' ||
    normalized === 'error' ||
    interrupted
  ) {
    return {
      type: 'incomplete',
      reason: 'error',
      error: describeRunFailure({}),
    }
  }
  return { type: 'complete', reason: 'stop' }
}

/**
 * Tail a run's durable events to a terminal event, rebuilding message parts as
 * they arrive. A stream that ends or fails before a terminal event is a
 * disconnect, not a completion: this preserves the partial reply, reconciles
 * against the server's run snapshot, and reopens from the last applied
 * sequence with backoff for up to `budgetMs` of continuous disconnection. Any
 * new durable event resets the disconnect budget. An abort ends silently; the
 * caller decides whether it was a view detach or an explicit stop.
 */
export async function* tailRun(
  runId: string,
  abortSignal: AbortSignal,
  options: TailRunOptions = {},
): AsyncGenerator<ChatModelRunResult, void> {
  const budgetMs = options.budgetMs ?? RECONNECT_BUDGET_MS
  const baseDelayMs = options.baseDelayMs ?? RECONNECT_BASE_DELAY_MS
  const maxDelayMs = options.maxDelayMs ?? RECONNECT_MAX_DELAY_MS
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? sleepWithAbort

  const parts = new Map<string, Theorem.StoredPart>()
  // The saved assistant message's durable id, from the run's own PERSISTED
  // event. Before it arrives the reply has no savable message name: the
  // assistant-ui local id is synthetic, and the retained-passage opener
  // must not be aimed at it.
  let assistantMessageId: string | undefined
  let lastSeq = options.afterSeq ?? 0
  let interrupted = false
  let reconnecting = options.recovering ?? false
  let disconnectedSince: number | undefined
  let consecutiveFailures = 0

  const stepMetadata = (isReconnecting: boolean) => ({
    custom: {
      theoremRunId: runId,
      theoremCursor: lastSeq,
      theoremReconnecting: isReconnecting,
      ...(assistantMessageId ? { theoremMessageId: assistantMessageId } : {}),
    },
  })

  const PRESERVED_APPROVAL_KEYS = [
    'toolName',
    'summary',
    'options',
    'acpPermission',
    'risk',
    'partId',
    'approvalId',
    'toolCallId',
  ] as const

  const AWAITING_APPROVAL_STATUSES = new Set([
    'requires_action',
    'requires-action',
    'pending',
    'open',
  ])

  const asRecord = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}

  const mergeApprovalPayload = (
    previous: Record<string, unknown>,
    incoming: Record<string, unknown>,
  ): Record<string, unknown> => {
    const merged: Record<string, unknown> = { ...previous }
    for (const [key, value] of Object.entries(incoming)) {
      if (value !== undefined) merged[key] = value
    }
    for (const key of PRESERVED_APPROVAL_KEYS) {
      if (merged[key] === undefined && previous[key] !== undefined) {
        merged[key] = previous[key]
      }
    }
    return merged
  }

  const applyEvent = (
    event: Theorem.RunEvent,
  ): { yieldStep?: ChatModelRunResult; terminalStatus?: RunStatus } => {
    if (typeof event.seq === 'number' && event.seq > lastSeq) {
      lastSeq = event.seq
    }
    const wasReconnecting = reconnecting
    reconnecting = false
    disconnectedSince = undefined
    consecutiveFailures = 0

    let yieldStep: ChatModelRunResult | undefined
    if (event.sourceEventType === 'CHAT.MESSAGE.PART') {
      const part = event.payload.part as Record<string, unknown> | undefined
      if (
        typeof part?.partId === 'string' &&
        typeof part.type === 'string'
      ) {
        const previous = parts.get(part.partId)
        const payload =
          part.type === 'tool_approval' && previous?.type === 'tool_approval'
            ? mergeApprovalPayload(asRecord(previous.payload), part)
            : part
        parts.set(part.partId, {
          partId: part.partId,
          type: part.type,
          payload,
        })
        yieldStep = {
          content: contentOf(parts),
          metadata: stepMetadata(false),
        }
      }
    }
    if (event.sourceEventType === 'CHAT.APPROVAL.REQUESTED') {
      const payload = asRecord(event.payload)
      const requestedPart = asRecord(payload.part)
      if (
        requestedPart.type === 'tool_approval' &&
        typeof requestedPart.partId === 'string'
      ) {
        const previous = parts.get(requestedPart.partId)
        parts.set(requestedPart.partId, {
          partId: requestedPart.partId,
          type: 'tool_approval',
          payload: previous
            ? mergeApprovalPayload(asRecord(previous.payload), requestedPart)
            : requestedPart,
        })
        yieldStep = {
          content: contentOf(parts),
          metadata: stepMetadata(false),
        }
      } else if (
        typeof payload.approvalId === 'string' &&
        typeof payload.toolCallId === 'string'
      ) {
        const partId =
          typeof payload.partId === 'string'
            ? payload.partId
            : `approval:${payload.approvalId}`
        const previous = parts.get(partId)
        parts.set(partId, {
          partId,
          type: 'tool_approval',
          payload: mergeApprovalPayload(asRecord(previous?.payload), {
            ...payload,
            type: 'tool_approval',
            partId,
            status:
              typeof payload.status === 'string'
                ? payload.status
                : 'requires_action',
          }),
        })
        yieldStep = {
          content: contentOf(parts),
          metadata: stepMetadata(false),
        }
      }
    }
    if (event.sourceEventType === 'CHAT.APPROVAL.DECIDED') {
      const payload = asRecord(event.payload)
      const decidedPart = asRecord(payload.part)
      const streamPart = asRecord(payload.streamPart)
      const approvalId =
        typeof decidedPart.approvalId === 'string'
          ? decidedPart.approvalId
          : typeof payload.approvalId === 'string'
            ? payload.approvalId
            : undefined
      const explicitToolCallId =
        typeof decidedPart.toolCallId === 'string'
          ? decidedPart.toolCallId
          : typeof payload.toolCallId === 'string'
            ? payload.toolCallId
            : undefined
      let matchedKey: string | undefined
      let previousApproval: Record<string, unknown> = {}
      for (const [key, stored] of parts.entries()) {
        if (stored.type !== 'tool_approval') continue
        const existing = asRecord(stored.payload)
        if (
          (approvalId && existing.approvalId === approvalId) ||
          (!approvalId &&
            explicitToolCallId &&
            existing.toolCallId === explicitToolCallId)
        ) {
          matchedKey = key
          previousApproval = existing
          break
        }
      }
      const toolCallId =
        explicitToolCallId ??
        (typeof previousApproval.toolCallId === 'string'
          ? previousApproval.toolCallId
          : undefined)
      if (toolCallId) {
        const decision =
          typeof payload.decision === 'string'
            ? payload.decision
            : typeof decidedPart.decision === 'string'
              ? decidedPart.decision
              : undefined
        const approved =
          typeof decidedPart.approved === 'boolean'
            ? decidedPart.approved
            : typeof payload.approved === 'boolean'
              ? payload.approved
              : typeof streamPart.approved === 'boolean'
                ? streamPart.approved
                : decision === 'allow'
        const selectedOptionId =
          'selectedOptionId' in decidedPart
            ? decidedPart.selectedOptionId
            : 'selectedOptionId' in payload
              ? payload.selectedOptionId
              : 'selectedOptionId' in streamPart
                ? streamPart.selectedOptionId
                : null
        const reason =
          'reason' in decidedPart
            ? decidedPart.reason
            : 'reason' in payload
              ? payload.reason
              : 'reason' in streamPart
                ? streamPart.reason
                : null
        const resolvedStatus =
          typeof decidedPart.status === 'string' &&
          !AWAITING_APPROVAL_STATUSES.has(decidedPart.status)
            ? decidedPart.status
            : 'complete'
        const partId =
          matchedKey ??
          (typeof decidedPart.partId === 'string'
            ? decidedPart.partId
            : `approval:${approvalId ?? toolCallId}`)
        const merged = mergeApprovalPayload(
          previousApproval,
          decidedPart.type === 'tool_approval' ? decidedPart : {},
        )
        parts.set(partId, {
          partId,
          type: 'tool_approval',
          payload: {
            ...merged,
            type: 'tool_approval',
            partId,
            toolCallId,
            ...(approvalId ? { approvalId } : {}),
            status: resolvedStatus,
            approved,
            ...(decision !== undefined ? { decision } : {}),
            selectedOptionId,
            reason,
          },
        })
        yieldStep = {
          content: contentOf(parts),
          metadata: stepMetadata(false),
        }
      }
    }
    if (event.sourceEventType === 'CHAT.MESSAGE.PERSISTED') {
      const saved = event.payload as { messageId?: unknown; role?: unknown }
      if (saved.role === 'assistant' && typeof saved.messageId === 'string') {
        assistantMessageId = saved.messageId
        // A metadata step: assistant-ui merges it into the running
        // message without touching the parts, so the reply gains its
        // durable name without reflow.
        yieldStep = {
          content: contentOf(parts),
          metadata: stepMetadata(false),
        }
      }
    }
    if (
      event.sourceEventType === 'OUTCOME.RECORDED' &&
      event.payload.interrupted != null
    ) {
      interrupted = true
    }
    if (TERMINAL_RUN_EVENTS.has(event.sourceEventType)) {
      const terminalStatus: RunStatus =
        event.sourceEventType === 'RUN.CANCELLED'
          ? { type: 'incomplete', reason: 'cancelled' }
          : event.sourceEventType === 'RUN.FAILED' || interrupted
            ? {
                type: 'incomplete',
                reason: 'error',
                error: describeRunFailure(event.payload),
              }
            : { type: 'complete', reason: 'stop' }
      return { yieldStep, terminalStatus }
    }
    if (!yieldStep && wasReconnecting) {
      yieldStep = {
        content: contentOf(parts),
        metadata: stepMetadata(false),
      }
    }
    return { yieldStep }
  }

  if (reconnecting) yield { metadata: stepMetadata(true) }

  for (;;) {
    if (abortSignal.aborted) return
    let status: RunStatus | undefined
    let lastError: unknown
    let hintedDelayMs: number | undefined
    try {
      const stream = await theorem().chat.runs.events(
        { runId, after_seq: lastSeq },
        admissionReadOptions(abortSignal),
      )
      for await (const event of stream) {
        const applied = applyEvent(event)
        if (applied.yieldStep) yield applied.yieldStep
        if (applied.terminalStatus) status = applied.terminalStatus
      }
    } catch (error) {
      if (abortSignal.aborted) return
      if (!isRetryableTailError(error)) throw error
      lastError = error
      const hinted = retryAfterMs(error)
      if (hinted !== undefined) hintedDelayMs = Math.max(hintedDelayMs ?? 0, hinted)
    }
    if (abortSignal.aborted) return
    if (status) {
      yield {
        content: contentOf(parts),
        metadata: stepMetadata(false),
        status,
      }
      return
    }

    // Reconcile against the server's durable run snapshot before waiting to
    // reopen the event stream: if the run settled right before or during the
    // drop (or after a server restart), settle it cleanly here.
    try {
      for (let page = 0; page < RECONCILE_MAX_PAGES; page++) {
        const snapshot = await theorem().chat.runs.get(
          { runId, after_seq: lastSeq, limit: 200 },
          { abortSignal, timeoutInSeconds: RECONCILE_TIMEOUT_SECS, maxRetries: 0 },
        )
        if (abortSignal.aborted) return
        if (
          !snapshot ||
          typeof snapshot.terminal !== 'boolean' ||
          !Array.isArray(snapshot.events)
        ) {
          break
        }
        const beforeSeq = lastSeq
        for (const event of snapshot.events) {
          const applied = applyEvent(event)
          if (applied.yieldStep) yield applied.yieldStep
          if (applied.terminalStatus) status = applied.terminalStatus
        }
        if (status) {
          yield {
            content: contentOf(parts),
            metadata: stepMetadata(false),
            status,
          }
          return
        }
        if (snapshot.terminal && !snapshot.hasMore) {
          yield {
            content: contentOf(parts),
            metadata: stepMetadata(false),
            status: statusFromSnapshot(snapshot.status, interrupted),
          }
          return
        }
        if (!snapshot.hasMore || lastSeq <= beforeSeq) break
      }
    } catch (error) {
      if (abortSignal.aborted) return
      if (!isRetryableTailError(error)) throw error
      lastError = error
      const hinted = retryAfterMs(error)
      if (hinted !== undefined) hintedDelayMs = Math.max(hintedDelayMs ?? 0, hinted)
    }
    if (abortSignal.aborted) return

    const timestamp = now()
    disconnectedSince ??= timestamp
    const elapsedMs = timestamp - disconnectedSince
    if (elapsedMs >= budgetMs) {
      if (lastError !== undefined) throw lastError
      throw new Error(
        `Theorem run ${runId} disconnected before a terminal event`,
      )
    }

    if (!reconnecting) {
      reconnecting = true
      yield {
        content: contentOf(parts),
        metadata: stepMetadata(true),
      }
    }

    const backoff = reconnectDelayMs(
      consecutiveFailures,
      baseDelayMs,
      maxDelayMs,
      lastError,
    )
    const bounded =
      hintedDelayMs !== undefined
        ? Math.min(Math.max(backoff, hintedDelayMs), maxDelayMs)
        : backoff
    const waitMs = Math.min(bounded, Math.max(0, budgetMs - elapsedMs))
    consecutiveFailures += 1
    await sleep(waitMs, abortSignal)
    if (abortSignal.aborted) return
  }
}

/** Reattach to a run that was live when the thread loaded (reload, tab switch). */
async function* resumeLiveRun(
  runId: string,
  abortSignal: AbortSignal,
  threadId: string,
  recovering = false,
): AsyncGenerator<ChatModelRunResult, void> {
  let settled = false
  noteLiveRun(threadId, runId)
  try {
    for await (const result of tailRun(runId, abortSignal, { recovering })) {
      if (result.status) settled = true
      yield result
    }
  } finally {
    noteLiveRun(threadId, undefined)
    if (!settled && abortSignal.aborted && !isDetachedAbort(abortSignal)) {
      await mutate((headers) =>
        theorem().chat.runs.cancel({
          runId,
          ...headers,
          reason: 'Stopped from Theorem UI',
        }),
      )
    }
  }
}

/**
 * What a thread's last history load left for resume. assistant-ui resumes on
 * whichever adapter is current by then, which may not be the one that loaded.
 */
const loadedForResume = new Map<string, string>()

/**
 * The selected branch as Theorem has it, and the run to tail for what it does
 * not hold yet: a live one, or a failed one that left its turn with no reply,
 * whose failure is only in its events.
 */
async function durableHistory(threadId: string, signal?: AbortSignal) {
  const snapshot = await theorem().chat.threads.get(
    { threadId },
    signal ? admissionReadOptions(signal) : undefined,
  )
  takeThreadGeneration(snapshot.thread)
  takeThreadAccess(snapshot.thread)
  if (isUntitledTitle(snapshot.thread.title) && !recoveredTitle(snapshot.thread)) {
    // Restore legacy titles from history already loaded for this conversation.
    const title = threadTitle(snapshot)
    if (!isUntitledTitle(title)) rememberTitle(snapshot.thread, title)
  }
  const { lastRun, pendingTurn } = snapshot.thread
  const unanswered = snapshot.messages.at(-1)?.role === 'user' && !pendingTurn
  const runId =
    snapshot.liveRun?.runId ??
    (unanswered && lastRun?.outcome === 'failed' ? lastRun.runId : undefined)
  // The tailed run's message is rebuilt from sequence zero, and an answer queued
  // behind that run comes after it.
  const settled = snapshot.messages.filter(
    (message) =>
      !(snapshot.liveRun && message.messageId === pendingTurn?.messageId) &&
      (!runId || message.runId !== runId || message.role === 'user'),
  )
  return {
    snapshot,
    repository: ExportedMessageRepository.fromArray(
      toHistoryMessages(settled, snapshot.thread),
    ),
    runId,
    more: Boolean(snapshot.liveRun ?? pendingTurn),
  }
}

type SavedSendState =
  | 'checking'
  | 'saved'
  | 'blocked'
  | 'saved-readonly'
  | 'unconfirmed'
  | 'unconfirmed-readonly'
  | 'retrying'

const useSavedSends = create<Partial<Record<string, SavedSendState>>>(() => ({}))
type ActiveRetry = {
  key: string
  owner: RefusedOriginSend['owner']
  dismissed: boolean
  interrupted?: boolean
}
const retryingSends = new Map<string, ActiveRetry>()

/** A refused App/card send kept visible with its label, reason and Retry instead of entering the composer. */
export interface RefusedOriginSend extends StoredRefusedOriginSend {
  readonly memoryOnly?: boolean
  readonly origin: DisplayOrigin
  readonly outgoing?: MessageOrigin
  readonly agent?: string
  readonly contextReferences?: ReadonlyArray<TheoremContextReference>
}

const useRefusedOriginSends = create<
  Partial<Record<string, RefusedOriginSend>>
>(() => ({}))

/** The visible card, including one restored for the verified session. */
export function currentRefusal(threadId: string) {
  hydrateRefusedOriginSend(threadId)
  return useRefusedOriginSends.getState()[threadId]
}

function hydrateRefusedOriginSend(threadId: string) {
  if (useRefusedOriginSends.getState()[threadId]) return
  const stored = readRefusedOriginSend(threadId)
  if (!stored) return
  if (!stored.retryKey && canReplaySend(stored.retryBody, stored.origin))
    keepRefusal(threadId, stored)
  else displayRefusal(threadId, stored)
}

function displayRefusal(
  threadId: string,
  stored: StoredRefusedOriginSend,
  memoryOnly = false,
) {
  const origin = readDisplayOrigin(stored.origin)
  if (!origin) return
  useRefusedOriginSends.setState({
    [threadId]: {
      ...stored,
      memoryOnly,
      origin,
      outgoing:
        stored.checkHistory || !canReplaySend(stored.retryBody, stored.origin)
          ? undefined
          : outgoingOrigin(stored.origin),
      contextReferences: stored.contextReferences as
        ReadonlyArray<TheoremContextReference> | undefined,
    },
  })
}

function keepRefusal(threadId: string, record: StoredRefusedOriginSend) {
  const owner = currentSessionOwner()
  if (!owner || !matchesCurrentSession(record.owner)) return
  const next = {
    ...record,
    owner,
    retryKey: record.retryKey ?? crypto.randomUUID(),
  }
  const persisted = holdRefusedOriginSend(threadId, next)
  // A failed append must leave the previously saved prefix intact.
  if (!persisted && readRefusedOriginSend(threadId)?.retryKey !== next.retryKey)
    clearRefusedOriginSend(threadId)
  displayRefusal(threadId, next, !persisted)
}

export function useRefusedOriginSend(): RefusedOriginSend | undefined {
  const threadId = useAuiState((state) => state.threadListItem.remoteId)
  useEffect(() => {
    if (!threadId) return
    hydrateRefusedOriginSend(threadId)
    return subscribeSessionOwner((owner) => {
      if (owner) hydrateRefusedOriginSend(threadId)
    })
  }, [threadId])
  return useRefusedOriginSends((state) =>
    threadId ? state[threadId] : undefined,
  )
}

// Page leave and failed refreshes hide messages until their owner returns.
const hiddenRefusals = new Map<
  string,
  StoredRefusedOriginSend & { memoryOnly?: boolean; deferred?: boolean }
>()

function ownedQueue(threadId: string, owner: StoredRefusedOriginSend['owner']) {
  const queue = currentRefusal(threadId) ?? hiddenRefusals.get(threadId)
  if (
    !owner ||
    queue?.owner?.tenantId !== owner.tenantId ||
    queue.owner.principalId !== owner.principalId
  )
    return
  return queue
}

function advanceRefusal(threadId: string, current: StoredRefusedOriginSend) {
  const { owner, retryKey } = current
  if (!owner) return
  const [next, ...waiting] = current.waiting ?? []
  const successor = next && {
    ...next,
    retryKey: next.retryKey ?? crypto.randomUUID(),
    waiting,
    owner,
  }
  if (ownedQueue(threadId, owner)?.retryKey !== retryKey) return
  const persisted = retireRefusedOrigin(threadId, owner, retryKey, successor)
  hiddenRefusals.delete(threadId)
  useRefusedOriginSends.setState({ [threadId]: undefined })
  if (!successor) return
  if (matchesCurrentSession(owner))
    displayRefusal(threadId, successor, !persisted)
  else if (!persisted)
    hiddenRefusals.set(threadId, { ...successor, memoryOnly: true })
}

export function dismissRefusedOriginSend(
  threadId: string,
  shown?: RefusedOriginSend,
) {
  const current = useRefusedOriginSends.getState()[threadId]
  if (shown && shown !== current) return
  if (!current) return clearRefusedOriginSend(threadId)
  if (current.retryKey && current.owner) {
    const active = retryingSends.get(threadId)
    try {
      const cancelled = dismissPendingRetry(
        threadId,
        current.retryKey,
        current.owner,
      )
      if (cancelled && !active) noteSavedSend(threadId, undefined)
    } catch {
      toastManager.add({
        type: 'error',
        title: 'Could not save dismissal. The message is still available.',
      })
      return
    }
    // The response can settle the journal before a session refresh finishes.
    if (
      active?.key === current.retryKey &&
      active.owner?.tenantId === current.owner.tenantId &&
      active.owner.principalId === current.owner.principalId
    )
      active.dismissed = true
  }
  advanceRefusal(threadId, current)
}

export function clearRefusedOriginSends() {
  hiddenRefusals.clear()
  useRefusedOriginSends.setState({}, true)
}

subscribeRefusedOriginCleared((threadId) => {
  hiddenRefusals.delete(threadId)
  if (useRefusedOriginSends.getState()[threadId] !== undefined) {
    useRefusedOriginSends.setState({ [threadId]: undefined })
  }
})

let lastOriginSendOwnerKey: string | undefined
subscribeSessionOwner((owner, unverified) => {
  // A new refresh failure must never restore a retry from a session
  // that signed out or changed accounts while its response was in flight.
  for (const active of retryingSends.values()) {
    if (!unverified && !matchesCurrentSession(active.owner))
      active.owner = undefined
    active.interrupted = Boolean(unverified && active.owner)
  }
  if (unverified) {
    for (const [id, record] of Object.entries(
      useRefusedOriginSends.getState(),
    )) {
      if (record) hiddenRefusals.set(id, record)
    }
    useRefusedOriginSends.setState({}, true)
    return
  }
  const next = owner
    ? `${owner.tenantId}\u0000${owner.personKey ?? owner.principalId}`
    : null
  if (next === null) {
    lastOriginSendOwnerKey = undefined
    clearRefusedOriginSends()
    return
  }
  if (lastOriginSendOwnerKey !== undefined && lastOriginSendOwnerKey !== next) {
    clearRefusedOriginSends()
  }
  for (const [id, record] of hiddenRefusals) {
    if (!matchesCurrentSession(record.owner)) continue
    const { deferred, ...queue } = record
    if (deferred) keepRefusal(id, queue)
    else displayRefusal(id, queue, queue.memoryOnly)
  }
  hiddenRefusals.clear()
  lastOriginSendOwnerKey = next
})

function noteSavedSend(threadId: string, state: SavedSendState | undefined) {
  useSavedSends.setState({ [threadId]: state })
}

export function useSavedSendStatus() {
  const threadId = useAuiState((state) => state.threadListItem.remoteId)
  return useSavedSends((state) => (threadId ? state[threadId] : undefined))
}

type DurableHistory = Awaited<ReturnType<typeof durableHistory>>

export function dismissBlockedSend(threadId: string, key: string) {
  try {
    if (discardBlockedSend(threadId, key)) noteSavedSend(threadId, undefined)
  } catch {
    toastManager.add({
      type: 'error',
      title: 'Could not dismiss the saved message.',
    })
  }
}

function blockedSend(threadId: string) {
  return pendingSendKey(threadId) && !canReplaySend(pendingSendBody(threadId))
}

function reportSavedSend(
  threadId: string,
  history?: DurableHistory,
  recorded = false,
) {
  if (blockedSend(threadId)) return noteSavedSend(threadId, 'blocked')
  const canRetry = pendingSendHasOwner(threadId)
  if (recorded || history?.snapshot.thread.pendingTurn) {
    noteSavedSend(threadId, canRetry ? 'saved' : 'saved-readonly')
  } else if (pendingSendKey(threadId)) {
    noteSavedSend(threadId, canRetry ? 'unconfirmed' : 'unconfirmed-readonly')
  } else {
    noteSavedSend(threadId, undefined)
  }
}

function refusalCode(error: unknown) {
  return error instanceof RefusedSend
    ? (error.body as { code?: unknown } | undefined)?.code
    : undefined
}

// Resolve against the queue at settlement. A refresh can hide or restore
// the entire queue while history, credentials, or the POST is outstanding.
function settleRefusal(
  threadId: string,
  active: ActiveRetry,
  error?: RefusedSend,
  revision?: number,
) {
  const { key, owner } = active
  if (!owner || active.dismissed) return
  const current = ownedQueue(threadId, owner)
  if (!error) {
    if (current?.retryKey === key) advanceRefusal(threadId, current)
    return
  }
  const conflict = refusalCode(error) === 'chat_idempotency_conflict'
  const item = {
    retryKey: key,
    ...(conflict ? { checkHistory: true } : {}),
    retryBody: error.retryBody,
    retryRevision: String(revision),
    text: error.text,
    reason: conflict
      ? 'This message may already have been sent. Check the conversation before dismissing it.'
      : describeError(error),
    origin: outgoingOrigin(error.origin) ?? error.origin,
    agent: error.agent,
    contextReferences: error.contextReferences,
  }
  const queue =
    current && current.retryKey !== key
      ? { ...current, waiting: [...(current.waiting ?? []), item] }
      : { ...item, waiting: current?.waiting, owner }
  if (matchesCurrentSession(owner)) keepRefusal(threadId, queue)
  else if (active.interrupted) {
    const deferred = !saveHiddenRefusal(threadId, queue)
    hiddenRefusals.set(threadId, { ...queue, deferred })
  }
}

/** An explicit retry can refresh a refused revision once after a durable read. */
export async function retrySavedSend(
  threadId: string,
  signal = new AbortController().signal,
  retry?: RefusedOriginSend,
) {
  const savedKey = retry ? retry.retryKey : pendingSendKey(threadId)
  if (!savedKey || retryingSends.has(threadId)) return
  const active: ActiveRetry = {
    key: savedKey,
    owner: retry?.owner ?? pendingSendOwner(threadId),
    dismissed: pendingDismissed(threadId, savedKey),
  }
  retryingSends.set(threadId, active)
  noteSavedSend(threadId, 'retrying')
  let history: DurableHistory | undefined
  let accepted = false
  try {
    history = await durableHistory(threadId, signal)
    // This snapshot can name a live run without proving which local request
    // created it. Follow it read-only and retain the local journal.
    if (history.snapshot.liveRun) {
      reportSavedSend(threadId, history)
      return {
        repository: history.repository,
        runId: history.snapshot.liveRun.runId,
      }
    }

    active.dismissed ||= pendingDismissed(threadId, savedKey)
    if (retry) {
      if (
        currentRefusal(threadId) !== retry ||
        pendingSendKey(threadId) ||
        !retry.outgoing
      )
        return
      const { revision } = history.snapshot.thread
      stageRefusedRetry(
        threadId,
        {
          ...retry,
          origin: retry.outgoing,
        },
        revision,
      )
    }
    if (pendingSendKey(threadId) !== savedKey) return
    const checkCapacity = () => {
      if (!active.owner || !matchesCurrentSession(active.owner))
        throw new Error('The signed-in session changed before retry.')
      const head = ownedQueue(threadId, active.owner)
      // Leave the exact request in its journal until there is room to retain
      // another refusal. The person can dismiss an older item to make room.
      if (
        head &&
        head.retryKey !== savedKey &&
        !active.dismissed &&
        (head.waiting?.length ?? 0) >= REFUSED_LIMIT - 1 &&
        readDisplayOrigin(pendingOrigin(threadId))
      ) {
        throw new Error(
          'Dismiss a refused message before retrying this saved send.',
        )
      }
    }
    const responseStyle = pendingSendResponseStyle(threadId)
    let runId
    try {
      runId = await recoverPendingSend(
        threadId,
        undefined,
        signal,
        true,
        checkCapacity,
      )
    } catch (error) {
      if (!retry?.outgoing || refusalCode(error) !== 'chat_revision_conflict')
        throw error
      // Revision refusal precedes admission. Re-read once and change only
      // If-Match. Every tab continues to use this same key and body.
      const previous =
        retry.retryRevision ?? String(history.snapshot.thread.revision)
      history = await durableHistory(threadId, signal)
      const { revision } = history.snapshot.thread
      if (
        history.snapshot.liveRun ||
        String(revision) === previous ||
        currentRefusal(threadId)?.retryKey !== savedKey ||
        active.dismissed ||
        pendingSendKey(threadId)
      )
        throw error
      stageRefusedRetry(
        threadId,
        { ...retry, origin: retry.outgoing, retryRevision: String(revision) },
        revision,
      )
      runId = await recoverPendingSend(
        threadId,
        undefined,
        signal,
        true,
        checkCapacity,
      )
    }
    if (!runId) return
    accepted = true
    settleRefusal(threadId, active)
    consumePendingStyle(threadId, responseStyle)
    const latest = await durableHistory(threadId, signal).catch(() => undefined)
    const alreadySaved =
      latest?.snapshot.messages.some(
        (message) => message.role === 'assistant' && message.runId === runId,
      ) && latest.snapshot.thread.lastRun?.runId === runId
    return {
      repository: latest?.repository ?? history.repository,
      runId: alreadySaved ? undefined : runId,
    }
  } catch (error) {
    if (error instanceof RefusedSend) {
      const displayOrigin = readDisplayOrigin(error.origin)
      if (displayOrigin) {
        const verified = await confirmCurrentSession(error.owner)
        if (active.dismissed) return
        if (verified || active.interrupted) {
          settleRefusal(
            threadId,
            active,
            error,
            history!.snapshot.thread.revision,
          )
          if (verified && refusalCode(error) === 'chat_idempotency_conflict') {
            const latest = await durableHistory(threadId, signal)
            if (matchesCurrentSession(error.owner))
              return { repository: latest.repository, runId: latest.runId }
          }
        }
      } else {
        holdRefusedText(threadId, error.text, error.agent)
      }
    }
    throw error
  } finally {
    retryingSends.delete(threadId)
    // A different journal may have arrived while this request was in flight.
    reportSavedSend(threadId, accepted ? undefined : history)
  }
}

export function useRetryRefusedOriginSend(
  shown: RefusedOriginSend | undefined,
) {
  const aui = useAui()
  const retrySaved = useRetrySavedSend()
  return () => {
    const { remoteId, id } = aui.threadListItem.getState()
    if (
      !remoteId ||
      aui.threads.getState().mainThreadId !== id ||
      aui.thread().getState().isRunning
    )
      return
    const refused = useRefusedOriginSends.getState()[remoteId]
    if (!refused?.outgoing || refused !== shown || !matchesCurrentSession())
      return
    // The journal can change after render. Never append a second turn behind it.
    if (pendingSendKey(remoteId)) {
      if (!useSavedSends.getState()[remoteId]) reportSavedSend(remoteId)
      return
    }
    if (useSavedSends.getState()[remoteId]) return
    void retrySaved(refused)
  }
}

export function useRetrySavedSend() {
  const aui = useAui()
  return async (retry?: RefusedOriginSend) => {
    const { remoteId, id } = aui.threadListItem.getState()
    if (!remoteId || aui.thread().getState().isRunning) return
    try {
      const recovered = await retrySavedSend(remoteId, undefined, retry)
      if (!recovered || aui.threads.getState().mainThreadId !== id ||
          aui.thread().getState().isRunning) return
      aui.thread().import(recovered.repository)
      const head = recovered.repository.messages.at(-1)?.message.id ?? null
      const { runId } = recovered
      if (runId) {
        await aui.thread().resumeRun({
          parentId: head,
          sourceId: head,
          stream: ({ abortSignal }) => resumeLiveRun(runId, abortSignal, remoteId),
        })
      }
    } catch (error) {
      if (error instanceof DismissedRetry) return
      giveBackRefusedText(aui)
      toastManager.add({ type: 'error', title: 'Could not retry saved send', description: describeError(error) })
    }
  }
}

const FOLLOW_INTERVAL_MS = 2_000
const FOLLOW_LOOKS = 60

/**
 * Takes a turn written outside the composer into the open thread: a review's
 * answer goes to its own route, which commits the message and starts the run.
 * The message arrives now and the run streams. A turn queued behind a live run
 * is picked up when that run ends; one waiting to start, when it starts.
 */
export function useFollowThread() {
  const aui = useAui()
  return async (threadId: string) => {
    const isOpen = () => aui.threadListItem.getState().remoteId === threadId
    const isRunning = () => aui.thread().getState().isRunning
    let tailed: string | undefined
    for (let look = 0; look < FOLLOW_LOOKS && isOpen(); look++) {
      if (isRunning()) {
        // On the state the next look reads: a run's end event comes before it.
        await new Promise<void>((settle) => {
          const stop = aui.subscribe(() => {
            if (isOpen() && isRunning()) return
            stop()
            settle()
          })
        })
        continue
      }
      const { repository, runId, more } = await durableHistory(threadId)
      if (!isOpen() || isRunning()) continue
      // A run's end reaches the page before the thread lets go of the run.
      if (!runId || runId !== tailed) {
        aui.thread().import(repository)
        if (runId) {
          tailed = runId
          const head = repository.messages.at(-1)?.message.id ?? null
          await aui.thread().resumeRun({
            parentId: head,
            sourceId: head,
            stream: ({ abortSignal }) => resumeLiveRun(runId, abortSignal, threadId),
          })
          continue
        }
      }
      if (!more) return
      await new Promise((settle) => setTimeout(settle, FOLLOW_INTERVAL_MS))
    }
  }
}

/**
 * History for one durable thread: the selected branch from threads.get, with
 * a run that was live at load reattached by resume. `threadId` is read at load
 * time; undefined means a thread not created yet.
 */
export function createHistoryAdapter(
  threadId: () => string | undefined,
): ThreadHistoryAdapter {
  return {
    async load() {
      const remoteId = threadId()
      if (!remoteId) return { messages: [] }
      const signal = new AbortController().signal
      const saved = pendingSendKey(remoteId) !== undefined
      if (saved) noteSavedSend(remoteId, 'checking')
      // Opening a conversation is read-only, even if this tab holds its
      // previous request. Keep it available for an intentional retry.
      let history: DurableHistory
      try {
        history = saved
          ? await recoverAdmission(() => durableHistory(remoteId, signal), signal)
          : await durableHistory(remoteId)
      } catch (error) {
        reportSavedSend(remoteId)
        throw error
      }
      reportSavedSend(remoteId, history)
      hydrateRefusedOriginSend(remoteId)
      const { snapshot, repository, runId } = history
      settleKitExpression(snapshot.figureExpression)
      if (!runId) return repository
      loadedForResume.set(remoteId, runId)
      return { ...repository, unstable_resume: true }
    },
    async *resume({ abortSignal }) {
      const remoteId = threadId()
      if (!remoteId) return
      const runId = loadedForResume.get(remoteId)
      loadedForResume.delete(remoteId)
      if (runId) yield* resumeLiveRun(runId, abortSignal, remoteId)
    },
    // Theorem persists every turn itself; nothing to write from the client.
    async append() {},
  }
}

/**
 * Puts a refused send's text in this thread's composer, if this is the open chat.
 * Only the open chat's composer is reachable, so the text waits until then.
 */
function giveBackRefusedText(aui: ReturnType<typeof useAui>) {
  const { id, remoteId } = aui.threadListItem.getState()
  if (!remoteId || aui.threads.getState().mainThreadId !== id) return
  const bindings = useChosenAgent.getState()
  const recipient = chosenAgentId(bindings, remoteId) ?? chosenAgentId(bindings, id)
  const text = takeRefusedText(remoteId, recipient ?? undefined)
  if (text === undefined) return
  const composer = aui.threads.thread('main').composer()
  const draft = composer.getState().text.trimEnd()
  composer.setText(draft ? `${text}\n\n${draft}` : text)
}

function useThreadAdapters() {
  const aui = useAui()
  const open = useAuiState(
    (s) => s.threads.mainThreadId === s.threadListItem.id,
  )
  const { id, remoteId } = useAuiState((s) => s.threadListItem)
  const recipient = useChosenAgent((s) => chosenAgentId(s, remoteId ?? id) ?? chosenAgentId(s, id))
  useEffect(() => {
    if (open) giveBackRefusedText(aui)
  }, [aui, open, recipient])
  const history = useMemo(
    () =>
      createHistoryAdapter(() => aui.threadListItem.getState().remoteId),
    [aui],
  )
  const attachments = useMemo(
    () =>
      chatAttachments(async () => {
        const { remoteId } = await aui.threadListItem.initialize()
        const { thread } = await theorem().chat.threads.get({
          threadId: remoteId,
        })
        return thread.projectId
      }),
    [aui],
  )
  return useMemo(() => ({ history, attachments }), [history, attachments])
}

function messageOriginFrom(
  messages: ChatModelRunOptions['messages'],
): unknown {
  const last = messages.at(-1)
  if (last?.role !== 'user') return undefined
  const custom = (
    last as { metadata?: { custom?: Record<string, unknown> } }
  ).metadata?.custom
  return custom?.[ORIGIN_METADATA]
}

/**
 * Runs one assistant-ui turn on a durable thread through the SDK adapter.
 * Edits and regenerates align with the durable branch first.
 */
export async function* runTurn(
  threadId: string,
  options: ChatModelRunOptions,
  turnOptions?: TurnOptions,
  accepted?: () => void,
): AsyncGenerator<ChatModelRunResult, void> {
  const signal = options.abortSignal
  if (pendingSendKey(threadId)) {
    const history = await durableHistory(threadId, signal).catch(() => undefined)
    reportSavedSend(threadId, history)
    if (blockedSend(threadId))
      throw new Error('Dismiss the saved message before sending another.')
    throw new Error('Use Retry saved send to finish the previous message.')
  }
  runFailures.delete(threadId)
  await recoverAdmission(() => titleUntitledThread(threadId, options.messages, signal), signal)
  const { messages, uploadIds, projectId } = await recoverAdmission(
    () => alignWithDurableBranch(threadId, options.messages, signal),
    signal,
  )
  // The adapter retains SDK message identity across runs; model and surface
  // options belong to this invocation, even when another surface opened it.
  const custom = options.runConfig.custom ?? {}
  const configured =
    custom.theoremTurnOptions && typeof custom.theoremTurnOptions === 'object'
      ? (custom.theoremTurnOptions as Record<string, unknown>)
      : undefined
  const turn: Record<string, unknown> = { ...turnOptions, ...configured }
  const mark = outgoingOrigin(messageOriginFrom(messages))
  if (turn.origin === undefined && mark) turn.origin = mark
  // Confirming App or card text does not grant command execution or research.
  // Apply this after every surface has supplied its options, including on retry.
  if (turn.regime !== 'acp' && (mark || outgoingOrigin(turn.origin))) {
    const access = accessTurnOptions(threadId, projectId)
    const permission = turn.permissionMode ?? access.permissionMode
    const web = turn.webMode ?? access.webMode
    turn.permissionMode = permission === 'full_access' ? 'ask' : permission
    turn.webMode = web === 'research' ? 'auto' : web
    delete turn.webResearch
  }
  const result = chatAdapterFor(threadId).run({
    ...options,
    messages,
    runConfig: {
      ...options.runConfig,
      custom: {
        ...custom,
        theoremTurnOptions: {
          ...turn,
          ...(uploadIds.length ? { uploadIds } : {}),
        },
      },
    },
  })
  if (!(Symbol.asyncIterator in result)) {
    const step = await result
    accepted?.()
    yield step
    return
  }
  let runId: string | undefined
  let didAccept = false
  try {
    for await (const step of result) {
      const stepCustom = step.metadata?.custom as
        { theoremRunId?: string } | undefined
      runId = stepCustom?.theoremRunId ?? runId
      if (!didAccept && runId) {
        noteLiveRun(threadId, runId)
        accepted?.()
        didAccept = true
      }
      if (step.status?.type === 'incomplete' && step.status.reason === 'error') {
        yield { ...step, status: { ...step.status, error: runFailures.get(threadId) ?? describeRunFailure({}) } }
        runFailures.delete(threadId)
      } else {
        yield step
      }
    }
  } catch (error) {
    // The SDK publishes admission before it opens the first event stream.
    // An accepted run can always be tailed without sending its message again.
    if (signal.aborted) throw error
    if (runId) {
      yield* resumeLiveRun(runId, signal, threadId, true)
      return
    }
    const hasJournal = pendingSendKey(threadId) !== undefined
    if (!hasJournal && !admissionMayBeCommitted(error)) throw error
    if (hasJournal) noteSavedSend(threadId, 'checking')
    const history = await recoverAdmission(() => durableHistory(threadId, signal), signal)
      .catch(() => undefined)
    const recorded = error instanceof TheoremError &&
      (error.body as { code?: unknown } | undefined)?.code === 'chat_run_start_pending'
    reportSavedSend(threadId, history, recorded)
    if (signal.aborted) return
    if (history?.snapshot.liveRun) {
      yield* resumeLiveRun(history.snapshot.liveRun.runId, signal, threadId, true)
      return
    }
    const message = recorded
      ? describeError(error)
      : history?.snapshot.thread.pendingTurn
        ? 'A message was saved and is waiting to start.'
        : 'The connection dropped before Theorem confirmed the send.'
    throw new Error(
      pendingSendHasOwner(threadId) && !blockedSend(threadId)
        ? `${message} Use Retry saved send to continue.`
        : message,
      { cause: error },
    )
  } finally {
    // A stop ends the stream without a terminal event.
    noteLiveRun(threadId, undefined)
  }
}
/**
 * A turn's steps, then how long they took. assistant-ui stamps a live reply
 * when its run begins and records no end, so this is what lets the reply say
 * how long the person waited; a reply read from history has its stored time.
 */
export async function* timed(turn: AsyncIterable<ChatModelRunResult>): AsyncGenerator<ChatModelRunResult> {
  const streamStartTime = Date.now()
  let totalChunks = 0
  let toolCallCount = 0
  for await (const step of turn) {
    totalChunks += 1
    toolCallCount = (step.content ?? []).filter((part) => part.type === 'tool-call').length
    yield step
  }
  yield { metadata: { timing: { streamStartTime, totalStreamTime: Date.now() - streamStartTime, totalChunks, toolCallCount } } }
}
/** Whether a streamed step carries a finished `draft_plan` call. */
export function draftedPlan(step: ChatModelRunResult): boolean {
  return (step.content ?? []).some(
    (part) => part.type === 'tool-call' && part.toolName === DRAFT_PLAN && part.result !== undefined && !part.isError,
  )
}
function useTheoremThreadRuntime() {
  const aui = useAui()
  const queryClient = useContext(QueryClientContext)
  const adapter = useMemo<ChatModelAdapter>(
    () => ({
      async *run(options) {
        try {
          // A send that names its own context (a question asked from inside an App) goes with that;
          // otherwise the composer's references go, unless the turn is a run's own input.
          const given = options.runConfig.custom?.theoremContextReferences as TheoremContextReference[] | undefined
          const { id: localId, remoteId: existingId } = aui.threadListItem.getState()
          const recipient = agentTurnOptions(existingId ?? localId, localId)
          // Which runtime the turn runs on is read here too, before any await.
          const runtime = chosenRuntime(useChosenRuntime.getState(), existingId ?? localId, localId)
          const draft = recipientDraftKey(localId, recipient.agent ?? null)
          const composerRefs = given ?? (options.runConfig.custom?.theoremRunInput === true
            ? [] : useComposerReferences.getState().forDraft(draft))
          const inSpaces =
            typeof window !== 'undefined' &&
            window.location.pathname.startsWith('/spaces')
          const fromSpaces =
            inSpaces &&
            !given &&
            options.runConfig.custom?.theoremRunInput !== true
          // The assistant reads the canvas as it is saved, so what the person just
          // changed is saved before the message that asks about it goes.
          const spacesScope = fromSpaces
            ? await prepareSpacesCanvasContextReference()
            : undefined
          const references = spacesScope?.reference
            ? [...composerRefs, spacesScope.reference]
            : composerRefs
          const isNew = !existingId
          const { remoteId } = await aui.threadListItem.initialize()
          if (spacesScope) {
            const lastUser = [...options.messages]
              .reverse()
              .find((m) => m.role === 'user')
            const userTurnIndex = options.messages.filter(
              (m) => m.role === 'user',
            ).length
            useSpacesAssistantScope.getState().recordSendTarget(
              remoteId,
              lastUser?.id,
              Math.max(0, userTurnIndex - 1),
              spacesScope.target,
            )
          }
          // A new chat's response and access settings were kept as a draft until it had a thread to belong to.
          if (isNew) {
            useGenerationOverrides.getState().adopt(remoteId)
            useAccessOverrides.getState().adopt(remoteId, localId)
          }
          // The overrides belong on the thread; what is not there yet goes with the turn below.
          await saveThreadGeneration(remoteId)
          await saveThreadAccess(remoteId)
          await conversationStyleSettled(remoteId)
          // Theorem adds nothing; an agent runtime names the exact session this turn goes to.
          const acp = runtime === 'theorem' ? {} : await acpTurnOptions(remoteId, runtime, queryClient)
          const style = styleTurnOptions(remoteId)
          // The composer's model pick; read at each send, so switching mid-thread takes effect.
          const custom = options.runConfig.custom ?? {}
          const configured = custom.theoremTurnOptions as Record<string,unknown> | undefined
          const messageMarked = messageOriginFrom(options.messages)
          // Only messages written by the person carry skill directives from
          // their text; App/card text must not trigger skill requests.
          const originated =
            readDisplayOrigin(configured?.origin) !== undefined ||
            readDisplayOrigin(messageMarked) !== undefined
          const draftText = options.messages.at(-1)?.content.map((part) => part.type === 'text' ? part.text : '').join('\n') ?? ''
          const projectId = useShell.getState().projectId
          // An agent's own session decides these; see OnlyOnTheorem.
          const access = runtime === 'theorem' ? accessTurnOptions(remoteId, projectId) : undefined
          const added = {
            ...(references.length ? { contextReferences: references } : {}),
            ...access,
            ...planningTurnOptions(localId, remoteId),
            ...codingTurnOptions(localId, remoteId),
            ...clientSurfaceTurnOptions(),
            ...connectionTurnOptions(localId, remoteId),
            ...(originated ? {} : skillTurnOptions(draftText)),
            ...generationTurnOptions(remoteId),
            ...(configured?.agent !== undefined ? {} : recipient),
            ...acp,
            ...style,
          }
          const composed = Object.keys(added).length ? {
            ...options,
            runConfig:{...options.runConfig,custom:{...custom,theoremTurnOptions:{...configured,...added}}},
          } : options
          // An agent runtime's model belongs to its session; the server refuses a turn that names one.
          const turn = runTurn(remoteId,composed,runtime === 'theorem' ? modelTurnOptions : undefined,()=>{
            // Recovery replays its saved request; only a newly accepted send consumes these references.
            if (!given) useComposerReferences.getState().consumeForDraft(draft, composerRefs)
            consumePendingStyle(remoteId, style.responseStyle, queryClient)
          })
          for await (const step of timed(turn)) {
            // Plan stays on until a plan is written; the turn that writes one turns it off for this conversation.
            if (draftedPlan(step)) usePlanning.getState().set(remoteId,false)
            yield step
          }
        } catch (error) {
          if (options.abortSignal.aborted) throw error
          // Keep SDK exceptions intact for recovery above; only format at
          // the presentation boundary consumed by MessagePrimitive.Error.
          throw new Error(describeError(error), { cause: error })
        }
      },
    }),
    [aui, queryClient],
  )
  // Replies are read aloud by the page's own voice, when the person asks.
  const speech = useMemo(() => speechAdapter(), [])
  // Dictation is Parakeet where its model is here, the browser's own
  // recognition otherwise; the composer's mic appears only where one can run.
  const dictation = useMemo(() => dictationAdapter(), [])
  const runtime = useLocalRuntime(adapter, { adapters: { speech, dictation } })
  useEffect(() => bindRunInput(runtime, {
    threadKey: aui.threadListItem.getState().id,
    threadId: () => aui.threadListItem.getState().remoteId,
    liveRuns: useLiveRuns,
    subscribe: (listener) => aui.subscribe(listener),
  }), [aui, runtime])
  // A new chat can get its durable id before any send (an attachment upload creates the thread); access, Plan and Code mode move with it then, so the controls show what the next send asks for.
  useEffect(() => {
    const follow = () => {
      const { id, remoteId } = aui.threadListItem.getState()
      if (remoteId && remoteId !== id) {
        const access = useAccessOverrides.getState()
        if (access.byThread[id] || access.unsaved[id])
          access.adopt(remoteId, id)
        useChosenAgent.getState().adopt(id, remoteId)
        useChosenRuntime.getState().adopt(id, remoteId)
        usePlanning.getState().adopt(id, remoteId)
        useCodeMode.getState().adopt(id, remoteId)
      }
    }
    follow()
    return aui.subscribe(follow)
  }, [aui])
  // The effort this conversation's sends ask for, for Theo to show while one runs.
  const faceEffort = useCallback(() => requestedEffort(aui.threadListItem.getState().remoteId ?? undefined), [aui])
  useKitSource(runtime)
  // Theo narrates a reply as it streams in, when the person has asked for that.
  const onScreen = useCallback(() => aui.threads.getState().mainThreadId === aui.threadListItem.getState().id, [aui])
  const followThreads = useCallback((listener: () => void) => aui.subscribe(listener), [aui])
  useNarrateReplies(runtime, onScreen, followThreads)
  useKitRequests(runtime)
  // The agent checks Apps with the page's compiler; this answers it.
  useAppRequests(runtime)
  // The agent runs Python in the page's Pyodide; this answers it.
  usePythonRequests(runtime)
  // The agent drives Theo, its face, through the page; this answers it.
  useFaceRequests(runtime, faceEffort)
  // The agent reads and acts on the workbench; this answers it.
  useWorkbenchRequests(runtime)
  // The agent paints an interface into its reply; this answers it.
  usePresentRequests(runtime)
  // A coding session the agent started that stops working wakes the agent; this tells it.
  useSessionNoticeDelivery(runtime)
  return runtime
}

/** Every project's threads, read at once: the sidebar's tree draws them all. */
async function projectIds(active: string): Promise<string[]> {
  const ids = new Set<string>([active])
  let cursor: string | undefined
  for (let read = 0; read < 20; read++) {
    const page = await theorem().chat.projects.list({ limit: 100, cursor })
    for (const project of page.items) ids.add(project.projectId)
    cursor = page.nextCursor
    if (!cursor) break
  }
  return [...ids]
}

/**
 * Threads from every project, so the runtime stays up across projects and the
 * sidebar's tree finds each of its rows in the list; a new thread goes to the
 * active project.
 */
export function createThreadListAdapter(
  activeProject: () => string,
): RemoteThreadListAdapter {
  const client = theorem()
  return {
    async list(params) {
      // The cursor names each project that has more, with its own cursor.
      const after = params?.after
        ? (JSON.parse(params.after) as Record<string, string>)
        : undefined
      const projects = after
        ? Object.keys(after)
        : await projectIds(activeProject())
      const active = activeProject()
      const reads = await Promise.allSettled(
        projects.map((projectId) =>
          client.chat.threads.list({
            projectId,
            cursor: after?.[projectId],
            includeArchived: true,
            limit: 50,
          }),
        ),
      )
      // Only the open project's failure fails the list: another project
      // that cannot be read (removed, or no longer shared) is left out, and
      // on a later page keeps its cursor so the next load tries it again.
      const pages = reads.flatMap((read, index) => {
        const projectId = projects[index]!
        if (read.status === 'fulfilled') return [{ projectId, page: read.value }]
        if (projectId === active) throw read.reason
        return []
      })
      const more = Object.fromEntries([
        ...pages.flatMap(({ projectId, page }) =>
          page.nextCursor ? [[projectId, page.nextCursor]] : [],
        ),
        ...reads.flatMap((read, index) => {
          const cursor = after?.[projects[index]!]
          return read.status === 'rejected' && cursor ? [[projects[index]!, cursor]] : []
        }),
      ])
      const seen = new Set<string>()
      const page = {
        items: pages
          .flatMap((read) => read.page.items)
          .filter((thread) => !seen.has(thread.threadId) && !!seen.add(thread.threadId)),
        nextCursor: Object.keys(more).length ? JSON.stringify(more) : undefined,
      }
      // The agent terminal's threads live in its drawer, and each note's
      // conversation on the document screen, not among the chats.
      const apart = new Set([
        ...useShell.getState().terminalThreadIds,
        ...documentThreadIds(),
      ])
      const visible = page.items.filter((thread) => !apart.has(thread.threadId))
      const threads = visible.map((thread) => {
        if (!isUntitledTitle(thread.title)) {
          rememberTitle(thread, thread.title)
          return toMetadata(thread)
        }
        return toMetadata(thread, recoveredTitle(thread) ?? thread.title)
      })
      return {
        threads,
        nextCursor: page.nextCursor,
      }
    },
    async initialize(localId) {
      try {
        const created = await mutate((headers) =>
          client.chat.threads.create({ projectId: activeProject(), ...headers }),
        )
        // An attachment upload can create the thread before its first turn.
        holdPendingStyle(localId, created.record.threadId)
        return { remoteId: created.record.threadId }
      } catch (error) {
        toastManager.add({
          type: 'error',
          title: 'Could not confirm chat creation',
          description: describeError(error),
        })
        throw error
      }
    },
    async rename(remoteId, title) {
      await mutateThread(remoteId, (headers) =>
        client.chat.threads.update({ threadId: remoteId, title, ...headers }),
      )
    },
    async archive(remoteId) {
      await mutateThread(remoteId, (headers) =>
        client.chat.threads.update({
          threadId: remoteId,
          archived: true,
          ...headers,
        }),
      )
    },
    async unarchive(remoteId) {
      await mutateThread(remoteId, (headers) =>
        client.chat.threads.update({
          threadId: remoteId,
          archived: false,
          ...headers,
        }),
      )
    },
    async delete(remoteId) {
      await mutateThread(remoteId, (headers) =>
        client.chat.threads.delete({ threadId: remoteId, ...headers }),
      )
      clearRefusedOriginSend(remoteId)
    },
    async fetch(remoteId) {
      const snapshot = await client.chat.threads.get({ threadId: remoteId })
      const title = threadTitle(snapshot)
      rememberTitle(snapshot.thread, title)
      return toMetadata(snapshot.thread, title)
    },
    // This callback runs concurrently with sends; only runTurn writes titles.
    async generateTitle(remoteId, messages) {
      const snapshot = await client.chat.threads.get({ threadId: remoteId })
      const title = threadTitle(snapshot, messages)
      return createAssistantStream((controller) => {
        controller.appendText(title)
      })
    },
    unstable_useAdapters: useThreadAdapters,
  }
}

export function TheoremRuntimeProvider({
  projectId,
  threadId,
  onThreadIdChange,
  refreshVisible = true,
  children,
}: {
  projectId: string
  threadId: string | undefined
  onThreadIdChange: (threadId: string | undefined) => void
  refreshVisible?: boolean
  children: ReactNode
}) {
  const project = useRef(projectId)
  useEffect(() => {
    project.current = projectId
  }, [projectId])
  const adapter = useMemo(
    // The adapter reads the ref when it's called, never during render.
    // eslint-disable-next-line react-hooks/refs
    () => createThreadListAdapter(() => project.current),
    [],
  )
  const runtime = useRemoteThreadListRuntime({
    runtimeHook: useTheoremThreadRuntime,
    adapter,
    threadId,
    onThreadIdChange,
  })
  useEffect(() => {
    if (!refreshVisible) return
    let busy = false
    let activeId: string | undefined
    let pending: AbortController | undefined
    let cursor: RefreshCursor = {}
    const followSelection = () => {
      const id = runtime.threads.mainItem.getState().remoteId ?? undefined
      if (id === activeId) return
      pending?.abort()
      activeId = id
      cursor = {}
    }
    const refresh = async () => {
      followSelection()
      const id = activeId
      if (busy || !id || document.visibilityState !== 'visible') return
      const request = new AbortController()
      pending = request
      const active = () => !request.signal.aborted && document.visibilityState === 'visible'
      busy = true
      try {
        await refreshConversation(
          runtime.thread,
          () => theorem().chat.threads.get(
            { threadId: id },
            { abortSignal: request.signal, timeoutInSeconds: 10, maxRetries: 0 },
          ),
          cursor,
          active,
        )
      } catch {
        // A failed refresh leaves the last confirmed transcript intact.
      } finally {
        busy = false
        pending = undefined
      }
    }
    const visibility = () => {
      if (document.visibilityState === 'visible') void refresh()
      else pending?.abort()
    }
    const stop = runtime.threads.mainItem.subscribe(followSelection)
    const timer = setInterval(() => void refresh(), 3000)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      stop()
      clearInterval(timer)
      pending?.abort()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [runtime, refreshVisible])
  useKitClock()
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      {children}
      <Figures />
    </AssistantRuntimeProvider>
  )
}
