/**
 * Pure domain-independent 3D geometry primitives and combinators for `@theorem/procedural`.
 *
 * Every mesh emits BOTH solid surface triangles (for real hardware depth-buffer
 * occlusion) AND crisp structural edges (for depth-tested architectural /
 * technical line rendering). Zero domain/demo-specific structures live here.
 */
import type {
  EdgeSegment,
  GeometrySummary,
  ProceduralCurve,
  ProceduralMesh,
  ProceduralPointCloud,
  SceneGeometryStream,
  SolidTriangle,
  Vec3,
} from './types'

export function emptyGeometry(): SceneGeometryStream {
  return {
    kind: 'geometry',
    meshes: [],
    curves: [],
    points: [],
    metadata: {},
  }
}

export function cloneGeometry(stream: SceneGeometryStream): SceneGeometryStream {
  return {
    kind: 'geometry',
    meshes: stream.meshes.map((m) => ({
      id: m.id,
      groupId: m.groupId,
      ...(m.tags && { tags: [...m.tags] }),
      triangles: m.triangles.map((t) => ({
        a: [...t.a] as Vec3,
        b: [...t.b] as Vec3,
        c: [...t.c] as Vec3,
        fillColor: [...t.fillColor] as Vec3,
        alpha: t.alpha,
      })),
      edges: m.edges.map((e) => ({
        a: [...e.a] as Vec3,
        b: [...e.b] as Vec3,
        color: [...e.color] as Vec3,
        alpha: e.alpha,
        ...(e.highlight !== undefined && { highlight: e.highlight }),
      })),
    })),
    curves: stream.curves.map((c) => ({
      id: c.id,
      groupId: c.groupId,
      ...(c.tags && { tags: [...c.tags] }),
      points: c.points.map((p) => [...p] as Vec3),
      color: [...c.color] as Vec3,
      alpha: c.alpha,
      ...(c.closed !== undefined && { closed: c.closed }),
      ...(c.alphas && { alphas: [...c.alphas] }),
    })),
    points: stream.points.map((pc) => ({
      id: pc.id,
      groupId: pc.groupId,
      ...(pc.tags && { tags: [...pc.tags] }),
      points: pc.points.map((p) => [...p] as Vec3),
      colors: pc.colors.map((c) => [...c] as Vec3),
      sizes: [...pc.sizes],
      alphas: [...pc.alphas],
    })),
    metadata: { ...stream.metadata },
  }
}

export function hexToRgb(hex: string | Vec3 | undefined, fallback: Vec3 = [0.96, 0.62, 0.04]): Vec3 {
  if (Array.isArray(hex) && hex.length === 3 && hex.every(Number.isFinite)) {
    return [hex[0], hex[1], hex[2]]
  }
  if (typeof hex !== 'string') return fallback
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b]
  }
  return fallback
}

function addQuadTriangles(
  out: Array<SolidTriangle>,
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  fillColor: Vec3,
  alpha: number,
): void {
  out.push({ a: p0, b: p1, c: p2, fillColor, alpha })
  out.push({ a: p0, b: p2, c: p3, fillColor, alpha })
}

export interface BoxGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly width: number
  readonly height: number
  readonly depth: number
  readonly center?: Vec3
  readonly color?: Vec3 | string
  readonly fillColor?: Vec3 | string
  readonly alpha?: number
  readonly openFront?: boolean
  readonly openTop?: boolean
  readonly openBottom?: boolean
  readonly solid?: boolean
  readonly baysZ?: number
  readonly baysX?: number
  readonly highlight?: boolean
}

