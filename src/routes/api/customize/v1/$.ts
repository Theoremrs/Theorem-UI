// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy
// for native /api/customize/v1/* endpoints (dispatch, instances, bundles, activations, settings).
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/customize/v1/$')({
  server: { handlers: proxyHandlers },
})
