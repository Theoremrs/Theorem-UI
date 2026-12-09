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
import type {
  OperatorDefinition,
  ScalarField2D,
  SceneGeometryStream,
  SemanticGraphNode,
  Vec3,
  VisualTopologyOverlay,
} from './types'
import { createCurveGeometry, createPointFieldGeometry, hexToRgb, mergeGeometry } from './geometry-ops'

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

type Pt2 = [number, number]
type Seg2 = [Pt2, Pt2]

function interpEdgeCrossing(
  x0: number,
  y0: number,
  v0: number,
  x1: number,
  y1: number,
  v1: number,
  threshold: number,
): Pt2 {
  const dv = v1 - v0
  const t = Math.abs(dv) < 1e-15 ? 0.5 : (threshold - v0) / dv
  const clamped = Math.max(0, Math.min(1, t))
  return [x0 + (x1 - x0) * clamped, y0 + (y1 - y0) * clamped]
}

function pushUniqueCrossing(crossings: Array<Pt2>, pt: Pt2): void {
  if (!crossings.some((p) => Math.hypot(p[0] - pt[0], p[1] - pt[1]) < 1e-9)) {
    crossings.push(pt)
  }
}

function sampleEdgeCrossing(
  crossings: Array<Pt2>,
  x0: number,
  y0: number,
  v0: number,
  x1: number,
  y1: number,
  v1: number,
  threshold: number,
): void {
  if ((v0 - threshold) * (v1 - threshold) > 0) return
  if (v0 === v1 && v0 !== threshold) return
  if (v0 === threshold && v1 === threshold) {
    pushUniqueCrossing(crossings, [x0, y0])
    pushUniqueCrossing(crossings, [x1, y1])
    return
  }
  pushUniqueCrossing(crossings, interpEdgeCrossing(x0, y0, v0, x1, y1, v1, threshold))
}

function collectCellContourSegments(
  x: number,
  y: number,
  v00: number,
  v10: number,
  v11: number,
  v01: number,
  threshold: number,
  segments: Array<Seg2>,
): void {
  const crossings: Array<Pt2> = []
  sampleEdgeCrossing(crossings, x, y, v00, x + 1, y, v10, threshold)
  sampleEdgeCrossing(crossings, x + 1, y, v10, x + 1, y + 1, v11, threshold)
  sampleEdgeCrossing(crossings, x + 1, y + 1, v11, x, y + 1, v01, threshold)
  sampleEdgeCrossing(crossings, x, y + 1, v01, x, y, v00, threshold)

  if (crossings.length === 2) {
    segments.push([crossings[0]!, crossings[1]!])
  } else if (crossings.length === 4) {
    const center = 0.25 * (v00 + v10 + v11 + v01)
    if ((center >= threshold) === (v00 >= threshold)) {
      segments.push([crossings[0]!, crossings[3]!], [crossings[1]!, crossings[2]!])
    } else {
      segments.push([crossings[0]!, crossings[1]!], [crossings[2]!, crossings[3]!])
    }
  }
}

function tryAttachSegment(chain: Array<Pt2>, seg: Seg2): boolean {
  const nearPt = (a: Pt2, b: Pt2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6
  const [p0, p1] = seg
  const tail = chain[chain.length - 1]!
  const head = chain[0]!
  if (nearPt(tail, p0)) {
    chain.push(p1)
    return true
  }
  if (nearPt(tail, p1)) {
    chain.push(p0)
    return true
  }
  if (nearPt(head, p1)) {
    chain.unshift(p0)
    return true
  }
  if (nearPt(head, p0)) {
    chain.unshift(p1)
    return true
  }
  return false
}

function stitchContourChains(segments: ReadonlyArray<Seg2>): Array<Array<Pt2>> {
  const used = new Array<boolean>(segments.length).fill(false)
  const chains: Array<Array<Pt2>> = []
  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue
    used[i] = true
    const chain: Array<Pt2> = [segments[i]![0], segments[i]![1]]
    let extended = true
    while (extended) {
      extended = false
      for (let j = 0; j < segments.length; j++) {
        if (!used[j] && tryAttachSegment(chain, segments[j]!)) {
          used[j] = true
          extended = true
        }
      }
    }
    chains.push(chain)
  }
  chains.sort((a, b) => b.length - a.length)
  return chains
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
  const segments: Array<Seg2> = []
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      collectCellContourSegments(
        x,
        y,
        values[y * width + x]!,
        values[y * width + (x + 1)]!,
        values[(y + 1) * width + (x + 1)]!,
        values[(y + 1) * width + x]!,
        threshold,
        segments,
      )
    }
  }
  const chains = stitchContourChains(segments)
  return chains[0] ?? []
}

