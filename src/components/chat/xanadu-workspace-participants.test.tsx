// SOURCING: bun:test over the mounted XanaduThreadWorkspaceView, answered by stories/fake-theorem at the fetch boundary as xanadu-workspace.test does; a memory router because a lane's run is a link to the app's run page.
import {
  afterAll,
  afterEach,
  beforeAll,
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
import type { ResponseBlock } from './response-blocks'
import { XanaduContributionPart } from './theorem-parts'
import { XanaduThreadWorkspaceView } from './xanadu-workspace'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const BLOCK: ResponseBlock = {
  blockId: 'blk_alpha',
  revisionId: 'rev_alpha',
  contentDigest: 'sha256:alpha',
  kind: 'paragraph',
  markdown: 'Alpha claim settled.',
  messageId: 'msg_1',
  partId: 'part_1',
  position: 0,
}

const CODEX = {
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
  runtimeBinding: {
    agentId: 'codex',
    sessionId: 'acpsession:alice-7',
    host: 'local',
    workspaceKind: 'local',
    workspace: '/Users/me/Code/repo',
  },
  deliveryCursor: 14,
  ackSeq: 12,
  state: 'active',
  revision: 3,
  createdAtMs: 1,
  updatedAtMs: 2,
}

const LANE = {
  laneId: 'lane_1',
  threadId: 'thread_a',
  participantId: 'codex-1',
  runId: 'run_codex_0001',
  modelId: 'codex',
  provider: 'acp',
  state: 'running',
  cursor: 3,
  revision: 1,
}

const PLACEMENT = {
  schema: 'theorem.chat/1',
  placementId: 'place_1',
  tenantId: 't1',
  threadId: 'thread_a',
  surface: { kind: 'margin' },
  blockId: BLOCK.blockId,
  revisionId: BLOCK.revisionId,
  sourceThreadId: 'thread_a',
  sourceMessageId: BLOCK.messageId,
  ordinal: 0,
  state: { status: 'active' },
  revision: 1,
  createdAtMs: 1,
  updatedAtMs: 1,
}

type Seen = { method: string; path: string; body: any }
let seen: Seen[] = []
let restore: (() => void) | undefined

const note = async (request: Request) => {
  const text = await request.text()
  seen.push({
    method: request.method,
    path: new URL(request.url).pathname,
    body: text ? JSON.parse(text) : undefined,
  })
}

function routes(
  extra: FakeRoutes = {},
  roster: unknown[] = [CODEX],
  lanes: unknown[] = [LANE],
): FakeRoutes {
  return {
    'GET /api/chat/v1/bootstrap': () => ({
      contract: 'theorem.chat/1',
      tenantId: 't1',
      principalId: 'alice',
      csrfToken: 'csrf_test_token',
      sessionId: 'sess_1',
      capabilities: [],
    }),
    'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
      placements: [PLACEMENT],
    }),
    'GET /api/xanadu/v1/blocks/:blockId/traces': () => ({ traces: [] }),
    'POST /api/xanadu/v1/lineage/traverse': () => ({
      seed: { resource: { kind: 'conversation', threadId: 'thread_a' } },
      steps: [],
      edges: [],
      truncated: false,
      snapshotMarker: '0',
      nodesVisited: 0,
      edgesVisited: 0,
    }),
    'GET /api/xanadu/v1/threads/:threadId/roster': () => ({
      threadId: 'thread_a',
      participants: roster,
      activeFamilyCounts: {},
    }),
    'GET /api/xanadu/v1/threads/:threadId/lanes': () => ({ lanes }),
    'GET /api/xanadu/v1/threads/:threadId/events': () => ({
      threadId: 'thread_a',
      events: [],
      latestSeq: 0,
    }),
    'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({ terminals: [] }),
    'GET /api/chat/v1/acp/agents': () => ({
      agents: [{ agentId: 'codex', label: 'Codex', available: true }],
    }),
    'GET /api/chat/v1/models': () => ({
      defaultRef: 'openrouter/anthropic/claude-sonnet-4.5',
      openrouter: { status: 'live' },
      models: [
        {
          ref: 'openrouter/anthropic/claude-sonnet-4.5',
          name: 'Claude Sonnet',
        },
      ],
    }),
    ...extra,
  }
}

afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
  seen = []
})

