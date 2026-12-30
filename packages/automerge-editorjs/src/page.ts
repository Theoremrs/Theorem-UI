// SOURCING: the Rust page document `Theorem:rustyredcore_THG/crates/theorem-doc-session/src/page/mod.rs`
// (`theorem.page` format 1) and its admission (`page/admission.rs`), restated over the pinned JS build
// `@automerge/automerge` 3.5.0-nteract.1 (`change`, `splice`, `mark`/`unmark`/`marks`, `ImmutableString`,
// `Int`). The Rust document is the authority: this file writes only what `PageDoc::admit` accepts, and
// `scripts/wire-check.ts` proves it against the real admission (AT-NC-10).
//
// The schema, as Automerge holds it:
//
//   root: { format: "theorem.page", schemaVersion: Int(1), blocks: Map, legacyAliases: Map }
//   blocks[<logical id>]: { kind, parentId (null | id), orderKey (hex), trashedAt (null | string),
//                           richText: Text, attrs: Map, unknownPayload?, legacyTreeId? }
//
// Scalars are written as `ImmutableString`: a plain JS string in Automerge 3 is collaborative Text, and the
// Rust admission refuses a register that is not a scalar. Text offsets here are UTF-16 code units (the JS
// runtime's own), not the UTF-8 bytes the Rust API takes; both address the same characters.

import * as A from '@automerge/automerge'
import { orderKeyBetween } from './fractional.ts'

export const PAGE_FORMAT = 'theorem.page'
export const PAGE_SCHEMA_VERSION = 1

/** One block record, as Automerge reads it back. Scalars may arrive as `ImmutableString`. */
export interface PageBlockRecord {
  kind: unknown
  parentId: unknown
  orderKey: unknown
  trashedAt: unknown
  richText: string
  attrs: Record<string, unknown>
  unknownPayload?: unknown
  legacyTreeId?: unknown
}

export interface PageRoot {
  format: unknown
  schemaVersion: unknown
  blocks: Record<string, PageBlockRecord>
  legacyAliases: Record<string, unknown>
}

export type PageDocument = A.Doc<PageRoot>

/** The level a heading without one is drawn at, and sectioned at: every part of the page reads it here. */
export const DEFAULT_HEADING_LEVEL = 2

/** A heading's level from its attributes: 1 to 6, the default when it holds none. */
export function headingLevel(attrs: Record<string, unknown>): number {
  const level = Math.trunc(Number(attrs.level))
  return level >= 1 ? Math.min(6, level) : DEFAULT_HEADING_LEVEL
}

export type Placement =
  | { at: 'first' }
  | { at: 'last' }
  | { at: 'before'; block: string }
  | { at: 'after'; block: string }

export interface BlockView {
  id: string
  kind: string
  parent: string | null
  orderKey: string
  trashed: boolean
  text: string
  attrs: Record<string, unknown>
  unknownPayload: string | null
  legacyTreeId: string | null
}

export interface PageOutline {
  /** Depth-first, siblings by `(orderKey, id)`, trashed subtrees skipped. */
  ordered: Array<[string, number]>
  /** Blocks whose parent chain never reaches the root (concurrent cyclic moves). Kept, not dropped. */
  unreachable: string[]
}

export type MarkExpand = 'before' | 'after' | 'both' | 'none'

/** A mark as the page holds it, in UTF-16 offsets of the block's text. */
export interface MarkSpan {
  name: string
  value: string | true
  start: number
  end: number
}

/** A scalar string register, whichever way Automerge hands it back. */
export function scalar(value: unknown): string | null {
  if (value instanceof A.ImmutableString) return value.val
  if (typeof value === 'string') return value
  return null
}

const str = (value: string) => new A.ImmutableString(value)

