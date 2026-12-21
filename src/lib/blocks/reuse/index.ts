// SOURCING: Public barrel for Theorem Block System 1.0 Gate Reuse
// (`BS-012`..`BS-017`, carbon-reuse-contract.md).
export * from './types'
export {
  REUSE_DEFAULT_MEMORY_LIMIT_BYTES,
  REUSE_DEFAULT_STACK_LIMIT_BYTES,
  REUSE_DEFAULT_TIMEOUT_MS,
  executeQuickJsFunction,
  getReuseQuickJs,
  inspectQuickJsModuleExports,
} from './quickjs-runner'
export type {
  QuickJsExecOptions,
  QuickJsInspectExportsResult,
  QuickJsRunResult,
} from './quickjs-runner'
export {
  executeRevisionHeadless,
  findInstantaneousCycle,
  validateCompositionGraph,
} from './executor'
export type {
  GraphValidationResult,
  HeadlessExecuteOptions,
  RevisionResolver,
} from './executor'
export {
  BlockReuseCatalog,
  createLocalStorageReuseAdapter,
  createMemoryReuseStorage,
} from './catalog'
export type {
  BlockReuseStorageAdapter,
  BlockReuseStorageSnapshot,
  InvocationReceipt,
} from './catalog'
export { admitProgram } from './admission'
export {
  applyStructuralOp,
  assertCompatibleSchemaWrite,
  diffCompositionDocs,
  mergeCompositions,
} from './merge'
export {
  createBlockReuseClient,
  getBlockReuseClient,
  setBlockReuseClientOverride,
} from './client'
export type { BlockReuseClient, BlockReuseClientOptions } from './client'
export { useBlockReuseStore } from './store'
export {
  BLOCKS_REUSE_OPERATE,
  BLOCKS_REUSE_OPERATIONS,
  answerBlockReuseRequest,
  blockReuseTurnOptions,
  useBlockReuseRequests,
} from './operations'
export type {
  BlockReuseOperationAnswer,
  BlockReuseOperationRequest,
} from './operations'
