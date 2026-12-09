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
        ...(t.normals && {
          normals: [
            [...t.normals[0]] as Vec3,
            [...t.normals[1]] as Vec3,
            [...t.normals[2]] as Vec3,
          ] as const,
        }),
        ...(t.specular !== undefined && { specular: t.specular }),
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

function normalize3(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z)
  return len > 1e-6 ? [x / len, y / len, z / len] : [0, 1, 0]
}

function lerpRgb(a: Vec3, b: Vec3, t: number): Vec3 {
  const u = Math.max(0, Math.min(1, t))
  return [
    a[0] + (b[0] - a[0]) * u,
    a[1] + (b[1] - a[1]) * u,
    a[2] + (b[2] - a[2]) * u,
  ]
}

function seededUnit(seed: number): number {
  let x = (seed | 0) ^ 0x6d2b79f5
  x = Math.imul(x ^ (x >>> 15), x | 1)
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}

export interface HeightfieldGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly width: number
  readonly depth: number
  readonly segmentsX?: number
  readonly segmentsZ?: number
  readonly center?: Vec3
  readonly heightAt: (x: number, z: number) => number
  readonly colorAt?: (x: number, y: number, z: number, slope: number) => Vec3 | string
  readonly lowColor?: Vec3 | string
  readonly highColor?: Vec3 | string
  readonly steepColor?: Vec3 | string
  readonly edgeColor?: Vec3 | string
  readonly edgeAlpha?: number
  readonly specular?: number
}

/** Smooth-normal 3D heightfield mesh (terrain, seabed, riverbed, garden moss, topography). */
export function createHeightfieldGeometry(p: HeightfieldGeometryParams): SceneGeometryStream {
  const w = Math.max(0.1, Number(p.width) || 10)
  const d = Math.max(0.1, Number(p.depth) || 10)
  const sx = Math.max(2, Math.min(64, Math.floor(Number(p.segmentsX) || 24)))
  const sz = Math.max(2, Math.min(64, Math.floor(Number(p.segmentsZ) || 24)))
  const [cx, cy, cz] = p.center ?? [0, 0, 0]
  const lowColor = hexToRgb(p.lowColor, [0.22, 0.34, 0.24])
  const highColor = hexToRgb(p.highColor, [0.46, 0.56, 0.36])
  const steepColor = hexToRgb(p.steepColor, [0.42, 0.4, 0.37])
  const edgeColor = hexToRgb(p.edgeColor, [0.28, 0.34, 0.28])
  const edgeAlpha = typeof p.edgeAlpha === 'number' ? p.edgeAlpha : 0.08
  const specular = typeof p.specular === 'number' ? p.specular : 0.06

  const pts: Array<Array<Vec3>> = []
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (let iz = 0; iz <= sz; iz++) {
    const row: Array<Vec3> = []
    const z = cz - d * 0.5 + (d * iz) / sz
    for (let ix = 0; ix <= sx; ix++) {
      const x = cx - w * 0.5 + (w * ix) / sx
      const raw = p.heightAt(x, z)
      const y = cy + (Number.isFinite(raw) ? raw : 0)
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      row.push([x, y, z])
    }
    pts.push(row)
  }

  const normals: Array<Array<Vec3>> = []
  const dx = w / sx
  const dz = d / sz
  for (let iz = 0; iz <= sz; iz++) {
    const row: Array<Vec3> = []
    for (let ix = 0; ix <= sx; ix++) {
      const hL = pts[iz]![Math.max(0, ix - 1)]![1]
      const hR = pts[iz]![Math.min(sx, ix + 1)]![1]
      const hD = pts[Math.max(0, iz - 1)]![ix]![1]
      const hU = pts[Math.min(sz, iz + 1)]![ix]![1]
      const spanX = ix === 0 || ix === sx ? dx : dx * 2
      const spanZ = iz === 0 || iz === sz ? dz : dz * 2
      row.push(normalize3(-(hR - hL) / spanX, 1, -(hU - hD) / spanZ))
    }
    normals.push(row)
  }

  const ySpan = Math.max(1e-4, maxY - minY)
  const triangles: Array<SolidTriangle> = []
  const edges: Array<EdgeSegment> = []

  const sampleColor = (v: Vec3, n: Vec3): Vec3 => {
    const slope = Math.max(0, Math.min(1, 1 - n[1]))
    if (p.colorAt) return hexToRgb(p.colorAt(v[0], v[1], v[2], slope), lowColor)
    const elevT = (v[1] - minY) / ySpan
    const base = lerpRgb(lowColor, highColor, elevT)
    return lerpRgb(base, steepColor, Math.min(1, slope * 2.2))
  }

  for (let iz = 0; iz < sz; iz++) {
    for (let ix = 0; ix < sx; ix++) {
      const p00 = pts[iz]![ix]!
      const p10 = pts[iz]![ix + 1]!
      const p11 = pts[iz + 1]![ix + 1]!
      const p01 = pts[iz + 1]![ix]!
      const n00 = normals[iz]![ix]!
      const n10 = normals[iz]![ix + 1]!
      const n11 = normals[iz + 1]![ix + 1]!
      const n01 = normals[iz + 1]![ix]!

      const cA = sampleColor(
        [(p00[0] + p10[0] + p11[0]) / 3, (p00[1] + p10[1] + p11[1]) / 3, (p00[2] + p10[2] + p11[2]) / 3],
        normalize3(n00[0] + n10[0] + n11[0], n00[1] + n10[1] + n11[1], n00[2] + n10[2] + n11[2]),
      )
      const cB = sampleColor(
        [(p00[0] + p11[0] + p01[0]) / 3, (p00[1] + p11[1] + p01[1]) / 3, (p00[2] + p11[2] + p01[2]) / 3],
        normalize3(n00[0] + n11[0] + n01[0], n00[1] + n11[1] + n01[1], n00[2] + n11[2] + n01[2]),
      )
      triangles.push(
        { a: p00, b: p10, c: p11, fillColor: cA, alpha: 1, normals: [n00, n10, n11], specular },
        { a: p00, b: p11, c: p01, fillColor: cB, alpha: 1, normals: [n00, n11, n01], specular },
      )
      if (edgeAlpha > 0.01 && (iz === 0 || iz === sz - 1 || ix === 0 || ix === sx - 1)) {
        if (iz === 0) edges.push({ a: p00, b: p10, color: edgeColor, alpha: edgeAlpha })
        if (iz === sz - 1) edges.push({ a: p01, b: p11, color: edgeColor, alpha: edgeAlpha })
        if (ix === 0) edges.push({ a: p00, b: p01, color: edgeColor, alpha: edgeAlpha })
        if (ix === sx - 1) edges.push({ a: p10, b: p11, color: edgeColor, alpha: edgeAlpha })
      }
    }
  }

  return {
    kind: 'geometry',
    meshes: [{ id: p.id ?? 'heightfield', groupId: p.groupId ?? p.id ?? 'heightfield', triangles, edges }],
    curves: [],
    points: [],
    metadata: { primitive: 'heightfield', width: w, depth: d, minY, maxY },
  }
}

