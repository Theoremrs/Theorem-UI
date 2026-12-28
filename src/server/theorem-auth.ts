// SOURCING: oauth4webapi (authorization code with PKCE and refresh against Theorem's OAuth server), iron-session 9 over TanStack Start's getCookie/setCookie (the sealed session cookie, as start-server-core's guide recommends)
//
// Signs a person in to Theorem and keeps their tokens in a sealed, HttpOnly
// cookie, so the proxy can call Theorem as that person. The tokens never reach
// browser script. Without THEOREM_OAUTH_CLIENT_ID the UI keeps the deployment
// token (THEOREM_API_TOKEN), which names no person.
import { getCookie, setCookie } from '@tanstack/react-start/server'
import { getIronSession, sealData, unsealData } from 'iron-session'
import * as oauth from 'oauth4webapi'
import type { IronSession } from 'iron-session'
import { loginFailureHref, safeReturnTo } from '../lib/theorem/auth-navigation'

type Session = {
  accessToken?: string
  refreshToken?: string
  /** The scopes this session was granted, space separated. */
  scope?: string
  /** Set when this session came from a sign-in with a code. */
  fromCode?: boolean
  /** Seconds since the epoch. */
  expiresAt?: number
  /** The sign-in in progress, between the redirect out and the callback. */
  pending?: {
    state: string
    verifier: string
    returnTo: string
    startedAt?: number
  }
  /**
   * A sign-in with a code in progress: this browser polls while the person
   * approves the code in another browser. The device code never leaves here.
   */
  device?: {
    deviceCode: string
    returnTo: string
    /** Milliseconds since the epoch. */
    expiresAt: number
    /** Seconds between polls. */
    interval: number
  }
  // The rest are only ever in `<name>`, and say whether it leaves the session
  // named by `<name>.current` in use. See `sessionName`.
  /** The id a sign-in or sign-out left this cookie for. */
  markerFor?: string
  /** The value of `<name>.current` when the request that wrote this read it. */
  readUnder?: string
  /** A digest of the access token that was written with `readUnder`. */
  writtenToken?: string
}

/** A way to sign in that Theorem's issuer offers, such as GitHub or email. */
export type IdentityProvider = { id: string; name: string }

export type SignInOptions = {
  /** Empty when the issuer names none and asks the person itself. */
  providers: IdentityProvider[]
  /** Whether Theorem's issuer offers sign-in with a code. */
  codeSignIn: boolean
}

export type CodeSignIn = {
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  /** Milliseconds since the epoch. */
  expiresAt: number
  /** Seconds between polls. */
  interval: number
}

export type CodeSignInStatus =
  | { status: 'pending'; interval: number }
  | { status: 'signed_in'; returnTo: string }
  | { status: 'denied' | 'expired' }
  // Theorem could not be reached. The code is kept, so polling goes on at
  // the interval, when this poll got far enough to know it.
  | { status: 'unavailable'; interval?: number }

/**
 * Chat and run routes accept run:read and run:write in place of tenant:read
 * and tenant:write; starting a run also needs models:invoke, which Theorem
 * grants only to clients configured with it. The canvas calls native tools,
 * which sit behind graph:read, and programs and life doors write under
 * graph:write.
 */
const THEOREM_SCOPE =
  'run:read run:write models:invoke graph:read graph:write agency:approve'

/** Only the browser sign-in can be granted this scope. */
const BROWSER_ONLY_SCOPE = 'execute'

/** What a sign-in with a code asks for, and what its session must hold. */
const codeScope = (scope: string) =>
  scope
    .split(' ')
    .filter((name) => name !== BROWSER_ONLY_SCOPE)
    .join(' ')

/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_SECONDS = 60

/**
 * Which of the issuer's documents names its endpoints. Theorem's own issuer
 * publishes them as an OpenID provider document
 * (`/.well-known/openid-configuration`). The RFC 8414 path on the same host
 * (`/.well-known/oauth-authorization-server`) belongs to Theorem's MCP serving
 * tier, which names the authority MCP clients sign in with, WorkOS AuthKit
 * when it is configured, and not the issuer of this UI's sessions. Whichever
 * document is read must name this issuer, or sign-in stops.
 */
