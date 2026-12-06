/**
 * `@theorem/loro-editorjs` — a generic Loro ↔ Editor.js binding core.
 *
 * There is no Theorem import anywhere in this package (TR-B01): a consumer
 * supplies a {@link SchemaAdapter} that points at an existing Loro schema plus
 * an Editor.js instance, and gets one transactional edit path with affected-block
 * projection patches.
 */
export {
  applyTextDelta,
  computeMinimalTextDelta,
  fromUtf16,
  isUtf16Boundary,
  length as textLength,
  lengthToUtf16,
  offset,
  range,
  rangeToUtf16,
  snapToBoundary,
  toUtf16,
} from './coordinates.ts'
export type { IdentityOptions } from './identity.ts'
export { IdentityMap } from './identity.ts'

export {
  DEFAULT_KIND,
  PLAIN_ID_ATTR,
  PLAIN_KIND_ATTR,
  PlainLoroSchemaAdapter,
  createPlainSchemaAdapter,
  textStyleConfig,
} from './schema-adapter.ts'
export type {
  PlainSchemaAdapterOptions,
  SchemaAdapter,
} from './schema-adapter.ts'

export {
  LoroEditorSession,
  ORIGIN_LOCAL,
  ORIGIN_REMOTE,
  ORIGIN_SYSTEM,
  SessionRefusal,
  marksFromDelta,
} from './session.ts'
export type {
  CursorAnchor,
  RefusalCode,
  SessionOptions,
  SessionUndoOptions,
  TransactionResult,
} from './session.ts'

export {
  CHILDREN_ATTR,
  CHILDREN_CLASS,
  ChildrenRegions,
  destroyBridge,
} from './children.ts'
export type { CaretHandoff } from './children.ts'

export {
  EditorBridge,
  buildToolsConfig,
  createToolBindingSlot,
  normalizeChangePayload,
  patchBlockId,
  sanitizePastedText,
} from './bridge.ts'
export type {
  AdaptedToolRegistration,
  BeforeInputLike,
  BlockApiLike,
  BridgeMetrics,
  BridgeOptions,
  ChangeEventLike,
  ChildViewFactory,
  ChildViewRequest,
  CompositionLike,
  DropLike,
  EditorBlocksLike,
  EditorJsLike,
  InputLike,
  KeyLike,
  NativeBlockView,
  NativeToolRegistration,
  PasteLike,
  ToolBindingSlot,
} from './bridge.ts'

export { mountEditorJs } from './mount.ts'
export type { EditorJsFactory, MountOptions } from './mount.ts'

export {
  adaptTool,
  adaptedOperations,
  defineAdaptedTool,
  normalizeAdaptedData,
} from './tools/adapted-tool.ts'
export type {
  AdaptedConflict,
  AdaptedPayload,
  AdaptedToolHooks,
  AdaptedToolOptions,
  AdaptedToolRegistrationShape,
} from './tools/adapted-tool.ts'
export { NativeTool } from './tools/native-tool.ts'
export type { NativeToolConfig } from './tools/native-tool.ts'
export { ParagraphTool, paragraphTool } from './tools/paragraph-tool.ts'
export {
  caretOffset,
  caretOffsets,
  setCaretOffset,
  textOffsetWithin,
} from './tools/selection.ts'

export type {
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
  ContainerID,
  FrontiersItem,
  LoroDoc,
  LoroMap,
  LoroText,
  LoroTree,
  LoroTreeNode,
  MarkConfiguration,
  MarkOp,
  MarkRange,
  Offset,
  OffsetSpace,
  OpContext,
  Operation,
  OperationType,
  PatchSource,
  PeerID,
  PresentationId,
  ProjectionBatch,
  ProjectionPatch,
  Reference,
  ReferencePlaceOp,
  ReferenceRange,
  ReferenceRemoveOp,
  SessionMetrics,
  SessionSnapshot,
  StructuredFieldOp,
  StructuredFieldSpec,
  TextDeleteOp,
  TextDelta,
  TextInsertOp,
  TextLength,
  TextRange,
  TreeID,
  UnmarkOp,
  VersionVector,
} from './types.ts'
