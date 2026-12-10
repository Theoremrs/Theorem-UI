import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  amendXanaduAnnotation,
  cancelExecutionLane,
  getThreadRoster,
  handoffTerminal,
  listActivityEvents,
  listBlockTraces,
  listThreadPlacements,
  listThreadTerminals,
  moveChatBlockPlacement,
  placeChatBlock,
  postActivityContribution,
  queryRlmGraph,
  registerTerminalPresence,
  requestParticipantReply,
  retractXanaduAnnotation,
  startDiscussionFromSeeds,
  traverseLineage,
  undoChatBlockPlacement,
  updateParticipantState,
  updateTerminalSignalAttention,
  XanaduActivityGap,
  XanaduActivityProjector,
} from './xanadu'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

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

describe('lib/theorem/xanadu native HTTP client', () => {
  test('sends CSRF, Idempotency-Key, and If-Match headers on placement create, move, and undo', async () => {
    const seen: {
      method: string
      path: string
      headers: Headers
      body: unknown
    }[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/placements': async (_params, request) => {
        const body = await request.json()
        seen.push({
          method: request.method,
          path: new URL(request.url).pathname,
          headers: request.headers,
          body,
        })
        return {
          record: {
            schema: 'theorem.chat/1',
            placementId: 'chatplace_1',
            tenantId: 't1',
            threadId: 'thread_a',
            surface: { kind: 'margin' },
            blockId: 'blk_1',
            revisionId: 'rev_1',
            sourceThreadId: 'thread_a',
            sourceMessageId: 'msg_1',
            ordinal: 0,
            state: { status: 'active' },
            revision: 1,
            createdAtMs: 100,
            updatedAtMs: 100,
          },
        }
      },
      'PATCH /api/xanadu/v1/placements/:placementId': async (
        _params,
        request,
      ) => {
        const body = await request.json()
        seen.push({
          method: request.method,
          path: new URL(request.url).pathname,
          headers: request.headers,
          body,
        })
        return {
          record: {
            placementId: 'chatplace_1',
            ordinal: 2,
            revision: 2,
            state: { status: 'active' },
          },
        }
      },
      'POST /api/xanadu/v1/placements/:placementId/undo': (
        _params,
        request,
      ) => {
        seen.push({
          method: request.method,
          path: new URL(request.url).pathname,
          headers: request.headers,
          body: null,
        })
        return {
          record: {
            placementId: 'chatplace_1',
            revision: 3,
            state: { status: 'undone', undoneAtMs: 200 },
          },
        }
      },
    })

    try {
      const created = await placeChatBlock({
        targetThreadId: 'thread_a',
        surface: { kind: 'margin' },
        sourceThreadId: 'thread_a',
        sourceMessageId: 'msg_1',
        blockId: 'blk_1',
        expectedRevisionId: 'rev_1',
      })
      expect(created.record.placementId).toBe('chatplace_1')

      const moved = await moveChatBlockPlacement('chatplace_1', 1, {
        newOrdinal: 2,
      })
      expect(moved.record.revision).toBe(2)

      const undone = await undoChatBlockPlacement('chatplace_1', 2)
      expect(undone.record.state.status).toBe('undone')

      expect(seen).toHaveLength(3)
      for (const req of seen) {
        expect(req.headers.get('x-csrf-token')).toBeTruthy()
        expect(req.headers.get('idempotency-key')).toBeTruthy()
      }
      expect(seen[1]?.headers.get('if-match')).toBe('1')
      expect(seen[2]?.headers.get('if-match')).toBe('2')
    } finally {
      restore()
    }
  })

  test('starts multi-parent discussion, updates participants, and runs terminal handoff/signals', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/discussions/from-seeds': async (
        _params,
        request,
      ) => {
        const body = (await request.json()) as {
          projectId: string
          seeds: unknown[]
        }
        expect(body.projectId).toBe('proj_1')
        expect(body.seeds).toHaveLength(2)
        return {
          record: {
            thread: { threadId: 'thread_new', title: 'Synthesis', revision: 1 },
            branch: { branchId: 'branch_1' },
            placements: [],
            lineage: [],
            parentThreadIds: ['thread_a', 'thread_b'],
          },
        }
      },
      'PATCH /api/xanadu/v1/participants/:membershipId/state': async (
        _params,
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('4')
        const body = (await request.json()) as { state: string }
        return {
          record: { membershipId: 'm_1', state: body.state, revision: 5 },
        }
      },
      'POST /api/xanadu/v1/terminals/:presenceId/handoff': async (
        _params,
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('2')
        const body = (await request.json()) as { newController: string }
        return {
          record: {
            presenceId: 'term_1',
            activeController: body.newController,
            revision: 3,
          },
        }
      },
      'PATCH /api/xanadu/v1/terminals/:presenceId/signals/:signalId': async (
        _params,
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('3')
        const body = (await request.json()) as { attention: { status: string } }
        return {
          record: {
            presenceId: 'term_1',
            revision: 4,
            signals: [{ signalId: 'sig_1', attention: body.attention }],
          },
        }
      },
      'POST /api/xanadu/v1/rlm/query': async (_params, request) => {
        const body = (await request.json()) as { operation: { op: string } }
        return { kind: 'ok', op: body.operation.op }
      },
    })

    try {
      const seeded = await startDiscussionFromSeeds({
        projectId: 'proj_1',
        seeds: [
          {
            kind: 'chat_block',
            threadId: 'thread_a',
            messageId: 'm1',
            blockId: 'b1',
            revisionId: 'r1',
          },
          {
            kind: 'chat_block',
            threadId: 'thread_b',
            messageId: 'm2',
            blockId: 'b2',
            revisionId: 'r2',
          },
        ],
      })
      expect(seeded.record.thread.threadId).toBe('thread_new')

      const muted = await updateParticipantState('m_1', 4, 'muted')
      expect(muted.record.state).toBe('muted')

      const handed = await handoffTerminal('term_1', 2, 'alice')
      expect(handed.record.activeController).toBe('alice')

      const resolved = await updateTerminalSignalAttention(
        'term_1',
        'sig_1',
        3,
        { status: 'resolved', by: 'alice', atMs: 1234 },
      )
      expect(resolved.record.revision).toBe(4)

      const rlm = await queryRlmGraph<{ kind: string; op: string }>({
        op: 'list_annotations',
      })
      expect(rlm.op).toBe('list_annotations')
    } finally {
      restore()
    }
  })

  test('degrades cleanly to empty collections when backend predates /api/xanadu/v1 (404)', async () => {
    const notFound = () => new Response('Not Found', { status: 404 })
    const restore = installFakeTheorem({
      'GET /api/xanadu/v1/threads/:threadId/placements': notFound,
      'GET /api/xanadu/v1/blocks/:blockId/traces': notFound,
      'POST /api/xanadu/v1/lineage/traverse': notFound,
      'GET /api/xanadu/v1/threads/:threadId/roster': notFound,
      'GET /api/xanadu/v1/threads/:threadId/terminals': notFound,
    })
    try {
      expect(await listThreadPlacements('t1')).toEqual([])
      expect(await listBlockTraces('b1')).toEqual([])
      expect(
        await traverseLineage({
          seed: { resource: { kind: 'conversation', threadId: 't1' } },
          direction: 'ancestors',
        }),
      ).toEqual({
        seed: { resource: { kind: 'conversation', threadId: 't1' } },
        steps: [],
        edges: [],
        truncated: false,
        snapshotMarker: '',
        nodesVisited: 0,
        edgesVisited: 0,
      })
      expect(await getThreadRoster('t1')).toEqual({
        threadId: 't1',
        participants: [],
        activeFamilyCounts: {},
      })
      expect(await listThreadTerminals('t1')).toEqual([])
    } finally {
      restore()
    }
  })

  test('dispatches passive contributions, direct peer lane requests, targeted cancel, event cursor replay, and terminal registration', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/threads/:threadId/contributions': (
        { threadId },
        request,
      ) =>
        request.json().then((body) => {
          expect(threadId).toBe('t1')
          expect(body).toEqual({
            text: 'Side observation',
            addressedParticipantId: 'peer-1',
          })
          return {
            record: { messageId: 'msg_obs' },
            receipt: { receiptId: 'r1', revision: 2 },
            event: {
              eventId: 'ev1',
              threadId: 't1',
              activitySeq: 1,
              kind: 'CONTRIBUTION.COMMITTED',
              payloadDigest: 'sha256:1',
            },
          }
        }),
      'POST /api/xanadu/v1/threads/:threadId/participants/:membershipId/request': (
        { threadId, membershipId },
        request,
      ) =>
        request.json().then((body) => {
          expect(threadId).toBe('t1')
          expect(membershipId).toBe('mem_1')
          expect(body).toEqual({ text: 'Check thermal peak' })
          return {
            lane: { laneId: 'lane_1', participantId: 'peer-1' },
            message: { messageId: 'msg_req' },
            receipt: { receiptId: 'r2', revision: 1 },
            run: { runId: 'run_peer_1' },
          }
        }),
      'POST /api/xanadu/v1/lanes/:laneId/cancel': ({ laneId }, request) =>
        request.json().then((body) => {
          expect(laneId).toBe('lane_1')
          expect(body).toEqual({ reason: 'stop lane' })
          return { record: { laneId: 'lane_1', state: 'cancelled' } }
        }),
      'GET /api/xanadu/v1/threads/:threadId/events': ({ threadId }) => ({
        threadId,
        events: [
          {
            eventId: 'ev2',
            threadId,
            activitySeq: 2,
            laneId: 'lane_1',
            kind: 'LANE.STARTED',
            payloadDigest: 'sha256:2',
            laneState: 'running',
          },
        ],
        latestSeq: 2,
        truncated: false,
      }),
      'POST /api/xanadu/v1/terminals/register': (_params, request) =>
        request.json().then((body) => {
          expect(body.sessionId).toBe('sess-9')
          expect(body.ptyId).toBe('pty-9')
          return {
            record: { presenceId: 'chatterm_9', revision: 1, ...body },
            receipt: { receiptId: 'r3', revision: 1 },
          }
        }),
    })
    try {
      const c = await postActivityContribution('t1', 'Side observation', 'peer-1')
      expect(c.event?.kind).toBe('CONTRIBUTION.COMMITTED')
      const r = await requestParticipantReply('t1', 'mem_1', 'Check thermal peak')
      expect(r.run.runId).toBe('run_peer_1')
      const x = await cancelExecutionLane('lane_1', 'stop lane')
      expect(x.record.state).toBe('cancelled')
      const ev = await listActivityEvents('t1', 1, 20)
      expect(ev.latestSeq).toBe(2)
      expect(ev.events[0]?.laneId).toBe('lane_1')
      const t = await registerTerminalPresence({
        sessionId: 'sess-9',
        ptyId: 'pty-9',
        cwd: '/repo',
        surface: { kind: 'main_thread', threadId: 't1' },
      })
      expect(t.record.presenceId).toBe('chatterm_9')
    } finally {
      restore()
    }
  })

  test('XanaduActivityProjector tracks independent lanes, detects gaps, resnapshots, and client supports annotation amend/retract', async () => {
    const projector = new XanaduActivityProjector('t1')
    projector.apply({
      eventId: 'e1',
      threadId: 't1',
      seq: 1,
      laneId: 'lane_a',
      participantId: 'peer-a',
      kind: 'LANE.STARTED',
      causalKey: 'c1',
      payload: { runId: 'run-a', modelId: 'claude', provider: 'anthropic' },
    })
    projector.apply({
      eventId: 'e2',
      threadId: 't1',
      seq: 2,
      kind: 'CONTRIBUTION.COMMITTED',
      causalKey: 'c2',
      payload: { messageId: 'm-note' },
    })
    expect(projector.cursor).toBe(2)
    expect(projector.transcriptTouches).toBe(1)
    expect(projector.lanes.get('lane_a')?.state).toBe('running')

    // Gap at seq 4 throws XanaduActivityGap without advancing cursor.
    expect(() =>
      projector.apply({
        eventId: 'e4',
        threadId: 't1',
        seq: 4,
        laneId: 'lane_a',
        kind: 'LANE.SETTLED',
        payload: { settledMessageId: 'm-reply' },
      }),
    ).toThrow(XanaduActivityGap)
    expect(projector.cursor).toBe(2)

    projector.resnapshot([
      {
        eventId: 'e1',
        threadId: 't1',
        seq: 1,
        laneId: 'lane_a',
        participantId: 'peer-a',
        kind: 'LANE.STARTED',
        payload: { runId: 'run-a' },
      },
      {
        eventId: 'e2',
        threadId: 't1',
        seq: 2,
        laneId: 'lane_a',
        participantId: 'peer-a',
        kind: 'LANE.SETTLED',
        payload: { settledMessageId: 'm-reply' },
      },
    ])
    expect(projector.cursor).toBe(2)
    expect(projector.lanes.get('lane_a')?.state).toBe('settled')
    expect(projector.lanes.get('lane_a')?.settledMessageId).toBe('m-reply')

    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'PATCH /api/xanadu/v1/annotations/:annotationId': (
        { annotationId },
        request,
      ) =>
        request.json().then((body) => {
          expect(annotationId).toBe('ann_1')
          expect(request.headers.get('if-match')).toBe('2')
          expect(body.annotationId).toBe('ann_1')
          expect(body.expectedRevision).toBe(2)
          expect(body.bodies[0].text).toBe('Updated document note')
          return {
            record: {
              annotationId: 'ann_1',
              revision: 3,
              author: { principalId: 'alice' },
              bodies: body.bodies,
              targets: [],
            },
          }
        }),
      'POST /api/xanadu/v1/annotations/:annotationId/retract': (
        { annotationId },
        request,
      ) =>
        request.json().then((body) => {
          expect(annotationId).toBe('ann_1')
          expect(request.headers.get('if-match')).toBe('3')
          expect(body).toEqual({ reason: 'obsolete' })
          return {
            record: {
              annotationId: 'ann_1',
              revision: 4,
              author: { principalId: 'alice' },
              bodies: [],
              targets: [],
            },
          }
        }),
    })
    try {
      const amended = await amendXanaduAnnotation(
        'ann_1',
        2,
        'Updated document note',
      )
      expect(amended.record.revision).toBe(3)
      const retracted = await retractXanaduAnnotation('ann_1', 3, 'obsolete')
      expect(retracted.record.revision).toBe(4)
    } finally {
      restore()
    }
  })
})
