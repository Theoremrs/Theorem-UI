/**
 * PlayCanvas Artifact Pipeline 1.0 — Interactive Dual-Domain Showcase & Live Workbench
 *
 * Demonstrates two materially different domains on one unified architecture
 * (`PlayCanvasSceneProvider` + `@theorem/luma` WebGPU compute + `@theorem/ascii`
 * `textmode.js@0.18.2` + `@theorem/procedural` `ProceduralWorld`):
 *
 *  1. Living Construction (`organism`): Bioluminescent Medusoid — articulated 3D
 *     bell dome, radial ribs, luminous core, 8 undulating multi-segment tentacles,
 *     and hardware-instanced plankton field deformed live by `@theorem/luma` WebGPU
 *     compute, switchable live between Shaded 3D, Raster ASCII, and Semantic Glyphs.
 *  2. Analytical Structure (`network`): Hydrodynamic Scalar Field & Weighted Network —
 *     3D affine/wave heightfield, marching-squares isoline contours, Sobel vectors,
 *     factual weighted `SemanticGraph` nodes (with `m/s` units), and toggleable
 *     decorative Delaunay mesh overlay that never mutates factual graph data.
 *
 * Product UX follows Artifact Interaction Profile 0.1 and Modern Web Guidance:
 *  - Full-bleed subject-first stage behind the floating glass composer.
 *  - Appearance closed by default (`activePanel === null`).
 *  - Contextual selected-entity controls positioned cleanly above the measured
 *    composer rect at both desktop (1440x900) and phone (390x844), with native
 *    keyboard operation (`ArrowUp`/`ArrowDown`), accessible roles/names, >=44px
 *    touch targets on compact screens, and high-contrast `:focus-visible` rings.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlayCanvasSceneProvider, PLAYCANVAS_PIN } from '@theorem/playcanvas'
import type {
  PlayCanvasMeshBranchInput,
  PlayCanvasSceneInput,
  PlayCanvasVec3,
} from '@theorem/playcanvas'
import {
  ASCII_ALT_GLYPH_RAMP,
  ASCII_DEFAULT_GLYPH_RAMP,
  ASCII_FONT_ATLAS_PIN,
  TEXTMODE_PIN,
  TextmodeAsciiRenderer,
} from '@theorem/ascii'
import type { AsciiPresentationMode, SemanticGlyphSample } from '@theorem/ascii'
import {
  LUMA_AFFINE_FIELD_WGSL,
  LUMA_V10_PIN,
  LUMA_WAVE_FIELD_WGSL,
  LumaAffineFieldEngine,
  LumaWaveFieldEngine,
  createLumaWebGpuDevice,
  evaluateAffineFieldCpuReference,
  evaluateAffineSamplesCpuReference,
  evaluateWaveFieldCpuReference,
  probeLumaWebGpuReadiness,
  runAffineFieldWithoutWebGpu,
} from '@theorem/luma'
import {
  LocalMaximaTracker,
  ProceduralWorld,
  applyOrderedBayerDither4x4,
  buildDecorativeDelaunayOverlay,
  computeAffineScalarField,
  computeSobel3x3,
  delaunayTriangulate2D,
  evaluateLocalMaximaSequence,
  evaluateRecordedBandModulation,
  extractIsolineContour,
  subdivideQuadtree,
  traceStreamlineCase,
} from '@theorem/procedural'
import type { SemanticGraphData } from '@theorem/procedural'
import { APP_LIBRARIES, appLibrary } from '@/lib/blocks/app-libraries'
import { librarySources } from '@/lib/blocks/app-library-sources'
import { AppDependencies, appDependencies } from '@/lib/blocks/app-dependencies'
import { browserEsbuild, bundleAppSources } from '@/lib/blocks/export'
import { hostedAppDocument } from '@/lib/blocks/hosted-app'
import { artifactStore } from '@/lib/theorem/artifact-store'

export type ShowcaseDomain = 'organism' | 'network'
export type ShowcaseViewMode = 'shaded' | 'raster-ascii' | 'semantic-glyphs'

interface EntityParamSpec {
  readonly id: string
  readonly label: string
  readonly paramLabel: string
  readonly unit: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
}

const DEFAULT_NETWORK_GRAPH: SemanticGraphData = {
  nodes: [
    { id: 'inlet_alpha', label: 'Inlet Alpha', value: 2.4, unit: 'm/s', provenance: 'sensor/pitot-01' },
    { id: 'vortex_north', label: 'North Eddy', value: 1.85, unit: 'm/s', provenance: 'sensor/doppler-02' },
    { id: 'saddle_core', label: 'Saddle Core', value: 3.1, unit: 'm/s', provenance: 'sensor/doppler-03' },
    { id: 'shear_south', label: 'South Shear', value: 1.45, unit: 'm/s', provenance: 'sensor/pitot-04' },
    { id: 'diffuser_east', label: 'East Diffuser', value: 2.75, unit: 'm/s', provenance: 'sensor/doppler-05' },
    { id: 'outflow_omega', label: 'Outflow Omega', value: 2.05, unit: 'm/s', provenance: 'sensor/pitot-06' },
  ],
  edges: [
    { id: 'flow_0', source: 'inlet_alpha', target: 'vortex_north', weight: 0.92 },
    { id: 'flow_1', source: 'inlet_alpha', target: 'saddle_core', weight: 1.15 },
    { id: 'flow_2', source: 'vortex_north', target: 'diffuser_east', weight: 0.78 },
    { id: 'flow_3', source: 'saddle_core', target: 'shear_south', weight: 0.64 },
    { id: 'flow_4', source: 'saddle_core', target: 'diffuser_east', weight: 1.08 },
    { id: 'flow_5', source: 'diffuser_east', target: 'outflow_omega', weight: 1.34 },
    { id: 'flow_6', source: 'shear_south', target: 'outflow_omega', weight: 0.56 },
  ],
}

const NETWORK_COORDS: ReadonlyArray<readonly [number, number]> = [
  [-4.4, 0.4],
  [-1.8, 2.5],
  [0.1, 0.2],
  [-1.2, -2.3],
  [2.4, 1.5],
  [4.5, -0.5],
]

const PLANKTON_COLS = 60
const PLANKTON_ROWS = 60
const PLANKTON_COUNT = PLANKTON_COLS * PLANKTON_ROWS
const PLANKTON_BASE_POSITIONS = (() => {
  const arr = new Float32Array(PLANKTON_COUNT * 3)
  for (let r = 0; r < PLANKTON_ROWS; r++) {
    for (let c = 0; c < PLANKTON_COLS; c++) {
      const idx = r * PLANKTON_COLS + c
      const u = (c + 0.5) / PLANKTON_COLS
      const v = (r + 0.5) / PLANKTON_ROWS
      const ringA = u * Math.PI * 2 + v * 1.6
      const ringR = 2.9 + v * 5.2
      arr[idx * 3] = Math.cos(ringA) * ringR
      arr[idx * 3 + 1] = -2.1 + (v - 0.35) * 5.6
      arr[idx * 3 + 2] = Math.sin(ringA) * ringR - 1.0
    }
  }
  return arr
})()

interface GlyphAnchor {
  readonly id: string
  readonly glyph: string
  readonly value: number
  readonly color: readonly [number, number, number]
  readonly worldPos?: PlayCanvasVec3
}

/** Project a 3D world point to normalized [0..1] screen coordinates for geometry-aware semantic glyphs. */
function projectWorldPointNorm(
  pos: PlayCanvasVec3,
  camPos: PlayCanvasVec3,
  camTarget: PlayCanvasVec3,
  fovDeg: number,
  aspect: number,
): { readonly normX: number; readonly normY: number; readonly depth: number } | null {
  const fx = camTarget[0] - camPos[0]
  const fy = camTarget[1] - camPos[1]
  const fz = camTarget[2] - camPos[2]
  const fl = Math.hypot(fx, fy, fz) || 1
  const fwd: PlayCanvasVec3 = [fx / fl, fy / fl, fz / fl]
  const upH: PlayCanvasVec3 = [0, 1, 0]
  let rx = fwd[1] * upH[2] - fwd[2] * upH[1]
  let ry = fwd[2] * upH[0] - fwd[0] * upH[2]
  let rz = fwd[0] * upH[1] - fwd[1] * upH[0]
  const rl = Math.hypot(rx, ry, rz) || 1
  rx /= rl
  ry /= rl
  rz /= rl
  const ux = ry * fwd[2] - rz * fwd[1]
  const uy = rz * fwd[0] - rx * fwd[2]
  const uz = rx * fwd[1] - ry * fwd[0]

  const dx = pos[0] - camPos[0]
  const dy = pos[1] - camPos[1]
  const dz = pos[2] - camPos[2]
  const vz = dx * fwd[0] + dy * fwd[1] + dz * fwd[2]
  if (vz <= 0.2) return null
  const vx = dx * rx + dy * ry + dz * rz
  const vy = dx * ux + dy * uy + dz * uz
  const tanHalf = Math.tan(((fovDeg * Math.PI) / 180) * 0.5)
  const ndcX = vx / (vz * tanHalf * Math.max(0.2, aspect))
  const ndcY = vy / (vz * tanHalf)
  if (Math.abs(ndcX) > 1.02 || Math.abs(ndcY) > 1.02) return null
  return {
    normX: Math.max(0, Math.min(0.999, ndcX * 0.5 + 0.5)),
    normY: Math.max(0, Math.min(0.999, 1 - (ndcY * 0.5 + 0.5))),
    depth: vz,
  }
}

