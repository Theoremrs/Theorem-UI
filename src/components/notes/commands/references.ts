// SOURCING: the page editors registry (page/page-editors) for the cursor's block, and the page's headings (page/page-headings); the URL is the note route's own, `/notes/<documentId>#heading` or `#^block`
import type { PageEditor } from '../page/page-editors'
import { headingAbove, headingFragment } from '../page/page-headings'

/** The note's URL on this origin, anchored when `fragment` is given (`Setup` or `^k3x9`). */
export const noteUrl = (documentId: string, fragment?: string) =>
  `${window.location.origin}/notes/${encodeURIComponent(documentId)}${fragment ? `#${fragment}` : ''}`

/** The block the cursor is in. */
export const blockAt = (editor: PageEditor) =>
  editor.controller.getState().focusedBlockId ?? undefined

/** The heading the cursor is under. */
export const headingAt = (editor: PageEditor) =>
  headingAbove(editor.page(), editor.controller.getState().focusedBlockId)

/** A link to the heading the cursor is under, or the note as a whole. */
export function referenceAt(documentId: string, editor?: PageEditor) {
  const heading = editor && headingAt(editor)
  return noteUrl(documentId, heading && headingFragment(heading))
}

/** A link to the block the cursor is in, or the note as a whole. */
export function blockReferenceAt(documentId: string, editor: PageEditor) {
  const block = blockAt(editor)
  return noteUrl(documentId, block && `^${block}`)
}

export const copyText = (text: string) => navigator.clipboard.writeText(text)
