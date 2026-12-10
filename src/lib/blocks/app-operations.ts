// SOURCING: Theorem's client operations (theorem-surface-contracts
// client_operation: a page declares operations in `clientOperations` on its
// send, each becomes a tool of the turn, a call streams a `client_operation`
// part in state `pending`, and the page answers with a
// `client-operation-receipt` command through @theoremharness/sdk's
// chat.runs.command), as Kit's operations use them (lib/kit/operations.ts);
// @tanstack/react-query's MutationObserver retries a receipt that failed to
// post. What the operations are is this app's: the agent asks the page to
// check an App, because the compiler and the sandbox are in the page.
import type { ThreadMessage } from '@assistant-ui/react'
import { MutationObserver, QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ObservableForm } from '@/lib/notebooks/forms'
import type { ObservableNotebook } from '@/lib/notebooks/forms'
import { appDocumentFor } from '@/lib/theorem/apps'
import type { AppSnapshot } from '@/lib/theorem/apps'
import { hasStatus, mutate, theorem } from '@/lib/theorem/client'
import { MAX_RUN_MS, inspectApp } from './app-inspect'
import type { AppInspection } from './app-inspect'
import { canonicalJson, digestBytes } from './artifact-runtime'
import {
  libraryDeclarations,
  theoremAppDeclarations,
} from './check/theorem-app.generated'
import { runningApp, runningApps } from './running-apps'
import { call } from './sandbox/protocol'
import type {
  ControlState,
  LiveConstructionAction,
  LiveConstructionResult,
  Rpc,
  SandboxMethods,
} from './sandbox/protocol'

/** The operation that checks an App, as the turn's tool `app__check`. */
export const APP_CHECK = 'app.check'
/** The operation that reads and changes a running App's named controls, as `app__control`. */
export const APP_CONTROL = 'app.control'
/** What `app.check` with `library` calls the declarations of `window.theorem` itself. */
export const BRIDGE_LIBRARY = 'window.theorem'

/** The largest App a check is given, as the server allows one to be. */
const MAX_HTML = 1024 * 1024

/**
 * The operations every turn declares so the agent can reach the page's
 * compiler: what each does, and the schema of its arguments.
 */
