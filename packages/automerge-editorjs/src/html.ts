// SOURCING: the Editor.js 2.31.7 inline markup its built-in tools write (`<b>`, `<i>`, `<a href>`, plus
// `<u>`, `<s>`, `<code class="inline-code">`, `<mark>` from the common inline tools) and the mark keys of
// `theorem-block-registry` (`InlineToolKind::mark_key`). Mentions, citations and references have no
// Editor.js toolbar markup; they ride a `<span data-mark>` so an edit around them keeps them.
//
// Text and marks are the page's; HTML is only how Editor.js shows them. Offsets are UTF-16 code units,
// the same units Automerge's JS text and `marksOf` use.

import { safeHref } from './links.ts'
import type { MarkSpan } from './page.ts'

type MarkValue = string | true

const TAG_FOR: Record<string, string> = {
  bold: 'b',
  italic: 'i',
  underline: 'u',
  strike: 's',
  code: 'code',
  highlight: 'mark',
}

const MARK_FOR_TAG: Record<string, string> = {
  B: 'bold',
  STRONG: 'bold',
  I: 'italic',
  EM: 'italic',
  U: 'underline',
  S: 'strike',
  STRIKE: 'strike',
  DEL: 'strike',
  CODE: 'code',
  MARK: 'highlight',
}

/** Nesting order, outermost first, so the same marks always produce the same markup. */
const ORDER = ['link', 'mention', 'citation', 'reference', 'bold', 'italic', 'underline', 'strike', 'highlight', 'code']
/** Every mark key this markup can carry: `ORDER` lists exactly the keys `toHtml` and `fromElement` handle. */
export const MARK_KEYS: ReadonlySet<string> = new Set(ORDER)
const rank = (name: string) => {
  const at = ORDER.indexOf(name)
  return at < 0 ? ORDER.length : at
}

/**
 * A space the editor must be told is there. A browser shows no space at the end of a line, at its start or after
 * another space, and typing next to one removes it; a typed one is an `&nbsp;` for that reason. Markup that has
 * a plain one there would lose it the moment the person typed beside it (`#tag ` redrawn as a link, then
 * `beta`, was `#tagbeta`). `fromElement` reads the non-breaking space back as the space it is.
 */
const unseenSpace = (text: string, at: number): boolean =>
  text[at] === ' ' &&
  (at === 0 ||
    at === text.length - 1 ||
    text[at - 1] === ' ' ||
    text[at - 1] === '\n' ||
    text[at + 1] === ' ' ||
    text[at + 1] === '\n')

const LINE_TAGS = new Set(['LI', 'DIV', 'P', 'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

/**
 * Turn a non-breaking space the browser typed into an ordinary one where nothing needs it. A browser types a
 * space it would otherwise lose as `&nbsp;`, and after a bold or italic word keeps every later space of that run
 * non-breaking: a line of them is one word the width cannot wrap, so it breaks inside a word. Only a space at an
 * edge of a line or beside another space is one the browser would hide, so only that stays (`unseenSpace` draws
 * the same ones). A line is the text, a `<br>`, or an item of a list. The text a person reads, and the page,
 * are the same before and after (`fromElement` reads both as a space). Returns how many were turned.
 *
 * The caret keeps its place: an ordinary space is put in before the old one and the old one removed, so a caret
 * after it stays after.
 */
export function settleSpaces(root: Element): number {
  if (!(root.textContent ?? '').includes('\u00a0')) return 0
  // The text as a browser lays it out: each character with its node, and a line break where a line ends.
  const chars: Array<{ char: string; node: Text | null; offset: number }> = []
  const lineBreak = () => {
    if (chars.length > 0 && chars[chars.length - 1]!.node !== null) chars.push({ char: '\n', node: null, offset: 0 })
  }
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const value = (node as Text).data
      for (let offset = 0; offset < value.length; offset += 1) chars.push({ char: value[offset]!, node: node as Text, offset })
      return
    }
    if (node.nodeType !== 1) return
    const element = node as Element
    if (element.tagName === 'BR') {
      chars.push({ char: '\n', node: null, offset: 0 })
      return
    }
    const line = LINE_TAGS.has(element.tagName)
    if (line) lineBreak()
    for (const child of element.childNodes) walk(child)
    if (line) lineBreak()
  }
  for (const child of root.childNodes) walk(child)
  const hides = (char: string | undefined) => char === undefined || char === '\n' || char === ' ' || char === '\u00a0'
  const turn: Array<{ node: Text; offset: number }> = []
  chars.forEach((entry, at) => {
    if (entry.char !== '\u00a0' || entry.node === null) return
    if (!hides(chars[at - 1]?.char) && !hides(chars[at + 1]?.char)) turn.push({ node: entry.node, offset: entry.offset })
  })
  // Later offsets first, so an earlier change never moves a later one (each is one character for one).
  for (const { node, offset } of turn.reverse()) {
    node.insertData(offset, ' ')
    node.deleteData(offset + 1, 1)
  }
  return turn.length
}

