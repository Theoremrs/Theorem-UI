// SOURCING: TypeScript bridge to `spatial/` -> `src/spatial-wasm/theorem_spatial_cadrs`
// (`cadrs_kernel` + adapted `cadrs_app` camera & 1-2-5 ground-grid math from
// `netrondev/cadrs` at `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`; see `THIRD_PARTY_NOTICES.md`).
// Supports both browser WebAssembly initialization (`__wbg_init`) and Node/Bun test
// initialization (`initSync`) without bundling Node built-ins into Vite client chunks.

import * as CadrsWasm from '@/spatial-wasm/theorem_spatial_cadrs'
import type {
  ProjectionMode,
  SpatialCameraState,
  StandardCadOrientation,
  Vec2,
  Vec3,
} from './spatial-core'

export type CadrsRenderMode =
  | 'shaded'
  | 'shaded-without-edges'
  | 'shaded-with-hidden-edges'
  | 'hidden-edges-removed'
  | 'hidden-edges-visible'
  | 'translucent'

export type CadrsViewState = {
  azimuth: number
  elevation: number
  roll: number
  focus: [number, number, number]
  scale: number
  perspective: boolean
  focal: number
  render?: CadrsRenderMode
}

export type CadrsSolidSpecInput = {
  solidKind: string
  width: number
  depth: number
  height: number
  boreRadius: number
  chamfer: boolean
  stiffenerRib: boolean
  splitTopFace?: boolean
  scaleFactor?: number
}

export type CadrsEvaluatedSubentity = {
  selector: string
  faceName: unknown
  semanticAlias: string
  kind: 'face' | 'edge'
  label: string
  featureOrigin: string
  normalApprox: Vec3
  areaApprox: number
}

export type CadrsEvaluatedSolid = {
  kernel: string
  analyticalVolume: number
  surfaceArea: number
  aabbLocalMin: Vec3
  aabbLocalMax: Vec3
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  triangleSubentityIndex: Uint16Array
  triangleSelectors: readonly string[]
  creaseSegmentPositions: Float32Array
  triangleCount: number
  subentities: readonly CadrsEvaluatedSubentity[]
  /** Requested features the kernel could not build and left off this solid. */
  diagnostics: readonly string[]
}

export type CadrsSelectorResolution = {
  status: 'exact' | 'remapped' | 'ambiguous' | 'missing'
  resolvedSelector: string | null
  candidates: readonly string[]
  matchKind: string | null
}

export type SharedCoreFixtureInput =
  | {
      op: 'convert_basis'
      point: [number, number, number]
      from: string
      to: string
    }
  | {
      op: 'grid_step'
      scale: number
      min_spacing_px: number
    }
  | {
      op: 'camera_project_and_ray'
      view: CadrsViewState
      world_point: [number, number, number]
      cursor_offset_px: [number, number]
    }
  | {
      op: 'camera_zoom_at'
      view: CadrsViewState
      factor: number
      cursor_offset_px: [number, number]
    }
  | {
      op: 'evaluate_solid_summary'
      spec: CadrsSolidSpecInput
    }

export type SharedCoreFixtureOutput = {
  convertedPoint?: [number, number, number] | null
  gridStep?: number | null
  projectedOffsetPx?: [number, number] | null
  rayOrigin?: [number, number, number] | null
  rayDir?: [number, number, number] | null
  nextView?: CadrsViewState | null
  analyticalVolume?: number | null
  triangleCount?: number | null
  selectors?: string[] | null
}

let wasmReady = false
let wasmInitPromise: Promise<boolean> | null = null
let wasmInitError: string | null = null

const SOLID_CACHE_LIMIT = 96
const solidCache = new Map<string, CadrsEvaluatedSolid>()

export type CadrsWasmStatus =
  | { state: 'idle' }
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'failed'; error: string }

export function isCadrsWasmReady(): boolean {
  return wasmReady
}

/**
 * Where the kernel is: not asked for yet, loading, ready, or failed with the reason the
 * last attempt gave. Callers that evaluate CAD while it is not ready get the parametric
 * fallback, and can say so with this.
 */
export function getCadrsWasmStatus(): CadrsWasmStatus {
  if (wasmReady) return { state: 'ready' }
  if (wasmInitPromise) return { state: 'loading' }
  if (wasmInitError) return { state: 'failed', error: wasmInitError }
  return { state: 'idle' }
}

