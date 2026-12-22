// SOURCING: ./theorem-proxy (the signed-in forwarder); an allowlist in front of
// it, so this origin forwards only the harness generation routes it uses.
import { proxyToTheorem } from './theorem-proxy'

const root = '/api/generations/v1'
const harness = `${root}/harnesses/[^/]+`
const reads = new RegExp(`^(?:${root}/harnesses|${harness}(?:/lineage)?)$`)
const writes = new RegExp(
  `^(?:${root}/enroll|${harness}/(?:activate|restore))$`,
)
const privateCache = 'private, no-store'

export async function forwardGenerations({ request }: { request: Request }) {
  const { pathname } = new URL(request.url)
  const allowed =
    (request.method === 'GET' && reads.test(pathname)) ||
    (request.method === 'POST' && writes.test(pathname))
  // A bare 404, as a server without the route answers.
  if (!allowed)
    return new Response(null, {
      status: 404,
      headers: { 'Cache-Control': privateCache },
    })
  const response = await proxyToTheorem(request)
  response.headers.set('Cache-Control', privateCache)
  return response
}
