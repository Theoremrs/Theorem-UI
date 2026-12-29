// SOURCING: @theorem/automerge-editorjs (`blockView`, `outline`), lib/documents/ask-store (`Ask`) and
// lib/documents/marks (`Quote`, `Mark`: the agent's SPEC-DOCUMENT-MARKUP-1.0 marks).
//
// What an Ask shows in the page. The agent quotes the text it was given, which is the page's blocks a blank
// line apart. A new Ask resolves quotes in that historical text, then follows their block and text identities.
import * as A from '@automerge/automerge'
import { blockView, outline, PageSession } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type { Ask } from '@/lib/documents/ask-store'
import { fromBase64 } from '@/lib/sync/base64'
import type { Theorem } from '@/lib/theorem/client'
import type { Mark, Quote } from '@/lib/documents/marks'

export type EditMark = Extract<Mark, { kind: 'edit' }>

/** The page's text as the agent is given it, and which block each stretch of it is. */
export interface AskText {
  readonly fullText: string
  readonly spans: ReadonlyArray<{ blockId: string; start: number; end: number }>
}

/** The blocks' text a blank line apart, with where each block sits in it. */
export function askTextOf(page: PageDocument): AskText {
  let fullText = ''
  const spans: Array<{ blockId: string; start: number; end: number }> = []
  for (const [blockId] of outline(page).ordered) {
    if (spans.length > 0) fullText += '\n\n'
    const start = fullText.length
    fullText += blockView(page, blockId).text
    spans.push({ blockId, start, end: fullText.length })
  }
  return { fullText, spans }
}

/** How much text either side of a quote tells its matches apart. */
const CONTEXT = 32

/** How many characters `a` and `b` share at their ends (or starts). */
function shared(a: string, b: string, atEnd: boolean): number {
  const max = Math.min(a.length, b.length)
  let n = 0
  while (
    n < max &&
    (atEnd ? a[a.length - 1 - n] === b[b.length - 1 - n] : a[n] === b[n])
  ) {
    n += 1
  }
  return n
}

export interface TextRange {
  readonly from: number
  readonly to: number
}

/**
 * Where `quote` is in `text`. Of several matches, the one whose surroundings agree most with the quote's,
 * then the one nearest `near`.
 */
export function anchorQuote(
  text: string,
  quote: Quote,
  near?: number,
): TextRange | undefined {
  if (!quote.exact) return undefined
  let best: (TextRange & { score: number }) | undefined
  for (
    let at = text.indexOf(quote.exact);
    at >= 0;
    at = text.indexOf(quote.exact, at + 1)
  ) {
    const to = at + quote.exact.length
    const score =
      (quote.prefix
        ? shared(
            text.slice(Math.max(0, at - CONTEXT * 2), at),
            quote.prefix,
            true,
          )
        : 0) +
      (quote.suffix
        ? shared(text.slice(to, to + CONTEXT * 2), quote.suffix, false)
        : 0)
    const closer =
      near !== undefined &&
      best !== undefined &&
      Math.abs(at - near) < Math.abs(best.from - near)
    if (!best || score > best.score || (score === best.score && closer)) {
      best = { from: at, to, score }
    }
  }
  return best && { from: best.from, to: best.to }
}

/** The immutable Page state and exact UTF-16 range offered when the person opened Ask or Add note. */
export interface PageAskSource {
  readonly heads: A.Heads
  readonly passage: TextRange
}

export interface PageAskDisplayPlacement {
  readonly heads: A.Heads
  readonly pieces: readonly BlockPiece[]
}

/** Display anchors after an approved edit, and their precise pre-edit positions for undo. */
export interface PageAskDisplayTarget extends PageAskDisplayPlacement {
  readonly previous?: readonly PageAskDisplayPlacement[]
}

export type PageAsk = Ask & {
  readonly pageSource?: PageAskSource
  readonly displayTargets?: Readonly<Record<string, PageAskDisplayTarget>>
}

