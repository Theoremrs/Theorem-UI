// SOURCING: none — authored App source for the EPG D6 proof, built only from public @theorem/procedural primitives
/**
 * Atlas of motion (EPG D6 A). An ordinary App source the scripted model writes
 * through native `write_app`: seeded synthetic trajectories (explicitly
 * simulated, never claimed measured) are aggregated into a numeric grid,
 * normalized, cut into an isoline, raised into a relief and hatched. Every
 * stage is a public operator or an authored one declared here; nothing in the
 * product core knows this construction.
 */
import { useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ProceduralStageView,
  ProceduralWorld,
  materialSha256,
} from '@theorem/procedural'
import type { AuthoredOperatorSpec, OperatorFamily, ProceduralNodeSpec } from '@theorem/procedural'

const TRAJECTORIES = `function evaluate(inputs, params, ctx) {
  let s = (ctx.seed ^ 0x9e3779b9) >>> 0
  const next = () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296
  const n = params.walkers * params.steps
  const x = new Float64Array(n), y = new Float64Array(n), value = new Float64Array(n)
  const wells = [[0.3, 0.35], [0.7, 0.62], [0.45, 0.8]]
  for (let w = 0; w < params.walkers; w++) {
    let px = next(), py = next(), heading = next() * 6.283185307179586
    const well = wells[w % wells.length]
    for (let t = 0; t < params.steps; t++) {
      const pull = Math.atan2(well[1] - py, well[0] - px)
      heading += (next() - 0.5) * params.turn + Math.sin(pull - heading) * params.drift
      px = Math.min(1, Math.max(0, px + Math.cos(heading) * params.stride))
      py = Math.min(1, Math.max(0, py + Math.sin(heading) * params.stride))
      const i = w * params.steps + t
      x[i] = px; y[i] = py; value[i] = params.stride
    }
  }
  return { table: { kind: 'table', sourceId: 'simulated:' + ctx.nodeId, revision: String(ctx.seed),
    frame: 'plane', axisUnits: 'unit', valueUnits: 'unit/step', origin: 'simulated', chunks: [{ x, y, value }] } }
}`

const RELIEF = `function evaluate(inputs, params, ctx) {
  const f = inputs.field
  if (!f || f.kind !== 'field') throw new Error('relief needs a field')
  const W = f.width, H = f.height, S = params.extent, R = params.height
  const at = (i, j) => { const v = f.values[j * W + i]; return Number.isFinite(v) ? v : 0 }
  const X = (i) => (i / (W - 1) - 0.5) * S
  const Z = (j) => (j / (H - 1) - 0.5) * S
  const paper = params.paper, ink = params.ink, line = params.line
  const triangles = [], edges = []
  for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
    const a = [X(i), at(i, j) * R, Z(j)], b = [X(i + 1), at(i + 1, j) * R, Z(j)]
    const c = [X(i + 1), at(i + 1, j + 1) * R, Z(j + 1)], d = [X(i), at(i, j + 1) * R, Z(j + 1)]
    triangles.push({ a, b, c, fillColor: paper, alpha: 0.92 }, { a, b: c, c: d, fillColor: paper, alpha: 0.92 })
    if (i % params.lattice === 0) edges.push({ a, b: d, color: ink, alpha: 0.28 })
    if (j % params.lattice === 0) edges.push({ a, b, color: ink, alpha: 0.28 })
  }
  // An isoline lies where the field equals its level: sample the relief under it.
  const lift = (p) => {
    const i = Math.min(W - 2, Math.max(0, Math.floor(p[0]))), j = Math.min(H - 2, Math.max(0, Math.floor(p[1])))
    const u = p[0] - i, v = p[1] - j
    const h = (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    return [(p[0] / (W - 1) - 0.5) * S, h * R + 0.04, (p[1] / (H - 1) - 0.5) * S]
  }
  const contour = Array.isArray(inputs.contour) ? inputs.contour : []
  const curves = contour.length > 1
    ? [{ id: ctx.nodeId + ':isoline', groupId: 'isoline', tags: ['isoline'], points: contour.map(lift), color: line, alpha: 0.95 }]
    : []
  const points = [], colors = [], sizes = [], alphas = []
  for (let j = 0; j < H; j += params.glyphStride) for (let i = 0; i < W; i += params.glyphStride) {
    const v = at(i, j)
    if (!(v > params.glyphFloor)) continue
    points.push([X(i), v * R + 0.08, Z(j)]); colors.push(line); sizes.push(1.2 + 4 * v); alphas.push(0.35 + 0.65 * v)
  }
  return { geometry: { kind: 'geometry',
    meshes: [{ id: ctx.nodeId + ':relief', groupId: 'relief', tags: ['relief'], triangles, edges }],
    curves,
    points: points.length ? [{ id: ctx.nodeId + ':glyphs', groupId: 'glyphs', tags: ['glyphs'], points, colors, sizes, alphas }] : [],
    metadata: { producer: ctx.nodeId, origin: 'derived', cells: W * H } } }
}`

