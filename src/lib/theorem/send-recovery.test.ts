import { expect, test } from 'bun:test'
import { TheoremClient, TheoremError } from '@theoremharness/sdk'
import { createTheoremChatAdapter } from '@theoremharness/sdk/assistant-ui'
import type { ChatModelRunOptions } from '@assistant-ui/react'
import { RefusedSend, createSendRecovery } from './send-recovery'

function storageFixture() {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
    values,
  }
}

const options = {
  messages: [
    {
      id: 'local-user',
      role: 'user',
      content: [{ type: 'text', text: 'Hello' }],
      attachments: [],
    },
  ],
  abortSignal: new AbortController().signal,
  runConfig: {},
} as unknown as ChatModelRunOptions

test('the real SDK adapter keeps a partial send replayable after reload', async () => {
  const storage = storageFixture()
  const requests: Request[] = []
  let failStart = true
  const transport = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      const path = new URL(request.url).pathname
      if (path.endsWith('/bootstrap'))
        return Response.json({ csrfToken: 'old-csrf' })
      if (path.endsWith('/threads/thread-1'))
        return Response.json({
          thread: { selectedBranchId: 'branch-1', revision: 1 },
          messages: [],
        })
      requests.push(request.clone())
      return failStart
        ? Response.json(
            {
              code: 'chat_run_start_pending',
              detail: 'temporarily unavailable',
            },
            { status: 503 },
          )
        : Response.json({ run: { runId: 'run-1' } }, { status: 201 })
    },
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, transport)
  const client = new TheoremClient({
    baseUrl: 'https://example.test',
    auth: false,
    fetch: recovery.fetch,
    maxRetries: 0,
  })
  const adapter = createTheoremChatAdapter({ client, threadId: 'thread-1' })
  const consume = async () => {
    const result = adapter.run(options)
    if (!(Symbol.asyncIterator in result)) {
      await result
      return
    }
    for await (const _ of result) {
      /* consume */
    }
  }
  await expect(consume()).rejects.toThrow()
  expect(requests).toHaveLength(1)
  expect(recovery.has('thread-1')).toBe(true)
  expect([...storage.values.values()].join()).not.toContain('old-csrf')

  // A fresh recovery owner represents a browser reload. Keep the original
  // body, key and precondition, while refreshing only the session's CSRF.
  failStart = false
  const reloaded = createSendRecovery(storage, transport)
  expect(
    await reloaded.resume('thread-1', 'https://example.test', 'new-csrf'),
  ).toBe('run-1')
  expect(await requests[1]!.text()).toBe(await requests[0]!.text())
  expect(requests[1]!.headers.get('Idempotency-Key')).toBe(
    requests[0]!.headers.get('Idempotency-Key'),
  )
  expect(requests[1]!.headers.get('If-Match')).toBe('1')
  expect(requests[1]!.headers.get('X-CSRF-Token')).toBe('new-csrf')
  expect(reloaded.has('thread-1')).toBe(false)
})

test('recovery survives expired auth and refuses replacement text', async () => {
  const storage = storageFixture()
  let status = 503
  const transport = Object.assign(
    async () =>
      Response.json(
        {
          code:
            status === 503
              ? 'chat_run_start_pending'
              : 'authentication_required',
        },
        { status },
      ),
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, transport)
  await recovery.fetch(
    'https://example.test/api/chat/v1/threads/thread-1/messages',
    {
      method: 'POST',
      headers: { 'Idempotency-Key': 'stable-key', 'If-Match': '1' },
      body: JSON.stringify({ text: 'Hello', branchId: 'branch-1' }),
    },
  )
  status = 401
  await expect(
    recovery.resume('thread-1', 'https://example.test', 'csrf'),
  ).rejects.toThrow()
  expect(recovery.has('thread-1')).toBe(true)
  await expect(
    recovery.resume('thread-1', 'https://example.test', 'csrf', 'Different'),
  ).rejects.toThrow('previous message')
})

test('definitive initial rejection clears the journal, network ambiguity retains it', async () => {
  const storage = storageFixture()
  let unavailable = false
  const transport = Object.assign(
    async () => {
      if (unavailable) throw new TypeError('Network disconnected')
      return Response.json({ code: 'chat_scope_required' }, { status: 403 })
    },
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, transport)
  const send = () =>
    recovery.fetch(
      'https://example.test/api/chat/v1/threads/thread-1/messages',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': 'stable-key', 'If-Match': '1' },
        body: JSON.stringify({ text: 'Hello', branchId: 'branch-1' }),
      },
    )
  await send()
  expect(recovery.has('thread-1')).toBe(false)
  unavailable = true
  await expect(send()).rejects.toThrow('Network disconnected')
  expect(recovery.has('thread-1')).toBe(true)
})

test('known precommit 503 allows a corrected send', async () => {
  const storage = storageFixture()
  const transport = Object.assign(
    async () =>
      Response.json({ code: 'chat_model_credential_missing' }, { status: 503 }),
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, transport)
  await recovery.fetch(
    'https://example.test/api/chat/v1/threads/thread-1/messages',
    {
      method: 'POST',
      headers: { 'Idempotency-Key': 'stable-key', 'If-Match': '1' },
      body: JSON.stringify({ text: 'Hello', branchId: 'branch-1' }),
    },
  )
  expect(recovery.has('thread-1')).toBe(false)
})

