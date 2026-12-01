// SOURCING: none — TanStack Start server route that delegates to the publish proxy
import { createFileRoute } from '@tanstack/react-router'
import { publishHandler } from '@/server/publish-proxy'

export const Route = createFileRoute('/api/publish/v1/$')({
  server: {
    handlers: {
      GET: publishHandler,
      POST: publishHandler,
      PUT: publishHandler,
      PATCH: publishHandler,
      DELETE: publishHandler,
    },
  },
})
