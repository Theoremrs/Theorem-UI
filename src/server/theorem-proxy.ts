// SOURCING: none — request forwarding over the platform fetch/Response APIs; no proxy library fits a streaming passthrough this small
//
// Same-origin proxy to the Theorem authority. The backend's CORS policy only
// admits GET/POST with a few headers, so the browser talks to this origin and
// the server forwards. The bearer is added here and never reaches the browser:
// the signed-in person's token when sign-in is configured, otherwise the
// deployment token. Bodies stream in both directions so run-event SSE is not
// buffered.
import type { ServerRequest } from 'srvx'
import { oauthConfigured, personBearer } from './theorem-auth'
import type { SessionCookies } from './theorem-auth'

const REQUEST_HEADERS_DROPPED = [
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'accept-encoding',
  'cookie',
  'origin',
  'referer',
  'authorization',
]

const RESPONSE_HEADERS_DROPPED = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'set-cookie',
]

/**
 * End an event stream when its upstream drops (the authority restarting, say)
 * instead of erroring the response, which the dev server reports as an
 * internal error over the whole page. Clients lose nothing: the SDK already
 * treats a stream that ends before a terminal event as a disconnect. The drop
 * is logged, since nothing else on this side would show it happened.
 */
function endOnUpstreamError<T>(
  body: ReadableStream<T>,
  path: string,
): ReadableStream<T> {
  const reader = body.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      } catch (error) {
        // The browser sees an ordinary end of stream, so this line is the
        // only record that the authority's side dropped. The path names the
        // run; nothing of the stream's content is logged.
        console.warn(
          JSON.stringify({
            event: 'theorem_proxy.stream_upstream_dropped',
            path,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
        controller.close()
      }
    },
    cancel: (reason) => reader.cancel(reason),
  })
}

export function problem(
  status: number,
  code: string,
  title: string,
  detail: string,
) {
  return Response.json(
    {
      type: 'about:blank',
      title,
      status,
      code,
      correlationId: crypto.randomUUID(),
      detail,
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  )
}

/** The bearer for this request, or the response that refuses it. */
export async function resolveTheoremBearer(
  cookies?: SessionCookies,
): Promise<string | Response> {
  if (!oauthConfigured()) {
    return (
      process.env.THEOREM_API_TOKEN ||
      problem(
        503,
        'theorem_unconfigured',
        'Theorem backend is not configured',
        'Set THEOREM_API_TOKEN, or THEOREM_OAUTH_CLIENT_ID for sign-in, in .env (see .env.example).',
      )
    )
  }
  try {
    return (
      (await personBearer(cookies)) ??
      problem(
        401,
        'theorem_signed_out',
        'Sign in to Theorem',
        'Nobody is signed in.',
      )
    )
  } catch (error) {
    return problem(
      503,
      'theorem_unconfigured',
      'Sign-in is not configured',
      error instanceof Error ? error.message : String(error),
    )
  }
}

export async function proxyToTheorem(
  request: Request,
  cookies?: SessionCookies,
): Promise<Response> {
  const base = process.env.THEOREM_API_URL
  if (!base) {
    return problem(
      503,
      'theorem_unconfigured',
      'Theorem backend is not configured',
      'Set THEOREM_API_URL in .env (see .env.example).',
    )
  }
  const token = await resolveTheoremBearer(cookies)
  if (token instanceof Response) return token

  // Set on the base rather than resolved against it: a path starting `//`
  // would otherwise name another host and take the bearer there.
  const incoming = new URL(request.url)
  const target = new URL(base)
  target.pathname = incoming.pathname
  target.search = incoming.search

  const headers = new Headers(request.headers)
  for (const name of REQUEST_HEADERS_DROPPED) headers.delete(name)
  if (
    request.headers.has('range') ||
    incoming.pathname.startsWith('/api/media/')
  ) {
    // Keep byte-range and media responses uncompressed so upstream Content-Length
    // and Content-Range offsets match the streamed bytes verbatim.
    headers.set('accept-encoding', 'identity')
  }
  headers.set('authorization', `Bearer ${token}`)

  // Bun.serve closes a connection that is silent for 10 seconds: a run's event
  // stream waiting on the model (Theorem's keep-alive is also 10 seconds), or
  // a reply the authority takes longer than that to start. The SDK's timeout
  // and the request's abort signal bound the wait instead. srvx hands each
  // request its Bun server.
  ;(request as ServerRequest).runtime?.bun?.server.timeout(request, 0)

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      signal: request.signal,
      redirect: 'manual',
      // Required by undici when streaming a request body.
      ...(hasBody ? { duplex: 'half' } : {}),
    })
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 })
    return problem(
      502,
      'theorem_unreachable',
      'Theorem backend is unreachable',
      `${target.origin}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const upstreamEncoding = upstream.headers
    .get('content-encoding')
    ?.trim()
    .toLowerCase()
  const decodedByFetch = Boolean(
    upstreamEncoding && upstreamEncoding !== 'identity',
  )
  const hasTransferEncoding = upstream.headers.has('transfer-encoding')
  const contentType = upstream.headers.get('content-type') ?? ''
  const isEventStream = contentType.startsWith('text/event-stream')
  const isMediaOrPartial =
    upstream.status === 206 ||
    incoming.pathname.startsWith('/api/media/') ||
    /^(video|audio|image)\//i.test(contentType)

  const responseHeaders = new Headers(upstream.headers)
  for (const name of RESPONSE_HEADERS_DROPPED) responseHeaders.delete(name)
  // fetch() transparently decompresses gzip/br/deflate bodies while leaving the
  // compressed Content-Length header on upstream.headers. Drop Content-Length
  // whenever fetch may have decoded the body, when Transfer-Encoding was set,
  // or for non-media / SSE streams; keep it for uncompressed media and 206
  // partial responses so browsers can seek video reliably.
  if (
    !isMediaOrPartial ||
    decodedByFetch ||
    hasTransferEncoding ||
    isEventStream
  ) {
    responseHeaders.delete('content-length')
  }
  let body = upstream.body
  if (body && isEventStream) {
    body = endOnUpstreamError(body, incoming.pathname)
    responseHeaders.set('cache-control', 'no-cache, no-transform')
    responseHeaders.set('x-accel-buffering', 'no')
  }

  return new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  })
}

export const proxyHandlers = {
  GET: ({ request }: { request: Request }) => proxyToTheorem(request),
  POST: ({ request }: { request: Request }) => proxyToTheorem(request),
  PUT: ({ request }: { request: Request }) => proxyToTheorem(request),
  PATCH: ({ request }: { request: Request }) => proxyToTheorem(request),
  DELETE: ({ request }: { request: Request }) => proxyToTheorem(request),
}
