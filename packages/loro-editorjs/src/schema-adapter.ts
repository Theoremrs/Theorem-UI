import { LoroDoc, LoroMap, LoroText, LoroTree } from 'loro-crdt/base64'
import type { LoroTreeNode, TreeID } from 'loro-crdt/base64'
import type {
  BlockId,
  ContainerID,
  MarkConfiguration,
  OffsetSpace,
} from './types.ts'

/**
 * Addresses a Loro schema. The binding is not a second CRDT schema: it receives
 * an adapter that can point at an existing one (spec §4, D01–D04).
 *
 * Containers are addressed by Loro `TreeID`, because the session owns the
 * durable-id ↔ tree-id index and the adapter owns how a tree node carries
 * durable identity and block data.
 */
export interface SchemaAdapter {
  /** Stable identifier of the schema this adapter addresses (diagnostics). */
  readonly schemaId: string
  /** Coordinate space the schema's text containers are addressed in natively. */
  readonly textOffsetSpace: OffsetSpace
  /** Supported mark keys and expansion behavior, mirrored to Loro text style. */
  readonly marks: MarkConfiguration
  /** Durable kinds this schema accepts; `undefined` accepts any kind. */
  readonly kinds?: readonly string[]
  /** Block-attribute keys this schema accepts; `undefined` accepts any key. */
  readonly attrKeys?: readonly string[]
  /** Structured field keys accepted by `structured-field` operations. */
  readonly structuredFields?: readonly string[]

  /** The block tree container. */
  tree(doc: LoroDoc): LoroTree
  /** Text container for a tree node (created lazily on first write). */
  text(doc: LoroDoc, tree: TreeID): LoroText
  /** Attribute map for a tree node (created lazily on first write). */
  attrs(doc: LoroDoc, tree: TreeID): LoroMap
  /** Durable identity carried by a tree node, or null when it carries none. */
  durableIdOfTreeId(doc: LoroDoc, tree: TreeID): BlockId | null
  /** Block kind of a tree node (wherever this schema keeps it). */
  kindOf(doc: LoroDoc, tree: TreeID): string
  /** Write the block kind of a tree node. */
  setKind(doc: LoroDoc, tree: TreeID, kind: string): void
  /** Block attributes, excluding durable identity and kind. */
  attrsSnapshot(doc: LoroDoc, tree: TreeID): Readonly<Record<string, unknown>>
  /** Write durable identity and initial block data onto a freshly created node. */
  initializeBlock(
    doc: LoroDoc,
    node: LoroTreeNode,
    block: {
      readonly id: BlockId
      readonly kind: string
      readonly attrs?: Readonly<Record<string, unknown>>
    },
  ): void
  /**
   * Map a changed Loro container id to the block and role it belongs to. Used
   * to turn container events into affected-block patches.
   */
  resolveContainer(
    doc: LoroDoc,
    container: ContainerID,
  ): { tree: TreeID; role: 'text' | 'attrs' } | null
  /**
   * Durable id of the trash container block, creating it when the schema
   * requires one. When absent, `block-trash` removes the node instead.
   */
  trashRoot?(doc: LoroDoc): BlockId | null
  /**
   * Whether a tree node is a bookkeeping node rather than a block — the parking
   * root a schema uses to keep deleted blocks, and its parked subtree.
   *
   * Why this exists: a schema that parks deleted blocks under a marker root
   * stores those nodes in the same `LoroTree` as the blocks. Without this hook
   * the marker root and everything parked under it would be indexed, snapshotted
   * and patched as ordinary blocks, so the visible outline would disagree with
   * the schema's own canonical outline. The hook stays generic: the binding
   * learns "this node is not a block" and never what the marker means.
   *
   * When present and true for a node, the session excludes that node and all of
   * its descendants from the visible index, `rootIds`/`childIds`/`subtreeIds`,
   * `snapshot()` and projection patches; edits addressed to a hidden block
   * refuse with `hidden-block`. `trashRoot` keeps its meaning: `block-trash`
   * parks a block under it, and a block restored out of a hidden subtree becomes
   * visible again. Absent = nothing is hidden.
   *
   * Visibility is evaluated when a node is indexed and on every tree-topology
   * change, so a schema must establish its marker before parking blocks under it
   * (the resolve-or-create shape of `trashRoot`). Marking an already populated
   * subtree afterwards does not retroactively hide its descendants.
   */
  isHidden?(doc: LoroDoc, tree: TreeID): boolean
  /** Allocate a durable id for a new block (defaults to `crypto.randomUUID`). */
  newBlockId?(): BlockId
}

export const DEFAULT_KIND = 'paragraph'

/** Attr key carrying durable identity in the plain adapter. */
export const PLAIN_ID_ATTR = 'id'
/** Attr key carrying block kind in the plain adapter. */
export const PLAIN_KIND_ATTR = 'kind'

/**
 * A plain, schema-agnostic adapter: one `LoroTree` plus per-node `LoroText` and
 * attribute maps, following the container naming the canonical Theorem schema
 * also uses (`text:{TreeID}`, `attrs:{TreeID}`). It proves the binding is
 * usable without Theorem (TR-B01) and is the reference for the real adapter.
 */