/** Parametric 3D box / architectural shell with optional open faces and structural bay ribs. */
export function createBoxGeometry(p: BoxGeometryParams): SceneGeometryStream {
  const w = Math.max(0.001, Number(p.width) || 1)
  const h = Math.max(0.001, Number(p.height) || 1)
  const d = Math.max(0.001, Number(p.depth) || 1)
  const [cx, cy, cz] = p.center ?? [0, h / 2, 0]
  const color = hexToRgb(p.color, [0.96, 0.62, 0.04])
  const fillColor = hexToRgb(p.fillColor, [0.035, 0.035, 0.045])
  const alpha = typeof p.alpha === 'number' ? p.alpha : 1
  const solid = p.solid !== false

  const x0 = cx - w / 2
  const x1 = cx + w / 2
  const y0 = cy - h / 2
  const y1 = cy + h / 2
  const z0 = cz - d / 2
  const z1 = cz + d / 2

  const v: Array<Vec3> = [
    [x0, y0, z0], // 0 back-bottom-left
    [x1, y0, z0], // 1 back-bottom-right
    [x1, y0, z1], // 2 front-bottom-right
    [x0, y0, z1], // 3 front-bottom-left
    [x0, y1, z0], // 4 back-top-left
    [x1, y1, z0], // 5 back-top-right
    [x1, y1, z1], // 6 front-top-right
    [x0, y1, z1], // 7 front-top-left
  ]

  const triangles: Array<SolidTriangle> = []
  if (solid) {
    // Back face (z0)
    addQuadTriangles(triangles, v[0]!, v[1]!, v[5]!, v[4]!, fillColor, alpha)
    // Front face (z1)
    if (!p.openFront) {
      addQuadTriangles(triangles, v[3]!, v[2]!, v[6]!, v[7]!, fillColor, alpha)
    }
    // Left face (x0)
    addQuadTriangles(triangles, v[0]!, v[3]!, v[7]!, v[4]!, fillColor, alpha)
    // Right face (x1)
    addQuadTriangles(triangles, v[1]!, v[2]!, v[6]!, v[5]!, fillColor, alpha)
    // Bottom face (y0)
    if (!p.openBottom) {
      addQuadTriangles(triangles, v[0]!, v[1]!, v[2]!, v[3]!, fillColor, alpha)
    }
    // Top face (y1)
    if (!p.openTop) {
      addQuadTriangles(triangles, v[4]!, v[5]!, v[6]!, v[7]!, fillColor, alpha)
    }
  }

  const edgePairs: Array<[number, number]> = [
    [0, 1], [1, 2], [2, 3], [3, 0], // bottom
    [4, 5], [5, 6], [6, 7], [7, 4], // top
    [0, 4], [1, 5], [2, 6], [3, 7], // verticals
  ]
  const edges: Array<EdgeSegment> = edgePairs.map(([ia, ib]) => ({
    a: v[ia]!,
    b: v[ib]!,
    color,
    alpha,
    ...(p.highlight && { highlight: true }),
  }))

  // Optional architectural bay ribs along Z and X
  const baysZ = Math.max(0, Math.floor(Number(p.baysZ) || 0))
  if (baysZ > 1) {
    for (let i = 1; i < baysZ; i++) {
      const z = z0 + (d * i) / baysZ
      edges.push(
        { a: [x0, y0, z], b: [x0, y1, z], color, alpha: alpha * 0.72 },
        { a: [x1, y0, z], b: [x1, y1, z], color, alpha: alpha * 0.72 },
        { a: [x0, y1, z], b: [x1, y1, z], color, alpha: alpha * 0.55 },
      )
    }
  }
  const baysX = Math.max(0, Math.floor(Number(p.baysX) || 0))
  if (baysX > 1) {
    for (let i = 1; i < baysX; i++) {
      const x = x0 + (w * i) / baysX
      edges.push(
        { a: [x, y0, z0], b: [x, y1, z0], color, alpha: alpha * 0.65 },
        { a: [x, y1, z0], b: [x, y1, z1], color, alpha: alpha * 0.42 },
      )
    }
  }

  const mesh: ProceduralMesh = {
    id: p.id ?? 'box',
    groupId: p.groupId ?? p.id ?? 'box',
    triangles,
    edges,
  }
  return {
    kind: 'geometry',
    meshes: [mesh],
    curves: [],
    points: [],
    metadata: { primitive: 'box', width: w, height: h, depth: d },
  }
}

