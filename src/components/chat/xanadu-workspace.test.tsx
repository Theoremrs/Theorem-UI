import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, useEffect } from 'react'
import { render, waitFor } from '../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { ResponseBlock } from './response-blocks'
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

  test('directly addressing an active participant dispatches direct peer lane requests and non-invoking notes', async () => {
    const requests: string[] = []
    const contributions: string[] = []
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
            membershipId: 'mem_peer',
            tenantId: 't1',
            threadId: 'thread_a',
            participantId: 'peer-claude',
            displayName: 'Peer Claude',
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
          },
        ],
        activeFamilyCounts: { Claude: 1 },
      }),
      'GET /api/xanadu/v1/threads/:threadId/terminals': () => ({
        terminals: [],
      }),
      'POST /api/xanadu/v1/threads/:threadId/contributions': (_p, req) =>
        req.json().then((body) => {
          contributions.push(body.text)
          return {
            record: { messageId: 'm_note' },
            receipt: { receiptId: 'r_note', revision: 2 },
          }
        }),
      'POST /api/xanadu/v1/threads/:threadId/participants/:membershipId/request': (
        { membershipId },
        req,
      ) =>
        req.json().then((body) => {
          expect(membershipId).toBe('mem_peer')
          requests.push(body.text)
          return {
            lane: { laneId: 'lane_peer', participantId: 'peer-claude' },
            message: { messageId: 'm_req' },
            receipt: { receiptId: 'r_req', revision: 1 },
            run: { runId: 'run_peer' },
          }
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
        >
          <ProbeThread />
        </XanaduThreadWorkspaceView>
      </QueryClientProvider>,
    )

    try {
      const peerBtn = await waitFor(() =>
        Array.from(mounted.container.querySelectorAll('button')).find((b) =>
          b.textContent.includes('@Peer Claude'),
        ),
      )
      await act(async () => {
        peerBtn.click()
      })
      const input = await waitFor(() =>
        mounted.container.querySelector<HTMLInputElement>(
          '[data-slot="xanadu-direct-request"] input',
        ),
      )
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      await act(async () => {
        setter.call(input, 'Passive note for peer')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const noteBtn = mounted.container.querySelector<HTMLButtonElement>(
        '[data-slot="xanadu-post-contribution"]',
      )!
      await act(async () => {
        noteBtn.click()
      })
      await waitFor(() => contributions.length === 1)
      expect(contributions).toEqual(['Passive note for peer'])

      await act(async () => {
        setter.call(input, 'Direct question to peer')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const askBtn = mounted.container.querySelector<HTMLButtonElement>(
        '[data-slot="xanadu-send-direct-request"]',
      )!
      await act(async () => {
        askBtn.click()
      })
      await waitFor(() => requests.length === 1)
      expect(requests).toEqual(['Direct question to peer'])
    } finally {
      await mounted.unmount()
      restore()
    }
  })
})
