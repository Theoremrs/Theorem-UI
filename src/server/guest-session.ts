// SOURCING: none: the UI server's half of the guest session (CONTRACTS.md C4,
// Django-Theorem docs/guests.md). Plain fetch to the control plane's
// /internal/guest routes; the cookie is written by hand so the rules below
// stay visible in one place.
//
// The rules:
// - Off unless THEOREM_GUESTS_ENABLED is set and both THEOREM_CONTROL_API_URL
//   and THEOREM_GUEST_ADMIT_KEY are configured. Anything missing answers 503
//   `guest_unavailable` and writes no cookie (fail closed).
// - GET never allocates. It reads the visitor's cookie, if any, and reports the
//   workspace's state and budget. A refused cookie is cleared and reported as
//   `ended`, so the page can say the earlier session is over.
// - POST is the visitor's deliberate start. It must come from this origin (the
//   Origin header, or Sec-Fetch-Site: same-origin) with a JSON body. A visitor
//   whose cookie still resolves resumes that workspace (a reload never starts a
//   second one); otherwise a new workspace starts.
// - The credential only ever travels in a host-only HttpOnly cookie
//   (`__Host-` in production: Secure, Path=/, no Domain), never in a body,
//   URL or log. Responses carry no workspace, tenant or project id.
// - A signed-in person is not a guest: POST answers 409 `guest_signed_in`.

export const GUESTS_ENABLED_ENV = 'THEOREM_GUESTS_ENABLED'
export const CONTROL_API_URL_ENV = 'THEOREM_CONTROL_API_URL'
export const GUEST_ADMIT_KEY_ENV = 'THEOREM_GUEST_ADMIT_KEY'
export const GUEST_API_TOKEN_ENV = 'THEOREM_GUEST_API_TOKEN'

export type GuestBudget = {
  limitMicros: number
  spentMicros: number
  heldMicros: number
  remainingMicros: number
}

/** What the browser may know about its guest workspace. */
export type GuestView = {
  state: 'active' | 'claiming'
  expiresAt: string
  budget: GuestBudget
}

export type GuestSessionDeps = {
  env: Record<string, string | undefined>
  fetch: typeof fetch
  production: boolean
  isSignedIn: (request: Request) => Promise<boolean>
}

type ControlConfig = { base: string; key: string }

type ControlWorkspace = GuestView & {
  credential?: string
  workspaceId?: string
  tenantSlug?: string
  projectSlug?: string
  epoch?: number
}

export type ResolvedGuestAssertion = {
  workspaceId: string
  tenantSlug: string
  projectSlug: string
  epoch: number
  view: GuestView
}

export type ClaimedGuestWorkspace = {
  targetProjectId: string
  primaryThreadId?: string
  mapping: Record<string, string>
  claimedAt: number
}

const switchedOn = (value: string | undefined) =>
  ['1', 'true', 'yes', 'on'].includes((value ?? '').trim().toLowerCase())

/** The control-plane settings, or undefined when guests must stay closed. */
export function guestConfig(
  env: GuestSessionDeps['env'],
): ControlConfig | undefined {
  if (!switchedOn(env[GUESTS_ENABLED_ENV])) return undefined
  const base = env[CONTROL_API_URL_ENV]?.trim()
  const key = env[GUEST_ADMIT_KEY_ENV]?.trim()
  if (!base || !key) return undefined
  try {
    const url = new URL(base)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
  } catch {
    return undefined
  }
  return { base: base.replace(/\/+$/, ''), key }
}

export const guestCookieName = (production: boolean) =>
  production ? '__Host-theorem_guest' : 'theorem_guest'

const CREDENTIAL = /^thg_[A-Za-z0-9_-]{43}$/

/** The guest credential in the request's cookie, if well formed. */
export function guestCredentialOf(
  request: Request,
  production: boolean,
): string | undefined {
  const name = guestCookieName(production)
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at < 0 || part.slice(0, at).trim() !== name) continue
    const value = part.slice(at + 1).trim()
    return CREDENTIAL.test(value) ? value : undefined
  }
  return undefined
}