export const APP_OPERATIONS = [
  {
    name: APP_CHECK,
    // One operation for both, since a send admits sixteen and Kit, the face,
    // the workbench and the present one take the rest (client-surface.ts).
    description:
      "Builds and checks an App in the browser (`html`, `artifact`, or `documentId`). Returns build/type/runtime diagnostics, text, and `outline`. `design: true` checks light/dark layout; `picture: true` adds an image. Pass `library` to read declarations: window.theorem, @theorem/procedural, @theorem/playcanvas, @theorem/ascii, @theorem/scenery, @theorem/sdk, @theorem/luma, @theorem/cables, @theorem/ui, @theorem/runtime, @theorem/annotate, @theorem/rapier, @theorem/three, @theorem/phaser, @theorem/spatial.",
    effect: 'read',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        html: {
          type: 'string',
          minLength: 1,
          maxLength: MAX_HTML,
          description: 'A complete App document to check as a draft.',
        },
        artifact: {
          type: 'object',
          description:
            'An artifact in another form, as write_app takes it, to check as a draft.',
        },
        documentId: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description:
            'A published App, checked as it is saved now. For a notebook, `visible` is added when the person has that revision open: what their open view shows, apart from the hidden run.',
        },
        runMs: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_RUN_MS,
          description:
            'How long to run the App and listen for errors. 0 builds and checks types without running it. Default 1500; for a notebook, the run ends once every cell settles, at most 5000. `started` says whether the page ran; a notebook\'s `cells` say which showed a value, failed, or were still `pending` when the run ended, which is not seen yet rather than failed.',
        },
        picture: {
          type: 'boolean',
          description:
            "Also return an approximate image reconstruction. It omits the App's fonts and is not a browser screenshot. Only a model that reads images is shown it.",
        },
        design: {
          type: 'boolean',
          description:
            'Collect live sandbox DOM geometry and styles in the light and the dark theme, then return design issues: each rule, status and authority with what was measured and expected once, how many elements have it, where (source place, else selector) and, when found in only one theme, `schemes`; plus pass/fail counts per scheme and coverage. Requires runMs > 0; defaults to false.',
        },
        library: {
          type: 'string',
          minLength: 1,
          maxLength: 100,
          description:
            'Read declarations instead of checking: window.theorem, @theorem/procedural, @theorem/playcanvas, @theorem/ascii, @theorem/scenery, @theorem/sdk, @theorem/luma, @theorem/cables, @theorem/ui, @theorem/runtime, @theorem/annotate, @theorem/rapier, @theorem/three, @theorem/phaser, or @theorem/spatial.',
        },
        file: {
          type: 'string',
          minLength: 1,
          maxLength: 100,
          description:
            "With library: one declaration file its listing names (such as operations.d.ts), or '*' to read all files in one call (capped at 96 KB).",
        },
        files: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 100 },
          maxItems: 40,
          description:
            "With library: read multiple declaration files in a single call (or ['*'] for all files up to 96 KB) instead of one call per file.",
        },
        packet: {
          type: 'string',
          enum: ['procedural-3d', 'scenery-2d', 'compute-luma'],
          description:
            'Return a single compact, version-bound capability packet (exact verified APIs, composable primitives, and runnable skeleton) for the target artifact class instead of paging through raw .d.ts files.',
        },
      },
    },
  },
  {
    name: APP_CONTROL,
    description:
      "Reads and changes a running App on screen. Control actions: `list`, `set`, `invoke` (`theorem.controls.register` / @theorem/ui `control`). Live construction actions for running `@theorem/procedural` worlds: `world.inspect`, `world.set_params` (supports `expectedRevision`/`expectedBindingRevision`/`writeSet`/`operationKey`), `world.prepare` (dual-fence extension plan), `world.activate` (`preparedId`, optional `operationKey`; preserves unrelated human edits, returns `conflict` on overlap), `world.cancel_prepared`, `world.extract_component`, `world.install_component`. Pass `documentId` when multiple Apps are open.",
    effect: 'presentation',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'list',
            'set',
            'invoke',
            'world.inspect',
            'world.set_params',
            'world.prepare',
            'world.activate',
            'world.cancel_prepared',
            'world.extract_component',
            'world.install_component',
          ],
        },
        documentId: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'The saved App, when more than one is running.',
        },
        name: {
          type: 'string',
          minLength: 1,
          maxLength: 200,
          description: 'With set/invoke: control name; with world.extract_component: component name.',
        },
        value: { description: "With set: the new value, of the control's kind." },
        nodeId: { type: 'string', minLength: 1, maxLength: 200 },
        params: { type: 'object' },
        label: { type: 'string', maxLength: 200 },
        expectedRevision: { type: 'integer', minimum: 0 },
        expectedBindingRevision: { type: 'string', maxLength: 200 },
        writeSet: { type: 'array', items: { type: 'string' } },
        operationKey: { type: 'string', maxLength: 200 },
        legacyMode: { type: 'boolean' },
        plan: { type: 'object' },
        preparedId: { type: 'string', minLength: 1, maxLength: 200 },
        opType: { type: 'string', minLength: 1, maxLength: 200 },
        description: { type: 'string', maxLength: 500 },
        version: { type: 'string', maxLength: 64 },
        component: { type: 'object' },
      },
    },
  },
] as const

/** A library's declaration files as the App check reads them, by file name. */
const declarationsOf = (library: string): Record<string, string> | undefined =>
  library === BRIDGE_LIBRARY
    ? theoremAppDeclarations
    : Object.hasOwn(libraryDeclarations, library)
      ? libraryDeclarations[library]
      : undefined

const MAX_BATCH_DECLARATION_BYTES = 96 * 1024

export type CapabilityPacketId = 'procedural-3d' | 'scenery-2d' | 'compute-luma'

/** Compact version-bound capability packet stamped with the live declaration digest. */
export interface AppCapabilityPacket {
  readonly packet: CapabilityPacketId
  readonly libraries: ReadonlyArray<string>
  readonly digest: string
  readonly summary: string
  readonly contract: string
}

const CAPABILITY_PACKET_SPECS: Record<
  CapabilityPacketId,
  {
    readonly libraries: ReadonlyArray<string>
    readonly summary: string
    readonly contract: string
  }
