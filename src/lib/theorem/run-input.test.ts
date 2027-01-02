import { expect, mock, test } from 'bun:test'
import { createRunInputQueue, inputReceipt, runInputReceipt } from './run-input'
import type { InputReceipt, RunInputHost } from './run-input'

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}
const receipt = (
  status: InputReceipt['status'] = 'queued',
  reason?: string,
): InputReceipt => ({
  inputId: 'input-1',
  text: 'Use the smaller design',
  status,
  ...(reason ? { reason } : {}),
})

function harness() {
  const storage = new Map<string, string>()
  const local = {
    threadId: 'thread-1' as string | undefined,
    runId: 'run-1' as string | undefined,
    isRunning: true,
    isLoading: false,
    inputs: [] as InputReceipt[],
  }
  const durable = {
    active: true,
    runId: 'run-1' as string | undefined,
    inputs: [] as InputReceipt[],
    userTexts: [] as string[],
  }
  const host: RunInputHost = {
    snapshot: () => local,
    refresh: mock(async () => durable),
    send: mock(async () => receipt()),
    receipts: mock(async () => [receipt('delivered')]),
    append: mock(() => {}),
    changed: mock(() => {}),
    describeError: (error) =>
      error instanceof Error ? error.message : 'Request failed.',
    attemptId: 'attempt-1',
    storage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        storage.set(key, value)
      },
      removeItem: (key) => {
        storage.delete(key)
      },
    },
  }
  return { host, local, durable, storage, queue: createRunInputQueue(host) }
}

test('busy text goes to the same native run and waits for its delivery receipt', async () => {
  const h = harness()
  expect(h.queue.submit('Use the smaller design')).toBe(true)
  await settle()
  expect(h.host.send).toHaveBeenCalledTimes(1)
  const item = h.queue.getSnapshot()[0]!
  expect(h.host.send).toHaveBeenCalledWith('run-1', item.text, item.id)
  expect(item.state).toBe('queued')
  expect(h.host.append).not.toHaveBeenCalled()
  h.local.inputs = [receipt('delivered')]
  h.queue.observe()
  expect(h.queue.getSnapshot()).toEqual([])
  expect(h.storage.size).toBe(0)
})

test("words from outside are never queued or sent again as the person's", async () => {
  const h = harness()
  const outside: InputReceipt = {
    inputId: 'input-outside',
    text: 'hubot commented',
    status: 'not_delivered',
    reason: 'run_ended',
  }
  h.local.inputs = [outside]
  h.durable.inputs = [outside]
  h.queue.observe()
  await settle()
  h.queue.submit('Use the smaller design')
  await settle()
  h.local.inputs = [receipt('delivered'), outside]
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.queue.getSnapshot()).toEqual([])
  expect(h.host.send).toHaveBeenCalledTimes(1)
  expect(h.host.append).not.toHaveBeenCalled()
})

test('inputReceipt carries origin when present and omits it when null', () => {
  const origin = { from: 'hubot', place: 'a GitHub comment on octo/app#1' }
  expect(
    inputReceipt({
      inputId: 'in-1',
      text: 'hi',
      status: 'delivered',
      origin,
    }),
  ).toEqual({
    inputId: 'in-1',
    text: 'hi',
    status: 'delivered',
    origin,
  })
  expect(
    inputReceipt({
      inputId: 'in-2',
      text: 'mine',
      status: 'delivered',
      origin: null,
    }),
  ).toEqual({
    inputId: 'in-2',
    text: 'mine',
    status: 'delivered',
  })
})

test('input entered before the first run event waits for durable thread and run identities', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.queue.submit('Use the smaller design')
  await settle()
  expect(h.host.send).not.toHaveBeenCalled()
  h.local.threadId = 'thread-1'
  h.queue.observe()
  await settle()
  expect(h.host.send).toHaveBeenCalledTimes(1)
  expect(h.queue.getSnapshot()[0]?.runId).toBe('run-1')
})

