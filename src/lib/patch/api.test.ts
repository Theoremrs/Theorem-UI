import { describe, expect, test } from 'bun:test'
import { bootstrap, subscribeSessionOwner } from '@/lib/theorem/client'
import { NativeToolError } from '@/lib/theorem/native'
import {
  bindPatchTransport,
  createPatch,
  refusedAnswer,
  runPatchWrite,
  setPatchTransport,
} from './api'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'

describe('refusals from the server', () => {
  test('a refusal thrown by the native client becomes an ordinary answer', () => {
    const body = {
      result: 'refused',
      code: 'stale_revision',
      message: 'This canvas changed since you loaded it.',
      error: 'stale_revision',
    }
    for (const answer of [
      body,
      { ok: false, refusal: body },
      { ok: false, result: body },
      { isError: true, structuredContent: body },
    ]) {
      expect(
        refusedAnswer(new NativeToolError('patch', 'x', undefined, answer)),
      ).toEqual({
        result: 'refused',
        code: 'stale_revision',
        message: 'This canvas changed since you loaded it.',
      })
    }
  })

  test('a refusal with no readable body keeps the code and words it has', () => {
    expect(
      refusedAnswer(new NativeToolError('patch', 'Not now', 'mcp_read_only')),
    ).toEqual({ result: 'refused', code: 'mcp_read_only', message: 'Not now' })
  })

  test('anything else is not a refusal', () => {
    expect(refusedAnswer(new Error('network down'))).toBeUndefined()
  })
})

