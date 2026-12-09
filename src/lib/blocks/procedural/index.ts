/**
 * Public entrypoint for `@theorem/procedural`: domain-independent TouchDesigner-
 * inspired procedural operator graph, WebGL2 depth-occluded architectural &
 * technical 3D renderer, explicit deterministic timing, pinned cables.gl signal
 * integration, dual-fence live authored-operator extension, reusable component
 * extraction, and durable package persistence.
 */
export * from './types'
export {
  cloneGeometry,
  createBoxGeometry,
  createCurveGeometry,
  createCylinderGeometry,
  createFrondGeometry,
  createGridGeometry,
  createHeightfieldGeometry,
  createLatheGeometry,
  createLayeredCanopyGeometry,
  createOrganicClusterGeometry,
  createParticulateFieldGeometry,
  createPointFieldGeometry,
  createSweptSurfaceGeometry,
  createWaterSurfaceGeometry,
  emptyGeometry,
  hexToRgb,
  instanceGeometry,
  mergeGeometry,
  summarizeGeometry,
  transformGeometry,
} from './geometry-ops'
export type {
  BoxGeometryParams,
  CylinderGeometryParams,
  FrondGeometryParams,
  GridGeometryParams,
  HeightfieldGeometryParams,
  LatheGeometryParams,
  LayeredCanopyGeometryParams,
  OrganicClusterGeometryParams,
  ParticulateFieldGeometryParams,
  SweptSurfaceGeometryParams,
  TransformParams,
  WaterSurfaceGeometryParams,
} from './geometry-ops'
export {
  CablesNodePool,
  MATH_HELPERS,
  compileAuthoredOperator,
  createBuiltinOperators,
  createOperatorContext,
} from './operators'
export {
  ProceduralPlayCanvasRenderer,
} from './playcanvas-renderer'
export type {
  ProceduralPlayCanvasRendererOptions,
  ProceduralPlayCanvasTelemetry,
  ProceduralPresentationMode,
} from './playcanvas-renderer'
export {
  computeFittedCameraOrbit,
  computeGeometryBounds,
} from './framing'
export type {
  AdaptiveOrbitFrameOptions,
  AdaptiveOrbitPose,
  SceneBounds3D,
} from './framing'
export {
  ProceduralStatePersistenceCoordinator,
  buildFreshSelectionBinding,
  computeProceduralPersistKey,
} from './state-persistence'
export type {
  FreshSelectionBinding,
  HydrateResult,
  PersistAttemptOutcome,
  PersistedSelectionIdentity,
  PersistedTimelineSnapshot,
  PersistenceStatusSnapshot,
  ProceduralPersistedSnapshotV1,
  ProceduralStateStore,
} from './state-persistence'
export {
  ProceduralWebGLRenderer,
  buildViewProjection,
  projectPoint,
} from './webgl-renderer'
export type { ProceduralRenderReceipt } from './webgl-renderer'
export {
  LocalMaximaTracker,
  advectParticles3D,
  applyOrderedBayerDither4x4,
  buildDecorativeDelaunayOverlay,
  compareSemanticProbes,
  computeAffineScalarField,
  computeSobel3x3,
  createFieldOperators,
  createSemanticProbe,
  delaunayTriangulate2D,
  evaluateLocalMaximaSequence,
  evaluateRecordedBandModulation,
  extractIsolineContour,
  sampleScalarField2D,
  solveAdvectionDiffusion2D,
  subdivideQuadtree,
  traceStreamlineCase,
} from './field-operators'
export type {
  AdvectParticlesSpec,
  BayerDitherOutput,
  BayerDitherSpec,
  DiffuseGridSpec,
  LocalMaximaFeature,
  LocalMaximaFrameInput,
  LocalMaximaFrameOutput,
  QuadtreeLeaf,
  QuadtreeSubdivisionSpec,
  RecordedBandModulationSpec,
  RecordedBandTrack,
  SobelGradientSample,
  StreamlineCaseInput,
  StreamlineOutput,
  StreamlinePoint,
} from './field-operators'
export { ProceduralWorld } from './world'
export type {
  ActivationOutcome,
  DurableBlobOwner,
  ExtensionEditPlan,
  PreparedExtensionHandle,
  ProceduralHandoffAdoption,
  ProceduralHandoffSnapshot,
  ViewPresentationState,
} from './world'
export { ProceduralStageView } from './workspace-ui'
export type {
  ProceduralStageViewProps,
  StageDirectHandle,
} from './workspace-ui'
export {
  ARTIFACT_THEMES,
  DEFAULT_LAYOUT_COMPOSITION,
  computeStageLayout,
  formatTimecode,
  relativeLuminanceHex,
  resolveContributionPlacement,
  resolveThemeTokens,
  wcagContrastHex,
} from './interaction-profile'
export type {
  ArtifactAppearanceState,
  ArtifactCompatiblePresenter,
  ArtifactContributionChoiceOption,
  ArtifactContributionDescriptor,
  ArtifactContributionKind,
  ArtifactContributionSchema,
  ArtifactContributionSurface,
  ArtifactDeclarativeField,
  ArtifactDispatchContext,
  ArtifactDispatchOutcome,
  ArtifactLayoutComposition,
  ArtifactPresenterContext,
  ArtifactThemeId,
  ArtifactThemeTokens,
  ContributionPlacementDecision,
  ContributionPlacementReport,
  ExclusionBox,
  StageLayoutMetrics,
} from './interaction-profile'