export interface WaterSurfaceGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly width: number
  readonly depth: number
  readonly segmentsX?: number
  readonly segmentsZ?: number
  readonly center?: Vec3
  readonly time?: number
  readonly waveAmplitude?: number
  readonly waveFrequency?: number
  readonly flowDirection?: readonly [number, number]
  readonly deepColor?: Vec3 | string
  readonly shallowColor?: Vec3 | string
  readonly crestColor?: Vec3 | string
  readonly alpha?: number
  readonly specular?: number
  readonly maskAt?: (x: number, z: number) => boolean
}

/** Animated multi-wave 3D water surface with smooth normals, depth tint, and sun glint specular. */
export function createWaterSurfaceGeometry(p: WaterSurfaceGeometryParams): SceneGeometryStream {
  const w = Math.max(0.1, Number(p.width) || 8)
  const d = Math.max(0.1, Number(p.depth) || 8)
  const sx = Math.max(4, Math.min(56, Math.floor(Number(p.segmentsX) || 22)))
  const sz = Math.max(4, Math.min(56, Math.floor(Number(p.segmentsZ) || 22)))
  const [cx, cy, cz] = p.center ?? [0, 0, 0]
  const t = Number(p.time ?? 0)
  const amp = Math.max(0, Number(p.waveAmplitude ?? 0.08))
  const freq = Math.max(0.05, Number(p.waveFrequency ?? 1.15))
  const fdx = p.flowDirection?.[0] ?? 1
  const fdz = p.flowDirection?.[1] ?? 0.35
  const fl = Math.hypot(fdx, fdz) || 1
  const fx = fdx / fl
  const fz = fdz / fl
  const deepColor = hexToRgb(p.deepColor, [0.1, 0.32, 0.44])
  const shallowColor = hexToRgb(p.shallowColor, [0.24, 0.56, 0.64])
  const crestColor = hexToRgb(p.crestColor, [0.76, 0.9, 0.96])
  const alpha = typeof p.alpha === 'number' ? Math.max(0.15, Math.min(1, p.alpha)) : 0.92
  const specular = typeof p.specular === 'number' ? p.specular : 0.72

  const waveY = (x: number, z: number): number => {
    const along = x * fx + z * fz
    const across = -x * fz + z * fx
    const w1 = Math.sin(along * freq - t * 2.1) * amp
    const w2 = Math.sin(across * freq * 1.45 + along * 0.45 - t * 1.65) * amp * 0.45
    const w3 = Math.cos((along - across) * freq * 2.2 - t * 2.9) * amp * 0.2
    return w1 + w2 + w3
  }

  const pts: Array<Array<Vec3>> = []
  const normals: Array<Array<Vec3>> = []
  const eps = 0.08
  for (let iz = 0; iz <= sz; iz++) {
    const row: Array<Vec3> = []
    const nrow: Array<Vec3> = []
    const z = cz - d * 0.5 + (d * iz) / sz
    for (let ix = 0; ix <= sx; ix++) {
      const x = cx - w * 0.5 + (w * ix) / sx
      const y = cy + waveY(x, z)
      row.push([x, y, z])
      const dhdX = (waveY(x + eps, z) - waveY(x - eps, z)) / (2 * eps)
      const dhdZ = (waveY(x, z + eps) - waveY(x, z - eps)) / (2 * eps)
      nrow.push(normalize3(-dhdX, 1, -dhdZ))
    }
    pts.push(row)
    normals.push(nrow)
  }

  const triangles: Array<SolidTriangle> = []
  const edges: Array<EdgeSegment> = []
  for (let iz = 0; iz < sz; iz++) {
    for (let ix = 0; ix < sx; ix++) {
      const p00 = pts[iz]![ix]!
      const p10 = pts[iz]![ix + 1]!
      const p11 = pts[iz + 1]![ix + 1]!
      const p01 = pts[iz + 1]![ix]!
      const mx = (p00[0] + p11[0]) * 0.5
      const mz = (p00[2] + p11[2]) * 0.5
      if (p.maskAt && !p.maskAt(mx, mz)) continue
      const n00 = normals[iz]![ix]!
      const n10 = normals[iz]![ix + 1]!
      const n11 = normals[iz + 1]![ix + 1]!
      const n01 = normals[iz + 1]![ix]!
      const edgeDist = Math.max(
        Math.abs((mx - cx) / Math.max(0.1, w * 0.5)),
        Math.abs((mz - cz) / Math.max(0.1, d * 0.5)),
      )
      const crestT = amp > 1e-4 ? Math.max(0, Math.min(1, ((p00[1] + p11[1]) * 0.5 - cy) / (amp * 1.5) * 0.5 + 0.5)) : 0.5
      const base = lerpRgb(deepColor, shallowColor, Math.min(1, edgeDist * 0.85 + crestT * 0.25))
      const fill = lerpRgb(base, crestColor, Math.max(0, (crestT - 0.65) * 1.4))
      triangles.push(
        { a: p00, b: p10, c: p11, fillColor: fill, alpha, normals: [n00, n10, n11], specular },
        { a: p00, b: p11, c: p01, fillColor: fill, alpha, normals: [n00, n11, n01], specular },
      )
    }
  }

  return {
    kind: 'geometry',
    meshes: [{ id: p.id ?? 'water', groupId: p.groupId ?? p.id ?? 'water', triangles, edges }],
    curves: [],
    points: [],
    metadata: { primitive: 'waterSurface', width: w, depth: d, waveAmplitude: amp },
  }
}