test('aborting recovery preserves its identity for the next reload', async () => {
  const storage = storageFixture()
  let hang = false
  const transport = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      if (!hang)
        return Response.json(
          { code: 'chat_run_start_pending' },
          { status: 503 },
        )
      return new Promise<Response>((_, reject) => {
        request.signal.addEventListener(
          'abort',
          () => reject(request.signal.reason),
          { once: true },
        )
      })
    },
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, transport)
  await recovery.fetch(
    'https://example.test/api/chat/v1/threads/thread-1/messages',
    {
      method: 'POST',
      headers: { 'Idempotency-Key': 'stable-key', 'If-Match': '1' },
      body: JSON.stringify({ text: 'Hello', branchId: 'branch-1' }),
    },
  )
  hang = true
  const controller = new AbortController()
  const pending = recovery.resume(
    'thread-1',
    'https://example.test',
    'csrf',
    undefined,
    controller.signal,
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  controller.abort()
  await expect(pending).rejects.toThrow()
  expect(recovery.has('thread-1')).toBe(true)
})

const sendHello = (recovery: ReturnType<typeof createSendRecovery>) =>
  recovery.fetch('https://example.test/api/chat/v1/threads/thread-1/messages', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'stable-key', 'If-Match': '1' },
    body: JSON.stringify({ text: 'Hello', branchId: 'branch-1' }),
  })

const otherOperations = [
  ...Array.from({ length: 9 }, (_, index) => `kit.action${index}`),
  'app.check',
  'app.control',
  'workbench.read',
  'workbench.act',
  'ui.present',
  'ui.view',
].map((name) => ({ name }))
const faceOperations = ['face.read', 'face.perform', 'face.define'].map(
  (name) => ({ name }),
)
const capabilityTurn = {
  text: 'Ask about the selected record',
  branchId: 'branch-1',
  contextReferences: [{ location: { resource: { kind: 'capability' } } }],
  clientSurface: { revision: 7, capabilities: ['component:Chart'] },
  clientOperations: [...otherOperations, ...faceOperations],
}

const sendCapabilityTurn = (
  recovery: ReturnType<typeof createSendRecovery>,
  body = capabilityTurn,
) =>
  recovery.fetch('https://example.test/api/chat/v1/threads/thread-1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'stable-key',
      'If-Match': '1',
      'X-CSRF-Token': 'old-csrf',
    },
    body: JSON.stringify(body),
  })

test('a legacy surface refusal retries the same turn and persists its retry body', async () => {
  const storage = storageFixture()
  const received: Array<{ headers: Headers; body: unknown }> = []
  const transport = Object.assign(
    async (input: RequestInfo | URL) => {
      const request = new Request(input)
      received.push({ headers: request.headers, body: await request.json() })
      if (received.length === 1) {
        return Response.json(
          {
            code: 'invalid_chat_request',
            detail: 'unknown field `capabilities`, expected `revision`',
          },
          { status: 422 },
        )
      }
      if (received.length === 2) throw new TypeError('Network disconnected')
      return Response.json({ run: { runId: 'run-1' } }, { status: 201 })
    },
    { preconnect: fetch.preconnect },
  )
  await expect(
    sendCapabilityTurn(createSendRecovery(storage, transport)),
  ).rejects.toThrow('Network disconnected')

  const reloaded = createSendRecovery(storage, transport)
  expect(
    await reloaded.resume('thread-1', 'https://example.test', 'new-csrf'),
  ).toBe('run-1')
  const compatible = {
    ...capabilityTurn,
    clientSurface: { revision: 7 },
    clientOperations: otherOperations,
  }
  expect(received.map(({ body }) => body)).toEqual([
    capabilityTurn,
    compatible,
    compatible,
  ])
  expect(received.map(({ headers }) => headers.get('Idempotency-Key'))).toEqual(
    ['stable-key', 'stable-key', 'stable-key'],
  )
  expect(received.map(({ headers }) => headers.get('If-Match'))).toEqual([
    '1',
    '1',
    '1',
  ])
  expect(received.map(({ headers }) => headers.get('X-CSRF-Token'))).toEqual([
    'old-csrf',
    'old-csrf',
    'new-csrf',
  ])
  expect(reloaded.has('thread-1')).toBe(false)
})

test.each([
  [201, undefined],
  [422, 'unknown field `extra`, expected `revision`'],
])(
  'a %i turn without the legacy surface refusal is sent once',
  async (status, detail) => {
    const bodies: unknown[] = []
    const transport = Object.assign(
      async (input: RequestInfo | URL) => {
        bodies.push(await new Request(input).json())
        return status === 201
          ? Response.json({ run: { runId: 'run-1' } }, { status })
          : Response.json({ code: 'invalid_chat_request', detail }, { status })
      },
      { preconnect: fetch.preconnect },
    )
    const recovery = createSendRecovery(storageFixture(), transport)
    expect((await sendCapabilityTurn(recovery)).status).toBe(status)
    expect(bodies).toEqual([capabilityTurn])
    expect(recovery.has('thread-1')).toBe(false)
  },
)

