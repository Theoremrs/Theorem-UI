// SOURCING: the canonical block kinds `theorem-block-registry` declares
// (`paragraph`, `heading` + `level`, `list` + `style`, `checklist` + `checked`,
// `quote`, `code` + `language`, `divider`), the stored attribute encodings
// the registry reads (`checkedFlags`, `textLines`), and the
// directive syntax the composer itself writes (`./composer-directive-text`).
//
// This is the composer's PROVIDER projection: the Markdown a completed draft is
// sent as. It is an output, not the draft's representation (SPEC §9.2), so it is
// produced at the boundary (a capture) and never on the typing path. What the
// typing path uses is the same per-block rendering, cached per block, for the
// composer's own text and the caret's place in it.
//
// Every block rendering carries the map between the block's model offsets
// (UTF-16 in the page's text) and its offsets in the projection. That map is
// what replaces serializing the draft with a caret stand-in: a caret is a typed
// position, and its offset in the composer's text is read from here.
import { importMarkdownBlocks } from '@/lib/pages/markdown-import'
import type { ImportOptions } from '@/lib/pages/markdown-import'
import { safeHref } from '@theorem/automerge-editorjs'
import { linkHref } from '@/lib/pages/markdown-blocks'
import type { BlockSpec, MarkSpan } from '@/lib/pages/markdown-blocks'
import { CHECKED_ATTR } from '@/lib/pages/registry/registry'
import { checkedFlags, textLines } from '@/lib/pages/registry/values'
import { findDirectives } from './composer-directive-text'

/** A mark over a block's text, as the binding reports it. */
export type ProjectionMark = MarkSpan

/** One block, as its projection reads it. */
export interface ProjectionBlock {
  readonly kind: string
  readonly text: string
  readonly marks: readonly ProjectionMark[]
  readonly attrs: Readonly<Record<string, unknown>>
}

/**
 * A run of the block's own text, at its place in the projection.
 *
 * `at` is the model offset of the run's first character; `positions[k]` is that
 * character's projection offset; `end` is where the run's text ends in the
 * projection (before any delimiter that closes a mark over it).
 */
export interface ProjectedRun {
  readonly at: number
  readonly positions: readonly number[]
  readonly end: number
}

/** A block's provider text, with the offsets a caret is read through. */
export interface ProjectedBlock {
  readonly text: string
  readonly runs: readonly ProjectedRun[]
}

/**
 * The marks the projection writes around a run of text, and with what.
 *
 * A link is not one of them: its delimiter pair depends on the address the mark
 * carries and it is written once around a whole reach of text rather than per
 * run (see `line`). Neither is code: its delimiter depends on the backticks the
 * text holds (see `codeDelimiters`).
 */
const WRITERS: Readonly<Record<string, { open: string; close: string }>> = {
  bold: { open: '**', close: '**' },
  italic: { open: '*', close: '*' },
  strike: { open: '~~', close: '~~' },
  highlight: { open: '==', close: '==' },
}

/** Nesting order of the marks above: bold outside italic outside code, as the
 * serializer wrote them, so an applied pair reads back as itself. */
const ORDER = ['bold', 'italic', 'strike', 'code', 'highlight'] as const

/** Characters a typed run might turn into Markdown of its own. */
const ESCAPED = new Set(['\\', '`', '*', '_', '~', '[', ']'])

/** ASCII punctuation: what a backslash can escape. */
const PUNCTUATION = /[!-/:-@[-`{-~]/u

/**
 * How much of the typed text is escaped.
 *
 * What is sent is what the person typed, so text goes out as it is when
 * Markdown reads it back as the same text and marks. Only when it does not, the
 * characters that could pair up are escaped; and only when that is not enough,
 * every character of ESCAPED is.
 */
type Escaping = 'none' | 'needed' | 'all'

/** The backticks that open and close a code span over `text`. */
function codeDelimiters(text: string): { open: string; close: string } {
  const longest = Math.max(
    0,
    ...(text.match(/`+/gu) ?? []).map((run) => run.length),
  )
  const fence = '`'.repeat(longest + 1)
  // A span's own edge backtick would join the delimiter: a space keeps them apart.
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return { open: fence + pad, close: pad + fence }
}

/** A piece of the projection: literal punctuation, or the block's own text. */
interface Piece {
  readonly text: string
  /** Model offset of the first character, when this piece is the block's text. */
  readonly at?: number
  /** Projection offsets, inside `text`, of each model character. */
  readonly positions?: readonly number[]
}