export interface LatheGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly profile: ReadonlyArray<readonly [number, number]>
  readonly radialSegments?: number
  readonly center?: Vec3
  readonly color?: Vec3 | string
  readonly fillColor?: Vec3 | string
  readonly edgeAlpha?: number
  readonly specular?: number
  readonly alpha?: number
}

/** Smooth revolved 3D solid from a [radius, y] profile (lanterns, basins, pillars, stones, vessels, organisms). */
export function createLatheGeometry(p: LatheGeometryParams): SceneGeometryStream {
  const profile = p.profile.length >= 2 ? p.profile : [[0.5, 0], [0.5, 1]]
  const segs = Math.max(6, Math.min(48, Math.floor(Number(p.radialSegments) || 16)))
  const [cx, cy, cz] = p.center ?? [0, 0, 0]
  const fillColor = hexToRgb(p.fillColor, [0.58, 0.56, 0.52])
  const edgeColor = hexToRgb(p.color, [0.78, 0.76, 0.72])
  const edgeAlpha = typeof p.edgeAlpha === 'number' ? p.edgeAlpha : 0.14
  const specular = typeof p.specular === 'number' ? p.specular : 0.22
  const alpha = typeof p.alpha === 'number' ? p.alpha : 1

  const rings: Array<Array<Vec3>> = []
  const ringNormals: Array<Array<Vec3>> = []
  for (let r = 0; r < profile.length; r++) {
    const [rad, py] = profile[r]!
    const prev = profile[Math.max(0, r - 1)]!
    const next = profile[Math.min(profile.length - 1, r + 1)]!
    const dr = next[0] - prev[0]
    const dy = next[1] - prev[1]
    const nRad = dy
    const nY = -dr
    const ptsRow: Array<Vec3> = []
    const nRow: Array<Vec3> = []
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2
      const ca = Math.cos(ang)
      const sa = Math.sin(ang)
      ptsRow.push([cx + ca * rad, cy + py, cz + sa * rad])
      nRow.push(normalize3(ca * nRad, nY, sa * nRad))
    }
    rings.push(ptsRow)
    ringNormals.push(nRow)
  }

  const triangles: Array<SolidTriangle> = []
  const edges: Array<EdgeSegment> = []
  for (let r = 0; r < profile.length - 1; r++) {
    const r0 = rings[r]!
    const r1 = rings[r + 1]!
    const n0 = ringNormals[r]!
    const n1 = ringNormals[r + 1]!
    for (let s = 0; s < segs; s++) {
      const sn = (s + 1) % segs
      const p00 = r0[s]!
      const p10 = r0[sn]!
      const p11 = r1[sn]!
      const p01 = r1[s]!
      triangles.push(
        { a: p00, b: p10, c: p11, fillColor, alpha, normals: [n0[s]!, n0[sn]!, n1[sn]!], specular },
        { a: p00, b: p11, c: p01, fillColor, alpha, normals: [n0[s]!, n1[sn]!, n1[s]!], specular },
      )
      if (edgeAlpha > 0.01 && (r === 0 || r === profile.length - 2)) {
        edges.push({ a: p00, b: p10, color: edgeColor, alpha: edgeAlpha })
      }
    }
  }

  return {
    kind: 'geometry',
    meshes: [{ id: p.id ?? 'lathe', groupId: p.groupId ?? p.id ?? 'lathe', triangles, edges }],
    curves: [],
    points: [],
    metadata: { primitive: 'lathe', rings: profile.length, radialSegments: segs },
  }
}

