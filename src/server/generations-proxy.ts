import { proxyToTheorem } from './theorem-proxy'

// The browser workspace has no use for worker callbacks, ingestion, or
// service-only administration. Only forward the native operations it owns.
const member = '/api/generations/v1/harnesses/[^/]+'
const reads = new RegExp(
  `^(?:/api/generations/v1/(?:harnesses|packages/catalog)|${member}(?:/(?:card|experiences|lineage|candidates|consents|experiments|evaluations/[^/]+))?)$`,
)
const writes = new RegExp(
  `^(?:/api/generations/v1/packages/(?:catalog|export)|${member}/(?:evolution|experiments|adopt|restore|packages/import|consents(?:/[^/]+/revoke)?|candidates/[^/]+/reject))$`,
)
const privateCache = 'private, no-store'

export async function forwardGenerations({ request }: { request: Request }) {
  const { pathname } = new URL(request.url)
  const allowed =
    (request.method === 'GET' && reads.test(pathname)) ||
    (request.method === 'POST' && writes.test(pathname))
  if (!allowed)
    return new Response(null, {
      status: 404,
      headers: { 'Cache-Control': privateCache },
    })

  const response = await proxyToTheorem(request)
  response.headers.set('Cache-Control', privateCache)
  return response
}
