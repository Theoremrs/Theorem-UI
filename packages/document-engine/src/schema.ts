// SOURCING: theorem-doc-session's canonical Loro layout -- `blocks()`
// (lib.rs:191-198: a `blocks` LoroTree with fractional index, jitter 0),
// `block_text`/`block_attrs` (lib.rs:344-351: `text:{TreeID}` / `attrs:{TreeID}`),
// `SessionBlockId` = TreeID (lib.rs:82), `trash_root`/`is_trash`
// (lib.rs:251-303), `blocks_in_order` (lib.rs:460-494), `KIND_ATTR` and
// `blocks::attr_value` (blocks.rs:31, 422-447) -- plus the registry projection
// (`./registry.ts`) for the mark configuration and the declared data fields.
//
// The encodings are frozen in docs/plans/document-engine-v2/STAGE-2-B2-ADAPTER.md;
// this file implements that table and does not invent a second one.
import type {
  ContainerID,
  LoroDoc,
  LoroMap,
  LoroText,
  LoroTree,
  LoroTreeNode,
  SchemaAdapter,
  TreeID,
} from '@theorem/loro-editorjs'
import {
  CHECKED_ATTR,
  attributeKeys,
  blockKinds,
  descriptorFor,
  fieldsFor,
  markConfiguration,
} from './registry.ts'
import type { BlockDescriptor, BlockRegistration } from './registry.ts'
import {
  checkedFlags,
  scalarText,
  storedAttribute,
  typedAttribute,
} from './values.ts'

/** Stable name of the schema this adapter addresses (diagnostics). */
export const THEOREM_SCHEMA_ID = 'theorem-blocks-v1'
/** The one LoroTree a document's blocks live in. */
export const BLOCKS_TREE = 'blocks'
/** Container-name prefix of a block's text. */
export const TEXT_PREFIX = 'text:'
/** Container-name prefix of a block's attribute map. */
export const ATTRS_PREFIX = 'attrs:'
/** The attribute a block's kind is kept in (`blocks::KIND_ATTR`). */
export const KIND_ATTR = 'kind'
/**
 * The attribute marking the node parked blocks hang under.
 *
 * One marker, read as "this node is not a block": the canonical engine decides
 * which node is the parking node from it (`is_trash`), so a peer's document
 * resolves the same node however it was created.
 */
export const TRASH_ATTR = 'theorem.trash'
/** The kind a block carries when its attribute map declares none. */
export const DEFAULT_KIND = 'paragraph'

/** What the adapter did while resolving the parking node, for perf assertions. */
export interface TheoremAdapterMetrics {
  /** Root scans spent looking for the parking marker. */
  trashRootScans: number
  /** Parking nodes created (the marker written for the first time). */
  trashRootCreates: number
  /** Parks that reused a remembered parking node. */
  trashRootReuses: number
}

export interface TheoremSchemaAdapterOptions {
  /**
   * The effective block registration: the one authority for kinds, marks and
   * declared fields. A document cannot be written without it, because the mark
   * configuration and the attribute vocabulary are both projections of it.
   */
  readonly registration: BlockRegistration
}

/** The probed container ids a canonical document emits. */
const CONTAINER = /^cid:root-(text|attrs):(.+):(Text|Map)$/

/**
 * Theorem's canonical Loro schema, addressed through the generic binding.
 *
 * Identity is the Loro `TreeID`: the canonical engine has no second, logical
 * block id (`SessionBlockId` IS the TreeID), so this adapter reports a node's own
 * id as its durable identity and never writes an `id` attribute. Writing one
 * would be destructive rather than redundant -- `blocks::load` clears every
 * attribute of a block it rewrites, so an `id` attribute is not a thing the
 * canonical writer keeps.
 *
 * It therefore declares no `newBlockId`: there is no id for a caller to choose,
 * and a block added or split gets the identity its node is created with.
 */
export class TheoremSchemaAdapter implements SchemaAdapter {
  readonly schemaId = THEOREM_SCHEMA_ID
  /**
   * Loro's own offsets are Unicode scalars; the editor hands over UTF-16 and the
   * canonical write path UTF-8, and the binding converts at the boundary.
   */
  readonly textOffsetSpace = 'scalar' as const
  readonly marks: SchemaAdapter['marks']
  readonly kinds: readonly string[]
  readonly attrKeys: readonly string[]
  readonly structuredFields: readonly string[]
  readonly registration: BlockRegistration
  readonly metrics: TheoremAdapterMetrics = {
    trashRootScans: 0,
    trashRootCreates: 0,
    trashRootReuses: 0,
  }

