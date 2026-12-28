import { AsyncLocalStorage } from 'node:async_hooks'
import { afterAll, beforeEach, expect, mock, test } from 'bun:test'
import { getIronSession, sealData, unsealData } from 'iron-session'
import { safeReturnTo } from '../src/lib/theorem/auth-navigation.ts'

const cookies = new Map()
let cookieOptions
/** What the browser does with a Set-Cookie. */
const store = (name, value, options) => {
  if (options?.maxAge === 0) cookies.delete(name)
  else cookies.set(name, value)
  cookieOptions = options
}
// A request answered later (see `later`) carries the cookies of when it was
// sent, and the browser stores its answer's cookies only when that arrives.
const inFlight = new AsyncLocalStorage()
mock.module('@tanstack/react-start/server', () => ({
  getCookie: (name) => (inFlight.getStore()?.sent ?? cookies).get(name),
  setCookie: (...write) => {
    const request = inFlight.getStore()
    if (request) request.received.push(write)
    else store(...write)
  },
}))
const password = 'local-test-session-secret-with-at-least-32-characters'
const priorEnv = { ...process.env }
let exchanges = 0
let lastGrant
let lastDeviceRequest
// The scope the fake issuer's token names; none means "what was asked".
let grantedScope
// A refresh is shared by refresh token for a minute, so no two are alike.
let issued = 0
// Set to have the fake issuer's token carry no refresh token.
let withoutRefreshToken
// Makes the fake issuer's access tokens longer.
let padding
// Who the fake issuer's next token is for.
let person
// Set by `later`: the issuer's next token answer waits for it.
let held
// The device code the fake issuer hands out next.
let deviceCode
// What the fake issuer answers a device code poll with.
let deviceAnswer = 'authorization_pending'
const tokenAnswer = () => {
  if (
    lastGrant.get('grant_type') ===
      'urn:ietf:params:oauth:grant-type:device_code' &&
    deviceAnswer !== 'approved'
  )
    return deviceAnswer === 'down'
      ? new Response('upstream unavailable', { status: 503 })
      : Response.json({ error: deviceAnswer }, { status: 400 })
  if (lastGrant.get('code') === 'expired-code')
    return Response.json({ error: 'invalid_grant' }, { status: 400 })
  return Response.json({
    access_token: `${person}-access${padding}`,
    refresh_token: withoutRefreshToken
      ? undefined
      : `${person}-refresh-${++issued}`,
    token_type: 'Bearer',
    expires_in: 3600,
    scope: grantedScope,
  })
}
// Theorem's own issuer, answering where production does: its OpenID provider
// document (src/server/theorem-auth.ts reads Theorem's issuer there).
const issuer = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/.well-known/openid-configuration')
      return Response.json({
        issuer: issuer.url.origin,
        authorization_endpoint: issuer.url.origin + '/authorize',
        token_endpoint: issuer.url.origin + '/token',
        device_authorization_endpoint: issuer.url.origin + '/device/code',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        theorem_identity_providers: [
          { id: 'github', name: 'GitHub' },
          { id: 'oidc', name: 'email' },
          { id: 42 },
        ],
      })
    if (url.pathname === '/device/code') {
      lastDeviceRequest = new URLSearchParams(await request.text())
      return Response.json({
        device_code: deviceCode,
        user_code: 'BCDF-GHJK',
        verification_uri: issuer.url.origin + '/device',
        verification_uri_complete:
          issuer.url.origin + '/device?user_code=BCDF-GHJK',
        expires_in: 600,
        interval: 5,
      })
    }
    if (url.pathname === '/token') {
      exchanges++
      lastGrant = new URLSearchParams(await request.text())
      const answer = tokenAnswer()
      const wait = held
      held = undefined
      await wait?.()
      return answer
    }
    return new Response(null, { status: 404 })
  },
})
// An issuer that is not Theorem's own: it names no ways in, and the resource
// its tokens are for is somewhere else.
const elsewhere = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return Response.json({
        issuer: elsewhere.url.origin,
        authorization_endpoint: elsewhere.url.origin + '/oauth2/authorize',
        token_endpoint: elsewhere.url.origin + '/oauth2/token',
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
      })
    if (url.pathname === '/oauth2/token') {
      lastGrant = new URLSearchParams(await request.text())
      return Response.json({
        access_token: 'elsewhere-access',
        refresh_token: 'elsewhere-refresh',
        token_type: 'Bearer',
        expires_in: 3600,
      })
    }
    return new Response(null, { status: 404 })
  },
})
const {
  signIn,
  signInCallback,
  personBearer,
  signInOptions,
  startCodeSignIn,
  pollCodeSignIn,
  signOut,
} = await import('../src/server/theorem-auth.ts')
beforeEach(() => {
  cookies.clear()
  exchanges = 0
  lastGrant = undefined
  lastDeviceRequest = undefined
  grantedScope = undefined
  withoutRefreshToken = false
  person = 'test'
  padding = ''
  deviceCode = 'device-secret'
  held = undefined
  deviceAnswer = 'authorization_pending'
  process.env.THEOREM_API_URL = issuer.url.origin
  process.env.THEOREM_OAUTH_ISSUER = issuer.url.origin
  process.env.THEOREM_OAUTH_CLIENT_ID = 'test-client'
  process.env.THEOREM_SESSION_SECRET = password
  delete process.env.THEOREM_OAUTH_CLIENT_SECRET
  delete process.env.THEOREM_OAUTH_SCOPE
  delete process.env.THEOREM_OAUTH_RESOURCE
})
afterAll(() => {
  issuer.stop(true)
  elsewhere.stop(true)
  process.env = priorEnv
  mock.restore()
})
const request = (path) => new Request('https://theorem.rs' + path)
const begin = async (returnTo = '/c/thread?signin_error=failed&view=chat') => {
  const response = await signIn(
    request('/auth/sign-in?' + new URLSearchParams({ returnTo })),
  )
  return { response, authorization: new URL(response.headers.get('location')) }
}
const callback = (authorization, extras = { code: 'valid-code' }) =>
  request(
    '/auth/callback?' +
      new URLSearchParams({
        state: authorization.searchParams.get('state'),
        ...extras,
      }),
  )
