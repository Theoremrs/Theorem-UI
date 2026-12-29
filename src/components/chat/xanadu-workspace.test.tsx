import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, useEffect } from 'react'
import { render, waitFor } from '../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { useComposerReferences } from './composer-references'
import { notifyProactiveRun } from '@/lib/theorem/xanadu'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import { useXanaduInstrumentLinks } from '@/lib/theorem/xanadu-instruments'
import type { ResponseBlock } from './response-blocks'
import { useXanaduSurface } from './xanadu-surface'
import { useTranscriptRefresh, XanaduThreadWorkspaceView } from './xanadu-workspace'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const SAMPLE_BLOCK: ResponseBlock = {
  blockId: 'blk_alpha',
  revisionId: 'rev_alpha',
  contentDigest: 'sha256:alpha',
  kind: 'paragraph',
  markdown: 'Alpha claim settled.',
  messageId: 'msg_1',
  partId: 'part_1',
  position: 0,
}

function ProbeThread({ onMount }: { onMount?: () => void }) {
  const surface = useXanaduSurface()
  useEffect(() => {
    onMount?.()
  }, [onMount])
  return (
    <div data-slot="probe-thread" data-enabled={String(surface.enabled)}>
      <button
        type="button"
        data-slot="probe-move"
        onClick={() => surface.onMoveToMargin?.(SAMPLE_BLOCK)}
      >
        Move alpha
      </button>
      <button
        type="button"
        data-slot="probe-drag-start"
        onClick={() => surface.setIsDraggingBlock?.(true)}
      >
        Start drag
      </button>
      <button
        type="button"
        data-slot="probe-pointer-drag"
        onClick={() => surface.onStartPointerDrag?.(SAMPLE_BLOCK, 200, 200)}
      >
        Start pointer drag
      </button>
      <button
        type="button"
        data-slot="probe-select"
        onClick={() => surface.onToggleSelectSeed?.(SAMPLE_BLOCK)}
      >
        Select alpha
      </button>
    </div>
  )
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
}

const BOOTSTRAP = {
  'GET /api/chat/v1/bootstrap': () => ({
    contract: 'theorem.chat/1',
    tenantId: 't1',
    principalId: 'alice',
    csrfToken: 'csrf_test_token',
    sessionId: 'sess_1',
    capabilities: [],
  }),
}

