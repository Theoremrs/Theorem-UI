import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import { act, useEffect } from 'react'
import type { ReactNode } from 'react'
import { render, waitFor } from '../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { bootstrap } from '@/lib/theorem/client'
import { Thread } from '../assistant-ui/elements/thread.aui'
import type { ResponseBlock } from './response-blocks'
import { TheoremPartRenderers } from './theorem-parts'
import { useXanaduSurface } from './xanadu-surface'
import { XanaduThreadWorkspaceView } from './xanadu-workspace'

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
      <button
        type="button"
        data-slot="probe-expand"
        onClick={() => surface.onExpandBlock?.(SAMPLE_BLOCK)}
      >
        Expand alpha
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
  test('keeps ordinary chat uncluttered when empty, opens drop zone on drag, pulls block into adjacent child thread, and supports placement undo', async () => {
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
      'POST /api/xanadu/v1/discussions/from-seeds': () => {
        const rec = {
          schema: 'theorem.chat/1',
          placementId: 'place_1',
          tenantId: 't1',
          threadId: 'thread_child',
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
        }
        placementsByThread.thread_child = [rec]
        return {
          record: {
            thread: {
              threadId: 'thread_child',
              title: 'Child thread',
              revision: 1,
            },
            branch: { branchId: 'b_child' },
            placements: [rec],
            lineage: [],
            parentThreadIds: ['thread_a'],
          },
        }
      },
      'POST /api/xanadu/v1/placements/:placementId/undo': (
        _params,
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('1')
        placementsByThread.thread_child = []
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

      // Pulling the settled block out creates a child thread and opens it alongside (no navigation away).
      const moveBtn = mounted.container.querySelector(
        '[data-slot="probe-move"]',
      ) as HTMLButtonElement
      await act(async () => {
        moveBtn.click()
      })

      await waitFor(() =>
        Boolean(
          mounted.container.querySelector('[data-placement-id="place_1"]') &&
          mounted.container.querySelector(
            '[data-slot="xanadu-side-thread-composer"]',
          ),
        ),
      )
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

      // Promoting the adjacent thread navigates to it in full view.
      const promoteBtn = mounted.container.querySelector(
        '[data-slot="xanadu-promote-side-thread"]',
      ) as HTMLButtonElement
      await act(async () => {
        promoteBtn.click()
      })
      expect(navigated).toEqual(['thread_child'])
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

  test('pointer drag never remounts children and drops into the right landing zone to open a child thread', async () => {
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
      'POST /api/xanadu/v1/discussions/from-seeds': () => {
        const rec = {
          schema: 'theorem.chat/1',
          placementId: 'place_drag',
          tenantId: 't1',
          threadId: 'thread_dragged',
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
        }
        placementsByThread.thread_dragged = [rec]
        return {
          record: {
            thread: {
              threadId: 'thread_dragged',
              title: 'Dragged thread',
              revision: 1,
            },
            branch: { branchId: 'b_dragged' },
            placements: [rec],
            lineage: [],
            parentThreadIds: ['thread_a'],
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
          mounted.container.querySelector(
            '[data-slot="xanadu-side-thread-header"][data-thread-id="thread_dragged"]',
          ),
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
      const moveBtn = mounted.container.querySelector(
        '[data-slot="probe-move"]',
      ) as HTMLButtonElement
      await act(async () => {
        moveBtn.click()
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
})

// ── Xanadu expansion (C1 / D5): one deliberate action, one expansion ───────

type ExpansionCall = { key: string | null; body: Record<string, unknown> }

const PENDING_JOURNAL = 'theorem.pending-expansions'

function expansionDispatched(
  call: ExpansionCall,
  threadId = 'thread_expanded',
  runId = 'run_x',
) {
  return Response.json(
    {
      record: {
        schema: 'theorem.xanadu-expansion/1',
        operationId: call.key,
        status: 'dispatched',
        seed: call.body.seed,
        threadId,
        branchId: `branch_${threadId}`,
        messageId: `chatmsg_${threadId}`,
        runId,
        placement: call.body.placement ?? null,
        lineage: [],
      },
      receipt: {
        receiptId: `rcpt_${call.key}`,
        schema: 'theorem.chat/1',
        operation: 'discussion.expand',
        requestHash: 'h',
        idempotencyKeyHash: 'k',
        resourceId: threadId,
        revision: 1,
        createdAtMs: 1,
        reused: false,
      },
      run: {
        schema: 'theorem.chat/1',
        runId,
        cursor: 0,
        streamUrl: '/s',
        commandUrl: '/c',
        requestId: 'req',
        reused: false,
      },
    },
    { status: 201 },
  )
}

function expansionRoutes(options: {
  calls: ExpansionCall[]
  answer: (call: ExpansionCall, index: number) => Response
  snapshots?: Record<string, () => Record<string, unknown>>
  onSeedDiscussion?: () => void
  extra?: FakeRoutes
}): FakeRoutes {
  return {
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
      participants: [],
      activeFamilyCounts: {},
    }),
    'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
      terminals: [],
    }),
    'GET /api/chat/v1/threads/:threadId': ({ threadId }) =>
      options.snapshots?.[threadId ?? '']?.() ?? {
        thread: {
          threadId,
          title: `Thread ${threadId}`,
          selectedBranchId: `b_${threadId}`,
          revision: 1,
        },
        branches: [],
        messages: [],
      },
    'POST /api/xanadu/v1/discussions/from-seeds': () => {
      options.onSeedDiscussion?.()
      return {
        record: {
          thread: { threadId: 'thread_child', title: 'Child', revision: 1 },
          branch: { branchId: 'b_child' },
          placements: [],
          lineage: [],
          parentThreadIds: ['thread_a'],
        },
      }
    },
    'POST /api/xanadu/v1/expansions': async (_params, request) => {
      const call = {
        key: request.headers.get('idempotency-key'),
        body: (await request.json()) as Record<string, unknown>,
      }
      options.calls.push(call)
      return options.answer(call, options.calls.length - 1)
    },
    ...options.extra,
  }
}

const SAMPLE_SEED = {
  kind: 'chat_block',
  threadId: 'thread_a',
  messageId: SAMPLE_BLOCK.messageId,
  blockId: SAMPLE_BLOCK.blockId,
  revisionId: SAMPLE_BLOCK.revisionId,
}

function workspace(children: ReactNode) {
  return (
    <QueryClientProvider client={makeQueryClient()}>
      <XanaduThreadWorkspaceView
        threadId="thread_a"
        threadTitle="Alpha thread"
        projectId="proj_1"
        settledBlocks={[SAMPLE_BLOCK]}
      >
        {children}
      </XanaduThreadWorkspaceView>
    </QueryClientProvider>
  )
}

const sideThreadOpen = (container: HTMLElement, threadId: string) =>
  container.querySelector(
    `[data-slot="xanadu-side-thread-header"][data-thread-id="${threadId}"]`,
  )

const press = (target: Element, selector: string) =>
  act(async () => {
    ;(target.querySelector(selector) as HTMLElement).click()
  })

describe('Xanadu expansion in the workspace', () => {
  test('a recovered discussion opens saved messages without a new run or a write control', async () => {
    const calls: ExpansionCall[] = []
    const restore = installFakeTheorem(
      expansionRoutes({
        calls,
        answer: (call) => expansionDispatched(call),
        snapshots: {
          recovered: () => ({
            thread: {
              threadId: 'recovered',
              title: 'Tower study',
              selectedBranchId: 'b',
              revision: 1,
            },
            branches: [],
            messages: [
              {
                messageId: 'm',
                role: 'assistant',
                parts: [
                  { type: 'text', payload: { text: 'Earlier measurement' } },
                ],
              },
            ],
          }),
        },
      }),
    )
    const mounted = await render(
      <QueryClientProvider client={makeQueryClient()}>
        <XanaduThreadWorkspaceView
          threadId="thread_a"
          projectId="proj_1"
          settledBlocks={[]}
          savedDiscussions={[
            { threadId: 'recovered', title: 'Tower study', readOnly: true },
          ]}
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )
    try {
      const { container } = mounted
      await press(container, 'nav[aria-label="Saved discussions"] button')
      await waitFor(() =>
        container.textContent?.includes('Earlier measurement'),
      )
      expect(
        container.querySelector('[data-slot="xanadu-side-thread-composer"]'),
      ).toBeNull()
      expect(calls).toHaveLength(0)
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('only a release on Expand here expands: a move-zone drop places, hover, Escape and cancel do nothing, and a native drop is one more action', async () => {
    const calls: ExpansionCall[] = []
    let seeded = 0
    const restore = installFakeTheorem(
      expansionRoutes({
        calls,
        answer: (call) => expansionDispatched(call),
        onSeedDiscussion: () => {
          seeded += 1
        },
      }),
    )
    const mounted = await render(workspace(<ProbeThread />))
    const { container } = mounted
    try {
      const ws = container.querySelector(
        '[data-slot="xanadu-workspace"]',
      ) as HTMLElement
      ws.getBoundingClientRect = () =>
        DOMRect.fromRect({ width: 1000, height: 800 })
      const target = () =>
        container.querySelector<HTMLElement>(
          '[data-slot="xanadu-expand-target"]',
        )
      const pointer = (type: string, x: number, y: number) =>
        act(async () => {
          window.dispatchEvent(
            new PointerEvent(type, { clientX: x, clientY: y }),
          )
        })
      // Start a drag and bring it over "Expand here" (top centre, clear of the move zone).
      const dragOverTarget = async () => {
        await press(container, '[data-slot="probe-pointer-drag"]')
        await pointer('pointermove', 500, 30)
        const el = target()
        expect(el).toBeTruthy()
        el!.getBoundingClientRect = () =>
          DOMRect.fromRect({ x: 400, y: 0, width: 200, height: 60 })
        await pointer('pointermove', 500, 30)
        expect(target()?.dataset.dragOver).toBe('true')
      }

      // Nothing offers to expand before a drag.
      expect(target()).toBeNull()

      // Hovering the target, then Escape: no request.
      await dragOverTarget()
      expect(
        container.querySelector('[data-slot="xanadu-drag-ghost"]')?.textContent,
      ).toContain('Release to expand into a new branch')
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      })
      expect(target()).toBeNull()

      // Hovering the target, then pointercancel: no request.
      await dragOverTarget()
      await act(async () => {
        window.dispatchEvent(new PointerEvent('pointercancel'))
      })
      expect(target()).toBeNull()

      // A drop on the move zone keeps placing, and never expands.
      await dragOverTarget()
      await pointer('pointermove', 850, 240)
      expect(target()?.dataset.dragOver).toBe('false')
      await pointer('pointerup', 850, 240)
      await waitFor(() => sideThreadOpen(container, 'thread_child'))
      expect(seeded).toBe(1)
      expect(calls).toHaveLength(0)

      // A release on "Expand here" is one expansion, and opens its branch.
      await dragOverTarget()
      await pointer('pointerup', 500, 30)
      await waitFor(() => sideThreadOpen(container, 'thread_expanded'))
      expect(calls).toHaveLength(1)
      expect(calls[0]!.key).toBeTruthy()
      expect(calls[0]!.body).toEqual({
        projectId: 'proj_1',
        seed: SAMPLE_SEED,
        placement: { surface: 'discussion' },
      })
      expect(seeded).toBe(1)

      // A native drag start shows the target but requests nothing; its drop
      // there is a new deliberate action with a new operation.
      await press(container, '[data-slot="probe-drag-start"]')
      expect(target()).toBeTruthy()
      expect(calls).toHaveLength(1)
      const drop = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(drop, 'dataTransfer', {
        value: {
          getData: () =>
            JSON.stringify({
              blockId: SAMPLE_BLOCK.blockId,
              revisionId: SAMPLE_BLOCK.revisionId,
              messageId: SAMPLE_BLOCK.messageId,
            }),
        },
      })
      await act(async () => {
        target()!.dispatchEvent(drop)
      })
      await waitFor(() => calls.length === 2)
      expect(calls[1]!.body.seed).toEqual(SAMPLE_SEED)
      expect(calls[1]!.key).not.toBe(calls[0]!.key)
      expect(seeded).toBe(1)
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('E on a settled block handle, the handle menu, and a stored user message each request exactly one expansion', async () => {
    const calls: ExpansionCall[] = []
    const restore = installFakeTheorem(
      expansionRoutes({
        calls,
        answer: (call) => expansionDispatched(call),
        snapshots: {
          thread_a: () => ({
            thread: {
              threadId: 'thread_a',
              title: 'Alpha',
              selectedBranchId: 'b_a',
              revision: 3,
            },
            branches: [],
            messages: [
              {
                schema: 'theorem.chat.message.v1',
                messageId: 'chatmsg_user_1',
                tenantId: 't1',
                threadId: 'thread_a',
                originBranchId: 'b_a',
                role: 'user',
                parts: [
                  { partId: 'u1', type: 'text', payload: { text: 'Why?' } },
                ],
                createdAtMs: 1,
              },
            ],
          }),
        },
      }),
    )
    const block = {
      blockId: 'chatblock_reply_0',
      revisionId: 'chatblockrev_reply_0',
      contentDigest: 'sha256:0',
      kind: 'paragraph',
      markdown: 'It settles because the claim is checked.',
      messageId: 'chatmsg_reply',
      partId: 'answer',
      position: 0,
    }
    const messages: ThreadMessageLike[] = [
      {
        id: 'chatmsg_user_1',
        role: 'user',
        content: [{ type: 'text', text: 'Why?' }],
      },
      // As the SDK maps a settled reply: its text part keeps the owner's part id.
      ...toAssistantMessages([
        {
          schema: 'theorem.chat.message.v1',
          messageId: 'chatmsg_reply',
          tenantId: 't1',
          threadId: 'thread_a',
          originBranchId: 'b_a',
          role: 'assistant',
          runId: 'run_0',
          createdAtMs: 2,
          parts: [
            {
              partId: 'answer',
              type: 'text',
              payload: { text: block.markdown, status: 'complete' },
            },
            {
              partId: 'chatmsg_reply:response_blocks',
              type: 'response_blocks',
              payload: { status: 'complete', blocks: [block] },
            },
          ],
        },
      ]),
      // Sent in this session: a local id Theorem has not stored under.
      {
        id: 'local_optimistic',
        role: 'user',
        content: [{ type: 'text', text: 'And then?' }],
      },
    ]
    function Harness() {
      const runtime = useExternalStoreRuntime({
        messages,
        isRunning: false,
        onNew: async () => {},
        convertMessage: (message: ThreadMessageLike) => message,
        adapters: {
          threadList: {
            threadId: 'thread_a',
            threads: [
              { status: 'regular', id: 'thread_a', remoteId: 'thread_a' },
            ],
          },
        },
      })
      return (
        <QueryClientProvider client={makeQueryClient()}>
          <AssistantRuntimeProvider runtime={runtime}>
            <TheoremPartRenderers />
            <XanaduThreadWorkspaceView
              threadId="thread_a"
              projectId="proj_1"
              settledBlocks={[block as ResponseBlock]}
            >
              <Thread autoFocus={false} />
            </XanaduThreadWorkspaceView>
          </AssistantRuntimeProvider>
        </QueryClientProvider>
      )
    }
    const mounted = await render(<Harness />)
    const { container } = mounted
    try {
      const handle = await waitFor(() =>
        container.querySelector<HTMLElement>(
          `[data-block-drag-handle="${block.blockId}"]`,
        ),
      )
      const blockSeed = {
        kind: 'chat_block',
        threadId: 'thread_a',
        messageId: block.messageId,
        blockId: block.blockId,
        revisionId: block.revisionId,
      }

      // E on the handle, with a key repeat behind it: one request.
      await act(async () => {
        handle.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'e', bubbles: true }),
        )
        handle.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'e',
            repeat: true,
            bubbles: true,
          }),
        )
      })
      await waitFor(() => sideThreadOpen(container, 'thread_expanded'))
      expect(calls).toHaveLength(1)
      expect(calls[0]!.body.seed).toEqual(blockSeed)

      // Only the stored user message offers the action, never the optimistic one.
      await waitFor(() =>
        container.querySelector('[data-slot="xanadu-expand-message"]'),
      )
      expect(
        container.querySelectorAll('[data-slot="xanadu-expand-message"]'),
      ).toHaveLength(1)
      await press(container, '[data-slot="xanadu-expand-message"]')
      await waitFor(() => calls.length === 2)
      expect(calls[1]!.body).toEqual({
        projectId: 'proj_1',
        seed: {
          kind: 'chat_message',
          threadId: 'thread_a',
          messageId: 'chatmsg_user_1',
        },
        placement: { surface: 'discussion' },
      })

      // A tap on the handle opens its actions; choosing Expand is one new action.
      await act(async () => {
        handle.click()
      })
      expect(calls).toHaveLength(2)
      await press(container, '[data-slot="xanadu-expand-block"]')
      await waitFor(() => calls.length === 3)
      expect(calls[2]!.body.seed).toEqual(blockSeed)
      expect(new Set(calls.map((call) => call.key)).size).toBe(3)
      expect(
        container.querySelector('[data-slot="xanadu-block-actions"]'),
      ).toBeNull()
    } finally {
      await mounted.unmount()
      restore()
    }
  })

  test('a pending expansion offers Resume with the same operation; repeating the action reuses it, a new action mints another, and another identity is never offered', async () => {
    window.sessionStorage.setItem(
      PENDING_JOURNAL,
      JSON.stringify({
        op_mallory: {
          operationId: 'op_mallory',
          body: JSON.stringify({
            projectId: 'proj_1',
            seed: SAMPLE_SEED,
            placement: { surface: 'discussion' },
          }),
          owner: { tenantId: 't1', principalId: 'mallory' },
          savedAtMs: 1,
        },
      }),
    )
    const calls: ExpansionCall[] = []
    const restore = installFakeTheorem(
      expansionRoutes({
        calls,
        answer: (call, index) =>
          index < 2
            ? Response.json(
                {
                  code: 'xanadu_expansion_pending',
                  threadId: 'thread_pending',
                },
                { status: 202 },
              )
            : expansionDispatched(call),
      }),
    )
    await bootstrap(true)
    const mounted = await render(workspace(<ProbeThread />))
    const { container } = mounted
    const pendingRows = () =>
      Array.from(
        container.querySelectorAll<HTMLElement>(
          '[data-slot="xanadu-expansion-pending"]',
        ),
      )
    try {
      // Another identity's saved expansion is not offered: chat stays uncluttered.
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(pendingRows()).toHaveLength(0)
      expect(
        container.querySelector('[data-slot="xanadu-side-rail"]'),
      ).toBeNull()

      // A double activation while on its way is one request.
      await act(async () => {
        const expand = container.querySelector<HTMLElement>(
          '[data-slot="probe-expand"]',
        )!
        expand.click()
        expand.click()
      })
      await waitFor(() => pendingRows().length === 1)
      expect(calls).toHaveLength(1)
      const first = calls[0]!.key
      expect(first).not.toBe('op_mallory')
      expect(pendingRows()[0]!.dataset.operationId).toBe(first!)

      // The same action again, while pending, continues the same operation.
      await press(container, '[data-slot="probe-expand"]')
      await waitFor(() => calls.length === 2 && pendingRows().length === 1)
      expect(calls[1]!.key).toBe(first)

      // Resume replays the same operation and body, and opens the branch.
      await press(container, '[data-slot="xanadu-expansion-resume"]')
      await waitFor(() => sideThreadOpen(container, 'thread_expanded'))
      expect(calls).toHaveLength(3)
      expect(calls[2]!.key).toBe(first)
      expect(calls[2]!.body).toEqual(calls[0]!.body)
      await waitFor(() => pendingRows().length === 0)

      // Settled, so the next activation is a new deliberate action.
      await press(container, '[data-slot="probe-expand"]')
      await waitFor(() => calls.length === 4)
      expect(calls[3]!.key).not.toBe(first)
      expect(calls[3]!.key).not.toBe('op_mallory')

      // The other identity's entry is still there, untouched.
      expect(window.sessionStorage.getItem(PENDING_JOURNAL)).toContain(
        'op_mallory',
      )
    } finally {
      await mounted.unmount()
      restore()
      window.sessionStorage.removeItem(PENDING_JOURNAL)
    }
  })

  test('a refusal reads as a named reason, and a running expansion stops through the existing run cancel', async () => {
    const calls: ExpansionCall[] = []
    const cancelled: string[] = []
    const restore = installFakeTheorem(
      expansionRoutes({
        calls,
        answer: (call, index) =>
          index === 0
            ? Response.json(
                { code: 'xanadu_seed_revision_stale', title: 'Stale' },
                { status: 409 },
              )
            : expansionDispatched(call, 'thread_expanded', 'run_live'),
        snapshots: {
          thread_expanded: () => ({
            thread: {
              threadId: 'thread_expanded',
              title: 'Expanded',
              selectedBranchId: 'b_x',
              revision: 2,
            },
            branches: [],
            messages: [],
            ...(cancelled.length ? {} : { liveRun: { runId: 'run_live' } }),
          }),
        },
        extra: {
          'POST /api/chat/v1/runs/:runId/cancel': ({ runId }) => {
            cancelled.push(runId ?? '')
            return {}
          },
        },
      }),
    )
    const mounted = await render(workspace(<ProbeThread />))
    const { container } = mounted
    try {
      await press(container, '[data-slot="probe-expand"]')
      const refused = await waitFor(() =>
        container.querySelector('[data-expansion-state="refused"]'),
      )
      expect(refused.textContent).toContain('changed after you picked it up')
      expect(
        container.querySelector('[data-slot="xanadu-side-thread-header"]'),
      ).toBeNull()
      expect(window.sessionStorage.getItem(PENDING_JOURNAL)).toBeNull()

      await press(container, '[data-slot="probe-expand"]')
      await waitFor(() => sideThreadOpen(container, 'thread_expanded'))
      const stop = await waitFor(() =>
        container.querySelector<HTMLElement>(
          '[data-slot="xanadu-expansion-cancel"]',
        ),
      )
      await act(async () => {
        stop.click()
      })
      await waitFor(() =>
        container.querySelector('[data-expansion-state="cancelled"]'),
      )
      expect(cancelled).toEqual(['run_live'])
      expect(calls).toHaveLength(2)
    } finally {
      await mounted.unmount()
      restore()
    }
  })
})
