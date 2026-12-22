// SOURCING: the platform's `caretPositionFromPoint` (Chromium, Firefox) and `caretRangeFromPoint` (WebKit),
// and `PageBinding.setCaret` for a block's own place.
//
// Where the caret goes when a page opens to be written in. Editor.js's `autofocus` runs while the holder is
// still inert (it is opened to the person only once the binding is in place), so it finds nothing to focus;
// the caret is put here instead, after.
import type { PageBinding } from '@theorem/automerge-editorjs'

/** A place on screen, in viewport coordinates, such as where a card was double-clicked. */
export interface FocusPoint {
  readonly x: number
  readonly y: number
}

/** `true` puts the caret at the start of the first line; a point puts it in the text under that point. */
export type AutoFocus = boolean | FocusPoint

interface TextPosition {
  readonly node: Node
  readonly offset: number
}

function positionAt(doc: Document, point: FocusPoint): TextPosition | null {
  // A browser has one of the two (the other is missing, not just empty).
  const probe: Partial<Pick<Document, 'caretPositionFromPoint' | 'caretRangeFromPoint'>> = doc
  const position = probe.caretPositionFromPoint?.(point.x, point.y)
  if (position) return { node: position.offsetNode, offset: position.offset }
  const range = probe.caretRangeFromPoint?.(point.x, point.y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

const MAX = Number.MAX_SAFE_INTEGER

/** Editor.js's own caret API, which also tells it which block is current (`PageBinding.setCaret` does not). */
interface EditorCaret {
  setToBlock: (index: number, position?: 'start' | 'end' | 'default', offset?: number) => boolean
}

/** The text under `point`, when it is the page's own (not a card's or a tool's). */
function focusUnder(holder: HTMLElement, point: FocusPoint): boolean {
  const doc = holder.ownerDocument
  const at = positionAt(doc, point)
  if (at === null) return false
  const element = at.node instanceof Element ? at.node : at.node.parentElement
  const editable = element?.closest<HTMLElement>('[contenteditable="true"]')
  if (editable === null || editable === undefined || !holder.contains(editable)) return false
  editable.focus({ preventScroll: true })
  doc.getSelection()?.collapse(at.node, at.offset)
  return true
}

/** How far `y` is from a block's vertical extent: 0 inside it. */
const gap = (y: number, rect: { top: number; bottom: number }): number => Math.max(rect.top - y, y - rect.bottom, 0)

/**
 * Where nothing is written under the point (the empty part of a card, a margin, a picture): the nearest line
 * that takes a caret, at its end when the point is below that line's text and at its start otherwise. With
 * no point, the first line.
 */
function focusNear(binding: PageBinding, point: FocusPoint | null): boolean {
  const { blocks } = binding.editor
  const { caret } = binding.editor as { caret?: EditorCaret }
  const lines: { index: number; id: string; gap: number; below: boolean }[] = []
  for (let index = 0; index < blocks.getBlocksCount(); index += 1) {
    const block = blocks.getBlockByIndex(index)
    if (block === undefined) continue
    // A picture, a diagram or a rule has no text to put a caret in (Editor.js would only select it).
    if (block.holder.querySelector('[contenteditable="true"]') === null) continue
    const rect = block.holder.getBoundingClientRect()
    lines.push({ index, id: block.id, gap: point === null ? index : gap(point.y, rect), below: point !== null && point.y > rect.bottom })
  }
  // The nearest first.
  lines.sort((a, b) => a.gap - b.gap || a.index - b.index)
  for (const line of lines) {
    // Editor.js is told which block is current, then the binding puts the caret in its text.
    const told = caret?.setToBlock(line.index, line.below ? 'end' : 'start') ?? false
    if (binding.setCaret(line.id, line.below ? MAX : 0) || told) return true
  }
  return false
}

/** Puts the caret where a page opened to be written in should have it. */
export function focusPage(binding: PageBinding, holder: HTMLElement, focus: AutoFocus): void {
  if (focus === false) return
  const point = focus === true ? null : focus
  if (point !== null && focusUnder(holder, point)) return
  focusNear(binding, point)
}
