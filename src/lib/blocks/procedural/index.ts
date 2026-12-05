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
  ProceduralWebGLRenderer,
  buildViewProjection,
  projectPoint,
} from './webgl-renderer'
export type { ProceduralRenderReceipt } from './webgl-renderer'
export { ProceduralWorld } from './world'
export type {
  ActivationOutcome,
  ExtensionEditPlan,
  PreparedExtensionHandle,
  ProceduralHandoffAdoption,
  ProceduralHandoffSnapshot,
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