function cookie(production: boolean, value: string, maxAge: number) {
  const parts = [
    `${guestCookieName(production)}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ]
  if (production) parts.push('Secure')
  return parts.join('; ')
}

const json = (body: unknown, status: number, headers: HeadersInit = {}) =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', ...headers },
  })

const refused = (status: number, code: string, headers: HeadersInit = {}) =>
  json({ code }, status, headers)

function view(workspace: ControlWorkspace): GuestView {
  return {
    state: workspace.state,
    expiresAt: workspace.expiresAt,
    budget: {
      limitMicros: workspace.budget.limitMicros,
      spentMicros: workspace.budget.spentMicros,
      heldMicros: workspace.budget.heldMicros,
      remainingMicros: workspace.budget.remainingMicros,
    },
  }
}

type ControlAnswer =
  | { ok: true; status: number; workspace: ControlWorkspace }
  | { ok: false; status: number; code: string }

async function control(
  deps: GuestSessionDeps,
  config: ControlConfig,
  path: string,
  body: unknown,
): Promise<ControlAnswer> {
  let response: Response
  try {
    response = await deps.fetch(`${config.base}/internal/guest${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${config.key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
    })
  } catch {
    return { ok: false, status: 503, code: 'guest_unavailable' }
  }
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    return { ok: false, status: 503, code: 'guest_unavailable' }
  }
  const record = (payload ?? {}) as Record<string, unknown>
  if (!response.ok) {
    const code = typeof record.code === 'string' ? record.code : ''
    // Only the control plane's own guest refusals reach the browser; an auth
    // or server failure between the two servers is an outage, not a reason.
    if (/^guest_[a-z_]+$/.test(code) && code !== 'guest_policy_incomplete') {
      return { ok: false, status: response.status, code }
    }
    return { ok: false, status: 503, code: 'guest_unavailable' }
  }
  return {
    ok: true,
    status: response.status,
    workspace: record as ControlWorkspace,
  }
}

const secondsUntil = (iso: string) => (Date.parse(iso) - Date.now()) / 1000

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (origin !== null) return origin === new URL(request.url).origin
  return request.headers.get('sec-fetch-site') === 'same-origin'
}

/** GET: report the visitor's workspace; never start one. */
export async function readGuestSession(
  request: Request,
  deps: GuestSessionDeps,
): Promise<Response> {
  const config = guestConfig(deps.env)
  if (!config) return refused(503, 'guest_unavailable')
  const credential = guestCredentialOf(request, deps.production)
  if (!credential) return json({ guest: null }, 200)
  const answer = await control(deps, config, '/workspaces/resolve', {
    credential,
  })
  if (answer.ok) return json({ guest: view(answer.workspace) }, 200)
  if (answer.status === 401) {
    return json({ guest: null, ended: true }, 200, {
      'set-cookie': cookie(deps.production, '', 0),
    })
  }
  return refused(answer.status, answer.code)
}

/** POST: the visitor's deliberate start, or a resume of the same workspace. */
export async function startGuestSession(
  request: Request,
  deps: GuestSessionDeps,
): Promise<Response> {
  const config = guestConfig(deps.env)
  if (!config) return refused(503, 'guest_unavailable')
  if (!sameOrigin(request)) return refused(403, 'guest_cross_site')
  if (
    !(request.headers.get('content-type') ?? '').includes('application/json')
  ) {
    return refused(415, 'guest_json_required')
  }
  if (await deps.isSignedIn(request)) return refused(409, 'guest_signed_in')

  const credential = guestCredentialOf(request, deps.production)
  if (credential) {
    const resumed = await control(deps, config, '/workspaces/resolve', {
      credential,
    })
    if (resumed.ok)
      return json({ guest: view(resumed.workspace), resumed: true }, 200)
    if (resumed.status !== 401) return refused(resumed.status, resumed.code)
  }

  const started = await control(deps, config, '/workspaces', {})
  if (!started.ok) return refused(started.status, started.code)
  const issued = started.workspace.credential
  if (typeof issued !== 'string' || !CREDENTIAL.test(issued)) {
    return refused(503, 'guest_unavailable')
  }
  return json({ guest: view(started.workspace), resumed: false }, 201, {
    'set-cookie': cookie(
      deps.production,
      issued,
      secondsUntil(started.workspace.expiresAt),
    ),
  })
}

export function clearGuestCookieHeader(production: boolean): string {
  return cookie(production, '', 0)
}

/**
 * Resolve a browser's guest cookie for the server-to-server proxy to Rust.
 * Returns `undefined` when guests are off or the request carries no guest cookie.
 */
export async function resolveGuestForProxy(
  request: Request,
  deps: Pick<GuestSessionDeps, 'env' | 'fetch' | 'production'>,
): Promise<
  | { ok: true; assertion: ResolvedGuestAssertion; bearer: string }
  | { ok: false; status: number; code: string; clearCookie?: string }
  | undefined