/**
 * Ensures the CADrs Rust/WebAssembly kernel is initialized in either a browser
 * runtime (fetching the Vite-emitted `.wasm` asset) or a Bun/Node runtime
 * (reading `theorem_spatial_cadrs_bg.wasm` from disk via `initSync`).
 *
 * Nothing starts this on import: the module is ~10 MB, so it loads when the 3D view
 * mounts or a CAD operation needs the kernel. A failure is kept for
 * `getCadrsWasmStatus` and the next call tries again.
 */
export function ensureCadrsWasm(): Promise<boolean> {
  if (wasmReady) return Promise.resolve(true)
  if (wasmInitPromise) return wasmInitPromise

  const attempt = (async () => {
    try {
      const isNodeLike =
        typeof process !== 'undefined' &&
        Boolean(process.versions?.node || process.versions?.bun) &&
        (typeof window === 'undefined' ||
          typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined')

      if (isNodeLike) {
        const fsModName = 'node:fs'
        const urlModName = 'node:url'
        const fs = (await import(/* @vite-ignore */ fsModName)) as {
          readFileSync: (path: string) => Uint8Array
        }
        const url = (await import(/* @vite-ignore */ urlModName)) as {
          fileURLToPath: (u: URL) => string
        }
        const wasmUrl = new URL(
          '../../spatial-wasm/theorem_spatial_cadrs_bg.wasm',
          import.meta.url,
        )
        const bytes = fs.readFileSync(url.fileURLToPath(wasmUrl))
        CadrsWasm.initSync({ module: bytes })
      } else {
        await CadrsWasm.default()
      }
      wasmReady = true
      wasmInitError = null
      return true
    } catch (error) {
      wasmInitError = error instanceof Error ? error.message : String(error)
      console.error('CADrs WebAssembly kernel failed to initialize', error)
      return false
    } finally {
      // Both paths await before settling, so this runs after the assignment below.
      wasmInitPromise = null
    }
  })()
  wasmInitPromise = attempt
  return attempt
}

function solidCacheKey(spec: CadrsSolidSpecInput): string {
  return JSON.stringify({
    k: spec.solidKind,
    w: Number(spec.width.toFixed(6)),
    d: Number(spec.depth.toFixed(6)),
    h: Number(spec.height.toFixed(6)),
    b: Number(spec.boreRadius.toFixed(6)),
    c: Boolean(spec.chamfer),
    r: Boolean(spec.stiffenerRib),
    sp: Boolean(spec.splitTopFace),
    sc: Number((spec.scaleFactor ?? 1).toFixed(6)),
  })
}

const CANONICAL_SELECTOR_ALIAS: Readonly<Record<string, string>> = {
  'face:chamfer-bevel': 'face:chamfer-rim',
  'face:bore-cyl': 'face:bore-inner',
  'face:rib-web': 'face:stiffener-rib',
}

function normalizeCadrsSelector(raw: string): string {
  return CANONICAL_SELECTOR_ALIAS[raw] ?? raw
}

export function evaluateCadrsSolidSync(
  spec: CadrsSolidSpecInput,
): CadrsEvaluatedSolid | null {
  if (!wasmReady) return null
  const key = solidCacheKey(spec)
  const cached = solidCache.get(key)
  if (cached) return cached

  const rawJson = CadrsWasm.cadrs_evaluate_solid_json(
    JSON.stringify({
      solidKind: spec.solidKind,
      width: spec.width,
      depth: spec.depth,
      height: spec.height,
      boreRadius: spec.boreRadius,
      chamfer: spec.chamfer,
      stiffenerRib: spec.stiffenerRib,
      splitTopFace: Boolean(spec.splitTopFace),
      scaleFactor: spec.scaleFactor ?? 1,
    }),
  )
  const parsed = JSON.parse(rawJson) as {
    kernel: string
    analyticalVolume: number
    surfaceArea: number
    aabbLocalMin: [number, number, number]
    aabbLocalMax: [number, number, number]
    positions: number[]
    normals: number[]
    indices: number[]
    triangleSubentityIndex: number[]
    triangleSelectors: string[]
    creaseSegmentPositions: number[]
    triangleCount: number
    subentities: Array<{
      selector: string
      faceName: unknown
      semanticAlias: string
      kind: string
      label: string
      featureOrigin: string
      normalApprox: [number, number, number]
      areaApprox: number
    }>
    diagnostics?: string[]
  }

  const result: CadrsEvaluatedSolid = {
    kernel: parsed.kernel,
    analyticalVolume: parsed.analyticalVolume,
    surfaceArea: parsed.surfaceArea,
    aabbLocalMin: parsed.aabbLocalMin,
    aabbLocalMax: parsed.aabbLocalMax,
    positions: new Float32Array(parsed.positions),
    normals: new Float32Array(parsed.normals),
    indices: new Uint32Array(parsed.indices),
    triangleSubentityIndex: new Uint16Array(parsed.triangleSubentityIndex),
    triangleSelectors: parsed.triangleSelectors.map(normalizeCadrsSelector),
    creaseSegmentPositions: new Float32Array(parsed.creaseSegmentPositions),
    triangleCount: parsed.triangleCount,
    subentities: parsed.subentities.map((s) => ({
      selector: normalizeCadrsSelector(s.selector),
      faceName: s.faceName,
      semanticAlias: s.semanticAlias,
      kind: s.kind === 'edge' ? 'edge' : 'face',
      label: s.label,
      featureOrigin: s.featureOrigin,
      normalApprox: s.normalApprox,
      areaApprox: s.areaApprox,
    })),
    diagnostics: parsed.diagnostics ?? [],
  }

  if (solidCache.size >= SOLID_CACHE_LIMIT) {
    const oldest = solidCache.keys().next().value
    if (oldest !== undefined) solidCache.delete(oldest)
  }
  solidCache.set(key, result)
  return result
}

export async function evaluateCadrsSolid(
  spec: CadrsSolidSpecInput,
): Promise<CadrsEvaluatedSolid | null> {
  await ensureCadrsWasm()
  return evaluateCadrsSolidSync(spec)
}

export function resolveCadrsSelectorSync(params: {
  targetSelector: string
  previousFaceName?: unknown
  currentSubentities: readonly CadrsEvaluatedSubentity[]
}): CadrsSelectorResolution | null {
  if (!wasmReady) return null
  const raw = CadrsWasm.cadrs_resolve_selector_json(
    JSON.stringify({
      targetSelector: params.targetSelector,
      previousFaceName: params.previousFaceName ?? null,
      currentSubentities: params.currentSubentities,
    }),
  )
  const parsed = JSON.parse(raw) as CadrsSelectorResolution
  return {
    ...parsed,
    resolvedSelector: parsed.resolvedSelector
      ? normalizeCadrsSelector(parsed.resolvedSelector)
      : null,
    candidates: parsed.candidates.map(normalizeCadrsSelector),
  }
}

export function cadrsGridStepForSync(
  scaleUnitsPerPx: number,
  minSpacingPx = 28,
): number | null {
  if (!wasmReady) return null
  return CadrsWasm.cadrs_grid_step_for(scaleUnitsPerPx, minSpacingPx)
}

export function cadrsStandardViewSync(
  preset: StandardCadOrientation | 'isometric' | 'back' | 'left' | 'right' | 'bottom',
): CadrsViewState | null {
  if (!wasmReady) return null
  return JSON.parse(CadrsWasm.cadrs_standard_view_json(preset)) as CadrsViewState
}

export function spatialCameraToCadrsView(
  camera: SpatialCameraState,
  viewportCssHeight: number,
): CadrsViewState {
  const safeH = Math.max(1, viewportCssHeight)
  const halfTan = Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)
  const focal = (safeH * 0.5) / Math.max(1e-6, halfTan)
  const scale =
    camera.projection === 'perspective'
      ? (2 * camera.radiusScene * halfTan) / safeH
      : camera.orthoHeightScene / safeH
  return {
    azimuth: camera.yawDeg,
    elevation: camera.pitchDeg,
    roll: 0,
    focus: [camera.pivot[0], camera.pivot[1], camera.pivot[2]],
    scale: Math.max(1e-4, scale),
    perspective: camera.projection === 'perspective',
    focal,
    render: 'shaded',
  }
}

