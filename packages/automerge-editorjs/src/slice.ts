// SOURCING: none; derived purely from `PageDocument` (page.ts), so every replica and every remount of a
// slice sees the same blocks.
//
// A sliced view narrows an editor to part of a page: one heading's section, one block and what is nested
// in it, or a page-derived list (a presentation slide). This is what a slice contains, and the one rule for
// where a new block goes in it: typed, from the insert menu, pasted, dropped or moved all take it, so no
// way in writes a block the slice would then not show.
import { blockView, headingLevel, outline } from './page.ts'
import type { PageDocument, PageRoot, Placement } from './page.ts'

/**
 * A durable, CRDT-derived slice of a page:
 * - `section`: rooted at `headingBlockId` and spanning every following block until a heading at equal or
 *   higher level (survives renaming `headingBlockId` across remounts/reloads even with duplicate headings,
 *   and naturally includes split/inserted blocks inside the section from `PageDocument`).
 * - `block`: rooted at `blockId` (and its nested descendants in `PageDocument`, such as a toggle's body).
 *   For a single non-toggle block, pressing `Enter` writes a newline inside `blockId` so text never splits
 *   into an unreferenced sibling block that would vanish on reload or on another replica.
 * - `blocks`: a dynamic block list derived purely from `PageDocument` (such as a presentation slide).
 */
export type PageSliceSpec =
  | {
      readonly kind: 'section'
      readonly headingBlockId: string
    }
  | {
      readonly kind: 'block'
      readonly blockId: string
    }
  | {
      readonly kind: 'blocks'
      readonly resolve: (doc: PageDocument) => readonly string[]
      readonly anchorBlockId?: string
    }

/** `blockId` and every untrashed descendant nested under it in reading order, or `[]` when missing/trashed. */
export function subtreeBlocks(doc: PageRoot, blockId: string): string[] {
  if (doc.blocks[blockId] === undefined || blockView(doc, blockId).trashed) return []
  const ordered = outline(doc).ordered
  const start = ordered.findIndex(([id]) => id === blockId)
  if (start < 0) return []
  const rootDepth = ordered[start]![1]
  const out = [blockId]
  for (let i = start + 1; i < ordered.length; i += 1) {
    const [id, depth] = ordered[i]!
    if (depth <= rootDepth) break
    out.push(id)
  }
  return out
}

/**
 * `headingBlockId` and every untrashed block in its section (until a sibling/outer heading with
 * `level <= rootLevel`), derived purely from `doc`. Returns `[]` when `headingBlockId` is missing or trashed.
 */
export function sectionBlocks(doc: PageRoot, headingBlockId: string): string[] {
  if (doc.blocks[headingBlockId] === undefined || blockView(doc, headingBlockId).trashed) return []
  const ordered = outline(doc).ordered
  const start = ordered.findIndex(([id]) => id === headingBlockId)
  if (start < 0) return []
  const rootDepth = ordered[start]![1]
  const rootView = blockView(doc, headingBlockId)
  if (rootView.kind !== 'heading') return subtreeBlocks(doc, headingBlockId)
  const rootLevel = headingLevel(rootView.attrs)
  const out = [headingBlockId]
  for (let i = start + 1; i < ordered.length; i += 1) {
    const [id, depth] = ordered[i]!
    if (depth < rootDepth) break
    if (depth === rootDepth) {
      const view = blockView(doc, id)
      if (view.kind === 'heading' && headingLevel(view.attrs) <= rootLevel) break
    }
    out.push(id)
  }
  return out
}

/** The block a slice is rooted at, or null for a slice that has none. */
export function sliceRoot(slice: PageSliceSpec | undefined): string | null {
  if (slice === undefined) return null
  if (slice.kind === 'section') return slice.headingBlockId
  return slice.kind === 'block' ? slice.blockId : (slice.anchorBlockId ?? null)
}

/** Where a new block goes, as asked: its parent, its place among that parent's children, its attributes. */
export interface NewPlace {
  readonly parent: string | null
  readonly placement: Placement
  readonly attrs?: Record<string, unknown> | undefined
}