> = {
  'procedural-3d': {
    libraries: ['@theorem/procedural', '@theorem/playcanvas', '@theorem/ascii'],
    summary:
      'Composable 3D procedural DAG + PlayCanvas 2.24.3 atmospheric/underwater depth-lit renderer + Raster ASCII/Semantic Glyphs + direct handles + semantic probes + host chrome insets.',
    contract: [
      'Imports: `ProceduralWorld`, `ProceduralStageView` (and types `AuthoredOperatorSpec`, `StageDirectHandle`) from `@theorem/procedural`.',
      'Built-in ops: `time.clock` (out `time`), `camera.orbit` (params `{ target:[x,y,z], radius, elevation, startAngleDeg, angularSpeedDeg, fovDeg }`), `render.lineScene` (params `{ backgroundColor, lineBrightness, pointScale, atmosphere:{ sunElevationDeg, sunAzimuthDeg, sunColor, skyZenithColor, skyHorizonColor, groundBounceColor, fogColor, fogDensity, edgeAlphaScale, groundShadowY, shadowStrength, waterSurfaceY, depthAttenuation, depthTintColor, causticIntensity, causticScale, causticPhase } }`), `geom.merge`.',
      'Visual construction (`ctx.geometry` inside `AuthoredOperatorSpec.source`): `heightfield({ id, width, depth, segmentsX, segmentsZ, heightAt, lowColor, highColor, steepColor })`, `waterSurface({ id, width, depth, center, time, waveAmplitude, flowDirection, deepColor, shallowColor, crestColor })`, `lathe({ id, profile:[[r,y]...], center, fillColor, specular })`, `frond({ id, base, height, width, yaw, lean, sway, time, flowVector, baseColor, tipColor })`, `layeredCanopy({ id, base, height, tiers, bladesPerTier, bladeLength, sway, time, flowVector, stemColor, baseColor, tipColor })`, `particulateField({ id, boundsMin, boundsMax, count, time, velocityAt, streakLength, colorA, colorB, alpha })`, `sweptSurface({ id, spine, crossSection, fillColor })`, `organicCluster({ id, center, count, spreadX, spreadY, spreadZ, radiusMin, radiusMax, colorA, colorB })`, `box`, `cylinder`, `curve`, `pointField`, `merge`.',
      'Computational fields (`ctx.field`): `advectParticles({ id, seeds, velocityAt, time, steps, dt, slowColor, fastColor })` -> `{ geometry, meanSpeed, maxSpeed }`; `diffuseGrid({ id, width, height, bounds, initial, velocityAt, sourceAt, diffusivity, steps, units, provenance })` -> `{ field, min, max, mean }`; `sampleField(field, x, z)` -> `{ value, gx, gz }`; `contour`, `sobel`, `streamline`.',
      'Semantic probes (`ctx.semantic`): `probe({ id, label, value, unit, provenance, uncertainty, position, metadata })`, `compare(baseline, current)`. Keep `id` / `groupId` on meshes matching semantic probe `id` so clicking picks that object cleanly.',
      'Stage, 2-stage progressive live construction & chrome awareness: `<ProceduralStageView world={world} autoPlay resolveHandles={(_ev, w) => StageDirectHandle[]} />` owns lighting, orbit/pan/zoom, picking, ASCII/Glyphs toggle, Artifact Dock, and persistence. For rich worlds, publish a fast ~60–90 line Stage 1 `write_app(..., stage="provisional")` foundation first (explicit hex `backgroundColor` in `render.lineScene`, terrain/seabed/massing, atmosphere/lighting, camera) so an interactive 3D canvas mounts quickly, then enrich in Stage 2 via `patch_app` (standby swap with state handoff, omitting `stage`) or `app__control` (`world.prepare`+`world.activate`). Any custom HTML overlay MUST offset from host chrome with `var(--theorem-chrome-left, 16px)`, `var(--theorem-chrome-top, 16px)`, `var(--theorem-chrome-bottom, 16px)` so it never hides behind the sidebar or composer.',
      'Follow-up edits: inspect live state with `app__control({ action: "world.inspect" })` and tweak live parameters/graphs with `world.set_params` / `world.prepare`+`world.activate`, or use `read_app({ documentId, outlineOnly: true })` / `read_app({ documentId, query: "..." })` before targeted `patch_app`.',
    ].join('\n'),
  },
  'scenery-2d': {
    libraries: ['@theorem/scenery', '@theorem/sdk'],
    summary:
      '2D direct-manipulation SceneryStack 3.0.0 stage + @theorem/sdk Construction/operations with zero sliders, cohesive Theorem controls, and host chrome safe-area awareness.',
    contract: [
      'Imports: `ScenerySurface`, `SceneryGrabHandle`, `createSceneryActionBar`, `createSceneryProbeGate`, `createSceneryCompareKeep` from `@theorem/scenery`; `Construction`, `MASS_DEFINITION`, `massMove`, `instrument` from `@theorem/sdk`; `Bounds2`, `Vector2` from `scenerystack/dot`; `Shape` from `scenerystack/kite` (NOT `Geometry`); `Circle`, `Node`, `Path`, `Rectangle`, `Text` from `scenerystack/scenery`.',
      'Construction: `c.instantiate({ id, definition: { id: DEF.id, version: DEF.version }, args })` — pass `args` (passed to `DEF.initial(args)`), NEVER `state`.',
      'Transforms, 2-stage progressive delivery & Chrome Safe Area: pass an explicit hex `backgroundColor` on `<ScenerySurface />` early so the live streaming stage, host Liquid Glass, and control pills adapt immediately; call `surface.transform.fitSubject(bounds, { padding: 28, exclusions: surface.exclusions })`; place any Scenery screen-space readout inside `surface.clearRect` (e.g. `x = surface.clearRect.x + 12`, `y = surface.clearRect.y + 12`) and pair `top: var(--theorem-chrome-top, 16px)` with `left: var(--theorem-chrome-left, 16px)` on any HTML overlay so titles NEVER overlap `< Show conversation` or disappear behind the floating sidebar/composer! Convert domain `(x,y)` with `surface.transform.modelToViewXY(x, y)` inside `surface.transform.subscribe(redraw)`.',
    ].join('\n'),
  },
  'compute-luma': {
    libraries: ['@theorem/luma', '@theorem/procedural'],
    summary:
      'Pinned @luma.gl/*@10.0.0 WebGPU compute (Buffer, Computation, LumaAffineFieldEngine, LumaWaveFieldEngine) with explicit CPU fallback honesty.',
    contract: [
      'Imports: `probeLumaWebGpuReadiness`, `createLumaWebGpuDevice`, `LumaAffineFieldEngine`, `LumaWaveFieldEngine`, `evaluateAffineFieldCpuReference`, `evaluateWaveFieldCpuReference`, `runLumaTabularReduction`, `runLumaPointCloudTransform` from `@theorem/luma`.',
      'Always probe `await probeLumaWebGpuReadiness()`; await real GPU readback on WebGPU, and label CPU paths explicitly as CPU reference.',
    ].join('\n'),
  },
}

