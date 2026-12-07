// SOURCING: the SDK's files().search and files().entries (Theorem Files API, adopted as-is: Theorem owns the title and alias match; its entries say which document each path is) and @tanstack/react-query
import { useQuery } from '@tanstack/react-query'
import { theorem } from '../client'

const SCHEMA = 'theorem-files/1'

export type NoteHit = {
  documentId: string
  title: string
  path: string
  /** How the query matched: a title, an alias or the body, when Theorem says. */
  matched?: string
  /** The blocks the query matched, when Theorem says; a hit opens at the first. */
  blocks?: NoteHitBlock[]
}

export type NoteHitBlock = {
  blockId?: string
  line: number
  heading?: string
  text: string
}

/** A files-search hit; Theorem may also say which entry it is and how it matched. */
type Hit = {
  path: string
  title: string
  entryId?: string
  matched?: string
  blocks?: Array<{
    block_id?: string
    line: number
    heading?: string
    text: string
  }>
}

/** The document each vault path is, read from the vault's entries and kept briefly. */
let entries: { at: number; byPath: Promise<Map<string, string>> } | undefined
const documentsByPath = () => {
  if (!entries || Date.now() - entries.at > 20_000)
    entries = {
      at: Date.now(),
      byPath: theorem()
        .files.entries({ schema: SCHEMA })
        .then(
          (page) =>
            new Map(
              page.entries.flatMap((entry) =>
                entry.document
                  ? [[entry.path, entry.document.documentId] as const]
                  : [],
              ),
            ),
        ),
    }
  return entries.byPath
}

/**
 * Notes whose title or alias matches `query`, through Theorem's Files search.
 * A hit that is not a document (an attachment, a canvas) is left out.
 */
export async function searchNotes(
  query: string,
  limit = 12,
): Promise<NoteHit[]> {
  const needle = query.trim()
  if (!needle) return []
  const [page, byPath] = await Promise.all([
    theorem().files.search({ schema: SCHEMA, query: needle, limit }),
    documentsByPath(),
  ])
  return (page.hits as Hit[]).flatMap((hit) => {
    const documentId = hit.entryId?.replace(/^doc:/, '') ?? byPath.get(hit.path)
    return documentId
      ? [
          {
            documentId,
            title: hit.title,
            path: hit.path,
            matched: hit.matched,
            blocks: hit.blocks?.map((block) => ({
              blockId: block.block_id,
              line: block.line,
              heading: block.heading,
              text: block.text,
            })),
          },
        ]
      : []
  })
}

/** Notes matching what is typed in the palette, re-asked as it changes. */
export function useNoteHits(query: string) {
  return useQuery({
    queryKey: ['theorem', 'notes-index', 'search', query.trim()],
    queryFn: () => searchNotes(query),
    enabled: query.trim().length > 0,
    staleTime: 10_000,
    placeholderData: (previous) => previous,
  })
}
