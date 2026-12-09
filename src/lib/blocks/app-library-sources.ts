// SOURCING: Vite's `?raw` imports: each library of app-libraries.ts as its
// source text, for the App build (export.ts) to bundle into an App that
// imports it. A library's modules import each other as `./name`, with or
// without the extension; `index` is its entry.
import { APP_LIBRARIES } from './app-libraries'
import annotateCss from './annotate/annotate.css?raw'
import annotateAnchors from './annotate/anchors.ts?raw'
import annotateAnnotation from './annotate/annotation.tsx?raw'
import annotateClaim from './annotate/claim.tsx?raw'
import annotateEvidence from './annotate/evidence.ts?raw'
import annotateGlass from './annotate/glass.tsx?raw'
import annotateHooks from './annotate/hooks.ts?raw'
import annotateIndex from './annotate/index.ts?raw'
import annotateLayer from './annotate/layer.tsx?raw'
import annotateNote from './annotate/note.tsx?raw'
import annotatePaths from './annotate/paths.ts?raw'
import annotatePlace from './annotate/place.ts?raw'
import runtimeContext from './artifact-runtime/context.ts?raw'
import runtimeDigest from './artifact-runtime/digest.ts?raw'
import runtimeEvaluation from './artifact-runtime/evaluation.ts?raw'
import runtimeIndex from './artifact-runtime/index.ts?raw'
import runtimeOperations from './artifact-runtime/operations.ts?raw'
import runtimeSession from './artifact-runtime/session.ts?raw'
import runtimeTypes from './artifact-runtime/types.ts?raw'
import runtimeValues from './artifact-runtime/values.ts?raw'
import sdkContract from './sdk/adapters/contract.ts?raw'
import sdkActivation from './sdk/activation.ts?raw'
import sdkCodec from './sdk/codec.ts?raw'
import sdkComposition from './sdk/composition.ts?raw'
import sdkConstruction from './sdk/construction.ts?raw'
import sdkConstructionOps from './sdk/construction-ops.ts?raw'
import sdkCoupled from './sdk/coupled.ts?raw'
import sdkDurable from './sdk/durable.ts?raw'
import sdkCompare from './sdk/feedback/compare.ts?raw'
import sdkConnection from './sdk/feedback/connection.ts?raw'
import sdkEdit from './sdk/feedback/edit.ts?raw'
import sdkGrabbable from './sdk/feedback/grabbable.ts?raw'
import sdkMeasure from './sdk/feedback/measure.ts?raw'
import sdkGeometry from './sdk/geometry.ts?raw'
import sdkGesture from './sdk/gesture.ts?raw'
import sdkIndex from './sdk/index.ts?raw'
import sdkInput from './sdk/input.ts?raw'
import sdkInteraction from './sdk/interaction.ts?raw'
import sdkLiveCompute from './sdk/live-compute.ts?raw'
import sdkMass from './sdk/mass.ts?raw'
import sdkOperations from './sdk/operations.ts?raw'
import sdkParticipation from './sdk/participation.ts?raw'
import sdkPort from './sdk/port.ts?raw'
import sdkPorts from './sdk/ports.ts?raw'
import sdkPrepared from './sdk/prepared.ts?raw'
import sdkRefusal from './sdk/refusal.ts?raw'
import sdkRun from './sdk/run.ts?raw'
import sdkScience from './sdk/science.ts?raw'
import sdkSemantics from './sdk/semantics.ts?raw'
import sdkTypes from './sdk/types.ts?raw'
import spatialArrange from './spatial/arrange.ts?raw'
import spatialBits from './spatial/bits.ts?raw'
import spatialChromeCss from './spatial/chrome.css?raw'
import spatialChrome from './spatial/chrome.tsx?raw'
import spatialDossier from './spatial/dossier.tsx?raw'
import spatialDurable from './spatial/durable.ts?raw'
import spatialEngine from './spatial/engine.ts?raw'
import spatialForm from './spatial/form.ts?raw'
import spatialIndex from './spatial/index.ts?raw'
import spatialParts from './spatial/parts.ts?raw'
import spatialRoute from './spatial/route.ts?raw'
import spatialTimeline from './spatial/timeline.ts?raw'
import spatialTrace from './spatial/trace.ts?raw'
import spatialView from './spatial/view.ts?raw'
import cablesCoreBundle from '../../../packages/cables-runtime/dist/cables-core.mjs?raw'
import cablesIndex from './cables/index.ts?raw'
import lumaV10Bundle from '../../../packages/luma-v10/dist/luma-v10.mjs?raw'
import lumaFieldCompute from './luma/field-compute.ts?raw'
import lumaIndex from './luma/index.ts?raw'
import lumaSliceD from './luma/slice-d.ts?raw'
import playcanvasRuntimeBundle from '../../../packages/playcanvas-runtime/dist/playcanvas-2.24.3.min.mjs?raw'
import playcanvasIndex from './playcanvas/index.ts?raw'
import playcanvasProvider from './playcanvas/provider.ts?raw'
import playcanvasTypes from './playcanvas/types.ts?raw'
import textmodeRuntimeBundle from '../../../packages/textmode-runtime/dist/textmode-0.18.2.esm.js?raw'
import asciiAtlas from './ascii/atlas.ts?raw'
import asciiIndex from './ascii/index.ts?raw'
import asciiRenderer from './ascii/renderer.ts?raw'
import asciiTypes from './ascii/types.ts?raw'
import phaserExecution from './phaser/execution.ts?raw'
import phaserGame from './phaser/game.ts?raw'
import phaserIndex from './phaser/index.ts?raw'
import phaserRenderer from './phaser/renderer.ts?raw'
import proceduralMaterialHash from './procedural/material-hash.js?raw'
import proceduralMaterialContract from './procedural/material-contract.ts?raw'
import proceduralPointAggregate from './procedural/point-aggregate.ts?raw'
import proceduralVectorDrawing from './procedural/vector-drawing.ts?raw'
import proceduralVectorVisibility from './procedural/vector-visibility.ts?raw'
import proceduralTemporal from './procedural/temporal.ts?raw'
import proceduralOperatorProbe from './procedural/operator-probe.tsx?raw'
import proceduralDoubleTap from './procedural/double-tap.ts?raw'
import proceduralWorldSelection from './procedural/world-selection.ts?raw'
import proceduralFieldOperators from './procedural/field-operators.ts?raw'
import proceduralGraphComponent from './procedural/graph-component.ts?raw'
import proceduralLiveConstructionTemporal from './procedural/live-construction-temporal.ts?raw'
import proceduralGeometryOps from './procedural/geometry-ops.ts?raw'
import proceduralIndex from './procedural/index.ts?raw'
import proceduralInteractionProfile from './procedural/interaction-profile.ts?raw'
import proceduralOperators from './procedural/operators.ts?raw'
import proceduralPlaycanvasRenderer from './procedural/playcanvas-renderer.ts?raw'
import proceduralTypes from './procedural/types.ts?raw'
import proceduralWebglRenderer from './procedural/webgl-renderer.ts?raw'
import proceduralWorkspaceUi from './procedural/workspace-ui.tsx?raw'
import proceduralWorld from './procedural/world.ts?raw'
import rapierIndex from './rapier/index.ts?raw'
import sceneryBinding from './scenery/binding.ts?raw'
import sceneryCompare from './scenery/components/compare.ts?raw'
import sceneryConnect from './scenery/components/connect.ts?raw'
import sceneryControls from './scenery/components/controls.ts?raw'
import sceneryEdit from './scenery/components/edit.ts?raw'
import sceneryGrab from './scenery/components/grab.ts?raw'
import sceneryPaint from './scenery/components/paint.ts?raw'
import sceneryProbe from './scenery/components/probe.ts?raw'
import sceneryIndex from './scenery/index.ts?raw'
import sceneryInit from './scenery/init.ts?raw'
import sceneryLayout from './scenery/layout.ts?raw'
import sceneryRecipes from './scenery/recipes.ts?raw'
import sceneryRegistry from './scenery/registry.ts?raw'
import scenerySurface from './scenery/surface.tsx?raw'
import sceneryTimer from './scenery/timer.ts?raw'
import sceneryTransform from './scenery/transform.ts?raw'
import threeIndex from './three/index.ts?raw'
import uiCanvas from './ui/canvas.tsx?raw'
import uiControls from './ui/controls.tsx?raw'
import uiDock from './ui/dock.ts?raw'
import uiIndex from './ui/index.ts?raw'
import uiMount from './ui/mount.tsx?raw'
import uiObstacles from './ui/obstacles.ts?raw'
import uiPresentation from './ui/presentation.ts?raw'
import uiReach from './ui/reach.ts?raw'
import uiStageCss from './ui/stage.css?raw'
import uiStage from './ui/stage.tsx?raw'
import uiThemeCss from './ui/theme.css?raw'
import uiTheme from './ui/theme.tsx?raw'

