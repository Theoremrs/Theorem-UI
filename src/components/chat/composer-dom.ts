// DOM selection and text-delta helpers for the composer's block surfaces. The
// Automerge binding owns the page; these only translate a browser selection to
// UTF-16 offsets in a block's text and back.
import { textEdit } from '@theorem/automerge-editorjs'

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
  if (node.nodeType === 3) {
    let total = 0
    for (const textNode of textNodes(root)) {
      if (textNode === node) return total + offset
      total += textNode.data.length
    }
    return null
  }
  if (node !== root && !root.contains(node)) return null
  const children = node.childNodes
  const child = children[Math.max(0, Math.min(offset, children.length))] ?? null
  return child === null ? root.textContent.length : textBefore(root, child)
}

function textBefore(root: HTMLElement, node: Node): number {
  let total = 0
  for (const textNode of textNodes(root)) {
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
  const selection = root.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (
    !root.contains(range.startContainer) ||
    !root.contains(range.endContainer)
  ) {
    return null
  }
  const start = textOffsetWithin(root, range.startContainer, range.startOffset)
  const end = textOffsetWithin(root, range.endContainer, range.endOffset)
  if (start === null || end === null) return null
  return start <= end ? { start, end } : { start: end, end: start }
}

/** Place the caret at a UTF-16 offset inside `root` (nearest valid position). */
export function setCaretOffset(root: HTMLElement, offset: number): void {
  const doc = root.ownerDocument
  const selection = doc.getSelection()
  if (selection === null) return
  const nodes = textNodes(root)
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
  const last = nodes[nodes.length - 1]!
  const range = doc.createRange()
  range.setStart(last, last.data.length)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

/** The one replaced range between two strings, in the code surface's terms. */
export function minimalTextDelta(
  from: string,
  to: string,
): { index: number; deleted: number; inserted: string } | null {
  const edit = textEdit(from, to)
  if (edit === null) return null
  return { index: edit.index, deleted: edit.remove, inserted: edit.insert }
}
