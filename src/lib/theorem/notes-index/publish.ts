// SOURCING: theoremJson (the SDK passthrough for routes the vendored SDK has no client for yet) and mutate (CSRF and idempotency, as every other write), against the Publishing contract of docs/plans/notes-port/contracts.md (/api/publish/v1). One function per route; when the SDK is regenerated, these callers switch to its methods and nothing else moves.
import { mutate, theorem } from '@/lib/theorem/client'
import { readTheoremJson, theoremJson } from '@/lib/theorem/passthrough'

const BASE = '/api/publish/v1'

/** A note's entry id, the way the Files API names it. */
export const noteEntryId = (documentId: string) =>
  documentId.startsWith('doc:') ? documentId : `doc:${documentId}`

export type ShareObject = { entryId: string; title: string }

export type Share = {
  shareId: string
  url: string
  objects: ShareObject[]
}

/** One thing a shared object links to, offered for the share's include list. */
export type ShareReference = {
  entryId: string
  title: string
  path?: string
}

type WireObject = { entry_id: string; title?: string; path?: string }

const toObject = (wire: WireObject | string): ShareObject =>
  typeof wire === 'string'
    ? { entryId: wire, title: wire }
    : {
        entryId: wire.entry_id,
        title: wire.title ?? wire.path ?? wire.entry_id,
      }

type WireShare = { share_id: string; url: string; objects?: WireObject[] }

const toShare = (wire: WireShare): Share => ({
  shareId: wire.share_id,
  url: wire.url,
  objects: (wire.objects ?? []).map(toObject),
})

/** Shares `objectIds` read-only, with the referenced objects named in `include` as part of it. */
export async function createShare(
  objectIds: readonly string[],
  include: readonly string[] = [],
): Promise<Share> {
  return toShare(
    await mutate((headers) =>
      theoremJson<WireShare>(`${BASE}/shares`, {
        method: 'POST',
        headers,
        body: { object_ids: objectIds, include },
      }),
    ),
  )
}

/** Changes what a share carries, keeping its link: the fields of the create body, each optional. */
export async function updateShare(
  shareId: string,
  changes: { objectIds?: readonly string[]; include?: readonly string[] },
): Promise<Share> {
  return toShare(
    await mutate((headers) =>
      theoremJson<WireShare>(`${BASE}/shares/${encodeURIComponent(shareId)}`, {
        method: 'PATCH',
        headers,
        body: {
          ...(changes.objectIds && { object_ids: changes.objectIds }),
          ...(changes.include && { include: changes.include }),
        },
      }),
    ),
  )
}

/** What the shared objects link to, for the dialog's include-or-trim step. */
export async function shareReferences(
  shareId: string,
): Promise<ShareReference[]> {
  const wire = await theoremJson<{
    references?: WireObject[]
    objects?: WireObject[]
  }>(`${BASE}/shares/${encodeURIComponent(shareId)}/references`)
  return (wire.references ?? wire.objects ?? []).map((reference) => ({
    ...toObject(reference),
    path: typeof reference === 'string' ? undefined : reference.path,
  }))
}

/** Revokes the share; objects included only through it stop being readable. */
export async function revokeShare(shareId: string): Promise<void> {
  await mutate((headers) =>
    theoremJson<void>(`${BASE}/shares/${encodeURIComponent(shareId)}`, {
      method: 'DELETE',
      headers,
    }),
  )
}

export type SiteSettings = {
  title: string
  slug: string
  /** Vault path of the home note. */
  home: string
  /** Folders (`Folder/`) and notes (`Note.md`) published, as vault paths. */
  entries: string[]
  navigation: 'folders' | 'explicit'
  search: boolean
  graph: boolean
}

export const EMPTY_SITE: SiteSettings = {
  title: '',
  slug: '',
  home: '',
  entries: [],
  navigation: 'folders',
  search: true,
  graph: true,
}

/** The site settings, or the empty ones before a site exists. */
export async function getSite(): Promise<SiteSettings> {
  try {
    const site = await theoremJson<Partial<SiteSettings>>(`${BASE}/site`)
    return { ...EMPTY_SITE, ...site }
  } catch (error) {
    if (
      error instanceof Error &&
      (error as { statusCode?: number }).statusCode === 404
    )
      return EMPTY_SITE
    throw error
  }
}

export async function putSite(site: SiteSettings): Promise<SiteSettings> {
  const saved = await mutate((headers) =>
    theoremJson<Partial<SiteSettings> | undefined>(`${BASE}/site`, {
      method: 'PUT',
      headers,
      body: site,
    }),
  )
  return { ...site, ...saved }
}

/** One page in a publication plan. */
export type PlanPage = { path: string; title: string }

export type PublicationPlan = {
  planId: string
  added: PlanPage[]
  changed: PlanPage[]
  removed: PlanPage[]
}

type WirePage = string | { path: string; title?: string }

const toPage = (wire: WirePage): PlanPage =>
  typeof wire === 'string'
    ? { path: wire, title: wire }
    : { path: wire.path, title: wire.title ?? wire.path }

/** What publishing now would add, change and remove; nothing is published. */
export async function planPublication(): Promise<PublicationPlan> {
  const wire = await mutate((headers) =>
    theoremJson<{
      plan_id: string
      added?: WirePage[]
      changed?: WirePage[]
      removed?: WirePage[]
    }>(`${BASE}/site/plans`, { method: 'POST', headers }),
  )
  return {
    planId: wire.plan_id,
    added: (wire.added ?? []).map(toPage),
    changed: (wire.changed ?? []).map(toPage),
    removed: (wire.removed ?? []).map(toPage),
  }
}