type Discovery = 'oidc' | 'oauth2'

type Config = {
  issuer: URL
  discovery: Discovery
  client: oauth.Client
  clientAuth: oauth.ClientAuth
  password: string
  /**
   * What a sign-in asks for, space separated. Theorem's own issuer grants
   * Theorem's scopes; another issuer (WorkOS AuthKit, say) is asked for its
   * own, and Theorem decides what the person may do from who they are.
   */
  scope: string
  /** The resource tokens are bound to; the issuer's /mcp when unset. */
  resource?: string
}

export function oauthConfigured() {
  return Boolean(process.env.THEOREM_OAUTH_CLIENT_ID)
}

const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '')

/**
 * THEOREM_OAUTH_DISCOVERY when set. Otherwise Theorem's own issuer (the
 * API's) is read from its OpenID provider document, and any other issuer from
 * its RFC 8414 document.
 */
function discoveryOf(issuer: string): Discovery | undefined {
  const chosen = process.env.THEOREM_OAUTH_DISCOVERY?.trim()
  if (chosen)
    return chosen === 'oidc' || chosen === 'oauth2' ? chosen : undefined
  const api = process.env.THEOREM_API_URL
  return api && withoutTrailingSlash(api) === withoutTrailingSlash(issuer)
    ? 'oidc'
    : 'oauth2'
}

/** The configuration, or what is missing from it. */
function config(): Config | string {
  const issuer = process.env.THEOREM_OAUTH_ISSUER || process.env.THEOREM_API_URL
  const clientId = process.env.THEOREM_OAUTH_CLIENT_ID
  const secret = process.env.THEOREM_OAUTH_CLIENT_SECRET
  const password = process.env.THEOREM_SESSION_SECRET
  if (!issuer || !clientId)
    return 'Set THEOREM_API_URL and THEOREM_OAUTH_CLIENT_ID.'
  if (!password || password.length < 32)
    return 'Set THEOREM_SESSION_SECRET to at least 32 random characters.'
  const discovery = discoveryOf(issuer)
  if (!discovery) return 'Set THEOREM_OAUTH_DISCOVERY to oidc or oauth2.'
  return {
    issuer: new URL(issuer),
    discovery,
    client: { client_id: clientId },
    clientAuth: secret ? oauth.ClientSecretPost(secret) : oauth.None(),
    password,
    scope:
      process.env.THEOREM_OAUTH_SCOPE?.split(/\s+/).filter(Boolean).join(' ') ||
      THEOREM_SCOPE,
    resource: process.env.THEOREM_OAUTH_RESOURCE || undefined,
  }
}

/** Plain HTTP is allowed only where Theorem allows it: a loopback server. */
function httpOptions(url: URL) {
  return { [oauth.allowInsecureRequests]: url.protocol === 'http:' }
}

/** Where a sign-in failed, for the Worker's logs. */
type AuthStage =
  'discovery' | 'sign_in' | 'callback' | 'refresh' | 'code_sign_in'

/**
 * One structured line per failed sign-in stage: the stage, the error's class
 * and code, an OAuth error code and HTTP status when there is one, and the
 * issuer's origin; for a discovery document that names another issuer, the
 * issuer it named (public metadata). Never a token, authorization code,
 * cookie, state, verifier, secret or response body.
 */
export function logAuthFailure(
  stage: AuthStage,
  error: unknown,
  context: { issuer?: URL; ray?: string | null } = {},
) {
  const record: Record<string, unknown> = {
    event: 'theorem_auth_failed',
    stage,
    name: error instanceof Error ? error.name : typeof error,
  }
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string') record.code = code
  if (
    error instanceof oauth.ResponseBodyError ||
    error instanceof oauth.AuthorizationResponseError
  )
    record.error = error.error
  if (error instanceof oauth.ResponseBodyError) record.status = error.status
  const cause = (error as { cause?: unknown } | null)?.cause as
    { attribute?: unknown; body?: { issuer?: unknown } } | undefined
  if (
    stage === 'discovery' &&
    code === oauth.JSON_ATTRIBUTE_COMPARISON &&
    cause?.attribute === 'issuer' &&
    typeof cause.body?.issuer === 'string' &&
    URL.canParse(cause.body.issuer)
  )
    record.publishedIssuer = new URL(cause.body.issuer).origin
  if (context.issuer) record.issuer = context.issuer.origin
  if (context.ray) record.ray = context.ray
  console.warn(JSON.stringify(record))
}