describe('XanaduThreadWorkspaceView mounted integration', () => {
  test('keeps ordinary chat uncluttered when empty, opens drop zone on drag, places a block without creating a discussion, and supports placement undo', async () => {
    const placementsByThread: Record<string, unknown[]> = {
      thread_a: [],
      thread_child: [],
    }
    const navigated: string[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': ({ threadId }) => ({
        placements: (threadId ? placementsByThread[threadId] : undefined) ?? [],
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
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'GET /api/chat/v1/threads/:threadId': ({ threadId }) => ({
        thread: {
          threadId,
          title: 'Child thread',
          selectedBranchId: 'b_child',
          revision: 1,
        },
        branches: [],
        messages: [],
      }),
      'POST /api/xanadu/v1/placements': (_params, request) => {
        return request.json().then((body) => {
          expect(body.targetThreadId).toBe('thread_a')
          expect(body.expectedRevisionId).toBe(SAMPLE_BLOCK.revisionId)
          const record = {
            ...body,
            ...SAMPLE_BLOCK,
            placementId: 'place_1',
            threadId: 'thread_a',
            sourceThreadId: 'thread_a',
            sourceMessageId: SAMPLE_BLOCK.messageId,
            revision: 1,
            ordinal: 0,
            state: { status: 'active' },
          }
          placementsByThread.thread_a = [record]
          return { record }
        })
      },
      'POST /api/xanadu/v1/placements/:placementId/undo': (
        _params,
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('1')
        placementsByThread.thread_a = []
        return {
          record: {
            placementId: 'place_1',
            revision: 2,
            state: { status: 'undone', undoneAtMs: 200 },
          },
        }
      },
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          threadTitle="Alpha thread"
          projectId="proj_1"
          settledBlocks={[SAMPLE_BLOCK]}
          onNavigateThread={(id) => navigated.push(id)}
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      // Ordinary chat renders no extra workspace chrome when everything is empty.
      expect(
        mounted.container
          .querySelector('[data-slot="probe-thread"]')
          ?.getAttribute('data-enabled'),
      ).toBe('true')
      expect(
        mounted.container.querySelector('[data-slot="xanadu-side-rail"]'),
      ).toBeNull()

      // Starting a drag reveals the drop zone beside the main thread even when empty.
      const dragBtn = mounted.container.querySelector(
        '[data-slot="probe-drag-start"]',
      ) as HTMLButtonElement
      await act(async () => {
        dragBtn.click()
      })
      expect(
        mounted.container.querySelector('[data-slot="xanadu-drop-hint"]'),
      ).toBeTruthy()

      const moveBtn = mounted.container.querySelector(
        '[data-slot="probe-move"]',
      ) as HTMLButtonElement
      await act(async () => {
        moveBtn.click()
      })

      await waitFor(() =>
        Boolean(
          mounted.container.querySelector('[data-placement-id="place_1"]'),
        ),
      )
      expect(
        mounted.container.querySelector(
          '[data-slot="xanadu-side-thread-composer"]',
        ),
      ).toBeNull()
      expect(navigated).toEqual([])

      // Placement-only undo sends If-Match: 1 and clears placement without altering source.
      const undoBtn = mounted.container.querySelector(
        '[data-slot="xanadu-undo-placement"]',
      ) as HTMLButtonElement
      await act(async () => {
        undoBtn.click()
      })
      await waitFor(
        () =>
          mounted.container.querySelector('[data-placement-id="place_1"]') ===
          null,
      )
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('renders roster, expressive terminal, and starts seeded discussion navigating to new thread', async () => {
    const navigated: string[] = []
    let handoffCalled = false
    let signalResolved = false

    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
        placements: [],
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
        participants: [
          {
            schema: 'theorem.chat/1',
            membershipId: 'mem_1',
            tenantId: 't1',
            threadId: 'thread_a',
            participantId: 'claude-reviewer',
            displayName: 'Claude Reviewer',
            kind: 'peer_agent',
            modelFamily: 'Claude',
            modelId: 'claude-sonnet-4-6',
            provider: 'anthropic',
            audience: { kind: 'whole_activity' },
            capabilities: [],
            accessibleThreadIds: ['thread_a'],
            budgetLimitMicros: 1000,
            budgetSpentMicros: 0,
            invitedBy: 'alice',
            state: 'active',
            revision: 1,
            createdAtMs: 1,
            updatedAtMs: 1,
          },
        ],
        activeFamilyCounts: { Claude: 1 },
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [
          {
            presence: {
              schema: 'theorem.chat/1',
              presenceId: 'term_1',
              tenantId: 't1',
              sessionId: 'sess_1',
              ptyId: 'pty_1',
              cwd: '/repo',
              ownerPrincipal: 'alice',
              activeController: 'agent-1',
              observers: ['alice', 'agent-1'],
              surface: { kind: 'margin', threadId: 'thread_a' },
              outputCursor: 0,
              runtimeState: {
                state: 'completed',
                exitCode: 0,
                verified: false,
              },
              signals: [
                {
                  signalId: 'sig_1',
                  authorPrincipal: 'agent-1',
                  kind: 'verified_concern',
                  summary: 'Checksum mismatch',
                  evidence: 'sha256 differed',
                  intendedAudience: 'owner',
                  attention: { status: 'unacknowledged' },
                  seq: 1,
                  createdAtMs: 50,
                },
              ],
              lastSignalSeq: 1,
              revision: 2,
              createdAtMs: 10,
              updatedAtMs: 50,
            },
            presentation: {
              signalId: 'sig_1',
              runtimeLabel: 'Completed (exit 0, unverified)',
              runtimeIcon: 'check-circle-dashed',
              signalLabel: 'Verified concern: Checksum mismatch',
              signalIcon: 'alert-octagon',
              tone: 'critical',
              persistentAttention: true,
              shouldPulse: true,
              accessibleLabel:
                'Completed (exit 0, unverified) — Verified concern: Checksum mismatch',
            },
          },
        ],
      }),
      'POST /api/xanadu/v1/terminals/:presenceId/handoff': () => {
        handoffCalled = true
        return { record: { presenceId: 'term_1', revision: 3 } }
      },
      'PATCH /api/xanadu/v1/terminals/:presenceId/signals/:signalId': () => {
        signalResolved = true
        return { record: { presenceId: 'term_1', revision: 3 } }
      },
      'GET /api/chat/v1/threads/:threadId': ({ threadId }) => ({
        thread: {
          threadId,
          title: 'Seeded',
          selectedBranchId: 'b_1',
          revision: 1,
        },
        branches: [],
        messages: [],
      }),
      'POST /api/xanadu/v1/discussions/from-seeds': () => ({
        record: {
          thread: { threadId: 'thread_seeded', title: 'Seeded', revision: 1 },
          branch: { branchId: 'b_1' },
          placements: [],
          lineage: [],
          parentThreadIds: ['thread_a'],
        },
      }),
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          projectId="proj_1"
          currentPrincipal="alice"
          settledBlocks={[SAMPLE_BLOCK]}
          onNavigateThread={(id) => navigated.push(id)}
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      await waitFor(() =>
        Boolean(
          mounted.container.querySelector(
            '[data-slot="xanadu-participants"]',
          ) &&
          mounted.container.querySelector('[data-slot="expressive-terminal"]'),
        ),
      )

      // Request terminal handoff & resolve signal
      const handoffBtn = mounted.container.querySelector(
        '[data-slot="terminal-request-handoff"]',
      ) as HTMLButtonElement
      await act(async () => {
        handoffBtn.click()
      })
      await waitFor(() => handoffCalled)

      const resolveBtn = Array.from(
        mounted.container.querySelectorAll('button'),
      ).find((b) => b.textContent === 'Resolve') as HTMLButtonElement
      await act(async () => {
        resolveBtn.click()
      })
      await waitFor(() => signalResolved)

      // Select seed and combine -> opens thread_seeded alongside; Open ↗ promotes to full view.
      const selectBtn = mounted.container.querySelector(
        '[data-slot="probe-select"]',
      ) as HTMLButtonElement
      await act(async () => {
        selectBtn.click()
      })

      await waitFor(() =>
        Boolean(
          mounted.container.querySelector(
            '[data-slot="xanadu-start-discussion"]',
          ),
        ),
      )
      const startBtn = mounted.container.querySelector(
        '[data-slot="xanadu-start-discussion"]',
      ) as HTMLButtonElement
      expect(startBtn).toBeTruthy()
      await act(async () => {
        startBtn.click()
      })
      await waitFor(() =>
        Boolean(
          mounted.container.querySelector(
            '[data-slot="xanadu-side-thread-header"][data-thread-id="thread_seeded"]',
          ),
        ),
      )
      const promoteBtn = mounted.container.querySelector(
        '[data-slot="xanadu-promote-side-thread"]',
      ) as HTMLButtonElement
      await act(async () => {
        promoteBtn.click()
      })
      expect(navigated).toContain('thread_seeded')
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('pointer drag never remounts children and drops into the right landing zone to place in the margin', async () => {
    let mountCount = 0
    const onMount = () => {
      mountCount += 1
    }
    const placementsByThread: Record<string, unknown[]> = {
      thread_a: [],
      thread_dragged: [],
    }
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': ({ threadId }) => ({
        placements: (threadId ? placementsByThread[threadId] : undefined) ?? [],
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
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'GET /api/chat/v1/threads/:threadId': ({ threadId }) => ({
        thread: {
          threadId,
          title: 'Dragged thread',
          selectedBranchId: 'b_dragged',
          revision: 1,
        },
        branches: [],
        messages: [],
      }),
      'POST /api/xanadu/v1/placements': () => {
        const record = {
          placementId: 'place_drag',
          threadId: 'thread_a',
          surface: { kind: 'margin' },
          blockId: SAMPLE_BLOCK.blockId,
          revisionId: SAMPLE_BLOCK.revisionId,
          sourceThreadId: 'thread_a',
          sourceMessageId: SAMPLE_BLOCK.messageId,
          ordinal: 0,
          state: { status: 'active' },
          revision: 1,
        }
        placementsByThread.thread_a = [record]
        return { record }
      },
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          threadTitle="Alpha thread"
          projectId="proj_1"
          settledBlocks={[SAMPLE_BLOCK]}
        >
          <ProbeThread onMount={onMount} />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      expect(mountCount).toBe(1)
      const ws = mounted.container.querySelector(
        '[data-slot="xanadu-workspace"]',
      ) as HTMLElement
      ws.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 1000,
        bottom: 800,
        width: 1000,
        height: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      })

      const startBtn = mounted.container.querySelector(
        '[data-slot="probe-pointer-drag"]',
      ) as HTMLButtonElement
      await act(async () => {
        startBtn.click()
      })
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent('pointermove', { clientX: 850, clientY: 240 }),
        )
      })
      // Dragging must show ghost & drop overlay without remounting children.
      expect(mountCount).toBe(1)
      expect(
        mounted.container.querySelector('[data-slot="xanadu-drag-ghost"]'),
      ).toBeTruthy()
      expect(
        mounted.container.querySelector('[data-slot="xanadu-drop-overlay"]'),
      ).toBeTruthy()

      await act(async () => {
        window.dispatchEvent(
          new PointerEvent('pointerup', { clientX: 850, clientY: 240 }),
        )
      })
      await waitFor(() =>
        Boolean(
          mounted.container.querySelector('[data-placement-id="place_drag"]'),
        ),
      )
      expect(mountCount).toBe(1)
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('reordering placements inside an open adjacent side thread invalidates and refreshes side-thread placements', async () => {
    const secondBlock: ResponseBlock = {
      ...SAMPLE_BLOCK,
      blockId: 'blk_beta',
      revisionId: 'rev_beta',
      markdown: 'Beta claim settled.',
      position: 1,
    }
    let sidePlacements = [
      {
        schema: 'theorem.chat/1',
        placementId: 'place_first',
        tenantId: 't1',
        threadId: 'thread_side',
        surface: { kind: 'discussion' },
        blockId: SAMPLE_BLOCK.blockId,
        revisionId: SAMPLE_BLOCK.revisionId,
        sourceThreadId: 'thread_a',
        sourceMessageId: SAMPLE_BLOCK.messageId,
        ordinal: 0,
        state: { status: 'active' },
        revision: 1,
        createdAtMs: 100,
        updatedAtMs: 100,
      },
      {
        schema: 'theorem.chat/1',
        placementId: 'place_second',
        tenantId: 't1',
        threadId: 'thread_side',
        surface: { kind: 'discussion' },
        blockId: secondBlock.blockId,
        revisionId: secondBlock.revisionId,
        sourceThreadId: 'thread_a',
        sourceMessageId: secondBlock.messageId,
        ordinal: 1,
        state: { status: 'active' },
        revision: 1,
        createdAtMs: 101,
        updatedAtMs: 101,
      },
    ]

    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': ({ threadId }) => ({
        placements: threadId === 'thread_side' ? sidePlacements : [],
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
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'GET /api/chat/v1/threads/:threadId': ({ threadId }) => ({
        thread: {
          threadId,
          title: 'Side thread',
          selectedBranchId: 'b_side',
          revision: 1,
        },
        branches: [],
        messages: [],
      }),
      'POST /api/xanadu/v1/discussions/from-seeds': () => ({
        record: {
          thread: {
            threadId: 'thread_side',
            title: 'Side thread',
            revision: 1,
          },
          branch: { branchId: 'b_side' },
          placements: sidePlacements,
          lineage: [],
          parentThreadIds: ['thread_a'],
        },
      }),
      'PATCH /api/xanadu/v1/placements/:placementId': (params, request) => {
        expect(params.placementId).toBe('place_second')
        expect(request.headers.get('if-match')).toBe('1')
        sidePlacements = [
          { ...sidePlacements[1]!, ordinal: 0, revision: 2 },
          { ...sidePlacements[0]!, ordinal: 1, revision: 1 },
        ]
        return { record: sidePlacements[0]! }
      },
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          threadTitle="Alpha thread"
          projectId="proj_1"
          settledBlocks={[SAMPLE_BLOCK, secondBlock]}
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      const selectBtn = mounted.container.querySelector(
        '[data-slot="probe-select"]',
      ) as HTMLButtonElement
      await act(async () => {
        selectBtn.click()
      })
      const start = await waitFor(() =>
        mounted.container.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-start-discussion"]',
        ),
      )
      await act(async () => {
        start.click()
      })
      await waitFor(
        () =>
          mounted.container.querySelectorAll('[data-slot="xanadu-margin-item"]')
            .length === 2,
      )
      const initialIds = Array.from(
        mounted.container.querySelectorAll<HTMLElement>(
          '[data-slot="xanadu-margin-item"]',
        ),
      ).map((el) => el.dataset.placementId)
      expect(initialIds).toEqual(['place_first', 'place_second'])

      const moveUpBtn = mounted.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Move passage up"]',
      )!
      await act(async () => {
        moveUpBtn.click()
      })
      await waitFor(() => {
        const ids = Array.from(
          mounted.container.querySelectorAll<HTMLElement>(
            '[data-slot="xanadu-margin-item"]',
          ),
        ).map((el) => el.dataset.placementId)
        return ids[0] === 'place_second' && ids[1] === 'place_first'
      })
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  describe('recipient control: one request route for direct, group, note and private', () => {
    type Seen = { body: Record<string, unknown>; key: string | null }
    const member = (id: string, name: string) => ({
      schema: 'theorem.chat/1',
      membershipId: `mem_${id}`,
      tenantId: 't1',
      threadId: 'thread_a',
      participantId: id,
      displayName: name,
      kind: 'peer_agent',
      modelFamily: 'Claude',
      modelId: 'claude-sonnet',
      provider: 'anthropic',
      audience: { kind: 'whole_activity' },
      capabilities: ['read_context'],
      accessibleThreadIds: ['thread_a'],
      budgetLimitMicros: 0,
      budgetSpentMicros: 0,
      invitedBy: 'alice',
      state: 'active',
      revision: 1,
      createdAtMs: 1,
      updatedAtMs: 1,
    })
    const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    const ok = (respondents: string[], lanes?: Array<[string, number, unknown]>) => ({
      contribution: { messageId: 'm1', record: {}, receipt: {}, replayed: false },
      audience: { kind: 'activity' },
      respondents,
      requests: (lanes ?? respondents.map((r) => [r, 202, {}] as [string, number, unknown])).map(
        ([participantId, status, body]) => ({
          participantId,
          membershipId: `mem_${participantId}`,
          status,
          body,
        }),
      ),
    })

    async function mountRecipients(
      names: string[],
      answer: (seen: Seen, n: number) => Response | Promise<Response>,
    ) {
      const seen: Seen[] = []
      const restore = installFakeTheorem({
        ...BOOTSTRAP,
        'GET /api/xanadu/v1/threads/:threadId/placements': () => ({ placements: [] }),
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
          participants: names.map((n) => member(n.toLowerCase(), `Peer ${n}`)),
          activeFamilyCounts: { Claude: names.length },
        }),
        'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({ terminals: [] }),
        'POST /api/xanadu/v1/threads/:threadId/requests': (_p, req) =>
          req.json().then((body) => {
            const entry = { body, key: req.headers.get('Idempotency-Key') }
            seen.push(entry)
            return answer(entry, seen.length)
          }),
      })
      const mounted = await render(
        <QueryClientProvider client={makeQueryClient()}>
          <XanaduThreadWorkspaceView
            threadId="thread_a"
            threadTitle="Alpha thread"
            projectId="proj_1"
            settledBlocks={[SAMPLE_BLOCK]}
          >
            <ProbeThread />
          </XanaduThreadWorkspaceView>
        </QueryClientProvider>,
      )
      const chip = (name: string) =>
        waitFor(() =>
          Array.from(
            mounted.container.querySelectorAll<HTMLButtonElement>(
              '[data-slot="xanadu-participants"] button',
            ),
          ).find((b) => b.textContent.includes(`@Peer ${name}`)),
        )
      const form = () =>
        mounted.container.querySelector<HTMLElement>(
          '[data-slot="xanadu-direct-request"]',
        )
      const type = async (text: string) => {
        const input = await waitFor(() =>
          form()?.querySelector<HTMLInputElement>('input[type="text"]'),
        )
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!
        await act(async () => {
          setter.call(input, text)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        })
        return input
      }
      const press = (slot: string) =>
        act(async () => {
          form()!.querySelector<HTMLButtonElement>(`[data-slot="${slot}"]`)!.click()
        })
      const status = () =>
        form()?.querySelector('[role="status"]')?.textContent ?? ''
      const clickChip = async (name: string) => {
        const b = await chip(name)
        await act(async () => {
          b.click()
        })
      }
      return {
        mounted,
        seen,
        chip,
        clickChip,
        form,
        type,
        press,
        status,
        done: async () => {
          await mounted.unmount()
          restore()
        },
      }
    }

    test('asking one participant sends one direct request in the whole activity', async () => {
      const t = await mountRecipients(['A'], () => reply(202, ok(['a'])))
      try {
        await t.clickChip('A')
        await t.type('Direct question')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 1)
        expect(t.seen[0]!.body).toEqual({
          text: 'Direct question',
          audience: { kind: 'activity' },
          respondents: ['a'],
        })
        await waitFor(() => t.status().includes('Asked @Peer A.'))
      } finally {
        await t.done()
      }
    })

    test('selecting two participants asks both in one request', async () => {
      const t = await mountRecipients(['A', 'B'], () => reply(202, ok(['a', 'b'])))
      try {
        await t.clickChip('A')
        await t.clickChip('B')
        await t.type('Compare notes')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 1)
        expect(t.seen[0]!.body).toEqual({
          text: 'Compare notes',
          audience: { kind: 'activity' },
          respondents: ['a', 'b'],
        })
        await waitFor(() => t.status().includes('Asked @Peer A and @Peer B.'))
      } finally {
        await t.done()
      }
    })

    test('Post note sends no respondents so nobody is asked to reply', async () => {
      const t = await mountRecipients(['A'], () => reply(201, ok([])))
      try {
        await t.clickChip('A')
        await t.type('Just so you know')
        await t.press('xanadu-post-contribution')
        await waitFor(() => t.seen.length === 1)
        expect(t.seen[0]!.body).toEqual({
          text: 'Just so you know',
          audience: { kind: 'activity' },
          respondents: [],
        })
        await waitFor(() => t.status().includes('Note posted for @Peer A.'))
      } finally {
        await t.done()
      }
    })

    test('Private narrows the audience to the selected participants for an ask and for a note', async () => {
      const t = await mountRecipients(['A', 'B'], (_s, n) =>
        n === 1 ? reply(202, ok(['a', 'b'])) : reply(201, ok([])),
      )
      try {
        await t.clickChip('A')
        await t.clickChip('B')
        const box = t.form()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!
        expect(t.form()!.textContent).toContain('only the selected participants and you can see it')
        await act(async () => {
          box.click()
        })
        await t.type('Between us')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 1)
        expect(t.seen[0]!.body).toEqual({
          text: 'Between us',
          audience: { kind: 'participants', participantIds: ['a', 'b'] },
          respondents: ['a', 'b'],
        })
        await waitFor(() => t.status().includes('Asked @Peer A and @Peer B (private).'))

        await t.type('Private note')
        await t.press('xanadu-post-contribution')
        await waitFor(() => t.seen.length === 2)
        expect(t.seen[1]!.body).toEqual({
          text: 'Private note',
          audience: { kind: 'participants', participantIds: ['a', 'b'] },
          respondents: [],
        })
      } finally {
        await t.done()
      }
    })

    test('the seventh recipient cannot be selected', async () => {
      const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
      const t = await mountRecipients(names, () => reply(202, ok([])))
      try {
        for (const n of names.slice(0, 6)) await t.clickChip(n)
        const seventh = await t.chip('G')
        expect(seventh.disabled).toBe(true)
        expect(seventh.title).toMatch(/at most 6/i)
        const first = await t.chip('A')
        expect(first.disabled).toBe(false)
        expect(first.getAttribute('aria-pressed')).toBe('true')
      } finally {
        await t.done()
      }
    })

    test('a partly failed ask names each failed participant and does not claim success', async () => {
      const t = await mountRecipients(['A', 'B'], () =>
        reply(
          202,
          ok(['a', 'b'], [
            ['a', 202, {}],
            ['b', 422, { code: 'xanadu_budget_or_policy_refused' }],
          ]),
        ),
      )
      try {
        await t.clickChip('A')
        await t.clickChip('B')
        await t.type('Both please')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.status().includes('Peer B'))
        const text = t.status()
        expect(text).toMatch(/@Peer B.*(budget|policy)/i)
        expect(text).not.toMatch(/Asked @Peer A and @Peer B\./)
        // The asked-and-accepted participant is reported as accepted, the draft is spent.
        expect(text).toContain('@Peer A')
      } finally {
        await t.done()
      }
    })

    test('a refusal keeps the draft, and a retry of the same submission reuses its idempotency key', async () => {
      const t = await mountRecipients(['A'], (_s, n) =>
        n === 1
          ? reply(422, { code: 'xanadu_budget_or_policy_refused' })
          : reply(202, ok(['a'])),
      )
      try {
        await t.clickChip('A')
        const input = await t.type('Please retry me')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.status().match(/budget|policy/i) !== null)
        expect(input.value).toBe('Please retry me')

        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 2)
        expect(t.seen[0]!.key).toBeTruthy()
        expect(t.seen[1]!.key).toBe(t.seen[0]!.key)
        await waitFor(() => t.status().includes('Asked @Peer A.'))
        expect(input.value).toBe('')
      } finally {
        await t.done()
      }
    })

    test('editing the draft after a refusal is a new submission with a new key', async () => {
      const t = await mountRecipients(['A'], (_s, n) =>
        n === 1
          ? reply(422, { code: 'xanadu_budget_or_policy_refused' })
          : reply(202, ok(['a'])),
      )
      try {
        await t.clickChip('A')
        await t.type('First wording')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 1)
        await waitFor(() => t.status().match(/budget|policy/i) !== null)
        await t.type('Second wording')
        await t.press('xanadu-send-direct-request')
        await waitFor(() => t.seen.length === 2)
        expect(t.seen[1]!.key).not.toBe(t.seen[0]!.key)
      } finally {
        await t.done()
      }
    })

    test('a double submit sends one request', async () => {
      let release: (r: Response) => void = () => {}
      const t = await mountRecipients(
        ['A'],
        () => new Promise<Response>((resolve) => (release = resolve)),
      )
      try {
        await t.clickChip('A')
        await t.type('Only once')
        const ask = t.form()!.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-send-direct-request"]',
        )!
        await act(async () => {
          ask.click()
          ask.click()
        })
        await waitFor(() => t.seen.length === 1)
        expect(ask.disabled).toBe(true)
        await act(async () => {
          release(reply(202, ok(['a'])))
        })
        await waitFor(() => t.status().includes('Asked @Peer A.'))
        expect(t.seen.length).toBe(1)
      } finally {
        await t.done()
      }
    })

    test('Clear empties the selection and closes the form', async () => {
      const t = await mountRecipients(['A'], () => reply(202, ok(['a'])))
      try {
        await t.clickChip('A')
        await t.type('x')
        await act(async () => {
          t.form()!
            .querySelector<HTMLButtonElement>('[aria-label="Clear recipients"]')!
            .click()
        })
        expect(t.form()).toBeNull()
        expect((await t.chip('A')).getAttribute('aria-pressed')).toBe('false')
      } finally {
        await t.done()
      }
    })
  })

  test('Xanadu 1.1: Cite in reply attaches structured askAbout ref, Explore interactively records pending provenance, Open in split delegates to Dockview, observations render, and cross-pane trace connects to docked instruments', async () => {
    useComposerReferences.setState({ references: [] })
    useXanaduInstrumentLinks.getState().reset()
    useXanaduDock.getState().reset()

    const dockedRequests: Array<{ discussionThreadId: string; seedBlockId?: string }> = []
    useXanaduDock.setState({
      dock: {
        openDiscussionBeside: (req) => {
          dockedRequests.push({
            discussionThreadId: req.discussionThreadId,
            seedBlockId: req.seedBlockId,
          })
        },
        closeDiscussion: () => {},
      },
    })

    const explored: string[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
        placements: [
          {
            schema: 'theorem.chat/1',
            placementId: 'place_thermal',
            tenantId: 't1',
            threadId: 'thread_a',
            surface: { kind: 'margin' },
            blockId: SAMPLE_BLOCK.blockId,
            revisionId: SAMPLE_BLOCK.revisionId,
            sourceThreadId: 'thread_a',
            sourceMessageId: SAMPLE_BLOCK.messageId,
            ordinal: 0,
            state: { status: 'active' },
            revision: 3,
            createdAtMs: 100,
            updatedAtMs: 100,
          },
          {
            schema: 'theorem.chat/1',
            placementId: 'place_resource',
            tenantId: 't1',
            threadId: 'thread_a',
            surface: { kind: 'margin' },
            blockId: '',
            revisionId: '',
            sourceThreadId: 'thread_a',
            sourceMessageId: '',
            ordinal: 1,
            state: { status: 'active' },
            revision: 1,
            createdAtMs: 101,
            updatedAtMs: 101,
            resourceLocation: {
              resource: {
                kind: 'graph-object',
                objectId: 'app_thermal_1',
                objectType: 'theorem.app',
              },
              revision: '2',
            },
            selectionSnapshot: {
              title: 'Thermal model',
              label: 'App-reported finding: Thermal model',
              excerpt: 'App-reported finding: Pinned thermal response curve',
              state: { wallThicknessMm: 240 },
            },
          },
        ],
      }),
      'GET /api/xanadu/v1/threads/:threadId/observations': () => ({
        observations: [
          {
            observationId: 'obs_1',
            threadId: 'thread_a',
            source: {
              resource: {
                kind: 'graph-object',
                objectId: 'app_thermal_1',
                objectType: 'theorem.app',
              },
              revision: '2',
            },
            kind: 'finding_preserved',
            summary: 'Concrete 240 mm attenuates peak to 26.1 C',
            state: { wallThicknessMm: 240, peakIndoorC: 26.1 },
            delivery: 'context_only',
            createdAtMs: 500,
          },
        ],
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
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'POST /api/xanadu/v1/discussions/from-seeds': () => ({
        record: {
          thread: {
            threadId: 'thread_split_1',
            title: 'Split Thermal Investigation',
            revision: 1,
          },
          branch: { branchId: 'b_split' },
          placements: [],
          lineage: [],
          parentThreadIds: ['thread_a'],
        },
      }),
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          threadTitle="Alpha thread"
          projectId="proj_1"
          settledBlocks={[SAMPLE_BLOCK]}
          onExploreIdea={(placement) => explored.push(placement.placementId)}
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      await waitFor(() =>
        Boolean(
          mounted.container.querySelector('[data-placement-id="place_thermal"]') &&
            mounted.container.querySelector('[data-placement-id="place_resource"]') &&
            mounted.container.querySelector('[data-observation-id="obs_1"]'),
        ),
      )

      // Generalized resource placement renders its selectionSnapshot excerpt.
      const resCard = mounted.container.querySelector<HTMLElement>(
        '[data-placement-id="place_resource"]',
      )!
      expect(resCard.textContent).toContain('Pinned thermal response curve')

      // Preserved finding observation renders cleanly inside xanadu-observations.
      const obsEl = mounted.container.querySelector<HTMLElement>(
        '[data-observation-id="obs_1"]',
      )!
      expect(obsEl.textContent).toContain('Concrete 240 mm attenuates peak')

      // Cite in reply attaches structured revision-pinned TheoremContextReference.
      const citeBtn = mounted.container.querySelector<HTMLButtonElement>(
        '[data-placement-id="place_thermal"] [data-slot="xanadu-reintroduce-placement"]',
      )!
      await act(async () => {
        citeBtn.click()
      })
      const refsAfterCite = useComposerReferences.getState().references
      expect(refsAfterCite).toHaveLength(1)
      expect(refsAfterCite[0]!.location).toEqual({
        resource: {
          kind: 'message',
          threadId: 'thread_a',
          messageId: SAMPLE_BLOCK.messageId,
        },
        revision: SAMPLE_BLOCK.revisionId,
      })

      const quotePin = resCard.querySelector<HTMLButtonElement>(
        '[data-slot="xanadu-reintroduce-placement"]',
      )!
      await act(async () => quotePin.click())
      const pin = useComposerReferences.getState().take().at(-1)
      expect(pin?.label).toBe('App-reported finding: Thermal model')
      expect(pin?.excerpt).toContain('App-reported finding: Pinned thermal response curve')

      // Explore interactively registers pending provenance and triggers callback.
      const exploreBtn = mounted.container.querySelector<HTMLButtonElement>(
        '[data-placement-id="place_thermal"] [data-action="explore-interactively"]',
      )!
      await act(async () => {
        exploreBtn.click()
      })
      expect(explored).toEqual(['place_thermal'])
      const pending = useXanaduInstrumentLinks
        .getState()
        .getPendingProvenance('thread_a')
      expect(pending?.blockId).toBe(SAMPLE_BLOCK.blockId)
      expect(pending?.placementId).toBe('place_thermal')
      expect(pending?.placementRevision).toBe(3)

      // Open in split calls startDiscussionFromSeeds and opens via useXanaduDock.
      const splitBtn = mounted.container.querySelector<HTMLButtonElement>(
        '[data-placement-id="place_thermal"] [data-action="open-discussion-split"]',
      )!
      await act(async () => {
        splitBtn.click()
      })
      await waitFor(() => dockedRequests.length === 1)
      expect(dockedRequests[0]).toEqual({
        discussionThreadId: 'thread_split_1',
        seedBlockId: SAMPLE_BLOCK.blockId,
      })
    } finally {
      useComposerReferences.setState({ references: [] })
      useXanaduInstrumentLinks.getState().reset()
      useXanaduDock.getState().reset()
      await mounted.unmount()
      restore()
    }
  })

  test('Xanadu 1.1: cross-pane curvilinear connector resolves a docked sibling instrument panel outside the workspace', async () => {
    useXanaduInstrumentLinks.getState().reset()
    useXanaduInstrumentLinks.getState().bindInstrument('thread_a', 'app_thermal_1', {
      blockId: SAMPLE_BLOCK.blockId,
      placementId: 'place_thermal',
    })

    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
        placements: [],
      }),
      'GET /api/xanadu/v1/threads/:threadId/observations': () => ({
        observations: [],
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
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
    })

    function CrossPaneProbe() {
      const surface = useXanaduSurface()
      return (
        <div
          data-block-id={SAMPLE_BLOCK.blockId}
          data-block-state="settled"
          onMouseEnter={() => surface.setActiveTraceBlockId(SAMPLE_BLOCK.blockId)}
        >
          Thermal mass delays peak.
        </div>
      )
    }

    const qc = makeQueryClient()
    const mounted = await render(
      <div className="flex">
        <QueryClientProvider client={qc}>
          <XanaduThreadWorkspaceView
            threadId="thread_a"
            threadTitle="Alpha thread"
            projectId="proj_1"
            settledBlocks={[SAMPLE_BLOCK]}
          >
            <CrossPaneProbe />
          </XanaduThreadWorkspaceView>
        </QueryClientProvider>
        <div data-xanadu-instrument-for={SAMPLE_BLOCK.blockId}>
          Docked thermal instrument
        </div>
      </div>,
    )

    try {
      const originEl = mounted.container.querySelector<HTMLElement>(
        `[data-block-id="${SAMPLE_BLOCK.blockId}"][data-block-state="settled"]`,
      )!
      const dockedEl = mounted.container.querySelector<HTMLElement>(
        `[data-xanadu-instrument-for="${SAMPLE_BLOCK.blockId}"]`,
      )!
      originEl.getBoundingClientRect = () => ({
        left: 80,
        top: 120,
        right: 320,
        bottom: 160,
        width: 240,
        height: 40,
        x: 80,
        y: 120,
        toJSON: () => ({}),
      })
      dockedEl.getBoundingClientRect = () => ({
        left: 640,
        top: 100,
        right: 1040,
        bottom: 600,
        width: 400,
        height: 500,
        x: 640,
        y: 100,
        toJSON: () => ({}),
      })

      await act(async () => {
        originEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      })

      const svg = await waitFor(() =>
        document.querySelector<SVGSVGElement>(
          'svg[data-slot="xanadu-trace-leader"][data-cross-pane="true"]',
        ),
      )
      expect(svg.getAttribute('data-for-block')).toBe(SAMPLE_BLOCK.blockId)
      expect(svg.getAttribute('class')).toContain('fixed')
      expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M.*C/)
    } finally {
      useXanaduInstrumentLinks.getState().reset()
      await mounted.unmount()
      restore()
    }
  })

  test('renders addressable hypotheses, experiment ledger, epistemic warrant badges, and non-committal layout proposal chip (Xanadu 1.1 Amended)', async () => {
    let refreshes = 0
    const quotes: string[] = []
    const acceptedProposals: string[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/xanadu/v1/threads/:threadId/placements': () => ({
        placements: [],
      }),
      'GET /api/xanadu/v1/blocks/:blockId/traces': () => ({ traces: [] }),
      'POST /api/xanadu/v1/lineage/traverse': () => ({
        seed: { resource: { kind: 'conversation', threadId: 'thread_x' } },
        steps: [],
        edges: [],
        truncated: false,
        snapshotMarker: '0',
        nodesVisited: 0,
        edgesVisited: 0,
      }),
      'GET /api/xanadu/v1/threads/:threadId/roster': () => ({
        threadId: 'thread_x',
        participants: [],
        activeFamilyCounts: {},
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'GET /api/xanadu/v1/threads/:threadId/observations': () => ({
        observations: [
          {
            observationId: 'obs_app',
            threadId: 'thread_x',
            source: {
              resource: {
                kind: 'graph-object',
                objectId: 'app_thermal',
                objectType: 'theorem.app',
              },
              revision: '2',
            },
            kind: 'finding_preserved',
            stratum: 'computational_result',
            warrant: 'app_reported',
            summary: 'Diminishing lag returns beyond 260 mm concrete',
            evidence: {
              inputSnapshot: { wallMm: 300 },
              units: { wallMm: 'mm' },
              assumptions: ['1D Fourier harmonic model'],
              hypothesisEvaluation: {
                hypothesisId: 'xanhyp_linear',
                stance: 'challenges',
              },
            },
            delivery: 'context_only',
            createdAtMs: 500,
          },
          {
            observationId: 'obs_verified',
            threadId: 'thread_x',
            source: {
              resource: {
                kind: 'graph-object',
                objectId: 'app_thermal',
                objectType: 'theorem.app',
              },
              revision: '2',
            },
            kind: 'finding_preserved',
            stratum: 'computational_result',
            warrant: 'authoritative_execution',
            summary: 'Server solver confirmed peak delay = 4.8 h',
            delivery: 'context_only',
            createdAtMs: 600,
          },
        ],
      }),
      'GET /api/xanadu/v1/threads/:threadId/hypotheses': () => ({
        hypotheses: [
          {
            hypothesisId: 'xanhyp_linear',
            threadId: 'thread_x',
            claim: 'Thermal mass delays indoor peak linearly with wall thickness',
            status: 'challenged',
            instrumentLocations: [
              {
                resource: {
                  kind: 'graph-object',
                  objectId: 'app_thermal',
                  objectType: 'theorem.app',
                },
              },
            ],
            supportingFindingIds: ['obs_verified'],
            challengingFindingIds: ['obs_app'],
            revision: 2,
          },
        ],
      }),
      'GET /api/xanadu/v1/threads/:threadId/experiments': () => ({
        experiments: [
          {
            experimentId: 'exp_brick_240',
            warrant: 'app_reported',
            threadId: 'thread_x',
            instrumentId: 'app_thermal',
            label: 'Brick 240mm',
            inputs: { wallMm: 240 },
            outputs: { lagHours: 4.8 },
            units: { wallMm: 'mm', lagHours: 'h' },
            executorKind: 'deterministic_program',
            createdAtMs: 400,
          },
        ],
      }),
    })

    const qc = makeQueryClient()
    const mounted = await render(
      <QueryClientProvider client={qc}>
        <XanaduThreadWorkspaceView
          threadId="thread_x"
          threadTitle="Thermal mass"
          projectId="proj_1"
          settledBlocks={[]}
          layoutProposal={{
            artifactId: 'art_thermal',
            documentId: 'app_thermal',
            title: 'Thermal Response Explorer',
          }}
          onActivityTranscriptChange={() => { refreshes++ }}
          onReintroduceIdea={(text) => quotes.push(text)}
          onAcceptLayoutProposal={(p) => acceptedProposals.push(p.artifactId)}
        >
          <div>Thread body</div>
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      const hypSection = await waitFor(() =>
        mounted.container.querySelector('[data-slot="xanadu-hypotheses"]'),
      )
      const hypItem = hypSection.querySelector(
        '[data-hypothesis-id="xanhyp_linear"][data-hypothesis-status="challenged"]',
      )
      expect(hypItem).not.toBeNull()
      expect(hypItem!.textContent).toContain('1 instrument')
      expect(hypItem!.textContent).toContain('1 supporting')
      expect(hypItem!.textContent).toContain('1 challenging')

      const expSection = await waitFor(() =>
        mounted.container.querySelector('[data-slot="xanadu-experiments"]'),
      )
      expect(expSection.textContent).toContain('Experiments (1)')
      expect(expSection.textContent).toContain('Brick 240mm')
      expect(expSection.textContent).toContain('App-reported')
      notifyProactiveRun('other-thread')
      expect(refreshes).toBe(0)
      notifyProactiveRun('thread_x')
      expect(refreshes).toBe(1)

      // Epistemic warrant badges clearly distinguish App-reported from Verified run.
      const appBadge = mounted.container.querySelector(
        '[data-slot="xanadu-warrant-badge"][data-warrant="app_reported"]',
      )
      const verifiedBadge = mounted.container.querySelector(
        '[data-slot="xanadu-warrant-badge"][data-warrant="authoritative_execution"]',
      )
      expect(appBadge?.textContent).toBe('App-reported')
      expect(verifiedBadge?.textContent).toBe('Verified run')

      const cite = mounted.container.querySelector<HTMLButtonElement>(
        '[data-observation-id="obs_app"] [data-action="cite-observation"]',
      )!
      await act(async () => cite.click())
      expect(useComposerReferences.getState().take().at(-1)?.label).toContain(
        'App-reported finding',
      )
      expect(quotes).toEqual([
        'App-reported finding: Diminishing lag returns beyond 260 mm concrete',
      ])

      // Non-committal layout proposal chip lets the user accept without hijacking layout.
      const proposal = mounted.container.querySelector(
        '[data-slot="xanadu-layout-proposal"]',
      )
      expect(proposal).not.toBeNull()
      const acceptBtn = proposal!.querySelector<HTMLButtonElement>(
        '[data-action="accept-layout-proposal"]',
      )!
      await act(async () => {
        acceptBtn.click()
      })
      expect(acceptedProposals).toEqual(['art_thermal'])

      // Opening a docked ArtifactPanel collapses the inline md:w-80 rail into a drawer toggle
      // so the main conversation column is never double-squeezed alongside a Dockview split.
      await act(async () => {
        useArtifactView.getState().open('art_thermal')
      })
      const drawerToggle = await waitFor(() =>
        mounted.container.querySelector<HTMLButtonElement>(
          '[data-slot="xanadu-margin-drawer-toggle"]',
        ),
      )
      expect(drawerToggle.getAttribute('aria-expanded')).toBe('false')
      expect(
        mounted.container.querySelector('[data-slot="xanadu-side-rail"]'),
      ).toBeNull()

      await act(async () => {
        drawerToggle.click()
      })
      const overlayRail = await waitFor(() =>
        mounted.container.querySelector<HTMLElement>(
          '[data-slot="xanadu-side-rail"][data-rail-presentation="drawer"]',
        ),
      )
      expect(overlayRail.className).toContain('absolute')
      expect(drawerToggle.getAttribute('aria-expanded')).toBe('true')
    } finally {
      useArtifactView.getState().reset()
      await mounted.unmount()
      restore()
    }
  })
})

