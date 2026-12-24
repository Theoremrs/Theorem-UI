// SOURCING: ./page-paste-markup (what markup may say: marks, links), @theorem/automerge-editorjs (`fromElement`,
// the reader the page uses for a line's marks, and `CHECKED_ATTR`) and lib/pages/markdown-blocks (`BlockSpec`, which the
// Markdown importer also makes, so a paste of blocks is written by the code a Markdown paste is written by).
//
// Markup copied from Google Docs, Word, a web page, Notion, a rendered Markdown file or a spreadsheet range, as the
// blocks it shows: paragraphs, headings, bulleted, numbered and check lists, quotes, code, tables, rules, and the
// marks and links in their text. Read from a parsed copy, so nothing in it runs and nothing it names is fetched; only
// tags, `font-weight`, `font-style`, `text-decoration`, a link's address, a code block's language class, a task box's
// state and a table's rows are read. A list's depth is not kept, as in the Markdown importer (its items are lines of
// one block).
import { CHECKED_ATTR, fromElement } from '@theorem/automerge-editorjs'
import type { PageCapabilities } from '@theorem/automerge-editorjs'
import type { BlockSpec, MarkSpan } from '@/lib/pages/markdown-blocks'
import { PASTED_MARKS, pastedAddress, readableMarkup, withoutLinkUnderline } from './page-paste-markup'

/** Navigation is not the copy's content (what acts or is not text is already gone: `readableMarkup`). */
const SKIPPED = new Set(['NAV'])
/** Elements that are a line (or lines) of their own, or hold some. */
const CONTAINERS = new Set([
  'DIV', 'P', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY',
  'ADDRESS', 'CENTER', 'FORM', 'DL', 'DT', 'DD', 'BODY', 'HTML', 'LI', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'TD', 'TH', 'CAPTION',
])
const HEADING = /^H([1-6])$/

const isElement = (node: Node): node is Element => node.nodeType === 1

interface Line {
  text: string
  marks: MarkSpan[]
}