// An issuer's metadata comes from configuration, not from any request.
const metadata = new Map<string, Promise<oauth.AuthorizationServer>>()

function authorizationServer({ issuer, discovery }: Config) {
  const key = `${discovery} ${issuer.href}`
  let found = metadata.get(key)
  if (!found) {
    found = oauth
      .discoveryRequest(issuer, {
        algorithm: discovery,
        ...httpOptions(issuer),
      })
      .then((response) => oauth.processDiscoveryResponse(issuer, response))
      .catch((error: unknown) => {
        metadata.delete(key)
        logAuthFailure('discovery', error, { issuer })
        throw error
      })
    metadata.set(key, found)
  }
  return found
}

/**
 * Theorem binds tokens to its MCP resource. Its own issuer serves that
 * resource beside itself; an issuer elsewhere is told where it is.
 */
const resourceOf = ({ resource }: Config, as: oauth.AuthorizationServer) =>
  resource ?? `${as.issuer.replace(/\/$/, '')}/mcp`

/**
 * The ways in the issuer's metadata offers, in its order. The list is
 * Theorem's own `theorem_identity_providers` member; anything malformed in it
 * is skipped. An issuer that lists none asks the person on its own page.
 */
function identityProvidersOf(
  as: oauth.AuthorizationServer,
): IdentityProvider[] {
  const listed = as.theorem_identity_providers
  if (!Array.isArray(listed)) return []
  return listed.flatMap((entry) =>
    entry &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    typeof entry.id === 'string' &&
    typeof entry.name === 'string'
      ? [{ id: entry.id, name: entry.name }]
      : [],
  )
}

export async function signInOptions(): Promise<SignInOptions> {
  const settings = config()
  if (typeof settings === 'string') return { providers: [], codeSignIn: false }
  try {
    const as = await authorizationServer(settings)
    return {
      providers: identityProvidersOf(as),
      codeSignIn: Boolean(as.device_authorization_endpoint),
    }
  } catch {
    // Sign-in reports the outage when it is chosen.
    return { providers: [], codeSignIn: false }
  }
}

const callbackUrl = (request: Request) =>
  new URL('/auth/callback', request.url).href

export type SessionCookies = { read: typeof getCookie; write: typeof setCookie }

const requestCookies = (): SessionCookies => ({
  read: getCookie,
  write: setCookie,
})

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
})

// Cookies are kept per host, not per port, so a local stack beside another on
// localhost names its own cookie (scripts/e2e/stack.mjs).
const cookieName = () => process.env.THEOREM_SESSION_COOKIE || 'theorem_session'

/**
 * A request that waits on the issuer answers with cookies as they were when it
 * started, and may answer after someone else has signed in. So each sign-in
 * keeps its session in a cookie of its own, `<name>.<id>`, and `<name>.current`
 * holds the id in use. Only a finished sign-in and sign-out write that one, so
 * a late write lands in a cookie nothing reads. Without it the session is in
 * `<name>`, where sessions from before this are.
 */
const currentIdCookie = () => `${cookieName()}.current`

/** How long the marker, and the id it stands for, are kept. */
const MARKER_SECONDS = 400 * 24 * 60 * 60

/** Enough of a SHA-256 to tell one secret from another. */
const digest = async (value: string) =>
  (await oauth.calculatePKCECodeChallenge(value)).slice(0, 16)

const tokenDigest = (current: Session) =>
  digest(current.accessToken ?? 'signed out')

