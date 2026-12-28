import { afterAll, beforeEach, expect, mock, test } from 'bun:test'
import { sealData, unsealData } from 'iron-session'

const ISSUER = 'https://issuer.test'
/** The MCP serving tier's authority, which Theorem's RFC 8414 path names. */
const WORKOS = 'https://authkit.test'
const PASSWORD = 'test-session-secret-of-32-characters!'
process.env.THEOREM_API_URL = ISSUER
process.env.THEOREM_OAUTH_CLIENT_ID = 'theorem-ui'
process.env.THEOREM_SESSION_SECRET = PASSWORD

const jar = new Map<string, string>()
mock.module('@tanstack/react-start/server', () => ({
  getCookie: (name: string) => jar.get(name),
  setCookie: (name: string, value: string) =>
    value ? jar.set(name, value) : jar.delete(name),
}))

const metadataOf = (issuer: string, prefix: string) => ({
  issuer,
  authorization_endpoint: `${issuer}${prefix}/authorize`,
  token_endpoint: `${issuer}${prefix}/token`,
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
})

/**
 * Discovery as the personal deployment answers it since its MCP serving tier
 * gained WorkOS: the RFC 8414 path names AuthKit, and Theorem's own issuer is
 * at its OpenID provider path. `oidcIssuer` lets a test make that document
 * name someone else.
 */
let oidcIssuer = ISSUER
let tokenResponse: () => Response
const tokenRequests: URLSearchParams[] = []
const realFetch = globalThis.fetch
afterAll(() => {
  globalThis.fetch = realFetch
})
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(input, init)
  const url = new URL(request.url)
  if (
    url.origin === ISSUER &&
    url.pathname === '/.well-known/oauth-authorization-server'
  )
    return Response.json(metadataOf(WORKOS, '/oauth2'))
  if (
    url.origin === ISSUER &&
    url.pathname === '/.well-known/openid-configuration'
  )
    return Response.json({
      ...metadataOf(ISSUER, '/oauth'),
      issuer: oidcIssuer,
    })
  if (
    url.origin === WORKOS &&
    url.pathname === '/.well-known/oauth-authorization-server'
  )
    return Response.json(metadataOf(WORKOS, '/oauth2'))
  tokenRequests.push(new URLSearchParams(await request.text()))
  return tokenResponse()
}) as typeof fetch

const { hasActivePersonSession, personBearer, signIn, signInCallback } =
  await import('./theorem-auth')
const { safeReturnTo } = await import('../lib/theorem/auth-navigation')

const GRANTED =
  'run:read run:write models:invoke graph:read graph:write agency:approve'

// A successful refresh is shared for a minute, so each test has its own token.
let session = 0
beforeEach(async () => {
  jar.clear()
  jar.set(
    'theorem_session',
    await sealData(
      {
        accessToken: 'old',
        refreshToken: `refresh-${++session}`,
        scope: GRANTED,
        expiresAt: 1,
      },
      { password: PASSWORD },
    ),
  )
})

test('a session from before a scope was added signs in again', async () => {
  jar.set(
    'theorem_session',
    await sealData(
      {
        accessToken: 'old',
        refreshToken: `refresh-${++session}`,
        scope: 'run:read run:write models:invoke',
        expiresAt: 1,
      },
      { password: PASSWORD },
    ),
  )
  expect(await personBearer()).toBeUndefined()
  expect(jar.get('theorem_session')).toBeUndefined()
})

test('an unreachable Theorem keeps the session, and the next request refreshes it', async () => {
  tokenResponse = () => new Response('Bad Gateway', { status: 502 })
  expect(await personBearer()).toBe('old')
  expect(jar.has('theorem_session')).toBe(true)

  tokenResponse = () =>
    Response.json({
      access_token: 'new',
      token_type: 'bearer',
      expires_in: 3600,
    })
  expect(await personBearer()).toBe('new')
})

test('a refused refresh token signs out and leaves the cookie alone', async () => {
  const cookie = jar.get('theorem_session')
  tokenResponse = () =>
    Response.json({ error: 'invalid_grant' }, { status: 400 })
  expect(await personBearer()).toBeUndefined()
  expect(jar.get('theorem_session')).toBe(cookie)
})

