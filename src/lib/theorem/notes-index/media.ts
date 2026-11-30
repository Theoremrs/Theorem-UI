// SOURCING: the Files API and POST /api/media/v1/objects (contract: docs/plans/notes-port/contracts.md, "Media objects") through the SDK's files client and one typed function per route the SDK does not cover (mutate for CSRF and the Idempotency-Key, theoremJson for JSON), the Files link index's useBacklinks (notes-index/links) for a media object's backlinks, and @tanstack/react-query for the reads. Notes keeps no media index of its own: Theorem's ingest writes extracted_text, and the Files index searches it.
import { useQuery } from '@tanstack/react-query'
import { mutate, theorem } from '@/lib/theorem/client'
import { readTheoremJson, theoremJson } from '@/lib/theorem/passthrough'

const SCHEMA = 'theorem-files/1'
const OBJECTS = '/api/media/v1/objects'

export const MEDIA_CLASSES = [
  'Image',
  'PDF',
  'Audio',
  'File',
  'Weblink',
] as const
export type MediaClass = (typeof MEDIA_CLASSES)[number]

export const isMediaClass = (value: unknown): value is MediaClass =>
  MEDIA_CLASSES.includes(value as MediaClass)

/** What POST /api/media/v1/objects answers; `embed` is the `![[path]]` that shows the object. */
export type MediaObject = { objectId: string; class: MediaClass; embed: string }

type RawObject = { object_id?: string; class?: string; embed?: string }

function decodeObject(raw: RawObject): MediaObject {
  if (!raw.object_id || !isMediaClass(raw.class) || !raw.embed)
    throw new Error('Theorem answered a media object without its id or embed.')
  return { objectId: raw.object_id, class: raw.class, embed: raw.embed }
}

/** An upload becomes one media object, with properties, a body and backlinks. */
export function createMediaObject(file: File): Promise<MediaObject> {
  return mutate(async (headers) => {
    const form = new FormData()
    form.append('file', file, file.name)
    // The browser sets the multipart boundary, so no Content-Type here.
    const response = await theorem().fetch(OBJECTS, {
      method: 'POST',
      headers: { ...headers, Accept: 'application/json' },
      body: form,
    })
    return decodeObject(await readTheoremJson<RawObject>(response))
  })
}

/** A pasted URL becomes a Weblink object, filled from the link preview and Theorem's own fetch. */
export function createWeblinkObject(url: string): Promise<MediaObject> {
  return mutate(async (headers) =>
    decodeObject(
      await theoremJson<RawObject>(OBJECTS, {
        method: 'POST',
        headers,
        body: { url },
      }),
    ),
  )
}