const authored = (
  spec: Omit<AuthoredOperatorSpec, 'sourceSha256' | 'contractVersion'>,
): AuthoredOperatorSpec => ({
  ...spec,
  contractVersion: 1,
  sourceSha256: materialSha256(spec.source),
})

export const TRAJECTORIES_OP = authored({
  id: 'atlas.trajectories',
  opType: 'atlas.trajectories',
  family: 'DATA',
  label: 'Seeded trajectories (simulated)',
  description: 'Deterministic simulated walkers drawn toward three wells. Not measured data.',
  inputs: [],
  outputs: [{ name: 'table', kind: 'table' }],
  defaultParams: { walkers: 60, steps: 240, stride: 0.008, turn: 0.7, drift: 0.12 },
  source: TRAJECTORIES,
})

export const RELIEF_OP = authored({
  id: 'atlas.relief',
  opType: 'atlas.relief',
  family: 'GEOMETRY',
  label: 'Field relief',
  description: 'Raises a unit field into a lattice relief with its isoline and density glyphs.',
  inputs: [
    { name: 'field', kind: 'field' },
    { name: 'contour', kind: 'table', optional: true },
  ],
  outputs: [{ name: 'geometry', kind: 'geometry' }],
  defaultParams: {
    extent: 14,
    height: 3.2,
    lattice: 4,
    glyphStride: 2,
    glyphFloor: 0.12,
    paper: [0.11, 0.1, 0.09],
    ink: [0.78, 0.74, 0.66],
    line: [0.95, 0.62, 0.32],
  },
  source: RELIEF,
})

const node = (
  id: string,
  opType: string,
  family: OperatorFamily,
  params: Record<string, unknown> = {},
): ProceduralNodeSpec => ({ id, opType, family, label: id, params })
const wire = (fromNode: string, fromPort: string, toNode: string, toPort: string) => ({
  id: `${fromNode}.${fromPort}->${toNode}.${toPort}`,
  fromNode,
  fromPort,
  toNode,
  toPort,
})

export function buildAtlasWorld(): ProceduralWorld {
  return new ProceduralWorld({
    id: 'atlas-of-motion',
    title: 'Atlas of motion',
    outputNodeId: 'render',
    timeline: { fps: 30, duration: 12, seed: 7 },
    authoredOperators: [TRAJECTORIES_OP, RELIEF_OP],
    nodes: [
      node('walks', 'atlas.trajectories', 'DATA'),
      node('bins', 'data.pointAggregate', 'FIELD', {
        width: 32,
        height: 32,
        bounds: [0, 0, 1, 1],
        reduction: 'count',
        frame: 'plane',
        axisUnits: 'unit',
      }),
      node('norm', 'field.normalize', 'FIELD', { domain: [0, 48], transfer: 'log1p' }),
      node('lines', 'field.contour', 'FIELD', { threshold: 0.55 }),
      node('relief', 'atlas.relief', 'GEOMETRY'),
      node('hatch', 'draw.surfacePaths', 'GEOMETRY', {
        style: 'hatch',
        spacing: 0.6,
        angleDegrees: 35,
        tag: 'relief',
      }),
      node('scene', 'geom.merge', 'GEOMETRY'),
      node('camera', 'camera.orbit', 'CAMERA', {
        target: [0, 0.8, 0],
        radius: 24,
        elevation: 16,
        angularSpeedDeg: 0,
        startAngleDeg: 28,
        fovDeg: 42,
      }),
      node('render', 'render.lineScene', 'RENDER', {
        backgroundColor: '#0c0b0a',
        showHiddenLines: false,
        focalWorldPoint: [0, 0.8, 0],
      }),
    ],
    edges: [
      wire('walks', 'table', 'bins', 'table'),
      wire('bins', 'field', 'norm', 'field'),
      wire('norm', 'field', 'lines', 'field'),
      wire('norm', 'field', 'relief', 'field'),
      wire('lines', 'contour', 'relief', 'contour'),
      wire('relief', 'geometry', 'hatch', 'geometry'),
      wire('relief', 'geometry', 'scene', 'g0'),
      wire('hatch', 'geometry', 'scene', 'g1'),
      wire('scene', 'geometry', 'render', 'geometry'),
      wire('camera', 'camera', 'render', 'camera'),
    ],
  })
}

function AtlasApp() {
  const world = useMemo(() => {
    const w = buildAtlasWorld()
    w.evaluateAt(0)
    return w
  }, [])
  return (
    <div data-epg-construction="atlas" style={{ width: '100%', height: '100vh' }}>
      <ProceduralStageView
        world={world}
        subjectHint="Simulated trajectories, binned and drawn as relief. Select a region to read its bin."
      />
    </div>
  )
}

const mount = typeof document === 'undefined' ? null : document.getElementById('root')
if (mount) createRoot(mount).render(<AtlasApp />)