/**
 * The places in `text` a character of ESCAPED stands, outside a directive.
 *
 * A directive run is written as it is: its brackets are its syntax, and the
 * model and the message carry the same bytes. A directive is a whole word of
 * the draft: the app writes one, and text that merely looks like syntax after
 * a bracket or before `(` stays text (that is what a person typing
 * `:tool\[x\](url)` meant).
 */
function escapable(text: string, options: ImportOptions): Set<number> {
  const directives = findDirectives(text).filter(
    (found) =>
      (found.from === 0 || /\s/u.test(text[found.from - 1] ?? '')) &&
      text[found.to] !== '(',
  )
  const found = new Set<number>()
  for (let index = 0; index < text.length; index += 1) {
    if (!ESCAPED.has(text[index]!)) continue
    // In the composer an underscore is never syntax, so never escaped: what is sent has the ones that were typed.
    if (text[index] === '_' && options.underscores === 'literal') continue
    if (directives.some((one) => index >= one.from && index < one.to)) continue
    found.add(index)
  }
  return found
}

const isWord = (char: string | undefined) =>
  char !== undefined && /[\p{L}\p{N}]/u.test(char)

/**
 * Whether `char` at `index` can pair with another to make Markdown. A backslash escapes what follows it,
 * a `_` between two letters is part of a word, a `[` opens a link only if `](` comes after it, a lone `]`
 * opens nothing, and the rest pair with another of their own.
 */
const PAIRS: Readonly<
  Record<string, (text: string, index: number) => boolean>
> = {
  '\\': (text, index) =>
    index === text.length - 1 ||
    text[index + 1] === '\n' ||
    PUNCTUATION.test(text[index + 1]!),
  _: (text, index) =>
    hasAnother(text, index) &&
    !(isWord(text[index - 1]) && isWord(text[index + 1])),
  '[': (text, index) => text.indexOf('](', index) >= 0,
  ']': () => false,
}

const hasAnother = (text: string, index: number): boolean =>
  text.indexOf(text[index]!) !== index ||
  text.indexOf(text[index]!, index + 1) >= 0

const pairs = (text: string, index: number): boolean =>
  (PAIRS[text[index]!] ?? hasAnother)(text, index)

/** The characters of `candidates` that `escaping` says are written escaped. */
function escapedAt(
  text: string,
  candidates: ReadonlySet<number>,
  escaping: Escaping,
): ReadonlySet<number> {
  if (escaping === 'all') return candidates
  if (escaping === 'none') return new Set()
  return new Set([...candidates].filter((index) => pairs(text, index)))
}

/** The block's text with the characters in `escaped` escaped, and where each
 * character landed. A line break is a line break: it is what was typed. */
function literal(
  text: string,
  at: number,
  escaped: ReadonlySet<number>,
): Piece {
  let out = ''
  const positions: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    positions.push(out.length)
    out += escaped.has(at + index) ? `\\${text[index]}` : text[index]
  }
  return { text: out, at, positions }
}

/** The title a link mark carries, when it states one. */
function linkTitle(value: unknown): string | undefined {
  const title =
    value !== null && typeof value === 'object'
      ? (value as { title?: unknown }).title
      : undefined
  return typeof title === 'string' && title.trim() !== ''
    ? title.trim()
    : undefined
}

/**
 * The destination a link mark is written with.
 *
 * The value is what this composer states -- `{ href, title? }` -- or the bare
 * address another client may have written; anything else is presence with no
 * target, and a link cannot be written without one; an address the page does
 * not open (`safeHref`) is no target. The address is
 * percent-encoded where a Markdown destination cannot carry it, and a title
 * follows it in quotes.
 */
function linkDestination(value: unknown): string | undefined {
  // The one rule for what a link may open (`safeHref`): a mark that names a script is its words.
  const address = safeHref(linkHref(value)) ?? undefined
  if (address === undefined) return undefined
  const written = address.replace(
    /[\s()<>\\]/gu,
    (char) =>
      `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )
  const title = linkTitle(value)
  return title === undefined
    ? written
    : `${written} "${title.replace(/[\\"]/gu, (char) => `\\${char}`)}"`
}

/** Marks that can be written, clamped to the run of text being rendered. */
function writable(
  marks: readonly ProjectionMark[],
  from: number,
  to: number,
): readonly ProjectionMark[] {
  return marks.filter(
    (mark) =>
      (mark.mark === 'link'
        ? linkDestination(mark.value) !== undefined
        : mark.mark === 'code' || WRITERS[mark.mark] !== undefined) &&
      mark.start < to &&
      mark.end > from,
  )
}

