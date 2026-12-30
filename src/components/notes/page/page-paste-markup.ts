// SOURCING: @theorem/automerge-editorjs (`safeHref`), read against the markup Google Docs, Word, web pages and spreadsheets copy.
//
// What a pasted piece of markup is allowed to say, read the same way wherever it is read (one line, or blocks): its
// marks from tags and from the three styles that mean one, its links only as whole addresses. Nothing else of it
// is read: not a class, an id, a script or a handler.
import { safeHref } from '@theorem/automerge-editorjs'

/** The marks a copied page's markup may bring in: the ones every text block of this page can hold. */
export const PASTED_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'highlight', 'link'])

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
export function tagStyles(root: Element): void {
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
export function pastedAddress(href: string): string | null {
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


/** Docs, Word and web pages underline every link: an underline over just a link's words is the link's own look, not a mark. */
export function withoutLinkUnderline<T extends { name?: string; mark?: string; start: number; end: number }>(marks: readonly T[]): T[] {
  const nameOf = (mark: T) => mark.name ?? mark.mark
  const links = marks.filter((mark) => nameOf(mark) === 'link')
  return marks.filter((mark) => nameOf(mark) !== 'underline' || !links.some((link) => link.start <= mark.start && link.end >= mark.end))
}

/** More than this is not read as markup at all: the plain text goes in as the editor's own paste. */
export const MAX_MARKUP = 4_000_000

/** Elements that act or draw something that is not text, whatever they hold (SVG and MathML are lower-case in a parsed page). */
const NOT_TEXT = new Set([
  'script', 'style', 'noscript', 'template', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math',
  'canvas', 'video', 'audio', 'source', 'track', 'img', 'picture', 'map', 'area', 'select', 'option', 'textarea', 'button',
  'dialog', 'head', 'meta', 'link', 'title', 'base',
])

const ZERO_SIZE = /^0(?:\.0+)?(?:px|em|rem|pt|%|in|cm|mm)?$/
const TINY_BOX = /^(?:0(?:\.0+)?|1(?:\.0+)?)px$/

/** Whether a style or an attribute hides an element: what a browser does not show is not on the clipboard as text either. */
function hidden(element: Element): boolean {
  if (element.hasAttribute('hidden')) return true
  const style = element.getAttribute('style')
  if (style === null) return false
  if (
    /(?:^|;)\s*display\s*:\s*none\b/i.test(style) ||
    /(?:^|;)\s*visibility\s*:\s*hidden\b/i.test(style)
  ) {
    return true
  }
  const opacity = styled(element, 'opacity')
  if (opacity !== undefined && /^0(?:\.0+)?$/.test(opacity)) return true
  const fontSize = styled(element, 'font-size')
  if (fontSize !== undefined && ZERO_SIZE.test(fontSize)) return true
  const clip = styled(element, 'clip')
  if (clip !== undefined && /^rect\(\s*0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?[\s,]+0(?:px)?\s*\)$/.test(clip)) {
    return true
  }
  const clipPath = styled(element, 'clip-path')
  if (clipPath !== undefined && /^inset\(\s*(?:50|100)%/.test(clipPath)) return true
  if (
    /(?:^|;)\s*(?:left|top|right|bottom|margin-left|text-indent)\s*:\s*-\s*[1-9]\d{2,}(?:\.\d+)?(?:px|em|rem|vw|vh|%|pt|in|cm|mm)\b/i.test(
      style,
    )
  ) {
    return true
  }
  const pos = styled(element, 'position')
  if (
    element.getAttribute('aria-hidden') === 'true' &&
    (pos === 'absolute' || pos === 'fixed') &&
    /(?:^|;)\s*(?:left|top|right|bottom)\s*:\s*-/i.test(style)
  ) {
    return true
  }
  const overflow = styled(element, 'overflow')
  const width = styled(element, 'width')
  const height = styled(element, 'height')
  if (
    overflow === 'hidden' &&
    width !== undefined &&
    height !== undefined &&
    (ZERO_SIZE.test(width) || TINY_BOX.test(width)) &&
    (ZERO_SIZE.test(height) || TINY_BOX.test(height))
  ) {
    return true
  }
  return false
}

interface Parsed {
  readonly html: string
  readonly raw: HTMLElement
  prepared?: HTMLElement
}
let last: Parsed | undefined

/**
 * The markup parsed once, whoever asks: the same string is not parsed again by the next reader of one paste (one line, blocks,
 * code, files). Null for none and for more than `MAX_MARKUP`. What is returned is not to be written to.
 */
export function rawMarkup(html: string | undefined): HTMLElement | null {
  if (html === undefined || html === '' || html.length > MAX_MARKUP) return null
  if (last?.html !== html) last = { html, raw: new DOMParser().parseFromString(html, 'text/html').body }
  return last.raw
}

/**
 * The same, as it can be read: what acts or is not text (scripts, styles, frames, forms' controls, pictures, SVG, hidden
 * elements) is gone wherever it stands, and a style that means bold, italic, underline or strike is its tag
 * (`tagStyles`). A copy of the parse, made once. Not to be written to.
 */
export function readableMarkup(html: string | undefined): HTMLElement | null {
  const raw = rawMarkup(html)
  if (raw === null || last === undefined) return null
  if (last.prepared === undefined) {
    const body = raw.cloneNode(true) as HTMLElement
    for (const element of [...body.querySelectorAll('*')]) {
      if (NOT_TEXT.has(element.localName) || hidden(element)) element.remove()
    }
    tagStyles(body)
    last.prepared = body
  }
  return last.prepared
}