  private readonly descriptors: ReadonlyMap<string, BlockDescriptor>
  /**
   * The parking node per document.
   *
   * Remembered per `LoroDoc` rather than per adapter, because one adapter is a
   * schema and a schema serves whatever document it is handed. Remembering the
   * answer is the carried perf fix (B4): resolving it by scanning every root made
   * a park cost O(roots), and a park is a per-block action.
   */
  private readonly trashRoots = new WeakMap<LoroDoc, TreeID>()

  constructor(options: TheoremSchemaAdapterOptions) {
    this.registration = options.registration
    this.marks = markConfiguration(options.registration)
    this.kinds = blockKinds(options.registration)
    this.attrKeys = attributeKeys(options.registration)
    this.structuredFields = this.attrKeys
    this.descriptors = new Map(
      options.registration.blocks.map((block) => [block.kind, block]),
    )
  }

  // --------------------------------------------------------------- containers

  tree(doc: LoroDoc): LoroTree {
    const tree = doc.getTree(BLOCKS_TREE)
    // Ordered siblings need Loro's fractional index, and jitter zero keeps two
    // peers' derived orders identical. Enabling it on every access is what the
    // canonical engine does (`blocks()`), and it is idempotent.
    tree.enableFractionalIndex(0)
    return tree
  }

  text(doc: LoroDoc, tree: TreeID): LoroText {
    return doc.getText(`${TEXT_PREFIX}${tree}`)
  }

  attrs(doc: LoroDoc, tree: TreeID): LoroMap {
    return doc.getMap(`${ATTRS_PREFIX}${tree}`)
  }

  // ----------------------------------------------------------------- identity

  /**
   * The block's durable identity: its own tree id.
   *
   * Never null, and never an attribute: a node that exists is a block, whatever
   * its attribute map happens to hold.
   */
  durableIdOfTreeId(_doc: LoroDoc, tree: TreeID): string {
    return tree
  }

  kindOf(doc: LoroDoc, tree: TreeID): string {
    const kind = this.attrs(doc, tree).get(KIND_ATTR)
    return typeof kind === 'string' && kind.length > 0 ? kind : DEFAULT_KIND
  }

  setKind(doc: LoroDoc, tree: TreeID, kind: string): void {
    this.attrs(doc, tree).set(KIND_ATTR, kind)
  }

  /**
   * A block's data attributes, typed by the kind's declared fields.
   *
   * The registry's fields only, read the way `blocks::attr_value` reads them: a
   * field the kind does not declare is not part of the block's data, and the
   * prose fields (`text`, `items`) live in the text container rather than here.
   * `kind` is the kind, not an attribute, and `theorem.trash` is schema
   * bookkeeping rather than block data, so neither appears.
   *
   * A checklist's flags appear as the document stores them, because the binding's
   * attribute write is a raw map write and this adapter does not transcode a
   * caller's value behind its back; {@link checkedFlags} decodes them.
   */
  attrsSnapshot(doc: LoroDoc, tree: TreeID): Readonly<Record<string, unknown>> {
    const kind = this.kindOf(doc, tree)
    const attrs = this.attrs(doc, tree)
    const out: Record<string, unknown> = {}
    for (const field of fieldsFor(this.registration, kind)) {
      // The prose lives in the text container; only a kind whose prose field is
      // named something else keeps it in the attribute map.
      if (field.value === 'items') continue
      if (field.name === 'text' && this.isTextBearing(kind)) continue
      const value = typedAttribute(attrs.get(field.name), field.value)
      if (value !== undefined) out[field.name] = value
    }
    const checked = attrs.get(CHECKED_ATTR)
    if (typeof checked === 'string' && checked.length > 0)
      out[CHECKED_ATTR] = checked
    return out
  }

