// SOURCING: lib/theorem/notes (fetchNote, editNote, noteKey, isPageNote: a legacy body's one write path,
// saved with If-Match and merged on a conflict), components/notes/page/page-edit (editPageNote: a page
// body's, as page operations on the page its editor shows), ./page-highlights, and @tanstack/react-query's
// cache, where an open editor of the same body reads its text.
import type { QueryClient } from '@tanstack/react-query'
import { editPageNote } from '@/components/notes/page/page-edit'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { editNote, fetchNote, isPageNote, noteKey } from '@/lib/theorem/notes'
import { withHighlight } from './highlights'
import type { Highlight } from './highlights'
import {
  appendHighlightBlock,
  appendSection,
  pageHolds,
} from './page-highlights'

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
  if (isPageNote(note)) {
    await editPageNote(bodyId, 'highlight', (session, capabilities) =>
      appendHighlightBlock(session, capabilities, highlight),
    )
    return
  }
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
  if (isPageNote(note)) {
    return editPageNote(bodyId, heading, (session) => {
      if (pageHolds(session.doc, text)) return false
      appendSection(session, heading, text, newBlockId)
      return true
    })
  }
  if (note.markdown.includes(text.slice(0, 200))) return false
  const base = note.markdown.replace(/\s+$/, '')
  editNote(
    queryClient,
    bodyId,
    `${base}${base ? '\n\n' : ''}## ${heading}\n\n${text}\n`,
  )
  return true
}
