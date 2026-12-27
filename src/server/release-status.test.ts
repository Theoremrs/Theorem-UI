// The real reader and sealed session cookie; Theorem and the release service are named stand-ins.
import { afterAll, beforeEach, expect, test } from 'bun:test'
import { sealData } from 'iron-session'
import { H3 } from 'nitro/h3'
import releaseStatus from './release-status'

const settings = {
  THEOREM_API_URL: 'https://theorem.test',
  THEOREM_OAUTH_CLIENT_ID: 'theorem-ui',
  THEOREM_SESSION_SECRET: 'test-only-release-session-secret-32-characters',
  THEOREM_RELEASE_STATUS_URL: 'https://releases.test',
  THEOREM_RELEASE_STATUS_TENANTS: 'someone, operator',
  THEOREM_RELEASE_STATUS_TOKEN: 'service-token',
}
const saved = Object.keys(settings).map(
  (name) => [name, process.env[name]] as const,
)
const realFetch = globalThis.fetch
afterAll(() => {
  globalThis.fetch = realFetch
  for (const [name, value] of saved)
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
})

let calls: Array<{ url: string; bearer: string | null }>
let redirects: Array<RequestInit['redirect']>
let signals: Array<AbortSignal | null | undefined>
let theorem: () => Response
let tenant: string
let service: () => Response
beforeEach(() => {
  Object.assign(process.env, settings)
  calls = []
  redirects = []
  signals = []
  tenant = 'operator'
  theorem = () => Response.json({ tenantId: tenant })
  service = () => Response.json({ schema: 'theorem.release-status/1' })
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    calls.push({ url, bearer: new Headers(init?.headers).get('authorization') })
    redirects.push(init?.redirect)
    signals.push(init?.signal)
    return url === 'https://theorem.test/api/chat/v1/bootstrap'
      ? theorem()
      : service()
  }) as typeof fetch
})

const app = new H3().all('/api/releases/v1/status', releaseStatus)
const sealed = () =>
  sealData(
    {
      accessToken: 'person-token',
      scope:
        'run:read run:write models:invoke graph:read graph:write agency:approve',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
    { password: settings.THEOREM_SESSION_SECRET },
  )
async function read(signedIn = true) {
  const session = await sealed()
  const answer = await app.fetch(
    new Request('https://ui.test/api/releases/v1/status', {
      headers: signedIn ? { cookie: `theorem_session=${session}` } : {},
    }),
  )
  const body = await answer.text()
  return {
    status: answer.status,
    cache: answer.headers.get('cache-control'),
    body: body.replace(/"correlationId":"[^"]+",/, ''),
  }
}

test('a listed tenant reads the service, which gets its own token and never the person’s', async () => {
  expect(await read()).toEqual({
    status: 200,
    cache: 'no-store',
    body: '{"schema":"theorem.release-status/1"}',
  })
  expect(calls).toEqual([
    {
      url: 'https://theorem.test/api/chat/v1/bootstrap',
      bearer: 'Bearer person-token',
    },
    { url: 'https://releases.test/v1/status', bearer: 'Bearer service-token' },
  ])
  // A redirect would carry a token to another address.
  expect(redirects).toEqual(['manual', 'manual'])
})

test('only Theorem saying no is a no: its failure is a 503 that names no release service', async () => {
  const seen: Record<number, number> = {}
  for (const code of [401, 403, 404, 429, 500, 503, 302]) {
    theorem = () => new Response('private detail', { status: code })
    const answer = await read()
    expect(answer.body).not.toContain('private')
    if (answer.status === 503) expect(answer.body).not.toContain('release')
    seen[code] = answer.status
  }
  expect(seen).toEqual({
    401: 401,
    403: 404,
    404: 404,
    429: 503,
    500: 503,
    503: 503,
    302: 503,
  })
  theorem = () => Response.json({ tenantId: null })
  expect((await read()).status).toBe(404)
  expect(calls.some(({ url }) => url.startsWith('https://releases'))).toBe(
    false,
  )
})

test('without sign-in nobody can be told apart, so nobody reads it', async () => {
  delete process.env.THEOREM_OAUTH_CLIENT_ID
  process.env.THEOREM_API_TOKEN = 'deployment-token'
  try {
    expect((await read()).status).toBe(404)
  } finally {
    delete process.env.THEOREM_API_TOKEN
  }
  expect(calls).toEqual([])
})

test('another tenant gets the answer of a deployment without the service', async () => {
  tenant = 'visitor'
  const refused = await read()
  expect(calls.map(({ url }) => url)).toEqual([
    'https://theorem.test/api/chat/v1/bootstrap',
  ])
  delete process.env.THEOREM_RELEASE_STATUS_URL
  expect(await read()).toEqual(refused)
  expect(refused.status).toBe(404)
})

test('with nobody listed, nobody reads it', async () => {
  process.env.THEOREM_RELEASE_STATUS_TENANTS = ' ,'
  expect((await read()).status).toBe(404)
  expect(calls).toEqual([])
})

test('signed out, nothing is asked of either service', async () => {
  expect((await read(false)).status).toBe(401)
  expect(calls).toEqual([])
})

test('a refusal or a dead service is a 502 that repeats none of its answer', async () => {
  service = () => new Response('private detail', { status: 401 })
  const refused = await read()
  service = () => {
    throw new TypeError('private address')
  }
  const dead = await read()
  expect([refused.status, dead.status]).toEqual([502, 502])
  expect(refused.body + dead.body).not.toContain('private')
})

test('a wait ends when the person leaves or after 15 seconds, not when Bun loses patience', async () => {
  const realTimeout = AbortSignal.timeout
  const patience: Array<number> = []
  const late = new AbortController()
  AbortSignal.timeout = (ms) => {
    patience.push(ms)
    return late.signal
  }
  try {
    const session = await sealed()
    const silence: Array<number> = []
    const left = new AbortController()
    const ask = async (signal?: AbortSignal) => {
      const request = new Request('https://ui.test/api/releases/v1/status', {
        headers: { cookie: `theorem_session=${session}` },
        signal,
      })
      const bun = {
        server: {
          timeout: (_: Request, seconds: number) => silence.push(seconds),
        },
      }
      // Only the part of srvx's request that names its Bun server.
      Object.assign(request, { runtime: { bun } })
      await app.fetch(request)
    }
    await ask(left.signal)
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false])
    left.abort()
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
    signals = []
    await ask()
    late.abort()
    expect(signals.map((signal) => signal?.aborted)).toEqual([true, true])
    expect(patience).toEqual([15_000, 15_000])
    expect(silence).toEqual([0, 0])
  } finally {
    AbortSignal.timeout = realTimeout
  }
})
