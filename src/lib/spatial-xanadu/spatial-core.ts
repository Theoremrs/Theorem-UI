// SOURCING: SSX 1.0 §3, §6 & §7.2 (SSX10-R03..06, R10, R19, R22; SSX10-A01, A02, A07, A09).
// Host-independent deterministic spatial mathematics: named coordinate spaces and units,
// right-handed Z-up product default + explicit right-handed Y-up conversion, perspective
// and orthographic camera projections, depth-preserving unprojection, analytic ray/plane
// & ray/AABB intersection, adaptive 1-2-5 world grid selection with zoom hysteresis, and
// occlusion-aware safe work-area framing. Backed by the shared CADrs Rust/WebAssembly
// camera & ground-grid core (`./cadrs-wasm`) when initialized.

import {
  cadrsGridStepForSync,
  cadrsPanCameraSync,
  cadrsZoomCameraAtSync,
} from './cadrs-wasm'

export type CoordinateBasis = 'right-handed-z-up' | 'right-handed-y-up'

export type CoordinateSpaceName =
  | 'domain-local'
  | 'scene'
  | 'graph-placement'
  | 'camera-view'
  | 'clip-ndc'
  | 'logical-viewport'
  | 'device-raster'

export type ProjectionMode = 'perspective' | 'orthographic'

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]
export type RectCss = [number, number, number, number] // [x, y, width, height]

export type SpatialCameraState = {
  basis: CoordinateBasis
  projection: ProjectionMode
  /** Orbit pivot in scene coordinates. */
  pivot: Vec3
  /** Azimuthal yaw in degrees around the up axis (0 = looking from front toward origin). */
  yawDeg: number
  /** Elevation pitch in degrees (-89..89) when cylindricalHeightScene is not used. */
  pitchDeg: number
  /** Spherical or horizontal radius in scene units (> 0). */
  radiusScene: number
  /**
   * Optional explicit cylindrical eye height offset above pivot along the up axis
   * (used when matching horizontal-radius + height camera rigs such as SSX10-A01).
   */
  cylindricalHeightScene?: number
  fovYDeg: number
  orthoHeightScene: number
  nearScene: number
  farScene: number
  /** Monotonic generation incremented on every camera change for selection fencing (SSX10-R10). */
  generation: number
}

export type ViewportContract = {
  /** [offsetX, offsetY, width, height] in logical CSS pixels. */
  viewportCss: RectCss
  /** Device pixel ratio (> 0); never applied twice. */
  dpr: number
  /** Optional adaptive internal raster scale (default 1). */
  rasterScale?: number
  viewId: string
  frameId: string
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function vec3Scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s]
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

export function vec3Length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2])
}

export function vec3Normalize(a: Vec3): Vec3 {
  const len = vec3Length(a)
  if (len <= 1e-15) return [0, 0, 1]
  return [a[0] / len, a[1] / len, a[2] / len]
}

/**
 * Lossless right-handed basis conversion (+90°/-90° rotation around +X):
 *   right-handed-y-up (+X right, +Y up, +Z out of screen)
 *   <-> right-handed-z-up (+X right, +Y into screen, +Z up)
 * Determinant = +1 in both directions (SSX10-R05, SSX10-A01).
 */
export function convertCoordinateBasis(
  point: Vec3,
  from: CoordinateBasis,
  to: CoordinateBasis,
): Vec3 {
  if (from === to) return [point[0], point[1], point[2]]
  if (from === 'right-handed-y-up' && to === 'right-handed-z-up') {
    return [point[0], -point[2], point[1]]
  }
  // right-handed-z-up -> right-handed-y-up
  return [point[0], point[2], -point[1]]
}

export function createDefaultSpatialCamera(
  overrides: Partial<SpatialCameraState> = {},
): SpatialCameraState {
  return {
    basis: 'right-handed-z-up',
    projection: 'perspective',
    pivot: [0, 0, 0],
    yawDeg: 35,
    pitchDeg: 28,
    radiusScene: 420,
    fovYDeg: 45,
    orthoHeightScene: 340,
    nearScene: 1,
    farScene: 10000,
    generation: 1,
    ...overrides,
  }
}

export type CameraFrameBasis = {
  eye: Vec3
  forward: Vec3
  right: Vec3
  up: Vec3
}