export interface FrondGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly base: Vec3
  readonly height: number
  readonly width?: number
  readonly segments?: number
  readonly yaw?: number
  readonly lean?: number
  readonly sway?: number
  readonly phase?: number
  readonly time?: number
  readonly flowVector?: readonly [number, number]
  readonly baseColor?: Vec3 | string
  readonly tipColor?: Vec3 | string
  readonly specular?: number
}

/** Articulated curved organic frond/blade/branch ribbon with flow or breeze sway. */
export function createFrondGeometry(p: FrondGeometryParams): SceneGeometryStream {
  const [bx, by, bz] = p.base
  const h = Math.max(0.1, Number(p.height) || 2)
  const w0 = Math.max(0.03, Number(p.width ?? 0.35))
  const segs = Math.max(4, Math.min(24, Math.floor(Number(p.segments) || 10)))
  const yaw = Number(p.yaw ?? 0)
  const lean = Number(p.lean ?? 0.25)
  const sway = Number(p.sway ?? 0.35)
  const phase = Number(p.phase ?? 0)
  const t = Number(p.time ?? 0)
  const fvx = p.flowVector?.[0] ?? 1
  const fvz = p.flowVector?.[1] ?? 0
  const baseColor = hexToRgb(p.baseColor, [0.18, 0.42, 0.22])
  const tipColor = hexToRgb(p.tipColor, [0.52, 0.72, 0.28])
  const specular = typeof p.specular === 'number' ? p.specular : 0.16

  const sideX = -Math.sin(yaw)
  const sideZ = Math.cos(yaw)
  const fwdX = Math.cos(yaw)
  const fwdZ = Math.sin(yaw)

  const leftPts: Array<Vec3> = []
  const rightPts: Array<Vec3> = []
  const norms: Array<Vec3> = []
  for (let i = 0; i <= segs; i++) {
    const u = i / segs
    const bend = u * u
    const wave = Math.sin(t * 1.9 + phase + u * 2.8) * sway * bend
    const cx = bx + (fwdX * lean + fvx * 0.45) * bend * h + fvx * wave
    const cy = by + h * u * (1 - 0.12 * bend)
    const cz = bz + (fwdZ * lean + fvz * 0.45) * bend * h + fvz * wave
    const halfW = w0 * Math.sin(Math.min(1, u * 0.92 + 0.08) * Math.PI) * 0.55 + w0 * 0.08 * (1 - u)
    leftPts.push([cx - sideX * halfW, cy, cz - sideZ * halfW])
    rightPts.push([cx + sideX * halfW, cy, cz + sideZ * halfW])
    norms.push(normalize3(fwdX * 0.45, 0.78, fwdZ * 0.45))
  }

  const triangles: Array<SolidTriangle> = []
  for (let i = 0; i < segs; i++) {
    const u = (i + 0.5) / segs
    const fill = lerpRgb(baseColor, tipColor, u)
    const l0 = leftPts[i]!
    const r0 = rightPts[i]!
    const r1 = rightPts[i + 1]!
    const l1 = leftPts[i + 1]!
    const n0 = norms[i]!
    const n1 = norms[i + 1]!
    triangles.push(
      { a: l0, b: r0, c: r1, fillColor: fill, alpha: 1, normals: [n0, n0, n1], specular },
      { a: l0, b: r1, c: l1, fillColor: fill, alpha: 1, normals: [n0, n1, n1], specular },
    )
  }

  return {
    kind: 'geometry',
    meshes: [{ id: p.id ?? 'frond', groupId: p.groupId ?? p.id ?? 'frond', triangles, edges: [] }],
    curves: [],
    points: [],
    metadata: { primitive: 'frond', height: h, segments: segs },
  }
}