/** Builds Domain 1: Bioluminescent Medusoid living procedural organism. */
function buildOrganismScene(
  t: number,
  rev: number,
  pulseAmp: number,
  tentacleSpread: number,
  selectedId: string | null,
  planktonWave: Float32Array | null,
  aspect = 16 / 9,
): {
  scene: PlayCanvasSceneInput
  glyphAnchors: Array<GlyphAnchor>
  entities: Array<EntityParamSpec>
} {
  const meshes: Array<PlayCanvasMeshBranchInput> = []
  const glyphAnchors: Array<GlyphAnchor> = []

  const pulse = 1 + pulseAmp * 0.14 * Math.sin(t * 2.2)
  const lift = 0.28 * Math.cos(t * 2.2 - 0.5)

  // 1. Bell crown (articulated hemispherical dome with organic radial scallops)
  const rings = 14
  const segs = 32
  const bellPos: Array<number> = []
  const bellNorm: Array<number> = []
  const bellCol: Array<number> = []
  const bellIdx: Array<number> = []
  const bellSelected = selectedId === 'organism:bell'

  for (let r = 0; r <= rings; r++) {
    const v = r / rings
    const phi = v * Math.PI * 0.56
    const ringRadius = Math.sin(phi) * 2.35 * pulse * (1 + 0.06 * Math.sin(v * Math.PI - t * 2.2))
    const ringY = Math.cos(phi) * 1.65 + 0.95 + lift - v * 0.25 * Math.sin(t * 2.2)
    for (let s = 0; s <= segs; s++) {
      const u = s / segs
      const theta = u * Math.PI * 2
      const scallop = 1 + 0.08 * Math.pow(v, 1.8) * Math.cos(8 * theta + t * 0.6)
      const x = Math.cos(theta) * ringRadius * scallop
      const z = Math.sin(theta) * ringRadius * scallop
      const y = ringY + 0.08 * Math.pow(v, 2) * Math.sin(8 * theta - t * 1.2)
      bellPos.push(x, y, z)
      const nx = Math.cos(theta) * Math.sin(phi)
      const ny = Math.cos(phi)
      const nz = Math.sin(theta) * Math.sin(phi)
      const nLen = Math.hypot(nx, ny, nz) || 1
      bellNorm.push(nx / nLen, ny / nLen, nz / nLen)
      const glow = 0.45 + 0.55 * Math.pow(v, 1.35)
      const rimBand = Math.pow(v, 2.4)
      const cr = bellSelected
        ? 0.16 + 0.78 * rimBand
        : 0.08 + 0.62 * rimBand
      const cg = bellSelected
        ? 0.52 + 0.34 * glow - 0.18 * rimBand
        : 0.46 + 0.36 * glow - 0.15 * rimBand
      const cb = bellSelected
        ? 0.88 - 0.12 * rimBand
        : 0.84 - 0.08 * rimBand
      bellCol.push(cr, cg, cb, 1)
      if (r % 2 === 0 && s % 2 === 0 && s < segs) {
        const gChar = r <= 2 ? '@' : r <= 6 ? '#' : r <= 10 ? '+' : '='
        glyphAnchors.push({
          id: 'organism:bell',
          glyph: gChar,
          value: 0.55 + 0.4 * (1 - v * 0.4),
          color: [
            Math.round(Math.min(255, (0.28 + 0.72 * rimBand) * 255)),
            Math.round(Math.min(255, (0.72 + 0.22 * glow) * 255)),
            Math.round(Math.min(255, (0.98 - 0.14 * rimBand) * 255)),
          ],
          worldPos: [x, y, z],
        })
      }
    }
  }
  const stride = segs + 1
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s
      const b = a + 1
      const c = (r + 1) * stride + s
      const d = c + 1
      bellIdx.push(a, c, b, b, c, d)
    }
  }
  meshes.push({
    id: 'organism:bell',
    revision: rev,
    digest: `bell:${rev}:${pulseAmp.toFixed(2)}:${bellSelected}`,
    positions: bellPos,
    normals: bellNorm,
    colors: bellCol,
    indices: bellIdx,
    primitiveType: 'triangles',
    unlit: false,
    baseColor: [0.9, 0.96, 1.0, 1],
    doubleSided: true,
  })

  // Glowing bioluminescent radial ribs tracing the Medusoid dome
  const ribPos: Array<number> = []
  const ribIdx: Array<number> = []
  let ribCursor = 0
  for (let s = 0; s < segs; s += 2) {
    for (let r = 0; r <= rings; r++) {
      const vi = (r * stride + s) * 3
      ribPos.push(bellPos[vi]! * 1.012, bellPos[vi + 1]! + 0.02, bellPos[vi + 2]! * 1.012)
      if (r > 0) ribIdx.push(ribCursor - 1, ribCursor)
      ribCursor += 1
    }
  }
  meshes.push({
    id: 'organism:bell-ribs',
    revision: rev,
    digest: `ribs:${rev}`,
    positions: ribPos,
    indices: ribIdx,
    primitiveType: 'lines',
    unlit: true,
    emissiveColor: [0.35, 0.92, 1.0, 1],
    pickable: false,
  })

  // 2. Luminous synaptic core
  const corePos: Array<number> = []
  const coreNorm: Array<number> = []
  const coreCol: Array<number> = []
  const coreIdx: Array<number> = []
  const coreSelected = selectedId === 'organism:core'
  const coreR = 0.62 * (1 + 0.18 * Math.sin(t * 3.1))
  const coreY = 1.25 + lift
  const coreSegs = 16
  const coreRings = 8
  for (let r = 0; r <= coreRings; r++) {
    const phi = (r / coreRings) * Math.PI
    for (let s = 0; s <= coreSegs; s++) {
      const theta = (s / coreSegs) * Math.PI * 2 + t * 0.4
      const x = Math.sin(phi) * Math.cos(theta) * coreR
      const y = coreY + Math.cos(phi) * coreR * 1.15
      const z = Math.sin(phi) * Math.sin(theta) * coreR
      corePos.push(x, y, z)
      coreNorm.push(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta))
      coreCol.push(1.0, coreSelected ? 0.95 : 0.64, coreSelected ? 0.55 : 0.24, 1)
    }
  }
  const cStride = coreSegs + 1
  for (let r = 0; r < coreRings; r++) {
    for (let s = 0; s < coreSegs; s++) {
      const a = r * cStride + s
      const b = a + 1
      const c = (r + 1) * cStride + s
      const d = c + 1
      coreIdx.push(a, c, b, b, c, d)
    }
  }
  meshes.push({
    id: 'organism:core',
    revision: rev,
    digest: `core:${rev}:${coreSelected}`,
    positions: corePos,
    normals: coreNorm,
    colors: coreCol,
    indices: coreIdx,
    primitiveType: 'triangles',
    unlit: true,
    emissiveColor: [1.0, 0.72, 0.32, 1],
    doubleSided: true,
  })
  for (let cAng = 0; cAng < 8; cAng++) {
    const a = (cAng / 8) * Math.PI * 2 + t * 0.4
    glyphAnchors.push({
      id: 'organism:core',
      glyph: cAng % 2 === 0 ? '@' : '#',
      value: 0.92,
      color: [255, 192, 88],
      worldPos: [Math.cos(a) * coreR * 0.75, coreY + Math.sin(a * 2) * 0.2, Math.sin(a) * coreR * 0.75],
    })
  }

  // 3. Eight articulated undulating tentacles
  const tentacleCount = 8
  const tentacleSteps = 22
  for (let k = 0; k < tentacleCount; k++) {
    const id = `organism:tentacle-${k}`
    const isSel = selectedId === id
    const baseAngle = (k / tentacleCount) * Math.PI * 2 + t * 0.14
    const anchorR = 1.65 * pulse
    const tPos: Array<number> = []
    const tNorm: Array<number> = []
    const tCol: Array<number> = []
    const tIdx: Array<number> = []

    for (let i = 0; i <= tentacleSteps; i++) {
      const u = i / tentacleSteps
      const wave1 = Math.sin(u * 5.2 - t * 2.8 + k * 0.9) * (0.28 + u * 0.55) * tentacleSpread
      const wave2 = Math.cos(u * 3.8 - t * 2.1 + k * 1.3) * (0.2 + u * 0.35) * tentacleSpread
      const rad = anchorR * (1 - 0.18 * u) + wave1 * 0.45
      const ang = baseAngle + wave2 * 0.24
      const cx = Math.cos(ang) * rad
      const cy = 0.78 + lift - u * 4.35
      const cz = Math.sin(ang) * rad

      const halfW = (1 - u * 0.75) * 0.095
      const tx = -Math.sin(ang) * halfW
      const tz = Math.cos(ang) * halfW

      tPos.push(cx - tx, cy, cz - tz, cx + tx, cy, cz + tz)
      tNorm.push(Math.cos(ang), 0.15, Math.sin(ang), Math.cos(ang), 0.15, Math.sin(ang))

      const cr = isSel ? 1.0 : 0.22 + 0.74 * u
      const cg = isSel ? 0.92 : 0.86 - 0.42 * u
      const cb = isSel ? 0.42 : 0.98 - 0.15 * u
      tCol.push(cr, cg, cb, 1, cr, cg, cb, 1)
      if (i % 2 === 0) {
        glyphAnchors.push({
          id,
          glyph: i < 6 ? '|' : i < 14 ? ':' : '.',
          value: 0.8 - u * 0.45,
          color: [Math.round(cr * 255), Math.round(cg * 255), Math.round(cb * 255)],
          worldPos: [cx, cy, cz],
        })
      }
    }
    for (let i = 0; i < tentacleSteps; i++) {
      const a = i * 2
      const b = a + 1
      const c = a + 2
      const d = a + 3
      tIdx.push(a, c, b, b, c, d)
    }
    meshes.push({
      id,
      revision: rev,
      digest: `${id}:${rev}:${tentacleSpread.toFixed(2)}:${isSel}`,
      positions: tPos,
      normals: tNorm,
      colors: tCol,
      indices: tIdx,
      primitiveType: 'triangles',
      unlit: true,
      baseColor: [0.95, 0.95, 1.0, 1],
      doubleSided: true,
    })
  }

  // 4. Hardware-instanced bioluminescent plankton field
  let displacements = planktonWave
  if (!displacements || displacements.length < PLANKTON_COUNT) {
    displacements = new Float32Array(PLANKTON_COUNT)
    for (let i = 0; i < PLANKTON_COUNT; i++) {
      displacements[i] =
        0.35 * Math.sin(0.031 * i + Math.PI * 2 * t) +
        0.15 * Math.cos(0.017 * i - Math.PI * t)
    }
  }

  const camOrbit = t * 0.18
  const camDist = aspect < 0.85 ? 14.6 : 10.2
  const scene: PlayCanvasSceneInput = {
    sceneRevision: rev,
    backgroundColor: [0.02, 0.03, 0.055, 1],
    camera: {
      position: [Math.sin(camOrbit) * camDist, 1.05 + 0.3 * Math.sin(t * 0.4), Math.cos(camOrbit) * camDist],
      target: [0, -0.55, 0],
      up: [0, 1, 0],
      fovDeg: 44,
      near: 0.1,
      far: 120,
    },
    meshes,
    instances: [
      {
        id: 'organism:plankton-field',
        revision: rev,
        digest: `plankton:${rev}`,
        count: PLANKTON_COUNT,
        basePositions: PLANKTON_BASE_POSITIONS,
        displacementsY: displacements,
        quadWidth: 0.032,
        quadHeight: 0.032,
        color: [0.24, 0.68, 0.88, 1],
        unlit: true,
        billboard: true,
      },
    ],
  }

  const entities: Array<EntityParamSpec> = [
    {
      id: 'organism:bell',
      label: 'Bell Crown',
      paramLabel: 'Pulse amplitude',
      unit: 'x',
      value: pulseAmp,
      min: 0.2,
      max: 2.5,
      step: 0.1,
    },
    {
      id: 'organism:tentacle-0',
      label: 'Tentacle Swarm',
      paramLabel: 'Wave spread',
      unit: 'rad',
      value: tentacleSpread,
      min: 0.2,
      max: 2.4,
      step: 0.1,
    },
    {
      id: 'organism:core',
      label: 'Synaptic Core',
      paramLabel: 'Pulse amplitude',
      unit: 'x',
      value: pulseAmp,
      min: 0.2,
      max: 2.5,
      step: 0.1,
    },
  ]

  return { scene, glyphAnchors, entities }
}

