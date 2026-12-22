// SOURCING: @theorem/automerge-editorjs (`PageSession`'s `changeKind`, `setAttrs`, `insertText`,
// `deleteText`, `setMark` and `trashBlock`; `outline`, `blockView` and `marksOf` to read the page) and
// lib/pages/write-specs (`writeSpecs`, `markValue`, `markExpand`: the one place specs become blocks).
//
// Make a page read as a list of blocks while keeping the blocks that already say it. A block whose kind,
// attributes, text and marks are the same stays, id and all, so the references, tasks, comments and card
// slices that point at it keep pointing; one block changed between two that stayed is rewritten where it
// stands; the rest are trashed or created. Writing what the page already says writes nothing.
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageRoot,
  PageSession,
} from '@theorem/automerge-editorjs'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import {
  markExpand,
  markValue,
  sessionWriter,
  writeSpecs,
} from '@/lib/pages/write-specs'

/** What makes a block the same block: its kind, attributes, text, marks and what is under it. */
interface Shape {
  readonly kind: string
  readonly attrs: Record<string, unknown>
  readonly text: string
  readonly marks: ReadonlyArray<readonly [string, string | true, number, number]>
  readonly children: readonly Shape[]
}

const key = (shape: Shape): string => JSON.stringify(shape)

/** Marks as the page stores them: ordered, with touching runs of one value joined. */
function normalised(
  marks: ReadonlyArray<{
    name: string
    value: string | true
    start: number
    end: number
  }>,
): Shape['marks'] {
  const sorted = [...marks]
    .filter((mark) => mark.end > mark.start)
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        a.start - b.start ||
        a.end - b.end ||
        String(a.value).localeCompare(String(b.value)),
    )
  const joined: Array<{
    name: string
    value: string | true
    start: number
    end: number
  }> = []
  for (const mark of sorted) {
    const last = joined.at(-1)
    if (
      last !== undefined &&
      last.name === mark.name &&
      last.value === mark.value &&
      mark.start <= last.end
    )
      last.end = Math.max(last.end, mark.end)
    else joined.push({ ...mark })
  }
  return joined.map((mark) => [mark.name, mark.value, mark.start, mark.end])
}

function specShape(spec: BlockSpec): Shape {
  const marks: Array<{
    name: string
    value: string | true
    start: number
    end: number
  }> = []
  for (const mark of spec.marks ?? []) {
    const value = markValue(mark)
    if (value !== null)
      marks.push({
        name: mark.mark,
        value,
        start: mark.start,
        end: mark.end,
      })
  }
  return {
    kind: spec.kind,
    attrs: { ...spec.attrs },
    text: spec.text,
    marks: normalised(marks),
    children: (spec.children ?? []).map(specShape),
  }
}

interface Live {
  readonly id: string
  readonly shape: Shape
}

/** The live top-level blocks of the page, each with what it holds and what is under it. */
function liveBlocks(doc: PageRoot): Live[] {
  const rows = outline(doc).ordered
  const build = (index: number, depth: number): [Shape[], number] => {
    const shapes: Shape[] = []
    let at = index
    while (at < rows.length && (rows[at] as [string, number])[1] === depth) {
      const id = (rows[at] as [string, number])[0]
      const [children, next] = build(at + 1, depth + 1)
      shapes.push(shapeOf(doc, id, children))
      at = next
    }
    return [shapes, at]
  }
  const result: Live[] = []
  let at = 0
  while (at < rows.length) {
    const id = (rows[at] as [string, number])[0]
    const [children, next] = build(at + 1, 1)
    result.push({ id, shape: shapeOf(doc, id, children) })
    at = next
  }
  return result
}

function shapeOf(doc: PageRoot, id: string, children: Shape[]): Shape {
  const view = blockView(doc, id)
  return {
    kind: view.kind,
    attrs: view.attrs,
    text: view.text,
    marks: normalised(marksOf(doc, id)),
    children,
  }
}

