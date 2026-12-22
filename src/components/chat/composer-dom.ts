// DOM selection and text-delta helpers for the composer's block surfaces. The
// Automerge binding owns the page; these only translate a browser selection to
// UTF-16 offsets in a block's text and back.
import { textEdit } from '@theorem/automerge-editorjs'

/**
 * What a block's text is made of in the DOM: its text nodes and its line
 * breaks, in order. A `<br>` is one character, the `\n` it stands for.
 */
type Unit = Text | HTMLBRElement

/**
 * A `<br>` that is a line break. One at the very end of the block is the browser's placeholder for an
 * empty or ended line, as the page binding reads it: no character.
 */
function isLineBreak(root: HTMLElement, element: Element): boolean {
  return (
    element.tagName === 'BR' &&
    !(element.parentNode === root && element.nextSibling === null)
  )
}

function units(root: HTMLElement): Unit[] {
  const doc = root.ownerDocument
  // SHOW_ELEMENT | SHOW_TEXT
  const walker = doc.createTreeWalker(root, 1 | 4)
  const found: Unit[] = []
  let current = walker.nextNode()
  while (current !== null) {
    if (current.nodeType === 3 || isLineBreak(root, current as Element))
      found.push(current as Unit)
    current = walker.nextNode()
  }
  return found
}

const sizeOf = (unit: Unit): number =>
  unit.nodeType === 3 ? (unit as Text).data.length : 1

/** UTF-16 offset of a DOM position inside `root`. */
export function textOffsetWithin(
  root: HTMLElement,
  node: Node | null,
  offset: number,
): number | null {
  if (node === null) return null
  if (node.nodeType === 3) {
    let total = 0
    for (const unit of units(root)) {
      if (unit === node) return total + offset
      total += sizeOf(unit)
    }
    return null
  }
  if (node !== root && !root.contains(node)) return null
  const children = node.childNodes
  const child = children[Math.max(0, Math.min(offset, children.length))] ?? null
  return child === null ? lengthOf(root, node) : textBefore(root, child)
}

/** Where `node`'s contents end: the text before it and the text in it. */
function lengthOf(root: HTMLElement, node: Node): number {
  return textBefore(root, node) + textWithin(root, node)
}

function textWithin(root: HTMLElement, node: Node): number {
  return units(root)
    .filter((unit) => unit === node || node.contains(unit))
    .reduce((total, unit) => total + sizeOf(unit), 0)
}

/** Whether `unit` comes after `node` and not inside it. */
const precedes = (node: Node, unit: Node): boolean =>
  (node.compareDocumentPosition(unit) & 4) /* FOLLOWING */ !== 0

function textBefore(root: HTMLElement, node: Node): number {
  let total = 0
  for (const unit of units(root)) {
    if (unit === node || node.contains(unit)) break
    if (precedes(node, unit)) break
    total += sizeOf(unit)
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
  const range = doc.createRange()
  const all = units(root)
  const place = (at: () => void) => {
    at()
    range.collapse(true)
    selection.removeAllRanges()
    selection.addRange(range)
  }
  let remaining = Math.max(0, offset)
  for (const [index, unit] of all.entries()) {
    if (unit.nodeType === 3) {
      const length = (unit as Text).data.length
      if (remaining > length) {
        remaining -= length
        continue
      }
      return place(() => range.setStart(unit, remaining))
    }
    if (remaining === 0) return place(() => range.setStartBefore(unit))
    remaining -= 1
    if (remaining === 0 && index === all.length - 1)
      return place(() => range.setStartAfter(unit))
  }
  const last = all.at(-1)
  if (last === undefined) return place(() => range.setStart(root, 0))
  if (last.nodeType === 3)
    return place(() => range.setStart(last, (last as Text).data.length))
  place(() => range.setStartAfter(last))
}

/**
 * Select a UTF-16 range inside `root`, keeping the direction it was made in
 * (`backward`: the caret end is at `start`, as after Shift+Left).
 */
export function setSelectionOffsets(
  root: HTMLElement,
  start: number,
  end: number,
  backward = false,
): void {
  const selection = root.ownerDocument.getSelection()
  if (selection === null) return
  const edge = (offset: number) => {
    setCaretOffset(root, offset)
    const range = selection.getRangeAt(0)
    return { node: range.startContainer, offset: range.startOffset }
  }
  const to = edge(end)
  const from = edge(start)
  if (backward)
    selection.setBaseAndExtent(to.node, to.offset, from.node, from.offset)
  else selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset)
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
