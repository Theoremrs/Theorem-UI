// SOURCING: fuzzysort (already the app's fuzzy matcher) for search over the published pages; ./site-graph for the graph; ./public-body for the page. A signed-out reader of a published site: navigation, the page, and search and graph when the site has them on.
import fuzzysort from 'fuzzysort'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Input } from '@/components/ui/input'
import {
  getPublicSitePage,
  navigationPages,
  sitePathOf,
} from '@/lib/theorem/notes-index/publish'
import type {
  NavigationItem,
  PublicPage,
} from '@/lib/theorem/notes-index/publish'
import { PublicBody, PublicStatus, usePublicPage } from './public-body'
import { SiteGraph } from './site-graph'

/** The address of a page of the site. */
export const siteAddress = (slug: string, path: string) =>
  `/site/${encodeURIComponent(slug)}${path ? `/${path.split('/').map(encodeURIComponent).join('/')}` : ''}`

/** Every published page, read once something needs them all (search, graph). */
function useEveryPage(
  slug: string,
  navigation: NavigationItem[],
  wanted: boolean,
) {
  const [pages, setPages] = useState<ReadonlyMap<string, PublicPage>>(new Map())
  const list = useMemo(() => navigationPages(navigation), [navigation])
  useEffect(() => {
    if (!wanted) return
    let current = true
    Promise.all(
      list.map((item) =>
        getPublicSitePage(slug, item.path).then(
          (page) => [item.path, page] as const,
          () => undefined,
        ),
      ),
    ).then((found) => {
      if (current) setPages(new Map(found.filter((f) => f !== undefined)))
    })
    return () => {
      current = false
    }
  }, [slug, list, wanted])
  return pages
}

function Navigation({
  slug,
  items,
  current,
  onOpen,
}: {
  slug: string
  items: NavigationItem[]
  current: string
  onOpen: (address: string) => void
}) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {items.map((item) => (
        <li key={`${item.path}/${item.title}`}>
          {item.children?.length ? (
            <>
              <span className="font-medium text-muted-foreground">
                {item.title}
              </span>
              <div className="pl-3">
                <Navigation
                  slug={slug}
                  items={item.children}
                  current={current}
                  onOpen={onOpen}
                />
              </div>
            </>
          ) : (
            <a
              href={siteAddress(slug, item.path)}
              aria-current={item.path === current ? 'page' : undefined}
              className="aria-[current=page]:font-medium"
              onClick={(event) => {
                event.preventDefault()
                onOpen(siteAddress(slug, item.path))
              }}
            >
              {item.title}
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

export function PublicSite({
  slug,
  path,
  onOpen,
}: {
  slug: string
  path: string
  onOpen: (address: string) => void
}) {
  const loaded = usePublicPage(`${slug}/${path}`, () =>
    getPublicSitePage(slug, path),
  )
  const page = loaded.state === 'ready' ? loaded.page : undefined
  // The navigation and flags belong to the site, so they stay while a page loads.
  const [site, setSite] = useState<PublicPage>()
  useEffect(() => {
    if (page) setSite(page)
  }, [page])
  const [query, setQuery] = useState('')
  const [graphOpen, setGraphOpen] = useState(false)
  const searching = !!site?.site?.search && query.trim() !== ''
  const every = useEveryPage(
    slug,
    site?.navigation ?? [],
    searching || (!!site?.site?.graph && graphOpen),
  )
  const hits = useMemo(
    () =>
      searching
        ? fuzzysort
            .go(
              query,
              [...every].map(([p, pg]) => ({
                path: p,
                title: pg.title,
                text: pg.markdown,
              })),
              { keys: ['title', 'text'], limit: 12 },
            )
            .map((r) => r.obj)
        : [],
    [searching, query, every],
  )
  const where = useCallback(
    (href: string) => siteAddress(slug, sitePathOf(href, slug)),
    [slug],
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl gap-8 px-4 py-8">
      <aside className="flex w-56 shrink-0 flex-col gap-3">
        <a
          href={siteAddress(slug, '')}
          className="font-heading text-lg font-semibold"
          onClick={(event) => {
            event.preventDefault()
            onOpen(siteAddress(slug, ''))
          }}
        >
          {site?.site?.title ?? slug}
        </a>
        {site?.site?.search && (
          <Input
            type="search"
            aria-label="Search"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {searching ? (
          <ul aria-label="Results" className="flex flex-col gap-1 text-sm">
            {hits.map((hit) => (
              <li key={hit.path}>
                <a
                  href={siteAddress(slug, hit.path)}
                  onClick={(event) => {
                    event.preventDefault()
                    setQuery('')
                    onOpen(siteAddress(slug, hit.path))
                  }}
                >
                  {hit.title}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <Navigation
            slug={slug}
            items={site?.navigation ?? []}
            current={path}
            onOpen={onOpen}
          />
        )}
        {site?.site?.graph && (
          <button
            type="button"
            className="text-left text-sm underline"
            aria-pressed={graphOpen}
            onClick={() => setGraphOpen((open) => !open)}
          >
            Graph
          </button>
        )}
      </aside>
      <main className="min-w-0 flex-1">
        {graphOpen && site?.site?.graph ? (
          <SiteGraph
            slug={slug}
            pages={every}
            onOpen={(p) => {
              setGraphOpen(false)
              onOpen(siteAddress(slug, p))
            }}
          />
        ) : page ? (
          <PublicBody page={page} where={where} onOpen={onOpen} />
        ) : (
          <PublicStatus state={loaded.state} />
        )}
      </main>
    </div>
  )
}