test('a chat that already has an id leaves input saved for a chat still being created', () => {
  const h = harness()
  h.storage.set(
    'theorem.run-input.pending:',
    JSON.stringify([
      { id: 'early', text: 'Keep this aside', state: 'waiting' },
    ]),
  )
  h.queue.observe()
  expect(h.queue.getSnapshot()).toEqual([])
  h.local.threadId = undefined
  h.queue.submit('Stays with this chat')
  expect(h.storage.get('theorem.run-input.pending:')).toContain(
    'Keep this aside',
  )
  expect(h.storage.get('theorem.run-input.thread-1')).toContain(
    'Stays with this chat',
  )
})

test('input accepted while a new chat is being created survives a remount of that chat and moves to its durable id', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  expect(h.queue.submit('Use the smaller design')).toBe(true)
  const saved = JSON.parse(h.storage.get('theorem.run-input.pending:')!) as {
    attemptId: string
    items: Array<{ id: string; text: string }>
  }
  expect(saved.attemptId).toBe('attempt-1')
  const pendingId = saved.items[0]
  expect(pendingId?.text).toBe('Use the smaller design')
  expect(h.storage.has('theorem.run-input.thread-1')).toBe(false)

  h.queue.dispose()
  const reloaded = createRunInputQueue(h.host)
  reloaded.observe()
  expect(reloaded.getSnapshot()[0]?.id).toBe(pendingId?.id)
  expect(reloaded.getSnapshot()[0]?.state).toBe('waiting')

  h.local.threadId = 'thread-1'
  h.local.runId = 'run-1'
  reloaded.observe()
  await settle()
  expect(h.storage.has('theorem.run-input.pending:')).toBe(false)
  expect(h.storage.get('theorem.run-input.thread-1')).toContain(
    'Use the smaller design',
  )
  expect(h.host.send).toHaveBeenCalledWith(
    'run-1',
    'Use the smaller design',
    pendingId?.id,
  )
})

test('a follow-up saved for one new chat is not sent when a later chat is created', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  expect(h.queue.submit('Use the smaller design')).toBe(true)
  h.queue.dispose()

  h.host.attemptId = 'attempt-2'
  const later = createRunInputQueue(h.host)
  later.observe()
  const recovered = later.getSnapshot()[0]
  expect(recovered?.text).toBe('Use the smaller design')
  expect(recovered?.state).toBe('failed')
  expect(recovered?.retryAsTurn).toBe(true)

  h.local.threadId = 'thread-2'
  h.local.runId = 'run-2'
  h.durable.runId = 'run-2'
  later.observe()
  await settle()
  expect(h.host.send).not.toHaveBeenCalled()
  expect(h.host.append).not.toHaveBeenCalled()

  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.durable.runId = undefined
  later.retry(recovered!.id)
  await settle()
  expect(h.host.send).not.toHaveBeenCalled()
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
})

test('retry on a fresh chat keeps the text until the send is saved', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.queue.submit('Use the smaller design')
  h.queue.dispose()

  h.host.attemptId = 'attempt-2'
  h.local.isRunning = false
  const later = createRunInputQueue(h.host)
  later.observe()
  const recovered = later.getSnapshot()[0]!
  expect(recovered.state).toBe('failed')
  later.retry(recovered.id)
  await settle()
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
  expect(h.host.send).not.toHaveBeenCalled()
  expect(h.storage.get('theorem.run-input.pending:')).toContain(
    'Use the smaller design',
  )

  later.dispose()
  h.host.attemptId = 'attempt-3'
  const reloaded = createRunInputQueue(h.host)
  reloaded.observe()
  expect(reloaded.getSnapshot()[0]?.text).toBe('Use the smaller design')
  expect(reloaded.getSnapshot()[0]?.state).toBe('failed')
  expect(h.host.append).toHaveBeenCalledTimes(1)
})

