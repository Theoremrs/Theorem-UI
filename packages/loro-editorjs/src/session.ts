import { UndoManager } from 'loro-crdt/base64'
import type {
  Cursor,
  Delta,
  ImportStatus,
  LoroDoc,
  LoroEvent,
  LoroEventBatch,
  LoroText,
  LoroTreeNode,
  TreeDiffItem,
  TreeID,
  VersionVector,
} from 'loro-crdt/base64'
import { lengthToUtf16, rangeToUtf16, toUtf16 } from './coordinates.ts'
import type { SchemaAdapter } from './schema-adapter.ts'
import type {
  BlockAddOp,
  BlockAttrsOp,
  BlockId,
  BlockJoinOp,
  BlockKindOp,
  BlockMoveOp,
  BlockRestoreOp,
  BlockSnapshot,
  BlockSplitOp,
  BlockTrashOp,
  CausalBase,
  FrontiersItem,
  MarkOp,
  MarkRange,
  Offset,
  OpContext,
  Operation,
  ProjectionBatch,
  ProjectionPatch,
  Reference,
  ReferencePlaceOp,
  ReferenceRange,
  ReferenceRemoveOp,
  SessionMetrics,
  SessionSnapshot,
  StructuredFieldOp,
  TextDeleteOp,
  TextDelta,
  TextInsertOp,
  UnmarkOp,
} from './types.ts'

export type RefusalCode =
  | 'unknown-block'
  | 'hidden-block'
  | 'deleted-block'
  | 'stale-base'
  | 'offset-out-of-range'
  | 'offset-splits-codepoint'
  | 'space-mismatch'
  | 'empty-range'
  | 'unknown-mark'
  | 'unknown-kind'
  | 'unknown-attr'
  | 'unknown-field'
  | 'unknown-reference'
  | 'duplicate-id'
  | 'cycle'
  | 'invalid-parent'
  | 'no-trash-root'
  | 'disposed'
  | 'failed'

/** A named, recoverable refusal. Never a silent partial write. */
export class SessionRefusal extends Error {
  readonly code: RefusalCode
  readonly detail: Readonly<Record<string, unknown>>
  /** Operations already applied when a multi-op transaction refused. */
  applied = 0

  constructor(
    code: RefusalCode,
    message?: string,
    detail: Record<string, unknown> = {},
  ) {
    super(message ?? code)
    this.name = 'SessionRefusal'
    this.code = code
    this.detail = detail
  }
}

export interface SessionUndoOptions {
  readonly mergeInterval?: number
  readonly maxUndoSteps?: number
  readonly excludeOriginPrefixes?: readonly string[]
}

export interface SessionOptions {
  readonly doc: LoroDoc
  readonly adapter: SchemaAdapter
  /** Peer label used in transaction origins (defaults to the doc's peer id). */
  readonly peer?: string
  /** Allocate durable ids for new blocks (defaults to the adapter, then UUID). */
  readonly newBlockId?: () => BlockId
  /** Undo configuration; `false` disables local undo for this session. */
  readonly undo?: SessionUndoOptions | false
}

export interface TransactionResult {
  readonly affected: readonly BlockId[]
  readonly patches: readonly ProjectionPatch[]
  readonly batches: readonly ProjectionBatch[]
}

/** Stable caret anchor: a Loro cursor bound to the block it lives in. */
export interface CursorAnchor {
  readonly block: BlockId
  readonly cursor: Cursor
}

interface BlockRecord {
  readonly id: BlockId
  readonly tree: TreeID
  kind: string
  parent: BlockId | null
  /**
   * Excluded from the visible model: this node is a bookkeeping node, or it is a
   * descendant of one. Maintained by {@link LoroEditorSession.indexNode} and by
   * the tree-diff projection, which is the only writer after an operation.
   */
  hidden: boolean
}

export const ORIGIN_LOCAL = 'local'
export const ORIGIN_REMOTE = 'remote'
export const ORIGIN_SYSTEM = 'system'

const DEFAULT_MERGE_INTERVAL = 400

function emptyMetrics(): SessionMetrics {
  return {
    fullSnapshots: 0,
    blockSnapshots: 0,
    indexScans: 0,
    siblingScans: 0,
    transactions: 0,
    operations: 0,
    imports: 0,
    batches: 0,
    patches: 0,
    undo: 0,
    redo: 0,
    unidentifiedNodes: 0,
  }
}

/** Flatten a Loro rich-text delta into explicit mark ranges (UTF-16 units). */
export function marksFromDelta(items: readonly Delta<string>[]): MarkRange[] {
  const marks: MarkRange[] = []
  let cursor = 0
  for (const item of items) {
    if (typeof item.insert === 'string') {
      const length = item.insert.length
      for (const [mark, value] of Object.entries(item.attributes ?? {})) {
        marks.push({ start: cursor, end: cursor + length, mark, value })
      }
      cursor += length
    } else if (typeof item.retain === 'number') {
      cursor += item.retain
    }
  }
  return marks
}

/**
 * One working session over a Loro document and a schema adapter.
 *
 * Every authored edit travels one path:
 *
 *   operation → Loro transaction → commit → affected-block projection patches
 *
 * Whole-document reads exist only as explicit hydration/diagnostic calls, counted
 * in {@link SessionMetrics.fullSnapshots} so tests can assert they do not grow on
 * edit, remote-patch or undo paths (TR-B02 / P01).
 */
export class LoroEditorSession {
  readonly doc: LoroDoc
  readonly adapter: SchemaAdapter
  readonly metrics: SessionMetrics = emptyMetrics()

  private readonly index = new Map<BlockId, BlockRecord>()
  private readonly treeIndex = new Map<TreeID, BlockId>()
  /** Nodes whose durable identity the adapter could not report yet. */
  private readonly unresolved = new Set<TreeID>()
  /** Hidden direct children per parent, so translation costs nothing without them. */
  private readonly hiddenChildren = new Map<BlockId | null, number>()
  private readonly listeners = new Set<(batch: ProjectionBatch) => void>()
  private readonly peerLabel: string
  private readonly idFactory: () => BlockId
  private readonly undoManager: UndoManager | null
  private readonly unsubscribeDoc: () => void
  /** Tree id of the schema's parking root, once it has been resolved. */
  private trashTree: TreeID | null = null
  private collector: ProjectionBatch[] | null = null
  private disposed = false

  constructor(options: SessionOptions) {
    this.doc = options.doc
    this.adapter = options.adapter
    this.peerLabel = options.peer ?? peerIdLabel(this.doc)
    this.idFactory =
      options.newBlockId ??
      (() => this.adapter.newBlockId?.() ?? crypto.randomUUID())

    this.doc.configTextStyle({ ...this.adapter.marks.styles })
    this.rebuildIndex()

    if (options.undo === false) {
      this.undoManager = null
    } else {
      const config = options.undo ?? {}
      this.undoManager = new UndoManager(this.doc, {
        mergeInterval: config.mergeInterval ?? DEFAULT_MERGE_INTERVAL,
        maxUndoSteps: config.maxUndoSteps ?? 200,
        excludeOriginPrefixes: [
          ORIGIN_REMOTE,
          ORIGIN_SYSTEM,
          ...(config.excludeOriginPrefixes ?? []),
        ],
      })
    }

    this.unsubscribeDoc = this.doc.subscribe((batch) => this.onBatch(batch))
  }

