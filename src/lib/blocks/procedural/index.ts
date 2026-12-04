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
export { ProceduralWorld } from './world'
export type {
  ActivationOutcome,
  ExtensionEditPlan,
  PreparedExtensionHandle,
} from './world'
export { ProceduralStageView } from './workspace-ui'
export type {
  ProceduralStageViewProps,
  StageDirectHandle,
} from './workspace-ui'
