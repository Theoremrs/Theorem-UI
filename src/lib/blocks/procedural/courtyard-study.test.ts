import { describe, expect, test } from 'bun:test'
import {
  ProceduralWorld,
  buildDecorativeDelaunayOverlay,
} from './index'
import {
  Buffer,
  Computation,
  LumaAffineFieldEngine,
  evaluateAffineFieldCpuReference,
  luma,
  runAffineFieldWithoutWebGpu,
  webgpuAdapter,
} from '../luma/index'
import type { AuthoredOperatorSpec, ScalarField2D } from './types'
import {
  COURTYARD_ILLUSTRATIVE_ASSUMPTIONS,
  THERMAL_COMFORT_PROXY_OPERATOR_SPEC,
  buildCourtyardStudyMainTsx,
  evaluateCourtyardIrradianceAt,
  evaluateCourtyardZoneMetrics,
} from '../../../../scripts/e2e/courtyard-study-source.mjs'

function buildCourtyardTestWorld(): ProceduralWorld {
  const world = new ProceduralWorld({
    id: 'courtyard-daylight-study',
    title: 'Courtyard Daylight & Microclimate Study',
    description:
      '24m x 18m masonry courtyard illustrative CPU JS solar irradiance and wind study.',
    outputNodeId: 'render',
  })

  world.installAuthoredOperator({
    id: 'op:courtyard-irradiance',
    opType: 'courtyard.irradianceField',
    family: 'FIELD',
    label: 'Courtyard Irradiance Field (CPU JS)',
    description:
      'Single CPU JS numerical authority for illustrative irradiance field (W/m²) and matching zoneMetrics.',
    inputs: [],
    outputs: [
      { name: 'field', kind: 'field' },
      { name: 'geometry', kind: 'geometry' },
      { name: 'zoneMetrics', kind: 'table' },
    ],
    defaultParams: { solarAltitudeDeg: 42, louvreAngleDeg: 30, windSpeedMs: 3.2 },
    license: 'MIT',
    author: 'e2e-fixture',
    source: `
const altDeg = Number(params.solarAltitudeDeg ?? 42);
const louvreDeg = Number(params.louvreAngleDeg ?? 30);
const windSpeed = Math.max(0.4, Number(params.windSpeedMs ?? 3.2));
const altRad = (altDeg * Math.PI) / 180;
const tanAlt = Math.max(0.25, Math.tan(altRad));
const dni = 840 * Math.max(0.2, Math.sin(altRad));
const louvreTrans = Math.max(0.14, Math.cos((louvreDeg * Math.PI) / 180));
const provenance = ${JSON.stringify(COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.provenanceLabel)};
const uncertainty = ${JSON.stringify(COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.uncertaintyLabel)};

function irradianceAt(x, z) {
  let f = 1.0;
  const southDist = 8.4 - z;
  if (southDist >= 0 && southDist < 4.2 / tanAlt) f *= 0.34;
  if (x < -7.2) f *= 0.38;
  if (x > 6.6) f *= louvreTrans;
  if (z < -5.8) f = Math.min(1.08, f * 1.08);
  return Number((dni * f).toFixed(1));
}

const gw = 16, gh = 12;
const values = [];
for (let iy = 0; iy < gh; iy++) {
  const z = -8.0 + (iy / (gh - 1)) * 16.0;
  for (let ix = 0; ix < gw; ix++) {
    const x = -10.5 + (ix / (gw - 1)) * 21.0;
    values.push(irradianceAt(x, z));
  }
}

const zoneDefs = [
  { id: 'zone:north-cloister', label: 'North Cloister', x: 0, z: -6.4, windFactor: 0.48, basinCoolC: 0.4 },
  { id: 'zone:central-basin', label: 'Central Basin', x: 0, z: 0, windFactor: 1.0, basinCoolC: 2.4 },
  { id: 'zone:west-arcade', label: 'West Arcade', x: -8.2, z: 0.5, windFactor: 0.78, basinCoolC: 0.6 },
  { id: 'zone:south-terrace', label: 'South Terrace', x: 0.5, z: 6.2, windFactor: 0.92, basinCoolC: 0.2 },
  { id: 'zone:east-pavilion', label: 'East Pavilion', x: 8.2, z: -0.4, windFactor: 0.84, basinCoolC: 0.5 },
];
const zoneMetrics = zoneDefs.map((z) => {
  const irr = irradianceAt(z.x, z.z);
  const localWind = Number((windSpeed * z.windFactor).toFixed(2));
  const opTemp = Number((26.5 + irr * 0.0055 - localWind * 0.45 - z.basinCoolC).toFixed(1));
  return {
    id: z.id,
    label: z.label,
    x: z.x,
    z: z.z,
    irradianceWm2: irr,
    windMs: localWind,
    basinCoolC: z.basinCoolC,
    operativeTempProxyC: opTemp,
    provenance,
    uncertainty,
    computeEngine: 'cpu-js',
  };
});

const field = {
  kind: 'field',
  id: 'field:courtyard-irradiance',
  width: gw,
  height: gh,
  values,
  units: 'W/m²',
  bounds: [-10.5, -8.0, 10.5, 8.0],
  provenance,
  uncertainty,
};
const contour = ctx.field.contour(gw, gh, values, 320);
const stream = ctx.field.streamline({
  id: 'wind-center',
  bounds: [-9.5, -7, 9.5, 7],
  start: [-9, 0],
  vector: [windSpeed, -0.2],
  step: 0.6,
  maxSteps: 14,
});
const parts = [
  ctx.geometry.box({
    id: 'zone:central-basin',
    groupId: 'zone:central-basin',
    width: 6,
    height: 0.4,
    depth: 4,
    center: [0, 0.2, 0],
    color: [0.3, 0.85, 0.96],
  }),
];
if (stream.points.length >= 2) {
  parts.push(ctx.geometry.curve({
    id: 'wind-curve',
    groupId: 'wind',
    points: stream.points.map((p) => [p.x, 1.2, p.y]),
    color: [0.25, 0.88, 0.95],
  }));
}
return { field, geometry: ctx.geometry.merge(parts), zoneMetrics, contourCount: contour.length };
`,
  })

  world.addNode({
    id: 'irradiance',
    opType: 'courtyard.irradianceField',
    family: 'FIELD',
    label: 'Irradiance & Wind (CPU JS)',
    params: { solarAltitudeDeg: 42, louvreAngleDeg: 30, windSpeedMs: 3.2 },
  })
  world.addNode({
    id: 'camera',
    opType: 'camera.orbit',
    family: 'CAMERA',
    label: 'Courtyard Camera',
    params: {
      radius: 24,
      elevation: 14,
      startAngleDeg: 35,
      angularSpeedDeg: 0,
      target: [0, 2, 0],
    },
  })
  world.addNode({
    id: 'render',
    opType: 'render.lineScene',
    family: 'RENDER',
    label: 'Courtyard Render',
    params: { backgroundColor: [0.06, 0.085, 0.13] },
  })
  world.connect({
    id: 'e:irr-render',
    fromNode: 'irradiance',
    fromPort: 'geometry',
    toNode: 'render',
    toPort: 'geometry',
  })
  world.connect({
    id: 'e:cam-render',
    fromNode: 'camera',
    fromPort: 'camera',
    toNode: 'render',
    toPort: 'camera',
  })

  const syncGraph = () => {
    const ev = world.evaluateAt(0)
    const metrics = ev.nodeOutputs.get('irradiance')?.zoneMetrics as
      | Array<{
          id: string
          label: string
          irradianceWm2: number
          windMs: number
          operativeTempProxyC: number
          provenance: string
          uncertainty: string
        }>
      | undefined
    if (!metrics) return
    const windSpeedMs = Number(world.getNode('irradiance')?.params.windSpeedMs ?? 3.2)
    world.setSemanticGraph({
      nodes: metrics.map((m) => ({
        id: m.id,
        label: m.label,
        value: m.irradianceWm2,
        unit: 'W/m²',
        uncertainty: m.uncertainty,
        provenance: m.provenance,
        operativeTempProxyC: m.operativeTempProxyC,
        windSpeedMs: m.windMs,
      })),
      edges: [
        {
          id: 'flow:basin-to-east',
          source: 'zone:central-basin',
          target: 'zone:east-pavilion',
          weight: Number((windSpeedMs * 0.74).toFixed(2)),
          unit: 'm/s',
          provenance: COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.provenanceLabel,
          uncertainty: COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.uncertaintyLabel,
        },
      ],
    })
  }
  syncGraph()
  return world
}

