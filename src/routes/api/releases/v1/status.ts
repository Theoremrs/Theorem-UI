// SOURCING: none — TanStack Start server route that delegates to the release status reader
import { createFileRoute } from '@tanstack/react-router'
import { releaseStatus } from '@/server/release-status'

export const Route = createFileRoute('/api/releases/v1/status')({
  server: {
    handlers: { GET: ({ request }) => releaseStatus(request) },
  },
})
