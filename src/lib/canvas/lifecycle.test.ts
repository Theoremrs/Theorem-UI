import { pageForCredential } from '../../../test/session-page'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { bootstrap, startSessionPage } from '@/lib/theorem/client'
import { createSavedCanvas, mutateCanvasLifecycle } from './scoped-views'

const originalFetch = window.fetch
const originalGlobalFetch = globalThis.fetch
const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
const originalUrl = window.location.href
const created = { revision: 2, space: { id: 'board', title: 'Fixture' } }
const duplicate = () => mutateCanvasLifecycle({
  spaceId: 'a b',
  action: 'duplicate',
  revision: 7,
  body: { title: 'Fixture', mode: 'shared_references' },
})
beforeEach(() => {
  happyDOM.setURL('https://canvas.test/')
  window.dispatchEvent(new Event('pagehide'))
})
afterEach(() => {
  window.fetch = originalFetch
  globalThis.fetch = originalGlobalFetch
  happyDOM.setURL(originalUrl)
  window.dispatchEvent(new Event('pagehide'))
})

function transport(
  write: (index: number) => Response | Promise<Response>,
  refreshed = { tenantId: 'tenant', principalId: 'alice' },
) {
  const visit = pageForCredential()
  let bootstraps = 0
  const writes: Request[] = []
  const fetcher = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(typeof input === 'string' ? new URL(input, window.location.href) : input, init)
    if (new URL(request.url).pathname === '/api/chat/v1/bootstrap') {
      const owner = bootstraps ? refreshed : { tenantId: 'tenant', principalId: 'alice' }
      visit(JSON.stringify(owner))
      return Response.json({
        ...owner,
        csrfToken: String(++bootstraps),
      })
    }
    writes.push(request)
    return write(writes.length)
  }, { preconnect: originalFetch.preconnect })
  window.fetch = globalThis.fetch = fetcher
  return { writes, bootstraps: () => bootstraps }
}

for (const [label, action] of [
  ['create', () => createSavedCanvas({ title: 'Fixture', parent: 'parent' })],
  ['duplicate', duplicate],
] as const) {
  test(`${label} retries once with one stable key and the original body and revision`, async () => {
    const fixture = transport((i) => i === 1 ? new Response(null, { status: 403 }) : Response.json(created))
    expect((await action()).id).toBe('board')
    expect(fixture.bootstraps()).toBe(2)
    const [first, second] = fixture.writes
    expect(fixture.writes).toHaveLength(2)
    const key = first!.headers.get('idempotency-key')
    expect(key).toMatch(/^[\da-f-]{36}$/)
    expect(second!.headers.get('idempotency-key')).toBe(key)
    expect(first!.headers.get('x-csrf-token')).toBe('1')
    expect(second!.headers.get('x-csrf-token')).toBe('2')
    expect(first!.url).toBe(second!.url)
    expect(new URL(first!.url).pathname).toBe(label === 'duplicate' ? '/api/spaces/v1/a%20b/duplicate' : '/api/spaces/v1')
    expect(first!.headers.get('if-match')).toBe(label === 'duplicate' ? '"7"' : null)
    expect(second!.headers.get('if-match')).toBe(first!.headers.get('if-match'))
    expect(await first!.json()).toEqual(await second!.json())
  })
}

for (const [tenantId, principalId] of [['other', 'alice'], ['tenant', 'bob']] as const) {
  test(`refreshed ${tenantId}/${principalId} cannot replay the old mutation`, async () => {
    const fixture = transport(() => new Response(null, { status: 403 }), { tenantId, principalId })
    await expect(duplicate()).rejects.toThrow(/no longer current|account changed/)
    expect(fixture.bootstraps()).toBe(2)
    expect(fixture.writes).toHaveLength(1)
  })
}

for (const status of [403, 412]) {
  test(`final refusal ${status} retains status and stops dispatch`, async () => {
    const fixture = transport(() => new Response(null, { status }))
    await expect(duplicate()).rejects.toMatchObject({ statusCode: status })
    expect(fixture.bootstraps()).toBe(status === 403 ? 2 : 1)
    expect(fixture.writes).toHaveLength(status === 403 ? 2 : 1)
  })
}

test('an acknowledged response from a departed document is not returned to callers', async () => {
  const sent = Promise.withResolvers<void>()
  const acknowledgment = Promise.withResolvers<Response>()
  const fixture = transport(() => {
    sent.resolve()
    return acknowledgment.promise
  })
  const pending = duplicate()
  await sent.promise
  window.dispatchEvent(new Event('pagehide'))
  acknowledgment.resolve(Response.json(created))
  await expect(pending).rejects.toThrow('no longer current')
  expect(fixture.writes).toHaveLength(1)
})

test('an injected transport and explicit CSRF dispatch once without bootstrap', async () => {
  const fixture = transport(() => { throw new Error('Unexpected default dispatch') })
  let dispatched = 0
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    dispatched++
    const headers = new Headers(init?.headers)
    expect(headers.get('x-csrf-token')).toBe('supplied')
    expect(headers.has('idempotency-key')).toBe(true)
    return new Response(null, { status: 403 })
  }) as typeof fetch
  await expect(createSavedCanvas({ title: 'Fixture', fetchImpl, csrfToken: 'supplied' }))
    .rejects.toMatchObject({ statusCode: 403 })
  expect(dispatched).toBe(1)
  expect(fixture.bootstraps()).toBe(0)
})

