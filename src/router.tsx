import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { getContext } from './integrations/tanstack-query/root-provider'
import { immersiveHostRewrite } from './lib/immersive/host-route'

export function getRouter() {
  const context = getContext()
  // An allowlisted host's `/` is its immersive publication (THEOREM_PUBLIC_HOSTS);
  // unset, the router keeps no rewrite at all.
  const rewrite = immersiveHostRewrite()

  const router = createTanStackRouter({
    routeTree,
    context,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    ...(rewrite && { rewrite }),
  })

  setupRouterSsrQueryIntegration({ router, queryClient: context.queryClient })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
