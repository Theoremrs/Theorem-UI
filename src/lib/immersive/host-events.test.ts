// SOURCING: bun:test over the host event adapter (host-events.ts), fed the
// shapes its producers give: an ExpansionOutcome from xanadu-expansion.ts and
// run-stream events as tailRun reads them. Envelopes go through the real
// projector (events.ts, work-projection.ts) and ending (ending.ts).
import { describe, expect, test } from 'bun:test'
import type { ExpansionOutcome } from '@/lib/theorem/xanadu-expansion'
import { parseEndingTable, selectEnding } from './ending'
import { OPAQUE_HANDLE } from './events'
import type { ImmersiveEvent } from './events'
import { createHostEventAdapter, runStatusOf } from './host-events'
import type { HostRunEvent } from './host-events'
import { createVisitorWorkProjector } from './work-projection'

const REAL_IDS = {
  operationId: '0b6f4f61-3f41-4d0c-8f0a-5d5d2a4c1e01',
  threadId: 'thread_8f2d',
  branchId: 'branch_51aa',
  messageId: 'msg_user_77',
  runId: 'run_c0ffee',
}

const dispatched = (
  ids: Partial<typeof REAL_IDS> = {},
  reused = false,
): ExpansionOutcome => {
  const at = { ...REAL_IDS, ...ids }
  return {
    status: 'dispatched',
    reused,
    record: {
      schema: 'theorem.xanadu-expansion/1',
      operationId: at.operationId,
      status: 'dispatched',
      seed: {
        kind: 'chat_message',
        threadId: 'thread_seed',
        messageId: 'msg_seed',
      },
      threadId: at.threadId,
      branchId: at.branchId,
      messageId: at.messageId,
      runId: at.runId,
      placement: { surface: 'immersive', slot: 'expand-here' },
      lineage: [],
    },
    receipt: {} as never,
    run: {} as never,
  }
}

const runEvent = (
  seq: number,
  sourceEventType: string,
  payload: Record<string, unknown> = {},
): HostRunEvent => ({
  seq,
  sourceEventType,
  payload,
})

/** Every string anywhere in a value. */
const strings = (value: unknown): Array<string> =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : []

/** A deterministic mint whose refs still look like the adapter's. */
const counter = () => {
  let next = 0
  return () => `ref-${(next++).toString(16).padStart(4, '0')}`
}

