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
  AssistantRuntime,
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
  describeError,
  describeRunFailure,
  holdRefusedText,
  hasStatus,
  mutate,
  mutateThread,
  pendingSendKey,
  pendingSendHasOwner,
  pendingSendResponseStyle,
  sessionPageChanged,
  subscribeOwnerChange,
  recoverPendingSend,
  takeRefusedText,
  TERMINAL_RUN_EVENTS,
  theorem,
} from './client'
import type { Theorem } from './client'
import { chatAttachments, turnUploads } from './chat-attachments'
import { memoryMutate } from './memory'
import { theoremJson } from './passthrough'
import { isModelSetupFailure, RefusedSend } from './send-recovery'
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
import { cachedThreadTitle, isUntitledTitle, recoveredTitle, rememberTitle, threadTitle } from './thread-title'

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
import {
  isIncognitoTurn,
  isIsolatedChat,
  openSession,
  activeForkFor,
  adoptLocalThread,
  bindIsolationExit,
  chatIsolation,
  isolationOfMessage,
  keepPrivate,
  markIncognitoSessionLive,
  mayLeave,
  shareable,
  shouldSuppressLocalPersistence,
  memoryTurnOptions,
  noteIncognitoConflict,
  privateSession,
  useActiveMemoryFork,
  useIncognitoMode,
} from './memory-session'
import { dropSetAsideDrafts } from './conversation-recipient'
import { MEMORY_SETTINGS_KEY } from './memory-settings'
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

/**
 * Names an untitled thread after a normal turn the server has accepted, and
 * only from that turn's own words: an earlier message may have been private.
 * A title is not worth failing a send over, so a failure is left for the next.
 */
