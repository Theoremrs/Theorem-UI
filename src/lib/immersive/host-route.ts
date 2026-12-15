// SOURCING: TanStack Router's location rewrite (RouterOptions.rewrite, the
// documented hook for host-based routing: `input` maps the address a person
// sees to the route that answers it, `output` maps it back) and TanStack
// Start's createIsomorphicFn, so the server reads the allowlist from its
// environment and the browser reads the decision the server rendered.
//
// On an allowlisted host (src/server/public-hosts.ts), `/` is answered by the
// immersive route for that host's slug, `/p/<slug>`, while the address stays
// `/`. Nothing is redirected and no cookie is set; every other path on that
// host, and every path on every other host, routes as before. Because `output`
// maps `/p/<slug>` back to `/` on its own host, a request for `/p/<slug>` on
// that host is answered with the router's usual canonical redirect to `/`; a
// different slug's `/p/` page on that host is untouched.
import { createIsomorphicFn } from '@tanstack/react-start'
import type { LocationRewrite } from '@tanstack/react-router'
import { configuredPublicHosts, resolvePublicHost } from '@/server/public-hosts'
import { isPublicationSlug, publicationPath } from './publication-ids'

/**
 * Rendered in the page head only when the server, reading the allowlist for
 * the request's own host, answered that host's publication, so the browser
 * routes its first address exactly as the server did. The pair names the slug
 * the page already shows and the host it was decided for; nothing else.
 */
export const HOST_SLUG_META = 'theorem:immersive-host'
export const HOST_NAME_META = 'theorem:immersive-hostname'

const metaContent = (name: string) =>
  document.querySelector(`meta[name="${name}"]`)?.getAttribute('content')

/**
 * The slug the server decided `host` routes `/` to, read from the document it
 * rendered, or null. A decision rendered for another host is never applied.
 */
export function documentHostSlug(host: string): string | null {
  if (typeof document === 'undefined') return null
  const slug = metaContent(HOST_SLUG_META)
  if (!isPublicationSlug(slug)) return null
  const decidedFor = metaContent(HOST_NAME_META)
  return decidedFor && decidedFor === host ? slug : null
}

/** The slug `host` routes `/` to, or null: the allowlist on the server, the rendered decision in the browser. */
export const hostSlug = createIsomorphicFn()
  .server((host: string): string | null =>
    resolvePublicHost(configuredPublicHosts(), host),
  )
  .client((host: string): string | null => documentHostSlug(host))

/** Whether any host may route here at all; without one the router keeps no rewrite. */
export const hostRoutingConfigured = createIsomorphicFn()
  .server((): boolean => configuredPublicHosts().size > 0)
  .client((): boolean => documentHostSlug(window.location.host) !== null)

/**
 * The host this request (or this browser) is at. Outside a request, as in a
 * test calling a loader, there is none, so nothing is routed by host.
 */
export const requestHost = createIsomorphicFn()
  .server(async (): Promise<string> => {
    try {
      const { getRequestUrl } = await import('@tanstack/react-start/server')
      return getRequestUrl().host
    } catch {
      return ''
    }
  })
  .client(async (): Promise<string> => window.location.host)

/** The rewrite pair for one way of naming a host's slug. */
export function hostRewrite(
  slugFor: (host: string) => string | null,
): LocationRewrite {
  return {
    input: ({ url }) => {
      if (url.pathname !== '/') return undefined
      const slug = slugFor(url.host)
      if (!slug) return undefined
      url.pathname = publicationPath(slug)
      return url
    },
    output: ({ url }) => {
      const slug = slugFor(url.host)
      if (!slug || url.pathname !== publicationPath(slug)) return undefined
      url.pathname = '/'
      return url
    },
  }
}

/** The router's rewrite, or undefined where no host is configured. */
export function immersiveHostRewrite(): LocationRewrite | undefined {
  return hostRoutingConfigured() ? hostRewrite(hostSlug) : undefined
}

/**
 * Whether `slug`'s route answers as `host`'s own publication. Decided by the
 * host the request is at, never by the path: a path such as `/P/slug` or
 * `/p/%73lug` reaches the same route on any host, and must not make Theorem's
 * own host present a publisher's page as its root.
 */
export function reachedByHost(host: string, slug: string): boolean {
  return host !== '' && hostSlug(host) === slug
}
