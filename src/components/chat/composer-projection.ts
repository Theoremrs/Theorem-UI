// SOURCING: the canonical block kinds `theorem-block-registry` declares
// (`paragraph`, `heading` + `level`, `list` + `style`, `checklist` + `checked`,
// `quote`, `code` + `language`, `divider`), the stored attribute encodings
// ./composer-registration reads (`checkedFlags`, `textLines`), and the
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
import { CHECKED_ATTR, checkedFlags, textLines } from './composer-registration'
import { composerDirectives } from './composer-directive-text'

/** A mark over a block's text, as the binding reports it. */
export interface ProjectionMark {
  readonly start: number
  readonly end: number
  readonly mark: string
  readonly value: unknown
}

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
 * run (see `line`).
 */
const WRITERS: Readonly<Record<string, { open: string; close: string }>> = {
  bold: { open: '**', close: '**' },
  italic: { open: '*', close: '*' },
  strike: { open: '~~', close: '~~' },
  code: { open: '`', close: '`' },
  highlight: { open: '==', close: '==' },
}

/** Nesting order of the marks above: bold outside italic outside code, as the
 * serializer wrote them, so an applied pair reads back as itself. */
const ORDER = ['bold', 'italic', 'strike', 'code', 'highlight'] as const

/** Characters a typed run must not be able to turn into Markdown of its own. */
const ESCAPED = new Set(['\\', '`', '*', '_', '~', '[', ']'])

/** A piece of the projection: literal punctuation, or the block's own text. */
interface Piece {
  readonly text: string
  /** Model offset of the first character, when this piece is the block's text. */
  readonly at?: number
  /** Projection offsets, inside `text`, of each model character. */
  readonly positions?: readonly number[]
}

/** The block's text with the punctuation above escaped, and where each
 * character landed. A directive run is written as it is: its brackets are its
 * syntax, and the model and the message carry the same bytes. */
function literal(text: string, at: number): Piece {
  const directives = composerDirectives(text).filter(
    // A directive is a whole word of the draft: the app writes one, and text
    // that merely looks like syntax after a bracket or before `(` stays text
    // (that is what a person typing `:tool\[x\](url)` meant).
    (found) =>
      (found.from === 0 || /\s/u.test(text[found.from - 1] ?? '')) &&
      text[found.to] !== '(',
  )
  const inDirective = (index: number) =>
    directives.some((found) => index >= found.from && index < found.to)
  let out = ''
  const positions: number[] = []
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!
    positions.push(out.length)
    if (char === '\n') out += '\\\n'
    else if (ESCAPED.has(char) && !inDirective(index)) out += `\\${char}`
    else out += char
  }
  return { text: out, at, positions }
}

/**
 * The address a link mark carries.
 *
 * The value is what this composer states (`{ href }`) or the bare address
 * another client may have written; anything else carries no target. One reader,
 * because the projection that writes a link and the control that edits one must
 * agree on what the mark says.
 */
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
 * target, and a link cannot be written without one. The address is
 * percent-encoded where a Markdown destination cannot carry it, and a title
 * follows it in quotes.
 */
function linkDestination(value: unknown): string | undefined {
  const address = linkHref(value)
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
        : WRITERS[mark.mark] !== undefined) &&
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
      if (open !== undefined) pieces.push({ text: `](${open})` })
      if (target !== undefined) pieces.push({ text: '[' })
      open = target
    }
    const active = ORDER.filter((key) =>
      covering.some((mark) => mark.mark === key),
    )
    for (const key of active) pieces.push({ text: WRITERS[key]!.open })
    pieces.push(literal(text.slice(from, to), at + from))
    for (const key of [...active].reverse())
      pieces.push({ text: WRITERS[key]!.close })
  }
  if (open !== undefined) pieces.push({ text: `](${open})` })
  return pieces
}

/** The block's text, line by line, each line prefixed by its own marker. */
function lines(
  text: string,
  at: number,
  marks: readonly ProjectionMark[],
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
    pieces.push(...line(content[index]!, cursor, marks))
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

/**
 * One block as the provider's Markdown.
 *
 * A kind the compact profile does not offer (an imported block of another
 * kind) is written as its own text, so nothing a person wrote disappears from
 * the message.
 */
export function projectComposerBlock(block: ProjectionBlock): ProjectedBlock {
  switch (block.kind) {
    case 'divider':
      return assemble([{ text: '---' }])
    case 'code': {
      const fence = fenceWord(block.attrs)
      return assemble([
        { text: '```' + fence + '\n' },
        {
          text: block.text,
          at: 0,
          positions: [...block.text].map((_, i) => i),
        },
        { text: '\n```' },
      ])
    }
    case 'heading':
      return assemble([
        { text: `${'#'.repeat(headingLevel(block.attrs))} ` },
        ...line(block.text, 0, block.marks),
      ])
    case 'quote':
      return assemble(lines(block.text, 0, block.marks, () => '> '))
    case 'list':
    case 'checklist': {
      const [prefix] = itemPrefixes(block)
      return assemble(lines(block.text, 0, block.marks, prefix!))
    }
    default:
      return assemble(line(block.text, 0, block.marks))
  }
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