/** Bytes of a UTF-8 actor name as Automerge's hex actor id: the Rust page names actors the same way. */
export function actorFor(name: string): string {
  return Array.from(new TextEncoder().encode(name), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

/**
 * A new, empty page: one founding change holding exactly the four root registers, which is what the
 * server's founding admission (`PageDoc::admit_founded`) requires of a page a client created.
 */
export function createPage(actor: string): PageDocument {
  return A.change(A.init<PageRoot>({ actor: actorFor(actor) }), (doc) => {
    doc.format = str(PAGE_FORMAT)
    doc.schemaVersion = new A.Int(PAGE_SCHEMA_VERSION)
    doc.blocks = {}
    doc.legacyAliases = {}
  })
}

export function loadPage(bytes: Uint8Array, actor: string): PageDocument {
  const doc = A.load<PageRoot>(bytes, { actor: actorFor(actor) })
  if (scalar(doc.format) !== PAGE_FORMAT || doc.blocks === undefined) {
    throw new Error('not a theorem.page document')
  }
  return doc
}

interface Row {
  id: string
  parent: string | null
  orderKey: string
  trashed: boolean
}

/** Whole-page reads, counted so a test can say how many a run of writes cost (not the clock). */
export const pageScans = { count: 0 }

function rows(doc: PageRoot): Row[] {
  pageScans.count += 1
  return Object.keys(doc.blocks).map((id) => {
    const block = doc.blocks[id] as PageBlockRecord
    return {
      id,
      parent: scalar(block.parentId),
      orderKey: scalar(block.orderKey) ?? '',
      trashed: scalar(block.trashedAt) !== null,
    }
  })
}

/** Byte order on ASCII hex and ids, the order the Rust page sorts by. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const bySiblingOrder = (a: Row, b: Row) =>
  compare(a.orderKey, b.orderKey) || compare(a.id, b.id)

export function outline(doc: PageRoot): PageOutline {
  const all = rows(doc)
  const byParent = new Map<string | null, Row[]>()
  for (const row of all) {
    const siblings = byParent.get(row.parent) ?? []
    siblings.push(row)
    byParent.set(row.parent, siblings)
  }
  for (const siblings of byParent.values()) siblings.sort(bySiblingOrder)
  const result: PageOutline = { ordered: [], unreachable: [] }
  const seen = new Set<string>()
  const stack: Array<[Row, number, boolean]> = [...(byParent.get(null) ?? [])]
    .reverse()
    .map((row) => [row, 0, false])
  while (stack.length > 0) {
    const [row, depth, parkedAbove] = stack.pop() as [Row, number, boolean]
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const parked = parkedAbove || row.trashed
    if (!parked) result.ordered.push([row.id, depth])
    for (const child of [...(byParent.get(row.id) ?? [])].reverse()) {
      stack.push([child, depth + 1, parked])
    }
  }
  result.unreachable = all
    .filter((row) => !seen.has(row.id))
    .map((row) => row.id)
    .sort(compare)
  return result
}

export function blockView(doc: PageRoot, id: string): BlockView {
  const block = doc.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  return {
    id,
    kind: scalar(block.kind) ?? '',
    parent: scalar(block.parentId),
    orderKey: scalar(block.orderKey) ?? '',
    trashed: scalar(block.trashedAt) !== null,
    text: typeof block.richText === 'string' ? block.richText : '',
    attrs: plain(block.attrs ?? {}) as Record<string, unknown>,
    unknownPayload: scalar(block.unknownPayload),
    legacyTreeId: scalar(block.legacyTreeId),
  }
}

/** An Automerge value as plain JSON: scalar strings unwrapped, Ints and Counters as numbers. */
export function plainJson(value: unknown): unknown {
  return plain(value)
}

function plain(value: unknown): unknown {
  if (value instanceof A.ImmutableString) return value.val
  // A wrapper this client wrote stays a wrapper in its own view until the page is reloaded.
  if (value instanceof A.Int || value instanceof A.Uint || value instanceof A.Float64) return value.value
  if (value instanceof A.Counter) return value.value
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(plain)
  if (value instanceof Date || value instanceof Uint8Array) return value
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    out[key] = plain((value as Record<string, unknown>)[key])
  }
  return out
}

/** Marks of a block's text. Cleared (`null`/`false`) marks are absent, as they are in the Rust reader. */
export function marksOf(doc: PageDocument, id: string): MarkSpan[] {
  return A.marks(doc, ['blocks', id, 'richText'])
    .filter((mark) => mark.value !== null && mark.value !== false)
    .map((mark) => ({
      name: mark.name,
      value: typeof mark.value === 'string' ? mark.value : true,
      start: mark.start,
      end: mark.end,
    }))
}

/**
 * Where every block stands among its siblings, read from the page once and then kept right by the writes
 * made through it. It answers "which order key goes here" without reading the page again, so a run of
 * creations or moves costs one read, not one per block.
 *
 * It is a view of one moment of the page: whoever holds it must drop it before anything else can change
 * the page (a remote change, an undo). `PageSession` holds it only while its queued writes wait.
 */
export class SiblingIndex {
  private readonly byId = new Map<string, Row>()
  private readonly byParent = new Map<string | null, Row[]>()

  constructor(doc: PageRoot) {
    for (const row of rows(doc)) this.byId.set(row.id, row)
    for (const row of this.byId.values()) {
      const siblings = this.byParent.get(row.parent) ?? []
      siblings.push(row)
      this.byParent.set(row.parent, siblings)
    }
    for (const siblings of this.byParent.values()) siblings.sort(bySiblingOrder)
  }

  get size(): number {
    return this.byId.size
  }

  has(id: string): boolean {
    return this.byId.has(id)
  }

  row(id: string): Readonly<Row> | undefined {
    return this.byId.get(id)
  }

  /** Where `row` is, or would go, in the sorted `siblings`: the first index not before it. */
  private static search(siblings: Row[], row: Row): number {
    let low = 0
    let high = siblings.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (bySiblingOrder(siblings[middle] as Row, row) < 0) low = middle + 1
      else high = middle
    }
    return low
  }

  /** The order key for a block placed under `parent` at `placement` (the one `moving` leaves is not counted). */
  keyFor(parent: string | null, placement: Placement, moving?: string): string {
    const all = this.byParent.get(parent) ?? []
    const leaving = moving === undefined ? undefined : this.byId.get(moving)
    // Where `moving` stands in `all`, if it stands there: the sibling list as the key sees it skips that one.
    const skip = leaving !== undefined && leaving.parent === parent ? SiblingIndex.search(all, leaving) : -1
    const count = skip < 0 ? all.length : all.length - 1
    const keyOf = (index: number) => (all[index < skip || skip < 0 ? index : index + 1] as Row | undefined)?.orderKey
    const at = (block: string) => {
      const row = this.byId.get(block)
      if (row === undefined || row.parent !== parent || block === moving) {
        throw new Error(`placement names ${block}, not a sibling`)
      }
      const found = SiblingIndex.search(all, row)
      return skip >= 0 && found > skip ? found - 1 : found
    }
    let lower: string | undefined
    let upper: string | undefined
    switch (placement.at) {
      case 'first':
        upper = keyOf(0)
        break
      case 'last':
        lower = keyOf(count - 1)
        break
      case 'before': {
        const index = at(placement.block)
        lower = index > 0 ? keyOf(index - 1) : undefined
        upper = keyOf(index)
        break
      }
      case 'after': {
        const index = at(placement.block)
        lower = keyOf(index)
        upper = keyOf(index + 1)
        break
      }
    }
    const key = orderKeyBetween(lower, upper)
    if (key === undefined) throw new Error('no order key fits between the neighbours')
    return key
  }

  /** A block was created (or moved, or trashed): the index now reads as the page will. */
  set(id: string, parent: string | null, orderKey: string, trashed: boolean): void {
    const old = this.byId.get(id)
    if (old !== undefined) {
      const siblings = this.byParent.get(old.parent) as Row[]
      siblings.splice(SiblingIndex.search(siblings, old), 1)
    }
    const row: Row = { id, parent, orderKey, trashed }
    this.byId.set(id, row)
    const siblings = this.byParent.get(parent) ?? []
    siblings.splice(SiblingIndex.search(siblings, row), 0, row)
    this.byParent.set(parent, siblings)
  }

  /** Whether `parent` is `id` or inside it: the move that would make a block its own ancestor. */
  inside(parent: string | null, id: string): boolean {
    let cursor: string | null = parent
    for (let hops = 0; cursor !== null; hops += 1) {
      if (cursor === id || hops > this.byId.size) return true
      cursor = this.byId.get(cursor)?.parent ?? null
    }
    return false
  }
}

