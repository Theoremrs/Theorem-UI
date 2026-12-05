/**
 * Initial domain-independent field, image, topology, and modulation operator
 * library for `@theorem/procedural` (PlayCanvas Artifact Pipeline 1.0, §5 & PAP-T13).
 *
 * Every operator here is mathematically specified, deterministic under replay,
 * and registered in `createBuiltinOperators` as well as directly callable for
 * verification and custom pipelines:
 *  - Affine 2D scalar field (`field.affine`)
 *  - Unnormalized 3x3 Sobel gradients + magnitude (`field.sobel`)
 *  - Marching-squares scalar isoline contour extraction (`field.contour`)
 *  - 8-connected plateau local maxima with hysteresis + stable lifetime IDs (`field.maxima`)
 *  - Vector-field streamline integration with exact boundary clipping (`field.streamline`)
 *  - Exact CCW 2D Bowyer-Watson Delaunay triangulation (`geom.delaunay`)
 *  - Adaptive dyadic quadtree subdivision (`field.quadtree`)
 *  - Ordered 4x4 Bayer dithering in linear normalized luminance (`image.dither`)
 *  - Recorded-band linear-interpolation & explicit-time modulation (`signal.recordedModulation`)
 */
import type { OperatorDefinition, ScalarField2D, VisualTopologyOverlay } from './types'

const EPSILON = 1e-9

export interface SobelGradientSample {
  readonly x: number
  readonly y: number
  readonly gx: number
  readonly gy: number
  readonly magnitude: number
  readonly angle: number
}

export interface LocalMaximaFeature {
  readonly id: string
  readonly x: number
  readonly y: number
  readonly value: number
}

export interface LocalMaximaFrameInput {
  readonly frameId: string
  readonly values: ReadonlyArray<number>
}

export interface LocalMaximaFrameOutput {
  readonly frameId: string
  readonly features: Array<LocalMaximaFeature>
}

export interface StreamlineCaseInput {
  readonly id: string
  readonly bounds: readonly [number, number, number, number]
  readonly start: readonly [number, number]
  readonly vector: readonly [number, number]
  readonly step: number
  readonly maxSteps: number
}

export interface StreamlinePoint {
  readonly x: number
  readonly y: number
  readonly t: number
}

export interface StreamlineOutput {
  readonly caseId: string
  readonly points: Array<StreamlinePoint>
  readonly termination: 'boundary' | 'max-steps' | 'stationary'
}

export interface QuadtreeLeaf {
  readonly id: string
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  readonly depth: number
  readonly importance: number
}

export interface QuadtreeSubdivisionSpec {
  readonly bounds: readonly [number, number, number, number]
  readonly maxDepth: number
  readonly splitThreshold: number
  readonly highRegion: readonly [number, number, number, number]
  readonly insideImportance: number
  readonly outsideImportance: number
}

export interface BayerDitherSpec {
  readonly width: number
  readonly height: number
  readonly ranks: ReadonlyArray<ReadonlyArray<number>>
  readonly offset: readonly [number, number]
  readonly fields: ReadonlyArray<{
    readonly id: string
    readonly values: ReadonlyArray<number>
  }>
}

export interface BayerDitherOutput {
  readonly id: string
  readonly bits: Array<number>
}

export interface RecordedBandTrack {
  readonly id: string
  readonly times: ReadonlyArray<number>
  readonly bands: Record<string, ReadonlyArray<number>>
}

export interface RecordedBandModulationSpec {
  readonly recording: RecordedBandTrack
  readonly selectedBand: string
  readonly queryTimes: ReadonlyArray<number>
  readonly bias: number
  readonly gain: number
  readonly timeSlope: number
}

/** Evaluates `v(x, y) = a*x + b*y + c` in row-major order over `width x height`. */
export function computeAffineScalarField(
  width: number,
  height: number,
  a: number,
  b: number,
  c: number,
  id = 'affine-field',
): ScalarField2D {
  const values: Array<number> = new Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      values[y * width + x] = a * x + b * y + c
    }
  }
  return {
    kind: 'field',
    id,
    width,
    height,
    values,
    bounds: [0, 0, Math.max(0, width - 1), Math.max(0, height - 1)],
  }
}

/**
 * Unnormalized 3x3 Sobel gradient on interior pixels `(1..width-2, 1..height-2)`.
 * On an affine grid `a*x + b*y + c`, yields exact `gx = 8*a` and `gy = 8*b`.
 */
