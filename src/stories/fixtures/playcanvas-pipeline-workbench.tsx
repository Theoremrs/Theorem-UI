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
 *  - Quiet, uncluttered bottom contextual bar (presentation mode, selected-entity
 *    parameter stepper, playback, collapsible Execution Terminal drawer toggle),
 *    with subtle top-left domain switcher and contextual Semantic Element Inspector.
 *  - Appearance and Live Execution Terminal closed by default (`activePanel === null`).
 *  - Dynamic composer clearance at both desktop (1440x900) and phone (390x844),
 *    native keyboard operation (`ArrowUp`/`ArrowDown`), accessible roles/names,
 *    generous touch targets on compact screens, and high-contrast `:focus-visible`.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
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
  ProceduralPlayCanvasRenderer,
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
import { createPatch } from 'diff'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import { liftedFrame } from '@/components/assistant-ui/elements/surfaces'
import { TerminalScreen } from '@/components/terminal/terminal-screen'
import { diffLines, highlightLines } from '@/components/terminal/terminal-code'
import type { DiffLine } from '@/components/terminal/terminal-code'
import { StandbySwapController } from '@/components/blocks/standby-swap-controller'
import { APP_LIBRARIES, appLibrary } from '@/lib/blocks/app-libraries'
import { librarySources } from '@/lib/blocks/app-library-sources'
import { AppDependencies, appDependencies } from '@/lib/blocks/app-dependencies'
import { APP_OPERATIONS } from '@/lib/blocks/app-operations'
import { BridgeDenied, createAuthoritativeHost } from '@/lib/blocks/bridge'
import { browserEsbuild, bundleAppSources } from '@/lib/blocks/export'
import { hostedAppDocument } from '@/lib/blocks/hosted-app'
import { INTERFACE_RECORDS } from '@/lib/artifacts/capabilities/records'
import { libraryDeclarations } from '@/lib/blocks/check/theorem-app.generated'
import { artifactStore } from '@/lib/theorem/artifact-store'

export type ShowcaseDomain = 'organism' | 'network'
export type ShowcaseViewMode = 'shaded' | 'raster-ascii' | 'semantic-glyphs'
export type TerminalPresentationTab = 'source' | 'execution' | 'output'

interface EntityParamSpec {
  readonly id: string
  readonly label: string
  readonly role: string
  readonly paramLabel: string
  readonly reading: string
  readonly provenance: string
  readonly unit: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
}

interface PickedGlyphDetails {
  readonly id: string
  readonly col: number
  readonly row: number
  readonly glyph: string
  readonly frameToken: string
}