/**
 * The place a new block of `kind` really takes in `slice`:
 * - in a block slice it is the root's child (the root's own siblings are not in the slice);
 * - in a section slice it is somewhere after the root heading and before the section ends, and a heading is
 *   made smaller than the root's (an equal or larger one would end the section and take the rest with it).
 * A place already inside the slice is kept. A page-derived slice, or one whose root is gone, changes nothing.
 */
export function scopePlace(
  doc: PageRoot,
  slice: PageSliceSpec | undefined,
  kind: string,
  ask: NewPlace,
): NewPlace {
  if (slice === undefined || slice.kind === 'blocks') return ask
  const root = slice.kind === 'section' ? slice.headingBlockId : slice.blockId
  if (doc.blocks[root] === undefined || blockView(doc, root).trashed) return ask
  const place = isInside(doc, slice, root, ask) ? keptPlace(doc, ask) : firstPlace(doc, slice, root, ask)
  const attrs = scopeAttrs(doc, slice, kind, ask.attrs)
  return attrs === ask.attrs ? place : { ...place, attrs }
}

/** Whether `ask` is a place in the slice: beside a block of it (the root's own siblings are not), or under one. */
function isInside(doc: PageRoot, slice: PageSliceSpec, root: string, ask: NewPlace): boolean {
  const rooted = slice.kind === 'section' ? sectionBlocks(doc, root) : subtreeBlocks(doc, root)
  const inSlice = new Set(rooted)
  if (!('block' in ask.placement)) return ask.parent !== null && inSlice.has(ask.parent)
  const anchor = ask.placement.block
  const beforeRoot = anchor === root && ask.placement.at === 'before'
  return inSlice.has(anchor) && !(slice.kind === 'block' ? anchor === root : beforeRoot)
}

/** A place inside the slice is kept, its parent being its anchor's own. */
function keptPlace(doc: PageRoot, ask: NewPlace): NewPlace {
  return 'block' in ask.placement ? { ...ask, parent: blockView(doc, ask.placement.block).parent } : ask
}

/** Where a block goes when it was asked for outside the slice: first in a block, right after a section's heading. */
function firstPlace(doc: PageRoot, slice: PageSliceSpec, root: string, ask: NewPlace): NewPlace {
  return slice.kind === 'block'
    ? { parent: root, placement: { at: 'first' }, attrs: ask.attrs }
    : { parent: blockView(doc, root).parent, placement: { at: 'after', block: root }, attrs: ask.attrs }
}

/**
 * A heading made inside a section slice is made smaller than the section's root: an equal or larger one
 * would end the section and take the rest of it out of the view. Any other attributes are as asked.
 */
export function scopeAttrs(
  doc: PageRoot,
  slice: PageSliceSpec | undefined,
  kind: string,
  attrs: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (slice?.kind !== 'section' || kind !== 'heading') return attrs
  const root = slice.headingBlockId
  if (doc.blocks[root] === undefined || blockView(doc, root).trashed) return attrs
  const below = headingLevel(blockView(doc, root).attrs) + 1
  return { ...attrs, level: Math.min(6, Math.max(headingLevel(attrs ?? {}), below)) }
}

/**
 * The name a view of `slice` writes its undo steps under (`PageSession.as`); null for the whole page, which
 * undoes any step. Two views of the same slice share it, so a card closed and opened again still undoes
 * what it wrote.
 */
export function sliceWriter(slice: PageSliceSpec | undefined): string | null {
  if (slice === undefined) return null
  return `${slice.kind}:${sliceRoot(slice) ?? ''}`
}

/** Why a view may not undo or redo a step the `writers` wrote, or null when it may. */
export function stepRefusal(slice: PageSliceSpec | undefined, writers: ReadonlySet<string | null> | null): string | null {
  const own = sliceWriter(slice)
  if (own === null || writers === null || [...writers].every((writer) => writer === own)) return null
  return 'That change was made outside this view, so it is not undone here. Undo it where it was made.'
}