/**
 * The cookie the session is in. A version from before session ids signs in and
 * out of `<name>` alone, so after a rollback `<name>.current` can name a
 * session that is no longer the browser's. The id is used only while `<name>`
 * holds either the marker left for it, which such a version removes on
 * sign-out and adds an access token to on sign-in, or a session that a request
 * from before the switch to it wrote late, its access token unchanged since.
 *
 * One limit, only across a rollback and roll-forward: a response sent before
 * both, such as a sign-in start's, and arriving after them can show the account
 * signed in here before the rollback. These cookies then read the same as with
 * no rollback, so no rule that only reads them can tell. The late-write rule
 * also means that `current` pointed back at an old id selects nothing only
 * while `<name>` still holds the marker.
 */
async function sessionName(
  { password }: Config,
  cookies: SessionCookies,
): Promise<string> {
  const id = cookies.read(currentIdCookie())
  const sealed = cookies.read(cookieName())
  if (!id || !/^[0-9a-f]{8}$/.test(id) || !sealed) return cookieName()
  const held = await unsealData<Session>(sealed, { password })
  const marked = held.markerFor === id && !held.accessToken
  const late =
    held.readUnder !== undefined &&
    held.readUnder !== id &&
    held.writtenToken === (await tokenDigest(held))
  return marked || late ? `${cookieName()}.${id}` : cookieName()
}

// Short, because the name counts against the browser's 4096 bytes a cookie.
const newSessionId = () => crypto.randomUUID().slice(0, 8)

function sealedCookie<T extends object>(
  { password }: Config,
  name: string,
  ttl: number,
  cookies: SessionCookies = requestCookies(),
) {
  return getIronSession<T>(cookies, {
    cookieName: name,
    password,
    ttl,
    cookieOptions: cookieOptions(),
  })
}

/** The current session, or the one in `name`. */
async function session(
  settings: Config,
  cookies: SessionCookies = requestCookies(),
  name?: string,
) {
  const chosen = name ?? (await sessionName(settings, cookies))
  const found = await sealedCookie<Session>(
    settings,
    chosen,
    30 * 24 * 60 * 60,
    cookies,
  )
  if (chosen === cookieName())
    found.readUnder = cookies.read(currentIdCookie()) ?? ''
  return found
}

/** Saves a session. One in `<name>` also says which access token it wrote. */
async function persist(current: IronSession<Session>) {
  if (current.readUnder !== undefined)
    current.writtenToken = await tokenDigest(current)
  await current.save()
}

/** Makes `id` the current session and expires the one it replaces. */
async function switchSession(
  { password }: Config,
  id: string,
  previous: { destroy: () => void },
) {
  previous.destroy()
  // Longer than any session, which each refresh extends and these do not.
  const options = { ...cookieOptions(), maxAge: MARKER_SECONDS }
  setCookie(currentIdCookie(), id, options)
  // After the destroy, as `previous` may be `<name>` itself.
  setCookie(
    cookieName(),
    await sealData({ markerFor: id }, { password, ttl: MARKER_SECONDS }),
    options,
  )
}

/**
 * A code sign-in that a poll saw approved, kept for the next poll to finish.
 * The names are short so that this cookie is never larger than the session it
 * becomes: a browser keeps no cookie over 4096 bytes.
 */
type Approved = {
  /** A digest of the device code. */
  c?: string
  /** The access token, refresh token, scope and lifetime in seconds. */
  a?: string
  r?: string
  s?: string
  e?: number
}

const approvedCode = async (settings: Config) =>
  sealedCookie<Approved>(
    settings,
    `${await sessionName(settings, requestCookies())}.a`,
    10 * 60,
  )

/** A response that names no scope granted what was asked (RFC 6749, 5.1). */
function keep(
  target: Session,
  tokens: oauth.TokenEndpointResponse,
  asked: string,
) {
  target.accessToken = tokens.access_token
  target.scope = tokens.scope ?? target.scope ?? asked
  if (tokens.refresh_token) target.refreshToken = tokens.refresh_token
  target.expiresAt = tokens.expires_in
    ? Math.floor(Date.now() / 1000) + tokens.expires_in
    : undefined
}

/**
 * A new sign-in, in a session of its own: nothing an earlier one was granted,
 * or had in progress, carries over.
 */
