/** Selection helpers for native tool views (DOM text offsets in UTF-16). */

function textNodes(root: HTMLElement): Text[] {
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  const nodes: Text[] = []
  let current = walker.nextNode()
  while (current !== null) {
    nodes.push(current as Text)
    current = walker.nextNode()
  }
  return nodes
}

/** UTF-16 offset of a DOM position inside `root`.
 *
 * A position is either in a text node, or between the children of an element --
 * the root among them: `selectNodeContents` on a block, or a selection a person
 * made over a whole line rather than inside a word, names element containers.
 */
export function textOffsetWithin(
  root: HTMLElement,
  node: Node | null,
  offset: number,
): number | null {
  if (node === null) return null
  if (node.nodeType === 3) {
    let total = 0
    for (const textNode of textNodes(root)) {
      if (textNode === node) return total + offset
      total += textNode.data.length
    }
    return null
  }
  // `Node.contains` is true for the node itself, so the root is read here too.
  if (node !== root && !root.contains(node)) return null
  const children = node.childNodes
  const child = children[Math.max(0, Math.min(offset, children.length))] ?? null
  return child === null
    ? (root.textContent?.length ?? 0)
    : textBefore(root, child)
}

/** How much of the root's text stands before `node` begins. */
function textBefore(root: HTMLElement, node: Node): number {
  let total = 0
  for (const textNode of textNodes(root)) {
    // The position precedes the first text node it does not hold: the node's
    // own text, or the text that comes after it in document order.
    if (textNode === node || node.contains(textNode)) break
    if ((node.compareDocumentPosition(textNode) & 4) /* FOLLOWING */ !== 0)
      break
    total += textNode.data.length
  }
  return total
}

/** Current selection offsets inside `root`, ordered and clamped. */
export function caretOffsets(
  root: HTMLElement,
): { start: number; end: number } | null {
  const selection = root.ownerDocument.getSelection?.() ?? null
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  )
    return null
  const start = textOffsetWithin(root, range.startContainer, range.startOffset)
  const end = textOffsetWithin(root, range.endContainer, range.endOffset)
  if (start === null || end === null) return null
  return start <= end ? { start, end } : { start: end, end: start }
}

/** Collapsed caret offset inside `root`, or null when the caret is elsewhere. */
export function caretOffset(root: HTMLElement): number | null {
  const offsets = caretOffsets(root)
  if (offsets === null || offsets.start !== offsets.end) return null
  return offsets.start
}

/** Place the caret at a UTF-16 offset inside `root` (nearest valid position). */
export function setCaretOffset(root: HTMLElement, offset: number): void {
  const doc = root.ownerDocument
  const selection = doc.getSelection?.() ?? null
  if (selection === null) return
  const nodes = textNodes(root)
  // A block with no text yet has no text node to put a caret in: the caret goes
  // at the start of the block itself, which is where its first character will
  // land. Without this the caret stays wherever it was, and the next keystroke
  // belongs to another line.
  if (nodes.length === 0) {
    const range = doc.createRange()
    range.setStart(root, 0)
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
    return
  }
  let remaining = Math.max(0, offset)
  for (const textNode of nodes) {
    const length = textNode.data.length
    if (remaining <= length) {
      const range = doc.createRange()
      range.setStart(textNode, remaining)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
      return
    }
    remaining -= length
  }
}