const failure = (response) =>
  new URL(response.headers.get('location'), 'https://theorem.rs')

const sessionCookie = () => {
  const id = cookies.get('theorem_session.current')
  return id ? `theorem_session.${id}` : 'theorem_session'
}
const stored = () => unsealData(cookies.get(sessionCookie()), { password })
/** The poll that sees the approval, then the one that finishes it. */
const finishCodeSignIn = async () => {
  expect(await pollCodeSignIn()).toEqual({ status: 'pending', interval: 1 })
  return pollCodeSignIn()
}

test('return paths reject external, backslash, and auth-loop destinations', () => {
  for (const value of [
    'https://outside.test',
    '//outside.test',
    '/\\outside.test',
    '/auth/sign-in',
    '/login?returnTo=/auth/callback',
    '/\\%',
  ])
    expect(safeReturnTo(value)).toBe('/')
  expect(safeReturnTo('/c/thread?signin_error=failed&view=chat')).toBe(
    '/c/thread?view=chat',
  )
})
test('unconfigured sign-in renders a recoverable login error', async () => {
  delete process.env.THEOREM_SESSION_SECRET
  expect(
    failure(await signIn(request('/auth/sign-in'))).searchParams.get(
      'signin_error',
    ),
  ).toBe('configuration')
})

test('HTTP sign-in upgrades before setting cookies and sends an HTTPS callback', async () => {
  const response = await signIn(
    new Request('http://theorem.rs/auth/sign-in?returnTo=%2Fc%2Fthread'),
  )
  expect(response.headers.get('location')).toBe(
    'https://theorem.rs/auth/sign-in?returnTo=%2Fc%2Fthread',
  )
  expect(cookies.size).toBe(0)
  const secureResponse = await signIn(
    new Request(response.headers.get('location')),
  )
  expect(
    new URL(secureResponse.headers.get('location')).searchParams.get(
      'redirect_uri',
    ),
  ).toBe('https://theorem.rs/auth/callback')
})

test('HTTP callback upgrades without consuming the pending session or code', async () => {
  const { authorization } = await begin()
  const cookie = cookies.get('theorem_session')
  const insecure = new URL(callback(authorization).url)
  insecure.protocol = 'http:'
  const response = await signInCallback(new Request(insecure))
  expect(response.headers.get('location')).toBe(callback(authorization).url)
  expect(cookies.get('theorem_session')).toBe(cookie)
  expect(exchanges).toBe(0)
  expect(
    (
      await signInCallback(new Request(response.headers.get('location')))
    ).headers.get('location'),
  ).toBe('/c/thread?view=chat')
})

