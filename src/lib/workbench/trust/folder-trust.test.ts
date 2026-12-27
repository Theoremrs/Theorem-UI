// SOURCING: none — bun:test over ./folder-trust, the real environment owner and ./test-trust-host.
import { afterEach, describe, expect, test } from 'bun:test'
import { createDebugController } from '../debug/debug'
import { reason } from '../environment/workspace-recovery'
import { PROBLEMS } from './folder-trust'
import type { FolderTrustSnapshot } from './folder-trust'
import { held, problem, trustHost } from './test-trust-host'
import type { TrustRecord } from './test-trust-host'

const open: ReturnType<typeof trustHost>[] = []
const host = (initial?: Partial<TrustRecord>) => {
  const made = trustHost(initial)
  open.push(made)
  return made
}
afterEach(() => {
  for (const made of open.splice(0)) made.dispose()
})

async function until(
  made: ReturnType<typeof trustHost>,
  holds: (snapshot: FolderTrustSnapshot) => boolean,
) {
  const start = Date.now()
  while (!holds(made.trust.snapshot())) {
    if (Date.now() - start > 2000)
      throw new Error(`never held: ${JSON.stringify(made.trust.snapshot())}`)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  return made.trust.snapshot()
}

const ready = (made: ReturnType<typeof trustHost>) =>
  until(made, (snapshot) => snapshot.status === 'ready')

const DEMO = '/home/ada/projects/demo'
const AROUND = '/home/ada/projects'

describe('reading', () => {
  test('reads the opened folder and the others that were asked about', async () => {
    const made = host({ asked: [{ path: AROUND, trust: 'unasked' }] })
    expect(await ready(made)).toMatchObject({
      status: 'ready',
      folder: { path: DEMO, trust: 'unasked' },
      asked: [{ path: AROUND, trust: 'unasked' }],
      canDecide: true,
    })
    expect(made.reads()[0]!.url).toBe(
      '/api/environment/v1/workspaces/w1/checkout/trust',
    )
    expect(made.posts()).toEqual([])
  })

  for (const status of [404, 405]) {
    test(`a host that answers ${status} has no folder trust`, async () => {
      const made = trustHost()
      open.push(made)
      made.on((call) =>
        call.url.endsWith('/checkout/trust') ? problem(status) : undefined,
      )
      expect((await until(made, (s) => s.status !== 'loading')).status).toBe(
        'unsupported',
      )
    })
  }

  test('a workspace the host lost is reopened and read, not taken for an older host', async () => {
    const made = trustHost()
    open.push(made)
    let lost = true
    made.on((call) => {
      if (!lost || !call.url.endsWith('/checkout/trust')) return undefined
      lost = false
      return problem(404, 'workspace_not_open')
    })
    expect((await ready(made)).status).toBe('ready')
  })

  test('a workspace with no folder has nothing to decide, until one is bound', async () => {
    const made = trustHost()
    open.push(made)
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(409, 'folder_unavailable')
        : undefined,
    )
    expect((await until(made, (s) => s.status !== 'loading')).status).toBe(
      'none',
    )
    made.on(() => undefined)
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('ready')
  })

  test('keeps the reason a folder is listed for, and drops one that is not words', async () => {
    const made = host({
      asked: [
        { path: '/a', trust: 'unasked', reason: 'main_repository' },
        { path: '/b', trust: 'unasked', reason: 7 as unknown as string },
        { path: '/c', trust: 'unasked' },
      ],
    })
    await ready(made)
    const snapshot = made.trust.snapshot()
    expect(snapshot.status === 'ready' && snapshot.asked).toStrictEqual([
      { path: '/a', trust: 'unasked', reason: 'main_repository' },
      { path: '/b', trust: 'unasked' },
      { path: '/c', trust: 'unasked' },
    ])
  })

  const unsavedAnswer = (made: ReturnType<typeof trustHost>) =>
    made.on((call) => {
      if (!call.body) return undefined
      made.record.trust = 'restricted'
      return problem(500, 'folder_restriction_unsaved')
    })

  test('a restriction that could not be saved is a restriction, and can be saved again', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    const before = made.trust.snapshot().revision
    unsavedAnswer(made)
    const path = made.record.path
    expect(await made.trust.answer(path, false)).toEqual({
      saved: false,
      problem: undefined,
    })
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'restricted' },
      unsaved: [path],
    })
    expect(made.trust.snapshot().revision).toBeGreaterThan(before)
    made.on(() => undefined)
    expect(await made.trust.answer(path, false)).toEqual({ saved: true })
    expect(made.trust.snapshot().unsaved).toBeUndefined()
  })

  test('a failed read after it does not take the restriction back', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) =>
      problem(
        500,
        call.body ? 'folder_restriction_unsaved' : 'folder_trust_unavailable',
      ),
    )
    await made.trust.answer(made.record.path, false)
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'restricted' },
    })
  })

  test('a trust that could not be saved leaves the folder as it was', async () => {
    const made = host({ trust: 'restricted' })
    await ready(made)
    made.on((call) =>
      call.body ? problem(500, 'folder_trust_unavailable') : undefined,
    )
    expect(await made.trust.answer(made.record.path, true)).toEqual({
      saved: false,
      problem: PROBLEMS.storage,
    })
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'restricted' },
    })
    expect(made.trust.snapshot().unsaved).toBeUndefined()
  })

  test('a failed read is not a trusted folder, and reading again recovers', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on(() => problem(500, 'folder_trust_unavailable'))
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('failed')
    made.on(() => undefined)
    await made.trust.refresh()
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'trusted' },
    })
  })

  test('an answer it cannot make out is a failed read', async () => {
    const made = trustHost()
    open.push(made)
    made.on(() => Response.json({ path: DEMO, trust: 'yes' }))
    expect((await until(made, (s) => s.status !== 'loading')).status).toBe(
      'failed',
    )
  })

  test('an older read that arrives late does not replace a saved answer', async () => {
    const made = host()
    await ready(made)
    const late = held()
    made.on((call) => (call.method === 'GET' ? late.response : undefined))
    const reading = made.trust.refresh()
    await made.trust.answer(DEMO, true)
    late.release(
      Response.json({
        path: DEMO,
        trust: 'unasked',
        can_decide: true,
        asked: [],
      }),
    )
    await reading
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'trusted' },
    })
  })
})

