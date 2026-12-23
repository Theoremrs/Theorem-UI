// SOURCING: lib/pages/note-markdown (`importNoteBlocks`), @theorem/automerge-editorjs (`blockView`) and the
// controller's `SelectionTarget`.
//
// What a paste or a drop means, decided from what the clipboard carries and where the caret is, with no
// page written and no event touched: the hook in ./page-paste-drop does what this says.
import { blockView, fromElement, safeHref } from '@theorem/automerge-editorjs'
import type { MarkSpan, PageCapabilities, PageDocument } from '@theorem/automerge-editorjs'
import type { SelectionTarget } from 'editorjs-cn/controller'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { splitInlineSyntax } from '@/lib/pages/inline-syntax'
import type { InlineLink } from '@/lib/pages/inline-syntax'
import { importNoteBlocks } from '@/lib/pages/note-markdown'

const BARE_URL = /^https?:\/\/[^\s]+$/i
/** Blocks whose text is code or source: a paste there is theirs, whatever it looks like. */
const LITERAL_KINDS = new Set(['code', 'math', 'mermaid'])

/** True when plain pasted text carries multi-block or block-level Markdown syntax. */
export function looksLikeStructuredMarkdown(text: string): boolean {
  if (text.includes('\n\n') || text.includes('\r\n\r\n')) return true
  return /^(#{1,6}\s|```|~~~|>\s|[-*+]\s|\d+\.\s|---\s*$|\|.+\||\$\$)/m.test(
    text,
  )
}

/** A text block with nothing in it: where a pasted block takes the place of the line. */
export function isEmptyTextLine(
  capabilities: PageCapabilities,
  view: { kind: string; text: string; trashed: boolean } | undefined,
): boolean {
  return (
    view !== undefined &&
    !view.trashed &&
    capabilities.kinds.get(view.kind)?.textBearing === true &&
    view.text.trim() === ''
  )
}

/** The block the caret or selection is in, when the selection sits in one. */
export function focusedBlockOf(selection: SelectionTarget | null | undefined): string | null {
  if (selection?.kind === 'caret') return selection.at.blockId
  if (selection?.kind === 'range') return selection.start.blockId
  return null
}

/** The selected span when it lies inside one block and is not empty. */
export function selectedSpan(
  selection: SelectionTarget | null | undefined,
): { blockId: string; start: number; end: number } | null {
  if (selection?.kind !== 'range') return null
  if (selection.start.blockId !== selection.end.blockId) return null
  if (selection.end.offset <= selection.start.offset) return null
  return {
    blockId: selection.start.blockId,
    start: selection.start.offset,
    end: selection.end.offset,
  }
}

export type PasteDecision =
  /** Leave the paste to the editor. */
  | { readonly kind: 'native' }
  /** A bare address pasted over selected text: the text becomes the link. */
  | { readonly kind: 'link-selection'; readonly span: { blockId: string; start: number; end: number }; readonly url: string }
  /** A bare address pasted at the caret: a link, and the choice of what else it could be. */
  | { readonly kind: 'link'; readonly blockId: string; readonly url: string }
  /** A line with `[[Note]]` or `#tag` in it: the words and the links typing them makes, at the caret or over the selection. */
  | {
      readonly kind: 'inline'
      readonly blockId: string
      readonly pieces: ReadonlyArray<string | InlineLink>
      readonly over: { blockId: string; start: number; end: number } | null
    }
  /** One line of text copied with its formatting: the words and the marks (bold, italic, a link...) it carried. */
  | {
      readonly kind: 'rich'
      readonly blockId: string
      readonly text: string
      readonly marks: readonly MarkSpan[]
      readonly over: { blockId: string; start: number; end: number } | null
    }
  /** Markdown that is more than a line: blocks, taking the selected text's place when there is some. */
  | {
      readonly kind: 'blocks'
      readonly specs: readonly BlockSpec[]
      readonly after: string | null
      readonly over: { blockId: string; start: number; end: number } | null
    }

/** One line pasted with wiki links or tags in it, written the way typing them writes them. */
function inlineLinks(input: PasteInput, focusedId: string | null): PasteDecision | undefined {
  if (focusedId === null || /[\r\n]/.test(input.plain.trim())) return undefined
  const pieces = splitInlineSyntax(input.plain.trim())
  if (!pieces.some((piece) => typeof piece !== 'string')) return undefined
  return { kind: 'inline', blockId: focusedId, pieces, over: selectedSpan(input.selection) }
}

/** The marks a copied page's markup may bring in: the ones every text block of this page can hold. */
const PASTED_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'highlight', 'link'])

/** One property of an element's `style` attribute (the last given), lower-cased, or undefined. */
function styled(element: Element, property: string): string | undefined {
  const style = element.getAttribute('style')
  if (style === null) return undefined
  let found: string | undefined
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon > 0 && declaration.slice(0, colon).trim().toLowerCase() === property) {
      found = declaration.slice(colon + 1).trim().toLowerCase()
    }
  }
  return found
}