test('a legacy refusal on replay does not rewrite an ambiguous original send', async () => {
  const bodies: unknown[] = []
  const transport = Object.assign(
    async (input: RequestInfo | URL) => {
      bodies.push(await new Request(input).json())
      if (bodies.length === 1) throw new TypeError('Network disconnected')
      return Response.json(
        {
          code: 'invalid_chat_request',
          detail: 'unknown field `capabilities`, expected `revision`',
        },
        { status: 422 },
      )
    },
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storageFixture(), transport)
  await expect(sendCapabilityTurn(recovery)).rejects.toThrow(
    'Network disconnected',
  )
  await expect(
    recovery.resume('thread-1', 'https://example.test', 'csrf'),
  ).rejects.toBeInstanceOf(RefusedSend)
  expect(bodies).toEqual([capabilityTurn, capabilityTurn])
})

test.each([
  [
    'the complete face group fits when removed',
    [...otherOperations, ...faceOperations],
    true,
  ],
  [
    'only part of the face group is present',
    [...otherOperations, ...faceOperations.slice(1)],
    false,
  ],
  [
    'the remaining operations still exceed the limit',
    [
      ...otherOperations,
      ...faceOperations,
      { name: 'one.more' },
      { name: 'one.last' },
    ],
    false,
  ],
] as const)(
  'an operation limit refusal retries only when %s',
  async (_, operations, retry) => {
    const bodies: unknown[] = []
    const transport = Object.assign(
      async (input: RequestInfo | URL) => {
        bodies.push(await new Request(input).json())
        if (bodies.length > 1)
          return Response.json({ run: { runId: 'run-1' } }, { status: 201 })
        return Response.json(
          {
            code: 'client_operations_invalid',
            detail: 'at most 16 client operations may be declared',
          },
          { status: 422 },
        )
      },
      { preconnect: fetch.preconnect },
    )
    const recovery = createSendRecovery(storageFixture(), transport)
    const turn = { ...capabilityTurn, clientOperations: [...operations] }
    expect((await sendCapabilityTurn(recovery, turn)).status).toBe(
      retry ? 201 : 422,
    )
    expect(bodies).toEqual(
      retry ? [turn, { ...turn, clientOperations: otherOperations }] : [turn],
    )
  },
)

/** A send whose run did not start, so it stays saved; `answer` answers its replay. */
async function savedSend(answer: () => Response) {
  let reply = () =>
    Response.json({ code: 'chat_run_start_pending' }, { status: 503 })
  const recovery = createSendRecovery(
    storageFixture(),
    Object.assign(async () => reply(), { preconnect: fetch.preconnect }),
  )
  await sendHello(recovery)
  expect(recovery.has('thread-1')).toBe(true)
  reply = answer
  return recovery
}

const replayed = (recovery: ReturnType<typeof createSendRecovery>) =>
  recovery
    .resume('thread-1', 'https://example.test', 'csrf')
    .catch((error: unknown) => error)

test.each([
  [409, 'chat_revision_conflict'],
  [409, 'chat_idempotency_conflict'],
  [409, 'chat_turn_superseded'],
  [404, 'chat_resource_not_found'],
  [410, 'chat_retention_expired'],
  [422, 'invalid_chat_field'],
  [503, 'chat_model_credential_missing'],
])('a replay refused with %i %s ends the send', async (status, code) => {
  const recovery = await savedSend(() => Response.json({ code }, { status }))

  const error = await replayed(recovery)

  expect(error).toBeInstanceOf(RefusedSend)
  expect((error as RefusedSend).text).toBe('Hello')
  expect(recovery.has('thread-1')).toBe(false)
})

