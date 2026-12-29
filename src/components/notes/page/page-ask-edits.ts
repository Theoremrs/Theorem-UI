// SOURCING: @theorem/automerge-editorjs (the session's text, mark and block writes), ./page-find
// (`replaceKeepingMarks`), lib/pages/note-markdown (`importNoteBlocks`) and ./page-ask-marks (where a quote is).
//
// Applying the edits an agent proposed to a page. All the edits of one apply are one undo step. Each is
// resolved only from the immutable selected passage after the owner flushes the mounted editor.
import * as A from '@automerge/automerge'
import { blockView } from '@theorem/automerge-editorjs'
import type { PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { markExpand, markValue, newBlockId } from '@/lib/pages/write-specs'
import type { MarkSpan } from '@/lib/pages/markdown-blocks'
import {
  askMarkKey,
  askRangeResolver,
  askTextOf,
  piecesOf,
  resolveItems,
} from './page-ask-marks'
import type {
  BlockPiece,
  EditMark,
  PageAsk,
  PageAskDisplayTarget,
  TextRange,
} from './page-ask-marks'
import { replaceKeepingMarks } from './page-find'
import { takeOut } from './page-paste-write'

interface Segment {
  readonly text: string
  readonly marks: readonly MarkSpan[]
}

/** What an edit writes, a paragraph at a time; Markdown (a link, emphasis) becomes marks, not typed symbols. */
function segmentsOf(
  replacement: string,
  capabilities: PageCapabilities,
): Segment[] {
  const specs = importNoteBlocks(replacement, capabilities)
  if (specs.length > 0 && specs.every((spec) => spec.kind === 'paragraph')) {
    return specs.map((spec) => ({ text: spec.text, marks: spec.marks ?? [] }))
  }
  return replacement.split('\n\n').map((text) => ({ text, marks: [] }))
}

/** Where one edit goes in the page: the blocks its quote covers, and what to write. */
interface Placed {
  readonly edit: EditMark
  readonly range: TextRange
  readonly pieces: BlockPiece[]
}

function writeSegment(
  session: PageSession,
  capabilities: PageCapabilities,
  blockId: string,
  at: number,
  segment: Segment,
): void {
  const kind = blockView(session.doc, blockId).kind
  for (const mark of segment.marks) {
    const value = markValue(mark)
    if (value === null) continue
    session.setMark(
      blockId,
      at + mark.start,
      at + mark.end,
      mark.mark,
      value,
      markExpand(capabilities, kind, mark.mark),
    )
  }
}

/** Replaces what `placed` quoted with its replacement, in the session; later paragraphs become new blocks. */
function writeEdit(
  session: PageSession,
  capabilities: PageCapabilities,
  placed: Placed,
): BlockPiece[] {
  const [head, ...rest] = placed.pieces
  if (!head) return []
  const [first, ...more] = segmentsOf(placed.edit.replacement, capabilities)
  // The tail pieces go first, so the head's offsets stay where they were found.
  for (const piece of [...rest].reverse()) {
    const view = blockView(session.doc, piece.blockId)
    if (piece.start === 0 && piece.end === view.text.length)
      takeOut(session, [piece.blockId])
    else session.deleteText(piece.blockId, piece.start, piece.end - piece.start)
  }
  replaceKeepingMarks(
    session,
    head.blockId,
    head.start,
    head.end,
    first?.text ?? '',
  )
  const written: BlockPiece[] = []
  if (first) {
    writeSegment(session, capabilities, head.blockId, head.start, first)
    if (first.text.length > 0)
      written.push({
        blockId: head.blockId,
        start: head.start,
        end: head.start + first.text.length,
      })
  }
  let after = head.blockId
  const parent = blockView(session.doc, head.blockId).parent
  more.forEach((segment) => {
    const id = newBlockId()
    session.createBlock(id, { kind: 'paragraph', text: segment.text }, parent, {
      at: 'after',
      block: after,
    })
    writeSegment(session, capabilities, id, 0, segment)
    if (segment.text.length > 0)
      written.push({ blockId: id, start: 0, end: segment.text.length })
    after = id
  })
  return written
}

/** Move display-only fragments through an accepted edit's exact block writes. */
function moveDisplay(
  pieces: readonly BlockPiece[],
  placed: Placed,
  written: readonly BlockPiece[],
) {
  const changed = new Map(placed.pieces.map((piece) => [piece.blockId, piece]))
  const head = placed.pieces[0]?.blockId
  const first = written.find((piece) => piece.blockId === head)
  let touched = false
  const next = pieces.flatMap((piece) => {
    const removed = changed.get(piece.blockId)
    if (!removed || piece.end <= removed.start) return [piece]
    const inserted =
      piece.blockId === head && first ? first.end - first.start : 0
    const shift = inserted - (removed.end - removed.start)
    if (piece.start >= removed.end)
      return [{ ...piece, start: piece.start + shift, end: piece.end + shift }]
    const before =
      piece.start < removed.start ? [{ ...piece, end: removed.start }] : []
    const after =
      piece.end > removed.end
        ? [{ ...piece, start: removed.end + shift, end: piece.end + shift }]
        : []
    const replacement = touched ? [] : written
    touched = true
    return [...before, ...replacement, ...after]
  })
  const merged: BlockPiece[] = []
  for (const piece of next) {
    const previous = merged.at(-1)
    if (previous?.blockId === piece.blockId && previous.end === piece.start)
      merged[merged.length - 1] = { ...previous, end: piece.end }
    else merged.push(piece)
  }
  return { pieces: merged, touched }
}

type DisplayChanges = Pick<PageAsk, 'displayTargets' | 'quotes'>

export interface AppliedEdits {
  readonly applied: string[]
  readonly missing: string[]
  readonly display?: ReadonlyMap<string, DisplayChanges>
}

/** Recheck every target after the owner flushes pending typing. One approved batch is one undo step. */
export function applyEdits(
  ask: PageAsk,
  asks: readonly PageAsk[],
  edits: readonly EditMark[],
  capabilities: PageCapabilities,
  write: (run: (session: PageSession) => void) => { refused?: string },
): AppliedEdits & { refused?: string } {
  const source = ask.pageSource
  const applied: string[] = []
  const missing: string[] = []
  if (!source) return { applied, missing: edits.map((edit) => edit.markId) }
  const display = new Map<string, DisplayChanges>()
  const outcome = write((session) => {
    const text = askTextOf(session.doc)
    const resolve = askRangeResolver(session, text, source)
    const placed: Placed[] = []
    for (const edit of edits) {
      const range = resolve?.(edit.quote)
      if (
        !range ||
        placed.some(
          (other) => range.from < other.range.to && other.range.from < range.to,
        )
      ) {
        missing.push(edit.markId)
        continue
      }
      const pieces = piecesOf(text, range)
      if (
        pieces.some(({ blockId }) => {
          const kind = capabilities.kinds.get(
            blockView(session.doc, blockId).kind,
          )
          return !kind?.editable || !kind.textBearing
        })
      ) {
        missing.push(edit.markId)
        continue
      }
      placed.push({ edit, range, pieces })
    }
    if (placed.length === 0) return
    const before = A.getHeads(session.doc)
    const annotations = new Map<
      string,
      {
        askId: string
        id: string
        original: BlockPiece[]
        pieces: BlockPiece[]
        touched: boolean
      }
    >()
    for (const item of resolveItems(session, text, asks)) {
      if (item.kind === 'edit') continue
      const key = askMarkKey(item.askId, item.id)
      const annotation = annotations.get(key) ?? {
        askId: item.askId,
        id: item.id,
        original: [],
        pieces: [],
        touched: false,
      }
      const pieces = piecesOf(text, item.range)
      annotation.original.push(...pieces)
      annotation.pieces.push(...pieces)
      annotations.set(key, annotation)
    }
    for (const one of placed.sort((a, b) => b.range.from - a.range.from)) {
      const written = writeEdit(session, capabilities, one)
      for (const annotation of annotations.values()) {
        const moved = moveDisplay(annotation.pieces, one, written)
        annotation.pieces = moved.pieces
        annotation.touched ||= moved.touched
      }
      applied.push(one.edit.markId)
    }
    const page = session.doc
    const heads = A.getHeads(page)
    const byId = new Map(asks.map((entry) => [entry.id, entry]))
    for (const annotation of annotations.values()) {
      if (!annotation.touched) continue
      const { askId, id, original, pieces } = annotation
      const entry = byId.get(askId)
      const changes = display.get(askId)
      const displayTargets: Record<string, PageAskDisplayTarget> = {
        ...(changes?.displayTargets ?? entry?.displayTargets),
      }
      const quotes = { ...(changes?.quotes ?? entry?.quotes) }
      displayTargets[id] = {
        heads,
        pieces,
        previous: [
          ...(displayTargets[id]?.previous ?? []),
          { heads: before, pieces: original },
        ],
      }
      quotes[id] = {
        exact: pieces
          .map((piece, index) => {
            const separator =
              index > 0 && pieces[index - 1]?.blockId !== piece.blockId
                ? '\n\n'
                : ''
            return (
              separator +
              blockView(page, piece.blockId).text.slice(piece.start, piece.end)
            )
          })
          .join(''),
      }
      display.set(askId, { displayTargets, quotes })
    }
  })
  if (outcome.refused !== undefined)
    return { applied: [], missing, refused: outcome.refused }
  return { applied, missing, ...(display.size > 0 && { display }) }
}
