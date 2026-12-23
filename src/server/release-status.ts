// SOURCING: Nitro's lazy server routes and H3 cookie helpers, as ./publish-nitro; the bearer and problem replies are ./theorem-proxy's. Nothing fits a read of one other service this small.
//
// The release service (`theorem-release serve` on the build host) knows what is
// deployed and what is still open. It is an operator's view, so this route
// answers only the tenants named beside its address. Everyone else gets the
// same 404 as a deployment without one.
import { defineHandler } from 'nitro'
import { getCookie, setCookie } from 'nitro/h3'
import { problem, resolveTheoremBearer } from './theorem-proxy'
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

/** Whose session this is, as Theorem says; undefined when it does not say. */
async function tenantOf(bearer: string, signal: AbortSignal) {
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
  if (!answer.ok) return undefined
  const { tenantId } = (await answer.json()) as { tenantId?: unknown }
  return typeof tenantId === 'string' ? tenantId : undefined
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
  if (!service || !process.env.THEOREM_API_URL || allowed.length === 0)
    return absent()
  const bearer = await resolveTheoremBearer(cookies)
  if (bearer instanceof Response) return bearer
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(PATIENCE_MS),
  ])
  let tenant: string | undefined
  try {
    tenant = await tenantOf(bearer, signal)
  } catch {
    return unreachable('Theorem did not say whose session this is.')
  }
  if (tenant === undefined || !allowed.includes(tenant)) return absent()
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