async function titleUntitledThread(
  threadId: string,
  messages: ChatModelRunOptions['messages'],
) {
  const client = theorem()
  const abortSignal = new AbortController().signal
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = await client.chat.threads.get({ threadId }, admissionReadOptions(abortSignal))
    const title = threadTitle({ thread: snapshot.thread, messages: [] }, messages.slice(-1))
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
}> {
  const user = messages.at(-1)
  if (!user || user.role !== 'user') return { messages, uploadIds: [] }
  const { messages: durable } = await theorem().chat.threads.get({ threadId }, admissionReadOptions(abortSignal))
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
  if (isUntitledTitle(snapshot.thread.title) && !recoveredTitle(snapshot.thread) &&
    !shouldSuppressLocalPersistence(threadId)) {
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

/**
 * Reads a chat again from what Theorem stored, once private messages have left
 * it. If anything else happens to the transcript meanwhile, it stays as it is.
 */
async function rebuildFromStored(
  thread: AssistantRuntime['thread'],
  remoteId: string | undefined,
) {
  if (!remoteId) return
  const before = thread.getState().messages
  const history = await durableHistory(remoteId).catch(() => undefined)
  const now = thread.getState()
  if (!history || history.runId || now.isRunning || now.messages !== before) return
  thread.import(history.repository)
}

type SavedSendState =
  | 'checking'
  | 'saved'
  | 'saved-readonly'
  | 'unconfirmed'
  | 'unconfirmed-readonly'
  | 'retrying'

const useSavedSends = create<Partial<Record<string, SavedSendState>>>(() => ({}))
const retryingSends = new Set<string>()

function noteSavedSend(threadId: string, state: SavedSendState | undefined) {
  useSavedSends.setState({ [threadId]: state })
}

export function useSavedSendStatus() {
  const threadId = useAuiState((state) => state.threadListItem.remoteId)
  return useSavedSends((state) => threadId ? state[threadId] : undefined)
}

type DurableHistory = Awaited<ReturnType<typeof durableHistory>>

function reportSavedSend(threadId: string, history?: DurableHistory, recorded = false) {
  const canRetry = pendingSendHasOwner(threadId)
  if (recorded || history?.snapshot.thread.pendingTurn) {
    noteSavedSend(threadId, canRetry ? 'saved' : 'saved-readonly')
  } else if (pendingSendKey(threadId)) {
    noteSavedSend(threadId, canRetry ? 'unconfirmed' : 'unconfirmed-readonly')
  } else {
    noteSavedSend(threadId, undefined)
  }
}

/** Retry a saved wire request once, only after an explicit action and a durable read. */
export async function retrySavedSend(threadId: string, signal = new AbortController().signal) {
  if (!pendingSendKey(threadId) || retryingSends.has(threadId)) return
  retryingSends.add(threadId)
  noteSavedSend(threadId, 'retrying')
  let history: DurableHistory | undefined
  let accepted = false
  try {
    history = await durableHistory(threadId, signal)
    // This snapshot can name a live run without proving which local request
    // created it. Follow it read-only and retain the local journal.
    if (history.snapshot.liveRun) {
      reportSavedSend(threadId, history)
      return { repository: history.repository, runId: history.snapshot.liveRun.runId }
    }

    const responseStyle = pendingSendResponseStyle(threadId)
    const runId = await recoverPendingSend(threadId, undefined, signal, true)
    if (!runId) return
    accepted = true
    consumePendingStyle(threadId, responseStyle)
    const latest = await durableHistory(threadId, signal).catch(() => undefined)
    const alreadySaved = latest?.snapshot.messages.some(
      (message) => message.role === 'assistant' && message.runId === runId,
    ) && latest.snapshot.thread.lastRun?.runId === runId
    return {
      repository: latest?.repository ?? history.repository,
      runId: alreadySaved ? undefined : runId,
    }
  } catch (error) {
    if (error instanceof RefusedSend) holdRefusedText(threadId, error.text, error.agent)
    throw error
  } finally {
    retryingSends.delete(threadId)
    if (accepted) noteSavedSend(threadId, undefined)
    else reportSavedSend(threadId, history)
  }
}

export function useRetrySavedSend() {
  const aui = useAui()
  return async () => {
    const { remoteId, id } = aui.threadListItem.getState()
    if (!remoteId || aui.thread().getState().isRunning) return
    try {
      const recovered = await retrySavedSend(remoteId)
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

/** Refused before anything was stored, so the words are still only here. */
const UNSTORED = new Set(['generative_models_disabled', 'incognito_fork_conflict'])

const refusedUnstored = (error: unknown) =>
  error instanceof TheoremError &&
  UNSTORED.has(
    String((error.body as { code?: unknown } | undefined)?.code ?? ''),
  )

/** Returns a refused turn's words to its composer, unless newer ones are there. */
function giveBack(
  composer: { getState: () => { text: string }; setText: (text: string) => void },
  messages: ChatModelRunOptions['messages'],
) {
  if (composer.getState().text.trim()) return
  const text = messages
    .at(-1)
    ?.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
  if (text) composer.setText(text)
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
        const { id, remoteId: existingId } = aui.threadListItem.getState()
        if (isIsolatedChat({ id, remoteId: existingId }))
          throw new Error('Files cannot be uploaded in an isolated chat.')
        const { remoteId } = await aui.threadListItem.initialize()
        if (isIsolatedChat({ id, remoteId }))
          throw new Error('Files cannot be uploaded in an isolated chat.')
        const { thread } = await theorem().chat.threads.get({
          threadId: remoteId,
        })
        return thread.projectId
      }),
    [aui],
  )
  return useMemo(() => ({ history, attachments }), [history, attachments])
}

interface IsolatedReceipts {
  scope: NonNullable<ReturnType<typeof chatIsolation>> | string
  messages: Map<number, { localId: string; messageId: string; digest: Uint8Array }>
}

const isolatedReceipts = new Map<string, IsolatedReceipts>()
useIncognitoMode.subscribe((current, previous) => {
  for (const [thread, session] of Object.entries(previous.sessions)) {
    if (current.sessions[thread] !== session) isolatedReceipts.delete(thread)
  }
})
useActiveMemoryFork.subscribe((current, previous) => {
  for (const [thread, fork] of Object.entries(previous.byThread)) {
    if (current.byThread[thread] !== fork) isolatedReceipts.delete(thread)
  }
})
subscribeOwnerChange(() => isolatedReceipts.clear())
if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => isolatedReceipts.clear())

/** An isolated turn only addresses messages acknowledged by the same session. */
async function* runIsolatedTurn(
  threadId: string,
  options: ChatModelRunOptions,
  turn: { incognito: boolean; memoryForkId?: string; model?: unknown },
  accepted?: () => void,
): AsyncGenerator<ChatModelRunResult, void> {
  const user = options.messages.at(-1)
  if (user?.role !== 'user') throw new Error('A Theorem turn must end with a user message')
  const { abortSignal } = options
  const session = openSession(threadId)
  const currentFork = () => activeForkFor(useActiveMemoryFork.getState(), threadId)
  const fork = currentFork()
  const scope = turn.incognito
    ? session ?? 'incognito:request'
    : fork ?? `fork:${turn.memoryForkId}`
  const stillOpen = () => !sessionPageChanged() && session === openSession(threadId) &&
    fork === currentFork()
  const held = isolatedReceipts.get(threadId)
  const receipts: IsolatedReceipts = held?.scope === scope
    ? held
    : { scope, messages: new Map() }
  const slot = options.messages.length - 1
  const known = receipts.messages.get(slot)
  const text = user.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join('\n')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  const repeat = known?.localId === user.id && digest.every((byte, index) => byte === known.digest[index])
  const path = known
    ? `/api/chat/v1/messages/${encodeURIComponent(known.messageId)}/${repeat ? 'retry' : 'edit'}`
    : `/api/chat/v1/threads/${encodeURIComponent(threadId)}/messages`
  const response = await memoryMutate((headers) => {
    abortSignal.throwIfAborted()
    if (!stillOpen()) throw new Error('The isolated chat session ended before sending.')
    if (turn.incognito && session !== undefined) markIncognitoSessionLive(threadId)
    return theoremJson<{ record: { messageId: string }; run: { runId: string } }>(path, {
      method: 'POST',
      // This route's common admission accepts a revision header. Isolated
      // turns never compare or write a durable chat revision.
      headers: { ...headers, 'If-Match': '0' },
      signal: abortSignal,
      body: {
        ...(known ? {} : { branchId: 'main' }),
        ...(repeat ? {} : { text }),
        ...(turn.incognito ? { incognito: true } : {}),
        ...(turn.memoryForkId ? { memoryForkId: turn.memoryForkId } : {}),
        ...(turn.model ? { model: turn.model } : {}),
      },
    })
  })
  if (abortSignal.aborted || !stillOpen()) return
  const { runId } = response.run
  // A turn here replaces the branch below it. A new follow-up has no receipt yet.
  for (const index of receipts.messages.keys()) {
    if (index > slot) receipts.messages.delete(index)
  }
  receipts.messages.set(slot, { localId: user.id, messageId: response.record.messageId, digest })
  isolatedReceipts.set(threadId, receipts)
  accepted?.()
  noteLiveRun(threadId, runId)
  try {
    yield { metadata: { custom: { theoremRunId: runId, theoremCursor: 0 } } }
    for await (const step of tailRun(runId, abortSignal)) {
      if (!stillOpen()) return
      yield step
    }
  } finally {
    if (useLiveRuns.getState()[threadId] === runId) noteLiveRun(threadId, undefined)
  }
}

/**
 * Runs one assistant-ui turn through the SDK adapter or the isolated session.
 * Edits and regenerates of durable chats align with the saved branch first.
 */
export async function* runTurn(
  threadId: string,
  options: ChatModelRunOptions,
  turnOptions?: TurnOptions,
  accepted?: () => void,
): AsyncGenerator<ChatModelRunResult, void> {
  const signal = options.abortSignal
  const custom = options.runConfig.custom ?? {}
  const configured = custom.theoremTurnOptions
  const turn = { ...turnOptions, ...(configured && typeof configured === 'object' ? configured : {}) } as {
    model?: unknown; memoryForkId?: unknown
  }
  const incognito = isIncognitoTurn(threadId, turnOptions, configured)
  const memoryForkId = typeof turn.memoryForkId === 'string' ? turn.memoryForkId : undefined
  const asked = options.messages.findLast((message) => message.role === 'user')?.id
  const origin = isolationOfMessage(asked)
  if (origin !== undefined && (
    !mayLeave(asked, threadId) ||
    (typeof origin === 'number' ? !incognito : memoryForkId !== origin.forkId)
  )) return
  if (incognito || memoryForkId) {
    yield* runIsolatedTurn(threadId, options, { incognito, memoryForkId, model: turn.model }, accepted)
    return
  }
  if (pendingSendKey(threadId)) {
    const history = await durableHistory(threadId, signal).catch(() => undefined)
    reportSavedSend(threadId, history)
    throw new Error('Use Retry saved send to finish the previous message.')
  }
  runFailures.delete(threadId)
  let titled: Promise<void> | undefined
  const admitted = () => {
    accepted?.()
    titled = titleUntitledThread(threadId, shareable(options.messages, threadId)).catch(() => undefined)
  }
  const durableMessages = options.messages.filter((message) => isolationOfMessage(message.id) === undefined)
  const { messages, uploadIds } = await recoverAdmission(
    () => alignWithDurableBranch(threadId, durableMessages, signal),
    signal,
  )
  // The adapter retains SDK message identity across runs; model and surface
  // options belong to this invocation, even when another surface opened it.
  const result = chatAdapterFor(threadId).run({
    ...options,
    messages,
    runConfig: {
      ...options.runConfig,
      custom: {
        ...custom,
        theoremTurnOptions: {
          ...turnOptions,
          ...(configured && typeof configured === 'object' ? configured : {}),
          ...(uploadIds.length ? { uploadIds } : {}),
        },
      },
    },
  })
  if (!(Symbol.asyncIterator in result)) {
    const step = await result
    admitted()
    yield step
    await titled
    return
  }
  let runId: string | undefined
  let didAccept = false
  try {
    for await (const step of result) {
      const custom = step.metadata?.custom as
        { theoremRunId?: string } | undefined
      runId = custom?.theoremRunId ?? runId
      if (!didAccept && runId) {
        noteLiveRun(threadId, runId)
        admitted()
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
      admitted()
      yield* resumeLiveRun(history.snapshot.liveRun.runId, signal, threadId, true)
      return
    }
    const message = recorded
      ? describeError(error)
      : history?.snapshot.thread.pendingTurn
        ? 'A message was saved and is waiting to start.'
        : 'The connection dropped before Theorem confirmed the send.'
    throw new Error(pendingSendHasOwner(threadId)
      ? `${message} Use Retry saved send to continue.`
      : message,
      { cause: error },
    )
  } finally {
    // A stop ends the stream without a terminal event.
    noteLiveRun(threadId, undefined)
    await titled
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
          // Read now: the message belongs to the session it was submitted in.
          // Every send, retry, regenerate, edit and queued message of this chat
          // passes here, so this is where a private one is held to its session.
          const isolation = chatIsolation(localId, existingId)
          const session = privateSession(localId, existingId)
          const asked = options.messages.findLast((message) => message.role === 'user')?.id
          if (isolation !== undefined) keepPrivate([asked, options.unstable_assistantMessageId], isolation)
          if (!mayLeave(asked, localId, existingId)) return
          const recipient = agentTurnOptions(existingId ?? localId, localId)
          // Which runtime the turn runs on is read here too, before any await.
          const runtime = chosenRuntime(useChosenRuntime.getState(), existingId ?? localId, localId)
          const draft = recipientDraftKey(localId, recipient.agent ?? null)
          const composerRefs = given ?? (options.runConfig.custom?.theoremRunInput === true
            ? [] : useComposerReferences.getState().forDraft(draft))
          const inSpaces =
            typeof window !== 'undefined' &&
            window.location.pathname.startsWith('/spaces')
          const plannedIsolation = isolation !== undefined
          const fromSpaces =
            inSpaces &&
            !plannedIsolation &&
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
          if (!plannedIsolation) {
            await saveThreadGeneration(remoteId)
            await saveThreadAccess(remoteId)
            await conversationStyleSettled(remoteId)
          }
          // Theorem adds nothing; an agent runtime names the exact session this turn goes to.
          const acp = plannedIsolation || runtime === 'theorem'
            ? {}
            : await acpTurnOptions(remoteId, runtime, queryClient)
          const style = styleTurnOptions(remoteId)
          // The composer's model pick; read at each send, so switching mid-thread takes effect.
          const custom = options.runConfig.custom ?? {}
          const configured = custom.theoremTurnOptions as Record<string,unknown> | undefined
          // The composer's context, Web/Permission access policy, Plan and Code mode toggles, client surface and connection choice, read at each send like the model pick.
          // The skills picked in the draft ride as structured ids, so the harness loads them.
          // Nothing typed in a session that has since ended goes out, as anything.
          if (session && await session.over()) return
          if (options.abortSignal.aborted || sessionPageChanged()) return
          if (chatIsolation(localId, remoteId) !== isolation || !mayLeave(asked, localId, remoteId)) return
          const draftText = options.messages.at(-1)?.content.map((part) => part.type === 'text' ? part.text : '').join('\n') ?? ''
          const projectId = useShell.getState().projectId
          // An agent's own session decides these; see OnlyOnTheorem.
          const access = runtime === 'theorem' ? accessTurnOptions(remoteId, projectId) : {}
          const added = {...(references.length ? {contextReferences:references} : {}),...access,...planningTurnOptions(localId,remoteId),...codingTurnOptions(localId,remoteId),...memoryTurnOptions(localId,remoteId,false),...clientSurfaceTurnOptions(),...connectionTurnOptions(localId,remoteId),...skillTurnOptions(draftText),...generationTurnOptions(remoteId),...recipient,...acp,...style}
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
          if (refusedUnstored(error)) {
            // The setting may have changed under this page.
            void queryClient?.invalidateQueries({ queryKey: MEMORY_SETTINGS_KEY })
            const { id, remoteId } = aui.threadListItem.getState()
            const asked = options.messages.findLast((message) => message.role === 'user')?.id
            if (mayLeave(asked, id, remoteId)) giveBack(runtime.thread.composer, options.messages)
          }
          const thread = aui.threadListItem.getState()
          noteIncognitoConflict(error, thread.remoteId ?? thread.id)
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
  // Leaving an isolated session takes its turns and its unsent draft out of the chat.
  useEffect(() => bindIsolationExit(
    runtime,
    () => {
      const { id, remoteId } = aui.threadListItem.getState()
      return { localId: id, remoteId }
    },
    () => {
      const { id } = aui.threadListItem.getState()
      useComposerReferences.getState().dropConversation(id)
      dropSetAsideDrafts(id)
    },
    () => void rebuildFromStored(runtime.thread, aui.threadListItem.getState().remoteId),
  ), [aui, runtime])
  // A new chat can get its durable id before any send (an attachment upload creates the thread); Plan and Code mode move with it then, so the chip shows what the next send asks for.
  useEffect(() => {
    const follow = () => {
      const { id, remoteId } = aui.threadListItem.getState()
      if (remoteId && remoteId !== id) {
        useChosenAgent.getState().adopt(id, remoteId)
        useChosenRuntime.getState().adopt(id, remoteId)
        usePlanning.getState().adopt(id, remoteId)
        useCodeMode.getState().adopt(id, remoteId)
        useIncognitoMode.getState().adopt(id, remoteId)
        useActiveMemoryFork.getState().adopt(id, remoteId)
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
      const isolation = chatIsolation(localId)
      try {
        const created = await mutate((headers) =>
          client.chat.threads.create({ projectId: activeProject(), ...headers }),
        )
        // An attachment upload can create the thread before its first turn.
        holdPendingStyle(localId, created.record.threadId)
        if (chatIsolation(localId) === isolation) adoptLocalThread(localId, created.record.threadId, true)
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
    },
    async fetch(remoteId) {
      const snapshot = await client.chat.threads.get({ threadId: remoteId })
      const title = threadTitle(snapshot)
      rememberTitle(snapshot.thread, title)
      return toMetadata(snapshot.thread, title)
    },
    // This callback runs concurrently with sends; only runTurn writes titles.
    async generateTitle(remoteId, messages) {
      // An isolated reply neither changes the saved title nor reloads saved history.
      const isolated = isIsolatedChat({ id: remoteId })
      const title = isolated
        ? cachedThreadTitle(remoteId) ?? 'New chat'
        : threadTitle(await client.chat.threads.get({ threadId: remoteId }), shareable(messages, remoteId))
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
      if (busy || !id || isIsolatedChat({ id }) || document.visibilityState !== 'visible') return
      const request = new AbortController()
      pending = request
      const active = () => !request.signal.aborted && !isIsolatedChat({ id }) &&
        document.visibilityState === 'visible'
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
    const stopIsolatedRead = () => {
      if (activeId && isIsolatedChat({ id: activeId })) pending?.abort()
    }
    const stopIncognito = useIncognitoMode.subscribe(stopIsolatedRead)
    const stopFork = useActiveMemoryFork.subscribe(stopIsolatedRead)
    const timer = setInterval(() => void refresh(), 3000)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      stop()
      stopIncognito()
      stopFork()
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
