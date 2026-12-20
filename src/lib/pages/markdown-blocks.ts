// SOURCING: mdast-util-from-markdown (the Markdown import), @theorem/automerge-editorjs (`createPage`,
// `createBlock`, `setMark`, the registry's mark expansions through `PageCapabilities`) and
// packages/document-engine's `DEFAULT_KIND`.
//
// A page made from blocks, and a composer draft's blocks from its Markdown: the boundary where text from
// elsewhere becomes blocks. It parses the whole text once; no keystroke takes this path. A note's Markdown,
// which holds more kinds than a draft, is read by ./note-markdown.
import * as A from '@automerge/automerge'
import { createBlock, createPage, setMark } from '@theorem/automerge-editorjs'
import type {
  MarkExpand,
  PageCapabilities,
  PageDocument,
  PageRoot,
} from '@theorem/automerge-editorjs'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { List, PhrasingContent, Root, RootContent } from 'mdast'

const DEFAULT_KIND = 'paragraph'

/** A mark over a block's text: `[start, end)` in UTF-16 units, with its value. */
export interface MarkSpan {
  readonly start: number
  readonly end: number
  readonly mark: string
  readonly value: unknown
}

/** A block to create, in the canonical schema's own terms (its marks in its text's units). */
export interface BlockSpec {
  readonly kind: string
  readonly text: string
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly marks?: readonly MarkSpan[]
  /** The blocks under it: what folds under a toggle, what a callout holds after its text. */
  readonly children?: readonly BlockSpec[]
}

