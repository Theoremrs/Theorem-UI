// The composer's read of the effective block registration, without the
// Document Engine package's Loro-backed barrel. The registry and value helpers
// are runtime-independent; only their types are shared with the SDK.
export { capturedRegistration } from '../../../packages/document-engine/src/captured.ts'
export {
  CHECKED_ATTR,
  descriptorFor,
  markDefinitions,
} from '../../../packages/document-engine/src/registry.ts'
export {
  checkedFlags,
  textLines,
} from '../../../packages/document-engine/src/values.ts'
export type {
  BlockDescriptor,
  BlockRegistration,
  MarkDefinition,
} from '../../../packages/document-engine/src/registry.ts'