test('local development keeps loopback HTTP callbacks', async () => {
  for (const origin of [
    'http://localhost:3011',
    'http://127.0.0.1:3011',
    'http://[::1]:3011',
  ]) {
    const response = await signIn(new Request(origin + '/auth/sign-in'))
    expect(
      new URL(response.headers.get('location')).searchParams.get(
        'redirect_uri',
      ),
    ).toBe(origin + '/auth/callback')
  }
})
test('start creates a sealed, HttpOnly pending session and PKCE request', async () => {
  const { response, authorization } = await begin()
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
  expect(authorization.searchParams.get('redirect_uri')).toBe(
    'https://theorem.rs/auth/callback',
  )
  expect(cookieOptions.httpOnly).toBe(true)
  expect(cookieOptions.sameSite).toBe('lax')
  expect(cookies.get('theorem_session')).not.toContain(
    authorization.searchParams.get('state'),
  )
})
test('successful callback exchanges with PKCE, stores bearer, and clears stale error', async () => {
  const { authorization } = await begin()
  const response = await signInCallback(callback(authorization))
  expect(response.headers.get('location')).toBe('/c/thread?view=chat')
  expect(await personBearer()).toBe('test-access')
  expect(lastGrant.get('code_verifier')).toBeTruthy()
  expect(lastGrant.get('resource')).toBe(issuer.url.origin + '/mcp')
  expect(exchanges).toBe(1)
})
test('missing cookie has a visible expiry path', async () => {
  const response = await signInCallback(
    request('/auth/callback?code=unused&state=unknown'),
  )
  expect(failure(response).searchParams.get('signin_error')).toBe('expired')
  expect(exchanges).toBe(0)
})
test('wrong state refuses the callback before exchanging a code', async () => {
  const { authorization } = await begin()
  const response = await signInCallback(
    callback(authorization, { state: 'wrong', code: 'unused' }),
  )
  expect(failure(response).searchParams.get('signin_error')).toBe(
    'state_mismatch',
  )
  expect(exchanges).toBe(0)
})
test('old pending session expires and retains the destination for retry', async () => {
  const { authorization } = await begin()
  const data = await unsealData(cookies.get('theorem_session'), { password })
  data.pending.startedAt = Date.now() - 11 * 60 * 1000
  cookies.set('theorem_session', await sealData(data, { password }))
  const response = await signInCallback(callback(authorization))
  expect(failure(response).searchParams.get('signin_error')).toBe('expired')
  expect(failure(response).searchParams.get('returnTo')).toBe(
    '/c/thread?view=chat',
  )
  expect(exchanges).toBe(0)
})
test('GitHub cancellation is recoverable without leaking provider details', async () => {
  const { authorization } = await begin()
  const response = await signInCallback(
    callback(authorization, {
      error: 'access_denied',
      error_description: 'private-provider-detail',
    }),
  )
  expect(failure(response).searchParams.get('signin_error')).toBe(
    'access_denied',
  )
  expect(response.headers.get('location')).not.toContain(
    'private-provider-detail',
  )
  expect(exchanges).toBe(0)
})
test('expired authorization code is explained and a new sign-in can succeed', async () => {
  const { authorization } = await begin()
  const response = await signInCallback(
    callback(authorization, { code: 'expired-code' }),
  )
  expect(failure(response).searchParams.get('signin_error')).toBe(
    'invalid_grant',
  )
  const retry = await begin(failure(response).searchParams.get('returnTo'))
  expect(
    (await signInCallback(callback(retry.authorization))).headers.get(
      'location',
    ),
  ).toBe('/c/thread?view=chat')
})
test('reloading a consumed callback cannot exchange the code twice', async () => {
  const { authorization } = await begin()
  await signInCallback(callback(authorization))
  expect(
    failure(await signInCallback(callback(authorization))).searchParams.get(
      'signin_error',
    ),
  ).toBe('expired')
  expect(exchanges).toBe(1)
})

test('the sign-in page offers the issuer’s ways in and the code sign-in', async () => {
  expect(await signInOptions()).toEqual({
    providers: [
      { id: 'github', name: 'GitHub' },
      { id: 'oidc', name: 'email' },
    ],
    codeSignIn: true,
  })
})

