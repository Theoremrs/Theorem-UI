// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (media upload and asset bytes). The sibling generate.ts, this server's own route, is more specific and still answers its path.
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/media/v1/$')({
  server: { handlers: proxyHandlers },
})