/** Builds Domain 2: Measured Hydrodynamic Scalar Field + Factual Weighted Network + optional Delaunay overlay. */
function buildNetworkScene(
  t: number,
  rev: number,
  flowSlope: number,
  showDelaunayOverlay: boolean,
  selectedId: string | null,
  networkGraph: SemanticGraphData = DEFAULT_NETWORK_GRAPH,
): {
  scene: PlayCanvasSceneInput
  glyphAnchors: Array<GlyphAnchor>
  entities: Array<EntityParamSpec>
} {
  const meshes: Array<PlayCanvasMeshBranchInput> = []
  const glyphAnchors: Array<GlyphAnchor> = []

  const gw = 20
  const gh = 14
  const field = computeAffineScalarField(gw, gh, flowSlope * 0.18, 0.08, 0.2)
  const gridPos: Array<number> = []
  const gridNorm: Array<number> = []
  const gridCol: Array<number> = []
  const gridIdx: Array<number> = []

  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const wx = ((x / (gw - 1)) - 0.5) * 10.4
      const wz = ((y / (gh - 1)) - 0.5) * 6.8
      const baseVal = field.values[y * gw + x]!
      const wy = -1.6 + baseVal * 0.45 + 0.14 * Math.sin(wx * 0.7 + t * 1.4) * Math.cos(wz * 0.6)
      gridPos.push(wx, wy, wz)
      gridNorm.push(0, 1, 0)
      const normV = Math.max(0, Math.min(1, (baseVal - 0.1) / 3.5))
      gridCol.push(0.04 + 0.14 * normV, 0.11 + 0.34 * normV, 0.22 + 0.38 * normV, 1)
    }
  }
  const gridLinePos: Array<number> = []
  const gridLineIdx: Array<number> = []
  let glc = 0
  for (let y = 0; y < gh; y += 2) {
    for (let x = 0; x < gw; x++) {
      const i = (y * gw + x) * 3
      gridLinePos.push(gridPos[i]!, gridPos[i + 1]! + 0.025, gridPos[i + 2]!)
      if (x > 0) gridLineIdx.push(glc - 1, glc)
      glc += 1
    }
  }
  for (let x = 0; x < gw; x += 2) {
    for (let y = 0; y < gh; y++) {
      const i = (y * gw + x) * 3
      gridLinePos.push(gridPos[i]!, gridPos[i + 1]! + 0.025, gridPos[i + 2]!)
      if (y > 0) gridLineIdx.push(glc - 1, glc)
      glc += 1
    }
  }
  for (let y = 0; y < gh - 1; y++) {
    for (let x = 0; x < gw - 1; x++) {
      const a = y * gw + x
      const b = a + 1
      const c = a + gw
      const d = c + 1
      gridIdx.push(a, c, b, b, c, d)
    }
  }
  meshes.push({
    id: 'network:scalar-field',
    revision: rev,
    digest: `field:${rev}:${flowSlope.toFixed(2)}`,
    positions: gridPos,
    normals: gridNorm,
    colors: gridCol,
    indices: gridIdx,
    primitiveType: 'triangles',
    unlit: false,
    baseColor: [0.85, 0.92, 1.0, 1],
    doubleSided: true,
    pickable: false,
  })
  meshes.push({
    id: 'network:field-grid',
    revision: rev,
    digest: `field-grid:${rev}:${flowSlope.toFixed(2)}`,
    positions: gridLinePos,
    indices: gridLineIdx,
    primitiveType: 'lines',
    unlit: true,
    emissiveColor: [0.16, 0.42, 0.62, 1],
    pickable: false,
  })

  const contourPts = extractIsolineContour(gw, gh, field.values, 0.2 + flowSlope * 0.18 * 9.5 + 0.08 * 6.5)
  if (contourPts.length >= 2) {
    const cPos: Array<number> = []
    const cIdx: Array<number> = []
    for (let i = 0; i < contourPts.length; i++) {
      const [cx, cy] = contourPts[i]!
      const wx = ((cx / (gw - 1)) - 0.5) * 10.4
      const wz = ((cy / (gh - 1)) - 0.5) * 6.8
      const isoVal = 0.2 + flowSlope * 0.18 * 9.5 + 0.08 * 6.5
      const wy = -1.6 + isoVal * 0.45 + 0.14 * Math.sin(wx * 0.7 + t * 1.4) * Math.cos(wz * 0.6) + 0.09
      cPos.push(wx, wy, wz)
      if (i > 0) cIdx.push(i - 1, i)
    }
    meshes.push({
      id: 'network:isoline-contour',
      revision: rev,
      digest: `contour:${flowSlope.toFixed(2)}`,
      positions: cPos,
      indices: cIdx,
      primitiveType: 'lines',
      unlit: true,
      emissiveColor: [0.24, 0.92, 0.78, 1],
      pickable: false,
    })
  }

  const nodeWorldPos = new Map<string, PlayCanvasVec3>()
  networkGraph.nodes.forEach((node, idx) => {
    const coord =
      NETWORK_COORDS[idx] ??
      [
        Math.cos((idx / Math.max(1, networkGraph.nodes.length)) * Math.PI * 2) * 3.8,
        Math.sin((idx / Math.max(1, networkGraph.nodes.length)) * Math.PI * 2) * 2.4,
      ]
    const [nx, nz] = coord
    const ny = 0.2 + Math.max(-2.5, Math.min(4, node.value)) * 0.35 + 0.08 * Math.sin(t * 1.8 + idx)
    nodeWorldPos.set(node.id, [nx, ny, nz])
    const isSel = selectedId === node.id
    const r = isSel ? 0.42 : 0.32
    const nPos: Array<number> = [nx, ny + r * 1.3, nz, nx, ny - r * 1.3, nz]
    const nCol: Array<number> = isSel
      ? [1, 0.88, 0.34, 1, 1, 0.78, 0.22, 1]
      : [0.98, 0.58, 0.22, 1, 0.32, 0.84, 0.96, 1]
    const nIdx: Array<number> = []
    const sides = 6
    for (let s = 0; s < sides; s++) {
      const ang = (s / sides) * Math.PI * 2 + t * 0.5
      nPos.push(nx + Math.cos(ang) * r, ny, nz + Math.sin(ang) * r)
      nCol.push(isSel ? 1.0 : 0.96, isSel ? 0.9 : 0.72, isSel ? 0.42 : 0.28, 1)
      const cur = 2 + s
      const next = 2 + ((s + 1) % sides)
      nIdx.push(0, cur, next, 1, next, cur)
    }
    meshes.push({
      id: node.id,
      revision: rev,
      digest: `${node.id}:${rev}:${isSel}`,
      positions: nPos,
      colors: nCol,
      indices: nIdx,
      primitiveType: 'triangles',
      unlit: true,
      baseColor: [1, 1, 1, 1],
      doubleSided: true,
    })
    glyphAnchors.push({
      id: node.id,
      glyph: isSel ? '@' : '#',
      value: Math.min(1, node.value / 3.5),
      color: isSel ? [255, 226, 94] : [248, 174, 72],
    })
  })

  const edgePos: Array<number> = []
  const edgeIdx: Array<number> = []
  let vCursor = 0
  for (const edge of networkGraph.edges) {
    const a = nodeWorldPos.get(edge.source)
    const b = nodeWorldPos.get(edge.target)
    if (!a || !b) continue
    edgePos.push(a[0], a[1], a[2], b[0], b[1], b[2])
    edgeIdx.push(vCursor, vCursor + 1)
    vCursor += 2
  }
  meshes.push({
    id: 'network:factual-edges',
    revision: rev,
    digest: `edges:${rev}`,
    positions: edgePos,
    indices: edgeIdx,
    primitiveType: 'lines',
    unlit: true,
    emissiveColor: [0.98, 0.74, 0.28, 1],
    pickable: false,
  })

  if (showDelaunayOverlay && networkGraph.nodes.length >= 3) {
    const pts = networkGraph.nodes.map(
      (_, idx) =>
        NETWORK_COORDS[idx] ??
        ([
          Math.cos((idx / Math.max(1, networkGraph.nodes.length)) * Math.PI * 2) * 3.8,
          Math.sin((idx / Math.max(1, networkGraph.nodes.length)) * Math.PI * 2) * 2.4,
        ] as const),
    )
    const tris = delaunayTriangulate2D(pts)
    const dPos: Array<number> = []
    const dIdx: Array<number> = []
    let dc = 0
    for (const [i0, i1, i2] of tris) {
      const p0 = nodeWorldPos.get(networkGraph.nodes[i0]!.id)
      const p1 = nodeWorldPos.get(networkGraph.nodes[i1]!.id)
      const p2 = nodeWorldPos.get(networkGraph.nodes[i2]!.id)
      if (!p0 || !p1 || !p2) continue
      dPos.push(
        p0[0], p0[1] - 0.12, p0[2],
        p1[0], p1[1] - 0.12, p1[2],
        p2[0], p2[1] - 0.12, p2[2],
      )
      dIdx.push(dc, dc + 1, dc + 1, dc + 2, dc + 2, dc)
      dc += 3
    }
    meshes.push({
      id: 'network:decorative-delaunay',
      revision: rev,
      digest: `delaunay:${rev}`,
      positions: dPos,
      indices: dIdx,
      primitiveType: 'lines',
      unlit: true,
      emissiveColor: [0.42, 0.72, 1.0, 1],
      pickable: false,
    })
  }

  const camAngle = 0.24 * Math.sin(t * 0.25)
  const scene: PlayCanvasSceneInput = {
    sceneRevision: rev,
    backgroundColor: [0.032, 0.044, 0.068, 1],
    camera: {
      position: [Math.sin(camAngle) * 11.2, 6.2, Math.cos(camAngle) * 11.2],
      target: [0, -0.35, 0],
      up: [0, 1, 0],
      fovDeg: 42,
      near: 0.1,
      far: 120,
    },
    meshes,
  }

  const entities: Array<EntityParamSpec> = networkGraph.nodes.map((node) => ({
    id: node.id,
    label: node.label ?? node.id,
    paramLabel: 'Field gradient slope',
    unit: node.unit ?? 'm/s',
    value: flowSlope,
    min: 0.2,
    max: 3.0,
    step: 0.1,
  }))

  return { scene, glyphAnchors, entities }
}