/** A fresh, unguessable block id (Editor.js takes any string). */
export function newBlockId(): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  return `c${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** A link mark's address, from the stored href or a `{ href }` value; undefined when it names none. */
export function linkHref(value: unknown): string | undefined {
  const href =
    typeof value === 'string'
      ? value
      : value !== null && typeof value === 'object'
        ? (value as { href?: unknown }).href
        : undefined
  const address = typeof href === 'string' ? href.trim() : ''
  return address === '' ? undefined : address
}

/**
 * How a mark grows when text is typed at its edge: the registry's declared expansion for the kind, else
 * none for a mark that names something (a link, a mention, a citation, a reference) and after otherwise.
 */
export function markExpand(
  capabilities: PageCapabilities,
  kind: string,
  mark: string,
): MarkExpand {
  const declared = capabilities.kinds
    .get(kind)
    ?.marks.find((entry) => entry.key === mark)?.expand
  if (declared !== undefined) return declared as MarkExpand
  return ['link', 'mention', 'citation', 'reference'].includes(mark)
    ? 'none'
    : 'after'
}

/**
 * A fresh page holding `specs` in order, one empty paragraph for none, as one change by `actor`.
 * A link without an address and an empty mark are not written.
 */
export function buildPage(
  actor: string,
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
  message = 'import',
): PageDocument {
  const blocks: readonly BlockSpec[] =
    specs.length === 0 ? [{ kind: DEFAULT_KIND, text: '' }] : specs
  return A.change(createPage(actor), { message }, (doc) => {
    writeBlocks(doc, blocks, null, capabilities)
  })
}

function writeBlocks(
  doc: PageRoot,
  blocks: readonly BlockSpec[],
  parent: string | null,
  capabilities: PageCapabilities,
): void {
  let previous: string | undefined
  for (const spec of blocks) {
    const id = newBlockId()
    createBlock(
      doc,
      id,
      {
        kind: spec.kind,
        text: spec.text,
        ...(spec.attrs === undefined ? {} : { attrs: { ...spec.attrs } }),
      },
      parent,
      previous === undefined
        ? { at: 'last' }
        : { at: 'after', block: previous },
    )
    for (const mark of spec.marks ?? []) {
      const value =
        mark.mark === 'link'
          ? (linkHref(mark.value) ?? null)
          : typeof mark.value === 'string'
            ? mark.value
            : true
      if (value === null || mark.end <= mark.start) continue
      setMark(
        doc,
        id,
        mark.start,
        mark.end,
        mark.mark,
        value,
        markExpand(capabilities, spec.kind, mark.mark),
      )
    }
    writeBlocks(doc, spec.children ?? [], id, capabilities)
    previous = id
  }
}

/**
 * The blocks a Markdown text describes.
 *
 * The import boundary for a composer's reopened draft, an edited
 * message, a committed transcript -- so it is allowed to parse the whole text:
 * what it must not be is the path a keystroke takes. Inline marks become the
 * canonical marks the roster declares; a mark the roster does not declare is
 * dropped rather than written as something else.
 */
export function importMarkdownBlocks(text: string): BlockSpec[] {
  if (text.trim() === '') return []
  const root: Root = fromMarkdown(text)
  const specs: BlockSpec[] = []
  for (const node of root.children) {
    const spec = blockOf(node)
    if (spec !== undefined) specs.push(spec)
  }
  return specs
}

function blockOf(node: RootContent): BlockSpec | undefined {
  switch (node.type) {
    case 'paragraph': {
      const inline = inlineOf(node.children)
      return inline.text === '' ? undefined : { kind: DEFAULT_KIND, ...inline }
    }
    case 'heading':
      return {
        kind: 'heading',
        attrs: { level: node.depth },
        ...inlineOf(node.children),
      }
    case 'code': {
      const code = node
      return {
        kind: 'code',
        text: code.value,
        ...(code.lang ? { attrs: { language: code.lang } } : {}),
      }
    }
    case 'blockquote': {
      const parts: string[] = []
      const marks: MarkSpan[] = []
      let at = 0
      for (const child of node.children) {
        if (child.type !== 'paragraph') continue
        if (parts.length > 0) {
          parts.push('\n')
          at += 1
        }
        const inline = inlineOf(child.children)
        parts.push(inline.text)
        marks.push(
          ...inline.marks.map((mark) => ({
            ...mark,
            start: mark.start + at,
            end: mark.end + at,
          })),
        )
        at += inline.text.length
      }
      return { kind: 'quote', text: parts.join(''), marks }
    }
    case 'list':
      return listOf(node)
    case 'thematicBreak':
      return { kind: 'divider', text: '' }
    default:
      return undefined
  }
}

function listOf(list: List): BlockSpec | undefined {
  const ordered = list.ordered === true
  const lines: string[] = []
  const marks: MarkSpan[] = []
  let at = 0
  for (const item of list.children) {
    const text: string[] = []
    const itemMarks: MarkSpan[] = []
    for (const child of item.children) {
      if (child.type !== 'paragraph') continue
      const inline = inlineOf(child.children)
      text.push(inline.text)
      itemMarks.push(...inline.marks)
    }
    if (text.length === 0) continue
    const body = text.join('\n')
    if (lines.length > 0) at += 1
    lines.push(body)
    for (const mark of itemMarks)
      marks.push({
        ...mark,
        start: mark.start + at,
        end: mark.end + at,
      })
    at += body.length
  }
  if (lines.length === 0) return undefined
  return {
    kind: 'list',
    text: lines.join('\n'),
    ...(ordered ? { attrs: { style: 'ordered' } } : {}),
    marks,
  }
}

/** The text of inline nodes, and the marks over it, by offset into that text. */
function inlineOf(nodes: readonly PhrasingContent[]): {
  text: string
  marks: MarkSpan[]
} {
  let text = ''
  const marks: MarkSpan[] = []
  for (const node of nodes) {
    const start = text.length
    switch (node.type) {
      case 'text':
        text += node.value
        break
      case 'inlineCode':
        text += node.value
        marks.push({ start, end: text.length, mark: 'code', value: true })
        break
      case 'strong':
      case 'emphasis': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        marks.push({
          start,
          end: text.length,
          mark: node.type === 'strong' ? 'bold' : 'italic',
          // A boolean mark is written as `true`: a null value is no mark.
          value: true,
        })
        break
      }
      case 'link': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        // The page keeps a link's address; its title is not kept, as the
        // server's own Markdown import does not keep it.
        marks.push({
          start,
          end: text.length,
          mark: 'link',
          value: {
            href: node.url,
            ...(node.title ? { title: node.title } : {}),
          },
        })
        break
      }
      case 'break':
        text += '\n'
        break
      default:
        break
    }
  }
  return { text, marks }
}

const shift = (marks: readonly MarkSpan[], by: number): MarkSpan[] =>
  marks.map((mark) => ({
    ...mark,
    start: mark.start + by,
    end: mark.end + by,
  }))