const LIBRARY_DEFAULT_PACKET: Record<string, CapabilityPacketId> = {
  '@theorem/procedural': 'procedural-3d',
  '@theorem/playcanvas': 'procedural-3d',
  '@theorem/ascii': 'procedural-3d',
  '@theorem/scenery': 'scenery-2d',
  '@theorem/sdk': 'scenery-2d',
  '@theorem/luma': 'compute-luma',
}

/** Builds a compact, version-bound capability packet stamped with the exact live declaration digest. */
export async function readCapabilityPacket(
  packet: CapabilityPacketId,
): Promise<AppCapabilityPacket> {
  const spec = CAPABILITY_PACKET_SPECS[packet]
  const encoder = new TextEncoder()
  const bundle: Record<string, Record<string, string>> = {}
  for (const lib of spec.libraries) {
    const decls = declarationsOf(lib)
    if (decls) bundle[lib] = decls
  }
  const digest = await digestBytes(encoder.encode(canonicalJson(bundle)))
  return {
    packet,
    libraries: spec.libraries,
    digest,
    summary: spec.summary,
    contract: spec.contract,
  }
}

/** What `app.check` with `library` answers: the library's files, its identity, and the text asked for. */
export interface AppLibraryRead {
  library: string
  digest: string
  files: Array<{ name: string; bytes: number }>
  file: string
  text: string
  packet?: AppCapabilityPacket
  contents?: Record<string, string>
  truncated?: boolean
  remainingFiles?: Array<string>
  tip?: string
}

/**
 * Reads one library's declarations as the page's App check holds them, so
 * what the agent reads is what an App it writes is checked against. Supports
 * reading one file (`file`), multiple files (`requestedFiles`), or all files
 * (`file: '*'` / `requestedFiles: ['*']`, capped at 96 KB) in one round-trip.
 */