test('a refused replay preserves the saved request’s origin, contextReferences, and owner, and refused-origin storage is scoped to account and thread', async () => {
  let attempt = 0
  const origin = { kind: 'app', name: 'Trip planner' }
  const contextReferences = [{ label: 'Trip App', excerpt: '{}' }]
  const storage = storageFixture()
  const recovery = createSendRecovery(
    storage,
    Object.assign(
      async (input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : String(input)
        if (url.endsWith('/api/chat/v1/bootstrap')) {
          return Response.json({
            csrfToken: 'csrf',
            tenantId: 't1',
            principalId: 'alice',
          })
        }
        attempt += 1
        if (attempt === 1)
          return Response.json(
            { code: 'chat_run_start_pending' },
            { status: 503 },
          )
        return Response.json({ code: 'chat_revision_conflict' }, { status: 409 })
      },
      { preconnect: fetch.preconnect },
    ),
  )
  await recovery.fetch('https://example.test/api/chat/v1/bootstrap')
  await recovery.fetch(
    'https://example.test/api/chat/v1/threads/thread-1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf',
        'Idempotency-Key': 'key-origin-1',
        'If-Match': '1',
      },
      body: JSON.stringify({
        text: 'App prompt',
        permissionMode: 'ask',
        webMode: 'off',
        origin,
        agent: 'agent-1',
        contextReferences,
      }),
    },
  )

  const error = await replayed(recovery)
  expect(error).toBeInstanceOf(RefusedSend)
  const refused = error as RefusedSend
  expect(refused.text).toBe('App prompt')
  expect(refused.origin).toEqual(origin)
  expect(refused.agent).toBe('agent-1')
  expect(JSON.parse(refused.retryBody)).toMatchObject({
    agent: 'agent-1',
    contextReferences,
    origin,
  })
  expect(refused.owner).toEqual({ tenantId: 't1', principalId: 'alice' })

  // Persisting and reading back across a reload requires matching account and thread.
  recovery.holdRefusedOrigin('thread-1', {
    text: refused.text,
    reason: 'Conflict',
    origin: refused.origin,
    retryKey: 'key-origin-1',
    retryBody: refused.retryBody,
    owner: refused.owner!,
  })
  const reloaded = createSendRecovery(
    storage,
    Object.assign(async () => new Response(), { preconnect: fetch.preconnect }),
  )
  expect(reloaded.readRefusedOrigin('thread-1', null)).toBeUndefined()
  expect(
    reloaded.readRefusedOrigin('thread-1', { tenantId: 't1', principalId: 'bob' }),
  ).toBeUndefined()
  expect(
    reloaded.readRefusedOrigin('thread-2', { tenantId: 't1', principalId: 'alice' }),
  ).toBeUndefined()
  expect(
    reloaded.readRefusedOrigin('thread-1', { tenantId: 't1', principalId: 'alice' }),
  ).toEqual({
    text: 'App prompt',
    reason: 'Conflict',
    origin,
    retryKey: 'key-origin-1',
    retryBody: refused.retryBody,
    owner: { tenantId: 't1', principalId: 'alice' },
  })
  reloaded.clearRefusedOrigin('thread-1')
  expect(
    reloaded.readRefusedOrigin('thread-1', { tenantId: 't1', principalId: 'alice' }),
  ).toBeUndefined()
})

test.each([
  [401, 'authentication_required'],
  [403, 'csrf_token_refused'],
  [408, 'request_timeout'],
  [425, 'too_early'],
  [429, 'rate_limited'],
  [500, 'internal_error'],
  [422, 'chat_run_start_pending'],
  [503, 'chat_run_start_pending'],
])('a replay answered %i %s stays saved', async (status, code) => {
  const recovery = await savedSend(() => Response.json({ code }, { status }))

  const error = await replayed(recovery)

  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect(recovery.has('thread-1')).toBe(true)
})

test('a 4xx that is not a Theorem problem says nothing about the send', async () => {
  const recovery = await savedSend(
    () => new Response('<h1>Not found</h1>', { status: 404 }),
  )

  const error = await replayed(recovery)

  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect((error as TheoremError).statusCode).toBe(404)
  expect(recovery.has('thread-1')).toBe(true)
})

const modelCannotStart = () =>
  Response.json(
    {
      code: 'chat_run_start_pending',
      detail: 'chat_model_credential_missing: no key for this model',
    },
    { status: 503 },
  )

test('a replay whose model cannot start ends the send, whose message went in', async () => {
  const recovery = await savedSend(modelCannotStart)

  const error = await replayed(recovery)

  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect(recovery.has('thread-1')).toBe(false)
})

test('a first send whose model cannot start leaves nothing saved', async () => {
  const recovery = createSendRecovery(
    storageFixture(),
    Object.assign(async () => modelCannotStart(), {
      preconnect: fetch.preconnect,
    }),
  )

  await sendHello(recovery)

  expect(recovery.has('thread-1')).toBe(false)
})

test('a refused text outlives a reload and is given back once', () => {
  const storage = storageFixture()
  const transport = Object.assign(async () => new Response(), {
    preconnect: fetch.preconnect,
  })
  createSendRecovery(storage, transport).holdRefused('thread-1', 'Hello')

  const reloaded = createSendRecovery(storage, transport)

  expect(reloaded.takeRefused('thread-2')).toBeUndefined()
  expect(reloaded.takeRefused('thread-1')).toBe('Hello')
  expect(reloaded.takeRefused('thread-1')).toBeUndefined()
})

test('two refused texts held for one thread are both kept', () => {
  const recovery = createSendRecovery(
    storageFixture(),
    Object.assign(async () => new Response(), { preconnect: fetch.preconnect }),
  )

  recovery.holdRefused('thread-1', 'First')
  recovery.holdRefused('thread-1', 'Second')

  expect(recovery.takeRefused('thread-1')).toBe('First\n\nSecond')
})

const TURNS = 'https://example.test/api/chat/v1/threads/thread-1/messages'

const turn = (headers: Record<string, string>, text = 'Hello') => ({
  method: 'POST',
  headers,
  body: JSON.stringify({ text, branchId: 'branch-1' }),
})

/**
 * A stand-in for Theorem's keyed chat endpoint, named as one. The first request under
 * a key commits and answers with a run; every later request under that key answers
 * with that same run and commits nothing. `loseNextResponse` kills an answer after its
 * commit, as a connection that dies mid-response does.
 */
