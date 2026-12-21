// SOURCING: zustand (one camera per canvas view, kept per person in localStorage), and
// the camera arithmetic itself: a look-at view and a pixel projection, written out so the
// DOM (React Flow's nodes, connectors and wires, tilted with one CSS matrix3d) and the
// WebGL layer (the ground's ruling and the models, components/patch/world-grid and
// model-layer) are drawn through the same numbers. three's CSS3DRenderer composes the
// same pipeline for its elements; it is not used because React Flow owns the elements
// and only the renderer box is transformed. Nothing here imports three, so a canvas
// with no models still tilts without fetching it.
//
// The canvas is a ground plane in a world: X right, Y up the screen in the plan view, Z
// out of the ground (right-handed, Z up, as SSX 1.0 §3.1 asks). The plan view, looking
// straight down with no turn, is the canvas as it always was: no transform at all, and
// React Flow handles every gesture. Any other camera tilts the canvas's renderer box
// about its middle, which is the pivot; React Flow's pan and zoom still say which part
// of the canvas is in the middle and how large it is.
import { useMemo } from 'react'
import { create } from 'zustand'
import { ownedCanvasStorageKey, useScopedCanvasViews } from '@/lib/canvas/scoped-views'

export type Projection = 'perspective' | 'orthographic'

export type WorldCamera = {
  /** Turn about the pivot, in degrees; 0 looks up the canvas. */
  yawDeg: number
  /** Height of the eye above the ground, in degrees; 90 looks straight down. */
  pitchDeg: number
  projection: Projection
  /**
   * The lens: how wide the perspective view sees, top to bottom, in degrees. Absent, the
   * canvas's own lens. A wider lens brings the eye nearer, so the middle keeps its size.
   */
  fovDeg?: number
}

export const PLAN: WorldCamera = {
  yawDeg: 0,
  pitchDeg: 90,
  projection: 'perspective',
}

/** The default tilted view: down and to one side, as a CAD program opens. */
export const HOME: WorldCamera = {
  yawDeg: -30,
  pitchDeg: 38,
  projection: 'perspective',
}

/** Front and side views stand the eye this far above the ground. */
export const LOWEST_PITCH = 8
export const FRONT: WorldCamera = {
  yawDeg: 0,
  pitchDeg: LOWEST_PITCH,
  projection: 'orthographic',
}
export const SIDE: WorldCamera = {
  yawDeg: 90,
  pitchDeg: LOWEST_PITCH,
  projection: 'orthographic',
}

/** The canvas's own lens: how wide the perspective view sees, top to bottom. */
export const FIELD_OF_VIEW_DEG = 34
const NARROWEST_LENS = 10
const WIDEST_LENS = 120

/** The lens a camera sees through, held to the lenses the canvas draws well. */
export function lensOf(camera: WorldCamera): number {
  const fov = camera.fovDeg
  if (fov === undefined || !Number.isFinite(fov)) return FIELD_OF_VIEW_DEG
  return Math.min(WIDEST_LENS, Math.max(NARROWEST_LENS, fov))
}

/** The plan view: React Flow draws the canvas itself, untransformed. */
export function isPlan(camera: WorldCamera): boolean {
  return camera.pitchDeg >= 90 && wrapYaw(camera.yawDeg) === 0
}

export function wrapYaw(yawDeg: number): number {
  const wrapped = ((((yawDeg + 180) % 360) + 360) % 360) - 180
  return Object.is(wrapped, -0) ? 0 : wrapped
}

export function clampPitch(pitchDeg: number): number {
  return Math.min(90, Math.max(LOWEST_PITCH, pitchDeg))
}

/** The camera after an orbit drag of `dx`, `dy` screen pixels. */
export function orbit(
  camera: WorldCamera,
  dx: number,
  dy: number,
): WorldCamera {
  return {
    ...camera,
    yawDeg: wrapYaw(camera.yawDeg - dx * 0.3),
    pitchDeg: clampPitch(camera.pitchDeg + dy * 0.3),
  }
}

/** Column-major 4x4, as WebGL and CSS matrix3d both read it. */
export type Mat4 = Float64Array

const mat = (...rows: number[][]): Mat4 => {
  const out = new Float64Array(16)
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) out[c * 4 + r] = rows[r]![c]!
  return out
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r]! * b[c * 4 + k]!
      out[c * 4 + r] = sum
    }
  return out
}

export function transform(m: Mat4, p: readonly number[]): number[] {
  const [x = 0, y = 0, z = 0, w = 1] = p
  return [0, 1, 2, 3].map(
    (r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]! * w,
  )
}

type Vec3 = [number, number, number]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1
  return [a[0] / length, a[1] / length, a[2] / length]
}

/** The box the canvas is drawn in, in CSS pixels. */
export type Box = { width: number; height: number }

