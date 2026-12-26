// SOURCING: Nitro's lazy server routes and H3 cookie helpers, as ./publish-nitro; the bearer and problem replies are ./theorem-proxy's. Nothing fits a read of one other service this small.
//
// The release service (`theorem-release serve` on the build host) knows what is
// deployed and what is still open. It is an operator's view, so this route
// answers only the tenants named beside its address. Everyone else gets the
// same 404 as a deployment without one.
import { defineHandler } from 'nitro'
import { getCookie, setCookie } from 'nitro/h3'
import { oauthConfigured } from './theorem-auth'
import { problem, resolveTheoremBearer } from './theorem-proxy'
import type { ServerRequest } from 'srvx'
import type { SessionCookies } from './theorem-auth'

const PATIENCE_MS = 15_000

const absent = () =>
  problem(
    404,
    'releases_unavailable',
    'No release status here',
    'This deployment has no release service, or it is not open to this account.',
  )

const unreachable = (detail: string) =>
  problem(
    502,
    'releases_unreachable',
    'The release service did not answer',
    detail,
  )

/** Another reply than `unreachable`, because it can go to someone who may not read the status. */
const theoremSilent = (detail: string) =>
  problem(503, 'theorem_unreachable', 'Theorem did not answer', detail)

/** Whose session this is, as Theorem says, or the reply when it does not. */
async function tenantOf(
  bearer: string,
  signal: AbortSignal,
): Promise<string | Response> {
  const answer = await fetch(
    new URL('/api/chat/v1/bootstrap', process.env.THEOREM_API_URL),
    {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${bearer}`,
      },
      redirect: 'manual',
      signal,
    },
  )
  if (!answer.ok) {
    await answer.body?.cancel()
    if (answer.status === 401)
      return problem(
        401,
        'theorem_signed_out',
        'Sign in to Theorem',
        'Theorem no longer accepts this session.',
      )
    return answer.status === 403 || answer.status === 404
      ? absent()
      : theoremSilent(`Theorem answered ${answer.status} for this session.`)
  }
  const { tenantId } = (await answer.json()) as { tenantId?: unknown }
  return typeof tenantId === 'string' ? tenantId : absent()
}

export async function releaseStatus(
  request: Request,
  cookies?: SessionCookies,
): Promise<Response> {
  const service = process.env.THEOREM_RELEASE_STATUS_URL
  const allowed = (process.env.THEOREM_RELEASE_STATUS_TENANTS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
  // Without sign-in every visitor shares the deployment's own token, so there
  // is nobody to tell apart.
  if (
    !service ||
    !process.env.THEOREM_API_URL ||
    allowed.length === 0 ||
    !oauthConfigured()
  )
    return absent()
  const bearer = await resolveTheoremBearer(cookies)
  if (bearer instanceof Response) return bearer
  // Bun.serve closes a connection that is silent for 10 seconds; the signal
  // below bounds the wait instead, as in ./theorem-proxy.
  ;(request as ServerRequest).runtime?.bun?.server.timeout(request, 0)
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(PATIENCE_MS),
  ])
  let tenant: string | Response
  try {
    tenant = await tenantOf(bearer, signal)
  } catch {
    return theoremSilent('Theorem did not say whose session this is.')
  }
  if (tenant instanceof Response) return tenant
  if (!allowed.includes(tenant)) return absent()
  // The release service gets its own token, never the person's.
  const token = process.env.THEOREM_RELEASE_STATUS_TOKEN
  try {
    const answer = await fetch(new URL('/v1/status', service), {
      headers: {
        accept: 'application/json',
        ...(token && { authorization: `Bearer ${token}` }),
      },
      redirect: 'manual',
      signal,
    })
    if (!answer.ok) {
      await answer.body?.cancel()
      return unreachable(`It answered ${answer.status}.`)
    }
    return new Response(answer.body, {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    })
  } catch {
    return unreachable('It could not be reached from this server.')
  }
}

export default defineHandler((event) =>
  releaseStatus(event.req, {
    read: (name) => getCookie(event, name),
    write: (name, value, options) => setCookie(event, name, value, options),
  }),
)