/**
 * Computes orthonormal camera basis vectors `(eye, forward, right, up)` in the
 * camera's declared right-handed coordinate basis (`right-handed-z-up` or `right-handed-y-up`).
 */
export function computeCameraBasis(camera: SpatialCameraState): CameraFrameBasis {
  const yaw = (camera.yawDeg * Math.PI) / 180
  const worldUp: Vec3 =
    camera.basis === 'right-handed-z-up' ? [0, 0, 1] : [0, 1, 0]

  let offset: Vec3
  if (camera.cylindricalHeightScene !== undefined) {
    const r = Math.max(1e-3, camera.radiusScene)
    const h = camera.cylindricalHeightScene
    offset =
      camera.basis === 'right-handed-y-up'
        ? [r * Math.sin(yaw), h, r * Math.cos(yaw)]
        : [r * Math.sin(yaw), -r * Math.cos(yaw), h]
  } else {
    const clampedPitch = Math.min(89, Math.max(-89, camera.pitchDeg))
    const pitch = (clampedPitch * Math.PI) / 180
    const r = Math.max(1e-3, camera.radiusScene)
    const horiz = r * Math.cos(pitch)
    const vert = r * Math.sin(pitch)
    offset =
      camera.basis === 'right-handed-y-up'
        ? [horiz * Math.sin(yaw), vert, horiz * Math.cos(yaw)]
        : [horiz * Math.sin(yaw), -horiz * Math.cos(yaw), vert]
  }

  const eye = vec3Add(camera.pivot, offset)
  const forward = vec3Normalize(vec3Sub(camera.pivot, eye))
  let rightCross = vec3Cross(forward, worldUp)
  if (vec3Length(rightCross) < 1e-8) {
    rightCross = [1, 0, 0]
  }
  const right = vec3Normalize(rightCross)
  const up = vec3Normalize(vec3Cross(right, forward))
  return { eye, forward, right, up }
}

export type ProjectedPointObservation = {
  screenCss: Vec2
  screenDevice: Vec2
  screenRaster: Vec2
  ndc: Vec3
  ndcDepthGl: number
  cameraDistanceScene: number
  inFrustum: boolean
}

/**
 * Projects a scene-space point into OpenGL clip NDC (`[-1, 1]`), logical CSS viewport
 * coordinates, and device pixels without double-multiplying DPR (SSX10-R05, SSX10-A01).
 */
export function projectScenePoint(
  scenePoint: Vec3,
  camera: SpatialCameraState,
  viewport: ViewportContract,
): ProjectedPointObservation {
  const { eye, forward, right, up } = computeCameraBasis(camera)
  const delta = vec3Sub(scenePoint, eye)
  const xCam = vec3Dot(delta, right)
  const yCam = vec3Dot(delta, up)
  const distance = vec3Dot(delta, forward)

  const [ox, oy, w, h] = viewport.viewportCss
  const aspect = w / Math.max(1e-6, h)
  const n = camera.nearScene
  const f = camera.farScene

  let nx: number
  let ny: number
  let nz: number

  if (camera.projection === 'perspective') {
    const safeDist = Math.max(1e-9, distance)
    const halfHeight = safeDist * Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)
    nx = xCam / (halfHeight * aspect)
    ny = yCam / halfHeight
    nz = (f + n) / (f - n) - (2 * f * n) / ((f - n) * safeDist)
  } else {
    const halfHeight = Math.max(1e-6, camera.orthoHeightScene / 2)
    nx = xCam / (halfHeight * aspect)
    ny = yCam / halfHeight
    nz = (2 * (distance - n)) / (f - n) - 1
  }

  const cssX = ox + ((nx + 1) * w) / 2
  const cssY = oy + ((1 - ny) * h) / 2
  const dpr = viewport.dpr
  const rasterScale = viewport.rasterScale ?? 1

  return {
    screenCss: [cssX, cssY],
    screenDevice: [cssX * dpr, cssY * dpr],
    screenRaster: [cssX * dpr * rasterScale, cssY * dpr * rasterScale],
    ndc: [nx, ny, nz],
    ndcDepthGl: nz,
    cameraDistanceScene: distance,
    inFrustum:
      distance > 0 &&
      nx >= -1 &&
      nx <= 1 &&
      ny >= -1 &&
      ny <= 1 &&
      nz >= -1 &&
      nz <= 1,
  }
}

