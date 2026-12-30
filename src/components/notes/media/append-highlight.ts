// SOURCING: lib/theorem/notes (fetchNote, noteKey, isPageNote), components/notes/page/page-edit
// (editPageNote: a body's highlight as page operations on the page its editor shows), ./page-highlights,
// and @tanstack/react-query's cache, where an open editor of the same body is found.
import type { QueryClient } from '@tanstack/react-query'
import { editPageNote } from '@/components/notes/page/page-edit'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { fetchNote, isPageNote, noteKey } from '@/lib/theorem/notes'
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

/** The body of a media object as a page, or the reason it is not one. */
async function pageBody(queryClient: QueryClient, documentId: string) {
  const note = await body(queryClient, documentId)
  if (!isPageNote(note)) throw new Error('That note cannot be edited here.')
}

/** Adds a highlight block to the end of a media object's body. */
export async function appendHighlight(
  queryClient: QueryClient,
  bodyId: string,
  highlight: Highlight,
) {
  await pageBody(queryClient, bodyId)
  await editPageNote(bodyId, 'highlight', (session, capabilities) =>
    appendHighlightBlock(session, capabilities, highlight),
  )
}

/** Adds the text Theorem read out of media to the body once, under a heading. */
export async function appendOnce(
  queryClient: QueryClient,
  bodyId: string,
  heading: string,
  text: string,
) {
  await pageBody(queryClient, bodyId)
  return editPageNote(bodyId, heading, (session) => {
    if (pageHolds(session.doc, text)) return false
    appendSection(session, heading, text, newBlockId)
    return true
  })
}
