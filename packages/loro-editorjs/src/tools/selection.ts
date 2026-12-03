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

/** UTF-16 offset of a DOM position inside `root`. */
export function textOffsetWithin(
  root: HTMLElement,
  node: Node | null,
  offset: number,
): number | null {
  if (node === null) return null
  if (node === root) {
    const children = Array.from(root.childNodes)
    const child =
      children[Math.max(0, Math.min(offset, children.length))] ?? null
    if (child === null) return root.textContent?.length ?? 0
    return textOffsetWithin(root, child, 0)
  }
  if (node.nodeType === 3) {
    let total = 0
    for (const textNode of textNodes(root)) {
      if (textNode === node) return total + offset
      total += textNode.data.length
    }
    return null
  }
  if (!root.contains(node)) return null
  let total = 0
  for (const textNode of textNodes(root)) {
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
