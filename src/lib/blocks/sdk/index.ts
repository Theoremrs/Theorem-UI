// SOURCING: none: @theorem/sdk, the authoring layer for an artifact's objects:
// what a component is and what it is written down as (types), the state codec,
// the semantic operation and its one validated path (construction), gestures and
// the pointer/keyboard adapters that open them, the port contract a connection
// validates, portraits of durable saves and their reopen, the reference object
// the layer's own stories and tests build on, and the orchestration over all of
// it: the run a person watches and steers (`run.ts`), who has the wheel
// (`interaction.ts`), coupling motion and measurement (`coupled.ts`), the
// analysis of artifact state (`science.ts`), and the contract an adapter is
// written to (`adapters/contract.ts`).
//
// Everything on this entry is served to an App build as SOURCE
// (`app-library-sources.ts`), so this file may name only its own modules and its
// siblings: the engine libraries behind the adapter contract (`rapier.ts`,
// `three.ts`, `phaser.ts`) and the package reader (`package/zip.ts`'s `fflate`,
// `package/directory.ts`'s `node:fs`) are not exported, and they must not be —
// either would become every App's dependency. `index.test.ts` holds this entry to
// that, module by module.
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
export {
  NO_PARTICIPATION,
  bindMembers,
  bindWorld,
  sceneShape,
} from './participation'
export type {
  MemberOptions,
  SceneMember,
  SceneMembers,
  SceneShape,
  SceneWorld,
  ShapeOptions,
  StructuralState,
  WorldOptions,
} from './participation'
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
// The adapter CONTRACT, not the engines behind it.
export {
  ADAPTER_SCHEMA,
  keeps,
  modelView,
  objectAnchor,
  requireCapability,
} from './adapters/contract'
export type {
  AdapterCheckpoint,
  AdapterLimits,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  RendererAdapter,
  Sample,
  SampledState,
  Shape,
} from './adapters/contract'
export { RunCoordinator } from './run'
export type { Continuation, RunOptions, RunSupport, SeekOptions } from './run'
export { SharedControl } from './interaction'
export type {
  AgentStep,
  Answer,
  InteractionEnd,
  InteractionHolder,
  InteractionLease,
  Interruption,
  StepOutcome,
} from './interaction'
export { COUPLING_SCHEMA, Coupling, boundaryCounts } from './coupled'
export type {
  Boundary,
  CoupledInstrument,
  CoupledReading,
  CoupledStepper,
  CouplingOptions,
  SettledReading,
} from './coupled'
export {
  DEFAULT_TIMEOUT_MS,
  SCIENCE_LIMITS,
  SCIENCE_SCHEMA,
  Science,
  bindingOf,
  computeRequestOf,
  reopenAnalysis,
  stillBinds,
} from './science'
export type {
  AnalysisReceipt,
  AnalysisRequest,
  BrowserPython,
  ComputeReceiptView,
  ComputeRequestRecord,
  EnvironmentIdentity,
  EnvironmentSpec,
  JobView,
  OutputRef,
  ScienceBinding,
  ScienceInput,
  ScienceLimits,
  ScienceOptions,
  ScienceState,
  ScienceTarget,
  Submission,
} from './science'
// What this layer asks of a computation and of the page's Python: its own
// vocabulary, which `theorem/app-compute.ts` and `python/runner.ts` satisfy.
export type {
  ComputeOutput,
  ComputePort,
  PythonOutcome,
  PythonRequest,
} from './ports'
