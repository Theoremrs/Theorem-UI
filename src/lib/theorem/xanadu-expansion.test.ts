import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { bootstrap, mutate } from './client'
import {
  createXanaduExpansions,
  mintExpansionOperationId,
  XanaduExpansionRefused,
} from './xanadu-expansion'
import type { ExpansionInput } from './xanadu-expansion'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

function storageFixture() {
  const values = new Map<string, string>()
  return {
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

let csrfIssued = 0
const BOOTSTRAP = {
  'GET /api/chat/v1/bootstrap': () => ({
    contract: 'theorem.chat/1',
    tenantId: 't1',
    principalId: 'alice',
    csrfToken: `csrf_${++csrfIssued}`,
    sessionId: 'sess_1',
    capabilities: [],
  }),
}

const BLOCK_INPUT: ExpansionInput = {
  projectId: 'proj_1',
  seed: {
    kind: 'chat_block',
    threadId: 'thread_a',
    messageId: 'chatmsg_1',
    blockId: 'chatblock_1',
    revisionId: 'chatblockrev_1',
  },
}

const EXPECTED_BODY = JSON.stringify({
  projectId: 'proj_1',
  seed: {
    kind: 'chat_block',
    threadId: 'thread_a',
    messageId: 'chatmsg_1',
    blockId: 'chatblock_1',
    revisionId: 'chatblockrev_1',
  },
})

function dispatched(operationId: string, reused = false) {
  return {
    record: {
      schema: 'theorem.xanadu-expansion/1',
      operationId,
      status: 'dispatched',
      seed: BLOCK_INPUT.seed,
      threadId: 'thread_branch',
      branchId: 'branch_1',
      messageId: 'chatmsg_branch_1',
      runId: 'run_1',
      placement: null,
      lineage: [],
    },
    receipt: {
      receiptId: 'rcpt_1',
      schema: 'theorem.chat/1',
      operation: 'discussion.expand',
      requestHash: 'h',
      idempotencyKeyHash: 'k',
      resourceId: 'thread_branch',
      revision: 1,
      createdAtMs: 1,
      reused,
    },
    run: {
      schema: 'theorem.chat/1',
      runId: 'run_1',
      cursor: 0,
      streamUrl: '/s',
      commandUrl: '/c',
      requestId: 'req_1',
      reused,
    },
  }
}

type Seen = { key: string | null; csrf: string | null; body: string }

function record(seen: Seen[], request: Request) {
  return request.text().then((body) => {
    seen.push({
      key: request.headers.get('idempotency-key'),
      csrf: request.headers.get('x-csrf-token'),
      body,
    })
  })
}

describe('Xanadu expansion client (C1)', () => {
  let restoreBootstrap: () => void
  beforeEach(async () => {
    restoreBootstrap = installFakeTheorem(BOOTSTRAP)
    await bootstrap(true)
    restoreBootstrap()
  })

  test('sends the operation id as the Idempotency-Key with CSRF and the C1 body, and clears the journal on 201', async () => {
    const storage = storageFixture()
    const seen: Seen[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': async (_params, request) => {
        await record(seen, request)
        // The journal holds the request before it leaves.
        expect(storage.values.size).toBe(1)
        return Response.json(dispatched(seen[0]!.key!), { status: 201 })
      },
    })
    try {
      const expansions = createXanaduExpansions(storage)
      const operationId = mintExpansionOperationId()
      const outcome = await expansions.expand({ operationId, ...BLOCK_INPUT })
      expect(outcome.status).toBe('dispatched')
      if (outcome.status !== 'dispatched') throw new Error('unreachable')
      expect(outcome.reused).toBe(false)
      expect(outcome.record.threadId).toBe('thread_branch')
      expect(outcome.run.runId).toBe('run_1')
      expect(seen).toHaveLength(1)
      expect(seen[0]!.key).toBe(operationId)
      expect(seen[0]!.csrf).toBeTruthy()
      expect(seen[0]!.body).toBe(EXPECTED_BODY)
      expect(storage.values.size).toBe(0)
      expect(await expansions.listPending()).toEqual([])
    } finally {
      restore()
    }
  })

  test('a stale CSRF token is refreshed and retried under the same operation id', async () => {
    const storage = storageFixture()
    const seen: Seen[] = []
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': async (_params, request) => {
        await record(seen, request)
        if (seen.length === 1)
          return Response.json({ code: 'csrf_invalid' }, { status: 403 })
        return Response.json(dispatched(seen[1]!.key!), { status: 201 })
      },
    })
    try {
      const operationId = mintExpansionOperationId()
      const outcome = await createXanaduExpansions(storage).expand({
        operationId,
        ...BLOCK_INPUT,
      })
      expect(outcome.status).toBe('dispatched')
      expect(seen.map((s) => s.key)).toEqual([operationId, operationId])
      expect(seen[1]!.csrf).not.toBe(seen[0]!.csrf)
      expect(seen[1]!.body).toBe(seen[0]!.body)
      expect(storage.values.size).toBe(0)
    } finally {
      restore()
    }
  })

  test('202 pending keeps the entry; after a reload the same id and body replay, and 200 reused clears it', async () => {
    const storage = storageFixture()
    const seen: Seen[] = []
    let answer: 'pending' | 'reused' = 'pending'
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': async (_params, request) => {
        await record(seen, request)
        return answer === 'pending'
          ? Response.json(
              {
                code: 'xanadu_expansion_pending',
                threadId: 'thread_branch',
                branchId: 'branch_1',
              },
              { status: 202 },
            )
          : Response.json(dispatched(seen.at(-1)!.key!, true), { status: 200 })
      },
    })
    try {
      const operationId = mintExpansionOperationId()
      const first = await createXanaduExpansions(storage).expand({
        operationId,
        ...BLOCK_INPUT,
      })
      expect(first).toEqual({
        status: 'pending',
        operationId,
        threadId: 'thread_branch',
        branchId: 'branch_1',
      })
      expect(storage.values.size).toBe(1)

      // A reload: a fresh instance over the same session storage.
      const reloaded = createXanaduExpansions(storage)
      const pending = await reloaded.listPending('thread_a')
      expect(pending.map((p) => p.operationId)).toEqual([operationId])
      expect(pending[0]!.threadId).toBe('thread_branch')
      expect(await reloaded.listPending('thread_other')).toEqual([])
      expect((await reloaded.findPending(BLOCK_INPUT))?.operationId).toBe(
        operationId,
      )

      answer = 'reused'
      const resumed = await reloaded.resume(operationId)
      expect(resumed.status).toBe('dispatched')
      if (resumed.status !== 'dispatched') throw new Error('unreachable')
      expect(resumed.reused).toBe(true)
      expect(seen.map((s) => s.key)).toEqual([operationId, operationId])
      expect(seen[1]!.body).toBe(seen[0]!.body)
      expect(storage.values.size).toBe(0)
    } finally {
      restore()
    }
  })

  test('a refused send keeps the entry with its branch, names the refusal, and the same id resumes it', async () => {
    const storage = storageFixture()
    const seen: Seen[] = []
    let answer: 'refused' | 'dispatched' = 'refused'
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': async (_params, request) => {
        await record(seen, request)
        return answer === 'refused'
          ? Response.json(
              {
                code: 'xanadu_expansion_send_refused',
                cause: 'chat_model_credentials_missing',
                threadId: 'thread_branch',
                branchId: 'branch_1',
              },
              { status: 422 },
            )
          : Response.json(dispatched(seen.at(-1)!.key!), { status: 201 })
      },
    })
    try {
      const expansions = createXanaduExpansions(storage)
      const operationId = mintExpansionOperationId()
      const refused = await expansions
        .expand({ operationId, ...BLOCK_INPUT })
        .then(() => undefined)
        .catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(XanaduExpansionRefused)
      expect((refused as XanaduExpansionRefused).code).toBe(
        'xanadu_expansion_send_refused',
      )
      expect((refused as XanaduExpansionRefused).reason).toContain(
        'branch was created',
      )
      // Not forgotten: the branch exists and only this operation may finish it.
      const pending = await expansions.listPending('thread_a')
      expect(pending.map((p) => p.operationId)).toEqual([operationId])
      expect(pending[0]!.branchId).toBe('branch_1')

      answer = 'dispatched'
      const resumed = await expansions.resume(operationId)
      expect(resumed.status).toBe('dispatched')
      expect(seen.map((s) => s.key)).toEqual([operationId, operationId])
      expect(seen[1]!.body).toBe(seen[0]!.body)
      expect(storage.values.size).toBe(0)
    } finally {
      restore()
    }
  })

  test('a network failure keeps the entry so the same operation can be resumed', async () => {
    const storage = storageFixture()
    const seen: Seen[] = []
    let offline = true
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': async (_params, request) => {
        await record(seen, request)
        if (offline) throw new TypeError('Failed to fetch')
        return Response.json(dispatched(seen.at(-1)!.key!), { status: 201 })
      },
    })
    try {
      const operationId = mintExpansionOperationId()
      const expansions = createXanaduExpansions(storage)
      await expect(
        expansions.expand({ operationId, ...BLOCK_INPUT }),
      ).rejects.toThrow()
      expect(
        (await expansions.listPending()).map((p) => p.operationId),
      ).toEqual([operationId])
      // The same deliberate action, sent again, cannot carry a different passage.
      await expect(
        expansions.expand({
          operationId,
          ...BLOCK_INPUT,
          seed: { kind: 'chat_message', threadId: 'thread_a', messageId: 'm' },
        }),
      ).rejects.toThrow(/different passage/)
      offline = false
      const resumed = await createXanaduExpansions(storage).resume(operationId)
      expect(resumed.status).toBe('dispatched')
      expect(seen.map((s) => s.key)).toEqual([operationId, operationId])
      expect(seen[1]!.body).toBe(seen[0]!.body)
      expect(storage.values.size).toBe(0)
    } finally {
      restore()
    }
  })

  test("another identity's saved expansion is never listed or replayed", async () => {
    const storage = storageFixture()
    let requests = 0
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': () => {
        requests += 1
        return Response.json({}, { status: 500 })
      },
    })
    try {
      const operationId = mintExpansionOperationId()
      storage.setItem(
        'theorem.pending-expansions',
        JSON.stringify({
          [operationId]: {
            operationId,
            body: EXPECTED_BODY,
            owner: { tenantId: 't1', principalId: 'mallory' },
            savedAtMs: 1,
          },
        }),
      )
      const expansions = createXanaduExpansions(storage)
      expect(await expansions.listPending()).toEqual([])
      expect(await expansions.findPending(BLOCK_INPUT)).toBeUndefined()
      await expect(expansions.resume(operationId)).rejects.toThrow(
        /another signed-in account/,
      )
      await expect(
        expansions.expand({ operationId, ...BLOCK_INPUT }),
      ).rejects.toThrow(/another signed-in account/)
      expect(requests).toBe(0)
      // The other identity's entry is left for that identity.
      expect(storage.values.size).toBe(1)
    } finally {
      restore()
    }
  })

  test('a named refusal settles the operation with a readable reason; an answer without a verdict keeps it', async () => {
    const storage = storageFixture()
    let status = 409
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': () =>
        status === 409
          ? Response.json(
              { code: 'xanadu_seed_revision_stale', title: 'Stale' },
              { status: 409 },
            )
          : Response.json({ code: 'unauthenticated' }, { status: 401 }),
    })
    try {
      const expansions = createXanaduExpansions(storage)
      const refused = await expansions
        .expand({ operationId: mintExpansionOperationId(), ...BLOCK_INPUT })
        .catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(XanaduExpansionRefused)
      expect((refused as XanaduExpansionRefused).code).toBe(
        'xanadu_seed_revision_stale',
      )
      expect((refused as XanaduExpansionRefused).reason).toBe(
        'That passage changed after you picked it up. Expand its current version instead.',
      )
      expect(storage.values.size).toBe(0)

      status = 401
      const operationId = mintExpansionOperationId()
      const unknown = await expansions
        .expand({ operationId, ...BLOCK_INPUT })
        .catch((error: unknown) => error)
      expect(unknown).toBeInstanceOf(Error)
      expect(unknown).not.toBeInstanceOf(XanaduExpansionRefused)
      expect(
        (await expansions.listPending()).map((p) => p.operationId),
      ).toEqual([operationId])
    } finally {
      restore()
    }
  })

  test('an uncoded 404 settles a first send (the route is not served) but not a replay', async () => {
    const storage = storageFixture()
    const restore = installFakeTheorem({
      ...BOOTSTRAP,
      'POST /api/xanadu/v1/expansions': () =>
        new Response('Not Found', { status: 404 }),
    })
    try {
      const expansions = createXanaduExpansions(storage)
      const first = await expansions
        .expand({ operationId: mintExpansionOperationId(), ...BLOCK_INPUT })
        .catch((error: unknown) => error)
      expect(first).toBeInstanceOf(XanaduExpansionRefused)
      expect((first as XanaduExpansionRefused).reason).toBe(
        'This Theorem does not offer expansion yet.',
      )
      expect(storage.values.size).toBe(0)

      const operationId = mintExpansionOperationId()
      storage.setItem(
        'theorem.pending-expansions',
        JSON.stringify({
          [operationId]: {
            operationId,
            body: EXPECTED_BODY,
            owner: { tenantId: 't1', principalId: 'alice' },
            savedAtMs: 1,
          },
        }),
      )
      const replay = await expansions
        .resume(operationId)
        .catch((error: unknown) => error)
      expect(replay).not.toBeInstanceOf(XanaduExpansionRefused)
      expect(storage.values.size).toBe(1)
    } finally {
      restore()
    }
  })

  test('mutate keeps minting a fresh key per call unless one is supplied', async () => {
    const keys: string[] = []
    const restore = installFakeTheorem(BOOTSTRAP)
    try {
      const run = async (headers: { 'Idempotency-Key': string }) => {
        keys.push(headers['Idempotency-Key'])
      }
      await mutate(run)
      await mutate(run)
      await mutate(run, { idempotencyKey: 'op-held' })
      expect(keys[0]).not.toBe(keys[1])
      expect(keys[2]).toBe('op-held')
    } finally {
      restore()
    }
  })
})