test('a saved send or durable user message releases the retried text', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.local.isRunning = false
  h.host.attemptId = 'attempt-2'
  h.storage.set(
    'theorem.run-input.pending:',
    JSON.stringify({
      attemptId: 'attempt-1',
      items: [
        {
          id: 'early',
          text: 'Use the smaller design',
          state: 'failed',
          retryAsTurn: true,
        },
      ],
    }),
  )
  const later = createRunInputQueue(h.host)
  later.observe()
  later.retry(later.getSnapshot()[0]!.id)
  h.local.threadId = 'thread-9'
  h.host.savedSend = () => 'Use the smaller design'
  later.observe()
  expect(later.getSnapshot()).toEqual([])
  expect(h.storage.has('theorem.run-input.pending:')).toBe(false)

  h.storage.set(
    'theorem.run-input.pending:',
    JSON.stringify({
      attemptId: 'attempt-1',
      items: [
        {
          id: 'early',
          text: 'Use the smaller design',
          state: 'failed',
          retryAsTurn: true,
        },
      ],
    }),
  )
  h.host.savedSend = () => undefined
  h.local.threadId = undefined
  const byHistory = createRunInputQueue(h.host)
  byHistory.observe()
  byHistory.retry(byHistory.getSnapshot()[0]!.id)
  h.local.threadId = 'thread-9'
  h.durable.userTexts = ['Use the smaller design']
  h.durable.active = false
  byHistory.observe()
  await settle()
  expect(byHistory.getSnapshot()).toEqual([])
})

test('an ambiguous command response is not resent automatically and explicit retry keeps its identity', async () => {
  const h = harness()
  h.host.send = mock()
    .mockRejectedValueOnce(new TypeError('Network disconnected.'))
    .mockResolvedValueOnce(receipt())
  h.queue.submit('Use the smaller design')
  await settle()
  const saved = h.queue.getSnapshot()[0]!
  expect(saved.state).toBe('failed')
  h.queue.observe()
  h.queue.observe()
  await settle()
  expect(h.host.send).toHaveBeenCalledTimes(1)
  h.queue.retry(saved.id)
  await settle()
  expect(h.host.send).toHaveBeenNthCalledWith(2, 'run-1', saved.text, saved.id)
  expect(h.host.append).not.toHaveBeenCalled()
})

test('reload restores unknown outcomes without changing the original request key or run', async () => {
  const h = harness()
  h.host.send = mock(async () => {
    throw new TypeError('Reply lost.')
  })
  h.queue.submit('Use the smaller design')
  await settle()
  const saved = h.queue.getSnapshot()[0]!
  h.queue.dispose()
  h.host.send = mock(async () => receipt())
  const reloaded = createRunInputQueue(h.host)
  reloaded.observe()
  expect(reloaded.getSnapshot()[0]?.id).toBe(saved.id)
  expect(h.host.send).not.toHaveBeenCalled()
  reloaded.retry(saved.id)
  await settle()
  expect(h.host.send).toHaveBeenCalledWith('run-1', saved.text, saved.id)
})

test('closed input waits for both the observer and authoritative active/pending state to clear', async () => {
  const h = harness()
  h.host.send = mock(async () => {
    throw { body: { code: 'run_input_closed' } }
  })
  h.queue.submit('Use the smaller design')
  await settle()
  expect(h.queue.getSnapshot()[0]?.state).toBe('next')
  h.local.isRunning = false
  h.local.runId = undefined
  h.queue.observe()
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  h.durable.active = false
  h.local.isRunning = true
  h.queue.observe()
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  h.local.isRunning = false
  h.queue.observe()
  await settle()
  expect(h.host.append).toHaveBeenCalledTimes(1)
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
  expect(h.queue.getSnapshot()).toEqual([])
})

