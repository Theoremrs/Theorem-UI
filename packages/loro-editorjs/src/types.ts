import type {
  ContainerID,
  LoroDoc,
  LoroMap,
  LoroText,
  LoroTree,
  LoroTreeNode,
  PeerID,
  TreeID,
  VersionVector,
} from 'loro-crdt/base64'

/**
 * Canonical, adapter-owned durable block identity. It is never a presentation
 * id, an array index, block text or a freshly random id per mount.
 */
export type BlockId = string

/** Editor.js block id. Presentation only; never durable identity. */
export type PresentationId = string

/** Coordinate space of a text offset. `scalar` means Unicode scalar values. */
export type OffsetSpace = 'utf16' | 'scalar' | 'utf8'

/**
 * An offset with an explicit coordinate space. Operations never accept a bare
 * number: conversion happens once, at the session boundary.
 */
export interface Offset {
  readonly index: number
  readonly space: OffsetSpace
}

/** Start/end offsets, both in the same explicit coordinate space. */
export interface TextRange {
  readonly start: Offset
  readonly end: Offset
}

/** Deletion length in the same explicit coordinate space as `at`. */
export interface TextLength {
  readonly at: Offset
  readonly length: Offset
}

/**
 * A contiguous text change in UTF-16 units, relative to the text before it was
 * applied. UTF-16 is the presentation space because JS strings and the DOM are
 * UTF-16; inbound tool data is converted at the boundary.
 */
export interface TextDelta {
  readonly index: number
  readonly deleted: number
  readonly inserted: string
}

/** One typed reference over a span: the target, and where it is applied. */
export interface ReferenceRange {
  readonly start: number
  readonly end: number
  readonly reference: Reference
}

/** A mark range in UTF-16 units. */
export interface MarkRange {
  readonly start: number
  readonly end: number
  readonly mark: string
  readonly value: unknown
}

/**
 * Typed inline reference carried by the configured reference mark.
 */
export interface Reference {
  readonly type: string
  readonly id: string
  readonly [key: string]: unknown
}

/** One block as the model sees it. */
export interface BlockSnapshot {
  readonly id: BlockId
  readonly kind: string
  readonly text: string
  readonly marks: readonly MarkRange[]
  readonly attrs: Readonly<Record<string, unknown>>
  readonly parent: BlockId | null
  readonly index: number
}

/** A whole-document read. Hydration / explicit diagnostics only. */
export interface SessionSnapshot {
  readonly blocks: readonly BlockSnapshot[]
  readonly frontiers: readonly FrontiersItem[]
}

export interface FrontiersItem {
  readonly peer: PeerID
  readonly counter: number
}

/**
 * Projection patches are the only way presentation learns about model changes.
 * They always address affected blocks; there is no whole-document patch.
 */
export type ProjectionPatch =
  | {
      readonly type: 'text'
      readonly block: BlockId
      readonly text: string
      readonly delta: readonly TextDelta[]
    }
  | {
      readonly type: 'marks'
      readonly block: BlockId
      readonly marks: readonly MarkRange[]
    }
  | { readonly type: 'kind'; readonly block: BlockId; readonly kind: string }
  | {
      readonly type: 'attrs'
      readonly block: BlockId
      readonly attrs: Readonly<Record<string, unknown>>
      readonly changed: readonly string[]
    }
  | { readonly type: 'block-inserted'; readonly block: BlockSnapshot }
  | {
      readonly type: 'block-removed'
      readonly block: BlockId
      readonly parent: BlockId | null
      readonly index: number
    }
  | {
      readonly type: 'block-moved'
      readonly block: BlockId
      readonly parent: BlockId | null
      readonly index: number
      readonly oldParent: BlockId | null
      readonly oldIndex: number
    }

/** Where a batch of patches came from. Inbound sources never re-enter editing. */
export type PatchSource = 'local' | 'remote' | 'checkout'

export interface ProjectionBatch {
  readonly source: PatchSource
  readonly origin: string | null
  readonly patches: readonly ProjectionPatch[]
  readonly affected: readonly BlockId[]
}

/**
 * Origin and causal context carried by every operation.
 *
 * `origin` is a namespace (`local`, `remote`, `system`) and `group` names the
 * transaction group so one user gesture is one Loro commit and one undo step.
 */
export interface OpContext {
  readonly origin?: string
  readonly group?: string
  readonly peer?: string
  readonly base?: CausalBase
}

/**
 * The causal baseline an operation expects. The session verifies it before
 * applying, so a stale editor capture is refused instead of overwriting a
 * newer remote head.
 */
export interface CausalBase {
  readonly text?: string
  readonly kind?: string
  readonly version?: string
}

