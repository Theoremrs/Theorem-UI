// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (connected-workspace resource resolve, reopen, preview, open and references)
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/resources/v1/$')({
  server: { handlers: proxyHandlers },
})