test('a chosen way in reaches the issuer, and one it does not offer is dropped', async () => {
  const chosen = await signIn(
    request('/auth/sign-in?returnTo=%2F&identity_provider=oidc'),
  )
  expect(
    new URL(chosen.headers.get('location')).searchParams.get(
      'identity_provider',
    ),
  ).toBe('oidc')
  const unknown = await signIn(
    request('/auth/sign-in?returnTo=%2F&identity_provider=elsewhere'),
  )
  expect(
    new URL(unknown.headers.get('location')).searchParams.has(
      'identity_provider',
    ),
  ).toBe(false)
})

test('an issuer that names no ways in is asked for the configured scope and resource', async () => {
  process.env.THEOREM_OAUTH_ISSUER = elsewhere.url.origin
  process.env.THEOREM_OAUTH_SCOPE = 'openid  offline_access'
  process.env.THEOREM_OAUTH_RESOURCE = 'https://theorem.test/mcp'
  expect(await signInOptions()).toEqual({ providers: [], codeSignIn: false })

  // A way in left over from another issuer's page is not passed on.
  const response = await signIn(
    request('/auth/sign-in?returnTo=%2F&identity_provider=github'),
  )
  const authorization = new URL(response.headers.get('location'))
  expect(authorization.origin).toBe(elsewhere.url.origin)
  expect(authorization.searchParams.get('scope')).toBe('openid offline_access')
  expect(authorization.searchParams.get('resource')).toBe(
    'https://theorem.test/mcp',
  )
  expect(authorization.searchParams.has('identity_provider')).toBe(false)

  await signInCallback(callback(authorization))
  expect(lastGrant.get('resource')).toBe('https://theorem.test/mcp')
  expect(await personBearer()).toBe('elsewhere-access')

  // The session was granted what this issuer was asked for, so it does not
  // hold Theorem's scopes and ends when those are asked for again.
  delete process.env.THEOREM_OAUTH_SCOPE
  expect(await personBearer()).toBeUndefined()
})

test('a code sign-in keeps its device code sealed and signs in once approved', async () => {
  const code = await startCodeSignIn('/c/thread?view=chat')
  expect(code.userCode).toBe('BCDF-GHJK')
  expect(code.verificationUriComplete).toContain('user_code=BCDF-GHJK')
  expect(code).not.toHaveProperty('deviceCode')
  expect(lastDeviceRequest.get('client_id')).toBe('test-client')
  expect(lastDeviceRequest.get('scope')).toContain('models:invoke')
  expect(cookies.get('theorem_session')).not.toContain('device-secret')

  expect(await pollCodeSignIn()).toEqual({ status: 'pending', interval: 5 })
  deviceAnswer = 'slow_down'
  expect(await pollCodeSignIn()).toEqual({ status: 'pending', interval: 10 })
  deviceAnswer = 'approved'
  expect(await finishCodeSignIn()).toEqual({
    status: 'signed_in',
    returnTo: '/c/thread?view=chat',
  })
  expect(lastGrant.get('device_code')).toBe('device-secret')
  expect(lastGrant.get('resource')).toBe(issuer.url.origin + '/mcp')
  expect(await personBearer()).toBe('test-access')
  // The code is spent; another poll has nothing to wait for.
  expect(await pollCodeSignIn()).toEqual({ status: 'expired' })
})

const signInWithCode = async () => {
  await startCodeSignIn('/')
  deviceAnswer = 'approved'
  expect((await finishCodeSignIn()).status).toBe('signed_in')
}

/** Ages the sealed session so the next request refreshes it. */
const expireAccess = async () => {
  const data = await stored()
  data.expiresAt = 1
  cookies.set(sessionCookie(), await sealData(data, { password }))
}