export interface PlainSchemaAdapterOptions {
  /** LoroTree root name (default `blocks`). */
  readonly treeName?: string
  /** Container name prefix for per-block text (default `text:`). */
  readonly textPrefix?: string
  /** Container name prefix for per-block attributes (default `attrs:`). */
  readonly attrsPrefix?: string
  readonly marks?: MarkConfiguration
  readonly kinds?: readonly string[]
  readonly attrKeys?: readonly string[]
  readonly structuredFields?: readonly string[]
  readonly newBlockId?: () => BlockId
}

const DEFAULT_MARKS: MarkConfiguration = {
  styles: {
    bold: { expand: 'after' },
    italic: { expand: 'after' },
    code: { expand: 'none' },
    reference: { expand: 'none' },
  },
  referenceKey: 'reference',
}

/** Root containers are the only containers this adapter creates. */
function rootContainerName(
  container: ContainerID,
  kind: 'Text' | 'Map',
): string | null {
  const prefix = 'cid:root-'
  const suffix = `:${kind}`
  if (!container.startsWith(prefix) || !container.endsWith(suffix)) return null
  return container.slice(prefix.length, container.length - suffix.length)
}

export class PlainLoroSchemaAdapter implements SchemaAdapter {
  readonly schemaId = 'plain-loro-tree-v1'
  readonly textOffsetSpace: OffsetSpace = 'utf16'
  readonly marks: MarkConfiguration
  readonly kinds?: readonly string[]
  readonly attrKeys?: readonly string[]
  readonly structuredFields?: readonly string[]
  readonly treeName: string
  private readonly textPrefix: string
  private readonly attrsPrefix: string
  private readonly idFactory: () => BlockId

  constructor(options: PlainSchemaAdapterOptions = {}) {
    this.treeName = options.treeName ?? 'blocks'
    this.textPrefix = options.textPrefix ?? 'text:'
    this.attrsPrefix = options.attrsPrefix ?? 'attrs:'
    this.marks = options.marks ?? DEFAULT_MARKS
    this.kinds = options.kinds
    this.attrKeys = options.attrKeys
    this.structuredFields = options.structuredFields
    this.idFactory = options.newBlockId ?? (() => crypto.randomUUID())
  }

  tree(doc: LoroDoc): LoroTree {
    return doc.getTree(this.treeName)
  }

  textContainerName(tree: TreeID): string {
    return `${this.textPrefix}${tree}`
  }

  attrsContainerName(tree: TreeID): string {
    return `${this.attrsPrefix}${tree}`
  }

  text(doc: LoroDoc, tree: TreeID): LoroText {
    return doc.getText(this.textContainerName(tree))
  }

  attrs(doc: LoroDoc, tree: TreeID): LoroMap {
    return doc.getMap(this.attrsContainerName(tree))
  }

  durableIdOfTreeId(doc: LoroDoc, tree: TreeID): BlockId | null {
    const value = this.attrs(doc, tree).get(PLAIN_ID_ATTR)
    return typeof value === 'string' && value.length > 0 ? value : null
  }

  kindOf(doc: LoroDoc, tree: TreeID): string {
    const value = this.attrs(doc, tree).get(PLAIN_KIND_ATTR)
    return typeof value === 'string' && value.length > 0 ? value : DEFAULT_KIND
  }

  setKind(doc: LoroDoc, tree: TreeID, kind: string): void {
    this.attrs(doc, tree).set(PLAIN_KIND_ATTR, kind)
  }

  attrsSnapshot(doc: LoroDoc, tree: TreeID): Readonly<Record<string, unknown>> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of this.attrs(doc, tree).entries()) {
      if (key === PLAIN_ID_ATTR || key === PLAIN_KIND_ATTR) continue
      // Nested Loro containers are not part of the block's plain attributes.
      if (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { kind?: unknown }).kind === 'function'
      ) {
        continue
      }
      out[key] = value
    }
    return out
  }

  initializeBlock(
    doc: LoroDoc,
    node: LoroTreeNode,
    block: {
      readonly id: BlockId
      readonly kind: string
      readonly attrs?: Readonly<Record<string, unknown>>
    },
  ): void {
    const attrs = this.attrs(doc, node.id)
    attrs.set(PLAIN_ID_ATTR, block.id)
    attrs.set(PLAIN_KIND_ATTR, block.kind)
    for (const [key, value] of Object.entries(block.attrs ?? {})) {
      if (key === PLAIN_ID_ATTR) continue
      attrs.set(key, value as never)
    }
  }

  resolveContainer(
    _doc: LoroDoc,
    container: ContainerID,
  ): { tree: TreeID; role: 'text' | 'attrs' } | null {
    const textName = rootContainerName(container, 'Text')
    if (textName !== null && textName.startsWith(this.textPrefix)) {
      return {
        tree: textName.slice(this.textPrefix.length) as TreeID,
        role: 'text',
      }
    }
    const mapName = rootContainerName(container, 'Map')
    if (mapName !== null && mapName.startsWith(this.attrsPrefix)) {
      return {
        tree: mapName.slice(this.attrsPrefix.length) as TreeID,
        role: 'attrs',
      }
    }
    return null
  }

  newBlockId(): BlockId {
    return this.idFactory()
  }
}

export function createPlainSchemaAdapter(
  options: PlainSchemaAdapterOptions = {},
): SchemaAdapter {
  return new PlainLoroSchemaAdapter(options)
}

/** Configured text-style behavior applied once to a document (spec §6.3). */
export function textStyleConfig(
  marks: MarkConfiguration,
): Record<string, { expand: 'before' | 'after' | 'none' | 'both' }> {
  return { ...marks.styles }
}
