// SOURCING: remark-parse + remark-gfm + remark-math (the grammar NoteExcerpt and the note kinds read),
// mime for a file name's type, lib/theorem/embeds for the theorem-embed fence, and ./markdown-blocks
// (`buildPage`). The rules are the server's own import run in the browser
// (`theorem-doc-session` `import_markdown_outline`, Theorem @ 82f43e4f3), which is what reads a note's
// Markdown back, so a note made here and the same note made there hold the same blocks.
//
// A note made from Markdown written elsewhere. A kind the server's registration does not declare is never
// made: what would have been one stays the block it was before that kind existed.
import mime from 'mime'
import type {
  Blockquote,
  Definition,
  List,
  Paragraph,
  PhrasingContent,
  RootContent,
  Table,
} from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { CHECKED_ATTR } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
} from '@theorem/automerge-editorjs'
import { EMBED_LANGUAGE, parseEmbed } from '@/lib/theorem/embeds'
import { quoteHolder } from '@/lib/theorem/note-holders'
import { fileShape } from '@/lib/theorem/note-kinds'
import { uploadIdOf } from '@/lib/theorem/uploads'
import { splitInlineSyntax } from './inline-syntax'
import { buildPage, linkHref } from './markdown-blocks'
import type { BlockSpec, MarkSpan } from './markdown-blocks'

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath)

/**
 * A note's properties: `---` on the first line (after a byte-order mark), then lines to the next `---` alone
 * on a line. What follows the closing line is the note.
 */
const FRONT_MATTER = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

/** The fence a formula is written under when `$$` lines cannot hold it (the registry's `MATH_FENCE`). */
const MATH_FENCE = 'math'
/** The fence of a block whose content is read from elsewhere: `theorem-<kind>` over its data as JSON. */
const REFERENCE_FENCE = 'theorem-'

/** A page made from a note's Markdown. */
export function pageFromMarkdown(
  actor: string,
  markdown: string,
  capabilities: PageCapabilities,
): PageDocument {
  return buildPage(
    actor,
    importNoteBlocks(markdown, capabilities),
    capabilities,
  )
}

/** The blocks a note's Markdown describes, in the kinds `capabilities` declares. */
export function importNoteBlocks(
  markdown: string,
  capabilities: PageCapabilities,
): BlockSpec[] {
  return new Importer(markdown, capabilities).blocks()
}

interface Text {
  text: string
  marks: MarkSpan[]
}

/** Text gathered from inline nodes, with the images met on the way: each is a block of its own. */
interface Inline extends Text {
  images: BlockSpec[]
}

const shift = (marks: readonly MarkSpan[], by: number): MarkSpan[] =>
  marks.map((mark) => ({ ...mark, start: mark.start + by, end: mark.end + by }))

/** One line of a list: an item's own text, or a further paragraph of it. */
interface Item extends Text {
  checked: boolean | undefined
}

/**
 * `markdown` with the dollar signs that open no formula escaped. The grammar takes any two in a paragraph as
 * a formula, marks and all ("from $5 to **$6**"): a space inside them, or a digit after, says they are prices.
 */
function withoutPrices(markdown: string): string {
  let source = markdown
  for (;;) {
    const opens: number[] = []
    visit(parser.parse(source), 'inlineMath', (node) => {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start === undefined || end === undefined) return
      const inside = source.slice(start, end)
      if (inside.startsWith('$$')) return
      if (/^\$\s|\s\$$/.test(inside) || /\d/.test(source[end] ?? ''))
        opens.push(start)
    })
    if (opens.length === 0) return source
    // Each pass escapes at least one, so this ends; from the last, so the earlier offsets hold.
    for (const at of opens.reverse())
      source = `${source.slice(0, at)}\\${source.slice(at)}`
  }
}

class Importer {
  private readonly source: string
  private readonly properties: string | undefined
  private insideLink = 0
  private readonly definitions = new Map<string, Definition>()

  constructor(
    markdown: string,
    private readonly capabilities: PageCapabilities,
  ) {
    // The properties are set aside before anything reads the rest: no rule of the rest applies to them.
    const front = FRONT_MATTER.exec(markdown)
    this.properties = front === null ? undefined : (front[1] ?? '')
    const body = front === null ? markdown : markdown.slice(front[0].length)
    this.source = body.includes('$') ? withoutPrices(body) : body
  }

  blocks(): BlockSpec[] {
    const root = parser.parse(this.source)
    this.define(root.children)
    return [...this.frontMatter(this.properties), ...this.read(root.children)]
  }

