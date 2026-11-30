// SOURCING: bun:test over the work tracker's items query, a read the contract sends as a POST: the server checks CSRF on every method but GET, so the request must carry the token and an idempotency key; and the agent catalog and bulk update through @theoremharness/sdk (work.agents.list, work.items.updateInBulk). Against a stand-in Theorem
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { Theorem } from '@theoremharness/sdk'
import { listAgents, queryItems, updateInBulk } from './api'
import { bulkRefusal } from './edits'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

type Call = { method: string; path: string; headers: Headers; body?: string }
let calls: Call[]
let bulkAnswer: () => Response
const realFetch = window.fetch

const ANSWER = {
  selection: 'items',
  matched: 2,
  updated: 2,
  failed: 0,
  results: [
    { id: 'a', outcome: 'updated', revision: 'ra2' },
    { id: 'b', outcome: 'updated', revision: 'rb2' },
  ],
}

beforeEach(() => {
  calls = []
  bulkAnswer = () => Response.json(ANSWER)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : undefined)
    calls.push({ method, path: url.pathname, headers, body: typeof raw === 'string' ? raw : undefined })
    if (url.pathname === '/api/chat/v1/bootstrap')
      return Response.json({ schema: 'theorem.chat.bootstrap.v1', csrfToken: 'csrf' })
    if (url.pathname === '/api/work/v1/items/query')
      return Response.json({ items: [], total: 0 })
    if (url.pathname === '/api/work/v1/agents')
      return Response.json({
        agents: [
          { id: 'theorem', label: 'Theorem', available: true, operations: ['assign', 'observe', 'cancel', 'outputs'] },
          { id: 'acp:writer', label: 'Writer', available: false, unavailableReason: 'not configured', operations: [] },
        ],
      })
    if (url.pathname === '/api/work/v1/items/bulk') return bulkAnswer()
    return Response.json({}, { status: 404 })
  }) as typeof fetch
})
afterEach(() => {
  window.fetch = realFetch
})

test('the items query is a POST that carries the CSRF token and an idempotency key', async () => {
  const query = { groupBy: 'status', limit: 50 } as const
  const answer = await queryItems(query)

  expect(answer).toEqual({ items: [], total: 0 })
  const sent = calls.find((c) => c.path === '/api/work/v1/items/query')!
  expect(sent.method).toBe('POST')
  expect(sent.headers.get('X-CSRF-Token')).toBe('csrf')
  expect(sent.headers.get('Idempotency-Key')).toBeTruthy()
  expect(JSON.parse(sent.body!)).toEqual(query)
})

test("the agent catalog is the SDK's, with the operations each agent lists, read without CSRF", async () => {
  const agents = await listAgents()
  expect(agents.map((agent) => [agent.id, agent.operations])).toEqual([
    ['theorem', ['assign', 'observe', 'cancel', 'outputs']],
    ['acp:writer', []],
  ])
  const sent = calls.find((c) => c.path === '/api/work/v1/agents')!
  expect(sent.method).toBe('GET')
  expect(sent.headers.get('X-CSRF-Token')).toBeNull()
})

test('a bulk edit of picked items is one POST of those ids at their revisions, with CSRF and an idempotency key', async () => {
  const answer = await updateInBulk(
    { kind: 'items', items: [{ id: 'a', revision: 'ra' }, { id: 'b' }] },
    { priority: 1 },
  )
  expect(answer).toEqual(ANSWER as typeof answer)
  const sent = calls.find((c) => c.path === '/api/work/v1/items/bulk')!
  expect(sent.method).toBe('POST')
  expect(sent.headers.get('X-CSRF-Token')).toBe('csrf')
  expect(sent.headers.get('Idempotency-Key')).toBeTruthy()
  // An id-scoped edit names exactly its items, so no count is sent.
  expect(JSON.parse(sent.body!)).toEqual({
    selection: { kind: 'items', items: [{ id: 'a', revision: 'ra' }, { id: 'b' }] },
    patch: { priority: 1 },
  })
})

const BUGS: Theorem.WorkFilter = {
  op: 'and',
  conditions: [{ field: 'label', operator: 'is', value: 'bug' }],
}

test('a view or filter selection carries the count the person confirmed', async () => {
  await updateInBulk(
    { kind: 'view', viewId: 'view-1', viewRevision: '4' },
    { statusId: 'done' },
    12,
  )
  await updateInBulk(
    { kind: 'filter', filter: BUGS },
    { labels: ['bug', 'triaged'] },
    3,
  )
  const [view, filter] = calls
    .filter((c) => c.path === '/api/work/v1/items/bulk')
    .map((c) => JSON.parse(c.body!))
  expect(view).toEqual({
    selection: { kind: 'view', viewId: 'view-1', viewRevision: '4' },
    patch: { statusId: 'done' },
    expectedCount: 12,
  })
  expect(filter).toEqual({
    selection: { kind: 'filter', filter: BUGS },
    patch: { labels: ['bug', 'triaged'] },
    expectedCount: 3,
  })
})

test('a selection that no longer matches its confirmed count is refused, and says nothing changed', async () => {
  bulkAnswer = () =>
    Response.json(
      {
        code: 'work_bulk_selection_changed',
        detail: 'the selection now matches 13 items, not 12; confirm again',
      },
      { status: 409 },
    )
  const refused = await updateInBulk(
    { kind: 'view', viewId: 'view-1', viewRevision: '4' },
    { statusId: 'done' },
    12,
  ).then(
    () => undefined,
    (error: unknown) => error,
  )
  expect(refused).toBeDefined()
  expect((bulkRefusal(refused) as Error).message).toBe(
    'Nothing was changed: the selection no longer matches the number of items you confirmed (the selection now matches 13 items, not 12; confirm again). Check it and apply again.',
  )
})