/** Check the exact snapshot the runner will cite, including changes that project to identical Markdown. */
export function matchesAskSnapshot(
  documentId: string,
  source: PageAskSource,
  snapshot: Theorem.DocumentSnapshot,
): boolean {
  if (
    snapshot.summary.documentId !== documentId ||
    snapshot.canonical.placement !== 'inline'
  )
    return false
  try {
    const heads = A.getHeads(A.load(fromBase64(snapshot.canonical.bytesBase64)))
    return (
      heads.length === source.heads.length &&
      heads.every((head) => source.heads.includes(head))
    )
  } catch {
    return false
  }
}

/** An edit's quote must denote one place in the original selection. Literal context can disambiguate. */
function quoteWithin(
  text: string,
  quote: Quote,
  passage: TextRange,
): TextRange | undefined {
  if (!quote.exact) return undefined
  let first: TextRange | undefined
  let contextual: TextRange | undefined
  let count = 0
  let contextMatches = 0
  for (
    let from = text.indexOf(quote.exact, passage.from);
    from !== -1;
    from = text.indexOf(quote.exact, from + 1)
  ) {
    const to = from + quote.exact.length
    if (to > passage.to) break
    const range = { from, to }
    first ??= range
    count++
    if (
      (!quote.prefix ||
        (from >= quote.prefix.length &&
          text.startsWith(quote.prefix, from - quote.prefix.length))) &&
      (!quote.suffix || text.startsWith(quote.suffix, to))
    ) {
      contextual = range
      contextMatches++
    }
  }
  return count === 1 ? first : contextMatches === 1 ? contextual : undefined
}

function historicalSession(
  session: PageSession,
  heads: A.Heads,
): PageSession | undefined {
  return A.hasHeads(session.doc, heads)
    ? new PageSession(A.view(session.doc, heads))
    : undefined
}

/** Resolve the same surviving characters. Matching words elsewhere do not count as a match. */
function pieceResolver(
  session: PageSession,
  original: PageSession,
  current: AskText,
) {
  const byBlock = new Map(current.spans.map((span) => [span.blockId, span]))
  return (piece: BlockPiece): TextRange | undefined => {
    const span = byBlock.get(piece.blockId)
    if (!span || !original.doc.blocks[piece.blockId]) return undefined
    const block = blockView(original.doc, piece.blockId).text
    const firstWidth = (block.codePointAt(piece.start) ?? 0) > 0xffff ? 2 : 1
    if (piece.start + firstWidth > piece.end || piece.end > block.length)
      return undefined
    // Anchor after the first and last selected characters so typing just before the quote can shift it.
    const first = original.captureCursor(
      piece.blockId,
      piece.start + firstWidth,
    )
    const last = original.captureCursor(piece.blockId, piece.end)
    const start = session.resolveCursor(first)
    const end = session.resolveCursor(last)
    if (
      !start ||
      !end ||
      start.index < firstWidth ||
      start.index > end.index ||
      session.captureCursor(piece.blockId, start.index).cursor !==
        first.cursor ||
      session.captureCursor(piece.blockId, end.index).cursor !== last.cursor
    )
      return undefined
    const range = {
      from: span.start + start.index - firstWidth,
      to: span.start + end.index,
    }
    return current.fullText.slice(range.from, range.to) ===
      block.slice(piece.start, piece.end)
      ? range
      : undefined
  }
}

/** An insertion can shift a piece, but introducing or removing any character inside it invalidates it. */
function survivingPiece(
  page: PageDocument,
  before: A.Heads,
  after: A.Heads,
  piece: BlockPiece,
): BlockPiece | undefined {
  let { start, end } = piece
  const path = ['blocks', piece.blockId, 'richText']
  for (const patch of A.diffPath(page, path, before, after)) {
    // Formatting leaves text identities intact.
    if (patch.action === 'mark' || patch.action === 'unmark') continue
    const at = patch.path[path.length]
    if (typeof at !== 'number') return undefined
    if (patch.action === 'splice') {
      if (at >= end) continue
      if (at > start) return undefined
      start += patch.value.length
      end += patch.value.length
    } else if (patch.action === 'del') {
      const length = patch.length ?? 1
      if (at >= end) continue
      if (at + length > start) return undefined
      start -= length
      end -= length
    } else return undefined
  }
  return { blockId: piece.blockId, start, end }
}

