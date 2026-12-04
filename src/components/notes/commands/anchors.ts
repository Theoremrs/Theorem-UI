// SOURCING: zustand (an anchor asked for, read by the pane of that note) and the editor views registry; findAnchor in editor-plugins/doc-model reads `#heading` and `#^block`
import { TextSelection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { useEffect } from 'react'
import { create } from 'zustand'
import { findAnchor } from '../editor-plugins/doc-model'
import { useEditorView } from '../editor-plugins/editor-views'

/** How long a request waits for its note to load before it is let go. */
const WAIT_MS = 10_000

export const useAnchors = create<{
  pending: Readonly<Record<string, { fragment: string; at: number }>>
  request: (documentId: string, fragment: string) => void
  settle: (documentId: string) => void
}>()((set) => ({
  pending: {},
  request: (documentId, fragment) =>
    set((s) => ({
      pending: { ...s.pending, [documentId]: { fragment, at: Date.now() } },
    })),
  settle: (documentId) =>
    set((s) => {
      const { [documentId]: _done, ...pending } = s.pending
      return { pending }
    }),
}))

const decode = (fragment: string) => {
  try {
    return decodeURIComponent(fragment)
  } catch {
    return fragment
  }
}

/** Scrolls the target at `pos` into view and puts the cursor in it. */
export function focusAt(view: EditorView, pos: number) {
  const at = view.state.doc.resolve(
    Math.min(pos + 1, view.state.doc.content.size),
  )
  view.dispatch(
    view.state.tr.setSelection(TextSelection.near(at)).scrollIntoView(),
  )
  view.focus()
}

/**
 * Scrolls to and focuses the heading or block a link or the route named for
 * this note, once its document holds it. Rerun as the document loads.
 */
export function useAnchorScroll(documentId: string, paneId: string) {
  const request = useAnchors((s) => s.pending[documentId])
  const view = useEditorView(paneId)
  useEffect(() => {
    if (!request || !view) return
    if (Date.now() - request.at > WAIT_MS)
      return useAnchors.getState().settle(documentId)
    const pos = findAnchor(view.state.doc, decode(request.fragment))
    if (pos === undefined) return
    focusAt(view, pos)
    useAnchors.getState().settle(documentId)
  }, [request, view, view?.state.doc, documentId])
}
