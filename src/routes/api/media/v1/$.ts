// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (durable media generation, editing, and content-addressed asset serving)
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/media/v1/$')({
  server: { handlers: proxyHandlers },
})
