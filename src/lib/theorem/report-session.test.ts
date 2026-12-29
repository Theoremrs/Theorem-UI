import { afterAll, beforeAll, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { installFakeTheorem } from '@/stories/fake-theorem'
import {
  bootstrap,
  captureReportOwner,
  mutate,
  subscribeSessionOwner,
} from './client'
import { recordThreadExperiments } from './xanadu'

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