/**
 * A line of the block's text, with the marks over it, as projection pieces.
 *
 * A link is written around a reach of text, not around each run: what it covers
 * goes between one `[` and one `](address)`, however the styles over it split it
 * -- so bold inside a link is `[**word**](url)`, and neighbouring runs of the
 * same link are one link rather than two written side by side.
 */
function line(
  text: string,
  at: number,
  marks: readonly ProjectionMark[],
  escaped: ReadonlySet<number>,
): Piece[] {
  if (text.length === 0) return []
  const over = writable(marks, at, at + text.length)
  const bounds = new Set<number>([0, text.length])
  for (const mark of over) {
    bounds.add(Math.max(0, Math.min(text.length, mark.start - at)))
    bounds.add(Math.max(0, Math.min(text.length, mark.end - at)))
  }
  const edges = [...bounds].sort((a, b) => a - b)
  const pieces: Piece[] = []
  /** The address the writer has open an `[` for, if any. */
  let open: string | undefined
  /** The marks written open and not yet closed, outermost first: a mark that goes on over the next run stays open. */
  const held: string[] = []
  const closeDownTo = (keep: number) => {
    while (held.length > keep)
      pieces.push({ text: WRITERS[held.pop()!]!.close })
  }
  for (let index = 0; index < edges.length - 1; index += 1) {
    const from = edges[index]!
    const to = edges[index + 1]!
    if (to <= from) continue
    const covering = over.filter(
      (mark) => mark.start <= at + from && mark.end >= at + to,
    )
    const target = covering
      .filter((mark) => mark.mark === 'link')
      .map((mark) => linkDestination(mark.value))
      .find((destination) => destination !== undefined)
    if (target !== open) {
      // A mark inside a link does not run across its edge.
      closeDownTo(0)
      if (open !== undefined) pieces.push({ text: `](${open})` })
      if (target !== undefined) pieces.push({ text: '[' })
      open = target
    }
    // Marks nest in ORDER, and a run that keeps a mark of the one before it does not close and reopen it
    // (`**a****b**` is not what a bold word is written as).
    const marks = ORDER.filter(
      (key) => key !== 'code' && covering.some((mark) => mark.mark === key),
    )
    let keep = 0
    while (keep < held.length && held[keep] === marks[keep]) keep += 1
    closeDownTo(keep)
    for (const key of marks.slice(keep)) {
      pieces.push({ text: WRITERS[key]!.open })
      held.push(key)
    }
    const run = text.slice(from, to)
    // A code span is read as it is written: a backslash in it is a backslash, and it is the innermost mark.
    if (covering.some((mark) => mark.mark === 'code')) {
      const code = codeDelimiters(run)
      pieces.push({ text: code.open })
      pieces.push(literal(run, at + from, new Set()))
      pieces.push({ text: code.close })
    } else pieces.push(literal(run, at + from, escaped))
  }
  closeDownTo(0)
  if (open !== undefined) pieces.push({ text: `](${open})` })
  return pieces
}

/** The block's text, line by line, each line prefixed by its own marker. */
function lines(
  text: string,
  at: number,
  marks: readonly ProjectionMark[],
  escaped: ReadonlySet<number>,
  prefix: (line: number, text: string) => string,
): Piece[] {
  const pieces: Piece[] = []
  const all = textLines(text === '' ? '' : text)
  const content = all.length === 0 ? [''] : all
  let cursor = at
  for (let index = 0; index < content.length; index += 1) {
    if (index > 0) {
      pieces.push({ text: '\n' })
      cursor += 1
    }
    pieces.push({ text: prefix(index, content[index]!) })
    pieces.push(...line(content[index]!, cursor, marks, escaped))
    cursor += content[index]!.length
  }
  return pieces
}

/** The projection's text and the map into the block's model offsets. */
function assemble(pieces: readonly Piece[]): ProjectedBlock {
  let text = ''
  const runs: ProjectedRun[] = []
  for (const piece of pieces) {
    const start = text.length
    text += piece.text
    if (piece.at === undefined || piece.positions === undefined) continue
    runs.push({
      at: piece.at,
      positions: piece.positions.map((offset) => start + offset),
      end: start + piece.text.length,
    })
  }
  return { text, runs }
}