export async function readAppLibrary(
  library: string,
  file = 'index.d.ts',
  requestedFiles?: ReadonlyArray<string>,
): Promise<AppLibraryRead | { missing: string }> {
  const files = declarationsOf(library)
  if (!files)
    return {
      missing: `There is no library ${library}; there are ${[BRIDGE_LIBRARY, ...Object.keys(libraryDeclarations)].join(', ')}.`,
    }
  const encoder = new TextEncoder()
  const listing = Object.entries(files).map(([name, text]) => ({
    name,
    bytes: encoder.encode(text).length,
  }))
  const digest = await digestBytes(encoder.encode(canonicalJson(files)))

  const wantsBatch =
    file === '*' || (Array.isArray(requestedFiles) && requestedFiles.length > 0)
  if (wantsBatch) {
    const allNames = Object.keys(files).sort((a, b) =>
      a === 'index.d.ts' ? -1 : b === 'index.d.ts' ? 1 : a.localeCompare(b),
    )
    const rawTargets =
      file === '*' || requestedFiles?.includes('*')
        ? allNames
        : Array.from(new Set(requestedFiles ?? []))
    for (const target of rawTargets) {
      if (!Object.hasOwn(files, target))
        return {
          missing: `${library} has no file ${target}; it has ${Object.keys(files).join(', ')}.`,
        }
    }
    const contents: Record<string, string> = {}
    const chunks: Array<string> = []
    const remainingFiles: Array<string> = []
    let usedBytes = 0
    for (const name of rawTargets) {
      const body = files[name]!
      const bodyBytes = encoder.encode(body).length
      if (chunks.length > 0 && usedBytes + bodyBytes > MAX_BATCH_DECLARATION_BYTES) {
        remainingFiles.push(name)
        continue
      }
      contents[name] = body
      chunks.push(`// --- ${name} ---\n${body}`)
      usedBytes += bodyBytes
    }
    return {
      library,
      digest,
      files: listing,
      file: rawTargets.length === 1 ? rawTargets[0]! : '*',
      text: chunks.join('\n\n'),
      contents,
      ...(remainingFiles.length > 0 && {
        truncated: true,
        remainingFiles,
      }),
    }
  }

  if (!Object.hasOwn(files, file))
    return {
      missing: `${library} has no file ${file}; it has ${Object.keys(files).join(', ')}.`,
    }
  const defaultPacketId =
    file === 'index.d.ts' ? LIBRARY_DEFAULT_PACKET[library] : undefined
  const packet = defaultPacketId
    ? await readCapabilityPacket(defaultPacketId)
    : undefined
  return {
    library,
    digest,
    files: listing,
    file,
    text: files[file]!,
    ...(packet && { packet }),
    ...(listing.length > 1 && {
      tip: packet
        ? 'Use the compact version-bound `packet` above directly; only read extra .d.ts files (via `files: [...]` or `file: "*"`) if you need a low-level type.'
        : "Pass files: ['a.d.ts', 'b.d.ts'] or file: '*' to read multiple declaration files in one app.check call.",
    }),
  }
}

/** What a send carries so the turn can check Apps. */
export const appTurnOptions = () => ({ clientOperations: APP_OPERATIONS })

/** One request the run made of the page's App operations, read off a message. */
export interface AppRequest {
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly args: Record<string, unknown>
  /** The page revision the run expects; a check changes nothing, so it is the receipt's too. */
  readonly expectedRevision: number
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** The App requests still pending among one run's message parts. */
function pendingAppRequests(
  runId: string,
  content: ThreadMessage['content'],
): Array<AppRequest> {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-client_operation')
      return []
    const data = record(part.data)
    const { requestRef, operation, expectedRevision } = data
    if (
      (data.state ?? 'pending') !== 'pending' ||
      typeof requestRef !== 'string' ||
      typeof operation !== 'string' ||
      !operation.startsWith('app.')
    )
      return []
    return [
      {
        runId,
        requestRef,
        operation,
        args: record(data.args),
        expectedRevision:
          typeof expectedRevision === 'number' ? expectedRevision : 0,
      },
    ]
  })
}

/**
 * The App requests pending in the conversation's live turn: the last
 * assistant message, while it runs.
 */
export function appRequestsOf(
  messages: readonly ThreadMessage[],
  running: boolean,
): Array<AppRequest> {
  const last = messages.at(-1)
  if (!running || last?.role !== 'assistant') return []
  const runId = record(last.metadata.custom).theoremRunId
  if (typeof runId !== 'string') return []
  return pendingAppRequests(runId, last.content)
}

/**
 * The App requests pending in a specialist's run. A builder is handed the
 * page's check when the turn that started it was sent from a page, and asks on
 * its own run, which is not a message of the conversation: the page follows
 * that run by its id while the specialist works.
 */
export function appRequestsOfRun(
  runId: string,
  message: ThreadMessage | undefined,
): Array<AppRequest> {
  if (message?.status?.type !== 'running') return []
  return pendingAppRequests(runId, message.content)
}

type Outcome = 'applied' | 'rejected' | 'failed'

/** What the page says back: the check's findings, or why there are none. */
export interface AppAnswer {
  readonly outcome: Outcome
  readonly reason?: string
  readonly result?:
    | AppControlResult
    | (AppInspection & {
        /** The saved revision that was checked, when a published App was. */
        revision?: string
        /** What the open view of that revision shows on the page, when one is open. */
        visible?: unknown
      })
    | AppLibraryRead
    | AppCapabilityPacket
}