async function begin(
  settings: Config,
  previous: { destroy: () => void },
  tokens: oauth.TokenEndpointResponse,
  asked: string,
  fromCode?: true,
) {
  const id = newSessionId()
  const next = await session(
    settings,
    requestCookies(),
    `${cookieName()}.${id}`,
  )
  keep(next, tokens, asked)
  next.fromCode = fromCode
  await next.save()
  await switchSession(settings, id, previous)
}

const redirect = (location: string) =>
  new Response(null, {
    status: 302,
    headers: {
      location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  })

/** Upgrade before writing a Secure cookie or deriving the registered callback. */
function requireSecureAuth(request: Request): Response | undefined {
  const url = new URL(request.url)
  if (
    url.protocol === 'http:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  ) {
    url.protocol = 'https:'
    return redirect(url.href)
  }
}

function unconfigured(detail: string) {
  return Response.json(
    { title: 'Sign-in is not configured', status: 503, detail },
    { status: 503, headers: { 'content-type': 'application/problem+json' } },
  )
}

export async function signIn(request: Request) {
  const upgrade = requireSecureAuth(request)
  if (upgrade) return upgrade
  const query = new URL(request.url).searchParams
  const returnTo = safeReturnTo(query.get('returnTo'))
  const settings = config()
  if (typeof settings === 'string')
    return redirect(loginFailureHref('configuration', returnTo))
  try {
    const as = await authorizationServer(settings)
    // Only a provider the issuer offers is passed on; anything else signs in
    // with the issuer's first.
    const chosen = query.get('identity_provider')
    const provider = identityProvidersOf(as).find(({ id }) => id === chosen)
    const verifier = oauth.generateRandomCodeVerifier()
    const state = oauth.generateRandomState()
    const current = await session(settings)
    current.pending = {
      state,
      verifier,
      returnTo,
      startedAt: Date.now(),
    }
    await persist(current)

    const authorize = new URL(as.authorization_endpoint!)
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: settings.client.client_id,
      redirect_uri: callbackUrl(request),
      scope: settings.scope,
      state,
      code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      resource: resourceOf(settings, as),
      ...(provider && { identity_provider: provider.id }),
    }).toString()
    return redirect(authorize.href)
  } catch (error) {
    logAuthFailure('sign_in', error, {
      issuer: settings.issuer,
      ray: request.headers.get('cf-ray'),
    })
    return redirect(loginFailureHref('unavailable', returnTo))
  }
}

export async function signInCallback(request: Request) {
  const upgrade = requireSecureAuth(request)
  if (upgrade) return upgrade
  const settings = config()
  if (typeof settings === 'string')
    return redirect(loginFailureHref('configuration'))
  const current = await session(settings)
  const pending = current.pending
  if (!pending) return redirect(loginFailureHref('expired'))
  current.pending = undefined
  if (pending.startedAt && Date.now() - pending.startedAt > 10 * 60 * 1000) {
    await persist(current)
    return redirect(loginFailureHref('expired', pending.returnTo))
  }
  // Check before discovery so an invalid callback cannot consume a token code.
  if (new URL(request.url).searchParams.get('state') !== pending.state) {
    await persist(current)
    return redirect(loginFailureHref('state_mismatch', pending.returnTo))
  }
  try {
    const as = await authorizationServer(settings)
    const parameters = oauth.validateAuthResponse(
      as,
      settings.client,
      new URL(request.url),
      pending.state,
    )
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      settings.client,
      settings.clientAuth,
      parameters,
      callbackUrl(request),
      pending.verifier,
      {
        additionalParameters: { resource: resourceOf(settings, as) },
        ...httpOptions(new URL(as.token_endpoint!)),
      },
    )
    await begin(
      settings,
      current,
      await oauth.processAuthorizationCodeResponse(
        as,
        settings.client,
        response,
      ),
      settings.scope,
    )
  } catch (error) {
    logAuthFailure('callback', error, {
      issuer: settings.issuer,
      ray: request.headers.get('cf-ray'),
    })
    await persist(current)
    const code =
      error instanceof oauth.AuthorizationResponseError ||
      error instanceof oauth.ResponseBodyError
        ? error.error
        : 'failed'
    // Only known protocol codes become UI state; never echo provider details.
    const publicCode = [
      'access_denied',
      'invalid_grant',
      'invalid_client',
      'unauthorized_client',
      'invalid_scope',
    ].includes(code)
      ? code
      : 'failed'
    return redirect(loginFailureHref(publicCode, pending.returnTo))
  }
  return redirect(safeReturnTo(pending.returnTo))
}