  /**
   * Every attribute a block carries, undeclared ones included.
   *
   * For the opaque projection of a kind this build does not declare: such a block
   * has no fields to read it by, and its payload is the document's, so it is read
   * whole rather than dropped. Schema bookkeeping (`kind`, `theorem.trash`) is not
   * payload and is left out.
   */
  rawAttrs(doc: LoroDoc, tree: TreeID): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of this.attrs(doc, tree).entries()) {
      if (key === KIND_ATTR || key === TRASH_ATTR) continue
      const text = scalarText(value)
      if (text === undefined) continue
      out[key] = value
    }
    return out
  }

  /** A checklist's per-line flags, decoded (`blocks::checked_flags`). */
  checkedFlags(doc: LoroDoc, tree: TreeID): boolean[] {
    return checkedFlags(this.attrs(doc, tree).get(CHECKED_ATTR))
  }

  /**
   * Write a freshly created node's kind and data.
   *
   * No `id` attribute, ever: identity is the tree id. The `id` the binding passes
   * is the identity it allocated for schemas that carry one, and this schema does
   * not, so it is ignored.
   */
  initializeBlock(
    doc: LoroDoc,
    node: LoroTreeNode,
    block: {
      readonly id: string
      readonly kind: string
      readonly attrs?: Readonly<Record<string, unknown>>
    },
  ): void {
    const attrs = this.attrs(doc, node.id)
    attrs.set(KIND_ATTR, block.kind)
    for (const [key, value] of Object.entries(block.attrs ?? {})) {
      if (key === KIND_ATTR || key === TRASH_ATTR) continue
      const field = fieldsFor(this.registration, block.kind).find(
        (candidate) => candidate.name === key,
      )
      // Back into the stored scalar form: a grid is its JSON text on disk, and a
      // block that copied a typed grid into its attribute map would read as no
      // grid at all.
      const stored =
        field === undefined ? value : storedAttribute(value, field.value)
      if (stored === undefined) continue
      attrs.set(key, stored as never)
    }
  }

  // ---------------------------------------------------------------- containers

  resolveContainer(
    _doc: LoroDoc,
    container: ContainerID,
  ): { tree: TreeID; role: 'text' | 'attrs' } | null {
    const match = CONTAINER.exec(container)
    if (match === null) return null
    const [, prefix, tree, kind] = match
    if (tree === undefined || tree.length === 0) return null
    if (prefix === 'text' && kind === 'Text')
      return { tree: tree as TreeID, role: 'text' }
    if (prefix === 'attrs' && kind === 'Map')
      return { tree: tree as TreeID, role: 'attrs' }
    return null
  }

  // -------------------------------------------------------------------- parking

  /**
   * The node parked blocks hang under, created the first time one is parked.
   *
   * Resolved from the marker, not from a remembered id alone: the remembered node
   * is used only while it is still a live root that still carries
   * `theorem.trash`, which is the same two constant-time checks the canonical
   * engine makes (`known_parking_node`). An undo deletes the parking node a park
   * created, so a remembered id can die; re-resolving costs one root scan, once.
   */
  trashRoot(doc: LoroDoc): string {
    const remembered = this.trashRoots.get(doc)
    if (remembered !== undefined && this.isTrashRoot(doc, remembered)) {
      this.metrics.trashRootReuses += 1
      return remembered
    }
    const found = this.findTrashRoot(doc) ?? this.createTrashRoot(doc)
    this.trashRoots.set(doc, found)
    return found
  }

  /** Whether a node is the parking node: a live root carrying the marker. */
  private isTrashRoot(doc: LoroDoc, tree: TreeID): boolean {
    const node = this.tree(doc).getNodeByID(tree)
    if (node === undefined || node.isDeleted()) return false
    if (node.parent() !== undefined) return false
    return this.attrs(doc, tree).get(TRASH_ATTR) !== undefined
  }

  private findTrashRoot(doc: LoroDoc): TreeID | null {
    this.metrics.trashRootScans += 1
    for (const root of this.tree(doc).roots()) {
      if (this.attrs(doc, root.id).get(TRASH_ATTR) !== undefined) return root.id
    }
    return null
  }

  private createTrashRoot(doc: LoroDoc): TreeID {
    this.metrics.trashRootCreates += 1
    const node = this.tree(doc).createNode()
    this.attrs(doc, node.id).set(TRASH_ATTR, true)
    return node.id
  }

  /**
   * Whether a node is schema bookkeeping rather than a block.
   *
   * True for the parking node; its parked subtree is hidden with it, because
   * visibility is inherited (the binding excludes hidden nodes and their
   * descendants). A restored block leaves that subtree and is visible again.
   */
  isHidden(doc: LoroDoc, tree: TreeID): boolean {
    return this.attrs(doc, tree).get(TRASH_ATTR) !== undefined
  }

  // ------------------------------------------------------------------- reading

  /** One kind's descriptor, or `undefined` when this roster does not declare it. */
  descriptorFor(kind: string): BlockDescriptor | undefined {
    return descriptorFor(this.registration, kind)
  }

  /** Whether a kind carries prose in its text container. */
  isTextBearing(kind: string): boolean {
    return this.descriptors.get(kind)?.textBearing === true
  }
}

/** Theorem's canonical schema over one effective registration. */
export function createTheoremSchemaAdapter(
  registration: BlockRegistration,
): TheoremSchemaAdapter {
  return new TheoremSchemaAdapter({ registration })
}
