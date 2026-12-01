// SOURCING: loro-crdt's read side (a `blocks` LoroTree, one `attrs:{TreeID}`
// LoroMap and one `text:{TreeID}` LoroText per block) through the app's own
// canonical reader, lib/documents/canonical-outline.
//
// The JavaScript half of the DE2 cross-runtime record (TR-L03): what a document
// means, in a shape another runtime can produce and compare — block identity and
// order, attributes, text, mark runs over Unicode scalars, every tree node with
// its parent and parking marker, and the state frontiers. Serialized bytes are
// deliberately absent: an encoder may re-encode the same document, so byte
// equality is not a conformance property, and Loro 1.18 already changed how a
// delta segments the same marks.
//
// The Rust side (`tests/support/xruntime.rs` in theorem-doc-session) writes the
// same schema, and the two are compared against each other in both directions.
import type { LoroDoc, TreeID } from 'loro-crdt/base64'
import { canonicalOutline } from '../../src/lib/documents/canonical-outline'
import type { BlockOutline } from '../../src/lib/documents/canonical-outline'

/** The schema every runtime's normalized record declares. */
export const STATE_SCHEMA = 'theorem-document-engine/xruntime-state/v1'

/** One mark run, in Unicode scalar offsets, `value: null` for a flag mark. */
export type NormalizedMark = {
  start: number
  end: number
  tool: string
  value: string | null
}

/** One content block of the canonical schema. */
export type NormalizedBlock = {
  id: string
  attrs: Record<string, unknown>
  text: string
  marks: NormalizedMark[]
}

/** One live tree node, with the parent it hangs under and whether it is parked. */
export type NormalizedNode = {
  id: string
  parent: string | null
  trash: boolean
}

/** A whole document state, as two runtimes must agree on it. */
export type NormalizedState = {
  schema: string
  /** Every live tree node in document order, parked subtrees included. */
  tree: NormalizedNode[]
  /** Every content block in document order, parked subtrees excluded. */
  blocks: NormalizedBlock[]
  /** The selected state's causal position, peer id to end counter. */
  frontiers: Record<string, number>
}

/** The attr a parked block's root carries (`theorem.trash` in theorem-doc-session). */
const TRASH_ATTR = 'theorem.trash'

/**
 * A UTF-16 index as a Unicode scalar index.
 *
 * Loro's JavaScript text containers index by UTF-16 code unit while its Rust
 * containers index by scalar, and a delta's `insert.length` is a UTF-16 length.
 * The record is written in scalars because that is the only unit both runtimes
 * can derive from the same document without agreeing on an encoding.
 */
export function scalarIndex(text: string, utf16Index: number): number {
  return Array.from(text.slice(0, utf16Index)).length
}

/** A mark's value as both runtimes record it: null, or the payload string. */
function markValue(value: unknown): string | null {
  if (value === true) return null
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

/**
 * The runs a delta reports, as spans in Unicode scalars.
 *
 * `canonicalOutline` has already joined adjacent runs carrying the same marks,
 * so a span that Loro's oplog split and the reader rejoined arrives here once.
 */
function marksInScalars(block: BlockOutline): NormalizedMark[] {
  type Open = { tool: string; value: string | null; start: number }
  const open = new Map<string, Open>()
  const closed: NormalizedMark[] = []
  let cursor = 0
  for (const run of block.delta) {
    const from = scalarIndex(block.text, cursor)
    cursor += run.insert.length
    const present = new Map<string, Open>()
    for (const [tool, value] of Object.entries(run.attributes ?? {})) {
      const identity = `${tool}\u0000${JSON.stringify(value)}`
      present.set(identity, { tool, value: markValue(value), start: from })
    }
    for (const [identity, running] of open) {
      if (!present.has(identity)) {
        closed.push({ ...running, end: from })
        open.delete(identity)
      }
    }
    for (const [identity, starting] of present) {
      if (!open.has(identity)) open.set(identity, starting)
    }
  }
  for (const running of open.values()) {
    closed.push({ ...running, end: scalarIndex(block.text, cursor) })
  }
  closed.sort((left, right) =>
    left.start === right.start
      ? left.end === right.end
        ? left.tool.localeCompare(right.tool)
        : left.end - right.end
      : left.start - right.start,
  )
  return closed
}

/** Read a document as the cross-runtime record. */
export function normalizedState(doc: LoroDoc): NormalizedState {
  const tree = doc.getTree('blocks')
  const nodes: NormalizedNode[] = []
  const walk = (id: TreeID, parent: string | null) => {
    const attrs = doc.getMap(`attrs:${id}`).toJSON() as Record<string, unknown>
    nodes.push({ id, parent, trash: TRASH_ATTR in attrs })
    for (const child of tree.getNodeByID(id)?.children() ?? [])
      walk(child.id, id)
  }
  for (const root of tree.roots()) walk(root.id, null)

  return {
    schema: STATE_SCHEMA,
    tree: nodes,
    blocks: canonicalOutline(doc).map((block) => ({
      id: block.id,
      attrs: block.attrs,
      text: block.text,
      marks: marksInScalars(block),
    })),
    frontiers: Object.fromEntries(
      doc.frontiers().map((frontier) => [`${frontier.peer}`, frontier.counter]),
    ),
  }
}