export function computeSobel3x3(
  width: number,
  height: number,
  values: ReadonlyArray<number>,
): Array<SobelGradientSample> {
  const out: Array<SobelGradientSample> = []
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const tl = values[(y - 1) * width + (x - 1)]!
      const tc = values[(y - 1) * width + x]!
      const tr = values[(y - 1) * width + (x + 1)]!
      const ml = values[y * width + (x - 1)]!
      const mr = values[y * width + (x + 1)]!
      const bl = values[(y + 1) * width + (x - 1)]!
      const bc = values[(y + 1) * width + x]!
      const br = values[(y + 1) * width + (x + 1)]!
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br
      out.push({
        x,
        y,
        gx,
        gy,
        magnitude: Math.hypot(gx, gy),
        angle: Math.atan2(gy, gx),
      })
    }
  }
  return out
}

/**
 * Exact marching-squares isoline contour extraction clipped to `[0, width-1] x [0, height-1]`.
 * Chains cell segments into an ordered polyline whose endpoints lie on the domain boundary
 * whenever the isoline exits the grid.
 */
export function extractIsolineContour(
  width: number,
  height: number,
  values: ReadonlyArray<number>,
  threshold: number,
): Array<[number, number]> {
  type Pt = [number, number]
  const segments: Array<[Pt, Pt]> = []

  const interp = (
    x0: number,
    y0: number,
    v0: number,
    x1: number,
    y1: number,
    v1: number,
  ): Pt => {
    const dv = v1 - v0
    const t = Math.abs(dv) < 1e-15 ? 0.5 : (threshold - v0) / dv
    const clamped = Math.max(0, Math.min(1, t))
    return [x0 + (x1 - x0) * clamped, y0 + (y1 - y0) * clamped]
  }

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const v00 = values[y * width + x]!
      const v10 = values[y * width + (x + 1)]!
      const v11 = values[(y + 1) * width + (x + 1)]!
      const v01 = values[(y + 1) * width + x]!

      const crossings: Array<Pt> = []
      const pushUnique = (pt: Pt) => {
        if (!crossings.some((p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) < 1e-9)) {
          crossings.push(pt)
        }
      }

      // Edge 0: bottom (x,y)-(x+1,y)
      if ((v00 - threshold) * (v10 - threshold) <= 0 && (v00 !== v10 || v00 === threshold)) {
        if (v00 === threshold && v10 === threshold) {
          pushUnique([x, y])
          pushUnique([x + 1, y])
        } else {
          pushUnique(interp(x, y, v00, x + 1, y, v10))
        }
      }
      // Edge 1: right (x+1,y)-(x+1,y+1)
      if ((v10 - threshold) * (v11 - threshold) <= 0 && (v10 !== v11 || v10 === threshold)) {
        if (v10 === threshold && v11 === threshold) {
          pushUnique([x + 1, y])
          pushUnique([x + 1, y + 1])
        } else {
          pushUnique(interp(x + 1, y, v10, x + 1, y + 1, v11))
        }
      }
      // Edge 2: top (x+1,y+1)-(x,y+1)
      if ((v11 - threshold) * (v01 - threshold) <= 0 && (v11 !== v01 || v11 === threshold)) {
        if (v11 === threshold && v01 === threshold) {
          pushUnique([x + 1, y + 1])
          pushUnique([x, y + 1])
        } else {
          pushUnique(interp(x + 1, y + 1, v11, x, y + 1, v01))
        }
      }
      // Edge 3: left (x,y+1)-(x,y)
      if ((v01 - threshold) * (v00 - threshold) <= 0 && (v01 !== v00 || v01 === threshold)) {
        if (v01 === threshold && v00 === threshold) {
          pushUnique([x, y + 1])
          pushUnique([x, y])
        } else {
          pushUnique(interp(x, y + 1, v01, x, y, v00))
        }
      }

      if (crossings.length === 2) {
        segments.push([crossings[0]!, crossings[1]!])
      } else if (crossings.length === 4) {
        // Saddle disambiguation via cell center average
        const center = 0.25 * (v00 + v10 + v11 + v01)
        const b00 = v00 >= threshold
        if ((center >= threshold) === b00) {
          segments.push([crossings[0]!, crossings[3]!], [crossings[1]!, crossings[2]!])
        } else {
          segments.push([crossings[0]!, crossings[1]!], [crossings[2]!, crossings[3]!])
        }
      }
    }
  }

  if (segments.length === 0) return []

  const nearPt = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6
  const used = new Array<boolean>(segments.length).fill(false)
  const chains: Array<Array<Pt>> = []

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue
    used[i] = true
    const chain: Array<Pt> = [segments[i]![0], segments[i]![1]]
    let extended = true
    while (extended) {
      extended = false
      for (let j = 0; j < segments.length; j++) {
        if (used[j]) continue
        const [p0, p1] = segments[j]!
        const tail = chain[chain.length - 1]!
        const head = chain[0]!
        if (nearPt(tail, p0)) {
          chain.push(p1)
          used[j] = true
          extended = true
        } else if (nearPt(tail, p1)) {
          chain.push(p0)
          used[j] = true
          extended = true
        } else if (nearPt(head, p1)) {
          chain.unshift(p0)
          used[j] = true
          extended = true
        } else if (nearPt(head, p0)) {
          chain.unshift(p1)
          used[j] = true
          extended = true
        }
      }
    }
    chains.push(chain)
  }

  // Return the longest connected contour chain
  chains.sort((a, b) => b.length - a.length)
  return chains[0]!
}