test('deferred transcript refresh follows the thread that requested it', async () => {
  const calls: string[] = []
  function Probe({ id, busy }: { id: string; busy: boolean }) {
    const refresh = useTranscriptRefresh(
      id,
      busy,
      () => busy,
      () => {
        calls.push(id)
      },
      id,
    )
    return <button onClick={refresh}>Refresh</button>
  }
  const mounted = await render(<Probe id="a" busy />)
  const request = () =>
    act(async () => mounted.container.querySelector('button')!.click())
  try {
    await request()
    await mounted.rerender(<Probe id="b" busy={false} />)
    expect(calls).toEqual([])
    await mounted.rerender(<Probe id="b" busy />)
    await request()
    await mounted.rerender(<Probe id="a" busy />)
    await request()
    await mounted.rerender(<Probe id="b" busy={false} />)
    expect(calls).toEqual(['b'])
  } finally {
    await mounted.unmount()
  }
})

test('transcript refresh waits for the runtime remote id to catch up with the route', async () => {
  const calls: string[] = []
  function Probe({ runtime }: { runtime: string }) {
    const refresh = useTranscriptRefresh(
      'b',
      false,
      () => false,
      () => {
        calls.push(runtime)
      },
      runtime,
    )
    return <button onClick={refresh}>Refresh</button>
  }
  const mounted = await render(<Probe runtime="a" />)
  try {
    await act(async () => mounted.container.querySelector('button')!.click())
    expect(calls).toEqual([])
    await mounted.rerender(<Probe runtime="a" />)
    expect(calls).toEqual([])
    await mounted.rerender(<Probe runtime="b" />)
    expect(calls).toEqual(['b'])
  } finally {
    await mounted.unmount()
  }
})

