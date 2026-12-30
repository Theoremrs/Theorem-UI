// SOURCING: @theorem/automerge-editorjs (`blockView`, `checkedFlags`, `marksOf`, the session's block, text, mark
// and flag writes) and lib/pages/write-specs (`newBlockId`, `markExpand`).
//
// Which line of a block a task is made from, and how that line becomes a block of its own: a Task points at
// one line, `sourceRef(note, block)`, so a block holding several lines is split around the chosen one.
// `planTaskLine` only reads, so the task can be made before the page is touched; `isolateTaskLine` writes.
import { blockView, checkedFlags, marksOf } from '@theorem/automerge-editorjs'
import type {
  BlockView,
  MarkSpan,
  PageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import { markExpand, newBlockId } from '@/lib/pages/write-specs'

export interface TaskLinePlan {
  /** The block the caret is in. */
  readonly blockId: string
  /** The block that will hold the task's line: `blockId` itself when it has one line. */
  readonly itemId: string
  readonly lineIndex: number
  readonly lineCount: number
  /** The task's title: the line, trimmed. */
  readonly text: string
  readonly checked: boolean
}

interface LineRange {
  readonly start: number
  readonly end: number
  readonly line: string
}

function lineRangesOf(text: string): LineRange[] {
  let cursor = 0
  return text.split('\n').map((line) => {
    const start = cursor
    cursor += line.length + 1
    return { start, end: start + line.length, line }
  })
}

function lineIndexAtOffset(text: string, offset: number): number {
  const clamped = Math.max(0, Math.min(offset, text.length))
  return text.slice(0, clamped).split('\n').length - 1
}

/** The line a caret at `caretOffset` of `view` is on, and the id its block will have; nothing is written. */
export function planTaskLine(
  view: BlockView,
  caretOffset: number,
  mint: () => string = newBlockId,
): TaskLinePlan {
  const ranges = lineRangesOf(view.text)
  const lineIndex = Math.min(
    ranges.length - 1,
    lineIndexAtOffset(view.text, caretOffset),
  )
  const flags = view.kind === 'checklist' ? checkedFlags(view) : []
  return {
    blockId: view.id,
    itemId: ranges.length <= 1 ? view.id : mint(),
    lineIndex,
    lineCount: ranges.length,
    text: ranges[lineIndex]!.line.trim(),
    checked: flags[lineIndex] === true,
  }
}

/** The marks of `marks` that overlap `[from, to)`, as they sit when that slice starts at 0. */
function marksWithin(
  marks: readonly MarkSpan[],
  from: number,
  to: number,
): MarkSpan[] {
  return marks
    .filter((mark) => mark.end > from && mark.start < to)
    .map((mark) => ({
      ...mark,
      start: Math.max(mark.start, from) - from,
      end: Math.min(mark.end, to) - from,
    }))
}

/** A block `id` of `kind` holding `text` with `marks`, placed by `at`. */
function writeLineBlock(
  session: PageSession,
  capabilities: PageCapabilities,
  block: { id: string; kind: string; text: string; marks: readonly MarkSpan[]; attrs?: Record<string, unknown> },
  parent: string | null,
  at: { at: 'before' | 'after'; block: string },
): void {
  session.createBlock(
    block.id,
    {
      kind: block.kind,
      text: block.text,
      ...(block.attrs ? { attrs: block.attrs } : {}),
    },
    parent,
    at,
  )
  for (const mark of block.marks) {
    session.setMark(
      block.id,
      mark.start,
      mark.end,
      mark.name,
      mark.value,
      markExpand(capabilities, block.kind, mark.name),
    )
  }
}

/** The block's attributes without the per-line flags, which belong to the lines, not to a kind. */
function attrsWithoutFlags(view: BlockView): Record<string, unknown> | undefined {
  const rest = Object.entries(view.attrs).filter(([name]) => name !== 'checked')
  return rest.length > 0 ? Object.fromEntries(rest) : undefined
}

/**
 * Writes the plan into `session`: a one-line block becomes a checklist; a longer one is split so the chosen
 * line is a checklist block of its own (`plan.itemId`), the lines before it staying in the block and the
 * lines after it going to a new block of the block's own kind. All of it is the caller's one undo step.
 */
export function isolateTaskLine(
  session: PageSession,
  capabilities: PageCapabilities,
  plan: TaskLinePlan,
): void {
  const view = blockView(session.doc, plan.blockId)
  if (plan.lineCount <= 1) {
    if (view.kind !== 'checklist' && capabilities.kinds.has('checklist')) {
      session.changeKind(plan.blockId, 'checklist', capabilities)
      if (plan.checked) session.setChecked(plan.blockId, [true])
    }
    return
  }
  const ranges = lineRangesOf(view.text)
  const index = Math.min(plan.lineIndex, ranges.length - 1)
  const target = ranges[index]!
  const marks = marksOf(session.doc, plan.blockId)
  const flags = view.kind === 'checklist' ? checkedFlags(view) : []
  const item = {
    id: plan.itemId,
    kind: 'checklist',
    text: target.line,
    marks: marksWithin(marks, target.start, target.end),
  }

  if (index === 0) {
    writeLineBlock(session, capabilities, item, view.parent, { at: 'before', block: plan.blockId })
    if (plan.checked) session.setChecked(plan.itemId, [true])
    session.deleteText(plan.blockId, 0, target.end + 1)
    if (view.kind === 'checklist') session.setChecked(plan.blockId, flags.slice(1))
    return
  }

  const tail = ranges.slice(index + 1)
  const cutFrom = target.start - 1
  session.deleteText(plan.blockId, cutFrom, view.text.length - cutFrom)
  if (view.kind === 'checklist') session.setChecked(plan.blockId, flags.slice(0, index))
  writeLineBlock(session, capabilities, item, view.parent, { at: 'after', block: plan.blockId })
  if (plan.checked) session.setChecked(plan.itemId, [true])
  if (tail.length === 0) return
  const tailStart = tail[0]!.start
  const tailId = newBlockId()
  writeLineBlock(
    session,
    capabilities,
    {
      id: tailId,
      kind: view.kind,
      text: tail.map((range) => range.line).join('\n'),
      marks: marksWithin(marks, tailStart, view.text.length),
      attrs: attrsWithoutFlags(view),
    },
    view.parent,
    { at: 'after', block: plan.itemId },
  )
  const tailFlags = flags.slice(index + 1)
  if (view.kind === 'checklist' && tailFlags.includes(true)) {
    session.setChecked(tailId, tailFlags)
  }
}