export interface SweptSurfaceGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly spine: ReadonlyArray<Vec3>
  readonly crossSection: ReadonlyArray<readonly [number, number]>
  readonly closedProfile?: boolean
  readonly color?: Vec3 | string
  readonly fillColor?: Vec3 | string
  readonly edgeAlpha?: number
  readonly specular?: number
}

/** Curved extruded/swept 3D shell along a spine curve and 2D cross-section (eaves, arches, bridges, terraces). */
export function createSweptSurfaceGeometry(p: SweptSurfaceGeometryParams): SceneGeometryStream {
  if (p.spine.length < 2 || p.crossSection.length < 2) return emptyGeometry()
  const fillColor = hexToRgb(p.fillColor, [0.34, 0.28, 0.24])
  const edgeColor = hexToRgb(p.color, [0.62, 0.56, 0.48])
  const edgeAlpha = typeof p.edgeAlpha === 'number' ? p.edgeAlpha : 0.22
  const specular = typeof p.specular === 'number' ? p.specular : 0.14

  const rings: Array<Array<Vec3>> = []
  for (let i = 0; i < p.spine.length; i++) {
    const cur = p.spine[i]!
    const prev = p.spine[Math.max(0, i - 1)]!
    const next = p.spine[Math.min(p.spine.length - 1, i + 1)]!
    const tx = next[0] - prev[0]
    const ty = next[1] - prev[1]
    const tz = next[2] - prev[2]
    const tangent = normalize3(tx, ty, tz)
    const upRef: Vec3 = Math.abs(tangent[1]) > 0.92 ? [0, 0, 1] : [0, 1, 0]
    // right = normalize(cross(tangent, upRef))
    const right = normalize3(
      tangent[1] * upRef[2] - tangent[2] * upRef[1],
      tangent[2] * upRef[0] - tangent[0] * upRef[2],
      tangent[0] * upRef[1] - tangent[1] * upRef[0],
    )
    // up = cross(right, tangent)
    const up = normalize3(
      right[1] * tangent[2] - right[2] * tangent[1],
      right[2] * tangent[0] - right[0] * tangent[2],
      right[0] * tangent[1] - right[1] * tangent[0],
    )
    const ring: Array<Vec3> = p.crossSection.map(([sx, sy]) => [
      cur[0] + right[0] * sx + up[0] * sy,
      cur[1] + right[1] * sx + up[1] * sy,
      cur[2] + right[2] * sx + up[2] * sy,
    ])
    rings.push(ring)
  }

  const triangles: Array<SolidTriangle> = []
  const edges: Array<EdgeSegment> = []
  const profCount = p.crossSection.length
  const segCount = p.closedProfile ? profCount : profCount - 1
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i]!
    const r1 = rings[i + 1]!
    for (let j = 0; j < segCount; j++) {
      const jn = (j + 1) % profCount
      const p00 = r0[j]!
      const p10 = r0[jn]!
      const p11 = r1[jn]!
      const p01 = r1[j]!
      triangles.push(
        { a: p00, b: p10, c: p11, fillColor, alpha: 1, specular },
        { a: p00, b: p11, c: p01, fillColor, alpha: 1, specular },
      )
      if (edgeAlpha > 0.01 && (j === 0 || j === segCount - 1)) {
        edges.push({ a: p00, b: p01, color: edgeColor, alpha: edgeAlpha })
      }
    }
  }

  return {
    kind: 'geometry',
    meshes: [{ id: p.id ?? 'swept', groupId: p.groupId ?? p.id ?? 'swept', triangles, edges }],
    curves: [],
    points: [],
    metadata: { primitive: 'sweptSurface', spinePoints: p.spine.length },
  }
}

export interface OrganicClusterGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly center: Vec3
  readonly count: number
  readonly spreadX: number
  readonly spreadY?: number
  readonly spreadZ: number
  readonly radiusMin?: number
  readonly radiusMax?: number
  readonly squashY?: number
  readonly seed?: number
  readonly colorA?: Vec3 | string
  readonly colorB?: Vec3 | string
  readonly specular?: number
}

