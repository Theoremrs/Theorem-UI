// SOURCING: zustand; lib/patch/assets (the one place a reference becomes a URL) and
// lib/patch/kinds. A 3D model on the canvas stands on the ground with no tile around
// it: the node holding it keeps its place, its connector and its name, and the model
// itself is drawn in the ground's own layer (components/patch/model-layer), so it runs
// under the navigation and the chat box as the ground does. The node says where its
// model stands and how it is turned; the layer draws every model of a canvas at once.
// The turning is plain quaternion arithmetic, kept here so nothing but the layer needs
// a 3D library.
import { create } from 'zustand'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { assetUrl } from './assets'
import { kindForName } from './kinds'
import type { Item, JsonValue } from './types'

/** The file formats the canvas can draw, `part` (CADrs solid), and `rgbd_points` (unprojected RGBD preview). */
export type ModelFormat = 'gltf' | 'stl' | 'obj' | 'ply' | 'part' | 'rgbd_points'

const FORMAT_OF: Record<string, ModelFormat> = {
  'model/gltf-binary': 'gltf',
  'model/gltf+json': 'gltf',
  'model/stl': 'stl',
  'model/obj': 'obj',
  'model/ply': 'ply',
  'model/rgbd-points': 'rgbd_points',
  'application/vnd.theorem.rgbd-points+json': 'rgbd_points',
}

/** A kind that says nothing about what the file is, so its name is asked instead. */
const SAYS_NOTHING = new Set(['', 'application/octet-stream', 'binary/octet-stream'])

/**
 * How to draw an item as a 3D model, or undefined when it is not one the canvas can
 * draw (a kind it has no reader for, or a reference the browser cannot load).
 */
export function drawableModel(
  item: Item,
): { url: string; format: ModelFormat } | undefined {
  if (item.body.at !== 'ref') return undefined
  const kind = item.kind.trim().toLowerCase()
  const name = item.meta?.name
  const named =
    SAYS_NOTHING.has(kind) && typeof name === 'string'
      ? kindForName(name)
      : undefined
  const format = FORMAT_OF[kind] ?? (named ? FORMAT_OF[named] : undefined)
  if (!format) return undefined
  const url = assetUrl(item.body.uri)
  return url ? { url, format } : undefined
}

/** How a model is turned: a unit quaternion, x y z w. */
export type Turn = readonly [number, number, number, number]

const aboutAxis = (x: number, y: number, z: number, angle: number): Turn => {
  const half = Math.sin(angle / 2)
  return [x * half, y * half, z * half, Math.cos(angle / 2)]
}

/** `a` after `b`: turn by `b`, then by `a`. */
const after = (a: Turn, b: Turn): Turn => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]

const unit = (turn: Turn): Turn => {
  const length = Math.hypot(turn[0], turn[1], turn[2], turn[3]) || 1
  const round = (value: number) => Math.round((value / length) * 1e4) / 1e4
  return [round(turn[0]), round(turn[1]), round(turn[2]), round(turn[3])]
}

/**
 * How a model is first seen: from in front, a little to its right and a little above,
 * the three-quarter view a CAD program opens a part in.
 */
export const HOME_TURN: Turn = unit(
  after(aboutAxis(1, 0, 0, 0.5), aboutAxis(0, 1, 0, -0.62)),
)

/** Radians a model turns for each pixel it is dragged. */
export const TURN_PER_PIXEL = 0.01

/**
 * `turn` after a drag of `dx`, `dy` pixels: the model follows the pointer, as a ball
 * under a hand does. The turn is about the screen's axes, whatever way the model
 * already faces.
 */
export function turned(turn: Turn, dx: number, dy: number): Turn {
  const across = aboutAxis(0, 1, 0, dx * TURN_PER_PIXEL)
  const down = aboutAxis(1, 0, 0, dy * TURN_PER_PIXEL)
  return unit(after(across, after(down, turn)))
}

/** The turn kept in `node.ui.turn`, or the first view when there is none. */
export function readTurn(value: JsonValue | undefined): Turn {
  if (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((part) => typeof part === 'number' && Number.isFinite(part))
  ) {
    const [x, y, z, w] = value as Array<number>
    if (Math.hypot(x!, y!, z!, w!) > 1e-6) return unit([x!, y!, z!, w!])
  }
  return HOME_TURN
}

export const sameTurn = (a: Turn, b: Turn) =>
  a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]