/** The markup's blocks in the kinds `capabilities` declares, or null when it holds none worth making. */
export function htmlBlocks(html: string, capabilities: PageCapabilities): BlockSpec[] | null {
  const body = readableMarkup(html)
  if (body === null) return null
  const doc = body.ownerDocument
  const declares = (kind: string) => capabilities.kinds.has(kind)
  const allowedMarks = (kind: string): ReadonlySet<string> =>
    new Set((capabilities.kinds.get(kind)?.marks ?? []).map((mark) => mark.key))
  const specs: BlockSpec[] = []

  /** The words and marks of some inline nodes: whitespace as a browser shows it, marks as `fromElement` reads them. */
  const line = (nodes: readonly Node[], kind: string): Line => {
    const holder = doc.createElement('span')
    for (const node of nodes) holder.appendChild(node.cloneNode(true))
    collapse(holder)
    const parsed = fromElement(holder)
    const allowed = allowedMarks(kind)
    const lead = parsed.text.length - parsed.text.trimStart().length
    const text = parsed.text.trim()
    const marks: MarkSpan[] = []
    for (const mark of parsed.marks) {
      if (!PASTED_MARKS.has(mark.name) || !allowed.has(mark.name)) continue
      // A heading is bold already: Docs marks its words bold as well.
      if (kind === 'heading' && mark.name === 'bold' && mark.start <= lead && mark.end >= lead + text.length) continue
      const value = mark.name === 'link' ? pastedAddress(String(mark.value)) : true
      if (value === null) continue
      const start = Math.max(0, mark.start - lead)
      const end = Math.min(text.length, mark.end - lead)
      if (end > start) marks.push({ start, end, mark: mark.name, value })
    }
    return { text, marks: withoutLinkUnderline(marks) }
  }

  const paragraph = (nodes: readonly Node[], kind = 'paragraph', attrs?: Record<string, unknown>): BlockSpec | null => {
    const { text, marks } = line(nodes, kind)
    if (text === '') return null
    return { kind, text, ...(marks.length > 0 ? { marks } : {}), ...(attrs === undefined ? {} : { attrs }) }
  }

  /** Whether `element` holds a block of its own (then it is a container of lines, not one line). */
  const holdsBlocks = (element: Element): boolean =>
    element.querySelector('p,div,ul,ol,li,h1,h2,h3,h4,h5,h6,blockquote,pre,table,hr,tr') !== null

  const taskBox = (item: Element): HTMLInputElement | null => {
    const box = item.querySelector<HTMLInputElement>(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"], :scope > label > input[type="checkbox"]')
    return box
  }

  /** Items of a list as lines, nested lists' items following their parent's (the page has no depth). */
  const items = (list: Element, out: Array<Line & { checked: boolean | undefined }>): void => {
    for (const child of [...list.children]) {
      if (child.tagName !== 'LI') {
        if (child.tagName === 'UL' || child.tagName === 'OL') items(child, out)
        continue
      }
      const box = taskBox(child)
      const checked = box === null ? undefined : box.hasAttribute('checked')
      const own: Node[] = []
      const nested: Element[] = []
      const gather = (node: Node) => {
        for (const part of [...node.childNodes]) {
          if (isElement(part)) {
            if (SKIPPED.has(part.tagName)) continue
            if (part.tagName === 'UL' || part.tagName === 'OL') nested.push(part)
            else if (part.tagName === 'INPUT') continue
            else if (part.tagName === 'P' || part.tagName === 'DIV') {
              // A paragraph of an item is a further line of it.
              if (own.length > 0) own.push(child.ownerDocument.createElement('br'))
              gather(part)
            } else own.push(part)
          } else own.push(part)
        }
      }
      gather(child)
      const { text, marks } = line(own, 'list')
      if (text !== '' || checked !== undefined) out.push({ text: text.replaceAll('\n', ' '), marks, checked })
      for (const list2 of nested) items(list2, out)
    }
  }

  const list = (element: Element): void => {
    const lines: Array<Line & { checked: boolean | undefined }> = []
    items(element, lines)
    emitList(lines, element.tagName === 'OL')
  }

  const emitList = (lines: ReadonlyArray<Line & { checked: boolean | undefined }>, ordered: boolean): void => {
    const runs: Array<Array<Line & { checked: boolean | undefined }>> = []
    for (const item of lines) {
      const run = runs.at(-1)
      if (run !== undefined && (run[0]?.checked !== undefined) === (item.checked !== undefined)) run.push(item)
      else runs.push([item])
    }
    for (const run of runs) {
      let at = 0
      const marks: MarkSpan[] = []
      for (const item of run) {
        marks.push(...item.marks.map((mark) => ({ ...mark, start: mark.start + at, end: mark.end + at })))
        at += item.text.length + 1
      }
      const text = run.map((item) => item.text).join('\n')
      const withMarks = marks.length > 0 ? { marks } : {}
      if (run[0]?.checked === undefined) {
        if (declares('list')) specs.push({ kind: 'list', text, ...withMarks, attrs: { style: ordered ? 'ordered' : 'unordered' } })
        else for (const item of run) specs.push({ kind: 'paragraph', text: item.text })
      } else if (declares('checklist')) {
        const checked = run.map((item) => item.checked === true)
        specs.push({ kind: 'checklist', text, ...withMarks, ...(checked.includes(true) ? { attrs: { [CHECKED_ATTR]: checked } } : {}) })
      } else for (const item of run) specs.push({ kind: 'paragraph', text: item.text })
    }
  }

  const cell = (element: Element): string => {
    const holder = doc.createElement('span')
    for (const node of [...element.childNodes]) holder.appendChild(node.cloneNode(true))
    collapse(holder)
    const parsed = fromElement(holder)
    const links = parsed.marks
      .filter((mark) => mark.name === 'link')
      .map((mark) => ({ mark, href: pastedAddress(String(mark.value)) }))
      .filter((entry): entry is { mark: (typeof parsed.marks)[number]; href: string } => entry.href !== null)
      .sort((left, right) => right.mark.start - left.mark.start)
    // A link in a cell stays written as Markdown, as the importer writes it.
    const written = links.reduce(
      (held, { mark, href }) => `${held.slice(0, mark.start)}[${held.slice(mark.start, mark.end)}](${href})${held.slice(mark.end)}`,
      parsed.text,
    )
    return written.replace(/\s*\n\s*/g, ' ').trim()
  }

  const table = (element: Element): void => {
    // A table's caption is a paragraph before it.
    const caption = [...element.children].find((child) => child.tagName === 'CAPTION')
    if (caption !== undefined) {
      const made = paragraph([...caption.childNodes])
      if (made !== null) specs.push(made)
    }
    const rows = [...element.querySelectorAll('tr')].filter((row) => row.closest('table') === element)
    const grid = rows.map((row) => [...row.children].filter((child) => child.tagName === 'TD' || child.tagName === 'TH').map(cell))
    const width = Math.max(0, ...grid.map((row) => row.length))
    if (width === 0 || grid.length === 0) return
    const padded = grid.map((row) => [...row, ...Array.from({ length: width - row.length }, () => '')])
    const headings = rows[0] !== undefined && [...rows[0].children].filter((child) => child.tagName === 'TD' || child.tagName === 'TH').every((child) => child.tagName === 'TH')
    if (declares('table')) specs.push({ kind: 'table', text: '', attrs: { rows: padded, with_headings: headings } })
    else for (const row of padded) specs.push({ kind: 'paragraph', text: row.join('\t') })
  }

  const languageOf = (pre: Element): string | undefined => {
    for (const element of [pre, ...pre.querySelectorAll('code')]) {
      const found = /(?:^|\s)(?:language|lang)-([\w+#.-]{1,30})(?:\s|$)/.exec(element.getAttribute('class') ?? '')
      if (found?.[1] !== undefined) return found[1]
    }
    return undefined
  }

  const code = (element: Element): void => {
    // Line breaks as they are shown: a `<br>` is one, the text's own are kept.
    const clone = element.cloneNode(true) as Element
    for (const br of clone.querySelectorAll('br')) br.replaceWith('\n')
    const text = clone.textContent.replace(/\u00a0/g, ' ').replace(/^\n+|\n+$/g, '')
    if (text.trim() === '') return
    const language = languageOf(element)
    if (declares('code')) specs.push({ kind: 'code', text, ...(language === undefined ? {} : { attrs: { language } }) })
    else specs.push({ kind: 'paragraph', text })
  }

  const MSO_LIST_CLASS = /\bMsoListParagraph\w*\b/i
  const MSO_ORDERED_PREFIX = /^[\s\u00a0]*(\d+|[a-z]|[ivxlcdm]+)[.)][\s\u00a0]+/i
  const MSO_BULLET_PREFIX = /^[\s\u00a0]*([·•◦▪▫–—\-o§])[\s\u00a0]+/

  /** The sign of a Word list paragraph (`<span style="mso-list:Ignore">·</span>` or `MsoListParagraph` with leading marker). */
  const wordItem = (element: Element): { ordered: boolean; viaClass: boolean } | null => {
    if (element.tagName !== 'P') return null
    const marker = element.querySelector('[style*="mso-list"][style*="ignore" i]')
    if (marker !== null) {
      const ordered = /^(\d+|[a-z]|[ivxlcdm]+)[.)]$/i.test(marker.textContent.replace(/[\s\u00a0]+/g, ''))
      return { ordered, viaClass: false }
    }
    if (!MSO_LIST_CLASS.test(element.getAttribute('class') ?? '')) return null
    const text = element.textContent ?? ''
    if (MSO_ORDERED_PREFIX.test(text)) return { ordered: true, viaClass: true }
    if (MSO_BULLET_PREFIX.test(text)) return { ordered: false, viaClass: true }
    return null
  }

  const stripLeadingMarker = (copy: Element, ordered: boolean): void => {
    const match = (ordered ? MSO_ORDERED_PREFIX : MSO_BULLET_PREFIX).exec(copy.textContent ?? '')
    if (match === null) return
    let remaining = match[0].length
    const walker = copy.ownerDocument.createTreeWalker(copy, 4 /* SHOW_TEXT */)
    for (let node = walker.nextNode(); node !== null && remaining > 0; node = walker.nextNode()) {
      const value = node.nodeValue ?? ''
      if (value.length <= remaining) {
        remaining -= value.length
        node.nodeValue = ''
      } else {
        node.nodeValue = value.slice(remaining)
        remaining = 0
      }
    }
  }

  /** What an element holds, block by block; inline content between blocks is gathered into paragraphs. */
  const read = (parent: Element, quoted = false): void => {
    let run: Node[] = []
    const flush = () => {
      if (run.length === 0) return
      const made = paragraph(run, quoted && declares('quote') ? 'quote' : 'paragraph')
      run = []
      if (made !== null) specs.push(made)
    }
    // Word's list paragraphs (a sign in a span Word marks `mso-list:Ignore`, or `MsoListParagraph` with a leading sign) run on into one list.
    let word: Array<{ element: Element; ordered: boolean; viaClass: boolean }> = []
    const flushWord = () => {
      if (word.length === 0) return
      const ordered = word[0]!.ordered
      const lines = word.map((entry) => {
        const copy = entry.element.cloneNode(true) as Element
        if (entry.viaClass) stripLeadingMarker(copy, entry.ordered)
        else copy.querySelector('[style*="mso-list" i]')?.remove()
        return { ...line([...copy.childNodes], 'list'), checked: undefined }
      })
      word = []
      emitList(lines.filter((item) => item.text !== ''), ordered)
    }
    for (const node of [...parent.childNodes]) {
      const foundWord = isElement(node) ? wordItem(node) : null
      if (foundWord !== null) {
        flush()
        word.push({ element: node as Element, ...foundWord })
        continue
      }
      flushWord()
      if (!isElement(node)) {
        if (node.nodeType === 3) run.push(node)
        continue
      }
      const tag = node.tagName
      if (SKIPPED.has(tag)) continue
      const heading = HEADING.exec(tag)
      if (heading !== null) {
        flush()
        const made = paragraph([...node.childNodes], declares('heading') ? 'heading' : 'paragraph', declares('heading') ? { level: Number(heading[1]) } : undefined)
        if (made !== null) specs.push(made)
      } else if (tag === 'UL' || tag === 'OL') {
        flush()
        list(node)
      } else if (tag === 'BLOCKQUOTE') {
        flush()
        read(node, true)
      } else if (tag === 'PRE') {
        flush()
        code(node)
      } else if (tag === 'TABLE') {
        flush()
        table(node)
      } else if (tag === 'HR') {
        flush()
        if (declares('divider')) specs.push({ kind: 'divider', text: '' })
      } else if (CONTAINERS.has(tag) && (holdsBlocks(node) || tag === 'TABLE')) {
        flush()
        read(node, quoted)
      } else if (CONTAINERS.has(tag)) {
        // One line of its own (a paragraph, a division with only inline content).
        flush()
        const made = paragraph([...node.childNodes], quoted && declares('quote') ? 'quote' : 'paragraph')
        if (made !== null) specs.push(made)
      } else if (holdsBlocks(node)) {
        // An element this does not know (a spreadsheet's wrapper round its table) that holds blocks is a container.
        flush()
        read(node, quoted)
      } else {
        run.push(node)
      }
    }
    flush()
    flushWord()
  }

  read(body)
  return specs.length === 0 ? null : specs
}

/**
 * Whitespace as a browser shows it: runs collapse to one space, across the nodes of a line too (`<b>big </b> world` has one space
 * between the words), and a space at the start of a line or after a line break goes; except where text is preformatted (`<pre>`).
 */
function collapse(root: Element): void {
  const walker = root.ownerDocument.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */)
  let spaced = true // the line starts: no space is shown at its start
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.nodeType === 1) {
      if ((node as Element).tagName === 'BR') spaced = true
      continue
    }
    if ((node.parentElement?.closest('pre') ?? null) !== null) {
      spaced = (node.nodeValue ?? '').endsWith(' ')
      continue
    }
    let value = (node.nodeValue ?? '').replace(/[ \t\r\n\f]+/g, ' ')
    if (spaced && value.startsWith(' ')) value = value.slice(1)
    if (value !== '') spaced = value.endsWith(' ')
    node.nodeValue = value
  }
}