  /**
   * The properties at the top of a note, as one block of their own text. They are kept whole as yaml and
   * never read as Markdown, so nothing in them is lost or made into a rule and a heading.
   */
  private frontMatter(yaml: string | undefined): BlockSpec[] {
    if (yaml === undefined) return []
    const text = yaml.replace(/\r\n?/g, '\n')
    return [
      this.declares('code')
        ? { kind: 'code', text, attrs: { language: 'yaml' } }
        : { kind: 'paragraph', text: `---\n${text}\n---` },
    ]
  }

  private declares(kind: string): boolean {
    return this.capabilities.kinds.has(kind)
  }

  /** A link's address may be defined anywhere in the note. The first definition of a name is the one. */
  private define(nodes: readonly { type: string }[]): void {
    for (const node of nodes) {
      if (node.type === 'definition') {
        const definition = node as Definition
        if (!this.definitions.has(definition.identifier))
          this.definitions.set(definition.identifier, definition)
      }
      if ('children' in node) this.define(node.children as { type: string }[])
    }
  }

  /** A node exactly as it was written. */
  private written(node: { position?: RootContent['position'] }): string {
    const { start, end } = node.position ?? {}
    return start?.offset === undefined || end?.offset === undefined
      ? ''
      : this.source.slice(start.offset, end.offset)
  }

  private read(nodes: readonly RootContent[]): BlockSpec[] {
    return nodes.flatMap((node) => this.block(node))
  }

  private block(node: RootContent): BlockSpec[] {
    switch (node.type) {
      case 'paragraph':
        return this.paragraph(node)
      case 'heading': {
        const { images, ...inline } = this.inline(node.children)
        return [
          ...images,
          { kind: 'heading', attrs: { level: node.depth }, ...inline },
        ]
      }
      case 'blockquote':
        return this.quote(node)
      case 'list':
        return this.list(node)
      case 'table':
        return [this.table(node)]
      case 'thematicBreak':
        return [{ kind: 'divider', text: '' }]
      case 'code':
        return [this.fence(node.lang ?? '', node.value)]
      case 'math':
        return [this.formula(node.value, this.written(node))]
      // The page has no footnote: its text is kept as it was written.
      case 'footnoteDefinition':
        return [{ kind: 'paragraph', text: this.written(node) }]
      // No HTML in (the registry's rule); a definition is read where it is used.
      default:
        return []
    }
  }

  private formula(source: string, written: string): BlockSpec {
    return this.declares('math')
      ? { kind: 'math', text: source.replace(/^\n+|\n+$/g, '') }
      : { kind: 'paragraph', text: written }
  }

  private fence(language: string, text: string): BlockSpec {
    if (language === MATH_FENCE && this.declares('math'))
      return { kind: 'math', text }
    if (language === 'mermaid' && this.declares('mermaid'))
      return { kind: 'mermaid', text }
    const held =
      language === EMBED_LANGUAGE
        ? this.embed(text)
        : this.reference(language, text)
    return (
      held ?? {
        kind: 'code',
        text,
        ...(language === '' ? {} : { attrs: { language } }),
      }
    )
  }

  /** A file or a web page written as a theorem-embed fence, when a block of its own shows as much of it. */
  private embed(text: string): BlockSpec | undefined {
    const embed = parseEmbed(text)
    if (embed?.kind === 'file' && this.declares('attachment')) {
      // The page keeps a file's name and not its type: only a name that gives the type back keeps its viewer.
      const named = fileShape(mime.getType(embed.title ?? '') ?? undefined)
      if (named !== fileShape(embed.mime)) return undefined
      return {
        kind: 'attachment',
        text: '',
        attrs: { upload_id: embed.id, name: embed.title },
      }
    }
    if (embed?.kind === 'link' && this.declares('bookmark'))
      return { kind: 'bookmark', text: '', attrs: { url: embed.id } }
    return undefined
  }