/** One model's place on a canvas: a square, in that canvas's own units. */
export type ModelSpot = {
  /** The canvas it is on (its React Flow element), since two can be open at once. */
  canvas: HTMLElement
  url: string
  format: ModelFormat
  x: number
  y: number
  size: number
  turn: Turn
  /**
   * For a part: the radius, in its own millimetres, its square stands for, so a part
   * made larger is drawn larger. A file is sized to its square instead.
   */
  frame?: number
  /** For a part: the points a person can take hold of, in its own millimetres. */
  marks?: ReadonlyArray<ModelMark>
  /** The canonical thing the model stands for (its canvas and node), when known. */
  object?: string
}

/** A point on a part to take hold of, and the way it moves (its own axes, mm). */
export type ModelMark = {
  id: string
  at: readonly [number, number, number]
  dir: readonly [number, number, number]
}

/** Where a mark is on the screen: client pixels, and pixels per millimetre along `dir`. */
export type ShownMark = { id: string; x: number; y: number; dx: number; dy: number }

/** Whether a model has been drawn yet. Absent while it is being fetched. */
export type ModelShown = 'ready' | 'failed'

type Models = {
  spots: Record<string, ModelSpot>
  count: number
  shown: Record<string, ModelShown>
  /** Where each spot's marks were last drawn. */
  marks: Record<string, ReadonlyArray<ShownMark>>
}

export const useModelSpots = create<Models>(() => ({
  spots: {},
  count: 0,
  shown: {},
  marks: {},
}))

/** A part's triangles, in its own millimetres with Z up, by the spot's `url`. */
export type PartMesh = {
  positions: ArrayLike<number>
  normals: ArrayLike<number>
  indices: ArrayLike<number>
  edges: ArrayLike<number>
}

const partMeshes = new Map<string, ReadonlyArray<PartMesh>>()
/** Keep a part's solid where the layer will look for it. */
export function holdPartMesh(url: string, bodies: ReadonlyArray<PartMesh>) {
  partMeshes.set(url, bodies)
  while (partMeshes.size > 64)
    partMeshes.delete(partMeshes.keys().next().value as string)
}
export const partMesh = (url: string) => partMeshes.get(url)

/** Pinhole depth + RGB frame used to unproject a local point-cloud preview before any paid splat task. */
export type RgbdDepthFrame = {
  width: number
  height: number
  fx: number
  fy: number
  cx: number
  cy: number
  /** Linear axial depth per pixel in metres (0 or non-finite means no surface). */
  depth: ArrayLike<number>
  /** Optional RGB bytes [r,g,b,...] in 0..255 or floats in 0..1 (length = width * height * 3). */
  rgb?: ArrayLike<number>
  /** Optional validity mask (0 excludes pixel). */
  mask?: ArrayLike<number>
  /** Optional coordinate convention ('rub' looks along -Z, 'rdf' looks along +Z). Default 'rub'. */
  coordinateSystem?: 'rub' | 'rdf'
  /** Optional pixel stride for fast preview decimation. Default 1. */
  stride?: number
}

export type RgbdPointCloud = {
  /** Interleaved XYZ positions in metres. */
  positions: Float32Array
  /** Interleaved normalized RGB colors in [0, 1]. */
  colors: Float32Array
  pointCount: number
}

/**
 * Unproject a linear axial depth buffer + pinhole intrinsics into 3D points (SD-02 / SD-04).
 * Skips non-finite, zero/negative depths and masked-out pixels.
 */
export function unprojectRgbdPoints(frame: RgbdDepthFrame): RgbdPointCloud {
  const { width, height, fx, fy, cx, cy, depth, rgb, mask } = frame
  const stride = Math.max(1, Math.floor(frame.stride ?? 1))
  const zSign = frame.coordinateSystem === 'rdf' ? 1 : -1
  const ySign = frame.coordinateSystem === 'rdf' ? 1 : -1
  const posList: Array<number> = []
  const colList: Array<number> = []
  const rgbNormalized =
    rgb && rgb.length >= 3 && rgb[0]! <= 1 && rgb[1]! <= 1 && rgb[2]! <= 1

  for (let v = 0; v < height; v += stride) {
    for (let u = 0; u < width; u += stride) {
      const idx = v * width + u
      if (mask && mask[idx] === 0) continue
      const z = depth[idx]
      if (z === undefined || !Number.isFinite(z) || z <= 0) continue
      const x = ((u - cx) * z) / fx
      const y = (((v - cy) * z) / fy) * ySign
      posList.push(x, y, z * zSign)
      if (rgb && idx * 3 + 2 < rgb.length) {
        const scale = rgbNormalized ? 1 : 1 / 255
        colList.push(
          rgb[idx * 3]! * scale,
          rgb[idx * 3 + 1]! * scale,
          rgb[idx * 3 + 2]! * scale,
        )
      } else {
        colList.push(0.8, 0.82, 0.85)
      }
    }
  }

  return {
    positions: Float32Array.from(posList),
    colors: Float32Array.from(colList),
    pointCount: posList.length / 3,
  }
}

