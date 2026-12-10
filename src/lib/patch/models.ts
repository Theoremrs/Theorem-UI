// SOURCING: zustand; lib/patch/assets (the one place a reference becomes a URL) and
// lib/patch/kinds. A 3D model on the canvas stands on the ground with no tile around
// it: the node holding it keeps its place, its connector and its name, and the model
// itself is drawn in the ground's own layer (components/patch/model-layer), so it runs
// under the navigation and the chat box as the ground does. The node says where its
// model stands and how it is turned; the layer draws every model of a canvas at once.
// The turning is plain quaternion arithmetic, kept here so nothing but the layer needs
// a 3D library.
import { create } from 'zustand'
import { assetUrl } from './assets'
import { kindForName } from './kinds'
import type { Item, JsonValue } from './types'

/** The file formats the canvas can draw. */
export type ModelFormat = 'gltf' | 'stl' | 'obj' | 'ply'

const FORMAT_OF: Record<string, ModelFormat> = {
  'model/gltf-binary': 'gltf',
  'model/gltf+json': 'gltf',
  'model/stl': 'stl',
  'model/obj': 'obj',
  'model/ply': 'ply',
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
}

/** Whether a model has been drawn yet. Absent while it is being fetched. */
export type ModelShown = 'ready' | 'failed'

type Models = {
  spots: Record<string, ModelSpot>
  count: number
  shown: Record<string, ModelShown>
}

export const useModelSpots = create<Models>(() => ({
  spots: {},
  count: 0,
  shown: {},
}))

const sameSpot = (a: ModelSpot | undefined, b: ModelSpot) =>
  a !== undefined &&
  a.canvas === b.canvas &&
  a.url === b.url &&
  a.format === b.format &&
  a.x === b.x &&
  a.y === b.y &&
  a.size === b.size &&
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
    if (!(key in state.spots) && !(key in state.shown)) return state
    const { [key]: _spot, ...spots } = state.spots
    const { [key]: _shown, ...shown } = state.shown
    return { spots, shown, count: Object.keys(spots).length }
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
