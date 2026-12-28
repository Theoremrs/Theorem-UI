// SOURCING: platform WHATWG URL only; pure helper for describing OAuth consent redirect targets.

export type ConsentRedirectDestination =
  | { kind: 'missing' }
  | { kind: 'unreadable' }
  | { kind: 'https'; address: string }
  | { kind: 'http-loopback'; address: string }
  | { kind: 'http-insecure'; address: string }
  | { kind: 'app'; address: string }

const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'blob:',
  'vbscript:',
  'about:',
])

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function hasAuthorityUserinfo(raw: string, protocol: string): boolean {
  const afterScheme = raw.slice(protocol.length)
  if (!afterScheme.startsWith('//')) return false
  const authority = afterScheme.slice(2).split(/[/?#]/, 1)[0] ?? ''
  return authority.includes('@')
}

/**
 * Classifies the OAuth `redirect_uri` query parameter into what the consent
 * screen should name as the destination this request asks to send access to.
 *
 * Refuses to name a destination when the value is unparseable, carries user
 * credentials or a fragment, or uses a blocked scheme (`javascript:`, `data:`,
 * `file:`, `blob:`, `vbscript:`, `about:`).
 */
export function describeConsentRedirect(
  raw: string | null | undefined,
): ConsentRedirectDestination {
  if (!raw || !raw.trim()) return { kind: 'missing' }
  const trimmed = raw.trim()
  if (trimmed.includes('#')) return { kind: 'unreadable' }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { kind: 'unreadable' }
  }

  if (
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.hash !== '' ||
    hasAuthorityUserinfo(trimmed, parsed.protocol)
  ) {
    return { kind: 'unreadable' }
  }

  const scheme = parsed.protocol.toLowerCase()
  if (BLOCKED_SCHEMES.has(scheme)) return { kind: 'unreadable' }

  if (scheme === 'https:') {
    if (!parsed.host) return { kind: 'unreadable' }
    return { kind: 'https', address: `${scheme}//${parsed.host}` }
  }

  if (scheme === 'http:') {
    if (!parsed.host) return { kind: 'unreadable' }
    const address = `${scheme}//${parsed.host}`
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
      ? { kind: 'http-loopback', address }
      : { kind: 'http-insecure', address }
  }

  // Any other scheme (with or without `//`): scheme, host and path as written,
  // without the query string.
  const queryIndex = trimmed.indexOf('?')
  const withoutQuery =
    queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex)
  const rest = withoutQuery.slice(parsed.protocol.length)
  if (!rest || rest === '//') return { kind: 'unreadable' }
  return { kind: 'app', address: withoutQuery }
}
