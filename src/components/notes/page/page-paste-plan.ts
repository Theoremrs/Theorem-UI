// SOURCING: lib/pages/note-markdown (`importNoteBlocks`), @theorem/automerge-editorjs (`blockView`) and the
// controller's `SelectionTarget`.
//
// What a paste or a drop means, decided from what the clipboard carries and where the caret is, with no
// page written and no event touched: the hook in ./page-paste-drop does what this says.
import { blockView, fromElement } from '@theorem/automerge-editorjs'
import type { MarkSpan, PageCapabilities, PageDocument } from '@theorem/automerge-editorjs'
import type { SelectionTarget } from 'editorjs-cn/controller'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { splitInlineSyntax } from '@/lib/pages/inline-syntax'
import type { InlineLink } from '@/lib/pages/inline-syntax'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { PASTED_MARKS, pastedAddress, readableMarkup, withoutLinkUnderline } from './page-paste-markup'
import { htmlBlocks } from './page-paste-html'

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
  /** Consume the paste without writing anything (for example external HTML that sanitizes to nothing). */
  | { readonly kind: 'noop' }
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
  const body = readableMarkup(html)
  if (body === null) return undefined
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
  const kept = withoutLinkUnderline(marks)
  if (kept.length === 0) return undefined
  return { kind: 'rich', blockId: focusedId, text, marks: kept, over: selectedSpan(input.selection) }
}

/** The text kinds a single copied line may carry: such a copy is a part of a line, pasted as words. */
const LINE_KINDS = new Set(['paragraph', 'heading', 'quote', 'list', 'checklist'])
/** Of those, the kinds whose text of several lines is more than a part of a line. */
const MANY_LINES = new Set(['paragraph', 'list', 'checklist'])

/**
 * Several lines copied with their formatting (Docs, Word, a web page, Notion, a rendered Markdown file, a spreadsheet
 * range): the blocks the markup shows. Not for the editor's own copy, and not for one line of text, which is a part of a
 * line and is pasted as words (with the marks `richLine` reads).
 */
function richBlocks(input: PasteInput, focusedId: string | null): PasteDecision | undefined {
  const html = input.html
  if (input.own === true || html === undefined || html === '' || focusedId === null) return undefined
  const specs = htmlBlocks(html, input.capabilities)
  if (specs === null) return undefined
  const only = specs.length === 1 ? specs[0] : undefined
  // One line, or one item of a list, is a part of a line; a list of several items is a list.
  if (only !== undefined && LINE_KINDS.has(only.kind) && !(MANY_LINES.has(only.kind) && only.text.includes('\n'))) return undefined
  return { kind: 'blocks', specs, after: focusedId, over: selectedSpan(input.selection) }
}

/**
 * Plain text of more than one line: a paragraph for each line that has words in it, as Editor.js makes them, but
 * written to the page at once. Editor.js inserts them one by one, moving the caret and laying the page out for each,
 * which takes the time of the page's size times the number of lines (160 s for 1,000 lines). Not for the editor's own
 * copy, which Editor.js's paste reads back with its own data.
 */
function plainLines(input: PasteInput, focusedId: string | null): PasteDecision | undefined {
  if (input.own === true) return undefined
  const lines = input.plain.split(/\r?\n/).filter((line) => line.trim() !== '')
  if (lines.length < 2) return undefined
  return {
    kind: 'blocks',
    specs: lines.map((text) => ({ kind: 'paragraph', text })),
    after: focusedId,
    over: selectedSpan(input.selection),
  }
}

/**
 * Whether the files on a clipboard are what was copied. Excel, Word and PowerPoint put a picture of the copy beside its
 * text and markup, and that text is what was meant; a copied picture (markup that is only an image, or none) and a file
 * copied in the Finder (named as text, with no markup) are files.
 */
export function clipboardHasFiles(input: { readonly files: number; readonly plain: string; readonly html: string }): boolean {
  if (input.files === 0) return false
  if (input.html.trim() === '') return true
  const body = readableMarkup(input.html)
  // Markup too large to read is not what was copied: the files are.
  if (body === null) return true
  const real = body.textContent.trim() !== '' || body.querySelector('table,pre,hr,ul,ol') !== null
  return !real
}