for (const [name, configured] of [
  ['without execute', 'run:read graph:read'],
  ['with execute', 'run:read execute graph:read'],
]) {
  test(`${name} configured, a code sign-in never asks for or needs it`, async () => {
    process.env.THEOREM_OAUTH_SCOPE = configured
    // Both an issuer that names what it granted and one that does not.
    for (const named of ['run:read graph:read', undefined]) {
      cookies.clear()
      grantedScope = named
      await signInWithCode()
      expect(lastDeviceRequest.get('scope')).toBe('run:read graph:read')
      const held = await stored()
      expect(held.scope).toBe('run:read graph:read')
      expect(await personBearer()).toBe('test-access')
      await expireAccess()
      expect(await personBearer()).toBe('test-access')
      expect(lastGrant.get('grant_type')).toBe('refresh_token')
      expect(await personBearer()).toBe('test-access')
    }
  })

  test(`${name} configured, a browser sign-in asks for and needs all of it`, async () => {
    process.env.THEOREM_OAUTH_SCOPE = configured
    const { authorization } = await begin()
    expect(authorization.searchParams.get('scope')).toBe(configured)
    grantedScope = configured
    await signInCallback(callback(authorization))
    expect(await personBearer()).toBe('test-access')

    cookies.clear()
    grantedScope = 'run:read graph:read'
    const narrower = await begin()
    await signInCallback(callback(narrower.authorization))
    expect(await personBearer()).toBe(
      configured.includes('execute') ? undefined : 'test-access',
    )
  })
}

test('a browser session from before execute was configured signs in again', async () => {
  process.env.THEOREM_OAUTH_SCOPE = 'run:read'
  const { authorization } = await begin()
  await signInCallback(callback(authorization))
  process.env.THEOREM_OAUTH_SCOPE = 'run:read execute'
  expect(await personBearer()).toBeUndefined()
})

test('a browser sign-in over a code session is held to all of the scope', async () => {
  process.env.THEOREM_OAUTH_SCOPE = 'run:read execute'
  await signInWithCode()
  // The issuer names no scope, so this grant is for what it asked for, not for
  // what the code session held.
  const { authorization } = await begin()
  await signInCallback(callback(authorization))
  expect(await personBearer()).toBe('test-access')
  const data = await stored()
  expect(data.scope).toBe('run:read execute')
  expect(data.fromCode).toBeUndefined()
})

test('a new sign-in with no refresh token cannot fall back to the last one’s', async () => {
  const first = await begin()
  await signInCallback(callback(first.authorization))
  // Another person, whose grant carries no refresh token.
  withoutRefreshToken = true
  const second = await begin()
  await signInCallback(callback(second.authorization))
  expect(await personBearer()).toBe('test-access')
  await expireAccess()
  expect(await personBearer()).toBeUndefined()
  expect(lastGrant.get('grant_type')).toBe('authorization_code')
})

test('a finished sign-in drops the other one in progress', async () => {
  await startCodeSignIn('/')
  const browser = await begin()
  await signInCallback(callback(browser.authorization))
  deviceAnswer = 'approved'
  expect(await pollCodeSignIn()).toEqual({ status: 'expired' })

  cookies.clear()
  const abandoned = await begin()
  await signInWithCode()
  expect(
    failure(
      await signInCallback(callback(abandoned.authorization)),
    ).searchParams.get('signin_error'),
  ).toBe('expired')
})

test('a refresh that names no scope keeps the session’s list', async () => {
  process.env.THEOREM_OAUTH_SCOPE = 'run:read execute'
  grantedScope = 'run:read'
  await signInWithCode()
  grantedScope = undefined
  await expireAccess()
  expect(await personBearer()).toBe('test-access')
  expect(lastGrant.get('grant_type')).toBe('refresh_token')
  const data = await stored()
  expect(data.scope).toBe('run:read')
})

test('a code outlives a Theorem that cannot be reached', async () => {
  await startCodeSignIn('/')
  deviceAnswer = 'down'
  expect(await pollCodeSignIn()).toEqual({ status: 'unavailable', interval: 5 })
  deviceAnswer = 'temporarily_unavailable'
  expect(await pollCodeSignIn()).toEqual({ status: 'unavailable', interval: 5 })
  deviceAnswer = 'approved'
  expect(await finishCodeSignIn()).toEqual({
    status: 'signed_in',
    returnTo: '/',
  })
})

test('a refused code says so and writes nothing', async () => {
  await startCodeSignIn('/')
  const held = cookies.get('theorem_session')
  deviceAnswer = 'access_denied'
  expect(await pollCodeSignIn()).toEqual({ status: 'denied' })
  expect(cookies.get('theorem_session')).toBe(held)
  expect(await personBearer()).toBeUndefined()
})

const signInAs = async (name) => {
  person = name
  const { authorization } = await begin()
  await signInCallback(callback(authorization))
}

/**
 * Sends `request` now and holds the issuer's answer to it. The function
 * returned lets it arrive: the browser then stores that answer's cookies.
 */