/**
 * Unprojects a logical CSS viewport point plus captured OpenGL NDC depth `[-1, 1]`
 * back into scene coordinates (SSX10-R05, SSX10-A01).
 */
export function unprojectCssWithDepth(
  screenCss: Vec2,
  ndcDepthGl: number,
  camera: SpatialCameraState,
  viewport: ViewportContract,
): Vec3 {
  const { eye, forward, right, up } = computeCameraBasis(camera)
  const [ox, oy, w, h] = viewport.viewportCss
  const aspect = w / Math.max(1e-6, h)
  const nx = ((screenCss[0] - ox) / w) * 2 - 1
  const ny = 1 - ((screenCss[1] - oy) / h) * 2
  const n = camera.nearScene
  const f = camera.farScene

  let distance: number
  let xCam: number
  let yCam: number

  if (camera.projection === 'perspective') {
    // nz = (f + n)/(f - n) - 2*f*n / ((f - n) * distance)
    // => (f + n) - nz*(f - n) = 2*f*n / distance
    const denom = f + n - ndcDepthGl * (f - n)
    distance = (2 * f * n) / Math.max(1e-12, denom)
    const halfHeight = distance * Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)
    xCam = nx * halfHeight * aspect
    yCam = ny * halfHeight
  } else {
    distance = ((ndcDepthGl + 1) / 2) * (f - n) + n
    const halfHeight = Math.max(1e-6, camera.orthoHeightScene / 2)
    xCam = nx * halfHeight * aspect
    yCam = ny * halfHeight
  }

  return vec3Add(
    eye,
    vec3Add(
      vec3Scale(right, xCam),
      vec3Add(vec3Scale(up, yCam), vec3Scale(forward, distance)),
    ),
  )
}

export type PickingRay = {
  origin: Vec3
  direction: Vec3
}

/**
 * Builds a world-space picking ray from logical CSS coordinates (SSX10-R05, R10).
 */
export function screenCssToRay(
  screenCss: Vec2,
  camera: SpatialCameraState,
  viewport: ViewportContract,
): PickingRay {
  const nearPoint = unprojectCssWithDepth(screenCss, -1, camera, viewport)
  const farPoint = unprojectCssWithDepth(screenCss, 0.5, camera, viewport)
  return {
    origin: nearPoint,
    direction: vec3Normalize(vec3Sub(farPoint, nearPoint)),
  }
}

/**
 * Analytic ray-plane intersection: dot(origin + t*dir - planePoint, planeNormal) = 0.
 */
export function intersectRayPlane(
  ray: PickingRay,
  planePoint: Vec3,
  planeNormal: Vec3,
): { point: Vec3; distance: number } | null {
  const denom = vec3Dot(ray.direction, planeNormal)
  if (Math.abs(denom) < 1e-12) return null
  const t = vec3Dot(vec3Sub(planePoint, ray.origin), planeNormal) / denom
  if (t < 0) return null
  return {
    point: vec3Add(ray.origin, vec3Scale(ray.direction, t)),
    distance: t,
  }
}

/**
 * Switches between perspective and orthographic projections while preserving the
 * focused pivot and apparent scale at the pivot plane (SSX10-R03).
 */
export function switchCameraProjection(
  camera: SpatialCameraState,
  targetMode: ProjectionMode,
): SpatialCameraState {
  if (camera.projection === targetMode) return camera
  const { eye } = computeCameraBasis(camera)
  const distToPivot = Math.max(1e-3, vec3Length(vec3Sub(camera.pivot, eye)))
  const halfTan = Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)

  if (targetMode === 'orthographic') {
    return {
      ...camera,
      projection: 'orthographic',
      orthoHeightScene: 2 * distToPivot * halfTan,
      generation: camera.generation + 1,
    }
  }
  const newRadius = Math.max(
    camera.nearScene * 2,
    camera.orthoHeightScene / (2 * Math.max(1e-6, halfTan)),
  )
  return {
    ...camera,
    projection: 'perspective',
    radiusScene:
      camera.cylindricalHeightScene !== undefined
        ? camera.radiusScene
        : newRadius,
    generation: camera.generation + 1,
  }
}

export type StandardCadOrientation = 'home' | 'front' | 'side' | 'top'