const weightSays = (weight: string | undefined): boolean | undefined => {
  if (weight === undefined) return undefined
  if (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600) return true
  if (weight === 'normal' || weight === 'lighter' || Number(weight) < 600) return false
  return undefined
}
const slantSays = (slant: string | undefined): boolean | undefined =>
  slant === 'italic' || slant === 'oblique' ? true : slant === 'normal' ? false : undefined
const lineSays = (element: Element, line: string): boolean | undefined => {
  const lines = `${styled(element, 'text-decoration-line') ?? ''} ${styled(element, 'text-decoration') ?? ''}`
  return lines.includes(line) ? true : /\bnone\b/.test(lines) ? false : undefined
}

/** Tags a style may speak for as a mark, and the ones that are replaced by the marks it asks for (the rest keep their element). */
const MARK_TAGS: Record<string, string> = { B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's' }
const REPLACED = new Set([...Object.keys(MARK_TAGS), 'SPAN', 'FONT'])

/**
 * Bold, italic, underline and strike as the copy's own styles say them, as the tags `fromElement` reads. Docs,
 * Word and web pages mark them with `font-weight`, `font-style` and `text-decoration` on a span, and Docs wraps
 * every copy in a `<b>` that a style makes normal. Only those three properties are read, and only where an
 * element has one: where a style says nothing, its tag stands.
 */
function tagStyles(root: Element): void {
  for (const element of [...root.querySelectorAll('*')]) {
    const weight = weightSays(styled(element, 'font-weight'))
    const slant = slantSays(styled(element, 'font-style'))
    const under = lineSays(element, 'underline')
    const strike = lineSays(element, 'line-through')
    if (weight === undefined && slant === undefined && under === undefined && strike === undefined) continue
    const own = MARK_TAGS[element.tagName]
    const wants = [
      (weight ?? own === 'b') ? 'b' : '',
      (slant ?? own === 'i') ? 'i' : '',
      (under ?? own === 'u') ? 'u' : '',
      (strike ?? own === 's') ? 's' : '',
    ].filter((tag) => tag !== '')
    const replaced = REPLACED.has(element.tagName)
    if (!replaced && element.tagName !== 'A' && element.tagName !== 'P' && element.tagName !== 'DIV') continue
    // The element's children go into the marks its style asks for, outermost first.
    const doc = element.ownerDocument
    let outer: Element | null = null
    let inner: Element | null = null
    for (const tag of wants) {
      const wrapper = doc.createElement(tag)
      if (inner === null) outer = wrapper
      else inner.appendChild(wrapper)
      inner = wrapper
    }
    if (outer === null) {
      // Nothing is asked for: a mark's own tag that a style undoes (`<b style="font-weight:normal">`) is just its content.
      if (replaced) {
        const content = doc.createDocumentFragment()
        while (element.firstChild !== null) content.appendChild(element.firstChild)
        element.replaceWith(content)
      }
      continue
    }
    while (element.firstChild !== null) inner!.appendChild(element.firstChild)
    if (replaced) element.replaceWith(outer)
    else element.appendChild(outer)
  }
}

/** An address a pasted link may keep: whole, with a host (or the address of a mail or a phone), and no space in it. */
function pastedAddress(href: string): string | null {
  const address = safeHref(href)
  if (address === null || /\s/.test(address)) return null
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.hostname === '' ? null : address
  if (url.protocol === 'mailto:') {
    try {
      return /[^\s@]+@[^\s@]+/.test(decodeURIComponent(url.pathname)) ? address : null
    } catch {
      // An escape that is not one (`a%@b.co`): not an address to keep, and not a reason to lose the paste.
      return null
    }
  }
  if (url.protocol === 'tel:') return /\d/.test(url.pathname) ? address : null
  return null
}

/**
 * One line copied with its formatting (the clipboard carries `text/html` beside the plain text): its words and the marks
 * it carried that this block can hold: from its tags and from the `font-weight`, `font-style` and
 * `text-decoration` of its styles, and nothing else of it (not a class, an id or any other style). A link is kept
 * only as a whole address with a host that the page may follow. Undefined when there is no such mark to keep,
 * or the markup says other words than the plain text does (then the plain text is what was meant).
 */
