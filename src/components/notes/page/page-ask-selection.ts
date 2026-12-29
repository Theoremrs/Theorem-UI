// SOURCING: Editorcn's flattened DOM selection, the page binding's fromItems/fromElement readers, and DOM Range.
import { blockView, fromElement, fromItems } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { checkOffset } from 'editorjs-cn/controller'
import type {
  EditorController,
  RangeTarget,
  TextPoint,
} from 'editorjs-cn/controller'

const inputSelector =
  '[contenteditable="true"]:not([data-page-aside], [data-page-aside] *)'

/** A canonical block counts toward a selection only when it is shown by this editor. */
export function shownAskBlock(
  holder: HTMLElement | null,
  id: string,
): HTMLElement | null {
  const block = holder?.querySelector<HTMLElement>(
    `.ce-block[data-id="${CSS.escape(id)}"]`,
  )
  if (
    !block ||
    block.closest('.note-engine__holder') !== holder ||
    block.closest('[hidden], [data-fold-hidden="true"]')
  )
    return null
  const style = block.ownerDocument.defaultView?.getComputedStyle(block)
  return style?.display === 'none' ||
    style?.visibility === 'hidden' ||
    style?.visibility === 'collapse'
    ? null
    : block
}

const samePoint = (a: TextPoint, b: TextPoint) =>
  a.blockId === b.blockId && a.offset === b.offset

/** Read an endpoint with the same HTML reader as the Page binding. The marked clone never enters the editor. */
function canonicalPoint(
  input: HTMLElement,
  node: Node,
  offset: number,
  text: string,
  read: (root: Node) => string,
): number | null {
  const path: number[] = []
  for (let child = node; child !== input;) {
    const parent = child.parentNode
    if (!parent) return null
    path.push(Array.from<Node>(parent.childNodes).indexOf(child))
    child = parent
  }
  const copy = input.cloneNode(true)
  const anchor = path
    .reverse()
    .reduce<Node>((parent, index) => parent.childNodes[index]!, copy)
  let marker = '\uFDD0'
  while (text.includes(marker)) marker += '\uFDD1'
  const range = input.ownerDocument.createRange()
  range.setStart(anchor, offset)
  range.collapse(true)
  range.insertNode(input.ownerDocument.createTextNode(marker))
  const marked = read(copy)
  const at = marked.indexOf(marker)
  return at >= 0 &&
    marked.slice(0, at) + marked.slice(at + marker.length) === text
    ? at
    : null
}

/** Convert the captured controller endpoints, or refuse when the live DOM cannot prove a multiline offset. */
export function askSelection(
  page: PageDocument,
  holder: HTMLElement | null,
  target: RangeTarget,
  controller: Pick<EditorController, 'captureSelection'>,
): RangeTarget | null {
  if (!holder) return null
  const current = controller.captureSelection()
  const selection = holder.ownerDocument.getSelection()
  const native =
    selection &&
    selection.rangeCount > 0 &&
    !selection.isCollapsed &&
    current?.kind === 'range' &&
    current.documentId === target.documentId &&
    samePoint(current.start, target.start) &&
    samePoint(current.end, target.end)
      ? selection.getRangeAt(0)
      : null

  const convert = (
    point: TextPoint,
    node?: Node,
    offset?: number,
  ): TextPoint | null => {
    const block = shownAskBlock(holder, point.blockId)
    if (!block || !page.blocks[point.blockId]) return null
    const input = block.querySelector<HTMLElement>(inputSelector)
    if (!input || input.closest('.ce-block') !== block) return null
    const { kind, text } = blockView(page, point.blockId)
    const read = (root: Node) =>
      kind === 'list' || kind === 'checklist'
        ? fromItems(root, kind === 'checklist').text
        : fromElement(root).text
    if (read(input) !== text) return null
    const at =
      node && offset !== undefined && input.contains(node)
        ? canonicalPoint(input, node, offset, text, read)
        : input.textContent.replace(/\u00a0/g, ' ') === text
          ? point.offset
          : null
    return at !== null && checkOffset(text, at).ok
      ? { blockId: point.blockId, offset: at }
      : null
  }
  const start = convert(
    target.start,
    native?.startContainer,
    native?.startOffset,
  )
  const end = convert(target.end, native?.endContainer, native?.endOffset)
  return start && end ? { ...target, start, end } : null
}
