// SOURCING: none — bun:test over ./conversation with a stub runtime shaped like assistant-ui's AssistantRuntime (thread and threads), no network

import { describe, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { retryRunInput, useRunInputs } from '@/lib/theorem/run-input-store'
import type { InputReceipt } from '@/lib/theorem/run-input'
import { createConversation, snapshotMessage } from './conversation'
import {
  StubRuntime,
  approvalPart,
  assistant,
  bindThreadInputs,
  createMemoryStorage,
  userInputPart,
} from './test-runtime'
import type { ConversationServices, ConversationSnapshot } from './conversation'

/** A send crosses a network boundary and the thread is read again; no timers are owed. */
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function setup(overrides: Partial<ConversationServices> = {}) {
  const stub = new StubRuntime()
  const answers: unknown[] = []
  const inputs: unknown[] = []
  const services: ConversationServices = {
    answerApproval: async (r) => {
      answers.push(r)
    },
    sendInput: async (r) => {
      inputs.push(r)
      return {
        inputId: `in-${r.runId}-${inputs.length}`,
        text: r.text,
        status: 'queued',
      }
    },
    ...overrides,
  }
  let frame: (() => void) | undefined
  let cancelled = 0
  // One conversation's recovery records are its own: an owner made here sees only
  // what an earlier owner of this same conversation wrote.
  const storage = createMemoryStorage()
  const options = {
    runtime: stub.runtime,
    services,
    storage,
    workspaceId: 'w1',
    schedule: (cb: () => void) => {
      frame = cb
      return () => {
        frame = undefined
        cancelled += 1
      }
    },
  }
  const conversation = createConversation(options)
  return {
    stub,
    answers,
    inputs,
    conversation,
    runFrame: () => {
      const cb = frame
      frame = undefined
      cb?.()
    },
    framePending: () => frame !== undefined,
    cancelled: () => cancelled,
  }
}

const base = (requestId: string) => ({ requestId })

describe('tool diff and open', () => {
  test('an edit tool part carries its result as a diff and the file and line it touched', () => {
    const { stub, conversation } = setup()
    const patch =
      '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n'
    stub.messages.push(
      assistant('a1', 'done', {
        status: { type: 'complete', reason: 'stop' },
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'c1',
            toolName: 'edit',
            args: { path: 'src/a.ts' },
            argsText: '{"path":"src/a.ts"}',
            result: patch,
          },
          {
            type: 'tool-call',
            toolCallId: 'c2',
            toolName: 'read',
            args: { path: 'src/b.ts', start_line: 3, end_line: 9 },
            argsText: '{}',
            result: 'plain text',
          },
        ],
      }),
    )
    const tools = conversation
      .snapshot()
      .messages[0]!.parts.filter((part) => part.type === 'tool')
    expect(tools[0]).toMatchObject({
      id: 'c1',
      open: { path: 'src/a.ts', start: 1 },
    })
    const diff = (tools[0] as { diff?: { k: string }[] }).diff!
    expect(diff.map((line) => line.k)).toEqual(['hunk', 'ctx', 'del', 'add'])
    expect(tools[1]).toMatchObject({
      open: { path: 'src/b.ts', start: 3, end: 9 },
    })
    expect(tools[1]).not.toHaveProperty('diff')
  })
})

describe('delegations', () => {
  const part = (over: Record<string, unknown>) => ({
    type: 'data',
    name: 'theorem-delegation',
    data: {
      delegationId: 'd1',
      parentRunId: 'run-1',
      childRunId: 'run-2',
      roleLabel: 'Reviewer',
      objective: 'Check the shortcuts (documentId note:8183abcdef012345)',
      state: 'started',
      intent: {},
      ...over,
    },
  })

  test('a delegation part becomes a row with the run it was made in, its label and its state', () => {
    const { stub, conversation } = setup()
    stub.messages.push(
      assistant('a1', 'on it', {
        runId: 'run-1',
        parts: [
          part({}),
          part({ delegationId: 'd2', state: 'reviewed', verdict: 'accept' }),
        ],
      }),
    )
    const rows = conversation
      .snapshot()
      .messages[0]!.parts.filter((p) => p.type === 'delegation')
    expect(rows).toEqual([
      {
        type: 'delegation',
        delegationId: 'd1',
        runId: 'run-1',
        label: 'Reviewer',
        objective: 'Check the shortcuts',
        state: 'started',
      },
      {
        type: 'delegation',
        delegationId: 'd2',
        runId: 'run-1',
        label: 'Reviewer',
        objective: 'Check the shortcuts',
        state: 'reviewed',
        verdict: 'accept',
      },
    ])
  })

  test('a part that is not a delegation record is left out, and a run with none carries none', () => {
    const { stub, conversation } = setup()
    stub.messages.push(
      assistant('a1', 'no delegations here', {
        parts: [part({ delegationId: '' }), part({ intent: undefined })],
      }),
    )
    expect(
      conversation
        .snapshot()
        .messages[0]!.parts.some((p) => p.type === 'delegation'),
    ).toBe(false)
  })
})

describe('history', () => {
  test('the snapshot carries the thread tree once Theorem answers, and not before', async () => {
    const stub = new StubRuntime()
    const reads: string[] = []
    const conversation = createConversation({
      runtime: stub.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async ({ text }) => ({
          inputId: 'in-1',
          text,
          status: 'queued',
        }),
        history: async (threadId) => {
          reads.push(threadId)
          return {
            rootBranchId: 'b0',
            selectedBranchId: 'b1',
            forks: [
              {
                schema: 's',
                branchId: 'b1',
                tenantId: 't',
                threadId,
                createdAtMs: 5,
                parentBranchId: 'b0',
                forkedAfterMessageId: 'm1',
              },
            ],
            activeRunId: null,
            lastRunOutcome: undefined,
            lastReplyAtMs: 9,
            origin: { kind: 'continued', threadId: 'src' },
          } as never
        },
      },
      workspaceId: 'w1',
      schedule: () => () => {},
    })
    expect(conversation.snapshot().history).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads).toEqual(['remote-1'])
    expect(conversation.snapshot().history).toEqual({
      rootBranchId: 'b0',
      selectedBranchId: 'b1',
      forks: [
        {
          branchId: 'b1',
          parentBranchId: 'b0',
          forkedAfterMessageId: 'm1',
          createdAtMs: 5,
        },
      ],
      activeRunId: null,
      lastReplyAtMs: 9,
      origin: { kind: 'continued', threadId: 'src' },
    })
  })
})