function fixtureKeyedChat() {
  const runs = new Map<string, string>()
  const seen: Request[] = []
  let lose = false
  const transport = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init)
      seen.push(request.clone())
      const key = request.headers.get('Idempotency-Key') ?? ''
      if (!runs.has(key)) runs.set(key, `run-${runs.size + 1}`)
      if (lose) {
        lose = false
        throw new TypeError('Network connection lost')
      }
      return Response.json({ run: { runId: runs.get(key) } }, { status: 201 })
    },
    { preconnect: fetch.preconnect },
  )
  return {
    transport,
    seen,
    runs,
    loseNextResponse: () => {
      lose = true
    },
  }
}

test('a response lost after the commit is replayed under its original key and commits once', async () => {
  const storage = storageFixture()
  const server = fixtureKeyedChat()
  const recovery = createSendRecovery(storage, server.transport)
  server.loseNextResponse()

  await expect(sendHello(recovery)).rejects.toThrow('Network connection lost')
  expect(server.runs.size).toBe(1)
  expect(recovery.pendingKey('thread-1')).toBe('stable-key')

  // Reconnect: a fresh recovery over the same storage, in a session with a new CSRF
  // token. The saved key, body and precondition are all that carries over.
  const reconnected = createSendRecovery(storage, server.transport)
  expect(reconnected.pendingKey('thread-1')).toBe('stable-key')
  expect(
    await reconnected.resume('thread-1', 'https://example.test', 'fresh-csrf'),
  ).toBe('run-1')
  expect(server.runs.size).toBe(1)
  expect(server.seen.map((r) => r.headers.get('Idempotency-Key'))).toEqual([
    'stable-key',
    'stable-key',
  ])
  expect(await server.seen[1]!.text()).toBe(await server.seen[0]!.text())
  expect(server.seen[1]!.headers.get('If-Match')).toBe('1')
  expect(server.seen[1]!.headers.get('X-CSRF-Token')).toBe('fresh-csrf')
  expect(reconnected.has('thread-1')).toBe(false)

  // Positive control: the fixture does count commits. A send under another key is a
  // second one.
  await reconnected.fetch(
    TURNS,
    turn({ 'Idempotency-Key': 'next-key', 'If-Match': '2' }, 'Again'),
  )
  expect(server.runs.size).toBe(2)
})

test('a send under a new key is refused while the first send is unresolved', async () => {
  const server = fixtureKeyedChat()
  const recovery = createSendRecovery(storageFixture(), server.transport)
  server.loseNextResponse()
  await expect(sendHello(recovery)).rejects.toThrow('Network connection lost')
  const sendUnder = (key: string) =>
    recovery.fetch(TURNS, turn({ 'Idempotency-Key': key, 'If-Match': '1' }))

  await expect(sendUnder('replacement-key')).rejects.toThrow(
    'awaiting recovery',
  )
  expect(server.seen).toHaveLength(1)
  expect(recovery.pendingKey('thread-1')).toBe('stable-key')

  // Positive control: the same send under the same key is let through, and the
  // endpoint answers it with the run it already holds.
  expect((await sendUnder('stable-key')).status).toBe(201)
  expect(server.seen).toHaveLength(2)
  expect(server.runs.size).toBe(1)
})

test('a send without an idempotency key is not saved, so no replay can invent one', async () => {
  const storage = storageFixture()
  const server = fixtureKeyedChat()
  const recovery = createSendRecovery(storage, server.transport)
  server.loseNextResponse()

  await expect(
    recovery.fetch(TURNS, turn({ 'If-Match': '1' })),
  ).rejects.toThrow('Network connection lost')
  expect(recovery.has('thread-1')).toBe(false)
  expect(storage.values.size).toBe(0)
  expect(
    await recovery.resume('thread-1', 'https://example.test', 'csrf'),
  ).toBeUndefined()

  // Positive control: the same loss, with a key, is saved.
  server.loseNextResponse()
  await expect(sendHello(recovery)).rejects.toThrow('Network connection lost')
  expect(recovery.pendingKey('thread-1')).toBe('stable-key')
})

/** Answers that say a call's effect may have happened and its owner has not said. */
const unresolved: Array<[number, string]> = [
  [409, 'invocation_effect_unknown'],
  [422, 'invocation_outcome_unknown'],
  [409, 'gateway_invocation_outcome_unknown'],
  [409, 'invocation_owner_changed'],
  [409, 'run_owner_mismatch'],
]

test.each(unresolved)(
  'a replay answered %i %s keeps its key until the owner says',
  async (status, code) => {
    const recovery = await savedSend(() => Response.json({ code }, { status }))

    const error = await replayed(recovery)

    expect(error).toBeInstanceOf(TheoremError)
    expect(error).not.toBeInstanceOf(RefusedSend)
    expect(recovery.pendingKey('thread-1')).toBe('stable-key')
  },
)

test.each(unresolved)(
  'a first send answered %i %s stays saved under its key',
  async (status, code) => {
    const recovery = createSendRecovery(
      storageFixture(),
      Object.assign(async () => Response.json({ code }, { status }), {
        preconnect: fetch.preconnect,
      }),
    )

    await sendHello(recovery)

    expect(recovery.pendingKey('thread-1')).toBe('stable-key')
  },
)

test('a first send refused for a settled reason leaves nothing saved', async () => {
  const recovery = createSendRecovery(
    storageFixture(),
    Object.assign(
      async () =>
        Response.json({ code: 'chat_revision_conflict' }, { status: 409 }),
      { preconnect: fetch.preconnect },
    ),
  )

  await sendHello(recovery)

  expect(recovery.has('thread-1')).toBe(false)
})

