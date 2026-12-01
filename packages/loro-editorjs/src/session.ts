import { UndoManager } from 'loro-crdt'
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
} from 'loro-crdt'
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
  ReferencePlaceOp,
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
  private readonly listeners = new Set<(batch: ProjectionBatch) => void>()
  private readonly peerLabel: string
  private readonly idFactory: () => BlockId
  private readonly undoManager: UndoManager | null
  private readonly unsubscribeDoc: () => void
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

  /** Root block ids in canonical order. */
  rootIds(): BlockId[] {
    return this.adapter
      .tree(this.doc)
      .roots()
      .filter((node) => !node.isDeleted())
      .map((node) => this.idForTree(node.id))
  }

  /** Direct children of a block (or root blocks when `parent` is null). */
  childIds(parent: BlockId | null): BlockId[] {
    if (parent === null) return this.rootIds()
    const record = this.require(parent)
    const node = this.adapter.tree(this.doc).getNodeByID(record.tree)
    const children = node?.children() ?? []
    return children
      .filter((child) => !child.isDeleted())
      .map((child) => this.idForTree(child.id))
  }

  /** Pre-order ids of a block and its descendants. */
  subtreeIds(id: BlockId): BlockId[] {
    const out: BlockId[] = []
    const walk = (current: BlockId) => {
      out.push(current)
      for (const child of this.childIds(current)) walk(child)
    }
    if (this.index.has(id)) walk(id)
    return out
  }

  parentOf(id: BlockId): BlockId | null {
    return this.index.get(id)?.parent ?? null
  }

  hasBlock(id: BlockId): boolean {
    return this.index.has(id)
  }

  blockIds(): BlockId[] {
    return [...this.index.keys()]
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
      for (const id of ids) {
        blocks.push(this.buildSnapshot(id))
        walk(this.childIds(id))
      }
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
    const record = this.index.get(id)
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
    if (!this.index.has(anchor.block)) return null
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
    if (known !== undefined) return known
    const adapterId = this.adapter.durableIdOfTreeId(this.doc, tree)
    if (adapterId === null) {
      this.metrics.unidentifiedNodes += 1
      this.treeIndex.set(tree, tree)
      return tree
    }
    this.treeIndex.set(tree, adapterId)
    return adapterId
  }

  private rebuildIndex(): void {
    this.metrics.indexScans += 1
    this.index.clear()
    this.treeIndex.clear()
    const walk = (parent: BlockId | null, nodes: readonly LoroTreeNode[]) => {
      for (const node of nodes) {
        if (node.isDeleted()) continue
        const id = this.idForTree(node.id)
        this.index.set(id, {
          id,
          tree: node.id,
          kind: this.adapter.kindOf(this.doc, node.id),
          parent,
        })
        walk(id, node.children() ?? [])
      }
    }
    walk(null, this.adapter.tree(this.doc).roots())
  }

  private buildSnapshot(id: BlockId): BlockSnapshot {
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
      index: node.index() ?? 0,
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
    if (record === undefined) return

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
        const id = this.idForTree(item.target)
        const parent =
          item.parent === undefined ? null : this.idForTree(item.parent)
        const kind = this.adapter.kindOf(this.doc, item.target)
        this.index.set(id, { id, tree: item.target, kind, parent })
        affected.add(id)
        patches.push({ type: 'block-inserted', block: this.buildSnapshot(id) })
        continue
      }
      if (item.action === 'delete') {
        const id = this.treeIndex.get(item.target) ?? item.target
        const record = this.index.get(id)
        this.index.delete(id)
        this.treeIndex.delete(item.target)
        affected.add(id)
        patches.push({
          type: 'block-removed',
          block: id,
          parent: record?.parent ?? null,
          index: item.oldIndex,
        })
        continue
      }
      const id = this.idForTree(item.target)
      const record = this.index.get(id)
      const oldParent = record?.parent ?? null
      const parent =
        item.parent === undefined ? null : this.idForTree(item.parent)
      if (record !== undefined) {
        record.parent = parent
        record.kind = this.adapter.kindOf(this.doc, item.target)
      } else {
        this.index.set(id, {
          id,
          tree: item.target,
          kind: this.adapter.kindOf(this.doc, item.target),
          parent,
        })
      }
      affected.add(id)
      patches.push({
        type: 'block-moved',
        block: id,
        parent,
        index: item.index,
        oldParent,
        oldIndex: item.oldIndex,
      })
    }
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
    this.treeIndex.set(newNode.id, newId)
    this.index.set(newId, {
      id: newId,
      tree: newNode.id,
      kind: record.kind,
      parent: record.parent,
    })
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
    this.adapter.tree(this.doc).delete(source.tree)
    this.index.delete(source.id)
    this.treeIndex.delete(source.tree)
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
      const roots = tree
        .roots()
        .filter((candidate) => !candidate.isDeleted()).length
      const index = op.index ?? roots
      if (index < 0 || index > roots) {
        throw new SessionRefusal('invalid-parent', 'root index out of range', {
          index,
        })
      }
      node = tree.createNode(undefined, index)
    } else {
      const parent = this.requireNode(op.parent).node
      const children = (parent.children() ?? []).filter(
        (candidate) => !candidate.isDeleted(),
      ).length
      const index = op.index ?? children
      if (index < 0 || index > children) {
        throw new SessionRefusal('invalid-parent', 'child index out of range', {
          index,
        })
      }
      node = parent.createNode(index)
    }
    this.adapter.initializeBlock(this.doc, node, {
      id,
      kind: op.kind,
      attrs: op.attrs,
    })
    if (op.text !== undefined && op.text.length > 0) {
      this.adapter.text(this.doc, node.id).insert(0, op.text)
    }
    this.treeIndex.set(node.id, id)
    this.index.set(id, { id, tree: node.id, kind: op.kind, parent: op.parent })
  }

  private applyBlockMove(op: BlockMoveOp): void {
    const { record, node } = this.requireNode(op.block)
    const tree = this.adapter.tree(this.doc)
    if (op.parent === null) {
      const roots = tree
        .roots()
        .filter((candidate) => !candidate.isDeleted()).length
      if (op.index < 0 || op.index > roots) {
        throw new SessionRefusal('invalid-parent', 'root index out of range', {
          index: op.index,
        })
      }
      tree.move(node.id, undefined, op.index)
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
      const children = (parent.children() ?? []).filter(
        (candidate) => !candidate.isDeleted(),
      ).length
      if (op.index < 0 || op.index > children) {
        throw new SessionRefusal('invalid-parent', 'child index out of range', {
          index: op.index,
        })
      }
      tree.move(node.id, parent.id, op.index)
    }
    record.parent = op.parent
  }

  private applyBlockTrash(op: BlockTrashOp): void {
    const { record, node } = this.requireNode(op.block)
    const trash = this.adapter.trashRoot?.(this.doc) ?? null
    if (trash === null) {
      this.adapter.tree(this.doc).delete(node.id)
      this.index.delete(record.id)
      this.treeIndex.delete(record.tree)
      return
    }
    if (trash === record.id)
      throw new SessionRefusal('cycle', 'cannot trash the trash root')
    const trashNode = this.requireNode(trash).node
    const children = (trashNode.children() ?? []).filter(
      (candidate) => !candidate.isDeleted(),
    ).length
    this.adapter.tree(this.doc).move(node.id, trashNode.id, children)
    record.parent = trash
  }

  private applyBlockRestore(op: BlockRestoreOp): void {
    const record = this.require(op.block)
    const trash = this.adapter.trashRoot?.(this.doc) ?? null
    if (trash === null) {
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
      const roots = tree
        .roots()
        .filter((candidate) => !candidate.isDeleted()).length
      tree.move(node.id, undefined, op.index ?? roots)
      record.parent = null
      return
    }
    const parentNode = this.requireNode(parent).node
    const children = (parentNode.children() ?? []).filter(
      (candidate) => !candidate.isDeleted(),
    ).length
    tree.move(node.id, parentNode.id, op.index ?? children)
    record.parent = parent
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
    text.mark({ start: span.start, end: span.end }, this.referenceKey(), {
      ...op.reference,
    })
    affected.add(record.id)
  }

  private applyReferenceRemove(op: ReferenceRemoveOp): void {
    const record = this.require(op.block)
    const text = this.textOf(record)
    const key = this.referenceKey()
    const spans = marksFromDelta(text.toDelta()).filter(
      (mark) =>
        mark.mark === key &&
        isReferenceValue(mark.value) &&
        (mark.value as { id?: unknown }).id === op.referenceId,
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

  private newBlockId(): BlockId {
    return this.idFactory()
  }
}

function isReferenceValue(value: unknown): value is { id?: unknown } {
  return typeof value === 'object' && value !== null
}

function peerIdLabel(doc: LoroDoc): string {
  const peer = (doc as unknown as { peerId?: unknown }).peerId
  return typeof peer === 'string' || typeof peer === 'number'
    ? String(peer)
    : 'local'
}