const rgbdPreviews = new Map<string, RgbdPointCloud>()
/** Cache an unprojected RGBD point-cloud preview for ModelLayer (`format: 'rgbd_points'`). */
export function holdRgbdPreview(url: string, cloud: RgbdPointCloud) {
  rgbdPreviews.set(url, cloud)
  while (rgbdPreviews.size > 32)
    rgbdPreviews.delete(rgbdPreviews.keys().next().value as string)
}
export const rgbdPreview = (url: string) => rgbdPreviews.get(url)

const sameMarks = (a: ReadonlyArray<ShownMark> | undefined, b: ReadonlyArray<ShownMark>) =>
  a !== undefined &&
  a.length === b.length &&
  a.every(
    (m, i) =>
      m.id === b[i]!.id &&
      Math.abs(m.x - b[i]!.x) < 0.25 &&
      Math.abs(m.y - b[i]!.y) < 0.25 &&
      Math.abs(m.dx - b[i]!.dx) < 0.01 &&
      Math.abs(m.dy - b[i]!.dy) < 0.01,
  )

/** What of a part is under a point on the screen: which of its bodies, which triangle. */
/** A pick on a part: its body, the triangle, and the point hit in the part's millimetres. */
export type PartHit = { body: number; triangle: number; point: [number, number, number] }

type Picker = (key: string, x: number, y: number) => PartHit | undefined
const pickers = new Map<Picker, number>()

/** A drawing surface offers to say what of its parts is under a point. */
export function offerPicker(picker: Picker): () => void {
  pickers.set(picker, useScopedCanvasViews.getState().epoch)
  return () => pickers.delete(picker)
}

/** What of the part at spot `key` is under the client point `x`, `y`, if any. */
export function pickPart(key: string, x: number, y: number): PartHit | undefined {
  const { epoch } = useScopedCanvasViews.getState()
  for (const [picker, mountedEpoch] of pickers) {
    if (mountedEpoch !== epoch) continue
    const hit = picker(key, x, y)
    if (hit) return hit
  }
  return undefined
}

/** The layer's word on where a spot's marks are on the screen. */
export function showMarks(key: string, marks: ReadonlyArray<ShownMark>) {
  useModelSpots.setState((state) =>
    sameMarks(state.marks[key], marks)
      ? state
      : { marks: { ...state.marks, [key]: marks } },
  )
}

const sameSpot = (a: ModelSpot | undefined, b: ModelSpot) =>
  a !== undefined &&
  a.canvas === b.canvas &&
  a.url === b.url &&
  a.format === b.format &&
  a.x === b.x &&
  a.y === b.y &&
  a.size === b.size &&
  a.frame === b.frame &&
  a.marks === b.marks &&
  a.object === b.object &&
  sameTurn(a.turn, b.turn)

/** Say where a model stands. `key` is the node's own, for as long as it is shown. */
export function placeModel(key: string, spot: ModelSpot) {
  useModelSpots.setState((state) => {
    if (sameSpot(state.spots[key], spot)) return state
    const spots = { ...state.spots, [key]: spot }
    return { spots, count: Object.keys(spots).length }
  })
}

export function removeModel(key: string) {
  useModelSpots.setState((state) => {
    if (!(key in state.spots) && !(key in state.shown) && !(key in state.marks))
      return state
    const { [key]: _spot, ...spots } = state.spots
    const { [key]: _shown, ...shown } = state.shown
    const { [key]: _marks, ...marks } = state.marks
    return { spots, shown, marks, count: Object.keys(spots).length }
  })
}

/** The layer's word on a model: it is drawn, or it could not be. */
export function noteModel(key: string, shown: ModelShown) {
  useModelSpots.setState((state) =>
    state.shown[key] === shown
      ? state
      : { shown: { ...state.shown, [key]: shown } },
  )
}