test('asset sign-in checks the sealed session without refreshing or changing it', async () => {
  tokenResponse = () => {
    throw new Error('The asset route must not refresh an OAuth token')
  }
  const read = (name: string) => jar.get(name)
  const expired = jar.get('theorem_session')
  expect(await hasActivePersonSession(read)).toBe(false)
  expect(jar.get('theorem_session')).toBe(expired)
  for (const [scope, allowed] of [
    [GRANTED, true],
    ['run:read', false],
  ] as const) {
    const cookie = await sealData(
      {
        accessToken: 'test-bearer',
        scope,
        expiresAt: Math.floor(Date.now() / 1000) + 120,
      },
      { password: PASSWORD },
    )
    jar.set('theorem_session', cookie)
    expect(await hasActivePersonSession(read)).toBe(allowed)
    expect(jar.get('theorem_session')).toBe(cookie)
  }
  jar.set('theorem_session', 'not-a-valid-seal')
  expect(await hasActivePersonSession(read)).toBe(false)
})

test('sign-in returns only to paths on this origin', () => {
  for (const [value, kept] of [
    ['/c/thread?x=1#end', '/c/thread?x=1#end'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['/\t/evil.example', '/'],
    ['https://evil.example', '/'],
    [null, '/'],
  ] as const)
    expect(safeReturnTo(value)).toBe(kept)
})

// ── Signing in against Theorem's own issuer ─────────────────────────────────

const CALLBACK = 'https://theorem.rs/auth/callback'
// A finished sign-in moves to a session cookie of its own.
const sessionCookie = () => {
  const id = jar.get('theorem_session.current')
  return id ? `theorem_session.${id}` : 'theorem_session'
}
const sealed = () =>
  unsealData<{
    accessToken?: string
    pending?: { state: string; verifier: string; startedAt?: number }
  }>(jar.get(sessionCookie()) ?? '', { password: PASSWORD })

async function startSignIn() {
  jar.clear()
  const response = await signIn(
    new Request('https://theorem.rs/auth/sign-in?returnTo=%2Fc%2Fthread'),
  )
  expect(response.status).toBe(302)
  return new URL(response.headers.get('location')!)
}

const callback = (query: Record<string, string>) =>
  signInCallback(new Request(`${CALLBACK}?${new URLSearchParams(query)}`))

test('sign-in goes to the issuer that made the session, not the MCP tier’s authority', async () => {
  const authorize = await startSignIn()
  expect(authorize.origin + authorize.pathname).toBe(
    `${ISSUER}/oauth/authorize`,
  )
  const asked = authorize.searchParams
  expect(asked.get('client_id')).toBe('theorem-ui')
  expect(asked.get('redirect_uri')).toBe(CALLBACK)
  expect(asked.get('scope')).toBe(GRANTED)
  expect(asked.get('resource')).toBe(`${ISSUER}/mcp`)
  expect(asked.get('code_challenge_method')).toBe('S256')
  const { pending } = await sealed()
  expect(asked.get('state')).toBe(pending!.state)
  const challenge = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(pending!.verifier),
    ),
  )
  expect(asked.get('code_challenge')).toBe(
    Buffer.from(challenge).toString('base64url'),
  )
})

test('the callback trades the code once, with the verifier, and a replay is refused', async () => {
  const authorize = await startSignIn()
  const { pending } = await sealed()
  tokenRequests.length = 0
  tokenResponse = () =>
    Response.json({
      access_token: 'person-token',
      token_type: 'bearer',
      refresh_token: 'person-refresh',
      expires_in: 3600,
      scope: GRANTED,
    })
  const query = {
    code: 'one-time-code',
    state: authorize.searchParams.get('state')!,
    iss: ISSUER,
  }
  const done = await callback(query)
  expect(done.headers.get('location')).toBe('/c/thread')
  expect((await sealed()).accessToken).toBe('person-token')
  expect(tokenRequests).toHaveLength(1)
  expect(tokenRequests[0]!.get('code_verifier')).toBe(pending!.verifier)
  expect(tokenRequests[0]!.get('redirect_uri')).toBe(CALLBACK)
  expect(tokenRequests[0]!.get('resource')).toBe(`${ISSUER}/mcp`)

  const replay = await callback(query)
  expect(replay.headers.get('location')).toBe(
    '/login?signin_error=expired&returnTo=%2F',
  )
  expect(tokenRequests).toHaveLength(1)
})