export interface CylinderGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly radiusTop: number
  readonly radiusBottom?: number
  readonly height: number
  readonly radialSegments?: number
  readonly rings?: number
  readonly verticalRibs?: number
  readonly center?: Vec3
  readonly axis?: 'y' | 'z' | 'x'
  readonly color?: Vec3 | string
  readonly fillColor?: Vec3 | string
  readonly alpha?: number
  readonly openEnded?: boolean
  readonly solid?: boolean
  readonly highlight?: boolean
}

function orientPoint(x: number, y: number, z: number, axis: 'x' | 'y' | 'z', c: Vec3): Vec3 {
  if (axis === 'z') return [c[0] + x, c[1] + z, c[2] + y]
  if (axis === 'x') return [c[0] + y, c[1] + x, c[2] + z]
  return [c[0] + x, c[1] + y, c[2] + z]
}

/** Parametric circular drum, column, overhead canopy ring, or circular portal. */
export function createCylinderGeometry(p: CylinderGeometryParams): SceneGeometryStream {
  const rTop = Math.max(0.001, Number(p.radiusTop) || 1)
  const rBot = Math.max(0.001, Number(p.radiusBottom ?? rTop) || rTop)
  const h = Math.max(0.001, Number(p.height) || 1)
  const segs = Math.max(8, Math.min(96, Math.floor(Number(p.radialSegments) || 32)))
  const rings = Math.max(1, Math.min(8, Math.floor(Number(p.rings) || 1)))
  const verticalRibs = Math.max(0, Math.min(segs, Math.floor(Number(p.verticalRibs ?? 8))))
  const axis = p.axis ?? 'y'
  const c = p.center ?? [0, h / 2, 0]
  const color = hexToRgb(p.color, [0.98, 0.72, 0.16])
  const fillColor = hexToRgb(p.fillColor, [0.04, 0.038, 0.048])
  const alpha = typeof p.alpha === 'number' ? p.alpha : 1
  const solid = p.solid !== false

  const triangles: Array<SolidTriangle> = []
  const edges: Array<EdgeSegment> = []

  const ringPoints: Array<Array<Vec3>> = []
  for (let r = 0; r <= rings; r++) {
    const f = r / rings
    const y = -h / 2 + h * f
    const rad = rBot + (rTop - rBot) * f
    const pts: Array<Vec3> = []
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2
      pts.push(orientPoint(Math.cos(a) * rad, y, Math.sin(a) * rad, axis, c))
    }
    ringPoints.push(pts)
    // Circular ring edges
    for (let i = 0; i < segs; i++) {
      const next = (i + 1) % segs
      edges.push({
        a: pts[i]!,
        b: pts[next]!,
        color,
        alpha: r === 0 || r === rings ? alpha : alpha * 0.65,
        ...(p.highlight && { highlight: true }),
      })
    }
  }

  // Side triangles
  if (solid) {
    for (let r = 0; r < rings; r++) {
      const lo = ringPoints[r]!
      const hi = ringPoints[r + 1]!
      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs
        addQuadTriangles(triangles, lo[i]!, lo[next]!, hi[next]!, hi[i]!, fillColor, alpha)
      }
    }
    if (!p.openEnded) {
      const botCenter = orientPoint(0, -h / 2, 0, axis, c)
      const topCenter = orientPoint(0, h / 2, 0, axis, c)
      const botRing = ringPoints[0]!
      const topRing = ringPoints[rings]!
      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs
        triangles.push({ a: botCenter, b: botRing[next]!, c: botRing[i]!, fillColor, alpha })
        triangles.push({ a: topCenter, b: topRing[i]!, c: topRing[next]!, fillColor, alpha })
      }
    }
  }

  // Vertical structural ribs
  if (verticalRibs > 0) {
    const botRing = ringPoints[0]!
    const topRing = ringPoints[rings]!
    for (let k = 0; k < verticalRibs; k++) {
      const idx = Math.floor((k * segs) / verticalRibs) % segs
      edges.push({
        a: botRing[idx]!,
        b: topRing[idx]!,
        color,
        alpha: alpha * 0.78,
        ...(p.highlight && { highlight: true }),
      })
    }
  }

  const mesh: ProceduralMesh = {
    id: p.id ?? 'cylinder',
    groupId: p.groupId ?? p.id ?? 'cylinder',
    triangles,
    edges,
  }
  return {
    kind: 'geometry',
    meshes: [mesh],
    curves: [],
    points: [],
    metadata: { primitive: 'cylinder', radiusTop: rTop, radiusBottom: rBot, height: h },
  }
}