  /** A `theorem-<kind>` fence as its block: only the fields a new block may be written with. */
  private reference(language: string, text: string): BlockSpec | undefined {
    if (!language.startsWith(REFERENCE_FENCE)) return undefined
    const kind = language.slice(REFERENCE_FENCE.length)
    const fields = this.capabilities.kinds.get(kind)?.fields
    if (fields === undefined) return undefined
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      return undefined
    }
    if (typeof data !== 'object' || data === null) return undefined
    const given = data as Record<string, unknown>
    const writable = fields.filter(
      (field) => field.class === 'editable' || field.class === 'immutable',
    )
    if (
      writable.some(
        (field) => field.required && given[field.name] === undefined,
      )
    )
      return undefined
    return {
      kind,
      text: '',
      attrs: Object.fromEntries(
        writable
          .filter((field) => given[field.name] !== undefined)
          .map((field) => [field.name, given[field.name]]),
      ),
    }
  }

  private paragraph(node: Paragraph): BlockSpec[] {
    const sole = this.sole(node)
    if (sole !== undefined) return [sole]
    const { images, ...inline } = this.inline(node.children)
    // An image is its own block, and a paragraph that only carried one has nothing left to keep.
    return inline.text.trim() === ''
      ? images
      : [...images, { kind: 'paragraph', ...inline }]
  }

  /** A paragraph that is only a formula, a file or a bookmark is that block. */
  private sole(node: Paragraph): BlockSpec | undefined {
    const [only, ...rest] = node.children
    if (only === undefined || rest.length > 0) return undefined
    if (only.type === 'inlineMath') {
      const written = this.written(only)
      return written.startsWith('$$') && this.declares('math')
        ? this.formula(only.value, written)
        : undefined
    }
    if (only.type !== 'link') return undefined
    const kind = only.title
    if ((kind !== 'attachment' && kind !== 'bookmark') || !this.declares(kind))
      return undefined
    if (kind === 'bookmark') return { kind, text: '', attrs: { url: only.url } }
    const { text } = this.inline(only.children)
    return {
      kind,
      text: '',
      attrs: {
        upload_id: only.url,
        ...(text === '' || text === only.url ? {} : { name: text }),
      },
    }
  }

  /** A quote: a callout or a toggle holding what follows its text, or each of its paragraphs quoted. */
  private quote(node: Blockquote): BlockSpec[] {
    const holder = quoteHolder(node)
    if (holder !== undefined && this.declares(holder.kind)) {
      const children = this.read(node.children.slice(1))
      const body: Paragraph = { type: 'paragraph', children: holder.text }
      const attrs =
        holder.kind === 'callout' ? { attrs: { tone: holder.tone } } : {}
      // A callout whose first words are a block of their own has no text: that block is in it.
      const sole = holder.kind === 'callout' ? this.sole(body) : undefined
      if (sole !== undefined)
        return [
          {
            kind: holder.kind,
            text: '',
            ...attrs,
            children: [sole, ...children],
          },
        ]
      const { images, ...inline } = this.inline(body.children)
      return [
        {
          kind: holder.kind,
          ...inline,
          ...attrs,
          children: [...images, ...children],
        },
      ]
    }
    return node.children.flatMap((child) =>
      this.block(child).map((spec) =>
        child.type === 'paragraph' && spec.kind === 'paragraph'
          ? { ...spec, kind: 'quote' }
          : spec,
      ),
    )
  }

  /**
   * A list's items are lines of one block's text, so a nested list's items follow their parent's and the
   * depth is not kept. Items with a box and items without are lists of their own.
   */
  private list(node: List): BlockSpec[] {
    const images: BlockSpec[] = []
    const runs: Item[][] = []
    for (const item of this.items(node, images)) {
      const run = runs.at(-1)
      if (
        run !== undefined &&
        (run[0]?.checked !== undefined) === (item.checked !== undefined)
      )
        run.push(item)
      else runs.push([item])
    }
    return [
      ...images,
      ...runs.map((run): BlockSpec => {
        let at = 0
        const marks: MarkSpan[] = []
        for (const item of run) {
          marks.push(...shift(item.marks, at))
          at += item.text.length + 1
        }
        const block = { text: run.map((item) => item.text).join('\n'), marks }
        if (run[0]?.checked === undefined)
          return {
            kind: 'list',
            ...block,
            attrs: { style: node.ordered === true ? 'ordered' : 'unordered' },
          }
        const checked = run.map((item) => item.checked === true)
        // A list with nothing ticked stores no flags, as the page writes it.
        return {
          kind: 'checklist',
          ...block,
          ...(checked.includes(true)
            ? { attrs: { [CHECKED_ATTR]: checked } }
            : {}),
        }
      }),
    ]
  }

  private items(node: List, images: BlockSpec[]): Item[] {
    const lines: Item[] = []
    for (const item of node.children) {
      // A box belongs to the item's first line; what follows it in the item is text without one.
      let checked = item.checked ?? undefined
      for (const child of item.children) {
        if (child.type === 'list') {
          lines.push(...this.items(child, images))
          continue
        }
        const { images: held, ...inline } = this.inline(
          child.type === 'paragraph' || child.type === 'heading'
            ? child.children
            : [{ type: 'text', value: this.written(child) }],
        )
        images.push(...held)
        // A line break would start another item.
        const text = inline.text.replaceAll('\n', ' ')
        if (text === '' && checked === undefined) continue
        lines.push({ text, marks: inline.marks, checked })
        checked = undefined
      }
      if (item.children.length === 0)
        lines.push({ text: '', marks: [], checked })
    }
    return lines
  }

  /** A table's cells are text beside the block; a link in one stays written as Markdown. */
  private table(node: Table): BlockSpec {
    const rows = node.children.map((row) =>
      row.children.map((cell) => {
        const { text, marks } = this.inline(cell.children)
        return marks
          .filter((mark) => mark.mark === 'link')
          .sort((left, right) => right.start - left.start)
          .reduce(
            (held, mark) =>
              `${held.slice(0, mark.start)}[${held.slice(mark.start, mark.end)}](${linkHref(mark.value) ?? ''})${held.slice(mark.end)}`,
            text,
          )
      }),
    )
    const [head = [], ...body] = rows
    const headings = head.some((cell) => cell !== '')
    return {
      kind: 'table',
      text: '',
      attrs: { rows: headings ? rows : body, with_headings: headings },
    }
  }

  private inline(nodes: readonly PhrasingContent[]): Inline {
    const images: BlockSpec[] = []
    const marks: MarkSpan[] = []
    let text = ''
    const marked = (inner: Text, mark?: string, value: unknown = true) => {
      const start = text.length
      text += inner.text
      marks.push(...shift(inner.marks, start))
      if (mark !== undefined && inner.text !== '')
        marks.push({ start, end: text.length, mark, value })
    }
    const within = (children: readonly PhrasingContent[]): Text => {
      const inner = this.inline(children)
      images.push(...inner.images)
      return inner
    }
    // A link's words are its label: a wiki link or tag in them is not a link inside a link.
    const withinLink = (children: readonly PhrasingContent[]): Text => {
      this.insideLink += 1
      try {
        return within(children)
      } finally {
        this.insideLink -= 1
      }
    }
    const image = (url: string, alt: string | null | undefined) =>
      images.push({
        kind: 'image',
        text: '',
        attrs: {
          upload_id: uploadIdOf(url) ?? url,
          ...(alt ? { caption: alt } : {}),
        },
      })
    for (const node of nodes) {
      switch (node.type) {
        case 'text':
          // A line ending inside a paragraph is a space; only a hard break is a new line.
          for (const piece of this.syntax(node)) marked(...piece)
          break
        case 'break':
          text += '\n'
          break
        case 'inlineCode':
          marked({ text: node.value, marks: [] }, 'code')
          break
        case 'strong':
          marked(within(node.children), 'bold')
          break
        case 'emphasis':
          marked(within(node.children), 'italic')
          break
        case 'delete':
          marked(within(node.children), 'strike')
          break
        case 'link':
          marked(withinLink(node.children), 'link', { href: node.url })
          break
        case 'linkReference': {
          const href = this.definitions.get(node.identifier)?.url
          marked(
            withinLink(node.children),
            href === undefined ? undefined : 'link',
            { href },
          )
          break
        }
        case 'image':
          image(node.url, node.alt)
          break
        case 'imageReference': {
          const url = this.definitions.get(node.identifier)?.url
          if (url !== undefined) image(url, node.alt)
          break
        }
        case 'inlineMath':
          marked(this.dollars(node.value, this.written(node)))
          break
        case 'footnoteReference':
          text += this.written(node)
          break
        default:
          break
      }
    }
    return { text, marks, images }
  }

  /**
   * A text's `[[Note]]`, `[[Note|alias]]`, `![[Note]]` and `#tag` as the links typing them makes (the rest of
   * it as it is). Inside a link, and where the writer escaped the opening bracket or hash, they stay text.
   */
  private syntax(node: { value: string; position?: RootContent['position'] }): Array<[Text, string?, unknown?]> {
    const text = node.value.replaceAll('\n', ' ')
    const escaped = /\\[[#]/.test(this.written(node))
    if (this.insideLink > 0 || escaped) return [[{ text, marks: [] }]]
    return splitInlineSyntax(text).map((piece) =>
      typeof piece === 'string'
        ? [{ text: piece, marks: [] }]
        : [{ text: piece.display, marks: [] }, 'link', piece.href],
    )
  }

  /** Between dollar signs: a formula stays as written, and prose that only sits between two is prose. */
  private dollars(value: string, written: string): Text {
    const raw = { text: written === '' ? `$${value}$` : written, marks: [] }
    if (/[\\^{}]/.test(value) || raw.text.startsWith('$$')) return raw
    const [only, ...rest] = new Importer(value, this.capabilities).blocks()
    if (only?.kind !== 'paragraph' || rest.length > 0) return raw
    const { text, marks = [] } = only
    const word = (char: string | undefined) =>
      char !== undefined && /[\p{L}\p{N}]/u.test(char)
    const prose = marks.some(
      (mark) =>
        !(
          mark.mark === 'code' &&
          mark.start === 0 &&
          mark.end === text.length
        ) &&
        !word(text[mark.start - 1]) &&
        !word(text[mark.end]),
    )
    return prose ? { text: `$${text}$`, marks: shift(marks, 1) } : raw
  }
}
