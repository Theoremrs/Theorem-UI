// SOURCING: none: projects surface contour and hatch paths through the existing
// webgl-renderer view projection; no listed dependency draws hidden-line paths.
import { emptyGeometry } from './geometry-ops'
import { materialSha256, spatialMaterial } from './material-contract'
import { buildViewProjection } from './webgl-renderer'
import { DrawingBudget, OcclusionIndex } from './vector-visibility'
import type { VisibleVertex } from './vector-visibility'
import type {
  CameraPose,
  GraphEvaluationResult,
  OperatorDefinition,
  ProceduralCurve,
  RenderScenePayload,
  SceneGeometryStream,
  SolidTriangle,
  Vec2,
  Vec3,
} from './types'

const MAX_SEGMENTS = 60_000
const MAX_DIMENSION = 8192

export interface VisiblePath {
  readonly id: string
  readonly subjectId: string
  readonly groupId: string
  readonly producerNodeId: string
  readonly points: readonly Vec2[]
  readonly worldPoints: readonly Vec3[]
  readonly color: Vec3
  readonly alpha: number
}

export interface ProjectedPathSet {
  readonly kind: 'paths'
  readonly schema: 'theorem.projected-paths/1'
  readonly classification: 'generated'
  readonly frame: 'viewport-top-left'
  readonly units: 'px'
  readonly width: number
  readonly height: number
  readonly producerNodeId: string
  readonly paths: readonly VisiblePath[]
  readonly digest: string
}

export interface VectorView {
  readonly width: number
  readonly height: number
  readonly producerNodeId: string
  readonly tag?: string
  /** Maximum perpendicular screen-space simplification error in CSS pixels. */
  readonly simplifyPx?: number
}
export interface SurfaceStyle {
  readonly style: 'hatch' | 'stipple'
  readonly spacing: number
  readonly angleDegrees: number
  readonly seed: number
  readonly tag?: string
}

function requireFinite(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('Invalid vector ' + name)
  return value
}

function dimension(value: unknown): number {
  const n = requireFinite(value, 'viewport dimension')
  if (!Number.isInteger(n) || n < 1 || n > MAX_DIMENSION)
    throw new RangeError('vector-viewport-budget')
  return n
}

function checkCamera(camera: CameraPose) {
  const vectors = [camera.position, camera.target, camera.up]
  if (
    camera.kind !== 'camera' ||
    !vectors.every(
      (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
    ) ||
    !Number.isFinite(camera.near) ||
    !Number.isFinite(camera.far) ||
    camera.near <= 0 ||
    camera.far <= camera.near ||
    !Number.isFinite(camera.orthoHeight) ||
    camera.orthoHeight <= 0 ||
    !Number.isFinite(camera.orthoBlend) ||
    camera.orthoBlend < 0 ||
    camera.orthoBlend > 1 ||
    !Number.isFinite(camera.fovDeg) ||
    camera.fovDeg <= 0 ||
    camera.fovDeg >= 180 ||
    camera.position.every((v, i) => v === camera.target[i]) ||
    Math.hypot(...camera.up) < 1e-12
  ) {
    throw new Error('Invalid vector camera')
  }
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

function triangleArea({ a, b, c }: SolidTriangle) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2]
  const u = c[0] - a[0],
    v = c[1] - a[1],
    w = c[2] - a[2]
  return Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) / 2
}

// Seed mixer for the repeatable procedural texture.
function hashText(value: string, hash = 2166136261) {
  for (let i = 0; i < value.length; i++)
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  return hash >>> 0
}

