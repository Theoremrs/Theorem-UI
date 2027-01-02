// SOURCING: none — bun:test over ./folder-trust, the real environment owner and ./test-trust-host.
import { afterEach, describe, expect, test } from 'bun:test'
import { createDebugController } from '../debug/debug'
import { HttpError, op } from '../environment/test-host'
import { reason } from '../environment/workspace-recovery'
import { createCallHierarchyPort } from '../language/call-hierarchy'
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

  test('a persistent 404 workspace_not_open fails rather than marking the host unsupported', async () => {
    const made = host()
    await ready(made)
    made.host.on('open', () => {
      throw new HttpError(404, { code: 'workspace_not_open' })
    })
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(404, 'workspace_not_open')
        : undefined,
    )
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('failed')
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

  test('keeps the reason and boolean blocks_folder, and drops malformed values', async () => {
    const made = host({
      asked: [
        {
          path: '/a',
          trust: 'unasked',
          reason: 'main_repository',
          blocks_folder: true,
        },
        {
          path: '/b',
          trust: 'unasked',
          reason: 7 as unknown as string,
          blocks_folder: false,
        },
        {
          path: '/c',
          trust: 'unasked',
          blocks_folder: 'yes' as unknown as boolean,
        },
      ],
    })
    await ready(made)
    const snapshot = made.trust.snapshot()
    expect(snapshot.status === 'ready' && snapshot.asked).toStrictEqual([
      {
        path: '/a',
        trust: 'unasked',
        reason: 'main_repository',
        blocksFolder: true,
      },
      { path: '/b', trust: 'unasked', blocksFolder: false },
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
    await until(made, (s) => s.revision > before)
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
    const readsBefore = made.reads().length
    await made.trust.answer(made.record.path, false)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(made.reads().length).toBeGreaterThan(readsBefore)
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
  test('a read started while an answer is in flight does not overwrite the saved answer', async () => {
    const made = host()
    await ready(made)
    const waitPost = held()
    const waitGet = held()
    made.on((call) => {
      if (call.method === 'POST') return waitPost.response
      if (call.method === 'GET') return waitGet.response
      return undefined
    })
    const answering = made.trust.answer(DEMO, true)
    const reading = made.trust.refresh()
    waitPost.release(
      Response.json({
        path: DEMO,
        trust: 'trusted',
        can_decide: true,
        asked: [],
      }),
    )
    expect(await answering).toEqual({ saved: true })
    waitGet.release(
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
    })
    await until(made, (s) => s.revision === 1)
    expect(made.trust.snapshot().revision).toBe(1)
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

  test('disposing while an answer is in flight does not claim the answer saved or refresh capabilities', async () => {
    const made = host()
    await ready(made)
    const beforeCaps = made.host.count('capabilities')
    const wait = held()
    made.on((call) => (call.method === 'POST' ? wait.response : undefined))
    const answering = made.trust.answer(DEMO, true)
    made.trust.dispose()
    wait.release(
      Response.json({
        path: DEMO,
        trust: 'trusted',
        can_decide: true,
        asked: [],
      }),
    )
    expect(await answering).toEqual({ saved: false })
    expect(made.host.count('capabilities')).toBe(beforeCaps)
  })

  test('commits state and resolves immediately after POST even when capabilities never reply, refreshing once they do', async () => {
    const made = host()
    await ready(made)
    let resolveCaps!: (value: unknown) => void
    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          resolveCaps = resolve
        }),
    )

    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'trusted' },
      revision: 0,
    })
    expect(made.trust.snapshot().saving).toBeUndefined()

    resolveCaps({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.3',
      epoch: 'e2',
      cursor: '1',
      granted_by: 'test-host',
      operations: [op('workspace.files.list')],
    })
    await until(made, (s) => s.revision === 1)
    expect(made.trust.snapshot().revision).toBe(1)
  })

  test('publishes restricted-unsaved immediately and resolves even when capabilities never reply', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    let resolveCaps!: (value: unknown) => void
    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          resolveCaps = resolve
        }),
    )
    made.on((call) => {
      if (!call.body) return undefined
      made.record.trust = 'restricted'
      return problem(500, 'folder_restriction_unsaved')
    })

    expect(await made.trust.answer(DEMO, false)).toEqual({
      saved: false,
      problem: undefined,
    })
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'restricted' },
      unsaved: [DEMO],
      revision: 0,
    })
    expect(made.trust.snapshot().saving).toBeUndefined()

    resolveCaps({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.3',
      epoch: 'e2',
      cursor: '1',
      granted_by: 'test-host',
      operations: [op('workspace.files.list')],
    })
    await until(made, (s) => s.revision === 1)
    expect(made.trust.snapshot().revision).toBe(1)
  })

  test('keeps a refusal arriving during capabilities refresh, for another folder and for the same folder', async () => {
    const made = host({ trust: 'unasked' })
    await ready(made)
    let releaseCaps!: () => void
    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          releaseCaps = () =>
            resolve({
              schema: 'theorem-workspace-capabilities/1',
              workspace_id: 'w1',
              version: '1.2.3',
              epoch: 'e2',
              cursor: '1',
              granted_by: 'test-host',
              operations: [op('workspace.files.list')],
            })
        }),
    )

    // 1. Another folder refused while capabilities refresh is in flight.
    const OTHER = '/home/ada/elsewhere/other'
    const answering = made.trust.answer(DEMO, true)
    await until(
      made,
      (s) =>
        s.status === 'ready' &&
        s.folder.trust === 'trusted' &&
        s.saving === undefined,
    )
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: OTHER, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: OTHER,
        trust: 'unasked',
      })
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    releaseCaps()
    expect(await answering).toEqual({ saved: true })
    await until(
      made,
      (s) =>
        s.status === 'ready' && s.asked.some((entry) => entry.path === OTHER),
    )
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: OTHER, trust: 'unasked' },
      asked: [{ path: OTHER, trust: 'unasked' }],
    })

    // 2. Same folder refused right after restricting it while capabilities refresh is in flight.
    const restricting = made.trust.answer(DEMO, false)
    await until(
      made,
      (s) =>
        s.status === 'ready' &&
        s.folder.trust === 'restricted' &&
        s.saving === undefined,
    )
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      return problem(409, 'folder_restricted', {
        path: DEMO,
        trust: 'restricted',
      })
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    releaseCaps()
    expect(await restricting).toEqual({ saved: true })
    expect(made.trust.snapshot().raised).toMatchObject({
      path: DEMO,
      trust: 'restricted',
    })
  })

  test('disposing during capabilities refresh does not bump revision or publish when capabilities later settle', async () => {
    const made = host()
    await ready(made)
    let resolveCaps!: (value: unknown) => void
    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          resolveCaps = resolve
        }),
    )

    let notifiesAfterDispose = 0
    let disposed = false
    made.trust.subscribe(() => {
      if (disposed) notifiesAfterDispose += 1
    })

    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    const revBefore = made.trust.snapshot().revision
    disposed = true
    made.trust.dispose()

    resolveCaps({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.4',
      epoch: 'e2',
      cursor: '1',
      granted_by: 'test-host',
      operations: [op('workspace.files.list')],
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(made.trust.snapshot().revision).toBe(revBefore)
    expect(notifiesAfterDispose).toBe(0)
  })

  test('overlapping answer during restrictedUnsaved does not clear saving or roll back state (R3-2a, R3-2b)', async () => {
    // R3-2a: Answer #1 gets folder_restriction_unsaved; while its follow-up runs, Answer #2's POST is in flight.
    const made = host({ trust: 'trusted' })
    await ready(made)
    const waitCaps1 = held()
    const waitGet1 = held()
    const waitPost2 = held()
    let postNum = 0
    made.host.on('capabilities', () => waitCaps1.response)
    made.on((call) => {
      if (call.method === 'POST') {
        postNum += 1
        if (postNum === 1) {
          made.record.trust = 'restricted'
          return problem(500, 'folder_restriction_unsaved')
        }
        return waitPost2.response
      }
      if (call.method === 'GET' && call.url.endsWith('/checkout/trust'))
        return waitGet1.response
      return undefined
    })

    const ans1 = made.trust.answer(DEMO, false)
    await until(
      made,
      (s) =>
        s.status === 'ready' &&
        s.folder.trust === 'restricted' &&
        s.saving === undefined,
    )
    // Start Answer #2 while Answer #1's background follow-up is still pending.
    const ans2 = made.trust.answer(DEMO, true)
    expect(made.trust.snapshot().saving).toBe(DEMO)

    waitCaps1.release(
      Response.json({
        schema: 'theorem-workspace-capabilities/1',
        workspace_id: 'w1',
        version: '1.2.3',
        epoch: 'e2',
        cursor: '1',
        granted_by: 'test-host',
        operations: [op('workspace.files.list')],
      }),
    )
    waitGet1.release(problem(503, 'folder_trust_unavailable'))
    await ans1
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Answer #2's saving MUST still be held and Answer #3 must be rejected.
    expect(made.trust.snapshot().saving).toBe(DEMO)
    expect(await made.trust.answer(DEMO, false)).toEqual({ saved: false })
    expect(made.posts()).toHaveLength(2)

    // R3-2b: Answer #2 fails into status === 'failed'; Answer #1's stale background refresh must not restore `told`.
    made.on((call) =>
      call.method === 'GET' && call.url.endsWith('/checkout/trust')
        ? problem(503, 'folder_trust_unavailable')
        : undefined,
    )
    waitPost2.release(problem(500, 'folder_trust_unavailable'))
    await ans2
    await until(made, (s) => s.status === 'failed')
    expect(made.trust.snapshot().status).toBe('failed')
  })

  test('overlapping answer during malformed POST follow-up does not clear saving (R3-2c)', async () => {
    const made = host()
    await ready(made)
    const waitGet1 = held()
    const waitPost2 = held()
    let postNum = 0
    made.on((call) => {
      if (call.method === 'POST') {
        postNum += 1
        if (postNum === 1) return Response.json({})
        return waitPost2.response
      }
      if (call.method === 'GET' && call.url.endsWith('/checkout/trust'))
        return waitGet1.response
      return undefined
    })

    const ans1 = made.trust.answer(DEMO, true)
    await until(made, (s) => s.saving === undefined)
    const ans2 = made.trust.answer(DEMO, false)
    expect(made.trust.snapshot().saving).toBe(DEMO)

    waitGet1.release(
      Response.json({
        path: DEMO,
        trust: 'unasked',
        can_decide: true,
        asked: [],
      }),
    )
    await ans1
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(made.trust.snapshot().saving).toBe(DEMO)
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: false })
    expect(made.posts()).toHaveLength(2)

    waitPost2.release(
      Response.json({
        path: DEMO,
        trust: 'restricted',
        can_decide: true,
        asked: [],
      }),
    )
    expect(await ans2).toEqual({ saved: true })
  })

  test('answer resolves immediately when capabilities never reply, allows a second answer, and refreshes once at the end', async () => {
    const made = host({ asked: [{ path: AROUND, trust: 'unasked' }] })
    await ready(made)
    const pendingCaps: ((value: unknown) => void)[] = []
    made.host.on(
      'capabilities',
      () =>
        new Promise((resolve) => {
          pendingCaps.push(resolve)
        }),
    )

    // First answer resolves immediately even though capabilities never reply.
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'trusted' },
      revision: 0,
    })
    expect(made.trust.snapshot().saving).toBeUndefined()

    // Second answer works immediately while first capabilities read is still pending.
    expect(await made.trust.answer(AROUND, false)).toEqual({ saved: true })
    expect(made.trust.snapshot()).toMatchObject({
      asked: [{ path: AROUND, trust: 'restricted' }],
      revision: 0,
    })

    // First capabilities read finishes: no premature revision bump because answer #2 superseded it.
    pendingCaps[0]!({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.4',
      epoch: 'e2',
      cursor: '1',
      granted_by: 'test-host',
      operations: [op('workspace.files.list')],
    })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(made.trust.snapshot().revision).toBe(0)
    expect(pendingCaps).toHaveLength(2)

    // Trailing capabilities read finishes: revision bumps ONCE.
    pendingCaps[1]!({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.5',
      epoch: 'e3',
      cursor: '2',
      granted_by: 'test-host',
      operations: [op('workspace.files.list')],
    })
    await until(made, (s) => s.revision === 1)
    expect(made.trust.snapshot().revision).toBe(1)
  })

  test('restricting the currently raised folder with folder_restriction_unsaved clears raised (O3-1)', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return problem(409, 'folder_restricted', {
        path: AROUND,
        trust: 'unasked',
      })
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)

    made.on((call) => {
      if (!call.body) return undefined
      made.record.asked = [{ path: AROUND, trust: 'restricted' }]
      return problem(500, 'folder_restriction_unsaved')
    })
    await made.trust.answer(AROUND, false)
    expect(made.trust.snapshot().raised).toBeUndefined()
    expect(made.trust.snapshot().unsaved).toContain(AROUND)
  })

  test('refreshes capabilities before bumping revision so panels see updated readiness', async () => {
    const made = host()
    let scmReady = false
    made.host.on('capabilities', () => ({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.3',
      epoch: 'e1',
      cursor: '0',
      granted_by: 'test-host',
      operations: [
        op('scm.status', {
          ready: scmReady,
          ...(scmReady ? {} : { reason: 'the folder is restricted' }),
        }),
      ],
    }))
    await ready(made)
    expect(made.environment.availabilityFor('scm.status').status).toBe(
      'unavailable',
    )
    let availabilityAtBump: string | undefined
    const beforeRevision = made.trust.snapshot().revision
    const stop = made.trust.subscribe(() => {
      if (made.trust.snapshot().revision > beforeRevision) {
        availabilityAtBump =
          made.environment.availabilityFor('scm.status').status
      }
    })
    scmReady = true
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    await until(made, (s) => s.revision > beforeRevision)
    stop()
    expect(availabilityAtBump).toBe('available')
  })

  test('still saves and refreshes panels when capabilities refresh fails', async () => {
    const made = host()
    await ready(made)
    const before = made.trust.snapshot().revision
    made.host.on('capabilities', () => {
      throw new Error('capabilities unavailable')
    })
    expect(await made.trust.answer(DEMO, true)).toEqual({ saved: true })
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'trusted' },
    })
    await until(made, (s) => s.revision > before)
    expect(made.trust.snapshot().revision).toBeGreaterThan(before)
  })

  test('refreshes capabilities before bumping revision on an unsaved restriction', async () => {
    const made = host({ trust: 'trusted' })
    let scmReady = true
    made.host.on('capabilities', () => ({
      schema: 'theorem-workspace-capabilities/1',
      workspace_id: 'w1',
      version: '1.2.3',
      epoch: 'e1',
      cursor: '0',
      granted_by: 'test-host',
      operations: [
        op('scm.status', {
          ready: scmReady,
          ...(scmReady ? {} : { reason: 'the folder is restricted' }),
        }),
      ],
    }))
    await ready(made)
    let availabilityAtBump: string | undefined
    const beforeRevision = made.trust.snapshot().revision
    const stop = made.trust.subscribe(() => {
      if (made.trust.snapshot().revision > beforeRevision) {
        availabilityAtBump =
          made.environment.availabilityFor('scm.status').status
      }
    })
    made.on((call) => {
      if (!call.body) return undefined
      made.record.trust = 'restricted'
      scmReady = false
      return problem(500, 'folder_restriction_unsaved')
    })
    await made.trust.answer(DEMO, false)
    await until(made, (s) => s.revision > beforeRevision)
    stop()
    expect(availabilityAtBump).toBe('unavailable')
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
    const waitRefresh = held()
    made.on((call) => {
      if (call.url === '/api/start') return refused()
      if (call.method === 'GET' && call.url.endsWith('/checkout/trust'))
        return waitRefresh.response
      return undefined
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    // Raised immediately before the record is read back.
    expect(await until(made, (s) => s.raised !== undefined)).toMatchObject({
      raised: { path: AROUND },
      asked: [{ path: AROUND, trust: 'unasked' }],
    })
    // Once the host record confirms the folder is not listed, both asked and raised clear.
    waitRefresh.release(
      Response.json({
        path: DEMO,
        trust: 'unasked',
        can_decide: true,
        asked: [],
      }),
    )
    await until(made, (s) => s.raised === undefined)
    expect(made.trust.snapshot()).toMatchObject({
      asked: [],
    })
    expect(made.trust.snapshot().raised).toBeUndefined()
  })

  test('refresh clears a refusal once the folder is trusted elsewhere', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return refused()
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)
    // Another tab trusts AROUND, removing it from asked.
    made.record.asked = []
    await made.trust.refresh()
    expect(made.trust.snapshot().raised).toBeUndefined()
  })

  test('transient refresh failure preserves raised and recovers when the same folder comes back', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return refused()
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)

    // Transient 503 on refresh must not drop raised.
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(503, 'folder_trust_unavailable')
        : undefined,
    )
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('failed')
    expect(made.trust.snapshot().raised).toMatchObject({ path: AROUND })

    // Recovering the same folder with AROUND still untrusted keeps raised.
    made.on(() => undefined)
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('ready')
    expect(made.trust.snapshot().raised).toMatchObject({ path: AROUND })

    // Dipping through failed to a different folder where AROUND is no longer listed clears raised.
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(503, 'folder_trust_unavailable')
        : undefined,
    )
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('failed')
    made.on(() => undefined)
    made.record.path = '/home/ada/other'
    made.record.asked = []
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('ready')
    expect(made.trust.snapshot().raised).toBeUndefined()
  })

  test('restrictedUnsaved failed follow-up refresh preserves an unrelated raised refusal', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return refused()
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)

    made.on((call) =>
      problem(
        500,
        call.body ? 'folder_restriction_unsaved' : 'folder_trust_unavailable',
      ),
    )
    await made.trust.answer(DEMO, false)
    expect(made.trust.snapshot()).toMatchObject({
      status: 'ready',
      folder: { trust: 'restricted' },
      raised: { path: AROUND },
    })
  })

  test('keeps a refusal arriving for a newly switched folder after failed or stale ready (R3-4d2, R3-4d3)', async () => {
    // R3-4d2: ready(/work/a) -> failed -> refusal(/work/b) -> ready(/work/b)
    const made = host({ path: '/work/a', trust: 'trusted' })
    await ready(made)
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(503, 'folder_trust_unavailable')
        : undefined,
    )
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('failed')

    made.record.path = '/work/b'
    made.record.trust = 'unasked'
    made.record.asked = []
    made.on((call) =>
      call.url === '/api/start'
        ? problem(409, 'folder_restricted', {
            path: '/work/b',
            trust: 'unasked',
          })
        : undefined,
    )
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(
      made,
      (s) => s.status === 'ready' && s.folder.path === '/work/b',
    )
    expect(made.trust.snapshot().raised).toMatchObject({
      path: '/work/b',
      trust: 'unasked',
    })

    // R3-4d3: stale ready(/work/b) -> refusal(/work/c) -> ready(/work/c)
    made.record.path = '/work/c'
    made.record.trust = 'unasked'
    made.on((call) =>
      call.url === '/api/start'
        ? problem(409, 'folder_restricted', {
            path: '/work/c',
            trust: 'unasked',
          })
        : undefined,
    )
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(
      made,
      (s) => s.status === 'ready' && s.folder.path === '/work/c',
    )
    expect(made.trust.snapshot().raised).toMatchObject({
      path: '/work/c',
      trust: 'unasked',
    })
  })

  test('refresh clears a refusal when the opened folder changes or is unbound', async () => {
    const made = host({ trust: 'trusted' })
    await ready(made)
    made.on((call) => {
      if (call.url !== '/api/start') return undefined
      made.record.asked = [{ path: AROUND, trust: 'unasked' }]
      return refused()
    })
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)

    // Switch opened folder to one where AROUND is no longer listed.
    made.record.path = '/home/ada/other'
    made.record.trust = 'unasked'
    made.record.asked = []
    await made.trust.refresh()
    expect(made.trust.snapshot().raised).toBeUndefined()

    // Trigger again and unbind the folder (409 folder_unavailable -> status: 'none').
    await made.sdkFetch()('/api/start', { method: 'POST' })
    await until(made, (s) => s.raised?.path === AROUND)
    made.on((call) =>
      call.url.endsWith('/checkout/trust')
        ? problem(409, 'folder_unavailable')
        : undefined,
    )
    await made.trust.refresh()
    expect(made.trust.snapshot().status).toBe('none')
    expect(made.trust.snapshot().raised).toBeUndefined()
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

  test('opening and editing raise nothing on any other answer, even with detail.path', async () => {
    const made = host()
    await ready(made)
    let everRaised = false
    const stop = made.trust.subscribe(() => {
      if (made.trust.snapshot().raised) everRaised = true
    })
    made.on((call) =>
      call.url === '/api/edit'
        ? problem(409, 'folder_changed', { path: DEMO, trust: 'unasked' })
        : undefined,
    )
    await made.sdkFetch()('/api/edit', { method: 'POST' })
    await made.trust.refresh()
    stop()
    expect(everRaised).toBe(false)
    expect(made.trust.snapshot().raised).toBeUndefined()
  })

  test('from the debugger raises it too (start and attachAdapter)', async () => {
    const made = host()
    await ready(made)
    const err = Object.assign(new Error('409'), {
      statusCode: 409,
      body: {
        code: 'folder_restricted',
        detail: { path: AROUND, trust: 'restricted' },
      },
    })
    const controller = createDebugController({
      workspaceId: 'w1',
      csrfToken: async () => 'token',
      invoke: async () => {
        throw err
      },
      onRefusal: made.trust.noteRefusal,
    })
    made.record.asked = [{ path: AROUND, trust: 'restricted' }]
    const attached = await controller.attachAdapter('lldb-dap')
    expect(attached).toMatchObject({
      outcome: 'refused',
      code: 'folder_restricted',
    })
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: AROUND, trust: 'restricted', count: 1 },
    })

    const started = await controller.start({})
    expect(started).toMatchObject({
      outcome: 'refused',
      code: 'folder_restricted',
    })
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: AROUND, trust: 'restricted', count: 2 },
    })
  })

  test('from call hierarchy raises it too', async () => {
    const made = host()
    await ready(made)
    made.record.asked = [{ path: AROUND, trust: 'unasked' }]
    const port = createCallHierarchyPort({
      workspaceId: 'w1',
      csrfToken: async () => 'token',
      invoke: async () => {
        throw Object.assign(new Error('409'), {
          statusCode: 409,
          body: {
            code: 'folder_restricted',
            detail: { path: AROUND, trust: 'unasked' },
          },
        })
      },
      onRefusal: made.trust.noteRefusal,
    })
    const res = await port.query({
      resource_id: 'file:///demo/main.rs',
      line: 1,
      character: 0,
    })
    expect(res).toMatchObject({ outcome: 'refused', code: 'folder_restricted' })
    expect(made.trust.snapshot()).toMatchObject({
      raised: { path: AROUND, trust: 'unasked', count: 1 },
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