describe('the host event adapter', () => {
  test("a dispatched expansion is the person's branch and message, under its operation", () => {
    const adapter = createHostEventAdapter({ mint: counter() })
    const events = adapter.expansion(dispatched())
    expect(
      events.map((event) => [event.kind, event.origin, event.seq]),
    ).toEqual([
      ['branch.created', 'user', 1],
      ['message.admitted', 'user', 2],
    ])
    const [branch, message] = events
    expect(branch!.operationId).toBeDefined()
    expect(message!.operationId).toBe(branch!.operationId)
    expect(message!.refs.branch).toBe(branch!.refs.branch)
    expect(branch!.data).toEqual({ surface: 'immersive', slot: 'expand-here' })
    // A pending expansion has nothing to say yet; the same operation again says nothing new.
    expect(
      adapter.expansion({
        status: 'pending',
        operationId: REAL_IDS.operationId,
      }),
    ).toEqual([])
    expect(adapter.expansion(dispatched({}, true))).toEqual([])
  })

  test('no real ID leaves the adapter; the host alone resolves a ref', () => {
    const adapter = createHostEventAdapter()
    const events = [
      ...adapter.expansion(dispatched()),
      ...adapter.runEvent(REAL_IDS.runId, runEvent(1, 'CHAT.MESSAGE.PART')),
      ...adapter.runEvent(
        REAL_IDS.runId,
        runEvent(2, 'CHAT.MESSAGE.PERSISTED', {
          role: 'assistant',
          messageId: 'msg_reply_9',
        }),
      ),
      ...adapter.runEvent(REAL_IDS.runId, runEvent(3, 'RUN.CLOSED')),
    ]
    const leaked = new Set(strings(events))
    for (const id of [
      ...Object.values(REAL_IDS),
      'msg_reply_9',
      'thread_seed',
      'msg_seed',
    ])
      expect(leaked.has(id)).toBe(false)
    for (const event of events) {
      expect(event.workspace).toMatch(OPAQUE_HANDLE)
      for (const value of Object.values(event.refs))
        expect(value).toMatch(/^ref-[0-9a-f]{32}$/)
    }
    const [branch, message] = events
    expect(adapter.resolve(branch!.refs.branch!)).toEqual({
      role: 'branch',
      id: REAL_IDS.branchId,
    })
    expect(adapter.resolve(message!.refs.message!)).toEqual({
      role: 'message',
      id: REAL_IDS.messageId,
    })
    expect(adapter.resolve(branch!.operationId!)).toEqual({
      role: 'operation',
      id: REAL_IDS.operationId,
    })
    expect(adapter.resolve('ref-unknown')).toBeUndefined()
  })

  test("a run's status is the agent's, caused by the operation that dispatched it", () => {
    const adapter = createHostEventAdapter({ mint: counter() })
    const [branch] = adapter.expansion(dispatched())
    const running = adapter.runEvent(
      REAL_IDS.runId,
      runEvent(1, 'CHAT.MESSAGE.PART'),
    )
    expect(
      running.map((event) => [
        event.kind,
        event.origin,
        event.data,
        event.causationId,
      ]),
    ).toEqual([
      ['run.status', 'agent', { status: 'running' }, branch!.operationId],
    ])
    // The same status again, or a stream seq re-read after a reconnect, says nothing.
    expect(
      adapter.runEvent(REAL_IDS.runId, runEvent(2, 'CHAT.MESSAGE.PART')),
    ).toEqual([])
    expect(adapter.runEvent(REAL_IDS.runId, runEvent(1, 'RUN.CLOSED'))).toEqual(
      [],
    )
    adapter.runEvent(
      REAL_IDS.runId,
      runEvent(3, 'CHAT.MESSAGE.PERSISTED', {
        role: 'assistant',
        messageId: 'msg_reply_9',
      }),
    )
    const closed = adapter.runEvent(REAL_IDS.runId, runEvent(4, 'RUN.CLOSED'))
    expect(closed.map((event) => [event.kind, event.data])).toEqual([
      ['run.status', { status: 'completed' }],
      ['message.settled', {}],
    ])
    expect(closed[1]!.causationId).toBe(branch!.operationId)
    // A run the adapter never saw dispatched has no cause to name.
    const [other] = adapter.runEvent('run_other', runEvent(1, 'RUN.FAILED'))
    expect(other).toMatchObject({
      kind: 'run.status',
      data: { status: 'failed' },
    })
    expect(other!.causationId).toBeUndefined()
  })

  test('cancelled and interrupted runs end as the stream says, and settle nothing', () => {
    const adapter = createHostEventAdapter()
    adapter.runEvent(
      'run_a',
      runEvent(1, 'CHAT.MESSAGE.PERSISTED', {
        role: 'assistant',
        messageId: 'm_a',
      }),
    )
    expect(
      adapter
        .runEvent('run_a', runEvent(2, 'RUN.CANCELLED'))
        .map((event) => event.data),
    ).toEqual([{ status: 'cancelled' }])
    adapter.runEvent(
      'run_b',
      runEvent(1, 'OUTCOME.RECORDED', { interrupted: true }),
    )
    expect(
      adapter
        .runEvent('run_b', runEvent(2, 'RUN.CLOSED'))
        .map((event) => event.data),
    ).toEqual([{ status: 'failed' }])
  })

  test('seq rises by one per envelope in feeding order, and starts again in a new epoch', () => {
    const adapter = createHostEventAdapter({ epoch: 3 })
    const first = [
      ...adapter.expansion(dispatched()),
      ...adapter.runEvent(REAL_IDS.runId, runEvent(1, 'CHAT.MESSAGE.PART')),
      ...adapter.settled({ messageId: 'msg_x' }),
    ]
    expect(first.map((event) => [event.epoch, event.seq])).toEqual([
      [3, 1],
      [3, 2],
      [3, 3],
      [3, 4],
    ])
    expect(adapter.nextEpoch()).toBe(4)
    const [next] = adapter.expansion(
      dispatched({ operationId: 'op-2', branchId: 'branch_2', runId: 'run_2' }),
    )
    expect([next!.epoch, next!.seq]).toEqual([4, 1])
    // Refs outlive the epoch: the same real thing keeps its ref.
    expect(adapter.settled({ messageId: 'msg_x' })).toEqual([])
    expect(new Set(first.map((event) => event.workspace))).toEqual(
      new Set([adapter.workspace]),
    )
    expect(() => createHostEventAdapter({ epoch: -1 })).toThrow()
  })

  test('a readback replays as history, and history asks for no work', () => {
    const live = createHostEventAdapter()
    live.expansion(dispatched())
    // A reload: a fresh adapter rebuilds the scene from what the owners kept.
    const adapter = createHostEventAdapter()
    const replayed = adapter.replay({
      branches: [{ branchId: REAL_IDS.branchId }],
      messages: [
        {
          messageId: REAL_IDS.messageId,
          branchId: REAL_IDS.branchId,
          role: 'user',
          settled: true,
        },
        {
          messageId: 'msg_reply_9',
          branchId: REAL_IDS.branchId,
          role: 'assistant',
          settled: true,
        },
        { messageId: 'msg_reply_10', role: 'assistant', settled: false },
      ],
      runs: [
        { runId: REAL_IDS.runId, status: 'COMPLETED' },
        { runId: 'run_odd', status: 'mystery' },
      ],
    })
    expect(replayed.map((event) => [event.kind, event.origin])).toEqual([
      ['branch.created', 'replay'],
      ['message.admitted', 'replay'],
      ['message.settled', 'replay'],
      ['run.status', 'replay'],
    ])
    expect(replayed.map((event) => event.seq)).toEqual([1, 2, 3, 4])

    const asked: Array<ImmersiveEvent> = []
    const projector = createVisitorWorkProjector<string>({
      workspace: adapter.workspace,
      intents: (event) => {
        asked.push(event)
        return ['expand-again']
      },
    })
    for (const event of replayed)
      expect(projector.apply(event)).toMatchObject({
        status: 'applied',
        intents: [],
      })
    expect(asked).toEqual([])
    const { state } = projector.read()
    expect(state.branches).toHaveLength(1)
    expect(Object.values(state.runs).map((run) => run.status)).toEqual([
      'completed',
    ])
    const table = parseEndingTable({
      v: 1,
      default: 'quiet',
      rules: [
        { ending: 'branched', when: { atLeast: { branches: 1, settled: 1 } } },
      ],
    })
    if (!table.ok) throw new Error(table.issues.join('\n'))
    expect(selectEnding(state, table.table).ending).toBe('branched')

    // The same projector, now fed a live event, does produce its intent.
    const [live1] = adapter.expansion(
      dispatched({
        operationId: 'op-live',
        branchId: 'branch_live',
        runId: 'run_live',
      }),
    )
    expect(projector.apply(live1)).toMatchObject({
      status: 'applied',
      intents: ['expand-again'],
    })
  })

  test("live envelopes project in order into the visitor's work", () => {
    const adapter = createHostEventAdapter()
    const projector = createVisitorWorkProjector({
      workspace: adapter.workspace,
    })
    const events = [
      ...adapter.expansion(dispatched()),
      ...adapter.runEvent(REAL_IDS.runId, runEvent(1, 'CHAT.MESSAGE.PART')),
      ...adapter.runEvent(
        REAL_IDS.runId,
        runEvent(2, 'CHAT.MESSAGE.PERSISTED', {
          role: 'assistant',
          messageId: 'msg_reply_9',
        }),
      ),
      ...adapter.runEvent(REAL_IDS.runId, runEvent(3, 'RUN.CLOSED')),
    ]
    // Delivered out of order, they still fold in seq order.
    for (const event of [...events].reverse()) projector.apply(event)
    const view = projector.read()
    expect(view.cursor).toBe(events.length)
    expect(view.needsSnapshot).toBe(false)
    expect(Object.values(view.state.messages)).toEqual([
      { admitted: true, settled: false },
      { admitted: false, settled: true },
    ])
    expect(Object.values(view.state.runs).map((run) => run.status)).toEqual([
      'completed',
    ])
  })

  test("run snapshot statuses read as the projection's", () => {
    expect(runStatusOf('waiting_on_user')).toBe('waiting-on-user')
    expect(runStatusOf(' Canceled ')).toBe('cancelled')
    expect(runStatusOf('interrupted')).toBe('failed')
    expect(runStatusOf('closed')).toBe('completed')
    expect(runStatusOf('unheard-of')).toBeNull()
  })
})