export interface GridGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly width: number
  readonly depth: number
  readonly divisionsX: number
  readonly divisionsZ: number
  readonly y?: number
  readonly centerX?: number
  readonly centerZ?: number
  readonly color?: Vec3 | string
  readonly alpha?: number
}

export function createGridGeometry(p: GridGeometryParams): SceneGeometryStream {
  const w = Math.max(0.1, Number(p.width) || 10)
  const d = Math.max(0.1, Number(p.depth) || 10)
  const dx = Math.max(1, Math.min(120, Math.floor(Number(p.divisionsX) || 10)))
  const dz = Math.max(1, Math.min(120, Math.floor(Number(p.divisionsZ) || 10)))
  const y = Number(p.y) || 0
  const cx = Number(p.centerX) || 0
  const cz = Number(p.centerZ) || 0
  const color = hexToRgb(p.color, [0.72, 0.44, 0.08])
  const alpha = typeof p.alpha === 'number' ? p.alpha : 0.36

  const edges: Array<EdgeSegment> = []
  for (let i = 0; i <= dx; i++) {
    const x = cx - w / 2 + (w * i) / dx
    edges.push({ a: [x, y, cz - d / 2], b: [x, y, cz + d / 2], color, alpha })
  }
  for (let j = 0; j <= dz; j++) {
    const z = cz - d / 2 + (d * j) / dz
    edges.push({ a: [cx - w / 2, y, z], b: [cx + w / 2, y, z], color, alpha })
  }

  return {
    kind: 'geometry',
    meshes: [
      {
        id: p.id ?? 'grid',
        groupId: p.groupId ?? p.id ?? 'grid',
        triangles: [],
        edges,
      },
    ],
    curves: [],
    points: [],
    metadata: { primitive: 'grid', width: w, depth: d, divisionsX: dx, divisionsZ: dz },
  }
}

export function createCurveGeometry(p: {
  id?: string
  groupId?: string
  points: ReadonlyArray<Vec3>
  color?: Vec3 | string
  alpha?: number
  closed?: boolean
  alphas?: ReadonlyArray<number>
}): SceneGeometryStream {
  const curve: ProceduralCurve = {
    id: p.id ?? 'curve',
    groupId: p.groupId ?? p.id ?? 'curve',
    points: p.points.map((pt) => [pt[0], pt[1], pt[2]]),
    color: hexToRgb(p.color, [0.98, 0.75, 0.22]),
    alpha: typeof p.alpha === 'number' ? p.alpha : 1,
    ...(p.closed !== undefined && { closed: p.closed }),
    ...(p.alphas && { alphas: [...p.alphas] }),
  }
  return {
    kind: 'geometry',
    meshes: [],
    curves: [curve],
    points: [],
    metadata: { primitive: 'curve', pointCount: curve.points.length },
  }
}

export function createPointFieldGeometry(p: {
  id?: string
  groupId?: string
  points: ReadonlyArray<Vec3>
  colors?: ReadonlyArray<Vec3>
  color?: Vec3 | string
  sizes?: ReadonlyArray<number>
  size?: number
  alphas?: ReadonlyArray<number>
  alpha?: number
}): SceneGeometryStream {
  const baseColor = hexToRgb(p.color, [0.96, 0.72, 0.2])
  const baseSize = typeof p.size === 'number' ? p.size : 4
  const baseAlpha = typeof p.alpha === 'number' ? p.alpha : 0.9
  const pc: ProceduralPointCloud = {
    id: p.id ?? 'point-field',
    groupId: p.groupId ?? p.id ?? 'point-field',
    points: p.points.map((pt) => [pt[0], pt[1], pt[2]]),
    colors: p.colors ? p.colors.map((c) => [c[0], c[1], c[2]]) : p.points.map(() => [...baseColor] as Vec3),
    sizes: p.sizes ? [...p.sizes] : p.points.map(() => baseSize),
    alphas: p.alphas ? [...p.alphas] : p.points.map(() => baseAlpha),
  }
  return {
    kind: 'geometry',
    meshes: [],
    curves: [],
    points: [pc],
    metadata: { primitive: 'point-field', pointCount: pc.points.length },
  }
}

