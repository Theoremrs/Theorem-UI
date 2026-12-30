// SOURCING: zustand (the jump the PDF and the reader listen for); a page's highlight is the block whose id is the annotation's (./page-highlights), which Editor.js draws as `.ce-block[data-id]`
import { create } from 'zustand'

/** The latest highlight block pressed in any body. A new object each press, so pressing the same block again jumps again. */
export const useHighlightJump = create<{ jump?: { id: string } }>()(() => ({}))

/** The id of the block `target` is in. */
export const blockIdOf = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLElement>('.ce-block[data-id]')?.dataset.id
    : undefined

/** The block with this annotation id under `root`, scrolled to and flashed. */
export function focusHighlightBlock(root: ParentNode, id: string) {
  const block = root.querySelector<HTMLElement>(
    `.ce-block[data-id="${CSS.escape(id)}"]`,
  )
  if (!block) return false
  block.scrollIntoView({ block: 'center', behavior: 'smooth' })
  block.animate(
    [
      { backgroundColor: 'rgb(253 224 71 / 0.5)' },
      { backgroundColor: 'transparent' },
    ],
    { duration: 1200 },
  )
  return true
}
