// SOURCING: none. Hand-rolled because no package models a highlight that is a Markdown block carrying its own id: Obsidian's callout (`> [!type]`, already parsed by the Markdown handler's remark callout plugin) and its block id (`^id`, six base-36 characters as the contract's block identity writes them) are the Markdown, and the Selection and Range DOM APIs find the text again.
//
// A highlight is a block in the media object's body:
//
//     > [!highlight] Page 2
//     > the sentence that was selected ^k3x9ab
//
// Its block id is the annotation id. The PDF and the reader draw their marks
// from the blocks, so deleting the block deletes the mark, and nothing else is
// stored.

export type Highlight = {
  /** The block id, which is also the annotation id. */
  id: string
  text: string
  /** The PDF page it is on; absent for a highlight in a weblink's reader. */
  page?: number
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
const ID_LENGTH = 6

/** Six base-36 characters, as the contract's block identity has them. */
export function mintBlockId() {
  const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH))
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('')
}

/** A selection's text on one line, as a block holds it. */
export const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The Markdown block for a highlight. */
export function highlightMarkdown({ id, text, page }: Highlight) {
  const title = page === undefined ? '' : ` Page ${page}`
  return `> [!highlight]${title}\n> ${squash(text)} ^${id}`
}

/** The body with a highlight block added at its end. */
export function withHighlight(markdown: string, highlight: Highlight) {
  const body = markdown.replace(/\s+$/, '')
  return `${body}${body ? '\n\n' : ''}${highlightMarkdown(highlight)}\n`
}

const BLOCK =
  /^> \[!highlight\](?:[ \t]+Page[ \t]+(\d+))?[ \t]*\n> (.*?)[ \t]+\^([a-z0-9]{6})[ \t]*$/gm

/** The highlight blocks a body holds, in order. */
export function parseHighlights(markdown: string): Highlight[] {
  return Array.from(markdown.matchAll(BLOCK), (match) => ({
    id: match[3]!,
    text: match[2]!,
    ...(match[1] ? { page: Number(match[1]) } : {}),
  }))
}

// ---- Finding a highlight's text again ----------------------------------------------

/**
 * The first place `text` is written under `root`, whitespace aside, as a DOM
 * Range; null when it is not there. A selection can run through several text
 * nodes (a PDF's text layer has one span per run), so the nodes are read as
 * one string and mapped back.
 */
export function locateText(root: Node, text: string): Range | null {
  const needle = squash(text)
  if (!needle) return null
  const document = root.ownerDocument ?? (root as Document)
  const walker = document.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */)
  const nodes: Array<{ node: Text; start: number }> = []
  let flat = ''
  let walked: Node | null
  while ((walked = walker.nextNode())) {
    nodes.push({ node: walked as Text, start: flat.length })
    flat += (walked as Text).data
  }
  // The text with whitespace runs as one space, each character remembering where it was.
  let squashed = ''
  const origin: number[] = []
  for (let i = 0; i < flat.length; i++) {
    const space = /\s/.test(flat[i]!)
    if (space && (squashed === '' || squashed.endsWith(' '))) continue
    squashed += space ? ' ' : flat[i]
    origin.push(i)
  }
  const found = squashed.indexOf(needle)
  if (found < 0) return null
  const at = (flatIndex: number, end: boolean) => {
    const entry = [...nodes]
      .reverse()
      .find(({ start }) => (end ? start < flatIndex : start <= flatIndex))
    return entry && { node: entry.node, offset: flatIndex - entry.start }
  }
  const from = at(origin[found]!, false)
  const to = at(origin[found + needle.length - 1]! + 1, true)
  if (!from || !to) return null
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  return range
}

/** A rectangle as fractions of its page, so it holds at any zoom. */
export type Fraction = { x: number; y: number; width: number; height: number }

/** Where `text` is on the page, as fractions of the page element's box. */
export function rectsOf(page: HTMLElement, text: string): Fraction[] {
  const range = locateText(page, text)
  const box = page.getBoundingClientRect()
  if (!range || !box.width || !box.height) return []
  return Array.from(range.getClientRects(), (rect) => ({
    x: (rect.left - box.left) / box.width,
    y: (rect.top - box.top) / box.height,
    width: rect.width / box.width,
    height: rect.height / box.height,
  })).filter((rect) => rect.width > 0 && rect.height > 0)
}

/**
 * The text a selection covers within one page element, and where, when the
 * selection is inside it.
 */
export function selectionIn(
  page: HTMLElement,
  selection: Selection | null = page.ownerDocument.defaultView?.getSelection() ??
    null,
) {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return undefined
  const range = selection.getRangeAt(0)
  if (!page.contains(range.commonAncestorContainer)) return undefined
  const text = squash(selection.toString())
  return text ? { text, rect: range.getBoundingClientRect() } : undefined
}

// ---- Marks in running text (a weblink's reader) --------------------------------------

export type Segment = { text: string; id?: string }

/**
 * `paragraph` cut into plain runs and highlighted runs, where each highlight's
 * text first appears (whitespace aside). Overlaps keep the earlier one.
 */
export function splitByHighlights(
  paragraph: string,
  highlights: ReadonlyArray<Pick<Highlight, 'id' | 'text'>>,
): Segment[] {
  const text = squash(paragraph)
  const spans = highlights
    .flatMap(({ id, text: marked }) => {
      const start = text.indexOf(squash(marked))
      return start < 0 || !marked.trim()
        ? []
        : [{ id, start, end: start + squash(marked).length }]
    })
    .sort((a, b) => a.start - b.start)
  const segments: Segment[] = []
  let at = 0
  for (const span of spans) {
    if (span.start < at) continue
    if (span.start > at) segments.push({ text: text.slice(at, span.start) })
    segments.push({ text: text.slice(span.start, span.end), id: span.id })
    at = span.end
  }
  if (at < text.length) segments.push({ text: text.slice(at) })
  return segments
}