  // ---------------------------------------------------------------- topology

  /** Root block ids in canonical order. Hidden subtrees are not blocks. */
  rootIds(): BlockId[] {
    return this.adapter
      .tree(this.doc)
      .roots()
      .filter((node) => !node.isDeleted())
      .map((node) => this.idForTree(node.id))
      .filter((id) => this.index.get(id)?.hidden !== true)
  }

  /** Direct children of a block (or root blocks when `parent` is null). */
  childIds(parent: BlockId | null): BlockId[] {
    if (parent === null) return this.rootIds()
    // A hidden parent has no visible children; require() refuses it.
    this.require(parent)
    return this.siblingNodes(parent)
      .filter((child) => !child.isDeleted())
      .map((child) => this.idForTree(child.id))
      .filter((id) => this.index.get(id)?.hidden !== true)
  }

  /** Pre-order ids of a block and its descendants. */
  subtreeIds(id: BlockId): BlockId[] {
    const out: BlockId[] = []
    const walk = (current: BlockId) => {
      out.push(current)
      for (const child of this.childIds(current)) walk(child)
    }
    if (this.visible(id) !== undefined) walk(id)
    return out
  }

  parentOf(id: BlockId): BlockId | null {
    return this.visible(id)?.parent ?? null
  }

  hasBlock(id: BlockId): boolean {
    return this.visible(id) !== undefined
  }

  blockIds(): BlockId[] {
    return [...this.index.values()]
      .filter((record) => !record.hidden)
      .map((record) => record.id)
  }

  // ------------------------------------------------------------------- reads

  blockText(id: BlockId): string {
    const record = this.require(id)
    return this.adapter.text(this.doc, record.tree).toString()
  }

  blockKind(id: BlockId): string {
    return this.require(id).kind
  }

  blockMarks(id: BlockId): MarkRange[] {
    const record = this.require(id)
    return marksFromDelta(this.adapter.text(this.doc, record.tree).toDelta())
  }

  /**
   * The typed references in one block, decoded from the configured mark.
   *
   * `blockMarks` reports marks as the document stores them, which for a
   * `referenceValue: 'json'` schema is a string. This is the same spans with the
   * payload parsed back into a {@link Reference}, so a reader never parses the
   * schema's encoding itself. A value that does not decode (a document written
   * by another client, or by an older build) is left out rather than reported as
   * a reference to nowhere.
   */
  referencesOf(id: BlockId): ReferenceRange[] {
    const key = this.referenceKey()
    const out: ReferenceRange[] = []
    for (const mark of this.blockMarks(id)) {
      if (mark.mark !== key) continue
      const reference = this.decodeReference(mark.value)
      if (reference !== null)
        out.push({ start: mark.start, end: mark.end, reference })
    }
    return out
  }

  blockAttrs(id: BlockId): Readonly<Record<string, unknown>> {
    const record = this.require(id)
    return this.adapter.attrsSnapshot(this.doc, record.tree)
  }

  /** Bounded single-block read (not a whole-document read). */
  blockSnapshot(id: BlockId): BlockSnapshot {
    this.metrics.blockSnapshots += 1
    return this.buildSnapshot(id)
  }

  /**
   * Whole-document read for hydration and explicit diagnostics. The only path
   * that touches every block; counted so hot paths can be asserted clean.
   */
  snapshot(): SessionSnapshot {
    this.metrics.fullSnapshots += 1
    const blocks: BlockSnapshot[] = []
    const walk = (ids: readonly BlockId[]) => {
      ids.forEach((id, position) => {
        blocks.push(this.buildSnapshot(id, position))
        walk(this.childIds(id))
      })
    }
    walk(this.rootIds())
    return { blocks, frontiers: this.frontiers() }
  }

  // -------------------------------------------------------------- operations

