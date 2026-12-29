import { afterAll, beforeAll, expect, test } from 'bun:test'
import { waitFor } from '../../../test/blocks/render'
import { TheoremError } from '@theoremharness/sdk'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  bootstrap,
  cachedCsrfToken,
  captureReportOwner,
  mutate,
  mutateReport,
  startSessionPage,
  subscribeSessionOwner,
} from './client'
import { recordEnvironmentObservation, recordThreadExperiments } from './xanadu'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const previous = window.location.href
beforeAll(() => page.setURL('https://theorem.test/'))
afterAll(() => page.setURL(previous))

const session = {
  tenantId: 'tenant',
  principalId: 'person',
  csrfToken: 'first',
}

test('ordinary mutations retry synchronous refusals once with the same key', async () => {
  let requests = 0
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      ...session,
      csrfToken: String(++requests),
    }),
  })
  try {
    const keys: string[] = []
    const token = await mutate((headers) => {
      keys.push(headers['Idempotency-Key'])
      if (keys.length === 1)
        throw new TheoremError({ statusCode: 403, body: {} })
      return Promise.resolve(headers['X-CSRF-Token'])
    })
    expect(token).toBe('2')
    expect(keys).toEqual([expect.any(String), keys[0]])
  } finally {
    restore()
  }
})

test('reports follow the newest proof even when the superseded request fails', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  const tokens: Array<string | null> = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': async () => {
      if (++requests === 2) {
        await gate
        return new Response(null, { status: 503 })
      }
      return { ...session, csrfToken: String(requests) }
    },
    'POST /api/xanadu/v1/threads/:id/experiments': (_, req) => {
      tokens.push(req.headers.get('X-CSRF-Token'))
      return { records: [] }
    },
  })
  try {
    await bootstrap()
    const older = bootstrap(true).catch(() => undefined)
    const report = recordThreadExperiments('t', {}, captureReportOwner())
    await bootstrap(true)
    await bootstrap(true)
    release()
    await older
    await report
    expect(tokens).toEqual(['4'])
  } finally {
    release()
    restore()
  }
})

test.each([401, 403, 503])(
  'session failure %i still notifies ordinary subscribers',
  async (status) => {
    let failed = false
    const restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () =>
        failed ? new Response(null, { status }) : session,
    })
    const owners: Array<string | undefined> = []
    const unsubscribe = subscribeSessionOwner((owner) =>
      owners.push(owner?.principalId),
    )
    try {
      await bootstrap()
      const guard = captureReportOwner()
      failed = true
      await bootstrap(true).catch(() => undefined)
      expect(owners).toHaveLength(2)
      expect(owners).toEqual(['person', undefined])
      expect(guard?.isCurrent()).toBe(status === 503)
    } finally {
      unsubscribe()
      restore()
    }
  },
)

test.each([0, 408, 409, 422, 425, 429, 503, 400, 404])(
  'explicit retries after status %i distinguish uncertain outcomes from refusals',
  async (status) => {
    const keys: Array<string | null> = []
    const restore = installFakeTheorem({
      'GET /api/chat/v1/bootstrap': () => session,
      'POST /api/xanadu/v1/threads/:id/observations': (_, req) => {
        keys.push(req.headers.get('Idempotency-Key'))
        if (keys.length === 1 || keys.length === 4) {
          if (!status) throw new TypeError('Response lost')
          return new Response(null, { status })
        }
        return { record: {} }
      },
    })
    try {
      await bootstrap()
      const guard = captureReportOwner()!
      const send = (summary = 'Finding') => recordEnvironmentObservation('t', {
        source: { resource: { kind: 'graph-object', objectId: 'a', objectType: 'theorem.app' } },
        kind: 'finding_preserved', summary, delivery: 'context_only',
      }, guard, 'explicit')
      await expect(send()).rejects.toThrow()
      await send()
      expect(keys[0]).toBeTruthy()
      expect(keys[1] === keys[0]).toBe(status !== 400 && status !== 404)
      await send()
      expect(keys[2]).not.toBe(keys[1])
      await expect(send()).rejects.toThrow()
      await send('Changed')
      await send()
      expect(new Set(keys.slice(3)).size).toBe(3)
      await bootstrap(true)
      expect(guard.isCurrent()).toBe(true)
    } finally {
      restore()
    }
  },
)

