// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (media upload and asset bytes). Everything under this path, generate included, is the engine's own: the web makes no image of its own.
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/media/v1/$')({
  server: { handlers: proxyHandlers },
})
