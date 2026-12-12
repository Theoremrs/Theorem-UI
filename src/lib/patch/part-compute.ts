// SOURCING: none. What a part's script makes, read from the kernel's answer
// (spatial/src/featurescript.rs), and where a person can take hold of it. A handle is
// found by asking the kernel, not by knowing the shape: each length is nudged, the
// script is run again, and the flat face that moved along itself is where that length
// shows. This runs wherever the kernel does (part.worker.ts in the page, in-process in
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
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])

function planarFaces(run: PartRun) {
  return run.bodies.flatMap((body) =>
    body.faces.filter(
      (face): face is PartFace & { normal: Vec3 } => face.normal !== null,
    ),
  )
}

/** The handles of a part that ran: one per length that moves a flat face. */
export function handlesWith(kernel: Kernel, part: Part, base: PartRun): Array<PartHandle> {
  if (base.problem || base.bodies.length === 0) return []
  const before = planarFaces(base)
  if (before.length === 0) return []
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
    const moved = planarFaces(after)
    let best: PartHandle | undefined
    let bestMove = 0
    for (const face of before) {
      // The same face after the nudge: as flat, facing the same way, and nearest.
      let match: (typeof moved)[number] | undefined
      let nearest = Infinity
      for (const candidate of moved) {
        if (candidate.surface !== face.surface) continue
        if (dot(candidate.normal, face.normal) < 0.9999) continue
        const far = length(sub(candidate.center, face.center))
        if (far < nearest) {
          nearest = far
          match = candidate
        }
      }
      if (!match) continue
      const shift = sub(match.center, face.center)
      const along = dot(shift, face.normal)
      // A face that slid sideways more than it moved out is not where this length shows.
      if (Math.abs(along) < 1e-4 || Math.abs(along) < 0.5 * length(shift)) continue
      if (Math.abs(along) <= bestMove) continue
      bestMove = Math.abs(along)
      const sign = along > 0 ? 1 : -1
      best = {
        name: parameter.name,
        at: face.center,
        dir: [face.normal[0] * sign, face.normal[1] * sign, face.normal[2] * sign],
        rate: Math.abs(along) / step,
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
