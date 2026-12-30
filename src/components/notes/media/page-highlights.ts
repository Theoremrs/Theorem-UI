// SOURCING: @theorem/automerge-editorjs (`outline`, `blockView`, `marksOf`, the page a body is), the
// registry's `quote` kind and its `highlight` and `citation` marks, ./highlights (`Highlight`, `squash`).
//
// A highlight in a page body is a block, as it is in a Markdown body, but held as the page holds blocks:
// a `quote` whose block id is the annotation id, its whole text under the `highlight` mark, and for a
// PDF a `citation` mark naming the page (`#page=2`, the PDF open parameter). The PDF and the reader draw
// their marks from these blocks, so trashing the block removes the mark.
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type {
  MarkSpan,
  PageCapabilities,
  PageDocument,
  PageSession,
} from '@theorem/automerge-editorjs'
import { markExpand } from '@/lib/pages/markdown-blocks'
import { squash } from './highlights'
import type { Highlight } from './highlights'

const KIND = 'quote'
const PAGE = /#page=(\d+)$/

const covers = (mark: MarkSpan, length: number) =>
  mark.start === 0 && mark.end >= length

/** The highlights a page body holds, in reading order. */
export function pageHighlights(page: PageDocument): Highlight[] {
  const found: Highlight[] = []
  for (const [id] of outline(page).ordered) {
    const view = blockView(page, id)
    if (view.kind !== KIND || view.text === '') continue
    const marks = marksOf(page, id)
    if (
      !marks.some(
        (mark) => mark.name === 'highlight' && covers(mark, view.text.length),
      )
    )
      continue
    const cited = marks.find(
      (mark) => mark.name === 'citation' && typeof mark.value === 'string',
    )?.value
    const number = typeof cited === 'string' ? PAGE.exec(cited)?.[1] : undefined
    found.push({
      id,
      text: view.text,
      ...(number ? { page: Number(number) } : {}),
    })
  }
  return found
}

/** Write a highlight at the end of a page body, inside the caller's batch. */
export function appendHighlightBlock(
  session: PageSession,
  capabilities: PageCapabilities,
  { id, text, page }: Highlight,
) {
  const line = squash(text)
  session.createBlock(id, { kind: KIND, text: line }, null, { at: 'last' })
  if (line === '') return
  session.setMark(
    id,
    0,
    line.length,
    'highlight',
    true,
    markExpand(capabilities, KIND, 'highlight'),
  )
  if (page !== undefined)
    session.setMark(
      id,
      0,
      line.length,
      'citation',
      `#page=${page}`,
      markExpand(capabilities, KIND, 'citation'),
    )
}

/** Whether a page body already holds `text` (its first 200 characters) in one of its blocks. */
export function pageHolds(page: PageDocument, text: string): boolean {
  const start = text.slice(0, 200)
  return outline(page).ordered.some(([id]) =>
    blockView(page, id).text.includes(start),
  )
}

/** Write `heading` and then `text`, a paragraph per blank-line-separated part, at the end of a page body. */
export function appendSection(
  session: PageSession,
  heading: string,
  text: string,
  newId: () => string,
) {
  session.createBlock(
    newId(),
    { kind: 'heading', text: heading, attrs: { level: 2 } },
    null,
    { at: 'last' },
  )
  for (const part of text.split(/\n\s*\n/)) {
    const paragraph = part.trim()
    if (paragraph !== '')
      session.createBlock(
        newId(),
        { kind: 'paragraph', text: paragraph },
        null,
        { at: 'last' },
      )
  }
}