describe('switching a branch', () => {
  const fork = (branchId: string) => ({
    schema: 's',
    branchId,
    tenantId: 't',
    threadId: 'remote-1',
    createdAtMs: 5,
    parentBranchId: 'b0',
  })
  function branches(selected = 'b0') {
    const stub = new StubRuntime()
    const state = {
      selected,
      selects: [] as string[],
      reloads: 0,
      fail: undefined as unknown,
      missing: false,
    }
    const tree = () =>
      ({
        rootBranchId: 'b0',
        selectedBranchId: state.selected,
        forks: [fork('b1')],
        activeRunId: null,
        lastRunOutcome: undefined,
        lastReplyAtMs: undefined,
        origin: undefined,
      }) as never
    stub.runtime.threads.reloadMainThread = async () =>
      void (state.reloads += 1)
    const conversation = createConversation({
      runtime: stub.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async ({ text }) => ({
          inputId: 'in-1',
          text,
          status: 'queued',
        }),
        history: async (threadId) => {
          if (state.missing || threadId !== 'remote-1')
            throw new TheoremError({ message: 'gone', statusCode: 404 })
          return tree()
        },
        selectBranch: async (_thread, branch) => {
          if (state.fail) throw state.fail
          state.selects.push(branch)
          state.selected = branch
        },
      },
      workspaceId: 'w1',
      schedule: () => () => {},
    })
    return { conversation, state, stub }
  }
  const ask = (branchId: string, threadId = 'remote-1') => ({
    requestId: 'r',
    threadId,
    branchId,
  })

  test('accepted: the branch is selected, the thread reloaded, and the snapshot at once carries the new selection', async () => {
    const { conversation, state } = branches()
    const heard: ConversationSnapshot[] = []
    conversation.subscribe((snapshot) => heard.push(snapshot))
    const done = await conversation.switchBranch(ask('b1'))
    expect(done).toMatchObject({
      outcome: 'accepted',
      value: { conversationId: 'remote-1' },
    })
    expect(state.selects).toEqual(['b1'])
    expect(state.reloads).toBe(1)
    expect(heard.at(-1)!.history).toMatchObject({
      rootBranchId: 'b0',
      selectedBranchId: 'b1',
      forks: [{ branchId: 'b1', parentBranchId: 'b0', createdAtMs: 5 }],
    })
    expect(heard.at(-1)!.revision).toBe(conversation.snapshot().revision)
  })

  test('a branch that is already selected is not written again', async () => {
    const { conversation, state } = branches('b1')
    expect(await conversation.switchBranch(ask('b1'))).toMatchObject({
      outcome: 'accepted',
    })
    expect(state.selects).toEqual([])
  })

  test('an unknown branch and an unknown thread are refused and select nothing', async () => {
    const { conversation, state } = branches()
    expect(await conversation.switchBranch(ask('zz'))).toMatchObject({
      outcome: 'refused',
      code: 'unknown_branch',
    })
    expect(await conversation.switchBranch(ask('b1', 'nope'))).toMatchObject({
      outcome: 'refused',
      code: 'unknown_thread',
    })
    expect(state.selects).toEqual([])
  })

  test('a write whose answer was lost is uncertain and is not repeated', async () => {
    const { conversation, state } = branches()
    state.fail = new Error('network')
    expect(await conversation.switchBranch(ask('b1'))).toMatchObject({
      outcome: 'uncertain',
    })
    expect(state.selects).toEqual([])
  })

  test('a request drawn against another conversation is stale and does nothing', async () => {
    const { conversation, state } = branches()
    expect(
      await conversation.switchBranch({ ...ask('b1'), conversationId: 'old' }),
    ).toMatchObject({ outcome: 'refused', code: 'stale_conversation' })
    expect(state.selects).toEqual([])
  })
})

describe('snapshots and revisions', () => {
  test('the revision goes up only when the content changes, and across a switch', async () => {
    const { stub, conversation } = setup()
    const first = conversation.snapshot()
    expect(conversation.snapshot().revision).toBe(first.revision)
    expect(first.conversationId).toBe('remote-1')

    stub.messages.push(
      assistant('a1', 'hello', {
        status: { type: 'complete', reason: 'stop' },
      }),
    )
    const second = conversation.snapshot()
    expect(second.revision).toBeGreaterThan(first.revision)
    expect(second.messages[0]).toMatchObject({ id: 'a1', role: 'assistant' })

    const switched = await conversation.switchTo({
      ...base('s'),
      threadId: 'other',
    })
    expect(switched.outcome).toBe('accepted')
    const third = conversation.snapshot()
    expect(third.conversationId).toBe('other')
    expect(third.revision).toBeGreaterThan(second.revision)
  })

  test('an action drawn against another conversation is refused as stale', async () => {
    const { conversation } = setup()
    const result = await conversation.stop({
      ...base('r'),
      conversationId: 'not-open',
    })
    expect(result).toMatchObject({
      outcome: 'refused',
      code: 'stale_conversation',
    })
  })

  test('a conversation that gets its stored id says which one it had, and is still the same one', async () => {
    const { stub, conversation } = setup()
    stub.threadId = '__LOCALID_one'
    stub.remoteId = undefined
    const before = conversation.snapshot()
    expect(before.conversationId).toBe('__LOCALID_one')
    expect(before.formerly).toBeUndefined()
    expect(snapshotMessage('p1', before)).not.toHaveProperty('formerly')

    stub.remoteId = 'stored-1'
    const after = conversation.snapshot()
    expect(after.conversationId).toBe('stored-1')
    expect(snapshotMessage('p1', after)).toMatchObject({
      resource: { thread: 'stored-1' },
      conversationId: 'stored-1',
      formerly: '__LOCALID_one',
    })
    // What a pane asked a moment before under the old id is not for another conversation.
    expect(
      await conversation.stop({
        ...base('r'),
        conversationId: '__LOCALID_one',
      }),
    ).not.toMatchObject({ code: 'stale_conversation' })

    // One opened again has had its stored id all along.
    stub.threadId = 'stored-1'
    expect(conversation.snapshot().formerly).toBeUndefined()
  })

  test('the host message carries the revision and the thread', () => {
    const { conversation } = setup()
    const message = snapshotMessage('p1', conversation.snapshot())
    expect(message.resource).toEqual({
      type: 'conversation',
      project: 'p1',
      thread: 'remote-1',
    })
    expect(message.revision).toEqual({
      scheme: 'seq',
      value: conversation.snapshot().revision,
    })
    expect(JSON.parse(message.snapshot).conversationId).toBe('remote-1')
  })
})

describe('streaming', () => {
  test('many updates in a frame deliver once, and the end delivers the final state at once', () => {
    const { stub, conversation, runFrame, framePending } = setup()
    const seen: ConversationSnapshot[] = []
    conversation.subscribe((s) => seen.push(s))
    conversation.snapshot()

    stub.isRunning = true
    stub.messages = [assistant('a1', 'h')]
    stub.emit() // run starts: delivered at once
    const afterStart = seen.length
    expect(afterStart).toBe(1)

    for (const text of ['he', 'hel', 'hell', 'hello']) {
      stub.messages = [assistant('a1', text)]
      stub.emit()
    }
    expect(seen.length).toBe(afterStart)
    expect(framePending()).toBe(true)
    runFrame()
    expect(seen.length).toBe(afterStart + 1)
    expect(seen.at(-1)!.messages[0]?.parts[0]).toMatchObject({ text: 'hello' })
    expect(seen.at(-1)!.run.state).toBe('streaming')

    stub.messages = [
      assistant('a1', 'hello world', {
        status: { type: 'complete', reason: 'stop' },
      }),
    ]
    stub.isRunning = false
    stub.emit()
    expect(seen.at(-1)!.run.state).toBe('idle')
    expect(seen.at(-1)!.messages[0]?.parts[0]).toMatchObject({
      text: 'hello world',
    })
    const revisions = seen.map((s) => s.revision)
    expect(revisions).toEqual([...revisions].sort((a, b) => a - b))
  })

  test('a change after the last delivery is still delivered at the next frame', () => {
    const { stub, conversation, runFrame } = setup()
    const seen: ConversationSnapshot[] = []
    conversation.subscribe((s) => seen.push(s))
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x')]
    stub.emit()
    stub.messages = [assistant('a1', 'xy')]
    stub.emit()
    runFrame()
    expect(seen.at(-1)!.messages[0]?.parts[0]).toMatchObject({ text: 'xy' })
  })

  test('run states: failed, stopped and waiting for approval', () => {
    const { stub, conversation } = setup()
    stub.messages = [
      assistant('a1', 'x', {
        status: {
          type: 'incomplete',
          reason: 'error',
          error: new Error('boom'),
        },
      }),
    ]
    expect(conversation.snapshot().run.state).toBe('failed')
    stub.messages = [
      assistant('a1', 'x', {
        status: { type: 'incomplete', reason: 'cancelled' },
      }),
    ]
    expect(conversation.snapshot().run.state).toBe('stopped')
    stub.isRunning = true
    stub.messages = [
      assistant('a1', 'x', { parts: [approvalPart()], runId: 'run1' }),
    ]
    const snapshot = conversation.snapshot()
    expect(snapshot.run.state).toBe('waiting_approval')
    expect(snapshot.approval).toMatchObject({
      approvalId: 'ap1',
      runId: 'run1',
    })
  })
})

