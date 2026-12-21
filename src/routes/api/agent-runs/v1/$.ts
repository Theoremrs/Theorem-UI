// SOURCING: none — TanStack Start server route that delegates to the Theorem proxy (durable LangGraph agent run lifecycle)
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/agent-runs/v1/$')({
  server: { handlers: proxyHandlers },
})