export interface NewBlock {
  kind: string
  text?: string
  attrs?: Record<string, unknown>
  /** An unregistered kind's payload, verbatim JSON. */
  unknownPayload?: string
}

/** A JSON scalar as the page writes it: integers as `Int`, strings as scalar registers. */
function scalarValue(value: unknown): unknown {
  if (typeof value === 'string') return str(value)
  if (typeof value === 'number' && Number.isInteger(value)) return new A.Int(value)
  return value
}

const isContainer = (value: unknown): value is object =>
  value !== null && typeof value === 'object' && !(value instanceof Date) && !(value instanceof Uint8Array)

/**
 * Write JSON under `key` of a map in a change. A map or list is created empty and then filled: an `Int`
 * inside a plain object handed to Automerge whole, or pushed into a list, is an integer on the wire but
 * stays an `{ value }` object in this client's own view of the page.
 */
export function putJson(map: Record<string, unknown>, key: string, value: unknown): void {
  put(map, key, value)
}

function put(map: Record<string, unknown>, key: string, value: unknown): void {
  if (Array.isArray(value)) {
    map[key] = []
    const list = map[key] as unknown[]
    for (const item of value) pushValue(list, item)
  } else if (isContainer(value)) {
    map[key] = {}
    const inner = map[key] as Record<string, unknown>
    for (const [name, innerValue] of Object.entries(value)) put(inner, name, innerValue)
  } else {
    map[key] = scalarValue(value)
  }
}