/** The pairs of equal blocks, in order, that the most blocks can stay as (longest common subsequence). */
function anchors(
  old: readonly string[],
  next: readonly string[],
): Array<[number, number]> {
  const rows = old.length
  const columns = next.length
  const length = Array.from({ length: rows + 1 }, () =>
    new Array<number>(columns + 1).fill(0),
  )
  for (let i = rows - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      (length[i] as number[])[j] =
        old[i] === next[j]
          ? ((length[i + 1] as number[])[j + 1] as number) + 1
          : Math.max(
              (length[i + 1] as number[])[j] as number,
              (length[i] as number[])[j + 1] as number,
            )
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < rows && j < columns) {
    if (old[i] === next[j]) {
      pairs.push([i, j])
      i++
      j++
    } else if (
      ((length[i + 1] as number[])[j] as number) >=
      ((length[i] as number[])[j + 1] as number)
    )
      i++
    else j++
  }
  return pairs
}

/**
 * Rewrite one leaf block into `spec` where it stands; false, with nothing written, when this build's
 * registry does not allow the block to become that kind or take those attributes.
 */
function rewriteInPlace(
  session: PageSession,
  capabilities: PageCapabilities,
  id: string,
  from: Shape,
  spec: BlockSpec,
): boolean {
  if (from.children.length > 0 || (spec.children?.length ?? 0) > 0) return false
  const to = specShape(spec)
  try {
    // The conversion and the attributes are checked before any is written.
    const removed = Object.fromEntries(
      Object.keys(from.attrs)
        .filter((name) => !(name in to.attrs))
        .map((name) => [name, null]),
    )
    session.changeKind(id, spec.kind, capabilities, { ...removed, ...to.attrs })
  } catch {
    return false
  }
  if (from.text !== spec.text) {
    let head = 0
    const most = Math.min(from.text.length, spec.text.length)
    while (head < most && from.text[head] === spec.text[head]) head++
    let tail = 0
    while (
      tail < most - head &&
      from.text[from.text.length - 1 - tail] ===
        spec.text[spec.text.length - 1 - tail]
    )
      tail++
    session.deleteText(id, head, from.text.length - head - tail)
    session.insertText(id, head, spec.text.slice(head, spec.text.length - tail))
  }
  const now = normalised(marksOf(session.doc, id))
  if (JSON.stringify(now) !== JSON.stringify(to.marks)) {
    for (const [name] of now)
      session.setMark(id, 0, spec.text.length, name, null, 'none')
    for (const mark of spec.marks ?? []) {
      const value = markValue(mark)
      if (value !== null)
        session.setMark(
          id,
          mark.start,
          mark.end,
          mark.mark,
          value,
          markExpand(capabilities, spec.kind, mark.mark),
        )
    }
  }
  return true
}

/**
 * Make the page's top-level blocks read as `specs`. Returns the ids of the blocks that stayed or were
 * rewritten where they stand, so a caller can say what was kept.
 */
export function replaceBlocks(
  session: PageSession,
  capabilities: PageCapabilities,
  specs: readonly BlockSpec[],
): string[] {
  const old = liveBlocks(session.doc)
  const next = specs.map(specShape)
  const pairs = anchors(old.map((block) => key(block.shape)), next.map(key))
  const kept: string[] = []
  let previous: string | null = null
  let o = 0
  let n = 0
  const settle = (oldEnd: number, newEnd: number): void => {
    const gone = old.slice(o, oldEnd)
    const fresh = specs.slice(n, newEnd)
    const only = gone[0]
    const one = fresh[0]
    if (
      gone.length === 1 &&
      fresh.length === 1 &&
      only !== undefined &&
      one !== undefined &&
      rewriteInPlace(session, capabilities, only.id, only.shape, one)
    ) {
      kept.push(only.id)
      previous = only.id
    } else {
      for (const block of gone) session.trashBlock(block.id)
      if (fresh.length > 0) {
        const written = writeSpecs(
          sessionWriter(session),
          fresh,
          capabilities,
          { parent: null, after: previous },
        )
        previous = written.top.at(-1) ?? previous
      }
    }
    o = oldEnd
    n = newEnd
  }
  for (const [i, j] of pairs) {
    settle(i, j)
    const stayed = (old[i] as Live).id
    kept.push(stayed)
    previous = stayed
    o = i + 1
    n = j + 1
  }
  settle(old.length, specs.length)
  return kept
}