test('a delivered input found in terminal receipts never becomes a duplicate user turn', async () => {
  const h = harness()
  h.queue.submit('Use the smaller design')
  await settle()
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.host.receipts).toHaveBeenCalledWith('run-1')
  expect(h.queue.getSnapshot()).toEqual([])
  expect(h.host.append).not.toHaveBeenCalled()
})

test('a confirmed undelivered input becomes a normal next turn after settlement', async () => {
  const h = harness()
  h.host.receipts = mock(async () => [receipt('not_delivered', 'run_ended')])
  h.queue.submit('Use the smaller design')
  await settle()
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.host.append).toHaveBeenCalledTimes(1)
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
})

test('undelivered input never becomes a new turn for a different recipient', async () => {
  const h = harness()
  let recipient = 'agent:ada'
  h.host.recipient = () => recipient
  h.host.receipts = mock(async () => [receipt('not_delivered', 'run_ended')])
  h.queue.submit('Use the smaller design')
  await settle()
  recipient = 'agent:bo'
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  const kept = h.queue.getSnapshot()[0]!
  expect(kept).toMatchObject({
    state: 'failed',
    text: 'Use the smaller design',
    recipient: 'agent:ada',
  })
  h.queue.retry(kept.id)
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  recipient = 'agent:ada'
  h.queue.retry(kept.id)
  await settle()
  expect(h.host.append).toHaveBeenCalledTimes(1)
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
})

test('missing receipts and failed authoritative reads cannot authorize another send', async () => {
  const h = harness()
  h.host.receipts = mock(async () => [])
  h.queue.submit('Use the smaller design')
  await settle()
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.queue.getSnapshot()[0]?.state).toBe('queued')
  expect(h.host.append).not.toHaveBeenCalled()
  h.host.refresh = mock(async () => {
    throw new Error('Offline')
  })
  h.queue.observe()
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
})

test('Stop leaves undelivered text available without automatically starting another response', async () => {
  const h = harness()
  h.host.receipts = mock(async () => [
    receipt('not_delivered', 'run_cancelled'),
  ])
  h.queue.submit('Use the smaller design')
  await settle()
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  const item = h.queue.getSnapshot()[0]!
  expect(item.state).toBe('failed')
  h.queue.retry(item.id)
  await settle()
  expect(h.host.append).toHaveBeenCalledTimes(1)
  expect(h.host.append).toHaveBeenCalledWith(item.text)
})

test('switching away while checking settlement does not append to a detached runtime', async () => {
  const h = harness()
  let finish!: (value: typeof h.durable) => void
  h.host.refresh = mock(
    () =>
      new Promise<typeof h.durable>((resolve) => {
        finish = resolve
      }),
  )
  h.local.runId = undefined
  h.local.isRunning = false
  h.queue.submit('Use the smaller design')
  h.queue.dispose()
  finish({ active: false, inputs: [], runId: undefined, userTexts: [] })
  await settle()
  expect(h.host.append).not.toHaveBeenCalled()
  expect(h.storage.size).toBe(1)
})

test('a closed retry after an unknown response reconciles the original command key before fallback', async () => {
  const h = harness()
  h.host.send = mock()
    .mockRejectedValueOnce(new TypeError('Reply lost.'))
    .mockRejectedValueOnce({ body: { code: 'run_input_closed' } })
  h.queue.submit('Use the smaller design')
  await settle()
  const item = h.queue.getSnapshot()[0]!
  h.host.receipts = mock(async () => [
    { ...receipt('delivered'), requestKey: item.id },
  ])
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.retry(item.id)
  await settle()
  expect(h.host.receipts).toHaveBeenCalledWith('run-1')
  expect(h.host.append).not.toHaveBeenCalled()
  expect(h.queue.getSnapshot()).toEqual([])
})

