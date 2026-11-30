// SOURCING: bun:test over ./agent-row rendered into happy-dom (test/workspace's render, which supplies the QueryClient) against a fake WorkSource that records each assignment and serves an agent catalog whose entries list their operations (@theoremharness/sdk WorkAgent), with the run owner's snapshot and cancel routes answered by a stubbed fetch through the real SDK client
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { TheoremError } from '@theoremharness/sdk'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { AgentRow, agentChoiceLabel } from './agent-row'
import type {
  AgentAssignmentResult,
  AssignAgentInput,
  TimelineEvent,
  WorkAgent,
  WorkItem,
} from './contract'
import { fakeSource, item } from './fixtures'
import { WorkSourceProvider } from './source'
import type { WorkSource } from './source'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let runStatus = { status: 'running', terminal: false }
let chat: string[] = []
let fetchSpy: ReturnType<typeof spyOn>
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    chat.push(`${request.method} ${path}`)
    if (path.endsWith('/cancel')) {
      runStatus = { status: 'cancelled', terminal: true }
      return Response.json({ runId: 'run-1', seq: 2 })
    }
    return Response.json({
      schema: 'theorem.run-snapshot/1',
      runId: 'run-1',
      threadId: 'thread-1',
      actor: null,
      events: [],
      nextAfterSeq: 0,
      hasMore: false,
      undeliveredMessages: [],
      ...runStatus,
    })
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(() => {
  runStatus = { status: 'running', terminal: false }
  chat = []
})
afterEach(cleanup)

const EVERY: WorkAgent['operations'] = [
  'assign',
  'observe',
  'cancel',
  'outputs',
]
const CATALOG: WorkAgent[] = [
  { id: 'theorem', label: 'Theorem', available: true, operations: EVERY },
  {
    id: 'codex',
    label: 'Codex',
    available: false,
    unavailableReason: 'not installed',
    operations: [],
  },
]

function source(
  answer: (input: AssignAgentInput) => Promise<AgentAssignmentResult>,
  agents: WorkAgent[] = CATALOG,
  timeline: TimelineEvent[] = [],
) {
  const asked: AssignAgentInput[] = []
  const fake: WorkSource = fakeSource({
    listAgents: async () => agents,
    getItem: async (itemId) => ({ item: item(itemId), timeline }),
    assignAgent: async (_itemId, input) => {
      asked.push(input)
      return answer(input)
    },
  })
  return { fake, asked }
}

const started = (base: WorkItem): AgentAssignmentResult => ({
  assignment: {
    assignmentId: 'as-1',
    itemId: base.id,
    agentId: 'theorem',
    assignedBy: { id: 'local:me', name: 'Me' },
    assignedAt: '2026-11-27T00:00:00Z',
    runId: 'run-1',
    threadId: 'thread-1',
  },
  item: { ...base, runId: 'run-1', threadId: 'thread-1' },
})