interface ArtifactCodePatch {
  readonly id: number
  readonly filePath: string
  readonly diff: ReadonlyArray<DiffLine>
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

function buildArtifactSourceCode(params: {
  domain: ShowcaseDomain
  viewMode: ShowcaseViewMode
  pulseAmp: number
  tentacleSpread: number
  flowSlope: number
  showDelaunay: boolean
  playing: boolean
  selectedId: string | null
}): { filePath: string; source: string } {
  const { domain, viewMode, pulseAmp, tentacleSpread, flowSlope, showDelaunay, playing, selectedId } =
    params
  if (domain === 'network') {
    return {
      filePath: 'artifact/hydrodynamic-flow.tsx',
      source: [
        `export const flowArtifact = {`,
        `  presentation: '${viewMode}',`,
        `  playing: ${String(playing)},`,
        `  selectedEntity: '${selectedId ?? 'saddle_core'}',`,
        `  field: { slope: ${flowSlope.toFixed(2)}, isoline: 0.42 },`,
        `  decorativeDelaunay: ${String(showDelaunay)},`,
        `  semanticGraph: { nodes: 6, edges: 7, unit: 'm/s' },`,
        `}`,
      ].join('\n'),
    }
  }
  return {
    filePath: 'artifact/medusoid.tsx',
    source: [
      `export const medusoidArtifact = {`,
      `  presentation: '${viewMode}',`,
      `  playing: ${String(playing)},`,
      `  selectedEntity: '${selectedId ?? 'organism:bell'}',`,
      `  organism: {`,
      `    pulseAmp: ${pulseAmp.toFixed(2)},`,
      `    tentacleSpread: ${tentacleSpread.toFixed(2)},`,
      `    planktonInstances: ${PLANKTON_COUNT},`,
      `  },`,
      `}`,
    ].join('\n'),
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

      // Structural continuity in Semantic Glyphs mode:
      // - Every latitude along 8 meridional ribs (s % 4 === 0)
      // - Continuous scalloped bell margin ring (r === rings, every s)
      // - Continuous upper & mid contour rings (r === 4, 9, every 2nd s)
      const isMeridian = s < segs && s % 4 === 0
      const isMargin = r === rings && s < segs
      const isContour = (r === 2 || r === 5 || r === 9 || r === 12) && s < segs && s % 2 === 0
      if (isMeridian || isMargin || isContour) {
        const gChar = isMargin
          ? '='
          : r <= 2
            ? '@'
            : r <= 6
              ? '#'
              : r <= 10
                ? '%'
                : '*'
        const selBoost = bellSelected ? 1.18 : 1.0
        glyphAnchors.push({
          id: 'organism:bell',
          glyph: gChar,
          value: 0.55 + 0.4 * (1 - v * 0.4),
          color: [
            Math.round(Math.min(255, (bellSelected ? 0.44 + 0.56 * rimBand : 0.22 + 0.68 * rimBand) * 255 * selBoost)),
            Math.round(Math.min(255, (0.76 + 0.2 * glow) * 255)),
            Math.round(Math.min(255, (0.98 - 0.12 * rimBand) * 255)),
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
  // Dense luminous golden cluster for Synaptic Core in Semantic Glyphs view
  glyphAnchors.push({
    id: 'organism:core',
    glyph: '@',
    value: 0.98,
    color: coreSelected ? [255, 242, 148] : [255, 206, 98],
    worldPos: [0, coreY, 0],
  })
  for (let cLat = -1; cLat <= 1; cLat++) {
    const yOff = cLat * coreR * 0.55
    const rRing = coreR * (cLat === 0 ? 0.85 : 0.58)
    const count = cLat === 0 ? 12 : 8
    for (let cAng = 0; cAng < count; cAng++) {
      const a = (cAng / count) * Math.PI * 2 + t * 0.4
      glyphAnchors.push({
        id: 'organism:core',
        glyph: cLat === 0 ? (cAng % 2 === 0 ? '@' : '#') : '*',
        value: 0.92,
        color: coreSelected ? [255, 238, 136] : [255, 194, 88],
        worldPos: [Math.cos(a) * rRing, coreY + yOff, Math.sin(a) * rRing],
      })
    }
  }

  // 3. Eight articulated undulating tentacles
  const tentacleCount = 8
  const tentacleSteps = 26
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

      // Continuous tentacle spine at EVERY step for clear silhouette continuity in Semantic Glyphs
      glyphAnchors.push({
        id,
        glyph: i < 5 ? '|' : i < 13 ? ':' : i < 21 ? '-' : '.',
        value: 0.84 - u * 0.48,
        color: isSel
          ? [255, 228, 102]
          : [Math.round(cr * 255), Math.round(cg * 255), Math.round(cb * 255)],
        worldPos: [cx, cy, cz],
      })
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

  const bellRadius = (2.35 * pulse).toFixed(2)
  const coreRadius = coreR.toFixed(2)
  const entities: Array<EntityParamSpec> = [
    {
      id: 'organism:bell',
      label: 'Bell Crown',
      role: 'Primary Medusoid Dome · 14×32 mesh',
      paramLabel: 'Pulse amplitude',
      reading: `pulse ${pulseAmp.toFixed(2)}x · radius ${bellRadius} m`,
      provenance: 'procedural/medusoid-bell',
      unit: 'x',
      value: pulseAmp,
      min: 0.2,
      max: 2.5,
      step: 0.1,
    },
    {
      id: 'organism:core',
      label: 'Synaptic Core',
      role: 'Central Bio-Oscillator · 8×16 core',
      paramLabel: 'Pulse amplitude',
      reading: `radius ${coreRadius} m · phase ${(t * 3.1).toFixed(1)} rad`,
      provenance: 'procedural/medusoid-core',
      unit: 'x',
      value: pulseAmp,
      min: 0.2,
      max: 2.5,
      step: 0.1,
    },
    ...Array.from({ length: tentacleCount }, (_, k): EntityParamSpec => ({
      id: `organism:tentacle-${k}`,
      label: k === 0 ? 'Tentacle Swarm' : `Tentacle #${k}`,
      role: `Articulated Filament ${k + 1}/${tentacleCount} · 26 segs`,
      paramLabel: 'Wave spread',
      reading: `spread ${tentacleSpread.toFixed(2)} rad · length 4.35 m`,
      provenance: `procedural/tentacle-${k}`,
      unit: 'rad',
      value: tentacleSpread,
      min: 0.2,
      max: 2.4,
      step: 0.1,
    })),
    {
      id: 'organism:plankton-field',
      label: 'Plankton Field',
      role: `WebGPU Wave Field · ${PLANKTON_COUNT.toLocaleString()} instances`,
      paramLabel: 'Pulse amplitude',
      reading: `${PLANKTON_COUNT.toLocaleString()} instanced quads · WGSL wave`,
      provenance: 'compute/@theorem/luma-v10',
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
      if (x % 2 === 0 && y % 2 === 0) {
        glyphAnchors.push({
          id: 'network:scalar-field',
          glyph: normV > 0.65 ? '+' : normV > 0.35 ? ':' : '.',
          value: normV,
          color: [48 + Math.round(normV * 64), 120 + Math.round(normV * 88), 165 + Math.round(normV * 70)],
          worldPos: [wx, wy, wz],
        })
      }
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
      glyphAnchors.push({
        id: 'network:isoline-contour',
        glyph: '=',
        value: 0.75,
        color: [68, 236, 198],
        worldPos: [wx, wy, wz],
      })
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
      value: Math.min(1, Math.max(0.2, node.value / 3.5)),
      color: isSel ? [255, 226, 94] : [248, 174, 72],
      worldPos: [nx, ny, nz],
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
    // Sample factual directed links into semantic glyphs along the chord
    for (let s = 1; s <= 4; s++) {
      const f = s / 5
      glyphAnchors.push({
        id: edge.source,
        glyph: '-',
        value: 0.5,
        color: [244, 186, 84],
        worldPos: [
          a[0] + (b[0] - a[0]) * f,
          a[1] + (b[1] - a[1]) * f,
          a[2] + (b[2] - a[2]) * f,
        ],
      })
    }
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

  const entities: Array<EntityParamSpec> = networkGraph.nodes.map((node) => {
    const degree = networkGraph.edges.filter(
      (e) => e.source === node.id || e.target === node.id,
    ).length
    return {
      id: node.id,
      label: node.label ?? node.id,
      role: `Weighted Flow Node · degree ${degree}`,
      paramLabel: 'Field gradient slope',
      reading: `${node.value.toFixed(2)} ${node.unit ?? 'm/s'} · slope ${flowSlope.toFixed(1)}`,
      provenance: node.provenance ?? 'semantic-graph/measured',
      unit: node.unit ?? 'm/s',
      value: flowSlope,
      min: 0.2,
      max: 3.0,
      step: 0.1,
    }
  })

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
  const patchSeqRef = useRef(0)
  const pickedGlyphRef = useRef<PickedGlyphDetails | null>(null)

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
  const [playing, setPlaying] = useState(() => {
    if (initialParams.get('paused') === '1') return false
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return false
    }
    return true
  })
  const [computeBackendStatus, setComputeBackendStatus] = useState<string>('probing-webgpu')
  const mobileOverflowPopoverId = `pap-mobile-more-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setPlaying(false)
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])
  const [pulseAmp, setPulseAmp] = useState(1.1)
  const [tentacleSpread, setTentacleSpread] = useState(1.0)
  const [flowSlope, setFlowSlope] = useState(1.0)
  const [networkGraph, setNetworkGraph] = useState<SemanticGraphData>(DEFAULT_NETWORK_GRAPH)
  const [selectedId, setSelectedId] = useState<string | null>(
    initialParams.get('selected') ?? 'organism:bell',
  )
  const [userInteractedSelection, setUserInteractedSelection] = useState(
    initialParams.get('inspect') === '1',
  )
  const terminalHostId = `pap-bottom-terminal-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const [pickedGlyph, setPickedGlyph] = useState<PickedGlyphDetails | null>(null)
  const [terminalOpen, setTerminalOpen] = useState<boolean>(() => {
    const t = initialParams.get('terminal')
    return t === '1' || t === 'open' || t === 'construction' || t === 'peek'
  })
  const [terminalTab, setTerminalTab] = useState<TerminalPresentationTab>(() => {
    const tab = initialParams.get('terminalTab')
    if (tab === 'execution' || tab === 'output') return tab
    return 'source'
  })
  const [terminalHeightPx, setTerminalHeightPx] = useState<number>(() =>
    Math.round((typeof window !== 'undefined' ? window.innerHeight : 900) * 0.34),
  )
  const [isResizingTerminal, setIsResizingTerminal] = useState(false)
  const resizeOriginRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const [appearanceExpanded, setAppearanceExpanded] = useState(false)
  const [asciiRampMode, setAsciiRampMode] = useState<'default' | 'alt'>('default')
  const [asciiColorMode, setAsciiColorMode] = useState<'sampled' | 'fixed'>('sampled')
  const activePanel: string | null = terminalOpen ? 'terminal' : null

  const [asciiGridSize, setAsciiGridSize] = useState<{ cols: number; rows: number }>({
    cols: 0,
    rows: 0,
  })
  const [liveWaveGen, setLiveWaveGen] = useState<number>(0)
  const [stageReady, setStageReady] = useState<boolean>(false)
  const simTimeRef = useRef<number>(Number(initialParams.get('t') ?? '1.65') || 1.65)
  const worldRef = useRef<ProceduralWorld | null>(null)

  const currentArtifact = useMemo(
    () =>
      buildArtifactSourceCode({
        domain,
        viewMode,
        pulseAmp,
        tentacleSpread,
        flowSlope,
        showDelaunay,
        playing,
        selectedId,
      }),
    [domain, viewMode, pulseAmp, tentacleSpread, flowSlope, showDelaunay, playing, selectedId],
  )
  const prevArtifactRef = useRef(currentArtifact)
  const [codePatches, setCodePatches] = useState<ReadonlyArray<ArtifactCodePatch>>([])

  useEffect(() => {
    const prev = prevArtifactRef.current
    if (prev.filePath !== currentArtifact.filePath) {
      prevArtifactRef.current = currentArtifact
      setCodePatches([])
      return
    }
    if (prev.source !== currentArtifact.source) {
      const unified = createPatch(
        currentArtifact.filePath,
        prev.source,
        currentArtifact.source,
        '',
        '',
        { context: 2 },
      )
      const parsedDiff = diffLines(unified)
      if (parsedDiff.length > 0) {
        const entry: ArtifactCodePatch = {
          id: ++patchSeqRef.current,
          filePath: currentArtifact.filePath,
          diff: parsedDiff,
        }
        setCodePatches((history) => [...history.slice(-5), entry])
      }
      prevArtifactRef.current = currentArtifact
    }
  }, [currentArtifact])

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
      ProceduralPlayCanvasRenderer,
      TextmodeAsciiRenderer,
      ProceduralWorld,
      authority: {
        StandbySwapController,
        createAuthoritativeHost,
        BridgeDenied,
      },
      operations: {
        APP_OPERATIONS,
      },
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
        libraryDeclarations,
        capabilityRecords: INTERFACE_RECORDS,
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
        setTerminalOpen: (open: boolean) => setTerminalOpen(open),
        setTerminalTab: (tab: TerminalPresentationTab) => setTerminalTab(tab),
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
          terminalOpen,
          terminalTab,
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
  }, [
    domain,
    viewMode,
    selectedId,
    pulseAmp,
    tentacleSpread,
    flowSlope,
    networkGraph,
    appearanceExpanded,
    activePanel,
    terminalOpen,
    terminalTab,
  ])

  // Initialize PlayCanvas + Textmode ASCII + Luma WebGPU wave engine
  useEffect(() => {
    const sceneCanvas = sceneCanvasRef.current
    const asciiCanvas = asciiCanvasRef.current
    const container = stageContainerRef.current
    if (!sceneCanvas || !asciiCanvas || !container) return

    let disposed = false
    let firstFrameDrawn = false
    let rafId = 0
    let lastTs = performance.now()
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
            setComputeBackendStatus('webgpu (@theorem/luma 10.0.0)')
          } else {
            device.destroy()
          }
        } else if (!disposed) {
          setComputeBackendStatus(`cpu-fallback (${probe.reason ?? 'webgpu-unavailable'})`)
        }
      } catch (err) {
        if (!disposed) {
          setComputeBackendStatus(
            `cpu-fallback (${err instanceof Error ? err.message : 'webgpu-init-failed'})`,
          )
        }
      }
    }

    void init().catch(() => {
      if (!disposed) setStageReady(true)
    })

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
            if (!disposed) {
              latestWaveRef.current = res.values
              if (wave.currentGeneration === 1 || wave.currentGeneration % 15 === 0) {
                setLiveWaveGen(wave.currentGeneration)
              }
            }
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
        if (!firstFrameDrawn) {
          firstFrameDrawn = true
          setStageReady(true)
        }

        let asciiReceipt = null as ReturnType<TextmodeAsciiRenderer['renderFrame']> | null
        if (ascii && s.viewMode !== 'shaded') {
          const asciiMode: AsciiPresentationMode =
            s.viewMode === 'semantic-glyphs' ? 'semantic-glyphs' : 'raster'
          ascii.setMode(asciiMode)
          ascii.setStyle({
            glyphRamp:
              s.asciiRampMode === 'alt' ? ASCII_ALT_GLYPH_RAMP : ASCII_DEFAULT_GLYPH_RAMP,
            colorMode: s.asciiColorMode,
          })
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
          if (s.domain === 'organism' && asciiMode === 'semantic-glyphs') {
            const disp = latestWaveRef.current
            for (let p = 0; p < PLANKTON_COUNT; p += 20) {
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
                  glyph: p % 40 === 0 ? '+' : '.',
                  color: [56, 134, 174],
                  depth: proj.depth + 2.5,
                })
              }
            }
          }
          asciiReceipt = ascii.renderFrame({
            binding,
            simulationTime: simTimeRef.current,
            computeGeneration: wave?.currentGeneration ?? 0,
            semanticSamples: samples,
          })

          // Keep picked glyph cell synchronized with current selectedId immediately on first ready frame
          if (
            asciiMode === 'semantic-glyphs' &&
            s.selectedId &&
            asciiReceipt.ready &&
            (!pickedGlyphRef.current || pickedGlyphRef.current.id !== s.selectedId || rev % 12 === 0)
          ) {
            const grid = ascii.exportCharacterGrid()
            const matched = grid.cells.find((c) => c.sampleIds.includes(s.selectedId!))
            if (matched) {
              const nextDetails: PickedGlyphDetails = {
                id: s.selectedId!,
                col: matched.col,
                row: matched.row,
                glyph: matched.glyph,
                frameToken: receipt.sourceFrameToken,
              }
              pickedGlyphRef.current = nextDetails
              setPickedGlyph((prev) =>
                prev &&
                prev.id === nextDetails.id &&
                prev.col === nextDetails.col &&
                prev.row === nextDetails.row &&
                prev.glyph === nextDetails.glyph
                  ? prev
                  : nextDetails,
              )
            }
          }
        }

