// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (canonical feature tracker, dual assessment, and observations)
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/tracker/v1/$')({
  server: { handlers: proxyHandlers },
})