describe('answering', () => {
  test('sends the one path with the CSRF token and an idempotency key', async () => {
    const made = host()
    await ready(made)
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    const [post] = made.posts()
    expect(post!.body).toEqual({ path: DEMO, trusted: true })
    expect(post!.headers.get('X-CSRF-Token')).toBe('token')
    expect(post!.headers.get('Idempotency-Key')).toBeTruthy()
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'trusted' },
      revision: 1,
    })
  })

  test('shows nothing as trusted until the host answers', async () => {
    const made = host()
    await ready(made)
    const wait = held()
    made.on((call) => (call.method === 'POST' ? wait.response : undefined))
    const answering = made.trust.answer(DEMO, true)
    expect(made.trust.snapshot()).toMatchObject({
      saving: DEMO,
      folder: { trust: 'unasked' },
      revision: 0,
    })
    // A second answer while one is on its way sends nothing.
    expect(await made.trust.answer(DEMO, false)).toEqual({ saved: false })
    expect(made.posts()).toHaveLength(1)
    wait.release(problem(409, 'folder_unavailable'))
    await answering
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'unasked' },
      revision: 0,
    })
  })

  test('two paths are answered one at a time, each on its own', async () => {
    const made = host({ asked: [{ path: AROUND, trust: 'unasked' }] })
    await ready(made)
    await made.trust.answer(DEMO, true)
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'trusted' },
      asked: [{ path: AROUND, trust: 'unasked' }],
    })
    await made.trust.answer(AROUND, false)
    expect(made.trust.snapshot()).toMatchObject({
      folder: { trust: 'trusted' },
      asked: [{ path: AROUND, trust: 'restricted' }],
    })
    expect(made.posts().map((call) => call.body)).toEqual([
      { path: DEMO, trusted: true },
      { path: AROUND, trusted: false },
    ])
  })

  const refusals: [number, string | undefined, string][] = [
    [409, 'folder_changed', PROBLEMS.changed],
    [409, 'folder_unavailable', PROBLEMS.unavailable],
    [409, 'folder_trust_not_asked', PROBLEMS.notAsked],
    [401, 'execution_context_refused', PROBLEMS.terminal],
    [404, 'workspace_not_open', PROBLEMS.closed],
    [500, 'folder_trust_unavailable', PROBLEMS.storage],
    [502, undefined, PROBLEMS.uncertain],
  ]
  for (const [status, code, words] of refusals) {
    test(`${status} ${code ?? 'with no code'} says why and reads again`, async () => {
      const made = host()
      await ready(made)
      made.on((call) =>
        call.method === 'POST' ? problem(status, code) : undefined,
      )
      const before = made.reads().length
      expect(await made.trust.answer(DEMO, true)).toEqual({
        saved: false,
        problem: words,
      })
      expect(made.reads().length).toBeGreaterThan(before)
      expect(made.trust.snapshot()).toMatchObject({
        status: 'ready',
        folder: { trust: 'unasked' },
      })
    })
  }

  test('a lost connection is an answer that may not have been saved', async () => {
    const made = host()
    await ready(made)
    made.on((call) =>
      call.method === 'POST'
        ? Promise.reject(new TypeError('Failed to fetch'))
        : undefined,
    )
    expect(await made.trust.answer(DEMO, true)).toEqual({
      saved: false,
      problem: PROBLEMS.uncertain,
    })
  })

  test('a caller that may not decide is told so and offered nothing', async () => {
    const made = host()
    await ready(made)
    made.on((call) =>
      call.method === 'POST'
        ? problem(403, 'folder_trust_needs_person')
        : undefined,
    )
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: false })
    expect(made.trust.snapshot()).toMatchObject({
      canDecide: false,
      folder: { trust: 'unasked' },
    })
  })
})