const later = async (request) => {
  const reached = Promise.withResolvers()
  const answer = Promise.withResolvers()
  held = () => {
    reached.resolve()
    return answer.promise
  }
  const received = []
  const response = inFlight.run({ sent: new Map(cookies), received }, request)
  await reached.promise
  return async () => {
    answer.resolve()
    const result = await response
    for (const write of received) store(...write)
    return result
  }
}

test('a code refused after another sign-in leaves that one alone', async () => {
  await signInAs('ada')
  await startCodeSignIn('/')
  deviceAnswer = 'access_denied'
  const arrive = await later(pollCodeSignIn)
  await signInAs('grace')
  expect(await arrive()).toEqual({ status: 'denied' })
  expect(await personBearer()).toBe('grace-access')
})

test('a refresh that lands after another sign-in leaves that one alone', async () => {
  await signInAs('ada')
  await expireAccess()
  const arrive = await later(() => personBearer())
  await signInAs('grace')
  // The request that was waiting is still answered as the person who sent it.
  expect(await arrive()).toBe('ada-access')
  expect(await personBearer()).toBe('grace-access')
})

test('a duplicate callback refused late leaves the sign-in alone', async () => {
  await signInAs('ada')
  person = 'grace'
  const { authorization } = await begin()
  const arrive = await later(() =>
    signInCallback(callback(authorization, { code: 'expired-code' })),
  )
  await signInCallback(callback(authorization))
  expect(failure(await arrive()).searchParams.get('signin_error')).toBe(
    'invalid_grant',
  )
  expect(await personBearer()).toBe('grace-access')
})

test('a code approved after another sign-in does not replace it', async () => {
  await signInAs('ada')
  await startCodeSignIn('/')
  deviceAnswer = 'approved'
  person = 'code'
  const arrive = await later(pollCodeSignIn)
  await signInAs('grace')
  expect(await arrive()).toEqual({ status: 'pending', interval: 1 })
  expect(await pollCodeSignIn()).toEqual({ status: 'expired' })
  expect(await personBearer()).toBe('grace-access')
})

test('an approval set aside does not finish a newer code', async () => {
  await startCodeSignIn('/')
  deviceAnswer = 'approved'
  expect(await pollCodeSignIn()).toEqual({ status: 'pending', interval: 1 })
  deviceCode = 'another-device-secret'
  await startCodeSignIn('/')
  deviceAnswer = 'authorization_pending'
  expect(await pollCodeSignIn()).toEqual({ status: 'pending', interval: 5 })
  expect(await personBearer()).toBeUndefined()
})

test('a refresh that lands after sign-out does not sign back in', async () => {
  await signInAs('ada')
  await expireAccess()
  const arrive = await later(() => personBearer())
  await signOut()
  expect(await arrive()).toBe('ada-access')
  expect(await personBearer()).toBeUndefined()
})

test('a session from before sessions had ids is read, refreshed and replaced', async () => {
  const sealed = await sealData(
    {
      accessToken: 'earlier-access',
      refreshToken: `earlier-refresh-${++issued}`,
      scope:
        'run:read run:write models:invoke graph:read graph:write agency:approve',
      expiresAt: 1,
    },
    { password },
  )
  cookies.set('theorem_session', sealed)
  expect(await personBearer()).toBe('test-access')
  expect([...cookies.keys()]).toEqual(['theorem_session'])
  expect(cookies.get('theorem_session')).not.toBe(sealed)

  await signInAs('grace')
  // `<name>` now only marks which id holds. A version before ids reads it as
  // signed out.
  const marker = await unsealData(cookies.get('theorem_session'), { password })
  expect(marker).toEqual({
    markerFor: cookies.get('theorem_session.current'),
  })
  expect(await personBearer()).toBe('grace-access')
})

/**
 * A version from before session ids: it reads and writes `theorem_session`
 * alone, keeps fields it does not know, sets an access token on sign-in and
 * drops the cookie on sign-out.
 */
const olderSession = () =>
  getIronSession(
    { read: (name) => cookies.get(name), write: store },
    { cookieName: 'theorem_session', password, ttl: 30 * 24 * 60 * 60 },
  )
