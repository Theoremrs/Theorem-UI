// SOURCING: the WHATWG URL parser's pre-processing, which every browser applies to an `href` before it reads
// the scheme: leading and trailing C0 controls and spaces are stripped and tab and newline are removed
// anywhere, so `java\nscript:` and ` javascript:` are the `javascript:` scheme. The allowed set is the
// editor's own (`defaultValidateLink` takes http, https and mailto) plus `tel:`.
//
// A page can come from other people and agents, so an address in it is a thing to draw and to follow
// only when this says so: once, here, for every surface that draws or opens a link.

/** The schemes a link may open. Anything else is text. */
const ALLOWED_SCHEMES = new Set(['http', 'https', 'mailto', 'tel'])

/** C0 controls, space and DEL: what the URL parser drops before and inside an address. */
const IGNORED = /[\u0000-\u0020\u007f]/g

/**
 * The address to put in an `href`, or null when the link must stay text. Allowed: http, https, mailto and
 * tel addresses, and the app's own or relative addresses (`/notes/…`, `#heading`, `?q`, `page`); any other
 * scheme (`javascript:`, `data:`, `vbscript:`, `file:`…), however it is spelled, is refused.
 */
export function safeHref(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const address = value.trim()
  if (address === '') return null
  // What a browser reads as the scheme: with controls and spaces removed, the letters before the first colon,
  // as long as nothing that ends a scheme (`/`, `?`, `#`) comes first.
  const seen = address.replace(IGNORED, '')
  const colon = seen.indexOf(':')
  if (colon < 0) return address
  const scheme = seen.slice(0, colon)
  if (!/^[a-z][a-z0-9+.-]*$/i.test(scheme)) {
    // `/a:b`, `?x=1:2`, `#a:b`, `a/b:c` hold a colon but name no scheme: a relative address.
    return /[/?#]/.test(scheme) ? address : null
  }
  return ALLOWED_SCHEMES.has(scheme.toLowerCase()) ? address : null
}
