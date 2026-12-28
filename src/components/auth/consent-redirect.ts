// SOURCING: platform WHATWG URL only; pure helper for describing OAuth consent redirect targets.

export type ConsentRedirectDestination =
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'https'; address: string }
  | { kind: 'http-loopback'; address: string }
  | { kind: 'http-insecure'; address: string }
  | { kind: 'app'; address: string }

// Matches Better Auth's `NON_PRIVATE_USE_SCHEMES` (other than `http:` / `https:`)
// so remote network, mail, script, and browser-internal schemes are never
// described as a local device app.
const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'blob:',
  'vbscript:',
  'about:',
  'ftp:',
  'ws:',
  'wss:',
  'mailto:',
  'view-source:',
])

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const EMBEDDED_WHITESPACE_OR_CONTROL = /[\s\p{Cc}]/u

function extractRawHost(rawAuthority: string): string | null {
  if (!rawAuthority) return null
  if (rawAuthority.startsWith('[')) {
    const close = rawAuthority.indexOf(']')
    if (close === -1) return null
    const rest = rawAuthority.slice(close + 1)
    if (rest !== '' && !/^:\d*$/.test(rest)) return null
    return rawAuthority.slice(0, close + 1)
  }
  const colon = rawAuthority.indexOf(':')
  if (colon === -1) return rawAuthority
  const rest = rawAuthority.slice(colon + 1)
  if (!/^\d*$/.test(rest)) return null
  return rawAuthority.slice(0, colon)
}

/**
 * Classifies the OAuth `redirect_uri` query parameter(s) from the text as
 * written rather than relying on WHATWG URL parser repairs.
 *
 * Refuses to name a destination when more than one `redirect_uri` value is
 * present, when whitespace/control characters, userinfo, fragments, backslashes
 * before the query, malformed `http:`/`https:` syntax, disguised loopback host
 * spellings, empty custom-scheme hosts, or blocked schemes appear.
 */
export function describeConsentRedirect(
  raw: string | ReadonlyArray<string> | null | undefined,
): ConsentRedirectDestination {
  let single: string | null | undefined
  if (Array.isArray(raw)) {
    if (raw.length === 0) return { kind: 'missing' }
    if (raw.length > 1) return { kind: 'unreadable' }
    single = raw[0]
  } else {
    single = raw as string | null | undefined
  }

  if (!single || !single.trim()) return { kind: 'missing' }
  const trimmed = single.trim()
  if (EMBEDDED_WHITESPACE_OR_CONTROL.test(trimmed)) {
    return { kind: 'unreadable' }
  }
  if (trimmed.includes('#')) return { kind: 'unreadable' }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { kind: 'unreadable' }
  }

  if (parsed.username !== '' || parsed.password !== '' || parsed.hash !== '') {
    return { kind: 'unreadable' }
  }

  const scheme = parsed.protocol.toLowerCase()
  if (BLOCKED_SCHEMES.has(scheme)) return { kind: 'unreadable' }

  const queryIndex = trimmed.indexOf('?')
  const beforeQuery = queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex)

  if (scheme === 'https:' || scheme === 'http:') {
    // Require literal `scheme://` as written and forbid backslashes anywhere
    // before the query string so parser repairs cannot hide the destination.
    if (!/^https?:\/\//i.test(beforeQuery)) return { kind: 'unreadable' }
    if (beforeQuery.includes('\\')) return { kind: 'unreadable' }

    const afterSlashes = beforeQuery.slice(scheme.length + 2)
    const slashIndex = afterSlashes.indexOf('/')
    const rawAuthority =
      slashIndex === -1 ? afterSlashes : afterSlashes.slice(0, slashIndex)
    if (
      !rawAuthority ||
      rawAuthority.includes('@') ||
      rawAuthority.includes('\\')
    ) {
      return { kind: 'unreadable' }
    }
    const rawHost = extractRawHost(rawAuthority)
    if (!rawHost || !parsed.host) return { kind: 'unreadable' }

    const rawHostLower = rawHost.toLowerCase()
    const parsedHostLower = parsed.hostname.toLowerCase()
    const address = `${scheme}//${parsed.host}`

    if (scheme === 'https:') {
      return { kind: 'https', address }
    }

    // "This computer" only when the host as written is literally `localhost`,
    // `127.0.0.1`, or `[::1]`. Numeric, percent-encoded, or trailing-dot
    // spellings that normalize to a loopback host are treated as unreadable.
    if (LOOPBACK_HOSTS.has(rawHostLower)) {
      return { kind: 'http-loopback', address }
    }
    if (
      LOOPBACK_HOSTS.has(parsedHostLower) ||
      parsedHostLower === 'localhost.'
    ) {
      return { kind: 'unreadable' }
    }
    return { kind: 'http-insecure', address }
  }

  // Any other scheme (with or without `//`): scheme, host and path as written,
  // without the query string.
  const rest = beforeQuery.slice(parsed.protocol.length)
  if (!rest || rest === '//') return { kind: 'unreadable' }
  if (rest.startsWith('//')) {
    const rawAuthority = rest.slice(2).split('/', 1)[0] ?? ''
    if (!rawAuthority || rawAuthority.includes('@') || !parsed.host) {
      return { kind: 'unreadable' }
    }
  }
  return { kind: 'app', address: beforeQuery }
}
