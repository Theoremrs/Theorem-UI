import type { ReplayResult } from '@/lib/theorem/rustyweb-replay'
import type { PreviewHit, SearchRun } from '@/lib/theorem/rustyweb'

const kinds: Record<string, string> = {
  web_page: 'Web page',
  news_article: 'News article',
  social_post: 'Social post',
  video: 'Video',
  entity: 'Entity',
  event: 'Event',
  place: 'Place',
  product: 'Product',
  record: 'Record',
  passage: 'Passage',
}

export function safeSource(value: string | null | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url
  } catch {
    // A missing or invalid display locator still has its own resource identity.
  }
}

export function resultsOf(run: Pick<SearchRun, 'rows' | 'hits'>) {
  const hits = new Map(run.hits.map((hit) => [hit.resource_key, hit]))
  return run.rows.map(({ resource_key: id, fields, evidence }) => {
    const hit = hits.get(id)
    const url = safeSource(fields.url)
    const kind = hit?.typed?.payload.kind
    return {
      id,
      title: fields.title?.trim() || url?.hostname || 'Untitled source',
      href: url?.href,
      excerpt: fields.snippet,
      date: fields.published_at,
      domain: url?.hostname,
      type: kind && (kinds[kind] ?? kind.replaceAll('_', ' ')),
      language: hit?.typed?.language,
      evidence: evidence === 'settled' ? 'Passage located' : 'Unverified',
      providers: hit?.providers ?? [],
      snapshot: fields.citation?.span,
    }
  })
}

export type SearchResult = ReturnType<typeof resultsOf>[number]

export function previewResults(hits: PreviewHit[]): SearchResult[] {
  return hits.map((hit) => {
    const url = safeSource(hit.url)
    return {
      id: hit.resource_key,
      title: hit.title || url?.hostname || 'Untitled source',
      href: url?.href,
      excerpt: hit.snippet,
      date: undefined,
      domain: url?.hostname,
      type: undefined,
      language: undefined,
      evidence: 'Unverified',
      providers: [],
      snapshot: undefined,
    }
  })
}

export const facets = {
  domain: 'Domain',
  type: 'Type',
  language: 'Language',
  evidence: 'Evidence',
} as const
export type Facet = keyof typeof facets
export type Filters = Partial<Record<Facet, string>>

export function filteredResults(rows: SearchResult[], filters: Filters) {
  const active = Object.entries(filters) as [Facet, string | undefined][]
  return rows.filter((row) =>
    active.every(([name, value]) => value === undefined || row[name] === value),
  )
}

export function facetOptions(rows: SearchResult[], facet: Facet) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const value = row[facet]
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
}

export function replayRows(ranking: ReplayResult<'rerank'>) {
  return resultsOf({
    hits: ranking.hits,
    rows: ranking.hits.map((hit) => ({
      resource_key: hit.resource_key,
      evidence: hit.evidence_span ? 'settled' : 'open',
      fields: {
        title: hit.title,
        url: hit.url,
        snippet: hit.snippet,
        published_at: hit.published_at,
        citation: { span: hit.evidence_span },
      },
    })),
  })
}
