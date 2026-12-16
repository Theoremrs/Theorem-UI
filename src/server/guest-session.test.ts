import { describe, expect, test } from 'bun:test'
import {
  guestConfig,
  guestCookieName,
  guestCredentialOf,
  issueGuestClaimContinuation,
  readGuestSession,
  redeemGuestClaimOnSignIn,
  resolveGuestForProxy,
  startGuestSession,
  type GuestSessionDeps,
} from './guest-session'

const ORIGIN = 'https://join.example.test'
const CONTROL = 'https://control.internal'
const KEY = 'thk_guest-admit-key'
const credentialOf = (n: number) => `thg_${String(n).padStart(43, 'A')}`

const ENV = {
  THEOREM_GUESTS_ENABLED: '1',
  THEOREM_CONTROL_API_URL: CONTROL,
  THEOREM_GUEST_ADMIT_KEY: KEY,
}

type Call = { url: string; auth: string | null; body: Record<string, unknown> }

/** A control plane that starts workspaces and resolves the credentials it issued. */
function fakeControl(options: { status?: number; code?: string } = {}) {
  const calls: Call[] = []
  const live = new Set<string>()
  let started = 0
  const workspace = (n: number) => ({
    workspaceId: `00000000-0000-0000-0000-00000000000${n}`,
    tenantSlug: 'guests',
    projectSlug: `guest-${n}`,
    state: 'active',
    epoch: 1,
    expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
    budget: {
      limitMicros: 10_000_000,
      spentMicros: 0,
      heldMicros: 0,
      remainingMicros: 10_000_000,
    },
  })
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = JSON.parse(String(init?.body ?? '{}'))
    const auth = new Headers(init?.headers).get('authorization')
    calls.push({ url, auth, body })
    if (options.status) {
      return Response.json(
        { code: options.code ?? 'guest_x' },
        { status: options.status },
      )
    }
    if (url === `${CONTROL}/internal/guest/workspaces`) {
      started += 1
      const credential = credentialOf(started)
      live.add(credential)
      return Response.json(
        { ...workspace(started), credential },
        { status: 201 },
      )
    }
    if (url === `${CONTROL}/internal/guest/workspaces/resolve`) {
      const n = Number(String(body.credential).replace(/^thg_A*/, ''))
      if (!live.has(body.credential)) {
        return Response.json(
          { code: 'guest_credential_invalid' },
          { status: 401 },
        )
      }
      return Response.json(workspace(n))
    }
    return Response.json({ code: 'not_found' }, { status: 404 })
  }) as typeof globalThis.fetch
  return { calls, fetch: fakeFetch, live, startedCount: () => started }
}

function deps(
  control: ReturnType<typeof fakeControl>,
  overrides: Partial<GuestSessionDeps> = {},
): GuestSessionDeps {
  return {
    env: ENV,
    fetch: control.fetch,
    production: true,
    isSignedIn: async () => false,
    ...overrides,
  }
}

function request(
  method: 'GET' | 'POST',
  headers: Record<string, string> = {},
): Request {
  const base: Record<string, string> =
    method === 'POST'
      ? { origin: ORIGIN, 'content-type': 'application/json' }
      : {}
  return new Request(`${ORIGIN}/api/guest/v1/session`, {
    method,
    headers: { ...base, ...headers },
    body: method === 'POST' ? '{}' : undefined,
  })
}

const cookieHeader = (credential: string) => ({
  cookie: `other=1; ${guestCookieName(true)}=${credential}`,
})

describe('guest session configuration', () => {
  test('stays closed unless switched on with a control URL and key', () => {
    expect(guestConfig({})).toBeUndefined()
    expect(guestConfig({ ...ENV, THEOREM_GUESTS_ENABLED: '' })).toBeUndefined()
    expect(guestConfig({ ...ENV, THEOREM_CONTROL_API_URL: '' })).toBeUndefined()
    expect(
      guestConfig({ ...ENV, THEOREM_GUEST_ADMIT_KEY: ' ' }),
    ).toBeUndefined()
    expect(
      guestConfig({ ...ENV, THEOREM_CONTROL_API_URL: 'ftp://x' }),
    ).toBeUndefined()
    expect(
      guestConfig({ ...ENV, THEOREM_CONTROL_API_URL: 'not a url' }),
    ).toBeUndefined()
    expect(guestConfig(ENV)).toEqual({ base: CONTROL, key: KEY })
  })

  test('unconfigured answers 503 and writes no cookie, for reads and starts', async () => {
    const control = fakeControl()
    for (const call of [readGuestSession, startGuestSession]) {
      const response = await call(
        request(call === readGuestSession ? 'GET' : 'POST'),
        deps(control, { env: {} }),
      )
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ code: 'guest_unavailable' })
      expect(response.headers.get('set-cookie')).toBeNull()
    }
    expect(control.calls).toEqual([])
  })
})

