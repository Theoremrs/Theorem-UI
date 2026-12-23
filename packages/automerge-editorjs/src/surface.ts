// SOURCING: none - the contract between the binding and a block tool that draws its own text (a CodeMirror
// code block, a paragraph with chips inside it), in place of the one contenteditable the built-in tools draw.
//
// The binding reads a block's text from its DOM and patches it in place. A tool whose DOM is not the
// binding's HTML (`html.ts`) attaches a surface to its root element instead: the binding then reads the
// text through `read` and draws page changes through `write`, and never parses or rewrites that DOM.
// Whatever the surface's DOM does, a change in it still reaches the binding as any DOM change does: the
// binding watches the whole editor, and Editor.js reports the block as changed.

import type { MarkSpan } from './page.ts'
import { fromElement, fromItems } from './html.ts'
import type { ParsedText } from './html.ts'

/** What a surface holds now: text in UTF-16 units, marks over it, and a checklist's per-line flags. */
export interface SurfaceText extends ParsedText {
  /** A checklist's flag for each line; absent when the surface does not show flags. */
  flags?: boolean[]
}

export interface PageTextSurface {
  /** The text (and marks; a literal kind such as code has none) the person sees now. */
  read(): SurfaceText
  /**
   * Show the page's text and marks, and a checklist's flags (null otherwise), keeping the person's caret
   * on the same text. Called only when they differ from what `read` returns.
   */
  write(text: string, marks: readonly MarkSpan[], flags: readonly boolean[] | null): void
  /** The caret's UTF-16 offset in the text, or null when the caret is not in this block. */
  caret?(): number | null
  /** Put the caret at a UTF-16 offset and focus the surface. */
  setCaret?(index: number): void
}

const surfaces = new WeakMap<Element, PageTextSurface>()

/** The attribute that marks a surface's element, so the binding finds it in a block. */
export const SURFACE_ATTRIBUTE = 'data-page-surface'

/**
 * Attach `surface` to `element`, the root a block tool's `render` returns (or an element inside it). The
 * element must carry the attributes the binding compares to redraw a block whose attribute changed, as the
 * built-in tool's element does: `data-level` for a heading, `data-language` for code, `data-style` for a
 * list.
 */
export function attachPageSurface(element: HTMLElement, surface: PageTextSurface): void {
  surfaces.set(element, surface)
  element.setAttribute(SURFACE_ATTRIBUTE, '')
}

/** The surface in a block's holder, with its element; null when the block uses the binding's HTML. */
export function surfaceIn(holder: HTMLElement): { element: HTMLElement; surface: PageTextSurface } | null {
  const element = holder.querySelector<HTMLElement>(`[${SURFACE_ATTRIBUTE}]`)
  if (element === null) return null
  const surface = surfaces.get(element)
  return surface === undefined ? null : { element, surface }
}

/**
 * The text, marks and flags of the data Editor.js hands a tool's constructor for a page block (`text` HTML,
 * or a list's `html` items), so a surface tool draws its first state without parsing the binding's HTML.
 */
export function textOfData(data: { text?: unknown; html?: unknown }, checklist = false): SurfaceText {
  const template = document.createElement('template')
  if (typeof data.html === 'string') {
    template.innerHTML = data.html
    const { text, marks, flags } = fromItems(template.content, checklist)
    return checklist ? { text, marks, flags } : { text, marks }
  }
  template.innerHTML = typeof data.text === 'string' ? data.text : ''
  return fromElement(template.content)
}