function transformPoint(
  pt: Vec3,
  translate: Vec3,
  rotateRad: Vec3,
  scale: Vec3,
  flattenY: number,
): Vec3 {
  // Scale + flattenY
  let x = pt[0] * scale[0]
  let y = pt[1] * scale[1] * flattenY
  let z = pt[2] * scale[2]

  // Euler XYZ rotation
  if (rotateRad[0] !== 0) {
    const cx = Math.cos(rotateRad[0])
    const sx = Math.sin(rotateRad[0])
    const ny = y * cx - z * sx
    const nz = y * sx + z * cx
    y = ny
    z = nz
  }
  if (rotateRad[1] !== 0) {
    const cy = Math.cos(rotateRad[1])
    const sy = Math.sin(rotateRad[1])
    const nx = x * cy + z * sy
    const nz = -x * sy + z * cy
    x = nx
    z = nz
  }
  if (rotateRad[2] !== 0) {
    const cz = Math.cos(rotateRad[2])
    const sz = Math.sin(rotateRad[2])
    const nx = x * cz - y * sz
    const ny = x * sz + y * cz
    x = nx
    y = ny
  }

  return [x + translate[0], y + translate[1] * flattenY, z + translate[2]]
}

export interface TransformParams {
  readonly translate?: Vec3
  readonly rotateDeg?: Vec3
  readonly scale?: Vec3
  /** Linear height extrusion factor in [0.001, 1]: 0.001 = 2D floor plan projection, 1 = full 3D elevation. */
  readonly flattenY?: number
  readonly alphaMultiplier?: number
  readonly idSuffix?: string
  readonly groupIdOverride?: string
}

export function transformGeometry(
  stream: SceneGeometryStream,
  p: TransformParams,
): SceneGeometryStream {
  const translate: Vec3 = p.translate ?? [0, 0, 0]
  const deg = p.rotateDeg ?? [0, 0, 0]
  const rotateRad: Vec3 = [
    (deg[0] * Math.PI) / 180,
    (deg[1] * Math.PI) / 180,
    (deg[2] * Math.PI) / 180,
  ]
  const scale: Vec3 = p.scale ?? [1, 1, 1]
  const flattenY = typeof p.flattenY === 'number' ? Math.max(0.001, p.flattenY) : 1
  const alphaMul = typeof p.alphaMultiplier === 'number' ? Math.max(0, p.alphaMultiplier) : 1
  const suffix = p.idSuffix ?? ''

  const tx = (pt: Vec3): Vec3 => transformPoint(pt, translate, rotateRad, scale, flattenY)

  return {
    kind: 'geometry',
    meshes: stream.meshes.map((m) => ({
      id: suffix ? `${m.id}:${suffix}` : m.id,
      groupId: p.groupIdOverride ?? m.groupId,
      ...(m.tags && { tags: [...m.tags] }),
      triangles: m.triangles.map((t) => ({
        a: tx(t.a),
        b: tx(t.b),
        c: tx(t.c),
        fillColor: [...t.fillColor] as Vec3,
        alpha: t.alpha * alphaMul,
      })),
      edges: m.edges.map((e) => ({
        a: tx(e.a),
        b: tx(e.b),
        color: [...e.color] as Vec3,
        alpha: e.alpha * alphaMul,
        ...(e.highlight !== undefined && { highlight: e.highlight }),
      })),
    })),
    curves: stream.curves.map((c) => ({
      id: suffix ? `${c.id}:${suffix}` : c.id,
      groupId: p.groupIdOverride ?? c.groupId,
      ...(c.tags && { tags: [...c.tags] }),
      points: c.points.map(tx),
      color: [...c.color] as Vec3,
      alpha: c.alpha * alphaMul,
      ...(c.closed !== undefined && { closed: c.closed }),
      ...(c.alphas && { alphas: c.alphas.map((a) => a * alphaMul) }),
    })),
    points: stream.points.map((pc) => ({
      id: suffix ? `${pc.id}:${suffix}` : pc.id,
      groupId: p.groupIdOverride ?? pc.groupId,
      ...(pc.tags && { tags: [...pc.tags] }),
      points: pc.points.map(tx),
      colors: pc.colors.map((c) => [...c] as Vec3),
      sizes: [...pc.sizes],
      alphas: pc.alphas.map((a) => a * alphaMul),
    })),
    metadata: { ...stream.metadata, flattenY },
  }
}