describe('P2 Fixture & Single-Authority Integrity — Architectural Courtyard Study', () => {
  test('provenance hygiene guard: fixture never claims theorem-agent authorship, ASHRAE compliance, or validated PMV', () => {
    const mainTsx = buildCourtyardStudyMainTsx()
    expect(THERMAL_COMFORT_PROXY_OPERATOR_SPEC.author).toBe('e2e-fixture')
    expect(THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType).toBe('courtyard.thermalComfortProxy')
    expect(THERMAL_COMFORT_PROXY_OPERATOR_SPEC.source).not.toContain('ASHRAE')
    expect(mainTsx).not.toContain("author: 'theorem-agent'")
    expect(mainTsx).not.toContain('ASHRAE')
    expect(mainTsx).not.toContain('thermalComfortPMV')
    expect(mainTsx).toContain("author: 'e2e-fixture'")
    expect(mainTsx).toContain('data-irradiance-compute="cpu-js"')
    expect(mainTsx).toContain('uncalibrated illustrative model')
  })

  test('computes real CPU JS irradiance field, semantic readings, and comfort proxy from ONE single numerical authority', () => {
    const world = buildCourtyardTestWorld()
    const eval1 = world.evaluateAt(0)
    expect(eval1.renderScene?.geometry.meshes.length ?? 0).toBeGreaterThanOrEqual(1)
    expect(eval1.renderScene?.geometry.curves.length ?? 0).toBeGreaterThanOrEqual(1)
    const fieldOut = eval1.nodeOutputs.get('irradiance')?.field as ScalarField2D
    expect(fieldOut.kind).toBe('field')
    expect(fieldOut.units).toBe('W/m²')
    expect(fieldOut.provenance).toContain('Illustrative didactic model (CPU JS')
    expect(fieldOut.uncertainty).toBe(COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.uncertaintyLabel)

    // Verify exact numerical agreement between exported authority, field samples, and semantic graph
    const expectedMetrics = evaluateCourtyardZoneMetrics({
      solarAltitudeDeg: 42,
      louvreAngleDeg: 30,
      windSpeedMs: 3.2,
    })
    const graphNodes = world.getSemanticGraph()?.nodes ?? []
    for (const expected of expectedMetrics) {
      const node = graphNodes.find((n) => n.id === expected.id)
      expect(node?.value).toBe(expected.irradianceWm2)
      expect(evaluateCourtyardIrradianceAt(expected.x, expected.z, 42, 30)).toBe(
        expected.irradianceWm2,
      )
    }

    // Verify the 2D field grid sample at the east edge matches evaluateCourtyardIrradianceAt
    const eastX = -10.5 + ((fieldOut.width - 1) / (fieldOut.width - 1)) * 21.0
    const midZ = -8.0 + (6 / (fieldOut.height - 1)) * 16.0
    const gridIdx = 6 * fieldOut.width + (fieldOut.width - 1)
    expect(fieldOut.values[gridIdx]).toBe(
      evaluateCourtyardIrradianceAt(eastX, midZ, 42, 30),
    )

    // Adding a decorative visual topology overlay never mutates semantic graph values or edges
    const beforeGraph = JSON.stringify(world.getSemanticGraph())
    const overlay = buildDecorativeDelaunayOverlay(
      [
        [0, -6.4],
        [0, 0],
        [8.2, -0.4],
        [-8.2, 0.5],
      ],
      'courtyard-voronoi-mesh',
    )
    world.setVisualEncoding('shaded', overlay)
    expect(world.getVisualTopology()?.decorative).toBe(true)
    expect(JSON.stringify(world.getSemanticGraph())).toBe(beforeGraph)

    // User parameter edit (tilting east louvre from 30° to 70°) causally reduces east irradiance
    const beforeEast = fieldOut.values[fieldOut.width - 1]!
    world.setNodeParams('irradiance', { louvreAngleDeg: 70 }, 'Close east louvres')
    const eval2 = world.evaluateAt(0)
    const field2 = eval2.nodeOutputs.get('irradiance')?.field as ScalarField2D
    expect(field2.values[field2.width - 1]!).toBeLessThan(beforeEast * 0.5)
  })

  test('live extension wires upstream zoneMetrics directly into courtyard.thermalComfortProxy, preserves user edits, and reuses cleanly', async () => {
    const courtyard = buildCourtyardTestWorld()
    courtyard.evaluateAt(0)

    const renderGeomEdge = courtyard
      .listEdges()
      .find((e) => e.toNode === 'render' && e.toPort === 'geometry')!
    const prepared = courtyard.prepareExtension({
      targetSlot: 'courtyard-thermal-comfort',
      touchedNodeIds: ['comfort_overlay', 'render'],
      operator: THERMAL_COMFORT_PROXY_OPERATOR_SPEC as unknown as AuthoredOperatorSpec,
      addNodes: [
        {
          id: 'comfort_overlay',
          opType: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
          family: 'GEOMETRY',
          label: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.label,
          params: {
            comfortTargetC: 26.0,
            solarAltitudeDeg: 42,
            louvreAngleDeg: 30,
            windSpeedMs: 3.2,
          },
        },
      ],
      addEdges: [
        {
          id: 'e:irr-metrics-comfort',
          fromNode: 'irradiance',
          fromPort: 'zoneMetrics',
          toNode: 'comfort_overlay',
          toPort: 'zoneMetrics',
        },
      ],
      rewireTarget: {
        existingEdgeId: renderGeomEdge.id,
        insertNodeId: 'comfort_overlay',
        inPort: 'geometry',
        outPort: 'geometry',
      },
    })

    // User adjusts camera concurrently while extension is staged (disjoint node)
    courtyard.setNodeParams('camera', { offset: [2.5, 0.8, -1.2] }, 'User orbits camera')

    const activation = courtyard.activateExtension(prepared.preparedId, 'op-courtyard-comfort-1')
    expect(activation.status).toBe('applied')
    expect(courtyard.getNode('camera')?.params.offset).toEqual([2.5, 0.8, -1.2])

    // User edits solar altitude after activation; stale revision fence is refused
    const revBefore = courtyard.revision
    courtyard.setNodeParams('irradiance', { solarAltitudeDeg: 58 }, 'User raises solar altitude')
    const stale = courtyard.setNodeParamsFenced(
      'irradiance',
      { solarAltitudeDeg: 20 },
      { expectedRevision: revBefore },
    )
    expect(stale.status).toBe('conflict')
    expect(courtyard.getNode('irradiance')?.params.solarAltitudeDeg).toBe(58)

    // Verify thermalComfortProxy reads EXACT upstream irradianceWm2 & operativeTempProxyC at solarAltitude=58
    const extendedEval = courtyard.evaluateAt(0)
    const upstreamMetrics = extendedEval.nodeOutputs.get('irradiance')?.zoneMetrics as Array<{
      id: string
      irradianceWm2: number
      operativeTempProxyC: number
    }>
    const comfortRows = extendedEval.nodeOutputs.get('comfort_overlay')?.comfortSummary as Array<{
      id: string
      irradianceWm2: number
      operativeTempProxyC: number
      uncertaintyLabel: string
      computeEngine: string
    }>
    expect(comfortRows.length).toBe(5)
    for (const row of comfortRows) {
      const upstream = upstreamMetrics.find((m) => m.id === row.id)!
      expect(row.irradianceWm2).toBe(upstream.irradianceWm2)
      expect(row.operativeTempProxyC).toBe(upstream.operativeTempProxyC)
      expect(row.computeEngine).toBe('cpu-js')
      expect(row.uncertaintyLabel).toContain('uncalibrated illustrative model')
    }

    // Extract reusable component package and install in a genuinely different second construction
    const extracted = courtyard.extractReusableComponent({
      opType: THERMAL_COMFORT_PROXY_OPERATOR_SPEC.opType,
      name: 'Thermal Comfort Relief Proxy Overlay',
      description: 'Reusable illustrative thermal comfort proxy extracted from Courtyard Study.',
      version: '1.0.0',
    })
    expect(extracted.schema).toBe('theorem.procedural-component/1')

    const roofTerrace = new ProceduralWorld({
      id: 'roof-terrace-microclimate',
      title: 'Roof Terrace Microclimate Study',
      description: 'Second independent construction reusing extracted thermal comfort proxy.',
      outputNodeId: 'out',
    })
    roofTerrace.installReusableComponent(extracted)
    roofTerrace.addNode({
      id: 'terrace_comfort',
      opType: extracted.operator.opType,
      family: 'GEOMETRY',
      label: 'Terrace Comfort Proxy',
      params: {
        comfortTargetC: 25.0,
        solarAltitudeDeg: 64,
        windSpeedMs: 5.5,
        zones: [
          { id: 'terrace:pergola', label: 'Timber Pergola', x: -3, z: 0, shadeFactor: 0.25, windFactor: 1.1, basinCoolC: 0 },
          { id: 'terrace:sun-deck', label: 'South Sun Deck', x: 3, z: 2, shadeFactor: 0.98, windFactor: 1.2, basinCoolC: 0 },
        ],
      },
    })
    roofTerrace.addNode({
      id: 'cam',
      opType: 'camera.orbit',
      family: 'CAMERA',
      label: 'Terrace Camera',
      params: { radius: 14, elevation: 8, startAngleDeg: 20 },
    })
    roofTerrace.addNode({
      id: 'out',
      opType: 'render.lineScene',
      family: 'RENDER',
      label: 'Terrace Render',
      params: {},
    })
    roofTerrace.connect({ id: 'e:terrace-out', fromNode: 'terrace_comfort', fromPort: 'geometry', toNode: 'out', toPort: 'geometry' })
    roofTerrace.connect({ id: 'e:cam-out', fromNode: 'cam', fromPort: 'camera', toNode: 'out', toPort: 'camera' })

    const terraceEval = roofTerrace.evaluateAt(0)
    const terraceRows = terraceEval.nodeOutputs.get('terrace_comfort')?.comfortSummary as Array<{
      id: string
      comfortable: boolean
      operativeTempProxyC: number
    }>
    expect(terraceRows.length).toBe(2)
    expect(terraceRows.find((r) => r.id === 'terrace:pergola')?.comfortable).toBe(true)
    expect(terraceRows.find((r) => r.id === 'terrace:sun-deck')?.operativeTempProxyC).toBeGreaterThan(
      terraceRows.find((r) => r.id === 'terrace:pergola')!.operativeTempProxyC,
    )

    // Durable v2 package round-trip preserves honest assumptions and extended operator
    const pkgV2 = await courtyard.exportPackageV2()
    expect(pkgV2.packageSha256).toMatch(/^[a-f0-9]{64}$/)
    const reopened = ProceduralWorld.fromPackage(pkgV2)
    expect(reopened.getNode('irradiance')?.params.solarAltitudeDeg).toBe(58)
    expect(reopened.getSemanticGraph()?.nodes[0]?.uncertainty).toBe(
      COURTYARD_ILLUSTRATIVE_ASSUMPTIONS.uncertaintyLabel,
    )
    expect(
      reopened.listAuthoredOperators().some((o) => o.opType === 'courtyard.thermalComfortProxy'),
    ).toBe(true)
  })

  test('numerical GPU compute effect test with independent readback verification (real WebGPU when available, honest refusal in headless Bun)', async () => {
    expect(Buffer).toBeDefined()
    expect(typeof Buffer.STORAGE).toBe('number')
    expect(Computation).toBeDefined()

    const points = [
      { id: 'zone:north-cloister', x: 0, y: -6.4 },
      { id: 'zone:central-basin', x: 0, y: 0 },
      { id: 'zone:west-arcade', x: -8.2, y: 0.5 },
      { id: 'zone:south-terrace', x: 0.5, y: 6.2 },
      { id: 'zone:east-pavilion', x: 8.2, y: -0.4 },
    ] as const
    const specA = { points, a: 14.5, b: -9.25, c: 420.0 }
    const specB = { points, a: -22.0, b: 6.5, c: 265.0 }
    const cpuRefA = evaluateAffineFieldCpuReference(specA)
    const cpuRefB = evaluateAffineFieldCpuReference(specB)

    // Non-WebGPU devices MUST be refused explicitly (never silently faking WebGPU)
    await expect(
      LumaAffineFieldEngine.create({
        device: { type: 'webgl' } as unknown as Parameters<typeof LumaAffineFieldEngine.create>[0]['device'],
        points,
      }),
    ).rejects.toThrow(/requires WebGPU/i)

    const hasRealGpu =
      typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu)
    if (hasRealGpu) {
      const device = await luma.createDevice({ adapters: [webgpuAdapter] })
      const engine = await LumaAffineFieldEngine.create({
        device,
        ownsDevice: true,
        points,
        initial: { a: specA.a, b: specA.b, c: specA.c },
      })
      try {
        const resA = await engine.evaluate({ a: specA.a, b: specA.b, c: specA.c })
        const resB = await engine.evaluate({ a: specB.a, b: specB.b, c: specB.c })
        expect(resA.backend).toBe('webgpu')
        expect(resA.submittedGpuDispatches).toBeGreaterThanOrEqual(1)
        expect(resA.points.length).toBe(cpuRefA.length)
        for (let i = 0; i < cpuRefA.length; i++) {
          expect(Math.abs(resA.points[i]![2] - cpuRefA[i]![2])).toBeLessThan(1e-3)
          expect(Math.abs(resB.points[i]![2] - cpuRefB[i]![2])).toBeLessThan(1e-3)
        }
        expect(resA.points[4]![2]).not.toBe(resB.points[4]![2])
      } finally {
        engine.dispose()
      }
    } else {
      // Headless Bun has no navigator.gpu: verify both honest refusal and declared CPU fallback
      // report 0 GPU dispatches and match independent numerical reference causally.
      const refused = runAffineFieldWithoutWebGpu(specA, 'refuse')
      expect(refused.status).toBe('unavailable')
      expect(refused.backend).toBe('none')
      expect(refused.submittedGpuDispatches).toBe(0)

      const fallbackA = runAffineFieldWithoutWebGpu(specA, 'declared-cpu')
      const fallbackB = runAffineFieldWithoutWebGpu(specB, 'declared-cpu')
      expect(fallbackA.backend).toBe('cpu')
      expect(fallbackA.declaredFallback).toBe(true)
      expect(fallbackA.submittedGpuDispatches).toBe(0)
      expect(fallbackA.points).toEqual(cpuRefA)
      expect(fallbackB.points).toEqual(cpuRefB)
      expect(fallbackA.points[4]![2]).not.toBe(fallbackB.points[4]![2])
    }

    // Negative control: dropping post-snapshot human delta causes measurable state divergence
    const live = buildCourtyardTestWorld()
    const snapshotPkg = live.exportPackage()
    const watermark = live.currentDeltaSeq
    live.setNodeParams('irradiance', { solarAltitudeDeg: 66 }, 'Post-snapshot human edit')
    const deltas = live.exportDeltasSince(watermark)
    expect(deltas.length).toBeGreaterThan(0)

    const standbyDropped = ProceduralWorld.fromPackage(snapshotPkg)
    expect(standbyDropped.getNode('irradiance')?.params.solarAltitudeDeg).toBe(42)
    expect(standbyDropped.evaluateAt(0).stateDigest).not.toBe(live.evaluateAt(0).stateDigest)

    const standbyReconciled = ProceduralWorld.fromPackage(snapshotPkg)
    standbyReconciled.applyHandoffDeltas(deltas)
    expect(standbyReconciled.getNode('irradiance')?.params.solarAltitudeDeg).toBe(66)
    expect(standbyReconciled.evaluateAt(0).stateDigest).toBe(live.evaluateAt(0).stateDigest)
  })
})
