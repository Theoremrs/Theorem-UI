// SOURCING: none: @theorem/sdk, the authoring layer for an artifact's objects:
// what a component is and what it is written down as (types), the state codec,
// the semantic operation and its one validated path (construction), gestures and
// the pointer/keyboard adapters that open them, the port contract a connection
// validates, portraits of durable saves and their reopen, and the reference
// object the layer's own stories and tests build on.
//
// Everything durable here is a projection: operations are registered in
// @theorem/runtime's own `Operations`, a save is a run in the artifact store, a
// subject is @theorem/runtime's. What is new — the gesture transaction, the
// codec, the object's identity over its view — has small seams of its own.
export * from './types'
export { readState, writeState } from './codec'
export type {
  CodecRefusal,
  OpaqueCodec,
  StateCodec,
  StateMigration,
  StateRead,
  StoredState,
} from './codec'
export {
  CONSTRUCTION_TARGET,
  OBJECT_SCOPE,
  checkPreconditions,
  isArtifactLevel,
  isEffect,
  scopeOf,
  semanticDescriptor,
} from './operations'
export type {
  AppliedScene,
  Change,
  DeclaredDependency,
  DefinitionSummary,
  Entry,
  OperationScope,
  Outcome,
  Precondition,
  Preview,
  Receipt,
  SceneEdit,
  SceneView,
  SemanticCall,
  SemanticOperation,
  SemanticOperationDescriptor,
  SemanticRequest,
} from './operations'
export { Refused, reasonOf, refusalReason, refuse } from './refusal'
export type { Reason } from './refusal'
export { Construction } from './construction'
export type {
  ConstructionOptions,
  DurableTombstone,
  Resolution,
  RestoredObject,
  Tombstone,
  UndoEntry,
  UndoResult,
} from './construction'
export {
  CONSTRUCTION_ACTS,
  CONSTRUCTION_CREATE,
  CONSTRUCTION_DELETE,
  CONSTRUCTION_DUPLICATE,
  CONSTRUCTION_EXTRACT,
  createObject,
  defineConstructionOperations,
  deleteObject,
  duplicateObject,
  extractSelection,
} from './construction-ops'
export type { DuplicateArgs, ExtractArgs } from './construction-ops'
export { applyPrepared, conflictOf, forkOf, forkRun, prepare } from './prepared'
export type {
  Conflict,
  ConflictChange,
  Preparation,
  PreparedAct,
  PreparedEdit,
  PreparedOutcome,
} from './prepared'
export { GESTURE_SCHEMA, Gesture, beginGesture } from './gesture'
export type {
  GestureEnd,
  GestureOptions,
  GestureRecord,
  GestureSample,
} from './gesture'
export {
  announcements,
  discoverOperations,
  focusAfterLoss,
  perform,
  projectSemantics,
} from './semantics'
export type {
  AccessibilityProjection,
  Announcement,
  ProjectionOptions,
  SemanticNode,
  SemanticRelationship,
} from './semantics'
export { arrowStep, attachDrag, attachNudge } from './input'
export type {
  Drag,
  DragOptions,
  Keys,
  NudgeOptions,
  PointerPoint,
} from './input'
export { checkConnection, connectionVerdict, writerConflicts } from './port'
export type { PortVerdict, WriterConflict } from './port'
export { compositionVerdict, projectComposition, stepId } from './composition'
export type {
  AppOperationKind,
  CompositionConnectionPlan,
  CompositionGap,
  CompositionInputPlan,
  CompositionInputRecord,
  CompositionMode,
  CompositionPlan,
  CompositionPort,
  CompositionProjection,
  CompositionRecord,
  CompositionVerdict,
  CompositionWorld,
  ConversionPlan,
  ConversionRecord,
  DataConnectionRecord,
  OperationTargetRecord,
  ProgramTriggerRecord,
  StepPortRecord,
  StepRecord,
  TriggerRecord,
} from './composition'
export {
  CONSTRUCTION_DOMAIN,
  CONSTRUCTION_SCHEMA,
  DurableConstruction,
  constructionRun,
  reopenConstruction,
  snapshotOf,
} from './durable'
export type {
  ConstructionSnapshot,
  DurableStore,
  PersistenceStatus,
  Reopened,
  ResumePoint,
  SaveReceipt,
  SavedObservation,
} from './durable'
export {
  MASS_BOUNDS,
  MASS_DEFINITION,
  MASS_MOVE,
  massCodec,
  massMove,
  place,
} from './mass'
export type { MassState, Point } from './mass'
