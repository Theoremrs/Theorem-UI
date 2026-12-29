// SOURCING: bun:test over the durable thread's history adapter and turn runner
// with the real SDK client and send recovery. fetch is stubbed, as no Theorem is
// running.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import {
  replaceStorageMethod,
  saveProperty,
} from '../../../test/restore-property'
import { defaultDirectiveFormatter, useAui, useAuiState } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConversationRecipientProvider, useConversationRecipient } from './conversation-recipient'
import { organizationAgentsKey, recipientDraftKey, reconcileChosenAgent, useChosenAgent } from './organization-agents'
import { toastManager } from '@/components/coss/toast'
import { TheoremError } from '@theoremharness/sdk'
import type { ChatModelRunOptions, ChatModelRunResult } from '@assistant-ui/react'
import { act, createElement, useEffect, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { ComposerSavedSend } from '@/components/chat/composer-saved-send'
import { useComposerReferences } from '@/components/chat/composer-references'
import { usePlanning } from '@/components/chat/composer-tools'
import {
  useAccessDefaults,
  useAccessOverrides,
  useProjectAccess,
} from './access'
import { usePendingStyle } from './response-styles'
import {
  acpTurnOptions,
  chosenRuntimeEntry,
  ensureAcpBinding,
  useChosenRuntime,
} from './agent-runtime'
import { usePickedModels } from './models'
import {
  bootstrap,
  startSessionPage,
  sessionPageChanged,
  cachedCsrfToken,
  clearRefusedOriginSend,
  clearSessionOnSignOut,
  confirmCurrentSession,
  holdRefusedOriginSend,
  matchesCurrentSession,
  mutateThread,
  pendingSendKey,
  pendingSendText,
  pendingOrigin,
  pendingSendRequest,
  recoverPendingSend,
  subscribeSessionOwner,
  takeRefusedText,
  theorem,
} from './client'
import { signOut } from './sign-in'
import { useToolSelections } from './tool-selection'
import {
  TheoremRuntimeProvider,
  clearRefusedOriginSends,
  createHistoryAdapter,
  currentRefusal,
  createThreadListAdapter,
  dismissRefusedOriginSend,
  runTurn,
  retrySavedSend,
  tailRun,
  draftedPlan,
} from './runtime'
import { createSideChatModel } from '../workbench/conversation/side-chat-model'
import { ORIGIN_METADATA } from './message-origin'

type Send = {
  key: string
  text: string
  agent?: string
  contextReferences?: Array<unknown>
  capabilityScope?: string[]
  webResearch?: boolean
  planning?: boolean
  toolSelection?: { connections: string[]; tools?: string[] }
  skills?: { ids: string[] }
  model?: { provider: string; model: string }
  executionMode?: string
  responseStyle?: string
  uploadIds?: string[]
  acpBinding?: { agentId: string; sessionId: string }
  regime?: string
  workspaceId?: string
  responseDetail?: string
  effort?: string
  maxOutputTokens?: number
  runBudget?: { maxOutputTokens?: number; maxSteps?: number }
  origin?: unknown
}

let sends: Send[] = []
/** What GET /api/chat/v1/acp/agents answers, the sessions it lists, and the starts it received. */
let acpAgents: Array<{ agentId: string; label: string; available: boolean; unavailableReason?: string }> = []
let acpSessions: Array<Record<string, unknown>> = []
/** Xanadu rosters by thread; `null` answers 500. Absent is not served. */
const threadRosters = new Map<string, Record<string, unknown> | null>()
let acpStarts: Array<Record<string, unknown>> = []
let acpRequests: string[] = []
let acpStartDelay = 0
let bootstrapFailures = 0
let bootstrapStatus: number | undefined
let heldBootstrap: Promise<Response> | undefined
let bootstrapRequests = 0
let bootstrapTokens: string[] = []
let bootstrapPrincipal = 'person'
let deleteShouldFail = false
let threadRefusals: Response[] = []
let storedPendingText: string | undefined
let pendingTextOnSend: string | undefined
let liveRunOnSend: string | undefined
let threadOperations: string[] = []
let wireSends: Array<{ csrf: string | null; key: string | null; revision: string | null; body: string }> = []
/** Sends whose reply is lost after Theorem received them. */
let lostReplies = 0
/** How the next sends are answered, in place of a run. */
let answers: Array<Response | Promise<Response>> = []
/** The run a thread's snapshot says is live. */
let liveRunId: string | undefined
const titleThreads = new Map<string, { title: string; revision: number; text: string }>()
const inaccessibleTitles = new Set<string>()
let titleEvents: string[] = []
let concurrentTitle: string | undefined
let titleReads: string[] = []
let foregroundCreateId: string | undefined
/** The event streams the next runs answer with; a run past them answers with `closedRun`. */
let runEvents: string[] = []
/** Optional custom responses for `/events` (for open streams, errors, or partial drops). */
let runEventHandlers: Array<
  (url: URL, signal: AbortSignal) => Response | Promise<Response>
> = []
/** Optional responses for `GET /api/chat/v1/runs/:runId` snapshots. */
let runSnapshotHandlers: Array<
  (url: URL, runId: string) => Response | Promise<Response>
> = []
/** Recorded `/events` requests (runId + after_seq). */
let eventRequests: Array<{ runId: string; afterSeq: string | null }> = []
/** Recorded `/cancel` calls by runId. */
let cancels: string[] = []

function titleSnapshot(threadId: string) {
  const saved = titleThreads.get(threadId)!
  return {
    thread: { threadId, projectId: 'project', title: saved.title, revision: saved.revision, status: 'regular', selectedBranchId: 'branch-1', lastMessageAtMs: saved.text ? 1000 : undefined },
    messages: saved.text ? [{ messageId: 'first-user', role: 'user', parts: [{ partId: 'text-1', type: 'text', payload: { text: saved.text } }] }] : [],
  }
}

const revisionConflict = () =>
  Response.json(
    {
      code: 'chat_revision_conflict',
      title: 'The chat changed before this mutation was committed',
      detail: 'chat revision conflict: expected 1, current 2',
    },
    { status: 409 },
  )

const closedRun = [
  {
    seq: 1,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: { part: { partId: 'p1', type: 'text', text: 'Answered' } },
  },
  { seq: 2, sourceEventType: 'RUN.CLOSED', payload: {} },
]
  .map((event) => `data: ${JSON.stringify(event)}\n\n`)
  .join('')

/** Native journal metadata shares the SSE stream without becoming message content. */
function runWithRequestCapture(runId: string) {
  return [
    {
      seq: 1,
      kind: 'message',
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part: { partId: 'p1', type: 'text', text: 'Before the capture' } },
    },
    {
      seq: 2,
      kind: 'run',
      sourceEventType: 'CHAT.MODEL.REQUEST',
      payload: {
        schema: 'theorem.chat.model-request-capture/v1',
        request: {
          requestId: 'capture-metadata-only',
          provider: 'deepseek',
          model: 'deepseek-chat',
          capturedAtMs: 1_000,
          bodyBytes: 100,
          capturedBytes: 100,
          bodyHash: 'capture-metadata-hash',
          completeness: 'complete',
          capturePoint: 'before_send',
          exclusions: [],
          messageCount: 2,
          toolCount: 1,
        },
      },
    },
    {
      seq: 3,
      kind: 'message',
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part: { partId: 'p1', type: 'text', text: 'After the capture' } },
    },
    { seq: 4, kind: 'run', sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
    .map((event) => `event: run.event\nid: ${event.seq}\ndata: ${JSON.stringify({
      schema: 'theorem-chat/1',
      runId,
      ...event,
      stateHashAfter: `state-${event.seq}`,
      idempotencyKey: `event-${event.seq}`,
    })}\n\n`)
    .join('')
}

/** A run that answers by drafting a plan: a finished `draft_plan` call. */
const draftingRun = [
  {
    seq: 1,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: {
      part: {
        partId: 'call-1',
        type: 'tool_call',
        toolCallId: 'plan-call',
        toolName: 'draft_plan',
        safeArguments: {},
      },
    },
  },
  {
    seq: 2,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: {
      part: {
        partId: 'result-1',
        type: 'tool_result',
        toolCallId: 'plan-call',
        toolName: 'draft_plan',
        safeOutput: { planId: 'plan:1' },
        status: 'completed',
      },
    },
  },
  { seq: 3, sourceEventType: 'RUN.CLOSED', payload: {} },
]
  .map((event) => `data: ${JSON.stringify(event)}\n\n`)
  .join('')

async function theoremApi(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init)
  const url = new URL(request.url)
  const path = url.pathname
  if (path.endsWith('/bootstrap')) {
    bootstrapRequests++
    if (heldBootstrap) {
      const held = heldBootstrap
      heldBootstrap = undefined
      return held
    }
    if (bootstrapStatus !== undefined) {
      const status = bootstrapStatus
      bootstrapStatus = undefined
      return Response.json({ code: 'unauthorized' }, { status })
    }
    if (bootstrapFailures > 0) {
      bootstrapFailures--
      return Response.json({ code: 'store_not_ready' }, { status: 503 })
    }
    return Response.json({ csrfToken: bootstrapTokens.shift() ?? 'csrf', tenantId: 't', principalId: bootstrapPrincipal })
  }
  const rosterThread = /^\/api\/xanadu\/v1\/threads\/([^/]+)\/roster$/.exec(path)?.[1]
  if (rosterThread) {
    const served = threadRosters.get(rosterThread)
    if (served) return Response.json(served)
    return Response.json({ code: 'refused' }, { status: served === null ? 500 : 404 })
  }
  if (path.includes('/api/chat/v1/acp/')) {
    acpRequests.push(`${request.method} ${path.split('/api/chat/v1')[1]}`)
    if (path.endsWith('/acp/agents')) return Response.json({ agents: acpAgents })
    if (path.endsWith('/acp/sessions') && request.method === 'GET') return Response.json({ sessions: acpSessions })
    if (path.endsWith('/acp/sessions') && request.method === 'POST') {
      const body = (await request.json()) as Record<string, unknown>
      acpStarts.push(body)
      if (acpStartDelay) await Bun.sleep(acpStartDelay)
      return Response.json({
        agentId: body.agentId, sessionId: `acp-session-${acpStarts.length}`, available: true,
        projectId: body.projectId, workspaceId: `ws-${acpStarts.length}`,
      })
    }
  }
  if (path.endsWith('/events')) {
    const match = /\/runs\/([^/]+)\/events$/.exec(path)
    eventRequests.push({
      runId: match?.[1] ?? '',
      afterSeq: url.searchParams.get('after_seq'),
    })
    const handler = runEventHandlers.shift()
    if (handler) return handler(url, request.signal)
    return new Response(runEvents.shift() ?? closedRun, {
      headers: { 'content-type': 'text/event-stream' },
    })
  }
  if (path.endsWith('/cancel') && request.method === 'POST') {
    const match = /\/runs\/([^/]+)\/cancel$/.exec(path)
    cancels.push(match?.[1] ?? '')
    return Response.json({ runId: match?.[1] ?? '', cancelled: true })
  }
  const runSnapshotMatch = /\/api\/chat\/v1\/runs\/([^/]+)$/.exec(path)
  if (runSnapshotMatch && request.method === 'GET') {
    const handler = runSnapshotHandlers.shift()
    if (handler) return handler(url, runSnapshotMatch[1]!)
  }
  if (path.endsWith('/projects/project/uploads') && request.method === 'POST')
    return Response.json({ record: { uploadId: 'upload-1' } }, { status: 201 })
  if (path.endsWith('/messages') && request.method === 'POST') {
    threadOperations.push('send')
    titleEvents.push(`send:${request.headers.get('If-Match')}`)
    const body = await request.text()
    wireSends.push({
      csrf: request.headers.get('x-csrf-token'),
      key: request.headers.get('idempotency-key'),
      revision: request.headers.get('if-match'),
      body,
    })
    const { text, agent, capabilityScope, webResearch, planning, toolSelection, skills, model, executionMode, ...limits } =
      JSON.parse(body) as Omit<Send, 'key'>
    sends.push({
      key: request.headers.get('Idempotency-Key') ?? '',
      text,
      ...(agent ? { agent } : {}),
      ...(capabilityScope ? { capabilityScope } : {}),
      ...(webResearch !== undefined ? { webResearch } : {}),
      ...(planning !== undefined ? { planning } : {}),
      ...(toolSelection ? { toolSelection } : {}),
      ...(skills ? { skills } : {}),
      ...(limits.acpBinding ? { acpBinding: limits.acpBinding } : {}),
      ...(model ? { model } : {}),
      ...(executionMode ? { executionMode } : {}),
      ...Object.fromEntries(
        ['responseStyle', 'uploadIds', 'responseDetail', 'effort', 'maxOutputTokens', 'runBudget', 'regime', 'workspaceId', 'origin', 'contextReferences'].flatMap((field) =>
          field in limits ? [[field, (limits as Record<string, unknown>)[field]]] : [],
        ),
      ),
    })
    if (pendingTextOnSend) {
      storedPendingText = pendingTextOnSend
      pendingTextOnSend = undefined
    }
    if (liveRunOnSend) {
      liveRunId = liveRunOnSend
      liveRunOnSend = undefined
    }
    if (lostReplies > 0) {
      lostReplies -= 1
      throw new TypeError('Network disconnected')
    }
    return (
      answers.shift() ??
      Response.json(
        { record: { messageId: 'message-1' }, run: { runId: 'run-1' } },
        { status: 201 },
      )
    )
  }
  if (path.endsWith('/projects')) return Response.json({ items: [] })
  if (foregroundCreateId && path.endsWith('/threads') && request.method === 'POST') {
    threadOperations.push('create')
    return Response.json({ record: { threadId: foregroundCreateId } }, { status: 201 })
  }
  if (path.endsWith('/threads')) return Response.json({ items: [...titleThreads.keys()].map((id) => titleSnapshot(id).thread) })
  const threadId = path.split('/').pop()!
  if (request.method === 'GET') {
    threadOperations.push('read')
    const failure = threadRefusals.shift()
    if (failure) return failure
  }
  if (request.method === 'DELETE' && /\/api\/chat\/v1\/threads\/[^/]+$/.test(path)) {
    if (deleteShouldFail) {
      return Response.json({ code: 'store_not_ready' }, { status: 503 })
    }
    return Response.json({ deleted: true })
  }
  if (inaccessibleTitles.has(threadId)) return Response.json({ code: 'forbidden' }, { status: 403 })
  if (titleThreads.has(threadId)) {
    if (request.method === 'PATCH') {
      titleEvents.push(`title:${request.headers.get('If-Match')}`)
      const saved = titleThreads.get(threadId)!
      if (concurrentTitle) {
        saved.title = concurrentTitle
        saved.revision += 1
        concurrentTitle = undefined
        return revisionConflict()
      }
      const body = await request.json() as { title: string }
      saved.title = body.title
      saved.revision += 1
      return Response.json({ record: titleSnapshot(threadId).thread })
    }
    titleReads.push(threadId)
    return Response.json(titleSnapshot(threadId))
  }
  return Response.json({
    thread: {
      threadId: path.split('/').pop(),
      projectId: 'project',
      status: 'regular',
      selectedBranchId: 'branch-1',
      revision: storedPendingText ? 2 : 1,
      ...(storedPendingText ? { pendingTurn: {
        messageId: 'saved-user-turn', branchId: 'branch-1', receiptId: 'saved-receipt', createdAtMs: 1000,
      } } : {}),
    },
    messages: storedPendingText ? [{
      messageId: 'saved-user-turn', role: 'user', createdAtMs: 1000,
      parts: [{ partId: 'saved-text', type: 'text', payload: { text: storedPendingText } }],
    }] : [],
    ...(liveRunId ? { liveRun: { runId: liveRunId } } : {}),
  })
}

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let fetchSpy: ReturnType<typeof spyOn>
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
    theoremApi as typeof fetch,
  )
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(() => {
  sends = []
  acpAgents = [
    { agentId: 'claude', label: 'Claude Code', available: false, unavailableReason: 'provider_login_unavailable_on_host' },
    { agentId: 'codex', label: 'Codex', available: true },
  ]
  acpSessions = []
  threadRosters.clear()
  acpStarts = []
  acpRequests = []
  acpStartDelay = 0
  useChosenRuntime.setState({ chosen: {} })
  bootstrapFailures = 0
  bootstrapRequests = 0
  bootstrapTokens = []
  bootstrapPrincipal = 'person'
  threadRefusals = []
  storedPendingText = undefined
  pendingTextOnSend = undefined
  liveRunOnSend = undefined
  threadOperations = []
  wireSends = []
  lostReplies = 0
  answers = []
  liveRunId = undefined
  titleThreads.clear()
  inaccessibleTitles.clear()
  titleEvents = []
  concurrentTitle = undefined
  titleReads = []
  foregroundCreateId = undefined
  runEvents = []
  runEventHandlers = []
  runSnapshotHandlers = []
  eventRequests = []
  cancels = []
  useAccessDefaults.setState({ defaults: {}, onServer: undefined, saved: undefined })
  useProjectAccess.setState({ byProject: {} })
  useAccessOverrides.setState({ byThread: {}, unsaved: {} })
  usePlanning.setState({ byThread: {} })
  useToolSelections.setState({ byThread: {} })
  usePendingStyle.setState({ drafts: {}, held: {} })
})
afterEach(cleanup)

/** A thread with a send saved for recovery, because its reply was lost. */
async function threadWithLostSend(text = 'Hello') {
  const threadId = `thread-${crypto.randomUUID()}`
  await bootstrap(true)
  lostReplies = 1
  await mutateThread(threadId, (headers) =>
    theorem().chat.messages.send({
      ...headers,
      threadId,
      branchId: 'branch-1',
      text,
    }),
  ).catch(() => undefined)
  expect(pendingSendKey(threadId)).toBeDefined()
  return threadId
}

const options = (text: string) =>
  ({
    messages: [
      {
        id: 'local-user',
        role: 'user',
        content: [{ type: 'text', text }],
        attachments: [],
      },
    ],
    abortSignal: new AbortController().signal,
    runConfig: {},
  }) as unknown as ChatModelRunOptions

async function drain(steps: AsyncIterable<unknown>) {
  for await (const _ of steps) {
    /* consume */
  }
}

/** Loads on one adapter and resumes on another, as assistant-ui may. */
async function loaded(threadId: string) {
  const repository = await createHistoryAdapter(() => threadId).load()
  const resume = createHistoryAdapter(() => threadId).resume?.(options(''))
  return { repository, resume: resume ?? (async function* () {})() }
}

test('a passive reload keeps a saved request for an explicit retry', async () => {
  const threadId = await threadWithLostSend()
  answers = [revisionConflict()]

  const { repository, resume } = await loaded(threadId)
  expect(repository.unstable_resume).toBeUndefined()
  await drain(resume)
  expect(sends).toHaveLength(1)
  expect(takeRefusedText(threadId)).toBeUndefined()

  await expect(retrySavedSend(threadId)).rejects.toMatchObject({ statusCode: 409 })
  expect(takeRefusedText(threadId)).toBe('Hello')
  expect(pendingSendKey(threadId)).toBeUndefined()
})

test('an explicit retry with no verdict retains its journal', async () => {
  const threadId = await threadWithLostSend()
  answers = [Response.json({ code: 'rate_limited' }, { status: 429 })]
  await expect(retrySavedSend(threadId)).rejects.toThrow()
  expect(takeRefusedText(threadId)).toBeUndefined()
  expect(pendingSendKey(threadId)).toBeDefined()
})

for (const entry of ['normal send', 'reload/resume'] as const) {
  test(`${entry} continues through model-request metadata without rendering it`, async () => {
    const threadId = `capture-events-${crypto.randomUUID()}`
    const runId = entry === 'normal send' ? 'run-1' : 'run-live'
    runEvents.push(runWithRequestCapture(runId))
    if (entry === 'reload/resume') liveRunId = runId

    const stream = entry === 'normal send'
      ? runTurn(threadId, options('Hello'))
      : (await loaded(threadId)).resume
    const steps: ChatModelRunResult[] = []
    for await (const step of stream) steps.push(step)

    expect(steps.some((step) => step.content?.some(
      (part) => part.type === 'text' && part.text === 'Before the capture',
    ))).toBe(true)
    expect(steps.at(-1)).toMatchObject({
      content: [{ type: 'text', text: 'After the capture' }],
      status: { type: 'complete', reason: 'stop' },
    })
    expect(JSON.stringify(steps)).not.toContain('capture-metadata-only')
    expect(JSON.stringify(steps)).not.toContain('capture-metadata-hash')
    expect(JSON.stringify(steps)).not.toContain('CHAT.MODEL.REQUEST')
    expect(sends).toHaveLength(entry === 'normal send' ? 1 : 0)
  })
}

test('a reload reattaches to the run left live', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  liveRunId = 'run-live'

  const { repository, resume } = await loaded(threadId)

  expect(repository.unstable_resume).toBe(true)
  const steps: unknown[] = []
  for await (const step of resume) steps.push(step)
  expect(JSON.stringify(steps)).toContain('Answered')
})

test('tailRun names the durable assistant message only once the run persists it', async () => {
  // The live path: parts stream under an assistant-ui local id; the
  // CHAT.MESSAGE.PERSISTED event adds the server's saved message id. An
  // open before that would aim at a synthetic id, so the durable name is
  // absent until the event arrives — and matches what history carries.
  runEvents = [
    [
      {
        seq: 1,
        sourceEventType: 'CHAT.MESSAGE.PART',
        payload: {
          part: {
            type: 'citation',
            partId: 'cite-live-1',
            sourceId: 'chatsource:retained:source:first',
            sourceKind: 'web_read',
            provenance: {
              url: 'https://example.com/shared',
              excerpt: 'Passage from the first fetch.',
            },
          },
        },
      },
      {
        seq: 2,
        sourceEventType: 'CHAT.MESSAGE.PERSISTED',
        payload: { messageId: 'chatmsg_live-1', role: 'assistant', textHash: 'h' },
      },
      { seq: 3, sourceEventType: 'RUN.CLOSED', payload: {} },
    ]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join(''),
  ]
  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun(
    'run-live-cite',
    new AbortController().signal,
  ))
    steps.push(step)
  // Streaming steps before the persist carry no durable message name.
  expect(steps[0]?.metadata?.custom).not.toHaveProperty('theoremMessageId')
  // The persist event yields a metadata step with the server's id, and the
  // closing steps keep naming it.
  const named = steps.filter((step) =>
    Object.hasOwn(step.metadata?.custom ?? {}, 'theoremMessageId'),
  )
  expect(named.length).toBeGreaterThan(0)
  for (const step of named)
    expect(step.metadata?.custom?.theoremMessageId).toBe('chatmsg_live-1')
  // The citation part survived; its stored part id rides the projection
  // only once the SDK release carries Theorem's part-ID preservation
  // (unpublished today — the vendored alpha hydrates without it, so the
  // UI open control stays absent until that release lands, never guessing
  // a part).
  const last = steps.at(-1)!
  expect(last.status?.type).toBe('complete')
  expect(last.content?.some((part) => part.type === 'data')).toBe(true)
})

test('a send after a refused explicit retry goes out as the new turn', async () => {
  const threadId = await threadWithLostSend()
  answers = [revisionConflict()]
  await expect(retrySavedSend(threadId)).rejects.toThrow()

  let accepted = 0
  await drain(runTurn(threadId, options('Hello'), undefined, () => { accepted++ }))
  expect(accepted).toBe(1)

  const [lost, replay, fresh] = sends
  expect(sends.map((send) => send.text)).toEqual(['Hello', 'Hello', 'Hello'])
  expect(replay?.key).toBe(lost?.key ?? '')
  expect(fresh?.key).not.toBe(lost?.key)
  expect(pendingSendKey(threadId)).toBeUndefined()
})

test('replaying a saved send requires its own action even with identical draft text', async () => {
  const threadId = await threadWithLostSend()
  await expect(drain(runTurn(threadId, options('Hello')))).rejects.toThrow('Retry saved send')
  await expect(drain(runTurn(threadId, options('Different')))).rejects.toThrow('Retry saved send')
  expect(sends).toHaveLength(1)

  const recovered = await retrySavedSend(threadId)
  expect(recovered?.runId).toBe('run-1')
  expect(sends.map((send) => send.key)).toEqual([sends[0]!.key, sends[0]!.key])
  expect(pendingSendKey(threadId)).toBeUndefined()
})

test('with no composer to take it, a definitively refused retry stays held for its thread', async () => {
  const threadId = await threadWithLostSend()
  answers = [revisionConflict()]
  await expect(retrySavedSend(threadId)).rejects.toThrow()

  expect(takeRefusedText(threadId)).toBe('Hello')
  expect(takeRefusedText(threadId)).toBeUndefined()
})