describe('bound native patch transport', () => {
  function setup() {
    const original = window.fetch
    const url = window.location.href
    const { happyDOM } = window as unknown as {
      happyDOM: { setURL: (url: string) => void }
    }
    happyDOM.setURL('https://patch.test/')
    let principal = 'alice'
    let csrf = 'first'
    let personKey: string | undefined
    let afterBootstrap = () => {}
    let bootstrapFails = false
    let bootstrapGate: Promise<void> | undefined
    let reply: (call: NativeCall) => Response | Promise<Response> = () =>
      Response.json({})
    const calls: Array<NativeCall> = []
    const bootstraps: Array<string> = []
    window.dispatchEvent(new Event('pagehide'))
    window.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        if (new URL(request.url).pathname === '/api/chat/v1/bootstrap') {
          bootstraps.push(principal)
          if (bootstrapFails)
            return Response.json(
              { title: 'Bootstrap refused' },
              { status: 503 },
            )
          const session = Response.json({
            schema: 'theorem.chat.bootstrap.v1',
            tenantId: 'fixture',
            principalId: principal,
            ...(personKey ? { personKey } : {}),
            csrfToken: csrf,
            projects: { items: [] },
            uploadLimits: { maxCount: 1, maxTotalBytes: 1024 },
          })
          const gate = bootstrapGate
          bootstrapGate = undefined
          afterBootstrap()
          await gate
          return session
        }
        const call = {
          path: new URL(request.url).pathname,
          headers: request.headers,
          body: await request.json(),
        }
        calls.push(call)
        return reply(call)
      },
      { preconnect: original.preconnect },
    )
    return {
      calls,
      bootstraps,
      holdBootstrap: (gate: Promise<void>) => {
        bootstrapGate = gate
      },
      failBootstrap: () => {
        bootstrapFails = true
      },
      onBootstrap: (callback: () => void) => {
        afterBootstrap = callback
      },
      respond: (next: typeof reply) => {
        reply = next
      },
      account: (next: string, token: string, nextPersonKey?: string) => {
        principal = next
        csrf = token
        if (nextPersonKey !== undefined) personKey = nextPersonKey
      },
      restore: () => {
        window.fetch = original
        happyDOM.setURL(url)
        window.dispatchEvent(new Event('pagehide'))
      },
    }
  }

  type NativeCall = {
    path: string
    headers: Headers
    body: { offset?: number; action?: string }
  }
  const catalog = { result: 'catalog' as const, operators: [], total: 0 }

  const created = () =>
    Response.json({
      ok: true,
      result: { result: 'patch', view: { patch: { id: 'fixture-patch' } } },
    })

  test('standalone create rejects a superseded cold bootstrap before dispatch', async () => {
    const fixture = setup()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    try {
      fixture.holdBootstrap(release.promise)
      fixture.onBootstrap(entered.resolve)
      const writing = createPatch({ title: 'Fixture' })
      void writing.catch(() => {})
      await entered.promise
      fixture.account('bob', 'replacement')
      await bootstrap(true)
      release.resolve()
      await expect(writing).rejects.toThrow('Could not verify')
      expect(fixture.calls).toHaveLength(0)
    } finally {
      release.resolve()
      fixture.restore()
    }
  })

  test.each(['owner change', 'pagehide', 'unmount'] as const)(
    'standalone create suppresses success effects after %s',
    async (departure) => {
      const fixture = setup()
      const controller = new AbortController()
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<Response>()
      let effects = 0
      try {
        fixture.respond(() => {
          entered.resolve()
          return release.promise
        })
        const writing = runPatchWrite(
          (send) => createPatch({ title: 'Fixture' }, send),
          controller.signal,
          () => {
            effects++
          },
        )
        void writing.catch(() => {})
        await entered.promise
        if (departure === 'owner change') {
          fixture.account('bob', 'replacement')
          await bootstrap(true)
        } else if (departure === 'pagehide') {
          window.dispatchEvent(new Event('pagehide'))
        } else {
          controller.abort()
        }
        release.resolve(created())
        await expect(writing).rejects.toThrow('no longer current')
        expect(effects).toBe(0)
        expect(fixture.calls).toHaveLength(1)
      } finally {
        release.resolve(created())
        fixture.restore()
      }
    },
  )

  test('standalone create refuses to replay after an owner-changing refresh', async () => {
    const fixture = setup()
    try {
      fixture.respond(() => {
        fixture.account('bob', 'replacement')
        return Response.json({ title: 'stale CSRF' }, { status: 403 })
      })
      await expect(createPatch({ title: 'Fixture' })).rejects.toThrow(
        'no longer current',
      )
      expect(fixture.bootstraps).toEqual(['alice', 'bob'])
      expect(fixture.calls).toHaveLength(1)
    } finally {
      fixture.restore()
    }
  })

  test.each(['first dispatch', '403 replay'] as const)(
    'rejects a superseded bootstrap before guarded %s',
    async (stage) => {
      const fixture = setup()
      const release = Promise.withResolvers<void>()
      let replacement: ReturnType<typeof bootstrap> | undefined
      const unsubscribe = subscribeSessionOwner(() => {
        if (fixture.bootstraps.length !== 2) return
        fixture.account('bob', 'replacement')
        fixture.holdBootstrap(release.promise)
        replacement = bootstrap(true)
      })
      try {
        const { send } = await bindPatchTransport(() => true)
        fixture.respond(() =>
          Response.json({ title: 'stale CSRF' }, { status: 403 }),
        )
        if (stage === 'first dispatch') {
          void bootstrap(true)
        }
        await expect(send({ action: 'catalog' })).rejects.toThrow(
          'no longer current',
        )
        expect(replacement).toBeDefined()
        expect(
          fixture.calls.map(({ headers }) => headers.get('x-csrf-token')),
        ).toEqual(stage === 'first dispatch' ? [] : ['first'])
      } finally {
        unsubscribe()
        release.resolve()
        await replacement
        fixture.restore()
      }
    },
  )

  test('retries a stale CSRF token only for the original owner and keeps its key', async () => {
    const fixture = setup()
    try {
      const { send } = await bindPatchTransport(() => true)
      fixture.respond(() => {
        if (fixture.calls.length === 1) {
          fixture.account('alice', 'fresh')
          return Response.json({ title: 'stale token' }, { status: 403 })
        }
        return Response.json({
          ok: true,
          result: { ok: true, result: catalog },
        })
      })
      expect(await send({ action: 'catalog' })).toEqual(catalog)
      expect(
        fixture.calls.map(({ headers }) => headers.get('x-csrf-token')),
      ).toEqual(['first', 'fresh'])
      const keys = fixture.calls.map(({ headers }) =>
        headers.get('idempotency-key'),
      )
      expect(keys[0]).toBeTruthy()
      expect(keys[1]).toBe(keys[0])
    } finally {
      fixture.restore()
    }
  })

  test('rejects a changed owner before dispatch and after a 403 refresh', async () => {
    const fixture = setup()
    try {
      const { send } = await bindPatchTransport(() => true)
      fixture.respond(() => {
        fixture.account('bob', 'changed')
        return Response.json({ title: 'stale token' }, { status: 403 })
      })
      await expect(send({ action: 'catalog' })).rejects.toThrow(
        'account changed',
      )
      await expect(send({ action: 'catalog' })).rejects.toThrow(
        'account changed',
      )
      expect(fixture.calls).toHaveLength(1)
    } finally {
      fixture.restore()
    }
  })

  test('does not retry an operation that became stale during dispatch', async () => {
    const fixture = setup()
    let current = true
    try {
      const { send } = await bindPatchTransport(() => current)
      fixture.respond(() => {
        current = false
        return Response.json({ title: 'stale token' }, { status: 403 })
      })
      await expect(send({ action: 'run', patch_id: 'p1' })).rejects.toThrow(
        'no longer current',
      )
      expect(fixture.calls).toHaveLength(1)
    } finally {
      fixture.restore()
    }
  })

  test('leaves a run with an uncertain response to the caller without SDK replay', async () => {
    const fixture = setup()
    try {
      const { send } = await bindPatchTransport(() => true)
      fixture.respond(() =>
        Response.json({ title: 'unavailable' }, { status: 503 }),
      )
      await expect(
        send({ action: 'run', patch_id: 'p1' }),
      ).rejects.toMatchObject({ statusCode: 503 })
      expect(fixture.calls).toHaveLength(1)
    } finally {
      fixture.restore()
    }
  })

  test('keeps nested refusals and binds every spill page to the original owner', async () => {
    const fixture = setup()
    try {
      const { send } = await bindPatchTransport(() => true)
      fixture.respond(() =>
        Response.json({
          ok: true,
          result: {
            ok: false,
            result: { code: 'stale_revision', message: 'Reload' },
          },
        }),
      )
      expect(await send({ action: 'catalog' })).toEqual({
        result: 'refused',
        code: 'stale_revision',
        message: 'Reload',
      })

      fixture.respond(({ path, body }) => {
        if (path.endsWith('/patch/call'))
          return Response.json({
            ok: true,
            result: {
              ok: true,
              result: { spilled: true, fetch_handle: 'fixture' },
            },
          })
        if (body.offset === 0)
          return Response.json({
            ok: true,
            result: { content: '{"result":"catalog",', next_offset: 12 },
          })
        return Response.json({
          ok: true,
          result: { content: '"operators":[],"total":0}' },
        })
      })
      expect(await send({ action: 'catalog' })).toEqual(catalog)
      expect(fixture.calls.slice(-2).map(({ body }) => body.offset)).toEqual([
        0, 12,
      ])

      fixture.respond(({ path, body }) => {
        if (path.endsWith('/patch/call'))
          return Response.json({
            ok: true,
            result: { spilled: true, fetch_handle: 'fixture' },
          })
        if (body.offset === 0)
          return Response.json({
            ok: true,
            result: { content: '{', next_offset: 1 },
          })
        fixture.account('bob', 'changed')
        return Response.json({ title: 'stale token' }, { status: 403 })
      })
      const before = fixture.calls.length
      await expect(send({ action: 'catalog' })).rejects.toThrow(
        'account changed',
      )
      expect(fixture.calls).toHaveLength(before + 3)
    } finally {
      fixture.restore()
    }
  })

  test('concurrent canvas and catalog requests share the same opening account', async () => {
    const fixture = setup()
    const store = createPatchStore()
    try {
      fixture.respond(({ body }) =>
        Response.json({
          ok: true,
          result:
            body.action === 'get'
              ? {
                  result: 'patch',
                  view: {
                    patch: {
                      id: 'fixture',
                      title: 'Alice canvas',
                      nodes: [],
                      wires: [],
                    },
                    revision: 1,
                    status: {},
                  },
                }
              : catalog,
        }),
      )
      fixture.onBootstrap(() => fixture.account('bob', 'different'))
      const opening = store.getState().load('fixture')
      const loadingCatalog = store.getState().loadCatalog()
      await Promise.all([opening, loadingCatalog])
      expect(fixture.bootstraps).toEqual(['alice'])
      expect(
        fixture.calls.map(({ headers }) => headers.get('x-csrf-token')),
      ).toEqual(['first', 'first'])
      expect(store.getState().view?.patch.id).toBe('fixture')
    } finally {
      store.getState().dispose()
      fixture.restore()
    }
  })

  test('a failed rebind leaves neither the old view nor old catalog on the new canvas', async () => {
    const fixture = setup()
    const store = createPatchStore()
    try {
      fixture.respond(({ body }) =>
        Response.json({
          ok: true,
          result:
            body.action === 'get'
              ? {
                  result: 'patch',
                  view: {
                    patch: {
                      id: 'old',
                      title: 'Old canvas',
                      nodes: [],
                      wires: [],
                    },
                    revision: 1,
                    status: {},
                  },
                }
              : { ...catalog, operators: [{ id: 'old-operator' }] },
        }),
      )
      await store.getState().load('old')
      await store.getState().loadCatalog()
      expect(store.getState().catalog).toHaveLength(1)
      fixture.failBootstrap()
      await store.getState().load('new')
      expect(store.getState().patchId).toBe('new')
      expect(store.getState().view).toBeUndefined()
      expect(store.getState().confirmed).toBeUndefined()
      expect(store.getState().catalog).toEqual([])
      expect(store.getState().error).toBeDefined()
      store.getState().dispose()
      expect(fixture.calls).toHaveLength(2)
    } finally {
      store.getState().dispose()
      fixture.restore()
    }
  })

  test('opening a default store honors the patch transport override', async () => {
    const host = createLocalHost()
    host.seed({ id: 'fixture', title: 'Override', nodes: [], wires: [] })
    const restore = setPatchTransport(host.send)
    const store = createPatchStore()
    try {
      await store.getState().load('fixture')
      expect(store.getState().view?.patch.title).toBe('Override')
    } finally {
      store.getState().dispose()
      restore()
    }
  })

  test('patch writes succeed when bootstrap carries a personKey and still refuse another principal', async () => {
    const fixture = setup()
    const ALICE_KEY = `sha256:${'a'.repeat(64)}`
    try {
      fixture.account('alice', 'first', ALICE_KEY)
      fixture.respond(() => created())
      const { send } = await bindPatchTransport(() => true)
      expect(await send({ action: 'create', title: 'With key' })).toMatchObject(
        { result: 'patch' },
      )
      expect(await createPatch({ title: 'Standalone' })).toMatchObject({
        patch: { id: 'fixture-patch' },
      })
      expect(fixture.calls).toHaveLength(2)

      // Switching principal is still refused even if the server sends the same personKey.
      fixture.account('bob', 'second', ALICE_KEY)
      await bootstrap(true)
      await expect(
        send({ action: 'create', title: 'Refused' }),
      ).rejects.toThrow('account changed')
      expect(fixture.calls).toHaveLength(2)
    } finally {
      fixture.restore()
    }
  })
})
