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
  readonly marks: ReadonlyArray<
    readonly [string, string | true, number, number]
  >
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

type Pair = [oldIndex: number, newIndex: number]

/** The most cells of the common-subsequence table that are worth filling; a bigger gap is split on what is unique. */
const TABLE_CELLS = 250_000

/**
 * The pairs of equal blocks, in order, that the most blocks can stay as. What is equal at both ends is paired
 * first and costs nothing; what is left between is a longest common subsequence when it is small enough to
 * fill a table, and else is split at the blocks that occur once on each side (patience diff), so a long page with
 * a few edits costs time in step with the page, not with its square.
 */
export function anchors(
  old: readonly string[],
  next: readonly string[],
  cells = TABLE_CELLS,
  oldFrom = 0,
  oldTo = old.length,
  nextFrom = 0,
  nextTo = next.length,
): Pair[] {
  const head: Pair[] = []
  let [a, b, c, d] = [oldFrom, oldTo, nextFrom, nextTo]
  while (a < b && c < d && old[a] === next[c]) head.push([a++, c++])
  const tail: Pair[] = []
  while (b > a && d > c && old[b - 1] === next[d - 1]) tail.push([--b, --d])
  tail.reverse()
  const middle =
    (b - a) * (d - c) <= cells
      ? commonSubsequence(old, next, a, b, c, d)
      : byUniqueBlocks(old, next, cells, a, b, c, d)
  return [...head, ...middle, ...tail]
}

/** Longest common subsequence of `old[a..b)` and `next[c..d)`, filling the table of their lengths. */
function commonSubsequence(
  old: readonly string[],
  next: readonly string[],
  a: number,
  b: number,
  c: number,
  d: number,
): Pair[] {
  const rows = b - a
  const columns = d - c
  const length = Array.from({ length: rows + 1 }, () =>
    new Array<number>(columns + 1).fill(0),
  )
  for (let i = rows - 1; i >= 0; i--)
    for (let j = columns - 1; j >= 0; j--)
      (length[i] as number[])[j] =
        old[a + i] === next[c + j]
          ? ((length[i + 1] as number[])[j + 1] as number) + 1
          : Math.max(
              (length[i + 1] as number[])[j] as number,
              (length[i] as number[])[j + 1] as number,
            )
  const pairs: Pair[] = []
  let i = 0
  let j = 0
  while (i < rows && j < columns) {
    if (old[a + i] === next[c + j]) {
      pairs.push([a + i, c + j])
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
 * For a gap too big for a table: the blocks that occur exactly once on each side, in the longest order both
 * sides share, stay; what lies between two of them is paired again by `anchors`. A gap with none has no pairs
 * (all of it is written again).
 */
function byUniqueBlocks(
  old: readonly string[],
  next: readonly string[],
  cells: number,
  a: number,
  b: number,
  c: number,
  d: number,
): Pair[] {
  const seen = new Map<string, { old: number; next: number; count: number }>()
  for (let i = a; i < b; i++) {
    const row = seen.get(old[i] as string)
    if (row === undefined) seen.set(old[i] as string, { old: i, next: -1, count: 1 })
    else row.count += 1
  }
  const unique: Pair[] = []
  const nextCount = new Map<string, number>()
  for (let j = c; j < d; j++) nextCount.set(next[j] as string, (nextCount.get(next[j] as string) ?? 0) + 1)
  for (let j = c; j < d; j++) {
    const row = seen.get(next[j] as string)
    if (row?.count === 1 && nextCount.get(next[j] as string) === 1) unique.push([row.old, j])
  }
  unique.sort((x, y) => x[0] - y[0])
  const chain = longestIncreasing(unique)
  if (chain.length === 0) return []
  const pairs: Pair[] = []
  let [oldAt, newAt] = [a, c]
  for (const pair of chain) {
    for (const between of anchors(old, next, cells, oldAt, pair[0], newAt, pair[1])) pairs.push(between)
    pairs.push(pair)
    oldAt = pair[0] + 1
    newAt = pair[1] + 1
  }
  for (const rest of anchors(old, next, cells, oldAt, b, newAt, d)) pairs.push(rest)
  return pairs
}

/** The longest run of `pairs` (already in old order) whose new indexes also increase. */
function longestIncreasing(pairs: readonly Pair[]): Pair[] {
  const tails: number[] = []
  const before: number[] = new Array<number>(pairs.length).fill(-1)
  for (let i = 0; i < pairs.length; i++) {
    const value = (pairs[i] as Pair)[1]
    let low = 0
    let high = tails.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (((pairs[tails[mid] as number] as Pair)[1]) < value) low = mid + 1
      else high = mid
    }
    if (low > 0) before[i] = tails[low - 1] as number
    tails[low] = i
  }
  const chain: Pair[] = []
  for (let at = tails.at(-1) ?? -1; at >= 0; at = before[at] as number) chain.push(pairs[at] as Pair)
  return chain.reverse()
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
  session.setText(id, spec.text)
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
  const pairs = anchors(
    old.map((block) => key(block.shape)),
    next.map(key),
  )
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