/** The fence word a code block states, bounded to what a fence may carry. */
const fenceWord = (attrs: Readonly<Record<string, unknown>>): string =>
  typeof attrs.language === 'string'
    ? attrs.language.replace(/[^\w+#._-]/gu, '')
    : ''

/** The heading level the block states, bounded to a heading's range. */
const headingLevel = (attrs: Readonly<Record<string, unknown>>): number => {
  const level = typeof attrs.level === 'number' ? attrs.level : 1
  return Math.max(1, Math.min(6, Math.trunc(level)))
}

/** A list's or checklist's markers, one per line, from what the block stores. */
function itemPrefixes(
  block: ProjectionBlock,
): Array<(index: number, text: string) => string> {
  const ordered = block.attrs.style === 'ordered'
  const raw = block.attrs[CHECKED_ATTR]
  // The page stores the flags as an array; a draft imported before the page
  // migration may still carry the old JSON text.
  const checked = Array.isArray(raw)
    ? raw.map((flag) => flag === true)
    : checkedFlags(raw)
  return [
    (index: number) => {
      if (block.kind === 'checklist')
        return checked[index] === true ? '- [x] ' : '- [ ] '
      return ordered ? `${index + 1}. ` : '- '
    },
  ]
}

/** One block written with `escaped` characters escaped. */
function render(
  block: ProjectionBlock,
  escaped: ReadonlySet<number>,
): ProjectedBlock {
  switch (block.kind) {
    case 'divider':
      return assemble([{ text: '---' }])
    case 'code': {
      const fence = fenceWord(block.attrs)
      // The fence is longer than any run of backticks the code holds.
      const ticks = '`'.repeat(
        Math.max(
          3,
          1 +
            Math.max(
              0,
              ...(block.text.match(/`+/gu) ?? []).map((r) => r.length),
            ),
        ),
      )
      return assemble([
        { text: ticks + fence + '\n' },
        {
          text: block.text,
          at: 0,
          positions: Array.from({ length: block.text.length }, (_, i) => i),
        },
        { text: '\n' + ticks },
      ])
    }
    case 'heading':
      return assemble([
        { text: `${'#'.repeat(headingLevel(block.attrs))} ` },
        ...line(block.text, 0, block.marks, escaped),
      ])
    case 'quote':
      return assemble(lines(block.text, 0, block.marks, escaped, () => '> '))
    case 'list':
    case 'checklist': {
      const [prefix] = itemPrefixes(block)
      return assemble(lines(block.text, 0, block.marks, escaped, prefix!))
    }
    default:
      return assemble(line(block.text, 0, block.marks, escaped))
  }
}

/** A mark as text, for comparing what a block says with what Markdown reads from it. */
const markKey = (mark: ProjectionMark): string =>
  `${mark.mark}:${mark.start}:${mark.end}:${
    mark.mark === 'link' ? linkDestination(mark.value) : ''
  }`

/**
 * The marks a block states that the projection writes, with a mark and the
 * one that continues it as one, in an order that does not depend on how the
 * page stored them.
 */
function writtenMarks(
  marks: readonly ProjectionMark[],
  size: number,
): string[] {
  const whole = writable(marks, 0, size)
    .map((mark) => ({
      ...mark,
      start: Math.max(0, mark.start),
      end: Math.min(size, mark.end),
    }))
    .filter((mark) => mark.end > mark.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: ProjectionMark[] = []
  for (const mark of whole) {
    const key = mark.mark === 'link' ? linkDestination(mark.value) : ''
    const last = merged.findLast(
      (one) =>
        one.mark === mark.mark &&
        (one.mark === 'link' ? linkDestination(one.value) : '') === key &&
        one.end >= mark.start,
    )
    if (last === undefined) merged.push(mark)
    else
      merged[merged.indexOf(last)] = {
        ...last,
        end: Math.max(last.end, mark.end),
      }
  }
  return merged.map(markKey).sort()
}

/** The marks whose delimiters must touch their text to be read: a space inside them ends the pair. */
const TIGHT = new Set(['bold', 'italic', 'strike', 'highlight'])

/**
 * The marks as they can be written: a bold, italic, strike or highlight reaches over its words and not
 * the spaces at its edges (`**hello** ` and not `**hello **`, which Markdown does not close), and one that
 * covers only spaces is not written.
 */
function tightMarks(
  text: string,
  marks: readonly ProjectionMark[],
): ProjectionMark[] {
  return marks.flatMap((mark) => {
    if (!TIGHT.has(mark.mark)) return [mark]
    let { start, end } = mark
    while (start < end && /\s/u.test(text[start] ?? '')) start += 1
    while (end > start && /\s/u.test(text[end - 1] ?? '')) end -= 1
    return end > start ? [{ ...mark, start, end }] : []
  })
}

/** How Markdown reads a written block, against what the block says. */
type Reading = 'same' | 'other-kind' | 'differs'

function reading(
  block: ProjectionBlock,
  written: string,
  options: ImportOptions,
): Reading {
  const [read, ...rest] = importMarkdownBlocks(written, options)
  // A line that opens a heading, a list or a quote stands as it was typed:
  // no escape of the characters above changes what kind of block it is.
  if (read === undefined || rest.length > 0 || !sameKind(block, read))
    return 'other-kind'
  // Markdown drops the spaces that end a line, so a draft that ends in one is read as the text without it.
  const text = block.text.trimEnd()
  return read.text === text &&
    writtenMarks(read.marks ?? [], read.text.length).join() ===
      writtenMarks(block.marks, text.length).join()
    ? 'same'
    : 'differs'
}

const PROSE_KINDS = new Set([
  'paragraph',
  'heading',
  'quote',
  'list',
  'checklist',
])

function sameKind(block: ProjectionBlock, read: BlockSpec): boolean {
  // A kind the profile does not offer is written as its own text, as a paragraph.
  return PROSE_KINDS.has(block.kind)
    ? block.kind === read.kind
    : read.kind === 'paragraph'
}

/**
 * One block as the provider's Markdown.
 *
 * What is sent is what the person typed: the text goes out as it is when
 * Markdown reads it back as the same text and marks. When it would not (a
 * `*` pair that would turn emphasis, a `[` that would open a link), the
 * characters that can pair are escaped, and every one of them only when that
 * is not enough.
 *
 * An underscore is never syntax here, unless `options.underscores` is `'markdown'` (a
 * file's text, where `_x_` is italic and a literal underscore is written `\\_`): it is
 * never escaped, and a `_` the person typed is sent as that character.
 *
 * A kind the compact profile does not offer (an imported block of another
 * kind) is written as its own text, so nothing a person wrote disappears from
 * the message.
 */
export function projectComposerBlock(
  typed: ProjectionBlock,
  given: ImportOptions = {},
): ProjectedBlock {
  const options: ImportOptions = { underscores: given.underscores ?? 'literal' }
  const block = { ...typed, marks: tightMarks(typed.text, typed.marks) }
  if (block.kind === 'divider' || block.kind === 'code')
    return render(block, new Set())
  const candidates = escapable(block.text, options)
  const none = render(block, new Set())
  if (candidates.size === 0) return none
  for (const escaping of ['none', 'needed', 'all'] as const) {
    const escaped = escapedAt(block.text, candidates, escaping)
    const written = escaping === 'none' ? none : render(block, escaped)
    const read = reading(block, written.text, options)
    if (read === 'same') return written
    // A line the person typed that opens another block stands as typed. With marks the delimiters are ours:
    // `***` (an italic `*`) reads as a rule, and is written `*\\**`.
    if (read === 'other-kind' && block.marks.length === 0) return none
  }
  return render(block, candidates)
}

/** How two blocks stand apart in the provider text. */
export const BLOCK_SEPARATOR = '\n\n'

/**
 * Where a caret at `offset` in the block's own text sits in its projection.
 *
 * A boundary belongs to the run that starts there, so a caret at the end of a
 * bold word is after the delimiters that close it -- the place the next
 * character will be typed, and where a menu must look for its trigger.
 */
export function projectionOffset(
  block: ProjectedBlock,
  offset: number,
): number {
  let at = block.runs[0]?.positions[0] ?? 0
  for (const run of block.runs) {
    const length = run.positions.length
    if (offset < run.at || offset > run.at + length) continue
    const index = offset - run.at
    at = index < length ? run.positions[index]! : run.end
  }
  return at
}

/** The model offset a projection offset stands for, nearest on the left. */
export function modelOffset(block: ProjectedBlock, offset: number): number {
  let at = block.runs[0]?.at ?? 0
  for (const run of block.runs) {
    const length = run.positions.length
    if (length === 0) continue
    if (offset < run.positions[0]!) continue
    let index = 0
    while (index + 1 < length && run.positions[index + 1]! <= offset) index += 1
    at = run.at + index
    // Past the run's last character: the caret stands at its end, which is the
    // model offset just after it.
    if (offset >= run.end) at = run.at + length
  }
  return at
}