const olderSignIn = async (name, expiresAt = Date.now() / 1000 + 3600) => {
  const older = await olderSession()
  Object.assign(older, {
    accessToken: `${name}-access`,
    refreshToken: `${name}-refresh-${++issued}`,
    scope:
      'run:read run:write models:invoke graph:read graph:write agency:approve',
    expiresAt: Math.floor(expiresAt),
  })
  await older.save()
}
const olderSignOut = async () => (await olderSession()).destroy()

test('rolled back with no sign-in or sign-out, the session is kept', async () => {
  await signInAs('alice')
  expect((await olderSession()).accessToken).toBeUndefined()
  expect(await personBearer()).toBe('alice-access')
})

test('after a rollback, the older version’s sign-in is the one kept', async () => {
  await signInAs('alice')
  await olderSignIn('bob')
  expect(await personBearer()).toBe('bob-access')
})

test('after a rollback, the older version’s sign-out holds', async () => {
  await signInAs('alice')
  await olderSignOut()
  expect(await personBearer()).toBeUndefined()
})

test('after a rollback, a sign-in and sign-out on the older version hold', async () => {
  await signInAs('alice')
  await olderSignIn('bob')
  await olderSignOut()
  expect(await personBearer()).toBeUndefined()
})

test('a session from the older version does not come back over a later sign-in', async () => {
  await signInAs('alice')
  await olderSignIn('bob', 1)
  person = 'bob'
  const arrive = await later(() => personBearer())
  await signInAs('grace')
  expect(await arrive()).toBe('bob-access')
  expect(await personBearer()).toBe('grace-access')
})

/** A refresh from before any id, landing after Grace signed in. */
const lateRefreshBeforeIds = async () => {
  await olderSignIn('ada', 1)
  person = 'ada'
  const arrive = await later(() => personBearer())
  await signInAs('grace')
  await arrive()
}

test('a late write over the marker hides no older version’s sign-in', async () => {
  await lateRefreshBeforeIds()
  expect(await personBearer()).toBe('grace-access')
  await olderSignIn('bob')
  expect(await personBearer()).toBe('bob-access')
})

test('a sign-in start answered late keeps the person signed in', async () => {
  const received = []
  await inFlight.run({ sent: new Map(cookies), received }, () =>
    signIn(request('/auth/sign-in?returnTo=%2F')),
  )
  await signInAs('grace')
  for (const write of received) store(...write)
  // The start saw no session, and its answer replaces the marker.
  expect(received.map(([name]) => name)).toEqual(['theorem_session'])
  expect(await personBearer()).toBe('grace-access')
})

test('a code sign-in keeps an access token of 2,650 characters', async () => {
  // Near the most a browser sign-in can keep in one cookie. The issuer names
  // what it granted, and its device code is as long as a real one.
  padding = 'x'.repeat(2650 - 'test-access'.length)
  grantedScope =
    'run:read run:write models:invoke graph:read graph:write agency:approve'
  deviceCode = `device_${'d'.repeat(32)}`
  await signInWithCode()
  expect((await personBearer()).length).toBe(2650)
})

for (const order of ['approved', 'refused'])
  test(`two code tabs, the ${order} poll answered first, still sign in`, async () => {
    await startCodeSignIn('/')
    person = 'code'
    deviceAnswer = 'approved'
    const approved = await later(pollCodeSignIn)
    deviceAnswer = 'invalid_grant'
    const refused = await later(pollCodeSignIn)
    for (const arrive of order === 'approved'
      ? [approved, refused]
      : [refused, approved])
      await arrive()
    expect(await pollCodeSignIn()).toEqual({
      status: 'signed_in',
      returnTo: '/',
    })
    expect(await personBearer()).toBe('code-access')
  })

test('pointing `current` back after sign-out selects no leftover session', async () => {
  await signInAs('ada')
  const id = cookies.get('theorem_session.current')
  await expireAccess()
  const arrive = await later(() => personBearer())
  await signOut()
  await arrive()
  expect(cookies.has(`theorem_session.${id}`)).toBe(true)
  cookies.set('theorem_session.current', id)
  expect(await personBearer()).toBeUndefined()
})

test('an id no sign-in made selects no cookie', async () => {
  // What is in `<name>` after this would be trusted with any id.
  await lateRefreshBeforeIds()
  cookies.set(
    'theorem_session.made-up',
    await sealData(
      { ...(await stored()), accessToken: 'made-up-access' },
      { password },
    ),
  )
  cookies.set('theorem_session.current', 'made-up')
  expect(await personBearer()).toBe('ada-access')
})