describe('a passive visit', () => {
  test('allocates nothing and calls nothing when there is no cookie', async () => {
    const control = fakeControl()
    const response = await readGuestSession(request('GET'), deps(control))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ guest: null })
    expect(control.calls).toEqual([])
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  test('a malformed cookie is ignored without a call', async () => {
    const control = fakeControl()
    const response = await readGuestSession(
      request('GET', cookieHeader('thg_short')),
      deps(control),
    )
    expect(await response.json()).toEqual({ guest: null })
    expect(control.calls).toEqual([])
  })
})

describe('a deliberate start', () => {
  test('starts a workspace and keeps the credential in a host-only HttpOnly cookie', async () => {
    const control = fakeControl()
    const response = await startGuestSession(request('POST'), deps(control))
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.resumed).toBe(false)
    expect(body.guest.budget.limitMicros).toBe(10_000_000)
    // No credential, workspace, tenant or project id reaches the browser.
    const text = JSON.stringify(body)
    for (const secret of [
      credentialOf(1),
      'workspaceId',
      'tenantSlug',
      'projectSlug',
      'guests',
    ]) {
      expect(text).not.toContain(secret)
    }
    const setCookie = response.headers.get('set-cookie') ?? ''
    expect(
      setCookie.startsWith(`__Host-theorem_guest=${credentialOf(1)};`),
    ).toBe(true)
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('Path=/')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie.toLowerCase()).not.toContain('domain=')
    expect(control.calls).toHaveLength(1)
    expect(control.calls[0]?.auth).toBe(`Bearer ${KEY}`)
  })

  test('a reload with the cookie resumes the same workspace instead of starting another', async () => {
    const control = fakeControl()
    await startGuestSession(request('POST'), deps(control))
    const again = await startGuestSession(
      request('POST', cookieHeader(credentialOf(1))),
      deps(control),
    )
    expect(again.status).toBe(200)
    expect((await again.json()).resumed).toBe(true)
    expect(again.headers.get('set-cookie')).toBeNull()
    expect(control.startedCount()).toBe(1)

    const read = await readGuestSession(
      request('GET', cookieHeader(credentialOf(1))),
      deps(control),
    )
    expect((await read.json()).guest.state).toBe('active')
  })

  test('two browsers get two workspaces', async () => {
    const control = fakeControl()
    const first = await startGuestSession(request('POST'), deps(control))
    const second = await startGuestSession(request('POST'), deps(control))
    expect(first.headers.get('set-cookie')).not.toBe(
      second.headers.get('set-cookie'),
    )
    expect(control.startedCount()).toBe(2)
  })

  test('an ended session is reported, cleared, and a new start begins fresh', async () => {
    const control = fakeControl()
    const stale = cookieHeader(credentialOf(9))
    const read = await readGuestSession(request('GET', stale), deps(control))
    expect(await read.json()).toEqual({ guest: null, ended: true })
    expect(read.headers.get('set-cookie')).toContain('Max-Age=0')

    const started = await startGuestSession(
      request('POST', stale),
      deps(control),
    )
    expect(started.status).toBe(201)
    expect(control.startedCount()).toBe(1)
  })

  test('a cross-site or non-JSON start is refused before any call', async () => {
    const control = fakeControl()
    const crossSite = await startGuestSession(
      request('POST', { origin: 'https://evil.example' }),
      deps(control),
    )
    expect(crossSite.status).toBe(403)
    expect(await crossSite.json()).toEqual({ code: 'guest_cross_site' })

    const noOrigin = new Request(`${ORIGIN}/api/guest/v1/session`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      },
      body: '{}',
    })
    expect((await startGuestSession(noOrigin, deps(control))).status).toBe(403)

    const form = await startGuestSession(
      request('POST', { 'content-type': 'application/x-www-form-urlencoded' }),
      deps(control),
    )
    expect(form.status).toBe(415)
    expect(control.calls).toEqual([])
  })

  test('a signed-in person is not made a guest', async () => {
    const control = fakeControl()
    const response = await startGuestSession(
      request('POST'),
      deps(control, { isSignedIn: async () => true }),
    )
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ code: 'guest_signed_in' })
    expect(control.calls).toEqual([])
  })
})