/**
 * A stand-in for Theorem's keyed chat endpoint with a recorded run owner, named as
 * one. The accepted runs and their recorded owner are the server's durable state and
 * outlive a restart; the adapter answering a request does not. `answerAs` is one such
 * answering instance over that state. The recorded owner answers a replay with the run
 * it already holds; any other adapter answers `run_owner_mismatch` and changes
 * nothing. `loseNextResponse` kills an answer after its commit.
 */
function fixtureOwnedChat(recordedOwner: string) {
  const runs = new Map<string, string>()
  const seen: Request[] = []
  let lose = false
  const answerAs = (adapter: string) =>
    Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        seen.push(request.clone())
        const key = request.headers.get('Idempotency-Key') ?? ''
        if (adapter !== recordedOwner)
          return Response.json({ code: 'run_owner_mismatch' }, { status: 409 })
        if (!runs.has(key)) runs.set(key, `run-${runs.size + 1}`)
        if (lose) {
          lose = false
          throw new TypeError('Network connection lost')
        }
        return Response.json({ run: { runId: runs.get(key) } }, { status: 201 })
      },
      { preconnect: fetch.preconnect },
    )
  return {
    answerAs,
    seen,
    runs,
    loseNextResponse: () => {
      lose = true
    },
  }
}

test('after the view closes and the server restarts, the saved send reaches its recorded owner under its original key', async () => {
  const storage = storageFixture()
  const server = fixtureOwnedChat('owner-a')
  const first = createSendRecovery(storage, server.answerAs('owner-a'))
  server.loseNextResponse()
  await expect(sendHello(first)).rejects.toThrow('Network connection lost')
  expect(server.runs.size).toBe(1)

  // The view closes and the server restarts: only session storage carries over, and
  // an adapter that is not the recorded owner answers first.
  const reopened = createSendRecovery(storage, server.answerAs('owner-b'))
  expect(reopened.pendingKey('thread-1')).toBe('stable-key')
  const error = await replayed(reopened)

  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect((error as TheoremError).statusCode).toBe(409)
  expect((error as TheoremError).body).toEqual({ code: 'run_owner_mismatch' })
  // The send is neither refused nor forgotten: its text is not handed back for a
  // new key, and a send under a new key never reaches the server.
  expect(reopened.pendingKey('thread-1')).toBe('stable-key')
  expect(reopened.takeRefused('thread-1')).toBeUndefined()
  await expect(
    reopened.fetch(
      TURNS,
      turn({ 'Idempotency-Key': 'replacement-key', 'If-Match': '1' }),
    ),
  ).rejects.toThrow('awaiting recovery')
  expect(server.seen).toHaveLength(2)
  expect(server.runs.size).toBe(1)

  // Positive control: the recorded owner answers the same saved send with the run it
  // accepted, under the same key and body, and nothing more is committed.
  const owner = createSendRecovery(storage, server.answerAs('owner-a'))
  expect(
    await owner.resume('thread-1', 'https://example.test', 'fresh-csrf'),
  ).toBe('run-1')
  expect(server.runs.size).toBe(1)
  expect(server.seen.map((r) => r.headers.get('Idempotency-Key'))).toEqual([
    'stable-key',
    'stable-key',
    'stable-key',
  ])
  const bodies = await Promise.all(server.seen.map((r) => r.text()))
  expect(new Set(bodies).size).toBe(1)
  expect(owner.has('thread-1')).toBe(false)
})

test('a run_owner_mismatch inside a run start failure keeps the send saved', async () => {
  const recovery = await savedSend(() =>
    Response.json(
      {
        code: 'chat_run_start_pending',
        detail: 'run_owner_mismatch: the run is owned by another adapter',
      },
      { status: 503 },
    ),
  )

  const error = await replayed(recovery)

  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect(recovery.pendingKey('thread-1')).toBe('stable-key')

  // Positive control: the same start failure for a model that cannot run ends the send.
  const ended = await savedSend(modelCannotStart)
  await replayed(ended)
  expect(ended.has('thread-1')).toBe(false)
})

test('non-string JSON error fields do not throw or wedge session storage', async () => {
  const storage = storageFixture()
  let payload: unknown = { code: 422, detail: [{ msg: 'invalid field' }] }
  const recovery = createSendRecovery(
    storage,
    Object.assign(async () => Response.json(payload, { status: 422 }), {
      preconnect: fetch.preconnect,
    }),
  )

  const initial = await sendHello(recovery)
  expect(initial.status).toBe(422)
  expect(recovery.has('thread-1')).toBe(false)

  // On replay, a non-string code from an intermediary is not treated as a Theorem refusal.
  const saved = await savedSend(() =>
    Response.json(
      { code: 404, detail: [{ msg: 'upstream proxy error' }] },
      { status: 404 },
    ),
  )
  const error = await replayed(saved)
  expect(error).toBeInstanceOf(TheoremError)
  expect(error).not.toBeInstanceOf(RefusedSend)
  expect(saved.pendingKey('thread-1')).toBe('stable-key')

  payload = null
  const nullBody = await sendHello(recovery)
  expect(nullBody.status).toBe(422)
  expect(recovery.has('thread-1')).toBe(false)
})