/** Markup for `whole.slice(from, to)`: escaped, line breaks as `<br>`, and the spaces a browser would hide kept. */
function escapeText(whole: string, from: number, to: number): string {
  let html = ''
  for (let at = from; at < to; at += 1) {
    const char = whole[at] as string
    html +=
      char === '&'
        ? '&amp;'
        : char === '<'
          ? '&lt;'
          : char === '>'
            ? '&gt;'
            : char === '\n'
              ? '<br>'
              : unseenSpace(whole, at)
                ? '&nbsp;'
                : char
  }
  return html
}
const escapeAttr = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * A link is drawn with an `href` only when `safeHref` allows its address. Otherwise it is an anchor with no
 * `href`, so nothing can open it, and the address rides `data-blocked-href` (read back as the same mark, drawn
 * after the text by the page's CSS and named in its title), so the text stays text and nothing is lost.
 */
function linkOpen(address: string): string {
  const href = safeHref(address)
  if (href !== null) return `<a href="${escapeAttr(address)}">`
  const shown = escapeAttr(address)
  return `<a data-blocked-href="${shown}" title="${shown}">`
}

function open(name: string, value: MarkValue): string {
  if (name === 'link') return linkOpen(String(value))
  const tag = TAG_FOR[name]
  if (tag === 'code') return '<code class="inline-code">'
  if (tag !== undefined) return `<${tag}>`
  return `<span data-mark="${escapeAttr(name)}" data-value="${escapeAttr(JSON.stringify(value))}">`
}

function close(name: string): string {
  if (name === 'link') return '</a>'
  const tag = TAG_FOR[name]
  return tag !== undefined ? `</${tag}>` : '</span>'
}

/** Markup for a block's text and marks. */
export function toHtml(text: string, marks: readonly MarkSpan[]): string {
  if (text.length === 0) return ''
  const cuts = new Set<number>([0, text.length])
  for (const mark of marks) {
    cuts.add(Math.max(0, Math.min(text.length, mark.start)))
    cuts.add(Math.max(0, Math.min(text.length, mark.end)))
  }
  const points = [...cuts].sort((a, b) => a - b)
  let html = ''
  for (let i = 0; i + 1 < points.length; i += 1) {
    const start = points[i] as number
    const end = points[i + 1] as number
    const active = marks
      .filter((mark) => mark.start <= start && mark.end >= end)
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    html +=
      active.map((mark) => open(mark.name, mark.value)).join('') +
      escapeText(text, start, end) +
      [...active].reverse().map((mark) => close(mark.name)).join('')
  }
  // A last line break needs one more <br> to show, and `fromElement` reads a trailing unmarked <br> as
  // Editor.js's placeholder, not a line: without this, text ending in a newline would lose it when read back.
  if (text.endsWith('\n')) html += '<br>'
  return html
}

export interface ParsedText {
  text: string
  marks: MarkSpan[]
}

const isLine = (node: Node | null): boolean =>
  node !== null && node.nodeType === 1 && ((node as Element).tagName === 'DIV' || (node as Element).tagName === 'P')

/** Read a contenteditable back to text and marks. Unknown elements contribute their text and no mark. */
export function fromElement(root: Node): ParsedText {
  let text = ''
  const runs: Array<{ name: string; value: MarkValue; start: number; end: number }> = []
  // The lines a browser's Enter makes (a dictation, an autocorrect and an extension make the same): each
  // `<div>` or `<p>` is a line, and so is whatever stands after one.
  let sawLine = false
  let afterLine = false
  const startAfterLine = () => {
    if (!afterLine) return
    afterLine = false
    text += '\n'
  }
  const walk = (node: Node, active: Array<[string, MarkValue]>) => {
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? ''
      if (value !== '') startAfterLine()
      text += value.replace(/\u00a0/g, ' ')
      return
    }
    if (node.nodeType !== 1) return
    const element = node as Element
    if (element.tagName === 'BR') {
      // Editor.js keeps a trailing <br> in an emptied paragraph, and a browser keeps one in a line it made
      // (`<div><br></div>`): neither is a line the person wrote.
      const placeholder = element.nextSibling === null && (element.parentNode === root || isLine(element.parentNode))
      if (!placeholder) {
        startAfterLine()
        text += '\n'
      }
      return
    }
    if (isLine(element)) {
      if (text.length > 0 || sawLine) text += '\n'
      sawLine = true
      afterLine = false
      element.childNodes.forEach((child) => walk(child, active))
      afterLine = true
      return
    }
    if ((element.textContent ?? '') !== '') startAfterLine()
    let mark: [string, MarkValue] | undefined
    const byTag = MARK_FOR_TAG[element.tagName]
    if (byTag !== undefined) mark = [byTag, true]
    else if (element.tagName === 'A' && element.getAttribute('href') !== null) {
      mark = ['link', element.getAttribute('href') as string]
    } else if (element.tagName === 'A' && element.getAttribute('data-blocked-href') !== null) {
      mark = ['link', element.getAttribute('data-blocked-href') as string]
    } else if (element.getAttribute('data-mark') !== null) {
      const raw = element.getAttribute('data-value')
      let value: MarkValue = true
      try {
        const parsed = raw === null ? true : JSON.parse(raw)
        value = typeof parsed === 'string' ? parsed : true
      } catch {
        value = true
      }
      mark = [element.getAttribute('data-mark') as string, value]
    }
    const start = text.length
    const next = mark === undefined ? active : [...active, mark]
    element.childNodes.forEach((child) => walk(child, next))
    if (mark !== undefined && text.length > start) {
      runs.push({ name: mark[0], value: mark[1], start, end: text.length })
    }
  }
  root.childNodes.forEach((child) => walk(child, []))
  return { text, marks: normalize(runs) }
}

