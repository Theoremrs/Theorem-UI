import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { bootstrap, captureReportOwner } from './client'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  amendXanaduAnnotation,
  cancelExecutionLane,
  createThreadHypothesis,
  getThreadRoster,
  handoffTerminal,
  linkPlacementInstrument,
  listActivityEvents,
  listBlockTraces,
  listThreadExperiments,
  listThreadHypotheses,
  listThreadObservations,
  listThreadPlacements,
  listThreadTerminals,
  moveChatBlockPlacement,
  placeChatBlock,
  placeResourceOnThread,
  describeRequestRefusal,
  listLaneApprovals,
  postActivityRequest,
  queryRlmGraph,
  recordEnvironmentObservation,
  recordThreadExperiments,
  registerTerminalPresence,
  retractXanaduAnnotation,
  startActivityFromResource,
  startDiscussionFromSeeds,
  traverseLineage,
  undoChatBlockPlacement,
  updateHypothesis,
  updateParticipantState,
  updateTerminalSignalAttention,
  XanaduActivityGap,
  XanaduActivityProjector,
  xanaduKeys,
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

  test('dispatches targeted cancel, event cursor replay, and terminal registration', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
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

  test('supports environment observations, generalized resource placements, instrument linking, and 404 observation fallback', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/threads/:threadId/observations': async (
        { threadId },
        request,
      ) => {
        expect(threadId).toBe('t1')
        expect(request.headers.get('x-csrf-token')).toBeTruthy()
        expect(request.headers.get('idempotency-key')).toBeTruthy()
        const body = await request.json()
        expect(body.kind).toBe('finding_preserved')
        expect(body.delivery).toBe('context_only')
        return {
          record: {
            observationId: 'obs_1',
            threadId: 't1',
            ...body,
            createdAtMs: 12345,
          },
        }
      },
      'GET /api/xanadu/v1/threads/:threadId/observations': ({ threadId }) => {
        if (threadId === 'missing') return new Response('Not Found', { status: 404 })
        return {
          observations: [
            {
              observationId: 'obs_1',
              threadId,
              source: {
                resource: {
                  kind: 'graph-object',
                  objectId: 'app_1',
                  objectType: 'theorem.app',
                },
                revision: '2',
              },
              kind: 'finding_preserved',
              summary: 'Peak delayed by 4.8 h',
              state: { wallThicknessMm: 240 },
              delivery: 'context_only',
              createdAtMs: 12345,
            },
          ],
        }
      },
      'POST /api/xanadu/v1/placements': async (_params, request) => {
        const body = await request.json()
        expect(body.resourceLocation.resource.objectId).toBe('app_1')
        return {
          record: {
            schema: 'theorem.chat/1',
            placementId: 'place_res_1',
            tenantId: 't1',
            threadId: body.targetThreadId,
            surface: body.surface,
            blockId: '',
            revisionId: '',
            sourceThreadId: body.targetThreadId,
            sourceMessageId: '',
            ordinal: 0,
            state: { status: 'active' },
            revision: 1,
            createdAtMs: 100,
            updatedAtMs: 100,
            resourceLocation: body.resourceLocation,
            selectionSnapshot: body.selectionSnapshot,
            linkedInstrument: body.linkedInstrument,
          },
        }
      },
      'PATCH /api/xanadu/v1/placements/:placementId': async (
        { placementId },
        request,
      ) => {
        expect(placementId).toBe('place_res_1')
        expect(request.headers.get('if-match')).toBe('1')
        const body = await request.json()
        expect(body.linkedInstrument.resource.objectId).toBe('app_2')
        return {
          record: {
            placementId: 'place_res_1',
            revision: 2,
            linkedInstrument: body.linkedInstrument,
            state: { status: 'active' },
          },
        }
      },
    })

    try {
      await bootstrap()
      const obs = await recordEnvironmentObservation('t1', {
        source: {
          resource: {
            kind: 'graph-object',
            objectId: 'app_1',
            objectType: 'theorem.app',
          },
          revision: '2',
        },
        kind: 'finding_preserved',
        summary: 'Peak delayed by 4.8 h',
        state: { wallThicknessMm: 240 },
        delivery: 'context_only',
      }, captureReportOwner())
      expect(obs?.record.observationId).toBe('obs_1')

      const list = await listThreadObservations('t1')
      expect(list).toHaveLength(1)
      expect(list[0]!.summary).toBe('Peak delayed by 4.8 h')
      expect(await listThreadObservations('missing')).toEqual([])

      const placed = await placeResourceOnThread({
        targetThreadId: 't1',
        surface: { kind: 'margin' },
        resourceLocation: {
          resource: {
            kind: 'graph-object',
            objectId: 'app_1',
            objectType: 'theorem.app',
          },
          revision: '2',
        },
        selectionSnapshot: {
          title: 'Thermal model',
          excerpt: 'Peak delayed by 4.8 h',
          state: { wallThicknessMm: 240 },
        },
      })
      expect(placed.record.placementId).toBe('place_res_1')

      const linked = await linkPlacementInstrument('place_res_1', 1, {
        resource: {
          kind: 'graph-object',
          objectId: 'app_2',
          objectType: 'theorem.app',
        },
        revision: '3',
      })
      expect(linked.record.revision).toBe(2)
    } finally {
      restore()
    }
  })

  test('supports resource-originated activities, addressable hypotheses, experiment ledger, and 404 fallbacks (Xanadu 1.1 Amended)', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/activities/from-resource': async (_p, request) => {
        const body = (await request.json()) as {
          title?: string
          originResource: { resource: { kind: string; objectId: string } }
          initialHypothesis?: { claim: string }
        }
        expect(body.originResource.resource.objectId).toBe('doc_courtyard')
        expect(request.headers.get('x-csrf-token')).toBeTruthy()
        return {
          record: {
            discussion: {
              thread: {
                threadId: 'thread_origin_1',
                title: body.title ?? 'Courtyard study',
                revision: 1,
              },
              branch: { branchId: 'branch_1' },
              placements: [],
              lineage: [],
              parentThreadIds: [],
            },
            originResource: body.originResource,
            initialHypothesis: body.initialHypothesis
              ? {
                  hypothesisId: 'xanhyp_1',
                  threadId: 'thread_origin_1',
                  claim: body.initialHypothesis.claim,
                  status: 'proposed',
                  revision: 1,
                }
              : undefined,
          },
        }
      },
      'POST /api/xanadu/v1/threads/:threadId/hypotheses': async (
        { threadId },
        request,
      ) => {
        const body = (await request.json()) as { claim: string }
        return {
          record: {
            hypothesisId: 'xanhyp_2',
            threadId,
            claim: body.claim,
            status: 'proposed',
            revision: 1,
          },
        }
      },
      'GET /api/xanadu/v1/threads/:threadId/hypotheses': ({ threadId }) => {
        if (threadId === 'missing') return new Response('Not Found', { status: 404 })
        return {
          hypotheses: [
            {
              hypothesisId: 'xanhyp_2',
              threadId,
              claim: 'Thermal mass delays peak linearly',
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
              challengingFindingIds: ['obs_diminishing'],
              revision: 2,
            },
          ],
        }
      },
      'PATCH /api/xanadu/v1/hypotheses/:hypothesisId': async (
        { hypothesisId },
        request,
      ) => {
        expect(request.headers.get('if-match')).toBe('1')
        const body = (await request.json()) as {
          status?: string
          evaluateFinding?: { findingId: string; stance: string }
        }
        return {
          record: {
            hypothesisId,
            threadId: 'thread_origin_1',
            claim: 'Thermal mass delays peak linearly',
            status: body.status ?? 'challenged',
            challengingFindingIds: body.evaluateFinding
              ? [body.evaluateFinding.findingId]
              : [],
            revision: 2,
          },
        }
      },
      'POST /api/xanadu/v1/threads/:threadId/experiments': async (
        { threadId },
        request,
      ) => {
        const body = (await request.json()) as {
          experiments?: Array<{ label?: string; inputs: Record<string, unknown>; outputs: Record<string, unknown> }>
        }
        return {
          records: (body.experiments ?? []).map((entry, idx) => ({
            ...entry,
            experimentId: `exp_${idx + 1}`,
            threadId,
            createdAtMs: 1000 + idx,
          })),
        }
      },
      'GET /api/xanadu/v1/threads/:threadId/experiments': (
        { threadId },
        request,
      ) => {
        if (threadId === 'missing') return new Response('Not Found', { status: 404 })
        const instrumentId = new URL(request.url).searchParams.get('instrumentId')
        return {
          experiments: [
            {
              experimentId: 'exp_1',
              threadId,
              instrumentId: instrumentId ?? 'app_thermal',
              label: 'Concrete 240mm',
              inputs: { wallMm: 240 },
              outputs: { lagHours: 4.8 },
              units: { wallMm: 'mm', lagHours: 'h' },
              createdAtMs: 1000,
            },
          ],
        }
      },
    })

    try {
      const originated = await startActivityFromResource({
        projectId: 'proj_1',
        title: 'Courtyard study',
        originResource: {
          resource: {
            kind: 'graph-object',
            objectType: 'document',
            objectId: 'doc_courtyard',
          },
          revision: 1,
        },
        initialHypothesis: {
          claim: 'Courtyard H/W ratio >= 1.2 keeps afternoon floor shade >= 70%',
        },
      })
      expect(originated.record.discussion.thread.threadId).toBe('thread_origin_1')
      expect(originated.record.initialHypothesis?.hypothesisId).toBe('xanhyp_1')

      const createdHyp = await createThreadHypothesis('thread_origin_1', {
        claim: 'Thermal mass delays peak linearly',
        assumptions: ['1D sinusoidal ambient'],
      })
      expect(createdHyp.record.hypothesisId).toBe('xanhyp_2')

      const patchedHyp = await updateHypothesis('xanhyp_2', 1, {
        status: 'challenged',
        evaluateFinding: { findingId: 'obs_diminishing', stance: 'challenges' },
      })
      expect(patchedHyp.record.status).toBe('challenged')
      expect(patchedHyp.record.revision).toBe(2)

      const hyps = await listThreadHypotheses('thread_origin_1')
      expect(hyps).toHaveLength(1)
      expect(await listThreadHypotheses('missing')).toEqual([])

      const expRes = await recordThreadExperiments('thread_origin_1', {
        experiments: [
          {
            label: 'Concrete 240mm',
            inputs: { wallMm: 240 },
            outputs: { lagHours: 4.8 },
            units: { wallMm: 'mm', lagHours: 'h' },
            executorKind: 'deterministic_program',
          },
        ],
      }, captureReportOwner())
      expect(expRes?.records).toHaveLength(1)

      const exps = await listThreadExperiments('thread_origin_1', 'app_thermal')
      expect(exps).toHaveLength(1)
      expect(exps[0]!.instrumentId).toBe('app_thermal')
      expect(await listThreadExperiments('missing')).toEqual([])

      expect(xanaduKeys.hypotheses('t1')).toEqual(['xanadu', expect.any(Number), 'hypotheses', 't1'])
      expect(xanaduKeys.experiments('t1', 'app_1')).toEqual([
        'xanadu',
        expect.any(Number),
        'experiments',
        't1',
        'app_1',
      ])
    } finally {
      restore()
    }
  })
})