describe('control-plane refusals', () => {
  test('a guest refusal passes through by code; anything else is an outage', async () => {
    const limited = await startGuestSession(
      request('POST'),
      deps(fakeControl({ status: 429, code: 'guest_workspace_rate_limited' })),
    )
    expect(limited.status).toBe(429)
    expect(await limited.json()).toEqual({
      code: 'guest_workspace_rate_limited',
    })

    for (const [status, code] of [
      [503, 'guest_policy_incomplete'],
      [401, 'machine API key required'],
      [500, 'boom'],
    ] as const) {
      const response = await startGuestSession(
        request('POST'),
        deps(fakeControl({ status, code })),
      )
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ code: 'guest_unavailable' })
      expect(response.headers.get('set-cookie')).toBeNull()
    }
  })

  test('an unreachable control plane is an outage with no cookie', async () => {
    const control = fakeControl()
    const response = await startGuestSession(
      request('POST'),
      deps(control, {
        fetch: (async () => {
          throw new TypeError('connection refused')
        }) as unknown as typeof fetch,
      }),
    )
    expect(response.status).toBe(503)
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})

describe('the cookie', () => {
  test('development uses a plain name without Secure', async () => {
    const control = fakeControl()
    const response = await startGuestSession(
      request('POST'),
      deps(control, { production: false }),
    )
    const setCookie = response.headers.get('set-cookie') ?? ''
    expect(setCookie.startsWith('theorem_guest=')).toBe(true)
    expect(setCookie).not.toContain('Secure')
  })

  test('only the exact cookie name is read', () => {
    const credential = credentialOf(3)
    const read = (cookie: string) =>
      guestCredentialOf(new Request(ORIGIN, { headers: { cookie } }), true)
    expect(read(`__Host-theorem_guest=${credential}`)).toBe(credential)
    expect(read(`x__Host-theorem_guest=${credential}`)).toBeUndefined()
    expect(read(`theorem_guest=${credential}`)).toBeUndefined()
  })
})

