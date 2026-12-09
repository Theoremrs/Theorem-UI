// Verifies domain-independent procedural visual construction, computational
// field, and semantic interaction primitives in `@theorem/procedural`.
import { describe, expect, test } from 'bun:test'
import {
  ProceduralWorld,
  advectParticles3D,
  compareSemanticProbes,
  createFrondGeometry,
  createHeightfieldGeometry,
  createLatheGeometry,
  createLayeredCanopyGeometry,
  createOrganicClusterGeometry,
  createParticulateFieldGeometry,
  createSemanticProbe,
  createSweptSurfaceGeometry,
  createWaterSurfaceGeometry,
  sampleScalarField2D,
  solveAdvectionDiffusion2D,
} from './index'

describe('composable procedural visual, field, and semantic primitives', () => {
  test('visual construction primitives emit smooth normals, bounds, and deterministic geometry', () => {
    const terrain = createHeightfieldGeometry({
      id: 'terrain',
      width: 12,
      depth: 10,
      segmentsX: 12,
      segmentsZ: 10,
      heightAt: (x, z) => Math.sin(x * 0.4) * Math.cos(z * 0.4) * 0.6,
    })
    expect(terrain.meshes[0]!.triangles.length).toBe(12 * 10 * 2)
    expect(terrain.meshes[0]!.triangles[0]!.normals).toHaveLength(3)

    const waterA = createWaterSurfaceGeometry({
      id: 'water',
      width: 8,
      depth: 6,
      segmentsX: 10,
      segmentsZ: 8,
      time: 0,
      waveAmplitude: 0.14,
    })
    const waterB = createWaterSurfaceGeometry({
      id: 'water',
      width: 8,
      depth: 6,
      segmentsX: 10,
      segmentsZ: 8,
      time: 1.5,
      waveAmplitude: 0.14,
    })
    expect(waterA.meshes[0]!.triangles[0]!.specular).toBeGreaterThan(0.5)
    expect(waterA.meshes[0]!.triangles[0]!.a[1]).not.toBe(
      waterB.meshes[0]!.triangles[0]!.a[1],
    )

    const lathe = createLatheGeometry({
      id: 'vessel',
      profile: [
        [0.4, 0],
        [0.6, 0.5],
        [0.3, 1.1],
      ],
      radialSegments: 12,
    })
    expect(lathe.meshes[0]!.triangles.length).toBe(12 * 2 * 2)

    const frond = createFrondGeometry({
      id: 'blade',
      base: [0, 0, 0],
      height: 2.5,
      time: 1.2,
      flowVector: [1, 0.2],
    })
    expect(frond.meshes[0]!.triangles.length).toBeGreaterThan(10)

    const roof = createSweptSurfaceGeometry({
      id: 'eaves',
      spine: [
        [-3, 2.2, 0],
        [0, 2.5, 0],
        [3, 2.2, 0],
      ],
      crossSection: [
        [-1.5, 0],
        [0, 0.5],
        [1.5, 0],
      ],
    })
    expect(roof.meshes[0]!.triangles.length).toBeGreaterThan(4)

    const cluster = createOrganicClusterGeometry({
      id: 'canopy',
      center: [2, 3, -1],
      count: 6,
      spreadX: 1.4,
      spreadZ: 1.2,
      seed: 9,
    })
    expect(cluster.meshes[0]!.triangles.length).toBeGreaterThan(100)

    const layered = createLayeredCanopyGeometry({
      id: 'kelp-stipe',
      base: [0, -2, 0],
      height: 5.5,
      tiers: 5,
      bladesPerTier: 4,
      time: 1.4,
      flowVector: [1.1, 0.2],
    })
    expect(layered.meshes[0]!.triangles.length).toBeGreaterThan(160)
    expect(layered.meshes[0]!.triangles[0]!.normals).toHaveLength(3)

    const particulates = createParticulateFieldGeometry({
      id: 'marine-snow',
      boundsMin: [-6, -2, -6],
      boundsMax: [6, 4, 6],
      count: 90,
      time: 2.0,
      velocityAt: () => [0.8, 0.05, 0.1],
      streakLength: 0.25,
    })
    expect(particulates.points[0]!.points).toHaveLength(90)
    expect(particulates.curves.length).toBeGreaterThan(20)
  })

  test('computational field primitives advect particles and solve 2D advection-diffusion from one numerical authority', () => {
    const adv = advectParticles3D({
      id: 'flow',
      seeds: [
        [-4, 1, -2],
        [-4, 1, 0],
        [-4, 1, 2],
      ],
      velocityAt: (_x, _y, z) => [1.8, 0, Math.sin(z) * 0.4],
      steps: 12,
      dt: 0.2,
      time: 1.0,
    })
    expect(adv.geometry.curves).toHaveLength(3)
    expect(adv.geometry.points).toHaveLength(1)
    expect(adv.meanSpeed).toBeGreaterThan(1.5)
    expect(adv.sampleCount).toBe(36)

    const solved = solveAdvectionDiffusion2D({
      id: 'cooling',
      width: 16,
      height: 16,
      bounds: [-6, -6, 6, 6],
      initial: () => 26.0,
      velocityAt: () => [1.2, 0],
      sourceAt: (x, z) => (Math.hypot(x, z) < 1.8 ? -4.0 : 0),
      diffusivity: 0.35,
      steps: 24,
      dt: 0.08,
      units: '°C',
      provenance: 'Illustrative 2D advection-diffusion solver',
    })
    const upwind = sampleScalarField2D(solved.field, -4.5, 0)
    const basin = sampleScalarField2D(solved.field, 0, 0)
    const downwind = sampleScalarField2D(solved.field, 3.0, 0)
    expect(basin.value).toBeLessThan(upwind.value)
    expect(downwind.value).toBeLessThan(upwind.value)
    expect(solved.field.units).toBe('°C')

    const baseProbes = [
      createSemanticProbe({
        id: 'basin',
        label: 'Basin',
        value: basin.value,
        unit: '°C',
        provenance: solved.field.provenance!,
      }),
    ]
    const nextProbes = [
      createSemanticProbe({
        id: 'basin',
        label: 'Basin',
        value: basin.value - 1.25,
        unit: '°C',
        provenance: solved.field.provenance!,
      }),
    ]
    const deltas = compareSemanticProbes(baseProbes, nextProbes)
    expect(deltas).toHaveLength(1)
    expect(deltas[0]!.delta).toBeCloseTo(-1.25, 3)
  })

  test('ProceduralWorld exposes all new ctx.geometry, ctx.field, ctx.semantic helpers and passes atmosphere through render.lineScene', () => {
    const world = new ProceduralWorld({
      id: 'primitives-world',
      title: 'Primitives Composition Test',
      outputNodeId: 'render',
      authoredOperators: [
        {
          id: 'op:scene',
          opType: 'test.scene',
          family: 'GEOMETRY',
          label: 'Scene',
          description: 'Uses heightfield, water, frond, advectParticles, diffuseGrid, and semantic.probe.',
          inputs: [{ name: 'time', kind: 'number', optional: true }],
          outputs: [
            { name: 'geometry', kind: 'geometry' },
            { name: 'semantic', kind: 'semantic-graph' },
          ],
          defaultParams: { breeze: 1.5 },
          source: `
            const t = Number(inputs.time ?? ctx.time.time ?? 0);
            const breeze = Number(params.breeze ?? 1.5);
            const ground = ctx.geometry.heightfield({ id: 'g', width: 10, depth: 10, segmentsX: 8, segmentsZ: 8, heightAt: (x, z) => Math.sin(x * 0.4) * 0.25 });
            const water = ctx.geometry.waterSurface({ id: 'w', width: 4, depth: 3, segmentsX: 6, segmentsZ: 6, center: [0, 0.1, 0], time: t, waveAmplitude: 0.05 * breeze });
            const frond = ctx.geometry.frond({ id: 'f', base: [-2, 0, 0], height: 2.2, time: t, flowVector: [breeze, 0] });
            const canopy = ctx.geometry.layeredCanopy({ id: 'c', base: [2, 0, 0], height: 3.4, tiers: 4, bladesPerTier: 3, time: t, flowVector: [breeze, 0.2] });
            const dust = ctx.geometry.particulateField({ id: 'p', boundsMin: [-4, 0, -4], boundsMax: [4, 3, 4], count: 40, time: t, velocityAt: () => [breeze * 0.4, 0, 0] });
            const adv = ctx.field.advectParticles({ id: 'air', seeds: [[-3, 1, 0]], velocityAt: () => [breeze, 0, 0], steps: 6, time: t });
            const diff = ctx.field.diffuseGrid({ id: 'cool', width: 8, height: 8, bounds: [-4, -4, 4, 4], initial: () => 25, sourceAt: (x, z) => Math.hypot(x, z) < 1.5 ? -2 : 0, steps: 8, units: '°C', provenance: 'Test model' });
            const probeVal = ctx.field.sampleField(diff.field, 0, 0).value;
            return {
              geometry: ctx.geometry.merge([ground, water, frond, canopy, dust, adv.geometry]),
              semantic: { nodes: [ctx.semantic.probe({ id: 'w', label: 'Basin', value: probeVal, unit: '°C', provenance: 'Test model' })], edges: [] },
            };
          `,
        },
      ],
      nodes: [
        { id: 'clock', opType: 'time.clock', family: 'TIMING', label: 'Clock', params: {} },
        { id: 'sim', opType: 'test.scene', family: 'GEOMETRY', label: 'Sim', params: { breeze: 1.5 } },
        { id: 'cam', opType: 'camera.orbit', family: 'CAMERA', label: 'Cam', params: { radius: 12, elevation: 5, startAngleDeg: 35, angularSpeedDeg: 0, target: [0, 1, 0] } },
        {
          id: 'render',
          opType: 'render.lineScene',
          family: 'RENDER',
          label: 'Render',
          params: {
            backgroundColor: '#c9d7e0',
            atmosphere: {
              sunElevationDeg: 38,
              sunAzimuthDeg: 45,
              skyZenithColor: '#4f7eb3',
              skyHorizonColor: '#d9e4ec',
              fogDensity: 0.02,
              edgeAlphaScale: 0.2,
              groundShadowY: 0,
              shadowStrength: 0.35,
              waterSurfaceY: 2.4,
              depthAttenuation: 0.16,
              depthTintColor: [0.04, 0.18, 0.26],
              causticIntensity: 0.38,
              causticScale: 1.2,
              causticPhase: 1.0,
            },
          },
        },
      ],
      edges: [
        { id: 'e1', fromNode: 'clock', fromPort: 'time', toNode: 'sim', toPort: 'time' },
        { id: 'e2', fromNode: 'sim', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
        { id: 'e3', fromNode: 'cam', fromPort: 'camera', toNode: 'render', toPort: 'camera' },
      ],
    })
    const ev = world.evaluateAt(1.0)
    expect(ev.renderScene?.geometry.meshes.length).toBeGreaterThanOrEqual(4)
    expect(ev.renderScene?.geometry.curves.length).toBeGreaterThanOrEqual(1)
    expect(ev.renderScene?.geometry.points.length).toBeGreaterThanOrEqual(2)
    expect(ev.renderScene?.atmosphere?.sunElevationDeg).toBe(38)
    expect(ev.renderScene?.atmosphere?.groundShadowY).toBe(0)
    expect(ev.renderScene?.atmosphere?.edgeAlphaScale).toBe(0.2)
    expect(ev.renderScene?.atmosphere?.depthAttenuation).toBe(0.16)
    expect(ev.renderScene?.atmosphere?.causticIntensity).toBe(0.38)
  })
})
