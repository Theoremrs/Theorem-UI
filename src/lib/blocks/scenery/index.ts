/**
 * Public entrypoint for `@theorem/scenery`: real `scenerystack@3.0.0` surface,
 * canonical subject binding/reconciliation, coordinate transform, shared UI
 * timer, provenance registry, and all 6 rendered direct-manipulation components.
 */
export {
  SCENERY_DEPENDENCY_INTEGRITY,
  SCENERY_DEPENDENCY_NAME,
  SCENERY_DEPENDENCY_VERSION,
  SCENERY_MODULE_IDS,
  ensureSceneryRealm,
  ensureSilentAudioContextFallback,
} from './init'
export type { SceneryRealmState } from './init'

export {
  SCENERY_CONTROL_TOKENS,
  computeClearFrameRect,
  computeSceneryChromeInsets,
  controlTargetHeight,
  detectSurfaceDarkTheme,
  findComposerRect,
  isDarkCssColor,
  placeSceneryOverlay,
  rectOverlapArea,
  rectsOverlap,
  sceneryBreakpoint,
} from './layout'
export type {
  PlaceSceneryOverlayOptions,
  PlacedSceneryOverlay,
  SceneryBreakpoint,
  SceneryChromeInsets,
  SceneryControlTokens,
  SceneryOverlayAnchor,
  SceneryRect,
} from './layout'

export {
  attachNodeToDisplay,
  detachNodeFromDisplay,
  markInstanceDisposed,
  readSceneryIntegration,
  readSceneryResources,
  registerDisplayInstance,
  registerInputListenerInstance,
  registerNodeInstance,
  registerOwnedResource,
  registerSceneryBinding,
  updateBindingFeedback,
} from './registry'
export type {
  SceneryBindingRecord,
  SceneryInstanceCategory,
  SceneryInstanceRecord,
  SceneryPrimitiveRole,
  SceneryRegistrySnapshot,
  SceneryResourceRecord,
  SceneryResourceType,
} from './registry'

export { acquireUiTimer, readUiTimerStats, tickUiTimerForTest } from './timer'
export type { UiTimerHandle } from './timer'

export { SceneTransform } from './transform'
export type {
  SceneFitSubjectOptions,
  SceneTransformOptions,
  ScreenToWorldMatrix,
} from './transform'

export {
  ScenerySurface,
  mountSceneryDisplay,
  useScenerySurface,
} from './surface'
export type {
  ScenerySurfaceHandle,
  ScenerySurfaceOptions,
  ScenerySurfaceProps,
} from './surface'

export { bindScenerySubject, reconcileScenerySubjects } from './binding'
export type {
  AnchorWriter,
  BindScenerySubjectOptions,
  ReconcileScenerySubjectsOptions,
  ScenerySubjectBinding,
  ScenerySubjectReconciler,
} from './binding'

// 1. Grab & Vector Handle (role: 'grab')
export {
  SceneryGrabHandle,
  SceneryVectorHandle,
  createSceneryGrabHandle,
  createSceneryVectorHandle,
} from './components/grab'
export type {
  GrabPoint,
  SceneryGrabHandleInstance,
  SceneryGrabHandleOptions,
  SceneryGrabHandleProps,
  SceneryVectorHandleInstance,
  SceneryVectorHandleOptions,
  SceneryVectorHandleProps,
} from './components/grab'

// 2. Region Brush / Grid Painting (role: 'paint')
export {
  SceneryRegionBrush,
  cellsCoveredBySegment,
  createSceneryRegionBrush,
} from './components/paint'
export type {
  GridCell,
  PaintStrokePoint,
  SceneryRegionBrushInstance,
  SceneryRegionBrushOptions,
  SceneryRegionBrushProps,
} from './components/paint'

// 3. Port & Relationship Connection (role: 'connect')
export { SceneryConnection, createSceneryConnection } from './components/connect'
export type {
  PortPosition,
  SceneryConnectionInstance,
  SceneryConnectionOptions,
  SceneryConnectionProps,
} from './components/connect'

// 4. Probe / Measurement Gate (role: 'probe')
export { SceneryProbeGate, createSceneryProbeGate } from './components/probe'
export type {
  ProbePosition,
  SceneryProbeGateInstance,
  SceneryProbeGateOptions,
  SceneryProbeGateProps,
} from './components/probe'

// 5. Outcome Comparison & Baseline Keep (role: 'compare')
export {
  SceneryCompareKeep,
  createSceneryCompareKeep,
} from './components/compare'
export type {
  SceneryCompareKeepInstance,
  SceneryCompareKeepOptions,
  SceneryCompareKeepProps,
} from './components/compare'

// 6. Structural Edit Controls (role: 'edit')
export {
  SceneryStructuralEdit,
  createSceneryStructuralEdit,
} from './components/edit'
export type {
  SceneryStructuralEditInstance,
  SceneryStructuralEditOptions,
  SceneryStructuralEditProps,
  StructuralCreateSpec,
} from './components/edit'

// 7. Shared screen-sized controls & contextual action bar
export {
  SceneryActionBar,
  createSceneryActionBar,
  createSceneryActionButton,
} from './components/controls'
export type {
  SceneryActionBarDisclosureSpec,
  SceneryActionBarInstance,
  SceneryActionBarOptions,
  SceneryActionBarProps,
  SceneryActionBarUndoSpec,
  SceneryActionBarUpdate,
  SceneryActionButtonInstance,
  SceneryActionButtonOptions,
  SceneryActionSpec,
  SceneryButtonEmphasis,
  SceneryButtonIcon,
} from './components/controls'

// Author recipes
export { SCENERY_RECIPES } from './recipes'
export type { SceneryRecipe } from './recipes'
