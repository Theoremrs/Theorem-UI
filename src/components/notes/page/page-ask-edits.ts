// SOURCING: @theorem/automerge-editorjs (the session's text, mark and block writes), ./page-find
// (`replaceKeepingMarks`), lib/pages/note-markdown (`importNoteBlocks`) and ./page-ask-marks (where a quote is).
//
// Applying the edits an agent proposed to a page. All the edits of one apply are one undo step. Each is
// found again in the text as it is now, so an edit whose text the person has since changed is named
// missing, not applied to the wrong place.
import { blockView } from '@theorem/automerge-editorjs'
import type { PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { markExpand, markValue, newBlockId } from '@/lib/pages/write-specs'
import type { MarkSpan } from '@/lib/pages/markdown-blocks'
import { anchorQuote, piecesOf } from './page-ask-marks'
import type { AskText, BlockPiece, EditMark, TextRange } from './page-ask-marks'
import { replaceKeepingMarks } from './page-find'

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
): void {
  const [head, ...rest] = placed.pieces
  if (!head) return
  const [first, ...more] = segmentsOf(placed.edit.replacement, capabilities)
  // The tail pieces go first, so the head's offsets stay where they were found.
  for (const piece of [...rest].reverse()) {
    const view = blockView(session.doc, piece.blockId)
    if (piece.start === 0 && piece.end === view.text.length)
      session.trashBlock(piece.blockId)
    else session.deleteText(piece.blockId, piece.start, piece.end - piece.start)
  }
  replaceKeepingMarks(
    session,
    head.blockId,
    head.start,
    head.end,
    first?.text ?? '',
  )
  if (first)
    writeSegment(session, capabilities, head.blockId, head.start, first)
  let after = head.blockId
  const parent = blockView(session.doc, head.blockId).parent
  more.forEach((segment) => {
    const id = newBlockId()
    session.createBlock(id, { kind: 'paragraph', text: segment.text }, parent, {
      at: 'after',
      block: after,
    })
    writeSegment(session, capabilities, id, 0, segment)
    after = id
  })
}

export interface AppliedEdits {
  readonly applied: string[]
  readonly missing: string[]
}

/** Which of `edits` are still in the page's text, with where, and which are not (or overlap one already placed). */
export function placeEdits(
  text: AskText,
  edits: readonly EditMark[],
  near?: number,
): { placed: Placed[]; missing: string[] } {
  const placed: Placed[] = []
  const missing: string[] = []
  for (const edit of edits) {
    const range = anchorQuote(text.fullText, edit.quote, near)
    const clash =
      range &&
      placed.some(
        (other) => range.from < other.range.to && other.range.from < range.to,
      )
    if (range && !clash)
      placed.push({ edit, range, pieces: piecesOf(text, range) })
    else missing.push(edit.markId)
  }
  return { placed, missing }
}

/**
 * Applies `edits` to the page as one undo step, from the end of the page back so each one's place holds.
 * `write` runs the session writes (the owner's edit gate); it answers with its refusal, if any.
 */
export function applyEdits(
  text: AskText,
  edits: readonly EditMark[],
  capabilities: PageCapabilities,
  write: (run: (session: PageSession) => void) => { refused?: string },
  near?: number,
): AppliedEdits & { refused?: string } {
  const { placed, missing } = placeEdits(text, edits, near)
  if (placed.length === 0) return { applied: [], missing }
  const ordered = [...placed].sort((a, b) => b.range.from - a.range.from)
  const outcome = write((session) => {
    for (const one of ordered) writeEdit(session, capabilities, one)
  })
  if (outcome.refused !== undefined) {
    return { applied: [], missing, refused: outcome.refused }
  }
  return { applied: placed.map((one) => one.edit.markId), missing }
}