/**
 * Deterministic 8-connected equal-plateau local maxima tracker with hysteresis
 * birth/retain thresholds and strictly monotonic never-reused lifetime IDs.
 */
export class LocalMaximaTracker {
  private readonly activeByCoord = new Map<string, string>()
  private serial = 0

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly birthThreshold: number,
    private readonly retainThreshold: number,
  ) {}

  step(frame: LocalMaximaFrameInput): LocalMaximaFrameOutput {
    const { width, height } = this
    const values = frame.values
    const visited = new Uint8Array(width * height)
    const plateaus: Array<{ x: number; y: number; value: number }> = []

    const dirs = [
      [-1, -1], [0, -1], [1, -1],
      [-1, 0],           [1, 0],
      [-1, 1],  [0, 1],  [1, 1],
    ] as const

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x
        if (visited[idx]) continue
        const val = values[idx]!
        // Flood-fill 8-connected equal-value plateau
        const queue: Array<number> = [idx]
        visited[idx] = 1
        let minIdx = idx
        let isLocalMax = true
        let hasStrictlyLowerNeighbor = false

        while (queue.length > 0) {
          const cur = queue.shift()!
          if (cur < minIdx) minIdx = cur
          const cx = cur % width
          const cy = Math.floor(cur / width)
          for (const [dx, dy] of dirs) {
            const nx = cx + dx
            const ny = cy + dy
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue
            const nIdx = ny * width + nx
            const nVal = values[nIdx]!
            if (Math.abs(nVal - val) <= 1e-12) {
              if (!visited[nIdx]) {
                visited[nIdx] = 1
                queue.push(nIdx)
              }
            } else if (nVal > val + 1e-12) {
              isLocalMax = false
            } else {
              hasStrictlyLowerNeighbor = true
            }
          }
        }

        if (isLocalMax && hasStrictlyLowerNeighbor) {
          plateaus.push({
            x: minIdx % width,
            y: Math.floor(minIdx / width),
            value: val,
          })
        }
      }
    }

    // Sort deterministically by row-major coordinate before assigning birth IDs
    plateaus.sort((a, b) => a.y - b.y || a.x - b.x)

    const nextActive = new Map<string, string>()
    const features: Array<LocalMaximaFeature> = []
    for (const p of plateaus) {
      const coordKey = `${p.x},${p.y}`
      const existingId = this.activeByCoord.get(coordKey)
      const threshold = existingId !== undefined ? this.retainThreshold : this.birthThreshold
      if (p.value >= threshold) {
        const id = existingId ?? `maxima-feature-${++this.serial}`
        nextActive.set(coordKey, id)
        features.push({ id, x: p.x, y: p.y, value: p.value })
      }
    }

    this.activeByCoord.clear()
    for (const [k, v] of nextActive) {
      this.activeByCoord.set(k, v)
    }
    return { frameId: frame.frameId, features }
  }
}

/** Runs a full deterministic maxima sequence + fresh-tracker replay. */
export function evaluateLocalMaximaSequence(spec: {
  readonly width: number
  readonly height: number
  readonly birthThreshold: number
  readonly retainThreshold: number
  readonly frames: ReadonlyArray<LocalMaximaFrameInput>
}): {
  readonly frames: Array<LocalMaximaFrameOutput>
  readonly replay: Array<LocalMaximaFrameOutput>
} {
  const runOnce = () => {
    const tracker = new LocalMaximaTracker(
      spec.width,
      spec.height,
      spec.birthThreshold,
      spec.retainThreshold,
    )
    return spec.frames.map((frame) => tracker.step(frame))
  }
  return { frames: runOnce(), replay: runOnce() }
}