test('damaged refusals do not hide valid messages later in the queue', () => {
  const storage = storageFixture()
  const recovery = createSendRecovery(storage, fetch)
  const owner = { tenantId: 't', principalId: 'person' }
  const item = (text: string) => ({
    text,
    retryKey: text,
    retryBody: JSON.stringify({ text }),
    origin: { kind: 'app', name: 'Budget' },
    reason: 'Refused',
  })
  const waiting = [
    item('first'),
    { ...item('broken'), retryBody: '{' },
    { ...item('no origin'), origin: null },
    item('second'),
    { ...item('array'), retryBody: '[]' },
    { ...item('no key'), retryKey: '' },
    item('third'),
  ]
  for (const head of [item('head'), { ...item('head'), retryBody: '{' }]) {
    storage.setItem(
      'theorem.refused-origin-v1:id',
      JSON.stringify({ ...head, owner, waiting }),
    )
    const queue = recovery.readRefusedOrigin('id', owner)
    expect([
      queue?.text,
      ...(queue?.waiting ?? []).map((entry) => entry.text),
    ]).toEqual(
      head.retryBody === '{'
        ? ['first', 'second', 'third']
        : ['head', 'first', 'second', 'third'],
    )
  }
})

test('refused origin storage never throws, skips ownerless writes, removes unreadable records, and sweeps by owner', () => {
  const storage = storageFixture()
  const noopTransport = Object.assign(
    async () => Response.json({}),
    { preconnect: fetch.preconnect },
  )
  const recovery = createSendRecovery(storage, noopTransport)
  const ownerA = { tenantId: 't1', principalId: 'alice' }
  const ownerB = { tenantId: 't1', principalId: 'bob' }

  const valid = {
    owner: ownerA,
    text: 'Message',
    reason: 'Conflict',
    origin: { kind: 'app', name: 'Budget' },
    retryKey: 'key',
    retryBody: '{}',
  }
  storage.setItem('theorem.refused-origin:old', JSON.stringify(valid))
  expect(recovery.readRefusedOrigin('old', ownerA)).toBeUndefined()
  storage.removeItem('theorem.refused-origin:old')
  for (const invalid of [
    { retryKey: '' },
    { retryBody: undefined },
    { retryBody: '{' },
  ]) {
    storage.setItem(
      'theorem.refused-origin-v1:bad',
      JSON.stringify({ ...valid, ...invalid }),
    )
    expect(recovery.readRefusedOrigin('bad', ownerA)).toBeUndefined()
  }

  const identity = { retryKey: 'one', retryBody: '{}' }
  expect(
    recovery.holdRefusedOrigin('thread-ownerless', {
      ...identity,
      owner: { tenantId: '', principalId: '' },
      text: 'Do not store',
      reason: 'Refused',
      origin: { kind: 'app', name: 'App' },
    }),
  ).toBe(false)
  expect(storage.values.size).toBe(0)

  // Valid records for two owners plus an unreadable record and an unrelated key.
  recovery.holdRefusedOrigin('t-a', {
    ...identity,
    text: 'Alice ask',
    reason: 'Conflict',
    origin: { kind: 'app', name: 'Budget' },
    owner: ownerA,
  })
  recovery.holdRefusedOrigin('t-b', {
    ...identity,
    text: 'Bob ask',
    reason: 'Conflict',
    origin: { kind: 'card', name: 'Ops' },
    owner: ownerB,
  })
  storage.setItem('theorem.refused-origin-v1:t-corrupt', '{not-json')
  storage.setItem(
    'theorem.refused-origin-v1:t-no-owner',
    JSON.stringify({
      text: 'No owner',
      reason: 'Conflict',
      origin: { kind: 'app', name: 'X' },
    }),
  )
  storage.setItem('unrelated.key', 'keep-me')

  // Reading an unreadable record removes it.
  expect(recovery.readRefusedOrigin('t-corrupt', ownerA)).toBeUndefined()
  expect(storage.getItem('theorem.refused-origin-v1:t-corrupt')).toBeNull()

  // Sweeping for ownerA removes ownerB and ownerless/unreadable records, keeping ownerA and unrelated keys.
  storage.setItem('theorem.refused-origin-v1:t-corrupt-2', 'bad')
  recovery.sweepRefusedOrigins(ownerA)
  expect(recovery.readRefusedOrigin('t-a', ownerA)?.text).toBe('Alice ask')
  expect(storage.getItem('theorem.refused-origin-v1:t-b')).toBeNull()
  expect(storage.getItem('theorem.refused-origin-v1:t-no-owner')).toBeNull()
  expect(storage.getItem('theorem.refused-origin-v1:t-corrupt-2')).toBeNull()
  expect(storage.getItem('unrelated.key')).toBe('keep-me')

  // Sweeping with null removes all refused-origin records but leaves unrelated keys.
  recovery.sweepRefusedOrigins(null)
  expect(storage.getItem('theorem.refused-origin-v1:t-a')).toBeNull()
  expect(storage.getItem('unrelated.key')).toBe('keep-me')

  // A throwing storage (QuotaExceededError / SecurityError) never throws.
  const broken = {
    get length(): number {
      throw new DOMException('Blocked', 'SecurityError')
    },
    key(): string | null {
      throw new DOMException('Blocked', 'SecurityError')
    },
    getItem(): string | null {
      throw new DOMException('Blocked', 'SecurityError')
    },
    setItem(): void {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    },
    removeItem(): void {
      throw new DOMException('Blocked', 'SecurityError')
    },
  }
  const safe = createSendRecovery(broken, noopTransport)
  expect(() =>
    safe.holdRefusedOrigin('t-a', {
      ...identity,
      text: 'Hello',
      reason: 'Refused',
      origin: { kind: 'app', name: 'App' },
      owner: ownerA,
    }),
  ).not.toThrow()
  expect(safe.readRefusedOrigin('t-a', ownerA)).toBeUndefined()
  expect(() => safe.clearRefusedOrigin('t-a')).not.toThrow()
  expect(() => safe.sweepRefusedOrigins(ownerA)).not.toThrow()
  expect(() => safe.sweepRefusedOrigins(null)).not.toThrow()
})