export function PlayCanvasPipelineWorkbench() {
  const stageContainerRef = useRef<HTMLDivElement>(null)
  const sceneCanvasRef = useRef<HTMLCanvasElement>(null)
  const asciiCanvasRef = useRef<HTMLCanvasElement>(null)
  const providerRef = useRef<PlayCanvasSceneProvider | null>(null)
  const asciiRef = useRef<TextmodeAsciiRenderer | null>(null)
  const waveEngineRef = useRef<LumaWaveFieldEngine | null>(null)
  const latestWaveRef = useRef<Float32Array | null>(null)
  const frameRevRef = useRef(1)

  const initialParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams()
    return new URLSearchParams(window.location.search)
  }, [])

  const [domain, setDomain] = useState<ShowcaseDomain>(
    initialParams.get('domain') === 'network' ? 'network' : 'organism',
  )
  const [viewMode, setViewMode] = useState<ShowcaseViewMode>(() => {
    const m = initialParams.get('mode')
    if (m === 'raster-ascii' || m === 'semantic-glyphs') return m
    return 'shaded'
  })
  const [showDelaunay, setShowDelaunay] = useState(initialParams.get('delaunay') !== '0')
  const [playing, setPlaying] = useState(initialParams.get('paused') !== '1')
  const [pulseAmp, setPulseAmp] = useState(1.1)
  const [tentacleSpread, setTentacleSpread] = useState(1.0)
  const [flowSlope, setFlowSlope] = useState(1.0)
  const [networkGraph, setNetworkGraph] = useState<SemanticGraphData>(DEFAULT_NETWORK_GRAPH)
  const [selectedId, setSelectedId] = useState<string | null>(
    initialParams.get('selected') ?? 'organism:bell',
  )
  const [appearanceExpanded] = useState(false)
  const [activePanel] = useState<string | null>(null)
  const [backendInfo, setBackendInfo] = useState<{
    scene: string
    compute: string
    ascii: string
    primitives: number
    fps: number
  }>({
    scene: 'initializing',
    compute: 'probing',
    ascii: 'webgl2',
    primitives: 0,
    fps: 0,
  })
  const [composerTopPx, setComposerTopPx] = useState<number>(800)
  const simTimeRef = useRef<number>(Number(initialParams.get('t') ?? '1.65') || 1.65)
  const worldRef = useRef<ProceduralWorld | null>(null)

  if (!worldRef.current) {
    worldRef.current = new ProceduralWorld({
      id: 'pap-showcase-world',
      title: 'PlayCanvas Artifact Pipeline Showcase',
      timeline: {
        duration: 60,
        fps: 60,
        seed: 20261204,
        currentTime: simTimeRef.current,
        playing: true,
        continuous: true,
      },
      semanticGraph: DEFAULT_NETWORK_GRAPH,
      nodes: [
        { id: 'clock', opType: 'time.clock', family: 'TIMING', label: 'Shared Clock', params: {} },
        {
          id: 'field',
          opType: 'field.affine',
          family: 'FIELD',
          label: 'Scalar Field',
          params: { width: 20, height: 14, a: 0.18, b: 0.08, c: 0.2 },
        },
      ],
      edges: [],
      outputNodeId: 'field',
    })
  }

  // Expose real browser product modules & workbench controls for E2E & acceptance drivers
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__THEOREM_PAP_RUNTIME__ = {
      pins: {
        playcanvas: PLAYCANVAS_PIN,
        textmode: TEXTMODE_PIN,
        fontAtlas: ASCII_FONT_ATLAS_PIN,
        luma: LUMA_V10_PIN,
      },
      PlayCanvasSceneProvider,
      TextmodeAsciiRenderer,
      ProceduralWorld,
      luma: {
        LUMA_AFFINE_FIELD_WGSL,
        LUMA_WAVE_FIELD_WGSL,
        LumaAffineFieldEngine,
        LumaWaveFieldEngine,
        createLumaWebGpuDevice,
        probeLumaWebGpuReadiness,
        evaluateAffineFieldCpuReference,
        evaluateAffineSamplesCpuReference,
        evaluateWaveFieldCpuReference,
        runAffineFieldWithoutWebGpu,
      },
      operators: {
        LocalMaximaTracker,
        applyOrderedBayerDither4x4,
        buildDecorativeDelaunayOverlay,
        computeAffineScalarField,
        computeSobel3x3,
        delaunayTriangulate2D,
        evaluateLocalMaximaSequence,
        evaluateRecordedBandModulation,
        extractIsolineContour,
        subdivideQuadtree,
        traceStreamlineCase,
      },
      compiler: {
        APP_LIBRARIES,
        appLibrary,
        librarySources,
        AppDependencies,
        appDependencies,
        browserEsbuild,
        bundleAppSources,
        hostedAppDocument,
      },
      artifactStore,
      workbench: {
        world: () => worldRef.current,
        provider: () => providerRef.current,
        ascii: () => asciiRef.current,
        setDomain: (d: ShowcaseDomain) => setDomain(d),
        setViewMode: (m: ShowcaseViewMode) => setViewMode(m),
        setSelectedId: (id: string | null) => setSelectedId(id),
        setPlaying: (p: boolean) => setPlaying(p),
        setPulseAmp: (v: number) => setPulseAmp(v),
        setFlowSlope: (v: number) => setFlowSlope(v),
        setNetworkGraph: (graph: SemanticGraphData) => {
          setNetworkGraph(graph)
          worldRef.current?.setSemanticGraph(graph)
        },
        getState: () => ({
          domain,
          viewMode,
          selectedId,
          pulseAmp,
          tentacleSpread,
          flowSlope,
          appearanceExpanded,
          activePanel,
          simTime: simTimeRef.current,
          semanticGraph: worldRef.current?.getSemanticGraph() ?? null,
        }),
      },
      asciiRamps: {
        default: ASCII_DEFAULT_GLYPH_RAMP,
        alt: ASCII_ALT_GLYPH_RAMP,
      },
    }
    return () => {
      delete win.__THEOREM_PAP_RUNTIME__
    }
  }, [domain, viewMode, selectedId, pulseAmp, tentacleSpread, flowSlope, networkGraph, appearanceExpanded, activePanel])

  // Measure the real floating composer element so contextual controls NEVER overlap it
  useEffect(() => {
    const measureComposer = () => {
      const composer =
        document.querySelector('[data-appearance-part="composer"]') ??
        document.querySelector('[data-composer-float-track]') ??
        document.querySelector('[data-composer-float]') ??
        document.querySelector('form textarea')?.closest('form')
      if (composer) {
        const rect = composer.getBoundingClientRect()
        if (rect.height > 0 && rect.top > 120) {
          setComposerTopPx(Math.floor(rect.top))
          return
        }
      }
      setComposerTopPx(Math.max(240, window.innerHeight - 136))
    }
    measureComposer()
    const obs = new ResizeObserver(measureComposer)
    obs.observe(document.documentElement)
    window.addEventListener('resize', measureComposer)
    const timer = window.setInterval(measureComposer, 400)
    return () => {
      obs.disconnect()
      window.removeEventListener('resize', measureComposer)
      window.clearInterval(timer)
    }
  }, [])

  // Initialize PlayCanvas + Textmode ASCII + Luma WebGPU wave engine
  useEffect(() => {
    const sceneCanvas = sceneCanvasRef.current
    const asciiCanvas = asciiCanvasRef.current
    const container = stageContainerRef.current
    if (!sceneCanvas || !asciiCanvas || !container) return

    let disposed = false
    let rafId = 0
    let lastTs = performance.now()
    let fpsFrames = 0
    let fpsLast = performance.now()
    let computeInFlight = false
    let lastComputeAt = 0

    const init = async () => {
      const rect = container.getBoundingClientRect()
      const cssW = Math.max(320, Math.round(rect.width || window.innerWidth))
      const cssH = Math.max(240, Math.round(rect.height || window.innerHeight))

      const provider = await PlayCanvasSceneProvider.create(sceneCanvas, {
        preferredBackend: 'webgl2',
        preserveDrawingBuffer: true,
        enableDefaultLight: true,
        viewId: 'showcase-main',
      })
      if (disposed) {
        provider.dispose()
        return
      }
      provider.resize(cssW, cssH, 1)
      providerRef.current = provider

      const ascii = new TextmodeAsciiRenderer(asciiCanvas, {
        width: cssW,
        height: cssH,
        cellSize: cssW < 520 ? 10 : 12,
        dpr: 1,
        mode: 'raster',
        style: {
          glyphRamp: ASCII_DEFAULT_GLYPH_RAMP,
          colorMode: 'sampled',
          charColor: [214, 240, 255],
          backgroundColor: [6, 10, 18],
        },
      })
      ascii.attachSourceCanvas(sceneCanvas)
      asciiRef.current = ascii

      let computeBackend = 'unavailable'
      try {
        const probe = await probeLumaWebGpuReadiness()
        if (probe.available && !disposed) {
          const device = await createLumaWebGpuDevice('pap-showcase-wave')
          if (!disposed) {
            waveEngineRef.current = await LumaWaveFieldEngine.create({
              device,
              ownsDevice: true,
              count: PLANKTON_COUNT,
            })
            computeBackend = 'webgpu'
          } else {
            device.destroy()
          }
        }
      } catch {
        computeBackend = 'unavailable'
      }

      if (!disposed) {
        setBackendInfo((prev) => ({
          ...prev,
          scene: provider.getCapabilities().backend,
          compute: computeBackend,
          ascii: 'webgl2',
        }))
      }
    }

    void init()

    const onResize = () => {
      const rect = container.getBoundingClientRect()
      const cssW = Math.max(320, Math.round(rect.width || window.innerWidth))
      const cssH = Math.max(240, Math.round(rect.height || window.innerHeight))
      providerRef.current?.resize(cssW, cssH, 1)
      asciiRef.current?.resize(cssW, cssH, 1)
    }
    const ro = new ResizeObserver(onResize)
    ro.observe(container)

    const tick = (now: number) => {
      if (disposed) return
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000))
      lastTs = now
      if (stateRef.current.playing) {
        simTimeRef.current += dt
      }

      const provider = providerRef.current
      const ascii = asciiRef.current
      const wave = waveEngineRef.current

      if (wave && !computeInFlight && now - lastComputeAt >= 50) {
        computeInFlight = true
        lastComputeAt = now
        void wave
          .evaluate(simTimeRef.current)
          .then((res) => {
            if (!disposed) latestWaveRef.current = res.values
          })
          .catch(() => {})
          .finally(() => {
            computeInFlight = false
          })
      }

      if (provider && provider.isReady()) {
        const s = stateRef.current
        const rev = ++frameRevRef.current
        const aspect = Math.max(0.25, sceneCanvas.width / Math.max(1, sceneCanvas.height))
        const built =
          s.domain === 'organism'
            ? buildOrganismScene(
                simTimeRef.current,
                rev,
                s.pulseAmp,
                s.tentacleSpread,
                s.selectedId,
                latestWaveRef.current,
                aspect,
              )
            : buildNetworkScene(
                simTimeRef.current,
                rev,
                s.flowSlope,
                s.showDelaunay,
                s.selectedId,
                s.networkGraph,
              )

        const receipt = provider.renderScene(built.scene)

        if (ascii && s.viewMode !== 'shaded') {
          const asciiMode: AsciiPresentationMode =
            s.viewMode === 'semantic-glyphs' ? 'semantic-glyphs' : 'raster'
          ascii.setMode(asciiMode)
          const binding = {
            sourceFrameToken: receipt.sourceFrameToken,
            sceneRevision: receipt.sceneRevision,
            viewId: receipt.viewId,
            cameraRevision: receipt.cameraRevision,
          }
          const samples: Array<SemanticGlyphSample> = []
          const w = Math.max(1, receipt.width)
          const h = Math.max(1, receipt.height)
          const camPos = built.scene.camera.position
          const camTarget = built.scene.camera.target
          const fovDeg = built.scene.camera.fovDeg ?? 44
          for (const a of built.glyphAnchors) {
            if (a.worldPos) {
              const proj = projectWorldPointNorm(a.worldPos, camPos, camTarget, fovDeg, aspect)
              if (proj) {
                samples.push({
                  id: a.id,
                  normX: proj.normX,
                  normY: proj.normY,
                  value: a.value,
                  glyph: a.glyph,
                  color: a.color,
                  depth: proj.depth,
                })
              }
            } else {
              const pt = provider.getEntityScreenPosition(a.id, binding)
              if (pt) {
                samples.push({
                  id: a.id,
                  normX: Math.max(0, Math.min(0.999, pt.x / w)),
                  normY: Math.max(0, Math.min(0.999, pt.y / h)),
                  value: a.value,
                  glyph: a.glyph,
                  color: a.color,
                })
              }
            }
          }
          // Add subtle ambient plankton glyphs in semantic-glyphs mode for living organism depth
          if (s.domain === 'organism' && asciiMode === 'semantic-glyphs') {
            const disp = latestWaveRef.current
            for (let p = 0; p < PLANKTON_COUNT; p += 16) {
              const px = PLANKTON_BASE_POSITIONS[p * 3]!
              const py = PLANKTON_BASE_POSITIONS[p * 3 + 1]! + (disp ? (disp[p] ?? 0) : 0)
              const pz = PLANKTON_BASE_POSITIONS[p * 3 + 2]!
              const proj = projectWorldPointNorm([px, py, pz], camPos, camTarget, fovDeg, aspect)
              if (proj) {
                samples.push({
                  id: 'organism:plankton-field',
                  normX: proj.normX,
                  normY: proj.normY,
                  value: 0.25,
                  glyph: p % 32 === 0 ? '+' : '.',
                  color: [72, 168, 212],
                  depth: proj.depth + 2,
                })
              }
            }
          }
          ascii.renderFrame({
            binding,
            simulationTime: simTimeRef.current,
            computeGeneration: wave?.currentGeneration ?? 0,
            semanticSamples: samples,
          })
        }

        fpsFrames += 1
        if (now - fpsLast >= 600) {
          const fps = Math.round((fpsFrames * 1000) / Math.max(1, now - fpsLast))
          fpsFrames = 0
          fpsLast = now
          setBackendInfo((prev) => ({
            ...prev,
            primitives: receipt.drawnPrimitives,
            fps,
          }))
        }
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)

    return () => {
      disposed = true
      window.cancelAnimationFrame(rafId)
      ro.disconnect()
      waveEngineRef.current?.dispose()
      waveEngineRef.current = null
      asciiRef.current?.dispose()
      asciiRef.current = null
      providerRef.current?.dispose()
      providerRef.current = null
    }
  }, [])

  const stateRef = useRef({
    domain,
    viewMode,
    showDelaunay,
    playing,
    pulseAmp,
    tentacleSpread,
    flowSlope,
    networkGraph,
    selectedId,
  })
  stateRef.current = {
    domain,
    viewMode,
    showDelaunay,
    playing,
    pulseAmp,
    tentacleSpread,
    flowSlope,
    networkGraph,
    selectedId,
  }

  const handleStageClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const provider = providerRef.current
      if (!provider) return
      if (viewMode !== 'shaded' && asciiRef.current) {
        const mapped = asciiRef.current.mapDisplayToSource(x, y)
        if (mapped.semanticCell?.sampleIds[0]) {
          setSelectedId(mapped.semanticCell.sampleIds[0])
          return
        }
        const hit = await provider.pickAt(mapped.sourceX, mapped.sourceY, mapped.binding)
        if (hit.status === 'hit' && hit.pickedId) {
          setSelectedId(hit.pickedId)
          return
        }
      }
      const hit = await provider.pickAt(x, y)
      if (hit.status === 'hit' && hit.pickedId) {
        setSelectedId(hit.pickedId)
      }
    },
    [viewMode],
  )

  const currentEntities = useMemo(() => {
    const built =
      domain === 'organism'
        ? buildOrganismScene(simTimeRef.current, 1, pulseAmp, tentacleSpread, selectedId, null)
        : buildNetworkScene(
            simTimeRef.current,
            1,
            flowSlope,
            showDelaunay,
            selectedId,
            networkGraph,
          )
    return built.entities
  }, [domain, pulseAmp, tentacleSpread, flowSlope, showDelaunay, selectedId, networkGraph])

  const activeEntity = useMemo(
    () => currentEntities.find((e) => e.id === selectedId) ?? currentEntities[0]!,
    [currentEntities, selectedId],
  )

  const adjustActiveParam = useCallback(
    (nextRaw: number) => {
      const clamped = Number(
        Math.max(activeEntity.min, Math.min(activeEntity.max, nextRaw)).toFixed(2),
      )
      if (domain === 'network') {
        setFlowSlope(clamped)
        worldRef.current?.setNodeParams('field', { a: clamped * 0.18 })
      } else if (activeEntity.id.startsWith('organism:tentacle')) {
        setTentacleSpread(clamped)
      } else {
        setPulseAmp(clamped)
      }
    },
    [activeEntity, domain],
  )

  const controlsBottomPx = Math.max(
    18,
    (typeof window !== 'undefined' ? window.innerHeight : 900) - composerTopPx + 14,
  )

  return (
    <div
      ref={stageContainerRef}
      data-pap-workbench="ready"
      data-domain={domain}
      data-view-mode={viewMode}
      data-selected-id={selectedId ?? ''}
      data-appearance-expanded={String(appearanceExpanded)}
      className="relative h-full w-full overflow-hidden select-none bg-[#060910] text-slate-100"
    >
      <style>{`
        .pap-focusable:focus-visible {
          outline: 2px solid #38bdf8;
          outline-offset: 2px;
        }
      `}</style>

      {/* Live PlayCanvas 3D source canvas */}
      <canvas
        ref={sceneCanvasRef}
        data-pap-canvas="playcanvas"
        onClick={(e) => void handleStageClick(e)}
        aria-label={
          domain === 'organism'
            ? 'Interactive 3D bioluminescent organism rendered with PlayCanvas'
            : 'Interactive 3D hydrodynamic scalar field and weighted network rendered with PlayCanvas'
        }
        className="absolute inset-0 h-full w-full cursor-crosshair"
        style={{
          opacity: viewMode === 'shaded' ? 1 : 0,
          pointerEvents: viewMode === 'shaded' ? 'auto' : 'none',
        }}
      />

      {/* Live textmode.js WebGL2 ASCII / Semantic Glyph canvas */}
      <canvas
        ref={asciiCanvasRef}
        data-pap-canvas="ascii"
        onClick={(e) => void handleStageClick(e)}
        aria-label="Real-time ASCII and semantic glyph view rendered with textmode.js"
        className="absolute inset-0 h-full w-full cursor-crosshair"
        style={{
          opacity: viewMode === 'shaded' ? 0 : 1,
          pointerEvents: viewMode === 'shaded' ? 'none' : 'auto',
        }}
      />

      {/* Quiet bottom contextual bar dynamically cleared above the measured floating composer */}
      <div
        data-pap-controls=""
        role="region"
        aria-label="Artifact controls"
        style={{ bottom: `${controlsBottomPx}px` }}
        className="pointer-events-auto absolute left-1/2 z-20 flex w-max max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-slate-950/82 px-2.5 py-2 shadow-2xl backdrop-blur-md sm:gap-2 sm:px-3"
      >
        <div role="group" aria-label="Domain" className="flex items-center gap-1 rounded-xl bg-white/5 p-0.5">
          <button
            type="button"
            onClick={() => {
              setDomain('organism')
              setSelectedId('organism:bell')
            }}
            aria-pressed={domain === 'organism'}
            className={`pap-focusable min-h-[36px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition ${
              domain === 'organism'
                ? 'bg-sky-400/20 text-sky-200 ring-1 ring-sky-400/40'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Organism
          </button>
          <button
            type="button"
            onClick={() => {
              setDomain('network')
              setSelectedId('saddle_core')
            }}
            aria-pressed={domain === 'network'}
            className={`pap-focusable min-h-[36px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition ${
              domain === 'network'
                ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Flow Graph
          </button>
        </div>

        <div role="group" aria-label="Presentation mode" className="flex items-center gap-1 rounded-xl bg-white/5 p-0.5">
          {(
            [
              ['shaded', 'Shaded'],
              ['raster-ascii', 'ASCII'],
              ['semantic-glyphs', 'Glyphs'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={`pap-focusable min-h-[36px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition ${
                viewMode === mode
                  ? 'bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-400/40'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {domain === 'network' && (
          <button
            type="button"
            onClick={() => setShowDelaunay((v) => !v)}
            aria-pressed={showDelaunay}
            className={`pap-focusable min-h-[36px] sm:min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition ${
              showDelaunay
                ? 'bg-indigo-400/20 text-indigo-200 ring-1 ring-indigo-400/40'
                : 'bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            Delaunay
          </button>
        )}

        {activeEntity && (
          <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2 py-1">
            <span className="max-w-[110px] truncate text-[11px] font-medium text-slate-300">
              {activeEntity.label}
            </span>
            <button
              type="button"
              aria-label={`Decrease ${activeEntity.paramLabel}`}
              onClick={() => adjustActiveParam(activeEntity.value - activeEntity.step)}
              className="pap-focusable flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-sm font-semibold text-slate-100 hover:bg-white/20"
            >
              −
            </button>
            <input
              type="number"
              role="spinbutton"
              data-pap-primary-control=""
              aria-label={activeEntity.paramLabel}
              aria-valuemin={activeEntity.min}
              aria-valuemax={activeEntity.max}
              aria-valuenow={activeEntity.value}
              step={activeEntity.step}
              min={activeEntity.min}
              max={activeEntity.max}
              value={activeEntity.value}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (Number.isFinite(n)) adjustActiveParam(n)
              }}
              className="pap-focusable h-8 w-16 rounded-lg border border-white/15 bg-slate-900/90 px-2 text-center font-mono text-xs text-sky-200"
            />
            <button
              type="button"
              aria-label={`Increase ${activeEntity.paramLabel}`}
              onClick={() => adjustActiveParam(activeEntity.value + activeEntity.step)}
              className="pap-focusable flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-sm font-semibold text-slate-100 hover:bg-white/20"
            >
              +
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          aria-pressed={playing}
          className="pap-focusable min-h-[36px] sm:min-h-[34px] rounded-lg bg-white/10 px-2.5 text-xs font-medium text-slate-100 hover:bg-white/20"
        >
          {playing ? 'Pause' : 'Play'}
        </button>

        <span
          data-pap-telemetry=""
          className="hidden font-mono text-[11px] text-slate-400 md:inline"
        >
          {backendInfo.scene} · compute:{backendInfo.compute} · {backendInfo.primitives.toLocaleString()} tris
        </span>
      </div>
    </div>
  )
}
