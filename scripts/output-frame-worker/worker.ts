import { BOOTSTRAP_HTML } from '@nteract/output-frame/bootstrap'
import { outputFramePolicy } from '#/server/desktop/blocks/csp'
import {
  OUTPUT_FRAME_BOOTSTRAP_PATH,
  OUTPUT_FRAME_PERMISSIONS,
  SECURITY_HEADERS,
} from '#/server/desktop/blocks/output-frame-contract'

function appOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    const httpsOrigin = url.protocol === 'https:'
    const localOrigin = loopback && url.protocol === 'http:'
    if (
      value === url.origin &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(url.hostname) &&
      (httpsOrigin || localOrigin)
    ) return url.origin
  } catch {
    return
  }
}

export default {
  fetch(request: Request, env: { APP_ORIGIN?: string }): Response {
    const url = new URL(request.url)
    const origin = appOrigin(env.APP_ORIGIN)
    const headers = new Headers(SECURITY_HEADERS)
    const empty = (status: number) => new Response(null, { status, headers })
    if (!origin || origin === url.origin) return empty(503)
    if (
      url.pathname !== OUTPUT_FRAME_BOOTSTRAP_PATH &&
      url.pathname !== OUTPUT_FRAME_BOOTSTRAP_PATH.slice(0, -1)
    ) return empty(404)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('allow', 'GET, HEAD')
      return empty(405)
    }
    headers.set('content-type', 'text/html; charset=utf-8')
    headers.set('content-security-policy', outputFramePolicy(origin))
    headers.set('permissions-policy', OUTPUT_FRAME_PERMISSIONS)
    return new Response(
      request.method === 'HEAD' ? null : BOOTSTRAP_HTML,
      { headers },
    )
  },
}