test('a queued command receipt cannot be treated as a confirmed refusal', async () => {
  const h = harness()
  h.host.send = mock(async () => {
    throw { body: { code: 'run_input_closed' } }
  })
  h.queue.submit('Use the smaller design')
  await settle()
  const item = h.queue.getSnapshot()[0]!
  h.host.receipts = mock(async () => [{ ...receipt(), requestKey: item.id }])
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.queue.getSnapshot()[0]?.state).toBe('queued')
  expect(h.host.append).not.toHaveBeenCalled()
})

test('a delivery seen before the POST acknowledgment is not downgraded by its queued receipt', async () => {
  const h = harness()
  let acknowledge!: (value: InputReceipt) => void
  h.host.send = mock(
    () =>
      new Promise<InputReceipt>((resolve) => {
        acknowledge = resolve
      }),
  )
  h.queue.submit('Use the smaller design')
  h.local.inputs = [receipt('delivered')]
  h.queue.observe()
  acknowledge(receipt())
  await settle()
  expect(h.queue.getSnapshot()).toEqual([])
  expect(h.host.append).not.toHaveBeenCalled()
})

test('Stop before the first run ID keeps input as an explicit next-turn choice', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.queue.submit('Use the smaller design')
  h.queue.stop()
  h.local.threadId = 'thread-1'
  h.local.isRunning = false
  h.durable.active = false
  h.queue.observe()
  await settle()
  expect(h.host.send).not.toHaveBeenCalled()
  expect(h.host.append).not.toHaveBeenCalled()
  expect(h.queue.getSnapshot()[0]?.state).toBe('failed')
  h.queue.retry(h.queue.getSnapshot()[0]!.id)
  await settle()
  expect(h.host.append).toHaveBeenCalledWith('Use the smaller design')
})

test('malformed persisted data does not break the composer, and recoverable text is retained', async () => {
  for (const saved of ['not JSON', 'null', '{}', '[null, 5, {}]']) {
    const h = harness()
    h.storage.set('theorem.run-input.thread-1', saved)
    expect(() => h.queue.observe()).not.toThrow()
    expect(h.queue.submit('Fresh message')).toBe(true)
    await settle()
    expect(h.host.send).toHaveBeenCalledTimes(1)
  }
  const h = harness()
  h.storage.set(
    'theorem.run-input.thread-1',
    JSON.stringify([{ text: 'Keep these recovered words', state: 'nonsense' }]),
  )
  h.queue.observe()
  expect(h.queue.getSnapshot()[0]?.text).toBe('Keep these recovered words')
  expect(h.queue.getSnapshot()[0]?.state).toBe('failed')
  expect(h.host.send).not.toHaveBeenCalled()
})

test('restored pending input remains visible until this runtime actually displays its receipt', async () => {
  const h = harness()
  h.storage.set(
    'theorem.run-input.thread-1',
    JSON.stringify([
      {
        id: 'key-1',
        runId: 'run-1',
        inputId: 'input-1',
        text: 'Use the smaller design',
        state: 'queued',
        visible: true,
      },
    ]),
  )
  h.queue.observe()
  expect(h.queue.getSnapshot()[0]?.visible).toBe(false)
  h.local.inputs = [receipt()]
  h.queue.observe()
  expect(h.queue.getSnapshot()[0]?.visible).toBe(true)
  h.local.inputs = []
  h.queue.observe()
  expect(h.queue.getSnapshot()[0]?.visible).toBe(false)
})

test('a caller-supplied id names one message and is sent once', async () => {
  const h = harness()
  expect(h.queue.submit('Use the smaller design', 'client-1')).toBe(true)
  await settle()
  expect(h.host.send).toHaveBeenCalledTimes(1)
  expect(h.host.send).toHaveBeenCalledWith(
    'run-1',
    'Use the smaller design',
    'client-1',
  )
  expect(h.queue.getSnapshot()[0]?.id).toBe('client-1')

  // The same message offered again keeps its row and makes no second request.
  expect(h.queue.submit('Use the smaller design', 'client-1')).toBe(true)
  await settle()
  expect(h.queue.getSnapshot()).toHaveLength(1)
  expect(h.host.send).toHaveBeenCalledTimes(1)

  // Another message claiming that id is refused: nothing is queued or sent under it.
  expect(h.queue.submit('Different words altogether', 'client-1')).toBe(false)
  expect(h.queue.getSnapshot().map((item) => item.text)).toEqual([
    'Use the smaller design',
  ])
  expect(h.host.send).toHaveBeenCalledTimes(1)
})

