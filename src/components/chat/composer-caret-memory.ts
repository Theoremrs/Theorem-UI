// SOURCING: the composer's own selection reads and writes (./composer-dom).
//
// The composer remembers where its caret or selection was in a prose block, so
// that focus coming back to the editor from elsewhere on the page (a dialog it
// opened, a button it pressed) finds the person's place again. The browser
// does not: a click inside a dialog moves the document selection out of the
// editable, and a focus() that follows puts a caret at the start of the block.
//
// What is remembered is a block id and two text offsets, not a DOM range: the
// block can be drawn again from the draft between the leaving and the return.
// A code block keeps its selection in its own CodeMirror view, which keeps it.
import { caretOffsets, setSelectionOffsets } from './composer-dom'

interface Remembered {
  readonly block: string
  readonly start: number
  readonly end: number
  readonly backward: boolean
}

export interface CaretMemoryOptions {
  /**
   * A count that goes up each time the composer places the caret itself (a
   * refocus after a send, the end of the draft on a thread switch). A return
   * that the composer placed is not the browser's, and is left as placed.
   */
  readonly placements: () => number
}

const proseBlockOf = (
  holder: HTMLElement,
  node: Node | null,
): HTMLElement | null => {
  const start = node?.nodeType === 1 ? (node as Element) : node?.parentElement
  const block = start?.closest<HTMLElement>('[data-block-id]') ?? null
  return block !== null && holder.contains(block) && block.dataset.kind !== 'code'
    ? block
    : null
}

/** Remember the caret in `holder`; give it back on a focus from outside. */
export function rememberCaret(
  holder: HTMLElement,
  { placements }: CaretMemoryOptions,
): () => void {
  const doc = holder.ownerDocument
  let remembered: Remembered | null = null
  let pointer = false
  let pending: ReturnType<typeof setTimeout> | undefined

  const onSelection = () => {
    // The caret the browser puts in on a focus is not one to remember: it is
    // what is being put back.
    if (pending !== undefined) return
    const selection = doc.getSelection()
    if (selection === null || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!holder.contains(range.startContainer)) return
    const block = proseBlockOf(holder, range.startContainer)
    const offsets = block === null ? null : caretOffsets(block)
    const id = block?.dataset.blockId
    if (block === null || offsets === null || id === undefined) {
      remembered = null
      return
    }
    remembered = {
      block: id,
      ...offsets,
      backward:
        selection.anchorNode !== null &&
        selection.anchorNode === selection.focusNode &&
        selection.anchorOffset > selection.focusOffset,
    }
  }

  const onFocusIn = (event: FocusEvent) => {
    // Only a focus that enters the editor from outside it: a move between its
    // own blocks puts the caret where the move says.
    if (pointer || holder.contains(event.relatedTarget as Node | null)) return
    const memory = remembered
    // Focus put on another block is put there on purpose: only a return to the
    // block the person left gives them back their place in it.
    if (
      memory === null ||
      (event.target as HTMLElement).dataset.blockId !== memory.block
    )
      return
    const asked = placements()
    clearTimeout(pending)
    // The browser puts its own caret in after the focus event; this goes in
    // after that, and only over a caret nobody else has set since.
    pending = setTimeout(() => {
      pending = undefined
      if (asked !== placements()) return
      const element = holder.querySelector<HTMLElement>(
        `[data-block-id="${memory.block}"]`,
      )
      if (element === null || element.dataset.kind === 'code') return
      // Only over the caret the browser puts at the start of a block it is
      // given focus without one: a caret anywhere else, or a selection, was
      // put there by the person or by the composer.
      const now = caretOffsets(element)
      if (now === null || now.start !== 0 || now.end !== 0) return
      if (memory.start === 0 && memory.end === 0) return
      setSelectionOffsets(element, memory.start, memory.end, memory.backward)
    }, 0)
  }

  // A press in the editor places the caret where it lands.
  const press = () => {
    pointer = true
  }
  const release = () => {
    pointer = false
  }

  doc.addEventListener('selectionchange', onSelection)
  holder.addEventListener('focusin', onFocusIn)
  holder.addEventListener('pointerdown', press, true)
  holder.addEventListener('mousedown', press, true)
  doc.addEventListener('pointerup', release, true)
  doc.addEventListener('mouseup', release, true)
  doc.addEventListener('pointercancel', release, true)
  return () => {
    clearTimeout(pending)
    doc.removeEventListener('selectionchange', onSelection)
    holder.removeEventListener('focusin', onFocusIn)
    holder.removeEventListener('pointerdown', press, true)
    holder.removeEventListener('mousedown', press, true)
    doc.removeEventListener('pointerup', release, true)
    doc.removeEventListener('mouseup', release, true)
    doc.removeEventListener('pointercancel', release, true)
  }
}
