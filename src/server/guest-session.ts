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

type ControlWorkspace = GuestView & { credential?: string }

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