/** World-unit plane sections or deterministic short marks on each source facet. */
export function drawSurfacePaths(
  geometry: SceneGeometryStream,
  options: SurfaceStyle,
): SceneGeometryStream {
  const spacing = requireFinite(options.spacing, 'spacing')
  const angle = (requireFinite(options.angleDegrees, 'angle') * Math.PI) / 180
  requireFinite(options.seed, 'seed')
  if (
    spacing <= 0 ||
    !Number.isFinite(angle) ||
    !['hatch', 'stipple'].includes(options.style)
  )
    throw new RangeError('Invalid vector surface style')
  const result = emptyGeometry()
  const subjectByCurve: Record<string, string> = Object.create(null)
  const budget = new DrawingBudget()
  const normal = [Math.cos(angle), Math.sin(angle)]
  const dot = (p: Vec3) => p[0] * normal[0]! + p[1] * normal[1]!
  for (const mesh of geometry.meshes) {
    budget.charge()
    if (options.tag && !mesh.tags?.includes(options.tag)) continue
    for (let face = 0; face < mesh.triangles.length; face++) {
      budget.charge()
      const tri = mesh.triangles[face]!
      const area = triangleArea(tri)
      if (!Number.isFinite(area) || area <= 1e-14 || !(tri.alpha > 0)) continue
      const corners = [tri.a, tri.b, tri.c]
      const base = JSON.stringify([mesh.id, face, options.style])
      const add = (index: number, a: Vec3, b: Vec3) => {
        if (result.curves.length >= MAX_SEGMENTS)
          throw new RangeError('vector-path-budget-exceeded')
        const id = base + '/' + index
        result.curves.push({
          id,
          groupId: mesh.groupId,
          tags: mesh.tags,
          points: [a, b],
          color: tri.fillColor,
          alpha: tri.alpha,
        })
        subjectByCurve[id] = mesh.id
      }
      if (options.style === 'stipple') {
        const count = Math.max(1, Math.round(area / (spacing * spacing)))
        if (count > MAX_SEGMENTS - result.curves.length)
          throw new RangeError('vector-stipple-budget-exceeded')
        let state = hashText(base + '/' + options.seed)
        const random = () => {
          state = (Math.imul(1664525, state) + 1013904223) >>> 0
          return state / 4294967296
        }
        for (let i = 0; i < count; i++) {
          const a = mix(tri.a, mix(tri.b, tri.c, random()), Math.sqrt(random()))
          const length = Math.hypot(...tri.b.map((x, k) => x - a[k]!))
          add(
            i,
            a,
            mix(
              a,
              tri.b,
              Math.min(0.25, (spacing * 0.08) / Math.max(1e-10, length)),
            ),
          )
        }
        continue
      }
      const d = corners.map(dot)
      const start = Math.ceil(Math.min(...d) / spacing),
        stop = Math.floor(Math.max(...d) / spacing)
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(stop) ||
        stop - start > MAX_SEGMENTS
      )
        throw new RangeError('vector-hatch-budget-exceeded')
      for (let k = start; k <= stop; k++) {
        budget.charge()
        const offset = k * spacing,
          ends: Vec3[] = []
        for (let j = 0; j < 3; j++) {
          const n = (j + 1) % 3
          // Half-open edge ownership avoids duplicate intersections at a vertex.
          if (d[j]! <= offset !== d[n]! <= offset)
            ends.push(
              mix(corners[j]!, corners[n]!, (offset - d[j]!) / (d[n]! - d[j]!)),
            )
        }
        if (ends.length === 2 && ends[0]!.some((v, i) => v !== ends[1]![i]))
          add(k, ends[0]!, ends[1]!)
      }
    }
  }
  result.metadata.vectorSubjects = subjectByCurve
  result.metadata.classification = 'generated'
  return result
}

function distanceSquared(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    length = dx * dx + dy * dy
  const t =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length),
        )
  return (a[0] + t * dx - p[0]) ** 2 + (a[1] + t * dy - p[1]) ** 2
}

/** Iterative Ramer-Douglas-Peucker, applied within each visible interval. */
function simplify(
  vertices: VisibleVertex[],
  tolerance: number,
  budget: DrawingBudget,
  index: OcclusionIndex,
  width: number,
  height: number,
): VisibleVertex[] {
  if (vertices.length <= 2 || tolerance === 0) return vertices
  const keep = new Uint8Array(vertices.length),
    end = vertices.length - 1
  keep[0] = keep[end] = 1
  const pending: Array<[number, number]> = [[0, end]]
  while (pending.length) {
    const [a, b] = pending.pop()!
    let far = tolerance * tolerance,
      split = -1
    for (let i = a + 1; i < b; i++) {
      budget.charge()
      const d = distanceSquared(
        vertices[i]!.pixels,
        vertices[a]!.pixels,
        vertices[b]!.pixels,
      )
      if (d > far) {
        far = d
        split = i
      }
    }
    // A simplified chord must still be wholly visible. Otherwise its
    // approximation could draw straight through a thin foreground mesh.
    if (split < 0 && b > a + 1) {
      const segments = index.visibleSegments(
        vertices[a]!.world,
        vertices[b]!.world,
        width,
        height,
      )
      const matches = (p: Vec2, q: Vec2) =>
        Math.hypot(p[0] - q[0], p[1] - q[1]) <= 1e-8
      if (
        segments.length !== 1 ||
        !matches(segments[0]![0].pixels, vertices[a]!.pixels) ||
        !matches(segments[0]![1].pixels, vertices[b]!.pixels)
      )
        split = Math.floor((a + b) / 2)
    }
    if (split >= 0) {
      keep[split] = 1
      pending.push([a, split], [split, b])
    }
  }
  return vertices.filter((_, i) => keep[i] === 1)
}

