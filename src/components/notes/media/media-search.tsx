// SOURCING: lib/theorem/notes-index/media (the Files search over extracted_text), handlers/pdf (PdfAtPage, a PDF opened at the page a hit names), @tanstack/react-query. A hit's snippet is Theorem's plain text with each match in <mark>, so it is split on the tags, never inserted as HTML.
import { PdfAtPage } from '@/components/handlers/pdf/pdf-handler'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { useMediaHits } from '@/lib/theorem/notes-index/media'
import type { MediaHit } from '@/lib/theorem/notes-index/media'

/** The snippet as runs of text, the matches flagged. */
export function snippetRuns(snippet: string) {
  return snippet
    .split(/(<mark>.*?<\/mark>)/g)
    .filter(Boolean)
    .map((part) => {
      const marked = /^<mark>(.*)<\/mark>$/.exec(part)
      return { text: marked ? marked[1]! : part, match: !!marked }
    })
}

/**
 * What opening a hit asks the pane for: the object's path, and the page for a
 * PDF, as `![[paper.pdf#page=3]]` writes it.
 */
export type MediaTarget = { path: string; page?: number }

export const targetOf = (hit: MediaHit): MediaTarget => ({
  path: hit.path,
  ...(hit.page ? { page: hit.page } : {}),
})

/** Hits inside media for what is typed; pressing one opens it, a PDF at its page. */
export function MediaHits({
  query,
  onOpen,
}: {
  query: string
  onOpen: (target: MediaTarget) => void
}) {
  const hits = useMediaHits(query).data ?? []
  if (!hits.length) return null
  return (
    <ul aria-label="In media" className="space-y-1">
      {hits.map((hit) => (
        <li key={`${hit.path}:${hit.page ?? ''}`}>
          <button
            type="button"
            data-media-hit={hit.path}
            data-page={hit.page}
            className="w-full rounded-md px-2 py-1 text-left text-sm hover:bg-frame"
            onClick={() => onOpen(targetOf(hit))}
          >
            <span className="font-medium">{hit.title}</span>
            {hit.page && (
              <span className="ml-2 text-xs text-ink-faint">p. {hit.page}</span>
            )}
            <span className="block truncate text-xs text-ink-faint">
              {snippetRuns(hit.snippet).map((run, index) =>
                run.match ? <mark key={index}>{run.text}</mark> : run.text,
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** What pressing a hit opens: a PDF at the page the hit is on, any other media object as its page. */
export function OpenedMediaHit({
  target,
  client,
  object,
}: {
  target: MediaTarget
  client: WorkspaceClient
  /** The object's page, for a hit that names no page. */
  object: (path: string) => React.ReactNode
}) {
  return target.page ? (
    <PdfAtPage client={client} path={target.path} page={target.page} />
  ) : (
    object(target.path)
  )
}