/** Publishes exactly the plan that was shown. */
export async function publishPlan(planId: string): Promise<void> {
  await mutate((headers) =>
    theoremJson<unknown>(`${BASE}/site/publications`, {
      method: 'POST',
      headers,
      body: { plan_id: planId },
    }),
  )
}

export type PublicLink = { href: string; published: boolean }

/** One entry of a site's navigation, with the pages under a folder nested. */
export type NavigationItem = {
  title: string
  path: string
  children?: NavigationItem[]
}

export type PublicPage = {
  title: string
  html: string
  markdown: string
  links: PublicLink[]
  navigation: NavigationItem[]
  /** What the site has on; a page read from a Theorem that does not say has neither. */
  site?: { title?: string; search?: boolean; graph?: boolean }
}

type WirePublicPage = Partial<PublicPage> & { title: string }

const toPublicPage = (wire: WirePublicPage): PublicPage => ({
  title: wire.title,
  html: wire.html ?? '',
  markdown: wire.markdown ?? '',
  links: wire.links ?? [],
  navigation: wire.navigation ?? [],
  site: wire.site,
})

/** A public read: no session, no CSRF, nothing of the signed-in app. */
async function publicJson<T>(path: string): Promise<T> {
  const response = await window.fetch(
    new URL(`${BASE}/public/${path}`, window.location.origin).toString(),
    {
      headers: { Accept: 'application/json' },
    },
  )
  return readTheoremJson<T>(response)
}

const publicRead = async (path: string): Promise<PublicPage> =>
  toPublicPage(await publicJson<WirePublicPage>(path))

export const getPublicShare = (shareId: string, entryId: string) =>
  publicRead(
    `shares/${encodeURIComponent(shareId)}/${encodeURIComponent(entryId)}`,
  )

/** A page of a published site; an empty path is its home. */
export const getPublicSitePage = (slug: string, path: string) =>
  publicRead(
    `sites/${encodeURIComponent(slug)}/${path
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/')}`,
  )

export type SiteSearchHit = {
  path: string
  title: string
  snippet: string
  score: number
}

/** The published pages that match, searched by Theorem over the published set only. */
export const searchPublicSite = async (slug: string, query: string) =>
  (
    await publicJson<{ results: SiteSearchHit[] }>(
      `site-search/${encodeURIComponent(slug)}?q=${encodeURIComponent(query)}`,
    )
  ).results

export type SiteGraphData = {
  nodes: { path: string; title: string }[]
  links: { from: string; to: string }[]
}

/** The published pages and the links between them, as Theorem draws them. */
export const getPublicSiteGraph = (slug: string) =>
  publicJson<SiteGraphData>(`site-graph/${encodeURIComponent(slug)}`)

const stripMarkdown = (path: string) => path.replace(/\.md$/i, '')

/** The in-site path a published link names, whatever form the server wrote it in. */
export function sitePathOf(href: string, slug: string): string {
  let path = href.split('#')[0] ?? ''
  for (const prefix of [
    `${BASE}/public/sites/${slug}/`,
    `/site/${slug}/`,
    `/${slug}/`,
  ])
    if (path.startsWith(prefix)) path = path.slice(prefix.length)
  try {
    path = decodeURIComponent(path)
  } catch {
    // A path that is not percent-encoded is already what it says.
  }
  return stripMarkdown(path.replace(/^\/+/, ''))
}

/** The entry id a share link names. */
export function shareTargetOf(href: string, shareId: string): string {
  let target = href.split('#')[0] ?? ''
  for (const prefix of [`${BASE}/public/shares/${shareId}/`, `/s/${shareId}/`])
    if (target.startsWith(prefix)) target = target.slice(prefix.length)
  try {
    target = decodeURIComponent(target)
  } catch {
    // Already plain.
  }
  return target.replace(/^\/+/, '')
}

/**
 * The page's HTML with each link made right for a reader: a published
 * target points at its page here, an unpublished one is its text alone.
 * `where` maps a published href to the address it opens at.
 */
export function readerHtml(
  page: Pick<PublicPage, 'html' | 'links'>,
  where: (href: string) => string,
): string {
  const doc = new DOMParser().parseFromString(page.html, 'text/html')
  const status = new Map(page.links.map((link) => [link.href, link.published]))
  for (const anchor of Array.from(doc.querySelectorAll('a[href]'))) {
    const href = anchor.getAttribute('href') ?? ''
    const published = status.get(href)
    if (published === undefined) continue
    if (published) {
      anchor.setAttribute('href', where(href))
      anchor.setAttribute('data-published-link', '')
    } else {
      anchor.replaceWith(...Array.from(anchor.childNodes))
    }
  }
  return doc.body.innerHTML
}

export type TreeEntry = { path: string; kind: 'file' | 'directory' }

/** The vault's folders and notes, for choosing what a site publishes. */
export async function notesTree(): Promise<TreeEntry[]> {
  const page = await theorem().files.entries({ schema: 'theorem-files/1' })
  return page.entries
    .filter((e) => e.kind === 'directory' || /\.md$/i.test(e.path))
    .map((e) => ({ path: e.path, kind: e.kind }))
    .sort((a, b) => a.path.localeCompare(b.path))
}
