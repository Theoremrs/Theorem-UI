// SOURCING: the DOM's MutationObserver over the editor's holder (Editor.js draws and redraws blocks as
// children of it) and React's effect lifecycle.
//
// Fold chevrons, task chips and agent badges are small elements put beside the blocks Editor.js draws.
// Editor.js draws a block again whenever its kind changes or a remote change lands, and the element goes
// with it; so each decoration is drawn when what it shows changes (`draw` changes) and again whenever a
// block is added to or taken out of the holder. Typing changes only text nodes and draws nothing.
import { useEffect } from 'react'
import type { RefObject } from 'react'

/** True when a record added or removed a block, the only change that can take a decoration with it. */
function movedABlock(records: readonly MutationRecord[]): boolean {
  const isBlock = (node: Node) =>
    node instanceof Element &&
    (node.matches('.ce-block') || node.querySelector('.ce-block') !== null)
  return records.some(
    (record) =>
      Array.from(record.addedNodes).some(isBlock) ||
      Array.from(record.removedNodes).some(isBlock),
  )
}

/**
 * Runs `draw` now and each time `draw` changes, and again after Editor.js adds or removes a block in
 * `holderRef`'s element. `draw` must be safe to run twice: it leaves a decoration that is already right.
 */
export function useBlockDecorations(
  holderRef: RefObject<HTMLElement | null>,
  draw: () => void,
): void {
  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    draw()
    const observer = new MutationObserver((records) => {
      if (!movedABlock(records)) return
      draw()
      // What `draw` just wrote is not news; it must not wake it again.
      observer.takeRecords()
    })
    observer.observe(holder, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [holderRef, draw])
}
