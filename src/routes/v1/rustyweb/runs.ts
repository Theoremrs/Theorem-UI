import { createFileRoute } from '@tanstack/react-router'
import { proxyToTheorem } from '@/server/theorem-proxy'

export const Route = createFileRoute('/v1/rustyweb/runs')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const response = await proxyToTheorem(request)
        response.headers.set('Cache-Control', 'no-store')
        return response
      },
    },
  },
})