/**
 * Integrates `dx/dt = vector` inside rectangular `bounds = [xmin, ymin, xmax, ymax]`,
 * sampling the initial point, every step, and the exact clipped boundary exit point.
 * Boundary exit takes precedence over step cap when reached at or before `step * maxSteps`.
 */
export function traceStreamlineCase(fixture: StreamlineCaseInput): StreamlineOutput {
  const [x0, y0] = fixture.start
  const [vx, vy] = fixture.vector
  if (vx === 0 && vy === 0) {
    return {
      caseId: fixture.id,
      points: [{ x: x0, y: y0, t: 0 }],
      termination: 'stationary',
    }
  }

  const [xmin, ymin, xmax, ymax] = fixture.bounds
  const step = fixture.step
  const maxSteps = fixture.maxSteps

  const points: Array<StreamlinePoint> = [{ x: x0, y: y0, t: 0 }]
  let x = x0
  let y = y0
  let t = 0

  for (let n = 0; n < maxSteps; n++) {
    const tx = vx > 0 ? (xmax - x) / vx : vx < 0 ? (xmin - x) / vx : Infinity
    const ty = vy > 0 ? (ymax - y) / vy : vy < 0 ? (ymin - y) / vy : Infinity
    const dtHit = Math.min(tx, ty)

    if (dtHit <= step + EPSILON) {
      const dt = Math.max(0, dtHit)
      if (dt > EPSILON) {
        t += dt
        x = x0 + vx * t
        y = y0 + vy * t
        points.push({ x, y, t })
      }
      return { caseId: fixture.id, points, termination: 'boundary' }
    }

    t = (n + 1) * step
    x = x0 + vx * t
    y = y0 + vy * t
    points.push({ x, y, t })
  }

  return { caseId: fixture.id, points, termination: 'max-steps' }
}

/**
 * Exact 2D CCW Bowyer-Watson Delaunay triangulation.
 * Guarantees nondegenerate CCW triangles (`twiceArea > 0`), manifold edge sharing,
 * complete convex hull coverage, and the empty-circumcircle invariant.
 */
export function delaunayTriangulate2D(
  points: ReadonlyArray<readonly [number, number]>,
): Array<[number, number, number]> {
  const n = points.length
  if (n < 3) return []

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const dx = Math.max(1, maxX - minX)
  const dy = Math.max(1, maxY - minY)
  const deltaMax = Math.max(dx, dy)
  const midX = (minX + maxX) * 0.5
  const midY = (minY + maxY) * 0.5

  // Super-triangle vertices appended at indices n, n+1, n+2 in CCW order
  const coords: Array<[number, number]> = [
    ...points.map((p): [number, number] => [p[0], p[1]]),
    [midX - 20 * deltaMax, midY - deltaMax],
    [midX + 20 * deltaMax, midY - deltaMax],
    [midX, midY + 20 * deltaMax],
  ]

  const orient2d = (ia: number, ib: number, ic: number): number => {
    const a = coords[ia]!
    const b = coords[ib]!
    const c = coords[ic]!
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  }

  const inCircumcircle = (tri: [number, number, number], ip: number): boolean => {
    const a = coords[tri[0]]!
    const b = coords[tri[1]]!
    const c = coords[tri[2]]!
    const p = coords[ip]!
    const ax = a[0] - p[0]
    const ay = a[1] - p[1]
    const bx = b[0] - p[0]
    const by = b[1] - p[1]
    const cx = c[0] - p[0]
    const cy = c[1] - p[1]
    const det =
      (ax * ax + ay * ay) * (bx * cy - by * cx) -
      (bx * bx + by * by) * (ax * cy - ay * cx) +
      (cx * cx + cy * cy) * (ax * by - ay * bx)
    return det > 1e-11
  }

  const makeCcw = (ia: number, ib: number, ic: number): [number, number, number] =>
    orient2d(ia, ib, ic) >= 0 ? [ia, ib, ic] : [ia, ic, ib]

  let triangles: Array<[number, number, number]> = [makeCcw(n, n + 1, n + 2)]

  for (let ip = 0; ip < n; ip++) {
    const bad: Array<[number, number, number]> = []
    const good: Array<[number, number, number]> = []
    for (const tri of triangles) {
      if (inCircumcircle(tri, ip)) bad.push(tri)
      else good.push(tri)
    }

    // Collect directed boundary edges of the polygonal hole
    const edgeCounts = new Map<string, { u: number; v: number; count: number }>()
    for (const tri of bad) {
      const triEdges: Array<[number, number]> = [
        [tri[0], tri[1]],
        [tri[1], tri[2]],
        [tri[2], tri[0]],
      ]
      for (const [u, v] of triEdges) {
        const key = u < v ? `${u},${v}` : `${v},${u}`
        const existing = edgeCounts.get(key)
        if (existing) existing.count += 1
        else edgeCounts.set(key, { u, v, count: 1 })
      }
    }

    for (const entry of edgeCounts.values()) {
      if (entry.count === 1) {
        const candidate = makeCcw(entry.u, entry.v, ip)
        if (orient2d(candidate[0], candidate[1], candidate[2]) > 1e-11) {
          good.push(candidate)
        }
      }
    }
    triangles = good
  }

  // Remove any triangle touching the super-triangle vertices
  return triangles.filter((tri) => tri[0] < n && tri[1] < n && tri[2] < n)
}