describe('postActivityRequest (the one recipient route)', () => {
  const route = 'POST /api/xanadu/v1/threads/:threadId/requests'

  test('sends text, audience and respondents as the server reads them, with the caller\'s idempotency key', async () => {
    const seen: { body: unknown; key: string | null; csrf: string | null }[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      [route]: (_p, request) =>
        request.json().then((body) => {
          seen.push({
            body,
            key: request.headers.get('Idempotency-Key'),
            csrf: request.headers.get('X-CSRF-Token'),
          })
          return new Response(
            JSON.stringify({
              contribution: { messageId: 'm1', record: {}, receipt: {}, replayed: false },
              audience: { kind: 'activity' },
              respondents: ['a'],
              requests: [{ participantId: 'a', membershipId: 'ma', status: 202, body: {} }],
            }),
            { status: 202, headers: { 'content-type': 'application/json' } },
          )
        }),
    })
    try {
      const out = await postActivityRequest(
        't1',
        {
          text: 'Check this',
          audience: { kind: 'participants', participantIds: ['a', 'b'] },
          respondents: ['a'],
        },
        'key-1',
      )
      expect(seen).toEqual([
        {
          body: {
            text: 'Check this',
            audience: { kind: 'participants', participantIds: ['a', 'b'] },
            respondents: ['a'],
          },
          key: 'key-1',
          csrf: 'csrf_test_token',
        },
      ])
      expect(out.requests[0]?.status).toBe(202)
    } finally {
      restore()
    }
  })

  test('a request from a margin note carries that note\'s placementId, and one from the conversation carries none', async () => {
    const bodies: Record<string, unknown>[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      [route]: (_p, request) =>
        request.json().then((body) => {
          bodies.push(body)
          return new Response(
            JSON.stringify({
              contribution: { messageId: 'm1', record: {}, receipt: {}, replayed: false },
              audience: { kind: 'activity' },
              respondents: ['a'],
              requests: [{ participantId: 'a', membershipId: 'ma', status: 202, body: {} }],
            }),
            { status: 202, headers: { 'content-type': 'application/json' } },
          )
        }),
    })
    try {
      const input = { text: 'Look', audience: { kind: 'activity' as const }, respondents: ['a'] }
      await postActivityRequest('t1', { ...input, placementId: 'place_9' }, 'k1')
      await postActivityRequest('t1', input, 'k2')
      expect(bodies[0]).toEqual({ ...input, placementId: 'place_9' })
      expect('placementId' in bodies[1]!).toBe(false)
    } finally {
      restore()
    }
  })

  test('a total refusal throws an error that describeRequestRefusal turns into a sentence', async () => {
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      [route]: () =>
        new Response(
          JSON.stringify({ code: 'xanadu_respondent_outside_audience' }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    })
    try {
      const error = await postActivityRequest(
        't1',
        { text: 'x', audience: { kind: 'activity' }, respondents: [] },
        'k',
      ).then(
        () => null,
        (e: unknown) => e,
      )
      expect(error).not.toBeNull()
      expect(describeRequestRefusal(error)).toMatch(/private/i)
    } finally {
      restore()
    }
  })

  test('names every refusal code the route can return', () => {
    for (const code of [
      'xanadu_empty_request',
      'xanadu_invalid_idempotency_key',
      'xanadu_too_many_respondents',
      'xanadu_invalid_recipient',
      'xanadu_respondent_outside_audience',
      'xanadu_budget_or_policy_refused',
    ]) {
      const text = describeRequestRefusal({ code })
      expect(text).not.toBe(code)
      expect(text.endsWith('.')).toBe(true)
    }
  })

  test('a per-lane problem with an unlisted code is described by its title', () => {
    // The server's problem body is {type, title, status, code, correlationId, detail?}.
    const lane = {
      type: '/problems/xanadu_participant_inactive',
      title: 'Participant is muted or has left',
      status: 409,
      code: 'xanadu_participant_inactive',
      correlationId: 'cid-1',
    }
    expect(describeRequestRefusal(lane)).toBe('Participant is muted or has left')
  })
})