> {
  const config = guestConfig(deps.env)
  if (!config) return undefined
  const credential = guestCredentialOf(request, deps.production)
  if (!credential) return undefined
  const bearer = deps.env[GUEST_API_TOKEN_ENV]?.trim()
  if (!bearer) {
    return { ok: false, status: 503, code: 'guest_unavailable' }
  }
  const fullDeps: GuestSessionDeps = {
    ...deps,
    isSignedIn: async () => false,
  }
  const answer = await control(fullDeps, config, '/workspaces/resolve', {
    credential,
  })
  if (!answer.ok) {
    return {
      ok: false,
      status: answer.status,
      code: answer.code,
      ...(answer.status === 401 && {
        clearCookie: clearGuestCookieHeader(deps.production),
      }),
    }
  }
  const { workspaceId, tenantSlug, projectSlug, epoch } = answer.workspace
  if (
    typeof workspaceId !== 'string' ||
    typeof tenantSlug !== 'string' ||
    typeof projectSlug !== 'string' ||
    typeof epoch !== 'number'
  ) {
    return { ok: false, status: 503, code: 'guest_unavailable' }
  }
  return {
    ok: true,
    bearer,
    assertion: {
      workspaceId,
      tenantSlug,
      projectSlug,
      epoch,
      view: view(answer.workspace),
    },
  }
}

const CONTINUATION = /^thc_[A-Za-z0-9_-]{43}$/

/**
 * Issue a single-use claim continuation ticket before redirecting to host
 * sign-in. Returns `undefined` when the browser has no active guest workspace,
 * so normal sign-in proceeds uninterrupted.
 */
export async function issueGuestClaimContinuation(
  request: Request,
  deps: Pick<GuestSessionDeps, 'env' | 'fetch' | 'production'>,
): Promise<string | undefined> {
  const config = guestConfig(deps.env)
  if (!config) return undefined
  const credential = guestCredentialOf(request, deps.production)
  if (!credential) return undefined
  try {
    const response = await deps.fetch(
      `${config.base}/internal/guest/claims/continuations`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ credential }),
        redirect: 'error',
      },
    )
    if (!response.ok) return undefined
    const body = (await response.json()) as { continuation?: unknown }
    return typeof body.continuation === 'string' &&
      CONTINUATION.test(body.continuation)
      ? body.continuation
      : undefined
  } catch {
    return undefined
  }
}

export type GuestClaimRedemption =
  { ok: true; claimed: ClaimedGuestWorkspace } | { ok: false; code: string }

/**
 * Redeem a sealed claim continuation ticket inside the host OAuth callback:
 * freezes the guest workspace in Django, copies its canonical graph into the
 * authenticated account's tenant in Rust, and completes the claim in Django
 * (revoking the guest credential). Replay uncertain acknowledgements against the same claim. Only unfreeze
 * after a definitive pre-commit refusal.
 */
