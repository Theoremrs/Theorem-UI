// SOURCING: none — TanStack Start server route forwarding `/api/media/v1/generate`
// directly to the native Core media authority (`theorem_media::post_generate`) so
// caller-saved OpenRouter/OpenAI keys and durable `asset:sha256:...` persistence
// are used consistently across Spaces, Mixed Artifacts, and chat.
import { createFileRoute } from '@tanstack/react-router'
import { proxyHandlers } from '@/server/theorem-proxy'

export const Route = createFileRoute('/api/media/v1/generate')({
  server: { handlers: proxyHandlers },
})