export function applyStandardCadView(
  camera: SpatialCameraState,
  preset: StandardCadOrientation,
): SpatialCameraState {
  const map: Record<StandardCadOrientation, { yawDeg: number; pitchDeg: number }> =
    {
      home: { yawDeg: 35, pitchDeg: 28 },
      front: { yawDeg: 0, pitchDeg: 0 },
      side: { yawDeg: 90, pitchDeg: 0 },
      top: { yawDeg: 0, pitchDeg: 89 },
    }
  const angles = map[preset]
  return {
    ...camera,
    cylindricalHeightScene: undefined,
    yawDeg: angles.yawDeg,
    pitchDeg: angles.pitchDeg,
    generation: camera.generation + 1,
  }
}

export function orbitCamera(
  camera: SpatialCameraState,
  deltaYawDeg: number,
  deltaPitchDeg: number,
): SpatialCameraState {
  return {
    ...camera,
    yawDeg: camera.yawDeg + deltaYawDeg,
    pitchDeg: Math.min(89, Math.max(-89, camera.pitchDeg + deltaPitchDeg)),
    generation: camera.generation + 1,
  }
}

export function panCamera(
  camera: SpatialCameraState,
  deltaCssX: number,
  deltaCssY: number,
  viewport: ViewportContract,
): SpatialCameraState {
  const [, , , h] = viewport.viewportCss
  const cadrsPanned = cadrsPanCameraSync(camera, deltaCssX, deltaCssY, h)
  if (cadrsPanned) return cadrsPanned

  const { eye, right, up } = computeCameraBasis(camera)
  const dist = vec3Length(vec3Sub(camera.pivot, eye))
  const visibleHeight =
    camera.projection === 'perspective'
      ? 2 * dist * Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)
      : camera.orthoHeightScene
  const unitsPerPx = visibleHeight / Math.max(1, h)
  const shift = vec3Add(
    vec3Scale(right, -deltaCssX * unitsPerPx),
    vec3Scale(up, deltaCssY * unitsPerPx),
  )
  return {
    ...camera,
    pivot: vec3Add(camera.pivot, shift),
    generation: camera.generation + 1,
  }
}

export function zoomCameraFocusPreserving(
  camera: SpatialCameraState,
  zoomFactor: number,
  cursorCss: Vec2,
  viewport: ViewportContract,
): SpatialCameraState {
  const clampedFactor = Math.min(10, Math.max(0.1, zoomFactor))
  const cadrsZoomed = cadrsZoomCameraAtSync(
    camera,
    clampedFactor,
    cursorCss,
    viewport.viewportCss,
  )
  if (cadrsZoomed) return cadrsZoomed

  const groundNormal: Vec3 =
    camera.basis === 'right-handed-z-up' ? [0, 0, 1] : [0, 1, 0]
  const beforeRay = screenCssToRay(cursorCss, camera, viewport)
  const beforeHit = intersectRayPlane(beforeRay, camera.pivot, groundNormal)

  const next: SpatialCameraState =
    camera.projection === 'perspective'
      ? {
          ...camera,
          radiusScene: Math.min(
            camera.farScene * 0.5,
            Math.max(camera.nearScene * 2, camera.radiusScene / clampedFactor),
          ),
          generation: camera.generation + 1,
        }
      : {
          ...camera,
          orthoHeightScene: Math.min(
            camera.farScene,
            Math.max(1, camera.orthoHeightScene / clampedFactor),
          ),
          generation: camera.generation + 1,
        }

  if (!beforeHit) return next
  const afterRay = screenCssToRay(cursorCss, next, viewport)
  const afterHit = intersectRayPlane(afterRay, next.pivot, groundNormal)
  if (!afterHit) return next
  const drift = vec3Sub(beforeHit.point, afterHit.point)
  return {
    ...next,
    pivot: vec3Add(next.pivot, drift),
  }
}

export type OcclusionRegion = {
  id: string
  role: 'composer' | 'sidebar' | 'toolbar' | 'inspector' | 'menu'
  boundsCss: RectCss
}

export function pointInsideOcclusion(
  pointCss: Vec2,
  occlusions: readonly OcclusionRegion[],
): OcclusionRegion | null {
  for (const region of occlusions) {
    const [x, y, w, h] = region.boundsCss
    if (
      w > 0 &&
      h > 0 &&
      pointCss[0] >= x &&
      pointCss[0] <= x + w &&
      pointCss[1] >= y &&
      pointCss[1] <= y + h
    ) {
      return region
    }
  }
  return null
}