const lumaAppV10Bridge = `export {
  luma,
  Buffer,
  Device,
  Shader,
  ComputePipeline,
  CommandEncoder,
  webgpuAdapter,
  webgl2Adapter,
  Computation,
  GPUGraph,
  CompiledGPUGraph,
  PreparedGPUGraphExecution,
  GPUCommandGraph,
  gpuGraph,
  GPUGraphReduction,
  GPUGraphGroupAggregation,
  validateGPUGraph,
  inspectGPUGraphCompilation,
  GPUGraphState,
  GPUCopyOperation,
  GPUExpressionOperation,
  GPUVector,
  GPUData,
  CPUData,
  CPUVector,
  makeGPUVectorFromCPUVector,
  makeCPUVectorFromGPUVector,
} from './luma-v10.mjs'
`

const cablesAppRuntimeBridge = `export { default, CABLES, Op, Patch } from './cables-core.mjs'
`

const playcanvasAppRuntimeBridge = `export {
  AppBase,
  AppOptions,
  BUFFER_DYNAMIC,
  BUFFER_STATIC,
  CULLFACE_NONE,
  CameraComponentSystem,
  Color,
  DEVICETYPE_WEBGL2,
  DEVICETYPE_WEBGPU,
  Entity,
  LightComponentSystem,
  Mat4,
  Mesh,
  MeshInstance,
  PRIMITIVE_LINES,
  PRIMITIVE_POINTS,
  PRIMITIVE_TRIANGLES,
  PROJECTION_ORTHOGRAPHIC,
  PROJECTION_PERSPECTIVE,
  Picker,
  Quat,
  RenderComponentSystem,
  SEMANTIC_COLOR,
  SEMANTIC_NORMAL,
  SEMANTIC_POSITION,
  StandardMaterial,
  TYPE_FLOAT32,
  Vec3,
  VertexBuffer,
  VertexFormat,
  WebglGraphicsDevice,
  WebgpuGraphicsDevice,
  createGraphicsDevice,
  version as PLAYCANVAS_VERSION,
} from './playcanvas-2.24.3.min.mjs'
`