/** Builds a decorative visual-topology overlay from Delaunay triangulation without mutating semantic graph edges. */
export function buildDecorativeDelaunayOverlay(
  points: ReadonlyArray<readonly [number, number]>,
  encoding = 'delaunay-mesh',
): VisualTopologyOverlay {
  return {
    kind: 'visual-topology',
    decorative: true,
    encoding,
    triangles: delaunayTriangulate2D(points),
  }
}

function positiveOverlapArea(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): number {
  const ox = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
  const oy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  return ox * oy
}

/**
 * Deterministic adaptive quadtree subdivision.
 * Splits a cell iff `importance > splitThreshold && depth < maxDepth`, producing
 * exact dyadic leaves with non-overlapping complete domain coverage.
 */
export function subdivideQuadtree(spec: QuadtreeSubdivisionSpec): Array<QuadtreeLeaf> {
  const leaves: Array<QuadtreeLeaf> = []

  const importanceAt = (bounds: readonly [number, number, number, number]): number =>
    positiveOverlapArea(bounds, spec.highRegion) > 0
      ? spec.insideImportance
      : spec.outsideImportance

  const visit = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    depth: number,
    pathId: string,
  ): void => {
    const importance = importanceAt([x0, y0, x1, y1])
    if (importance > spec.splitThreshold && depth < spec.maxDepth) {
      const mx = (x0 + x1) * 0.5
      const my = (y0 + y1) * 0.5
      visit(x0, y0, mx, my, depth + 1, `${pathId}-0`)
      visit(mx, y0, x1, my, depth + 1, `${pathId}-1`)
      visit(x0, my, mx, y1, depth + 1, `${pathId}-2`)
      visit(mx, my, x1, y1, depth + 1, `${pathId}-3`)
    } else {
      leaves.push({
        id: pathId,
        x0,
        y0,
        x1,
        y1,
        depth,
        importance,
      })
    }
  }

  visit(spec.bounds[0], spec.bounds[1], spec.bounds[2], spec.bounds[3], 0, 'qt-root')
  return leaves
}

/** Ordered 4x4 Bayer dithering in linear normalized luminance (`luminance >= (rank + 0.5) / 16`). */
export function applyOrderedBayerDither4x4(spec: BayerDitherSpec): Array<BayerDitherOutput> {
  const [ox, oy] = spec.offset
  return spec.fields.map((field) => {
    const bits = new Array<number>(spec.width * spec.height)
    for (let index = 0; index < bits.length; index++) {
      const x = index % spec.width
      const y = Math.floor(index / spec.width)
      const rank = spec.ranks[(y + oy) % 4]![(x + ox) % 4]!
      const threshold = (rank + 0.5) / 16
      bits[index] = field.values[index]! >= threshold ? 1 : 0
    }
    return { id: field.id, bits }
  })
}

