// SOURCING: none — TanStack Start server route over the guest session (server/guest-session.ts)
import { createFileRoute } from '@tanstack/react-router'
import { getCookie } from '@tanstack/react-start/server'
import {
  readGuestSession,
  startGuestSession,
  type GuestSessionDeps,
} from '@/server/guest-session'
import {
  hasActivePersonSession,
  readClaimedGuestWorkspace,
} from '@/server/theorem-auth'

const deps = (): GuestSessionDeps => ({
  env: process.env,
  fetch,
  production: process.env.NODE_ENV === 'production',
  isSignedIn: () => hasActivePersonSession(getCookie),
})

export const Route = createFileRoute('/api/guest/v1/session')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (await hasActivePersonSession(getCookie)) {
          const claimed = await readClaimedGuestWorkspace(getCookie)
          return Response.json(
            { guest: null, signedIn: true, ...(claimed && { claimed }) },
            { status: 200, headers: { 'cache-control': 'no-store' } },
          )
        }
        return readGuestSession(request, deps())
      },
      POST: ({ request }) => startGuestSession(request, deps()),
    },
  },
})
