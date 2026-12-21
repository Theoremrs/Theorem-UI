// SOURCING: none; the browser's own scroll and computed style.
//
// Where a pane's caret and scroll were, so opening the note again finds them.
import type { PageBinding } from '@theorem/automerge-editorjs'

export interface PanePlace {
  readonly block: string
  /** UTF-16 offset in the block's text. */
  readonly caret: number
  readonly scrollTop: number
}

export const places = new Map<string, PanePlace>()

function scrollerOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('[data-note-scroll]')
}

export function placeOf(binding: PageBinding, holder: HTMLElement): PanePlace | null {
  const caret = binding.caret()
  if (caret === null) return null
  return {
    block: caret.block,
    caret: caret.index,
    scrollTop: scrollerOf(holder)?.scrollTop ?? 0,
  }
}

export function restore(
  binding: PageBinding,
  holder: HTMLElement,
  place: PanePlace,
): void {
  binding.setCaret(place.block, place.caret)
  const scroller = scrollerOf(holder)
  if (scroller !== null) scroller.scrollTop = place.scrollTop
}

/**
 * Whether this pane is the one on screen.
 *
 * The notes workspace and the shell's dock both render every open pane and hide
 * the ones that are not in front (dockview's `defaultRenderer`), so a pane can
 * mount while nobody is looking at it. A pane that is not on screen must not
 * steal the document selection from the note the person is typing in.
 */
export function paneOnScreen(
  style: { readonly visibility: string; readonly display: string },
  rects: number,
): boolean {
  return style.visibility !== 'hidden' && style.display !== 'none' && rects > 0
}

export function onScreen(element: HTMLElement): boolean {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (style === undefined) return true
  return paneOnScreen(style, element.getClientRects().length)
}