/**
 * Computes the unoccluded safe working rectangle inside `viewportCss` after
 * accounting for bottom composer, floating sidebar, top toolbar, and side inspector
 * regions so `fit` operations never center a selected object behind the composer (SSX10-R19, A09).
 */
export function computeSafeWorkViewport(
  viewportCss: RectCss,
  occlusions: readonly OcclusionRegion[],
  marginPx = 16,
): RectCss {
  const [vx, vy, vw, vh] = viewportCss
  let top = vy + marginPx
  let bottom = vy + vh - marginPx
  let left = vx + marginPx
  let right = vx + vw - marginPx

  for (const occ of occlusions) {
    const [ox, oy, ow, oh] = occ.boundsCss
    if (ow <= 0 || oh <= 0) continue
    if (occ.role === 'composer' || oy > vy + vh * 0.55) {
      bottom = Math.min(bottom, oy - marginPx)
    } else if (occ.role === 'toolbar' && oy + oh < vy + vh * 0.3) {
      top = Math.max(top, oy + oh + marginPx)
    } else if (occ.role === 'sidebar' && ox < vx + vw * 0.4) {
      left = Math.max(left, ox + ow + marginPx)
    } else if (occ.role === 'inspector' && ox > vx + vw * 0.5) {
      right = Math.min(right, ox - marginPx)
    }
  }

  const safeW = Math.max(64, right - left)
  const safeH = Math.max(64, bottom - top)
  return [
    Math.min(left, vx + vw - safeW),
    Math.min(top, vy + vh - safeH),
    safeW,
    safeH,
  ]
}

export function fitBoundsInSafeViewport(
  aabb: { min: Vec3; max: Vec3 },
  camera: SpatialCameraState,
  viewport: ViewportContract,
  occlusions: readonly OcclusionRegion[],
): SpatialCameraState {
  const center: Vec3 = [
    (aabb.min[0] + aabb.max[0]) * 0.5,
    (aabb.min[1] + aabb.max[1]) * 0.5,
    (aabb.min[2] + aabb.max[2]) * 0.5,
  ]
  const diag = Math.max(
    10,
    vec3Length(vec3Sub(aabb.max, aabb.min)),
  )
  const safe = computeSafeWorkViewport(viewport.viewportCss, occlusions)
  const [vx, vy, vw, vh] = viewport.viewportCss
  const safeAspect = safe[2] / Math.max(1, safe[3])
  const effectiveSpan = diag * (safeAspect < 1 ? 1 / safeAspect : 1) * 1.35

  const halfTan = Math.tan(((camera.fovYDeg * Math.PI) / 180) / 2)
  const fullRatio = vh / Math.max(1, safe[3])
  const fittedOrthoHeight = effectiveSpan * fullRatio
  const fittedRadius = (fittedOrthoHeight / 2) / Math.max(1e-6, halfTan)

  let fitted: SpatialCameraState = {
    ...camera,
    pivot: center,
    cylindricalHeightScene: undefined,
    radiusScene: fittedRadius,
    orthoHeightScene: fittedOrthoHeight,
    generation: camera.generation + 1,
  }

  // Shift pivot so `center` projects to the center of `safe`, not the raw viewport center (which may lie behind the composer).
  const safeCenterCss: Vec2 = [safe[0] + safe[2] * 0.5, safe[1] + safe[3] * 0.5]
  const fullCenterCss: Vec2 = [vx + vw * 0.5, vy + vh * 0.5]
  const dx = safeCenterCss[0] - fullCenterCss[0]
  const dy = safeCenterCss[1] - fullCenterCss[1]
  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
    fitted = panCamera(fitted, dx, dy, viewport)
  }
  return fitted
}

export type AdaptiveGridStepResult = {
  /** Member of G = {1, 2, 5} * 10^k. */
  minorStepScene: number
  /** Major interval in G (10 * 10^k or 50 * 10^k). */
  majorStepScene: number
  mantissa: 1 | 2 | 5
  exponent: number
  projectedMinorPx: number
  grazingFade: number
  unitLabel: string
}

