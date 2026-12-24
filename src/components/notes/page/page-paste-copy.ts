// SOURCING: @theorem/automerge-editorjs (`blockView`, `marksOf`, `outline`, `subtreeBlocks`), lib/pages/markdown-blocks
// (`BlockSpec`) and ./page-paste-plan (`Across`).
//
// What a copy or a cut inside the page keeps, so that the paste is the same blocks: their kinds, attributes (a
// checklist's ticks, a table's cells, an image's file), marks, and what is nested in them, never the markup the browser
// makes of them. The browser's clipboard cannot carry that (Editor.js's own copy is `<p>` and `<b>` and flattens a
// list, a table, a callout), so the page keeps it beside the clipboard and finds it again by the words the clipboard says.
import { blockView, marksOf, outline, subtreeBlocks } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import type { Across } from './page-paste-plan'

/** What was copied: part of one line (`inline`, joined to the words around the caret) or whole blocks. */
export interface CopiedBlocks {
  /** What the clipboard carried with it (the editor's own data when it has some, else its words): what a paste must say for this to be what was copied. */
  readonly key: string
  readonly inline: boolean
  readonly specs: readonly BlockSpec[]
}

/** The most that is kept; a copy of more than this pastes as the clipboard's own words. */
const MAX_KEPT = 1_000_000
const KEY = 'theorem.notes.copied-blocks'

/** Kinds whose per-line attributes (ticks) say nothing of a part of them. */
const LINE_ATTRS = new Set(['list', 'checklist'])

type Mutable = { -readonly [K in keyof BlockSpec]: BlockSpec[K] }

/** `[from, to)` of block `id` as a spec: its words, the marks over them (clipped and moved), no id. */
function slice(page: PageDocument, id: string, from: number, to: number): BlockSpec {
  const view = blockView(page, id)
  const whole = from <= 0 && to >= view.text.length
  const marks = marksOf(page, id).flatMap((mark) => {
    const start = Math.max(mark.start, from)
    const end = Math.min(mark.end, to)
    return end > start ? [{ start: start - from, end: end - from, mark: mark.name, value: mark.value }] : []
  })
  const attrs = whole || !LINE_ATTRS.has(view.kind) ? view.attrs : {}
  return {
    kind: view.kind,
    text: view.text.slice(from, to),
    ...(Object.keys(attrs).length > 0 ? { attrs: { ...attrs } } : {}),
    ...(marks.length > 0 ? { marks } : {}),
  }
}

/** The blocks `ids` (in reading order) as specs, with what is nested in them under them. */
function nested(page: PageDocument, ids: readonly string[], ends: ReadonlyMap<string, BlockSpec>): BlockSpec[] {
  const wanted = new Set(ids)
  const top: Mutable[] = []
  const stack: Array<{ depth: number; spec: Mutable }> = []
  for (const [id, depth] of outline(page).ordered) {
    if (!wanted.has(id) || blockView(page, id).trashed) continue
    const view = blockView(page, id)
    const spec: Mutable = { ...(ends.get(id) ?? slice(page, id, 0, view.text.length)) }
    while (stack.length > 0 && stack.at(-1)!.depth >= depth) stack.pop()
    const parent = stack.at(-1)?.spec
    if (parent) parent.children = [...(parent.children ?? []), spec]
    else top.push(spec)
    stack.push({ depth, spec })
  }
  return top
}

/**
 * The blocks a selection holds, or null when it holds none: a span inside one block (`inline`), a native range from
 * one block to another (the rest of the first, the blocks between, the start of the last), or the blocks the editor marked
 * (and everything between the first and last of them, and what is nested in the last).
 */
export function copiedFrom(
  page: PageDocument,
  across: Across | null,
  span: { blockId: string; start: number; end: number } | null,
): { inline: boolean; specs: BlockSpec[] } | null {
  if (across === null) {
    if (span === null || page.blocks[span.blockId] === undefined) return null
    return { inline: true, specs: [slice(page, span.blockId, span.start, span.end)] }
  }
  const order = outline(page).ordered.map(([id]) => id).filter((id) => !blockView(page, id).trashed)
  if (across.kind === 'blocks') {
    const at = order.map((id, index) => (across.ids.includes(id) ? index : -1)).filter((index) => index >= 0)
    if (at.length === 0) return null
    const tail = subtreeBlocks(page, order[at.at(-1)!]!).length - 1
    return { inline: false, specs: nested(page, order.slice(at[0], at.at(-1)! + 1 + tail), new Map()) }
  }
  let { from, to } = across
  if (order.indexOf(from.blockId) > order.indexOf(to.blockId)) [from, to] = [to, from]
  const first = order.indexOf(from.blockId)
  const last = order.indexOf(to.blockId)
  if (first < 0 || last < 0) return null
  const ends = new Map<string, BlockSpec>([
    [from.blockId, slice(page, from.blockId, from.offset, blockView(page, from.blockId).text.length)],
    [to.blockId, slice(page, to.blockId, 0, to.offset)],
  ])
  return { inline: false, specs: nested(page, order.slice(first, last + 1), ends) }
}

const same = (a: string, b: string) => a.replace(/\r\n/g, '\n').trimEnd() === b.replace(/\r\n/g, '\n').trimEnd()

/** Keeps what was copied for the paste that says `key` (in the browser's storage, so another note or tab finds it). */
export function rememberCopy(key: string, copied: { inline: boolean; specs: readonly BlockSpec[] }): void {
  try {
    const text = JSON.stringify({ key, inline: copied.inline, specs: copied.specs })
    if (key.trim() === '' || text.length > MAX_KEPT) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, text)
  } catch {
    // Storage that is full or refused: the paste is the clipboard's words.
  }
}

/** What was copied when the clipboard says `key` now; null when something else has been copied since. */
export function recallCopy(key: string): CopiedBlocks | null {
  try {
    const text = localStorage.getItem(KEY)
    if (text === null) return null
    const kept = JSON.parse(text) as Partial<CopiedBlocks>
    if (typeof kept.key !== 'string' || !Array.isArray(kept.specs) || !same(kept.key, key)) return null
    return { key: kept.key, inline: kept.inline === true, specs: kept.specs }
  } catch {
    return null
  }
}