const MONOSPACE = /\b(?:monospace|menlo|monaco|consolas|courier|mono|fira code|source code|jetbrains|sf mono|cascadia)\b/i

/** Lines of code copied as a code block when the clipboard says it is code: VS Code's own data, or one preformatted monospace box. */
function copiedCode(input: PasteInput): PasteDecision | undefined {
  const plain = input.plain.replace(/\r\n?/g, '\n')
  if (!/\S[^]*\n[^]*\S/.test(plain.replace(/\n+$/, ''))) return undefined
  let language: string | undefined
  if (input.vscodeMode !== undefined) {
    language = input.vscodeMode === '' || input.vscodeMode === 'plaintext' ? undefined : input.vscodeMode
  } else {
    const body = readableMarkup(input.html)
    if (body === null) return undefined
    const boxes = [...body.children].filter((child) => child.tagName !== 'META' && child.tagName !== 'STYLE')
    const box = boxes.length === 1 ? boxes[0] : undefined
    const style = box?.getAttribute('style') ?? ''
    if (box === undefined || !/white-space\s*:\s*pre/i.test(style) || !MONOSPACE.test(style)) return undefined
    if (body.textContent.replace(/\s+/g, '') !== plain.replace(/\s+/g, '')) return undefined
  }
  const focusedId = input.focusedId
  if (focusedId === null || !input.capabilities.kinds.has('code')) return undefined
  const text = plain.replace(/\n+$/, '')
  return {
    kind: 'blocks',
    specs: [{ kind: 'code', text, ...(language === undefined ? {} : { attrs: { language } }) }],
    after: focusedId,
    over: selectedSpan(input.selection),
  }
}

export interface PasteInput {
  /** `vscode-editor-data`'s `mode` when the clipboard carries it (VS Code, Cursor): the language of the code copied, '' when none. */
  readonly vscodeMode?: string
  /** The clipboard is the editor's own (Editor.js's format): its own paste handles it. */
  readonly own?: boolean
  /** `text/html` of the clipboard, when it carries some. */
  readonly html?: string
  readonly plain: string
  /** What this clipboard is, when the page itself copied it: the blocks and marks as they were. */
  readonly copied?: readonly BlockSpec[]
  readonly selection: SelectionTarget | null | undefined
  /** The block the caret is in, from the selection, the editor's focus or the event's target. */
  readonly focusedId: string | null
  readonly page: PageDocument
  readonly capabilities: PageCapabilities
}

/** What this page copied itself (checked by `decodeCopied`), pasted back as it was: ticks, cells, marks, what is nested. */
function copiedDecision(input: PasteInput, copied: readonly BlockSpec[]): PasteDecision | undefined {
  return copied.length === 0
    ? undefined
    : { kind: 'blocks', specs: copied, after: input.focusedId, over: selectedSpan(input.selection) }
}

/**
 * Text pasted into the page. Markdown that is more than a line becomes blocks, preferred even when the
 * clipboard also carries rich HTML (a copy from a rendered page carries both); an address becomes a link.
 */