        const cols = asciiReceipt?.columns ?? ascii?.columns ?? 0
        const rows = asciiReceipt?.rows ?? ascii?.rows ?? 0
        if (cols > 0 && rows > 0) {
          setAsciiGridSize((prev) =>
            prev.cols === cols && prev.rows === rows ? prev : { cols, rows },
          )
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
    asciiRampMode,
    asciiColorMode,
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
    asciiRampMode,
    asciiColorMode,
  }

  const handleStageClick = useCallback(
    async (e: React.MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const provider = providerRef.current
      if (!provider) return
      if (viewMode !== 'shaded' && asciiRef.current) {
        const mapped = asciiRef.current.mapDisplayToSource(x, y)
        if (mapped.semanticCell?.sampleIds[0]) {
          const picked = mapped.semanticCell.sampleIds[0]
          setSelectedId(picked)
          setUserInteractedSelection(true)
          setPickedGlyph({
            id: picked,
            col: mapped.semanticCell.col,
            row: mapped.semanticCell.row,
            glyph: mapped.semanticCell.glyph,
            frameToken: mapped.binding.sourceFrameToken,
          })
          return
        }
        const hit = await provider.pickAt(mapped.sourceX, mapped.sourceY, mapped.binding)
        if (hit.status === 'hit' && hit.pickedId) {
          setSelectedId(hit.pickedId)
          setUserInteractedSelection(true)
          return
        }
      }
      const hit = await provider.pickAt(x, y)
      if (hit.status === 'hit' && hit.pickedId) {
        setSelectedId(hit.pickedId)
        setUserInteractedSelection(true)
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

  const artifactTerminalSnapshot = useMemo(() => {
    const parts: Array<Record<string, unknown>> = []
    if (terminalTab === 'source') {
      parts.push({
        type: 'code',
        lang: 'tsx',
        lines: highlightLines(currentArtifact.source, 'tsx'),
      })
      for (const patch of codePatches) {
        parts.push({
          type: 'code',
          lang: 'diff',
          lines: [],
          diff: patch.diff,
        })
      }
    } else if (terminalTab === 'execution') {
      const sceneCaps = providerRef.current?.getCapabilities()
      const sceneRes = providerRef.current?.getResourceSnapshot()
      const asciiCaps = asciiRef.current?.getCapabilities()
      const traceLines = [
        `// ${currentArtifact.filePath} · live runtime receipts (${playing ? 'running' : 'paused'})`,
        `scene      engine=${sceneCaps?.engine ?? 'playcanvas'} ${sceneCaps?.version ?? '2.24.3'} · backend=${sceneCaps?.backend ?? 'webgl2'}`,
        `resources  meshes=${sceneRes?.meshes ?? 0} · buffers=${sceneRes?.buffers ?? 0} · textures=${sceneRes?.textures ?? 0} · instances=${domain === 'organism' ? PLANKTON_COUNT : 0}`,
        `compute    ${computeBackendStatus} · gen=${liveWaveGen}`,
        `ascii      engine=${asciiCaps?.engine ?? 'textmode.js'} ${asciiCaps?.version ?? '0.18.2'} · mode=${viewMode} · grid=${asciiGridSize.cols}×${asciiGridSize.rows}${asciiCaps?.reason ? ` · fallback=${asciiCaps.reason}` : ''}`,
        `selection  ${activeEntity.id} (${activeEntity.reading}) · delaunay=${showDelaunay ? 'overlay' : 'hidden'}`,
      ]
      parts.push({
        type: 'code',
        lang: 'tsx',
        lines: highlightLines(traceLines.join('\n'), 'tsx'),
      })
    } else {
      const glyphSummary =
        pickedGlyph && pickedGlyph.id === activeEntity.id
          ? `'${pickedGlyph.glyph}' @ (${pickedGlyph.col}, ${pickedGlyph.row})`
          : asciiGridSize.cols > 0
            ? `${asciiGridSize.cols}×${asciiGridSize.rows} grid`
            : 'shaded viewport'
      const outLines = [
        `// ${currentArtifact.filePath} · bound output receipt`,
        `selected   ${activeEntity.id} (${activeEntity.label})`,
        `reading    ${activeEntity.reading}`,
        `source     ${activeEntity.provenance}`,
        `glyphCell  ${glyphSummary}`,
        `compute    ${computeBackendStatus} · gen=${liveWaveGen}`,
      ]
      parts.push({
        type: 'code',
        lang: 'tsx',
        lines: highlightLines(outLines.join('\n'), 'tsx'),
      })
    }
    return JSON.stringify({
      running: false,
      project: `${currentArtifact.filePath} · ${terminalTab}`,
      messages: [
        {
          id: `artifact:${currentArtifact.filePath}:${terminalTab}`,
          role: 'assistant',
          parts,
        },
      ],
      outgoing: [],
      references: [],
    })
  }, [
    terminalTab,
    currentArtifact,
    codePatches,
    domain,
    playing,
    computeBackendStatus,
    showDelaunay,
    viewMode,
    activeEntity,
    liveWaveGen,
    pickedGlyph,
    asciiGridSize,
  ])

  const showContextBar =
    domain === 'network' ||
    viewMode === 'semantic-glyphs' ||
    userInteractedSelection ||
    appearanceExpanded

  const composerToolsNode = useMemo(
    () => (
      <div
        role="toolbar"
        aria-label="Artifact stage controls"
        className="flex min-w-0 flex-nowrap items-center gap-1 pl-0.5"
      >
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-white/20" />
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
            className={`min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 ${
              viewMode === mode
                ? 'bg-sky-400/22 text-sky-100 ring-1 ring-sky-300/35'
                : 'text-slate-200 hover:bg-white/12 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-slate-200 transition hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type="button"
          onClick={() => {
            if (domain === 'organism') {
              setDomain('network')
              setSelectedId('saddle_core')
            } else {
              setDomain('organism')
              setSelectedId('organism:bell')
            }
          }}
          className="hidden min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-slate-200 transition hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-focus sm:inline-flex sm:items-center"
          title="Switch artifact domain"
        >
          {domain === 'organism' ? 'Flow' : 'Organism'}
        </button>
        <button
          type="button"
          onClick={() => setAppearanceExpanded((v) => !v)}
          aria-expanded={appearanceExpanded}
          className={`hidden min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-focus sm:inline-flex sm:items-center ${
            appearanceExpanded
              ? 'bg-sky-400/22 text-sky-100 ring-1 ring-sky-300/35'
              : 'text-slate-200 hover:bg-white/12 hover:text-white'
          }`}
        >
          Style
        </button>
        <button
          type="button"
          data-pap-terminal-toggle=""
          onClick={() => setTerminalOpen((o) => !o)}
          aria-expanded={terminalOpen}
          aria-controls="pap-execution-terminal"
          className={`hidden min-w-0! min-h-8 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-focus sm:inline-flex sm:items-center ${
            terminalOpen
              ? 'bg-sky-400/22 text-sky-100 ring-1 ring-sky-300/35'
              : 'text-slate-200 hover:bg-white/12 hover:text-white'
          }`}
        >
          Terminal
        </button>
        <button
          type="button"
          data-pap-mobile-more=""
          aria-label="More artifact controls"
          title="More artifact controls"
          popoverTarget={mobileOverflowPopoverId}
          className="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-lg px-1.5 text-sm font-semibold text-slate-100 hover:bg-white/14 focus-visible:outline-2 focus-visible:outline-focus sm:hidden pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          ⋮
        </button>
        <div
          id={mobileOverflowPopoverId}
          popover="auto"
          className="m-auto w-56 rounded-2xl border border-white/18 bg-[#0b1220]/96 p-2 text-slate-100 shadow-2xl backdrop-blur-md"
        >
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => {
                if (domain === 'organism') {
                  setDomain('network')
                  setSelectedId('saddle_core')
                } else {
                  setDomain('organism')
                  setSelectedId('organism:bell')
                }
                document.getElementById(mobileOverflowPopoverId)?.hidePopover?.()
              }}
              className="flex min-h-10 w-full items-center justify-between rounded-lg px-3 text-left text-xs font-medium text-slate-100 hover:bg-white/12"
            >
              <span>Switch subject</span>
              <span className="text-sky-200">{domain === 'organism' ? 'Flow' : 'Organism'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAppearanceExpanded((v) => !v)
                document.getElementById(mobileOverflowPopoverId)?.hidePopover?.()
              }}
              className="flex min-h-10 w-full items-center justify-between rounded-lg px-3 text-left text-xs font-medium text-slate-100 hover:bg-white/12"
            >
              <span>Glyph &amp; ramp style</span>
              <span className="text-sky-200">{appearanceExpanded ? 'On' : 'Off'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTerminalOpen((o) => !o)
                document.getElementById(mobileOverflowPopoverId)?.hidePopover?.()
              }}
              className="flex min-h-10 w-full items-center justify-between rounded-lg px-3 text-left text-xs font-medium text-slate-100 hover:bg-white/12"
            >
              <span>Source &amp; trace terminal</span>
              <span className="text-sky-200">{terminalOpen ? 'Open' : 'Closed'}</span>
            </button>
          </div>
        </div>
      </div>
    ),
    [viewMode, playing, domain, appearanceExpanded, terminalOpen, mobileOverflowPopoverId],
  )

  const composerContextNode = useMemo(() => {
    if (!showContextBar || !activeEntity) return null
    return (
      <div
        data-pap-controls=""
        data-pap-semantic-inspector=""
        role="region"
        aria-label="Selected object controls"
        className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/18 bg-[#0b1220]/90 px-3.5 py-2 text-slate-100 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.72)] backdrop-blur-md"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <span className="truncate font-semibold text-white">{activeEntity.label}</span>
          <span className="rounded-md bg-emerald-400/18 px-2 py-0.5 font-mono text-xs tabular-nums text-emerald-200">
            {activeEntity.reading}
          </span>
          {viewMode === 'semantic-glyphs' && (
            <span className="hidden rounded-md bg-amber-400/18 px-1.5 py-0.5 font-mono text-xs tabular-nums text-amber-200 sm:inline">
              {pickedGlyph && pickedGlyph.id === activeEntity.id
                ? `'${pickedGlyph.glyph}' (${pickedGlyph.col},${pickedGlyph.row})`
                : `${asciiGridSize.cols}×${asciiGridSize.rows}`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {domain === 'network' && (
            <button
              type="button"
              onClick={() => setShowDelaunay((v) => !v)}
              aria-pressed={showDelaunay}
              className={`min-h-8 rounded-lg px-2.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-focus ${
                showDelaunay
                  ? 'bg-sky-400/22 text-sky-100 ring-1 ring-sky-300/35'
                  : 'text-slate-200 hover:bg-white/12 hover:text-white'
              }`}
            >
              Delaunay
            </button>
          )}
          {appearanceExpanded && (
            <div className="mr-1 flex items-center gap-1 border-r border-white/15 pr-2 text-xs">
              <button
                type="button"
                onClick={() => setAsciiRampMode((m) => (m === 'default' ? 'alt' : 'default'))}
                className="min-h-8 rounded-lg px-2 text-slate-200 hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-focus"
              >
                {asciiRampMode === 'default' ? 'Std ramp' : 'Dense ramp'}
              </button>
              <button
                type="button"
                onClick={() => setAsciiColorMode((m) => (m === 'sampled' ? 'fixed' : 'sampled'))}
                className="min-h-8 rounded-lg px-2 text-slate-200 hover:bg-white/12 hover:text-white focus-visible:outline-2 focus-visible:outline-focus"
              >
                {asciiColorMode === 'sampled' ? 'Sampled' : 'Mono'}
              </button>
            </div>
          )}
          <button
            type="button"
            aria-label={`Decrease ${activeEntity.paramLabel}`}
            onClick={() => adjustActiveParam(activeEntity.value - activeEntity.step)}
            className="flex min-h-8 min-w-8 items-center justify-center rounded-lg bg-white/14 text-sm font-semibold text-white hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 pointer-coarse:min-w-11"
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
            className="min-h-8 w-16 rounded-lg border border-white/22 bg-[#070c17]/95 px-1.5 text-center font-mono text-xs tabular-nums text-sky-100 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11"
          />
          <button
            type="button"
            aria-label={`Increase ${activeEntity.paramLabel}`}
            onClick={() => adjustActiveParam(activeEntity.value + activeEntity.step)}
            className="flex min-h-8 min-w-8 items-center justify-center rounded-lg bg-white/14 text-sm font-semibold text-white hover:bg-white/22 focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            +
          </button>
        </div>
      </div>
    )
  }, [
    showContextBar,
    activeEntity,
    domain,
    showDelaunay,
    viewMode,
    pickedGlyph,
    asciiGridSize,
    appearanceExpanded,
    asciiRampMode,
    asciiColorMode,
    adjustActiveParam,
  ])

  useEffect(() => {
    useArtifactComposerSlot.getState().setArtifactSlot({
      active: true,
      draggable: true,
      stageTone: 'dark',
      tools: composerToolsNode,
      contextBar: composerContextNode,
      bottomInsetPx: terminalOpen ? terminalHeightPx + 12 : 0,
    })
  }, [composerToolsNode, composerContextNode, terminalOpen, terminalHeightPx])

  useEffect(() => {
    return () => {
      useArtifactComposerSlot.getState().clearArtifactSlot()
    }
  }, [])

  const onTerminalResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    resizeOriginRef.current = { startY: e.clientY, startHeight: terminalHeightPx }
    setIsResizingTerminal(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onTerminalResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const origin = resizeOriginRef.current
    if (!origin || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const next = origin.startHeight + (origin.startY - e.clientY)
    if (next < 96) {
      setTerminalOpen(false)
      resizeOriginRef.current = null
      setIsResizingTerminal(false)
      return
    }
    const maxH = Math.round(window.innerHeight * 0.62)
    setTerminalHeightPx(Math.max(144, Math.min(maxH, Math.round(next))))
  }

  const onTerminalResizeEnd = () => {
    resizeOriginRef.current = null
    setIsResizingTerminal(false)
  }

  const onTerminalResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setTerminalHeightPx((h) => Math.min(Math.round(window.innerHeight * 0.62), h + 32))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setTerminalHeightPx((h) => Math.max(144, h - 32))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setTerminalOpen(false)
    }
  }

  return (
    <div
      data-pap-workbench="ready"
      data-story-pending={stageReady ? undefined : ''}
      data-domain={domain}
      data-view-mode={viewMode}
      data-selected-id={selectedId ?? ''}
      data-appearance-expanded={String(appearanceExpanded)}
      data-terminal-open={String(terminalOpen)}
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#04070e] text-slate-100"
    >
      {/* Upper viewport: LIVE running stage (dynamically reframes above the bottom terminal) */}
      <div
        ref={stageContainerRef}
        data-pap-stage-viewport=""
        className="relative min-h-0 flex-1 overflow-hidden select-none"
      >
        <canvas
          ref={sceneCanvasRef}
          data-pap-canvas="playcanvas"
          onClick={(e) => void handleStageClick(e)}
          aria-label={
            domain === 'organism'
              ? 'Interactive 3D bioluminescent organism rendered with PlayCanvas'
              : 'Interactive 3D hydrodynamic scalar field and weighted network rendered with PlayCanvas'
          }
          className="absolute inset-0 block h-full w-full cursor-crosshair"
          style={{
            opacity: viewMode === 'shaded' ? 1 : 0,
            pointerEvents: viewMode === 'shaded' ? 'auto' : 'none',
          }}
        />
        <canvas
          ref={asciiCanvasRef}
          data-pap-canvas="ascii"
          onClick={(e) => void handleStageClick(e)}
          aria-label="Real-time ASCII and semantic glyph view rendered with textmode.js"
          className="absolute inset-0 block h-full w-full cursor-crosshair"
          style={{
            opacity: viewMode === 'shaded' ? 0 : 1,
            pointerEvents: viewMode === 'shaded' ? 'none' : 'auto',
          }}
        />
      </div>

      {/* Collapsible, resizable full-width WASM Ratatui Terminal at the bottom of the screen (~1/3 height) */}
      {terminalOpen && (
        <section
          id="pap-execution-terminal"
          data-pap-terminal-drawer=""
          data-wasm-ratatui-terminal="true"
          role="region"
          aria-label="Artifact execution terminal"
          style={{ height: `${terminalHeightPx}px` }}
          className={`relative z-20 flex shrink-0 flex-col border-t border-white/12 bg-[#070b13] ${
            isResizingTerminal
              ? ''
              : 'transition-[height] duration-300 ease-out motion-reduce:transition-none'
          }`}
        >
          <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0b101b] px-3">
            <div className="flex items-center gap-1" role="tablist" aria-label="Terminal view">
              {(
                [
                  ['source', 'Source'],
                  ['execution', 'Execution'],
                  ['output', 'Output'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={terminalTab === id}
                  onClick={() => setTerminalTab(id)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-sky-300 ${
                    terminalTab === id
                      ? 'bg-white/12 text-slate-50'
                      : 'text-slate-400 hover:bg-white/6 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize terminal height. Drag or use Up and Down arrow keys."
              aria-valuenow={terminalHeightPx}
              aria-valuemin={144}
              tabIndex={0}
              onPointerDown={onTerminalResizeDown}
              onPointerMove={onTerminalResizeMove}
              onLostPointerCapture={onTerminalResizeEnd}
              onKeyDown={onTerminalResizeKeyDown}
              className="flex h-6 min-w-[72px] cursor-row-resize touch-none items-center justify-center rounded-md px-3 hover:bg-white/6 focus-visible:outline-2 focus-visible:outline-sky-300"
            >
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-slate-500/70" />
            </div>

            <button
              type="button"
              aria-label="Collapse terminal"
              onClick={() => setTerminalOpen(false)}
              className="flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-300"
            >
              ×
            </button>
          </div>

          <div className="flex min-h-0 flex-1 p-2">
            <div className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${liftedFrame}`}>
              <TerminalScreen
                hostId={terminalHostId}
                tabbed={false}
                tabs={[{ id: 'artifact-terminal', title: currentArtifact.filePath }]}
                active="artifact-terminal"
                closable={false}
                onAction={(action) => {
                  if (action.type === 'close') setTerminalOpen(false)
                }}
                observedSnapshot={artifactTerminalSnapshot}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
