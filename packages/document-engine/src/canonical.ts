// SOURCING: theorem-doc-session's `blocks_in_order` (lib.rs:460-494),
// `is_content_block` (lib.rs:483-492) and `is_trash` (lib.rs:301-303), over the
// canonical layout this package's schema addresses (`./schema.ts`).
//
// Reads a canonical document as the blocks it holds -- identity, attributes, text
// and mark runs, in document order. This is the shape the DE2 upgrade compares
// across versions (TR-L02) and across runtimes (TR-L03): two revisions that read as
// the same outline are the same document, whatever bytes they are stored in.
import type { LoroDoc, LoroText, TreeID } from 'loro-crdt/base64'
import { ATTRS_PREFIX, BLOCKS_TREE, TEXT_PREFIX, TRASH_ATTR } from './schema.ts'

/** One run of text with the marks over it, as Loro's delta reports them. */
export type MarkRun = {
  insert: string
  attributes?: Record<string, unknown>
}

/**
 * Whether two runs carry the same marks. Loro splits a delta wherever its edit
 * history left a boundary, and which boundaries survive differs between versions
 * (1.18.0 started merging runs left equal by an unmark); a mark run is the text
 * one set of marks covers, not the pieces an oplog recorded.
 */
function sameMarks(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]))
  )
}

/** A block's text as the runs of marks over it, adjacent equal runs joined. */
function markRuns(text: LoroText): MarkRun[] {
  const runs: MarkRun[] = []
  for (const run of text.toDelta()) {
    const insert =
      typeof run.insert === 'string' ? run.insert : String(run.insert)
    if (!insert) continue
    const attributes = run.attributes
    const previous = runs[runs.length - 1]
    if (previous && sameMarks(previous.attributes, attributes))
      previous.insert += insert
    else if (attributes === undefined) runs.push({ insert })
    else runs.push({ insert, attributes })
  }
  return runs
}

/** One block, as the canonical layout reads it. */
export type BlockOutline = {
  /** The durable block identity: its `TreeID`, which is a `SessionBlockId` too. */
  id: string
  attrs: Record<string, unknown>
  text: string
  delta: MarkRun[]
}

/**
 * Every content block of a canonical document, in document order: the walk
 * theorem-doc-session's `blocks_in_order` makes -- every root and its children,
 * skipping a parked block's root with everything under it, and counting a block
 * when it has text or one of the attrs a kind is kept in.
 */
export function canonicalOutline(doc: LoroDoc): BlockOutline[] {
  const tree = doc.getTree(BLOCKS_TREE)
  const blocks: BlockOutline[] = []
  const walk = (id: TreeID) => {
    const attrs = doc.getMap(`${ATTRS_PREFIX}${id}`).toJSON() as Record<
      string,
      unknown
    >
    // A parked block is out of the document, and so is everything under it.
    if (TRASH_ATTR in attrs) return
    const text = doc.getText(`${TEXT_PREFIX}${id}`)
    const content = text.toString()
    if (
      content.length > 0 ||
      'kind' in attrs ||
      'type' in attrs ||
      'language' in attrs
    )
      blocks.push({ id, attrs, text: content, delta: markRuns(text) })
    for (const child of tree.getNodeByID(id)?.children() ?? []) walk(child.id)
  }
  for (const root of tree.roots()) walk(root.id)
  return blocks
}
