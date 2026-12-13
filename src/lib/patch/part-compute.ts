// SOURCING: none. What a part's script makes, read from the kernel's answer
// (spatial/src/featurescript.rs), and where a person can take hold of it. Both are found
// by asking the kernel, not by knowing the shape: each parameter is nudged and the script
// run again. The faces that moved are the ones that parameter makes, so a face picked on
// the solid names its parameters; a flat face moving along itself, or a round one
// (cylinder, sphere) growing about its axis, moved; so did a face of a kind there are
// now more or fewer of. The face a length moved most is where its handle goes. This runs
// wherever the kernel does (part.worker.ts in the page, in-process in tests), so it takes
// the kernel's one entry as an argument.
import type { Part } from './part'
import { runRequest } from './part'
import { readFeaturesWith } from './part-features'
import type { FeatureList, FeatureReader } from './part-features'
import type { StudioFeature } from './studio'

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
  /**
   * The face's persistent name: cadrs's `FaceName`, serialized by cadrs, as a string
   * because its 64-bit numbers would round as JavaScript numbers. Opaque here: kept with a
   * reference to the face and handed back to `resolveFace` after the part runs again.
   */
  name: string
  /** The name in words, after the feature that made the face: "plate / end cap". */
  describe: string
}

export type PartBody = {
  positions: Array<number>
  normals: Array<number>
  indices: Array<number>
  triangleFaces: Array<number>
  edges: Array<number>
  faces: Array<PartFace>
  /** Names of faces merged into another: [merged-away name, the face's name now]. */
  aliases: Array<[string, string]>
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

export type PartSolid = PartRun & {
  handles: Array<PartHandle>
  /**
   * The parameters a face answers to, by `faceKey`, in the part's own order: the ones
   * that make it, or failing those the ones that place it.
   */
  owners: Record<string, Array<string>>
  /** The script's features, when the kernel was given its reader. */
  features?: FeatureList
  /** The features of the part's CADrs document, when it has one (lib/patch/studio). */
  studio?: Array<StudioFeature>
}

/** A face's name across the bodies of one run. */
export const faceKey = (body: number, face: number) => `${body}:${face}`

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
const keyedFacesOf = (run: PartRun) =>
  run.bodies.flatMap((body, b) =>
    body.faces.map((face) => ({ face, key: faceKey(b, face.index) })),
  )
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

/** Faces of one kind: their surface, and the way they face or the size they turn at. */
function kindOf(face: PartFace): string | undefined {
  const round3 = (v: number) => Math.round(v * 1e3) / 1e3
  if (isFlat(face)) return `${face.surface}|${face.normal.map(round3).join(',')}`
  if (isRound(face)) return `${face.surface}|${round3(face.radius)}`
  return undefined
}

function countKinds(faces: Array<PartFace>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const face of faces) {
    const kind = kindOf(face)
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return counts
}

/**
 * What a nudge did to a face: nothing; made it (a flat face moved along itself, a round
 * one grew about its axis); or only placed it (it turned, or its axis moved).
 */
function changeOf(face: PartFace, after: Array<PartFace>): 'none' | 'made' | 'placed' {
  if (isFlat(face)) {
    const parallel = after.some(
      (c) => isFlat(c) && c.surface === face.surface && dot(c.normal, face.normal) >= 0.9999,
    )
    if (!parallel) return 'placed'
    return flatMove(face, after) === 0 ? 'none' : 'made'
  }
  if (isRound(face)) {
    const [origin, dir] = face.axis
    const onAxis = after.some(
      (c) =>
        isRound(c) &&
        c.surface === face.surface &&
        Math.abs(dot(c.axis[1], dir)) >= 0.9999 &&
        length(across(sub(c.axis[0], origin), dir)) <= 1e-3,
    )
    if (!onAxis) return 'placed'
    return Math.abs(roundMove(face, after)) <= 1e-4 ? 'none' : 'made'
  }
  return 'none'
}

/** The value a parameter is nudged to, to see what it makes. */
function nudged(parameter: Part['parameters'][number]): number | boolean | undefined {
  const value = parameter.value
  if (typeof value === 'boolean') return !value
  if (parameter.kind === 'count') {
    const up = value + 1
    return parameter.max !== undefined && up > parameter.max ? value - 1 : up
  }
  const step =
    parameter.kind === 'length'
      ? Math.max(0.5, Math.abs(value) * 0.02)
      : parameter.kind === 'angle'
        ? 1
        : Math.max(parameter.step ?? 0, Math.abs(value) * 0.02, 0.01)
  const up = value + step
  return parameter.max !== undefined && up > parameter.max ? value - step : up
}

/** Where each length can be taken hold of, and which parameters make each face. */
export function readingsWith(
  kernel: Kernel,
  part: Part,
  base: PartRun,
): { handles: Array<PartHandle>; owners: Record<string, Array<string>> } {
  const handles: Array<PartHandle> = []
  const owners: Record<string, Array<string>> = {}
  if (base.problem || base.bodies.length === 0) return { handles, owners }
  // The parameters that make a face, and the ones that only say where it is.
  const made: Record<string, Array<string>> = {}
  const placed: Record<string, Array<string>> = {}
  const before = facesOf(base)
  const keyed = keyedFacesOf(base)
  const kinds = countKinds(before)
  for (const parameter of part.parameters) {
    const to = nudged(parameter)
    if (to === undefined || to === parameter.value) continue
    const after = runPartWith(kernel, {
      ...part,
      parameters: part.parameters.map((p) =>
        p.name === parameter.name ? { ...p, value: to } : p,
      ),
    })
    if (after.problem || after.bodies.length === 0) continue
    const moved = facesOf(after)
    const kindsAfter = countKinds(moved)
    for (const { face, key } of keyed) {
      const kind = kindOf(face)
      // A face of a kind there are now more or fewer of is made by what counts them.
      const change =
        kind !== undefined && kinds.get(kind) !== kindsAfter.get(kind)
          ? 'made'
          : changeOf(face, moved)
      if (change === 'made') (made[key] ??= []).push(parameter.name)
      else if (change === 'placed') (placed[key] ??= []).push(parameter.name)
    }
    if (parameter.kind !== 'length' || typeof parameter.value !== 'number') continue
    const step = (to as number) - parameter.value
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
      // Moved by a step down, the face moves the other way for a step up.
      const sign = (move > 0 ? 1 : -1) * (step > 0 ? 1 : -1)
      best = {
        name: parameter.name,
        at,
        dir: scale(out, sign),
        rate: Math.abs(move / step),
      }
    }
    if (best) handles.push(best)
  }
  for (const { key } of keyed) {
    const names = made[key] ?? placed[key]
    if (names) owners[key] = names
  }
  return { handles, owners }
}

export function solidWith(kernel: Kernel, part: Part, read?: FeatureReader): PartSolid {
  const run = runPartWith(kernel, part)
  const solid: PartSolid = { ...run, ...readingsWith(kernel, part, run) }
  if (read) solid.features = readFeaturesWith(read, part.script)
  return solid
}
