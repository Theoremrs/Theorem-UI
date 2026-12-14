import { createFileRoute } from '@tanstack/react-router'
import { forwardGenerations } from '@/server/generations-proxy'

export const Route = createFileRoute('/api/generations/v1/$')({
  server: { handlers: { GET: forwardGenerations, POST: forwardGenerations } },
})
