// SOURCING: zustand (an anchor asked for, read by the pane of that note), the page editors registry (page/page-editors) and the page's headings (page/page-headings), which read `#heading` and `#^block`
import { useEffect } from 'react'
import { create } from 'zustand'
import { usePageEditor } from '../page/page-editors'
import type { PageEditor } from '../page/page-editors'
import { findAnchor } from '../page/page-headings'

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

/** Scrolls a block into view (unfolding any enclosing section or toggle) and puts the cursor in it. */
export function focusBlock(editor: PageEditor, blockId: string) {
  const { controller } = editor
  editor.revealBlock?.(blockId)
  controller.root
    ?.querySelector(`.ce-block[data-id="${CSS.escape(blockId)}"]`)
    ?.scrollIntoView({ block: 'center' })
  controller.focus({
    kind: 'block',
    documentId: controller.getState().documentId ?? '',
    revision: controller.getState().revision,
    unit: 'utf16',
    blockIds: [blockId],
  })
}

/**
 * Scrolls to and focuses the heading or block a link or the route named for
 * this note, once its page holds it. Rerun as the page loads.
 */
export function useAnchorScroll(documentId: string, paneId: string) {
  const request = useAnchors((s) => s.pending[documentId])
  const editor = usePageEditor(paneId)
  const here = editor?.documentId === documentId ? editor : undefined
  const revision = here?.controller.getState().revision
  useEffect(() => {
    if (!request || !here) return
    if (Date.now() - request.at > WAIT_MS)
      return useAnchors.getState().settle(documentId)
    const block = findAnchor(here.page(), decode(request.fragment))
    if (block === undefined) return
    focusBlock(here, block)
    useAnchors.getState().settle(documentId)
  }, [request, here, revision, documentId])
}
