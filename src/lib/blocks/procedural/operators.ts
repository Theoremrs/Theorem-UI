/**
 * Built-in domain-independent operator registry + public authored-operator
 * compiler for `@theorem/procedural`.
 *
 * Intentionally contains ONLY domain-independent primitives (timing, cables
 * signals, box/cylinder/grid/curve/point-field geometry, transform, instancing,
 * merge, camera rigs, depth-occluded line rendering, and scene-to-image
 * compositing). No room-specific or proximity-reveal operators are preinstalled.
 */
import { CablesPatchHost } from '@theorem/cables'
import { refuse } from '@theorem/sdk'
import {
  advectParticles3D,
  compareSemanticProbes,
  computeSobel3x3,
  createFieldOperators,
  createSemanticProbe,
  extractIsolineContour,
  sampleScalarField2D,
  solveAdvectionDiffusion2D,
  traceStreamlineCase,
} from './field-operators'
import {
  cloneGeometry,
  createBoxGeometry,
  createCurveGeometry,
  createCylinderGeometry,
  createFrondGeometry,
  createGridGeometry,
  createHeightfieldGeometry,
  createLatheGeometry,
  createLayeredCanopyGeometry,
  createOrganicClusterGeometry,
  createParticulateFieldGeometry,
  createPointFieldGeometry,
  createSweptSurfaceGeometry,
  createWaterSurfaceGeometry,
  emptyGeometry,
  hexToRgb,
  instanceGeometry,
  mergeGeometry,
  summarizeGeometry,
  transformGeometry,
} from './geometry-ops'
import type {
  AuthoredOperatorSpec,
  CameraPose,
  CompositeOutput,
  OperatorContext,
  OperatorDefinition,
  RenderScenePayload,
  SceneAtmosphere,
  SceneGeometryStream,
  TimingSignal,
  Vec3,
} from './types'

export const MATH_HELPERS: OperatorContext['math'] = {
  clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  lerp: (a, b, t) => a + (b - a) * t,
  smoothstep: (edge0, edge1, x) => {
    if (edge1 === edge0) return x < edge0 ? 0 : 1
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
    return t * t * (3 - 2 * t)
  },
  dist3: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
  len3: (v) => Math.hypot(v[0], v[1], v[2]),
  sub3: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add3: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  dot3: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  scale3: (v, s) => [v[0] * s, v[1] * s, v[2] * s],
}

function asNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function asVec3(v: unknown, fallback: Vec3): Vec3 {
  if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return [v[0] as number, v[1] as number, v[2] as number]
  }
  return fallback
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

interface EnvelopeKeyframe {
  readonly t: number
  readonly v: number
  readonly ease?: 'linear' | 'smooth'
}

function sampleEnvelope(keyframes: ReadonlyArray<EnvelopeKeyframe>, time: number): number {
  if (!keyframes.length) return 0
  const sorted = [...keyframes].sort((a, b) => a.t - b.t)
  if (time <= sorted[0]!.t) return sorted[0]!.v
  const last = sorted[sorted.length - 1]!
  if (time >= last.t) return last.v
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!
    const b = sorted[i + 1]!
    if (time >= a.t && time <= b.t) {
      const span = b.t - a.t
      if (span <= 0) return b.v
      const raw = (time - a.t) / span
      const u = (b.ease ?? 'smooth') === 'smooth' ? raw * raw * (3 - 2 * raw) : raw
      return a.v + (b.v - a.v) * u
    }
  }
  return last.v
}

interface CameraWaypoint {
  readonly t: number
  readonly position: Vec3
  readonly target: Vec3
  readonly fovDeg?: number
  readonly orthoBlend?: number
  readonly orthoHeight?: number
}

function sampleCameraWaypoints(waypoints: ReadonlyArray<CameraWaypoint>, time: number): CameraPose {
  if (!waypoints.length) {
    return {
      kind: 'camera',
      position: [0, 5, 12],
      target: [0, 1.5, 0],
      up: [0, 1, 0],
      fovDeg: 48,
      orthoBlend: 0,
      orthoHeight: 20,
      near: 0.1,
      far: 200,
    }
  }
  const sorted = [...waypoints].sort((a, b) => a.t - b.t)
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!
  const make = (w: CameraWaypoint): CameraPose => ({
    kind: 'camera',
    position: [...w.position] as Vec3,
    target: [...w.target] as Vec3,
    up: [0, 1, 0],
    fovDeg: asNumber(w.fovDeg, 48),
    orthoBlend: MATH_HELPERS.clamp(asNumber(w.orthoBlend, 0), 0, 1),
    orthoHeight: asNumber(w.orthoHeight, 22),
    near: 0.15,
    far: 240,
  })
  if (time <= first.t) return make(first)
  if (time >= last.t) return make(last)
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!
    const b = sorted[i + 1]!
    if (time >= a.t && time <= b.t) {
      const span = Math.max(1e-6, b.t - a.t)
      const raw = (time - a.t) / span
      const u = raw * raw * (3 - 2 * raw)
      return {
        kind: 'camera',
        position: lerpVec3(a.position, b.position, u),
        target: lerpVec3(a.target, b.target, u),
        up: [0, 1, 0],
        fovDeg: MATH_HELPERS.lerp(asNumber(a.fovDeg, 48), asNumber(b.fovDeg, 48), u),
        orthoBlend: MATH_HELPERS.clamp(
          MATH_HELPERS.lerp(asNumber(a.orthoBlend, 0), asNumber(b.orthoBlend, 0), u),
          0,
          1,
        ),
        orthoHeight: MATH_HELPERS.lerp(asNumber(a.orthoHeight, 22), asNumber(b.orthoHeight, 22), u),
        near: 0.15,
        far: 240,
      }
    }
  }
  return make(last)
}

