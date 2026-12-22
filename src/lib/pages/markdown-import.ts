// SOURCING: mdast-util-from-markdown with micromark-extension-gfm / mdast-util-gfm and the frontmatter pair
// (the grammar the composer, the sent message and a canvas text card are read in), mdast (the node types),
// @theorem/automerge-editorjs (`CHECKED_ATTR`, the checklist's stored flags, `PageCapabilities`) and
// ./markdown-blocks (`BlockSpec`, `MarkSpan`: the blocks a page is built from).
//
// The blocks a person's Markdown describes: a reopened composer draft, an edited message, a transcript.
// A note's Markdown, which holds more kinds, is read by ./note-markdown.
//
// Nothing the person wrote is dropped. A node the draft has no block for (a table, HTML, a reference
// definition, a list holding more than lines of text) is kept as a paragraph of its own source, and an
// inline one stays the source it was written as. It parses the whole text once; no keystroke takes this path.
import { CHECKED_ATTR, safeHref } from '@theorem/automerge-editorjs'
import type { List, ListItem, PhrasingContent, Root, RootContent } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { frontmatterFromMarkdown } from 'mdast-util-frontmatter'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { frontmatter } from 'micromark-extension-frontmatter'
import { gfm } from 'micromark-extension-gfm'
import type { PageCapabilities } from '@theorem/automerge-editorjs'
import type { BlockSpec, MarkSpan } from './markdown-blocks'

const parse = (text: string): Root =>
  fromMarkdown(text, {
    extensions: [gfm(), frontmatter(['yaml'])],
    mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(['yaml'])],
  })

/** A line ending is `\n` in a block's text, whatever the file used. */
const unixLines = (text: string): string => text.replace(/\r\n?/gu, '\n')

const PARAGRAPH = 'paragraph'