test('refusal storage bounds both queue length and UTF-8 size without overwriting an existing record', () => {
  const storage = storageFixture()
  const recovery = createSendRecovery(storage, fetch)
  const owner = { tenantId: 't', principalId: 'p' }
  const first = {
    retryKey: 'key',
    retryBody: '{}',
    text: 'First',
    reason: 'Failed',
    origin: { kind: 'app', name: 'Budget' },
    owner,
  }
  expect(recovery.holdRefusedOrigin('id', first)).toBe(true)
  expect(
    recovery.holdRefusedOrigin('id', {
      ...first,
      waiting: Array(8).fill(first),
    }),
  ).toBe(false)
  expect(
    recovery.holdRefusedOrigin('id', { ...first, text: 'é'.repeat(524288) }),
  ).toBe(false)
  expect(recovery.readRefusedOrigin('id', owner)).toEqual(first)
})

test('dismissal checks the owner and stops a replay still preparing its request', async () => {
  const owner = { tenantId: 'tenant', principalId: 'person' }
  const storage = storageFixture()
  let sends = 0
  const recovery = createSendRecovery(
    storage,
    Object.assign(
      async (input: RequestInfo | URL) => {
        if (new Request(input).url.endsWith('/bootstrap'))
          return Response.json({ ...owner, csrfToken: 'token' })
        sends++
        return Response.json({ run: { runId: 'run' } })
      },
      { preconnect: fetch.preconnect },
    ),
  )
  await recovery.fetch('https://example.test/api/chat/v1/bootstrap')
  const pending = { owner, key: 'key', body: '{"text":"hello"}', revision: '1' }
  recovery.stageRetry('id', pending)
  expect(recovery.dismissPending('id', 'key', { ...owner, principalId: 'other' })).toBe(false)
  expect(recovery.dismissPending('id', 'key', { ...owner, tenantId: 'other' })).toBe(false)
  const replay = recovery.resume('id', 'https://example.test', 'token')
  expect(recovery.dismissPending('id', 'key', owner)).toBe(true)
  await expect(replay).rejects.toThrow('dismissed')
  expect(recovery.has('id')).toBe(false)
  expect(sends).toBe(0)
})

test('a late admission cannot remove a replacement journal', async () => {
  const storage = storageFixture()
  let release!: (response: Response) => void
  let started!: () => void
  const ready = new Promise<void>((resolve) => { started = resolve })
  const recovery = createSendRecovery(
    storage,
    Object.assign(
      () => new Promise<Response>((resolve) => {
        release = resolve
        started()
      }),
      { preconnect: fetch.preconnect },
    ),
  )
  const pending = { key: 'first', body: '{"text":"hello"}', revision: '1' }
  recovery.stageRetry('id', pending)
  const replay = recovery.resume('id', 'https://example.test', 'token')
  await ready
  storage.setItem('theorem.pending-send:id', JSON.stringify({ ...pending, key: 'second' }))
  release(Response.json({ run: { runId: 'run' } }))
  expect(await replay).toBe('run')
  expect(recovery.pendingKey('id')).toBe('second')
})

test('only a matching key and owner can mark a submitted or legacy journal dismissed', () => {
  const storage = storageFixture()
  const recovery = createSendRecovery(storage, fetch)
  const owner = { tenantId: 'tenant', principalId: 'person' }
  const slot = 'theorem.pending-send:id'
  for (const retryPhase of [undefined, 'submitted']) {
    const raw = JSON.stringify({
      key: 'key',
      owner,
      body: '{}',
      revision: '1',
      retryPhase,
    })
    storage.setItem(slot, raw)
    recovery.dismissPending('id', 'other', owner)
    recovery.dismissPending('id', 'key', { ...owner, tenantId: 'other' })
    recovery.dismissPending('id', 'key', { ...owner, principalId: 'other' })
    expect(storage.getItem(slot)).toBe(raw)
    recovery.dismissPending('id', 'key', owner)
    expect(JSON.parse(storage.getItem(slot)!)).toEqual({
      ...JSON.parse(raw),
      dismissed: true,
    })
  }
})