describe('a refused start', () => {
  const refused = () =>
    problem(409, 'folder_restricted', { path: AROUND, trust: 'unasked' })

  test('through the SDK transport raises the question for the folder it names', async () => {
    const made = host()
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      // The host lists the folder it refused for.
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return refused()
    })
    const response = await made.sdkFetch()('/api/start', { method: 'POST' })
    // The owner that sent it still gets the body.
    expect(((await response.json()) as { code: string }).code).toBe(
      'folder_restricted',
    )
    expect(await until(made, (s) => s.raised !== undefined)).toMatchObject({
      raised: { path: AROUND, count: 1 },
      asked: [{ path: AROUND, trust: 'unasked' }],
    })
  })

  test('the record says what can be answered once it has been read again', async () => {
    const made = host()
    await ready(made)
    made.on((call) => (call.url === '/api/start' ? refused() : undefined))
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await made.trust.refresh()
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: AROUND },
      asked: [],
    })
  })

  test('a later refusal after answering the refused folder moves count forward', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    let refusedPath = AROUND
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: refusedPath, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: refusedPath,
        trust: 'unasked',
      })
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    const first = await until(made, (s) => s.raised !== undefined)
    expect(first.raised).toMatchObject({ path: AROUND, count: 1 })

    expect(await made.trust.answer(AROUND, false)).toEqual({ saved: true })
    expect(made.trust.snapshot().raised).toBeUndefined()

    refusedPath = `${DEMO}/vendor/lib`
    await made.sdkFetch()('/api/start', { method: 'POST' })
    const second = await until(made, (s) => s.raised !== undefined)
    expect(second.raised).toMatchObject({
      path: `${DEMO}/vendor/lib`,
      count: 2,
    })
  })

  test('opening and editing raise nothing on any other answer', async () => {
    const made = host()
    await ready(made)
    made.on((call) =>
      call.url === '/api/edit' ? problem(409, 'stale_revision') : undefined,
    )
    await made.sdkFetch()('/api/edit', { method: 'POST' })
    await made.trust.refresh()
    expect(made.trust.snapshot().raised).toBeUndefined()
  })

  test('from the debugger raises it too', async () => {
    const made = host()
    await ready(made)
    const controller = createDebugController({
      workspaceId: 'w1',
      csrfToken: async () => 'token',
      invoke: async () => {
        throw Object.assign(new Error('409'), {
          statusCode: 409,
          body: {
            code: 'folder_restricted',
            detail: { path: AROUND, trust: 'restricted' },
          },
        })
      },
      onRefusal: made.trust.noteRefusal,
    })
    const started = await controller.start({})
    expect(started).toMatchObject({
      outcome: 'refused',
      code: 'folder_restricted',
    })
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: AROUND, trust: 'restricted' },
    })
  })

  test('a start with no folder bound gives a row a sentence too', () => {
    expect(
      reason({ statusCode: 409, body: { code: 'folder_unavailable' } }),
    ).toBe('There is no folder here to run from, so nothing was started.')
  })

  test('gives a row a sentence to show', () => {
    expect(
      reason({
        statusCode: 409,
        body: {
          code: 'folder_restricted',
          detail: { path: AROUND, trust: 'unasked' },
        },
      }),
    ).toBe(
      'A folder this needs is not trusted yet, so nothing was started. Answer the folder trust question to turn this on.',
    )
  })
})
