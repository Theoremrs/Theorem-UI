import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/v1/rustyweb/operations')({
  server: { handlers: { GET: proxyHandlers.GET, POST: proxyHandlers.POST } },
})
