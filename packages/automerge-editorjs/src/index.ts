// SOURCING: none - the package's public surface.
export { isOrderKey, orderKeyBetween } from './fractional.ts'
export {
  PAGE_FORMAT,
  PAGE_SCHEMA_VERSION,
  actorFor,
  blockView,
  createBlock,
  createPage,
  editText,
  loadPage,
  marksOf,
  moveBlock,
  outline,
  restoreBlock,
  scalar,
  setAttr,
  setKind,
  setMark,
  sortedJson,
  summary,
  trashBlock,
  type BlockView,
  type MarkExpand,
  type MarkSpan,
  type NewBlock,
  type PageBlockRecord,
  type PageDocument,
  type PageOutline,
  type PageRoot,
  type Placement,
} from './page.ts'
export {
  PageSession,
  decodeHeads,
  encodeHeads,
  type Origin,
  type PageChange,
} from './session.ts'
export { fromElement, markEdits, normalize, textEdit, toHtml, type MarkEdit, type ParsedText } from './html.ts'
export { CodeTool, DividerTool, HeadingTool, QuoteTool, UnknownBlockTool, kindForTool, literalTool, toolFor } from './tools.ts'
export type { EditorTool } from './tools.ts'
export {
  mountPage,
  type EditorFactory,
  type EditorLike,
  type MountPageOptions,
  type PageBinding,
} from './binding.ts'
export {
  DeferredPage,
  DeferredPageError,
  PROJECTION_FORMAT,
  cursorOf,
  editorBlock,
  editorBlocks,
  projectPage,
  type EditorBlock,
  type Hydration,
  type HydrationRelation,
  type PageProjection,
  type ProjectedBlock,
} from './projection.ts'
export { type DeferredPageState } from './projection.ts'
export {
  PageEditError,
  checkAttrs,
  conversionFor,
  pageCapabilities,
  type KindCapability,
  type KindConversion,
  type KindField,
  type PageCapabilities,
  type RegistrationLike,
} from './capabilities.ts'
export { MARK_KEYS } from './html.ts'