/** Append JSON to a list in a change, the same way. */
function pushValue(list: unknown[], value: unknown): void {
  if (Array.isArray(value)) {
    list.push([])
    const inner = list[list.length - 1] as unknown[]
    for (const item of value) pushValue(inner, item)
  } else if (isContainer(value)) {
    list.push({})
    const inner = list[list.length - 1] as Record<string, unknown>
    for (const [name, innerValue] of Object.entries(value)) put(inner, name, innerValue)
  } else {
    // A JS integer is stored as an integer; an `Int` pushed here would stay a wrapper in the local view.
    list.push(typeof value === 'number' ? value : scalarValue(value))
  }
}

/*
 * Writes. Each takes the draft an `A.change` callback receives.
 *
 * `createBlock` and `moveBlock` must read every sibling's order key. Read through the draft, each block
 * costs proxy calls into WASM (~0.1 ms a block, so ~100 ms an insert on a 1,000-block page); read from the
 * materialized document the change started on, the same scan is plain JS (TR-NC-015 probe). Pass that
 * document as `view` only when it is exactly the draft's state: the change was started on it and no write
 * before this one in the same change touched `blocks`. Otherwise omit it, and the draft is read.
 *
 * A run of writes does not read the page for each: hold a `SiblingIndex` and write with `writeNewBlock` /
 * `writePlace` (what `PageSession` does while it queues a batch's structural writes).
 */

export function createBlock(
  draft: PageRoot,
  id: string,
  block: NewBlock,
  parent: string | null,
  placement: Placement,
  view: PageRoot = draft,
): void {
  if (draft.blocks[id] !== undefined) throw new Error(`block ${id} exists`)
  if (parent !== null && draft.blocks[parent] === undefined) {
    throw new Error(`parent ${parent} is not in the page`)
  }
  writeNewBlock(draft, id, block, parent, new SiblingIndex(view).keyFor(parent, placement))
}

/** Write a new block with the order key already chosen (`SiblingIndex.keyFor`). */
export function writeNewBlock(
  draft: PageRoot,
  id: string,
  block: NewBlock,
  parent: string | null,
  orderKey: string,
): void {
  const record: Record<string, unknown> = {
    kind: str(block.kind),
    parentId: parent === null ? null : str(parent),
    orderKey: str(orderKey),
    trashedAt: null,
    richText: block.text ?? '',
    attrs: {},
  }
  if (block.unknownPayload !== undefined) {
    record.unknownPayload = str(block.unknownPayload)
  }
  draft.blocks[id] = record as unknown as PageBlockRecord
  // Reading the new map back costs a call into WASM: a block with no attributes does not need it.
  const written = Object.entries(block.attrs ?? {})
  if (written.length === 0) return
  const attrs = draft.blocks[id]?.attrs as Record<string, unknown>
  for (const [name, value] of written) put(attrs, name, value)
}

/** A move writes `parentId` and `orderKey` and nothing else. */
export function moveBlock(
  draft: PageRoot,
  id: string,
  parent: string | null,
  placement: Placement,
  view: PageRoot = draft,
): void {
  if (draft.blocks[id] === undefined) throw new Error(`block ${id} is not in the page`)
  const index = new SiblingIndex(view)
  if (parent !== null && index.inside(parent, id)) {
    throw new Error(`cannot move ${id} into its own subtree`)
  }
  writePlace(draft, id, { parent, orderKey: index.keyFor(parent, placement, id) })
}

/** A block's parent and order key: all a move writes. */
export interface Place {
  parent: string | null
  orderKey: string
}

/** Write a block's place: the parent only when it changes. */
export function writePlace(draft: PageRoot, id: string, to: Place): void {
  const block = draft.blocks[id] as PageBlockRecord
  if (scalar(block.parentId) !== to.parent) {
    block.parentId = to.parent === null ? null : (str(to.parent) as unknown as string)
  }
  block.orderKey = str(to.orderKey) as unknown as string
}

/** Replace `del` UTF-16 code units at `index` with `insert`, in place: the text object is never replaced. */
export function editText(
  draft: PageRoot,
  id: string,
  index: number,
  del: number,
  insert: string,
): void {
  if (draft.blocks[id] === undefined) throw new Error(`block ${id} is not in the page`)
  A.splice(draft, ['blocks', id, 'richText'], index, del, insert)
}

