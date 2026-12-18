// SOURCING: bun:test over the real invite form, inspect popover and lane list, answered by stories/fake-theorem at the fetch boundary exactly as xanadu-workspace.test does; a memory router for the lane list's link to the existing run page.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act } from 'react'
import type { ReactNode } from 'react'
import { click, cleanup, render, waitFor } from '../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import type {
  ActivityParticipantRecord,
  ExecutionLaneRecord,
} from '@/lib/theorem/xanadu'
import {
  XanaduInviteForm,
  XanaduLaneList,
  XanaduParticipantInspect,
} from './xanadu-participants'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const BOOTSTRAP: FakeRoutes = {
  'GET /api/chat/v1/bootstrap': () => ({
    contract: 'theorem.chat/1',
    tenantId: 't1',
    principalId: 'alice',
    csrfToken: 'csrf_test_token',
    sessionId: 'sess_1',
    capabilities: [],
  }),
}

type Seen = { method: string; path: string; key: string | null; body: any }
let seen: Seen[]
let restore: (() => void) | undefined
let agents: unknown[]

const record = async (request: Request): Promise<Seen> => {
  const url = new URL(request.url)
  const text = await request.text()
  const entry = {
    method: request.method,
    path: url.pathname,
    key: request.headers.get('idempotency-key'),
    body: text ? JSON.parse(text) : undefined,
  }
  seen.push(entry)
  return entry
}

const invites = () =>
  seen.filter((r) => r.path.endsWith('/participants/invite'))
const starts = () =>
  seen.filter(
    (r) => r.method === 'POST' && r.path === '/api/chat/v1/acp/sessions',
  )

function participantRecord(
  overrides: Partial<ActivityParticipantRecord> = {},
): ActivityParticipantRecord {
  return {
    schema: 'theorem.xanadu.participant/1',
    membershipId: 'mem_codex',
    tenantId: 't1',
    threadId: 'thread_a',
    participantId: 'codex-1',
    displayName: 'Codex',
    kind: 'peer_agent',
    modelFamily: 'codex',
    modelId: 'codex',
    provider: 'acp',
    audience: { kind: 'whole_activity' },
    capabilities: ['read_context'],
    accessibleThreadIds: ['thread_a'],
    budgetLimitMicros: 0,
    budgetSpentMicros: 0,
    invitedBy: 'alice',
    state: 'active',
    revision: 3,
    createdAtMs: 1,
    updatedAtMs: 2,
    ...overrides,
  }
}

function installInviteServer(
  options: {
    inviteStatus?: number
    inviteBody?: unknown
    hold?: Promise<void>
    sessionId?: string
  } = {},
) {
  restore = installFakeTheorem({
    ...BOOTSTRAP,
    'GET /api/chat/v1/acp/agents': () => ({ agents }),
    'GET /api/chat/v1/models': () => ({
      defaultRef: 'openrouter/anthropic/claude-sonnet-4.5',
      openrouter: { status: 'live' },
      models: [
        {
          ref: 'openrouter/anthropic/claude-sonnet-4.5',
          name: 'Claude Sonnet',
        },
        { ref: 'openrouter/openai/gpt-5', name: 'GPT 5' },
      ],
    }),
    'POST /api/chat/v1/acp/sessions': async (_p, request) => {
      const entry = await record(request)
      return {
        agentId: entry.body.agentId,
        sessionId: options.sessionId ?? `acp-session-${starts().length}`,
        available: true,
        projectId: entry.body.projectId,
        workspaceId: 'ws_1',
      }
    },
    'POST /api/xanadu/v1/threads/:threadId/participants/invite': async (
      params,
      request,
    ) => {
      const entry = await record(request)
      await options.hold
      if (options.inviteStatus && options.inviteStatus >= 400) {
        return Response.json(options.inviteBody ?? {}, {
          status: options.inviteStatus,
        })
      }
      const sessionId = entry.body.runtimeSessionId as string | undefined
      return Response.json(
        {
          record: participantRecord({
            threadId: params.threadId,
            participantId: entry.body.request.participantId,
            displayName: entry.body.request.displayName,
            ...(sessionId
              ? {
                  runtimeBinding: {
                    agentId: 'codex',
                    sessionId,
                    host: 'local',
                    workspaceKind: 'local',
                  },
                }
              : {}),
          }),
        },
        { status: 201 },
      )
    },
  })
}