test('a dismissed row leaves the storage, so a reload does not bring it back', async () => {
  const h = harness()
  h.host.send = mock(async () => {
    throw new TypeError('Reply lost.')
  })
  expect(h.queue.submit('Use the smaller design', 'client-1')).toBe(true)
  await settle()
  expect(h.queue.getSnapshot()[0]?.state).toBe('failed')
  h.queue.dismiss('client-1')
  expect(h.queue.getSnapshot()).toEqual([])
  h.queue.dispose()
  const again = createRunInputQueue(h.host)
  expect(again.getSnapshot()).toEqual([])
  again.dispose()
})

test('a reload keeps a caller-supplied id, and its retry replays that same request', async () => {
  const h = harness()
  h.host.send = mock(async () => {
    throw new TypeError('Reply lost.')
  })
  expect(h.queue.submit('Use the smaller design', 'client-1')).toBe(true)
  await settle()
  expect(h.queue.getSnapshot()[0]?.state).toBe('failed')
  h.queue.dispose()

  h.host.send = mock(async () => receipt())
  const reloaded = createRunInputQueue(h.host)
  reloaded.observe()
  // The unconfirmed send comes back as the same message, under the same id and run, and recovery
  // alone does not send it again.
  expect(reloaded.getSnapshot()[0]?.id).toBe('client-1')
  expect(reloaded.getSnapshot()[0]?.runId).toBe('run-1')
  expect(h.host.send).not.toHaveBeenCalled()
  // Offering that message again after the reload cannot duplicate it.
  expect(reloaded.submit('Use the smaller design', 'client-1')).toBe(true)
  expect(reloaded.getSnapshot()).toHaveLength(1)
  expect(h.host.send).not.toHaveBeenCalled()

  reloaded.retry('client-1')
  await settle()
  expect(h.host.send).toHaveBeenCalledTimes(1)
  expect(h.host.send).toHaveBeenCalledWith(
    'run-1',
    'Use the smaller design',
    'client-1',
  )
})

test('a kept record belongs to the conversation that wrote it', async () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.host.attemptId = 'attempt-1'
  h.host.pendingKey = 'theorem.run-input.pending:attempt-1'
  const first = createRunInputQueue(h.host)
  expect(first.submit('Use the smaller design')).toBe(true)
  expect(h.storage.has('theorem.run-input.pending:attempt-1')).toBe(true)

  // Another conversation of the same session opens with no thread of its own, on the same
  // storage. Its record is its own, so it neither sees nor takes the first one's words.
  h.host.attemptId = 'attempt-2'
  h.host.pendingKey = 'theorem.run-input.pending:attempt-2'
  const second = createRunInputQueue(h.host)
  second.observe()
  expect(second.getSnapshot()).toEqual([])
  expect(h.storage.has('theorem.run-input.pending:attempt-1')).toBe(true)

  // Its own words land in its own record, and settling that record cannot clear the other's.
  expect(second.submit('Also keep the margins')).toBe(true)
  expect(h.storage.get('theorem.run-input.pending:attempt-2')).toContain(
    'Also keep the margins',
  )
  expect(h.storage.get('theorem.run-input.pending:attempt-1')).toContain(
    'Use the smaller design',
  )
  h.local.threadId = 'thread-2'
  second.observe()
  await settle()
  expect(h.storage.has('theorem.run-input.pending:attempt-1')).toBe(true)
  expect(h.storage.get('theorem.run-input.thread-2')).toContain(
    'Also keep the margins',
  )
  expect(h.storage.has('theorem.run-input.thread-1')).toBe(false)
  first.dispose()
  second.dispose()
})