test('a report callback captured before the conversation loads uses the current runtime', async () => {
  const calls: string[] = []
  let early!: () => void
  function Probe({ runtime }: { runtime: string }) {
    const refresh = useTranscriptRefresh(
      'b',
      false,
      () => runtime !== 'b',
      () => { calls.push(runtime) },
      runtime,
    )
    return <button onClick={() => { early = refresh }}>Capture</button>
  }
  const mounted = await render(<Probe runtime="a" />)
  try {
    await act(async () => mounted.container.querySelector('button')!.click())
    await mounted.rerender(<Probe runtime="b" />)
    await act(async () => { early(); early() })
    expect(calls).toEqual(['b'])
    await mounted.rerender(<Probe runtime="c" />)
    await act(async () => early())
    expect(calls).toEqual(['b'])
    await mounted.rerender(<Probe runtime="b" />)
    expect(calls).toEqual(['b', 'b'])
  } finally {
    await mounted.unmount()
  }
})

test('a new tenant reopens the workspace without prior choices, cached claims or instrument provenance', async () => {
  const { bootstrap } = await import('@/lib/theorem/client')
  const { xanaduKeys } = await import('@/lib/theorem/xanadu')
  let tenantId = 'one'
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ tenantId, principalId: 'same', csrfToken: 'token' }),
  })
  const client = makeQueryClient()
  const links = useXanaduInstrumentLinks.getState()
  await bootstrap()
  const key = xanaduKeys.hypotheses('same')
  client.setQueryData(key, [])
  links.bindInstrument('same', 'a', { artifactId: 'private' })
  links.setLayoutProposal('same', { artifactId: 'private', title: 'First' })
  const mounted = await render(
    <QueryClientProvider client={client}>
      <XanaduThreadWorkspaceView settledBlocks={[]} onNavigateThread={() => {}}>
        <input aria-label="Private draft" />
      </XanaduThreadWorkspaceView>
    </QueryClientProvider>,
  )
  try {
    const draft = () => mounted.container.querySelector<HTMLInputElement>('[aria-label="Private draft"]')!
    draft().value = 'Private'
    await act(async () => { await bootstrap(true) })
    expect(draft().value).toBe('Private')
    expect(client.getQueryData(xanaduKeys.hypotheses('same'))).toEqual([])
    expect(useXanaduInstrumentLinks.getState().getLink('same', 'a')).toBeDefined()
    tenantId = 'two'
    await act(async () => { await bootstrap(true) })
    expect(draft().value).toBe('')
    expect(client.getQueryData(xanaduKeys.hypotheses('same'))).toBeUndefined()
    expect(useXanaduInstrumentLinks.getState().getLink('same', 'a')).toBeUndefined()
    expect(useXanaduInstrumentLinks.getState().layoutProposalByThread).toEqual({})
  } finally {
    await mounted.unmount()
    client.clear()
    links.reset()
    restore()
  }
})