export function decidePaste(input: PasteInput): PasteDecision {
  const trimmed = input.plain.trim()
  const { focusedId, page } = input
  const hasExternalHtml = input.own !== true && (input.html ?? '').trim() !== ''
  if (!trimmed && input.copied === undefined && !hasExternalHtml) return { kind: 'native' }
  const focusedKind =
    focusedId && page.blocks[focusedId] ? blockView(page, focusedId).kind : 'paragraph'
  if (LITERAL_KINDS.has(focusedKind)) return { kind: 'native' }
  const again = input.copied === undefined ? undefined : copiedDecision(input, input.copied)
  if (again !== undefined) return again
  if (!trimmed) {
    const html = input.html
    if (!hasExternalHtml || html === undefined) return { kind: 'native' }
    const blocks = richBlocks(input, focusedId)
    if (blocks !== undefined) return blocks
    if (focusedId === null) {
      const specs = htmlBlocks(html, input.capabilities)
      return specs === null
        ? { kind: 'noop' }
        : { kind: 'blocks', specs, after: null, over: selectedSpan(input.selection) }
    }
    const body = readableMarkup(html)
    if (body === null) return { kind: 'noop' }
    const parsed = fromElement(body)
    const text = parsed.text.trim()
    if (text === '') return { kind: 'noop' }
    const allowed = new Set((input.capabilities.kinds.get(focusedKind)?.marks ?? []).map((mark) => mark.key))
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
    return {
      kind: 'rich',
      blockId: focusedId,
      text,
      marks: withoutLinkUnderline(marks),
      over: selectedSpan(input.selection),
    }
  }

  if (BARE_URL.test(trimmed) && focusedId) {
    const span = selectedSpan(input.selection)
    return span
      ? { kind: 'link-selection', span, url: trimmed }
      : { kind: 'link', blockId: focusedId, url: trimmed }
  }
  // Code is code whatever it looks like (a comment line is not a heading).
  const copied = copiedCode(input)
  if (copied !== undefined) return copied
  if (!looksLikeStructuredMarkdown(input.plain)) {
    return (
      inlineLinks(input, focusedId) ??
      richLine(input, focusedId, focusedKind) ??
      richBlocks(input, focusedId) ??
      plainLines(input, focusedId) ??
      { kind: 'native' }
    )
  }
  const specs = importNoteBlocks(input.plain, input.capabilities)
  // Paragraphs set apart by blank lines are not Markdown's syntax: when the clipboard carries them formatted, the formatting is what was copied.
  if (specs.every((spec) => spec.kind === 'paragraph')) {
    const formatted = richBlocks(input, focusedId)
    if (formatted !== undefined) return formatted
  }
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

/** What a drag across blocks selected: a native range from one block to another, or whole blocks the editor marked. */
export type Across =
  | {
      readonly kind: 'range'
      readonly from: { readonly blockId: string; readonly offset: number }
      readonly to: { readonly blockId: string; readonly offset: number }
    }
  | { readonly kind: 'blocks'; readonly ids: readonly string[] }

/**
 * The selection when it spans blocks, else null: a native range that starts and ends in different blocks, or the
 * blocks Editor.js marked as selected (its own cross-block selection leaves the native selection collapsed).
 */
export function acrossOf(
  selection: SelectionTarget | null | undefined,
  markedIds: readonly string[],
): Across | null {
  if (selection?.kind === 'range' && selection.start.blockId !== selection.end.blockId) {
    return {
      kind: 'range',
      from: { blockId: selection.start.blockId, offset: selection.start.offset },
      to: { blockId: selection.end.blockId, offset: selection.end.offset },
    }
  }
  const ids = selection?.kind === 'block' ? selection.blockIds : markedIds
  return ids.length > 0 ? { kind: 'blocks', ids } : null
}

/**
 * What a decision writes when it goes over a selection that spans blocks: always blocks (one line of words is one
 * paragraph, with its marks and links), so that one step can replace the selection with it. Empty for a
 * clipboard with nothing to paste.
 */
export function acrossSpecs(decision: PasteDecision, plain: string): BlockSpec[] {
  if (decision.kind === 'noop') return []
  if (decision.kind === 'blocks') return [...decision.specs]
  if (decision.kind === 'rich') {
    return [
      {
        kind: 'paragraph',
        text: decision.text,
        marks: decision.marks.map((mark) => ({ start: mark.start, end: mark.end, mark: mark.name, value: mark.value })),
      },
    ]
  }
  if (decision.kind === 'inline') {
    let text = ''
    const marks: { start: number; end: number; mark: string; value: unknown }[] = []
    for (const piece of decision.pieces) {
      const words = typeof piece === 'string' ? piece : piece.display
      if (typeof piece !== 'string') marks.push({ start: text.length, end: text.length + words.length, mark: 'link', value: piece.href })
      text += words
    }
    return [{ kind: 'paragraph', text, marks }]
  }
  return plain
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((text) => ({ kind: 'paragraph', text }))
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