describe('proxy resolution and claim continuation', () => {
  const continuationOf = (n: number) => `thc_${String(n).padStart(43, 'B')}`
  const API = 'https://api.internal'
  const ENV_WITH_TOKEN = {
    ...ENV,
    THEOREM_GUEST_API_TOKEN: 'thg_api_token_123',
  }

  test('resolveGuestForProxy returns none without cookie and resolves active cookie', async () => {
    const control = fakeControl()
    await startGuestSession(request('POST'), deps(control))

    const none = await resolveGuestForProxy(request('GET'), {
      env: ENV_WITH_TOKEN,
      fetch: control.fetch,
      production: true,
    })
    expect(none).toBeUndefined()

    const resolved = await resolveGuestForProxy(
      request('GET', cookieHeader(credentialOf(1))),
      {
        env: ENV_WITH_TOKEN,
        fetch: control.fetch,
        production: true,
      },
    )
    expect(resolved?.ok).toBe(true)
    if (resolved?.ok) {
      expect(resolved.bearer).toBe('thg_api_token_123')
      expect(resolved.assertion.workspaceId).toBe(
        '00000000-0000-0000-0000-000000000001',
      )
      expect(resolved.assertion.projectSlug).toBe('guest-1')
      expect(resolved.assertion.epoch).toBe(1)
    }

    const revoked = await resolveGuestForProxy(
      request('GET', cookieHeader(credentialOf(9))),
      {
        env: ENV_WITH_TOKEN,
        fetch: control.fetch,
        production: true,
      },
    )
    expect(revoked?.ok).toBe(false)
    if (revoked && !revoked.ok) {
      expect(revoked.status).toBe(401)
      expect(revoked.clearCookie).toContain('Max-Age=0')
    }
  })

  test('issueGuestClaimContinuation and redeemGuestClaimOnSignIn complete transfer or abandon on error', async () => {
    const credential = credentialOf(1)
    const ticket = continuationOf(1)
    const calls: string[] = []
    let failTransfer = false
    let loseCompletion = 0

    const claimFetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url === `${CONTROL}/internal/guest/claims/continuations`) {
        return Response.json(
          { continuation: ticket, expiresAt: new Date().toISOString() },
          { status: 201 },
        )
      }
      if (url === `${API}/api/chat/v1/bootstrap`) {
        return Response.json({
          tenantId: 'claude-e2e',
          principalId: 'connector:claude-e2e',
          userId: 'identity:0123456789ab',
        })
      }
      if (url === `${CONTROL}/internal/guest/claims`) {
        return Response.json(
          {
            claimId: 'claim-uuid-1',
            workspaceId: '550e8400-e29b-41d4-a716-446655440000',
            source: {
              tenantSlug: 'guests',
              projectSlug: 'guest-550e8400e29b41d4a716446655440000',
            },
          },
          { status: 201 },
        )
      }
      if (url === `${API}/internal/guest/v1/transfer`) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          targetTenant: 'claude-e2e',
          targetPrincipal: 'connector:claude-e2e',
          targetUserId: 'identity:0123456789ab',
        })
        if (failTransfer) {
          return Response.json(
            { code: 'guest_claim_runs_in_flight' },
            { status: 409 },
          )
        }
        return Response.json({
          claimId: 'claim-uuid-1',
          workspaceId: '550e8400-e29b-41d4-a716-446655440000',
          targetProjectId: 'chatproj_claimed',
          primaryThreadId: 'chatthread_claimed',
          mapping: {
            chatthread_guest: 'chatthread_claimed',
          },
          receipt: { threadCount: 1 },
        })
      }
      if (url === `${CONTROL}/internal/guest/claims/claim-uuid-1/complete`) {
        if (loseCompletion-- > 0) throw new TypeError('lost acknowledgement')
        return Response.json({ state: 'completed' })
      }
      if (url === `${CONTROL}/internal/guest/claims/claim-uuid-1/abandon`) {
        return Response.json({ state: 'abandoned' })
      }
      return Response.json({ code: 'not_found' }, { status: 404 })
    }) as typeof globalThis.fetch

    const issued = await issueGuestClaimContinuation(
      request('GET', cookieHeader(credential)),
      { env: ENV_WITH_TOKEN, fetch: claimFetch, production: true },
    )
    expect(issued).toBe(ticket)

    // Failure during transfer calls /abandon so the guest workspace unfreezes.
    failTransfer = true
    const failed = await redeemGuestClaimOnSignIn({
      request: request('GET', cookieHeader(credential)),
      continuation: ticket,
      accessToken: 'user-access-token',
      theoremApiUrl: API,
      env: ENV_WITH_TOKEN,
      fetch: claimFetch,
      production: true,
    })
    expect(failed).toEqual({ ok: false, code: 'guest_claim_runs_in_flight' })
    expect(calls).toContain(
      `POST ${CONTROL}/internal/guest/claims/claim-uuid-1/abandon`,
    )

    // Successful transfer completes the claim and returns the bijection.
    calls.length = 0
    failTransfer = false
    const succeeded = await redeemGuestClaimOnSignIn({
      request: request('GET', cookieHeader(credential)),
      continuation: ticket,
      accessToken: 'user-access-token',
      theoremApiUrl: API,
      env: ENV_WITH_TOKEN,
      fetch: claimFetch,
      production: true,
    })
    expect(succeeded.ok).toBe(true)
    if (succeeded.ok) {
      expect(succeeded.claimed.targetProjectId).toBe('chatproj_claimed')
      expect(succeeded.claimed.primaryThreadId).toBe('chatthread_claimed')
      expect(succeeded.claimed.mapping).toEqual({
        chatthread_guest: 'chatthread_claimed',
      })
    }
    expect(calls).toEqual([
      `GET ${API}/api/chat/v1/bootstrap`,
      `POST ${CONTROL}/internal/guest/claims`,
      `POST ${API}/internal/guest/v1/transfer`,
      `POST ${CONTROL}/internal/guest/claims/claim-uuid-1/complete`,
    ])
    for (const failures of [1, 2]) {
      calls.length = 0
      loseCompletion = failures
      const retry = await redeemGuestClaimOnSignIn({
        request: request('GET', cookieHeader(credential)),
        continuation: ticket,
        accessToken: 'user-access-token',
        theoremApiUrl: API,
        env: ENV_WITH_TOKEN,
        fetch: claimFetch,
        production: true,
      })
      expect(retry.ok).toBe(failures === 1)
      expect(calls.filter((c) => c.endsWith('/complete'))).toHaveLength(2)
      expect(calls.some((c) => c.endsWith('/abandon'))).toBe(false)
    }
  })
})