function richLine(input: PasteInput, focusedId: string | null, kind: string): PasteDecision | undefined {
  const html = input.html
  if (html === undefined || html === '' || focusedId === null || /[\r\n]/.test(input.plain.trim())) return undefined
  const allowed = new Set((input.capabilities.kinds.get(kind)?.marks ?? []).map((mark) => mark.key))
  const body = new DOMParser().parseFromString(html, 'text/html').body
  tagStyles(body)
  const parsed = fromElement(body)
  const text = parsed.text.trim()
  if (text !== input.plain.trim().replace(/\u00a0/g, ' ')) return undefined
  const lead = parsed.text.length - parsed.text.trimStart().length
  const marks: MarkSpan[] = []
  for (const mark of parsed.marks) {
    if (!PASTED_MARKS.has(mark.name) || !allowed.has(mark.name)) continue
    const value = mark.name === 'link' ? pastedAddress(String(mark.value)) : true
    if (value === null) continue
    const start = Math.max(0, mark.start - lead)
    const end = Math.min(text.length, mark.end - lead)
    if (end > start) marks.push({ ...mark, value, start, end })
  }
  if (marks.length === 0) return undefined
  return { kind: 'rich', blockId: focusedId, text, marks, over: selectedSpan(input.selection) }
}

export interface PasteInput {
  /** `text/html` of the clipboard, when it carries some. */
  readonly html?: string
  readonly plain: string
  readonly selection: SelectionTarget | null | undefined
  /** The block the caret is in, from the selection, the editor's focus or the event's target. */
  readonly focusedId: string | null
  readonly page: PageDocument
  readonly capabilities: PageCapabilities
}

/**
 * Text pasted into the page. Markdown that is more than a line becomes blocks, preferred even when the
 * clipboard also carries rich HTML (a copy from a rendered page carries both); an address becomes a link.
 */
export function decidePaste(input: PasteInput): PasteDecision {
  const trimmed = input.plain.trim()
  const { focusedId, page } = input
  if (!trimmed) return { kind: 'native' }
  const focusedKind =
    focusedId && page.blocks[focusedId] ? blockView(page, focusedId).kind : 'paragraph'
  if (LITERAL_KINDS.has(focusedKind)) return { kind: 'native' }

  if (BARE_URL.test(trimmed) && focusedId) {
    const span = selectedSpan(input.selection)
    return span
      ? { kind: 'link-selection', span, url: trimmed }
      : { kind: 'link', blockId: focusedId, url: trimmed }
  }
  if (!looksLikeStructuredMarkdown(input.plain)) {
    return inlineLinks(input, focusedId) ?? richLine(input, focusedId, focusedKind) ?? { kind: 'native' }
  }
  const specs = importNoteBlocks(input.plain, input.capabilities)
  const isMoreThanALine =
    specs.length > 1 || (specs.length === 1 && specs[0]!.kind !== 'paragraph')
  if (!isMoreThanALine) return { kind: 'native' }
  return {
    kind: 'blocks',
    specs,
    after: focusedId,
    over: selectedSpan(input.selection),
  }
}

/** What a dropped or pasted file becomes in this page. */
export type FilePlacement = 'markdown' | 'image' | 'attachment' | 'embed'

export function placementOf(file: File, capabilities: PageCapabilities): FilePlacement {
  const name = file.name.toLowerCase()
  if (name.endsWith('.md') || file.type === 'text/markdown') return 'markdown'
  if (file.type.startsWith('image/') && capabilities.kinds.has('image')) return 'image'
  return capabilities.kinds.has('attachment') ? 'attachment' : 'embed'
}

/**
 * The block to place something after: `id` when it is still in the page, else the closest block that is.
 * A block taken out of the page keeps its parent and place, so the nearest earlier sibling is the line the
 * person was on; failing that the next one, then the parent, then the last block, then the start (null).
 */
export function nearestLiveBlock(page: PageDocument, id: string | null): string | null {
  if (id === null) return null
  const live = (candidate: string) =>
    page.blocks[candidate] !== undefined && !blockView(page, candidate).trashed
  if (live(id)) return id
  if (page.blocks[id] === undefined) return lastLiveBlock(page)
  const gone = blockView(page, id)
  const siblings = Object.keys(page.blocks)
    .filter((other) => live(other))
    .map((other) => blockView(page, other))
    .filter((view) => view.parent === gone.parent)
    .sort(byOrder)
  const before = siblings.filter((view) => view.orderKey < gone.orderKey).at(-1)
  const found = before ?? siblings.find((view) => view.orderKey > gone.orderKey)
  if (found) return found.id
  return gone.parent === null ? lastLiveBlock(page) : nearestLiveBlock(page, gone.parent)
}

/** Blocks in the order the page shows them: by their order key, not by when they were made. */
const byOrder = (a: { orderKey: string }, b: { orderKey: string }) =>
  a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0

function lastLiveBlock(page: PageDocument): string | null {
  const ids = Object.keys(page.blocks).filter((id) => !blockView(page, id).trashed)
  const roots = ids
    .map((id) => blockView(page, id))
    .filter((view) => view.parent === null)
    .sort(byOrder)
  return roots.at(-1)?.id ?? null
}