/** Maps a quote from the bound revision into the same surviving text, with its original block order. */
export function askRangeResolver(
  session: PageSession,
  current: AskText,
  source: PageAskSource,
): ((quote: Quote) => TextRange | undefined) | undefined {
  const original = historicalSession(session, source.heads)
  if (!original) return undefined
  const text = askTextOf(original.doc)
  const resolve = pieceResolver(session, original, current)
  const page = session.doc
  const heads = A.getHeads(page)
  return (quote) => {
    const range = quoteWithin(text.fullText, quote, source.passage)
    if (!range) return undefined
    const pieces = piecesOf(text, range)
    const first = pieces[0]
    const last = pieces.at(-1)
    if (!first || !last) return undefined
    const start = resolve(first)
    const end = first === last ? start : resolve(last)
    if (
      !start ||
      !end ||
      current.fullText.slice(start.from, end.to) !== quote.exact
    )
      return undefined
    const currentPieces = piecesOf(current, { from: start.from, to: end.to })
    if (currentPieces.length !== pieces.length) return undefined
    for (const [index, piece] of pieces.entries()) {
      const now = currentPieces[index]
      const survives = survivingPiece(page, source.heads, heads, piece)
      if (
        !now ||
        !survives ||
        now.blockId !== survives.blockId ||
        now.start !== survives.start ||
        now.end !== survives.end ||
        !resolve(piece)
      )
        return undefined
    }
    return { from: start.from, to: end.to }
  }
}

/** What one ask puts on the page. */
export interface MarkItem {
  readonly id: string
  readonly askId: string
  /** The ask's passage, a mark the agent left, or an edit still to apply (drawn over the text it would replace). */
  readonly kind: 'passage' | 'comment' | 'highlight' | 'edit'
  /** A passage the person wrote a note on, not one they asked about. */
  readonly person?: boolean
}

export const askMarkKey = (askId: string, markId: string) =>
  JSON.stringify([askId, markId])

/** An edit the agent proposed that has not been applied, undone or dismissed. */
export const pendingEdits = (ask: Ask): EditMark[] =>
  ask.marks.filter(
    (mark): mark is EditMark => mark.kind === 'edit' && !ask.edits[mark.markId],
  )

/** Undo and redo create new characters. Restore display only in the same block,
 * with its complete previous text and a surviving boundary if that text moved.
 * This fallback is never available to a pending edit. */
function restoredDisplay(
  session: PageSession,
  text: AskText,
  target: PageAskDisplayPlacement,
): TextRange[] | undefined {
  const prior = historicalSession(session, target.heads)
  const spans = new Map(text.spans.map((span) => [span.blockId, span]))
  if (!prior || target.pieces.length === 0) return undefined
  const locate = pieceResolver(session, prior, text)
  const ranges: TextRange[] = []
  for (const piece of target.pieces) {
    const span = spans.get(piece.blockId)
    if (!span || !prior.doc.blocks[piece.blockId]) return undefined
    const block = blockView(prior.doc, piece.blockId)
    if (block.kind !== blockView(session.doc, piece.blockId).kind || piece.end > block.text.length)
      return undefined
    let start = span.start
    const current = text.fullText.slice(span.start, span.end)
    if (current !== block.text) {
      // A peer may have prepended or appended text while this edit was
      // applied. Follow the unchanged context, never search for a quote.
      const left = piece.start > 0 && locate({ ...piece, start: 0, end: piece.start })
      const right = piece.end < block.text.length &&
        locate({ ...piece, start: piece.end, end: block.text.length })
      if (left) start = left.from
      else if (right) start = right.from - piece.end
      else return undefined
      if (start < span.start || start + block.text.length > span.end ||
          text.fullText.slice(start, start + block.text.length) !== block.text)
        return undefined
    }
    ranges.push({ from: start + piece.start, to: start + piece.end })
  }
  return ranges
}

