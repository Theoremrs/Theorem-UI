import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  setSystemTime,
  spyOn,
  test,
} from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  useLocalRuntime,
} from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type {
  ChatModelAdapter,
  ThreadAssistantMessagePart,
  ThreadMessageLike,
  ThreadRuntime,
} from '@assistant-ui/react'
import { act, useEffect } from 'react'
import * as approvals from '@/lib/theorem/approval'
import type { Theorem } from '@/lib/theorem/client'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { timed } from '@/lib/theorem/runtime'
import { TheoremPartRenderers } from './theorem-parts'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'

const queryClient = new QueryClient()
function Harness({
  messages,
  isRunning = false,
}: {
  messages: ThreadMessageLike[]
  isRunning?: boolean
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}
/** A thread that runs its turns live, as the app's does; `started` hands back the thread to send on. */
function LiveHarness({
  adapter,
  started,
}: {
  adapter: ChatModelAdapter
  started: (thread: ThreadRuntime) => void
}) {
  const runtime = useLocalRuntime(adapter)
  useEffect(() => started(runtime.thread), [runtime, started])
  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}
afterEach(cleanup)
afterEach(() => {
  setSystemTime()
})
// The running turn's thinking indicator splits its label into words, which waits on fonts; happy-dom has none.
beforeAll(() => {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    // The composer's autosize listens for font loads on the same object.
    value: {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener() {},
      removeEventListener() {},
    },
  })
})
afterAll(() => Reflect.deleteProperty(document, 'fonts'))

type StoredPart = Theorem.Message['parts'][number]
const search = (id: string, query: string): StoredPart[] => [
  {
    partId: `${id}-call`,
    type: 'tool_call',
    payload: {
      toolCallId: id,
      toolName: 'web_search',
      safeArguments: { query },
    },
  },
  {
    partId: `${id}-result`,
    type: 'tool_result',
    payload: {
      toolCallId: id,
      status: 'complete',
      safeOutput: { query, hits: [] },
    },
  },
]
const reasoning: StoredPart = {
  partId: 'why',
  type: 'reasoning',
  payload: { text: 'Each city reports its own sunshine hours.' },
}
/** A tool call the run cannot make until the person allows it. */
const awaitingApproval = (id: string, summary: string): StoredPart[] => [
  {
    partId: `${id}-call`,
    type: 'tool_call',
    payload: {
      toolCallId: id,
      toolName: 'bash',
      safeArguments: { command: 'curl wttr.in/Denver' },
    },
  },
  {
    partId: `${id}-approval`,
    type: 'tool_approval',
    payload: {
      approvalId: `approve-${id}`,
      toolCallId: id,
      toolName: 'bash',
      summary,
      risk: 'medium',
      status: 'requires_action',
    },
  },
]
const message = (
  messageId: string,
  role: Theorem.MessageRole,
  createdAtMs: number,
  parts: StoredPart[],
): Theorem.Message => ({
  schema: 'theorem.chat.message.v1',
  messageId,
  tenantId: 'tenant',
  threadId: 'thread',
  originBranchId: 'branch',
  role,
  createdAtMs,
  parts,
})
/** A question, and the reply that arrived 42 seconds later. */
const turn = (parts: StoredPart[], step = 'complete') =>
  toAssistantMessages([
    message('ask', 'user', 1_000, [
      {
        partId: 'ask-text',
        type: 'text',
        payload: { text: 'How sunny is Denver?' },
      },
    ]),
    message('answer', 'assistant', 43_000, [
      {
        partId: 'progress',
        type: 'progress',
        payload: { label: 'Searching the web', status: step },
      },
      ...parts,
      {
        partId: 'text',
        type: 'text',
        payload: { text: 'Denver gets 300 days of sun.' },
      },
    ]),
  ])
const withStatus = (
  messages: ThreadMessageLike[],
  status: ThreadMessageLike['status'],
) =>
  messages.map((item) =>
    item.role === 'assistant' ? { ...item, status } : item,
  )

