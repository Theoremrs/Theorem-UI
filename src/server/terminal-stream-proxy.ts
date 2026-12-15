// SOURCING: mirrors src/server/dictation-proxy.ts using crossws's
// createWebSocketProxy and h3's defineWebSocketHandler over the same OAuth
// session the fetch proxy reads. Upgrades same-origin terminal stream
// WebSockets and dials Theorem's `/api/environment/v1/workspaces/:ws/terminal/stream`
// with the person's bearer token (never exposed to the browser).
import { createWebSocketProxy } from 'crossws'
import { defineWebSocketHandler } from 'nitro/h3'
import type { CookieSerializeOptions } from 'cookie-es'
import { oauthConfigured, personBearer } from './theorem-auth'

const STREAM_PATH = /^\/api\/environment\/v1\/workspaces\/[A-Za-z0-9._%-]+\/terminal\/stream$/

function upstreamTarget(requestUrl: string): string | undefined {
  const base = process.env.THEOREM_API_URL
  if (!base) return undefined
  const incoming = new URL(requestUrl, 'http://localhost')
  if (!STREAM_PATH.test(incoming.pathname)) return undefined
  const url = new URL(base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = incoming.pathname
  url.search = ''
  return url.toString()
}

function cookieJar(request: Request) {
  const header = request.headers.get('cookie') ?? ''
  const jar = new Map<string, string>()
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    jar.set(
      part.slice(0, eq).trim(),
      decodeURIComponent(part.slice(eq + 1).trim()),
    )
  }
  const writes: Array<{
    name: string
    value: string
    options?: CookieSerializeOptions
  }> = []
  return {
    jar: {
      read: (name: string) => jar.get(name),
      write: (
        name: string,
        value: string,
        options?: CookieSerializeOptions,
      ) => {
        writes.push({ name, value, options })
      },
    },
    writes,
  }
}

function setCookieValue(write: {
  name: string
  value: string
  options?: CookieSerializeOptions
}): string {
  const opts = write.options ?? {}
  const parts = [`${write.name}=${encodeURIComponent(write.value)}`]
  if (opts.maxAge !== undefined)
    parts.push(`Max-Age=${Math.floor(Number(opts.maxAge))}`)
  if (opts.expires instanceof Date)
    parts.push(`Expires=${opts.expires.toUTCString()}`)
  parts.push(`Path=${typeof opts.path === 'string' ? opts.path : '/'}`)
  if (opts.httpOnly) parts.push('HttpOnly')
  if (opts.secure) parts.push('Secure')
  if (opts.sameSite) parts.push(`SameSite=${String(opts.sameSite)}`)
  return parts.join('; ')
}

async function connectionBearer(request: Request): Promise<{
  token: string | undefined
  setCookie: string[]
}> {
  if (!oauthConfigured())
    return { token: process.env.THEOREM_API_TOKEN || undefined, setCookie: [] }
  const { jar, writes } = cookieJar(request)
  const token = await personBearer(jar)
  return { token, setCookie: writes.map(setCookieValue) }
}

const proxy = createWebSocketProxy({
  target: (peer) => {
    const target = peer.context.upstream as string | undefined
    if (!target) throw new Error('Terminal stream target is not configured')
    return target
  },
  headers: (peer) => ({
    authorization: `Bearer ${peer.context.bearer as string}`,
  }),
  // Interactive terminals stay idle between commands; keep the socket alive.
  clientIdleTimeout: 0,
})

export default defineWebSocketHandler({
  ...proxy,
  upgrade: async (request) => {
    const upstream = upstreamTarget(request.url)
    if (!upstream) {
      return new Response('Invalid terminal stream workspace path', {
        status: 400,
      })
    }
    const { token, setCookie } = await connectionBearer(request)
    const headers = new Headers()
    for (const value of setCookie) headers.append('set-cookie', value)
    if (!token) {
      return new Response('Sign in to Theorem to connect a terminal stream', {
        status: 401,
        headers,
      })
    }
    const proxied = await proxy.upgrade?.(request)
    if (proxied instanceof Response) return proxied
    const merged = new Headers(proxied?.headers)
    for (const [name, value] of headers) merged.append(name, value)
    return {
      ...proxied,
      headers: merged,
      context: { ...proxied?.context, bearer: token, upstream },
    }
  },
})
