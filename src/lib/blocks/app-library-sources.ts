// SOURCING: Vite's `?raw` imports: each library of app-libraries.ts as its
// source text, for the App build (export.ts) to bundle into an App that
// imports it. A library's modules import each other as `./name`, with or
// without the extension; `index` is its entry.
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
import sdkCodec from './sdk/codec.ts?raw'
import sdkComposition from './sdk/composition.ts?raw'
import sdkConstruction from './sdk/construction.ts?raw'
import sdkConstructionOps from './sdk/construction-ops.ts?raw'
import sdkDurable from './sdk/durable.ts?raw'
import sdkGesture from './sdk/gesture.ts?raw'
import sdkIndex from './sdk/index.ts?raw'
import sdkInput from './sdk/input.ts?raw'
import sdkMass from './sdk/mass.ts?raw'
import sdkOperations from './sdk/operations.ts?raw'
import sdkPort from './sdk/port.ts?raw'
import sdkPrepared from './sdk/prepared.ts?raw'
import sdkRefusal from './sdk/refusal.ts?raw'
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

/** Each library's modules by file name. */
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
  '@theorem/sdk': {
    'codec.ts': sdkCodec,
    'composition.ts': sdkComposition,
    'construction-ops.ts': sdkConstructionOps,
    'construction.ts': sdkConstruction,
    'durable.ts': sdkDurable,
    'gesture.ts': sdkGesture,
    'index.ts': sdkIndex,
    'input.ts': sdkInput,
    'mass.ts': sdkMass,
    'operations.ts': sdkOperations,
    'port.ts': sdkPort,
    'prepared.ts': sdkPrepared,
    'refusal.ts': sdkRefusal,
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

/** A library module by the path an import names, with its extension found. */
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
