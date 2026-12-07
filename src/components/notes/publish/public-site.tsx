// SOURCING: ./site-graph for the graph; ./public-body for the page; Theorem's site search and graph over the published set (GET /api/publish/v1/public/site-search/{slug} and site-graph/{slug}). A signed-out reader of a published site: navigation, the page, and search and graph when the site has them on.
import { useCallback, useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'
import {
  getPublicSiteGraph,
  getPublicSitePage,
  searchPublicSite,
  sitePathOf,
} from '@/lib/theorem/notes-index/publish'
import type {
  NavigationItem,
  PublicPage,
  SiteGraphData,
  SiteSearchHit,
} from '@/lib/theorem/notes-index/publish'
import { PublicBody, PublicStatus, usePublicPage } from './public-body'
import { SiteGraph } from './site-graph'

/** The address of a page of the site. */
export const siteAddress = (slug: string, path: string) =>
  `/site/${encodeURIComponent(slug)}${path ? `/${path.split('/').map(encodeURIComponent).join('/')}` : ''}`

/** What the site's search finds for the query, asked of Theorem as it changes. */
function useSiteSearch(slug: string, query: string, on: boolean) {
  const [hits, setHits] = useState<SiteSearchHit[]>([])
  useEffect(() => {
    if (!on) return
    let current = true
    searchPublicSite(slug, query).then(
      (found) => current && setHits(found),
      () => current && setHits([]),
    )
    return () => {
      current = false
    }
  }, [slug, query, on])
  return on ? hits : []
}

type GraphState =
  | { state: 'loading' | 'missing' | 'failed' }
  | { state: 'ready'; graph: SiteGraphData }

/** The site's graph, read once it is opened. */
function useSiteGraph(slug: string, on: boolean): GraphState {
  const [loaded, setLoaded] = useState<{ slug: string; result: GraphState }>()
  useEffect(() => {
    if (!on) return
    let current = true
    getPublicSiteGraph(slug).then(
      (graph) => current && setLoaded({ slug, result: { state: 'ready', graph } }),
      (error: { statusCode?: number }) =>
        current &&
        setLoaded({
          slug,
          result: { state: error.statusCode === 404 ? 'missing' : 'failed' },
        }),
    )
    return () => {
      current = false
    }
  }, [slug, on])
  return loaded?.slug === slug ? loaded.result : { state: 'loading' }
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
  if (page && page !== site) setSite(page)
  const [query, setQuery] = useState('')
  const [graphOpen, setGraphOpen] = useState(false)
  const searching = !!site?.site?.search && query.trim() !== ''
  const hits = useSiteSearch(slug, query.trim(), searching)
  const showGraph = graphOpen && !!site?.site?.graph
  const graph = useSiteGraph(slug, showGraph)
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
        {showGraph ? (
          graph.state === 'ready' ? (
            <SiteGraph
              graph={graph.graph}
              onOpen={(p) => {
                setGraphOpen(false)
                onOpen(siteAddress(slug, p))
              }}
            />
          ) : (
            <PublicStatus state={graph.state} />
          )
        ) : page ? (
          <PublicBody page={page} where={where} onOpen={onOpen} />
        ) : (
          <PublicStatus state={loaded.state} />
        )}
      </main>
    </div>
  )
}