describe('send', () => {
  test('the same client message id sends once', async () => {
    const { stub, conversation } = setup()
    const request = { ...base('r1'), clientMessageId: 'c1', text: 'hi' }
    const first = await conversation.send(request)
    const again = await conversation.send({ ...request, requestId: 'r2' })
    expect(first.outcome).toBe('accepted')
    expect(again).toMatchObject({ outcome: 'accepted', requestId: 'r2' })
    expect(stub.appends.length).toBe(1)
  })

  test('a send the thread did not show is uncertain and is not resent', async () => {
    const { stub, conversation } = setup()
    stub.dropAppends = true
    const request = { ...base('r1'), clientMessageId: 'c1', text: 'hi' }
    expect((await conversation.send(request)).outcome).toBe('uncertain')
    expect(
      (await conversation.send({ ...request, requestId: 'r2' })).outcome,
    ).toBe('uncertain')
    expect(stub.appends.length).toBe(1)
  })

  test('a connection error is uncertain, and a 4xx is refused and may be sent again', async () => {
    const { stub, conversation } = setup()
    stub.appendThrows = new Error('socket closed')
    const lost = { ...base('r1'), clientMessageId: 'c1', text: 'hi' }
    expect((await conversation.send(lost)).outcome).toBe('uncertain')
    await conversation.send(lost)
    expect(stub.appends.length).toBe(1)

    stub.appendThrows = Object.assign(new Error('no'), { statusCode: 422 })
    const denied = { ...base('r2'), clientMessageId: 'c2', text: 'hi' }
    expect((await conversation.send(denied)).outcome).toBe('refused')
  })

  test('a send while a run works is refused, and input joins the run instead', async () => {
    const { stub, conversation } = setup()
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    // The chat's own queue for this thread, on a storage of its own: the owner reads and
    // drives it, and sends nothing beside it.
    const bound = bindThreadInputs(stub, {
      storage: createMemoryStorage(),
      send: async () => ({
        inputId: 'in-run1-1',
        text: 'also',
        status: 'queued',
      }),
    })
    const turn = await conversation.send({
      ...base('r1'),
      clientMessageId: 'c1',
      text: 'hi',
    })
    expect(turn).toMatchObject({ outcome: 'refused', code: 'run_active' })
    const input = await conversation.input({
      ...base('r2'),
      clientMessageId: 'c2',
      text: 'also',
    })
    expect(input.outcome).toBe('accepted')
    // The run's inbox is a transaction of its own: the send goes out after the words are
    // saved for recovery, not before the composer may clear.
    await settle()
    expect(bound.sent).toEqual([{ runId: 'run1', inputId: 'c2', text: 'also' }])
    expect(conversation.snapshot().queued).toEqual([
      { clientMessageId: 'c2', text: 'also', state: 'queued' },
    ])
    await conversation.input({
      ...base('r3'),
      clientMessageId: 'c2',
      text: 'also',
    })
    expect(bound.sent.length).toBe(1)
    bound.dispose()
  })

  test('input leaves the queue once the run shows it, under the id Theorem gave it', async () => {
    const { stub, conversation } = setup()
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    const bound = bindThreadInputs(stub, {
      storage: createMemoryStorage(),
      send: async (_runId, text) => ({
        inputId: 'in-run1-1',
        text,
        status: 'queued',
      }),
    })
    await conversation.input({
      ...base('r1'),
      clientMessageId: 'c1',
      text: 'also',
    })
    await settle()
    expect(conversation.snapshot().queued).toHaveLength(1)
    // Theorem names the input itself; the client id was only the request's key.
    stub.messages = [
      assistant('a1', 'x', {
        runId: 'run1',
        parts: [
          {
            type: 'data',
            name: 'theorem-user_input',
            data: { inputId: 'in-run1-1', text: 'also', status: 'delivered' },
          },
        ],
      }),
    ]
    bound.queue.observe()
    expect(conversation.snapshot().queued).toEqual([])
    bound.dispose()
  })

  test('without a way to make a second runtime a side chat is refused as missing', async () => {
    const { conversation } = setup()
    expect(await conversation.sideChat(base('r'))).toMatchObject({
      outcome: 'refused',
      code: 'missing_capability',
    })
  })

  test('input and stop for another run than the one working are stale', async () => {
    const { stub, conversation, inputs } = setup()
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    expect(
      await conversation.input({
        ...base('r1'),
        clientMessageId: 'c1',
        text: 'x',
        runId: 'old',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'stale_run' })
    expect(inputs).toEqual([])
    expect(
      await conversation.stop({ ...base('r2'), runId: 'old' }),
    ).toMatchObject({ outcome: 'refused', code: 'stale_run' })
    expect(stub.cancels).toBe(0)
    expect(
      await conversation.stop({ ...base('r3'), runId: 'run1' }),
    ).toMatchObject({ outcome: 'accepted', value: { runId: 'run1' } })
  })

  test('Stop waits for the durable owner and keeps observing the run', async () => {
    let acknowledge!: () => void
    const receipt = new Promise<void>((resolve) => { acknowledge = resolve })
    const stopped: string[] = []
    const { stub, conversation } = setup({
      stopRun: async (runId) => {
        stopped.push(runId)
        await receipt
      },
    })
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    let answered = false
    const result = conversation.stop({ ...base('r1'), runId: 'run1' }).then((value) => {
      answered = true
      return value
    })
    await Promise.resolve()
    expect(stopped).toEqual(['run1'])
    expect(answered).toBe(false)
    acknowledge()
    expect(await result).toMatchObject({ outcome: 'accepted', value: { runId: 'run1' } })
    expect(stub.cancels).toBe(0)
  })
})

/** Each test's thread is its own conversation, so the session's queue store cannot cross. */
let serial = 0

describe('run input recovery', () => {
  /**
   * A thread whose run input the classic chat already settled itself: the queue
   * `bindRunInput` binds for this runtime, on a storage of its own so a test can hand one
   * owner's records to the next. The owner the workbench makes shares that runtime, so it
   * reads this queue's rows and adds none of its own.
   */
  function recovering(key = `recover-${++serial}`) {
    const stub = new StubRuntime()
    // The local thread id is the key the chat's queue is registered under; the durable one
    // names its records.
    stub.threadId = key
    stub.remoteId = 'remote-1'
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    const storage = createMemoryStorage()
    /** Theorem's own standing for this thread: whether a run works, and the input it holds. */
    const durable: {
      active: boolean
      runId: string | undefined
      inputs: InputReceipt[]
      userTexts: string[]
    } = { active: true, runId: 'run1', inputs: [], userTexts: [] }
    let nextFailure: unknown
    /** What the chat's own queue sent to Theorem. */
    const sends: { runId: string; inputId: string; text: string }[] = []
    /** What an owner that made a queue of its own would have sent: nothing, once the
     * thread already has the chat's. */
    const ownerSends: { runId: string; inputId: string; text: string }[] = []
    const failure = () => {
      const thrown = nextFailure
      nextFailure = undefined
      if (thrown) throw thrown
    }
    /** The chat's own binding, over this same runtime. */
    const bound = bindThreadInputs(stub, {
      storage,
      thread: () => durable,
      send: async (_runId, text, id) => {
        sends.push({ runId: _runId, inputId: id, text })
        failure()
        return { inputId: `srv-${id}`, text, status: 'queued' as const }
      },
    })
    const options = {
      runtime: stub.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async (request: {
          runId: string
          inputId: string
          text: string
        }) => {
          ownerSends.push(request)
          failure()
          return {
            inputId: `srv-${request.inputId}`,
            text: request.text,
            status: 'queued' as const,
          }
        },
        runInput: {
          thread: async () => durable,
          receipts: async () => durable.inputs,
        },
      },
      storage,
      workspaceId: 'w1',
      schedule: () => () => {},
    }
    return {
      key,
      /** The one queue this thread has: the chat's. */
      queueKey: bound.key,
      stub,
      storage,
      durable,
      bound,
      sends,
      ownerSends,
      /** What the next send to Theorem throws: a lost reply, or a run that closed. */
      failNextSend: (error: unknown) => void (nextFailure = error),
      /** The run ending, on both sides: what a person's Stop or a closed run looks like here. */
      runClosed() {
        stub.isRunning = false
        stub.messages = [
          assistant('a1', 'x', {
            runId: 'run1',
            status: { type: 'incomplete', reason: 'cancelled' },
          }),
        ]
        durable.active = false
        durable.runId = undefined
      },
      make: () => createConversation(options),
      settle,
    }
  }

  test('input accepted while a run works is there again for the next owner of the thread', async () => {
    const t = recovering()
    const owner = t.make()
    expect(
      (
        await owner.input({
          requestId: 'r1',
          clientMessageId: 'c1',
          text: 'also',
        })
      ).outcome,
    ).toBe('accepted')
    await t.settle()
    // Theorem took the words and the run has not shown them: they stay listed.
    expect(owner.snapshot().queued).toEqual([
      { clientMessageId: 'c1', text: 'also', state: 'queued' },
    ])

    owner.dispose() // the page goes away, with the run still working
    const reopened = t.make()
    expect(reopened.snapshot().queued).toEqual([
      { clientMessageId: 'c1', text: 'also', state: 'queued' },
    ])
    // It is already accepted, so the reload does not send it a second time.
    expect(t.sends).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])
    reopened.dispose()
  })

  test('the row leaves the queue once the run shows its receipt, and the transcript keeps it', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({ requestId: 'r1', clientMessageId: 'c1', text: 'also' })
    await t.settle()
    expect(owner.snapshot().queued).toHaveLength(1)
    t.stub.messages = [
      assistant('a1', 'x', {
        runId: 'run1',
        parts: [
          userInputPart({
            inputId: 'srv-c1',
            text: 'also',
            status: 'delivered',
          }),
        ],
      }),
    ]
    t.durable.inputs = [
      { inputId: 'srv-c1', text: 'also', status: 'delivered' },
    ]
    t.stub.emit()
    await t.settle()
    expect(owner.snapshot().queued).toEqual([])
    // The run's own record of the input is the transcript's now, under Theorem's id.
    const parts = owner.snapshot().messages.at(-1)?.parts ?? []
    expect(parts.filter((part) => part.type === 'input')).toMatchObject([
      { type: 'input', inputId: 'srv-c1', text: 'also', status: 'delivered' },
    ])
    owner.dispose()
  })

  test('a run that closed before taking the input makes it the next turn', async () => {
    const t = recovering()
    t.failNextSend({ body: { code: 'run_input_closed' } })
    const owner = t.make()
    await owner.input({ requestId: 'r1', clientMessageId: 'c1', text: 'also' })
    await t.settle()
    t.runClosed()
    t.stub.emit()
    await t.settle()
    // Both the local stream and Theorem have settled: the words go as a turn of their own.
    expect(t.stub.appends).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: 'also' }],
        runConfig: { custom: { theoremRunInput: true } },
      },
    ])
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
  })

  test("a person's Stop leaves undelivered words listed with Retry and starts no response", async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({ requestId: 'r1', clientMessageId: 'c1', text: 'also' })
    await t.settle()
    const stopped = await owner.stop({ requestId: 'r2', runId: 'run1' })
    expect(stopped).toMatchObject({
      outcome: 'accepted',
      value: { runId: 'run1' },
    })
    // Theorem records that the cancelled run never took the words.
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_cancelled',
      },
    ]
    t.runClosed()
    t.stub.emit()
    await t.settle()
    const rows = owner.snapshot().queued
    expect(rows).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'failed' },
    ])
    expect(rows[0]?.reason).toBeTruthy()
    // A person's Stop must not answer itself with another response.
    expect(t.stub.appends).toEqual([])
    owner.dispose()
  })

  test('a send whose result is unknown keeps its id, run and words for one replay', async () => {
    const t = recovering()
    t.failNextSend(new Error('socket closed'))
    const owner = t.make()
    // Saved for recovery, so the composer may clear however the send turns out.
    expect(
      (
        await owner.input({
          requestId: 'r1',
          clientMessageId: 'c1',
          text: 'also',
        })
      ).outcome,
    ).toBe('accepted')
    await t.settle()
    // Saved for recovery, but its result is nobody's to confirm: the words may already be
    // on the thread, so the row is listed as uncertain — a fresh request key would be a
    // second message.
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'uncertain' },
    ])
    expect(owner.snapshot().queued[0]?.reason).toContain(
      'Could not confirm delivery',
    )
    // Recovery and every later observation leave it alone: the reply may have gone out.
    t.stub.emit()
    await t.settle()
    t.stub.emit()
    await t.settle()
    expect(t.sends).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])

    // Retry replays that same request — the same key, run and words — not a fresh send.
    t.failNextSend(undefined)
    retryRunInput(t.queueKey, 'c1')
    await t.settle()
    expect(t.sends).toEqual([
      { runId: 'run1', inputId: 'c1', text: 'also' },
      { runId: 'run1', inputId: 'c1', text: 'also' },
    ])
    owner.dispose()
  })

  test('input with no run working is refused, and nothing is kept or sent', async () => {
    const t = recovering()
    t.stub.isRunning = false
    t.stub.messages = []
    const owner = t.make()
    expect(
      await owner.input({
        requestId: 'r1',
        clientMessageId: 'c1',
        text: 'also',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'no_active_run' })
    expect(t.sends).toEqual([])
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
    // Nothing was kept, so the next owner of this thread has no row for it either.
    const reopened = t.make()
    expect(reopened.snapshot().queued).toEqual([])
    reopened.dispose()
  })

  test('input for another run than the one working is refused and kept nowhere', async () => {
    const t = recovering()
    const owner = t.make()
    expect(
      await owner.input({
        requestId: 'r1',
        clientMessageId: 'c1',
        text: 'also',
        runId: 'old',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'stale_run' })
    expect(t.sends).toEqual([])
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
  })

  test('a not-delivered receipt the run shows in the transcript leaves the row listed with Retry', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({ requestId: 'r1', clientMessageId: 'c1', text: 'also' })
    await t.settle()
    await owner.stop({ requestId: 'r2', runId: 'run1' })
    // The run's own record of the words it never took arrives through the stream, so the
    // transcript shows it. That is the run's word, not the person's message: the row the
    // composer lists with Retry is not satisfied by it.
    t.stub.messages = [
      assistant('a1', 'x', {
        runId: 'run1',
        status: { type: 'incomplete', reason: 'cancelled' },
        parts: [
          userInputPart({
            inputId: 'srv-c1',
            text: 'also',
            status: 'not_delivered',
            reason: 'run_cancelled',
          }),
        ],
      }),
    ]
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_cancelled',
      },
    ]
    t.stub.isRunning = false
    t.durable.active = false
    t.durable.runId = undefined
    t.stub.emit()
    await t.settle()
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'failed' },
    ])
    expect(t.stub.appends).toEqual([])
    owner.dispose()
  })

  test('a dismissed row leaves the queue and its record, and a reload does not bring it back', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({ requestId: 'r1', clientMessageId: 'c1', text: 'also' })
    await t.settle()
    await owner.stop({ requestId: 'r2', runId: 'run1' })
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_cancelled',
      },
    ]
    t.runClosed()
    t.stub.emit()
    await t.settle()
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', state: 'failed' },
    ])
    expect(
      await owner.dismissInput({ requestId: 'r3', clientMessageId: 'c1' }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(owner.snapshot().queued).toEqual([])
    // The record is gone too, so a new owner does not restore the dismissed row.
    const reopened = t.make()
    expect(reopened.snapshot().queued).toEqual([])
  })

  test('a thread has one run-input queue: the owner settles with the chat’s, not beside it', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({
      requestId: 'r1',
      clientMessageId: 'c1',
      text: 'also',
    })
    await t.settle()
    // The words went out through the queue the chat bound for this thread, once, and an
    // owner that sent them beside it would have asked Theorem twice.
    expect(t.sends).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])
    expect(t.ownerSends).toEqual([])
    expect(t.bound.queue.getSnapshot()).toHaveLength(1)
    expect(owner.snapshot().queued).toEqual([
      { clientMessageId: 'c1', text: 'also', state: 'queued' },
    ])
    // The owner added no queue of its own to a thread the chat already serves.
    expect(useRunInputs.getState()[`workbench:${t.key}`]).toBeUndefined()

    // The run closes without taking them, and says so: one settlement, not one per queue.
    // Absence of a delivered event is not a refusal, so this needs Theorem's own receipt.
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_ended',
      },
    ]
    t.runClosed()
    t.stub.emit()
    await t.settle()
    expect(t.stub.appends).toHaveLength(1)
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
    t.bound.dispose()
  })

  test('a queue the chat binds after this owner opens still settles the thread once', async () => {
    // The order the page really makes: the workbench builds its owner while connecting, and
    // the chat's `bindRunInput` is an effect that lands afterwards. Two queues over one
    // thread's record would each append the fallback turn.
    const stub = new StubRuntime()
    stub.threadId = `late-${++serial}`
    stub.remoteId = 'remote-1'
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x', { runId: 'run1' })]
    const storage = createMemoryStorage()
    const durable: {
      active: boolean
      runId: string | undefined
      inputs: InputReceipt[]
      userTexts: string[]
    } = { active: true, runId: 'run1', inputs: [], userTexts: [] }
    const ownerSends: unknown[] = []
    const owner = createConversation({
      runtime: stub.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async (request) => {
          ownerSends.push(request)
          return {
            inputId: `srv-${request.inputId}`,
            text: request.text,
            status: 'queued' as const,
          }
        },
        runInput: {
          thread: async () => durable,
          receipts: async () => durable.inputs,
        },
      },
      storage,
      workspaceId: 'w1',
      schedule: () => () => {},
    })
    // The chat binds its queue for this thread, and only then does the person send words.
    const bound = bindThreadInputs(stub, {
      storage,
      thread: () => durable,
      send: async (_runId, text, id) => ({
        inputId: `srv-${id}`,
        text,
        status: 'queued' as const,
      }),
    })
    expect(
      (
        await owner.input({
          requestId: 'r1',
          clientMessageId: 'c1',
          text: 'also',
        })
      ).outcome,
    ).toBe('accepted')
    await settle()
    expect(bound.sent).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])
    expect(ownerSends).toEqual([])

    durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_ended',
      },
    ]
    stub.isRunning = false
    stub.messages = [
      assistant('a1', 'x', {
        runId: 'run1',
        status: { type: 'incomplete', reason: 'stop' },
      }),
    ]
    durable.active = false
    durable.runId = undefined
    stub.emit()
    await settle()
    // One turn for one message, whatever the mount order.
    expect(stub.appends).toHaveLength(1)
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
    bound.dispose()
  })

  test("the owner's Stop reaches the queue the chat bound for this thread", async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({
      requestId: 'r1',
      clientMessageId: 'c1',
      text: 'also',
    })
    await t.settle()
    expect(await owner.stop({ requestId: 'r2', runId: 'run1' })).toMatchObject({
      outcome: 'accepted',
      value: { runId: 'run1' },
    })
    // The chat's queue is the one told: its row is marked stopped, so the words cannot
    // answer a person's Stop with another response.
    expect(t.bound.queue.getSnapshot()[0]?.stopped).toBe(true)
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_cancelled',
      },
    ]
    t.runClosed()
    t.stub.emit()
    await t.settle()
    expect(t.stub.appends).toEqual([])
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'failed' },
    ])
    owner.dispose()
    t.bound.dispose()
  })

  test('a retry naming a kept row replays that request, with no run working', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({
      requestId: 'r1',
      clientMessageId: 'c1',
      text: 'also',
    })
    await t.settle()
    // One id names one message: other words claiming it are a different message this id
    // cannot carry, so nothing is kept or sent under it.
    expect(
      await owner.input({
        requestId: 'r2',
        clientMessageId: 'c1',
        text: 'different words',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'input_not_kept' })
    expect(t.sends).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])

    // A person's Stop leaves the row listed with Retry and starts no response.
    await owner.stop({ requestId: 'r3', runId: 'run1' })
    t.durable.inputs = [
      {
        inputId: 'srv-c1',
        text: 'also',
        status: 'not_delivered',
        reason: 'run_cancelled',
      },
    ]
    t.runClosed()
    t.stub.emit()
    await t.settle()
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'failed' },
    ])
    expect(t.stub.appends).toEqual([])

    // The panel's Retry names the row it shows: the same message id and words, with no run
    // working any more. Admission is for new words; these were already admitted.
    expect(
      (
        await owner.input({
          requestId: 'r4',
          clientMessageId: 'c1',
          text: 'also',
        })
      ).outcome,
    ).toBe('accepted')
    await t.settle()
    // The kept words go as the next turn, once, and no second request is made to Theorem.
    expect(t.stub.appends).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: 'also' }],
        runConfig: { custom: { theoremRunInput: true } },
      },
    ])
    expect(t.sends).toEqual([{ runId: 'run1', inputId: 'c1', text: 'also' }])
    expect(owner.snapshot().queued).toEqual([])
    // And it does not come back. Nothing under this thread names those words any more, so a
    // reload of the conversation lists nothing.
    expect(t.storage.getItem('theorem.run-input.remote-1') ?? '').not.toContain(
      'also',
    )
    const reborn = bindThreadInputs(t.stub, {
      storage: t.storage,
      thread: () => t.durable,
    })
    const reopened = t.make()
    expect(reopened.snapshot().queued).toEqual([])
    reopened.dispose()
    reborn.dispose()

    owner.dispose()
    t.bound.dispose()
  })

  test('a switched thread reads its own rows and carries none of the last one’s', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({
      requestId: 'r1',
      clientMessageId: 'c1',
      text: 'also',
    })
    await t.settle()
    expect(owner.snapshot().queued).toHaveLength(1)
    const kept = t.storage.getItem('theorem.run-input.remote-1')
    expect(kept).toContain('also')

    // The person opens another thread on this same owner, as switchTo does, and the chat
    // rebinds its queue for the thread now open.
    t.bound.dispose()
    await t.stub.runtime.threads.switchToThread('thread-2')
    t.stub.remoteId = 'remote-2'
    t.stub.isRunning = true
    t.stub.messages = [assistant('a2', 'y', { runId: 'run2' })]
    const second = bindThreadInputs(t.stub, {
      storage: t.storage,
      thread: () => ({ active: true, runId: 'run2', inputs: [] }),
    })
    t.stub.emitThreads()
    t.stub.emit()
    await t.settle()
    // Thread two shows no rows of thread one, and nothing of thread one is written into it.
    expect(owner.snapshot().queued).toEqual([])
    expect(t.storage.getItem('theorem.run-input.remote-2')).toBeNull()
    // What thread one kept stays with thread one, for whoever opens it again.
    expect(t.storage.getItem('theorem.run-input.remote-1')).toBe(kept)
    owner.dispose()
    second.dispose()
  })

  test('a reloaded draft chat keeps its recovered words listed, then sends them once as a turn', async () => {
    // A chat that was still being created when its words were kept: it has no stored thread,
    // so the record names that attempt. This owner is a later one over the same session
    // storage, which is what a reload is.
    const stub = new StubRuntime()
    stub.threadId = `draft-${++serial}`
    stub.remoteId = undefined
    stub.isRunning = false
    stub.messages = []
    const storage = createMemoryStorage()
    storage.setItem(
      'theorem.run-input.pending:',
      JSON.stringify({
        attemptId: 'an-earlier-attempt',
        items: [{ id: 'c1', text: 'also', state: 'waiting' }],
      }),
    )
    const durable: {
      active: boolean
      runId: string | undefined
      inputs: InputReceipt[]
      userTexts: string[]
    } = { active: false, runId: undefined, inputs: [], userTexts: [] }
    const bound = bindThreadInputs(stub, {
      storage,
      thread: () => durable,
      send: async () => {
        throw new Error('a recovered draft is not sent on its own')
      },
    })
    const owner = createConversation({
      runtime: stub.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async () => undefined,
      },
      storage,
      workspaceId: 'w1',
      schedule: () => () => {},
    })
    expect(owner.snapshot().queued).toMatchObject([
      { clientMessageId: 'c1', text: 'also', state: 'failed' },
    ])
    expect(bound.sent).toEqual([])

    // The person retries: the words become a turn of this chat's own, and the record stays
    // kept until the thread actually holds them.
    retryRunInput(bound.key, 'c1')
    await settle()
    expect(stub.appends).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: 'also' }],
        runConfig: { custom: { theoremRunInput: true } },
      },
    ])
    expect(bound.sent).toEqual([])
    expect(owner.snapshot().queued).toEqual([])

    // The chat is created, and its stored thread has the words: nothing more is kept for it.
    stub.remoteId = 'remote-9'
    durable.userTexts = ['also']
    stub.emitThreads()
    stub.emit()
    await settle()
    expect(storage.getItem('theorem.run-input.pending:')).toBeNull()
    expect(storage.getItem('theorem.run-input.remote-9')).toBeNull()
    expect(owner.snapshot().queued).toEqual([])
    owner.dispose()
    bound.dispose()
  })

  test('the chat’s queue outlives the owner that reads it; a side chat’s does not', async () => {
    const t = recovering()
    const owner = t.make()
    await owner.input({
      requestId: 'r1',
      clientMessageId: 'c1',
      text: 'also',
    })
    await t.settle()
    expect(useRunInputs.getState()[t.queueKey]).toMatchObject([
      { id: 'c1', text: 'also' },
    ])
    // The owner made no queue, so it closes none: the thread's words stay kept in the queue
    // the chat bound, for whoever opens this conversation next.
    owner.dispose()
    expect(useRunInputs.getState()[t.queueKey]).toMatchObject([
      { id: 'c1', text: 'also' },
    ])
    expect(t.bound.queue.getSnapshot()).toHaveLength(1)
    t.bound.dispose()
    expect(useRunInputs.getState()[t.queueKey]).toBeUndefined()
  })

  test('a fresh side chat leaves the main draft’s kept words alone', async () => {
    // The main draft kept words before it had a thread; they wait in the session's record,
    // named for that draft. A side chat opened with no stored thread of its own shares the
    // host's storage, and must neither read those words, adopt them, nor clear them.
    const t = recovering()
    t.storage.setItem(
      'theorem.run-input.pending:',
      JSON.stringify({
        attemptId: 'the-main-draft',
        items: [{ id: 'main-1', text: 'main draft words', state: 'waiting' }],
      }),
    )
    const side = new StubRuntime()
    side.threadId = `side-${++serial}`
    side.remoteId = undefined
    side.isRunning = true
    side.messages = [assistant('sa1', 'x', { runId: 'run2' })]
    const sideOptions = {
      runtime: side.runtime,
      services: {
        answerApproval: async () => undefined,
        sendInput: async () => undefined,
        runInput: {
          thread: async () => ({ active: true, runId: 'run2', inputs: [] }),
          receipts: async () => [],
        },
      },
      storage: t.storage,
      workspaceId: 'w1',
      runInputs: 'own' as const,
      schedule: () => () => {},
    }
    const withSides = createConversation({
      runtime: t.stub.runtime,
      sideChats: {
        open: async () => ({
          runtime: side.runtime,
          threadId: () => side.remoteId,
          close: () => {},
        }),
      },
      services: {
        answerApproval: async () => undefined,
        sendInput: async () => undefined,
        runInput: {
          thread: async () => t.durable,
          receipts: async () => t.durable.inputs,
        },
      },
      storage: t.storage,
      workspaceId: 'w1',
      schedule: () => () => {},
    })
    const opened = await withSides.sideChat({ requestId: 'r1' })
    expect(opened.outcome).toBe('accepted')
    if (opened.outcome !== 'accepted') return
    await opened.value.conversation.input({
      requestId: 'r2',
      clientMessageId: 's2',
      text: 'side words',
    })
    await t.settle()
    // The main draft's record still names the main draft, and holds only its words.
    expect(t.storage.getItem('theorem.run-input.pending:')).toContain(
      'main draft words',
    )
    expect(t.storage.getItem('theorem.run-input.pending:')).not.toContain(
      'side words',
    )
    expect(opened.value.conversation.snapshot().queued).toEqual([
      { clientMessageId: 's2', text: 'side words', state: 'queued' },
    ])

    // A reload of that side chat finds its own words, and still leaves the draft's alone.
    const reloaded = createConversation(sideOptions)
    await t.settle()
    expect(reloaded.snapshot().queued).toMatchObject([
      { clientMessageId: 's2', text: 'side words' },
    ])
    expect(t.storage.getItem('theorem.run-input.pending:')).toContain(
      'main draft words',
    )
    // And none of the side chat's words were written into a record the main conversation
    // owns: the draft's waiting record and its thread's both stay what the chat left them.
    expect(t.storage.getItem('theorem.run-input.remote-1')).toBeNull()
    opened.value.close()
    reloaded.dispose()
    withSides.dispose()
    t.bound.dispose()
  })

  test('a side chat keeps its own queue: its input is not the main conversation’s row', async () => {
    const t = recovering()
    const side = new StubRuntime()
    side.threadId = 'side-1'
    side.remoteId = 'remote-2'
    side.isRunning = true
    side.messages = [assistant('sa1', 'x', { runId: 'run2' })]
    const sideOptions = {
      runtime: t.stub.runtime,
      sideChats: {
        open: async () => ({
          runtime: side.runtime,
          threadId: () => side.remoteId,
          close: () => {},
        }),
      },
      services: {
        answerApproval: async () => undefined,
        sendInput: async (request: {
          runId: string
          inputId: string
          text: string
        }) => {
          t.sends.push(request)
          return {
            inputId: `srv-${request.inputId}`,
            text: request.text,
            status: 'queued' as const,
          }
        },
        runInput: {
          thread: async () => ({ ...t.durable, runId: 'run2' }),
          receipts: async () => [],
        },
      },
      storage: t.storage,
      workspaceId: 'w1',
      schedule: () => () => {},
    }
    const withSides = createConversation(sideOptions)
    const opened = await withSides.sideChat({ requestId: 'r1' })
    expect(opened.outcome).toBe('accepted')
    if (opened.outcome !== 'accepted') return
    await opened.value.conversation.input({
      requestId: 'r2',
      clientMessageId: 's1',
      text: 'side words',
    })
    await t.settle()
    expect(opened.value.conversation.snapshot().queued).toEqual([
      { clientMessageId: 's1', text: 'side words', state: 'queued' },
    ])
    // The main conversation never carries the side chat's words.
    expect(withSides.snapshot().queued).toEqual([])
    expect(t.sends).toEqual([
      { runId: 'run2', inputId: 's1', text: 'side words' },
    ])
    // The side chat keeps its own record in the host's storage, under its own thread: the
    // owner a side chat is made by is not given the host's store to throw away.
    expect(t.storage.getItem('theorem.run-input.remote-2')).toContain(
      'side words',
    )
    expect(t.storage.getItem('theorem.run-input.remote-1')).toBeNull()
    opened.value.close()
    withSides.dispose()
  })
})