export async function redeemGuestClaimOnSignIn(params: {
  request: Request
  continuation: string
  accessToken: string
  theoremApiUrl: string
  env: Record<string, string | undefined>
  fetch: typeof fetch
  production: boolean
}): Promise<GuestClaimRedemption> {
  const config = guestConfig(params.env)
  if (!config) return { ok: false, code: 'guest_unavailable' }
  const credential = guestCredentialOf(params.request, params.production)
  if (!credential || !CONTINUATION.test(params.continuation)) {
    return { ok: false, code: 'guest_credential_invalid' }
  }
  const apiBase = params.theoremApiUrl.replace(/\/+$/, '')

  // 1. Read the authenticated person's verified tenant, principal, and user id.
  let tenantSlug: string
  let principalId: string
  let workosUserId: string
  try {
    const bootRes = await params.fetch(`${apiBase}/api/chat/v1/bootstrap`, {
      headers: { authorization: `Bearer ${params.accessToken}` },
      redirect: 'error',
    })
    if (!bootRes.ok) return { ok: false, code: 'guest_claim_bootstrap_failed' }
    const boot = (await bootRes.json()) as {
      tenantId?: unknown
      principalId?: unknown
      userId?: unknown
    }
    if (
      typeof boot.tenantId !== 'string' ||
      !boot.tenantId ||
      typeof boot.principalId !== 'string' ||
      !boot.principalId ||
      typeof boot.userId !== 'string' ||
      !boot.userId
    ) {
      return { ok: false, code: 'guest_claim_identity_incomplete' }
    }
    tenantSlug = boot.tenantId
    principalId = boot.principalId
    workosUserId = boot.userId
  } catch {
    return { ok: false, code: 'guest_claim_bootstrap_failed' }
  }

  // 2. Claim & freeze the guest workspace in Django.
  let claimId: string
  let workspaceId: string
  let sourceTenant: string
  let sourceProjectSlug: string
  try {
    const claimRes = await params.fetch(
      `${config.base}/internal/guest/claims`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          continuation: params.continuation,
          credential,
          workosUserId,
          tenantSlug,
        }),
        redirect: 'error',
      },
    )
    const claimBody = (await claimRes.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (!claimRes.ok) {
      return {
        ok: false,
        code:
          typeof claimBody.code === 'string'
            ? claimBody.code
            : 'guest_claim_refused',
      }
    }
    const source = (claimBody.source ?? {}) as Record<string, unknown>
    if (
      typeof claimBody.claimId !== 'string' ||
      typeof claimBody.workspaceId !== 'string' ||
      typeof source.tenantSlug !== 'string' ||
      typeof source.projectSlug !== 'string'
    ) {
      return { ok: false, code: 'guest_claim_invalid_response' }
    }
    claimId = claimBody.claimId
    workspaceId = claimBody.workspaceId
    sourceTenant = source.tenantSlug
    sourceProjectSlug = source.projectSlug
  } catch {
    return { ok: false, code: 'guest_unavailable' }
  }

  const abandon = async () => {
    try {
      await params.fetch(
        `${config.base}/internal/guest/claims/${encodeURIComponent(claimId)}/abandon`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.key}`,
            'content-type': 'application/json',
          },
          body: '{}',
          redirect: 'error',
        },
      )
    } catch {
      // Best-effort unfreeze when transfer or completion could not finish.
    }
  }

  // Both owners key their durable receipts by this frozen claim. A timeout
  // after commit is ambiguous. Retry with the same authority and body only.
  const reconcile = async (url: string, init: RequestInit) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await params.fetch(url, init)
        if (attempt === 1 || res.status < 500) return res
        await res.body?.cancel()
      } catch (error) {
        if (attempt === 1) throw error
      }
    }
    throw Error('Claim outcome unknown')
  }
  // 3. Transfer canonical workspace graph in Rust.
  let targetProjectId: string
  let primaryThreadId: string | undefined
  let mapping: Record<string, string>
  let receipt: Record<string, unknown>
  try {
    const transferRes = await reconcile(
      `${apiBase}/internal/guest/v1/transfer`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          claimId,
          workspaceId,
          sourceTenant,
          sourceProjectSlug,
          targetTenant: tenantSlug,
          targetPrincipal: principalId,
          targetUserId: workosUserId,
        }),
        redirect: 'error',
      },
    )
    const transferBody = (await transferRes.json().catch(() => ({}))) as Record<
      string,
      unknown
    >
    if (!transferRes.ok) {
      if (
        transferRes.status === 409 &&
        transferBody.code === 'guest_claim_runs_in_flight'
      )
        await abandon()
      return {
        ok: false,
        code:
          typeof transferBody.code === 'string'
            ? transferBody.code
            : 'guest_transfer_failed',
      }
    }
    if (
      typeof transferBody.targetProjectId !== 'string' ||
      !transferBody.mapping ||
      typeof transferBody.mapping !== 'object'
    ) {
      return { ok: false, code: 'guest_transfer_invalid_response' }
    }
    targetProjectId = transferBody.targetProjectId
    primaryThreadId =
      typeof transferBody.primaryThreadId === 'string'
        ? transferBody.primaryThreadId
        : undefined
    mapping = transferBody.mapping as Record<string, string>
    receipt =
      transferBody.receipt && typeof transferBody.receipt === 'object'
        ? (transferBody.receipt as Record<string, unknown>)
        : {}
  } catch {
    return { ok: false, code: 'guest_transfer_unreachable' }
  }

  // 4. Complete the claim in Django (revoking the guest credential & bumping epoch).
  try {
    const completeRes = await reconcile(
      `${config.base}/internal/guest/claims/${encodeURIComponent(claimId)}/complete`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.key}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ mapping, receipt }),
        redirect: 'error',
      },
    )
    if (!completeRes.ok) {
      return { ok: false, code: 'guest_claim_complete_failed' }
    }
  } catch {
    return { ok: false, code: 'guest_claim_complete_unreachable' }
  }

  return {
    ok: true,
    claimed: {
      targetProjectId,
      ...(primaryThreadId && { primaryThreadId }),
      mapping,
      claimedAt: Date.now(),
    },
  }
}