/**
 * Stateful cache of real pinned `CablesPatchHost` instances keyed by
 * `(nodeId, source)` so `cables.signal` nodes execute real cables.gl ops
 * without re-allocating patches on every frame.
 */
export class CablesNodePool {
  private readonly hosts = new Map<string, { source: string; host: CablesPatchHost; opInstanceId: string }>()

  evaluate(nodeId: string, opName: string, source: string, inputValues: Record<string, number>, outputPort: string): number {
    let entry = this.hosts.get(nodeId)
    if (!entry || entry.source !== source) {
      entry?.host.dispose()
      const host = new CablesPatchHost()
      const opId = `op:proc:${nodeId}:${source.length}`
      // Synchronous registration via internal helper using exact pinned CABLES.Op subclass
      const registered = host.registerCustomOpSync({ opName, source, opId })
      const inst = host.addOp(registered.opId, `cables-${nodeId}`)
      entry = { source, host, opInstanceId: inst.id }
      this.hosts.set(nodeId, entry)
    }
    for (const [k, v] of Object.entries(inputValues)) {
      if (Number.isFinite(v)) {
        entry.host.setPort(k, v, entry.opInstanceId)
      }
    }
    const out = entry.host.readPort(outputPort, entry.opInstanceId)
    return typeof out.value === 'number' && Number.isFinite(out.value) ? out.value : 0
  }

  exportAll(): Record<string, ReturnType<CablesPatchHost['exportNative']>> {
    const out: Record<string, ReturnType<CablesPatchHost['exportNative']>> = {}
    for (const [nodeId, entry] of this.hosts) {
      if (!entry.host.isDisposed) {
        out[nodeId] = entry.host.exportNative()
      }
    }
    return out
  }

  dispose(): void {
    for (const entry of this.hosts.values()) {
      entry.host.dispose()
    }
    this.hosts.clear()
  }
}

