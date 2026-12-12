// SOURCING: none. What a part's script makes, read from the kernel's answer
// (spatial/src/featurescript.rs), and where a person can take hold of it. A handle is
// found by asking the kernel, not by knowing the shape: each length is nudged, the
// script is run again, and the face that moved most is where that length shows: a flat
// face moving along itself, or a round one (cylinder, sphere) growing about its axis. This runs wherever the kernel does (part.worker.ts in the page, in-process in
// tests), so it takes the kernel's one entry as an argument.
import type { Part } from './part'
import { runRequest } from './part'

export type Vec3 = [number, number, number]

export type PartFace = {
  index: number
  surface: string
  area: number
  center: Vec3
  normal: Vec3 | null
  /** A point on, and the direction of, the axis of a round face. */
  axis?: [Vec3, Vec3] | null
  /** A cylinder's or sphere's radius, mm. */
  radius?: number | null
}

export type PartBody = {
  positions: Array<number>
  normals: Array<number>
  indices: Array<number>
  triangleFaces: Array<number>
  edges: Array<number>
  faces: Array<PartFace>
  volume: number
  surfaceArea: number
  min: Vec3
  max: Vec3
}

export type PartProblem = { line: number | null; message: string }

export type PartRun = {
  bodies: Array<PartBody>
  value: string
  output: Array<string>
  problem: PartProblem | null
  kernel: string
}

/** Where dragging moves a length: a face's middle, the way it moves, mm of face per mm. */
export type PartHandle = {
  name: string
  at: Vec3
  dir: Vec3
  rate: number
}

export type PartSolid = PartRun & { handles: Array<PartHandle> }

export type Kernel = (requestJson: string) => string

export function runPartWith(kernel: Kernel, part: Part): PartRun {
  return JSON.parse(kernel(JSON.stringify(runRequest(part)))) as PartRun
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])

type Flat = PartFace & { normal: Vec3 }
type Round = PartFace & { axis: [Vec3, Vec3]; radius: number }

const facesOf = (run: PartRun) => run.bodies.flatMap((body) => body.faces)
const isFlat = (face: PartFace): face is Flat => face.normal !== null
const isRound = (face: PartFace): face is Round =>
  !isFlat(face) && Boolean(face.axis) && typeof face.radius === 'number'

/** The part of `v` across the unit direction `dir`. */
const across = (v: Vec3, dir: Vec3) => sub(v, scale(dir, dot(v, dir)))

/** Which way is out from a round face's axis toward where the face is. */
function outward(face: Round): { foot: Vec3; out: Vec3 } {
  const [origin, dir] = face.axis
  const off = across(sub(face.center, origin), dir)
  const foot = sub(face.center, off)
  if (length(off) > 1e-6) return { foot, out: scale(off, 1 / length(off)) }
  // A whole turn has its middle on the axis: take the world axis least along it.
  const world: Array<Vec3> = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const pick = world.reduce((best, w) =>
    Math.abs(dot(w, dir)) < Math.abs(dot(best, dir)) ? w : best,
  )
  const side = across(pick, dir)
  return { foot, out: scale(side, 1 / length(side)) }
}

/** How a flat face moved: along itself, and nothing much sideways. */
function flatMove(face: Flat, after: Array<PartFace>): number {
  let match: Flat | undefined
  let nearest = Infinity
  for (const candidate of after) {
    if (!isFlat(candidate) || candidate.surface !== face.surface) continue
    if (dot(candidate.normal, face.normal) < 0.9999) continue
    const far = length(sub(candidate.center, face.center))
    if (far < nearest) {
      nearest = far
      match = candidate
    }
  }
  if (!match) return 0
  const shift = sub(match.center, face.center)
  const along = dot(shift, face.normal)
  // A face that slid sideways more than it moved out is not where this length shows.
  return Math.abs(along) < 0.5 * length(shift) ? 0 : along
}