/**
 * Everything one frame of a tilted canvas needs, for a box of `box` pixels. World units
 * are the box's pixels at the pivot, so tilting neither grows nor shrinks the middle.
 */
export type WorldFrame = {
  /** Distance from the eye to the pivot, in world units. */
  distance: number
  /** Focal length in pixels: a world unit at the pivot's depth is one pixel. */
  focal: number
  eye: Vec3
  /** World to the eye's frame (the eye looks down its -Z). */
  view: Mat4
  /** Box pixels (x right, y down, on the ground) to world. */
  embed: Mat4
  camera: WorldCamera
  box: Box
}

export function worldFrame(camera: WorldCamera, box: Box): WorldFrame {
  const height = Math.max(1, box.height)
  const focal = height / (2 * Math.tan((lensOf(camera) * Math.PI) / 360))
  const distance = focal
  const yaw = (wrapYaw(camera.yawDeg) * Math.PI) / 180
  const pitch = (clampPitch(camera.pitchDeg) * Math.PI) / 180
  // Ahead along the ground, and the eye behind and above the pivot.
  const ahead: Vec3 = [-Math.sin(yaw), Math.cos(yaw), 0]
  const eye: Vec3 = [
    -ahead[0] * Math.cos(pitch) * distance,
    -ahead[1] * Math.cos(pitch) * distance,
    Math.sin(pitch) * distance,
  ]
  // Look at the pivot with "ahead" as up: never parallel to the view, as the pitch is
  // kept above the ground.
  const back = unit(sub(eye, [0, 0, 0]))
  const right = unit(cross(ahead, back))
  const up = cross(back, right)
  const view = mat(
    [right[0], right[1], right[2], -dot(right, eye)],
    [up[0], up[1], up[2], -dot(up, eye)],
    [back[0], back[1], back[2], -dot(back, eye)],
    [0, 0, 0, 1],
  )
  const embed = mat(
    [1, 0, 0, -box.width / 2],
    [0, -1, 0, box.height / 2],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  )
  return { distance, focal, eye, view, embed, camera, box }
}

/**
 * Eye frame to output pixels (x right, y down) with the pivot at `centre`, as a
 * homogeneous matrix: divide by w. The depth row must stay independent of the others:
 * a browser neither paints nor hit-tests an element whose transform cannot be inverted.
 * Output depth sits near 0 at the pivot.
 */
export function pixelProjection(
  frame: WorldFrame,
  centre: { x: number; y: number },
): Mat4 {
  const { focal, distance } = frame
  if (frame.camera.projection === 'orthographic')
    return mat(
      [1, 0, 0, centre.x],
      [0, -1, 0, centre.y],
      [0, 0, 1, distance],
      [0, 0, 0, 1],
    )
  return mat(
    [focal, 0, -centre.x, 0],
    [0, -focal, -centre.y, 0],
    [0, 0, 0, 1],
    [0, 0, -1, 0],
  )
}

/**
 * The CSS matrix3d for the renderer box: its own pixels, through the camera, back to its
 * own pixels. Apply with transform-origin 0 0.
 */
export function cssMatrix(frame: WorldFrame): Mat4 {
  const centre = { x: frame.box.width / 2, y: frame.box.height / 2 }
  return multiply(
    pixelProjection(frame, centre),
    multiply(frame.view, frame.embed),
  )
}

export function cssMatrixText(m: Mat4): string {
  return `matrix3d(${Array.from(m, (v) => +v.toFixed(9)).join(',')})`
}

/**
 * WebGL clip matrix for a canvas of `output` pixels whose pivot sits at `centre`
 * (the canvas box's middle, measured in that output). Depth spans `near` to `far` of
 * the eye.
 */
export function clipProjection(
  frame: WorldFrame,
  output: Box,
  centre: { x: number; y: number },
): Mat4 {
  const w = Math.max(1, output.width)
  const h = Math.max(1, output.height)
  const near = frame.distance * 0.01
  const far = frame.distance * 400
  if (frame.camera.projection === 'orthographic')
    return mat(
      [2 / w, 0, 0, (2 * centre.x) / w - 1],
      [0, 2 / h, 0, 1 - (2 * centre.y) / h],
      [0, 0, -2 / (far - near), -(far + near) / (far - near)],
      [0, 0, 0, 1],
    )
  const f = frame.focal
  return mat(
    [(2 * f) / w, 0, 1 - (2 * centre.x) / w, 0],
    [0, (2 * f) / h, (2 * centre.y) / h - 1, 0],
    [0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near)],
    [0, 0, -1, 0],
  )
}

/**
 * The ground point, in box pixels, under a point of the box (as the person sees it after
 * the tilt), or undefined when the ray misses the ground (above the horizon).
 */