beforeEach(() => {
  seen = []
  agents = [
    {
      agentId: 'claude',
      label: 'Claude Code',
      available: false,
      unavailableReason: 'agent_binary_unavailable',
    },
    { agentId: 'codex', label: 'Codex', available: true },
  ]
})
afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
})

function withQuery(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

async function mountRouted(node: ReactNode) {
  const root = createRootRoute({ component: () => node })
  const runPage = createRoute({
    getParentRoute: () => root,
    path: '/settings/observe/runs/$runId',
    component: () => null,
  })
  const router = createRouter({
    routeTree: root.addChildren([runPage]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

function typeInto(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto =
    input instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value)
  input.dispatchEvent(
    new Event(input instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  )
}

const form = (root: ParentNode) =>
  root.querySelector<HTMLFormElement>('[data-slot="xanadu-invite-form"]')!
const field = <T extends HTMLElement>(root: ParentNode, name: string) =>
  root.querySelector<T>(`[name="${name}"]`)!
const radio = (root: ParentNode, name: string, value: string) =>
  root.querySelector<HTMLInputElement>(
    `input[name="${name}"][value="${value}"]`,
  )!
const submitEvent = () =>
  new Event('submit', { bubbles: true, cancelable: true })
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const alertText = (root: ParentNode) =>
  root.querySelector('[role="alert"]')?.textContent ?? ''

async function mountForm(
  props: Partial<React.ComponentProps<typeof XanaduInviteForm>> = {},
) {
  const invited: ActivityParticipantRecord[] = []
  const closed: number[] = []
  const view = await render(
    withQuery(
      <XanaduInviteForm
        threadId="thread_a"
        projectId="proj_1"
        onInvited={(r) => invited.push(r)}
        onClose={() => closed.push(1)}
        {...props}
      />,
    ),
  )
  await waitFor(() => radio(view.container, 'runtime', 'codex'))
  // The host's agent list and the model catalogue are read when the form opens.
  await waitFor(() => !radio(view.container, 'runtime', 'codex').disabled)
  return { ...view, invited, closed }
}

describe('invite: a Theorem model participant', () => {
  test('posts the chosen model, whole-activity audience and read_context, with no runtime session', async () => {
    installInviteServer()
    const { container, invited } = await mountForm()

    // The default is a Theorem model, and the conversation's own model is untouched.
    expect(radio(container, 'runtime', 'theorem').checked).toBe(true)
    await waitFor(
      () => field<HTMLSelectElement>(container, 'model').options.length > 1,
    )
    await act(async () =>
      typeInto(field(container, 'model'), 'openrouter/openai/gpt-5'),
    )
    await act(async () => typeInto(field(container, 'displayName'), 'Reviewer'))
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 1)
    await settle()

    expect(starts()).toHaveLength(0)
    const [call] = invites()
    expect(call!.path).toBe(
      '/api/xanadu/v1/threads/thread_a/participants/invite',
    )
    expect(call!.body.runtimeSessionId).toBeUndefined()
    expect(call!.body.request).toMatchObject({
      threadId: 'thread_a',
      displayName: 'Reviewer',
      kind: 'peer_agent',
      provider: 'openrouter',
      modelId: 'openai/gpt-5',
      audience: { kind: 'whole_activity' },
      requestedCapabilities: ['read_context'],
      requestedThreadIds: ['thread_a'],
      budgetLimitMicros: 0,
    })
    expect(call!.body.request.participantId).toMatch(/^reviewer-[a-z0-9]+$/)
    expect(call!.key).toBeTruthy()
    // Nothing the person did here changes the conversation's own model or runtime.
    expect(seen.some((r) => r.path.includes('/chat/v1/threads'))).toBe(false)
    expect(invited).toHaveLength(1)
  })

  test('invite_peer is requested only when the person opts in', async () => {
    installInviteServer()
    const { container } = await mountForm()
    await waitFor(
      () => field<HTMLSelectElement>(container, 'model').options.length > 1,
    )
    const optIn = field<HTMLInputElement>(container, 'invite_peer')
    expect(optIn.checked).toBe(false)
    await click(optIn)
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 1)
    expect(invites()[0]!.body.request.requestedCapabilities).toEqual([
      'read_context',
      'invite_peer',
    ])
  })
})

describe('invite: a Codex runtime peer', () => {
  test('starts a session in the chosen folder, then invites with that exact session id', async () => {
    installInviteServer({ sessionId: 'acpsession:alice-7' })
    const { container, invited } = await mountForm()

    await click(radio(container, 'runtime', 'codex'))
    await waitFor(() => field(container, 'folder'))
    await act(async () =>
      typeInto(field(container, 'folder'), '/Users/me/Code/repo'),
    )
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 1)
    await settle()

    expect(starts()).toHaveLength(1)
    expect(starts()[0]!.body).toMatchObject({
      agentId: 'codex',
      projectId: 'proj_1',
      role: 'participant',
      cwd: '/Users/me/Code/repo',
    })
    const [call] = invites()
    expect(call!.body.runtimeSessionId).toBe('acpsession:alice-7')
    expect(call!.body.request.kind).toBe('peer_agent')
    expect(call!.body.request.displayName).toBe('Codex')
    // The order matters: the session exists before the invite names it.
    expect(seen.indexOf(starts()[0]!)).toBeLessThan(seen.indexOf(call!))
    expect(invited[0]?.runtimeBinding?.sessionId).toBe('acpsession:alice-7')
  })

  test('an agent this host cannot run cannot be picked, and says why', async () => {
    installInviteServer()
    const { container } = await mountForm()
    const claude = radio(container, 'runtime', 'claude')
    expect(claude.disabled).toBe(true)
    expect(container.textContent).toContain("It isn't installed on this host")
    expect(starts()).toHaveLength(0)
  })

  test('the margin audience carries the placement', async () => {
    installInviteServer()
    const { container } = await mountForm({
      marginPlacement: { placementId: 'place_9', label: 'Alpha claim' },
    })
    expect(radio(container, 'audience', 'margin_only').checked).toBe(true)
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 1)
    expect(invites()[0]!.body.request.audience).toEqual({
      kind: 'margin_only',
      placementId: 'place_9',
    })
  })

  test('without a margin there is no margin audience to choose', async () => {
    installInviteServer()
    const { container } = await mountForm()
    expect(radio(container, 'audience', 'margin_only')).toBeNull()
    expect(radio(container, 'audience', 'whole_activity').checked).toBe(true)
  })
})

describe('invite: refusals and double submission', () => {
  const refusals: Array<[number, string, RegExp]> = [
    [
      404,
      'xanadu_runtime_session_not_found',
      /no longer available|not available any more/i,
    ],
    [409, 'xanadu_runtime_session_closed', /was closed/i],
    [422, 'xanadu_runtime_kind_invalid', /only join as a peer agent/i],
  ]
  for (const [status, code, message] of refusals) {
    test(`${status} ${code} is a plain message and the form stays open`, async () => {
      installInviteServer({
        inviteStatus: status,
        inviteBody: { code, title: 'raw server title' },
      })
      const { container, invited, closed } = await mountForm()
      await click(radio(container, 'runtime', 'codex'))
      await act(async () => form(container).dispatchEvent(submitEvent()))
      await waitFor(() => alertText(container))
      expect(alertText(container)).toMatch(message)
      expect(alertText(container)).not.toContain(code)
      expect(alertText(container)).not.toContain('raw server title')
      expect(invited).toHaveLength(0)
      expect(closed).toHaveLength(0)
      // The person can try again: the control is live again.
      expect(
        container.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-invite-submit"]',
        )!.disabled,
      ).toBe(false)
    })
  }

  test('a refused session start never reaches the invite', async () => {
    installInviteServer()
    restore?.()
    restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/chat/v1/acp/agents': () => ({ agents }),
      'GET /api/chat/v1/models': () => ({
        models: [],
        openrouter: { status: 'live' },
      }),
      'POST /api/chat/v1/acp/sessions': () =>
        Response.json(
          { title: 'Folder is outside the allowed roots' },
          { status: 403 },
        ),
      'POST /api/xanadu/v1/threads/:threadId/participants/invite': async (
        _p,
        r,
      ) => {
        await record(r)
        return {}
      },
    })
    const { container } = await mountForm()
    await click(radio(container, 'runtime', 'codex'))
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => alertText(container))
    expect(alertText(container)).toContain(
      'Folder is outside the allowed roots',
    )
    expect(invites()).toHaveLength(0)
  })

  test('a double submit makes one session and one invite, with one key each', async () => {
    let release!: () => void
    installInviteServer({
      hold: new Promise<void>((resolve) => (release = resolve)),
    })
    const { container, invited } = await mountForm()
    await click(radio(container, 'runtime', 'codex'))
    const submit = container.querySelector<HTMLButtonElement>(
      '[data-slot="xanadu-invite-submit"]',
    )!

    // Two clicks and two submits in the same tick, as a fast double click delivers them.
    await act(async () => {
      form(container).dispatchEvent(submitEvent())
      form(container).dispatchEvent(submitEvent())
    })
    await waitFor(() => invites().length >= 1)
    await settle()
    expect(submit.disabled).toBe(true)
    await click(submit)
    await settle()
    release()
    await waitFor(() => invited.length >= 1)
    await settle()

    expect(starts()).toHaveLength(1)
    expect(invites()).toHaveLength(1)
    expect(invited).toHaveLength(1)
  })

  test('a retry after a refusal of the same submission reuses the same keys and session', async () => {
    let attempt = 0
    restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/chat/v1/acp/agents': () => ({ agents }),
      'GET /api/chat/v1/models': () => ({
        models: [],
        openrouter: { status: 'live' },
      }),
      'POST /api/chat/v1/acp/sessions': async (_p, request) => {
        const entry = await record(request)
        return {
          agentId: entry.body.agentId,
          sessionId: 'acp-1',
          available: true,
          projectId: 'proj_1',
          workspaceId: 'ws',
        }
      },
      'POST /api/xanadu/v1/threads/:threadId/participants/invite': async (
        _p,
        request,
      ) => {
        await record(request)
        attempt += 1
        if (attempt === 1)
          return Response.json({ code: 'unrelated_failure' }, { status: 503 })
        return Response.json({ record: participantRecord() }, { status: 201 })
      },
    })
    const { container, invited } = await mountForm()
    await click(radio(container, 'runtime', 'codex'))
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => alertText(container))
    await act(async () => form(container).dispatchEvent(submitEvent()))
    await waitFor(() => invited.length === 1)

    expect(invites()).toHaveLength(2)
    expect(invites()[1]!.key).toBe(invites()[0]!.key)
    expect(starts()).toHaveLength(1)
  })

  test('changing marginPlacement mints a fresh idempotency key even when all other fields stay identical', async () => {
    installInviteServer({
      inviteStatus: 503,
      inviteBody: { code: 'temporary_unavailable' },
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
    const view = await render(
      <QueryClientProvider client={client}>
        <XanaduInviteForm
          threadId="thread_a"
          projectId="proj_1"
          marginPlacement={{ placementId: 'place_1', label: 'Note 1' }}
          onInvited={() => {}}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    )
    await waitFor(
      () => field<HTMLSelectElement>(view.container, 'model').options.length > 1,
    )
    await act(async () => form(view.container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 1)
    await waitFor(() => alertText(view.container))

    await view.rerender(
      <QueryClientProvider client={client}>
        <XanaduInviteForm
          threadId="thread_a"
          projectId="proj_1"
          marginPlacement={{ placementId: 'place_2', label: 'Note 2' }}
          onInvited={() => {}}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    )
    await act(async () => form(view.container).dispatchEvent(submitEvent()))
    await waitFor(() => invites().length === 2)

    expect(invites()[0]!.body.request.audience).toEqual({
      kind: 'margin_only',
      placementId: 'place_1',
    })
    expect(invites()[1]!.body.request.audience).toEqual({
      kind: 'margin_only',
      placementId: 'place_2',
    })
    expect(invites()[1]!.key).not.toBe(invites()[0]!.key)
  })
})

describe('inspect a participant', () => {
  const open = async (
    participant: ActivityParticipantRecord,
    lanes: ExecutionLaneRecord[] = [],
  ) => {
    const calls: string[] = []
    const view = await render(
      <XanaduParticipantInspect
        record={participant}
        lanes={lanes}
        onMute={(id) => calls.push(`mute:${id}`)}
        onUnmute={(id) => calls.push(`unmute:${id}`)}
        onLeave={(id) => calls.push(`leave:${id}`)}
        onCancelLane={(id) => calls.push(`cancel:${id}`)}
      />,
    )
    await click(
      view.container.querySelector('[data-slot="xanadu-inspect-trigger"]')!,
    )
    const panel = await waitFor(() =>
      document.querySelector<HTMLElement>(
        '[data-slot="xanadu-participant-inspect"]',
      ),
    )
    return { ...view, panel, calls }
  }

  test('a runtime-bound peer shows its agent, session, folder, audience, capabilities, budget and cursors', async () => {
    const { panel } = await open(
      participantRecord({
        runtimeBinding: {
          agentId: 'codex',
          sessionId: 'acpsession:alice-7',
          host: 'local',
          workspaceKind: 'local',
          workspace: '/Users/me/Code/repo',
          agentVersion: '0.4.1',
        },
        capabilities: ['read_context', 'invite_peer'],
        audience: { kind: 'margin_only', placementId: 'place_9' },
        budgetLimitMicros: 2_500_000,
        budgetSpentMicros: 500_000,
        deliveryCursor: 14,
        ackSeq: 12,
      }),
    )
    const text = panel.textContent
    expect(text).toContain('Peer agent')
    expect(text).toContain('codex')
    expect(text).toContain('acpsession:alice-7')
    expect(text).toContain('/Users/me/Code/repo')
    expect(text).toContain('0.4.1')
    expect(text).toContain('One margin note')
    expect(text).toContain('Read conversation context')
    expect(text).toContain('Invite other participants')
    expect(text).toContain('$0.50 of $2.50 spent')
    expect(text).toContain('Active')
    expect(
      panel.querySelector('[data-field="delivery-cursor"]')!.textContent,
    ).toContain('14')
    expect(
      panel.querySelector('[data-field="ack-seq"]')!.textContent,
    ).toContain('12')
  })

  test('a model participant shows its model, not a session, and no folder', async () => {
    const { panel } = await open(
      participantRecord({
        participantId: 'reviewer',
        displayName: 'Reviewer',
        provider: 'openrouter',
        modelId: 'openai/gpt-5',
        modelFamily: 'gpt',
      }),
    )
    expect(panel.textContent).toContain('openrouter/openai/gpt-5')
    expect(panel.textContent).toContain('Whole conversation')
    expect(panel.querySelector('[data-field="session"]')).toBeNull()
    expect(panel.textContent).toContain('No spend allowed')
  })

  test("its lanes' state is listed, and a running lane can be stopped from here", async () => {
    const lanes: ExecutionLaneRecord[] = [
      {
        laneId: 'lane_1',
        threadId: 'thread_a',
        participantId: 'codex-1',
        runId: 'run_1',
        modelId: 'codex',
        provider: 'acp',
        state: 'running',
        cursor: 3,
        revision: 1,
      },
      {
        laneId: 'lane_0',
        threadId: 'thread_a',
        participantId: 'codex-1',
        runId: 'run_0',
        modelId: 'codex',
        provider: 'acp',
        state: 'settled',
        cursor: 9,
        revision: 4,
      },
      {
        laneId: 'lane_x',
        threadId: 'thread_a',
        participantId: 'someone-else',
        runId: 'run_x',
        modelId: 'm',
        provider: 'p',
        state: 'running',
        cursor: 0,
        revision: 1,
      },
    ]
    const { panel, calls } = await open(participantRecord(), lanes)
    const rows = [
      ...panel.querySelectorAll('[data-slot="xanadu-inspect-lane"]'),
    ]
    expect(
      rows.map((r) => [
        r.getAttribute('data-lane-id'),
        r.getAttribute('data-lane-state'),
      ]),
    ).toEqual([
      ['lane_1', 'running'],
      ['lane_0', 'settled'],
    ])
    await click(panel.querySelector('[aria-label="Stop Codex"]')!)
    expect(calls).toEqual(['cancel:lane_1'])
  })

  test('mute and remove stay reachable here', async () => {
    const { panel, calls } = await open(participantRecord())
    await click(panel.querySelector('[data-action="mute"]')!)
    await click(panel.querySelector('[data-action="leave"]')!)
    expect(calls).toEqual(['mute:mem_codex', 'leave:mem_codex'])
  })

  test('an active participant offers mute, not unmute', async () => {
    const { panel } = await open(participantRecord())
    expect(panel.querySelector('[data-action="unmute"]')).toBeNull()
  })

  test('a muted participant can be unmuted or removed here', async () => {
    const { panel, calls } = await open(participantRecord({ state: 'muted' }))
    expect(panel.querySelector('[data-action="mute"]')).toBeNull()
    await click(panel.querySelector('[aria-label="Unmute Codex"]')!)
    await click(panel.querySelector('[data-action="leave"]')!)
    expect(calls).toEqual(['unmute:mem_codex', 'leave:mem_codex'])
  })

  test('a participant who has left offers neither', async () => {
    const { panel } = await open(participantRecord({ state: 'left' }))
    expect(panel.querySelector('[data-action="mute"]')).toBeNull()
    expect(panel.querySelector('[data-action="leave"]')).toBeNull()
    expect(panel.textContent).toContain('Left')
  })

  test('the trigger names its participant', async () => {
    const view = await render(
      <XanaduParticipantInspect record={participantRecord()} lanes={[]} />,
    )
    const trigger = view.container.querySelector(
      '[data-slot="xanadu-inspect-trigger"]',
    )!
    expect(trigger.getAttribute('aria-label')).toBe('Inspect Codex')
    expect(trigger.tagName).toBe('BUTTON')
  })
})

describe('the lane list', () => {
  const lanes: ExecutionLaneRecord[] = [
    {
      laneId: 'lane_1',
      threadId: 'thread_a',
      participantId: 'codex-1',
      runId: 'run_alpha_1',
      modelId: 'codex',
      provider: 'acp',
      state: 'running',
      cursor: 3,
      revision: 1,
    },
    {
      laneId: 'lane_2',
      threadId: 'thread_a',
      participantId: 'reviewer',
      runId: 'run_beta_2',
      modelId: 'gpt-5',
      provider: 'openrouter',
      state: 'failed',
      cursor: 1,
      revision: 2,
    },
  ]
  const people = [
    participantRecord(),
    participantRecord({
      membershipId: 'mem_r',
      participantId: 'reviewer',
      displayName: 'Reviewer',
    }),
  ]

  test('lists each lane with its participant, state and a link to its own run', async () => {
    const calls: string[] = []
    const { container } = await mountRouted(
      <XanaduLaneList
        lanes={lanes}
        participants={people}
        onCancelLane={(id) => calls.push(id)}
      />,
    )
    const rows = [
      ...container.querySelectorAll('[data-slot="xanadu-lane-row"]'),
    ]
    expect(rows.map((r) => r.getAttribute('data-lane-id'))).toEqual([
      'lane_1',
      'lane_2',
    ])
    expect(rows[0]!.textContent).toContain('Codex')
    expect(rows[0]!.textContent).toContain('Running')
    expect(rows[1]!.textContent).toContain('Reviewer')
    expect(rows[1]!.textContent).toContain('Failed')
    const link = rows[0]!.querySelector<HTMLAnchorElement>('a')!
    expect(link.getAttribute('href')).toContain(
      '/settings/observe/runs/run_alpha_1',
    )
    expect(link.title).toBe('run_alpha_1')
  })

  test("each lane row links to its own run's page, with the run id encoded as one path segment", async () => {
    const odd = { ...lanes[1]!, laneId: 'lane_3', runId: 'run/odd id#3' }
    const { container } = await mountRouted(
      <XanaduLaneList lanes={[...lanes, odd]} participants={people} />,
    )
    const hrefs = [
      ...container.querySelectorAll('[data-slot="xanadu-lane-row"]'),
    ].map((row) => [
      row.getAttribute('data-lane-id'),
      row.querySelector('a')!.getAttribute('href'),
    ])
    expect(hrefs).toEqual([
      ['lane_1', '/settings/observe/runs/run_alpha_1'],
      ['lane_2', '/settings/observe/runs/run_beta_2'],
      ['lane_3', `/settings/observe/runs/${encodeURIComponent('run/odd id#3')}`],
    ])
  })

  test('only a running lane can be stopped, and stopping calls the cancel path with that lane', async () => {
    const calls: string[] = []
    const { container } = await mountRouted(
      <XanaduLaneList
        lanes={lanes}
        participants={people}
        onCancelLane={(id) => calls.push(id)}
      />,
    )
    const stops = container.querySelectorAll('[data-slot="xanadu-cancel-lane"]')
    expect(stops).toHaveLength(1)
    expect(stops[0]!.getAttribute('aria-label')).toBe('Stop Codex')
    await click(stops[0]!)
    expect(calls).toEqual(['lane_1'])
  })

  const asking = {
    approvalId: 'appr_1',
    toolCallId: 'call_1',
    toolName: 'activity_post',
    summary: 'Choose an option for activity_post',
    risk: 'external_agent_declared',
    status: 'requires_action',
    approved: undefined,
    reason: undefined,
    options: [
      { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
    ],
  }

  test('a running lane shows the approval its run awaits, and each answer reaches that lane with that approval', async () => {
    const decided: [string, string, boolean][] = []
    const { container } = await mountRouted(
      <XanaduLaneList
        lanes={lanes}
        participants={people}
        approvals={{ run_alpha_1: [asking], run_beta_2: [asking] }}
        onDecideApproval={(lane, approval, allow) =>
          decided.push([lane.laneId, approval.approvalId, allow])
        }
      />,
    )
    const rows = [
      ...container.querySelectorAll('[data-slot="xanadu-lane-row"]'),
    ]
    // Only the running lane can still answer; the failed lane's is not offered.
    expect(
      rows[0]!.querySelectorAll('[data-slot="xanadu-lane-approval"]'),
    ).toHaveLength(1)
    expect(
      rows[1]!.querySelector('[data-slot="xanadu-lane-approval"]'),
    ).toBeNull()
    const ask = rows[0]!.querySelector('[data-slot="xanadu-lane-approval"]')!
    expect(ask.textContent).toContain('activity_post')
    const allow = ask.querySelector<HTMLButtonElement>(
      'button[data-decision="allow"]',
    )!
    const deny = ask.querySelector<HTMLButtonElement>(
      'button[data-decision="deny"]',
    )!
    expect(allow.getAttribute('aria-label')).toBe(
      'Allow activity_post once for Codex',
    )
    expect(deny.getAttribute('aria-label')).toBe('Deny activity_post for Codex')
    await click(allow)
    await click(deny)
    expect(decided).toEqual([
      ['lane_1', 'appr_1', true],
      ['lane_1', 'appr_1', false],
    ])
  })

  test('a lane with no awaited approval shows none', async () => {
    const { container } = await mountRouted(
      <XanaduLaneList
        lanes={lanes}
        participants={people}
        approvals={{}}
        onDecideApproval={() => {}}
      />,
    )
    expect(
      container.querySelector('[data-slot="xanadu-lane-approval"]'),
    ).toBeNull()
    expect(
      container.querySelectorAll('[data-slot="xanadu-lane-row"]'),
    ).toHaveLength(2)
  })

  test('renders nothing when the conversation has no lanes', async () => {
    const { container } = await mountRouted(
      <XanaduLaneList lanes={[]} participants={people} />,
    )
    expect(container.querySelector('[data-slot="xanadu-lane-list"]')).toBeNull()
  })
})
