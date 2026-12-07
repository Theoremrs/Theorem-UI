// SOURCING: ./theorem-proxy (the signed-in forwarder, reused for every write and for the person's own reads); the public reads of the Publishing contract are forwarded here with no bearer and no cookie, since Theorem answers them to anyone.
import { proxyToTheorem } from './theorem-proxy'

const PUBLIC = '/api/publish/v1/public/'

/** Headers that describe one hop, not the page; the rest of Theorem's answer goes through. */
const HOP = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  'set-cookie',
]

/**
 * A public page or share read, signed out: nothing of the visitor's session
 * reaches Theorem, and nothing of Theorem's session reaches the visitor.
 */
export async function publicRead(request: Request): Promise<Response> {
  const base = process.env.THEOREM_API_URL
  if (!base)
    return Response.json(
      { title: 'Theorem backend is not configured', status: 503 },
      { status: 503, headers: { 'content-type': 'application/problem+json' } },
    )
  const incoming = new URL(request.url)
  const target = new URL(base)
  target.pathname = incoming.pathname
  target.search = incoming.search
  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: 'GET',
      headers: { accept: request.headers.get('accept') ?? 'application/json' },
      signal: request.signal,
      redirect: 'manual',
    })
  } catch {
    return Response.json(
      { title: 'Theorem backend is unreachable', status: 502 },
      { status: 502, headers: { 'content-type': 'application/problem+json' } },
    )
  }
  const headers = new Headers(upstream.headers)
  for (const name of HOP) headers.delete(name)
  return new Response(upstream.body, { status: upstream.status, headers })
}

export const isPublicRead = (request: Request) =>
  request.method === 'GET' && new URL(request.url).pathname.startsWith(PUBLIC)

/** The handler for /api/publish/v1/*: public reads are open, everything else is the signed-in person's. */
export const publishHandler = ({ request }: { request: Request }) =>
  isPublicRead(request) ? publicRead(request) : proxyToTheorem(request)