/** The vault path inside `![[path|alias#fragment]]`. */
export function embedPath(embed: string) {
  const inner = /^!\[\[(.+)\]\]$/.exec(embed.trim())?.[1]
  return inner?.split(/[|#]/)[0]?.trim()
}

/** `![[path#page=3]]`: the object, opened at a page. */
export const embedAtPage = (path: string, page: number) =>
  `![[${path}#page=${page}]]`

// ---- The record --------------------------------------------------------------

/** Text Theorem's ingest read out of the object: one string, or a PDF's text page by page. */
export type ExtractedText = string | Array<{ page: number; text: string }>

export type MediaRecord = {
  path: string
  class?: MediaClass
  /** The Documents v2 document that is the object's body. */
  body?: string
  /** OCR for an image, a transcript for audio, page text for a PDF, reader text for a weblink. */
  extractedText?: ExtractedText
  /** A summary Theorem wrote with a model from its catalog. */
  summary?: string
  url?: string
  site?: string
  description?: string
  image?: string
  pages?: number
  durationMs?: number
  width?: number
  height?: number
  /** Every field, for the properties list. */
  properties: Record<string, unknown>
}

const str = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

function decodeExtracted(value: unknown): ExtractedText | undefined {
  if (typeof value === 'string') return value.trim() ? value : undefined
  if (!Array.isArray(value)) return undefined
  const pages = value.flatMap((item) => {
    const page = num((item as { page?: unknown } | null)?.page)
    const text = str((item as { text?: unknown } | null)?.text)
    return page && text ? [{ page, text }] : []
  })
  return pages.length ? pages : undefined
}

/** The object's fields, as the Files index holds them for its path. */
export async function fetchMediaRecord(path: string): Promise<MediaRecord> {
  const { properties } = await theorem().files.properties({
    schema: SCHEMA,
    path,
  })
  return {
    path,
    class: isMediaClass(properties.class) ? properties.class : undefined,
    body: str(properties.body),
    extractedText: decodeExtracted(properties.extracted_text),
    summary: str(properties.summary),
    url: str(properties.url),
    site: str(properties.site),
    description: str(properties.description),
    image: str(properties.image),
    pages: num(properties.pages),
    durationMs: num(properties.duration_ms),
    width: num(properties.width),
    height: num(properties.height),
    properties,
  }
}

export const mediaRecordKey = (path: string | undefined) =>
  ['theorem', 'notes-index', 'media', path] as const

/** Ingest runs after the upload: ask again until the text is there, and stop after a while. */
const INGEST_POLLS = 40
const INGEST_POLL_MS = 3000

export function useMediaRecord(path: string | undefined) {
  return useQuery({
    queryKey: mediaRecordKey(path),
    enabled: !!path,
    queryFn: () => fetchMediaRecord(path!),
    retry: false,
    staleTime: 10_000,
    refetchInterval: (query) => {
      const record = query.state.data
      const analysed =
        record?.class === 'Image' ||
        record?.class === 'PDF' ||
        record?.class === 'Audio'
      return analysed &&
        !record.extractedText &&
        query.state.dataUpdateCount < INGEST_POLLS
        ? INGEST_POLL_MS
        : false
    },
  })
}

/** All of an object's extracted text as one string. */
export const textOf = (extracted: ExtractedText | undefined) =>
  typeof extracted === 'string'
    ? extracted
    : (extracted?.map((page) => page.text).join('\n\n') ?? '')

/** The paragraphs of a weblink's reader text: blank lines separate them. */
export const paragraphsOf = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

// ---- Search inside media (NP-SEARCH-05) -------------------------------------------

/** A Files search hit that is inside a media object. */
export type MediaHit = {
  path: string
  title: string
  /** Plain text with each match wrapped in `<mark>`. */
  snippet: string
  class?: MediaClass
  /** A PDF hit's page, 1-based. */
  page?: number
}

type Hit = {
  path: string
  title: string
  snippet: string
  page?: number | bigint
  class?: string
}

const MEDIA_FILE =
  /\.(png|jpe?g|gif|webp|avif|bmp|pdf|mp3|m4a|wav|ogg|webm|mp4|mov)$/i

/** Notes' own text matches reach the palette as notes; a hit with a page, a media class or a media file is inside media. */
export const isMediaHit = (hit: Hit) =>
  hit.page !== undefined || isMediaClass(hit.class) || MEDIA_FILE.test(hit.path)

export async function searchMedia(query: string, limit = 20) {
  const needle = query.trim()
  if (!needle) return []
  const { hits } = await theorem().files.search({
    schema: SCHEMA,
    query: needle,
    limit,
  })
  return (hits as Hit[]).filter(isMediaHit).map((hit): MediaHit => ({
    path: hit.path,
    title: hit.title,
    snippet: hit.snippet,
    class: isMediaClass(hit.class) ? hit.class : undefined,
    page: hit.page === undefined ? undefined : Number(hit.page),
  }))
}

export function useMediaHits(query: string) {
  return useQuery({
    queryKey: ['theorem', 'notes-index', 'media-search', query.trim()],
    queryFn: () => searchMedia(query),
    enabled: query.trim().length > 0,
    staleTime: 10_000,
    placeholderData: (previous) => previous,
  })
}