describe('listLaneApprovals (a lane run asking for permission)', () => {
  const approvalPart = (approvalId: string, status: string, extra = {}) => ({
    payload: {
      part: {
        type: 'tool_approval',
        partId: approvalId,
        approvalId,
        toolCallId: `call_${approvalId}`,
        toolName: 'activity_post',
        summary: 'Choose an option for activity_post',
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: 'Allow once' },
          { optionId: 'reject-once', kind: 'reject_once', name: 'Reject' },
        ],
        risk: 'external_agent_declared',
        status,
        ...extra,
      },
    },
  })
  const event = (seq: number, body: { payload: Record<string, unknown> }) => ({
    schema: 'theorem.chat/1',
    runId: 'run_lane_1',
    seq,
    kind: 'CHAT.MESSAGE.PART',
    sourceEventType: 'CHAT.MESSAGE.PART',
    stateHashAfter: 'h',
    idempotencyKey: `k${seq}`,
    ...body,
  })

  test('returns only the approvals still awaiting an answer, reading every page of the run', async () => {
    const afterSeqs: (string | null)[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'GET /api/chat/v1/runs/:runId': (params, request) => {
        expect(params.runId).toBe('run_lane_1')
        const after = new URL(request.url).searchParams.get('after_seq')
        afterSeqs.push(after)
        const first = after === null || after === '0'
        return {
          schema: 'theorem.chat/1',
          runId: 'run_lane_1',
          threadId: 't1',
          status: 'running',
          terminal: false,
          actor: null,
          undeliveredMessages: [],
          ...(first
            ? {
                events: [
                  event(1, approvalPart('appr_answered', 'requires_action')),
                  event(2, approvalPart('appr_open', 'requires_action')),
                ],
                nextAfterSeq: 2,
                hasMore: true,
              }
            : {
                events: [
                  event(3, { payload: { part: { type: 'text', text: 'hi' } } }),
                  event(
                    4,
                    approvalPart('appr_answered', 'complete', { approved: true }),
                  ),
                ],
                nextAfterSeq: 4,
                hasMore: false,
              }),
        }
      },
    })
    try {
      const open = await listLaneApprovals('run_lane_1')
      expect(open.map((a) => a.approvalId)).toEqual(['appr_open'])
      expect(open[0]!.toolCallId).toBe('call_appr_open')
      expect(open[0]!.toolName).toBe('activity_post')
      expect(open[0]!.options.map((o) => o.kind)).toEqual([
        'allow_once',
        'reject_once',
      ])
      expect(afterSeqs.slice(1)).toEqual(['2'])
    } finally {
      restore()
    }
  })
})