/** The real thread list on one chat, with a way to switch to another. */
async function openChat(threadId: string) {
  let redraw = () => {}
  let switchTo = (_: string) => {}
  function Composer() {
    const [, setRevision] = useState(0)
    redraw = () => setRevision((n) => n + 1)
    const text = useAuiState((s) => s.composer.text)
    const open = useAuiState((s) => s.threadListItem.remoteId)
    return createElement('div', {},
      createElement('output', { 'data-open': open }, text),
      createElement(ComposerSavedSend),
    )
  }
  function Chat() {
    const [open, setOpen] = useState(threadId)
    switchTo = setOpen
    return createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId: open,
      onThreadIdChange: () => {},
      children: createElement(Composer),
    })
  }
  const { container } = await render(createElement(Chat))
  const composer = () => container.querySelector('output')
  return {
    composer,
    redraw: () => act(async () => redraw()),
    async retry() {
      await waitFor(() => container.querySelector('button')?.textContent === 'Retry saved send')
      await act(async () => container.querySelector('button')?.click())
    },
    pendingLabel: () => container.querySelector('[role="status"]')?.textContent,
    retryAvailable: () => container.querySelector('button')?.textContent === 'Retry saved send',
    async switchChat(to: string) {
      await act(async () => switchTo(to))
      await waitFor(() => composer()?.dataset.open === to)
    },
  }
}

test('the mounted composer keeps independent addressed drafts and sends to the visible recipient', async () => {
  const threadA = `thread-${crypto.randomUUID()}`
  const threadB = `thread-${crypto.randomUUID()}`
  const roster = {
    served: true, organizationId: 'test-organization', multipleAgents: true, revision: 1,
    agents: [{
      agent_id: 'agent:ada', primary: false, profile: null, lineage: [], knowledge: {},
      knowledge_resolution: { state: 'resolved', provider: 'theorem.lexical', source: 'explicit' },
    }],
  } as const
  const agents = { ...roster, agents: [...roster.agents].map((agent) => ({ ...agent, lineage: [] })) }
  const queryClient = new QueryClient()
  queryClient.setQueryData(organizationAgentsKey, agents)
  reconcileChosenAgent(agents)
  let switchTo = (_: string) => {}
  let aui: ReturnType<typeof useAui>
  let recipient: ReturnType<typeof useConversationRecipient>

  function ComposerBinding() {
    aui = useAui()
    recipient = useConversationRecipient()
    const open = useAuiState((s) => s.threadListItem.remoteId)
    const text = useAuiState((s) => s.composer.text)
    return createElement('output', { 'data-open': open }, text)
  }
  function Chat() {
    const [open, setOpen] = useState(threadA)
    switchTo = setOpen
    return createElement(QueryClientProvider, { client: queryClient },
      createElement(TheoremRuntimeProvider, {
        projectId: 'project', threadId: open, onThreadIdChange: () => {},
        children: createElement(ConversationRecipientProvider, {
          children: createElement(ComposerBinding),
        }),
      }),
    )
  }
  const { container } = await render(createElement(Chat))
  const current = () => container.querySelector('output')
  await waitFor(() => current()?.dataset.open === threadA)
  await act(async () => {
    aui.composer.setText('Primary draft in A')
    expect(recipient?.choose('agent:ada')).toBe(true)
    aui.composer.setText('Ada draft in A')
  })
  await act(async () => switchTo(threadB))
  await waitFor(() => current()?.dataset.open === threadB)
  expect(current()?.textContent).toBe('')
  expect(recipient!.selected).toBeNull()
  await act(async () => aui.composer.setText('Primary draft in B'))
  await act(async () => switchTo(threadA))
  await waitFor(() => current()?.dataset.open === threadA)
  expect(current()?.textContent).toBe('Ada draft in A')
  expect(recipient!.selected).toBe('agent:ada')
  await act(async () => aui.composer.send())
  await waitFor(() => sends.length === 1)
  expect(sends[0]).toMatchObject({ text: 'Ada draft in A', agent: 'agent:ada' })
  await waitFor(() => !!recipient?.canChoose)
  const origin = { kind: 'card', name: 'Budget' }
  await act(async () => {
    aui.thread.append({
      role: 'user',
      content: [{ type: 'text', text: 'Refresh the budget' }],
      metadata: { custom: { [ORIGIN_METADATA]: origin } },
      runConfig: { custom: { theoremTurnOptions: { agent: 'agent:budget' } } },
    })
  })
  await waitFor(() => sends.length === 2)
  expect(sends[1]).toMatchObject({ agent: 'agent:budget', origin })
  await waitFor(() => !!recipient?.canChoose)
  await act(async () => { expect(recipient?.choose(null)).toBe(true) })
  expect(current()?.textContent).toBe('Primary draft in A')
  await act(async () => switchTo(threadB))
  await waitFor(() => current()?.dataset.open === threadB)
  expect(current()?.textContent).toBe('Primary draft in B')
  queryClient.clear()
  useChosenAgent.setState({ recipients: {}, roster: undefined })
})

test('a send refused in the open chat goes back in its composer', async () => {
  const threadId = await threadWithLostSend()
  answers = [revisionConflict()]

  const { composer, retry } = await openChat(threadId)
  await retry()

  await waitFor(() => composer()?.textContent === 'Hello')
  expect(takeRefusedText(threadId)).toBeUndefined()
})

test('a send refused after its chat was left waits for that chat', async () => {
  const left = await threadWithLostSend()
  const other = `thread-${crypto.randomUUID()}`
  let refuse = () => {}
  answers = [
    new Promise<Response>((resolve) => {
      refuse = () => resolve(revisionConflict())
    }),
  ]

  const { composer, retry, switchChat } = await openChat(left)
  await retry()
  await waitFor(() => sends.length === 2)
  await switchChat(other)
  refuse()
  await waitFor(() => pendingSendKey(left) === undefined)

  expect(composer()?.textContent).toBe('')

  await switchChat(left)
  await waitFor(() => composer()?.textContent === 'Hello')

  await switchChat(other)
  expect(composer()?.textContent).toBe('')
})


test.each<[boolean, boolean]>([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])('a send with Web %p and Plan %p keeps research additive', async (on, planning) => {
  const threadId = `thread-${crypto.randomUUID()}`
  if (on) useAccessOverrides.getState().change(threadId, { webMode: 'research' })
  usePlanning.getState().set(threadId, planning)
  function Sender() {
    const aui = useAui()
    useEffect(() => {
      aui.composer.setText('Latest Rust release')
      aui.composer.send()
    }, [aui])
    return null
  }
  await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId,
      onThreadIdChange: () => {},
      children: createElement(Sender),
    }),
  )
  await waitFor(() => sends.length === 1)
  expect(sends[0]).toEqual({
    key: expect.any(String),
    text: 'Latest Rust release',
    ...(on ? { webResearch: true } : {}),
    ...(planning ? { planning: true } : {}),
  })
})

/**
 * A chat whose composer row holds the Plan switch (on and off for the
 * conversation it sits in, by the same thread key, as the + menu's is), opened on `threadId` (a new
 * conversation when undefined) and switchable to another, as the rail does.
 */
async function chatWithPlanChip(threadId: string | undefined) {
  let aui: ReturnType<typeof useAui> | undefined
  let switchTo = (_: string | undefined) => {}
  function Composer() {
    aui = useAui()
    const open = useAuiState(
      (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
    )
    const planning = usePlanning((state) => state.byThread[open] === true)
    return createElement(
      'div',
      { 'data-open': open },
      createElement('button', {
        type: 'button',
        'aria-label': 'Plan',
        'aria-pressed': planning,
        onClick: () => usePlanning.getState().set(open, !planning),
      }),
    )
  }
  function Chat() {
    const [open, setOpen] = useState(threadId)
    switchTo = setOpen
    return createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId: open,
      onThreadIdChange: () => {},
      children: createElement(Composer),
    })
  }
  const { container } = await render(createElement(Chat))
  const chip = () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Plan"]')!
  const open = () =>
    container.querySelector<HTMLElement>('[data-open]')?.dataset.open
  await waitFor(() => chip())
  return {
    localId: () => aui!.threadListItem.getState().id,
    pressed: () => chip().getAttribute('aria-pressed') === 'true',
    async press() {
      await act(async () => chip().click())
    },
    /** Gives a new conversation its durable id without a send, as an attachment upload does. */
    async initialize() {
      await act(async () => {
        await aui!.threadListItem.initialize()
      })
    },
    async attach(file: File) {
      await act(async () => aui!.composer.addAttachment(file))
    },
    async switchChat(to: string | undefined) {
      const from = open()
      await act(async () => switchTo(to))
      await waitFor(() => (to ? open() === to : open() !== from))
    },
    /** Sends `text`, waits for its run to end, and gives back what went out. */
    async send(text: string, attempts = 1) {
      const before = sends.length
      await act(async () => {
        aui!.composer.setText(text)
        aui!.composer.send()
      })
      await waitFor(() => sends.length === before + attempts)
      await waitFor(() => !aui!.thread.getState().isRunning)
      return sends.at(-1)!
    },
  }
}

test.each([false, true])('access follows a new thread and saves before admission (initialized early %p)', async (early) => {
  const id = crypto.randomUUID()
  const create = spyOn(theorem().chat.threads, 'create').mockResolvedValue(
    { record: { threadId: id } } as Awaited<ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>>,
  )
  titleThreads.set(id, { revision: 1, title: 'Example', text: '' })
  const original = globalThis.fetch
  const patches: Request[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'PATCH' && request.url.endsWith('/threads/' + id)) {
      patches.push(request.clone())
      titleThreads.get(id)!.revision++
      return Response.json({ record: titleSnapshot(id).thread })
    }
    return original(request)
  }) as typeof fetch
  try {
    const chat = await chatWithPlanChip(undefined)
    const settings = { webMode: 'off', permissionMode: 'ask' } as const
    useAccessOverrides.getState().change(chat.localId(), settings)
    if (early) await chat.initialize()
    await chat.send('Review the changes')
    expect(patches).toHaveLength(1)
    expect(await patches[0]!.json()).toMatchObject({ access: settings })
    expect(patches[0]!.headers.get('If-Match')).toBe('1')
    const patchKey = patches[0]!.headers.get('Idempotency-Key')
    expect(patchKey).toBeTruthy()
    expect(wireSends).toHaveLength(1)
    expect(wireSends[0]!.key).not.toBe(patchKey)
    expect(wireSends[0]!.revision).toBe('2')
    expect(JSON.parse(wireSends[0]!.body)).toMatchObject(settings)
  } finally {
    globalThis.fetch = original
    create.mockRestore()
  }
})

test("Plan pressed in one conversation is not on in another, and that one's sends carry no planning", async () => {
  const first = `thread-${crypto.randomUUID()}`
  const second = `thread-${crypto.randomUUID()}`
  const chat = await chatWithPlanChip(first)
  await chat.press()
  expect(chat.pressed()).toBe(true)

  await chat.switchChat(second)
  expect(chat.pressed()).toBe(false)
  expect(
    (await chat.send('What does this error mean?')).planning,
  ).toBeUndefined()

  // The first conversation still has it on.
  await chat.switchChat(first)
  expect(chat.pressed()).toBe(true)
  expect((await chat.send('Plan my move to Denver')).planning).toBe(true)
})

test('a new conversation starts with Plan off, and Plan pressed before its first send goes with it', async () => {
  const created = `thread-${crypto.randomUUID()}`
  type Created = Awaited<
    ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
  >
  const createThread = spyOn(
    theorem().chat.threads,
    'create',
  ).mockResolvedValue({
    record: { threadId: created },
  } as Created)
  try {
    const chat = await chatWithPlanChip(`thread-${crypto.randomUUID()}`)
    await chat.press()

    await chat.switchChat(undefined)
    expect(chat.pressed()).toBe(false)
    await chat.press()
    expect((await chat.send('Plan a launch')).planning).toBe(true)
    // It belongs to the conversation's durable id once it has one, so it is still on.
    expect(chat.pressed()).toBe(true)
  } finally {
    createThread.mockRestore()
  }
})

test('Plan pressed in a new conversation stays on when an attachment upload gives it its durable id', async () => {
  const created = `thread-${crypto.randomUUID()}`
  type Created = Awaited<
    ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
  >
  const createThread = spyOn(
    theorem().chat.threads,
    'create',
  ).mockResolvedValue({
    record: { threadId: created },
  } as Created)
  try {
    const chat = await chatWithPlanChip(undefined)
    await chat.press()

    // An upload creates the thread before any send; if it then fails, nothing is sent.
    await chat.initialize()
    await waitFor(() => usePlanning.getState().byThread[created] === true)
    expect(chat.pressed()).toBe(true)

    // Turned off now, it stays off: the send that follows asks for no plan.
    await chat.press()
    expect(chat.pressed()).toBe(false)
    expect((await chat.send('What is in this file?')).planning).toBeUndefined()
  } finally {
    createThread.mockRestore()
  }
})

test.each([
  ['text', false, false, false],
  ['an attachment', true, false, false],
  ['a lost reply', false, true, false],
  ['a refused send', false, false, true],
] as const)('a new conversation keeps its style through %s', async (_, attachment, lost, refused) => {
  await bootstrap(true)
  const created = `thread-${crypto.randomUUID()}`
  type Created = Awaited<
    ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
  >
  const createThread = spyOn(
    theorem().chat.threads,
    'create',
  ).mockResolvedValue({ record: { threadId: created } } as Created)
  try {
    const chat = await chatWithPlanChip(undefined)
    const style = 'theorem.style.concise'
    usePendingStyle.getState().chooseDraft(chat.localId(), style)
    if (attachment) await chat.attach(new File(['notes'], 'notes.txt', { type: 'text/plain' }))
    if (lost) lostReplies = 1
    if (refused) answers = [revisionConflict()]

    const first = await chat.send('Explain B-trees')
    expect(first.responseStyle).toBe(style)
    expect(first.uploadIds).toEqual(attachment ? ['upload-1'] : undefined)
    expect(usePendingStyle.getState().drafts).toEqual({})
    if (lost) {
      await retrySavedSend(created)
      expect(sends.map(({ key, responseStyle }) => ({ key, responseStyle }))).toEqual([
        { key: first.key, responseStyle: style },
        { key: first.key, responseStyle: style },
      ])
    }
    if (refused) {
      expect(usePendingStyle.getState().held[created]).toBe(style)
      const retry = await chat.send('Explain B-trees')
      expect(retry.responseStyle).toBe(style)
      expect(retry.key).not.toBe(first.key)
    }
    expect(usePendingStyle.getState().held).toEqual({})

    usePendingStyle.getState().chooseDraft('other-draft', 'theorem.style.formal')
    expect((await chat.send('And skip lists?')).responseStyle).toBeUndefined()
    expect(usePendingStyle.getState().drafts).toEqual({
      'other-draft': 'theorem.style.formal',
    })
  } finally {
    createThread.mockRestore()
  }
})

test('finishing thread creation does not take a different draft’s style', async () => {
  type Created = Awaited<
    ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
  >
  let finish = (_: Created) => {}
  const waiting = new Promise<Created>((resolve) => { finish = resolve })
  const createThread = spyOn(theorem().chat.threads, 'create').mockReturnValueOnce(waiting as ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>)
  try {
    const picks = usePendingStyle.getState()
    picks.chooseDraft('draft-a', 'theorem.style.concise')
    const creating = createThreadListAdapter(() => 'project').initialize('draft-a')
    await waitFor(() => createThread.mock.calls.length === 1)
    picks.chooseDraft('draft-b', 'theorem.style.formal')
    finish({ record: { threadId: 'created-a' } } as Created)
    await creating
    expect(usePendingStyle.getState()).toMatchObject({
      drafts: { 'draft-b': 'theorem.style.formal' },
      held: { 'created-a': 'theorem.style.concise' },
    })
  } finally {
    createThread.mockRestore()
  }
})

test('inside one conversation Plan stays on across a clarifying question, then turns off once a plan is drafted', async () => {
  const chat = await chatWithPlanChip(`thread-${crypto.randomUUID()}`)
  await chat.press()

  // The model answers with a question rather than a plan.
  expect((await chat.send('Plan my move')).planning).toBe(true)
  expect(chat.pressed()).toBe(true)

  runEvents.push(draftingRun)
  expect((await chat.send('To Denver, in March')).planning).toBe(true)
  await waitFor(() => !chat.pressed())

  expect(
    (await chat.send('What should I pack first?')).planning,
  ).toBeUndefined()
})

test('existing New Chat rows get meaningful projected titles without revision writes', async () => {
  titleThreads.set('title-old', {
    title: 'New Chat',
    revision: 1,
    text: 'Compare SQLite and PostgreSQL',
  })
  titleThreads.set('title-custom', {
    title: 'My database notes',
    revision: 2,
    text: 'An older prompt',
  })
  titleThreads.set('title-inaccessible', {
    title: 'New Chat',
    revision: 1,
    text: 'Private',
  })
  inaccessibleTitles.add('title-inaccessible')
  const adapter = createThreadListAdapter(() => 'project')
  const page = await adapter.list()
  expect(page.threads.map((thread) => thread.title)).toEqual([
    'New Chat',
    'My database notes',
    'New Chat',
  ])
  expect((await adapter.fetch('title-old')).title).toBe(
    'Compare SQLite and PostgreSQL',
  )
  expect((await adapter.list()).threads[0]?.title).toBe('Compare SQLite and PostgreSQL')
  expect(titleEvents).toEqual([])
  expect(titleReads).not.toContain('title-custom')
})

test.each(['New Chat', ''])(
  'automatic title generation is read-only for %j',
  async (title) => {
    titleThreads.set('title-stream', { title, revision: 1, text: '' })
    const stream = await createThreadListAdapter(() => 'project').generateTitle(
      'title-stream',
      options('Plan a small notes app').messages,
    )
    const reader = stream.getReader()
    let text = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.type === 'text-delta') text += value.textDelta
    }
    expect(text).toBe('Plan a small notes app')
    expect(titleEvents).toEqual([])
  },
)

test('durable automatic title is written before the revision-checked SDK send', async () => {
  const threadId = `title-run-${crypto.randomUUID()}`
  titleThreads.set(threadId, { title: 'New Chat', revision: 1, text: '' })
  await drain(runTurn(threadId, options('Plan a small notes app')))
  expect(titleThreads.get(threadId)?.title).toBe('Plan a small notes app')
  expect(titleEvents).toEqual(['title:1', 'send:2'])
})

test('a concurrent custom rename wins over automatic naming', async () => {
  const threadId = `title-rename-${crypto.randomUUID()}`
  titleThreads.set(threadId, { title: 'New Chat', revision: 1, text: '' })
  concurrentTitle = 'My chosen title'
  await drain(runTurn(threadId, options('Plan a small notes app')))
  expect(titleThreads.get(threadId)?.title).toBe('My chosen title')
  expect(titleEvents).toEqual(['title:1', 'send:2'])
})

test('sidebar listing leaves unopened thread histories unread', async () => {
  const ids = Array.from({ length: 30 }, (_, index) => `sidebar-title-${index}`)
  const selected = ids[0]!
  const another = ids[29]!
  for (const [index, threadId] of ids.entries()) {
    titleThreads.set(threadId, { title: 'New Chat', revision: 1, text: `Question ${index}` })
  }
  const adapter = createThreadListAdapter(() => 'project')
  const page = await adapter.list()
  expect(page.threads).toHaveLength(30)
  expect(page.threads.every((thread) => thread.title === 'New Chat')).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(titleReads).toEqual([])

  await loaded(selected)
  expect(titleReads).toEqual([selected])
  const reloaded = await adapter.list()
  expect(reloaded.threads[0]?.title).toBe('Question 0')
  expect(reloaded.threads.slice(1).every((thread) => thread.title === 'New Chat')).toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(titleReads).toEqual([selected])
  expect(titleEvents).toEqual([])

  await loaded(another)
  expect(titleReads).toEqual([selected, another])
  expect((await adapter.list()).threads.find((thread) => thread.remoteId === another)?.title).toBe('Question 29')

  foregroundCreateId = 'foreground-created-thread'
  const { remoteId } = await adapter.initialize('foreground-draft')
  let accepted = 0
  await drain(runTurn(remoteId, options('Send the foreground draft'), undefined, () => accepted++))
  expect(threadOperations.filter((operation) => operation === 'create')).toHaveLength(1)
  expect(sends.map(({ text }) => text)).toEqual(['Send the foreground draft'])
  expect(accepted).toBe(1)
  expect(titleReads).toEqual([selected, another])
})

test('only a finished draft_plan call turns Plan off', () => {
  const call = (toolName: string, extra: Record<string, unknown>) => ({
    content: [{ type: 'tool-call', toolCallId: 'c', toolName, args: {}, argsText: '{}', ...extra }],
  }) as unknown as Parameters<typeof draftedPlan>[0]
  expect(draftedPlan(call('draft_plan', { result: { planId: 'plan:1' } }))).toBe(true)
  expect(draftedPlan(call('draft_plan', {}))).toBe(false)
  expect(draftedPlan(call('draft_plan', { result: 'a cycle', isError: true }))).toBe(false)
  expect(draftedPlan(call('web_search', { result: {} }))).toBe(false)
  expect(draftedPlan({})).toBe(false)
})

// A cached SDK adapter may first be created by the terminal, then used by chat.
/** Sends one message from inside the runtime, after `prepare` has set the thread's choices up. */
async function sendFromComposer(
  threadId: string,
  prepare: (localId: string) => void = () => {},
) {
  function Sender() {
    const aui = useAui()
    useEffect(() => {
      prepare(aui.threadListItem.getState().id)
      aui.composer.setText('Look at the open pull requests')
      aui.composer.send()
    }, [aui])
    return null
  }
  await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId,
      onThreadIdChange: () => {},
      children: createElement(Sender),
    }),
  )
  await waitFor(() => sends.length === 1)
}

test('a send with the default connections carries no toolSelection', async () => {
  await sendFromComposer(`thread-${crypto.randomUUID()}`)
  expect(sends[0]?.toolSelection).toBeUndefined()
})

test('a skill picked in the draft rides the send as structured ids', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  const directive = defaultDirectiveFormatter.serialize({
    id: 'mcp:docs/skill://review/SKILL.md',
    type: 'skill',
    label: 'review',
  })
  function Sender() {
    const aui = useAui()
    useEffect(() => {
      aui.composer.setText(`${directive} Review this change.`)
      aui.composer.send()
    }, [aui])
    return null
  }
  await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId,
      onThreadIdChange: () => {},
      children: createElement(Sender),
    }),
  )
  await waitFor(() => sends.length === 1)
  expect(sends[0]?.skills).toEqual({ ids: ['mcp:docs/skill://review/SKILL.md'] })
})

test('a send with no skill pick carries no skills field', async () => {
  await sendFromComposer(`thread-${crypto.randomUUID()}`)
  expect(sends[0]?.skills).toBeUndefined()
})

test("a send carries the conversation's connection choice, and no other conversation's", async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  const selection = { connections: ['mcp:abc'], tools: ['mcp:abc/search'] }
  await sendFromComposer(threadId, () => {
    useToolSelections.getState().set(threadId, selection)
    useToolSelections.getState().set('another-thread', { connections: [] })
  })
  expect(sends[0]?.toolSelection).toEqual(selection)
})

test('a choice made before the first send moves to the new conversation\'s durable id', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  const selection = { connections: ['github'] }
  let localId = ''
  await sendFromComposer(threadId, (id) => {
    localId = id
    useToolSelections.getState().set(id, selection)
  })
  expect(sends[0]?.toolSelection).toEqual(selection)
  expect(useToolSelections.getState().byThread[threadId]).toEqual(selection)
  // The local id is only meaningful when it differs from the durable one.
  if (localId !== threadId)
    expect(useToolSelections.getState().byThread[localId]).toBeUndefined()
})

test('each surface sends its current model and mode on a shared durable thread', async () => {
  const threadId = 'switch-model-after-terminal'
  await drain(runTurn(threadId, options('Terminal first'), { executionMode: 'coding' }))
  await drain(runTurn(threadId, options('Chat second'), { model: { provider: 'openrouter', model: 'deepseek/new-model' } }))
  expect(sends[1]?.model).toEqual({ provider: 'openrouter', model: 'deepseek/new-model' })
  expect(sends[1]?.executionMode).toBeUndefined()
  await drain(runTurn(threadId, options('Default third')))
  expect(sends[2]?.model).toBeUndefined()
})

test('research and planning retain an explicit caller capability scope', async () => {
  const request = {
    ...options('Research within my allowed tools'),
    runConfig: { custom: { theoremTurnOptions: { capabilityScope: ['web_read'], webResearch: true, planning: true } } },
  }
  await drain(runTurn(`scoped-research-${crypto.randomUUID()}`, request))
  expect(sends[0]?.webResearch).toBe(true)
  expect(sends[0]?.planning).toBe(true)
  expect(sends[0]?.capabilityScope).toEqual(['web_read'])
})


test('the response limits a turn names go out on its send, and a turn that names none sends none', async () => {
  const limited = {
    ...options('Keep it short'),
    runConfig: { custom: { theoremTurnOptions: { responseDetail: 'concise', effort: 'max', maxOutputTokens: 4000, runBudget: { maxOutputTokens: 20000, maxSteps: 6 } } } },
  }
  await drain(runTurn(`limits-${crypto.randomUUID()}`, limited))
  expect(sends.at(-1)).toMatchObject({ responseDetail: 'concise', effort: 'max', maxOutputTokens: 4000, runBudget: { maxOutputTokens: 20000, maxSteps: 6 } })
  await drain(runTurn(`limits-${crypto.randomUUID()}`, options('Plain')))
  expect(Object.keys(sends.at(-1)!).sort()).toEqual(['key', 'text'])
})