/** The source-backed ranges that can still be drawn and reviewed. Old annotations retain their display. */
export function resolveItems(
  session: PageSession,
  text: AskText,
  asks: readonly PageAsk[],
): Array<MarkItem & { range: TextRange }> {
  return asks.flatMap((ask) => {
    const source = ask.pageSource
    const resolve = source && askRangeResolver(session, text, source)
    const display = (
      id: string,
      original: TextRange | undefined,
    ): TextRange[] => {
      const target = ask.displayTargets?.[id]
      if (target) {
        const revision = historicalSession(session, target.heads)
        const resolvePiece = revision && pieceResolver(session, revision, text)
        const surviving = target.pieces.flatMap(
          (piece) => resolvePiece?.(piece) ?? [],
        )
        if (surviving.length > 0 && surviving.length === target.pieces.length)
          return surviving
        for (const previous of [target, ...[...(target.previous ?? [])].reverse()]) {
          const restored = restoredDisplay(session, text, previous)
          if (restored) return restored
        }
        return surviving
      }
      return original === undefined ? [] : [original]
    }
    const passage = source ? ask.passage : (ask.quotes?.[ask.id] ?? ask.passage)
    const range = source
      ? resolve?.(passage)
      : anchorQuote(text.fullText, passage)
    const items: Array<MarkItem & { range: TextRange }> = display(
      ask.id,
      range,
    ).map((at) => ({
      askId: ask.id,
      id: ask.id,
      kind: 'passage',
      range: at,
      person: ask.author === 'person',
    }))
    for (const mark of ask.marks) {
      if (mark.kind === 'edit' && (ask.edits[mark.markId] || !source)) continue
      const quote = source
        ? mark.quote
        : (ask.quotes?.[mark.markId] ?? mark.quote)
      const found = source
        ? resolve?.(quote)
        : anchorQuote(text.fullText, quote, range?.from)
      // Proposals always resolve against the original source. Only an accepted edit moves displayed marks.
      const ranges =
        mark.kind === 'edit'
          ? found
            ? [found]
            : []
          : display(mark.markId, found)
      for (const at of ranges)
        items.push({
          askId: ask.id,
          id: mark.markId,
          kind: mark.kind === 'connection' ? 'comment' : mark.kind,
          range: at,
        })
    }
    return items
  })
}

export interface BlockPiece {
  readonly blockId: string
  readonly start: number
  readonly end: number
}

/** The stretch of each block a range of the page's text covers; the blank lines between blocks are in none. */
export function piecesOf(text: AskText, range: TextRange): BlockPiece[] {
  return text.spans.flatMap((span) => {
    const start = Math.max(range.from, span.start)
    const end = Math.min(range.to, span.end)
    return end > start
      ? [
          {
            blockId: span.blockId,
            start: start - span.start,
            end: end - span.start,
          },
        ]
      : []
  })
}

/** What the agent marked, in a line: the marks found by kind, proposed edits waiting, and those not found. */
export function markSummary(ask: Ask, found: ReadonlySet<string>): string {
  const lost = (mark: Mark) =>
    mark.kind === 'edit'
      ? ask.edits[mark.markId] === 'missing'
      : !found.has(askMarkKey(ask.id, mark.markId))
  const count = (kind: Mark['kind']) =>
    ask.marks.filter((mark) => mark.kind === kind && !lost(mark)).length
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
  const waiting = pendingEdits(ask).filter((edit) =>
    found.has(askMarkKey(ask.id, edit.markId)),
  ).length
  const applied = ask.marks.filter(
    (m) => m.kind === 'edit' && ask.edits[m.markId] === 'applied',
  ).length
  const missing =
    ask.marks.filter(lost).length +
    pendingEdits(ask).filter(
      (edit) => !found.has(askMarkKey(ask.id, edit.markId)),
    ).length
  return [
    count('comment') && plural(count('comment'), 'comment'),
    count('connection') && plural(count('connection'), 'connection'),
    count('highlight') && plural(count('highlight'), 'highlight'),
    waiting && `${plural(waiting, 'edit')} to review`,
    applied && `changed ${plural(applied, 'place')}`,
    missing && `${missing} not found`,
  ]
    .filter(Boolean)
    .join(' · ')
}