test('a successful response cannot feed a sidebar success handler after an account change', async () => {
  const sent = Promise.withResolvers<void>()
  const acknowledgment = Promise.withResolvers<Response>()
  transport(() => {
    sent.resolve()
    return acknowledgment.promise
  }, { tenantId: 'tenant', principalId: 'bob' })
  const pending = duplicate()
  await sent.promise
  await bootstrap(true)
  acknowledgment.resolve(Response.json(created))
  let selected: string | undefined
  await expect(pending.then((result) => { selected = result.id })).rejects.toThrow('no longer current')
  expect(selected).toBeUndefined()
})

for (const replacement of [
  { tenantId: 'tenant', principalId: 'bob' },
  { tenantId: 'other', principalId: 'alice' },
]) {
  for (const oldFirst of [true, false]) {
    test(`cold bootstrap superseded by ${replacement.tenantId}/${replacement.principalId}, old first ${oldFirst}`, async () => {
      const entered = Promise.withResolvers<void>()
      const initial = Promise.withResolvers<Response>()
      const next = Promise.withResolvers<Response>()
      const fixture = transport(() => Response.json(created))
      const fetcher = window.fetch
      let calls = 0
      window.fetch = globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(typeof input === 'string' ? new URL(input, window.location.href) : input, init)
        if (new URL(request.url).pathname !== '/api/chat/v1/bootstrap') return fetcher(input, init)
        if (++calls === 1) {
          entered.resolve()
          return initial.promise
        }
        return next.promise
      }, { preconnect: originalFetch.preconnect })

      const pending = duplicate()
      const refused = pending.catch((error: unknown) => error)
      await entered.promise
      const refreshed = bootstrap(true)
      const oldReply = Response.json({ tenantId: 'tenant', principalId: 'alice', csrfToken: 'old' })
      const newReply = Response.json({ ...replacement, csrfToken: 'new' })
      if (oldFirst) {
        initial.resolve(oldReply)
        expect(await refused).toBeInstanceOf(Error)
        startSessionPage(() => {})
        next.resolve(newReply)
        await refreshed
      } else {
        next.resolve(newReply)
        await refreshed
        initial.resolve(oldReply)
        expect(await refused).toBeInstanceOf(Error)
      }
      expect(fixture.writes).toHaveLength(0)
    })
  }
}

test('a forced refresh superseded during the 403 retry cannot dispatch', async () => {
  const initial = Promise.withResolvers<Response>()
  const entered = Promise.withResolvers<void>()
  const fixture = transport(() => new Response(null, { status: 403 }))
  const fetcher = window.fetch
  let calls = 0
  window.fetch = globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(typeof input === 'string' ? new URL(input, window.location.href) : input, init)
    if (new URL(request.url).pathname !== '/api/chat/v1/bootstrap') return fetcher(input, init)
    if (++calls === 2) {
      entered.resolve()
      return initial.promise
    }
    return Response.json({ tenantId: 'tenant', principalId: 'alice', csrfToken: String(calls) })
  }, { preconnect: originalFetch.preconnect })
  const pending = duplicate()
  const refused = pending.catch((error: unknown) => error)
  await entered.promise
  await bootstrap(true)
  initial.resolve(Response.json({ tenantId: 'tenant', principalId: 'alice', csrfToken: 'superseded' }))
  expect(await refused).toBeInstanceOf(Error)
  expect(fixture.writes).toHaveLength(1)
})

test('a pending same-owner refresh does not replay or discard an authorized success', async () => {
  const sent = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<Response>()
  const verification = Promise.withResolvers<Response>()
  const fixture = transport(() => {
    sent.resolve()
    return reply.promise
  })
  const fetcher = window.fetch
  const pending = duplicate()
  await sent.promise
  window.fetch = globalThis.fetch = Object.assign(() => verification.promise, { preconnect: originalFetch.preconnect })
  const refreshed = bootstrap(true)
  reply.resolve(Response.json(created))
  verification.resolve(Response.json({ tenantId: 'tenant', principalId: 'alice', csrfToken: 'replacement-proof' }))
  await refreshed
  window.fetch = globalThis.fetch = fetcher
  expect((await pending).id).toBe('board')
  expect(fixture.writes).toHaveLength(1)
})

test('return to the original account does not restore an earlier epoch', async () => {
  const sent = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<Response>()
  const fixture = transport(() => {
    sent.resolve()
    return reply.promise
  }, { tenantId: 'tenant', principalId: 'bob' })
  const pending = duplicate()
  await sent.promise
  await bootstrap(true)
  window.fetch = globalThis.fetch = Object.assign(async () =>
    Response.json({ tenantId: 'tenant', principalId: 'alice', csrfToken: 'new' }),
  { preconnect: originalFetch.preconnect })
  startSessionPage(() => {})
  await bootstrap(true)
  reply.resolve(Response.json(created))
  await expect(pending).rejects.toThrow('no longer current')
  expect(fixture.writes).toHaveLength(1)
})