export function projectVisiblePaths(
  candidates: SceneGeometryStream,
  occluders: SceneGeometryStream,
  camera: CameraPose,
  view: VectorView,
): ProjectedPathSet {
  const width = dimension(view.width),
    height = dimension(view.height)
  checkCamera(camera)
  const tolerance = requireFinite(
    view.simplifyPx ?? 0,
    'simplification tolerance',
  )
  if (tolerance < 0 || tolerance > 16)
    throw new RangeError('Invalid vector simplification tolerance')
  const budget = new DrawingBudget()
  const index = new OcclusionIndex(
    buildViewProjection(camera, width / height),
    occluders,
    budget,
  )
  const paths: VisiblePath[] = []
  const ids = new Set<string>()
  const pathDigests: string[] = []
  let segments = 0
  const append = (key: string, subjectId: string, curve: ProceduralCurve) => {
    budget.charge()
    if ((view.tag && !curve.tags?.includes(view.tag)) || !(curve.alpha > 0))
      return
    let run: VisibleVertex[] = []
    let fragment = 0
    const flush = () => {
      if (!run.length) return
      const vertices = simplify(run, tolerance, budget, index, width, height)
      const path: VisiblePath = {
        id: JSON.stringify([key, fragment++]),
        subjectId,
        groupId: curve.groupId,
        producerNodeId: view.producerNodeId,
        points: vertices.map((p) => p.pixels),
        worldPoints: vertices.map((p) => p.world),
        alpha: curve.alpha,
        color: curve.color,
      }
      if (ids.has(path.id)) throw new Error('Duplicate vector subject identity')
      ids.add(path.id)
      paths.push(path)
      pathDigests.push(materialSha256(JSON.stringify(path)))
      run = []
    }
    const count = curve.points.length
    for (let i = 1; i < count + (curve.closed ? 1 : 0); i++) {
      const a = curve.points[i - 1]!,
        b = curve.points[i % count]!
      const visible = index.visibleSegments(a, b, width, height)
      if (!visible.length) {
        flush()
        continue
      }
      for (const [left, right] of visible) {
        const last = run[run.length - 1]
        if (++segments > MAX_SEGMENTS)
          throw new RangeError('vector-path-budget-exceeded')
        if (
          last &&
          last.world.some((v, k) => Math.abs(v - left.world[k]!) > 1e-12)
        )
          flush()
        if (!run.length) run.push(left)
        run.push(right)
      }
    }
    flush()
  }
  const subjects = candidates.metadata.vectorSubjects
  for (const curve of candidates.curves) {
    const subject =
      subjects &&
      typeof subjects === 'object' &&
      Object.hasOwn(subjects, curve.id)
        ? (subjects as Record<string, unknown>)[curve.id]
        : undefined
    append(
      JSON.stringify(['curve', curve.id]),
      typeof subject === 'string' ? subject : curve.id,
      curve,
    )
  }
  for (const mesh of candidates.meshes) {
    budget.charge()
    if (view.tag && !mesh.tags?.includes(view.tag)) continue
    for (let i = 0; i < mesh.edges.length; i++) {
      const edge = mesh.edges[i]!
      append(JSON.stringify(['edge', mesh.id, i]), mesh.id, {
        id: mesh.id,
        groupId: mesh.groupId,
        tags: mesh.tags,
        points: [edge.a, edge.b],
        color: edge.color,
        alpha: edge.alpha,
      })
    }
  }
  return {
    kind: 'paths',
    schema: 'theorem.projected-paths/1',
    classification: 'generated',
    frame: 'viewport-top-left',
    units: 'px',
    width,
    height,
    producerNodeId: view.producerNodeId,
    paths,
    digest: materialSha256(
      JSON.stringify([
        'theorem.projected-paths/1',
        width,
        height,
        view.producerNodeId,
        pathDigests,
      ]),
    ),
  }
}