export function mergeGeometry(
  streams: ReadonlyArray<SceneGeometryStream | null | undefined>,
): SceneGeometryStream {
  const meshes: Array<ProceduralMesh> = []
  const curves: Array<ProceduralCurve> = []
  const points: Array<ProceduralPointCloud> = []
  const metadata: Record<string, unknown> = {}

  for (const s of streams) {
    if (!s || s.kind !== 'geometry') continue
    meshes.push(...s.meshes)
    curves.push(...s.curves)
    points.push(...s.points)
    Object.assign(metadata, s.metadata)
  }

  return { kind: 'geometry', meshes, curves, points, metadata }
}

export function instanceGeometry(
  stream: SceneGeometryStream,
  transforms: ReadonlyArray<TransformParams>,
  groupIdOverride?: string,
): SceneGeometryStream {
  if (!transforms.length) return emptyGeometry()
  const instances = transforms.map((t, idx) =>
    transformGeometry(stream, {
      ...t,
      idSuffix: t.idSuffix ?? `inst-${idx}`,
      ...(groupIdOverride && { groupIdOverride }),
    }),
  )
  return mergeGeometry(instances)
}

export function summarizeGeometry(stream: SceneGeometryStream): GeometrySummary {
  let triangleCount = 0
  let edgeCount = 0
  let visibleEdgeCount = 0
  let pointCount = 0
  let visiblePointCount = 0
  const groups = new Set<string>()

  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY

  const touch = (pt: Vec3) => {
    if (pt[0] < minX) minX = pt[0]
    if (pt[1] < minY) minY = pt[1]
    if (pt[2] < minZ) minZ = pt[2]
    if (pt[0] > maxX) maxX = pt[0]
    if (pt[1] > maxY) maxY = pt[1]
    if (pt[2] > maxZ) maxZ = pt[2]
  }

  for (const m of stream.meshes) {
    groups.add(m.groupId)
    triangleCount += m.triangles.length
    edgeCount += m.edges.length
    for (const e of m.edges) {
      if (e.alpha > 0.02) visibleEdgeCount++
      touch(e.a)
      touch(e.b)
    }
    for (const t of m.triangles) {
      touch(t.a)
      touch(t.b)
      touch(t.c)
    }
  }
  for (const c of stream.curves) {
    groups.add(c.groupId)
    for (const pt of c.points) touch(pt)
  }
  for (const pc of stream.points) {
    groups.add(pc.groupId)
    pointCount += pc.points.length
    for (let i = 0; i < pc.points.length; i++) {
      if ((pc.alphas[i] ?? 0) > 0.02) visiblePointCount++
      touch(pc.points[i]!)
    }
  }

  const hasAny = Number.isFinite(minX)
  return {
    meshCount: stream.meshes.length,
    triangleCount,
    edgeCount,
    visibleEdgeCount,
    curveCount: stream.curves.length,
    pointCount,
    visiblePointCount,
    boundsMin: hasAny ? [minX, minY, minZ] : [0, 0, 0],
    boundsMax: hasAny ? [maxX, maxY, maxZ] : [0, 0, 0],
    groups: [...groups].sort(),
  }
}