/**
 * What answering needs of the page: the check, an App's saved source, and an
 * Observable notebook's page, which is checked as an App is.
 */
export interface AppOperationHost {
  inspect: typeof inspectApp
  /** The newest running frame of a saved App, and the Apps running on the page. */
  running: { app: (documentId: string) => Rpc | undefined; list: typeof runningApps }
  /** A saved App's head, its source read as the form it is saved in. */
  load: (
    documentId: string,
  ) => Promise<
    Pick<AppSnapshot, 'html' | 'form' | 'publication' | 'unreadable'> & {
      revision: { position: unknown }
    }
  >
  notebookPage: (notebook: ObservableNotebook) => Promise<string>
  /** What a view of the saved notebook open on the page shows, when one is open on `notebook`. */
  visible: (documentId: string, notebook: ObservableNotebook) => Promise<unknown>
}

const pageHost: AppOperationHost = {
  inspect: inspectApp,
  running: { app: runningApp, list: runningApps },
  load: (documentId) => appDocumentFor(documentId).load(),
  // Loaded only when a notebook is checked: the notebook runtime is large.
  notebookPage: async (notebook) => {
    const [{ observablePage }, { resolvedTheme }] = await Promise.all([
      import('@/lib/notebooks/observable-document'),
      import('@/lib/blocks/sandbox/theme'),
    ])
    return observablePage(notebook, resolvedTheme())
  },
  visible: async (documentId, notebook) => {
    const { currentReceipt, documentViewKey, notebookRevision, useViewInstances } =
      await import('@/lib/generative/view-instances')
    const key = documentViewKey(documentId)
    const view = useViewInstances.getState().byKey[key]
    return view && view.revision === notebookRevision(notebook)
      ? currentReceipt(key, view)
      : undefined
  },
}

/**
 * Why a form is not checked here, by form: what checks it instead, so the
 * agent knows the save is not the last word on it.
 */
const UNCHECKED: Record<string, string> = {
  marimo:
    'This page does not run a marimo notebook before the person starts it; its outputs are recorded when it runs.',
  openui:
    'This page does not run an OpenUI program before it is shown; the host checks its components when it is saved.',
}

/**
 * Checks an artifact in another form as write_app takes it. An Observable
 * notebook is read cell by cell before it runs (notebooks/cells.ts), then its
 * page is built and run as an App is, so a cell that throws is found too.
 */
