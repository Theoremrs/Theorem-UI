// SOURCING: ./composer-projection (`projectComposerBlock`, the Markdown a changed block is written as),
// lib/pages/markdown-import (`SourceSpan`: where each block stood in the text) and the page's own views
// (`blockView`, `marksOf`, `outline` from @theorem/automerge-editorjs).
//
// What a canvas text card writes back. The card keeps Markdown in the `.canvas` file and edits it as blocks,
// so each block remembers the source it was read from and the gap that followed it. A block the person did
// not change is written as exactly that source; only a changed or new block is written from its projection.
// Opening writes nothing, and an edit in one block moves no byte of another.
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { projectComposerBlock } from '@/components/chat/composer-projection'
import { linkHref } from '@/lib/pages/markdown-blocks'
import type { MarkSpan } from '@/lib/pages/markdown-blocks'
import type { SourceSpan } from '@/lib/pages/markdown-import'

/** A block of the page, as the card reads it. */
export interface PageBlock {
  readonly id: string
  readonly kind: string
  readonly text: string
  readonly marks: readonly MarkSpan[]
  readonly attrs: Readonly<Record<string, unknown>>
}

/** The page's blocks in order. */
export function pageBlocks(doc: PageDocument): PageBlock[] {
  return outline(doc).ordered.flatMap(([id]) => {
    const view = blockView(doc, id)
    if (view.trashed) return []
    return [
      {
        id,
        kind: view.kind,
        text: view.text,
        marks: marksOf(doc, id).map((mark) => ({
          start: mark.start,
          end: mark.end,
          mark: mark.name,
          value: mark.value,
        })),
        attrs: view.attrs,
      },
    ]
  })
}

/** What a block says, as one string: two blocks with the same signature are the same block. */
export function signatureOf(block: PageBlock): string {
  const marks = block.marks
    .map(
      (mark) =>
        [
          mark.start,
          mark.end,
          mark.mark,
          mark.mark === 'link' ? (linkHref(mark.value) ?? null) : true,
        ] as const,
    )
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : 1))
  const attrs = Object.entries(block.attrs)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  return JSON.stringify([block.kind, block.text, marks, attrs])
}

/** What a block was read from, and what stood between it and the next. */
interface Held {
  readonly signature: string
  readonly source: string
  /** What stood between it and the next block; null for the last, which has the text's tail. */
  readonly gap: string | null
}

/** The text a page was made from, cut at its blocks. */
export interface SourceMap {
  /** What stood before the first block (blank lines). */
  readonly head: string
  /** What stood after the last (usually a newline). */
  readonly tail: string
  /** The line ending the text uses, for the blocks it did not have. */
  readonly eol: string
  readonly held: ReadonlyMap<string, Held>
}

/**
 * The map of a text and the page made from it: `spans[i]` is the source of `blocks[i]`, the page's i-th
 * block as it was just made, so what is later called unchanged is judged by the same reading.
 */
export function sourceMap(
  text: string,
  spans: readonly SourceSpan[],
  blocks: readonly PageBlock[],
): SourceMap {
  const held = new Map<string, Held>()
  spans.forEach((span, index) => {
    const block = blocks[index]
    if (block === undefined) return
    const next = spans[index + 1]
    held.set(block.id, {
      signature: signatureOf(block),
      source: text.slice(span.from, span.to),
      gap: next === undefined ? null : text.slice(span.to, next.from),
    })
  })
  const first = spans[0]
  const last = spans.at(-1)
  return {
    head: first === undefined ? '' : text.slice(0, first.from),
    tail: last === undefined ? '' : text.slice(last.to),
    eol: text.includes('\r\n') ? '\r\n' : '\n',
    held,
  }
}

/**
 * The text of the page now: each block that is as it was read, as its source; each that changed or is new,
 * as its projection, after the gap it had, or a blank line.
 */
export function markdownFromBlocks(
  map: SourceMap,
  blocks: readonly PageBlock[],
): string {
  if (blocks.length === 0) return ''
  const written = blocks.map((block, index) => {
    const was = map.held.get(block.id)
    const source =
      was !== undefined && was.signature === signatureOf(block)
        ? was.source
        : projectComposerBlock(block, { underscores: 'markdown' }).text
    const gap =
      index === blocks.length - 1 ? map.tail : (was?.gap ?? map.eol + map.eol)
    return source + gap
  })
  return map.head + written.join('')
}