/** The row at `/`, inside a router so its conversation link resolves. */
function mount(fake: WorkSource, base: WorkItem) {
  const root = createRootRoute({ component: Outlet })
  const here = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <WorkSourceProvider source={fake}>
        <AgentRow item={base} />
      </WorkSourceProvider>
    ),
  })
  const thread = createRoute({
    getParentRoute: () => root,
    path: 'c/$threadId',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([here, thread]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === name)

async function chooseAgent(label: string) {
  await waitFor(
    () =>
      !button('Assign agent')?.disabled && !button('Assign again')?.disabled,
  )
  await act(async () =>
    (button('Assign agent') ?? button('Assign again'))!.click(),
  )
  await waitFor(() =>
    [...document.querySelectorAll('[role=option]')].some(
      (o) => o.textContent === label,
    ),
  )
  const option = [
    ...document.querySelectorAll<HTMLElement>('[role=option]'),
  ].find((o) => o.textContent === label)!
  await act(async () => option.click())
}

test('rendering an item starts nothing; choosing an agent assigns it once, and only an available one is offered', async () => {
  const base = item('1')
  const { fake, asked } = source(async () => started(base))
  await mount(fake, base)
  await waitFor(() => button('Assign agent') !== undefined)
  expect(asked).toEqual([])
  await chooseAgent('Theorem')
  await waitFor(() => asked.length === 1)
  expect(asked).toEqual([{ agentId: 'theorem' }])
  expect(
    [...document.querySelectorAll('[role=option]')].some(
      (o) => o.textContent === 'Codex',
    ),
  ).toBe(false)
})

test('an agent still working is stopped only when the person says so', async () => {
  const base = item('2', { runId: 'run-1', threadId: 'thread-1' })
  const { fake, asked } = source(async (input) => {
    if (input.replaceRunning) return started(base)
    throw new TheoremError({
      message: 'running',
      statusCode: 409,
      body: { code: 'work_agent_running', runId: 'run-1' },
    })
  })
  await mount(fake, base)
  await waitFor(() => document.body.textContent.includes('Working'))
  await chooseAgent('Theorem')
  await waitFor(() =>
    document.body.textContent.includes('An agent is still working on this.'),
  )
  // The refusal stopped nothing.
  expect(chat.some((c) => c.endsWith('/cancel'))).toBe(false)
  await act(async () => button('Stop it and assign')!.click())
  await waitFor(() => asked.length === 2)
  expect(asked[1]).toEqual({ agentId: 'theorem', replaceRunning: true })
})

test('Stop cancels the run; leaving the item does not', async () => {
  const base = item('3', { runId: 'run-1', threadId: 'thread-1' })
  const { fake } = source(async () => started(base))
  const view = await mount(fake, base)
  await waitFor(() => button('Stop') !== undefined)
  act(() => view.root.unmount())
  expect(chat.some((c) => c.endsWith('/cancel'))).toBe(false)

  await mount(fake, base)
  await waitFor(() => button('Stop') !== undefined)
  await act(async () => button('Stop')!.click())
  await waitFor(() => document.body.textContent.includes('Stopped'))
  expect(chat.filter((c) => c.endsWith('/cancel'))).toEqual([
    'POST /api/chat/v1/runs/run-1/cancel',
  ])
})

/** The history entry an assignment leaves, naming the agent that started `runId`. */
const assigned = (
  itemId: string,
  agentId: string,
  runId: string,
): TimelineEvent => ({
  id: `ev-${runId}`,
  itemId,
  type: 'agent_assigned',
  createdAt: '2026-11-27T00:00:00Z',
  data: { assignmentId: 'as-1', agentId, runId, threadId: 'thread-1' },
})

describe('each action is offered only where the agent lists its operation', () => {
  test('an available agent that does not list assign is not offered, and an empty catalog says nobody can be', async () => {
    const base = item('4')
    const agents: WorkAgent[] = [
      { id: 'theorem', label: 'Theorem', available: true, operations: EVERY },
      {
        id: 'watcher',
        label: 'Watcher',
        available: true,
        operations: ['observe'],
      },
    ]
    const { fake } = source(async () => started(base), agents)
    await mount(fake, base)
    await waitFor(() => !button('Assign agent')?.disabled)
    await act(async () => button('Assign agent')!.click())
    await waitFor(() => document.querySelectorAll('[role=option]').length > 0)
    expect(
      [...document.querySelectorAll('[role=option]')].map((o) => o.textContent),
    ).toEqual(['Theorem'])
    cleanup()

    const none = source(
      async () => started(base),
      [{ id: 'acp:writer', label: 'Writer', available: false, operations: [] }],
    )
    await mount(none.fake, base)
    await waitFor(
      () => button('Assign agent')?.title === 'No agent here can be assigned.',
    )
    expect(button('Assign agent')!.disabled).toBe(true)
  })

  test("an assignment's run whose agent lists neither observe nor cancel is not read and offers no Stop", async () => {
    const base = item('5', { runId: 'run-1', threadId: 'thread-1' })
    const agents: WorkAgent[] = [
      {
        id: 'theorem',
        label: 'Theorem',
        available: true,
        operations: ['assign'],
      },
    ]
    const { fake } = source(async () => started(base), agents, [
      assigned(base.id, 'theorem', 'run-1'),
    ])
    await mount(fake, base)
    await waitFor(() => document.body.textContent.includes('State not shown'))
    expect(button('Stop')).toBeUndefined()
    expect(button('Assign again')).toBeDefined()
    // The run owner was never asked about the run.
    expect(chat).toEqual([])
  })

  test("an assignment's run whose agent lists cancel but not observe keeps Stop, since nothing says it ended", async () => {
    const base = item('6', { runId: 'run-1', threadId: 'thread-1' })
    const agents: WorkAgent[] = [
      {
        id: 'theorem',
        label: 'Theorem',
        available: true,
        operations: ['assign', 'cancel'],
      },
    ]
    const { fake } = source(async () => started(base), agents, [
      assigned(base.id, 'theorem', 'run-1'),
    ])
    await mount(fake, base)
    await waitFor(() => button('Stop') !== undefined)
    expect(document.body.textContent).toContain('State not shown')
    expect(chat).toEqual([])
  })

  test("an assignment's run whose agent lists both shows its state and Stop", async () => {
    const base = item('7', { runId: 'run-1', threadId: 'thread-1' })
    const { fake } = source(async () => started(base), CATALOG, [
      assigned(base.id, 'theorem', 'run-1'),
    ])
    await mount(fake, base)
    await waitFor(() => button('Stop') !== undefined)
    expect(document.body.textContent).toContain('Working')
    expect(chat).toEqual(['GET /api/chat/v1/runs/run-1'])
  })
})

describe('the agent picker', () => {
  test('an agent offers its configured name and revision, so revisions stay apart', () => {
    expect(
      agentChoiceLabel({
        id: 'acp:writer',
        label: 'Writer (ACP)',
        available: true,
        operations: EVERY,
        identity: {
          agentId: 'agent:writer',
          configurationId: 'config:writer',
          revision: 'rev-3',
          name: 'Writer',
        },
      }),
    ).toBe('Writer (revision rev-3)')
    expect(
      agentChoiceLabel({
        id: 'theorem',
        label: 'Theorem',
        available: true,
        operations: EVERY,
      }),
    ).toBe('Theorem')
  })
})