/**
 * Selects an adaptive 1-2-5 world grid interval from G = {1, 2, 5} * 10^k near
 * `sceneUnitsPerCssPx * targetSpacingPx` (default 28 logical px) with bounded
 * zoom hysteresis and grazing-angle fade (SSX10-R04, SSX10-A07).
 */
export function selectAdaptiveGridStep(params: {
  camera: SpatialCameraState
  viewportCssHeight: number
  targetSpacingPx?: number
  previousMinorStep?: number
  hysteresisRatio?: number
  declaredSceneUnit?: string
}): AdaptiveGridStepResult {
  const targetPx = params.targetSpacingPx ?? 28
  const hysteresis = params.hysteresisRatio ?? 0.15
  const { eye, forward } = computeCameraBasis(params.camera)
  const dist = Math.max(1e-3, vec3Length(vec3Sub(params.camera.pivot, eye)))
  const visibleHeightScene =
    params.camera.projection === 'perspective'
      ? 2 * dist * Math.tan(((params.camera.fovYDeg * Math.PI) / 180) / 2)
      : params.camera.orthoHeightScene
  const s = visibleHeightScene / Math.max(1, params.viewportCssHeight)
  const ideal = Math.max(1e-9, s * targetPx)
  const cadrsStep = cadrsGridStepForSync(s, targetPx)

  const expFloor = Math.floor(Math.log10(ideal))
  const candidates: Array<{ step: number; mantissa: 1 | 2 | 5; exponent: number }> =
    []
  for (let k = expFloor - 1; k <= expFloor + 2; k++) {
    const base = Math.pow(10, k)
    candidates.push(
      { step: 1 * base, mantissa: 1, exponent: k },
      { step: 2 * base, mantissa: 2, exponent: k },
      { step: 5 * base, mantissa: 5, exponent: k },
    )
  }

  let best: { step: number; mantissa: 1 | 2 | 5; exponent: number } =
    candidates[0] ?? { step: 1, mantissa: 1, exponent: 0 }
  if (cadrsStep !== null && Number.isFinite(cadrsStep) && cadrsStep > 0) {
    const matchedCadrs = candidates.find(
      (c) => Math.abs(c.step - cadrsStep) <= c.step * 1e-4,
    )
    if (matchedCadrs) best = matchedCadrs
  } else {
    let bestLogDist = Math.abs(Math.log(best.step / ideal))
    for (const c of candidates) {
      const d = Math.abs(Math.log(c.step / ideal))
      if (d < bestLogDist) {
        best = c
        bestLogDist = d
      }
    }
  }

  // Bounded hysteresis: keep previous step if it is still in G and within the hysteresis band.
  if (params.previousMinorStep !== undefined && params.previousMinorStep > 0) {
    const matchPrev = candidates.find(
      (c) => Math.abs(c.step - params.previousMinorStep!) <= c.step * 1e-6,
    )
    if (matchPrev) {
      const ratio = matchPrev.step / ideal
      const nextRatio = best.step / ideal
      if (
        Math.abs(Math.log(ratio)) <=
        Math.abs(Math.log(nextRatio)) + hysteresis
      ) {
        best = matchPrev
      }
    }
  }

  const majorStepScene =
    best.mantissa === 5
      ? 50 * Math.pow(10, best.exponent)
      : 10 * Math.pow(10, best.exponent)

  const planeNormal: Vec3 =
    params.camera.basis === 'right-handed-z-up' ? [0, 0, 1] : [0, 1, 0]
  const cosAngle = Math.abs(vec3Dot(forward, planeNormal))
  // Smooth grazing fade when camera approaches edge-on (< ~10 deg to plane).
  const grazingFade = Math.min(1, Math.max(0.08, cosAngle / 0.22))

  return {
    minorStepScene: Number(best.step.toPrecision(12)),
    majorStepScene: Number(majorStepScene.toPrecision(12)),
    mantissa: best.mantissa,
    exponent: best.exponent,
    projectedMinorPx: best.step / s,
    grazingFade,
    unitLabel: params.declaredSceneUnit ?? 'wu',
  }
}

export function isValidOneTwoFiveStep(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) return false
  const k = Math.floor(Math.log10(value) + 1e-9)
  const mantissa = value / Math.pow(10, k)
  return (
    Math.abs(mantissa - 1) < 1e-6 ||
    Math.abs(mantissa - 2) < 1e-6 ||
    Math.abs(mantissa - 5) < 1e-6
  )
}