/** Merge touching or overlapping runs of the same mark and value: `<b>a</b><b>b</b>` is one bold span. */
export function normalize(marks: readonly MarkSpan[]): MarkSpan[] {
  const sorted = [...marks].sort(
    (a, b) => a.name.localeCompare(b.name) || String(a.value).localeCompare(String(b.value)) || a.start - b.start,
  )
  const out: MarkSpan[] = []
  for (const mark of sorted) {
    const last = out[out.length - 1]
    if (last !== undefined && last.name === mark.name && last.value === mark.value && mark.start <= last.end) {
      last.end = Math.max(last.end, mark.end)
    } else {
      out.push({ ...mark })
    }
  }
  return out
}

/** Per code unit, the value each mark name holds (`undefined` where absent). */
export function markTable(length: number, marks: readonly MarkSpan[]): Map<string, Array<MarkValue | undefined>> {
  const table = new Map<string, Array<MarkValue | undefined>>()
  for (const mark of marks) {
    let row = table.get(mark.name)
    if (row === undefined) {
      row = new Array<MarkValue | undefined>(length).fill(undefined)
      table.set(mark.name, row)
    }
    for (let i = Math.max(0, mark.start); i < Math.min(length, mark.end); i += 1) row[i] = mark.value
  }
  return table
}

export interface MarkEdit {
  name: string
  start: number
  end: number
  /** `null` clears the mark over the range. */
  value: MarkValue | null
}

/** The fewest range writes that turn `from` marks into `to` marks over text of `length` code units. */
export function markEdits(length: number, from: readonly MarkSpan[], to: readonly MarkSpan[]): MarkEdit[] {
  const before = markTable(length, from)
  const after = markTable(length, to)
  const names = [...new Set([...before.keys(), ...after.keys()])].sort()
  const edits: MarkEdit[] = []
  for (const name of names) {
    const a = before.get(name)
    const b = after.get(name)
    let i = 0
    while (i < length) {
      const want = b?.[i]
      if ((a?.[i]) === want) {
        i += 1
        continue
      }
      let j = i + 1
      while (j < length && b?.[j] === want && a?.[j] !== want) j += 1
      edits.push({ name, start: i, end: j, value: want ?? null })
      i = j
    }
  }
  return edits
}