test('new chat creation failures are visible and still reject admission', async () => {
  const failure = new TheoremError({ statusCode: 500, body: {
    code: 'chat_store_error', detail: 'tenant_memory_quota_exceeded: tenant memory quota exceeded: projected 805853256 > quota 805306368', correlationId: 'chatreq-capacity',
  } })
  const createThread = spyOn(theorem().chat.threads, 'create').mockRejectedValue(failure)
  const notify = spyOn(toastManager, 'add').mockReturnValue('capacity-toast')
  try {
    await expect(createThreadListAdapter(() => 'project').initialize('local-chat')).rejects.toBe(failure)
    expect(notify).toHaveBeenCalledWith({ type: 'error', title: 'Could not confirm chat creation', description: 'The chat store reached its configured memory budget. The server operator must restore capacity before this request can succeed. Reference: chatreq-capacity' })
    expect(sends).toHaveLength(0)
  } finally { createThread.mockRestore(); notify.mockRestore() }
})


test('a lost thread-creation reply does not claim that the thread was not saved', async () => {
  const failure = new TypeError('Network disconnected')
  const createThread = spyOn(theorem().chat.threads, 'create').mockRejectedValue(failure)
  const notify = spyOn(toastManager, 'add').mockReturnValue('transport-toast')
  try {
    await expect(createThreadListAdapter(() => 'project').initialize('local-chat')).rejects.toBe(failure)
    expect(notify).toHaveBeenCalledWith({ type: 'error', title: 'Could not confirm chat creation', description: 'Network disconnected' })
  } finally { createThread.mockRestore(); notify.mockRestore() }
})