export function cadrsViewToSpatialCamera(
  view: CadrsViewState,
  base: SpatialCameraState,
  viewportCssHeight: number,
): SpatialCameraState {
  const safeH = Math.max(1, viewportCssHeight)
  const halfTan = Math.tan(((base.fovYDeg * Math.PI) / 180) / 2)
  const projection: ProjectionMode = view.perspective
    ? 'perspective'
    : 'orthographic'
  const orthoHeightScene = Math.max(1e-2, view.scale * safeH)
  // In perspective the CADrs scale is the eye distance. In orthographic it is only the
  // visible height: the eye keeps its distance, or every pan and zoom would move it
  // into the scene.
  const radiusScene = view.perspective
    ? Math.max(
        base.nearScene * 2,
        orthoHeightScene / (2 * Math.max(1e-6, halfTan)),
      )
    : base.radiusScene
  return {
    ...base,
    projection,
    cylindricalHeightScene: undefined,
    pivot: [view.focus[0], view.focus[1], view.focus[2]],
    yawDeg: view.azimuth,
    pitchDeg: Math.min(89, Math.max(-89, view.elevation)),
    radiusScene,
    orthoHeightScene,
    generation: base.generation + 1,
  }
}

export function cadrsOrbitCameraSync(
  camera: SpatialCameraState,
  deltaPxX: number,
  deltaPxY: number,
  viewportCssHeight = 600,
  turntable = true,
): SpatialCameraState | null {
  if (!wasmReady || camera.basis !== 'right-handed-z-up' || camera.cylindricalHeightScene !== undefined) {
    return null
  }
  const view = spatialCameraToCadrsView(camera, viewportCssHeight)
  const nextJson = CadrsWasm.cadrs_camera_orbit_json(
    JSON.stringify(view),
    deltaPxX,
    deltaPxY,
    turntable,
  )
  const nextView = JSON.parse(nextJson) as CadrsViewState
  return cadrsViewToSpatialCamera(nextView, camera, viewportCssHeight)
}