describe('side chat', () => {
  function withSide() {
    const main = setup()
    const side = new StubRuntime()
    side.threadId = 'side-1'
    side.remoteId = undefined
    let closed = 0
    let made = 0
    const opens: unknown[] = []
    const stored: { threadId?: string } = {}
    const conversation = createConversation({
      runtime: main.stub.runtime,
      sideChats: {
        open: async (request) => {
          made += 1
          opens.push(request)
          return {
            runtime: side.runtime,
            threadId: () => stored.threadId,
            close: () => void (closed += 1),
          }
        },
      },
      services: {
        answerApproval: async () => undefined,
        sendInput: async ({ text }) => ({
          inputId: 'in-1',
          text,
          status: 'queued',
        }),
      },
      workspaceId: 'w1',
      storage: createMemoryStorage(),
      schedule: () => () => undefined,
    })
    return {
      main,
      side,
      conversation,
      opens,
      stored,
      closed: () => closed,
      made: () => made,
    }
  }

  test('has its own conversation resource, and its sends never reach the main thread', async () => {
    const t = withSide()
    const done = await t.conversation.sideChat(base('r1'))
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    const chat = done.value
    expect(chat.conversationId).toBe('side-1')
    expect(chat.conversationId).not.toBe(
      t.conversation.snapshot().conversationId,
    )
    expect(
      await chat.conversation.send({
        ...base('r2'),
        clientMessageId: 'c1',
        text: 'aside',
      }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(t.side.appends).toHaveLength(1)
    expect(t.main.stub.appends).toHaveLength(0)
    // The main conversation's own send goes to the main runtime only.
    await t.conversation.send({
      ...base('r3'),
      clientMessageId: 'c2',
      text: 'main',
    })
    expect(t.main.stub.appends).toHaveLength(1)
    expect(t.side.appends).toHaveLength(1)
    // An action drawn against the main thread is stale for the side chat.
    expect(
      await chat.conversation.send({
        ...base('r4'),
        clientMessageId: 'c3',
        text: 'x',
        conversationId: t.conversation.snapshot().conversationId,
      }),
    ).toMatchObject({ outcome: 'refused', code: 'stale_conversation' })
  })

  test('closing disposes its conversation and its runtime, once', async () => {
    const t = withSide()
    const done = await t.conversation.sideChat(base('r1'))
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    expect(t.side.listenerCount()).toBeGreaterThan(0)
    done.value.close()
    done.value.close()
    expect(t.closed()).toBe(1)
    expect(t.side.listenerCount()).toBe(0)
    expect(
      await done.value.conversation.send({
        ...base('r2'),
        clientMessageId: 'c1',
        text: 'late',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'disposed' })
  })

  test('a continued or forked side chat is opened from the main conversation stored thread, and a main one with none stored refuses', async () => {
    const t = withSide()
    for (const scope of ['continued', 'forked'] as const) {
      expect(
        (await t.conversation.sideChat({ ...base('r'), scope })).outcome,
      ).toBe('accepted')
    }
    await t.conversation.sideChat(base('r'))
    expect(t.opens).toEqual([
      { scope: 'continued', from: 'remote-1' },
      { scope: 'forked', from: 'remote-1' },
      { scope: 'fresh', from: 'remote-1' },
    ])
    t.main.stub.remoteId = undefined
    expect(
      await t.conversation.sideChat({ ...base('r'), scope: 'forked' }),
    ).toMatchObject({ outcome: 'refused', code: 'not_stored' })
    expect(t.opens).toHaveLength(3)
    expect((await t.conversation.sideChat(base('r'))).outcome).toBe('accepted')
  })

  test('lists the side chats open now with their scope and, once it exists, their stored thread; a closed one is kept to reopen', async () => {
    const t = withSide()
    expect(t.conversation.sideChats()).toEqual([])
    const done = await t.conversation.sideChat({
      ...base('r'),
      scope: 'continued',
    })
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    expect(t.conversation.sideChats()).toEqual([
      { conversationId: 'side-1', scope: 'continued', from: 'remote-1' },
    ])
    t.stored.threadId = 'stored-9'
    expect(t.conversation.sideChats()[0]).toMatchObject({
      conversationId: 'side-1',
      threadId: 'stored-9',
    })
    done.value.close()
    expect(t.conversation.sideChats()).toEqual([
      {
        conversationId: 'side-1',
        scope: 'continued',
        from: 'remote-1',
        threadId: 'stored-9',
        detached: true,
      },
    ])
  })

  test('a side chat closed before it had a stored thread is not kept', async () => {
    const t = withSide()
    const done = await t.conversation.sideChat(base('r'))
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    done.value.close()
    expect(t.conversation.sideChats()).toEqual([])
  })

  test("reopening names a side chat's own thread, never the main one", async () => {
    const t = withSide()
    expect(
      await t.conversation.sideChat({ ...base('r'), reopen: 'remote-1' }),
    ).toMatchObject({ outcome: 'refused', code: 'invalid_request' })
    expect(
      await t.conversation.sideChat({ ...base('r2'), reopen: 'stored-9' }),
    ).toMatchObject({ outcome: 'refused', code: 'unknown_side_chat' })
    const first = await t.conversation.sideChat(base('r3'))
    if (first.outcome !== 'accepted') throw new Error(first.outcome)
    t.stored.threadId = 'stored-9'
    first.value.close()
    const done = await t.conversation.sideChat({ ...base('r4'), reopen: 'stored-9' })
    expect(done.outcome).toBe('accepted')
    expect(t.opens.at(-1)).toMatchObject({ reopen: 'stored-9' })
  })

  test('a reopened side chat keeps the scope and origin it was opened with', async () => {
    const t = withSide()
    const first = await t.conversation.sideChat({ ...base('r1'), scope: 'continued' })
    if (first.outcome !== 'accepted') throw new Error(first.outcome)
    t.stored.threadId = 'stored-9'
    first.value.close()
    // The main conversation moves on before the chat is reopened, with no scope given.
    t.main.stub.remoteId = 'remote-2'
    const done = await t.conversation.sideChat({ ...base('r2'), reopen: 'stored-9' })
    if (done.outcome !== 'accepted') throw new Error(done.outcome)
    expect(t.opens.at(-1)).toEqual({ scope: 'continued', from: 'remote-1', reopen: 'stored-9' })
    done.value.close()
    expect(t.conversation.sideChats()).toEqual([
      expect.objectContaining({ scope: 'continued', from: 'remote-1', threadId: 'stored-9' }),
    ])
  })

  test('disposing the owner closes every side chat', async () => {
    const t = withSide()
    await t.conversation.sideChat(base('r1'))
    t.conversation.dispose()
    expect(t.closed()).toBe(1)
  })

  test('a runtime that cannot be made is a failure, not a refusal', async () => {
    const main = setup()
    const conversation = createConversation({
      runtime: main.stub.runtime,
      sideChats: {
        open: async () => {
          throw new Error('no runtime')
        },
      },
      services: {
        answerApproval: async () => undefined,
        sendInput: async ({ text }) => ({
          inputId: 'in-1',
          text,
          status: 'queued',
        }),
      },
      workspaceId: 'w1',
    })
    expect((await conversation.sideChat(base('r'))).outcome).toBe('failed')
    conversation.dispose()
  })
})

describe('stop, retry and edit', () => {
  test('stop cancels a working run and refuses when none works', async () => {
    const { stub, conversation } = setup()
    expect((await conversation.stop(base('r1'))).outcome).toBe('refused')
    stub.isRunning = true
    expect((await conversation.stop(base('r2'))).outcome).toBe('accepted')
    expect(stub.cancels).toBe(1)
  })

  test('retry runs the reply again from the user message before it', async () => {
    const { stub, conversation } = setup()
    await conversation.send({ ...base('r'), clientMessageId: 'c1', text: 'hi' })
    stub.messages.push(
      assistant('a1', 'x', { status: { type: 'complete', reason: 'stop' } }),
    )
    const result = await conversation.retry({ ...base('r2'), messageId: 'a1' })
    expect(result.outcome).toBe('accepted')
    expect(stub.starts).toEqual([{ parentId: 'u1' }])
  })

  test('an edit keeps the attachments of the message it edits', async () => {
    const { stub, conversation } = setup()
    await conversation.send({
      ...base('r'),
      clientMessageId: 'c1',
      text: 'hi',
      attachments: [
        {
          id: 'up1',
          type: 'document',
          name: 'notes.txt',
          contentType: 'text/plain',
          content: [],
          status: { type: 'complete' },
        },
      ],
    })
    const result = await conversation.edit({
      ...base('r2'),
      messageId: 'u1',
      clientMessageId: 'c2',
      text: 'hey',
    })
    expect(result.outcome).toBe('accepted')
    expect(stub.appends.at(-1)).toMatchObject({
      sourceId: 'u1',
      attachments: [expect.objectContaining({ id: 'up1', name: 'notes.txt' })],
    })
  })

  test('edit appends on the message before it, and is refused when the runtime cannot', async () => {
    const { stub, conversation } = setup()
    await conversation.send({ ...base('r'), clientMessageId: 'c1', text: 'hi' })
    const edit = {
      ...base('r2'),
      messageId: 'u1',
      clientMessageId: 'c2',
      text: 'hey',
    }
    expect((await conversation.edit(edit)).outcome).toBe('accepted')
    expect(stub.appends.at(-1)).toMatchObject({
      parentId: null,
      sourceId: 'u1',
    })
    stub.edit = false
    expect(
      await conversation.edit({ ...edit, clientMessageId: 'c3' }),
    ).toMatchObject({ outcome: 'refused', code: 'missing_capability' })
  })

  test('an edit with no words is refused, and the message is left as it was', async () => {
    const { stub, conversation } = setup()
    await conversation.send({ ...base('r'), clientMessageId: 'c1', text: 'hi' })
    const before = stub.appends.length
    // A blank draft is not a message, and a blank edit is not either: the words a person
    // replaces them with are the whole of what an edit carries.
    expect(
      await conversation.edit({
        ...base('r2'),
        messageId: 'u1',
        clientMessageId: 'c2',
        text: '   ',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'blank' })
    expect(stub.appends.length).toBe(before)
  })

  test('a send with no words is refused unless something rides on it', async () => {
    const { stub, conversation } = setup()
    expect(
      await conversation.send({
        ...base('r1'),
        clientMessageId: 'c1',
        text: ' ',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'blank' })
    expect(stub.appends).toEqual([])
    // A file is a message of its own, so the same blank text with one attached goes.
    expect(
      await conversation.send({
        ...base('r2'),
        clientMessageId: 'c2',
        text: ' ',
        attachments: [
          {
            id: 'a1',
            type: 'document',
            name: 'notes.txt',
            status: { type: 'complete' },
            content: [],
          },
        ],
      }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(stub.appends).toHaveLength(1)
  })
})

describe('approvals', () => {
  function waiting() {
    const s = setup()
    s.stub.isRunning = true
    s.stub.messages = [
      assistant('a1', 'x', { parts: [approvalPart()], runId: 'run1' }),
    ]
    return s
  }

  test('an approval is answered once', async () => {
    const { conversation, answers } = waiting()
    const request = {
      ...base('r1'),
      approvalId: 'ap1',
      decision: 'allow' as const,
      actor: { type: 'human' as const },
    }
    expect((await conversation.approve(request)).outcome).toBe('accepted')
    expect(
      await conversation.approve({
        ...request,
        requestId: 'r2',
        decision: 'deny',
      }),
    ).toMatchObject({
      outcome: 'refused',
      code: 'already_answered',
    })
    expect(answers).toEqual([
      {
        runId: 'run1',
        approvalId: 'ap1',
        toolCallId: 'tc1',
        choice: { optionId: 'yes' },
      },
    ])
  })

  test('a model cannot answer, and only the pending approval can be answered', async () => {
    const { conversation, answers } = waiting()
    const agent = await conversation.approve({
      ...base('r1'),
      approvalId: 'ap1',
      decision: 'allow',
      actor: { type: 'agent', runId: 'run1' },
    })
    expect(agent).toMatchObject({ outcome: 'refused', code: 'human_only' })
    const other = await conversation.approve({
      ...base('r2'),
      approvalId: 'zzz',
      decision: 'allow',
      actor: { type: 'human' },
    })
    expect(other).toMatchObject({
      outcome: 'refused',
      code: 'approval_not_pending',
    })
    expect(answers.length).toBe(0)
  })

  // The owner takes the first answer to an approval and refuses a different one, so asking again
  // cannot apply it twice; before, the run waited for good when the first had not arrived.
  test('an answer whose result is unknown can be given again while the question is asked', async () => {
    const s = waiting()
    const calls: number[] = []
    const conversation = createConversation({
      runtime: s.stub.runtime,
      workspaceId: 'w1',
      services: {
        answerApproval: async () => {
          calls.push(1)
          throw new Error('socket closed')
        },
        sendInput: async ({ text }) => ({
          inputId: 'in-1',
          text,
          status: 'queued',
        }),
      },
    })
    const request = {
      ...base('r1'),
      approvalId: 'ap1',
      decision: 'allow' as const,
      actor: { type: 'human' as const },
    }
    expect((await conversation.approve(request)).outcome).toBe('uncertain')
    expect(calls.length).toBe(1)
    expect(
      (await conversation.approve({ ...request, requestId: 'r2' })).outcome,
    ).toBe('uncertain')
    expect(calls.length).toBe(2)
    s.stub.messages = []
    expect(
      await conversation.approve({ ...request, requestId: 'r3' }),
    ).toMatchObject({ outcome: 'refused', code: 'approval_not_pending' })
    expect(calls.length).toBe(2)
    conversation.dispose()
  })
})

describe('dispose', () => {
  test('stops all delivery, drops the runtime subscriptions and refuses actions', async () => {
    const { stub, conversation, runFrame, framePending, cancelled } = setup()
    const seen: ConversationSnapshot[] = []
    conversation.subscribe((s) => seen.push(s))
    expect(stub.listenerCount()).toBe(2)
    stub.isRunning = true
    stub.messages = [assistant('a1', 'x')]
    stub.emit()
    stub.messages = [assistant('a1', 'xy')]
    stub.emit()
    expect(framePending()).toBe(true)
    const before = seen.length
    conversation.dispose()
    expect(cancelled()).toBe(1)
    expect(stub.listenerCount()).toBe(0)
    runFrame()
    stub.emit()
    expect(seen.length).toBe(before)
    expect(
      await conversation.send({
        ...base('r'),
        clientMessageId: 'c',
        text: 'hi',
      }),
    ).toMatchObject({ outcome: 'refused', code: 'disposed' })
  })
})