/** A backslash before ASCII punctuation is an escape; any other backslash is the character. */
const ESCAPE = /\\([!-/:-@[-`{-~])/gu

/** A block, and where its source stands in the text: `text.slice(from, to)` is what it was written as. */
export interface SourceSpan {
  readonly spec: BlockSpec
  readonly from: number
  readonly to: number
}

/** How a text is read: an underscore is Markdown's, or only the character. */
export interface ImportOptions {
  /**
   * `literal`: `_` is never emphasis (`__init__.py` is a file name, `_x_` is three characters). Only the
   * composer reads this way, and so writes: its text is what a person typed, and names have underscores.
   * A file's text (a canvas card) is read as Markdown, where `_x_` is italic.
   */
  readonly underscores?: 'literal' | 'markdown'
}

/** A character no text of ours holds, in place of `_` while a text is parsed, so that nothing reads it as emphasis. */
function maskFor(text: string): string {
  let code = 0xe000
  while (text.includes(String.fromCodePoint(code))) code += 1
  return String.fromCodePoint(code)
}

/** The blocks a Markdown text describes, each with its place in the text; none for a text that is blank. */
export function importMarkdownSpans(
  text: string,
  options: ImportOptions = {},
): SourceSpan[] {
  if (text.trim() === '') return []
  const mask = options.underscores === 'literal' ? maskFor(text) : undefined
  const read = spansOf(mask === undefined ? text : text.replaceAll('_', mask))
  // The same offsets: the mask is one character for one character.
  return mask === undefined
    ? read
    : (JSON.parse(JSON.stringify(read).replaceAll(mask, '_')) as SourceSpan[])
}

function spansOf(text: string): SourceSpan[] {
  return parse(text).children.flatMap((node) => {
    const from = node.position?.start.offset
    const to = node.position?.end.offset
    return from === undefined || to === undefined
      ? []
      : [{ spec: blockOf(text, node), from, to }]
  })
}

/** The blocks a Markdown text describes, in order; none for a text that is blank. */
export function importMarkdownBlocks(
  text: string,
  options: ImportOptions = {},
): BlockSpec[] {
  return importMarkdownSpans(text, options).map((span) => span.spec)
}

/** The blocks with only the marks their kind declares: a mark it does not is dropped, not written as another. */
export function withDeclaredMarks(
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
): BlockSpec[] {
  return specs.map((spec) => {
    const allowed = new Set(
      capabilities.kinds.get(spec.kind)?.marks.map((mark) => mark.key) ?? [],
    )
    return {
      ...spec,
      marks: (spec.marks ?? []).filter((mark) => allowed.has(mark.mark)),
    }
  })
}

/** A node exactly as it was written. */
function written(
  source: string,
  node: { position?: RootContent['position'] },
): string {
  const { start, end } = node.position ?? {}
  return start?.offset === undefined || end?.offset === undefined
    ? ''
    : unixLines(source.slice(start.offset, end.offset))
}

/** What a node the draft has no block for becomes: its own source, as prose. */
const asSource = (source: string, node: RootContent): BlockSpec => ({
  kind: PARAGRAPH,
  text: written(source, node),
})

function blockOf(source: string, node: RootContent): BlockSpec {
  switch (node.type) {
    case 'paragraph':
      return { kind: PARAGRAPH, ...inlineOf(source, node.children) }
    case 'heading':
      return {
        kind: 'heading',
        attrs: { level: node.depth },
        ...inlineOf(source, node.children),
      }
    case 'code':
      // A fence's info after the language word has nowhere to go: keep the whole block as it was.
      return node.meta
        ? asSource(source, node)
        : {
            kind: 'code',
            text: unixLines(node.value),
            ...(node.lang ? { attrs: { language: node.lang } } : {}),
          }
    case 'blockquote':
      return quoteOf(source, node)
    case 'list':
      return listOf(source, node)
    case 'thematicBreak':
      return { kind: 'divider', text: '' }
    default:
      return asSource(source, node)
  }
}

/** The text of one paragraph per line of a quote, or the quote's own source when it holds more. */
function quoteOf(
  source: string,
  node: Extract<RootContent, { type: 'blockquote' }>,
): BlockSpec {
  if (node.children.some((child) => child.type !== 'paragraph'))
    return asSource(source, node)
  const lines = node.children.flatMap((child) =>
    child.type === 'paragraph' ? [inlineOf(source, child.children)] : [],
  )
  return { kind: 'quote', ...joined(lines) }
}

/** Texts one under another, one per line, with the marks over each carried to its place. */
function joined(parts: readonly { text: string; marks: MarkSpan[] }[]): {
  text: string
  marks: MarkSpan[]
} {
  let at = 0
  const marks: MarkSpan[] = []
  for (const part of parts) {
    marks.push(...shift(part.marks, at))
    at += part.text.length + 1
  }
  return { text: parts.map((part) => part.text).join('\n'), marks }
}

/** A line of a list: an item of one paragraph, or an empty one. */
function lineOf(source: string, item: ListItem) {
  const [only, ...rest] = item.children
  if (rest.length > 0 || (only !== undefined && only.type !== 'paragraph'))
    return undefined
  return only === undefined
    ? { text: '', marks: [] }
    : inlineOf(source, only.children)
}

/**
 * A list of items that are each one line of text is one block, a checklist when any item has a box.
 * Anything more (a nested list, a second paragraph in an item, a list that does not begin at one)
 * cannot be lines of one block: it is kept as it was written.
 */
function listOf(source: string, list: List): BlockSpec {
  const ordered = list.ordered === true
  const lines = list.children.map((item) => lineOf(source, item))
  const simple = lines.every((line) => line !== undefined)
  if (!simple || (ordered && (list.start ?? 1) !== 1))
    return asSource(source, list)
  const checklist =
    !ordered && list.children.some((item) => typeof item.checked === 'boolean')
  const body = joined(lines)
  if (checklist)
    return {
      kind: 'checklist',
      ...body,
      attrs: { [CHECKED_ATTR]: list.children.map((i) => i.checked === true) },
    }
  return {
    kind: 'list',
    ...body,
    ...(ordered ? { attrs: { style: 'ordered' } } : {}),
  }
}

/** The text of inline nodes, and the marks over it, by offset into that text. */
function inlineOf(
  source: string,
  nodes: readonly PhrasingContent[],
): { text: string; marks: MarkSpan[] } {
  let text = ''
  const marks: MarkSpan[] = []
  const wrap = (
    children: readonly PhrasingContent[],
    mark: string,
    value: unknown,
  ) => {
    const start = text.length
    const inner = inlineOf(source, children)
    text += inner.text
    marks.push(...shift(inner.marks, start))
    if (text.length > start)
      marks.push({ start, end: text.length, mark, value })
  }
  for (const node of nodes) {
    switch (node.type) {
      case 'text': {
        // A character reference stays as it was written: decoding it would change what was sent.
        const raw = written(source, node)
        text += unixLines(
          raw.includes('&') ? raw.replace(ESCAPE, '$1') : node.value,
        )
        break
      }
      case 'break':
        text += '\n'
        break
      case 'inlineCode': {
        const start = text.length
        text += unixLines(node.value)
        marks.push({ start, end: text.length, mark: 'code', value: true })
        break
      }
      case 'strong':
        wrap(node.children, 'bold', true)
        break
      case 'emphasis':
        wrap(node.children, 'italic', true)
        break
      case 'delete':
        wrap(node.children, 'strike', true)
        break
      case 'link':
        // An address written bare, or between angle brackets, is text: it is its own label.
        if (safeHref(node.url) === null)
          // An address the page will not draw as a link (`javascript:`, `data:`) stays as it was written.
          text += written(source, node)
        else if (written(source, node).startsWith('['))
          wrap(node.children, 'link', {
            href: node.url,
            ...(node.title ? { title: node.title } : {}),
          })
        else text += inlineOf(source, node.children).text
        break
      default:
        // An image, a reference, a footnote mark, inline HTML: what was written.
        text += written(source, node)
        break
    }
  }
  return { text, marks }
}

const shift = (marks: readonly MarkSpan[], by: number): MarkSpan[] =>
  marks.map((mark) => ({ ...mark, start: mark.start + by, end: mark.end + by }))
