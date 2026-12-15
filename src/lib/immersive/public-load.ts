// SOURCING: TanStack Start's createIsomorphicFn (the read runs where the route
// loader runs) and its server response helpers; the server branch reads through
// src/server/publish-proxy's publicRead, the same credential-free forwarder the
// /api/publish/v1/public/* route uses in dev and on the Worker, so a server
// render and a browser read reach Theorem the same way: no cookie, no bearer,
// no session.
import { createIsomorphicFn } from '@tanstack/react-start'
import {
  isPublicationRevision,
  isPublicationSlug,
  publicProjectionPath,
  publicReadOf,
  readPublicProjection,
} from '@/lib/theorem/immersive-publication'
import type { PublicRead } from '@/lib/theorem/immersive-publication'
import { reachedByHost } from './host-route'

/** What the publication route renders: the read, the address it was asked for, and how it was reached. */
export type PublicationLoad = PublicRead & {
  slug: string
  /** The revision the address pins, when it pins one. */
  requested?: string
  /** Answered as an allowlisted host's own publication (host-route.ts), not at `/p/<slug>`. */
  byHost: boolean
  /** The host that decision was made for; present only when `byHost`. */
  host?: string
}

/** Theorem's answer as the server render reads it, and the page's own status. */
const readOnServer = async (slug: string, revision?: string) => {
  if (
    !isPublicationSlug(slug) ||
    (revision !== undefined && !isPublicationRevision(revision))
  ) {
    const missing: PublicRead = { state: 'missing' }
    await answerWith(missing)
    return missing
  }
  const { publicRead } = await import('@/server/publish-proxy')
  const response = await publicRead(
    new Request(
      new URL(publicProjectionPath(slug, revision), 'http://theorem.invalid'),
      { headers: { accept: 'application/json' } },
    ),
  )
  const raw = await response.text().catch(() => '')
  let body: unknown
  try {
    body = raw ? JSON.parse(raw) : undefined
  } catch {
    body = undefined
  }
  const read = publicReadOf(response.status, body)
  await answerWith(read)
  return read
}

/** The page answers 404 for a missing publication, and is never cached (C2, as notes). */
async function answerWith(read: PublicRead) {
  try {
    const { setResponseHeader, setResponseStatus } =
      await import('@tanstack/react-start/server')
    setResponseHeader('cache-control', 'no-store')
    if (read.state === 'missing') setResponseStatus(404)
    else if (read.state === 'failed') setResponseStatus(502)
  } catch {
    // Outside a request (a test calling the loader) there is no response to set.
  }
}

/** One read of a publication, wherever the route loader runs. */
export const readPublication = createIsomorphicFn()
  .server(readOnServer)
  .client((slug: string, revision?: string) =>
    readPublicProjection(slug, revision),
  )

/**
 * The route loader: `revision` pins the visitor to one revision of `slug`;
 * `host` is the host the request is at (host-route's `requestHost`).
 */
export async function loadPublication({
  slug,
  revision,
  host,
}: {
  slug: string
  revision?: string
  host: string
}): Promise<PublicationLoad> {
  const byHost = reachedByHost(host, slug)
  const requested = isPublicationRevision(revision) ? revision : undefined
  const read = await readPublication(slug, requested)
  return {
    ...read,
    slug,
    byHost,
    ...(byHost && { host }),
    ...(requested && { requested }),
  }
}
