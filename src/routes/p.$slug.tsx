// SOURCING: @tanstack/react-router file route outside the _chat layout (no
// sign-in gate, none of the app shell), server-rendered: its loader reads the
// public projection (lib/immersive/public-load: on the server through the same
// credential-free forwarder as /api/publish/v1/public/*), so the page's HTML
// already holds its title, description and fallback text. `?revision=` pins
// the revision a visitor loaded.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { PublicationPage } from '@/components/immersive/publication-page'
import {
  HOST_NAME_META,
  HOST_SLUG_META,
  requestHost,
} from '@/lib/immersive/host-route'
import { loadPublication } from '@/lib/immersive/public-load'
import type { PublicationLoad } from '@/lib/immersive/public-load'
import { isPublicationRevision } from '@/lib/immersive/publication-ids'

type PublicationSearch = { revision?: string }

/** The route's head: what a reader, a crawler and a link preview see before any script. */
export function publicationHead(load: PublicationLoad | undefined) {
  if (!load || load.state !== 'ready')
    return {
      meta: [
        {
          title:
            load?.state === 'failed'
              ? 'Publication unavailable'
              : 'Nothing is published here',
        },
        { name: 'robots', content: 'noindex' },
      ],
    }
  const { title, description } = load.projection
  return {
    meta: [
      { title },
      { name: 'description', content: description },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      // The browser routes this host's `/` as the server did, and only on
      // the host it was decided for (host-route.ts).
      ...(load.byHost && load.host
        ? [
            { name: HOST_SLUG_META, content: load.slug },
            { name: HOST_NAME_META, content: load.host },
          ]
        : []),
    ],
  }
}

export const Route = createFileRoute('/p/$slug')({
  ssr: true,
  validateSearch: (search: Record<string, unknown>): PublicationSearch =>
    isPublicationRevision(search.revision) ? { revision: search.revision } : {},
  loaderDeps: ({ search }) => ({ revision: search.revision }),
  loader: async ({ params, deps }) =>
    loadPublication({
      slug: params.slug,
      revision: deps.revision,
      host: await requestHost(),
    }),
  head: ({ loaderData }) => publicationHead(loaderData),
  component: PublicationRoute,
})

function PublicationRoute() {
  const load = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  const open = useCallback(
    (revision: string, replace: boolean) =>
      void navigate({
        search: { revision },
        replace,
        hash: replace ? true : undefined,
      }),
    [navigate],
  )
  const onPin = useCallback((revision: string) => open(revision, true), [open])
  const onOpenRevision = useCallback(
    (revision: string) => open(revision, false),
    [open],
  )
  return (
    <PublicationPage
      load={load}
      onPin={onPin}
      onOpenRevision={onOpenRevision}
      currentHref={load.byHost ? '/' : `/p/${load.slug}`}
    />
  )
}
