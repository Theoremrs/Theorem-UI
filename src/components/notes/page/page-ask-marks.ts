// SOURCING: @theorem/automerge-editorjs (`blockView`, `outline`), lib/documents/ask-store (`Ask`) and
// lib/documents/marks (`Quote`, `Mark`: the agent's SPEC-DOCUMENT-MARKUP-1.0 marks).
//
// What an Ask shows in the page. The agent quotes the text it was given, which is the page's blocks a blank
// line apart; so a quote is found in that same text, and its offsets are mapped back to the blocks they
// fall in. Pure: it reads a page and returns where things are, and draws and writes nothing.
import { blockView, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type { Ask } from '@/lib/documents/ask-store'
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

/** What one ask puts on the page. */
export interface MarkItem {
  readonly id: string
  /** The ask's passage, a mark the agent left, or an edit still to apply (drawn over the text it would replace). */
  readonly kind: 'passage' | 'comment' | 'highlight' | 'edit'
  readonly quote: Quote
  /** The ask whose passage a match nearest to is preferred. */
  readonly near?: string
  readonly label?: string
  /** A passage the person wrote a note on, not one they asked about. */
  readonly person?: boolean
}

/** An edit the agent proposed that has not been applied, undone or dismissed. */
export const pendingEdits = (ask: Ask): EditMark[] =>
  ask.marks.filter(
    (mark): mark is EditMark => mark.kind === 'edit' && !ask.edits[mark.markId],
  )

/** The passage of each ask and the marks and proposed edits it holds, as drawn on the page. */
export function markItems(asks: readonly Ask[]): MarkItem[] {
  return asks.flatMap((ask) => [
    {
      id: ask.id,
      kind: 'passage' as const,
      quote: ask.quotes?.[ask.id] ?? ask.passage,
      ...(ask.author === 'person' ? { person: true } : {}),
    },
    ...ask.marks.flatMap((mark): MarkItem[] => {
      if (mark.kind === 'edit') {
        return ask.edits[mark.markId]
          ? []
          : [{ id: mark.markId, kind: 'edit', quote: mark.quote, near: ask.id }]
      }
      return [
        {
          id: mark.markId,
          kind: mark.kind === 'connection' ? 'comment' : mark.kind,
          quote: ask.quotes?.[mark.markId] ?? mark.quote,
          near: ask.id,
          label: mark.body,
        },
      ]
    }),
  ])
}

/** Where each item is found in `text`; passages first, so a mark prefers the place its ask was about. */
export function resolveItems(
  text: string,
  items: readonly MarkItem[],
): Map<string, TextRange> {
  const found = new Map<string, TextRange>()
  const ordered = [...items].sort(
    (a, b) => Number(a.kind !== 'passage') - Number(b.kind !== 'passage'),
  )
  for (const item of ordered) {
    const range = anchorQuote(
      text,
      item.quote,
      item.near ? found.get(item.near)?.from : undefined,
    )
    if (range) found.set(item.id, range)
  }
  return found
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
      : !found.has(mark.markId)
  const count = (kind: Mark['kind']) =>
    ask.marks.filter((mark) => mark.kind === kind && !lost(mark)).length
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
  const waiting = pendingEdits(ask).filter((edit) =>
    found.has(edit.markId),
  ).length
  const applied = ask.marks.filter(
    (m) => m.kind === 'edit' && ask.edits[m.markId] === 'applied',
  ).length
  const missing =
    ask.marks.filter(lost).length +
    pendingEdits(ask).filter((edit) => !found.has(edit.markId)).length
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

/**
 * The quotes of `ask` after an edit replaced `exact` with `replacement`: a passage or mark that held the
 * replaced text now quotes the new text, so it is found again.
 */
export function requotedAfterEdit(
  ask: Ask,
  exact: string,
  replacement: string,
): Record<string, Quote> | undefined {
  const quotes: Record<string, Quote> = { ...ask.quotes }
  const held: Array<[string, Quote]> = [
    [ask.id, ask.passage],
    ...ask.marks.flatMap((mark): Array<[string, Quote]> =>
      mark.kind === 'edit' ? [] : [[mark.markId, mark.quote]],
    ),
  ]
  const changed = held.filter(([id, quote]) =>
    (quotes[id] ?? quote).exact.includes(exact),
  )
  for (const [id, quote] of changed) {
    const current = quotes[id] ?? quote
    quotes[id] = { ...current, exact: current.exact.replace(exact, replacement) }
  }
  return changed.length > 0 ? quotes : undefined
}
