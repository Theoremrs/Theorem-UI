// SOURCING: none: @theorem/sdk, the authoring layer for an artifact's objects:
// what a component is and what it is written down as (types), the state codec,
// the semantic operation and its one validated path (construction) and the acts
// it offers (construction-ops), gestures and the pointer/keyboard adapters that
// open them, the port contract a connection validates, portraits of durable
// saves and their reopen, the boundary a staged edit is activated at
// (activation), the reference object the layer's own stories and tests build on,
// the visible half of an operation (feedback), and the orchestration over all of
// it: the run a person watches and steers (`run.ts`), who has the wheel
// (`interaction.ts`), coupling motion and measurement (`coupled.ts`), the
// analysis of artifact state (`science.ts`), and the contract an adapter is
// written to (`adapters/contract.ts`).
//
// Everything on this entry is served to an App build as SOURCE
// (`app-library-sources.ts`), so this file may name only its own modules, the
// sibling libraries it is checked with (`@theorem/annotate`, whose shapes the
// ports repeat rather than import) and `@theorem/runtime`.
//
// Everything durable here is a projection: operations are registered in
// @theorem/runtime's own `Operations`, a save is a run in the artifact store, a
// subject is @theorem/runtime's. What is new — the gesture transaction, the
// codec, the object's identity over its view — has small seams of its own.
//
// Two things are deliberately NOT here: an adapter that names an engine
// (`adapters/phaser-execution.ts` imports `phaser`, as `rapier.ts` and
// `three.ts` do), and the package reader (`package/*`, which imports `fflate`
// and `node:fs`). Either would be every App's dependency. `index.test.ts` holds
// this entry to that, module by module.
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
  CONSTRUCTION_CONNECT,
  CONSTRUCTION_CREATE,
  CONSTRUCTION_DELETE,
  CONSTRUCTION_DISCONNECT,
  CONSTRUCTION_DUPLICATE,
  CONSTRUCTION_EXTRACT,
  connectObjects,
  createObject,
  defineConstructionOperations,
  deleteObject,
  disconnectObjects,
  duplicateObject,
  extractSelection,
} from './construction-ops'
export type {
  ConnectionArgs,
  DuplicateArgs,
  ExtractArgs,
} from './construction-ops'
export { applyPrepared, conflictOf, forkOf, forkRun, prepare } from './prepared'
export type {
  Conflict,
  ConflictChange,
  Preparation,
  PreparedAct,
  PreparedEdit,
  PreparedOutcome,
} from './prepared'
// The boundary a staged edit is activated at against a runtime that kept
// running: preserved at an unchanged basis, an explicit fork once the model
// moved, a retired runtime's callback refused, and a boundary input counted
// once (AC-08).
export { Activation } from './activation'
export type {
  ActivationBasis,
  ActivationOptions,
  ActivationOutcome,
  BoundaryInput,
  Held,
  Preserved,
  RuntimePort,
} from './activation'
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
export {
  BUILTIN_PORT_CONVERTERS,
  checkConnection,
  connectionVerdict,
  hasInstantaneousCycle,
  writerConflicts,
} from './port'
export type { PortConverter, PortVerdict, WriterConflict } from './port'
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
  RENDER_LIMITS,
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
  RendererHealth,
  RendererRecovery,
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
// The visible half of an operation: what an object LOOKS like while a person
// acts on it, and what a reading means once it is taken. Each is a projection
// over an authority above — the gesture and the semantic node (`grabbable`), the
// port verdicts and the connect act (`connection`), a run's own observations
// (`measure`), two readings (`compare`), the preview and the undo (`edit`) — so
// an author reaches for one of these instead of inventing a button.
export { GRAB_ENTRY, GrabFeedback, grabbable } from './feedback/grabbable'
export type {
  GrabConstraint,
  GrabFeedbackOptions,
  GrabLook,
  GrabPhase,
} from './feedback/grabbable'
export { ConnectionPoint, connectionPoint } from './feedback/connection'
export type {
  Attachment,
  ConnectionCandidate,
  ConnectionCommit,
  ConnectionLook,
  ConnectionPointOptions,
} from './feedback/connection'
export {
  MEASUREMENT_SCHEMA,
  MeasurementInstrument,
  digestOfMeasurement,
  format,
  instrument,
} from './feedback/measure'
export type {
  InstrumentDeclaration,
  InstrumentLook,
  Measurement,
  ReadingSite,
  RunView,
  SamplingState,
  SeriesReading,
} from './feedback/measure'
export { COMPARISON_SCHEMA, Comparison, comparison } from './feedback/compare'
export type {
  ComparedSide,
  ComparisonLook,
  Difference,
  SideName,
} from './feedback/compare'
export { EditFeedback, editable } from './feedback/edit'
export type {
  EditFeedbackOptions,
  EditPreview,
  EditResult,
  EditUndo,
} from './feedback/edit'
// What this layer asks of a computation and of the page's Python: its own
// vocabulary, which `theorem/app-compute.ts` and `python/runner.ts` satisfy.
// The evidence binding a reading is kept under is here for the same reason: the
// annotation layer satisfies it structurally, without an App that measures
// carrying the annotation library's components and packages.
export type {
  Assumption,
  ComputeOutput,
  ComputePort,
  Derivation,
  Evidence,
  EvidenceBinding,
  PythonOutcome,
  PythonRequest,
} from './ports'
// Live Computation 1.0 orchestration over existing Construction / Run / Port /
// Activation / Science / Durable owners (LC-AC-01, 04-12, 15-16).
export {
  AsyncComputationCoordinator,
  CPU_QUADRATIC_CAPABILITIES,
  CPU_QUADRATIC_ENGINE,
  CPU_QUADRATIC_LIMITS,
  CpuQuadraticExecution,
  DurableAssetEffectLedger,
  LIVE_COMPUTE_SCHEMA,
  MultiViewWorldHost,
  PreparedActivationCoordinator,
  QUADRATIC_DEF_ID,
  QUADRATIC_RESET_OP,
  QUADRATIC_SET_ALPHA_OP,
  QUADRATIC_SET_POSITION_OP,
  QUADRATIC_STEP_OP,
  TypedPortGraph,
  compileReusableMeasurement,
  createLiveConstruction,
  createQuadraticDefinition,
  evaluateQuadraticGradient,
  evaluateQuadraticObjective,
  registerQuadraticOperations,
  stepQuadraticCpu,
  validateQuadraticProblem,
} from './live-compute'
export type {
  ActivateBuildResult,
  BoundComputationRecord,
  CapabilityReadiness,
  ComputationEvidenceRef,
  DurableAssetRecord,
  LiveCapabilityDescriptor,
  LiveViewProjection,
  OwnedResourceEntry,
  PrepareBuildRequest,
  PrepareBuildResult,
  PreparedObserverSlot,
  QuadraticProblem,
  QuadraticWorldState,
  ReusableComponentEntry,
  SettledEffectRecord,
  TypedConnectOutcome,
  TypedConnectRequest,
  TypedPortEdge,
  TypedPortSpec,
} from './live-compute'
export {
  GEOMETRY_SCHEMA,
  convertLength,
  createCantileverBeamSpecimen,
  createSmilodonStudySpecimen,
  deriveBinaryGlb,
  measureBoundingExtent,
  measureLandmarkDistance,
  measureThreePointAngle,
  packageNativeGeometry,
} from './geometry'
export type {
  GeometricLandmark,
  GeometricMeasurementReceipt,
  LengthUnit,
  NativeGeometrySpecimen,
  Vec3,
} from './geometry'