export function setMark(
  draft: PageRoot,
  id: string,
  start: number,
  end: number,
  name: string,
  value: string | true | null,
  expand: MarkExpand,
): void {
  const path = ['blocks', id, 'richText']
  if (value === null) A.unmark(draft, path, { start, end, expand }, name)
  else A.mark(draft, path, { start, end, expand }, name, value)
}

/** Rewrite a block's kind register. Admission accepts any registered kind; which conversions an editor
 * offers is the registry's (`capabilities.ts`). The text object is kept, so its characters keep their ids. */
export function setKind(draft: PageRoot, id: string, kind: string): void {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  block.kind = str(kind) as unknown as string
}

/** Write one attribute (`null` removes it). The attrs map itself is never replaced: admission refuses that. */
export function setAttr(draft: PageRoot, id: string, name: string, value: unknown): void {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  if (value === null || value === undefined) delete block.attrs[name]
  else put(block.attrs, name, value)
}

/** The attribute a checklist keeps its per-line flags in (`theorem-doc-session` `page::CHECKED_ATTR`). */
export const CHECKED_ATTR = 'checked'

const flagsFor = (text: string, stored: unknown): boolean[] => {
  const list = Array.isArray(stored) ? (stored as unknown[]) : []
  const lines = text.length === 0 ? 0 : text.split('\n').length
  return Array.from({ length: lines }, (_, index) => list[index] === true)
}

/** A checklist's flag for each line of its text (false where none is stored). */
export const checkedFlags = (view: BlockView): boolean[] => flagsFor(view.text, view.attrs[CHECKED_ATTR])

/** The same, read inside a change. */
export function draftFlags(draft: PageRoot, id: string): boolean[] {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  return flagsFor(String(block.richText), block.attrs[CHECKED_ATTR])
}

/**
 * Write a checklist's flags. Only the flags that differ are written, each in place in the stored list, so
 * two people ticking different items both keep their tick. The list's first write is one value: two
 * concurrent first ticks keep one side's. Nothing is written while every flag is false and none is
 * stored (the shape a conversion writes).
 */
export function writeFlags(draft: PageRoot, id: string, flags: readonly boolean[]): void {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  const stored = block.attrs[CHECKED_ATTR]
  if (!Array.isArray(stored)) {
    if (flags.some((flag) => flag)) block.attrs[CHECKED_ATTR] = [...flags]
    return
  }
  const list = stored as boolean[]
  for (let index = 0; index < flags.length; index += 1) {
    if (index >= list.length) list.push(flags[index] as boolean)
    else if (list[index] !== flags[index]) list[index] = flags[index] as boolean
  }
  if (list.length > flags.length) list.splice(flags.length, list.length - flags.length)
}

/** Park a block out of reading order. Pages never hard-delete: admission refuses a removed block. */
export function trashBlock(draft: PageRoot, id: string, at: string): void {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  block.trashedAt = str(at) as unknown as string
}

export function restoreBlock(draft: PageRoot, id: string): void {
  const block = draft.blocks[id]
  if (block === undefined) throw new Error(`block ${id} is not in the page`)
  block.trashedAt = null
}

/**
 * The encoding-neutral summary `page_wire` prints for the same page: blocks by id, marks as the marked
 * substring. Two runtimes that decode the same bytes produce the same summary.
 */
export function summary(doc: PageDocument): unknown {
  const shape = outline(doc)
  const blocks: Record<string, unknown> = {}
  const ids = [...shape.ordered.map(([id]) => id), ...shape.unreachable].sort(compare)
  for (const id of ids) {
    const view = blockView(doc, id)
    const marks = marksOf(doc, id)
      .map((mark) =>
        sortedJson({ name: mark.name, value: mark.value, text: view.text.slice(mark.start, mark.end) }),
      )
      .sort((a, b) => compare(JSON.stringify(a), JSON.stringify(b)))
    blocks[id] = sortedJson({
      kind: view.kind,
      parent: view.parent,
      orderKey: view.orderKey,
      trashed: view.trashed,
      text: view.text,
      attrs: view.attrs,
      unknownPayload: view.unknownPayload,
      marks,
    })
  }
  return sortedJson({ order: shape.ordered, unreachable: shape.unreachable, blocks })
}

/** Keys in byte order at every level, as serde_json's default map writes them. */
export function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson)
  if (value === null || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort(compare)) {
    out[key] = sortedJson((value as Record<string, unknown>)[key])
  }
  return out
}