async function checkArtifact(
  artifact: Readonly<Record<string, unknown>>,
  options: Parameters<typeof inspectApp>[1],
  host: AppOperationHost,
): Promise<AppAnswer> {
  const form = typeof artifact.form === 'string' ? artifact.form : undefined
  if (form === 'html-app' && typeof artifact.html === 'string' && artifact.html)
    return { outcome: 'applied', result: await host.inspect(artifact.html, options) }
  if (form && Object.hasOwn(UNCHECKED, form))
    return { outcome: 'rejected', reason: UNCHECKED[form] }
  const parsed = ObservableForm.safeParse(artifact)
  if (!parsed.success)
    return {
      outcome: 'rejected',
      reason: `This page checks an App, as html or as form html-app, and an Observable notebook, as form observable with title and cells: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'artifact'}: ${issue.message}`).join('; ')}`,
    }
  const { cellProblems } = await import('@/lib/notebooks/cells')
  const read = cellProblems(parsed.data.cells).map((message) => ({
    kind: 'build' as const,
    message,
  }))
  const ran = await host.inspect(await host.notebookPage(parsed.data), {
    ...options,
    cells: parsed.data.cells.map((cell) => cell.id),
  })
  return {
    outcome: 'applied',
    result: { ...ran, problems: [...read, ...ran.problems] },
  }
}

const failure = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** What `app.control` returns: the App reached, and its controls, the one acted on, or a live world outcome. */
export interface AppControlResult {
  documentId: string
  controls?: Array<ControlState>
  control?: ControlState
  world?: LiveConstructionResult
}

const WORLD_ACTIONS = new Set<string>([
  'world.inspect',
  'world.set_params',
  'world.prepare',
  'world.activate',
  'world.cancel_prepared',
  'world.extract_component',
  'world.install_component',
])

/** Lists, sets or presses a running App's named controls, or operates on its live procedural construction world. */
async function controlApp(args: Record<string, unknown>, host: AppOperationHost): Promise<AppAnswer> {
  const { action, name, value } = args
  const apps = host.running.list()
  const documentId =
    typeof args.documentId === 'string' && args.documentId
      ? args.documentId
      : apps.length === 1
        ? apps[0]!.documentId
        : undefined
  const named = apps.map((app) => `${app.documentId} (${app.title})`).join(', ')
  if (!documentId)
    return {
      outcome: 'rejected',
      reason: apps.length ? `Name the App by documentId: ${named}.` : 'No App is running on the page.',
    }
  const rpc = host.running.app(documentId)
  if (!rpc)
    return {
      outcome: 'rejected',
      reason: `App ${documentId} is not running on the page${apps.length ? `; ${named} is` : ''}.`,
    }
  try {
    if (typeof action === 'string' && WORLD_ACTIONS.has(action)) {
      const worldAction = action.slice('world.'.length) as LiveConstructionAction
      const world = await call<SandboxMethods, 'world.operate'>(rpc, 'world.operate', {
        action: worldAction,
        ...(typeof args.nodeId === 'string' && { nodeId: args.nodeId }),
        ...(args.params && typeof args.params === 'object'
          ? { params: args.params as Record<string, unknown> }
          : {}),
        ...(typeof args.label === 'string' && { label: args.label }),
        ...(typeof args.expectedRevision === 'number' && {
          expectedRevision: args.expectedRevision,
        }),
        ...(typeof args.expectedBindingRevision === 'string' && {
          expectedBindingRevision: args.expectedBindingRevision,
        }),
        ...(Array.isArray(args.writeSet)
          ? { writeSet: args.writeSet.map(String) }
          : {}),
        ...(typeof args.operationKey === 'string' && {
          operationKey: args.operationKey,
        }),
        ...(args.legacyMode === true && { legacyMode: true }),
        ...(args.plan && typeof args.plan === 'object'
          ? { plan: args.plan as Record<string, unknown> }
          : {}),
        ...(typeof args.preparedId === 'string' && { preparedId: args.preparedId }),
        ...(typeof args.opType === 'string' && { opType: args.opType }),
        ...(typeof args.name === 'string' && { name: args.name }),
        ...(typeof args.description === 'string' && { description: args.description }),
        ...(typeof args.version === 'string' && { version: args.version }),
        ...(args.component && typeof args.component === 'object'
          ? { component: args.component as Record<string, unknown> }
          : {}),
      })
      if (world.status === 'unavailable') {
        return {
          outcome: 'rejected',
          reason: world.reason ?? 'No live construction world is mounted in this App.',
        }
      }
      return { outcome: 'applied', result: { documentId, world } }
    }
    if (action === 'list')
      return {
        outcome: 'applied',
        result: { documentId, controls: await call<SandboxMethods, 'controls.list'>(rpc, 'controls.list', {}) },
      }
    if ((action !== 'set' && action !== 'invoke') || typeof name !== 'string' || !name)
      return {
        outcome: 'rejected',
        reason:
          "Pass action list, set/invoke with the control's name, or a world.* live construction action.",
      }
    const control = await call<SandboxMethods, 'controls.act'>(rpc, 'controls.act', {
      name,
      action,
      ...(action === 'set' && { value }),
    })
    return { outcome: 'applied', result: { documentId, control } }
  } catch (error) {
    // The App's refusal (no such control, a value it does not take) is its answer.
    return { outcome: 'rejected', reason: failure(error) }
  }
}

/**
 * Answers one request. A check that finds problems is `applied`: the check
 * was made, and its result says what it found. `failed` is a check that could
 * not be made.
 */
export async function answerAppRequest(
  request: AppRequest,
  host: AppOperationHost = pageHost,
): Promise<AppAnswer> {
  if (request.operation === APP_CONTROL) return controlApp(request.args, host)
  if (request.operation !== APP_CHECK)
    return {
      outcome: 'rejected',
      reason: `This page has no operation ${request.operation}.`,
    }
  if (request.args.packet !== undefined) {
    const packet = request.args.packet
    if (
      packet !== 'procedural-3d' &&
      packet !== 'scenery-2d' &&
      packet !== 'compute-luma'
    ) {
      return {
        outcome: 'rejected',
        reason:
          'Unknown capability packet; pass procedural-3d, scenery-2d, or compute-luma.',
      }
    }
    return { outcome: 'applied', result: await readCapabilityPacket(packet) }
  }
  if (request.args.library !== undefined) {
    const { library, file, files } = request.args
    if (typeof library !== 'string' || !library)
      return { outcome: 'rejected', reason: 'Name the library to read.' }
    const requestedFiles = Array.isArray(files)
      ? files.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : undefined
    const read = await readAppLibrary(
      library,
      typeof file === 'string' && file ? file : undefined,
      requestedFiles,
    )
    return 'missing' in read
      ? { outcome: 'rejected', reason: read.missing }
      : { outcome: 'applied', result: read }
  }
  const { html, documentId, runMs, picture, design } = request.args
  const options = {
    ...(typeof runMs === 'number' ? { runMs } : {}),
    ...(picture === true ? { picture: true } : {}),
    ...(design === true ? { design: true } : {}),
  }
  try {
    if (typeof html === 'string' && html)
      return { outcome: 'applied', result: await host.inspect(html, options) }
    if (Object.keys(record(request.args.artifact)).length)
      return await checkArtifact(record(request.args.artifact), options, host)
    if (typeof documentId === 'string' && documentId) {
      // A saved artifact is checked as the form it is saved in, the way its
      // draft was: an HTML App's page, another form's publication.
      const saved = await host.load(documentId)
      if (!saved.publication)
        return {
          outcome: 'rejected',
          reason: saved.unreadable ?? `The saved ${saved.form} could not be read.`,
        }
      const checked = await checkArtifact(saved.publication, options, host)
      const visible =
        checked.result && saved.publication.form === 'observable'
          ? await host.visible(documentId, saved.publication)
          : undefined
      return checked.result
        ? {
            ...checked,
            result: {
              ...checked.result,
              revision: String(saved.revision.position),
              ...(visible !== undefined && { visible }),
            },
          }
        : checked
    }
  } catch (error) {
    return { outcome: 'failed', reason: failure(error) }
  }
  return {
    outcome: 'rejected',
    reason:
      'Pass html or artifact to check a draft, or documentId to check a saved App.',
  }
}

export interface AppReceipt extends AppAnswer {
  readonly revision: number
}

function postReceipt(request: AppRequest, receipt: AppReceipt) {
  return mutate((headers) =>
    theorem().chat.runs.command({
      runId: request.runId,
      command: 'client-operation-receipt',
      requestRef: request.requestRef,
      receipt: { ...receipt },
      ...headers,
    }),
  )
}

const RECEIPT_RETRIES = 6
const receiptDelay = (failures: number) => Math.min(500 * 2 ** failures, 8_000)
const receipts = new QueryClient()
// Mounted for the page's life: only a mounted client resumes what it paused offline.
receipts.mount()
const served = new Set<string>()
let queue: Promise<void> = Promise.resolve()

/**
 * Answers each request once, whichever conversation reports it, one at a
 * time: the checker is one worker and a run is one frame. A receipt that
 * fails to post is sent again; the check is not made again.
 */
export function serveAppRequests(
  requests: ReadonlyArray<AppRequest>,
  post: (
    request: AppRequest,
    receipt: AppReceipt,
  ) => Promise<unknown> = postReceipt,
  host: AppOperationHost = pageHost,
  retryDelay: (failures: number) => number = receiptDelay,
): Promise<void> {
  for (const request of requests) {
    if (served.has(request.requestRef)) continue
    served.add(request.requestRef)
    queue = queue.then(async () => {
      const answer = await answerAppRequest(request, host)
      await new MutationObserver(receipts, {
        mutationFn: (receipt: AppReceipt) => post(request, receipt),
        retry: (failures, error) =>
          failures < RECEIPT_RETRIES && !hasStatus(error, 400, 404, 409, 422),
        retryDelay,
      })
        .mutate({ ...answer, revision: request.expectedRevision })
        .catch((error: unknown) => {
          console.warn('The App check could not answer its run', error)
        })
    })
  }
  return queue
}

/** The part of an assistant-ui thread runtime requests are read from. */
interface ThreadSource {
  readonly thread: {
    getState: () => {
      readonly messages: readonly ThreadMessage[]
      readonly isRunning: boolean
    }
    subscribe: (callback: () => void) => () => void
  }
}

/** Serves the App requests of one specialist's run for as long as it is mounted. */
export function useSpecialistAppRequests(
  runId: string,
  message: ThreadMessage | undefined,
) {
  useEffect(() => {
    void serveAppRequests(appRequestsOfRun(runId, message))
  }, [runId, message])
}

/** Serves App requests from one conversation for as long as it is mounted. */
export function useAppRequests(runtime: ThreadSource) {
  useEffect(() => {
    const serve = () => {
      const { messages, isRunning } = runtime.thread.getState()
      void serveAppRequests(appRequestsOf(messages, isRunning))
    }
    serve()
    return runtime.thread.subscribe(serve)
  }, [runtime])
}