/**
 * One frame a canvas's model layer drew: its identity, the matrices its camera drew it
 * with, and what it drew. A pick is answered against this frame and no other.
 */
export type DrawnFrame = {
  frameId: string
  /** World to the eye's frame, column-major. */
  view: Array<number>
  /** The eye's frame to clip space, column-major, depth -1 to 1 (OpenGL). */
  projection: Array<number>
  /** The drawing surface in client pixels: x, y, width, height. */
  surface: [number, number, number, number]
  /** Drawn pixels per client pixel. */
  pixelRatio: number
  /** Whether the frame went through the tilted canvas's world camera. */
  tilted: boolean
  /** What was drawn, by spot key: what it stands for, the revision drawn, its middle. */
  drawn: Record<
    string,
    { object?: string; revision: string; middle: [number, number, number] }
  >
}

/** What a fenced pick answers: the thing hit in exactly the frame and revision asked. */
export type FencedPick =
  | {
      outcome: 'picked'
      frameId: string
      key: string
      object?: string
      revision: string
      body: number
      triangle: number
      /** The point hit, in the world of the frame. */
      point: [number, number, number]
    }
  | { outcome: 'missed'; frameId: string }
  | {
      outcome: 'refused'
      code: 'no_frame' | 'stale_frame' | 'stale_revision'
      frameId?: string
      revision?: string
    }

/** Which way a layer draws: its WebGL context, or none while that context is lost. */
export type LayerRenderer = 'webgl2' | 'webgl' | 'lost'

/** What a model layer owns, for counting what it leaves behind. */
export type LayerResources = {
  renderers: number
  geometries: number
  textures: number
  programs: number
}

type Layer = {
  viewId?: string
  frame: () => DrawnFrame | undefined
  pick: (
    x: number,
    y: number,
    fence: { frameId: string; revision?: string },
  ) => FencedPick
  renderer: () => LayerRenderer
  resources: () => LayerResources
  /** Work asked of the layer and not yet done: a frame waiting to be drawn, a file read. */
  pending: () => Array<string>
}

const layers = new Map<Layer, number>()
/** What layers still held when they went: kept, so a leak outlives its layer. */
const leftBehind: LayerResources = { renderers: 0, geometries: 0, textures: 0, programs: 0 }

/**
 * A model layer says it is there, and what can be asked of it. Withdrawing it (after it
 * has let go of its own work) counts whatever it still holds as left behind.
 */
export function offerLayer(layer: Layer): () => void {
  layers.set(layer, useScopedCanvasViews.getState().epoch)
  return () => {
    if (!layers.delete(layer)) return
    const held = layer.resources()
    leftBehind.renderers += held.renderers
    leftBehind.geometries += held.geometries
    leftBehind.textures += held.textures
    leftBehind.programs += held.programs
  }
}

const layerOf = (viewId: string) => {
  const { epoch } = useScopedCanvasViews.getState()
  return [...layers.keys()].reverse().find(
    (layer) => layer.viewId === viewId && layers.get(layer) === epoch,
  )
}

/** The last frame the model layer of canvas view `viewId` drew. */
export function drawnFrame(viewId: string): DrawnFrame | undefined {
  return layerOf(viewId)?.frame()
}

/**
 * What of a model is under the client point `x`, `y` in canvas view `viewId`, answered
 * only when the layer's last frame is `fence.frameId` and, given a revision, the model
 * hit was drawn at that revision. Anything else is refused, never answered from a
 * nearer frame or revision.
 */
export function pickFenced(
  viewId: string,
  x: number,
  y: number,
  fence: { frameId: string; revision?: string },
): FencedPick {
  const layer = layerOf(viewId)
  if (!layer) return { outcome: 'refused', code: 'no_frame' }
  return layer.pick(x, y, fence)
}

export function layerRenderer(viewId: string): LayerRenderer | undefined {
  return layerOf(viewId)?.renderer()
}

/** What every model layer on the page owns now. */
export function layerResources(): LayerResources {
  const total: LayerResources = { ...leftBehind }
  for (const layer of layers.keys()) {
    const owned = layer.resources()
    total.renderers += owned.renderers
    total.geometries += owned.geometries
    total.textures += owned.textures
    total.programs += owned.programs
  }
  return total
}

/** Work still waiting in any model layer on the page. */
export function layerPending(): Array<string> {
  return [...layers.keys()].flatMap((layer) => layer.pending())
}