/** Seeded cluster of smooth organic rounded volumes (foliage canopy, moss mounds, boulders, reef organisms). */
export function createOrganicClusterGeometry(p: OrganicClusterGeometryParams): SceneGeometryStream {
  const count = Math.max(1, Math.min(48, Math.floor(Number(p.count) || 8)))
  const [cx, cy, cz] = p.center
  const spreadY = Number(p.spreadY ?? p.spreadX * 0.45)
  const rMin = Math.max(0.05, Number(p.radiusMin ?? 0.35))
  const rMax = Math.max(rMin, Number(p.radiusMax ?? 0.85))
  const squashY = Math.max(0.25, Math.min(2.5, Number(p.squashY ?? 0.72)))
  const baseSeed = Math.floor(Number(p.seed ?? 42))
  const colorA = hexToRgb(p.colorA, [0.24, 0.48, 0.24])
  const colorB = hexToRgb(p.colorB, [0.58, 0.28, 0.16])
  const specular = typeof p.specular === 'number' ? p.specular : 0.14

  const parts: Array<SceneGeometryStream> = []
  for (let i = 0; i < count; i++) {
    const s = baseSeed * 31 + i * 17
    const ox = (seededUnit(s + 1) - 0.5) * 2 * p.spreadX
    const oy = (seededUnit(s + 2) - 0.5) * 2 * spreadY
    const oz = (seededUnit(s + 3) - 0.5) * 2 * p.spreadZ
    const rad = rMin + seededUnit(s + 4) * (rMax - rMin)
    const tint = lerpRgb(colorA, colorB, seededUnit(s + 5))
    const h = rad * squashY
    const profile: Array<readonly [number, number]> = [
      [0.02 * rad, -h],
      [0.72 * rad, -h * 0.68],
      [rad, 0],
      [0.76 * rad, h * 0.66],
      [0.02 * rad, h],
    ]
    parts.push(
      createLatheGeometry({
        id: `${p.id ?? 'cluster'}-${i}`,
        groupId: p.groupId ?? p.id ?? 'cluster',
        profile,
        radialSegments: 10,
        center: [cx + ox, cy + oy, cz + oz],
        fillColor: tint,
        edgeAlpha: 0,
        specular,
      }),
    )
  }
  const merged = mergeGeometry(parts)
  const allTris = merged.meshes.flatMap((m) => m.triangles)
  return {
    kind: 'geometry',
    meshes: [
      {
        id: p.id ?? 'cluster',
        groupId: p.groupId ?? p.id ?? 'cluster',
        triangles: allTris,
        edges: [],
      },
    ],
    curves: [],
    points: [],
    metadata: { primitive: 'organicCluster', count },
  }
}

export interface LayeredCanopyGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly base: Vec3
  readonly height: number
  readonly radius?: number
  readonly tiers?: number
  readonly bladesPerTier?: number
  readonly bladeLength?: number
  readonly bladeWidth?: number
  readonly sway?: number
  readonly time?: number
  readonly seed?: number
  readonly flowVector?: readonly [number, number]
  readonly stemColor?: Vec3 | string
  readonly baseColor?: Vec3 | string
  readonly tipColor?: Vec3 | string
  readonly specular?: number
}

/**
 * Multi-tier branching organic growth primitive: central tapered flexible stalk
 * plus golden-angle radiating lateral fronds/leaf blades across height tiers,
 * with vertical color grading and coherent flow/wind sway. Domain-independent
 * (kelp stipes, maple canopies, ferns, bamboo, coral fans, reeds).
 */