export function pickVisiblePath(
  set: ProjectedPathSet,
  point: Vec2,
  radiusPx: number,
): VisiblePath | null {
  if (
    !point.every(Number.isFinite) ||
    !Number.isFinite(radiusPx) ||
    radiusPx < 0
  )
    return null
  let best: VisiblePath | null = null,
    distance = radiusPx * radiusPx
  for (const path of set.paths)
    for (let i = 1; i < path.points.length; i++) {
      const d = distanceSquared(point, path.points[i - 1]!, path.points[i]!)
      if (d < distance || (d === distance && (!best || path.id < best.id))) {
        distance = d
        best = path
      }
    }
  return best
}

/** An old pick must be checked against the *presented* evaluation and current selection fence. */
export function resolveVectorPick(
  evaluation: GraphEvaluationResult,
  binding: {
    nodeId: string
    worldId: string
    runId: string
    revision: number
    resourceId: string
    activeBindingRevision: string
    time: number
  },
  point: Vec2,
  radiusPx: number,
): VisiblePath | null {
  if (
    evaluation.worldId !== binding.worldId ||
    evaluation.runId !== binding.runId ||
    evaluation.revision !== binding.revision ||
    evaluation.activeBindingRevision !== binding.activeBindingRevision ||
    evaluation.time !== binding.time ||
    !evaluation.traces.some(
      (t) => t.nodeId === binding.nodeId && t.resourceId === binding.resourceId,
    )
  )
    return null
  const set = evaluation.nodeOutputs.get(binding.nodeId)?.paths as
    ProjectedPathSet | undefined
  return set?.schema === 'theorem.projected-paths/1'
    ? pickVisiblePath(set, point, radiusPx)
    : null
}

/** SVG accepts only numeric path commands, painted colors and the viewport.
 * Private subject IDs, node IDs and provenance stay in the local pick material. */
export function serializeVisibleSvg(set: ProjectedPathSet): string {
  if (
    set?.schema !== 'theorem.projected-paths/1' ||
    set.kind !== 'paths' ||
    set.frame !== 'viewport-top-left' ||
    set.units !== 'px' ||
    !Array.isArray(set.paths) ||
    set.paths.length > MAX_SEGMENTS
  )
    throw new Error('Invalid projected path set')
  const width = dimension(set.width),
    height = dimension(set.height)
  let count = 0
  const paths = set.paths.map((p) => {
    if (!p || !Array.isArray(p.points))
      throw new Error('Invalid vector export points')
    if ((count += p.points.length) > MAX_SEGMENTS * 2 || p.points.length < 2)
      throw new RangeError('vector-export-budget-exceeded')
    const d = p.points
      .map((point: Vec2, i: number) => {
        if (!Array.isArray(point) || point.length !== 2)
          throw new Error('Invalid vector export coordinate')
        const [x, y] = point
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          x < 0 ||
          x > width ||
          y < 0 ||
          y > height
        )
          throw new RangeError('Invalid vector export coordinate')
        return (i === 0 ? 'M' : 'L') + x + ' ' + y
      })
      .join('')
    if (
      !Array.isArray(p.color) ||
      p.color.length !== 3 ||
      !p.color.every(Number.isFinite) ||
      !Number.isFinite(p.alpha)
    )
      throw new Error('Invalid vector export color')
    const color = p.color
      .map((c: number) => Math.round(255 * Math.max(0, Math.min(1, c))))
      .join(',')
    return (
      '<path stroke="rgb(' +
      color +
      ')" stroke-opacity="' +
      Math.max(0, Math.min(1, p.alpha)) +
      '" d="' +
      d +
      '"/>'
    )
  })
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '">' +
    paths.join('') +
    '</svg>'
  )
}

