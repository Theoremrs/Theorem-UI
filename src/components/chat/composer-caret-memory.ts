// SOURCING: the composer's own selection reads and writes (./composer-dom).
//
// The composer remembers where its caret or selection was in a prose block, so
// that focus coming back to the editor from elsewhere on the page (a dialog it
// opened, a button it pressed) finds the person's place again. The browser
// does not: a click inside a dialog moves the document selection out of the
// editable, and a focus() that follows puts a caret at the start of the block.
//
// The same place decides the tab order. Each block is an editable of its own and
// would be a stop of its own, so Tab would land on the first block and Shift+Tab
// on the last whichever way the person came; the box is one stop instead, the
// block they were last in (the last block, the first time), and arriving there
// by keyboard puts the caret where they left it, or at the end of the draft.
//
// What is remembered is a block id and two text offsets, not a DOM range: the
// block can be drawn again from the draft between the leaving and the return.
// A code block keeps its selection in its own CodeMirror view, which keeps it.
import {
  caretOffsets,
  setCaretOffset,
  setSelectionOffsets,
} from './composer-dom'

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
  return block !== null &&
    holder.contains(block) &&
    block.dataset.kind !== 'code'
    ? block
    : null
}

/** What Tab can reach in a block: the block itself, or a code block's own editor. */
const stopOf = (block: HTMLElement): HTMLElement | null =>
  block.dataset.kind === 'code'
    ? block.querySelector<HTMLElement>('.cm-content')
    : block.contentEditable === 'true'
      ? block
      : null

/** Remember the caret in `holder`; give it back on a focus from outside. */
export function rememberCaret(
  holder: HTMLElement,
  { placements }: CaretMemoryOptions,
): () => void {
  const doc = holder.ownerDocument
  let remembered: Remembered | null = null
  let pointer = false
  let pending: ReturnType<typeof setTimeout> | undefined
  let arriving: ReturnType<typeof setTimeout> | undefined
  /** The block the person was last in, which the box's one tab stop is in. */
  let last: string | undefined

  /** One block takes Tab: the one the person was last in, else the last of the draft. */
  const arrange = () => {
    const blocks = [...holder.querySelectorAll<HTMLElement>('[data-block-id]')]
    const stops = blocks.flatMap((block) => {
      const stop = stopOf(block)
      return stop === null ? [] : [{ id: block.dataset.blockId, stop }]
    })
    const chosen = stops.find((one) => one.id === last) ?? stops.at(-1)
    for (const one of stops) one.stop.tabIndex = one === chosen ? 0 : -1
  }
  const watch = new MutationObserver(arrange)
  watch.observe(holder, { childList: true, subtree: true })
  arrange()

  const onSelection = () => {
    const selection = doc.getSelection()
    if (selection === null || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (!holder.contains(range.startContainer)) return
    const inside = (
      range.startContainer.nodeType === 1
        ? (range.startContainer as Element)
        : range.startContainer.parentElement
    )?.closest<HTMLElement>('[data-block-id]')
    if (
      inside?.dataset.blockId !== undefined &&
      inside.dataset.blockId !== last
    ) {
      last = inside.dataset.blockId
      arrange()
    }
    // The caret the browser puts in on a focus is not one to remember: it is
    // what is being put back.
    if (pending !== undefined) return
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
    const target = event.target as HTMLElement
    // The first arrival, with no place yet: the end of the draft, which is where the box's one stop is.
    if (memory === null) {
      if (
        target.dataset.blockId === undefined ||
        target.dataset.kind === 'code'
      )
        return
      clearTimeout(arriving)
      const asked = placements()
      arriving = setTimeout(() => {
        const now = caretOffsets(target)
        if (asked !== placements() || now === null) return
        if (now.start === 0 && now.end === 0)
          setCaretOffset(target, target.textContent.length)
      }, 0)
      return
    }
    // Focus put on another block is put there on purpose: only a return to the
    // block the person left gives them back their place in it.
    if (target.dataset.blockId !== memory.block) return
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

  // The block editor moves to the next or previous block on a Tab pressed anywhere in the document, from the
  // block it was last in, so Tab from the field before the box landed on its last block and Shift+Tab from
  // the field after it on its first. A Tab that starts outside any editor is not its to read.
  const quiet = (event: KeyboardEvent) => {
    if (
      event.key === 'Tab' &&
      event.target instanceof Element &&
      event.target.closest('.codex-editor') === null
    )
      Object.defineProperty(event, 'keyCode', { value: 0 })
  }

  // On the window, which hears a key before the document where the block editor listens.
  const view = doc.defaultView
  view?.addEventListener('keydown', quiet, true)
  doc.addEventListener('selectionchange', onSelection)
  holder.addEventListener('focusin', onFocusIn)
  // The browser says a selection changed a moment after it did, which can be after the person has left: what
  // they left is read as they leave.
  holder.addEventListener('focusout', onSelection)
  holder.addEventListener('pointerdown', press, true)
  holder.addEventListener('mousedown', press, true)
  doc.addEventListener('pointerup', release, true)
  doc.addEventListener('mouseup', release, true)
  doc.addEventListener('pointercancel', release, true)
  return () => {
    watch.disconnect()
    clearTimeout(arriving)
    clearTimeout(pending)
    view?.removeEventListener('keydown', quiet, true)
    doc.removeEventListener('selectionchange', onSelection)
    holder.removeEventListener('focusin', onFocusIn)
    holder.removeEventListener('focusout', onSelection)
    holder.removeEventListener('pointerdown', press, true)
    holder.removeEventListener('mousedown', press, true)
    doc.removeEventListener('pointerup', release, true)
    doc.removeEventListener('mouseup', release, true)
    doc.removeEventListener('pointercancel', release, true)
  }
}