  insertText(
    op: Omit<TextInsertOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'text-insert', ...op }], ctx)
  }

  deleteText(
    op: Omit<TextDeleteOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'text-delete', ...op }], ctx)
  }

  splitBlock(
    op: Omit<BlockSplitOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-split', ...op }], ctx)
  }

  joinBlock(
    op: Omit<BlockJoinOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-join', ...op }], ctx)
  }

  mark(op: Omit<MarkOp, 'type'>, ctx: OpContext = {}): TransactionResult {
    return this.transact([{ type: 'mark', ...op }], ctx)
  }

  unmark(op: Omit<UnmarkOp, 'type'>, ctx: OpContext = {}): TransactionResult {
    return this.transact([{ type: 'unmark', ...op }], ctx)
  }

  addBlock(
    op: Omit<BlockAddOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-add', ...op }], ctx)
  }

  moveBlock(
    op: Omit<BlockMoveOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-move', ...op }], ctx)
  }

  trashBlock(
    op: Omit<BlockTrashOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-trash', ...op }], ctx)
  }

  restoreBlock(
    op: Omit<BlockRestoreOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-restore', ...op }], ctx)
  }

  changeKind(
    op: Omit<BlockKindOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-kind', ...op }], ctx)
  }

  updateAttrs(
    op: Omit<BlockAttrsOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'block-attrs', ...op }], ctx)
  }

  placeReference(
    op: Omit<ReferencePlaceOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'reference-place', ...op }], ctx)
  }

  removeReference(
    op: Omit<ReferenceRemoveOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'reference-remove', ...op }], ctx)
  }

  updateStructuredField(
    op: Omit<StructuredFieldOp, 'type'>,
    ctx: OpContext = {},
  ): TransactionResult {
    return this.transact([{ type: 'structured-field', ...op }], ctx)
  }

  /**
   * Apply operations as one Loro transaction (one commit, one undo step).
   *
   * A refusal commits the operations already applied and reports how many in
   * `SessionRefusal.applied`; nothing is silently dropped.
   */
  transact(
    operations: readonly Operation[],
    ctx: OpContext = {},
  ): TransactionResult {
    if (this.disposed)
      throw new SessionRefusal('disposed', 'session is disposed')
    const collected: ProjectionBatch[] = []
    const previousCollector = this.collector
    this.collector = collected
    const affected = new Set<BlockId>()
    let applied = 0
    try {
      for (const op of operations) {
        this.applyOperation(op, ctx, affected)
        applied += 1
        this.metrics.operations += 1
      }
      this.doc.commit({ origin: this.originOf(ctx), message: ctx.group })
      this.metrics.transactions += 1
    } catch (error) {
      if (applied > 0) {
        this.doc.commit({ origin: this.originOf(ctx), message: ctx.group })
        this.metrics.transactions += 1
      }
      const refusal =
        error instanceof SessionRefusal
          ? error
          : new SessionRefusal(
              'failed',
              error instanceof Error ? error.message : String(error),
            )
      refusal.applied = applied
      throw refusal
    } finally {
      this.collector = previousCollector
    }

    return {
      affected: [...affected],
      patches: collected.flatMap((batch) => batch.patches),
      batches: collected,
    }
  }

  // ------------------------------------------------------------- subscriptions

  subscribe(listener: (batch: ProjectionBatch) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  // --------------------------------------------------------------------- sync

  /** Incremental update bytes for the durability/sync owner. */
  exportUpdate(from?: VersionVector): Uint8Array {
    return this.doc.export({ mode: 'update', from })
  }

  /** Local incremental updates as they commit (bounded to changed ops). */
  subscribeUpdates(listener: (bytes: Uint8Array) => void): () => void {
    return this.doc.subscribeLocalUpdates(listener)
  }

  /**
   * Incoming change from an authorized owner. Import is not an authored edit and
   * never runs the outbound gesture path (spec §6.1).
   */
  importRemote(bytes: Uint8Array): ImportStatus {
    this.metrics.imports += 1
    return this.doc.import(bytes)
  }

  frontiers(): FrontiersItem[] {
    return this.doc.frontiers()
  }

  versionVector(): VersionVector {
    return this.doc.version()
  }

  // --------------------------------------------------------------------- undo

  undo(): boolean {
    if (this.undoManager === null) return false
    this.metrics.undo += 1
    const result = this.undoManager.undo()
    this.doc.commit({ origin: `${ORIGIN_LOCAL}:${this.peerLabel}#undo` })
    return result
  }

  redo(): boolean {
    if (this.undoManager === null) return false
    this.metrics.redo += 1
    const result = this.undoManager.redo()
    this.doc.commit({ origin: `${ORIGIN_LOCAL}:${this.peerLabel}#redo` })
    return result
  }

  canUndo(): boolean {
    return this.undoManager?.canUndo() ?? false
  }

  canRedo(): boolean {
    return this.undoManager?.canRedo() ?? false
  }

  // -------------------------------------------------------------- caret anchors

  /** Capture a stable caret anchor at a UTF-16 offset in a block. */
  captureCursor(id: BlockId, offset: number): CursorAnchor | null {
    const record = this.visible(id)
    if (record === undefined) return null
    const text = this.adapter.text(this.doc, record.tree)
    const index = Math.max(0, Math.min(offset, text.length))
    const cursor = text.getCursor(index, 0)
    return cursor === undefined ? null : { block: id, cursor }
  }

  /**
   * Resolve an anchor after a change. Returns null when the block is gone; the
   * caller then falls back to the nearest valid caret. Never guesses a position.
   */
  resolveCursor(
    anchor: CursorAnchor,
  ): { block: BlockId; offset: number } | null {
    if (this.visible(anchor.block) === undefined) return null
    const position = this.doc.getCursorPos(anchor.cursor)
    if (position === undefined) return null
    return { block: anchor.block, offset: position.offset }
  }

  // ---------------------------------------------------------------- lifecycle

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribeDoc()
    this.listeners.clear()
    this.undoManager?.free()
    this.index.clear()
    this.treeIndex.clear()
    this.unresolved.clear()
    this.hiddenChildren.clear()
    this.trashTree = null
    this.collector = null
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  // ----------------------------------------------------------------- internals

  private originOf(ctx: OpContext): string {
    const origin = ctx.origin ?? ORIGIN_LOCAL
    const peer = ctx.peer ?? this.peerLabel
    return ctx.group === undefined
      ? `${origin}:${peer}`
      : `${origin}:${peer}#${ctx.group}`
  }

  private require(id: BlockId): BlockRecord {
    const record = this.index.get(id)
    if (record === undefined)
      throw new SessionRefusal('unknown-block', `unknown block ${id}`, {
        block: id,
      })
    if (record.hidden)
      throw new SessionRefusal(
        'hidden-block',
        `block ${id} is hidden by the schema`,
        { block: id },
      )
    return record
  }

  /** The record of a visible block; `undefined` when absent or hidden. */
  private visible(id: BlockId): BlockRecord | undefined {
    const record = this.index.get(id)
    return record === undefined || record.hidden ? undefined : record
  }

  /**
   * The record of any live node, hidden or not. Only the parking operations use
   * this: a parked block is hidden, and restoring it is exactly the point.
   */
  private parked(id: BlockId): BlockRecord {
    const record = this.index.get(id)
    if (record === undefined)
      throw new SessionRefusal('unknown-block', `unknown block ${id}`, {
        block: id,
      })
    return record
  }

  private requireNode(id: BlockId): {
    record: BlockRecord
    node: LoroTreeNode
  } {
    const record = this.require(id)
    const node = this.adapter.tree(this.doc).getNodeByID(record.tree)
    if (node === undefined || node.isDeleted()) {
      throw new SessionRefusal('deleted-block', `block ${id} is deleted`, {
        block: id,
      })
    }
    return { record, node }
  }

  private textOf(record: BlockRecord): LoroText {
    return this.adapter.text(this.doc, record.tree)
  }

  private idForTree(tree: TreeID): BlockId {
    const known = this.treeIndex.get(tree)
    if (known !== undefined && !this.unresolved.has(tree)) return known
    const adapterId = this.adapter.durableIdOfTreeId(this.doc, tree)
    if (adapterId === null) {
      // Reported as its TreeID for now, never as a final answer: identity can
      // arrive after the node was indexed (a redo re-creates a node before its
      // attribute map is projected, a schema writes identity after creating
      // the node), so the next read asks again.
      if (!this.unresolved.has(tree)) {
        this.unresolved.add(tree)
        this.metrics.unidentifiedNodes += 1
      }
      this.treeIndex.set(tree, tree)
      return tree
    }
    const provisional = this.unresolved.delete(tree)
    this.treeIndex.set(tree, adapterId)
    // Identity the adapter reported late: the node already has a record under
    // its TreeID, and one node never holds two records.
    if (provisional) this.rekey(tree)
    return adapterId
  }

  /**
   * Move a node's record from its provisional TreeID key to the durable id the
   * adapter just reported, re-deriving its descendants' parent links (they point
   * at the key that moved). Identity is already resolved here, so re-indexing
   * cannot re-enter this.
   */
  private rekey(tree: TreeID): void {
    const node = this.adapter.tree(this.doc).getNodeByID(tree)
    const stale = this.index.get(tree)
    if (node === undefined || stale === undefined) return
    if (stale.hidden) this.countHidden(stale.parent, -1)
    this.index.delete(tree)
    const parentNode = node.parent()
    const record = this.indexNode(
      node,
      parentNode === undefined ? null : this.idForTree(parentNode.id),
    )
    const walk = (current: LoroTreeNode, parent: BlockId) => {
      for (const child of current.children() ?? []) {
        if (child.isDeleted()) continue
        walk(child, this.indexNode(child, parent).id)
      }
    }
    walk(node, record.id)
  }

  private rebuildIndex(): void {
    this.metrics.indexScans += 1
    this.index.clear()
    this.treeIndex.clear()
    this.unresolved.clear()
    this.hiddenChildren.clear()
    const walk = (parent: BlockId | null, nodes: readonly LoroTreeNode[]) => {
      for (const node of nodes) {
        if (node.isDeleted()) continue
        const record = this.indexNode(node, parent)
        walk(record.id, node.children() ?? [])
      }
    }
    walk(null, this.adapter.tree(this.doc).roots())
  }

  /**
   * Record one live tree node as a block, deriving visibility from its parent.
   * Every write to the index goes through here or the tree-diff projection, so
   * `hidden` can never disagree with the adapter beyond one topology change.
   */
  private indexNode(node: LoroTreeNode, parent: BlockId | null): BlockRecord {
    const id = this.idForTree(node.id)
    const hidden = this.hiddenUnder(node.id, parent)
    const previous = this.index.get(id)
    if (previous !== undefined && previous.hidden)
      this.countHidden(previous.parent, -1)
    if (hidden) this.countHidden(parent, 1)
    const record: BlockRecord = {
      id,
      tree: node.id,
      kind: this.adapter.kindOf(this.doc, node.id),
      parent,
      hidden,
    }
    this.index.set(id, record)
    return record
  }

  /** A node is hidden when the schema says so, or when its parent is hidden. */
  private hiddenUnder(tree: TreeID, parent: BlockId | null): boolean {
    if (this.adapter.isHidden?.(this.doc, tree) === true) return true
    if (parent === null) return false
    return this.index.get(parent)?.hidden === true
  }

  /** Write a record's visibility, keeping its parent's hidden-children count true. */
  private setHidden(record: BlockRecord, hidden: boolean): void {
    if (record.hidden === hidden) return
    record.hidden = hidden
    this.countHidden(record.parent, hidden ? 1 : -1)
  }

  private countHidden(parent: BlockId | null, delta: number): void {
    const next = (this.hiddenChildren.get(parent) ?? 0) + delta
    if (next === 0) this.hiddenChildren.delete(parent)
    else this.hiddenChildren.set(parent, next)
  }

  /** Whether an already indexed, live tree node is hidden from the model. */
  private hiddenInIndex(tree: TreeID): boolean {
    return this.index.get(this.idForTree(tree))?.hidden === true
  }

  /** Live siblings of a parent (root blocks when `parent` is null). */
  private siblingNodes(parent: BlockId | null): readonly LoroTreeNode[] {
    if (parent === null) return this.adapter.tree(this.doc).roots()
    const record = this.index.get(parent)
    if (record === undefined) return []
    const node = this.adapter.tree(this.doc).getNodeByID(record.tree)
    return node?.children() ?? []
  }

  /**
   * Visible position of the node at a container position among its siblings.
   *
   * Indices the session reports and accepts are visible order, and they describe
   * the state a change departs from — the same convention as the tree diff's
   * `oldIndex`. The container also holds hidden siblings (a parking root, its
   * parked subtree), so a container position is not a position a presentation
   * may use. With nothing hidden this returns `physical` unchanged, which keeps
   * a hook-free schema's patches identical to what it always reported.
   *
   * `moved` names the node a move item reports: a same-parent move has already
   * placed it at its new position, so the order it is counted in is rebuilt here.
   */
  private visibleIndexAt(
    parent: BlockId | null,
    physical: number,
    moved?: TreeID,
  ): number {
    if ((this.hiddenChildren.get(parent) ?? 0) === 0) return physical
    this.metrics.siblingScans += 1
    const siblings = [...this.siblingNodes(parent)]
    if (moved !== undefined) {
      const from = siblings.findIndex((sibling) => sibling.id === moved)
      const node = from < 0 ? undefined : siblings.splice(from, 1)[0]
      if (node !== undefined && from !== physical)
        siblings.splice(Math.min(physical, siblings.length), 0, node)
    }
    let offset = 0
    const limit = Math.min(physical, siblings.length)
    for (let position = 0; position < limit; position += 1) {
      const sibling = siblings[position]
      if (sibling === undefined || sibling.isDeleted()) continue
      if (this.hiddenInIndex(sibling.id)) offset += 1
    }
    return physical - offset
  }

  /**
   * Container position for a visible index among a parent's siblings: the
   * position of the visible sibling at that index, or the end of the live
   * siblings when the index addresses an append. Identity when nothing is hidden.
   */
  private physicalIndexAt(parent: BlockId | null, index: number): number {
    if ((this.hiddenChildren.get(parent) ?? 0) === 0) return index
    this.metrics.siblingScans += 1
    const siblings = this.siblingNodes(parent)
    let visible = 0
    for (let position = 0; position < siblings.length; position += 1) {
      const sibling = siblings[position]
      if (sibling === undefined || sibling.isDeleted()) continue
      if (this.hiddenInIndex(sibling.id)) continue
      if (visible === index) return position
      visible += 1
    }
    return siblings.length
  }

  private buildSnapshot(id: BlockId, index?: number): BlockSnapshot {
    const { record, node } = this.requireNode(id)
    const text = this.textOf(record)
    const parentNode = node.parent()
    return {
      id,
      kind: record.kind,
      text: text.toString(),
      marks: marksFromDelta(text.toDelta()),
      attrs: this.adapter.attrsSnapshot(this.doc, record.tree),
      parent: parentNode === undefined ? null : this.idForTree(parentNode.id),
      index: index ?? this.visibleIndexAt(record.parent, node.index() ?? 0),
    }
  }

  private onBatch(batch: LoroEventBatch): void {
    if (this.disposed) return
    const patches: ProjectionPatch[] = []
    const affected = new Set<BlockId>()
    for (const event of batch.events)
      this.projectEvent(event, patches, affected)
    if (patches.length === 0) return
    const source =
      batch.by === 'import'
        ? 'remote'
        : batch.by === 'checkout'
          ? 'checkout'
          : 'local'
    const projection: ProjectionBatch = {
      source,
      origin:
        batch.origin === undefined || batch.origin === '' ? null : batch.origin,
      patches,
      affected: [...affected],
    }
    this.metrics.batches += 1
    this.metrics.patches += patches.length
    this.collector?.push(projection)
    for (const listener of this.listeners) listener(projection)
  }

  private projectEvent(
    event: LoroEvent,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    if (event.diff.type === 'tree') {
      this.projectTreeDiff(event.diff.diff, patches, affected)
      return
    }
    const container = this.adapter.resolveContainer(this.doc, event.target)
    if (container === null) return
    const id = this.idForTree(container.tree)
    const record = this.index.get(id)
    // A hidden block is not part of the visible model: no patches for it.
    if (record === undefined || record.hidden) return

    if (event.diff.type === 'text' && container.role === 'text') {
      const text = this.textOf(record)
      const deltas: TextDelta[] = []
      let cursor = 0
      let marksChanged = false
      for (const item of event.diff.diff) {
        if (typeof item.retain === 'number') {
          cursor += item.retain
          if (item.attributes !== undefined) marksChanged = true
        } else if (typeof item.insert === 'string') {
          deltas.push({ index: cursor, deleted: 0, inserted: item.insert })
          cursor += item.insert.length
          if (item.attributes !== undefined) marksChanged = true
        } else if (typeof item.delete === 'number') {
          deltas.push({ index: cursor, deleted: item.delete, inserted: '' })
        }
      }
      if (deltas.length > 0) {
        patches.push({
          type: 'text',
          block: id,
          text: text.toString(),
          delta: deltas,
        })
        affected.add(id)
      }
      if (marksChanged) {
        patches.push({
          type: 'marks',
          block: id,
          marks: marksFromDelta(text.toDelta()),
        })
        affected.add(id)
      }
      return
    }

    if (event.diff.type === 'map' && container.role === 'attrs') {
      const changed = Object.keys(event.diff.updated)
      if (changed.includes('kind')) {
        const kind = this.adapter.kindOf(this.doc, record.tree)
        if (kind !== record.kind) {
          record.kind = kind
          patches.push({ type: 'kind', block: id, kind })
        }
      }
      patches.push({
        type: 'attrs',
        block: id,
        attrs: this.adapter.attrsSnapshot(this.doc, record.tree),
        changed,
      })
      affected.add(id)
    }
  }

  private projectTreeDiff(
    items: readonly TreeDiffItem[],
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    for (const item of items) {
      if (item.action === 'create') {
        this.projectCreate(item, patches, affected)
        continue
      }
      if (item.action === 'delete') {
        this.projectDelete(item, patches, affected)
        continue
      }
      this.projectMove(item, patches, affected)
    }
  }

  private projectCreate(
    item: Extract<TreeDiffItem, { action: 'create' }>,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    const node = this.adapter.tree(this.doc).getNodeByID(item.target)
    if (node === undefined || node.isDeleted()) return
    const parent =
      item.parent === undefined ? null : this.idForTree(item.parent)
    const record = this.indexNode(node, parent)
    if (record.hidden) return
    affected.add(record.id)
    patches.push({
      type: 'block-inserted',
      block: this.buildSnapshot(record.id),
    })
  }

  private projectDelete(
    item: Extract<TreeDiffItem, { action: 'delete' }>,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    const id = this.treeIndex.get(item.target) ?? item.target
    const record = this.index.get(id)
    const parent = record?.parent ?? null
    // Read the position before the record goes: indices describe the state a
    // change departs from.
    const index = this.visibleIndexAt(parent, item.oldIndex)
    this.forget(item.target, id)
    if (record !== undefined && !record.hidden) {
      affected.add(id)
      patches.push({ type: 'block-removed', block: id, parent, index })
    }
    this.projectSubtreeRemoval(item.target, patches, affected)
  }

  /**
   * Drop the descendants of a removed node from the index.
   *
   * The tree diff reports only the root of a removed subtree, but every
   * descendant leaves the visible model with it — the same rule that excludes a
   * hidden subtree, applied to deletion. A deleted node still reports its
   * children and their container positions, so this walks the removed subtree
   * instead of scanning the index. Removals are projected ancestors first, so a
   * view that tracks the outline drops a child before the parent that held it.
   */
  private projectSubtreeRemoval(
    tree: TreeID,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    const node = this.adapter.tree(this.doc).getNodeByID(tree)
    if (node === undefined) return
    const removed = (node.children() ?? []).map((child) => {
      const id = this.treeIndex.get(child.id) ?? child.id
      return { child, id, record: this.index.get(id) }
    })
    // Read every position before dropping anything at this level: a hidden
    // sibling that went first would stop counting as hidden for the next one.
    const indexes = removed.map(({ child, record }) =>
      record === undefined
        ? 0
        : this.visibleIndexAt(record.parent, child.index() ?? 0),
    )
    removed.forEach(({ child, id, record }, position) => {
      this.forget(child.id, id)
      if (record === undefined || record.hidden) return
      affected.add(id)
      patches.push({
        type: 'block-removed',
        block: id,
        parent: record.parent,
        index: indexes[position] ?? 0,
      })
    })
    for (const { child } of removed)
      this.projectSubtreeRemoval(child.id, patches, affected)
  }

  /** Drop a node's record and identity mapping, keeping visibility counts true. */
  private forget(tree: TreeID, id: BlockId): void {
    const record = this.index.get(id)
    if (record !== undefined) {
      if (record.hidden) this.countHidden(record.parent, -1)
      this.index.delete(id)
    }
    this.treeIndex.delete(tree)
    this.unresolved.delete(tree)
  }

  private projectMove(
    item: Extract<TreeDiffItem, { action: 'move' }>,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    const node = this.adapter.tree(this.doc).getNodeByID(item.target)
    // A node created and removed inside one batch is gone by now; the delete item
    // of the same batch cleans up the index instead of a snapshot that would throw.
    if (node === undefined || node.isDeleted()) return
    const oldParent =
      item.oldParent === undefined ? null : this.idForTree(item.oldParent)
    const parent =
      item.parent === undefined ? null : this.idForTree(item.parent)
    // Visibility of the state it left, from the parent it left: the record's own
    // flags may already have been written by the operation that moved it.
    const wasHidden = this.hiddenUnder(item.target, oldParent)
    const oldIndex = this.visibleIndexAt(
      oldParent,
      item.oldIndex,
      oldParent === parent ? item.target : undefined,
    )
    const record = this.indexNode(node, parent)
    if (wasHidden === record.hidden) {
      if (record.hidden) return
      affected.add(record.id)
      patches.push({
        type: 'block-moved',
        block: record.id,
        parent,
        index: this.visibleIndexAt(parent, item.index),
        oldParent,
        oldIndex,
      })
      return
    }

    // The node crossed the visible/hidden boundary, so it and every descendant
    // enter or leave the visible model.
    affected.add(record.id)
    if (record.hidden) {
      patches.push({
        type: 'block-removed',
        block: record.id,
        parent: oldParent,
        index: oldIndex,
      })
    } else {
      patches.push({
        type: 'block-inserted',
        block: this.buildSnapshot(record.id),
      })
    }
    this.projectSubtreeVisibility(item.target, record.hidden, patches, affected)
  }

  /**
   * Project a visibility change for the descendants of a node that moved across
   * the boundary: ancestors before descendants, and each level's visible
   * positions read before that level is flipped. A child that is already on the
   * target side is skipped with its own subtree (hiding is inherited, so its
   * children follow it).
   */
  private projectSubtreeVisibility(
    tree: TreeID,
    hidden: boolean,
    patches: ProjectionPatch[],
    affected: Set<BlockId>,
  ): void {
    const node = this.adapter.tree(this.doc).getNodeByID(tree)
    if (node === undefined) return
    const changing: Array<{ node: LoroTreeNode; record: BlockRecord }> = []
    for (const child of node.children() ?? []) {
      if (child.isDeleted()) continue
      const known = this.index.get(this.idForTree(child.id))
      if (known !== undefined && known.hidden === hidden) continue
      const record =
        known === undefined
          ? this.indexNode(child, this.idForTree(tree))
          : known
      changing.push({ node: child, record })
    }
    const indexes = changing.map(({ node: child, record }) =>
      hidden ? this.visibleIndexAt(record.parent, child.index() ?? 0) : 0,
    )
    changing.forEach(({ record }, position) => {
      this.setHidden(record, hidden)
      affected.add(record.id)
      patches.push(
        hidden
          ? {
              type: 'block-removed',
              block: record.id,
              parent: record.parent,
              index: indexes[position] ?? 0,
            }
          : { type: 'block-inserted', block: this.buildSnapshot(record.id) },
      )
    })
    for (const { node: child } of changing)
      this.projectSubtreeVisibility(child.id, hidden, patches, affected)
  }

  // -------------------------------------------------------------- apply one op

  private applyOperation(
    op: Operation,
    ctx: OpContext,
    affected: Set<BlockId>,
  ): void {
    switch (op.type) {
      case 'text-insert':
        this.applyTextInsert(op, ctx, affected)
        return
      case 'text-delete':
        this.applyTextDelete(op, ctx, affected)
        return
      case 'block-split':
        this.applyBlockSplit(op, ctx)
        return
      case 'block-join':
        this.applyBlockJoin(op, ctx)
        return
      case 'mark':
        this.applyMark(op, affected)
        return
      case 'unmark':
        this.applyUnmark(op, affected)
        return
      case 'block-add':
        this.applyBlockAdd(op)
        return
      case 'block-move':
        this.applyBlockMove(op)
        return
      case 'block-trash':
        this.applyBlockTrash(op)
        return
      case 'block-restore':
        this.applyBlockRestore(op)
        return
      case 'block-kind':
        this.applyBlockKind(op, ctx)
        return
      case 'block-attrs':
        this.applyBlockAttrs(op)
        return
      case 'reference-place':
        this.applyReferencePlace(op, affected)
        return
      case 'reference-remove':
        this.applyReferenceRemove(op)
        return
      case 'structured-field':
        this.applyStructuredField(op)
        return
    }
  }

  private checkBase(
    record: BlockRecord,
    base: CausalBase | undefined,
    text?: LoroText,
  ): void {
    if (base === undefined) return
    if (
      base.text !== undefined &&
      text !== undefined &&
      text.toString() !== base.text
    ) {
      throw new SessionRefusal(
        'stale-base',
        'block text no longer matches the causal baseline',
        {
          block: record.id,
          expected: base.text,
          actual: text.toString(),
        },
      )
    }
    if (base.kind !== undefined && record.kind !== base.kind) {
      throw new SessionRefusal(
        'stale-base',
        'block kind no longer matches the causal baseline',
        {
          block: record.id,
          expected: base.kind,
          actual: record.kind,
        },
      )
    }
  }

  private applyTextInsert(
    op: TextInsertOp,
    ctx: OpContext,
    affected: Set<BlockId>,
  ): void {
    const record = this.require(op.block)
    const text = this.textOf(record)
    this.checkBase(record, op.base ?? ctx.base, text)
    const index = this.resolveOffset(text, op.at)
    text.insert(index, op.text)
    affected.add(record.id)
  }

  private applyTextDelete(
    op: TextDeleteOp,
    ctx: OpContext,
    affected: Set<BlockId>,
  ): void {
    const record = this.require(op.block)
    const text = this.textOf(record)
    this.checkBase(record, op.base ?? ctx.base, text)
    if (op.at.space !== op.length.space) {
      throw new SessionRefusal(
        'space-mismatch',
        'offset and length use different coordinate spaces',
        {
          block: record.id,
        },
      )
    }
    const span = lengthToUtf16(text, { at: op.at, length: op.length })
    if (span === null) {
      throw new SessionRefusal(
        'offset-out-of-range',
        'deletion range is outside the block text',
        {
          block: record.id,
          at: op.at,
          length: op.length,
        },
      )
    }
    text.delete(span.start, span.end - span.start)
    affected.add(record.id)
  }

  private resolveOffset(text: LoroText, at: Offset): number {
    const index = toUtf16(text, at)
    if (index === null) {
      if (at.space === 'utf16' && at.index >= 0 && at.index <= text.length) {
        throw new SessionRefusal(
          'offset-splits-codepoint',
          'offset splits a Unicode code point',
          {
            at,
            text: text.toString(),
          },
        )
      }
      throw new SessionRefusal(
        'offset-out-of-range',
        'offset is outside the block text',
        {
          at,
          length: text.length,
        },
      )
    }
    return index
  }

  private applyBlockSplit(op: BlockSplitOp, ctx: OpContext): void {
    const { record, node } = this.requireNode(op.block)
    const text = this.textOf(record)
    this.checkBase(record, op.base ?? ctx.base, text)
    const index = this.resolveOffset(text, op.at)
    const parentNode = node.parent()
    const position = node.index() ?? 0
    const newId = op.newBlock ?? this.newBlockId()
    if (this.index.has(newId))
      throw new SessionRefusal('duplicate-id', `block ${newId} already exists`)
    const newNode =
      parentNode === undefined
        ? this.adapter.tree(this.doc).createNode(undefined, position + 1)
        : parentNode.createNode(position + 1)
    this.adapter.initializeBlock(this.doc, newNode, {
      id: newId,
      kind: record.kind,
      attrs: this.adapter.attrsSnapshot(this.doc, record.tree),
    })
    const suffix = text.sliceDelta(index, text.length)
    text.delete(index, text.length - index)
    const newText = this.adapter.text(this.doc, newNode.id)
    newText.applyDelta([{ retain: newText.length }, ...suffix])
    this.treeIndex.set(newNode.id, this.adapterId(newNode.id, newId))
    this.indexNode(newNode, record.parent)
  }

  /**
   * The identity a schema gave a node it has just initialized.
   *
   * The id the session allocated is the identity only for a schema that stores
   * one. A schema whose durable identity is the node itself (the canonical
   * Theorem schema: `SessionBlockId` IS the `TreeID`) does not write the id
   * anywhere, so the session must ask rather than assume -- otherwise a block
   * added here is known by a made-up id while the same block after a reopen is
   * known by its tree id, and the two never meet.
   */
  private adapterId(tree: TreeID, allocated: BlockId): BlockId {
    return this.adapter.durableIdOfTreeId(this.doc, tree) ?? allocated
  }

  private applyBlockJoin(op: BlockJoinOp, ctx: OpContext): void {
    const { record: source } = this.requireNode(op.block)
    const { record: target } = this.requireNode(op.into)
    if (source.id === target.id)
      throw new SessionRefusal('cycle', 'cannot join a block into itself')
    const sourceText = this.textOf(source)
    const targetText = this.textOf(target)
    this.checkBase(source, op.base ?? ctx.base, sourceText)
    // `applyDelta` is an edit delta: retain the target, then append the source.
    const combined: Delta<string>[] = [{ retain: targetText.length }]
    if (op.separator !== undefined && op.separator.length > 0)
      combined.push({ insert: op.separator })
    combined.push(...sourceText.toDelta())
    targetText.applyDelta(combined)
    // Removing the node is the operation; dropping its record is the tree-diff
    // projection's job (see `projectDelete`): only the projection sees the
    // removal, and only it knows the durable id and position to report. An apply
    // path may add or update index records so later operations in the same
    // transaction see a true index, but it never removes one.
    this.adapter.tree(this.doc).delete(source.tree)
  }

  private applyMark(op: MarkOp, affected: Set<BlockId>): void {
    if (op.mark === this.referenceKey()) {
      throw new SessionRefusal(
        'unknown-mark',
        'use reference-place for the reference mark',
      )
    }
    this.requireMark(op.mark)
    const record = this.require(op.block)
    const text = this.textOf(record)
    const span = rangeToUtf16(text, op.range)
    if (span === null) {
      throw new SessionRefusal(
        'offset-out-of-range',
        'mark range is outside the block text',
        {
          block: record.id,
        },
      )
    }
    if (span.end <= span.start)
      throw new SessionRefusal('empty-range', 'mark range is empty', {
        block: record.id,
      })
    text.mark({ start: span.start, end: span.end }, op.mark, op.value)
    affected.add(record.id)
  }

  private applyUnmark(op: UnmarkOp, affected: Set<BlockId>): void {
    this.requireMark(op.mark)
    const record = this.require(op.block)
    const text = this.textOf(record)
    const span = rangeToUtf16(text, op.range)
    if (span === null) {
      throw new SessionRefusal(
        'offset-out-of-range',
        'unmark range is invalid',
        { block: record.id },
      )
    }
    if (span.end <= span.start)
      throw new SessionRefusal('empty-range', 'unmark range is empty', {
        block: record.id,
      })
    text.unmark({ start: span.start, end: span.end }, op.mark)
    affected.add(record.id)
  }

  private applyBlockAdd(op: BlockAddOp): void {
    this.requireKind(op.kind)
    const id = op.id ?? this.newBlockId()
    if (this.index.has(id))
      throw new SessionRefusal('duplicate-id', `block ${id} already exists`)
    const tree = this.adapter.tree(this.doc)
    let node: LoroTreeNode
    if (op.parent === null) {
      const roots = this.childIds(null).length
      const index = op.index ?? roots
      if (index < 0 || index > roots) {
        throw new SessionRefusal('invalid-parent', 'root index out of range', {
          index,
        })
      }
      node = tree.createNode(undefined, this.physicalIndexAt(null, index))
    } else {
      const parent = this.requireNode(op.parent).node
      const children = this.childIds(op.parent).length
      const index = op.index ?? children
      if (index < 0 || index > children) {
        throw new SessionRefusal('invalid-parent', 'child index out of range', {
          index,
        })
      }
      node = parent.createNode(this.physicalIndexAt(op.parent, index))
    }
    this.adapter.initializeBlock(this.doc, node, {
      id,
      kind: op.kind,
      attrs: op.attrs,
    })
    if (op.text !== undefined && op.text.length > 0) {
      this.adapter.text(this.doc, node.id).insert(0, op.text)
    }
    this.treeIndex.set(node.id, this.adapterId(node.id, id))
    this.indexNode(node, op.parent)
  }

  private applyBlockMove(op: BlockMoveOp): void {
    const { record, node } = this.requireNode(op.block)
    const tree = this.adapter.tree(this.doc)
    if (op.parent === null) {
      const roots = this.childIds(null).length
      if (op.index < 0 || op.index > roots) {
        throw new SessionRefusal('invalid-parent', 'root index out of range', {
          index: op.index,
        })
      }
      tree.move(node.id, undefined, this.physicalIndexAt(null, op.index))
    } else {
      if (op.parent === record.id)
        throw new SessionRefusal('cycle', 'cannot move a block into itself')
      const subtree = new Set(this.subtreeIds(record.id))
      if (subtree.has(op.parent)) {
        throw new SessionRefusal(
          'cycle',
          'cannot move a block into its own subtree',
          {
            block: record.id,
            parent: op.parent,
          },
        )
      }
      const parent = this.requireNode(op.parent).node
      const children = this.childIds(op.parent).length
      if (op.index < 0 || op.index > children) {
        throw new SessionRefusal('invalid-parent', 'child index out of range', {
          index: op.index,
        })
      }
      tree.move(node.id, parent.id, this.physicalIndexAt(op.parent, op.index))
    }
    record.parent = op.parent
  }

  /**
   * The schema's parking root, when it declares one.
   *
   * `trashRoot` names the parking block by durable id and may create it on this
   * call, so the node is resolved from the index when it is already known and
   * otherwise from one root scan — the tree id is then remembered, which keeps
   * later parks O(1). A remembered id that no longer validates (an undo removed
   * the root, or the schema replaced it) falls back to that scan instead of
   * failing the park.
   */
  private trashRoot(): { block: BlockId; node: LoroTreeNode } | null {
    const block = this.adapter.trashRoot?.(this.doc) ?? null
    if (block === null) return null
    const tree = this.adapter.tree(this.doc)
    const attempt = (candidate: TreeID) => {
      const node = tree.getNodeByID(candidate)
      if (node === undefined || node.isDeleted()) return null
      if (this.idForTree(candidate) !== block) return null
      // The schema may have just created this root inside the caller's
      // transaction, before any diff reports it: index it now so the visible
      // model never sees a node it cannot describe.
      if (this.index.get(block) === undefined) {
        const parent = node.parent()
        this.indexNode(
          node,
          parent === undefined ? null : this.idForTree(parent.id),
        )
      }
      this.trashTree = candidate
      return { block, node }
    }

    const indexed = this.index.get(block)
    const fromIndex = indexed === undefined ? null : attempt(indexed.tree)
    if (fromIndex !== null) return fromIndex
    if (this.trashTree !== null && this.trashTree !== indexed?.tree) {
      const remembered = attempt(this.trashTree)
      if (remembered !== null) return remembered
    }
    // Only when nothing remembered validates: one root scan, not a scan per park.
    for (const node of tree.roots()) {
      const resolved = attempt(node.id)
      if (resolved !== null) return resolved
    }
    this.trashTree = null
    throw new SessionRefusal(
      'unknown-block',
      `schema names ${block} as its parking root but no such node exists`,
      { block },
    )
  }

  /** Whether `node` is inside the subtree rooted at `ancestor`. */
  private isDescendant(node: LoroTreeNode, ancestor: TreeID): boolean {
    let current = node.parent()
    while (current !== undefined) {
      if (current.id === ancestor) return true
      current = current.parent()
    }
    return false
  }

  private applyBlockTrash(op: BlockTrashOp): void {
    const { record, node } = this.requireNode(op.block)
    const trash = this.trashRoot()
    if (trash === null) {
      // Removal without a parking root; the projection drops the record, exactly
      // as it does for a join.
      this.adapter.tree(this.doc).delete(node.id)
      return
    }
    if (trash.block === record.id)
      throw new SessionRefusal('cycle', 'cannot trash the trash root')
    if (this.isDescendant(trash.node, record.tree))
      throw new SessionRefusal(
        'cycle',
        'cannot park a block above its own parking root',
        { block: record.id, trash: trash.block },
      )
    const children = (trash.node.children() ?? []).filter(
      (candidate) => !candidate.isDeleted(),
    ).length
    this.adapter.tree(this.doc).move(node.id, trash.node.id, children)
    // Keep the index true inside this transaction: later ops may target this
    // block, and the projection reads the state it left, not this record.
    record.parent = trash.block
    this.setHidden(record, this.hiddenUnder(record.tree, trash.block))
  }

  private applyBlockRestore(op: BlockRestoreOp): void {
    // A parked block is hidden, and restoring it is the point of this op.
    const record = this.parked(op.block)
    if (this.adapter.isHidden?.(this.doc, record.tree) === true)
      throw new SessionRefusal(
        'hidden-block',
        `block ${record.id} is schema bookkeeping, not a parked block`,
        { block: record.id },
      )
    // Resolved (not just declared) so a parking root the schema creates here is
    // indexed before any diff reports it.
    if (this.trashRoot() === null) {
      throw new SessionRefusal(
        'no-trash-root',
        'schema has no trash container; restore needs one',
        {
          block: record.id,
        },
      )
    }
    const node = this.adapter.tree(this.doc).getNodeByID(record.tree)
    if (node === undefined || node.isDeleted()) {
      throw new SessionRefusal(
        'deleted-block',
        'block is deleted; only undo can restore it',
        {
          block: record.id,
        },
      )
    }
    const tree = this.adapter.tree(this.doc)
    const parent = op.parent ?? null
    if (parent === null) {
      const roots = this.childIds(null).length
      tree.move(
        node.id,
        undefined,
        this.physicalIndexAt(null, op.index ?? roots),
      )
    } else {
      const parentNode = this.requireNode(parent).node
      tree.move(
        node.id,
        parentNode.id,
        this.physicalIndexAt(parent, op.index ?? this.childIds(parent).length),
      )
    }
    record.parent = parent
    this.setHidden(record, this.hiddenUnder(record.tree, parent))
  }

  private applyBlockKind(op: BlockKindOp, ctx: OpContext): void {
    this.requireKind(op.kind)
    const record = this.require(op.block)
    this.checkBase(record, op.base ?? ctx.base)
    this.adapter.setKind(this.doc, record.tree, op.kind)
    record.kind = op.kind
  }

  private applyBlockAttrs(op: BlockAttrsOp): void {
    const record = this.require(op.block)
    const allowlist = this.adapter.attrKeys
    for (const key of Object.keys(op.attrs)) {
      if (allowlist !== undefined && !allowlist.includes(key)) {
        throw new SessionRefusal(
          'unknown-attr',
          `attribute ${key} is not accepted by this schema`,
          {
            block: record.id,
            key,
          },
        )
      }
    }
    const attrs = this.adapter.attrs(this.doc, record.tree)
    for (const [key, value] of Object.entries(op.attrs))
      attrs.set(key, value as never)
  }

  private applyReferencePlace(
    op: ReferencePlaceOp,
    affected: Set<BlockId>,
  ): void {
    const record = this.require(op.block)
    const text = this.textOf(record)
    const span = rangeToUtf16(text, op.range)
    if (span === null || span.end <= span.start) {
      throw new SessionRefusal(
        'offset-out-of-range',
        'reference range is invalid',
        { block: record.id },
      )
    }
    text.mark(
      { start: span.start, end: span.end },
      this.referenceKey(),
      this.encodeReference(op.reference),
    )
    affected.add(record.id)
  }

  private applyReferenceRemove(op: ReferenceRemoveOp): void {
    const record = this.require(op.block)
    const text = this.textOf(record)
    const key = this.referenceKey()
    const spans = marksFromDelta(text.toDelta()).filter(
      (mark) =>
        mark.mark === key &&
        this.decodeReference(mark.value)?.id === op.referenceId,
    )
    if (spans.length === 0) {
      throw new SessionRefusal(
        'unknown-reference',
        `no reference ${op.referenceId} in block ${record.id}`,
        {
          block: record.id,
          referenceId: op.referenceId,
        },
      )
    }
    for (const span of spans)
      text.unmark({ start: span.start, end: span.end }, key)
  }

  private applyStructuredField(op: StructuredFieldOp): void {
    const record = this.require(op.block)
    const fields = this.adapter.structuredFields
    if (fields !== undefined && !fields.includes(op.field)) {
      throw new SessionRefusal(
        'unknown-field',
        `field ${op.field} is not declared by this schema`,
        {
          block: record.id,
          field: op.field,
        },
      )
    }
    this.adapter.attrs(this.doc, record.tree).set(op.field, op.value as never)
  }

  private requireKind(kind: string): void {
    const kinds = this.adapter.kinds
    if (kinds !== undefined && !kinds.includes(kind)) {
      throw new SessionRefusal(
        'unknown-kind',
        `kind ${kind} is not accepted by this schema`,
        { kind },
      )
    }
  }

  private requireMark(mark: string): void {
    if (this.adapter.marks.styles[mark] === undefined) {
      throw new SessionRefusal(
        'unknown-mark',
        `mark ${mark} is not configured`,
        { mark },
      )
    }
  }

  private referenceKey(): string {
    return this.adapter.marks.referenceKey ?? 'reference'
  }

  /** A reference as the schema stores a mark value, per its configuration. */
  private encodeReference(reference: Reference): unknown {
    return this.adapter.marks.referenceValue === 'json'
      ? JSON.stringify(reference)
      : { ...reference }
  }

  /**
   * A stored mark value back as a reference, or null when it is not one.
   *
   * The storage form is the schema's, so this accepts both: the object a
   * `'object'` schema stores, and the JSON text a `'json'` schema stores. A
   * reference is an object with a `type` and an `id`, and anything else (a bare
   * `true` from a mark some other client wrote) is not one.
   */
  private decodeReference(value: unknown): Reference | null {
    const parsed = typeof value === 'string' ? parseJson(value) : value
    return isReference(parsed) ? parsed : null
  }

  private newBlockId(): BlockId {
    return this.idFactory()
  }
}

function isReference(value: unknown): value is Reference {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    typeof (value as { id?: unknown }).id === 'string'
  )
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function peerIdLabel(doc: LoroDoc): string {
  const peer = (doc as unknown as { peerId?: unknown }).peerId
  return typeof peer === 'string' || typeof peer === 'number'
    ? String(peer)
    : 'local'
}