const activity = (root: ParentNode) => {
  const [line, ...more] = root.querySelectorAll('[data-slot="activity"]')
  if (!line || more.length > 0) throw new Error('expected one activity line')
  return line
}
const operationRows = (root: ParentNode) =>
  root.querySelectorAll('[data-slot="activity-operation-row"]')
const reasoningRows = (root: ParentNode) =>
  root.querySelectorAll('[data-slot="reasoning-root"]')
const approvalCards = (root: ParentNode) =>
  root.querySelectorAll('[data-slot="approval-card"]')

test('unrecognized runtime data does not create unsupported-content bubbles in a running reply', async () => {
  const messages = withStatus(
    turn(
      [
        {
          partId: 'receipt',
          type: 'turn_receipt',
          payload: { receiptId: 'receipt-1' },
        },
        {
          partId: 'metadata',
          type: 'future_runtime_metadata',
          payload: { phase: 'started' },
        },
      ],
      'running',
    ),
    { type: 'running' },
  )
  const { container } = await render(<Harness isRunning messages={messages} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  expect(container.textContent).not.toContain(
    "This content can't be shown here.",
  )
  expect(activity(container).textContent).toContain('Searching the web')
})

test('a malformed supported artifact still reports its rendering failure', async () => {
  const { container } = await render(
    <Harness
      messages={turn([{ partId: 'artifact', type: 'artifact', payload: {} }])}
    />,
  )
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  expect(
    container.querySelector('[data-part="theorem-artifact"]')?.textContent,
  ).toContain("This content can't be shown here.")
})

test('a finished turn summarizes its work and Show activity opens its operations on a sheet', async () => {
  const { container } = await render(
    <Harness
      messages={turn([
        ...search('s1', 'denver sun'),
        ...search('s2', 'denver snow'),
      ])}
    />,
  )
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  const line = activity(container)
  expect(line.textContent).toContain('Theorem')
  expect(line.textContent).toContain('Searched the web')
  expect(line.textContent).toContain('42s')
  expect(line.textContent).toContain('Show activity')
  expect(line.textContent).toContain('Ran 2 web searches.')
  expect(operationRows(container)).toHaveLength(0)
  // Theo's presence pointer still finds folded tools while collapsed.
  expect(line.hasAttribute('data-face-holder')).toBe(true)
  expect(line.querySelectorAll('[data-face-thing^="tool:"]')).toHaveLength(2)

  const toggle = buttonNamed(line, 'Show activity')
  if (!toggle) throw new Error('no Show activity control')
  await click(toggle)
  const sheet = await waitFor(() =>
    line.querySelector('[data-slot="activity-details"]'),
  )
  await waitFor(() => operationRows(sheet).length === 2)
  expect(sheet.textContent).toContain('web search')
  // Operations live on the sheet only, never in the reply body.
  expect(operationRows(container)).toHaveLength(2)
})

test('a running turn names its live step on the line and keeps its operations closed', async () => {
  const running = withStatus(turn(search('s1', 'denver sun'), 'running'), {
    type: 'running',
  })
  const { container } = await render(<Harness isRunning messages={running} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  const line = activity(container)
  expect(line.textContent.replace(/\s+/g, ' ')).toContain('Searching the web')
  expect(line.textContent).not.toContain('Show activity')
  expect(operationRows(container)).toHaveLength(0)

  const step = line.querySelector('[role="button"]')
  if (!step) throw new Error('the live step does not open')
  await click(step)
  await waitFor(() => operationRows(line).length === 1)
})

test('a turn with nothing to open has no control on its line', async () => {
  const { container } = await render(<Harness messages={turn([])} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  const line = activity(container)
  expect(line.textContent).toBe('Theorem·42s')
  expect(line.querySelector('button, [role="button"]')).toBeNull()
})

test('a turn that stopped says so on its line', async () => {
  const stopped = withStatus(turn(search('s1', 'denver sun')), {
    type: 'incomplete',
    reason: 'cancelled',
  })
  const { container } = await render(<Harness messages={stopped} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  expect(activity(container).textContent).toContain(
    'Theorem·Stopped·42s·Show activity',
  )
})

test('an approval and the answer stay in the reply while reasoning and tool calls wait on the sheet', async () => {
  const parts = [
    reasoning,
    ...search('s1', 'denver sun'),
    ...awaitingApproval('b1', 'Allow bash to fetch the forecast?'),
  ]
  const waiting = withStatus(turn(parts, 'running'), { type: 'running' })
  const { container } = await render(<Harness isRunning messages={waiting} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  const line = activity(container)
  const reply = container.querySelector(
    '[data-slot="aui_assistant-message-content"]',
  )
  if (!reply) throw new Error('no reply')

  // Closed: the card and the answer are in the reply; the reasoning and the search are nowhere.
  expect(line.textContent.replace(/\s+/g, ' ')).toContain(
    'Waiting for your approval',
  )
  expect(approvalCards(reply)).toHaveLength(1)
  expect(reply.textContent).toContain('Allow bash to fetch the forecast?')
  expect(reply.textContent).toContain('Denver gets 300 days of sun.')
  expect(reasoningRows(container)).toHaveLength(0)
  expect(operationRows(container)).toHaveLength(0)

  const step = line.querySelector('[role="button"]')
  if (!step) throw new Error('the live step does not open')
  await click(step)
  const sheet = await waitFor(() =>
    line.querySelector('[data-slot="activity-details"]'),
  )
  await waitFor(() => reasoningRows(sheet).length === 1)
  expect(operationRows(sheet)).toHaveLength(1)
  // The reasoning row holds its text until it is pressed, like any other.
  const thought = sheet.querySelector('[data-slot="reasoning-trigger"]')
  if (!thought) throw new Error('the reasoning row does not open')
  await click(thought)
  await waitFor(() =>
    sheet.textContent.includes('Each city reports its own sunshine hours.'),
  )
  // Opened: each part is drawn once, the work on the sheet and the card and the answer still in the reply.
  expect(reasoningRows(container)).toHaveLength(1)
  expect(operationRows(container)).toHaveLength(1)
  expect(approvalCards(container)).toHaveLength(1)
  expect(approvalCards(reply)).toHaveLength(1)
  expect(reply.textContent).toContain('Denver gets 300 days of sun.')
})

/** A second request for the call `awaitingApproval` made, in place of the first. */
const askedAgain = (id: string, summary: string): StoredPart[] => [
  ...awaitingApproval(id, 'The first request'),
  { partId: `${id}-again`, type: 'tool_approval', payload: { approvalId: `again-${id}`, toolCallId: id, toolName: 'bash', summary, risk: 'medium', status: 'requires_action' } },
]
const asking = (parts: StoredPart[]) =>
  withStatus(turn(parts, 'running'), { type: 'running' }).map((item) => ({ ...item, metadata: { custom: { theoremRunId: 'run-1' } } }))

test('a request that replaces a denied one has its own buttons', async () => {
  const sent = spyOn(approvals, 'sendApprovalDecision').mockResolvedValue(undefined as never)
  try {
    const { container, rerender } = await render(<Harness isRunning messages={asking(awaitingApproval('b1', 'The first request'))} />)
    await waitFor(() => approvalCards(container).length === 1)
    await click(buttonNamed(container, 'Deny')!)
    await waitFor(() => !buttonNamed(container, 'Deny'))
    expect(sent).toHaveBeenCalledTimes(1)

    await rerender(<Harness isRunning messages={asking(askedAgain('b1', 'The second request'))} />)
    await waitFor(() => container.textContent.includes('The second request'))
    expect(buttonNamed(container, 'Deny')).toBeDefined()
    expect(buttonNamed(container, 'Allow once')).toBeDefined()
  } finally {
    sent.mockRestore()
  }
})

test('a request that changes while open does not keep the button under the pointer', async () => {
  const { container, rerender } = await render(<Harness isRunning messages={asking(awaitingApproval('b1', 'The first request'))} />)
  await waitFor(() => approvalCards(container).length === 1)
  const before = buttonNamed(container, 'Allow once')!
  await rerender(<Harness isRunning messages={asking(askedAgain('b1', 'The second request'))} />)
  await waitFor(() => container.textContent.includes('The second request'))
  expect(before.isConnected).toBe(false)
  expect(buttonNamed(container, 'Allow once')).toBeDefined()
})

test('a live turn says how long the person waited once it settles', async () => {
  setSystemTime(new Date(1_000))
  const contentOf = (step: string) =>
    turn(search('s1', 'denver sun'), step)[1]
      ?.content as ThreadAssistantMessagePart[]
  let finish = () => {}
  const held = new Promise<void>((resolve) => {
    finish = resolve
  })
  // The stream carries content and status; `timed`, as in the app's adapter, adds when it settled.
  const adapter: ChatModelAdapter = {
    run: () =>
      timed(
        (async function* () {
          yield { content: contentOf('running') }
          await held
          yield { content: contentOf('complete') }
        })(),
      ),
  }
  let thread: ThreadRuntime | undefined
  const { container } = await render(
    <LiveHarness
      adapter={adapter}
      started={(live) => {
        thread = live
      }}
    />,
  )
  await act(async () => thread?.append('How sunny is Denver?'))
  await waitFor(() =>
    activity(container).textContent.includes('Searching the web'),
  )

  setSystemTime(new Date(43_000))
  await act(async () => finish())
  await waitFor(() => activity(container).textContent.includes('Show activity'))
  expect(activity(container).textContent).toContain(
    'Theorem·Searched the web·42s·Show activity',
  )
})

test('reply Details opens request inspection only for the identified run', async () => {
  const originalFetch = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = ((input: RequestInfo | URL) => {
    asked.push(String(input))
    return Promise.resolve(
      Response.json({
        schema: 'theorem.chat.model-requests/v1',
        runId: 'captured-turn',
        terminal: true,
        captureStatus: 'not_recorded',
        notRecordedReason: 'This earlier turn has no request capture.',
        requests: [],
        nextAfterSeq: 0,
        hasMore: false,
      }),
    )
  }) as typeof fetch
  try {
    const messages = turn([]).map((item) =>
      item.role === 'assistant'
        ? {
            ...item,
            metadata: {
              ...item.metadata,
              custom: {
                ...item.metadata?.custom,
                theoremRunId: 'captured-turn',
              },
            },
          }
        : item,
    )
    const { container } = await render(<Harness messages={messages} />)
    await waitFor(() =>
      container.textContent.includes('Denver gets 300 days of sun.'),
    )
    expect(asked).toEqual([])
    const toggle = buttonNamed(activity(container), 'Show activity')
    if (!toggle) throw new Error('no Show activity control for the run')
    await click(toggle)
    await waitFor(() =>
      container.textContent.includes(
        'This earlier turn has no request capture.',
      ),
    )
    expect(asked).toEqual([
      '/api/chat/v1/runs/captured-turn/model-requests?afterSeq=0&limit=100',
    ])
  } finally {
    globalThis.fetch = originalFetch
    queryClient.clear()
  }
})

test('a running reply shows reconnecting status while preserving its partial text', async () => {
  const messages = withStatus(
    turn([], 'running').map((item) =>
      item.role === 'assistant'
        ? {
            ...item,
            metadata: {
              ...item.metadata,
              custom: {
                ...item.metadata?.custom,
                theoremRunId: 'run-reconnecting',
                theoremReconnecting: true,
              },
            },
          }
        : item,
    ),
    { type: 'running' },
  )
  const { container } = await render(<Harness isRunning messages={messages} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )
  expect(activity(container).textContent).toContain(
    'Connection interrupted; reconnecting',
  )
})

test('settled approvals and commands fold into unified Activity with continuous terminal transcript, workbench launch, and Details metrics', async () => {
  const parts: StoredPart[] = [
    {
      partId: 'hc-res',
      type: 'host_call',
      payload: {
        partId: 'hc-res',
        name: 'resource_inspect',
        state: 'resolved',
        summary: 'Read PennyLane-Lightning overview',
        resource: {
          handle: 'gh:PennyLaneAI/PennyLane-Lightning',
          kind: 'repository',
          title: 'PennyLane-Lightning',
          url: 'https://github.com/PennyLaneAI/PennyLane-Lightning',
        },
      },
    },
    {
      partId: 'hc-cmd-1',
      type: 'host_call',
      payload: {
        partId: 'hc-cmd-1',
        name: 'terminal',
        state: 'resolved',
        workspaceId: 'ws-pl',
        terminal: {
          command: 'git status --short',
          stdout: 'M README.md\n',
          stderr: '',
          exitCode: 0,
          sessionId: 'sess-1',
        },
      },
    },
    {
      partId: 'hc-cmd-2',
      type: 'host_call',
      payload: {
        partId: 'hc-cmd-2',
        name: 'terminal',
        state: 'failed',
        workspaceId: 'ws-pl',
        terminal: {
          command: 'pytest -q',
          stdout: '',
          stderr: '1 failed\n',
          exitCode: 1,
          sessionId: 'sess-2',
        },
      },
    },
    {
      partId: 'tc-appr-call',
      type: 'tool_call',
      payload: {
        toolCallId: 'tc-appr',
        toolName: 'terminal',
        safeArguments: { command: 'ls -la' },
      },
    },
    {
      partId: 'tc-appr-decided',
      type: 'tool_approval',
      payload: {
        approvalId: 'appr-settled-1',
        toolCallId: 'tc-appr',
        toolName: 'terminal',
        summary: 'Allow ls -la?',
        risk: 'low',
        status: 'complete',
        approved: true,
        selectedOptionId: 'allow_once',
      },
    },
    {
      partId: 'tc-appr-result',
      type: 'tool_result',
      payload: {
        toolCallId: 'tc-appr',
        status: 'complete',
        safeOutput: { stdout: 'README.md\n', exitCode: 0 },
      },
    },
    {
      partId: 'comp-1',
      type: 'completion',
      payload: {
        stopReason: 'end_turn',
        executionMetrics: {
          modelRequests: 3,
          logicalActions: 4,
          underlyingOperations: 4,
          discoveryOperations: 2,
          retries: 1,
          executionMs: 9_000,
          permissionWaitMs: 14_000,
        },
      },
    },
  ]
  const messages = turn(parts)
  const { container } = await render(<Harness messages={messages} />)
  await waitFor(() =>
    container.textContent.includes('Denver gets 300 days of sun.'),
  )

  const line = activity(container)
  const reply = container.querySelector(
    '[data-slot="aui_assistant-message-content"]',
  )!

  // Settled approval and commands must NOT render standalone in the reply body.
  expect(approvalCards(reply)).toHaveLength(0)
  expect(reply.querySelector('[data-slot="command-terminal"]')).toBeNull()
  // No separate ToolTrace "Used N tools" row.
  expect(container.querySelector('[data-slot="tool-trace"]')).toBeNull()

  // Collapsed Activity displays headline, active execution time (9s, excluding 14s permission wait), toggle, and summary.
  expect(line.textContent).toContain('Inspected PennyLane-Lightning')
  expect(line.textContent).toContain('9s')
  expect(line.textContent).toContain('Show activity')

  // Expand Activity: continuous terminal transcript + structured operations + Details metrics.
  const toggle = buttonNamed(line, 'Show activity')
  if (!toggle) throw new Error('expected Show activity button')
  await click(toggle)
  const panel = await waitFor(() =>
    line.querySelector('[data-slot="activity-details"]'),
  )
  const transcript = panel.querySelector(
    '[data-slot="activity-terminal-transcript"]',
  )
  expect(transcript).not.toBeNull()
  expect(transcript?.textContent).toContain('$ git status --short')
  expect(transcript?.textContent).toContain('M README.md')
  expect(transcript?.textContent).toContain('$ pytest -q')
  expect(transcript?.textContent).toContain('Exit 1')
  expect(transcript?.textContent).toContain('$ ls -la')
  expect(buttonNamed(panel, 'Open in workbench')).toBeDefined()

  // Open Details instrumentation section.
  const detailsSummary = [...panel.querySelectorAll('summary')].find((el) =>
    el.textContent.includes('Details'),
  )
  expect(detailsSummary).toBeDefined()
  expect(panel.textContent).toContain('Logical actions')
  expect(panel.textContent).toContain('Awaiting permission')
  expect(panel.textContent).toContain('14s')
})