/** Mark configuration mirrored from the schema owner (Loro text style config). */
export interface MarkConfiguration {
  /** Loro `configTextStyle` map: allowed mark keys and expansion behavior. */
  readonly styles: Readonly<
    Record<string, { readonly expand: 'before' | 'after' | 'none' | 'both' }>
  >
  /** Attr key used for typed inline references (default `reference`). */
  readonly referenceKey?: string
  /**
   * How a reference's payload is stored in that mark's value.
   *
   * `'object'` (the default) stores the reference itself, which is the whole
   * payload in one Loro mark value. `'json'` stores it serialized as a JSON
   * string, for a schema whose mark values are scalars: the canonical Theorem
   * read path keeps string-valued marks and reads any other value as bare
   * presence, so an object there would keep the mark and lose the target.
   *
   * The encoding is the schema's, not the caller's: a caller always hands over
   * a {@link Reference}, and reads one back through {@link referencesOf}.
   */
  readonly referenceValue?: 'object' | 'json'
}

/** Text edit operations. Offsets always carry their coordinate space. */
export interface TextInsertOp {
  readonly type: 'text-insert'
  readonly block: BlockId
  readonly at: Offset
  readonly text: string
  readonly base?: CausalBase
}

export interface TextDeleteOp {
  readonly type: 'text-delete'
  readonly block: BlockId
  readonly at: Offset
  readonly length: Offset
  readonly base?: CausalBase
}

/** Split one block in two at an explicit offset; identity is caller-supplied. */
export interface BlockSplitOp {
  readonly type: 'block-split'
  readonly block: BlockId
  readonly at: Offset
  readonly newBlock?: BlockId
  readonly base?: CausalBase
}

/** Append one block's content into another, then remove the source. */
export interface BlockJoinOp {
  readonly type: 'block-join'
  readonly block: BlockId
  readonly into: BlockId
  readonly separator?: string
  readonly base?: CausalBase
}

export interface MarkOp {
  readonly type: 'mark'
  readonly block: BlockId
  readonly range: TextRange
  readonly mark: string
  readonly value: unknown
}

export interface UnmarkOp {
  readonly type: 'unmark'
  readonly block: BlockId
  readonly range: TextRange
  readonly mark: string
}

export interface BlockAddOp {
  readonly type: 'block-add'
  readonly id?: BlockId
  readonly parent: BlockId | null
  readonly index?: number
  readonly kind: string
  readonly text?: string
  readonly attrs?: Readonly<Record<string, unknown>>
}

export interface BlockMoveOp {
  readonly type: 'block-move'
  readonly block: BlockId
  readonly parent: BlockId | null
  readonly index: number
}

export interface BlockTrashOp {
  readonly type: 'block-trash'
  readonly block: BlockId
}

export interface BlockRestoreOp {
  readonly type: 'block-restore'
  readonly block: BlockId
  readonly parent?: BlockId | null
  readonly index?: number
}

export interface BlockKindOp {
  readonly type: 'block-kind'
  readonly block: BlockId
  readonly kind: string
  readonly base?: CausalBase
}

export interface BlockAttrsOp {
  readonly type: 'block-attrs'
  readonly block: BlockId
  readonly attrs: Readonly<Record<string, unknown>>
}

export interface ReferencePlaceOp {
  readonly type: 'reference-place'
  readonly block: BlockId
  readonly range: TextRange
  readonly reference: Reference
}

export interface ReferenceRemoveOp {
  readonly type: 'reference-remove'
  readonly block: BlockId
  readonly referenceId: string
}

export interface StructuredFieldOp {
  readonly type: 'structured-field'
  readonly block: BlockId
  readonly field: string
  readonly value: unknown
}

/** The transactional operation vocabulary (spec §6.1). */
export type Operation =
  | TextInsertOp
  | TextDeleteOp
  | BlockSplitOp
  | BlockJoinOp
  | MarkOp
  | UnmarkOp
  | BlockAddOp
  | BlockMoveOp
  | BlockTrashOp
  | BlockRestoreOp
  | BlockKindOp
  | BlockAttrsOp
  | ReferencePlaceOp
  | ReferenceRemoveOp
  | StructuredFieldOp

export type OperationType = Operation['type']

/**
 * Fine-grained model statistics. Whole-document reads are counted explicitly so
 * tests can assert they do not grow on ordinary edit or remote-patch paths.
 */
export interface SessionMetrics {
  /** Whole-document snapshot reads (hydration, explicit diagnostics). */
  fullSnapshots: number
  /** Bounded single-block reads (adapted-tool baselines, diagnostics). */
  blockSnapshots: number
  /** Index scans (identity/kind/topology rebuilds). */
  indexScans: number
  /**
   * Sibling walks spent translating between visible and container positions.
   * Zero for a schema that hides nothing, so a hidden-sibling walk on a hot path
   * becomes a failing test instead of a review opinion.
   */
  siblingScans: number
  /** Committed local transactions. */
  transactions: number
  /** Operations applied across all transactions. */
  operations: number
  /** Remote update imports. */
  imports: number
  /** Projection batches emitted. */
  batches: number
  /** Projection patches emitted. */
  patches: number
  /** Undo/redo invocations. */
  undo: number
  redo: number
  /** Nodes seen in the model that the adapter could not identify. */
  unidentifiedNodes: number
}

/** Structured-field allowlist entry. */
export interface StructuredFieldSpec {
  readonly field: string
  readonly kind?: string
}

export type {
  ContainerID,
  LoroDoc,
  LoroMap,
  LoroText,
  LoroTree,
  LoroTreeNode,
  PeerID,
  TreeID,
  VersionVector,
}