test('a stream of newer session checks eventually asks for an explicit retry', async () => {
  let count = 0
  let churn = false
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': async () => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      if (churn && ++count < 40) void bootstrap(true)
      return session
    },
  })
  try {
    await bootstrap()
    const author = captureReportOwner()!
    churn = true
    void bootstrap(true)
    let dispatched = 0
    const send = () => mutateReport(async () => ++dispatched, author)
    await expect(send()).rejects.toThrow(/try again/i)
    expect(dispatched).toBe(0)
    expect(count).toBeLessThan(40)
    churn = false
    expect(await send()).toBe(1)
  } finally {
    churn = false
    restore()
  }
})

test.each([
  ['same', 0, true],
  ['rotate', 0, false],
  ['other', 1, false],
  ['no key', 0, true],
  ['other malformed', 1, false],
  ['other no key', 1, false],
  ['different key', 1, false],
  ['tenant', 1, false],
  ['failure', 0, true],
  ['failure then other', 1, false],
  ['401', 0, false],
  ['401 then other', 1, false],
  ['restore', 0, true],
  ['restore other', 1, false],
] as const)('page ownership after %s', async (scenario, expected, current) => {
  const events: string[] = []
  startSessionPage(() => { events.push('reload') })
  const original = { ...session, personKey: scenario === 'other malformed' ? 'invalid' : 'sha256:' + 'a'.repeat(64) }
  let requests = 0
  let next: typeof session & { personKey?: string } = original
  let status = 200
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => {
      requests++
      return status === 200 ? next : new Response(null, { status })
    },
  })
  const unsubscribe = subscribeSessionOwner((owner) => {
    if (owner) events.push('verified')
  })
  try {
    await bootstrap()
    expect(events).toEqual(['verified'])
    const guard = captureReportOwner()!
    if (scenario.startsWith('failure') || scenario.startsWith('401')) {
      status = scenario.startsWith('401') ? 401 : 503
      await expect(bootstrap(true)).rejects.toThrow()
      expect(events).toEqual(['verified'])
      status = 200
    }
    if (scenario.startsWith('restore')) window.dispatchEvent(new Event('pagehide'))
    if (scenario.includes('other')) next = { ...original, principalId: 'other', personKey: 'sha256:' + 'b'.repeat(64) }
    if (scenario === 'other malformed') next.personKey = 'invalid'
    if (scenario.endsWith('no key')) next = { ...session, principalId: next.principalId }
    if (scenario === 'different key') next = { ...original, personKey: 'sha256:' + 'b'.repeat(64) }
    if (scenario === 'tenant') next = { ...original, tenantId: 'other' }
    if (scenario === 'rotate') next = { ...original, principalId: 'rotated' }
    if (scenario.startsWith('restore')) {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
      await waitFor(() => events.length > 1)
    } else if (expected) await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    else await bootstrap(true)
    expect(events).toEqual(expected ? ['verified', 'reload'] : ['verified', 'verified'])
    expect(guard.isCurrent()).toBe(current)
    let sent = 0
    await mutateReport(async () => ++sent, guard).catch(() => undefined)
    expect(sent).toBe(current ? 1 : 0)
    if (expected) {
      const before = requests
      expect(cachedCsrfToken()).toBeUndefined()
      await expect(bootstrap(true)).rejects.toThrow('Reload this page')
      await expect(mutate(async () => ++sent)).rejects.toThrow('Reload this page')
      expect(sent).toBe(0)
      expect(requests).toBe(before)
    } else {
      await bootstrap(true)
      expect(await mutate(async () => 'sent')).toBe('sent')
    }
    expect(events.filter((event) => event === 'reload')).toHaveLength(expected)
    if (expected) {
      expect(captureReportOwner()).toBeUndefined()
      startSessionPage(() => { throw new Error('Reload loop') })
      await bootstrap(true)
    }
    expect(captureReportOwner()?.owner.principalId).toBe(next.principalId)
  } finally {
    unsubscribe()
    restore()
  }
})
