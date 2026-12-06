/**
 * `@theorem/document-engine` -- Theorem's Document Engine 2.0 adapter.
 *
 * Three things live here, each with one authority behind it:
 *
 * - {@link TheoremSchemaAdapter}: the canonical Loro block schema (a `blocks`
 *   tree, `text:{TreeID}`, `attrs:{TreeID}`, identity = the TreeID, the
 *   `theorem.trash` parking node) addressed through `@theorem/loro-editorjs`.
 * - The registry projection (`markConfiguration`, `textStyle`, `descriptorFor`,
 *   ...): every mark, expansion, kind and field derived from the effective block
 *   registration the native route serves. Nothing in this package spells a mark
 *   key or a kind of its own.
 * - {@link TheoremDocumentSession}: a document opened over Documents v2, committed
 *   as incremental update bytes.
 *
 * `canonicalOutline` and `projectDocument` are the two reads: the canonical
 * outline a cross-runtime comparison sees, and the Editor.js blocks an editor
 * mounts -- including the opaque, read-only projection of a kind this build does
 * not declare.
 */
export { contentDigest, fromBase64, toBase64 } from './bytes.ts'
export { canonicalOutline } from './canonical.ts'
export type { BlockOutline, MarkRun } from './canonical.ts'
export { CAPTURED_REGISTRATION_PATH, capturedRegistration } from './captured.ts'
export { CHECKLIST_KIND } from './values.ts'
export { projectBlock, projectDocument } from './editorjs.ts'
export type { EditorJsBlock } from './editorjs.ts'
export {
  CHECKED_ATTR,
  DOCUMENT_SCHEMA,
  REFERENCE_MARK,
  attributeKeys,
  blockKinds,
  descriptorFor,
  fieldsFor,
  markConfiguration,
  markDefinitions,
  markKeys,
  referenceMark,
  shortcutTargets,
  textStyle,
  toolboxRows,
} from './registry.ts'
export type {
  BlockDescriptor,
  BlockField,
  BlockInlineTool,
  BlockRegistration,
  MarkDefinition,
  MarkExpand,
  TextStyleConfig,
} from './registry.ts'
export {
  checkedPosition,
  DocumentEngineRefusal,
  exactPosition,
  positionHeader,
} from './revision.ts'
export type { DocumentEngineRefusalCode, RevisionPosition } from './revision.ts'
export {
  ATTRS_PREFIX,
  BLOCKS_TREE,
  DEFAULT_KIND,
  KIND_ATTR,
  TEXT_PREFIX,
  THEOREM_SCHEMA_ID,
  TRASH_ATTR,
  TheoremSchemaAdapter,
  createTheoremSchemaAdapter,
} from './schema.ts'
export type {
  TheoremAdapterMetrics,
  TheoremSchemaAdapterOptions,
} from './schema.ts'
export { INBOUND_ORIGIN_PREFIX, TheoremDocumentSession } from './session.ts'
export type {
  CommitResult,
  HeldDocument,
  OpenTheoremDocumentOptions,
  TheoremDocumentsTransport,
} from './session.ts'
export {
  checkedFlags,
  encodeChecked,
  itemsValue,
  rowsGrid,
  scalarText,
  storedAttribute,
  textLines,
  typedAttribute,
} from './values.ts'
export type { FieldType } from './values.ts'