export function cadrsPanCameraSync(
  camera: SpatialCameraState,
  deltaPxX: number,
  deltaPxY: number,
  viewportCssHeight: number,
): SpatialCameraState | null {
  if (!wasmReady || camera.basis !== 'right-handed-z-up' || camera.cylindricalHeightScene !== undefined) {
    return null
  }
  const view = spatialCameraToCadrsView(camera, viewportCssHeight)
  const nextJson = CadrsWasm.cadrs_camera_pan_json(
    JSON.stringify(view),
    deltaPxX,
    deltaPxY,
  )
  const nextView = JSON.parse(nextJson) as CadrsViewState
  return cadrsViewToSpatialCamera(nextView, camera, viewportCssHeight)
}

export function cadrsZoomCameraAtSync(
  camera: SpatialCameraState,
  factor: number,
  cursorCss: Vec2,
  viewportCss: [number, number, number, number],
): SpatialCameraState | null {
  if (!wasmReady || camera.basis !== 'right-handed-z-up' || camera.cylindricalHeightScene !== undefined) {
    return null
  }
  const [vx, vy, vw, vh] = viewportCss
  const offsetX = cursorCss[0] - (vx + vw * 0.5)
  // CADrs offsets are logical px from the viewport center with y down.
  const offsetY = cursorCss[1] - (vy + vh * 0.5)
  const view = spatialCameraToCadrsView(camera, vh)
  const nextJson = CadrsWasm.cadrs_camera_zoom_at_json(
    JSON.stringify(view),
    factor,
    offsetX,
    offsetY,
  )
  const nextView = JSON.parse(nextJson) as CadrsViewState
  return cadrsViewToSpatialCamera(nextView, camera, vh)
}

export function runCadrsSharedCoreFixtureSync(
  input: SharedCoreFixtureInput,
): SharedCoreFixtureOutput | null {
  if (!wasmReady) return null
  return JSON.parse(
    CadrsWasm.cadrs_run_fixture_json(JSON.stringify(input)),
  ) as SharedCoreFixtureOutput
}

export async function runCadrsSharedCoreFixture(
  input: SharedCoreFixtureInput,
): Promise<SharedCoreFixtureOutput> {
  const ok = await ensureCadrsWasm()
  if (!ok) {
    throw new Error('CADrs WebAssembly module failed to initialize')
  }
  return JSON.parse(
    CadrsWasm.cadrs_run_fixture_json(JSON.stringify(input)),
  ) as SharedCoreFixtureOutput
}