test('a callback with another state, or from another issuer, trades nothing', async () => {
  const authorize = await startSignIn()
  tokenRequests.length = 0
  const wrongState = await callback({
    code: 'c',
    state: 'not-the-state',
    iss: ISSUER,
  })
  expect(wrongState.headers.get('location')).toStartWith(
    '/login?signin_error=state_mismatch',
  )

  await startSignIn()
  const { pending } = await sealed()
  const wrongIssuer = await callback({
    code: 'c',
    state: pending!.state,
    iss: WORKOS,
  })
  expect(wrongIssuer.headers.get('location')).toStartWith(
    '/login?signin_error=failed',
  )
  expect(tokenRequests).toHaveLength(0)
  expect(authorize.searchParams.get('state')).not.toBe(pending!.state)
})

test('a sign-in left more than ten minutes is expired', async () => {
  await startSignIn()
  const { pending } = await sealed()
  jar.set(
    'theorem_session',
    await sealData(
      {
        pending: {
          ...pending!,
          returnTo: '/',
          startedAt: Date.now() - 11 * 60 * 1000,
        },
      },
      { password: PASSWORD },
    ),
  )
  tokenRequests.length = 0
  const expired = await callback({
    code: 'c',
    state: pending!.state,
    iss: ISSUER,
  })
  expect(expired.headers.get('location')).toStartWith(
    '/login?signin_error=expired',
  )
  expect(tokenRequests).toHaveLength(0)
})

test('a discovery document naming another issuer stops sign-in, and the log names no secret', async () => {
  const issuer = 'https://mismatch.test'
  process.env.THEOREM_API_URL = issuer
  const lines: string[] = []
  const warn = console.warn
  console.warn = (line: string) => lines.push(line)
  const realFetchForTest = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname === '/.well-known/openid-configuration')
      return Response.json(metadataOf(WORKOS, '/oauth2'))
    return realFetchForTest(input)
  }) as typeof fetch
  try {
    jar.clear()
    const response = await signIn(
      new Request('https://theorem.rs/auth/sign-in?returnTo=%2F', {
        headers: { 'cf-ray': 'ray-123' },
      }),
    )
    expect(response.headers.get('location')).toBe(
      '/login?signin_error=unavailable&returnTo=%2F',
    )
  } finally {
    console.warn = warn
    globalThis.fetch = realFetchForTest
    process.env.THEOREM_API_URL = ISSUER
  }
  const logged = lines.map(
    (line) => JSON.parse(line) as Record<string, unknown>,
  )
  expect(logged).toContainEqual(
    expect.objectContaining({
      event: 'theorem_auth_failed',
      stage: 'discovery',
      code: 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED',
      issuer,
      publishedIssuer: WORKOS,
    }),
  )
  expect(logged).toContainEqual(
    expect.objectContaining({ stage: 'sign_in', ray: 'ray-123' }),
  )
  for (const line of lines)
    expect(line).not.toMatch(
      /verifier|code_challenge|state=|theorem_session|secret/i,
    )
})

test('another issuer, such as AuthKit, is read from its RFC 8414 document when configured', async () => {
  process.env.THEOREM_OAUTH_ISSUER = WORKOS
  try {
    const authorize = await startSignIn()
    expect(authorize.origin + authorize.pathname).toBe(
      `${WORKOS}/oauth2/authorize`,
    )
    expect(authorize.searchParams.get('resource')).toBe(`${WORKOS}/mcp`)
  } finally {
    delete process.env.THEOREM_OAUTH_ISSUER
  }
})

test('the deployment can name the discovery document, and a wrong name is a configuration error', async () => {
  process.env.THEOREM_OAUTH_DISCOVERY = 'oauth2'
  try {
    // Theorem's RFC 8414 path names AuthKit, so pinning it here fails closed.
    jar.clear()
    const response = await signIn(
      new Request('https://theorem.rs/auth/sign-in'),
    )
    expect(response.headers.get('location')).toStartWith(
      '/login?signin_error=unavailable',
    )
    process.env.THEOREM_OAUTH_DISCOVERY = 'webfinger'
    const misnamed = await signIn(
      new Request('https://theorem.rs/auth/sign-in'),
    )
    expect(misnamed.headers.get('location')).toStartWith(
      '/login?signin_error=configuration',
    )
  } finally {
    delete process.env.THEOREM_OAUTH_DISCOVERY
  }
})