/** Evaluates `bias + gain * selectedBand(t) + timeSlope * t` via piecewise-linear interpolation. */
export function evaluateRecordedBandModulation(
  spec: RecordedBandModulationSpec,
): Array<{ readonly t: number; readonly value: number }> {
  const times = spec.recording.times
  const bandValues = spec.recording.bands[spec.selectedBand]
  if (!bandValues || times.length === 0 || bandValues.length !== times.length) {
    throw new Error(`Recorded band "${spec.selectedBand}" is missing or mismatched with times.`)
  }

  const sampleBand = (t: number): number => {
    if (t <= times[0]!) return bandValues[0]!
    if (t >= times[times.length - 1]!) return bandValues[bandValues.length - 1]!
    for (let i = 0; i < times.length - 1; i++) {
      const t0 = times[i]!
      const t1 = times[i + 1]!
      if (t <= t1) {
        const span = t1 - t0
        const w = span <= 0 ? 0 : (t - t0) / span
        return bandValues[i]! * (1 - w) + bandValues[i + 1]! * w
      }
    }
    return bandValues[bandValues.length - 1]!
  }

  return spec.queryTimes.map((t) => ({
    t,
    value: spec.bias + spec.gain * sampleBand(t) + spec.timeSlope * t,
  }))
}

/** Registers the initial field, image, topology, and modulation operator definitions. */
export function createFieldOperators(): Array<OperatorDefinition> {
  return [
    {
      opType: 'field.affine',
      family: 'FIELD',
      label: 'Affine Scalar Field',
      description: 'Generates a deterministic 2D affine scalar field v(x, y) = a*x + b*y + c.',
      inputs: [],
      outputs: [{ name: 'field', kind: 'field' }],
      defaultParams: { width: 8, height: 8, a: 0.25, b: 0.5, c: 0 },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu', 'webgpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params, ctx) => ({
        field: computeAffineScalarField(
          Number(params.width ?? 8),
          Number(params.height ?? 8),
          Number(params.a ?? 0.25),
          Number(params.b ?? 0.5),
          Number(params.c ?? 0),
          ctx.nodeId,
        ),
      }),
    },
    {
      opType: 'field.sobel',
      family: 'FIELD',
      label: 'Sobel 3x3 Gradient',
      description: 'Computes unnormalized 3x3 Sobel X/Y gradients and magnitude over interior samples.',
      inputs: [{ name: 'field', kind: 'field' }],
      outputs: [{ name: 'gradients', kind: 'table' }],
      defaultParams: {},
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu', 'webgpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (inputs) => {
        const field = inputs.field as ScalarField2D | undefined
        if (!field || field.kind !== 'field') return { gradients: [] }
        return { gradients: computeSobel3x3(field.width, field.height, field.values) }
      },
    },
    {
      opType: 'field.contour',
      family: 'FIELD',
      label: 'Scalar Isoline Contour',
      description: 'Extracts exact marching-squares isoline contour vertices clipped to domain bounds.',
      inputs: [{ name: 'field', kind: 'field' }],
      outputs: [{ name: 'contour', kind: 'table' }],
      defaultParams: { threshold: 0.5 },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (inputs, params) => {
        const field = inputs.field as ScalarField2D | undefined
        if (!field || field.kind !== 'field') return { contour: [] }
        return {
          contour: extractIsolineContour(
            field.width,
            field.height,
            field.values,
            Number(params.threshold ?? 0.5),
          ),
        }
      },
    },
    {
      opType: 'field.maxima',
      family: 'FIELD',
      label: 'Hysteresis Local Maxima',
      description: 'Tracks 8-connected equal-plateau local maxima with hysteresis and stable lifetime IDs.',
      inputs: [],
      outputs: [{ name: 'sequence', kind: 'table' }],
      defaultParams: { width: 7, height: 5, birthThreshold: 0.7, retainThreshold: 0.4, frames: [] },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => ({
        sequence: evaluateLocalMaximaSequence({
          width: Number(params.width ?? 7),
          height: Number(params.height ?? 5),
          birthThreshold: Number(params.birthThreshold ?? 0.7),
          retainThreshold: Number(params.retainThreshold ?? 0.4),
          frames: Array.isArray(params.frames)
            ? (params.frames as ReadonlyArray<LocalMaximaFrameInput>)
            : [],
        }),
      }),
    },
    {
      opType: 'field.streamline',
      family: 'FIELD',
      label: 'Vector Streamline Integrator',
      description: 'Integrates vector-field streamlines with exact rectangular boundary clipping.',
      inputs: [],
      outputs: [{ name: 'streamlines', kind: 'table' }],
      defaultParams: { cases: [] },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => ({
        streamlines: (
          Array.isArray(params.cases) ? (params.cases as ReadonlyArray<StreamlineCaseInput>) : []
        ).map(traceStreamlineCase),
      }),
    },
    {
      opType: 'geom.delaunay',
      family: 'GEOMETRY',
      label: 'Delaunay Triangulation',
      description: 'Exact CCW 2D Bowyer-Watson Delaunay triangulation with decorative visual-topology tag.',
      inputs: [],
      outputs: [
        { name: 'triangles', kind: 'table' },
        { name: 'overlay', kind: 'any' },
      ],
      defaultParams: { points: [], encoding: 'delaunay-mesh' },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => {
        const pts = Array.isArray(params.points)
          ? (params.points as ReadonlyArray<readonly [number, number]>)
          : []
        const triangles = delaunayTriangulate2D(pts)
        return {
          triangles,
          overlay: {
            kind: 'visual-topology',
            decorative: true,
            encoding: typeof params.encoding === 'string' ? params.encoding : 'delaunay-mesh',
            triangles,
          } satisfies VisualTopologyOverlay,
        }
      },
    },
    {
      opType: 'field.quadtree',
      family: 'FIELD',
      label: 'Adaptive Quadtree Subdivision',
      description: 'Recursively refines dyadic cells whose importance exceeds splitThreshold below maxDepth.',
      inputs: [],
      outputs: [{ name: 'leaves', kind: 'table' }],
      defaultParams: {
        bounds: [0, 0, 1, 1],
        maxDepth: 2,
        splitThreshold: 0.45,
        highRegion: [0, 0, 0.5, 0.5],
        insideImportance: 0.85,
        outsideImportance: 0.15,
      },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => ({
        leaves: subdivideQuadtree({
          bounds: params.bounds as readonly [number, number, number, number],
          maxDepth: Number(params.maxDepth ?? 2),
          splitThreshold: Number(params.splitThreshold ?? 0.45),
          highRegion: params.highRegion as readonly [number, number, number, number],
          insideImportance: Number(params.insideImportance ?? 0.85),
          outsideImportance: Number(params.outsideImportance ?? 0.15),
        }),
      }),
    },
    {
      opType: 'image.dither',
      family: 'MEDIA',
      label: 'Ordered 4x4 Bayer Dither',
      description: 'Applies linear-luminance ordered 4x4 Bayer threshold dithering.',
      inputs: [],
      outputs: [{ name: 'outputs', kind: 'image' }],
      defaultParams: {
        width: 8,
        height: 8,
        ranks: [
          [0, 8, 2, 10],
          [12, 4, 14, 6],
          [3, 11, 1, 9],
          [15, 7, 13, 5],
        ],
        offset: [0, 0],
        fields: [],
      },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu', 'webgl2'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => ({
        outputs: applyOrderedBayerDither4x4({
          width: Number(params.width ?? 8),
          height: Number(params.height ?? 8),
          ranks: params.ranks as ReadonlyArray<ReadonlyArray<number>>,
          offset: params.offset as readonly [number, number],
          fields: Array.isArray(params.fields)
            ? (params.fields as BayerDitherSpec['fields'])
            : [],
        }),
      }),
    },
    {
      opType: 'signal.recordedModulation',
      family: 'SIGNAL',
      label: 'Recorded Band Modulation',
      description: 'Modulates parameters from recorded band tracks with linear interpolation and explicit time ramp.',
      inputs: [],
      outputs: [{ name: 'samples', kind: 'table' }],
      defaultParams: {
        recording: { id: 'empty', times: [0, 1], bands: { low: [0, 0] } },
        selectedBand: 'low',
        queryTimes: [0, 1],
        bias: 0,
        gain: 1,
        timeSlope: 0,
      },
      metadata: {
        version: '1.0.0',
        supportedBackends: ['cpu'],
        pure: true,
        timeDependent: false,
        deterministic: true,
        costEstimate: 'low',
      },
      evaluate: (_inputs, params) => ({
        samples: evaluateRecordedBandModulation({
          recording: params.recording as RecordedBandTrack,
          selectedBand: String(params.selectedBand ?? 'low'),
          queryTimes: Array.isArray(params.queryTimes) ? (params.queryTimes as ReadonlyArray<number>) : [],
          bias: Number(params.bias ?? 0),
          gain: Number(params.gain ?? 1),
          timeSlope: Number(params.timeSlope ?? 0),
        }),
      }),
    },
  ]
}