/** How a round face grew: the same axis, staying put, a different radius. */
function roundMove(face: Round, after: Array<PartFace>): number {
  const [origin, dir] = face.axis
  let grew = 0
  let nearest = Infinity
  for (const candidate of after) {
    if (!isRound(candidate) || candidate.surface !== face.surface) continue
    if (Math.abs(dot(candidate.axis[1], dir)) < 0.9999) continue
    if (length(across(sub(candidate.axis[0], origin), dir)) > 1e-3) continue
    const change = candidate.radius - face.radius
    const far = Math.abs(change) + length(sub(candidate.center, face.center)) * 1e-3
    if (far < nearest) {
      nearest = far
      grew = change
    }
  }
  return grew
}

/** The handles of a part that ran: one per length that moves a face. */
export function handlesWith(kernel: Kernel, part: Part, base: PartRun): Array<PartHandle> {
  if (base.problem || base.bodies.length === 0) return []
  const before = facesOf(base)
  const handles: Array<PartHandle> = []
  for (const parameter of part.parameters) {
    if (parameter.kind !== 'length' || typeof parameter.value !== 'number') continue
    const step = Math.max(0.5, Math.abs(parameter.value) * 0.02)
    const nudged: Part = {
      ...part,
      parameters: part.parameters.map((p) =>
        p.name === parameter.name ? { ...p, value: parameter.value as number + step } : p,
      ),
    }
    const after = runPartWith(kernel, nudged)
    if (after.problem || after.bodies.length === 0) continue
    const moved = facesOf(after)
    let best: PartHandle | undefined
    let bestMove = 1e-4
    for (const face of before) {
      let move = 0
      let at: Vec3 | undefined
      let out: Vec3 | undefined
      if (isFlat(face)) {
        move = flatMove(face, moved)
        at = face.center
        out = face.normal
      } else if (isRound(face)) {
        move = roundMove(face, moved)
        const { foot, out: away } = outward(face)
        at = add(foot, scale(away, face.radius))
        out = away
      }
      if (!at || !out || Math.abs(move) <= bestMove) continue
      bestMove = Math.abs(move)
      best = {
        name: parameter.name,
        at,
        dir: scale(out, move > 0 ? 1 : -1),
        rate: Math.abs(move) / step,
      }
    }
    if (best) handles.push(best)
  }
  return handles
}

export function solidWith(kernel: Kernel, part: Part): PartSolid {
  const run = runPartWith(kernel, part)
  return { ...run, handles: handlesWith(kernel, part, run) }
}

/** How many directions a solid's outline is sampled in. */
const OUTLINE_DIRECTIONS = 48

/**
 * The solid's outermost points, mm: its farthest vertex along each of a spread
 * of directions. Projected, they bound the solid as drawn far closer than its
 * box does: a box's corners stand well clear of anything round.
 */
export function outlineOf(bodies: ReadonlyArray<PartBody>): Array<Vec3> {
  const golden = Math.PI * (3 - Math.sqrt(5))
  const kept = new Set<number>()
  const points: Array<Vec3> = []
  for (let i = 0; i < OUTLINE_DIRECTIONS; i++) {
    // A Fibonacci sphere: directions spread evenly, none favoured.
    const z = 1 - ((i + 0.5) / OUTLINE_DIRECTIONS) * 2
    const r = Math.sqrt(1 - z * z)
    const dir: Vec3 = [Math.cos(golden * i) * r, Math.sin(golden * i) * r, z]
    let best: Vec3 | undefined
    let bestKey = -1
    let far = -Infinity
    bodies.forEach((body, b) => {
      const p = body.positions
      for (let v = 0; v + 2 < p.length; v += 3) {
        const along = p[v]! * dir[0] + p[v + 1]! * dir[1] + p[v + 2]! * dir[2]
        if (along > far) {
          far = along
          best = [p[v]!, p[v + 1]!, p[v + 2]!]
          bestKey = b * 1e9 + v
        }
      }
    })
    if (best && !kept.has(bestKey)) {
      kept.add(bestKey)
      points.push(best)
    }
  }
  return points
}