function openSseStream(firstEvent: Record<string, unknown>) {
  const encoder = new TextEncoder()
  return (_url: URL, signal: AbortSignal) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(firstEvent)}\n\n`))
          signal.addEventListener(
            'abort',
            () => {
              try {
                controller.close()
              } catch {
                /* already closed */
              }
            },
            { once: true },
          )
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    )
}

function ssePayload(events: Array<Record<string, unknown>>) {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
}

test('detaching a resumed live run does not cancel it, while an explicit stop does', async () => {
  const firstPart = {
    seq: 1,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: { part: { partId: 'p1', type: 'text', text: 'Still working' } },
  }

  // Case 1: view detach ({ detach: true }) leaves the server run alone.
  const detachedThread = `thread-detach-${crypto.randomUUID()}`
  liveRunId = 'run-detach-keep'
  runEventHandlers = [openSseStream(firstPart)]
  await createHistoryAdapter(() => detachedThread).load()
  const detachAbort = new AbortController()
  const detachedResume = createHistoryAdapter(() => detachedThread).resume?.({
    ...options(''),
    abortSignal: detachAbort.signal,
  })
  const detachIter = detachedResume![Symbol.asyncIterator]()
  const firstStep = await detachIter.next()
  expect(firstStep.value?.content).toMatchObject([{ type: 'text', text: 'Still working' }])
  detachAbort.abort(Object.assign(new Error('detached'), { name: 'AbortError', detach: true }))
  expect((await detachIter.next()).done).toBe(true)
  expect(cancels).toEqual([])

  // Case 2: explicit stop ({ detach: false }) cancels the server run.
  const stoppedThread = `thread-stop-${crypto.randomUUID()}`
  liveRunId = 'run-stop-cancel'
  runEventHandlers = [openSseStream(firstPart)]
  await createHistoryAdapter(() => stoppedThread).load()
  const stopAbort = new AbortController()
  const stoppedResume = createHistoryAdapter(() => stoppedThread).resume?.({
    ...options(''),
    abortSignal: stopAbort.signal,
  })
  const stopIter = stoppedResume![Symbol.asyncIterator]()
  await stopIter.next()
  stopAbort.abort(Object.assign(new Error('stopped'), { name: 'AbortError', detach: false }))
  expect((await stopIter.next()).done).toBe(true)
  expect(cancels).toEqual(['run-stop-cancel'])
})

test('unmounting a thread view mid-run does not cancel the run, and reopening reattaches', async () => {
  const threadId = `thread-unmount-${crypto.randomUUID()}`
  const firstPart = {
    seq: 1,
    sourceEventType: 'CHAT.MESSAGE.PART',
    payload: { part: { partId: 'p1', type: 'text', text: 'Streaming before unmount' } },
  }
  runEventHandlers = [
    openSseStream(firstPart),
    () =>
      new Response(
        ssePayload([
          firstPart,
          {
            seq: 2,
            sourceEventType: 'CHAT.MESSAGE.PART',
            payload: { part: { partId: 'p1', type: 'text', text: 'Finished after reopen' } },
          },
          { seq: 3, sourceEventType: 'RUN.CLOSED', payload: {} },
        ]),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  ]

  function Sender() {
    const aui = useAui()
    const isRunning = useAuiState((s) => s.thread.isRunning)
    useEffect(() => {
      aui.composer.setText('Keep going after unmount')
      aui.composer.send()
    }, [aui])
    return createElement('output', { 'data-running': String(isRunning) })
  }

  await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId,
      onThreadIdChange: () => {},
      children: createElement(Sender),
    }),
  )
  await waitFor(() => eventRequests.length === 1)
  // Unmounting disposes the view; assistant-ui calls detach(), which must NOT cancel.
  await act(async () => {
    await cleanup()
  })
  expect(cancels).toEqual([])

  // Reopening the thread while the server run is still live reattaches and finishes it.
  liveRunId = 'run-1'
  const { repository, resume } = await loaded(threadId)
  expect(repository.unstable_resume).toBe(true)
  const steps: ChatModelRunResult[] = []
  for await (const step of resume) steps.push(step)
  expect(steps.at(-1)).toMatchObject({
    content: [{ type: 'text', text: 'Finished after reopen' }],
    status: { type: 'complete', reason: 'stop' },
  })
  expect(cancels).toEqual([])
})

test('switching threads while a turn is streaming does not cancel the running turn', async () => {
  const first = `thread-a-${crypto.randomUUID()}`
  const second = `thread-b-${crypto.randomUUID()}`
  runEventHandlers = [
    openSseStream({
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part: { partId: 'p1', type: 'text', text: 'Working in thread A' } },
    }),
  ]

  let aui: ReturnType<typeof useAui> | undefined
  let switchTo = (_: string) => {}
  function View() {
    aui = useAui()
    const open = useAuiState((s) => s.threadListItem.remoteId)
    return createElement('output', { 'data-open': open })
  }
  function Chat() {
    const [open, setOpen] = useState(first)
    switchTo = setOpen
    return createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId: open,
      onThreadIdChange: () => {},
      children: createElement(View),
    })
  }
  const { container } = await render(createElement(Chat))
  await waitFor(() => container.querySelector('output')?.getAttribute('data-open') === first)
  await act(async () => {
    aui!.composer.setText('Long task in thread A')
    aui!.composer.send()
  })
  await waitFor(() => eventRequests.length === 1)

  await act(async () => switchTo(second))
  await waitFor(() => container.querySelector('output')?.getAttribute('data-open') === second)
  expect(cancels).toEqual([])
})

test('tailRun resumes from the last applied sequence, signals reconnecting, and preserves partial content', async () => {
  runEventHandlers = [
    () =>
      new Response(
        ssePayload([
          {
            seq: 1,
            sourceEventType: 'CHAT.MESSAGE.PART',
            payload: { part: { partId: 'p1', type: 'text', text: 'Part one' } },
          },
        ]),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    () =>
      new Response(
        ssePayload([
          {
            seq: 2,
            sourceEventType: 'CHAT.MESSAGE.PART',
            payload: { part: { partId: 'p2', type: 'text', text: 'Part two' } },
          },
          { seq: 3, sourceEventType: 'RUN.CLOSED', payload: {} },
        ]),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  ]
  runSnapshotHandlers = [
    () =>
      Response.json({
        schema: 'theorem.chat.run-snapshot/v1',
        runId: 'run-cursor',
        threadId: 'thread-1',
        status: 'running',
        terminal: false,
        actor: 'agent',
        events: [],
        nextAfterSeq: 1,
        hasMore: false,
        undeliveredMessages: [],
      }),
  ]

  let clock = 1_000
  const waits: number[] = []
  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun('run-cursor', new AbortController().signal, {
    budgetMs: 60_000,
    baseDelayMs: 250,
    maxDelayMs: 5_000,
    now: () => clock,
    sleep: async (ms) => {
      waits.push(ms)
      clock += ms
    },
  })) {
    steps.push(step)
  }

  expect(eventRequests).toEqual([
    { runId: 'run-cursor', afterSeq: '0' },
    { runId: 'run-cursor', afterSeq: '1' },
  ])
  expect(waits).toEqual([250])
  const reconnectingStep = steps.find(
    (step) => (step.metadata?.custom as { theoremReconnecting?: boolean } | undefined)?.theoremReconnecting === true,
  )
  expect(reconnectingStep).toBeDefined()
  expect(reconnectingStep?.content).toMatchObject([{ type: 'text', text: 'Part one' }])
  expect(reconnectingStep?.metadata?.custom).toMatchObject({
    theoremRunId: 'run-cursor',
    theoremCursor: 1,
    theoremReconnecting: true,
  })
  expect(steps.at(-1)).toMatchObject({
    content: [
      { type: 'text', text: 'Part one' },
      { type: 'text', text: 'Part two' },
    ],
    metadata: {
      custom: {
        theoremRunId: 'run-cursor',
        theoremCursor: 3,
        theoremReconnecting: false,
      },
    },
    status: { type: 'complete', reason: 'stop' },
  })
})

test('tailRun resets its disconnect budget whenever new durable events arrive', async () => {
  // Five separate drops across a long run; each wait (300ms) is under the
  // 500ms budget, while the total disconnected time (1500ms) exceeds it.
  runEventHandlers = [
    ...[1, 2, 3, 4, 5].map(
      (seq) => () =>
        new Response(
          ssePayload([
            {
              seq,
              sourceEventType: 'CHAT.MESSAGE.PART',
              payload: { part: { partId: `p${seq}`, type: 'text', text: `Chunk ${seq}` } },
            },
          ]),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    ),
    () =>
      new Response(
        ssePayload([{ seq: 6, sourceEventType: 'RUN.CLOSED', payload: {} }]),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  ]
  runSnapshotHandlers = Array.from({ length: 5 }, (_, index) => () =>
    Response.json({
      schema: 'theorem.chat.run-snapshot/v1',
      runId: 'run-long',
      threadId: 'thread-1',
      status: 'running',
      terminal: false,
      actor: 'agent',
      events: [],
      nextAfterSeq: index + 1,
      hasMore: false,
      undeliveredMessages: [],
    }),
  )

  let clock = 0
  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun('run-long', new AbortController().signal, {
    budgetMs: 500,
    baseDelayMs: 300,
    maxDelayMs: 300,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
  })) {
    steps.push(step)
  }

  expect(clock).toBe(1500)
  expect(eventRequests.map((request) => request.afterSeq)).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
  ])
  expect(steps.at(-1)?.status).toEqual({ type: 'complete', reason: 'stop' })
})

test('tailRun reconciles a run settled as interrupted after a server restart', async () => {
  runEventHandlers = [
    () =>
      new Response(
        ssePayload([
          {
            seq: 1,
            sourceEventType: 'CHAT.MESSAGE.PART',
            payload: { part: { partId: 'p1', type: 'text', text: 'Partial before restart' } },
          },
        ]),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  ]
  runSnapshotHandlers = [
    () =>
      Response.json({
        schema: 'theorem.chat.run-snapshot/v1',
        runId: 'run-interrupted',
        threadId: 'thread-1',
        status: 'closed',
        terminal: true,
        actor: 'agent',
        events: [
          {
            seq: 2,
            sourceEventType: 'OUTCOME.RECORDED',
            payload: { interrupted: { resume_required: true } },
          },
          {
            seq: 3,
            sourceEventType: 'RUN.CLOSED',
            payload: { message: 'The server restarted while this reply was running.' },
          },
        ],
        nextAfterSeq: 3,
        hasMore: false,
        undeliveredMessages: [],
      }),
  ]

  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun('run-interrupted', new AbortController().signal, {
    budgetMs: 60_000,
  })) {
    steps.push(step)
  }

  // Settled immediately from snapshot without reopening /events.
  expect(eventRequests).toHaveLength(1)
  expect(steps.at(-1)).toMatchObject({
    content: [{ type: 'text', text: 'Partial before restart' }],
    status: {
      type: 'incomplete',
      reason: 'error',
      error: 'The server restarted while this reply was running.',
    },
  })
})

test('tailRun exhausts its time budget on continuous 503 store_not_ready and fails fast on 401', async () => {
  // Continuous 503 with Retry-After honors the time budget and fails once elapsed.
  runEventHandlers = [
    () =>
      Response.json(
        { code: 'store_unavailable', detail: 'store_not_ready' },
        { status: 503, headers: { 'retry-after': '5' } },
      ),
    () =>
      Response.json(
        { code: 'store_unavailable', detail: 'store_not_ready' },
        { status: 503, headers: { 'retry-after': '5' } },
      ),
  ]
  runSnapshotHandlers = [
    () => Response.json({ code: 'store_unavailable', detail: 'store_not_ready' }, { status: 503 }),
    () => Response.json({ code: 'store_unavailable', detail: 'store_not_ready' }, { status: 503 }),
  ]

  let clock = 0
  const waits: number[] = []
  await expect(
    drain(
      tailRun('run-unavailable', new AbortController().signal, {
        budgetMs: 4_000,
        baseDelayMs: 250,
        maxDelayMs: 5_000,
        now: () => clock,
        sleep: async (ms) => {
          waits.push(ms)
          clock += ms
        },
      }),
    ),
  ).rejects.toThrow()
  expect(waits).toEqual([4_000])

  // Non-retryable 401 fails immediately with zero waits.
  runEventHandlers = [() => Response.json({ code: 'authentication_required' }, { status: 401 })]
  const authWaits: number[] = []
  await expect(
    drain(
      tailRun('run-unauth', new AbortController().signal, {
        budgetMs: 60_000,
        sleep: async (ms) => {
          authWaits.push(ms)
        },
      }),
    ),
  ).rejects.toThrow()
  expect(authWaits).toEqual([])
})

test('a failed first stream resumes the accepted run without submitting again', async () => {
  runEventHandlers.push(() =>
    Response.json({ code: 'store_not_ready' }, { status: 503 }),
  )
  let admissions = 0
  const steps: ChatModelRunResult[] = []
  for await (const step of runTurn(
    'first-stream-recovery',
    options('Recover this reply'),
    undefined,
    () => admissions++,
  )) steps.push(step)

  expect(admissions).toBe(1)
  expect(sends).toHaveLength(1)
  expect(eventRequests.map((request) => request.runId)).toEqual(['run-1', 'run-1'])
  expect(steps.some((step) => step.metadata?.custom?.theoremReconnecting)).toBe(true)
  expect(steps.at(-1)?.status?.type).toBe('complete')
})

test('a healthy first send succeeds following a transient bootstrap read failure', async () => {
  bootstrapFailures = 1
  await drain(runTurn('bootstrap-recovery', options('Send this once')))
  expect(bootstrapRequests).toBe(2)
  expect(sends).toHaveLength(1)
  expect(eventRequests.map((request) => request.runId)).toEqual(['run-1'])
})

test('a definitive stale CSRF refusal refreshes the same send on a healthy relay', async () => {
  bootstrapTokens = ['before-restart', 'after-restart']
  answers = [Response.json({ code: 'csrf_token_refused' }, {
    status: 403,
    headers: { 'Content-Type': 'application/problem+json' },
  })]
  const thread = 'restart-csrf-recovery'
  let accepted = 0
  await drain(runTurn(thread, options('Deliver this once'), undefined, () => accepted++))

  expect(accepted).toBe(1)
  expect(bootstrapRequests).toBe(2)
  expect(wireSends.map(({ csrf }) => csrf)).toEqual(['before-restart', 'after-restart'])
  const { csrf: _originalCsrf, ...original } = wireSends[0]!
  expect(wireSends.map(({ csrf: _csrf, ...wire }) => wire)).toEqual([original, original])
  expect(pendingSendKey(thread)).toBeUndefined()
  expect(eventRequests.map(({ runId }) => runId)).toEqual(['run-1'])
})

test('a 502 with a committed pending message stays saved on reload until explicitly retried', async () => {
  await bootstrap(true)
  const thread = 'committed-pending'
  pendingTextOnSend = 'This is the durable user message'
  answers = [new Response('Bad Gateway', { status: 502 })]

  await expect(drain(runTurn(thread, options('Deliver once')))).rejects.toThrow(
    'A message was saved and is waiting to start',
  )
  expect(wireSends).toHaveLength(1)

  const { repository } = await loaded(thread)
  expect(repository.messages.map(({ message }) => message.id)).toEqual(['saved-user-turn'])
  const view = await openChat(thread)
  await waitFor(() => view.pendingLabel() === 'A message was saved and is waiting to start.')
  expect(wireSends).toHaveLength(1)

  threadOperations = []
  await view.retry()
  await waitFor(() => wireSends.length === 2)
  const { csrf: _firstCsrf, ...first } = wireSends[0]!
  const { csrf: _secondCsrf, ...second } = wireSends[1]!
  expect(second).toEqual(first)
  expect(threadOperations.slice(0, 2)).toEqual(['read', 'send'])
  expect(pendingSendKey(thread)).toBeUndefined()
})

test('a fresh tab shows the durable pending user message without inventing a retry', async () => {
  const thread = 'fresh-tab-pending'
  storedPendingText = 'Already saved in the store'
  const view = await openChat(thread)
  await waitFor(() => view.pendingLabel() === 'A message was saved and is waiting to start.')
  expect(view.retryAvailable()).toBe(false)
  expect(wireSends).toHaveLength(0)
  expect(pendingSendKey(thread)).toBeUndefined()
})

test('an explicit retry cannot send another principal’s saved request', async () => {
  const thread = await threadWithLostSend()
  const savedKey = pendingSendKey(thread)
  // Exercise recovery on the next page, where bootstrap itself succeeds.
  startSessionPage(() => {})
  bootstrapPrincipal = 'different-person'
  bootstrapTokens = ['different-session-csrf']
  await expect(retrySavedSend(thread)).rejects.toThrow('signed-in account')
  expect(wireSends).toHaveLength(1)
  expect(pendingSendKey(thread)).toBe(savedKey)
})

test('an explicit retry waits for a readable thread and retains the same journal on failure', async () => {
  const thread = await threadWithLostSend()
  const key = pendingSendKey(thread)
  threadRefusals = [Response.json({ code: 'store_not_ready' }, { status: 503 })]
  await expect(retrySavedSend(thread)).rejects.toThrow()
  expect(wireSends).toHaveLength(1)
  expect(pendingSendKey(thread)).toBe(key)

  threadOperations = []
  await retrySavedSend(thread)
  expect(threadOperations.slice(0, 2)).toEqual(['read', 'send'])
  expect(wireSends.map(({ key }) => key)).toEqual([key ?? null, key ?? null])
  expect(pendingSendKey(thread)).toBeUndefined()
})

test('an uncertain admission follows the existing run with reads only', async () => {
  const thread = 'already-admitted'
  answers = [new Response('Bad Gateway', { status: 502 })]
  liveRunOnSend = 'existing-run'
  await drain(runTurn(thread, options('Follow the existing run')))
  expect(wireSends).toHaveLength(1)
  expect(eventRequests.map(({ runId }) => runId)).toEqual(['existing-run'])
  expect(pendingSendKey(thread)).toBe(wireSends[0]?.key ?? undefined)
})

test('the default stream recovery budget spans an eight-minute outage', async () => {
  let now = 0
  const unavailable = () => Response.json({ code: 'store_not_ready' }, { status: 503 })
  runEventHandlers = Array.from({ length: 110 }, () => () =>
    now < 8 * 60_000
      ? unavailable()
      : new Response(closedRun, { headers: { 'content-type': 'text/event-stream' } }),
  )
  runSnapshotHandlers = Array.from({ length: 110 }, () => unavailable)
  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun('long-outage', new AbortController().signal, {
    now: () => now,
    sleep: async (ms) => { now += ms },
  })) steps.push(step)
  expect(now).toBeGreaterThanOrEqual(8 * 60_000)
  expect(steps.at(-1)?.status?.type).toBe('complete')
  expect(eventRequests.every(({ runId }) => runId === 'long-outage')).toBe(true)
  expect(sends).toHaveLength(0)
})

test('a mounted conversation reconnects after an accepted send and renders its reply', async () => {
  const threadId = `thread-recover-view-${crypto.randomUUID()}`
  const reply = Promise.withResolvers<Response>()
  runEventHandlers = [
    () => Response.json({ code: 'store_not_ready' }, { status: 503 }),
    () => reply.promise,
  ]

  function Chat() {
    const aui = useAui()
    const assistant = useAuiState((state) =>
      state.thread.messages.findLast((message) => message.role === 'assistant'),
    )
    return createElement('div', {},
      createElement('button', {
        onClick: () => {
          aui.composer.setText('Answer after reconnecting')
          aui.composer.send()
        },
      }, 'Send'),
      createElement('output', {
        'data-run': assistant?.metadata.custom.theoremRunId,
        'data-recovering': assistant?.metadata.custom.theoremReconnecting,
      }, assistant?.content.map((part) => part.type === 'text' ? part.text : '').join('')),
    )
  }

  const { container } = await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId,
      onThreadIdChange: () => {},
      children: createElement(Chat),
    }),
  )
  const output = () => container.querySelector('output')!
  try {
    await act(async () => container.querySelector('button')!.click())
    await waitFor(() => output().dataset.recovering === 'true')
    expect(output().dataset.run).toBe('run-1')
  } finally {
    reply.resolve(new Response(closedRun, { headers: { 'content-type': 'text/event-stream' } }))
  }
  await waitFor(() => output().textContent === 'Answered')
  expect(output().dataset.recovering).toBe('false')
  expect(sends).toHaveLength(1)
  expect(eventRequests.map((request) => request.runId)).toEqual(['run-1', 'run-1'])
  expect(cancels).toEqual([])
})

test('a model setup error is definitive even when reported as 503', async () => {
  answers = [Response.json({ code: 'chat_model_credential_missing' }, { status: 503 })]
  await expect(drain(runTurn('missing-model-credential', options('Explain this')))).rejects.toThrow()
  expect(sends).toHaveLength(1)
  expect(eventRequests).toEqual([])
})

test('tailRun settles tool_approval on CHAT.APPROVAL.DECIDED during live SSE and snapshot reconciliation', async () => {
  const sseBody = [
    {
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: {
        part: {
          partId: 'call-1',
          type: 'tool_call',
          toolCallId: 'tc-1',
          toolName: 'terminal',
          safeArguments: { command: 'git status' },
          status: 'requires_action',
        },
      },
    },
    {
      seq: 2,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: {
        part: {
          partId: 'appr-1',
          type: 'tool_approval',
          approvalId: 'approval-1',
          toolCallId: 'tc-1',
          toolName: 'terminal',
          summary: 'Allow terminal to run git status?',
          risk: 'provider_declared',
          status: 'requires_action',
          options: [
            { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          ],
          acpPermission: { requestId: 'req-42' },
        },
      },
    },
    {
      seq: 3,
      sourceEventType: 'CHAT.APPROVAL.DECIDED',
      payload: {
        approvalId: 'approval-1',
        toolCallId: 'tc-1',
        decision: 'allow',
        part: {
          type: 'tool_approval',
          partId: 'appr-1',
          approvalId: 'approval-1',
          toolCallId: 'tc-1',
          risk: 'provider_declared',
          status: 'complete',
          approved: true,
          selectedOptionId: 'allow_once',
          reason: null,
        },
      },
    },
  ]
    .map((e) => `data: ${JSON.stringify(e)}\n\n`)
    .join('')

  runEventHandlers = [
    () =>
      new Response(sseBody, {
        headers: { 'content-type': 'text/event-stream' },
      }),
  ]
  // Stream drops before terminal event; runs.get reconciles a second minimal CHAT.APPROVAL.DECIDED + RUN.CLOSED.
  runSnapshotHandlers = [
    () =>
      Response.json({
        runId: 'run-appr',
        status: 'closed',
        terminal: true,
        hasMore: false,
        events: [
          {
            seq: 4,
            sourceEventType: 'CHAT.MESSAGE.PART',
            payload: {
              part: {
                partId: 'appr-2',
                type: 'tool_approval',
                approvalId: 'approval-2',
                toolCallId: 'tc-2',
                toolName: 'terminal',
                summary: 'Allow git push?',
                status: 'requires_action',
              },
            },
          },
          {
            seq: 5,
            sourceEventType: 'CHAT.APPROVAL.DECIDED',
            payload: {
              approvalId: 'approval-2',
              toolCallId: 'tc-2',
              decision: 'reject',
              reason: 'User declined',
            },
          },
          { seq: 6, sourceEventType: 'RUN.CLOSED', payload: {} },
        ],
      }),
  ]

  const steps: ChatModelRunResult[] = []
  for await (const step of tailRun('run-appr', new AbortController().signal, {
    sleep: async () => {},
  })) {
    steps.push(step)
  }
  const afterDecided1 = steps.find(
    (s) =>
      (s.metadata?.custom as { theoremCursor?: number } | undefined)
        ?.theoremCursor === 3,
  )
  expect(afterDecided1).toBeDefined()
  const tool1 = afterDecided1?.content?.find(
    (p) => p.type === 'tool-call' && p.toolCallId === 'tc-1',
  )
  expect(tool1?.type).toBe('tool-call')
  if (tool1?.type === 'tool-call') {
    expect(tool1.interrupt).toBeUndefined()
    const appr = (
      tool1.artifact as { theoremApproval?: Record<string, unknown> } | undefined
    )?.theoremApproval
    expect(appr?.status).toBe('complete')
    expect(appr?.approved).toBe(true)
    expect(appr?.selectedOptionId).toBe('allow_once')
    expect(appr?.summary).toBe('Allow terminal to run git status?')
    expect(appr?.acpPermission).toEqual({ requestId: 'req-42' })
  }

  const finalStep = steps.at(-1)
  const tool2 = finalStep?.content?.find(
    (p) => p.type === 'tool-call' && p.toolCallId === 'tc-2',
  )
  expect(tool2?.type).toBe('tool-call')
  if (tool2?.type === 'tool-call') {
    expect(tool2.interrupt).toBeUndefined()
    const appr = (
      tool2.artifact as { theoremApproval?: Record<string, unknown> } | undefined
    )?.theoremApproval
    expect(appr?.status).toBe('complete')
    expect(appr?.approved).toBe(false)
    expect(appr?.reason).toBe('User declined')
  }
})

test('what one conversation chose is not what another sends', async () => {
  for (const mode of ['off', 'auto', undefined] as const) {
    sends = []
    wireSends = []
    // Another conversation, and a new one not sent yet, both opened wide.
    for (const other of ['thread-other', '__LOCALID_draft', ''])
      useAccessOverrides.getState().change(other, {
        webMode: 'research',
        permissionMode: 'full_access',
      })
    const threadId = `thread-${crypto.randomUUID()}`
    if (mode) useAccessOverrides.getState().change(threadId, { webMode: mode })

    function Sender() {
      const aui = useAui()
      useEffect(() => {
        aui.composer.setText(`Check offline behavior (${mode})`)
        aui.composer.send()
      }, [aui])
      return null
    }

    await render(
      createElement(TheoremRuntimeProvider, {
        projectId: 'project',
        threadId,
        onThreadIdChange: () => {},
        children: createElement(Sender),
      }),
    )
    await waitFor(() => wireSends.length === 1)
    const payload = JSON.parse(wireSends[0]!.body) as Record<string, unknown>
    expect(payload.webMode).toBe(mode ?? 'auto')
    expect(payload.permissionMode).toBe('auto')
    expect(payload.webResearch).toBeUndefined()
    await cleanup()
  }
})

// ── agent runtimes (Claude Code, Codex) ─────────────────────────────────────

/** A mounted conversation whose composer can be driven; the runtime is the one the conversation chose. */
async function mountedConversation(threadId: string) {
  let aui: ReturnType<typeof useAui>
  const queryClient = new QueryClient()
  function Probe() {
    aui = useAui()
    return null
  }
  await render(
    createElement(QueryClientProvider, { client: queryClient },
      createElement(TheoremRuntimeProvider, {
        projectId: 'project', threadId, onThreadIdChange: () => {},
        children: createElement(Probe),
      }),
    ),
  )
  await waitFor(() => aui.threadListItem().getState().remoteId === threadId)
  return {
    queryClient,
    send: async (text: string) => {
      await act(async () => {
        aui.composer().setText(text)
        aui.composer().send()
      })
    },
  }
}

test('a Codex send starts one session for the conversation and carries its exact binding', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  const chat = await mountedConversation(threadId)
  await chat.send('First')
  await waitFor(() => sends.length === 1)
  expect(acpStarts).toEqual([{ agentId: 'codex', projectId: 'project' }])
  // The server runs an ACP turn only in the ACP regime and in the workspace
  // the session was admitted to (live: chat_acp_workspace_required).
  expect(sends[0]).toMatchObject({
    text: 'First',
    regime: 'acp',
    workspaceId: 'ws-1',
    acpBinding: { agentId: 'codex', sessionId: 'acp-session-1' },
  })
  expect(useChosenRuntime.getState().chosen[threadId]?.sessions.codex).toEqual({ sessionId: 'acp-session-1', workspaceId: 'ws-1' })
  chat.queryClient.clear()
})

test('a Codex send leaves out the picked model, which the bound session owns', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  usePickedModels.setState({ selected: 'openrouter/deepseek/picked' })
  try {
    useChosenRuntime.getState().choose(threadId, 'codex')
    const chat = await mountedConversation(threadId)
    await chat.send('First')
    await waitFor(() => sends.length === 1)
    // live: chat_acp_selection_mismatch when an ACP run names a model
    expect(sends[0]?.regime).toBe('acp')
    expect(sends[0]?.model).toBeUndefined()
    useChosenRuntime.getState().choose(threadId, 'theorem')
    await chat.send('Second')
    await waitFor(() => sends.length === 2)
    expect(sends[1]?.model).toEqual({ provider: 'openrouter', model: 'deepseek/picked' })
    chat.queryClient.clear()
  } finally {
    usePickedModels.setState({ selected: undefined })
  }
})

test('a Codex send leaves out web and permission choices, which the bound session owns', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  useAccessOverrides.getState().change(threadId, { webMode: 'research', permissionMode: 'full_access' })
  const chat = await mountedConversation(threadId)
  await chat.send('First')
  await waitFor(() => wireSends.length === 1)
  // live: chat_web_research_regime_unsupported when an ACP run asks for research
  const payload = JSON.parse(wireSends[0]!.body) as Record<string, unknown>
  expect(payload.regime).toBe('acp')
  for (const field of ['webMode', 'webResearch', 'permissionMode'])
    expect(payload[field]).toBeUndefined()
  chat.queryClient.clear()
})

test('the second send reuses the conversation session instead of starting another', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  const chat = await mountedConversation(threadId)
  await chat.send('First')
  await waitFor(() => sends.length === 1)
  await chat.send('Second')
  await waitFor(() => sends.length === 2)
  expect(acpStarts).toHaveLength(1)
  expect(sends.map((send) => send.acpBinding?.sessionId)).toEqual(['acp-session-1', 'acp-session-1'])
  expect(sends.map((send) => send.workspaceId)).toEqual(['ws-1', 'ws-1'])
  chat.queryClient.clear()
})

test('a session already listed for the thread is adopted, not duplicated', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  acpSessions = [
    { agentId: 'codex', sessionId: 'other-thread', available: true, threadId: 'someone-else', workspaceId: 'ws-x' },
    { agentId: 'codex', sessionId: 'listed-session', available: true, threadId, workspaceId: 'ws-listed' },
  ]
  const target = await ensureAcpBinding(threadId, 'codex', undefined)
  expect(target).toEqual({ acpBinding: { agentId: 'codex', sessionId: 'listed-session' }, workspaceId: 'ws-listed' })
  expect(acpStarts).toHaveLength(0)
})

test('a double submit shares one session start', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  acpStartDelay = 30
  const [first, second] = await Promise.all([
    acpTurnOptions(threadId, 'codex', undefined),
    acpTurnOptions(threadId, 'codex', undefined),
  ])
  expect(acpStarts).toHaveLength(1)
  expect(first.acpBinding).toEqual(second.acpBinding)
})

test('a folder chosen before the first send is where the session runs', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  useChosenRuntime.getState().setFolder(threadId, '  /Users/me/Code/repo  ')
  await acpTurnOptions(threadId, 'codex', undefined)
  expect(acpStarts).toEqual([{ agentId: 'codex', projectId: 'project', cwd: '/Users/me/Code/repo' }])
})

test('a blank folder sends no cwd, so the server picks the workspace', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  useChosenRuntime.getState().setFolder(threadId, '   ')
  expect(useChosenRuntime.getState().chosen[threadId]?.folder).toBeUndefined()
  await acpTurnOptions(threadId, 'codex', undefined)
  expect(acpStarts).toEqual([{ agentId: 'codex', projectId: 'project' }])
})

test('the folder is fixed once the conversation has a session, so every runtime shares it', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(threadId, 'codex')
  useChosenRuntime.getState().setFolder(threadId, '/repo/a')
  await acpTurnOptions(threadId, 'codex', undefined)
  useChosenRuntime.getState().setFolder(threadId, '/repo/b')
  expect(useChosenRuntime.getState().chosen[threadId]?.folder).toBe('/repo/a')
  acpAgents = acpAgents.map((agent) => ({ ...agent, available: true, unavailableReason: undefined }))
  useChosenRuntime.getState().choose(threadId, 'claude')
  await acpTurnOptions(threadId, 'claude', undefined)
  expect(acpStarts.map((start) => start.cwd)).toEqual(['/repo/a', '/repo/a'])
})

test('a runtime the host cannot run starts no session and says why', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  await expect(acpTurnOptions(threadId, 'claude', undefined)).rejects.toThrow("Sign-in isn't available on this host")
  expect(acpStarts).toHaveLength(0)
})

test('a Theorem send is unchanged: no acp request and no binding', async () => {
  const threadId = `thread-${crypto.randomUUID()}`
  const chat = await mountedConversation(threadId)
  await chat.send('Plain')
  await waitFor(() => sends.length === 1)
  expect(sends[0]).toEqual({ key: sends[0]!.key, text: 'Plain' })
  expect(acpRequests).toEqual([])
  expect(await acpTurnOptions(threadId, 'theorem', undefined)).toEqual({})
  chat.queryClient.clear()
})

test('ensureAcpBinding selects the foreground session regardless of session listing order and never adopts a participant session', async () => {
  acpAgents = [
    { agentId: 'claude', label: 'Claude Code', available: true },
    { agentId: 'codex', label: 'Codex', available: true },
  ]
  const threadA = `thread-${crypto.randomUUID()}`
  acpSessions = [
    {
      agentId: 'claude',
      sessionId: 'claude-margin-reviewer',
      role: 'participant',
      available: true,
      threadId: threadA,
      workspaceId: 'ws-margin',
    },
    {
      agentId: 'claude',
      sessionId: 'claude-foreground',
      role: 'foreground',
      available: true,
      threadId: threadA,
      workspaceId: 'ws-fg',
    },
  ]
  expect(await ensureAcpBinding(threadA, 'claude', undefined)).toEqual({
    acpBinding: { agentId: 'claude', sessionId: 'claude-foreground' },
    workspaceId: 'ws-fg',
  })

  // Reversing the order of the two Claude sessions still selects the foreground one.
  const threadB = `thread-${crypto.randomUUID()}`
  acpSessions = [
    {
      agentId: 'claude',
      sessionId: 'claude-foreground-b',
      role: 'foreground',
      available: true,
      threadId: threadB,
      workspaceId: 'ws-fg-b',
    },
    {
      agentId: 'claude',
      sessionId: 'claude-margin-reviewer-b',
      role: 'participant',
      available: true,
      threadId: threadB,
      workspaceId: 'ws-margin-b',
    },
  ]
  expect(await ensureAcpBinding(threadB, 'claude', undefined)).toEqual({
    acpBinding: { agentId: 'claude', sessionId: 'claude-foreground-b' },
    workspaceId: 'ws-fg-b',
  })
  expect(acpStarts).toHaveLength(0)

  // When only peer sessions exist on the thread, ensureAcpBinding starts a new
  // foreground session rather than hijacking one. An engine older than session
  // roles lists a peer without a role; only the thread's roster names it.
  const threadC = `thread-${crypto.randomUUID()}`
  titleThreads.set(threadC, { title: 'C', revision: 1, text: '' })
  threadRosters.set(threadC, {
    threadId: threadC,
    participants: [
      {
        participantId: 'claude-peer',
        runtimeBinding: { agentId: 'claude', sessionId: 'legacy-peer-session' },
      },
    ],
    activeFamilyCounts: {},
  })
  acpSessions = [
    {
      agentId: 'claude',
      sessionId: 'claude-only-participant',
      role: 'participant',
      available: true,
      threadId: threadC,
      workspaceId: 'ws-peer',
    },
    {
      agentId: 'claude',
      sessionId: 'legacy-peer-session',
      available: true,
      threadId: threadC,
      workspaceId: 'ws-legacy-peer',
    },
  ]
  const started = await ensureAcpBinding(threadC, 'claude', undefined)
  expect(acpStarts).toEqual([{ agentId: 'claude', projectId: 'project' }])
  expect(started).toEqual({
    acpBinding: { agentId: 'claude', sessionId: 'acp-session-1' },
    workspaceId: 'ws-1',
  })

  // A roster that cannot be read is not an empty one: nothing is adopted and
  // nothing is started.
  const threadD = `thread-${crypto.randomUUID()}`
  threadRosters.set(threadD, null)
  acpSessions = [
    { agentId: 'claude', sessionId: 'unlabelled', available: true, threadId: threadD, workspaceId: 'ws-d' },
  ]
  await expect(ensureAcpBinding(threadD, 'claude', undefined)).rejects.toThrow()
  expect(acpStarts).toHaveLength(1)
  expect(useChosenRuntime.getState().chosen[threadD]?.sessions.claude).toBeUndefined()
})

test('draft local runtime folder fallback works before adopt moves it to durable conversation id', () => {
  const local = `local-${crypto.randomUUID()}`
  const durable = `durable-${crypto.randomUUID()}`
  useChosenRuntime.getState().choose(local, 'codex')
  useChosenRuntime.getState().setFolder(durable, '/Users/me/draft', local)
  expect(chosenRuntimeEntry(useChosenRuntime.getState(), durable, local)?.folder).toBe(
    '/Users/me/draft',
  )
  useChosenRuntime.getState().adopt(local, durable)
  expect(useChosenRuntime.getState().chosen[durable]?.folder).toBe('/Users/me/draft')
  expect(useChosenRuntime.getState().chosen[local]).toBeUndefined()
})

test.each(['research', 'off'] as const)(
  'side card applies conversation access with Web %s',
  async (webMode) => {
    const id = crypto.randomUUID()
    useAccessOverrides
      .getState()
      .change(id, { permissionMode: 'full_access', webMode })
    const side = await createSideChatModel('project', {
      scope: 'fresh',
      reopen: id,
    })
    const origin = { kind: 'card', name: 'Totals' }
    const steps = side.adapter.run({
      ...options('Check totals'),
      runConfig: { custom: { theoremTurnOptions: { origin } } },
    })
    if (!(Symbol.asyncIterator in steps))
      throw new Error('Expected a streamed reply')
    lostReplies = 1
    await expect(drain(steps)).rejects.toThrow()
    expect(
      JSON.parse(window.sessionStorage.getItem('theorem.pending-send:' + id)!),
    ).toMatchObject({
      key: wireSends[0]!.key,
      body: wireSends[0]!.body,
    })
    const body = JSON.parse(wireSends[0]!.body)
    expect(body).toMatchObject({
      origin,
      permissionMode: 'ask',
      webMode: webMode === 'off' ? 'off' : 'auto',
    })
    expect(body).not.toHaveProperty('webResearch')
  },
)

test.each(['retry', 'edit'] as const)(
  'stored card access on message %s',
  async (operation) => {
    const id = crypto.randomUUID()
    titleThreads.set(id, { revision: 1, title: 'Example', text: 'Original' })
    const origin = { kind: 'card', name: 'Totals' }
    const turn = options(operation === 'retry' ? 'Original' : 'Changed')
    Object.assign(turn.messages[0]!, {
      metadata: { custom: { [ORIGIN_METADATA]: origin } },
    })
    const original = globalThis.fetch
    let body: unknown
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const request = new Request(input, init)
      if (!request.url.endsWith('/first-user/' + operation))
        return original(request)
      body = await request.json()
      return Response.json({
        record: { messageId: 'first-user' },
        run: { runId: 'run-1' },
      })
    }) as typeof fetch
    try {
      await drain(
        runTurn(id, turn, {
          permissionMode: 'full_access',
          webMode: 'research',
          webResearch: true,
        }),
      )
      expect(body).toMatchObject({ permissionMode: 'ask', webMode: 'auto' })
      expect(body).not.toHaveProperty('webResearch')
      if (operation === 'retry') expect(body).not.toHaveProperty('origin')
      else expect(body).toMatchObject({ origin, text: 'Changed' })
    } finally {
      globalThis.fetch = original
    }
  },
)

test.each(['override', 'reset'] as const)(
  'adopting access preserves a destination %s',
  async (choice) => {
    const id = crypto.randomUUID()
    const create = spyOn(theorem().chat.threads, 'create').mockResolvedValue({
      record: { threadId: id },
    } as Awaited<
      ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
    >)
    titleThreads.set(id, { revision: 1, title: 'Example', text: '' })
    try {
      const chat = await chatWithPlanChip(undefined)
      const local = chat.localId()
      const store = useAccessOverrides.getState()
      store.change(local, {
        permissionMode: 'full_access',
        webMode: 'research',
      })
      const strict = { permissionMode: 'ask', webMode: 'off' } as const
      if (choice === 'reset') store.reset(id)
      else store.take(id, strict)
      await chat.initialize()
      await waitFor(() => !useAccessOverrides.getState().byThread[local])
      expect(useAccessOverrides.getState().unsaved[local]).toBeUndefined()
      expect(useAccessOverrides.getState().unsaved[id]).toBe(
        choice === 'reset' ? true : undefined,
      )
      await chat.send('Review')
      const body = JSON.parse(wireSends[0]!.body)
      expect(body).toMatchObject(
        choice === 'reset'
          ? { permissionMode: 'auto', webMode: 'auto' }
          : strict,
      )
      expect(body).not.toHaveProperty('webResearch')
    } finally {
      create.mockRestore()
    }
  },
)

const retryOwner = { tenantId: 't', principalId: 'person' }
const retryOrigin = { kind: 'app', name: 'Budget' }
const retryAccess = { permissionMode: 'ask', webMode: 'off' }
function savedAppBody(text: string, origin: unknown = retryOrigin) {
  return JSON.stringify({ text, origin, branchId: 'branch-1', ...retryAccess })
}

test.each([
  {},
  { webResearch: true },
  { origin: retryOrigin },
  { origin: retryOrigin, webResearch: true },
  { origin: retryOrigin, permissionMode: 'auto', webMode: 'auto' },
  {
    origin: retryOrigin,
    regime: 'acp',
    acpBinding: { agentId: 'codex', sessionId: 'session' },
  },
])(
  'supported saved access %p replays unchanged after reload',
  async (fields) => {
    const id = crypto.randomUUID()
    const body = JSON.stringify({
      text: 'Review',
      branchId: 'branch-1',
      ...fields,
    })
    window.sessionStorage.setItem(
      'theorem.pending-send:' + id,
      JSON.stringify({
        owner: { tenantId: 't', principalId: 'person' },
        key: 'same',
        revision: '1',
        body,
      }),
    )
    window.dispatchEvent(new Event('pagehide'))
    await bootstrap(true)
    if ('webResearch' in fields && fields.webResearch)
      storedPendingText = 'Review'
    const chat = await openChat(id)
    await waitFor(chat.retryAvailable)
    expect(wireSends).toHaveLength(0)
    if ('webResearch' in fields && fields.webResearch)
      expect(document.body.textContent).toContain('Web Research')
    await chat.retry()
    await waitFor(() => wireSends.length === 1)
    expect(wireSends[0]).toMatchObject({ key: 'same', body })
  },
)

test('initializing a chat retires a draft reset even without an override', async () => {
  const id = crypto.randomUUID()
  const create = spyOn(theorem().chat.threads, 'create').mockResolvedValue({
    record: { threadId: id },
  } as Awaited<
    ReturnType<ReturnType<typeof theorem>['chat']['threads']['create']>
  >)
  titleThreads.set(id, { revision: 1, title: 'Example', text: '' })
  try {
    const chat = await chatWithPlanChip(undefined)
    const local = chat.localId()
    useAccessOverrides.getState().reset(local)
    useAccessOverrides
      .getState()
      .take(id, { permissionMode: 'ask', webMode: 'off' })
    await chat.initialize()
    await waitFor(() => !useAccessOverrides.getState().unsaved[local])
    await chat.send('Review')
    expect(JSON.parse(wireSends[0]!.body)).toMatchObject(retryAccess)
  } finally {
    create.mockRestore()
  }
})

test('retrying a user message inherits an app or card origin from its metadata and sends no origin for other stored origins', async () => {
  // 1. App origin on message metadata with no theoremTurnOptions.origin (retry/reload).
  const appOptions = options('Retry app prompt')
  ;(appOptions.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
    custom: { [ORIGIN_METADATA]: { kind: 'app', name: 'Trip planner' } },
  }
  await drain(runTurn(`thread-retry-app-${crypto.randomUUID()}`, appOptions))
  expect(sends.at(-1)?.origin).toEqual({ kind: 'app', name: 'Trip planner' })

  // 2. Non-app/card stored origin sends no outgoing origin field.
  const otherOptions = options('Retry workflow prompt')
  ;(otherOptions.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
    custom: { [ORIGIN_METADATA]: { kind: 'other', from: 'Nightly workflow' } },
  }
  await drain(runTurn(`thread-retry-other-${crypto.randomUUID()}`, otherOptions))
  expect(sends.at(-1)?.origin).toBeUndefined()
})

test.each(['app', 'card', 'new App'] as const)(
  '%s text does not request skills or inherit elevated access',
  async (scenario) => {
    const fresh = scenario === 'new App'
    const kind = fresh ? 'app' : scenario
    const threadId = `thread-app-skill-${crypto.randomUUID()}`
    if (fresh) foregroundCreateId = threadId
    let aui: ReturnType<typeof useAui>
    function Chat() {
      aui = useAui()
      const open = useAuiState(
        (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
      )
      return createElement('output', { 'data-open': open })
    }
    const { container } = await render(
      createElement(TheoremRuntimeProvider, {
        projectId: 'project',
        threadId: fresh ? undefined : threadId,
        onThreadIdChange: () => {},
        children: createElement(Chat),
      }),
    )
    const open = () =>
      container.querySelector('output')?.getAttribute('data-open')
    await waitFor(() => (fresh ? open() : open() === threadId))

    const directiveText = `${defaultDirectiveFormatter.serialize({
      type: 'skill',
      id: 'deploy-prod',
      label: 'Deploy Prod',
    })} run now`
    const origin = { kind, name: 'Helper' }
    useAccessOverrides
      .getState()
      .change(open()!, { webMode: 'research', permissionMode: 'full_access' })
    lostReplies = 1
    await act(async () => {
      aui.thread.append({
        role: 'user',
        content: [{ type: 'text', text: directiveText }],
        metadata: { custom: { [ORIGIN_METADATA]: origin } },
        runConfig: { custom: { theoremTurnOptions: { origin } } },
      })
    })
    await waitFor(() => sends.length === 1)
    expect(sends[0]?.origin).toEqual(origin)
    expect(sends[0]?.skills).toBeUndefined()
    expect(
      JSON.parse(
        window.sessionStorage.getItem('theorem.pending-send:' + threadId)!,
      ),
    ).toMatchObject({
      key: wireSends[0]!.key,
      body: wireSends[0]!.body,
    })
    const body = JSON.parse(wireSends[0]!.body)
    expect(body).toMatchObject({ webMode: 'auto', permissionMode: 'ask' })
    expect(body.webResearch).toBeUndefined()
  },
)

test('a saved send shows its original access after reload and replays its exact request', async () => {
  const id = crypto.randomUUID()
  lostReplies = 1
  const request = {
    ...options('Review the changes'),
    runConfig: {
      custom: {
        theoremTurnOptions: {
          permissionMode: 'full_access',
          webMode: 'research',
          webResearch: true,
        },
      },
    },
  }
  await expect(drain(runTurn(id, request))).rejects.toThrow()
  const first = wireSends[0]!
  window.dispatchEvent(new Event('pagehide'))
  useAccessOverrides.getState().change(id, { permissionMode: 'ask', webMode: 'off' })
  const chat = await openChat(id)
  await waitFor(chat.retryAvailable)
  expect(document.body.textContent).toContain('Full access')
  expect(document.body.textContent).toContain('Research')
  await chat.retry()
  await waitFor(() => wireSends.length === 2)
  expect(wireSends[1]).toMatchObject({ key: first.key, body: first.body })
})

test('a refused send with an origin survives reload for its account and thread, never enters the composer, and retries with its own references and agent', async () => {
  await bootstrap(true)
  clearRefusedOriginSends()
  const threadId = `thread-refused-origin-${crypto.randomUUID()}`
  const otherThreadId = `thread-other-${crypto.randomUUID()}`
  const origin = { kind: 'app', name: 'Budget App' }
  const appRef = {
    label: 'Budget App',
    location: {
      resource: {
        kind: 'graph-object' as const,
        objectId: 'app-budget',
        objectType: 'theorem.app',
      },
    },
    excerpt: '{"total":42}',
  }
  const baseOptions = options('Recalculate totals')
  const appOptions: ChatModelRunOptions = {
    ...baseOptions,
    runConfig: {
      custom: {
        theoremTurnOptions: {
          origin,
          agent: 'agent-finance',
          permissionMode: 'ask',
          webMode: 'off',
          contextReferences: [appRef],
        },
      },
    },
  }
  ;(appOptions.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
    custom: { [ORIGIN_METADATA]: origin },
  }
  lostReplies = 1
  await expect(drain(runTurn(threadId, appOptions))).rejects.toThrow()
  expect(pendingSendKey(threadId)).toBeDefined()

  answers = [revisionConflict()]
  const firstOpen = await openChat(threadId)
  await firstOpen.retry()

  // The refused App words never go into the person's composer.
  const refusedCard = await waitFor(() =>
    document.body.querySelector<HTMLElement>('[data-slot="refused-origin-send"]'),
  )
  expect(firstOpen.composer()?.textContent).toBe('')
  expect(takeRefusedText(threadId)).toBeUndefined()
  expect(refusedCard.textContent).toContain('From the App “Budget App”')
  expect(refusedCard.querySelector('bdi')?.textContent).toBe('Budget App')
  expect(refusedCard.querySelector('[role="alert"]')?.textContent).toContain('not sent')
  expect(
    refusedCard.querySelector('[data-slot="refused-origin-text"]')?.textContent,
  ).toBe('Recalculate totals')

  // Simulate a page reload (pagehide clears in-memory state; sessionStorage remains).
  await cleanup()
  window.dispatchEvent(new Event('pagehide'))
  clearRefusedOriginSends()

  // Same account in a different conversation does NOT see the refused send.
  await bootstrap(true)
  await openChat(otherThreadId)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(document.body.querySelector('[data-slot="refused-origin-send"]')).toBeNull()
  await cleanup()

  // Same account in the same conversation restores the refused send after reload.
  await openChat(threadId)
  const reloadedCard = await waitFor(() =>
    document.body.querySelector<HTMLElement>('[data-slot="refused-origin-send"]'),
  )
  expect(reloadedCard.textContent).toContain('From the App “Budget App”')
  expect(
    reloadedCard.querySelector('[data-slot="refused-origin-text"]')?.textContent,
  ).toBe('Recalculate totals')

  // Stage an unrelated reference in the person's composer draft: Retry must NOT
  // attach or consume it, and must resend the refused turn's own references + agent.
  const draftRef = {
    label: 'Secret draft note',
    location: {
      resource: {
        kind: 'graph-object' as const,
        objectId: 'doc-secret',
        objectType: 'theorem.document',
      },
    },
    excerpt: 'private draft',
  }
  const draftKey = recipientDraftKey(threadId, null)
  useComposerReferences.getState().addForDraft(draftKey, draftRef)

  expect(reloadedCard.textContent).toContain('Ask')
  expect(reloadedCard.textContent).toContain('Off')
  const retryButton = [...reloadedCard.querySelectorAll('button')].find(
    (b) => b.textContent === 'Retry',
  )!
  await act(async () => {
    const clickEvent = new MouseEvent('click', { bubbles: true, detail: 1 })
    Object.defineProperty(clickEvent, 'isTrusted', { value: true })
    retryButton.dispatchEvent(clickEvent)
  })
  await waitFor(() => sends.length === 3)
  expect(sends.at(-1)?.text).toBe('Recalculate totals')
  expect(sends.at(-1)?.origin).toEqual(origin)
  expect(sends.at(-1)?.agent).toBe('agent-finance')
  expect(sends.at(-1)?.contextReferences).toEqual([appRef])
  expect(wireSends.at(-1)).toMatchObject({ key: wireSends[0]!.key, body: wireSends[0]!.body })
  // The person's draft references were left untouched.
  expect(useComposerReferences.getState().forDraft(draftKey)).toEqual([draftRef])

  useComposerReferences.getState().consumeForDraft(draftKey, [draftRef])
  dismissRefusedOriginSend(threadId)
  clearRefusedOriginSends()
})

test('refused origin send survives throwing storage in memory, drops on conversation delete, sweeps on account switch/sign-out, and restores on BFCache pageshow', async () => {
  clearRefusedOriginSends()
  clearSessionOnSignOut()
  bootstrapPrincipal = 'person'
  await bootstrap(true)

  const stageRefused = async (threadId: string, text: string) => {
    const origin = { kind: 'app', name: 'Budget App' }
    const baseOptions = options(text)
    const appOptions: ChatModelRunOptions = {
      ...baseOptions,
      runConfig: { custom: { theoremTurnOptions: { origin } } },
    }
    ;(appOptions.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
      custom: { [ORIGIN_METADATA]: origin },
    }
    lostReplies = 1
    await expect(drain(runTurn(threadId, appOptions))).rejects.toThrow()
    answers = [revisionConflict()]
    await expect(retrySavedSend(threadId)).rejects.toThrow()
  }

  // 1. Throwing sessionStorage still records in memory first and Dismiss still clears memory.
  const brokenThread = `thread-broken-storage-${crypto.randomUUID()}`
  const origin = { kind: 'app', name: 'Budget App' }
  const brokenOpts: ChatModelRunOptions = {
    ...options('Keep in memory despite quota'),
    runConfig: { custom: { theoremTurnOptions: { origin } } },
  }
  ;(brokenOpts.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
    custom: { [ORIGIN_METADATA]: origin },
  }
  lostReplies = 1
  await expect(drain(runTurn(brokenThread, brokenOpts))).rejects.toThrow()
  answers = [revisionConflict()]
  const realSet = window.sessionStorage.setItem.bind(window.sessionStorage)
  const restoreSet = replaceStorageMethod(
    window.sessionStorage,
    'setItem',
    (key: string, value: string) => {
      if (key.startsWith('theorem.refused-origin-v1:')) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      }
      return realSet(key, value)
    },
  )
  const realRemove = window.sessionStorage.removeItem.bind(
    window.sessionStorage,
  )
  const restoreRemove = replaceStorageMethod(
    window.sessionStorage,
    'removeItem',
    (key: string) => {
      if (key.startsWith('theorem.refused-origin-v1:')) {
        throw new DOMException('Blocked', 'SecurityError')
      }
      return realRemove(key)
    },
  )
  try {
    await expect(retrySavedSend(brokenThread)).rejects.toThrow()
    await openChat(brokenThread)
    const card = await waitFor(() =>
      document.body.querySelector<HTMLElement>('[data-slot="refused-origin-send"]'),
    )
    expect(card.textContent).toContain('Keep in memory despite quota')
    const dismissBtn = [...card.querySelectorAll('button')].find(
      (b) => b.textContent === 'Dismiss',
    )!
    await act(async () => dismissBtn.click())
    await waitFor(
      () => document.body.querySelector('[data-slot="refused-origin-send"]') === null,
    )
    await cleanup()
  } finally {
    restoreSet()
    restoreRemove()
  }

  // 2. Deleting a conversation drops its refused message ONLY after delete succeeds.
  const delThread = `thread-delete-refused-${crypto.randomUUID()}`
  await stageRefused(delThread, 'Delete me with thread')
  const storageKey = `theorem.refused-origin-v1:${delThread}`
  expect(window.sessionStorage.getItem(storageKey)).not.toBeNull()
  const listAdapter = createThreadListAdapter(() => 'project')
  deleteShouldFail = true
  try {
    await expect(listAdapter.delete(delThread)).rejects.toThrow()
    expect(window.sessionStorage.getItem(storageKey)).not.toBeNull()
  } finally {
    deleteShouldFail = false
  }
  await listAdapter.delete(delThread)
  expect(window.sessionStorage.getItem(storageKey)).toBeNull()

  // 3. Failed session check (503) and pagehide only clear memory; BFCache pageshow restores for same account.
  const bfThread = `thread-bfcache-${crypto.randomUUID()}`
  await stageRefused(bfThread, 'Return after BFCache')
  const bfKey = `theorem.refused-origin-v1:${bfThread}`
  await openChat(bfThread)
  await waitFor(() =>
    document.body.querySelector('[data-slot="refused-origin-send"]'),
  )

  bootstrapFailures = 1
  await expect(bootstrap(true)).rejects.toThrow()
  await waitFor(
    () => document.body.querySelector('[data-slot="refused-origin-send"]') === null,
  )
  // Transient failure did NOT wipe sessionStorage.
  expect(window.sessionStorage.getItem(bfKey)).not.toBeNull()

  // Leave page (pagehide) clears memory only, keeping sessionStorage for BFCache return.
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(window.sessionStorage.getItem(bfKey)).not.toBeNull()

  // BFCache restore (pageshow with persisted: true) re-bootstraps and restores for the same account.
  const persistedShow = new Event('pageshow')
  Object.defineProperty(persistedShow, 'persisted', { value: true })
  await act(async () => {
    window.dispatchEvent(persistedShow)
  })
  await waitFor(() =>
    document.body.querySelector('[data-slot="refused-origin-send"]'),
  )

  // BFCache restore under a DIFFERENT account sweeps storage and does NOT restore the card.
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await waitFor(
    () => document.body.querySelector('[data-slot="refused-origin-send"]') === null,
  )
  bootstrapPrincipal = 'other-person'
  const persistedShowOther = new Event('pageshow')
  Object.defineProperty(persistedShowOther, 'persisted', { value: true })
  await act(async () => {
    window.dispatchEvent(persistedShowOther)
  })
  await waitFor(() => window.sessionStorage.getItem(bfKey) === null)
  expect(document.body.querySelector('[data-slot="refused-origin-send"]')).toBeNull()
  await cleanup()

  expect(sessionPageChanged()).toBe(true)
  startSessionPage(() => {})
  // 4. Deleting a thread via clearRefusedOriginSend removes a live mounted refused-origin card via subscribeRefusedOriginCleared.
  bootstrapPrincipal = 'person'
  await bootstrap(true)
  const clearedThread = `thread-cleared-sub-${crypto.randomUUID()}`
  await stageRefused(clearedThread, 'Drop on external delete')
  await openChat(clearedThread)
  await waitFor(() =>
    document.body.querySelector('[data-slot="refused-origin-send"]'),
  )
  await act(async () => {
    clearRefusedOriginSend(clearedThread)
  })
  await waitFor(
    () => document.body.querySelector('[data-slot="refused-origin-send"]') === null,
  )
  await cleanup()

  // 5. signOut sweeps refused-origin storage only after /auth/sign-out succeeds and notifies other tabs.
  const signOutThread = `thread-signout-${crypto.randomUUID()}`
  await stageRefused(signOutThread, 'Wipe on sign-out')
  const signOutKey = `theorem.refused-origin-v1:${signOutThread}`
  expect(window.sessionStorage.getItem(signOutKey)).not.toBeNull()
  const assigned: string[] = []
  const restoreLocation = saveProperty(window, 'location')
  const savedLocation = window.location
  const savedFetch = globalThis.fetch
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...savedLocation, assign: (url: string) => assigned.push(url) },
  })
  try {
    // Non-ok /auth/sign-out leaves stored refused-origin records untouched.
    globalThis.fetch = (async () =>
      new Response(null, { status: 500 })) as unknown as typeof fetch
    await signOut()
    globalThis.fetch = savedFetch
    expect(window.sessionStorage.getItem(signOutKey)).not.toBeNull()

    // Successful /auth/sign-out sweeps refused-origin records, clears this tab's
    // live session/card, and broadcasts the cross-tab storage signal before leaving.
    await openChat(signOutThread)
    await waitFor(() =>
      document.body.querySelector('[data-slot="refused-origin-send"]'),
    )
    const signaledKeys: string[] = []
    const restoreLocal = saveProperty(window, 'localStorage')
    const origLocal = window.localStorage
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => origLocal.getItem(key),
        setItem: (key: string, value: string) => {
          signaledKeys.push(key)
          origLocal.setItem(key, value)
        },
        removeItem: (key: string) => origLocal.removeItem(key),
        clear: () => origLocal.clear(),
        key: (index: number) => origLocal.key(index),
        get length() {
          return origLocal.length
        },
      },
    })
    try {
      globalThis.fetch = (async () =>
        new Response(null, { status: 200 })) as unknown as typeof fetch
      await act(async () => {
        await signOut()
      })
    } finally {
      restoreLocal()
    }
    expect(window.sessionStorage.getItem(signOutKey)).toBeNull()
    expect(signaledKeys).toContain('theorem.session-sign-out')
    expect(
      document.body.querySelector('[data-slot="refused-origin-send"]'),
    ).toBeNull()
    expect(assigned.at(-1)).toBe('/')
    // Direct holdRefusedOriginSend refuses writes while signed out.
    expect(
      holdRefusedOriginSend(signOutThread, {
        retryKey: crypto.randomUUID(),
        retryBody: savedAppBody('Stale after sign-out'),
        text: 'Stale after sign-out',
        reason: 'Refused',
        origin: { kind: 'app', name: 'Budget App' },
        owner: { tenantId: 'tenant', principalId: 'person' },
      }),
    ).toBe(false)
    expect(window.sessionStorage.getItem(signOutKey)).toBeNull()
    await cleanup()
  } finally {
    globalThis.fetch = savedFetch
    restoreLocation()
  }

  // A cross-tab sign-out storage event clears both storage and any mounted card in another tab.
  await bootstrap(true)
  const tabThread = `thread-other-tab-${crypto.randomUUID()}`
  await stageRefused(tabThread, 'Wipe from other tab')
  const tabKey = `theorem.refused-origin-v1:${tabThread}`
  await openChat(tabThread)
  await waitFor(() =>
    document.body.querySelector('[data-slot="refused-origin-send"]'),
  )
  await act(async () => {
    const storageEvent = new Event('storage')
    Object.defineProperty(storageEvent, 'key', {
      value: 'theorem.session-sign-out',
    })
    Object.defineProperty(storageEvent, 'newValue', {
      value: String(Date.now()),
    })
    window.localStorage.setItem('theorem.session-sign-out', crypto.randomUUID())
    window.dispatchEvent(storageEvent)
  })
  await waitFor(
    () => document.body.querySelector('[data-slot="refused-origin-send"]') === null,
  )
  expect(window.sessionStorage.getItem(tabKey)).toBeNull()
  await cleanup()

  // A late RefusedSend arriving after cross-tab sign-out (or another account
  // signing in) neither writes to sessionStorage nor shows a card on screen.
  bootstrapPrincipal = 'person'
  await bootstrap(true)
  const lateThread = `thread-late-refusal-${crypto.randomUUID()}`
  const lateKey = `theorem.refused-origin-v1:${lateThread}`
  const lateOrigin = { kind: 'app', name: 'Budget App' }
  const lateOpts: ChatModelRunOptions = {
    ...options('Late refusal after sign-out'),
    runConfig: { custom: { theoremTurnOptions: { origin: lateOrigin } } },
  }
  ;(lateOpts.messages[0] as unknown as { metadata: { custom: Record<string, unknown> } }).metadata = {
    custom: { [ORIGIN_METADATA]: lateOrigin },
  }
  lostReplies = 1
  await expect(drain(runTurn(lateThread, lateOpts))).rejects.toThrow()
  let releaseRefusal!: () => void
  const origFetch = globalThis.fetch
  const refusalGate = new Promise<void>((resolve) => {
    releaseRefusal = resolve
  })
  let sawPost = false
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (method === 'POST' && url.includes(`/threads/${lateThread}/messages`)) {
      sawPost = true
      await refusalGate
      return revisionConflict()
    }
    return origFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const inFlight = retrySavedSend(lateThread)
    await waitFor(() => (sawPost ? true : null))
    // Another tab signs out while retrySavedSend is still waiting on the server.
    await act(async () => {
      const storageEvent = new Event('storage')
      Object.defineProperty(storageEvent, 'key', {
        value: 'theorem.session-sign-out',
      })
      Object.defineProperty(storageEvent, 'newValue', {
        value: String(Date.now()),
      })
      window.localStorage.setItem(
        'theorem.session-sign-out',
        crypto.randomUUID(),
      )
      window.dispatchEvent(storageEvent)
    })
    releaseRefusal()
    await expect(inFlight).rejects.toThrow()
    expect(window.sessionStorage.getItem(lateKey)).toBeNull()
    await openChat(lateThread)
    const lateCard = document.body.querySelector(
      '[data-slot="refused-origin-send"]',
    )
    await cleanup()
    expect(lateCard === null).toBe(true)

    // Also verify holdRefusedOriginSend refuses a mismatched owner when Account B is live.
    startSessionPage(() => {})
    bootstrapPrincipal = 'other-person'
    await bootstrap(true)
    expect(
      holdRefusedOriginSend(lateThread, {
        retryKey: crypto.randomUUID(),
        retryBody: savedAppBody('Account A refusal'),
        text: 'Account A refusal',
        reason: 'Refused',
        origin: { kind: 'app', name: 'Budget App' },
        owner: { tenantId: 'tenant', principalId: 'person' },
      }),
    ).toBe(false)
    expect(window.sessionStorage.getItem(lateKey)).toBeNull()
  } finally {
    globalThis.fetch = origFetch
    await cleanup()
  }

  // 6. Real sign-out (401 from bootstrap) sweeps all stored refused-origin records.
  await bootstrap(true)
  const unauthThread = `thread-401-${crypto.randomUUID()}`
  await stageRefused(unauthThread, 'Wipe on 401')
  const unauthKey = `theorem.refused-origin-v1:${unauthThread}`
  expect(window.sessionStorage.getItem(unauthKey)).not.toBeNull()
  bootstrapStatus = 401
  await expect(bootstrap(true)).rejects.toThrow()
  expect(window.sessionStorage.getItem(unauthKey)).toBeNull()
  clearRefusedOriginSends()
})

test('recoverPendingSend installs the session via bootstrap(true), avoids races and post-sign-out resumes, and ComposerSavedSend isolates GitHub items in bdi', async () => {
  // 1. Cold-start recoverPendingSend after pagehide installs the session,
  //    publishes the owner once, reuses bootstrapPromise on bootstrap(false),
  //    and enables a cold-start RefusedSend to be held and rendered.
  bootstrapPrincipal = 'person'
  await bootstrap(true)
  const coldThread = `thread-cold-rec-${crypto.randomUUID()}`
  const coldKey = `theorem.refused-origin-v1:${coldThread}`
  const coldOrigin = {
    from: 'hubot',
    place: 'a GitHub comment on مشروع/أ#12 (https://github.com/octo/app/issues/1)',
  }
  const coldOpts: ChatModelRunOptions = {
    ...options('Cold start recovery'),
    runConfig: {
      custom: { theoremTurnOptions: { origin: { kind: 'app', name: 'Board' } } },
    },
  }
  ;(
    coldOpts.messages[0] as unknown as {
      metadata: { custom: Record<string, unknown> }
    }
  ).metadata = {
    custom: { [ORIGIN_METADATA]: { kind: 'app', name: 'Board' } },
  }
  lostReplies = 1
  await expect(drain(runTurn(coldThread, coldOpts))).rejects.toThrow()

  // Simulate cold start (no authoritativeBootstrap, no bootstrapPromise).
  window.dispatchEvent(new Event('pagehide'))
  expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(false)

  const published: Array<string | null> = []
  const unsub = subscribeSessionOwner((o) =>
    published.push(o ? `${o.tenantId}:${o.principalId}` : null),
  )
  let bootstrapCalls = 0
  const savedFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.endsWith('/bootstrap')) bootstrapCalls += 1
    if (url.includes(`/threads/${coldThread}/messages`)) return revisionConflict()
    return savedFetch(input, init)
  }) as unknown as typeof fetch
  try {
    await expect(retrySavedSend(coldThread)).rejects.toThrow()
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(true)
    expect(window.sessionStorage.getItem(coldKey)).not.toBeNull()
    expect(published).toEqual(['t:person'])
    // Subsequent bootstrap(false) reuses the cached promise with 0 extra fetches and 0 extra publishes.
    await bootstrap(false)
    expect(bootstrapCalls).toBe(1)
    expect(published).toEqual(['t:person'])
  } finally {
    globalThis.fetch = savedFetch
    unsub()
  }

  // 2. Concurrent stale bootstrap() resolving AFTER recoverPendingSend does NOT
  //    overwrite the live session or CSRF token, and sign-out while recoverPendingSend
  //    waits on bootstrap(true) aborts without resuming or clearing the pending send.
  const raceThread = `thread-race-rec-${crypto.randomUUID()}`
  const raceOpts: ChatModelRunOptions = {
    ...options('Race recovery'),
    runConfig: {
      custom: { theoremTurnOptions: { origin: { kind: 'app', name: 'Board' } } },
    },
  }
  lostReplies = 1
  await expect(drain(runTurn(raceThread, raceOpts))).rejects.toThrow()
  let releaseStaleBoot!: () => void
  const staleGate = new Promise<void>((r) => {
    releaseStaleBoot = r
  })
  let releaseSignOutBoot!: () => void
  const signOutGate = new Promise<void>((r) => {
    releaseSignOutBoot = r
  })
  let phase: 'stale-first' | 'recover-second' | 'signout-wait' | 'pass' = 'stale-first'
  let signOutBootStarted = false
  let resumedDuringRace = 0
  const savedFetch2 = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (url.endsWith('/bootstrap')) {
      if (phase === 'stale-first') {
        phase = 'recover-second'
        await staleGate
        return Response.json({
          csrfToken: 'csrf-stale-alice',
          tenantId: 't',
          principalId: 'alice-stale',
        })
      }
      if (phase === 'recover-second') {
        phase = 'pass'
        return Response.json({
          csrfToken: 'csrf-fresh-person',
          tenantId: 't',
          principalId: 'person',
        })
      }
      if (phase === 'signout-wait') {
        signOutBootStarted = true
        await signOutGate
        return Response.json({
          csrfToken: 'csrf-pre-signout',
          tenantId: 't',
          principalId: 'person',
        })
      }
    }
    if (method === 'POST' && url.includes(`/threads/${raceThread}/messages`) && phase !== 'pass') {
      resumedDuringRace += 1
      return Response.json({ run: { runId: 'run-race' } })
    }
    if (method === 'POST' && url.includes(`/threads/${raceThread}/messages`) && phase === 'pass' && !lostReplies) {
      resumedDuringRace += 1
      return Response.json({ run: { runId: 'run-race' } })
    }
    return savedFetch2(input, init)
  }) as unknown as typeof fetch
  try {
    // Case 2A: stale bootstrap(true) starts first; recoverPendingSend starts second and wins.
    const staleBoot = bootstrap(true)
    const recovered = await recoverPendingSend(raceThread, undefined, undefined, true)
    expect(recovered).toBe('run-race')
    expect(cachedCsrfToken()).toBe('csrf-fresh-person')
    releaseStaleBoot()
    await expect(staleBoot).rejects.toThrow('A newer session check')
    expect(cachedCsrfToken()).toBe('csrf-fresh-person')
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(true)
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'alice-stale' })).toBe(false)

    // Case 2C: sign-out while recoverPendingSend awaits bootstrap(true) leaves pending send intact and never resumes.
    lostReplies = 1
    await expect(drain(runTurn(raceThread, raceOpts))).rejects.toThrow()
    resumedDuringRace = 0
    phase = 'signout-wait'
    const pendingKeyBefore = pendingSendKey(raceThread)
    const signOutRecovery = recoverPendingSend(raceThread, undefined, undefined, true)
    await waitFor(() => (signOutBootStarted ? true : null))
    clearSessionOnSignOut()
    releaseSignOutBoot()
    await expect(signOutRecovery).rejects.toThrow(/session changed/i)
    expect(resumedDuringRace).toBe(0)
    expect(pendingSendKey(raceThread)).toBe(pendingKeyBefore)
  } finally {
    globalThis.fetch = savedFetch2
  }

  // 3. ComposerSavedSend wraps both GitHub author and RTL item in separate <bdi> elements.
  bootstrapPrincipal = 'person'
  await bootstrap(true)
  const bdiThread = `thread-bdi-${crypto.randomUUID()}`
  expect(
    holdRefusedOriginSend(bdiThread, {
      retryKey: crypto.randomUUID(),
      retryBody: savedAppBody('GitHub body', coldOrigin),
      text: 'GitHub body',
      reason: 'Refused',
      origin: coldOrigin,
      owner: { tenantId: 't', principalId: 'person' },
    }),
  ).toBe(true)
  const view = await render(
    createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId: bdiThread,
      onThreadIdChange: () => {},
      children: createElement(ComposerSavedSend),
    }),
  )
  const card = await waitFor(() =>
    view.container.querySelector('[data-slot="refused-origin-send"]'),
  )
  const bdis = [...card.querySelectorAll('bdi')].map((el) => el.textContent)
  expect(bdis).toEqual(['hubot', 'مشروع/أ#12'])
  await cleanup()
  clearRefusedOriginSends()
})

test('RefusedSend during an in-flight bootstrap(true) waits for refresh, keeps for same account, drops for other account, and hides the stored reply until verification after a refresh failure', async () => {
  const stagePending = async (threadId: string, text: string) => {
    bootstrapPrincipal = 'person'
    bootstrapStatus = undefined
    await bootstrap(true)
    const opts: ChatModelRunOptions = {
      ...options(text),
      runConfig: {
        custom: { theoremTurnOptions: { origin: { kind: 'app', name: 'Budget App' } } },
      },
    }
    lostReplies = 1
    await expect(drain(runTurn(threadId, opts))).rejects.toThrow()
  }

  // Case A: bootstrap(true) refresh in flight for the SAME account -> refusal is kept!
  const sameThread = `thread-r3-same-${crypto.randomUUID()}`
  await stagePending(sameThread, 'Keep during same-account refresh')
  let releaseRefreshA!: () => void
  const gateA = new Promise<void>((r) => {
    releaseRefreshA = r
  })
  let releasePostA!: () => void
  const postGateA = new Promise<void>((r) => {
    releasePostA = r
  })
  let sawPostA = false
  let refreshStartedA = false
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (method === 'POST' && url.includes(`/threads/${sameThread}/messages`)) {
      sawPostA = true
      await postGateA
      return revisionConflict()
    }
    if (sawPostA && url.endsWith('/bootstrap')) {
      refreshStartedA = true
      await gateA
      return Response.json({
        csrfToken: 'csrf-refreshed-same',
        tenantId: 't',
        principalId: 'person',
      })
    }
    return origFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const retryPromise = retrySavedSend(sameThread)
    await waitFor(() => (sawPostA ? true : null))
    const refresh = bootstrap(true)
    await waitFor(() => (refreshStartedA ? true : null))
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(false)
    releasePostA()
    await new Promise((r) => setTimeout(r, 20))
    releaseRefreshA()
    await refresh
    await expect(retryPromise).rejects.toThrow()
    expect(
      window.sessionStorage.getItem(`theorem.refused-origin-v1:${sameThread}`),
    ).not.toBeNull()
  } finally {
    globalThis.fetch = origFetch
  }

  // Case B: a 500 leaves an owner-bound copy hidden until verification, and retrySavedSend still rejects with the RefusedSend
  // explaining why the send failed.
  const failThread = `thread-r3-fail-${crypto.randomUUID()}`
  await stagePending(failThread, 'Wait for my account')
  let releaseRefreshB!: () => void
  const gateB = new Promise<void>((r) => {
    releaseRefreshB = r
  })
  let releasePostB!: () => void
  const postGateB = new Promise<void>((r) => {
    releasePostB = r
  })
  let sawPostB = false
  let refreshStartedB = false
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (method === 'POST' && url.includes(`/threads/${failThread}/messages`)) {
      sawPostB = true
      await postGateB
      return revisionConflict()
    }
    if (sawPostB && url.endsWith('/bootstrap')) {
      refreshStartedB = true
      await gateB
      return Response.json({ detail: 'bootstrap down' }, { status: 500 })
    }
    return origFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const retryPromise = retrySavedSend(failThread)
    await waitFor(() => (sawPostB ? true : null))
    const refresh = bootstrap(true).catch(() => undefined)
    await waitFor(() => (refreshStartedB ? true : null))
    releasePostB()
    await new Promise((r) => setTimeout(r, 20))
    releaseRefreshB()
    await refresh
    const err = await retryPromise.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TheoremError)
    expect((err as TheoremError).statusCode).toBe(409)
    expect(
      window.sessionStorage.getItem(`theorem.refused-origin-v1:${failThread}`),
    ).toContain('Wait for my account')
    expect(currentRefusal(failThread)).toBeUndefined()
    globalThis.fetch = origFetch
    await bootstrap(true)
    expect(currentRefusal(failThread)?.text).toBe('Wait for my account')
  } finally {
    globalThis.fetch = origFetch
    clearRefusedOriginSends()
  }
})

test('recoverPendingSend coalesces overlapping refreshes, aborts cleanly via signal, and confirmCurrentSession waits across chained and superseded-failing refreshes', async () => {
  const stagePending = async (threadId: string, text: string) => {
    bootstrapPrincipal = 'person'
    bootstrapStatus = undefined
    await bootstrap(true)
    const opts: ChatModelRunOptions = {
      ...options(text),
      runConfig: {
        custom: { theoremTurnOptions: { origin: { kind: 'app', name: 'Board' } } },
      },
    }
    lostReplies = 1
    await expect(drain(runTurn(threadId, opts))).rejects.toThrow()
  }

  // 1. Overlapping recoverPendingSend calls for the same account both succeed.
  const thrA = `thread-overlap-a-${crypto.randomUUID()}`
  const thrB = `thread-overlap-b-${crypto.randomUUID()}`
  await stagePending(thrA, 'Overlap A')
  await stagePending(thrB, 'Overlap B')

  let releaseP1!: () => void
  const gateP1 = new Promise<void>((r) => {
    releaseP1 = r
  })
  let releaseP2!: () => void
  const gateP2 = new Promise<void>((r) => {
    releaseP2 = r
  })
  let bootIndex = 0
  const savedFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (url.endsWith('/bootstrap')) {
      bootIndex += 1
      const n = bootIndex
      if (n === 1) {
        await gateP1
        return Response.json({
          csrfToken: 'csrf-p1',
          tenantId: 't',
          principalId: 'person',
        })
      }
      if (n === 2) {
        await gateP2
        return Response.json({
          csrfToken: 'csrf-p2',
          tenantId: 't',
          principalId: 'person',
        })
      }
    }
    if (method === 'POST' && url.includes(`/threads/${thrA}/messages`)) {
      return Response.json({ run: { runId: 'run-a' } })
    }
    if (method === 'POST' && url.includes(`/threads/${thrB}/messages`)) {
      return Response.json({ run: { runId: 'run-b' } })
    }
    return savedFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const recA = recoverPendingSend(thrA, undefined, undefined, true)
    await waitFor(() => (bootIndex >= 1 ? true : null))
    const recB = recoverPendingSend(thrB, undefined, undefined, true)
    await waitFor(() => (bootIndex >= 2 ? true : null))
    // Resolve P1 first while P2 is still in flight; recA must wait on P2 and succeed.
    releaseP1()
    await new Promise((r) => setTimeout(r, 20))
    releaseP2()
    expect(await recA).toBe('run-a')
    expect(await recB).toBe('run-b')
    expect(pendingSendKey(thrA)).toBeUndefined()
    expect(pendingSendKey(thrB)).toBeUndefined()
  } finally {
    globalThis.fetch = savedFetch
  }

  // 2. Overlapping refresh interrupted by sign-out still rejects and never resumes.
  const thrSignOut = `thread-overlap-signout-${crypto.randomUUID()}`
  await stagePending(thrSignOut, 'Sign out during overlap')
  let releaseSO1!: () => void
  const gateSO1 = new Promise<void>((r) => {
    releaseSO1 = r
  })
  let releaseSO2!: () => void
  const gateSO2 = new Promise<void>((r) => {
    releaseSO2 = r
  })
  let soBoot = 0
  let soPosted = 0
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (url.endsWith('/bootstrap')) {
      soBoot += 1
      const n = soBoot
      if (n === 1) await gateSO1
      if (n === 2) await gateSO2
      return Response.json({
        csrfToken: `csrf-so-${n}`,
        tenantId: 't',
        principalId: 'person',
      })
    }
    if (method === 'POST' && url.includes(`/threads/${thrSignOut}/messages`)) {
      soPosted += 1
      return Response.json({ run: { runId: 'run-so' } })
    }
    return savedFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const pendingKey = pendingSendKey(thrSignOut)
    const recSO = recoverPendingSend(thrSignOut, undefined, undefined, true)
    await waitFor(() => (soBoot >= 1 ? true : null))
    const secondBoot = bootstrap(true)
    await waitFor(() => (soBoot >= 2 ? true : null))
    releaseSO1()
    await new Promise((r) => setTimeout(r, 15))
    clearSessionOnSignOut()
    releaseSO2()
    await secondBoot
    await expect(recSO).rejects.toThrow(/session changed/i)
    expect(soPosted).toBe(0)
    expect(pendingSendKey(thrSignOut)).toBe(pendingKey)
  } finally {
    globalThis.fetch = savedFetch
  }

  // 3. Aborting recoverPendingSend rejects that caller immediately while shared bootstrap(true) keeps running.
  const thrAbort = `thread-signal-abort-${crypto.randomUUID()}`
  await stagePending(thrAbort, 'Abort caller only')
  let releaseAbortBoot!: () => void
  const gateAbortBoot = new Promise<void>((r) => {
    releaseAbortBoot = r
  })
  let abortBootStarted = false
  let abortPosted = 0
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const method =
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (url.endsWith('/bootstrap')) {
      abortBootStarted = true
      await gateAbortBoot
      return Response.json({
        csrfToken: 'csrf-after-abort',
        tenantId: 't',
        principalId: 'person',
      })
    }
    if (method === 'POST' && url.includes(`/threads/${thrAbort}/messages`)) {
      abortPosted += 1
      return Response.json({ run: { runId: 'run-abort' } })
    }
    return savedFetch(input, init)
  }) as unknown as typeof fetch
  try {
    const controller = new AbortController()
    const recAborted = recoverPendingSend(
      thrAbort,
      undefined,
      controller.signal,
      true,
    )
    await waitFor(() => (abortBootStarted ? true : null))
    controller.abort(new Error('caller-cancelled'))
    // Rejects immediately while bootstrap(true) is still blocked on gateAbortBoot.
    const abortOutcome = await Promise.race([
      recAborted.then(
        () => 'resolved',
        (e: unknown) => (e instanceof Error ? e.message : String(e)),
      ),
      new Promise<string>((r) => setTimeout(() => r('hung'), 150)),
    ])
    expect(abortOutcome).toBe('caller-cancelled')
    expect(abortPosted).toBe(0)
    // Shared bootstrap(true) still finishes and installs the refreshed session.
    releaseAbortBoot()
    await bootstrap(false)
    expect(cachedCsrfToken()).toBe('csrf-after-abort')
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(
      true,
    )
  } finally {
    releaseAbortBoot()
    globalThis.fetch = savedFetch
  }

  // 4. confirmCurrentSession waits across chained refreshes and keeps true when a superseded refresh rejects after a newer refresh succeeds.
  let releaseC1!: () => void
  const gateC1 = new Promise<void>((r) => {
    releaseC1 = r
  })
  let releaseC2!: () => void
  const gateC2 = new Promise<void>((r) => {
    releaseC2 = r
  })
  let releaseC3!: () => void
  const gateC3 = new Promise<void>((r) => {
    releaseC3 = r
  })
  let releaseC4!: () => void
  const gateC4 = new Promise<void>((r) => {
    releaseC4 = r
  })
  let cBoot = 0
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url.endsWith('/bootstrap')) {
      cBoot += 1
      const n = cBoot
      if (n === 1) {
        await gateC1
        return Response.json({
          csrfToken: 'csrf-c1',
          tenantId: 't',
          principalId: 'person',
        })
      }
      if (n === 2) {
        await gateC2
        return Response.json({
          csrfToken: 'csrf-c2',
          tenantId: 't',
          principalId: 'person',
        })
      }
      if (n === 3) {
        await gateC3
        return Response.json({ detail: 'superseded failed' }, { status: 500 })
      }
      if (n === 4) {
        await gateC4
        return Response.json({
          csrfToken: 'csrf-c4',
          tenantId: 't',
          principalId: 'person',
        })
      }
    }
    return savedFetch(input, init)
  }) as unknown as typeof fetch
  try {
    // 4A: P1 replaced by P2 before P1 resolves -> confirmCurrentSession loops until P2 finishes.
    const p1 = bootstrap(true)
    await waitFor(() => (cBoot >= 1 ? true : null))
    let chainedSettled = false
    const chained = confirmCurrentSession({
      tenantId: 't',
      principalId: 'person',
    }).then((ok) => {
      chainedSettled = true
      return ok
    })
    const p2 = bootstrap(true)
    await waitFor(() => (cBoot >= 2 ? true : null))
    releaseC1()
    await p1
    await new Promise((r) => setTimeout(r, 20))
    expect(chainedSettled).toBe(false)
    releaseC2()
    await p2
    expect(await chained).toBe(true)

    // 4B: P3 is superseded by P4 which succeeds, then P3 rejects -> confirmCurrentSession still returns true.
    const p3 = bootstrap(true).catch(() => undefined)
    await waitFor(() => (cBoot >= 3 ? true : null))
    const confirmDuringReject = confirmCurrentSession({
      tenantId: 't',
      principalId: 'person',
    })
    const p4 = bootstrap(true)
    await waitFor(() => (cBoot >= 4 ? true : null))
    releaseC4()
    await p4
    expect(matchesCurrentSession({ tenantId: 't', principalId: 'person' })).toBe(
      true,
    )
    releaseC3()
    await p3
    expect(await confirmDuringReject).toBe(true)
  } finally {
    globalThis.fetch = savedFetch
    clearRefusedOriginSends()
  }
})

async function openRefusedApp(threadId: string) {
  await bootstrap(true)
  expect(
    holdRefusedOriginSend(threadId, {
      retryKey: crypto.randomUUID(),
      owner: retryOwner,
      origin: { kind: 'app', name: 'Budget' },
      text: 'Recalculate',
      retryBody: savedAppBody('Recalculate'),
      reason: 'Not sent',
    }),
  ).toBe(true)
  return showRefusal(threadId)
}

async function showRefusal(threadId: string) {
  await openChat(threadId)
  const retry = () =>
    document.querySelector<HTMLButtonElement>(
      '[data-slot="refused-origin-send"] button',
    )
  await waitFor(retry)
  const pressRetry = () =>
    act(async () => {
      const event = new MouseEvent('click', { bubbles: true, detail: 1 })
      Object.defineProperty(event, 'isTrusted', { value: true })
      retry()!.dispatchEvent(event)
    })
  const stored = () =>
    window.sessionStorage.getItem(`theorem.refused-origin-v1:${threadId}`)
  return { retry, pressRetry, stored }
}

test('a saved send blocks refused Retry, including a journal arriving after render', async () => {
  const threadId = crypto.randomUUID()
  const { retry, pressRetry, stored } = await openRefusedApp(threadId)
  const original = stored()
  expect(retry()?.disabled).toBe(false)
  // The journal is durable before React learns that the response was lost.
  const slot = `theorem.pending-send:${threadId}`
  window.sessionStorage.setItem(
    slot,
    JSON.stringify({ key: 'in-flight', body: '{}' }),
  )
  await pressRetry()
  expect(stored()).toBe(original)
  expect(retry()?.disabled).toBe(true)
  expect(document.body.textContent).toContain(
    'Finish the saved send before retrying this message.',
  )
  expect(sends).toEqual([])
  window.sessionStorage.removeItem(slot)
  await cleanup()

  lostReplies = 1
  await expect(drain(runTurn(threadId, options('Unrelated')))).rejects.toThrow()
  await openChat(threadId)
  await waitFor(() => retry()?.disabled)
  await pressRetry()
  expect(stored()).toBe(original)
  expect(sends).toHaveLength(1)
  await act(async () => {
    await retrySavedSend(threadId)
  })
  await waitFor(() => retry()?.disabled === false)
  expect(stored()).toBe(original)
  expect(sends.at(-1)?.text).toBe('Unrelated')
  await pressRetry()
  await waitFor(() => stored() === null)
  expect(sends.at(-1)?.text).toBe('Recalculate')
  expect(sends.at(-1)?.origin).toEqual({ kind: 'app', name: 'Budget' })
})

test('refused Retry survives another refusal and a lost response until its own replay is accepted', async () => {
  const threadId = crypto.randomUUID()
  const { retry, pressRetry, stored } = await openRefusedApp(threadId)
  answers = [revisionConflict()]
  await pressRetry()
  await waitFor(() => sends.length === 1 && retry()?.disabled === false)
  expect(stored()).toContain('Recalculate')
  lostReplies = 1
  await pressRetry()
  await waitFor(() => pendingSendKey(threadId) && retry()?.disabled)
  expect(stored()).toContain('Recalculate')
  const key = pendingSendKey(threadId)
  expect(sends[0]?.key).toBe(key)
  await cleanup()
  clearRefusedOriginSends()
  await openChat(threadId)
  await waitFor(() => retry()?.disabled)
  await act(async () => {
    await retrySavedSend(threadId)
  })
  expect(sends.at(-1)?.key).toBe(key)
  expect(stored()).toBeNull()
  expect(retry()).toBeNull()
})

test.each(['pending', 'refused'] as const)(
  'stale %s Retry shows the replacement before sending it',
  async (kind) => {
    await bootstrap(true)
    const id = crypto.randomUUID()
    const slot = 'theorem.pending-send:' + id
    const save = (key: string, body: string) =>
      window.sessionStorage.setItem(
        slot,
        JSON.stringify({ key, body, owner: retryOwner, revision: '1' }),
      )
    const body = JSON.stringify({
      text: 'Replacement',
      origin: retryOrigin,
      branchId: 'branch-1',
      permissionMode: 'auto',
      webMode: 'auto',
    })
    let press
    if (kind === 'pending') {
      save('first', savedAppBody('First'))
      const chat = await openChat(id)
      await waitFor(chat.retryAvailable)
      press = chat.retry
      save('second', body)
    } else {
      const card = await openRefusedApp(id)
      press = card.pressRetry
      window.sessionStorage.setItem(
        'theorem.refused-origin-v1:' + id,
        JSON.stringify({
          ...JSON.parse(card.stored()!),
          text: 'Replacement',
          retryBody: body,
          retryKey: 'second',
        }),
      )
    }
    expect(document.body.textContent).toContain('Web Off')
    await press()
    await waitFor(() => document.body.textContent.includes('Web Auto'))
    expect(wireSends).toHaveLength(0)
    await press()
    await waitFor(() => wireSends.length === 1)
    expect(wireSends[0]).toMatchObject({ key: 'second', body })
  },
)

test('stale dismissal preserves a replacement and its waiting successor', async () => {
  const id = crypto.randomUUID()
  const { stored } = await queueRefusals(id, 2)
  const head = JSON.parse(stored()!)
  const replacement = {
    ...head,
    retryKey: 'other',
    text: 'Replacement',
    retryBody: savedAppBody('Replacement'),
    waiting: [{ ...head.waiting[0], retryKey: 'successor' }],
  }
  const pending = {
    key: replacement.retryKey,
    body: replacement.retryBody,
    owner: retryOwner,
    revision: '1',
    retryPhase: 'preparing',
  }
  window.sessionStorage.setItem(
    'theorem.refused-origin-v1:' + id,
    JSON.stringify(replacement),
  )
  window.sessionStorage.setItem(
    'theorem.pending-send:' + id,
    JSON.stringify(pending),
  )
  await act(async () => dismissRefusedOriginSend(id))
  expect(JSON.parse(stored()!)).toEqual(replacement)
  expect(pendingSendKey(id)).toBe('other')
  expect(currentRefusal(id)?.text).toBe('Replacement')
  await act(async () => dismissRefusedOriginSend(id))
  expect(JSON.parse(stored()!)).toMatchObject(replacement.waiting[0])
  expect(pendingSendKey(id)).toBeUndefined()
})

test('a second refused App send waits behind the first across reload and dismissal', async () => {
  const threadId = crypto.randomUUID()
  const { retry, stored } = await openRefusedApp(threadId)
  lostReplies = 1
  const other = {
    ...options('Second message'),
    runConfig: {
      custom: {
        theoremTurnOptions: {
          origin: { kind: 'card', name: 'Totals' },
          permissionMode: 'full_access',
          webMode: 'research',
          webResearch: true,
        },
      },
    },
  }
  await act(async () => {
    await expect(drain(runTurn(threadId, other))).rejects.toThrow()
    answers = [revisionConflict()]
    await expect(retrySavedSend(threadId)).rejects.toThrow()
  })
  expect(stored()).toContain('Recalculate')
  const next = JSON.parse(stored()!).waiting[0]
  expect(next).toMatchObject({
    text: 'Second message',
    retryKey: wireSends[0]!.key,
    retryBody: wireSends[0]!.body,
  })
  const body = JSON.parse(next.retryBody)
  expect(body).toMatchObject({ permissionMode: 'ask', webMode: 'auto' })
  expect(body).not.toHaveProperty('webResearch')
  await cleanup()
  clearRefusedOriginSends()
  await openChat(threadId)
  await waitFor(retry)
  const message = () =>
    document.querySelector('[data-slot="refused-origin-text"]')?.textContent
  expect(message()).toBe('Recalculate')
  await act(async () => dismissRefusedOriginSend(threadId))
  expect(message()).toBe('Second message')
  expect(JSON.parse(stored()!)).toMatchObject(next)
  expect(document.body.textContent).toContain('From the card “Totals”')
  expect(stored()).not.toContain('Recalculate')
  await act(async () => dismissRefusedOriginSend(threadId))
  expect(stored()).toBeNull()
})

async function queueRefusals(threadId: string, count: number) {
  const ui = await openRefusedApp(threadId)
  await cleanup()
  clearRefusedOriginSends()
  const first = JSON.parse(ui.stored()!)
  first.waiting = Array.from({ length: count - 1 }, (_, i) => ({
    text: `Next ${i + 1}`,
    retryBody: savedAppBody(`Next ${i + 1}`, first.origin),
    origin: first.origin,
    reason: 'Not sent',
    retryKey: crypto.randomUUID(),
  }))
  window.sessionStorage.setItem(
    `theorem.refused-origin-v1:${threadId}`,
    JSON.stringify(first),
  )
  await openChat(threadId)
  await waitFor(ui.retry)
  return ui
}

test.each(['full', 'saved', 'disconnected', 'disconnected first'])(
  'accepted refusal retires during refresh and advances only for its verified owner (%s)',
  async (mode) => {
    const full = mode !== 'saved'
    const threadId = crypto.randomUUID()
    const { pressRetry, stored, retry } = await queueRefusals(
      threadId,
      full ? 3 : 2,
    )
    let settle!: (answer: Response) => void
    answers = [
      new Promise<Response>((resolve) => {
        settle = resolve
      }),
    ]
    await pressRetry()
    await waitFor(() => sends.length === 1)
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = theorem().session.bootstrap.bind(theorem().session)
    const session = spyOn(theorem().session, 'bootstrap').mockImplementation(
      (async () => {
        await gate
        if (mode.startsWith('disconnected'))
          throw new Error('Network disconnected')
        return original({})
      }) as never,
    )
    const before = stored()
    let replaced: string | null = null
    const set = window.sessionStorage.setItem.bind(window.sessionStorage)
    const restoreSet = replaceStorageMethod(
      window.sessionStorage,
      'setItem',
      (key: string, value: string) => {
        if (key.startsWith('theorem.refused-origin-v1:')) replaced = stored()
        if (full && key.startsWith('theorem.refused-origin-v1:'))
          throw new DOMException('Full', 'QuotaExceededError')
        set(key, value)
      },
    )
    try {
      const refresh = bootstrap(true)
      if (mode === 'disconnected first') {
        release()
        await expect(refresh).rejects.toThrow()
      }
      settle(
        Response.json(
          { record: { messageId: 'm' }, run: { runId: 'run-1' } },
          { status: 201 },
        ),
      )
      await waitFor(() => eventRequests.length > 0)
      expect(before).toBe(replaced)
      if (full) expect(stored()).toBeNull()
      else expect(JSON.parse(stored()!).text).toBe('Next 1')
      expect(retry()).toBeNull()
      await act(async () => {
        release()
        if (mode.startsWith('disconnected')) {
          await expect(refresh).rejects.toThrow()
          expect(retry()).toBeNull()
          session.mockRestore()
          await bootstrap(true)
        } else await refresh
      })
      await waitFor(retry)
      expect(document.body.textContent).toContain('Next 1')
      expect(
        document.body.textContent.includes('Storage is full or unavailable'),
      ).toBe(full)
      if (full) expect(document.body.textContent).toContain('Next 2')
      if (full) expect(stored()).toBeNull()
      else expect(JSON.parse(stored()!).text).toBe('Next 1')
    } finally {
      release()
      session.mockRestore()
      restoreSet()
    }
  },
)

test('copied refusal replays its exact key, body and revision despite changed model and thread settings', async () => {
  const id = crypto.randomUUID()
  await bootstrap(true)
  const origin = { kind: 'app', name: 'Budget' }
  lostReplies = 1
  const turn = {
    ...options('Recalculate'),
    runConfig: {
      custom: {
        theoremTurnOptions: {
          origin,
          model: { provider: 'test', model: 'first' },
          contextReferences: [{ label: 'Snapshot' }],
        },
      },
    },
  }
  await expect(drain(runTurn(id, turn))).rejects.toThrow()
  answers = [revisionConflict()]
  await expect(retrySavedSend(id)).rejects.toThrow()
  const slot = `theorem.refused-origin-v1:${id}`
  const copy = window.sessionStorage.getItem(slot)!
  const key = JSON.parse(copy).retryKey
  expect(typeof key).toBe('string')
  expect(key).toBe(sends[0]?.key)
  const expected = wireSends[0]!
  const attempts = new Map<string, string>()
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST' && request.url.endsWith('/messages')) {
      const actual = request.headers.get('Idempotency-Key')!
      const content = JSON.stringify([
        request.headers.get('If-Match'),
        await request.clone().text(),
      ])
      const prior = attempts.get(actual)
      if (prior && prior !== content) return revisionConflict()
      attempts.set(actual, content)
    }
    return original(input, init)
  }) as typeof fetch
  try {
    for (const revision of [2, 5]) {
      await cleanup()
      clearRefusedOriginSends()
      window.sessionStorage.setItem(slot, copy)
      titleThreads.set(id, { revision, title: 'Budget', text: '' })
      usePickedModels.setState({ selected: `test/model/${revision}` })
      const { pressRetry } = await showRefusal(id)
      await pressRetry()
      await waitFor(() => window.sessionStorage.getItem(slot) === null)
      expect(wireSends.at(-1)).toMatchObject({
        key,
        body: expected.body,
        revision: expected.revision,
      })
    }
    expect(attempts.size).toBe(1)
  } finally {
    globalThis.fetch = original
    usePickedModels.setState({ selected: undefined })
  }
})

test('a full refusal queue leaves the next App request in the journal until dismissal makes room', async () => {
  const id = crypto.randomUUID()
  const { stored } = await queueRefusals(id, 8)
  lostReplies = 1
  const turn = {
    ...options('Ninth'),
    runConfig: {
      custom: {
        theoremTurnOptions: { origin: { kind: 'card', name: 'Totals' } },
      },
    },
  }
  await expect(drain(runTurn(id, turn))).rejects.toThrow()
  const key = pendingSendKey(id)
  await expect(retrySavedSend(id)).rejects.toThrow('Dismiss a refused message')
  expect(pendingSendKey(id)).toBe(key)
  expect(sends).toHaveLength(1)
  expect(JSON.parse(stored()!).waiting).toHaveLength(7)
  await act(async () => dismissRefusedOriginSend(id))
  answers = [revisionConflict()]
  await expect(retrySavedSend(id)).rejects.toThrow()
  expect(JSON.parse(stored()!).waiting.at(-1).text).toBe('Ninth')
  expect(JSON.parse(stored()!).waiting).toHaveLength(7)
})
async function refuseApp(id: string, text: string, extra = '', access = {}) {
  lostReplies = 1
  const turn = {
    ...options(text),
    runConfig: {
      custom: {
        theoremTurnOptions: {
          origin: { kind: 'app', name: 'Budget' },
          contextReferences: [{ label: 'x', excerpt: extra }],
          ...access,
        },
      },
    },
  }
  await expect(drain(runTurn(id, turn))).rejects.toThrow()
  answers = [revisionConflict()]
  await expect(retrySavedSend(id)).rejects.toThrow()
}
test.each([true, false])(
  'first Retry after revision moves and copied stale retries (history matches %s)',
  async (matches) => {
    const id = crypto.randomUUID(),
      slot = 'theorem.refused-origin-v1:' + id
    await bootstrap(true)
    await refuseApp(id, 'hello')
    const copy = window.sessionStorage.getItem(slot)!
    const original = globalThis.fetch
    const accepted = new Map<string, string>()
    const copies = [new Map([[slot, copy]]), new Map([[slot, copy]])]
    let rev = 2
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const req = new Request(input, init)
      if (req.method === 'POST' && req.url.endsWith('/messages')) {
        const key = req.headers.get('Idempotency-Key')!
        const request = JSON.stringify([
          req.headers.get('If-Match'),
          await req.clone().text(),
        ])
        if (accepted.has(key)) {
          if (accepted.get(key) !== request)
            answers = [
              Response.json(
                { code: 'chat_idempotency_conflict' },
                { status: 409 },
              ),
            ]
        } else {
          if (req.headers.get('If-Match') !== String(rev))
            answers = [revisionConflict()]
          else {
            accepted.set(key, request)
            rev++
          }
        }
      }
      if (
        req.method === 'GET' &&
        req.url.endsWith('/threads/' + id) &&
        accepted.size
      ) {
        const snapshot = titleSnapshot(id)
        return Response.json({
          ...snapshot,
          messages: [
            {
              messageId: 'copied',
              role: 'user',
              parts: [
                {
                  partId: 'p',
                  type: 'text',
                  payload: {
                    text: 'hello',
                    ...(matches
                      ? { origin: { kind: 'app', name: 'Budget' } }
                      : {}),
                  },
                },
              ],
            },
          ],
        })
      }
      return original(input, init)
    }) as typeof fetch
    try {
      for (let i = 0; i < 2; i++) {
        await cleanup()
        clearRefusedOriginSends()
        window.sessionStorage.setItem(slot, copies[i]!.get(slot)!)
        titleThreads.set(id, { revision: rev, title: 'Budget', text: '' })
        const ui = await showRefusal(id)
        await ui.pressRetry()
        await waitFor(() => wireSends.length === 4 + i && !pendingSendKey(id))
        if (ui.stored()) copies[i]!.set(slot, ui.stored()!)
        else copies[i]!.delete(slot)
        expect(accepted.size).toBe(1)
        expect(wireSends[2]?.key).toBe(wireSends[3]?.key)
        if (i === 0) expect(ui.stored()).toBeNull()
        else {
          expect(document.body.textContent).toContain(
            'may already have been sent',
          )
          expect(ui.retry()?.textContent).toBe('Dismiss')
          expect(wireSends[3]?.key).toBe(wireSends[4]?.key)
          expect(wireSends[3]?.body).toBe(wireSends[4]?.body)
        }
      }
      expect(copies[0]!.has(slot)).toBe(false)
      expect(JSON.parse(copies[1]!.get(slot)!).checkHistory).toBe(true)
    } finally {
      globalThis.fetch = original
    }
  },
)
test('oversize tail leaves earlier persisted head intact', async () => {
  const id = crypto.randomUUID()
  const ui = await queueRefusals(id, 2)
  const before = ui.stored()
  await act(async () => await refuseApp(id, 'other', 'a'.repeat(1024 * 1024)))
  expect(document.body.textContent).toContain('Storage is full')
  expect(ui.stored()).toBe(before)
  await act(async () => dismissRefusedOriginSend(id))
  expect(JSON.parse(ui.stored()!).text).toBe('Next 1')
  expect(document.body.textContent).toContain('other')
})
test('busy thread leaves refusal and reports no new send', async () => {
  const id = crypto.randomUUID()
  const ui = await openRefusedApp(id)
  const before = ui.stored()
  liveRunId = 'unrelated'
  let finish!: (response: Response) => void
  runEventHandlers = [
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  ]
  await ui.pressRetry()
  await waitFor(() => eventRequests.length > 0)
  expect(sends.length).toBe(0)
  expect(ui.stored()).toBe(before)
  await waitFor(() =>
    document.body.textContent.includes('waiting for the reply to finish'),
  )
  liveRunId = undefined
  await act(async () =>
    finish(
      new Response(closedRun, {
        headers: { 'content-type': 'text/event-stream' },
      }),
    ),
  )
  await waitFor(() => ui.retry()?.disabled === false)
  expect(document.body.textContent).not.toContain(
    'waiting for the reply to finish',
  )
  expect(ui.stored()).toBe(before)
})

test('revision movement during the POST gets one retry and an uncertain response keeps its key', async () => {
  const id = crypto.randomUUID()
  await bootstrap(true)
  await refuseApp(id, 'hello', '', { webMode: 'off', permissionMode: 'ask' })
  useAccessOverrides.getState().change(id, { webMode: 'research', permissionMode: 'full_access' })
  const ui = await showRefusal(id)
  let resolve!: (response: Response) => void
  answers = [
    new Promise<Response>((r) => {
      resolve = r
    }),
    Response.json({ code: 'temporary' }, { status: 503 }),
  ]
  await ui.pressRetry()
  await waitFor(() => wireSends.length === 3)
  titleThreads.set(id, { revision: 4, title: 'Budget', text: '' })
  await act(async () => resolve(revisionConflict()))
  await waitFor(() => wireSends.length === 4 && ui.retry()?.disabled)
  const successor = wireSends[3]!
  expect(successor.key).toBe(wireSends[2]!.key)
  expect(successor.body).toBe(wireSends[0]!.body)
  expect(JSON.parse(successor.body)).toMatchObject({ webMode: 'off', permissionMode: 'ask' })
  expect(successor.revision).toBe('4')
  expect(pendingSendKey(id)).toBe(successor.key!)
  expect(JSON.parse(ui.stored()!).retryKey).toBe(successor.key)
  await act(async () => {
    await retrySavedSend(id)
  })
  expect(wireSends.at(-1)).toMatchObject({
    key: successor.key,
    revision: '4',
    body: successor.body,
  })
  expect(ui.stored()).toBeNull()
})
test('copies made while still pending retain one identity after revision refusal', async () => {
  const id = crypto.randomUUID(),
    pending = 'theorem.pending-send:' + id,
    slot = 'theorem.refused-origin-v1:' + id
  await bootstrap(true)
  lostReplies = 1
  await expect(
    drain(
      runTurn(id, {
        ...options('hello'),
        runConfig: {
          custom: {
            theoremTurnOptions: { origin: { kind: 'app', name: 'Budget' } },
          },
        },
      }),
    ),
  ).rejects.toThrow()
  const journal = window.sessionStorage.getItem(pending)!
  const accepted = new Set<string>()
  const wire = wireSends[0]!
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST' && request.url.endsWith('/messages')) {
      const key = request.headers.get('Idempotency-Key')!
      if (accepted.has(key))
        answers = [
          Response.json({ code: 'chat_idempotency_conflict' }, { status: 409 }),
        ]
      else if (request.headers.get('If-Match') === '1')
        answers = [revisionConflict()]
      else accepted.add(key)
    }
    return original(input, init)
  }) as typeof fetch
  try {
    const refusals: string[] = []
    for (const revision of [2, 3]) {
      clearRefusedOriginSends()
      window.sessionStorage.removeItem(slot)
      window.sessionStorage.setItem(pending, journal)
      titleThreads.set(id, { revision, title: 'Budget', text: '' })
      await expect(retrySavedSend(id)).rejects.toThrow()
      refusals.push(window.sessionStorage.getItem(slot)!)
    }
    for (const [i, refusal] of refusals.entries()) {
      await cleanup()
      clearRefusedOriginSends()
      window.sessionStorage.setItem(slot, refusal)
      const ui = await showRefusal(id)
      await ui.pressRetry()
      await waitFor(() => ui.stored() !== refusal)
      if (i === 0) expect(ui.stored()).toBeNull()
      else expect(JSON.parse(ui.stored()!).checkHistory).toBe(true)
    }
    expect(
      wireSends.every((w) => w.key === wire.key && w.body === wire.body),
    ).toBe(true)
    expect(accepted.size).toBe(1)
  } finally {
    globalThis.fetch = original
  }
})
test.each(['refusal', 'lost', 'accepted'])(
  'dismissal while retry in flight survives %s',
  async (outcome) => {
    const id = crypto.randomUUID()
    const ui = await queueRefusals(id, 2)
    let resolve!: (r: Response) => void
    let reject!: (reason: Error) => void
    answers = [
      new Promise<Response>((r, fail) => {
        resolve = r
        reject = fail
      }),
    ]
    await ui.pressRetry()
    await waitFor(() => wireSends.length === 1)
    const dismiss = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-slot="refused-origin-send"] button',
      ),
    ].find((b) => b.textContent === 'Dismiss')!
    await act(async () => dismiss.click())
    expect(JSON.parse(ui.stored()!).text).toBe('Next 1')
    titleThreads.set(id, { revision: 3, title: 'Budget', text: '' })
    await act(async () => {
      if (outcome === 'lost') reject(new TypeError('Network disconnected'))
      else if (outcome === 'accepted')
        resolve(
          Response.json(
            { record: { messageId: 'm' }, run: { runId: 'accepted' } },
            { status: 201 },
          ),
        )
      else resolve(revisionConflict())
    })
    if (outcome === 'lost')
      await waitFor(() =>
        document.body.textContent.includes('Retry saved send'),
      )
    else await waitFor(() => ui.retry()?.disabled === false)
    expect(wireSends.length).toBe(1)
    expect(ui.stored()).not.toContain('Recalculate')
    if (outcome === 'lost') expect(pendingSendKey(id)).toBe(wireSends[0]!.key!)
    else expect(pendingSendKey(id)).toBeUndefined()
    if (outcome === 'accepted')
      expect(eventRequests.some((event) => event.runId === 'accepted')).toBe(
        true,
      )
    await cleanup()
    clearRefusedOriginSends()
    const fresh = await showRefusal(id)
    expect(fresh.stored()).not.toContain('Recalculate')
    expect(fresh.retry()?.disabled).toBe(outcome === 'lost')
    expect(wireSends.length).toBe(1)
  },
)
test('uncertain history after unrelated later identical text', async () => {
  const id = crypto.randomUUID()
  await bootstrap(true)
  await refuseApp(id, 'hello')
  const ui = await showRefusal(id)
  let reloads = 0
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    if (req.method === 'GET' && req.url.endsWith('/threads/' + id)) {
      reloads++
      return Response.json({
        thread: {
          threadId: id,
          projectId: 'project',
          revision: 2,
          selectedBranchId: 'branch-1',
          title: 'x',
          status: 'regular',
        },
        messages: [
          {
            messageId: 'independent',
            role: 'user',
            parts: [
              {
                partId: 'p',
                type: 'text',
                payload: {
                  text: 'hello',
                  origin: { name: 'Budget', kind: 'app' },
                  contextReferences: [{ label: 'other' }],
                },
              },
            ],
          },
        ],
      })
    }
    return original(input, init)
  }) as typeof fetch
  try {
    answers = [
      Response.json({ code: 'chat_idempotency_conflict' }, { status: 409 }),
    ]
    await ui.pressRetry()
    await waitFor(() => wireSends.length === 3 && !pendingSendKey(id))
    expect(reloads).toBeGreaterThanOrEqual(2)
    expect(JSON.parse(ui.stored()!).checkHistory).toBe(true)
    expect(ui.retry()?.textContent).toBe('Dismiss')
  } finally {
    globalThis.fetch = original
  }
})
test('check history reload and dismissal promotes successor', async () => {
  const id = crypto.randomUUID()
  const ui = await queueRefusals(id, 2)
  answers = [
    Response.json({ code: 'chat_idempotency_conflict' }, { status: 409 }),
  ]
  await ui.pressRetry()
  await waitFor(() => JSON.parse(ui.stored()!).checkHistory)
  await cleanup()
  clearRefusedOriginSends()
  const fresh = await showRefusal(id)
  expect(fresh.retry()?.textContent).toBe('Dismiss')
  expect(document.body.textContent).toContain('Recalculate')
  await act(async () => fresh.retry()!.click())
  expect(JSON.parse(fresh.stored()!).text).toBe('Next 1')
  expect(fresh.retry()?.textContent).toBe('Retry')
})

test('dismissal after a lost response keeps recovery without restoring a dismissed card', async () => {
  const id = crypto.randomUUID()
  const ui = await queueRefusals(id, 2)
  lostReplies = 1
  await ui.pressRetry()
  await waitFor(() => document.body.textContent.includes('Retry saved send'))
  expect(pendingSendKey(id)).toBe(JSON.parse(ui.stored()!).retryKey)
  await act(async () => dismissRefusedOriginSend(id))
  expect(pendingSendKey(id)).toBe(wireSends[0]!.key!)
  expect(ui.retry()?.disabled).toBe(true)
  await cleanup()
  clearRefusedOriginSends()
  const fresh = await showRefusal(id)
  expect(fresh.stored()).not.toContain('Recalculate')
  expect(fresh.retry()?.disabled).toBe(true)
  expect(sends).toHaveLength(1)
  answers = [revisionConflict()]
  await act(async () => {
    await retrySavedSend(id)
  })
  expect(pendingSendKey(id)).toBeUndefined()
  expect(fresh.stored()).not.toContain('Recalculate')
  expect(fresh.retry()?.disabled).toBe(false)
  expect(wireSends[1]!.key).toBe(wireSends[0]!.key)
  const pending = 'theorem.pending-send:' + id
  const unrelated = JSON.stringify({
    key: 'unrelated',
    owner: JSON.parse(fresh.stored()!).owner,
    body: '{}',
  })
  window.sessionStorage.setItem(pending, unrelated)
  await act(async () => dismissRefusedOriginSend(id))
  expect(window.sessionStorage.getItem(pending)).toBe(unrelated)
  expect(fresh.stored()).toBeNull()
})
test('dismiss after a committed pending retry preserves recovery after reload', async () => {
  const id = crypto.randomUUID(),
    ui = await openRefusedApp(id)
  pendingTextOnSend = 'Recalculate'
  answers = [
    Response.json(
      { code: 'chat_run_start_pending', receiptId: 'saved-receipt' },
      { status: 503 },
    ),
  ]
  await ui.pressRetry()
  await waitFor(() => document.body.textContent.includes('Retry saved send'))
  const key = pendingSendKey(id)
  expect(key).toBeDefined()
  const dismiss = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-slot="refused-origin-send"] button',
    ),
  ].find((b) => b.textContent === 'Dismiss')!
  await act(async () => dismiss.click())
  await cleanup()
  clearRefusedOriginSends()
  const fresh = await openChat(id)
  await waitFor(
    () =>
      fresh.pendingLabel() === 'A message was saved and is waiting to start.',
  )
  expect(sends).toHaveLength(1)
  expect(ui.stored()).toBeNull()
  expect(fresh.retryAvailable()).toBe(true)
  expect(pendingSendKey(id)).toBe(key)
  await fresh.retry()
  await waitFor(() => sends.length === 2 && !pendingSendKey(id))
  expect(wireSends[1]).toMatchObject({
    key,
    body: wireSends[0]!.body,
    revision: wireSends[0]!.revision,
  })
  expect(ui.stored()).toBeNull()
})
test('history read fails after conflict', async () => {
  const id = crypto.randomUUID(),
    ui = await openRefusedApp(id)
  let resolve!: (r: Response) => void
  answers = [new Promise<Response>((r) => (resolve = r))]
  await ui.pressRetry()
  await waitFor(() => wireSends.length === 1)
  threadRefusals = [Response.json({ code: 'forbidden' }, { status: 403 })]
  await act(async () =>
    resolve(
      Response.json({ code: 'chat_idempotency_conflict' }, { status: 409 }),
    ),
  )
  await waitFor(() => JSON.parse(ui.stored()!).checkHistory)
  expect(ui.retry()?.textContent).toBe('Dismiss')
  expect(document.body.textContent).toContain('may already have been sent')
})
test('late accepted retry leaves replacement journal accessible', async () => {
  const id = crypto.randomUUID(),
    ui = await queueRefusals(id, 2)
  let resolve!: (r: Response) => void
  answers = [new Promise<Response>((r) => (resolve = r))]
  await ui.pressRetry()
  await waitFor(() => wireSends.length === 1)
  await act(async () => dismissRefusedOriginSend(id))
  const key = 'theorem.pending-send:' + id
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      key: 'new',
      owner: JSON.parse(ui.stored()!).owner,
      body: '{"text":"other"}',
      revision: '2',
    }),
  )
  await act(async () =>
    resolve(
      Response.json(
        { record: { messageId: 'm' }, run: { runId: 'accepted' } },
        { status: 201 },
      ),
    ),
  )
  await waitFor(() => eventRequests.length > 0 && ui.retry())
  expect(pendingSendKey(id)).toBe('new')
  expect(document.body.textContent).toContain('Retry saved send')
})
test('switch account after dismiss before late refusal', async () => {
  const id = crypto.randomUUID(),
    ui = await queueRefusals(id, 2)
  let resolve!: (r: Response) => void
  answers = [new Promise<Response>((r) => (resolve = r))]
  await ui.pressRetry()
  await waitFor(() => wireSends.length === 1)
  await act(async () => dismissRefusedOriginSend(id))
  bootstrapPrincipal = 'other'
  await act(async () => {
    await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    resolve(revisionConflict())
  })
  expect(ui.stored()).toBeNull()
  expect(document.body.textContent).not.toContain('Recalculate')
  expect(document.body.textContent).not.toContain('Next 1')
})
test('dismissal before replay body read is quiet', async () => {
  const id = crypto.randomUUID(),
    ui = await openRefusedApp(id)
  const notify = spyOn(toastManager, 'add').mockReturnValue('probe')
  const original = Request.prototype.text
  let started = false
  const spy = spyOn(Request.prototype, 'text').mockImplementation(
    async function (this: Request) {
      if (
        !started &&
        this.url.endsWith('/messages') &&
        this.method === 'POST'
      ) {
        started = true
        dismissRefusedOriginSend(id)
      }
      return original.call(this)
    },
  )
  try {
    await ui.pressRetry()
    await waitFor(() => started && !pendingSendKey(id))
    expect(wireSends.length).toBe(0)
    expect(ui.stored()).toBeNull()
    expect(notify).not.toHaveBeenCalled()
  } finally {
    spy.mockRestore()
    notify.mockRestore()
  }
})
test('quota late accepted retry leaves replacement journal accessible', async () => {
  const id = crypto.randomUUID(),
    ui = await queueRefusals(id, 2)
  let resolve!: (r: Response) => void
  answers = [new Promise<Response>((r) => (resolve = r))]
  await ui.pressRetry()
  await waitFor(() => wireSends.length === 1)
  const set = window.sessionStorage.setItem.bind(window.sessionStorage)
  const restoreSet = replaceStorageMethod(
    window.sessionStorage,
    'setItem',
    (k: string, v: string) => {
      if (k.startsWith('theorem.refused-origin-v1:'))
        throw new DOMException('Full', 'QuotaExceededError')
      set(k, v)
    },
  )
  const owner = JSON.parse(ui.stored()!).owner
  try {
    await act(async () => dismissRefusedOriginSend(id))
  } finally {
    restoreSet()
  }
  expect(document.body.textContent).toContain('Storage is full')
  const key = 'theorem.pending-send:' + id
  window.sessionStorage.setItem(
    key,
    JSON.stringify({
      key: 'new',
      owner,
      body: '{"text":"other"}',
      revision: '2',
    }),
  )
  await act(async () =>
    resolve(
      Response.json(
        { record: { messageId: 'm' }, run: { runId: 'accepted' } },
        { status: 201 },
      ),
    ),
  )
  await waitFor(() => eventRequests.length > 0 && ui.retry())
  expect(pendingSendKey(id)).toBe('new')
  expect(document.body.textContent).toContain('Retry saved send')
})

test('a check-history card never promises Retry while a reply is running', async () => {
  const id = crypto.randomUUID()
  const ui = await openRefusedApp(id)
  answers = [
    Response.json({ code: 'chat_idempotency_conflict' }, { status: 409 }),
  ]
  await ui.pressRetry()
  await waitFor(() => ui.retry()?.textContent === 'Dismiss')
  await cleanup()
  clearRefusedOriginSends()
  let finish!: (response: Response) => void
  runEventHandlers = [
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  ]
  liveRunId = 'other'
  const chat = await openChat(id)
  await waitFor(() => eventRequests.length > 0 && chat.pendingLabel())
  expect(chat.pendingLabel()).not.toContain('Retry')
  expect(chat.pendingLabel()).toContain('may already have been sent')
  liveRunId = undefined
  await act(async () =>
    finish(
      new Response(closedRun, {
        headers: { 'content-type': 'text/event-stream' },
      }),
    ),
  )
  await waitFor(() => ui.retry()?.textContent === 'Dismiss')
})
test('legacy journal remains recoverable and dismissed message stays dismissed', async () => {
  const id = crypto.randomUUID(),
    slot = 'theorem.pending-send:' + id
  const ui = await queueRefusals(id, 2)
  lostReplies = 1
  await ui.pressRetry()
  await waitFor(() => document.body.textContent.includes('Retry saved send'))
  const record = JSON.parse(window.sessionStorage.getItem(slot)!)
  expect(record.retryPhase).toBe('submitted')
  delete record.retryPhase
  window.sessionStorage.setItem(slot, JSON.stringify(record))
  await cleanup()
  clearRefusedOriginSends()
  const view = await showRefusal(id)
  await act(async () => dismissRefusedOriginSend(id))
  expect(pendingSendKey(id)).toBe(record.key)
  answers = [revisionConflict()]
  await act(async () => {
    await retrySavedSend(id)
  })
  expect(pendingSendKey(id)).toBeUndefined()
  expect(view.stored()).not.toContain('Recalculate')
})
test('no dismissal: memory-only refusal reappears after submitted recovery fails', async () => {
  const id = crypto.randomUUID()
  await bootstrap(true)
  await refuseApp(id, 'My unsent message', 'z'.repeat(1024 * 1024))
  const ui = await showRefusal(id)
  expect(ui.stored()).toBeNull()
  lostReplies = 1
  await ui.pressRetry()
  await waitFor(() => document.body.textContent.includes('Retry saved send'))
  expect(
    JSON.parse(window.sessionStorage.getItem('theorem.pending-send:' + id)!)
      .retryPhase,
  ).toBe('submitted')
  await cleanup()
  clearRefusedOriginSends()
  const view = await openChat(id)
  answers = [revisionConflict()]
  await view.retry()
  await waitFor(() => !pendingSendKey(id))
  expect(document.body.textContent).toContain('My unsent message')
  expect(document.body.textContent).toContain('Storage is full')
  expect(document.body.textContent).toContain('From the App “Budget”')
})

test.each([true, false])(
  'full queue protects a missing submitted retry unless dismissed (%s)',
  async (dismiss) => {
    const id = crypto.randomUUID(),
      slot = 'theorem.pending-send:' + id
    const ui = await queueRefusals(id, 8)
    const original = ui.stored()!
    const first = JSON.parse(original)
    lostReplies = 1
    await ui.pressRetry()
    await waitFor(() => document.body.textContent.includes('Retry saved send'))
    const snapshot = window.sessionStorage.getItem(slot)!
    if (dismiss) await act(async () => dismissRefusedOriginSend(id))
    const saved = window.sessionStorage.getItem(slot)!
    expect(JSON.parse(saved).dismissed === true).toBe(dismiss)
    expect(JSON.parse(saved).key).toBe(first.retryKey)
    // Restore a separate full queue in the duplicated tab.
    await cleanup()
    clearRefusedOriginSends()
    const full = JSON.stringify({
      ...first,
      retryKey: crypto.randomUUID(),
      text: 'Independent',
    })
    window.sessionStorage.setItem('theorem.refused-origin-v1:' + id, full)
    window.sessionStorage.setItem(slot, saved)
    await showRefusal(id)
    answers = [revisionConflict()]
    if (dismiss) {
      await act(async () => {
        await retrySavedSend(id)
      })
      expect(pendingSendKey(id)).toBeUndefined()
      expect(sends).toHaveLength(2)
    } else {
      await expect(retrySavedSend(id)).rejects.toThrow(
        'Dismiss a refused message',
      )
      expect(window.sessionStorage.getItem(slot)).toBe(snapshot)
      expect(sends).toHaveLength(1)
    }
    expect(ui.stored()).toBe(full)
  },
)

test('dismissal during a submitted retry survives reload before the answer', async () => {
  const id = crypto.randomUUID(),
    slot = 'theorem.pending-send:' + id
  const ui = await queueRefusals(id, 2)
  let finish!: (response: Response) => void
  answers = [
    new Promise<Response>((resolve) => {
      finish = resolve
    }),
  ]
  await ui.pressRetry()
  await waitFor(() => sends.length === 1)
  const before = window.sessionStorage.getItem(slot)!
  await act(async () => dismissRefusedOriginSend(id))
  const after = window.sessionStorage.getItem(slot)!
  expect(JSON.parse(before).dismissed).toBeUndefined()
  expect(JSON.parse(after)).toEqual({ ...JSON.parse(before), dismissed: true })
  await cleanup()
  clearRefusedOriginSends()
  const fresh = await showRefusal(id)
  expect(sends).toHaveLength(1)
  await act(async () => finish(revisionConflict()))
  await waitFor(() => !pendingSendKey(id))
  expect(fresh.stored()).not.toContain('Recalculate')
  expect(JSON.parse(fresh.stored()!).text).toBe('Next 1')
})

test('a failed dismissal write leaves the card and recovery available', async () => {
  const id = crypto.randomUUID()
  const ui = await openRefusedApp(id)
  lostReplies = 1
  await ui.pressRetry()
  await waitFor(() => document.body.textContent.includes('Retry saved send'))
  const slot = 'theorem.pending-send:' + id
  const before = window.sessionStorage.getItem(slot)
  const notify = spyOn(toastManager, 'add').mockReturnValue('probe')
  const set = window.sessionStorage.setItem.bind(window.sessionStorage)
  const restoreSet = replaceStorageMethod(
    window.sessionStorage,
    'setItem',
    (key: string, value: string) => {
      if (key === slot) throw new DOMException('Full', 'QuotaExceededError')
      set(key, value)
    },
  )
  try {
    await act(async () => dismissRefusedOriginSend(id))
    expect(window.sessionStorage.getItem(slot)).toBe(before)
    expect(ui.stored()).toContain('Recalculate')
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Could not save dismissal. The message is still available.',
      }),
    )
  } finally {
    restoreSet()
    notify.mockRestore()
  }
})

test.each([
  'verified',
  'interrupted',
  'changed',
  'signed out',
  'suspended',
  'restored',
])(
  'retry invariants across dismissal, reply and queue depth with owner %s',
  async (session) => {
    const original = globalThis.fetch
    const owner = { tenantId: 't', principalId: 'person' }
    const origin = { kind: 'app', name: 'Budget' }
    const storage = window.sessionStorage
    for (const timing of [
      'none',
      'before',
      'history',
      'preparing',
      'flight',
      'after',
    ])
      for (const answer of [
        'accepted',
        'refused',
        'revision accepted',
        'revision refused',
        'conflict',
        'lost',
        'reload',
      ])
        for (const depth of [0, 1, 7]) {
          const id = crypto.randomUUID(),
            key = crypto.randomUUID(),
            text = 'Budget ' + id
          const slot = 'theorem.pending-send:' + id
          const cardSlot = 'theorem.refused-origin-v1:' + id
          const revision = answer.startsWith('revision')
          const label = [session, timing, answer, depth].join('/')
          try {
            bootstrapPrincipal = 'person'
            await bootstrap(true)
            const waiting = Array.from({ length: depth }, (_, i) => ({
              retryBody: savedAppBody('next ' + i, origin),
              text: 'next ' + i,
              origin,
              retryKey: crypto.randomUUID(),
              reason: 'Failed',
            }))
            // The first lost send can have just a journal and no card.
            // A dismissal or explicit revision retry requires a visible head.
            if (revision || depth || timing !== 'none') {
              expect(
                holdRefusedOriginSend(id, {
                  owner,
                  text,
                  origin,
                  retryKey: key,
                  retryBody: savedAppBody(text, origin),
                  reason: 'Failed',
                  waiting,
                }),
              ).toBe(true)
            }
            const card = currentRefusal(id)
            // Revision rebase is only available on explicit card retries. Other
            // answers exercise recovery of a submitted request with a lost reply.
            if (!revision)
              storage.setItem(
                slot,
                JSON.stringify({
                  owner,
                  key,
                  revision: '1',
                  retryPhase: 'submitted',
                  body: savedAppBody(text, origin),
                }),
              )
            titleThreads.set(id, { revision: 1, title: 'Budget', text: '' })
            let dismissed = false
            let posts = 0
            const server = { accepted: false }
            const dismiss = (when: string) => {
              if (timing !== when || dismissed) return
              const shown = currentRefusal(id)
              if (shown?.retryKey === key) {
                dismissRefusedOriginSend(id, shown)
                dismissed = true
              }
            }
            const observed: string[] = []
            dismiss('before')
            globalThis.fetch = (async (
              input: RequestInfo | URL,
              init?: RequestInit,
            ) => {
              const req = new Request(input, init)
              if (req.url.endsWith('/threads/' + id)) dismiss('history')
              if (req.url.endsWith('/bootstrap')) dismiss('preparing')
              if (!req.url.endsWith('/messages') || req.method !== 'POST')
                return original(input, init)
              observed.push(req.headers.get('Idempotency-Key')!)
              posts++
              if (revision && posts === 1) {
                titleThreads.set(id, { revision: 2, title: 'Budget', text: '' })
                return revisionConflict()
              }
              dismiss('flight')
              if (session === 'suspended' || session === 'restored') {
                suspendPage()
                if (session === 'restored') await restorePage()
              } else if (session === 'interrupted') {
                bootstrapFailures = 1
                await bootstrap(true).catch(() => undefined)
              } else if (session === 'changed') {
                startSessionPage(() => {})
                bootstrapPrincipal = 'other'
                await bootstrap(true)
              } else if (session === 'signed out') clearSessionOnSignOut()
              // A later outage cannot undo an intervening sign-out or
              // account change while an old response is on its way back.
              if (
                answer === 'refused' &&
                (session === 'changed' || session === 'signed out')
              ) {
                bootstrapFailures = 1
                await bootstrap(true).catch(() => undefined)
              }
              if (answer === 'lost' || answer === 'reload')
                throw new TypeError('Disconnected')
              if (answer === 'conflict')
                return Response.json(
                  { code: 'chat_idempotency_conflict' },
                  { status: 409 },
                )
              if (answer.endsWith('refused'))
                return Response.json(
                  { code: 'invalid_message' },
                  { status: 400 },
                )
              server.accepted = true
              return original(input, init)
            }) as typeof fetch
            await retrySavedSend(
              id,
              undefined,
              revision ? card : undefined,
            ).catch(() => undefined)
            globalThis.fetch = original
            const cancelled =
              revision && ['before', 'history', 'preparing'].includes(timing)
            expect(posts).toBe(cancelled ? 0 : revision ? 2 : 1)
            if (session !== 'verified' && session !== 'restored' && !cancelled)
              expect(currentRefusal(id)).toBeUndefined()
            const left =
              (session === 'changed' || session === 'signed out') && !cancelled
            if (session === 'changed') startSessionPage(() => {})
            bootstrapPrincipal = 'person'
            if (session === 'suspended' && !cancelled) await restorePage()
            else await bootstrap(true)
            dismiss('after')
            expect(dismissed).toBe(
              timing !== 'none' &&
                (timing !== 'after' || (!server.accepted && !left)),
            )
            const check = () => {
              const head = currentRefusal(id)
              const queue = head ? [head, ...(head.waiting ?? [])] : []
              expect(queue.length).toBeLessThanOrEqual(8)
              const copies = queue.filter((item) => item.text === text)
              expect(copies.length).toBeLessThanOrEqual(1)
              for (const item of copies) expect(item.retryKey).toBe(key)
              if (dismissed || server.accepted || left)
                expect(copies).toHaveLength(0)
              const pending = storage.getItem(slot)
              if (server.accepted) expect(pending).toBeNull()
              if (pending) {
                expect(JSON.parse(pending).key).toBe(key)
                expect(JSON.parse(JSON.parse(pending).body).text).toBe(text)
              }
              if (!left && !dismissed && !server.accepted) {
                expect(Boolean(pending || copies.length)).toBe(true)
                if (!pending && !storage.getItem(cardSlot)?.includes(text))
                  expect(head?.memoryOnly).toBe(true)
              }
              if (!left)
                expect(
                  queue
                    .filter((item) => item.text !== text)
                    .map((item) => item.text),
                ).toEqual(waiting.map((item) => item.text))
            }
            check()
            if (answer === 'reload') {
              clearRefusedOriginSends()
              await bootstrap(true)
              check()
            }
            // Resolve any ambiguous send under its original owner before continuing.
            if (pendingSendKey(id)) {
              await retrySavedSend(id)
              server.accepted = true
              observed.push(sends.at(-1)!.key)
              check()
            }
            expect(observed.every((value) => value === key)).toBe(true)
            await drain(runTurn(id, options('Continue')))
            expect(sends.at(-1)?.text).toBe('Continue')
            expect(sends.at(-1)?.key).toBeTruthy()
            expect(sends.at(-1)?.key).not.toBe(key)
          } catch (error) {
            throw new Error(label, { cause: error })
          } finally {
            globalThis.fetch = original
            clearRefusedOriginSends()
            storage.removeItem(slot)
            storage.removeItem(cardSlot)
            titleThreads.delete(id)
          }
        }
  },
  60000,
)

test.each([true, false])(
  'restore hidden queue before saved recovery checks capacity and retires the accepted key (matching %s)',
  async (matching) => {
    const id = crypto.randomUUID()
    await bootstrap(true)
    await refuseApp(id, 'Saved message')
    const card = currentRefusal(id)!
    const owner = card.owner
    const slot = 'theorem.pending-send:' + id
    window.sessionStorage.setItem(
      slot,
      JSON.stringify({
        owner,
        key: card.retryKey,
        body: card.retryBody,
        revision: '1',
        retryPhase: 'submitted',
      }),
    )
    const waiting = Array.from({ length: 7 }, (_, i) => ({
      retryKey: crypto.randomUUID(),
      text: 'next ' + i,
      retryBody: savedAppBody('next ' + i, card.origin),
      origin: card.origin,
      reason: 'Failed',
    }))
    const head = matching
      ? card
      : { ...card, retryKey: crypto.randomUUID(), text: 'Independent' }
    expect(holdRefusedOriginSend(id, { ...head, waiting })).toBe(true)
    clearRefusedOriginSends()
    expect(currentRefusal(id)?.waiting).toHaveLength(7)
    bootstrapFailures = 1
    await expect(bootstrap(true)).rejects.toThrow()
    expect(currentRefusal(id)).toBeUndefined()
    const before = sends.length
    if (!matching) {
      await expect(retrySavedSend(id)).rejects.toThrow(
        'Dismiss a refused message',
      )
      expect(sends.length).toBe(before)
      expect(pendingSendKey(id)).toBe(card.retryKey)
      expect(currentRefusal(id)?.waiting).toHaveLength(7)
      dismissRefusedOriginSend(id)
    }
    await retrySavedSend(id)
    expect(sends.length).toBe(before + 1)
    expect(currentRefusal(id)?.text).toBe('next 0')
    expect(pendingSendKey(id)).toBeUndefined()
    clearRefusedOriginSend(id)
  },
)

function suspendPage() {
  window.dispatchEvent(
    Object.assign(new Event('pagehide'), { persisted: true }),
  )
  expect(cachedCsrfToken()).toBeUndefined()
  expect(matchesCurrentSession()).toBe(false)
}
async function restorePage() {
  window.dispatchEvent(
    Object.assign(new Event('pageshow'), { persisted: true }),
  )
  await bootstrap()
}

test.each([
  'during',
  'after outage',
  'reload',
  'other account',
  'signed out elsewhere',
  'unauthorized',
  'repeat outage',
])('mounted saved refusal across page suspension: %s', async (mode) => {
  const id = crypto.randomUUID()
  await bootstrap(true)
  lostReplies = 1
  await expect(
    drain(
      runTurn(id, {
        ...options('Please keep this'),
        runConfig: {
          custom: {
            theoremTurnOptions: { origin: { kind: 'app', name: 'Budget' } },
          },
        },
      }),
    ),
  ).rejects.toThrow()
  const key = pendingSendKey(id)
  let finish!: (response: Response) => void
  answers = [new Promise<Response>((resolve) => (finish = resolve))]
  const view = await openChat(id)
  await view.retry()
  await waitFor(() => sends.length === 2)
  const slot = 'theorem.refused-origin-v1:' + id
  await act(async () => {
    if (mode === 'after outage') {
      bootstrapFailures = 1
      await expect(bootstrap(true)).rejects.toThrow()
    } else suspendPage()
    finish(revisionConflict())
    await waitFor(() =>
      window.sessionStorage.getItem(slot)?.includes('Please keep this'),
    )
    if (mode === 'after outage') suspendPage()
  })
  expect(document.body.textContent).not.toContain('Please keep this')
  if (mode === 'reload') {
    await cleanup()
    clearRefusedOriginSends()
  }
  await act(async () => {
    if (mode === 'other account') bootstrapPrincipal = 'other'
    if (mode === 'signed out elsewhere')
      window.localStorage.setItem(
        'theorem.session-sign-out',
        crypto.randomUUID(),
      )
    if (mode === 'unauthorized' || mode === 'repeat outage') {
      bootstrapStatus = mode === 'unauthorized' ? 401 : 503
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      )
      await expect(bootstrap()).rejects.toThrow()
      expect(currentRefusal(id)).toBeUndefined()
      await bootstrap(true)
    } else if (mode === 'reload') await bootstrap(true)
    else if (mode === 'other account')
      await expect(restorePage()).rejects.toThrow('Reload this page')
    else await restorePage()
  })
  if (mode === 'reload') await openChat(id)
  if (
    ['other account', 'signed out elsewhere', 'unauthorized'].includes(mode)
  ) {
    expect(window.sessionStorage.getItem(slot)).toBeNull()
    expect(currentRefusal(id)).toBeUndefined()
  } else {
    await waitFor(() => document.body.textContent.includes('Please keep this'))
    expect(currentRefusal(id)?.retryKey).toBe(key)
  }
  clearRefusedOriginSend(id)
})

test('a sign-out is observed once even when a subscriber bootstraps and old events arrive late', async () => {
  const id = crypto.randomUUID(),
    key = 'theorem.session-sign-out'
  const marker = crypto.randomUUID()
  await bootstrap(true)
  const before = bootstrapRequests
  const calls: Promise<unknown>[] = []
  let notifications = 0
  const unsubscribe = subscribeSessionOwner((owner) => {
    if (!owner && ++notifications < 4) calls.push(bootstrap())
  })
  try {
    window.localStorage.setItem(key, marker)
    await bootstrap(true)
    await Promise.all(calls)
    expect(bootstrapRequests - before).toBe(1)
    expect(
      holdRefusedOriginSend(id, {
        retryKey: crypto.randomUUID(),
        retryBody: savedAppBody('New refusal'),
        owner: retryOwner,
        text: 'New refusal',
        reason: 'Unavailable',
        origin: { kind: 'app', name: 'Budget' },
      }),
    ).toBe(true)
    for (const newValue of [marker, crypto.randomUUID()]) {
      window.dispatchEvent(
        Object.assign(new Event('storage'), { key, newValue }),
      )
      expect(currentRefusal(id)?.text).toBe('New refusal')
    }
    expect(notifications).toBe(1)
  } finally {
    unsubscribe()
    clearRefusedOriginSend(id)
  }
})

test('an unreadable sign-out notification clears the live session', async () => {
  await bootstrap(true)
  const saved = Object.getOwnPropertyDescriptor(window, 'localStorage')
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('Blocked')
    },
  })
  try {
    window.dispatchEvent(
      Object.assign(new Event('storage'), { key: 'theorem.session-sign-out' }),
    )
    expect(matchesCurrentSession()).toBe(false)
    expect(cachedCsrfToken()).toBeUndefined()
  } finally {
    if (saved) Object.defineProperty(window, 'localStorage', saved)
    else Reflect.deleteProperty(window, 'localStorage')
  }
})

test.each([false, true])(
  'a sign-out sweep frees marker space before a new refusal (still full %s)',
  async (full) => {
    await bootstrap(true)
    const id = crypto.randomUUID()
    const slot = 'theorem.refused-origin-v1:' + id
    const key = 'theorem.session-sign-out'
    const marker = crypto.randomUUID()
    const storage = window.sessionStorage
    const set = storage.setItem.bind(storage)
    expect(
      holdRefusedOriginSend(id, {
        retryKey: crypto.randomUUID(),
        retryBody: savedAppBody('Old refusal'),
        owner: retryOwner,
        text: 'Old refusal',
        origin: { kind: 'app', name: 'Budget' },
        reason: 'Refused',
      }),
    ).toBe(true)
    const restoreSet = replaceStorageMethod(
      storage,
      'setItem',
      (name: string, value: string) => {
        if (name === key && (full || storage.getItem(slot)))
          throw new DOMException('Full', 'QuotaExceededError')
        set(name, value)
      },
    )
    try {
      window.localStorage.setItem(key, marker)
      window.dispatchEvent(Object.assign(new Event('storage'), { key }))
      expect(storage.getItem(slot)).toBeNull()
      expect(storage.getItem(key)).not.toBe(marker)
      await bootstrap(true)
      await refuseApp(id, 'New refusal')
      const view = await showRefusal(id)
      expect(document.body.textContent).toContain('New refusal')
      if (full) {
        expect(view.stored()).toBeNull()
        expect(currentRefusal(id)?.memoryOnly).toBe(true)
        expect(document.body.textContent).toContain('Storage is full')
      } else {
        expect(storage.getItem(key)).toBe(marker)
        expect(view.stored()).toContain('New refusal')
        expect(currentRefusal(id)?.memoryOnly).toBe(false)
      }
    } finally {
      restoreSet()
      await cleanup()
      clearRefusedOriginSend(id)
      clearSessionOnSignOut()
    }
  },
)

test.each(['retired', 'next page'])('pending journal follows its verified author (%s)', async (mode) => {
  const id = await threadWithLostSend('Private question')
  const key = pendingSendKey(id)
  const slot = 'theorem.pending-send:' + id
  const record = JSON.parse(window.sessionStorage.getItem(slot)!)
  record.body = JSON.stringify({ ...JSON.parse(record.body), webResearch: true, webMode: 'research' })
  window.sessionStorage.setItem(slot, JSON.stringify(record))
  const ui = await openChat(id)
  await waitFor(() => ui.retryAvailable())
  expect(document.body.textContent).toContain('Retry uses the original settings')
  expect(pendingSendText(id)).toBe('Private question')
  if (mode === 'next page') startSessionPage(() => {})
  bootstrapPrincipal = 'another'
  await act(async () => {
    if (mode === 'retired') await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    else await bootstrap(true)
  })
  expect(ui.retryAvailable()).toBe(false)
  expect(document.body.textContent).not.toMatch(
    /Theorem has not confirmed this send|A message was saved|Checking the saved send|Retry uses the original settings|Private question/,
  )
  expect(pendingSendRequest(id)).toBeUndefined()
  expect(pendingSendText(id)).toBeUndefined()
  expect(pendingSendKey(id)).toBe(key)
  startSessionPage(() => {})
  bootstrapPrincipal = 'person'
  await act(async () => { await bootstrap(true) })
  await waitFor(() => ui.retryAvailable())
  expect(pendingSendRequest(id)?.key).toBe(key)
})

test('ownerless journal shows only the legacy read-only status', async () => {
  const id = await threadWithLostSend('Legacy words')
  const slot = 'theorem.pending-send:' + id
  const record = JSON.parse(window.sessionStorage.getItem(slot)!)
  delete record.owner
  window.sessionStorage.setItem(slot, JSON.stringify(record))
  const ui = await openChat(id)
  await waitFor(() => ui.pendingLabel() === 'Theorem has not confirmed this send.')
  expect(ui.retryAvailable()).toBe(false)
  expect(pendingSendRequest(id)).toBeUndefined()
  expect(pendingSendText(id)).toBeUndefined()
  expect(pendingSendKey(id)).toBe(record.key)
})

test('a newly opened chat conceals another account’s journal through an outage', async () => {
  const id = await threadWithLostSend('Private saved text')
  const key = pendingSendKey(id)
  startSessionPage(() => {})
  bootstrapPrincipal = 'another'
  await bootstrap(true)
  await loaded(id)
  const ui = await openChat(id)
  await waitFor(() => ui.composer()?.dataset.open === id)
  const hidden = () => {
    expect(ui.retryAvailable()).toBe(false)
    expect(document.body.textContent).not.toMatch(
      /Theorem has not confirmed this send|A message was saved|Checking the saved send|Private saved text/,
    )
    expect(pendingSendText(id)).toBeUndefined()
    expect(pendingSendKey(id)).toBe(key)
  }
  hidden()
  bootstrapStatus = 503
  await act(async () => {
    await expect(bootstrap(true)).rejects.toThrow()
  })
  hidden()
  startSessionPage(() => {})
  bootstrapPrincipal = 'person'
  await act(async () => { await bootstrap(true) })
  await waitFor(ui.retryAvailable)
  expect(pendingSendText(id)).toBe('Private saved text')
})

test('pending display survives a refresh and outage without authorizing a retry', async () => {
  const id = await threadWithLostSend('Private question')
  const slot = 'theorem.pending-send:' + id
  const record = JSON.parse(window.sessionStorage.getItem(slot)!)
  const origin = { kind: 'app', name: 'Budget' }
  record.body = JSON.stringify({
    ...JSON.parse(record.body),
    webMode: 'research',
    webResearch: true,
    origin,
  })
  const saved = JSON.stringify(record)
  window.sessionStorage.setItem(slot, saved)
  const ui = await openChat(id)
  await waitFor(ui.retryAvailable)
  const visible = () => {
    expect(ui.retryAvailable()).toBe(true)
    expect(ui.pendingLabel()).toBe('Theorem has not confirmed this send.')
    expect(document.body.textContent).toContain('Retry uses the original settings')
    expect(pendingSendText(id)).toBe('Private question')
    expect(pendingOrigin(id)).toEqual(origin)
    expect(pendingSendRequest(id)?.key).toBe(record.key)
  }
  visible()
  const gate = Promise.withResolvers<Response>()
  heldBootstrap = gate.promise
  const refresh = bootstrap(true)
  try {
    await waitFor(() => !heldBootstrap)
    await ui.redraw()
    expect(matchesCurrentSession()).toBe(false)
    visible()
  } finally {
    await act(async () => {
      gate.resolve(Response.json({}, { status: 503 }))
      await expect(refresh).rejects.toThrow()
    })
  }
  visible()
  await expect(drain(runTurn(id, options('New')))).rejects.toThrow('Retry saved send')
  const checks = bootstrapRequests
  bootstrapFailures = 1
  await ui.retry()
  await waitFor(() => bootstrapRequests > checks && ui.retryAvailable())
  visible()
  expect(wireSends).toHaveLength(1)
  expect(window.sessionStorage.getItem(slot)).toBe(saved)
})

test.each(['pagehide', 'sign-out', '401'])(
  'pending display ends immediately on %s until verified again',
  async (event) => {
    const id = await threadWithLostSend()
    const ui = await openChat(id)
    await waitFor(ui.retryAvailable)
    await act(async () => {
      if (event === 'pagehide') suspendPage()
      else if (event === 'sign-out') clearSessionOnSignOut()
      else {
        bootstrapStatus = 401
        await expect(bootstrap(true)).rejects.toThrow()
      }
    })
    const hidden = () => {
      expect(ui.retryAvailable()).toBe(false)
      expect(pendingSendText(id)).toBeUndefined()
      expect(pendingSendRequest(id)).toBeUndefined()
      expect(pendingSendKey(id)).toBeDefined()
    }
    hidden()
    await expect(drain(runTurn(id, options('New')))).rejects.toThrow('verify')
    await act(async () => {
      bootstrapStatus = 503
      await expect(bootstrap(true)).rejects.toThrow()
    })
    hidden()
    await act(async () => { await bootstrap(true) })
    await waitFor(ui.retryAvailable)
  },
)