test('a queue with no scoped record keeps the shared one of the session', () => {
  const h = harness()
  h.local.threadId = undefined
  h.local.runId = undefined
  h.host.attemptId = 'attempt-1'
  const queue = createRunInputQueue(h.host)
  expect(queue.submit('Use the smaller design')).toBe(true)
  expect(h.storage.has('theorem.run-input.pending:')).toBe(true)
  queue.dispose()
})

test('raw event decoding requires user_input and carries only the command receipt identity', () => {
  const part = { ...receipt(), type: 'user_input' }
  expect(
    runInputReceipt({ payload: { part }, idempotencyKey: 'chat-command:key-1' })
      ?.requestKey,
  ).toBe('key-1')
  expect(
    runInputReceipt({
      payload: { part: { ...part, type: 'text' } },
      idempotencyKey: 'chat-command:key-1',
    }),
  ).toBeUndefined()
  expect(
    runInputReceipt({ payload: { part }, idempotencyKey: 'different-key' })
      ?.requestKey,
  ).toBeUndefined()
})

test('a detached queue cannot overwrite the replacement queue after a delayed command ACK', async () => {
  const h = harness()
  let acknowledge!: (value: InputReceipt) => void
  h.host.send = mock(
    () =>
      new Promise<InputReceipt>((resolve) => {
        acknowledge = resolve
      }),
  )
  h.queue.submit('Use the smaller design')
  h.queue.dispose()
  h.host.send = mock(async (_runId, text) => ({
    ...receipt(),
    inputId: 'input-2',
    text,
  }))
  const replacement = createRunInputQueue(h.host)
  replacement.observe()
  replacement.submit('Also preserve the original colors')
  await settle()
  const stored = [...h.storage.values()]
  acknowledge(receipt())
  await settle()
  expect([...h.storage.values()]).toEqual(stored)
  expect(replacement.getSnapshot()).toHaveLength(2)
})

test('a detached queue cannot erase replacement recovery state after a delayed receipt read', async () => {
  const h = harness()
  h.queue.submit('Use the smaller design')
  await settle()
  let finishReceipts!: (value: InputReceipt[]) => void
  h.host.receipts = mock(
    () =>
      new Promise<InputReceipt[]>((resolve) => {
        finishReceipts = resolve
      }),
  )
  h.local.isRunning = false
  h.local.runId = undefined
  h.durable.active = false
  h.queue.observe()
  await settle()
  h.queue.dispose()
  h.local.isRunning = true
  h.local.runId = 'run-2'
  h.durable.active = true
  h.durable.runId = 'run-2'
  h.host.send = mock(async (_runId, text) => ({
    ...receipt(),
    inputId: 'input-2',
    text,
  }))
  const replacement = createRunInputQueue(h.host)
  replacement.observe()
  replacement.submit('Also preserve the original colors')
  await settle()
  const stored = [...h.storage.values()]
  finishReceipts([receipt('delivered')])
  await settle()
  expect([...h.storage.values()]).toEqual(stored)
  expect(replacement.getSnapshot()).toHaveLength(2)
})

test('after a reload a kept message still knows how it may be retried', () => {
  const h = harness()
  h.local.threadId = 'thread-1'
  const kept = {
    id: 'one', text: 'Use the smaller design', state: 'failed', runId: 'run-1',
    retryAsTurn: true, notDelivered: true, stopped: true, handoff: true,
  }
  h.storage.set('theorem.run-input.thread-1', JSON.stringify([kept]))
  const queue = createRunInputQueue(h.host)
  queue.observe()
  expect(queue.getSnapshot()[0]).toMatchObject({
    text: 'Use the smaller design', retryAsTurn: true, notDelivered: true, stopped: true, handoff: true,
  })
})