export async function signOut() {
  const settings = config()
  if (typeof settings === 'string') return unconfigured(settings)
  // To a new, empty id, so a refresh still in flight cannot sign back in.
  await switchSession(settings, newSessionId(), await session(settings))
  return new Response(null, { status: 204 })
}

/**
 * Starts a sign-in with a code (RFC 8628) for a browser that cannot sign in
 * itself, such as an agent's. The person opens the code's page in a browser
 * where they can sign in; this browser keeps the device code in its sealed
 * cookie and polls with it.
 */
export async function startCodeSignIn(
  returnToRequested: string | undefined,
): Promise<CodeSignIn | undefined> {
  const settings = config()
  if (typeof settings === 'string') return undefined
  const as = await authorizationServer(settings)
  if (!as.device_authorization_endpoint) return undefined
  const granted = await oauth.processDeviceAuthorizationResponse(
    as,
    settings.client,
    await oauth.deviceAuthorizationRequest(
      as,
      settings.client,
      settings.clientAuth,
      { scope: codeScope(settings.scope), resource: resourceOf(settings, as) },
      httpOptions(new URL(as.device_authorization_endpoint)),
    ),
  )
  const expiresAt = Date.now() + granted.expires_in * 1000
  const interval = granted.interval ?? 5
  const current = await session(settings)
  current.device = {
    deviceCode: granted.device_code,
    returnTo: safeReturnTo(returnToRequested),
    expiresAt,
    interval,
  }
  await persist(current)
  return {
    userCode: granted.user_code,
    verificationUri: granted.verification_uri,
    verificationUriComplete: granted.verification_uri_complete,
    expiresAt,
    interval,
  }
}

/** One poll of the sign-in with a code this browser started. */
export async function pollCodeSignIn(): Promise<CodeSignInStatus> {
  const settings = config()
  if (typeof settings === 'string') return { status: 'unavailable' }
  const current = await session(settings)
  const device = current.device
  if (!device || device.expiresAt <= Date.now()) {
    if (device) {
      current.device = undefined
      await persist(current)
    }
    return { status: 'expired' }
  }
  // The token request takes a while, and another sign-in may finish during it.
  // So a poll only sets an approval aside, and the next one, which waits on
  // nothing, finishes it if this session is still the current one.
  const approved = await approvedCode(settings)
  const code = await digest(device.deviceCode)
  if (approved.a && approved.c === code) {
    await begin(
      settings,
      current,
      {
        access_token: approved.a,
        token_type: 'bearer',
        refresh_token: approved.r,
        scope: approved.s,
        expires_in: approved.e,
      },
      codeScope(settings.scope),
      true,
    )
    approved.destroy()
    return { status: 'signed_in', returnTo: device.returnTo }
  }
  let tokens: oauth.TokenEndpointResponse
  try {
    const as = await authorizationServer(settings)
    tokens = await oauth.processDeviceCodeResponse(
      as,
      settings.client,
      await oauth.deviceCodeGrantRequest(
        as,
        settings.client,
        settings.clientAuth,
        device.deviceCode,
        {
          additionalParameters: { resource: resourceOf(settings, as) },
          ...httpOptions(new URL(as.token_endpoint!)),
        },
      ),
    )
  } catch (error) {
    if (
      !(error instanceof oauth.ResponseBodyError) ||
      error.status >= 500 ||
      error.error === 'temporarily_unavailable'
    ) {
      logAuthFailure('code_sign_in', error, { issuer: settings.issuer })
      return { status: 'unavailable', interval: device.interval }
    }
    switch (error.error) {
      case 'authorization_pending':
        return { status: 'pending', interval: device.interval }
      case 'slow_down':
        device.interval += 5
        current.device = device
        await persist(current)
        return { status: 'pending', interval: device.interval }
      default:
        // Nothing is written: a second tab polls the same code, and it may be
        // the one that was given the tokens.
        return {
          status: error.error === 'access_denied' ? 'denied' : 'expired',
        }
    }
  }
  approved.c = code
  approved.a = tokens.access_token
  approved.r = tokens.refresh_token
  approved.s = tokens.scope
  approved.e = tokens.expires_in
  await approved.save()
  return { status: 'pending', interval: 1 }
}