export function createBuiltinOperators(cablesPool: CablesNodePool): Map<string, OperatorDefinition> {
  const ops: Array<OperatorDefinition> = [
    {
      opType: 'time.clock',
      family: 'TIMING',
      label: 'Timeline Clock',
      description: 'Emits explicit deterministic timeline signal (never reads wall-clock during evaluation).',
      inputs: [],
      outputs: [
        { name: 'timing', kind: 'timing' },
        { name: 'time', kind: 'number' },
        { name: 'normalized', kind: 'number' },
      ],
      defaultParams: { timeScale: 1, offset: 0 },
      evaluate: (_inputs, params, ctx) => {
        const scale = asNumber(params.timeScale, 1)
        const offset = asNumber(params.offset, 0)
        const t = Math.max(0, ctx.time.time * scale + offset)
        const norm = ctx.time.duration > 0 ? MATH_HELPERS.clamp(t / ctx.time.duration, 0, 1) : 0
        const timing: TimingSignal = {
          ...ctx.time,
          time: t,
          normalized: norm,
        }
        return { timing, time: t, normalized: norm }
      },
    },
    {
      opType: 'time.envelope',
      family: 'TIMING',
      label: 'Keyframe Envelope',
      description: 'Samples a smoothstep or linear keyframe curve from an explicit timing signal.',
      inputs: [{ name: 'time', kind: 'number', optional: true }],
      outputs: [{ name: 'value', kind: 'number' }],
      defaultParams: {
        keyframes: [
          { t: 0, v: 0, ease: 'smooth' },
          { t: 1, v: 1, ease: 'smooth' },
        ],
      },
      evaluate: (inputs, params, ctx) => {
        const t = asNumber(inputs.time, ctx.time.time)
        const kfs = Array.isArray(params.keyframes)
          ? (params.keyframes as Array<EnvelopeKeyframe>)
          : []
        return { value: sampleEnvelope(kfs, t) }
      },
    },
    {
      opType: 'cables.signal',
      family: 'SIGNAL',
      label: 'cables.gl Custom Op',
      description: 'Executes a real pinned cables.gl custom operator inside the procedural graph.',
      inputs: [
        { name: 'x', kind: 'number', optional: true },
        { name: 'a', kind: 'number', optional: true },
        { name: 'b', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'out', kind: 'number' }],
      defaultParams: {
        opName: 'Ops.Theorem.Procedural.SignalModulator',
        outputPort: 'out',
        a: 1,
        b: 0,
        source: `const x = op.inFloat("x", 0);
const a = op.inFloat("a", 1);
const b = op.inFloat("b", 0);
const out = op.outNumber("out");
function update() {
  out.set(Number(x.get()) * Number(a.get()) + Number(b.get()));
}
x.onChange = update;
a.onChange = update;
b.onChange = update;
update();`,
      },
      evaluate: (inputs, params, ctx) => {
        const opName = typeof params.opName === 'string' ? params.opName : 'Ops.Theorem.Procedural.Signal'
        const outputPort = typeof params.outputPort === 'string' ? params.outputPort : 'out'
        const source = typeof params.source === 'string' ? params.source : ''
        const val = cablesPool.evaluate(
          ctx.nodeId,
          opName,
          source,
          {
            x: asNumber(inputs.x, ctx.time.time),
            a: asNumber(inputs.a, asNumber(params.a, 1)),
            b: asNumber(inputs.b, asNumber(params.b, 0)),
          },
          outputPort,
        )
        return { out: val }
      },
    },
    {
      opType: 'geom.box',
      family: 'GEOMETRY',
      label: 'Box Geometry',
      description: 'Generates a parametric 3D box or shell with solid occlusion faces and structural edges.',
      inputs: [
        { name: 'width', kind: 'number', optional: true },
        { name: 'height', kind: 'number', optional: true },
        { name: 'depth', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        width: 4,
        height: 3,
        depth: 4,
        center: [0, 1.5, 0],
        color: '#f59e0b',
        fillColor: '#09090c',
        alpha: 1,
        openFront: false,
        openTop: false,
        openBottom: false,
        solid: true,
        baysZ: 0,
        baysX: 0,
        highlight: false,
        groupId: 'box',
      },
      evaluate: (inputs, params, ctx) => ({
        geometry: createBoxGeometry({
          id: ctx.nodeId,
          groupId: typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
          width: asNumber(inputs.width, asNumber(params.width, 4)),
          height: asNumber(inputs.height, asNumber(params.height, 3)),
          depth: asNumber(inputs.depth, asNumber(params.depth, 4)),
          center: asVec3(params.center, [0, 1.5, 0]),
          color: params.color as string | Vec3 | undefined,
          fillColor: params.fillColor as string | Vec3 | undefined,
          alpha: asNumber(params.alpha, 1),
          openFront: Boolean(params.openFront),
          openTop: Boolean(params.openTop),
          openBottom: Boolean(params.openBottom),
          solid: params.solid !== false,
          baysZ: asNumber(params.baysZ, 0),
          baysX: asNumber(params.baysX, 0),
          highlight: Boolean(params.highlight),
        }),
      }),
    },
    {
      opType: 'geom.cylinder',
      family: 'GEOMETRY',
      label: 'Cylinder / Ring Geometry',
      description: 'Generates a parametric circular cylinder, column, ring canopy, or portal.',
      inputs: [
        { name: 'radiusTop', kind: 'number', optional: true },
        { name: 'radiusBottom', kind: 'number', optional: true },
        { name: 'height', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        radiusTop: 1.2,
        radiusBottom: 1.2,
        height: 1.0,
        radialSegments: 32,
        rings: 1,
        verticalRibs: 8,
        center: [0, 0.5, 0],
        axis: 'y',
        color: '#fbbf24',
        fillColor: '#0a0a0e',
        alpha: 1,
        openEnded: false,
        solid: true,
        highlight: false,
        groupId: 'cylinder',
      },
      evaluate: (inputs, params, ctx) => {
        const rTop = asNumber(inputs.radiusTop, asNumber(params.radiusTop, 1.2))
        const rBot = asNumber(inputs.radiusBottom, asNumber(params.radiusBottom, rTop))
        return {
          geometry: createCylinderGeometry({
            id: ctx.nodeId,
            groupId: typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
            radiusTop: rTop,
            radiusBottom: rBot,
            height: asNumber(inputs.height, asNumber(params.height, 1)),
            radialSegments: asNumber(params.radialSegments, 32),
            rings: asNumber(params.rings, 1),
            verticalRibs: asNumber(params.verticalRibs, 8),
            center: asVec3(params.center, [0, 0.5, 0]),
            axis: params.axis === 'x' || params.axis === 'z' ? params.axis : 'y',
            color: params.color as string | Vec3 | undefined,
            fillColor: params.fillColor as string | Vec3 | undefined,
            alpha: asNumber(params.alpha, 1),
            openEnded: Boolean(params.openEnded),
            solid: params.solid !== false,
            highlight: Boolean(params.highlight),
          }),
        }
      },
    },
    {
      opType: 'geom.grid',
      family: 'GEOMETRY',
      label: 'Reference Grid',
      description: 'Generates an architectural / coordinate reference grid on the XZ plane.',
      inputs: [],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        width: 24,
        depth: 36,
        divisionsX: 12,
        divisionsZ: 18,
        y: 0,
        centerX: 0,
        centerZ: 0,
        color: '#92400e',
        alpha: 0.35,
        groupId: 'grid',
      },
      evaluate: (_inputs, params, ctx) => ({
        geometry: createGridGeometry({
          id: ctx.nodeId,
          groupId: typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
          width: asNumber(params.width, 24),
          depth: asNumber(params.depth, 36),
          divisionsX: asNumber(params.divisionsX, 12),
          divisionsZ: asNumber(params.divisionsZ, 18),
          y: asNumber(params.y, 0),
          centerX: asNumber(params.centerX, 0),
          centerZ: asNumber(params.centerZ, 0),
          color: params.color as string | Vec3 | undefined,
          alpha: asNumber(params.alpha, 0.35),
        }),
      }),
    },
    {
      opType: 'geom.transform',
      family: 'GEOMETRY',
      label: 'Transform / Extrude',
      description: 'Applies translation, rotation, scale, linear Y-elevation/flatten, and opacity scaling.',
      inputs: [
        { name: 'geometry', kind: 'geometry' },
        { name: 'flattenY', kind: 'number', optional: true },
        { name: 'alphaMultiplier', kind: 'number', optional: true },
        { name: 'rotateYDeg', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        translate: [0, 0, 0],
        rotateDeg: [0, 0, 0],
        scale: [1, 1, 1],
        flattenY: 1,
        alphaMultiplier: 1,
      },
      evaluate: (inputs, params) => {
        const geom = inputs.geometry as SceneGeometryStream | undefined
        if (!geom || geom.kind !== 'geometry') return { geometry: emptyGeometry() }
        const baseRot = asVec3(params.rotateDeg, [0, 0, 0])
        const rotY = inputs.rotateYDeg !== undefined ? asNumber(inputs.rotateYDeg, baseRot[1]) : baseRot[1]
        return {
          geometry: transformGeometry(geom, {
            translate: asVec3(params.translate, [0, 0, 0]),
            rotateDeg: [baseRot[0], rotY, baseRot[2]],
            scale: asVec3(params.scale, [1, 1, 1]),
            flattenY: asNumber(inputs.flattenY, asNumber(params.flattenY, 1)),
            alphaMultiplier: asNumber(inputs.alphaMultiplier, asNumber(params.alphaMultiplier, 1)),
          }),
        }
      },
    },
    {
      opType: 'geom.instance',
      family: 'GEOMETRY',
      label: 'Geometry Instancer',
      description: 'Replicates input geometry across an explicit parametric array of placements.',
      inputs: [
        { name: 'geometry', kind: 'geometry' },
        { name: 'count', kind: 'number', optional: true },
        { name: 'spacingZ', kind: 'number', optional: true },
        { name: 'offsetX', kind: 'number', optional: true },
        { name: 'scaleFactor', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        mode: 'bilateral-rows',
        countPerSide: 3,
        spacingZ: 6.0,
        startZ: 7.0,
        offsetX: 4.5,
        scaleFactor: 1,
        placements: [],
        groupId: 'instances',
      },
      evaluate: (inputs, params, ctx) => {
        const geom = inputs.geometry as SceneGeometryStream | undefined
        if (!geom || geom.kind !== 'geometry') return { geometry: emptyGeometry() }
        const scaleF = Math.max(0.2, asNumber(inputs.scaleFactor, asNumber(params.scaleFactor, 1)))
        const mode = typeof params.mode === 'string' ? params.mode : 'bilateral-rows'
        const placements: Array<{ translate: Vec3; scale: Vec3; idSuffix: string }> = []

        if (mode === 'explicit' && Array.isArray(params.placements)) {
          const list = params.placements as Array<{ position?: Vec3; scale?: Vec3 }>
          list.forEach((item, idx) => {
            const s = asVec3(item.scale, [1, 1, 1])
            placements.push({
              translate: asVec3(item.position, [0, 0, 0]),
              scale: [s[0] * scaleF, s[1] * scaleF, s[2] * scaleF],
              idSuffix: `p-${idx}`,
            })
          })
        } else {
          const countPerSide = Math.max(
            0,
            Math.min(12, Math.round(asNumber(inputs.count, asNumber(params.countPerSide, 3)))),
          )
          const spacingZ = asNumber(inputs.spacingZ, asNumber(params.spacingZ, 6.0))
          const startZ = asNumber(params.startZ, 7.0)
          const offsetX = asNumber(inputs.offsetX, asNumber(params.offsetX, 4.5))
          for (let i = 0; i < countPerSide; i++) {
            const z = startZ - i * spacingZ
            placements.push(
              { translate: [-offsetX, 0, z], scale: [scaleF, 1, scaleF], idSuffix: `L-${i}` },
              { translate: [offsetX, 0, z], scale: [scaleF, 1, scaleF], idSuffix: `R-${i}` },
            )
          }
        }

        return {
          geometry: instanceGeometry(
            geom,
            placements,
            typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
          ),
        }
      },
    },
    {
      opType: 'geom.merge',
      family: 'GEOMETRY',
      label: 'Merge Geometry',
      description: 'Combines up to six upstream geometry streams into one unified 3D scene stream.',
      inputs: [
        { name: 'g0', kind: 'geometry', optional: true },
        { name: 'g1', kind: 'geometry', optional: true },
        { name: 'g2', kind: 'geometry', optional: true },
        { name: 'g3', kind: 'geometry', optional: true },
        { name: 'g4', kind: 'geometry', optional: true },
        { name: 'g5', kind: 'geometry', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {},
      evaluate: (inputs) => ({
        geometry: mergeGeometry([
          inputs.g0 as SceneGeometryStream | undefined,
          inputs.g1 as SceneGeometryStream | undefined,
          inputs.g2 as SceneGeometryStream | undefined,
          inputs.g3 as SceneGeometryStream | undefined,
          inputs.g4 as SceneGeometryStream | undefined,
          inputs.g5 as SceneGeometryStream | undefined,
        ]),
      }),
    },
    {
      opType: 'geom.curve',
      family: 'GEOMETRY',
      label: '3D Curve / Polyline',
      description: 'Generates a 3D polyline from explicit points or parametric helix/Lissajous parameters.',
      inputs: [
        { name: 'phase', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        mode: 'explicit',
        points: [],
        samples: 180,
        radius: 4.5,
        turns: 3.5,
        height: 8.0,
        color: '#38bdf8',
        alpha: 0.95,
        closed: false,
        groupId: 'curve',
      },
      evaluate: (inputs, params, ctx) => {
        const mode = typeof params.mode === 'string' ? params.mode : 'explicit'
        let pts: Array<Vec3> = []
        if (mode === 'helix') {
          const samples = Math.max(16, Math.min(600, Math.floor(asNumber(params.samples, 180))))
          const radius = asNumber(params.radius, 4.5)
          const turns = asNumber(params.turns, 3.5)
          const height = asNumber(params.height, 8.0)
          const phase = asNumber(inputs.phase, asNumber(params.phase, 0))
          for (let i = 0; i < samples; i++) {
            const u = i / (samples - 1)
            const ang = u * turns * Math.PI * 2 + phase
            const r = radius * (0.65 + 0.35 * Math.sin(u * Math.PI * 2))
            pts.push([Math.cos(ang) * r, (u - 0.5) * height + 3.5, Math.sin(ang) * r])
          }
        } else if (Array.isArray(params.points)) {
          pts = (params.points as Array<Vec3>).map((pt) => asVec3(pt, [0, 0, 0]))
        }
        return {
          geometry: createCurveGeometry({
            id: ctx.nodeId,
            groupId: typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
            points: pts,
            color: params.color as string | Vec3 | undefined,
            alpha: asNumber(params.alpha, 0.95),
            closed: Boolean(params.closed),
          }),
        }
      },
    },
    {
      opType: 'geom.pointField',
      family: 'GEOMETRY',
      label: '3D Point Field',
      description: 'Generates a parametric 3D point cloud / orbital field for arbitrary data & geometry domains.',
      inputs: [
        { name: 'phase', kind: 'number', optional: true },
        { name: 'spread', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'geometry', kind: 'geometry' }],
      defaultParams: {
        count: 900,
        radius: 6.0,
        height: 8.5,
        turns: 4.0,
        spread: 0.75,
        colorA: '#38bdf8',
        colorB: '#f59e0b',
        size: 4.5,
        alpha: 0.9,
        groupId: 'point-field',
      },
      evaluate: (inputs, params, ctx) => {
        const count = Math.max(16, Math.min(8000, Math.floor(asNumber(params.count, 900))))
        const radius = asNumber(params.radius, 6.0)
        const height = asNumber(params.height, 8.5)
        const turns = asNumber(params.turns, 4.0)
        const spread = asNumber(inputs.spread, asNumber(params.spread, 0.75))
        const phase = asNumber(inputs.phase, asNumber(params.phase, 0))
        const cA = hexToRgb(params.colorA as string | Vec3 | undefined, [0.22, 0.74, 0.97])
        const cB = hexToRgb(params.colorB as string | Vec3 | undefined, [0.96, 0.62, 0.04])
        const baseSize = asNumber(params.size, 4.5)
        const baseAlpha = asNumber(params.alpha, 0.9)

        const points: Array<Vec3> = []
        const colors: Array<Vec3> = []
        const sizes: Array<number> = []
        const alphas: Array<number> = []

        for (let i = 0; i < count; i++) {
          const u = i / count
          // Deterministic golden-ratio / sinusoidal dispersion seeded by ctx.seed
          const h1 = Math.sin((i + 1 + ctx.seed * 0.013) * 12.9898) * 43758.5453
          const r1 = (h1 - Math.floor(h1)) * 2 - 1
          const h2 = Math.sin((i + 1 + ctx.seed * 0.031) * 78.233) * 29713.1731
          const r2 = (h2 - Math.floor(h2)) * 2 - 1
          const ang = u * turns * Math.PI * 2 + phase + r1 * 0.25
          const rad = radius * (0.55 + 0.45 * Math.sin(u * Math.PI)) + r1 * spread
          const x = Math.cos(ang) * rad
          const y = (u - 0.5) * height + 3.5 + r2 * spread * 0.65
          const z = Math.sin(ang) * rad
          points.push([x, y, z])
          colors.push([
            MATH_HELPERS.lerp(cA[0], cB[0], u),
            MATH_HELPERS.lerp(cA[1], cB[1], u),
            MATH_HELPERS.lerp(cA[2], cB[2], u),
          ])
          sizes.push(baseSize * (0.7 + 0.6 * Math.abs(r2)))
          alphas.push(baseAlpha)
        }

        return {
          geometry: createPointFieldGeometry({
            id: ctx.nodeId,
            groupId: typeof params.groupId === 'string' ? params.groupId : ctx.nodeId,
            points,
            colors,
            sizes,
            alphas,
          }),
        }
      },
    },
    {
      opType: 'camera.rig',
      family: 'CAMERA',
      label: 'Waypoint Camera Rig',
      description: 'Interpolates camera position, look target, FOV, and ortho-to-perspective blend across editable waypoints.',
      inputs: [
        { name: 'time', kind: 'number', optional: true },
        { name: 'offsetX', kind: 'number', optional: true },
        { name: 'offsetY', kind: 'number', optional: true },
        { name: 'offsetZ', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'camera', kind: 'camera' }],
      defaultParams: {
        waypoints: [
          { t: 0, position: [0, 26, 0.01], target: [0, 0, 0], fovDeg: 46, orthoBlend: 1, orthoHeight: 28 },
          { t: 10, position: [0, 2.2, 12], target: [0, 2.0, -10], fovDeg: 48, orthoBlend: 0, orthoHeight: 16 },
        ],
        offset: [0, 0, 0],
      },
      evaluate: (inputs, params, ctx) => {
        const t = asNumber(inputs.time, ctx.time.time)
        const wps = Array.isArray(params.waypoints) ? (params.waypoints as Array<CameraWaypoint>) : []
        const base = sampleCameraWaypoints(wps, t)
        const pOff = asVec3(params.offset, [0, 0, 0])
        const ox = asNumber(inputs.offsetX, pOff[0])
        const oy = asNumber(inputs.offsetY, pOff[1])
        const oz = asNumber(inputs.offsetZ, pOff[2])
        return {
          camera: {
            ...base,
            position: [base.position[0] + ox, base.position[1] + oy, base.position[2] + oz] as Vec3,
          },
        }
      },
    },
    {
      opType: 'camera.orbit',
      family: 'CAMERA',
      label: 'Orbital Camera Rig',
      description: 'Orbits around a 3D target point with explicit angular speed, radius, elevation, and FOV.',
      inputs: [{ name: 'time', kind: 'number', optional: true }],
      outputs: [{ name: 'camera', kind: 'camera' }],
      defaultParams: {
        target: [0, 3.5, 0],
        radius: 13.5,
        elevation: 4.5,
        angularSpeedDeg: 28,
        startAngleDeg: 20,
        fovDeg: 46,
      },
      evaluate: (inputs, params, ctx) => {
        const t = asNumber(inputs.time, ctx.time.time)
        const target =
          Array.isArray(params.target) && params.target.length === 3
            ? asVec3(params.target, [0, 3.5, 0])
            : params.targetX !== undefined ||
                params.targetY !== undefined ||
                params.targetZ !== undefined
              ? ([
                  asNumber(params.targetX, 0),
                  asNumber(params.targetY, 3.5),
                  asNumber(params.targetZ, 0),
                ] as Vec3)
              : ([0, 3.5, 0] as Vec3)
        const radius = Math.max(1, asNumber(params.radius, 13.5))
        const elevation = asNumber(params.elevation, 4.5)
        const startDeg =
          params.startAngleDeg !== undefined
            ? asNumber(params.startAngleDeg, 20)
            : params.azimuth !== undefined
              ? (asNumber(params.azimuth, 0.35) * 180) / Math.PI
              : 20
        const angularSpeed =
          params.angularSpeedDeg !== undefined
            ? asNumber(params.angularSpeedDeg, 28)
            : params.speed !== undefined
              ? (asNumber(params.speed, 0) * 180) / Math.PI
              : 28
        const angDeg = startDeg + t * angularSpeed
        const rad = (angDeg * Math.PI) / 180
        return {
          camera: {
            kind: 'camera',
            position: [
              target[0] + Math.cos(rad) * radius,
              target[1] + elevation,
              target[2] + Math.sin(rad) * radius,
            ] as Vec3,
            target,
            up: [0, 1, 0],
            fovDeg: asNumber(params.fovDeg, 46),
            orthoBlend: 0,
            orthoHeight: 16,
            near: 0.15,
            far: 240,
          },
        }
      },
    },
    {
      opType: 'render.lineScene',
      family: 'RENDER',
      label: 'Depth-Occluded Line Renderer',
      description: 'Renders 3D geometry with real WebGL2 depth pre-pass occlusion, luminous edges, curves, and point fields.',
      inputs: [
        { name: 'geometry', kind: 'geometry' },
        { name: 'camera', kind: 'camera' },
        { name: 'lineBrightness', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'render', kind: 'render' }],
      defaultParams: {
        backgroundColor: '#050507',
        occludedLineAlpha: 0.06,
        showHiddenLines: true,
        lineBrightness: 1.0,
        pointScale: 1.0,
        focalWorldPoint: [0, 2.3, -15.5],
      },
      evaluate: (inputs, params, ctx) => {
        const geometry =
          inputs.geometry && (inputs.geometry as SceneGeometryStream).kind === 'geometry'
            ? (inputs.geometry as SceneGeometryStream)
            : emptyGeometry()
        const camera =
          inputs.camera && (inputs.camera as CameraPose).kind === 'camera'
            ? (inputs.camera as CameraPose)
            : sampleCameraWaypoints([], 0)
        const rawAtmo =
          params.atmosphere && typeof params.atmosphere === 'object'
            ? (params.atmosphere as Record<string, unknown>)
            : undefined
        const atmosphere: SceneAtmosphere | undefined = rawAtmo
          ? {
              ...(typeof rawAtmo.sunElevationDeg === 'number' && { sunElevationDeg: rawAtmo.sunElevationDeg }),
              ...(typeof rawAtmo.sunAzimuthDeg === 'number' && { sunAzimuthDeg: rawAtmo.sunAzimuthDeg }),
              ...(rawAtmo.sunColor !== undefined && {
                sunColor: hexToRgb(rawAtmo.sunColor as string | Vec3, [1, 0.96, 0.88]),
              }),
              ...(rawAtmo.skyZenithColor !== undefined && {
                skyZenithColor: hexToRgb(rawAtmo.skyZenithColor as string | Vec3, [0.32, 0.52, 0.78]),
              }),
              ...(rawAtmo.skyHorizonColor !== undefined && {
                skyHorizonColor: hexToRgb(rawAtmo.skyHorizonColor as string | Vec3, [0.76, 0.84, 0.9]),
              }),
              ...(rawAtmo.groundBounceColor !== undefined && {
                groundBounceColor: hexToRgb(rawAtmo.groundBounceColor as string | Vec3, [0.34, 0.36, 0.3]),
              }),
              ...(rawAtmo.fogColor !== undefined && {
                fogColor: hexToRgb(rawAtmo.fogColor as string | Vec3, [0.74, 0.82, 0.88]),
              }),
              ...(typeof rawAtmo.fogDensity === 'number' && { fogDensity: rawAtmo.fogDensity }),
              ...(typeof rawAtmo.edgeAlphaScale === 'number' && { edgeAlphaScale: rawAtmo.edgeAlphaScale }),
              ...(typeof rawAtmo.groundShadowY === 'number' && { groundShadowY: rawAtmo.groundShadowY }),
              ...(typeof rawAtmo.shadowStrength === 'number' && { shadowStrength: rawAtmo.shadowStrength }),
              ...(typeof rawAtmo.waterSurfaceY === 'number' && { waterSurfaceY: rawAtmo.waterSurfaceY }),
              ...(typeof rawAtmo.depthAttenuation === 'number' && { depthAttenuation: rawAtmo.depthAttenuation }),
              ...(rawAtmo.depthTintColor !== undefined && {
                depthTintColor: hexToRgb(rawAtmo.depthTintColor as string | Vec3, [0.04, 0.16, 0.24]),
              }),
              ...(typeof rawAtmo.causticIntensity === 'number' && { causticIntensity: rawAtmo.causticIntensity }),
              ...(typeof rawAtmo.causticScale === 'number' && { causticScale: rawAtmo.causticScale }),
              ...(typeof rawAtmo.causticPhase === 'number'
                ? { causticPhase: rawAtmo.causticPhase }
                : typeof rawAtmo.causticIntensity === 'number' && rawAtmo.causticIntensity > 0
                  ? { causticPhase: ctx.time.time }
                  : {}),
            }
          : undefined
        const payload: RenderScenePayload = {
          kind: 'render',
          geometry,
          camera,
          backgroundColor: hexToRgb(params.backgroundColor as string | Vec3 | undefined, [0.02, 0.02, 0.028]),
          occludedLineAlpha: MATH_HELPERS.clamp(asNumber(params.occludedLineAlpha, 0.06), 0, 0.4),
          showHiddenLines: params.showHiddenLines !== false,
          lineBrightness: Math.max(0.1, asNumber(inputs.lineBrightness, asNumber(params.lineBrightness, 1.0))),
          pointScale: Math.max(0.2, asNumber(params.pointScale, 1.0)),
          focalWorldPoint: asVec3(params.focalWorldPoint, [0, 2.3, -15.5]),
          ...(atmosphere && { atmosphere }),
        }
        return { render: payload }
      },
    },
    {
      opType: 'comp.imageBlend',
      family: 'COMP',
      label: 'Scene-to-Image Compositor',
      description: 'Composites the live 3D rendered scene with a referenced durable image asset.',
      inputs: [
        { name: 'scene', kind: 'render', optional: true },
        { name: 'opacity', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'output', kind: 'composite' }],
      defaultParams: {
        assetId: null,
        opacity: 0,
        mode: 'radial-iris',
        feather: 0.18,
      },
      evaluate: (inputs, params) => {
        const scene =
          inputs.scene && (inputs.scene as RenderScenePayload).kind === 'render'
            ? (inputs.scene as RenderScenePayload)
            : null
        const mode =
          params.mode === 'crossfade' || params.mode === 'horizontal-wipe'
            ? params.mode
            : 'radial-iris'
        const output: CompositeOutput = {
          kind: 'composite',
          scene,
          assetId: typeof params.assetId === 'string' && params.assetId.length > 0 ? params.assetId : null,
          opacity: MATH_HELPERS.clamp(asNumber(inputs.opacity, asNumber(params.opacity, 0)), 0, 1),
          mode,
          feather: MATH_HELPERS.clamp(asNumber(params.feather, 0.18), 0.01, 0.5),
        }
        return { output }
      },
    },
  ]

  const map = new Map<string, OperatorDefinition>()
  for (const op of ops) map.set(op.opType, op)
  for (const fieldOp of createFieldOperators()) map.set(fieldOp.opType, fieldOp)
  return map
}

/**
 * Compiles a user- or agent-authored procedural operator from JavaScript source
 * through the public extension contract.
 *
 * Supports:
 * - Standard operator bodies receiving `(inputs, params, ctx)` and returning
 *   an object mapping declared output port names to values.
 * - `export function evaluate(inputs, params, ctx) { ... }` modules.
 * - Value-stream operator bodies using `(samples, gain, bias)` directly across
 *   arbitrary domains (`PAP-T05`), automatically wrapping array outputs as
 *   `{ values, samples }`.
 */
export function compileAuthoredOperator(spec: AuthoredOperatorSpec): OperatorDefinition {
  if (!spec.opType.trim() || !spec.source.trim()) {
    throw refuse('invalid-authored-operator', 'Authored operator requires non-empty opType and source.')
  }

  let fn: (
    inputs: Record<string, unknown>,
    params: Record<string, unknown>,
    ctx: OperatorContext,
    samples: unknown,
    gain: unknown,
    bias: unknown,
  ) => unknown

  try {
    const cleaned = spec.source.trim()
    if (/^(export\s+)?function\s+evaluate\b/.test(cleaned)) {
      const stripped = cleaned.replace(/^export\s+/, '')
      const factory = new Function(`"use strict";\n${stripped}\nreturn evaluate;`) as () => (
        inputs: Record<string, unknown>,
        params: Record<string, unknown>,
        ctx: OperatorContext,
      ) => unknown
      const inner = factory()
      fn = (inputs, params, ctx) => inner(inputs, params, ctx)
    } else {
      fn = new Function(
        'inputs',
        'params',
        'ctx',
        'samples',
        'gain',
        'bias',
        `"use strict";\n${cleaned}`,
      ) as typeof fn
    }
  } catch (err) {
    throw refuse(
      'operator-compile-failed',
      `Failed to compile authored operator "${spec.opType}": ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  return {
    opType: spec.opType,
    family: spec.family,
    label: spec.label,
    description: spec.description,
    inputs: [...spec.inputs],
    outputs: [...spec.outputs],
    defaultParams: structuredClone(spec.defaultParams),
    authored: true,
    source: spec.source,
    evaluate: (inputs, params, ctx) => {
      const samples = inputs.samples ?? inputs.values ?? params.samples ?? params.values ?? []
      const gain = inputs.gain ?? params.gain ?? 1
      const bias = inputs.bias ?? params.bias ?? 0
      const out = fn(inputs, params, ctx, samples, gain, bias)
      if (Array.isArray(out)) {
        return { values: out, samples: out }
      }
      if (!out || typeof out !== 'object') {
        throw new Error(`Authored operator "${spec.opType}" must return an object of output ports or value array.`)
      }
      return out as Record<string, unknown>
    },
  }
}

export function createOperatorContext(given: {
  time: TimingSignal
  seed: number
  nodeId: string
}): OperatorContext {
  return {
    time: given.time,
    seed: given.seed,
    nodeId: given.nodeId,
    math: MATH_HELPERS,
    geometry: {
      empty: emptyGeometry,
      clone: cloneGeometry,
      merge: mergeGeometry,
      summary: summarizeGeometry,
      box: createBoxGeometry,
      cylinder: createCylinderGeometry,
      grid: createGridGeometry,
      curve: createCurveGeometry,
      pointField: createPointFieldGeometry,
      transform: transformGeometry,
      hexToRgb,
      heightfield: createHeightfieldGeometry,
      waterSurface: createWaterSurfaceGeometry,
      lathe: createLatheGeometry,
      frond: createFrondGeometry,
      sweptSurface: createSweptSurfaceGeometry,
      organicCluster: createOrganicClusterGeometry,
      layeredCanopy: createLayeredCanopyGeometry,
      particulateField: createParticulateFieldGeometry,
    },
    field: {
      sobel: computeSobel3x3,
      contour: extractIsolineContour,
      streamline: traceStreamlineCase,
      advectParticles: advectParticles3D,
      diffuseGrid: solveAdvectionDiffusion2D,
      sampleField: sampleScalarField2D,
    },
    semantic: {
      probe: createSemanticProbe,
      compare: compareSemanticProbes,
    },
  }
}