/** The one replaced range that turns `from` into `to`: common prefix and suffix kept. */
export function textEdit(from: string, to: string): { index: number; remove: number; insert: string } | null {
  if (from === to) return null
  let prefix = 0
  const max = Math.min(from.length, to.length)
  while (prefix < max && from.charCodeAt(prefix) === to.charCodeAt(prefix)) prefix += 1
  // Never split a surrogate pair: back off to its high half.
  if (prefix > 0 && isLowSurrogate(from.charCodeAt(prefix)) ) prefix -= 1
  let suffix = 0
  while (
    suffix < max - prefix &&
    from.charCodeAt(from.length - 1 - suffix) === to.charCodeAt(to.length - 1 - suffix)
  ) {
    suffix += 1
  }
  if (suffix > 0 && isLowSurrogate(from.charCodeAt(from.length - suffix))) suffix -= 1
  return {
    index: prefix,
    remove: from.length - prefix - suffix,
    insert: to.slice(prefix, to.length - suffix),
  }
}

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

/*
 * Lists and checklists. The page keeps a list's items as the lines of the block's text (`theorem-doc-session`
 * `blocks.rs`), so a mark sits on the line it was made on, and a
 * checklist's per-line flags in its `checked` attribute. In the editor each line is one `<li>`.
 */

/** The `<li>` markup for a list's text. `flags` (a checklist's) adds each line's check box. */
export function itemsHtml(text: string, marks: readonly MarkSpan[], flags: readonly boolean[] | null): string {
  const lines = text.length === 0 ? [''] : text.split('\n')
  let start = 0
  let html = ''
  lines.forEach((line, index) => {
    const end = start + line.length
    const inLine = marks
      .filter((mark) => mark.start < end && mark.end > start)
      .map((mark) => ({ ...mark, start: Math.max(mark.start, start) - start, end: Math.min(mark.end, end) - start }))
    const body = line.length === 0 ? '<br>' : toHtml(line, inLine)
    if (flags === null) html += `<li>${body}</li>`
    else {
      const checked = flags[index] === true
      html +=
        `<li data-checked="${checked}"><span class="page-check" contenteditable="false" role="checkbox" ` +
        `aria-checked="${checked}"></span>${body}</li>`
    }
    start = end + 1
  })
  return html
}

export interface ParsedItems extends ParsedText {
  /** Each line's flag, read from `data-checked` (false when absent). */
  flags: boolean[]
  /** Whether the markup is what `itemsHtml` would draw: one `<li>` per line, each with its check box. */
  canonical: boolean
}

/**
 * Read a list's `<li>`s back to the page's lines, marks and flags. Content outside any `<li>` (a browser
 * can leave some there) is a line of its own. A mark that runs to a line's end and on from the next
 * line's start covers the line break between them, so a mark drawn across lines reads back as one.
 */
export function fromItems(root: Node, checklist: boolean): ParsedItems {
  const lines: ParsedText[] = []
  const flags: boolean[] = []
  let canonical = true
  let loose: Node[] = []
  const takeLoose = () => {
    if (loose.length === 0) return
    const holder = (root.ownerDocument ?? document).createElement('div')
    for (const node of loose) holder.append(node.cloneNode(true))
    const parsed = fromElement(holder)
    if (parsed.text.length > 0 || loose.some((node) => node.nodeType === 1)) {
      lines.push(parsed)
      flags.push(false)
      canonical = false
    }
    loose = []
  }
  root.childNodes.forEach((node) => {
    if (node.nodeType === 1 && (node as Element).tagName === 'LI') {
      takeLoose()
      const item = node as HTMLElement
      lines.push(fromElement(item))
      // A checklist item's flag is its box's; an item without one (a browser split it off) is unchecked.
      const box = checklist ? item.querySelector<HTMLElement>(':scope > .page-check') : null
      flags.push(box?.getAttribute('aria-checked') === 'true')
      if (checklist && box === null) canonical = false
    } else if (node.nodeType === 3 && (node.nodeValue ?? '').trim() === '') {
      // Whitespace between items is markup, not text.
    } else {
      loose.push(node)
    }
  })
  takeLoose()
  let text = ''
  const runs: MarkSpan[] = []
  lines.forEach((line, index) => {
    if (index > 0) text += '\n'
    const offset = text.length
    for (const mark of line.marks) {
      const shifted = { ...mark, start: mark.start + offset, end: mark.end + offset }
      const previous = runs.find(
        (run) => run.name === mark.name && run.value === mark.value && run.end === offset - 1 && mark.start === 0,
      )
      if (previous !== undefined) previous.end = shifted.end
      else runs.push(shifted)
    }
    text += line.text
  })
  return { text, marks: normalize(runs), flags, canonical }
}
