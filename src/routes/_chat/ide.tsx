import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * Normalize a legacy `/ide` redirect target into a safe, same-origin `/code`
 * location preserving supported query parameters and fragment (CODE-01, AC-01).
 */
export function legacyIdeRedirectLocation(location: {
  search?: Record<string, unknown>
  hash?: string
}) {
  const hash =
    typeof location.hash === 'string' && location.hash.length > 0
      ? location.hash.replace(/^#/, '')
      : undefined
  const search =
    location.search &&
    typeof location.search === 'object' &&
    !Array.isArray(location.search)
      ? location.search
      : undefined
  return {
    to: '/code' as const,
    ...(search && Object.keys(search).length > 0 ? { search } : {}),
    ...(hash !== undefined ? { hash } : {}),
    replace: true,
  }
}

// Compatibility alias for legacy `/ide` deep links: resolves cleanly to `/code`
// without redirect loops, preserving query, fragment, history, and auth.
export const Route = createFileRoute('/_chat/ide')({
  beforeLoad: ({ location }) => {
    throw redirect(legacyIdeRedirectLocation(location))
  },
  component: () => null,
})
