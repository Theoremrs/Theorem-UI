// SOURCING: the DOM Selection and Range. A collapsed range on an empty line has no box, so the
// line's own node (its `<br>`, or the empty block) stands for it, never the block around the line:
// one paragraph can hold many lines.

type Box = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'height'>

/** Where the caret is, or undefined when the selection is not inside `root`. */
export function caretRect(root: Element): Box | undefined {
  const selection = window.getSelection()
  const node = selection?.focusNode
  if (!selection || !node || !root.contains(node)) return undefined
  const range = document.createRange()
  range.setStart(node, selection.focusOffset)
  const caret = range.getBoundingClientRect()
  if (caret.height > 0) return caret
  const children: ArrayLike<ChildNode | undefined> = node.childNodes
  const beside =
    children[selection.focusOffset] ?? children[selection.focusOffset - 1]
  const line =
    beside instanceof Element
      ? beside
      : node instanceof Element
        ? node
        : node.parentElement
  return line?.getBoundingClientRect()
}
