// SOURCING: the editor views registry (editor-plugins/editor-views) for the cursor's heading or block, and doc-model's anchors; the URL is the note route's own, `/notes/<documentId>#heading` or `#^block`
import type { EditorView } from '@milkdown/kit/prose/view'
import {
  blockIdOf,
  headingFragment,
  headingsOf,
} from '../editor-plugins/doc-model'

/** The note's URL on this origin, anchored when `fragment` is given (`Setup` or `^k3x9`). */
export const noteUrl = (documentId: string, fragment?: string) =>
  `${window.location.origin}/notes/${encodeURIComponent(documentId)}${fragment ? `#${fragment}` : ''}`

/** The heading the cursor is under, as a link fragment. */
export function headingFragmentAt(view: EditorView) {
  const { from } = view.state.selection
  const above = headingsOf(view.state.doc).filter((h) => h.pos < from)
  const heading = above.at(-1)
  return heading ? headingFragment(heading) : undefined
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const newBlockId = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(6)),
    (n) => ID_ALPHABET[n % ID_ALPHABET.length],
  ).join('')

/**
 * The id of the block the cursor is in, giving it one (` ^id` at the end of
 * its text) when it has none, as Obsidian's Copy block link does.
 */
export function ensureBlockId(view: EditorView): string | undefined {
  const { $from } = view.state.selection
  for (let depth = $from.depth; depth > 0; depth--) {
    const block = $from.node(depth)
    if (!block.isTextblock) continue
    const existing = blockIdOf(block)
    if (existing) return existing
    const id = newBlockId()
    view.dispatch(view.state.tr.insertText(` ^${id}`, $from.end(depth)))
    return id
  }
  return undefined
}

/** A link to the heading the cursor is under, or the note as a whole. */
export const referenceAt = (documentId: string, view?: EditorView) =>
  noteUrl(documentId, view && headingFragmentAt(view))

/** A link to the block the cursor is in. */
export function blockReferenceAt(documentId: string, view: EditorView) {
  const id = ensureBlockId(view)
  return noteUrl(documentId, id && `^${id}`)
}

export const copyText = (text: string) => navigator.clipboard.writeText(text)