export function createLayeredCanopyGeometry(p: LayeredCanopyGeometryParams): SceneGeometryStream {
  const [bx, by, bz] = p.base
  const h = Math.max(0.4, Number(p.height) || 4.0)
  const stemR = Math.max(0.03, Number(p.radius ?? Math.min(0.18, h * 0.035)))
  const tiers = Math.max(2, Math.min(10, Math.floor(Number(p.tiers) || 5)))
  const bladesPerTier = Math.max(2, Math.min(8, Math.floor(Number(p.bladesPerTier) || 4)))
  const bladeLen = Math.max(0.25, Number(p.bladeLength ?? h * 0.28))
  const bladeW = Math.max(0.06, Number(p.bladeWidth ?? bladeLen * 0.26))
  const sway = Number(p.sway ?? 0.35)
  const t = Number(p.time ?? 0)
  const seed = Math.floor(Number(p.seed ?? 19))
  const fvx = p.flowVector?.[0] ?? 0.7
  const fvz = p.flowVector?.[1] ?? 0.2
  const stemColor = hexToRgb(p.stemColor, [0.22, 0.34, 0.20])
  const baseColor = hexToRgb(p.baseColor, [0.16, 0.42, 0.24])
  const tipColor = hexToRgb(p.tipColor, [0.46, 0.72, 0.34])
  const specular = typeof p.specular === 'number' ? p.specular : 0.18

  const parts: Array<SceneGeometryStream> = []
  const spineSegs = Math.max(6, tiers + 2)
  const spinePts: Array<Vec3> = []
  for (let i = 0; i <= spineSegs; i++) {
    const u = i / spineSegs
    const bend = u * u
    const wave = Math.sin(t * 1.65 + seed * 0.7 + u * 2.4) * sway * bend
    spinePts.push([
      bx + fvx * (0.28 * bend * h + wave),
      by + h * u * (1 - 0.08 * bend),
      bz + fvz * (0.28 * bend * h + wave),
    ])
  }

  // Central flexible stem built from tapered swept segments
  const ringSegs = 6
  const stemTris: Array<SolidTriangle> = []
  for (let i = 0; i < spineSegs; i++) {
    const u0 = i / spineSegs
    const u1 = (i + 1) / spineSegs
    const p0 = spinePts[i]!
    const p1 = spinePts[i + 1]!
    const r0 = stemR * (1 - u0 * 0.65)
    const r1 = stemR * (1 - u1 * 0.65)
    const cStem = lerpRgb(stemColor, tipColor, u0 * 0.35)
    for (let s = 0; s < ringSegs; s++) {
      const a0 = (s / ringSegs) * Math.PI * 2
      const a1 = ((s + 1) / ringSegs) * Math.PI * 2
      const ca0 = Math.cos(a0), sa0 = Math.sin(a0)
      const ca1 = Math.cos(a1), sa1 = Math.sin(a1)
      const v00: Vec3 = [p0[0] + ca0 * r0, p0[1], p0[2] + sa0 * r0]
      const v10: Vec3 = [p0[0] + ca1 * r0, p0[1], p0[2] + sa1 * r0]
      const v11: Vec3 = [p1[0] + ca1 * r1, p1[1], p1[2] + sa1 * r1]
      const v01: Vec3 = [p1[0] + ca0 * r1, p1[1], p1[2] + sa0 * r1]
      const n0: Vec3 = [ca0, 0.15, sa0]
      const n1: Vec3 = [ca1, 0.15, sa1]
      stemTris.push(
        { a: v00, b: v10, c: v11, fillColor: cStem, alpha: 1, normals: [n0, n1, n1], specular: specular * 0.7 },
        { a: v00, b: v11, c: v01, fillColor: cStem, alpha: 1, normals: [n0, n1, n0], specular: specular * 0.7 },
      )
    }
  }
  parts.push({
    kind: 'geometry',
    meshes: [{ id: `${p.id ?? 'canopy'}-stem`, groupId: p.groupId ?? p.id ?? 'canopy', triangles: stemTris, edges: [] }],
    curves: [],
    points: [],
    metadata: {},
  })

  // Radiating tiered blades/fronds using golden-angle phyllotaxis
  const goldenAngle = 2.399963229728653
  for (let tier = 0; tier < tiers; tier++) {
    const frac = 0.24 + (tier / Math.max(1, tiers - 1)) * 0.72
    const idx = Math.min(spineSegs, Math.round(frac * spineSegs))
    const anchor = spinePts[idx]!
    const tierScale = 0.72 + Math.sin(frac * Math.PI) * 0.42
    const tierBaseCol = lerpRgb(baseColor, tipColor, frac * 0.55)
    const tierTipCol = lerpRgb(baseColor, tipColor, Math.min(1, frac * 0.65 + 0.35))
    for (let b = 0; b < bladesPerTier; b++) {
      const k = tier * bladesPerTier + b
      const yaw = seed * 1.13 + k * goldenAngle + (seededUnit(seed * 17 + k) - 0.5) * 0.45
      parts.push(
        createFrondGeometry({
          id: `${p.id ?? 'canopy'}-t${tier}-b${b}`,
          groupId: p.groupId ?? p.id ?? 'canopy',
          base: anchor,
          height: bladeLen * tierScale * (0.85 + seededUnit(seed * 29 + k) * 0.3),
          width: bladeW * tierScale,
          segments: 6,
          yaw,
          lean: 0.72 + frac * 0.35,
          sway: sway * (0.65 + frac * 0.55),
          phase: seed * 0.5 + k * 0.8,
          time: t,
          flowVector: [fvx, fvz],
          baseColor: tierBaseCol,
          tipColor: tierTipCol,
          specular,
        }),
      )
    }
  }

  const merged = mergeGeometry(parts)
  const allTris = merged.meshes.flatMap((m) => m.triangles)
  return {
    kind: 'geometry',
    meshes: [
      {
        id: p.id ?? 'layeredCanopy',
        groupId: p.groupId ?? p.id ?? 'layeredCanopy',
        triangles: allTris,
        edges: [],
      },
    ],
    curves: [],
    points: [],
    metadata: { primitive: 'layeredCanopy', tiers, bladesPerTier },
  }
}