async function mountWorkspace(children: ReactNode = null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const workspace = (
    <QueryClientProvider client={client}>
      <XanaduThreadWorkspaceView
        threadId="thread_a"
        projectId="proj_1"
        currentPrincipal="alice"
        settledBlocks={[BLOCK]}
      >
        {children}
      </XanaduThreadWorkspaceView>
    </QueryClientProvider>
  )
  const root = createRootRoute({ component: () => workspace })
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
  return { ...(await render(<RouterProvider router={router} />)), client }
}

const posts = (suffix: string) =>
  seen.filter((r) => r.method === 'POST' && r.path.endsWith(suffix))

describe('XanaduThreadWorkspaceView participants, invite and lanes', () => {
  test('a runtime-bound peer is inspectable: session, folder, cursor and ack come from the roster', async () => {
    restore = installFakeTheorem(routes())
    const { container } = await mountWorkspace()
    const trigger = await waitFor(() =>
      container.querySelector('[aria-label="Inspect Codex"]'),
    )
    await click(trigger)
    const panel = await waitFor(() =>
      document.querySelector('[data-slot="xanadu-participant-inspect"]'),
    )
    expect(panel.textContent).toContain('acpsession:alice-7')
    expect(panel.textContent).toContain('/Users/me/Code/repo')
    expect(
      panel.querySelector('[data-field="delivery-cursor"]')!.textContent,
    ).toContain('14')
    expect(
      panel.querySelector('[data-field="ack-seq"]')!.textContent,
    ).toContain('12')
    // The chip still addresses the participant; inspecting is its own control.
    const chip = container.querySelector(
      '[data-participant-id="codex-1"] button[aria-pressed]',
    )!
    expect(chip.getAttribute('aria-pressed')).toBe('false')
  })

  test('the lane list shows the running lane with a link to its run, and Stop cancels that lane', async () => {
    restore = installFakeTheorem(
      routes({
        'POST /api/xanadu/v1/lanes/:laneId/cancel': async (_p, request) => {
          await note(request)
          return { record: { laneId: 'lane_1', state: 'cancelled' } }
        },
      }),
    )
    const { container } = await mountWorkspace()
    const row = await waitFor(() =>
      container.querySelector('[data-slot="xanadu-lane-row"]'),
    )
    expect(row.getAttribute('data-lane-state')).toBe('running')
    expect(row.querySelector('a')!.getAttribute('href')).toContain(
      '/settings/observe/runs/run_codex_0001',
    )
    await click(row.querySelector('[data-slot="xanadu-cancel-lane"]')!)
    await waitFor(() => posts('/lanes/lane_1/cancel').length === 1)
  })

  test("a lane run's awaited approval is answered from the lane list, on that run, with the option it offered", async () => {
    let answered = false
    restore = installFakeTheorem(
      routes({
        'GET /api/chat/v1/runs/:runId': (params) => {
          expect(params.runId).toBe('run_codex_0001')
          return {
            schema: 'theorem.chat/1',
            runId: 'run_codex_0001',
            threadId: 'thread_a',
            status: 'running',
            terminal: false,
            actor: null,
            undeliveredMessages: [],
            nextAfterSeq: 1,
            hasMore: false,
            events: [
              {
                schema: 'theorem.chat/1',
                runId: 'run_codex_0001',
                seq: 1,
                kind: 'CHAT.MESSAGE.PART',
                sourceEventType: 'CHAT.MESSAGE.PART',
                stateHashAfter: 'h',
                idempotencyKey: 'k1',
                payload: {
                  part: {
                    type: 'tool_approval',
                    approvalId: 'appr_1',
                    toolCallId: 'call_1',
                    toolName: 'activity_post',
                    summary: 'Choose an option for activity_post',
                    risk: 'external_agent_declared',
                    status: answered ? 'complete' : 'requires_action',
                    ...(answered ? { approved: true } : {}),
                    options: [
                      {
                        optionId: 'opt-allow',
                        kind: 'allow_once',
                        name: 'Allow',
                      },
                      {
                        optionId: 'opt-deny',
                        kind: 'reject_once',
                        name: 'Reject',
                      },
                    ],
                  },
                },
              },
            ],
          }
        },
      }),
    )
    // Run commands live under /v1/theorem/agent/stream (the app's same-origin
    // proxy), which the story fake leaves to the page: answer them here.
    const fakeFetch = window.fetch
    const answerCommands = async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const request = new Request(input, init)
      if (
        request.method === 'POST' &&
        /^\/v1\/theorem\/agent\/stream\/[^/]+\/commands$/.test(
          new URL(request.url).pathname,
        )
      ) {
        await note(request)
        answered = true
        return new Response(JSON.stringify({ accepted: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return fakeFetch(input, init)
    }
    window.fetch = Object.assign(answerCommands, fakeFetch)
    const restoreFake = restore
    restore = () => {
      window.fetch = fakeFetch
      restoreFake()
    }
    const { container } = await mountWorkspace()
    const allow = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        '[data-slot="xanadu-lane-approval"] button[data-decision="allow"]',
      ),
    )
    await click(allow)
    await waitFor(() => posts('/run_codex_0001/commands').length === 1)
    const [command] = posts('/run_codex_0001/commands')
    expect(command!.body.command).toBe('approval')
    expect(command!.body.approvalId).toBe('appr_1')
    expect(command!.body.toolCallId).toBe('call_1')
    expect(command!.body.optionId).toBe('opt-allow')
    // Once answered, the run no longer awaits it and the lane stops asking.
    await waitFor(
      () =>
        container.querySelector('[data-slot="xanadu-lane-approval"]') === null,
    )
  })

  test('an empty conversation offers Invite and reads nothing from the host until it opens', async () => {
    restore = installFakeTheorem(routes({}, [], []))
    const requested: string[] = []
    const fake = window.fetch
    window.fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) => {
        requested.push(new URL(new Request(input, init).url).pathname)
        return fake(input, init)
      },
      { preconnect: fake.preconnect },
    )
    try {
      const { container } = await mountWorkspace()
      const invite = await waitFor(() =>
        container.querySelector<HTMLElement>(
          '[data-slot="xanadu-invite-trigger"]',
        ),
      )
      expect(
        container.querySelector('[data-slot="xanadu-participants"]'),
      ).toBeNull()
      expect(requested.some((p) => p.includes('/acp/'))).toBe(false)
      await click(invite)
      await waitFor(() =>
        document.querySelector('[data-slot="xanadu-invite-form"]'),
      )
      await waitFor(() =>
        requested.some((p) => p === '/api/chat/v1/acp/agents'),
      )
      // Opening it started nothing and invited no one.
      expect(requested.some((p) => p.endsWith('/participants/invite'))).toBe(
        false,
      )
      expect(
        requested.filter((p) => p === '/api/chat/v1/acp/sessions'),
      ).toEqual([])
    } finally {
      window.fetch = fake
    }
  })

  test('inviting from a margin note limits the audience to that note', async () => {
    restore = installFakeTheorem(
      routes(
        {
          'POST /api/xanadu/v1/threads/:threadId/participants/invite': async (
            _p,
            request,
          ) => {
            await note(request)
            return Response.json(
              {
                record: {
                  ...CODEX,
                  participantId: 'rev-1',
                  displayName: 'Rev',
                },
              },
              { status: 201 },
            )
          },
        },
        [],
        [],
      ),
    )
    const { container } = await mountWorkspace()
    const invite = await waitFor(() =>
      container.querySelector<HTMLElement>(
        '[data-action="invite-to-placement"]',
      ),
    )
    await click(invite)
    const form = await waitFor(() =>
      document.querySelector<HTMLFormElement>(
        '[data-slot="xanadu-invite-form"]',
      ),
    )
    await waitFor(() => {
      const select = form.querySelector<HTMLSelectElement>('[name="model"]')
      return select && select.options.length > 0
    })
    const audience = form.querySelector<HTMLInputElement>(
      'input[name="audience"][value="margin_only"]',
    )!
    expect(audience.checked).toBe(true)
    await act(async () => {
      form.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
    })
    await waitFor(() => posts('/participants/invite').length === 1)
    const [call] = posts('/participants/invite')
    expect(call!.path).toBe(
      '/api/xanadu/v1/threads/thread_a/participants/invite',
    )
    expect(call!.body.request.audience).toEqual({
      kind: 'margin_only',
      placementId: 'place_1',
    })
    expect(call!.body.runtimeSessionId).toBeUndefined()
  })
  describe('asking a margin-only participant on its note', () => {
    const REVIEWER = {
      ...CODEX,
      membershipId: 'mem_rev',
      participantId: 'rev-1',
      displayName: 'Reviewer',
      audience: { kind: 'margin_only', placementId: 'place_1' },
      runtimeBinding: undefined,
    }
    const OTHER_NOTE = { ...PLACEMENT, placementId: 'place_2', ordinal: 1 }
    const reply = {
      contribution: {
        messageId: 'm1',
        record: {},
        receipt: {},
        replayed: false,
      },
      audience: { kind: 'activity' },
      respondents: ['rev-1'],
      requests: [
        {
          participantId: 'rev-1',
          membershipId: 'mem_rev',
          status: 202,
          body: {},
        },
      ],
    }
    const mountAsk = async () => {
      restore = installFakeTheorem(
        routes(
          {
            'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
              placements: [PLACEMENT, OTHER_NOTE],
            }),
            'POST /api/xanadu/v1/threads/:threadId/requests': async (
              _p,
              request,
            ) => {
              await note(request)
              return Response.json(reply, { status: 202 })
            },
          },
          [CODEX, REVIEWER],
          [],
        ),
      )
      const mounted = await mountWorkspace()
      const { container } = mounted
      const chip = (id: string) =>
        waitFor(() =>
          container.querySelector<HTMLButtonElement>(
            `[data-participant-id="${id}"] button[aria-pressed]`,
          ),
        )
      const askOn = async (placementId: string) => {
        const item = await waitFor(() =>
          container.querySelector(
            `[data-slot="xanadu-margin-item"][data-placement-id="${placementId}"]`,
          ),
        )
        await click(item.querySelector('[data-action="address-placement"]')!)
      }
      const type = async (text: string) => {
        const input = await waitFor(() =>
          container.querySelector<HTMLInputElement>(
            '[data-slot="xanadu-direct-request"] input[type="text"]',
          ),
        )
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!
        await act(async () => {
          setter.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
      }
      const press = (slot: string) =>
        click(container.querySelector(`[data-slot="${slot}"]`)!)
      return { container, chip, askOn, type, press }
    }
    const requestBodies = () =>
      posts('/requests').map((r) => r.body as Record<string, unknown>)

    test('only its own note offers it; the conversation does not, and asking the whole-activity peer there sends no placement', async () => {
      const t = await mountAsk()
      // In the conversation the margin-only reviewer is on the roster but not addressable.
      expect((await t.chip('rev-1')).disabled).toBe(true)
      expect((await t.chip('codex-1')).disabled).toBe(false)
      await click(await t.chip('codex-1'))
      await t.type('Whole thread question')
      await t.press('xanadu-send-direct-request')
      await waitFor(() => requestBodies().length === 1)
      expect('placementId' in requestBodies()[0]!).toBe(false)
    })

    test('on its own note the reviewer is offered, and Ask and Post note both carry that note', async () => {
      const t = await mountAsk()
      await t.askOn('place_1')
      const rev = await t.chip('rev-1')
      expect(rev.disabled).toBe(false)
      await click(rev)
      await t.type('Is this claim sound?')
      await t.press('xanadu-send-direct-request')
      await waitFor(() => requestBodies().length === 1)
      expect(requestBodies()[0]).toMatchObject({
        text: 'Is this claim sound?',
        respondents: ['rev-1'],
        placementId: 'place_1',
      })
      await t.type('A note for you')
      await t.press('xanadu-post-contribution')
      await waitFor(() => requestBodies().length === 2)
      expect(requestBodies()[1]).toMatchObject({
        respondents: [],
        placementId: 'place_1',
      })
    })

    test("another note's scope does not offer it, and leaving the scope sends no placement", async () => {
      const t = await mountAsk()
      await t.askOn('place_2')
      expect((await t.chip('rev-1')).disabled).toBe(true)
      expect((await t.chip('codex-1')).disabled).toBe(false)
      await click(
        t.container.querySelector(
          '[data-slot="xanadu-placement-scope-clear"]',
        )!,
      )
      await click(await t.chip('codex-1'))
      await t.type('Back in the thread')
      await t.press('xanadu-send-direct-request')
      await waitFor(() => requestBodies().length === 1)
      expect('placementId' in requestBodies()[0]!).toBe(false)
    })
  })
  describe("the owner's private items say so", () => {
    const part = (data: Record<string, unknown>) => (
      <XanaduContributionPart
        {...({ name: 'xanadu_contribution', data } as any)}
      />
    )

    test('a private note names who can see it, from the roster; shared and unaudienced notes carry none', async () => {
      restore = installFakeTheorem(routes({}, [CODEX], []))
      const { container } = await mountWorkspace(
        <div data-test="transcript">
          {part({
            nonInvoking: true,
            audience: { kind: 'participants', participantIds: ['codex-1'] },
          })}
          {part({
            nonInvoking: true,
            audience: {
              kind: 'participants',
              participantIds: ['codex-1', 'ghost-9'],
            },
          })}
          {part({ nonInvoking: true, audience: { kind: 'activity' } })}
          {part({ nonInvoking: true })}
        </div>,
      )
      const labels = () =>
        Array.from(
          container.querySelectorAll('[data-slot="xanadu-private-label"]'),
        ).map((el) => el.textContent)
      // The roster resolves the name; an id it does not know stays as the id.
      await waitFor(() => labels().includes('Private · Codex'))
      expect(labels()).toEqual(['Private · Codex', 'Private · Codex, ghost-9'])
      // Same fixture, negative control: the two shared notes carry no private label,
      // and every note still has its own badge.
      expect(
        container.querySelectorAll('[data-slot="xanadu-contribution-badge"]')
          .length,
      ).toBe(4)
    })
  })

  describe('lane approvals and recipient lifecycle regressions', () => {
    test('lane approval failures render visibly even when no recipient is selected, and one in-flight approval does not block another lane', async () => {
      const PEER_TWO = {
        ...CODEX,
        membershipId: 'mem_claude',
        participantId: 'claude-2',
        displayName: 'Claude',
        modelFamily: 'claude',
        modelId: 'claude',
      }
      const LANE_TWO = {
        ...LANE,
        laneId: 'lane_2',
        participantId: 'claude-2',
        runId: 'run_claude_0002',
        modelId: 'claude',
      }
      const approvalFor = (runId: string, approvalId: string) => ({
        schema: 'theorem.chat/1',
        runId,
        threadId: 'thread_a',
        status: 'running',
        terminal: false,
        actor: null,
        undeliveredMessages: [],
        nextAfterSeq: 1,
        hasMore: false,
        events: [
          {
            schema: 'theorem.chat/1',
            runId,
            seq: 1,
            kind: 'CHAT.MESSAGE.PART',
            sourceEventType: 'CHAT.MESSAGE.PART',
            stateHashAfter: 'h',
            idempotencyKey: `k-${approvalId}`,
            payload: {
              part: {
                type: 'tool_approval',
                approvalId,
                toolCallId: `call-${approvalId}`,
                toolName: 'activity_post',
                summary: 'Approve activity_post',
                risk: 'external_agent_declared',
                status: 'requires_action',
                options: [
                  { optionId: 'opt-allow', kind: 'allow_once', name: 'Allow' },
                  { optionId: 'opt-deny', kind: 'reject_once', name: 'Reject' },
                ],
              },
            },
          },
        ],
      })

      restore = installFakeTheorem(
        routes(
          {
            'GET /api/chat/v1/runs/:runId': (params) =>
              params.runId === 'run_codex_0001'
                ? approvalFor('run_codex_0001', 'appr_lane_1')
                : approvalFor('run_claude_0002', 'appr_lane_2'),
          },
          [CODEX, PEER_TWO],
          [LANE, LANE_TWO],
        ),
      )

      let releaseFirst!: () => void
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      const fakeFetch = window.fetch
      const answerCommands = async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        const request = new Request(input, init)
        const pathname = new URL(request.url).pathname
        if (
          request.method === 'POST' &&
          pathname === '/v1/theorem/agent/stream/run_codex_0001/commands'
        ) {
          await note(request)
          await firstGate
          return new Response(
            JSON.stringify({ detail: 'Approval rejected by upstream.' }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          )
        }
        if (
          request.method === 'POST' &&
          pathname === '/v1/theorem/agent/stream/run_claude_0002/commands'
        ) {
          await note(request)
          return new Response(JSON.stringify({ accepted: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return fakeFetch(input, init)
      }
      window.fetch = Object.assign(answerCommands, fakeFetch)
      const restoreFake = restore
      restore = () => {
        window.fetch = fakeFetch
        restoreFake()
      }

      const { container } = await mountWorkspace()
      const allowOne = await waitFor(() =>
        container.querySelector<HTMLButtonElement>(
          '[data-approval-id="appr_lane_1"] button[data-decision="allow"]',
        ),
      )
      const allowTwo = await waitFor(() =>
        container.querySelector<HTMLButtonElement>(
          '[data-approval-id="appr_lane_2"] button[data-decision="allow"]',
        ),
      )

      await click(allowOne)
      await waitFor(() => posts('/run_codex_0001/commands').length === 1)
      expect(allowOne.disabled).toBe(true)
      expect(allowTwo.disabled).toBe(false)

      // While lane 1's approval is still in flight, lane 2's approval goes through.
      await click(allowTwo)
      await waitFor(() => posts('/run_claude_0002/commands').length === 1)

      // When lane 1 fails and no recipients are selected, the error renders visibly.
      releaseFirst()
      const alert = await waitFor(() =>
        container.querySelector('[data-slot="xanadu-lane-approval-error"]'),
      )
      expect(alert.getAttribute('role')).toBe('alert')
      expect(alert.textContent).toBeTruthy()
    })

    test('muting a selected participant clears it from recipients and does not silently re-select on unmute', async () => {
      let currentState: 'active' | 'muted' = 'active'
      let revision = 3
      restore = installFakeTheorem(
        routes(
          {
            'GET /api/xanadu/v1/threads/:threadId/roster': () => ({
              threadId: 'thread_a',
              participants: [{ ...CODEX, state: currentState, revision }],
              activeFamilyCounts: {},
            }),
            'PATCH /api/xanadu/v1/participants/:membershipId/state': async (
              _p,
              request,
            ) => {
              const body = (await request.json()) as {
                state: 'active' | 'muted'
              }
              currentState = body.state
              revision += 1
              return {
                record: { ...CODEX, state: currentState, revision },
              }
            },
          },
          [CODEX],
          [],
        ),
      )

      const { container } = await mountWorkspace()
      const chip = () =>
        container.querySelector<HTMLButtonElement>(
          '[data-participant-id="codex-1"] button[aria-pressed]',
        )!
      await waitFor(() => chip())
      await click(chip())
      expect(chip().getAttribute('aria-pressed')).toBe('true')
      expect(
        container.querySelector('[data-slot="xanadu-direct-request"]'),
      ).not.toBeNull()

      // Mute via the inspect popover.
      await click(container.querySelector('[aria-label="Inspect Codex"]')!)
      const muteBtn = await waitFor(() =>
        document.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-participant-inspect"] button[data-action="mute"]',
        ),
      )
      await click(muteBtn)
      await waitFor(
        () =>
          container.querySelector('[data-slot="xanadu-direct-request"]') ===
          null,
      )
      await waitFor(() => chip().textContent.includes('(muted)'))
      expect(chip().getAttribute('aria-pressed')).toBe('false')

      // Unmute via the inspect popover: must stay unselected until explicitly clicked again.
      const unmuteBtn = await waitFor(() =>
        document.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-participant-inspect"] button[data-action="unmute"]',
        ),
      )
      await click(unmuteBtn)
      await waitFor(() => !chip().textContent.includes('(muted)'))
      expect(chip().getAttribute('aria-pressed')).toBe('false')
      expect(
        container.querySelector('[data-slot="xanadu-direct-request"]'),
      ).toBeNull()
    })

    test('removing a selected participant clears it from recipients, so it does not come back selected if it joins again', async () => {
      let currentState: 'active' | 'left' = 'active'
      let revision = 3
      restore = installFakeTheorem(
        routes(
          {
            'GET /api/xanadu/v1/threads/:threadId/roster': () => ({
              threadId: 'thread_a',
              participants: [{ ...CODEX, state: currentState, revision }],
              activeFamilyCounts: {},
            }),
            'PATCH /api/xanadu/v1/participants/:membershipId/state': async (
              _p,
              request,
            ) => {
              const body = (await request.json()) as { state: 'left' }
              currentState = body.state
              revision += 1
              return { record: { ...CODEX, state: currentState, revision } }
            },
          },
          [CODEX],
          [],
        ),
      )

      const { container, client } = await mountWorkspace()
      const chip = () =>
        container.querySelector<HTMLButtonElement>(
          '[data-participant-id="codex-1"] button[aria-pressed]',
        )
      await waitFor(() => chip())
      await click(chip()!)
      expect(chip()!.getAttribute('aria-pressed')).toBe('true')

      await click(container.querySelector('[aria-label="Inspect Codex"]')!)
      const removeBtn = await waitFor(() =>
        document.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-participant-inspect"] button[data-action="leave"]',
        ),
      )
      await click(removeBtn)
      await waitFor(() => chip() === null)

      // The same participant joins again: it must be chosen again by hand.
      currentState = 'active'
      revision += 1
      await act(() => client.invalidateQueries({ queryKey: ['xanadu'] }))
      await waitFor(() => chip())
      expect(chip()!.getAttribute('aria-pressed')).toBe('false')
      expect(
        container.querySelector('[data-slot="xanadu-direct-request"]'),
      ).toBeNull()
    })
  })
})
