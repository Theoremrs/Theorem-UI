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
import { defaultDirectiveFormatter, useAui, useAuiState } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConversationRecipientProvider, useConversationRecipient } from './conversation-recipient'
import { organizationAgentsKey, reconcileChosenAgent, useChosenAgent } from './organization-agents'
import { toastManager } from '@/components/coss/toast'
import { TheoremError } from '@theoremharness/sdk'
import type { ChatModelRunOptions, ChatModelRunResult } from '@assistant-ui/react'
import { act, createElement, useEffect, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { ComposerSavedSend } from '@/components/chat/composer-saved-send'
import { publicationKinds } from '@/components/artifacts/artifact-model'
import { progressParts, progressState, recordStale } from '@/components/artifacts/tool-progress'
import type { ContentPart } from '@/components/artifacts/tool-progress'
import { toHistoryMessages } from './message-history'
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
  mutateThread,
  pendingSendKey,
  takeRefusedText,
  theorem,
} from './client'
import { useToolSelections } from './tool-selection'
import {
  TheoremRuntimeProvider,
  createHistoryAdapter,
  createThreadListAdapter,
  runTurn,
  retrySavedSend,
  tailRun,
  draftedPlan,
} from './runtime'

type Send = {
  key: string
  text: string
  agent?: string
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
let bootstrapRequests = 0
let bootstrapTokens: string[] = []
let bootstrapPrincipal = 'person'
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
        ['responseStyle', 'uploadIds', 'responseDetail', 'effort', 'maxOutputTokens', 'runBudget', 'regime', 'workspaceId'].flatMap((field) =>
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
  let switchTo = (_: string) => {}
  function Composer() {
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

test("a run's tool calls keep the model's id for them, live and tailed", async () => {
  const stream = [
    {
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: {
        part: {
          partId: 'call-1',
          type: 'tool_call',
          toolCallId: 'engine-1',
          providerCallId: 'model-1',
          toolName: 'write_app',
          safeArguments: {},
        },
      },
    },
    { seq: 2, sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join('')
  const joined = expect.objectContaining({
    toolCallId: 'engine-1',
    providerCallId: 'model-1',
  })
  runEvents.push(stream, stream)
  const live: ChatModelRunResult[] = []
  for await (const step of runTurn(
    `thread-${crypto.randomUUID()}`,
    options('Make it'),
  ))
    live.push(step)
  expect(live.at(-1)?.content).toContainEqual(joined)
  const tailed: ChatModelRunResult[] = []
  for await (const step of tailRun('run-joined', new AbortController().signal))
    tailed.push(step)
  expect(tailed.at(-1)?.content).toContainEqual(joined)
})

type Wire = { type: string; partId: string; [key: string]: unknown }
async function appProjections(parts: Wire[]) {
  const stream = [
    ...parts.map((part, i) => ({
      seq: i + 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: { part },
    })),
    { seq: parts.length + 1, sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join('')
  const [history] = toHistoryMessages([
    {
      schema: 'theorem.chat.message.v1',
      messageId: 'm',
      tenantId: 't',
      threadId: 'thread',
      originBranchId: 'branch',
      role: 'assistant',
      createdAtMs: 0,
      parts: [
        ...new Map(parts.map((part) => [part.partId, part])).values(),
      ].map((payload) => ({
        type: payload.type,
        partId: payload.partId,
        payload,
      })),
    },
  ])
  const projections: unknown[] = [history?.content]
  runEvents.push(stream, stream)
  for (const run of [
    runTurn(`thread-${crypto.randomUUID()}`, options('Retry')),
    tailRun('run-retry', new AbortController().signal),
  ]) {
    let last: ChatModelRunResult | undefined
    for await (const step of run) if (step.content) last = step
    projections.push(last?.content)
  }
  return projections.map((reply) => {
    const content = reply as ReadonlyArray<ContentPart>
    const stale = recordStale(new Map(), content)
    return progressParts(content).map(({ progress, index }) => ({
      title: progress.title,
      state: progressState(content, progress, index, false, stale),
    }))
  })
}

// The save mask is the execution history, independent of the projected calls.
// When neither call has an owner, vary both sets of revisions independently.
// A named direct call can only save its own draft.
for (const count of [1, 2, 3]) {
  for (const ids of ['shared', 'distinct', 'none', 'mixed']) {
    test(`saved Apps survive both call orders and all projections (${count}, ${ids})`, async () => {
      const docs = ['Lake', 'Map', 'Hill'].slice(0, count)
      // Three drafts already give 64 pairs of save masks. Sample the other
      // dimensions there and exhaust them for the smaller messages.
      for (let flags = 0; flags < 16; flags++) {
        if (count === 3 && ![0, 7, 9, 14].includes(flags)) continue
        const withDoc = Boolean(flags & 1)
        const duplicate = Boolean(flags & 2)
        const scriptFirst = Boolean(flags & 4)
        const scriptOnly = Boolean(flags & 8)
        const toolName = withDoc ? 'patch_app' : 'write_app'
        const directId = ids === 'shared' ? 'script' : 'direct'
        const drafts = docs.map((doc, i) => ({
          type: 'tool_progress',
          toolName,
          partId: 'p' + i,
          step: 1,
          callIndex: i,
          streaming: false,
          callId:
            ids === 'none' || (ids === 'mixed' && i === 0)
              ? undefined
              : i === 0 && !scriptOnly
                ? directId
                : 'script',
          documentId: withDoc ? doc : undefined,
          title: duplicate ? 'Same' : doc,
        }))
        const independent = ids === 'none' && scriptOnly
        const subsets = 1 << count
        for (
          let mask = 0;
          mask < (independent ? subsets * subsets : subsets);
          mask++
        ) {
          const directSaves = independent
            ? mask >> count
            : scriptOnly
              ? 0
              : mask & 1
          const scriptSaves = scriptOnly ? mask % subsets : mask & ~1
          const invocation = (script: boolean) => {
            const saves = script ? scriptSaves : directSaves
            const toolCallId = script ? 's' : 'd'
            const name = script ? 'codemode' : toolName
            const revisions = drafts.flatMap((draft, i) =>
              saves & (1 << i)
                ? [
                    {
                      type: 'artifact',
                      partId: 'a' + toolCallId + i,
                      artifactId: docs[i],
                      artifactKind: 'app',
                      payload: { title: draft.title, documentId: docs[i] },
                    },
                  ]
                : [],
            )
            return [
              {
                type: 'tool_call',
                toolCallId,
                partId: toolCallId,
                toolName: name,
                providerCallId: script ? 'script' : directId,
              },
              ...revisions,
              {
                type: 'tool_result',
                toolCallId,
                partId: 'end' + toolCallId,
                toolName: name,
                status: revisions.length ? 'complete' : 'failed',
                safeOutput: { saved: Boolean(revisions.length) },
              },
            ]
          }
          // A direct call without a draft can run before the script starts drafting.
          const parts =
            scriptOnly && !independent && !scriptFirst
              ? [...invocation(false), ...drafts, ...invocation(true)]
              : [
                  ...drafts,
                  ...invocation(scriptFirst),
                  ...invocation(!scriptFirst),
                ]
          for (const states of await appProjections(parts)) {
            expect(states.length).toBe(count)
            states.forEach(({ state }, i) => {
              const saved = (directSaves | scriptSaves) & (1 << i)
              if (!saved) expect(state).not.toBe('settled')
              else if (
                (withDoc && directSaves & (1 << i)) ||
                (count === 1 && (withDoc || drafts[i]?.callId))
              )
                expect(state).toBe('settled')
              else expect(['settled', 'unmatched']).toContain(state)
            })
          }
        }
      }
    }, 30000)
  }
}

for (const named of [false, true]) {
  test(`App outcomes across history, live and reconnect (named=${named})`, async () => {
    const draft = (
      id: string,
      documentId: string,
      callIndex = 0,
      step = 1,
    ) => ({
      type: 'tool_progress',
      toolName: 'patch_app',
      partId: named ? id + '-draft' : 'p' + callIndex,
      callIndex,
      documentId,
      title: documentId,
      streaming: false,
      ...(named ? { step, callId: 'model-' + id, status: 'complete' } : {}),
    })
    const patch = (id: string, documentId: string, saved: boolean) => [
      {
        type: 'tool_call',
        toolName: 'patch_app',
        partId: 'start' + id,
        toolCallId: id,
        providerCallId: 'model-' + id,
      },
      {
        type: 'tool_result',
        toolName: 'patch_app',
        partId: 'end' + id,
        toolCallId: id,
        safeOutput: { saved },
        status: saved ? 'complete' : 'failed',
      },
      ...(saved
        ? [
            {
              type: 'artifact',
              partId: 'app' + id,
              artifactId: documentId,
              artifactKind: 'app',
              payload: { title: documentId, documentId },
            },
          ]
        : []),
    ]
    if (named) {
      const raw = ' '.repeat(156) + 'doc-7'
      const documentId = raw.trim()
      for (const toolName of ['patch_app', 'write_app']) {
        const parts = [
          { ...draft('a', raw.slice(0, 160).trim()), title: 'Lake', toolName },
          ...patch('a', documentId, true).map((part) => {
            if (part.type === 'artifact')
              return { ...part, payload: { documentId, title: 'Lake' } }
            if (part.type === 'tool_call')
              return { ...part, toolName, safeArguments: { documentId: raw } }
            return {
              ...part,
              toolName,
              safeOutput: { documentId, saved: true, revision: 2 },
            }
          }),
        ]
        for (const states of await appProjections(parts))
          expect(states.map((s) => s.state)).toEqual(['settled'])
      }
    }
    const scriptPatch = (
      id: string,
      saved: boolean,
      kind = 'app',
      doc = 'Lake',
    ) =>
      patch(id, doc, saved).map((part) =>
        part.type === 'artifact'
          ? { ...part, artifactKind: kind }
          : { ...part, toolName: 'codemode' },
      )
    // A missing patch title keeps the current title. Two scripts can therefore
    // publish identical revisions even when only one draft supplied that title.
    if (named) {
      for (const [kind] of Object.values(publicationKinds)) {
        for (const title of [undefined, 'Lake']) {
          for (let mask = 0; mask < 4; mask++) {
            const parts = [
              { ...draft('a', 'Lake'), title },
              draft('b', 'Lake', 1),
              ...scriptPatch('a', Boolean(mask & 1), kind),
              ...scriptPatch('b', Boolean(mask & 2), kind),
            ]
            for (const states of await appProjections(parts))
              expect(states.map((one) => one.state)).toEqual(
                [1, 2].map((bit) => (mask & bit ? 'settled' : 'unsaved')),
              )
          }
        }
      }
    }
    // Each script’s progress may independently omit any
    // combination of call id, document id and title. Only the save mask
    // determines which scripts actually published a revision.
    if (named) {
      // Also exercise computed ids and a last snapshot lost for either draft.
      for (const computed of [false, true]) {
        const docs = computed ? ['doc-7', 'doc-'] : ['Lake', 'Lake']
        for (let fields = 0; fields < 64; fields++) {
          const drafts = ['a', 'b'].map((id, i) => {
            const bits = fields >> (3 * i)
            const streaming = computed && Boolean(bits & 4)
            return {
              ...draft(id, docs[i]!, i),
              callId: bits & 1 ? 'model-' + id : undefined,
              documentId: bits & 2 ? docs[i] : computed ? 'doc-' : undefined,
              title: !computed && bits & 4 ? 'Lake' : undefined,
              streaming,
              status: streaming ? 'running' : 'complete',
            }
          })
          for (let mask = 0; mask < 4; mask++) {
            const parts = [
              ...drafts,
              ...scriptPatch('a', Boolean(mask & 1), 'app', docs[0]),
              ...scriptPatch('b', Boolean(mask & 2), 'app', docs[1]),
            ]
            for (const states of await appProjections(parts)) {
              expect(states.length).toBe(2)
              states.forEach(({ state }, i) => {
                const saved = Boolean(mask & (1 << i))
                if (drafts.every((one) => one.callId))
                  expect(state).toBe(
                    saved
                      ? 'settled'
                      : drafts[i]?.streaming
                        ? 'interrupted'
                        : 'unsaved',
                  )
                else if (saved)
                  expect(['settled', 'unmatched']).toContain(state)
                else expect(state).not.toBe('settled')
              })
            }
          }
        }
      }
    }
    // Older engines replace the first slot across steps. A streaming retry
    // stopped before invocation cannot have made the preceding revision.
    for (const firstSaved of [false, true]) {
      for (const title of [undefined, 'Lake']) {
        const next = {
          ...draft('b', 'Lake', 0, 2),
          title,
          streaming: true,
          status: named ? 'running' : undefined,
        }
        const prefix = [
          draft('a', 'Lake'),
          ...scriptPatch('a', firstSaved),
          next,
        ]
        const first = named
          ? ([firstSaved ? 'settled' : 'unsaved'] as const)
          : []
        for (const states of await appProjections(prefix))
          expect(states.map((one) => one.state)).toEqual([
            ...first,
            !named && firstSaved ? 'unmatched' : 'interrupted',
          ])
        for (const secondSaved of [false, true]) {
          const parts = [
            ...prefix,
            { ...draft('b', 'Lake', 0, 2), title },
            ...scriptPatch('b', secondSaved),
          ]
          for (const states of await appProjections(parts)) {
            expect(
              states.slice(0, first.length).map((one) => one.state),
            ).toEqual([...first])
            const last = states.at(-1)?.state
            if (!named && (firstSaved || secondSaved))
              expect(last).toBe('unmatched')
            else expect(last).toBe(secondSaved ? 'settled' : 'unsaved')
          }
        }
      }
    }
    const lake = draft('first', 'Lake')
    const map = draft('new', 'Map', 1, 2)
    const retry = draft('retry', 'Lake', 0, 2)
    const check = async (parts: Wire[], expected: string[]) => {
      for (const states of await appProjections(parts))
        expect(states.map(({ title, state }) => title + ' ' + state)).toEqual(
          expected,
        )
    }
    await check([lake], ['Lake unsaved'])
    await check(
      [{ ...lake, streaming: true, status: 'incomplete' }],
      ['Lake interrupted'],
    )
    if (named) {
      const script = patch('first', 'Lake', true).map((part) =>
        part.type === 'artifact' ? part : { ...part, toolName: 'codemode' },
      )
      const failed = patch('new', 'Map', false).map((part) => ({
        ...part,
        providerCallId: 'model-first',
      }))
      const next = { ...map, callId: 'model-first' }
      const same = { ...next, step: 1 }
      await check(
        [lake, ...script, next, ...failed],
        ['Lake settled', 'Map refused'],
      )
      await check(
        [lake, ...script, same, ...failed],
        ['Lake settled', 'Map refused'],
      )
      await check([lake, ...script, ...failed], ['Lake settled'])
      // Both drafts predate the script. Its id cannot tell us whether Map
      // was also made by the script or belonged to the later failed call.
      const prefix = [lake, same, ...script]
      await check([...prefix, ...failed], ['Lake unmatched', 'Map unmatched'])
      const revision = patch('second', 'Map', true).filter(
        (part) => part.type === 'artifact',
      )
      await check(
        [...prefix, ...revision, ...failed],
        ['Lake unmatched', 'Map unmatched'],
      )
      await check(
        [lake, same, ...patch('first', 'Lake', true), ...failed],
        ['Lake settled', 'Map refused'],
      )
    } else {
      // The later draft replaces Lake before Map's call can run.
      await check(
        [lake, ...patch('first', 'Lake', false), draft('new', 'Map')],
        ['Map unsaved'],
      )
      await check(
        [lake, ...patch('first', 'Lake', true), draft('new', 'Map')],
        ['Map unmatched'],
      )
      await check(
        [{ ...lake, title: 'Old name' }, ...patch('first', 'Lake', true)],
        ['Old name settled'],
      )
    }
    const exact = (saved: boolean) =>
      saved ? 'Lake settled' : named ? 'Lake refused' : 'Lake unsaved'
    for (const first of [false, true]) {
      const start = [lake, ...patch('first', 'Lake', first)]
      await check(start, [exact(first)])
      for (const other of ['expression', 'search']) {
        await check(
          [
            draft('first', 'Lake', 1),
            other === 'search'
              ? {
                  type: 'tool_call',
                  partId: 's',
                  toolName: 'search',
                  toolCallId: 's',
                }
              : { type: 'expression', partId: 'figure' },
            { type: 'text', partId: 'comment', text: 'Checking' },
            ...patch('first', 'Lake', first),
          ],
          [exact(first)],
        )
      }
      for (const saved of [false, true]) {
        const next = patch('retry', 'Lake', saved)
        const outcomes = [exact(first), exact(saved)]
        await check(
          [...start, retry, ...next],
          named
            ? outcomes
            : [first || saved ? 'Lake unmatched' : 'Lake unsaved'],
        )
        await check(
          [...start, retry, map, ...next, ...patch('new', 'Map', true)],
          [
            ...(named ? outcomes : ['Lake unmatched']),
            named ? 'Map settled' : 'Map unmatched',
          ],
        )
        await check(
          [
            lake,
            draft('new', 'Map', 1),
            ...patch('first', 'Lake', first),
            ...patch('new', 'Map', saved),
          ],
          named
            ? [exact(first), saved ? 'Map settled' : 'Map refused']
            : [
                first
                  ? 'Lake settled'
                  : saved
                    ? 'Lake unmatched'
                    : 'Lake unsaved',
                saved ? 'Map settled' : first ? 'Map unmatched' : 'Map unsaved',
              ],
        )
      }
    }
  })
}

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
  expect((await adapter.list()).threads[0]?.title).toBe(
    'Compare SQLite and PostgreSQL',
  )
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

const sse = (events: object[]) => () =>
  new Response(ssePayload(events as Parameters<typeof ssePayload>[0]), {
    headers: { 'content-type': 'text/event-stream' },
  })
const textPart = (seq: number, partId: string, text: string) => ({
  seq,
  sourceEventType: 'CHAT.MESSAGE.PART',
  payload: { part: { partId, type: 'text', text } },
})
const running = () =>
  Response.json({
    schema: 'theorem.chat.run-snapshot/v1',
    runId: 'run-1',
    threadId: 'thread-1',
    status: 'running',
    terminal: false,
    actor: 'agent',
    events: [],
    nextAfterSeq: 1,
    hasMore: false,
    undeliveredMessages: [],
  })
const refusal = (status: number) => () =>
  Response.json({ code: 'refused' }, { status })
/** What assistant-ui holds after each step: one without content changes none. */
function replies(steps: ChatModelRunResult[]) {
  let content: unknown[] = []
  return steps.map(
    (step) =>
      (content = (step.content as unknown[] | undefined) ?? content).map(
        (part) => (part as { text?: string }).text,
      ),
  )
}
async function refused(turn: AsyncIterable<ChatModelRunResult>) {
  const steps: ChatModelRunResult[] = []
  await expect(
    (async () => {
      for await (const step of turn) steps.push(step)
    })(),
  ).rejects.toThrow()
  expect(steps.at(-1)?.metadata?.custom).toMatchObject({
    theoremReconnecting: true,
  })
  return steps
}

test('a refused read of a run marks it lost, not stopped, and keeps the reply', async () => {
  const dropped = sse([textPart(1, 'p1', 'Part one')])
  // The refusal answers the reopened stream, then the run's snapshot.
  for (const status of [401, 403, 404]) {
    for (const [events, snapshot] of [
      [[dropped, refusal(status)], [running]],
      [[dropped], [refusal(status)]],
    ] as const) {
      runEventHandlers = [...events]
      runSnapshotHandlers = [...snapshot]
      const steps = await refused(
        tailRun('run-refused', new AbortController().signal, {
          baseDelayMs: 0,
          sleep: async () => {},
        }),
      )
      expect(replies(steps).at(-1)).toEqual(['Part one'])
      expect(steps.at(-1)).not.toHaveProperty('content')
    }
  }
  // Refused before anything was read: nothing replaces what is on screen.
  runEventHandlers = [refusal(401)]
  const steps = await refused(
    tailRun('run-refused', new AbortController().signal, { recovering: true }),
  )
  expect(steps.every((step) => !('content' in step))).toBe(true)
})

test('a replay after a dropped send shows nothing less than the reply already held', async () => {
  const first = textPart(1, 'p1', 'Part one')
  const second = textPart(2, 'p2', 'Part two')
  const started = { seq: 0, sourceEventType: 'RUN.STARTED', payload: {} }
  for (const replayed of [[started], [first]]) {
    runEventHandlers = [sse([first, second]), sse(replayed), refusal(401)]
    runSnapshotHandlers = [running]
    const shown = replies(
      await refused(
        runTurn(`thread-${crypto.randomUUID()}`, options('Hello')),
      ),
    )
    const whole = shown.findIndex((reply) => reply.length === 2)
    expect(whole).toBeGreaterThanOrEqual(0)
    for (const reply of shown.slice(whole))
      expect(reply).toEqual(['Part one', 'Part two'])
  }
})

test('replay restores approval state at the displayed cursor before showing new questions', async () => {
  const identity = { toolCallId: 'tc', toolName: 'terminal' }
  const request = {
    ...identity,
    partId: 'approval',
    approvalId: 'one',
    type: 'tool_approval',
    status: 'requires_action',
    summary: 'Allow this?',
  }
  const events = [
    {
      seq: 1,
      sourceEventType: 'CHAT.MESSAGE.PART',
      payload: {
        part: {
          ...identity,
          partId: 'call',
          type: 'tool_call',
          safeArguments: {},
        },
      },
    },
    {
      seq: 2,
      sourceEventType: 'CHAT.APPROVAL.REQUESTED',
      payload: { part: request },
    },
    { seq: 3, sourceEventType: 'CHAT.APPROVAL.REQUESTED', payload: request },
    {
      seq: 4,
      sourceEventType: 'CHAT.APPROVAL.DECIDED',
      payload: { approvalId: 'one', decision: 'allow' },
    },
    textPart(5, 'reply', 'Ready'),
    { seq: 6, sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
  for (const shownSeq of [2, 5]) {
    runEventHandlers = [sse(events)]
    const steps: ChatModelRunResult[] = []
    for await (const step of tailRun('run-1', new AbortController().signal, {
      recovering: true,
      shownSeq,
    })) {
      if (step.content) steps.push(step)
    }
    const cursors = steps.map((step) => step.metadata?.custom?.theoremCursor)
    expect(cursors[0]).toBe(shownSeq)
    const first = steps[0]?.content?.[0]
    if (first?.type !== 'tool-call') throw new Error('missing call')
    if (shownSeq === 2) expect(first.interrupt).toBeDefined()
    else expect(first.interrupt).toBeUndefined()
  }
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