export interface ParticulateFieldGeometryParams {
  readonly id?: string
  readonly groupId?: string
  readonly boundsMin: Vec3
  readonly boundsMax: Vec3
  readonly count?: number
  readonly time?: number
  readonly seed?: number
  readonly velocityAt?: (x: number, y: number, z: number, t: number) => Vec3
  readonly streakLength?: number
  readonly colorA?: Vec3 | string
  readonly colorB?: Vec3 | string
  readonly alpha?: number
  readonly size?: number
}

/**
 * Depth-varied 3D suspended particulate & micro-drift field wrapped continuously
 * inside `[boundsMin, boundsMax]` and advected by any velocity field (marine snow,
 * bubbles, silt, courtyard pollen, mist droplets, atmospheric dust).
 */
export function createParticulateFieldGeometry(
  p: ParticulateFieldGeometryParams,
): SceneGeometryStream {
  const count = Math.max(12, Math.min(400, Math.floor(Number(p.count) || 120)))
  const t = Number(p.time ?? 0)
  const seed = Math.floor(Number(p.seed ?? 41))
  const colorA = hexToRgb(p.colorA, [0.72, 0.90, 0.96])
  const colorB = hexToRgb(p.colorB, [0.94, 0.97, 0.88])
  const alpha = typeof p.alpha === 'number' ? p.alpha : 0.62
  const size = typeof p.size === 'number' ? p.size : 2.6
  const streakLen = Math.max(0, Number(p.streakLength ?? 0.22))
  const spanX = Math.max(0.5, p.boundsMax[0] - p.boundsMin[0])
  const spanY = Math.max(0.5, p.boundsMax[1] - p.boundsMin[1])
  const spanZ = Math.max(0.5, p.boundsMax[2] - p.boundsMin[2])

  const wrap = (val: number, min: number, span: number) =>
    min + ((((val - min) % span) + span) % span)

  const points: Array<Vec3> = []
  const colors: Array<Vec3> = []
  const sizes: Array<number> = []
  const alphas: Array<number> = []
  const curves: Array<ProceduralCurve> = []

  for (let i = 0; i < count; i++) {
    const s = seed * 37 + i * 13
    const x0 = p.boundsMin[0] + seededUnit(s + 1) * spanX
    const y0 = p.boundsMin[1] + seededUnit(s + 2) * spanY
    const z0 = p.boundsMin[2] + seededUnit(s + 3) * spanZ
    const vel: Vec3 = p.velocityAt
      ? p.velocityAt(x0, y0, z0, t)
      : [0.45, 0.08 * Math.sin(t + i), 0.12]
    const drift = 0.65 + seededUnit(s + 4) * 0.7
    const px = wrap(x0 + vel[0] * t * drift, p.boundsMin[0], spanX)
    const py = wrap(
      y0 + vel[1] * t * drift + Math.sin(t * 1.2 + i * 0.9) * 0.12,
      p.boundsMin[1],
      spanY,
    )
    const pz = wrap(z0 + vel[2] * t * drift, p.boundsMin[2], spanZ)
    const depthFrac = Math.max(0, Math.min(1, (py - p.boundsMin[1]) / spanY))
    const col = lerpRgb(colorA, colorB, 0.35 * seededUnit(s + 5) + 0.65 * depthFrac)
    const pAlpha = alpha * (0.45 + 0.55 * depthFrac)
    points.push([px, py, pz])
    colors.push(col)
    sizes.push(size * (0.7 + 0.6 * seededUnit(s + 6)))
    alphas.push(pAlpha)

    if (streakLen > 0.02 && i % 3 === 0) {
      const speed = Math.hypot(vel[0], vel[1], vel[2])
      if (speed > 0.05) {
        const scale = Math.min(streakLen * 1.8, streakLen * speed) / speed
        curves.push({
          id: `${p.id ?? 'particulate'}-streak-${i}`,
          groupId: p.groupId ?? p.id ?? 'particulate',
          points: [
            [px - vel[0] * scale, py - vel[1] * scale, pz - vel[2] * scale],
            [px, py, pz],
          ],
          color: col,
          alpha: pAlpha * 0.68,
        })
      }
    }
  }

  return {
    kind: 'geometry',
    meshes: [],
    curves,
    points: [
      {
        id: p.id ?? 'particulateField',
        groupId: p.groupId ?? p.id ?? 'particulateField',
        points,
        colors,
        sizes,
        alphas,
      },
    ],
    metadata: { primitive: 'particulateField', count },
  }
}