// Theorem rotates refresh tokens, so two requests refreshing with the same
// one would see the second refused. Each refresh is shared by every request
// carrying that refresh token, and its result is kept for a minute for
// requests that still carry the cookie from before it.
const refreshes = new Map<string, Promise<oauth.TokenEndpointResponse>>()

function refresh(settings: Config, refreshToken: string) {
  let pending = refreshes.get(refreshToken)
  if (!pending) {
    pending = authorizationServer(settings).then(async (as) =>
      oauth.processRefreshTokenResponse(
        as,
        settings.client,
        await oauth.refreshTokenGrantRequest(
          as,
          settings.client,
          settings.clientAuth,
          refreshToken,
          {
            additionalParameters: { resource: resourceOf(settings, as) },
            ...httpOptions(new URL(as.token_endpoint!)),
          },
        ),
      ),
    )
    refreshes.set(refreshToken, pending)
    // A failed refresh is not kept, so the next request tries again.
    pending.then(
      () => setTimeout(() => refreshes.delete(refreshToken), 60_000),
      () => refreshes.delete(refreshToken),
    )
  }
  return pending
}

/**
 * The signed-in person's access token, refreshed when it is about to expire;
 * undefined when nobody is signed in or the session can no longer refresh.
 */
function hasRequiredScopes(current: Session, settings: Config): boolean {
  const granted = current.scope?.split(' ') ?? []
  const required = current.fromCode ? codeScope(settings.scope) : settings.scope
  return required.split(' ').every((scope) => granted.includes(scope))
}

export async function personBearer(
  cookies?: SessionCookies,
): Promise<string | undefined> {
  const settings = config()
  if (typeof settings === 'string') throw new Error(settings)
  const current = await session(settings, cookies)
  if (!current.accessToken) return undefined
  // A session from before a scope was added cannot gain it by refreshing; a
  // sign-in grants the whole set.
  if (!hasRequiredScopes(current, settings)) {
    current.destroy()
    return undefined
  }
  const now = Math.floor(Date.now() / 1000)
  if (!current.expiresAt || current.expiresAt - REFRESH_MARGIN_SECONDS > now)
    return current.accessToken
  if (!current.refreshToken) {
    current.destroy()
    return undefined
  }
  try {
    keep(current, await refresh(settings, current.refreshToken), settings.scope)
  } catch (error) {
    logAuthFailure('refresh', error, { issuer: settings.issuer })
    // While Theorem is unreachable (a deploy, say) the session stays and a
    // later request refreshes it. A refused refresh token signs the person
    // out without clearing the cookie: Theorem rotates refresh tokens, so the
    // refusal may be a request that lost a race with a refresh another worker
    // made, and an emptied cookie would overwrite the one that refresh set.
    return error instanceof oauth.ResponseBodyError
      ? undefined
      : current.accessToken
  }
  await persist(current)
  return current.accessToken
}

/** Authenticate static product downloads without refreshing OAuth tokens.
 * A single model load can open several concurrent requests; the API request
 * that precedes inference already handles refresh and rotated cookies. */
export async function hasActivePersonSession(
  read: SessionCookies['read'],
): Promise<boolean> {
  const settings = config()
  if (typeof settings === 'string') return false
  const current = await session(settings, { read, write: () => {} })
  return Boolean(
    current.accessToken &&
    hasRequiredScopes(current, settings) &&
    (current.expiresAt === undefined ||
      current.expiresAt > Math.floor(Date.now() / 1000)),
  )
}
