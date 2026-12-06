// SOURCING: lib/theorem/notes (fetchNote, editNote, noteKey: the one write path a note's body takes, saved with If-Match and merged on a conflict) and @tanstack/react-query's cache, where an open editor of the same body reads its text.
import type { QueryClient } from '@tanstack/react-query'
import { editNote, fetchNote, noteKey } from '@/lib/theorem/notes'
import { withHighlight } from './highlights'
import type { Highlight } from './highlights'

/** The body of a media object, held in the shared note cache. */
const body = (queryClient: QueryClient, documentId: string) =>
  queryClient.ensureQueryData({
    queryKey: noteKey(documentId),
    queryFn: () => fetchNote(documentId),
    staleTime: Number.POSITIVE_INFINITY,
  })

/** Adds a highlight block to the end of a media object's body. */
export async function appendHighlight(
  queryClient: QueryClient,
  bodyId: string,
  highlight: Highlight,
) {
  const note = await body(queryClient, bodyId)
  editNote(queryClient, bodyId, withHighlight(note.markdown, highlight))
}

/** Adds the text Theorem read out of media to the body once, under a heading. */
export async function appendOnce(
  queryClient: QueryClient,
  bodyId: string,
  heading: string,
  text: string,
) {
  const note = await body(queryClient, bodyId)
  if (note.markdown.includes(text.slice(0, 200))) return false
  const base = note.markdown.replace(/\s+$/, '')
  editNote(
    queryClient,
    bodyId,
    `${base}${base ? '\n\n' : ''}## ${heading}\n\n${text}\n`,
  )
  return true
}