const NEIGHBOR_DIRS_8 = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0],           [1, 0],
  [-1, 1],  [0, 1],  [1, 1],
] as const

interface PlateauCandidate {
  readonly x: number
  readonly y: number
  readonly value: number
}

function floodFillLocalMaxPlateau(
  startIdx: number,
  width: number,
  height: number,
  values: ReadonlyArray<number>,
  visited: Uint8Array,
): PlateauCandidate | null {
  const val = values[startIdx]!
  const queue: Array<number> = [startIdx]
  visited[startIdx] = 1
  let minIdx = startIdx
  let isLocalMax = true
  let hasStrictlyLowerNeighbor = false

  while (queue.length > 0) {
    const cur = queue.shift()!
    if (cur < minIdx) minIdx = cur
    const cx = cur % width
    const cy = Math.floor(cur / width)
    for (const [dx, dy] of NEIGHBOR_DIRS_8) {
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

  return isLocalMax && hasStrictlyLowerNeighbor
    ? { x: minIdx % width, y: Math.floor(minIdx / width), value: val }
    : null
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
    const plateaus = this.findLocalMaxPlateaus(frame.values)
    return { frameId: frame.frameId, features: this.applyHysteresis(plateaus) }
  }

  private findLocalMaxPlateaus(values: ReadonlyArray<number>): Array<PlateauCandidate> {
    const { width, height } = this
    const visited = new Uint8Array(width * height)
    const plateaus: Array<PlateauCandidate> = []
    for (let idx = 0; idx < width * height; idx++) {
      if (visited[idx]) continue
      const candidate = floodFillLocalMaxPlateau(idx, width, height, values, visited)
      if (candidate) plateaus.push(candidate)
    }
    plateaus.sort((a, b) => a.y - b.y || a.x - b.x)
    return plateaus
  }

  private applyHysteresis(plateaus: ReadonlyArray<PlateauCandidate>): Array<LocalMaximaFeature> {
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
    for (const [k, v] of nextActive) this.activeByCoord.set(k, v)
    return features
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
  const [xmin, ymin, xmax, ymax] = fixture.bounds
  if (vx === 0 && vy === 0) {
    return { caseId: fixture.id, points: [{ x: x0, y: y0, t: 0 }], termination: 'stationary' }
  }
  if (x0 < xmin - EPSILON || x0 > xmax + EPSILON || y0 < ymin - EPSILON || y0 > ymax + EPSILON) {
    return { caseId: fixture.id, points: [{ x: x0, y: y0, t: 0 }], termination: 'boundary' }
  }
  const step = fixture.step
  if (!Number.isFinite(step) || step <= 0) {
    throw new Error(`Streamline step must be positive and finite; received ${step}.`)
  }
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
        points.push({ x: x0 + vx * t, y: y0 + vy * t, t })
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

type TriIdx = [number, number, number]

function buildSuperTriangleCoords(points: ReadonlyArray<readonly [number, number]>): Array<Pt2> {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  const deltaMax = Math.max(1, maxX - minX, maxY - minY)
  const midX = (minX + maxX) * 0.5
  const midY = (minY + maxY) * 0.5
  return [
    ...points.map((p): Pt2 => [p[0], p[1]]),
    [midX - 20 * deltaMax, midY - deltaMax],
    [midX + 20 * deltaMax, midY - deltaMax],
    [midX, midY + 20 * deltaMax],
  ]
}

function orient2dCoords(coords: ReadonlyArray<Pt2>, ia: number, ib: number, ic: number): number {
  const a = coords[ia]!
  const b = coords[ib]!
  const c = coords[ic]!
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

function isInsideCircumcircle(coords: ReadonlyArray<Pt2>, tri: TriIdx, ip: number): boolean {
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

function collectHoleBoundaryEdges(bad: ReadonlyArray<TriIdx>): Array<[number, number]> {
  const edgeCounts = new Map<string, { u: number; v: number; count: number }>()
  for (const tri of bad) {
    const pairs: Array<[number, number]> = [
      [tri[0], tri[1]],
      [tri[1], tri[2]],
      [tri[2], tri[0]],
    ]
    for (const [u, v] of pairs) {
      const key = u < v ? `${u},${v}` : `${v},${u}`
      const existing = edgeCounts.get(key)
      if (existing) existing.count += 1
      else edgeCounts.set(key, { u, v, count: 1 })
    }
  }
  const boundary: Array<[number, number]> = []
  for (const entry of edgeCounts.values()) {
    if (entry.count === 1) boundary.push([entry.u, entry.v])
  }
  return boundary
}

/**
 * Exact 2D CCW Bowyer-Watson Delaunay triangulation.
 * Guarantees nondegenerate CCW triangles (`twiceArea > 0`), manifold edge sharing,
 * complete convex hull coverage, and the empty-circumcircle invariant.
 */
export function delaunayTriangulate2D(
  points: ReadonlyArray<readonly [number, number]>,
): Array<TriIdx> {
  const n = points.length
  if (n < 3) return []
  const coords = buildSuperTriangleCoords(points)
  const makeCcw = (ia: number, ib: number, ic: number): TriIdx =>
    orient2dCoords(coords, ia, ib, ic) >= 0 ? [ia, ib, ic] : [ia, ic, ib]

  let triangles: Array<TriIdx> = [makeCcw(n, n + 1, n + 2)]
  for (let ip = 0; ip < n; ip++) {
    const bad: Array<TriIdx> = []
    const good: Array<TriIdx> = []
    for (const tri of triangles) {
      if (isInsideCircumcircle(coords, tri, ip)) bad.push(tri)
      else good.push(tri)
    }
    for (const [u, v] of collectHoleBoundaryEdges(bad)) {
      const candidate = makeCcw(u, v, ip)
      if (orient2dCoords(coords, candidate[0], candidate[1], candidate[2]) > 1e-11) {
        good.push(candidate)
      }
    }
    triangles = good
  }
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
      const ry = (((y + oy) % 4) + 4) % 4
      const rx = (((x + ox) % 4) + 4) % 4
      const rank = spec.ranks[ry]![rx]!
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

const PURE_CPU_META = {
  version: '1.0.0',
  supportedBackends: ['cpu'] as const,
  pure: true,
  timeDependent: false,
  deterministic: true,
  costEstimate: 'low' as const,
}

function makeFieldAffineOp(): OperatorDefinition {
  return {
    opType: 'field.affine',
    family: 'FIELD',
    label: 'Affine Scalar Field',
    description: 'Generates a deterministic 2D affine scalar field v(x, y) = a*x + b*y + c.',
    inputs: [],
    outputs: [{ name: 'field', kind: 'field' }],
    defaultParams: { width: 8, height: 8, a: 0.25, b: 0.5, c: 0 },
    metadata: { ...PURE_CPU_META, supportedBackends: ['cpu', 'webgpu'] },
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
  }
}

function makeFieldSobelOp(): OperatorDefinition {
  return {
    opType: 'field.sobel',
    family: 'FIELD',
    label: 'Sobel 3x3 Gradient',
    description: 'Computes unnormalized 3x3 Sobel X/Y gradients and magnitude over interior samples.',
    inputs: [{ name: 'field', kind: 'field' }],
    outputs: [{ name: 'gradients', kind: 'table' }],
    defaultParams: {},
    metadata: { ...PURE_CPU_META, supportedBackends: ['cpu', 'webgpu'] },
    evaluate: (inputs) => {
      const field = inputs.field as ScalarField2D | undefined
      if (!field || field.kind !== 'field') return { gradients: [] }
      return { gradients: computeSobel3x3(field.width, field.height, field.values) }
    },
  }
}

function makeFieldContourOp(): OperatorDefinition {
  return {
    opType: 'field.contour',
    family: 'FIELD',
    label: 'Scalar Isoline Contour',
    description: 'Extracts exact marching-squares isoline contour vertices clipped to domain bounds.',
    inputs: [{ name: 'field', kind: 'field' }],
    outputs: [{ name: 'contour', kind: 'table' }],
    defaultParams: { threshold: 0.5 },
    metadata: { ...PURE_CPU_META },
    evaluate: (inputs, params) => {
      const field = inputs.field as ScalarField2D | undefined
      if (!field || field.kind !== 'field') return { contour: [] }
      return {
        contour: extractIsolineContour(field.width, field.height, field.values, Number(params.threshold ?? 0.5)),
      }
    },
  }
}

function makeFieldMaximaOp(): OperatorDefinition {
  return {
    opType: 'field.maxima',
    family: 'FIELD',
    label: 'Hysteresis Local Maxima',
    description: 'Tracks 8-connected equal-plateau local maxima with hysteresis and stable lifetime IDs.',
    inputs: [],
    outputs: [{ name: 'sequence', kind: 'table' }],
    defaultParams: { width: 7, height: 5, birthThreshold: 0.7, retainThreshold: 0.4, frames: [] },
    metadata: { ...PURE_CPU_META },
    evaluate: (_inputs, params) => ({
      sequence: evaluateLocalMaximaSequence({
        width: Number(params.width ?? 7),
        height: Number(params.height ?? 5),
        birthThreshold: Number(params.birthThreshold ?? 0.7),
        retainThreshold: Number(params.retainThreshold ?? 0.4),
        frames: Array.isArray(params.frames) ? (params.frames as ReadonlyArray<LocalMaximaFrameInput>) : [],
      }),
    }),
  }
}

function makeFieldStreamlineOp(): OperatorDefinition {
  return {
    opType: 'field.streamline',
    family: 'FIELD',
    label: 'Vector Streamline Integrator',
    description: 'Integrates vector-field streamlines with exact rectangular boundary clipping.',
    inputs: [],
    outputs: [{ name: 'streamlines', kind: 'table' }],
    defaultParams: { cases: [] },
    metadata: { ...PURE_CPU_META },
    evaluate: (_inputs, params) => ({
      streamlines: (
        Array.isArray(params.cases) ? (params.cases as ReadonlyArray<StreamlineCaseInput>) : []
      ).map(traceStreamlineCase),
    }),
  }
}

function makeGeomDelaunayOp(): OperatorDefinition {
  return {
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
    metadata: { ...PURE_CPU_META },
    evaluate: (_inputs, params) => {
      const pts = Array.isArray(params.points)
        ? (params.points as ReadonlyArray<readonly [number, number]>)
        : []
      const triangles = delaunayTriangulate2D(pts)
      return {
        triangles,
        overlay: buildDecorativeDelaunayOverlay(
          pts,
          typeof params.encoding === 'string' ? params.encoding : 'delaunay-mesh',
        ),
      }
    },
  }
}

function makeFieldQuadtreeOp(): OperatorDefinition {
  return {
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
    metadata: { ...PURE_CPU_META },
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
  }
}

function makeImageDitherOp(): OperatorDefinition {
  return {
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
    metadata: { ...PURE_CPU_META, supportedBackends: ['cpu', 'webgl2'] },
    evaluate: (_inputs, params) => ({
      outputs: applyOrderedBayerDither4x4({
        width: Number(params.width ?? 8),
        height: Number(params.height ?? 8),
        ranks: params.ranks as ReadonlyArray<ReadonlyArray<number>>,
        offset: params.offset as readonly [number, number],
        fields: Array.isArray(params.fields) ? (params.fields as BayerDitherSpec['fields']) : [],
      }),
    }),
  }
}

function makeRecordedModulationOp(): OperatorDefinition {
  return {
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
    metadata: { ...PURE_CPU_META },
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
  }
}

/** Registers the initial field, image, topology, and modulation operator definitions. */
export function createFieldOperators(): Array<OperatorDefinition> {
  return [
    makeFieldAffineOp(),
    makeFieldSobelOp(),
    makeFieldContourOp(),
    makeFieldMaximaOp(),
    makeFieldStreamlineOp(),
    makeGeomDelaunayOp(),
    makeFieldQuadtreeOp(),
    makeImageDitherOp(),
    makeRecordedModulationOp(),
  ]
}

export interface AdvectParticlesSpec {
  readonly id?: string
  readonly groupId?: string
  readonly seeds: ReadonlyArray<Vec3>
  readonly velocityAt: (x: number, y: number, z: number, t: number) => Vec3
  readonly time?: number
  readonly steps?: number
  readonly dt?: number
  readonly slowColor?: Vec3 | string
  readonly fastColor?: Vec3 | string
  readonly alpha?: number
  readonly pointSize?: number
}

/** Deterministic RK2 3D velocity-field advection emitting tapered streamline ribbons + moving tracer particles and speed metrics. */
export function advectParticles3D(spec: AdvectParticlesSpec): {
  readonly geometry: SceneGeometryStream
  readonly meanSpeed: number
  readonly maxSpeed: number
  readonly sampleCount: number
} {
  const steps = Math.max(2, Math.min(64, Math.floor(Number(spec.steps ?? 16))))
  const dt = Math.max(0.01, Math.min(2, Number(spec.dt ?? 0.22)))
  const t0 = Number(spec.time ?? 0)
  const slowColor = hexToRgb(spec.slowColor, [0.35, 0.72, 0.92])
  const fastColor = hexToRgb(spec.fastColor, [0.98, 0.78, 0.34])
  const baseAlpha = typeof spec.alpha === 'number' ? spec.alpha : 0.78
  const pointSize = typeof spec.pointSize === 'number' ? spec.pointSize : 3.2

  const parts: Array<SceneGeometryStream> = []
  const tracerPts: Array<Vec3> = []
  const tracerCols: Array<Vec3> = []
  const tracerAlphas: Array<number> = []
  let speedSum = 0
  let maxSpeed = 0
  let sampleCount = 0

  for (let si = 0; si < spec.seeds.length; si++) {
    let [x, y, z] = spec.seeds[si]!
    const trail: Array<Vec3> = [[x, y, z]]
    const trailAlphas: Array<number> = [baseAlpha * 0.25]
    let trailSpeedSum = 0
    for (let k = 0; k < steps; k++) {
      const tk = t0 + k * dt
      const v1 = spec.velocityAt(x, y, z, tk)
      const mx = x + v1[0] * dt * 0.5
      const my = y + v1[1] * dt * 0.5
      const mz = z + v1[2] * dt * 0.5
      const v2 = spec.velocityAt(mx, my, mz, tk + dt * 0.5)
      const spd = Math.hypot(v2[0], v2[1], v2[2])
      if (!Number.isFinite(spd)) break
      speedSum += spd
      trailSpeedSum += spd
      if (spd > maxSpeed) maxSpeed = spd
      sampleCount += 1
      x += v2[0] * dt
      y += v2[1] * dt
      z += v2[2] * dt
      trail.push([x, y, z])
      const u = (k + 1) / steps
      trailAlphas.push(baseAlpha * Math.sin(u * Math.PI) * 0.9 + baseAlpha * 0.1)
    }
    const avgSpd = trail.length > 1 ? trailSpeedSum / (trail.length - 1) : 0
    const spdT = Math.max(0, Math.min(1, avgSpd / Math.max(0.25, maxSpeed || 2.5)))
    const col: Vec3 = [
      slowColor[0] + (fastColor[0] - slowColor[0]) * spdT,
      slowColor[1] + (fastColor[1] - slowColor[1]) * spdT,
      slowColor[2] + (fastColor[2] - slowColor[2]) * spdT,
    ]
    if (trail.length >= 2) {
      parts.push(
        createCurveGeometry({
          id: `${spec.id ?? 'advect'}-ribbon-${si}`,
          groupId: spec.groupId ?? spec.id ?? 'advect',
          points: trail,
          color: col,
          alpha: baseAlpha,
          alphas: trailAlphas,
        }),
      )
      const phase = ((t0 * (0.45 + avgSpd * 0.2) + si * 0.17) % 1 + 1) % 1
      const fIdx = phase * (trail.length - 1)
      const i0 = Math.floor(fIdx)
      const i1 = Math.min(trail.length - 1, i0 + 1)
      const frac = fIdx - i0
      const p0 = trail[i0]!
      const p1 = trail[i1]!
      tracerPts.push([
        p0[0] + (p1[0] - p0[0]) * frac,
        p0[1] + (p1[1] - p0[1]) * frac,
        p0[2] + (p1[2] - p0[2]) * frac,
      ])
      tracerCols.push(col)
      tracerAlphas.push(Math.min(1, baseAlpha + 0.18))
    }
  }

  if (tracerPts.length > 0) {
    parts.push(
      createPointFieldGeometry({
        id: `${spec.id ?? 'advect'}-tracers`,
        groupId: spec.groupId ?? spec.id ?? 'advect',
        points: tracerPts,
        colors: tracerCols,
        size: pointSize,
        alphas: tracerAlphas,
      }),
    )
  }

  return {
    geometry: mergeGeometry(parts),
    meanSpeed: sampleCount > 0 ? speedSum / sampleCount : 0,
    maxSpeed,
    sampleCount,
  }
}

export interface DiffuseGridSpec {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly bounds: readonly [number, number, number, number]
  readonly initial?: (x: number, z: number) => number
  readonly velocityAt?: (x: number, z: number) => readonly [number, number]
  readonly sourceAt?: (x: number, z: number) => number
  readonly diffusivity?: number
  readonly decay?: number
  readonly steps?: number
  readonly dt?: number
  readonly units?: string
  readonly provenance?: string
  readonly uncertainty?: number | string
}

/** Explicit stable 2D advection-diffusion solver returning one typed ScalarField2D authority. */
export function solveAdvectionDiffusion2D(spec: DiffuseGridSpec): {
  readonly field: ScalarField2D
  readonly min: number
  readonly max: number
  readonly mean: number
} {
  const w = Math.max(4, Math.min(64, Math.floor(spec.width)))
  const h = Math.max(4, Math.min(64, Math.floor(spec.height)))
  const [minX, minZ, maxX, maxZ] = spec.bounds
  const dx = Math.max(1e-4, (maxX - minX) / Math.max(1, w - 1))
  const dz = Math.max(1e-4, (maxZ - minZ) / Math.max(1, h - 1))
  const diff = Math.max(0, Number(spec.diffusivity ?? 0.12))
  const decay = Math.max(0, Number(spec.decay ?? 0))
  const steps = Math.max(0, Math.min(80, Math.floor(Number(spec.steps ?? 16))))
  const maxStableDt = 0.22 * Math.min(dx * dx, dz * dz) / Math.max(diff, 1e-4)
  const dt = Math.min(Math.max(1e-4, Number(spec.dt ?? 0.08)), maxStableDt)

  let cur = new Float64Array(w * h)
  let next = new Float64Array(w * h)
  const xs = new Float64Array(w)
  const zs = new Float64Array(h)
  for (let ix = 0; ix < w; ix++) xs[ix] = minX + ix * dx
  for (let iz = 0; iz < h; iz++) zs[iz] = minZ + iz * dz

  for (let iz = 0; iz < h; iz++) {
    for (let ix = 0; ix < w; ix++) {
      const v = spec.initial ? spec.initial(xs[ix]!, zs[iz]!) : 0
      cur[iz * w + ix] = Number.isFinite(v) ? v : 0
    }
  }

  for (let s = 0; s < steps; s++) {
    for (let iz = 0; iz < h; iz++) {
      for (let ix = 0; ix < w; ix++) {
        const idx = iz * w + ix
        const c = cur[idx]!
        const cL = cur[iz * w + Math.max(0, ix - 1)]!
        const cR = cur[iz * w + Math.min(w - 1, ix + 1)]!
        const cD = cur[Math.max(0, iz - 1) * w + ix]!
        const cU = cur[Math.min(h - 1, iz + 1) * w + ix]!
        const lap = (cL - 2 * c + cR) / (dx * dx) + (cD - 2 * c + cU) / (dz * dz)
        let adv = 0
        if (spec.velocityAt) {
          const [vx, vz] = spec.velocityAt(xs[ix]!, zs[iz]!)
          const dcdx = vx >= 0 ? (c - cL) / dx : (cR - c) / dx
          const dcdz = vz >= 0 ? (c - cD) / dz : (cU - c) / dz
          adv = -(vx * dcdx + vz * dcdz)
        }
        const src = spec.sourceAt ? spec.sourceAt(xs[ix]!, zs[iz]!) : 0
        next[idx] = c + dt * (diff * lap + adv + src - decay * c)
      }
    }
    const tmp = cur
    cur = next
    next = tmp
  }

  const values = Array.from(cur)
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  let sum = 0
  for (const v of values) {
    if (v < min) min = v
    if (v > max) max = v
    sum += v
  }
  return {
    field: {
      kind: 'field',
      id: spec.id,
      width: w,
      height: h,
      values,
      bounds: spec.bounds,
      ...(spec.units && { units: spec.units }),
      ...(spec.provenance && { provenance: spec.provenance }),
      ...(spec.uncertainty !== undefined && { uncertainty: spec.uncertainty }),
    },
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 0,
    mean: values.length ? sum / values.length : 0,
  }
}

/** Bilinearly samples a ScalarField2D plus its local spatial gradient [gx, gz]. */
export function sampleScalarField2D(
  field: ScalarField2D,
  x: number,
  z: number,
): { readonly value: number; readonly gx: number; readonly gz: number } {
  const [minX, minZ, maxX, maxZ] = field.bounds ?? [0, 0, field.width - 1, field.height - 1]
  const u = Math.max(0, Math.min(1, (x - minX) / Math.max(1e-6, maxX - minX))) * (field.width - 1)
  const v = Math.max(0, Math.min(1, (z - minZ) / Math.max(1e-6, maxZ - minZ))) * (field.height - 1)
  const x0 = Math.floor(u)
  const z0 = Math.floor(v)
  const x1 = Math.min(field.width - 1, x0 + 1)
  const z1 = Math.min(field.height - 1, z0 + 1)
  const tx = u - x0
  const tz = v - z0
  const at = (ix: number, iz: number) => field.values[iz * field.width + ix] ?? 0
  const v00 = at(x0, z0)
  const v10 = at(x1, z0)
  const v01 = at(x0, z1)
  const v11 = at(x1, z1)
  const value =
    v00 * (1 - tx) * (1 - tz) +
    v10 * tx * (1 - tz) +
    v01 * (1 - tx) * tz +
    v11 * tx * tz
  const cellX = Math.max(1e-4, (maxX - minX) / Math.max(1, field.width - 1))
  const cellZ = Math.max(1e-4, (maxZ - minZ) / Math.max(1, field.height - 1))
  const gx = ((v10 - v00) * (1 - tz) + (v11 - v01) * tz) / cellX
  const gz = ((v01 - v00) * (1 - tx) + (v11 - v10) * tx) / cellZ
  return { value, gx, gz }
}

/** Builds a standardized semantic probe node with explicit units, provenance, and uncertainty. */
export function createSemanticProbe(spec: {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly unit: string
  readonly provenance: string
  readonly uncertainty?: number | string
  readonly position?: Vec3
  readonly metadata?: Record<string, unknown>
}): SemanticGraphNode {
  return {
    id: spec.id,
    label: spec.label,
    value: Number(spec.value.toFixed(3)),
    unit: spec.unit,
    provenance: spec.provenance,
    uncertainty: spec.uncertainty ?? 'illustrative model assumption',
    ...(spec.position && { position: spec.position }),
    ...(spec.metadata ?? {}),
  }
}

/** Compares two semantic probe sets by stable id, returning explicit deltas. */
export function compareSemanticProbes(
  baseline: ReadonlyArray<SemanticGraphNode>,
  current: ReadonlyArray<SemanticGraphNode>,
): ReadonlyArray<{
  readonly id: string
  readonly label: string
  readonly baseline: number
  readonly current: number
  readonly delta: number
  readonly unit?: string
}> {
  const byId = new Map(baseline.map((node) => [node.id, node]))
  return current.flatMap((node) => {
    const prev = byId.get(node.id)
    if (!prev) return []
    return [
      {
        id: node.id,
        label: node.label ?? node.id,
        baseline: prev.value,
        current: node.value,
        delta: Number((node.value - prev.value).toFixed(4)),
        ...(node.unit && { unit: node.unit }),
      },
    ]
  })
}