const asciiAppRuntimeBridge = `export { textmode } from './textmode-0.18.2.esm.js'
`

/** Each library's modules by file name, with a subdirectory a path (`adapters/contract.ts`). */
export const librarySources: Record<string, Record<string, string>> = {
  '@theorem/annotate': {
    'annotate.css': annotateCss,
    'anchors.ts': annotateAnchors,
    'annotation.tsx': annotateAnnotation,
    'claim.tsx': annotateClaim,
    'evidence.ts': annotateEvidence,
    'glass.tsx': annotateGlass,
    'hooks.ts': annotateHooks,
    'index.ts': annotateIndex,
    'layer.tsx': annotateLayer,
    'note.tsx': annotateNote,
    'paths.ts': annotatePaths,
    'place.ts': annotatePlace,
  },
  '@theorem/ascii': {
    'atlas.ts': asciiAtlas,
    'index.ts': asciiIndex,
    'renderer.ts': asciiRenderer,
    'runtime.ts': asciiAppRuntimeBridge,
    'textmode-0.18.2.esm.js': textmodeRuntimeBundle,
    'types.ts': asciiTypes,
  },
  '@theorem/cables': {
    'cables-core.mjs': cablesCoreBundle,
    'index.ts': cablesIndex,
    'runtime.ts': cablesAppRuntimeBridge,
  },
  '@theorem/luma': {
    'field-compute.ts': lumaFieldCompute,
    'index.ts': lumaIndex,
    'luma-v10.mjs': lumaV10Bundle,
    'slice-d.ts': lumaSliceD,
    'v10.ts': lumaAppV10Bridge,
  },
  '@theorem/phaser': {
    'execution.ts': phaserExecution,
    'game.ts': phaserGame,
    'index.ts': phaserIndex,
    'renderer.ts': phaserRenderer,
  },
  '@theorem/playcanvas': {
    'index.ts': playcanvasIndex,
    'playcanvas-2.24.3.min.mjs': playcanvasRuntimeBundle,
    'provider.ts': playcanvasProvider,
    'runtime.ts': playcanvasAppRuntimeBridge,
    'types.ts': playcanvasTypes,
  },
  '@theorem/procedural': {
    'material-hash.js': proceduralMaterialHash,
    'material-contract.ts': proceduralMaterialContract,
    'point-aggregate.ts': proceduralPointAggregate,
    'vector-drawing.ts': proceduralVectorDrawing,
    'vector-visibility.ts': proceduralVectorVisibility,
    'temporal.ts': proceduralTemporal,
    'operator-probe.tsx': proceduralOperatorProbe,
    'double-tap.ts': proceduralDoubleTap,
    'world-selection.ts': proceduralWorldSelection,
    'field-operators.ts': proceduralFieldOperators,
    'graph-component.ts': proceduralGraphComponent,
    'live-construction-temporal.ts': proceduralLiveConstructionTemporal,
    'geometry-ops.ts': proceduralGeometryOps,
    'index.ts': proceduralIndex,
    'interaction-profile.ts': proceduralInteractionProfile,
    'operators.ts': proceduralOperators,
    'playcanvas-renderer.ts': proceduralPlaycanvasRenderer,
    'types.ts': proceduralTypes,
    'webgl-renderer.ts': proceduralWebglRenderer,
    'workspace-ui.tsx': proceduralWorkspaceUi,
    'world.ts': proceduralWorld,
  },
  '@theorem/rapier': {
    'index.ts': rapierIndex,
  },
  '@theorem/runtime': {
    'context.ts': runtimeContext,
    'digest.ts': runtimeDigest,
    'evaluation.ts': runtimeEvaluation,
    'index.ts': runtimeIndex,
    'operations.ts': runtimeOperations,
    'session.ts': runtimeSession,
    'types.ts': runtimeTypes,
    'values.ts': runtimeValues,
  },
  '@theorem/scenery': {
    'binding.ts': sceneryBinding,
    'components/compare.ts': sceneryCompare,
    'components/connect.ts': sceneryConnect,
    'components/controls.ts': sceneryControls,
    'components/edit.ts': sceneryEdit,
    'components/grab.ts': sceneryGrab,
    'components/paint.ts': sceneryPaint,
    'components/probe.ts': sceneryProbe,
    'index.ts': sceneryIndex,
    'init.ts': sceneryInit,
    'layout.ts': sceneryLayout,
    'recipes.ts': sceneryRecipes,
    'registry.ts': sceneryRegistry,
    'surface.tsx': scenerySurface,
    'timer.ts': sceneryTimer,
    'transform.ts': sceneryTransform,
  },
  '@theorem/sdk': {
    // The adapter CONTRACT only: the engines its implementations need
    // (`rapier.ts`, `three.ts`, `phaser.ts`) are not served, and neither is
    // `adapters/phaser-execution.ts`, which is a Phaser game — an App that wants
    // a world imports the library that carries the engine it chose.
    'adapters/contract.ts': sdkContract,
    'activation.ts': sdkActivation,
    'codec.ts': sdkCodec,
    'composition.ts': sdkComposition,
    'construction-ops.ts': sdkConstructionOps,
    'construction.ts': sdkConstruction,
    'coupled.ts': sdkCoupled,
    'durable.ts': sdkDurable,
    // The visible half of an operation, projected over the modules above.
    'feedback/compare.ts': sdkCompare,
    'feedback/connection.ts': sdkConnection,
    'feedback/edit.ts': sdkEdit,
    'feedback/grabbable.ts': sdkGrabbable,
    'feedback/measure.ts': sdkMeasure,
    'geometry.ts': sdkGeometry,
    'gesture.ts': sdkGesture,
    'index.ts': sdkIndex,
    'input.ts': sdkInput,
    'interaction.ts': sdkInteraction,
    'live-compute.ts': sdkLiveCompute,
    'mass.ts': sdkMass,
    'operations.ts': sdkOperations,
    'participation.ts': sdkParticipation,
    'port.ts': sdkPort,
    'ports.ts': sdkPorts,
    'prepared.ts': sdkPrepared,
    'refusal.ts': sdkRefusal,
    'run.ts': sdkRun,
    'science.ts': sdkScience,
    'semantics.ts': sdkSemantics,
    'types.ts': sdkTypes,
  },
  '@theorem/spatial': {
    'arrange.ts': spatialArrange,
    'bits.ts': spatialBits,
    'chrome.css': spatialChromeCss,
    'chrome.tsx': spatialChrome,
    'dossier.tsx': spatialDossier,
    'durable.ts': spatialDurable,
    'engine.ts': spatialEngine,
    'form.ts': spatialForm,
    'index.ts': spatialIndex,
    'parts.ts': spatialParts,
    'route.ts': spatialRoute,
    'timeline.ts': spatialTimeline,
    'trace.ts': spatialTrace,
    'view.ts': spatialView,
  },
  '@theorem/three': {
    'index.ts': threeIndex,
  },
  '@theorem/ui': {
    'canvas.tsx': uiCanvas,
    'controls.tsx': uiControls,
    'dock.ts': uiDock,
    'index.ts': uiIndex,
    'mount.tsx': uiMount,
    'obstacles.ts': uiObstacles,
    'presentation.ts': uiPresentation,
    'reach.ts': uiReach,
    'stage.css': uiStageCss,
    'stage.tsx': uiStage,
    'theme.css': uiThemeCss,
    'theme.tsx': uiTheme,
  },
}

/**
 * A library module by the path an import names, with its extension found. The
 * name is the module's own path inside the library, so a library may keep its
 * modules in subdirectories (`adapters/contract`) and its modules may import
 * them the way the files on disk do.
 */
export function libraryModule(
  library: string,
  name: string,
): { file: string; source: string } | undefined {
  const modules = librarySources[library]
  if (!modules) return undefined
  for (const file of [name, `${name}.ts`, `${name}.tsx`])
    if (Object.hasOwn(modules, file)) return { file, source: modules[file]! }
  return undefined
}

/**
 * A served module by the path a build names it with
 * (`@theorem/sdk/adapters/contract`), which is the library and the module path
 * inside it. Every place that reads a library module by path goes through this
 * one split, so a module in a subdirectory is found the same way wherever it is
 * resolved, loaded or digested.
 */
export function libraryModuleAt(
  path: string,
): { library: string; file: string; source: string } | undefined {
  for (const library of Object.keys(APP_LIBRARIES)) {
    if (!path.startsWith(`${library}/`)) continue
    const module = libraryModule(library, path.slice(library.length + 1))
    return module && { library, ...module }
  }
  return undefined
}
