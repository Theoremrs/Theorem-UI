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
  createGridGeometry,
  createPointFieldGeometry,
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
  GridGeometryParams,
  TransformParams,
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
  ProceduralWebGLRenderer,
  buildViewProjection,
  projectPoint,
} from './webgl-renderer'
export type { ProceduralRenderReceipt } from './webgl-renderer'
export {
  LocalMaximaTracker,
  applyOrderedBayerDither4x4,
  buildDecorativeDelaunayOverlay,
  computeAffineScalarField,
  computeSobel3x3,
  createFieldOperators,
  delaunayTriangulate2D,
  evaluateLocalMaximaSequence,
  evaluateRecordedBandModulation,
  extractIsolineContour,
  subdivideQuadtree,
  traceStreamlineCase,
} from './field-operators'
export type {
  BayerDitherOutput,
  BayerDitherSpec,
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

export { materialSha256 } from './material-contract'
export * from './point-aggregate'
export * from './vector-drawing'
export * from './temporal'
export { extractGraphComponent } from './graph-component'
export type { ComponentExtraction } from './graph-component'
