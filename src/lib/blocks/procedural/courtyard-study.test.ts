import { describe, expect, test } from 'bun:test'
import {
  ProceduralWorld,
  buildDecorativeDelaunayOverlay,
} from './index'
import { Buffer, Computation } from '../luma/index'
import type { AuthoredOperatorSpec, ScalarField2D } from './types'
import { THERMAL_COMFORT_OPERATOR_SPEC } from '../../../../scripts/e2e/courtyard-study-source.mjs'

function buildCourtyardTestWorld(): ProceduralWorld {
  const world = new ProceduralWorld({
    id: 'courtyard-daylight-study',
    title: 'Courtyard Daylight & Microclimate Study',
    description: '24m x 18m masonry courtyard solar irradiance and wind study.',
    outputNodeId: 'render',
  })

  world.installAuthoredOperator({
    id: 'op:courtyard-irradiance',
    opType: 'courtyard.irradianceField',
    family: 'FIELD',
    label: 'Courtyard Irradiance Field',
    description: 'Shadow-cast clear-sky irradiance field (W/m²) with isolines and streamlines.',
    inputs: [],
    outputs: [
      { name: 'field', kind: 'field' },
      { name: 'geometry', kind: 'geometry' },
    ],
    defaultParams: { solarAltitudeDeg: 42, louvreAngleDeg: 30, windSpeedMs: 3.2 },
    license: 'MIT',
    source: `
const altDeg = Number(params.solarAltitudeDeg ?? 42);
const louvreDeg = Number(params.louvreAngleDeg ?? 30);
const windSpeed = Number(params.windSpeedMs ?? 3.2);
const altRad = (altDeg * Math.PI) / 180;
const dni = 840 * Math.max(0.2, Math.sin(altRad));
const louvreTrans = Math.max(0.14, Math.cos((louvreDeg * Math.PI) / 180));
const gw = 8, gh = 6;
const values = [];
for (let iy = 0; iy < gh; iy++) {
  const z = -7.5 + (iy / (gh - 1)) * 15;
  for (let ix = 0; ix < gw; ix++) {
    const x = -10 + (ix / (gw - 1)) * 20;
    let f = 1.0;
    if (x < -6.5) f *= 0.36;
    if (x > 6.5) f *= louvreTrans;
    if (z > 5.5) f *= 0.42;
    values.push(Number((dni * f).toFixed(1)));
  }
}
const field = {
  kind: 'field',
  id: 'field:courtyard-irradiance',
  width: gw,
  height: gh,
  values,
  units: 'W/m²',
  bounds: [-10, -7.5, 10, 7.5],
  provenance: 'ASHRAE clear-sky shadow cast (DNI 840 W/m²)',
  uncertainty: '65 W/m²',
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
return { field, geometry: ctx.geometry.merge(parts), contourCount: contour.length };
`,
  })

  world.addNode({
    id: 'irradiance',
    opType: 'courtyard.irradianceField',
    family: 'FIELD',
    label: 'Irradiance & Wind',
    params: { solarAltitudeDeg: 42, louvreAngleDeg: 30, windSpeedMs: 3.2 },
  })
  world.addNode({
    id: 'camera',
    opType: 'camera.orbit',
    family: 'CAMERA',
    label: 'Courtyard Camera',
    params: { radius: 24, elevation: 14, startAngleDeg: 35, angularSpeedDeg: 0, target: [0, 2, 0] },
  })
  world.addNode({
    id: 'render',
    opType: 'render.lineScene',
    family: 'RENDER',
    label: 'Courtyard Render',
    params: { backgroundColor: [0.035, 0.048, 0.072] },
  })
  world.connect({ id: 'e:irr-render', fromNode: 'irradiance', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' })
  world.connect({ id: 'e:cam-render', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' })

  world.setSemanticGraph({
    nodes: [
      {
        id: 'zone:north-cloister',
        label: 'North Cloister',
        value: 468,
        unit: 'W/m²',
        uncertainty: '65 W/m²',
        provenance: 'ASHRAE clear-sky shadow cast (assumed)',
      },
      {
        id: 'zone:central-basin',
        label: 'Central Basin',
        value: 520,
        unit: 'W/m²',
        uncertainty: '65 W/m²',
        provenance: 'ASHRAE clear-sky shadow cast (assumed)',
      },
      {
        id: 'zone:east-pavilion',
        label: 'East Pavilion',
        value: 410,
        unit: 'W/m²',
        uncertainty: '65 W/m²',
        provenance: 'ASHRAE clear-sky shadow cast (assumed)',
      },
    ],
    edges: [
      {
        id: 'flow:basin-to-east',
        source: 'zone:central-basin',
        target: 'zone:east-pavilion',
        weight: 2.37,
        unit: 'm/s',
        provenance: 'Potential-flow wind approximation (assumed)',
        uncertainty: '0.4 m/s',
      },
    ],
  })

  return world
}

describe('P2 Open-Ended Medium — Architectural Courtyard Daylight & Microclimate Study', () => {
  test('computes real irradiance field with explicit units, provenance, and uncertainty distinct from visual overlay', () => {
    const world = buildCourtyardTestWorld()
    const eval1 = world.evaluateAt(0)
    expect(eval1.renderScene?.geometry.meshes.length ?? 0).toBeGreaterThanOrEqual(1)
    expect(eval1.renderScene?.geometry.curves.length ?? 0).toBeGreaterThanOrEqual(1)
    const fieldOut = eval1.nodeOutputs.get('irradiance')?.field as ScalarField2D
    expect(fieldOut.kind).toBe('field')
    expect(fieldOut.units).toBe('W/m²')
    expect(fieldOut.provenance).toContain('ASHRAE')
    expect(fieldOut.uncertainty).toBe('65 W/m²')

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

  test('live agent extension preserves user edit, extracts reusable component, and runs in a second distinct construction', async () => {
    const courtyard = buildCourtyardTestWorld()
    courtyard.evaluateAt(0)

    // Prepare agent live extension introducing novel thermal comfort operator
    const renderGeomEdge = courtyard.listEdges().find((e) => e.toNode === 'render' && e.toPort === 'geometry')!
    const prepared = courtyard.prepareExtension({
      targetSlot: 'courtyard-thermal-comfort',
      touchedNodeIds: ['comfort_overlay', 'render'],
      operator: THERMAL_COMFORT_OPERATOR_SPEC as unknown as AuthoredOperatorSpec,
      addNodes: [
        {
          id: 'comfort_overlay',
          opType: THERMAL_COMFORT_OPERATOR_SPEC.opType,
          family: 'GEOMETRY',
          label: THERMAL_COMFORT_OPERATOR_SPEC.label,
          params: { comfortTargetC: 26.0, solarAltitudeDeg: 42, louvreAngleDeg: 30, windSpeedMs: 3.2 },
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

    // Activate staged extension — succeeds and preserves user's camera edit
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

    const extendedEval = courtyard.evaluateAt(0)
    const comfortRows = extendedEval.nodeOutputs.get('comfort_overlay')?.comfortSummary as Array<{
      id: string
      operativeTempC: number
      uncertaintyC: number
    }>
    expect(Array.isArray(comfortRows)).toBe(true)
    expect(comfortRows.length).toBe(5)
    expect(comfortRows.find((r) => r.id === 'zone:central-basin')?.uncertaintyC).toBe(0.8)

    // Extract reusable component package and install in a genuinely different second construction
    const extracted = courtyard.extractReusableComponent({
      opType: THERMAL_COMFORT_OPERATOR_SPEC.opType,
      name: 'Thermal Comfort Relief Overlay',
      description: 'Reusable thermal comfort operator extracted from Courtyard Study.',
      version: '1.0.0',
    })
    expect(extracted.schema).toBe('theorem.procedural-component/1')

    const roofTerrace = new ProceduralWorld({
      id: 'roof-terrace-microclimate',
      title: 'Roof Terrace Microclimate Study',
      description: 'Second independent construction reusing extracted thermal comfort component.',
      outputNodeId: 'out',
    })
    roofTerrace.installReusableComponent(extracted)
    roofTerrace.addNode({
      id: 'terrace_comfort',
      opType: extracted.operator.opType,
      family: 'GEOMETRY',
      label: 'Terrace Comfort',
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
      params: { radius: 14, height: 8, azimuthDeg: 20 },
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
      operativeTempC: number
    }>
    expect(terraceRows.length).toBe(2)
    expect(terraceRows.find((r) => r.id === 'terrace:pergola')?.comfortable).toBe(true)
    expect(terraceRows.find((r) => r.id === 'terrace:sun-deck')?.operativeTempC).toBeGreaterThan(
      terraceRows.find((r) => r.id === 'terrace:pergola')!.operativeTempC,
    )

    // Durable v2 package round-trip preserves uncertainty, provenance, and extended operator
    const pkgV2 = await courtyard.exportPackageV2()
    expect(pkgV2.packageSha256).toMatch(/^[a-f0-9]{64}$/)
    const reopened = ProceduralWorld.fromPackage(pkgV2)
    expect(reopened.getNode('irradiance')?.params.solarAltitudeDeg).toBe(58)
    expect(reopened.getSemanticGraph()?.nodes[0]?.uncertainty).toBe('65 W/m²')
    expect(reopened.listAuthoredOperators().some((o) => o.opType === 'courtyard.thermalComfortPMV')).toBe(true)
  })

  test('P2/P4 contracts: @theorem/luma exposes Buffer & Computation for custom WGSL and post-snapshot delta drop is detectable', () => {
    expect(Buffer).toBeDefined()
    expect(typeof Buffer.STORAGE).toBe('number')
    expect(Computation).toBeDefined()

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