export function saveVisibleSvg<T extends { readonly digest: string }>(
  set: ProjectedPathSet,
  owner: {
    putBlob(
      bytes: Uint8Array,
      options?: { readonly contentType?: string },
    ): Promise<T>
  },
) {
  const bytes = new TextEncoder().encode(serializeVisibleSvg(set))
  return owner.putBlob(bytes, { contentType: 'image/svg+xml' })
}

function requireGeometry(input: unknown): SceneGeometryStream {
  const value = input as SceneGeometryStream | undefined
  if (
    value?.kind !== 'geometry' ||
    !Array.isArray(value.curves) ||
    !Array.isArray(value.meshes)
  )
    throw new Error('Expected scene geometry')
  return value
}

export function createVectorOperators(): OperatorDefinition[] {
  return [
    {
      opType: 'draw.surfacePaths',
      family: 'GEOMETRY',
      label: 'Surface drawing paths',
      description:
        'World-space plane sections or seeded marks on tagged mesh facets.',
      inputs: [{ name: 'geometry', kind: 'geometry' }],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      metadata: spatialMaterial,
      defaultParams: { style: 'hatch', spacing: 0.25, angleDegrees: 45 },
      validateParams(p) {
        if (p.style !== 'hatch' && p.style !== 'stipple')
          throw new Error('Invalid vector surface style')
        if (requireFinite(p.spacing, 'spacing') <= 0)
          throw new Error('Invalid vector spacing')
        requireFinite(p.angleDegrees, 'angle')
        if (p.tag !== undefined && typeof p.tag !== 'string')
          throw new Error('Invalid vector tag')
      },
      evaluate: (inputs, p, ctx) => ({
        geometry: drawSurfacePaths(requireGeometry(inputs.geometry), {
          style: p.style as SurfaceStyle['style'],
          spacing: requireFinite(p.spacing, 'spacing'),
          angleDegrees: requireFinite(p.angleDegrees, 'angle'),
          seed: ctx.seed,
          tag: typeof p.tag === 'string' ? p.tag : undefined,
        }),
      }),
    },
    {
      opType: 'draw.visiblePaths',
      family: 'RENDER',
      label: 'Visible drawing paths',
      description:
        'Clip candidates against the scene camera and mesh depth. Emits visible projected paths and their source-space geometry.',
      inputs: [
        { name: 'scene', kind: 'render' },
        { name: 'candidates', kind: 'geometry', optional: true },
      ],
      outputs: [
        { name: 'paths', kind: 'paths' },
        { name: 'geometry', kind: 'geometry' },
      ],
      metadata: spatialMaterial,
      defaultParams: { width: 640, height: 480, simplifyPx: 0 },
      validateParams(p) {
        dimension(p.width)
        dimension(p.height)
        const tolerance = requireFinite(
          p.simplifyPx,
          'simplification tolerance',
        )
        if (tolerance < 0 || tolerance > 16)
          throw new Error('Invalid vector simplification tolerance')
        if (p.tag !== undefined && typeof p.tag !== 'string')
          throw new Error('Invalid vector tag')
      },
      evaluate: (inputs, p, ctx) => {
        const scene = inputs.scene as RenderScenePayload
        if (scene?.kind !== 'render')
          throw new Error('Expected rendered scene and camera')
        const geometry = requireGeometry(scene.geometry)
        const paths = projectVisiblePaths(
          inputs.candidates === undefined
            ? geometry
            : requireGeometry(inputs.candidates),
          geometry,
          scene.camera,
          {
            width: dimension(p.width),
            height: dimension(p.height),
            producerNodeId: ctx.nodeId,
            simplifyPx: requireFinite(p.simplifyPx, 'simplification tolerance'),
            tag: typeof p.tag === 'string' ? p.tag : undefined,
          },
        )
        const visible = emptyGeometry()
        visible.metadata.classification = 'generated'
        visible.metadata.vectorSubjects = Object.fromEntries(
          paths.paths.map((path) => [path.id, path.subjectId]),
        )
        for (const path of paths.paths)
          visible.curves.push({
            id: path.id,
            groupId: path.groupId,
            color: path.color,
            alpha: path.alpha,
            points: path.worldPoints,
          })
        return { paths, geometry: visible }
      },
    },
  ]
}