export function groundUnder(
  frame: WorldFrame,
  at: { x: number; y: number },
): { x: number; y: number } | undefined {
  const centre = { x: frame.box.width / 2, y: frame.box.height / 2 }
  // The ray in eye coordinates.
  let origin: Vec3
  let direction: Vec3
  if (frame.camera.projection === 'orthographic') {
    origin = [at.x - centre.x, centre.y - at.y, 0]
    direction = [0, 0, -1]
  } else {
    origin = [0, 0, 0]
    direction = unit([at.x - centre.x, centre.y - at.y, -frame.focal])
  }
  // Back to world: the view is a rotation and a translation.
  const v = frame.view
  const toWorld = (p: Vec3, w: number): Vec3 => {
    const q: Vec3 = [p[0] - v[12]! * w, p[1] - v[13]! * w, p[2] - v[14]! * w]
    return [
      v[0]! * q[0] + v[1]! * q[1] + v[2]! * q[2],
      v[4]! * q[0] + v[5]! * q[1] + v[6]! * q[2],
      v[8]! * q[0] + v[9]! * q[1] + v[10]! * q[2],
    ]
  }
  const o = toWorld(origin, 1)
  const d = toWorld(direction, 0)
  if (Math.abs(d[2]) < 1e-9) return undefined
  const t = -o[2] / d[2]
  if (t <= 0) return undefined
  const hit = [o[0] + d[0] * t, o[1] + d[1] * t]
  return { x: hit[0]! + frame.box.width / 2, y: frame.box.height / 2 - hit[1]! }
}

function cameraStorageKey(viewId: string): string | undefined {
  const { owner } = useScopedCanvasViews.getState()
  return owner ? ownedCanvasStorageKey('theorem:patch-world:v2', owner, viewId) : undefined
}

function read(viewId: string, key = cameraStorageKey(viewId)): WorldCamera {
  try {
    const raw = key && typeof window !== 'undefined' ? window.localStorage.getItem(key) : null
    // A canvas opens on the tilted ground until its person chooses another view
    // (owner, 2026-12-12: the three-quarter view is the one to live with).
    if (!raw) return HOME
    const parsed = JSON.parse(raw) as Partial<WorldCamera>
    return {
      yawDeg: wrapYaw(Number(parsed.yawDeg) || 0),
      pitchDeg: clampPitch(Number(parsed.pitchDeg ?? 90)),
      projection:
        parsed.projection === 'orthographic' ? 'orthographic' : 'perspective',
      ...(typeof parsed.fovDeg === 'number'
        ? { fovDeg: lensOf({ ...PLAN, fovDeg: parsed.fovDeg }) }
        : {}),
    }
  } catch {
    return HOME
  }
}

/** Each canvas view's camera, for this person on this device. */
export const useWorldCameras = create<{
  cameras: Readonly<Record<string, WorldCamera>>
  set: (viewId: string, camera: WorldCamera, epoch?: number) => void
}>((set) => ({
  cameras: {},
  set: (viewId, camera, epoch) => {
    const authority = useScopedCanvasViews.getState()
    if (authority.owner === undefined || (epoch !== undefined && epoch !== authority.epoch)) return
    const key = cameraStorageKey(viewId)
    const next = {
      yawDeg: wrapYaw(camera.yawDeg),
      pitchDeg: clampPitch(camera.pitchDeg),
      projection: camera.projection,
      ...(camera.fovDeg === undefined ? {} : { fovDeg: lensOf(camera) }),
    }
    set((state) => ({ cameras: { ...state.cameras, [viewId]: next } }))
    try {
      if (key && typeof window !== 'undefined') window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // A full or refused storage keeps the camera for this page only.
    }
  },
}))

// Only this document's current owner has a mounted camera cache.
useScopedCanvasViews.subscribe((state, previous) => {
  if (state.epoch !== previous.epoch || state.owner !== previous.owner) {
    useWorldCameras.setState({ cameras: {} })
  }
})

export function forgetWorldCamera(viewId: string): void {
  const key = cameraStorageKey(viewId)
  try {
    if (key && typeof window !== 'undefined') window.localStorage.removeItem(key)
  } catch {
    // Storage can be unavailable independently of the mounted view.
  }
  useWorldCameras.setState((state) => ({ cameras: { ...state.cameras, [viewId]: HOME } }))
}

export function cameraOf(viewId: string): WorldCamera {
  return useWorldCameras.getState().cameras[viewId] ?? read(viewId)
}

export function useWorldCamera(viewId: string | undefined): WorldCamera {
  const stored = useWorldCameras((state) => viewId ? state.cameras[viewId] : undefined)
  const owner = useScopedCanvasViews((state) => state.owner)
  const key = viewId && owner
    ? ownedCanvasStorageKey('theorem:patch-world:v2', owner, viewId)
    : undefined
  const initial = useMemo(
    () => viewId && key && !stored ? read(viewId, key) : viewId ? HOME : PLAN,
    [viewId, key, stored],
  )
  return stored ?? initial
}
