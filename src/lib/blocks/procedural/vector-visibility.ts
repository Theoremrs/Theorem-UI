// SOURCING: none: clip-space depth tests for line visibility over this grammar's
// geometry stream; no listed dependency tests line occlusion against it.
import type { Mat4, SceneGeometryStream, Vec2, Vec3 } from './types'

// Computation stays in clip space until all six frustum half-spaces have been
// applied. In screen space both triangle and line NDC depth are affine.
type Clip = [number, number, number, number]
type Interval = [number, number]
type Facet = readonly [Vec3, Vec3, Vec3]
const GRID = 24
const MAX_WORK = 2_000_000
const DEPTH_EPSILON = 1e-7
const SCREEN_EPSILON = 1e-10

export class DrawingBudget {
  private remaining = MAX_WORK

  charge(amount = 1) {
    this.remaining -= amount
    if (this.remaining < 0) throw new RangeError('vector-work-budget-exceeded')
  }
}

function clipPoint(m: Mat4, p: Vec3): Clip {
  const [x, y, z] = p
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ]
}

function distance(p: Clip, face: number): number {
  return p[3] + (face % 2 === 0 ? 1 : -1) * p[face >> 1]!
}

// Restrict t to the part of d(t) >= 0 in the current interval.
function restrict(range: Interval, d0: number, d1: number): boolean {
  if (d0 < 0 && d1 < 0) return false
  if (d0 < 0) range[0] = Math.max(range[0], d0 / (d0 - d1))
  else if (d1 < 0) range[1] = Math.min(range[1], d0 / (d0 - d1))
  return range[0] < range[1]
}

function mix3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]
}

function mixClip(a: Clip, b: Clip, t: number): Clip {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t,
  ]
}

function ndc(p: Clip): Vec3 {
  return [p[0] / p[3], p[1] / p[3], p[2] / p[3]]
}

function clipFacet(input: Clip[]): Vec3[] {
  let polygon = input
  for (let face = 0; face < 6 && polygon.length; face++) {
    const next: Clip[] = []
    let a = polygon[polygon.length - 1]!
    for (const b of polygon) {
      const d0 = distance(a, face),
        d1 = distance(b, face)
      if (d0 < 0 !== d1 < 0) next.push(mixClip(a, b, d0 / (d0 - d1)))
      if (d1 >= 0) next.push(b)
      a = b
    }
    polygon = next
  }
  return polygon.filter((p) => p[3] > 0).map(ndc)
}

function cross(a: Vec3, b: Vec3, p: Vec3) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
}

function hiddenInterval(
  start: Vec3,
  end: Vec3,
  [a, b, c]: Facet,
): Interval | null {
  const area = cross(a, b, c)
  const range: Interval = [0, 1]
  for (const [i, j] of [
    [a, b],
    [b, c],
    [c, a],
  ] as const) {
    if (!restrict(range, cross(i, j, start) / area, cross(i, j, end) / area))
      return null
  }
  const depthDelta = (p: Vec3) =>
    p[2] -
    (a[2] +
      (cross(c, a, p) / area) * (b[2] - a[2]) +
      (cross(a, b, p) / area) * (c[2] - a[2])) -
    DEPTH_EPSILON
  return restrict(range, depthDelta(start), depthDelta(end)) ? range : null
}

function tile(x: number) {
  return Math.min(GRID - 1, Math.max(0, Math.floor((x + 1) * 0.5 * GRID)))
}

function visitTiles(points: readonly Vec3[], visit: (cell: number) => void) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const xmax = tile(Math.max(...xs)),
    ymax = tile(Math.max(...ys))
  for (let x = tile(Math.min(...xs)); x <= xmax; x++)
    for (let y = tile(Math.min(...ys)); y <= ymax; y++) visit(y * GRID + x)
}

export interface VisibleVertex {
  readonly pixels: Vec2
  readonly world: Vec3
}

export class OcclusionIndex {
  private readonly tiles: Facet[][] = Array.from(
    { length: GRID * GRID },
    () => [],
  )

  constructor(
    private matrix: Mat4,
    geometry: SceneGeometryStream,
    private budget: DrawingBudget,
  ) {
    for (const mesh of geometry.meshes) {
      budget.charge()
      for (const tri of mesh.triangles) {
        budget.charge()
        if (!(tri.alpha > 0)) continue
        const corners = [tri.a, tri.b, tri.c].map((p) => clipPoint(matrix, p))
        if (!corners.every((p) => p.every(Number.isFinite))) continue
        const clipped = clipFacet(corners)
        for (let i = 1; i + 1 < clipped.length; i++) {
          const face: Facet = [clipped[0]!, clipped[i]!, clipped[i + 1]!]
          if (Math.abs(cross(...face)) <= SCREEN_EPSILON) continue
          visitTiles(face, (cell) => {
            budget.charge()
            this.tiles[cell]!.push(face)
          })
        }
      }
    }
  }

  visibleSegments(
    a: Vec3,
    b: Vec3,
    width: number,
    height: number,
  ): [VisibleVertex, VisibleVertex][] {
    this.budget.charge()
    const ca = clipPoint(this.matrix, a),
      cb = clipPoint(this.matrix, b)
    if (!ca.every(Number.isFinite) || !cb.every(Number.isFinite)) return []
    const clipped: Interval = [0, 1]
    for (let face = 0; face < 6; face++)
      if (!restrict(clipped, distance(ca, face), distance(cb, face))) return []
    const left = mixClip(ca, cb, clipped[0]),
      right = mixClip(ca, cb, clipped[1])
    if (left[3] <= 0 || right[3] <= 0) return []
    const from = ndc(left),
      to = ndc(right)
    if (Math.hypot(to[0] - from[0], to[1] - from[1]) <= SCREEN_EPSILON)
      return []

    const candidates = new Set<Facet>()
    visitTiles([from, to], (cell) => {
      const list = this.tiles[cell]!
      this.budget.charge(list.length + 1)
      for (const tri of list) candidates.add(tri)
    })
    const hidden: Interval[] = []
    for (const tri of candidates) {
      const hit = hiddenInterval(from, to, tri)
      if (hit) hidden.push(hit)
    }
    hidden.sort((x, y) => x[0] - y[0])
    const vertex = (t: number): VisibleVertex => {
      const p = mix3(from, to, t)
      // Perspective-correct inverse interpolation into the original segment.
      const s = (t * left[3]) / ((1 - t) * right[3] + t * left[3])
      return {
        pixels: [
          Math.min(width, Math.max(0, (p[0] + 1) * 0.5 * width)),
          Math.min(height, Math.max(0, (1 - p[1]) * 0.5 * height)),
        ],
        world: mix3(a, b, clipped[0] + s * (clipped[1] - clipped[0])),
      }
    }
    const result: [VisibleVertex, VisibleVertex][] = []
    let last = 0
    for (const [lo, hi] of hidden) {
      if (lo - last > SCREEN_EPSILON) result.push([vertex(last), vertex(lo)])
      last = Math.max(last, hi)
      if (last >= 1) break
    }
    if (1 - last > SCREEN_EPSILON) result.push([vertex(last), vertex(1)])
    return result
  }
}
