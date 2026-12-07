/**
 * Builds the Proof 1 Ordinary Theorem App (`architectural-sequence.app.html`)
 * and its saved editable procedural package (`architectural-sequence.package.json`).
 *
 * Uses ONLY public `@theorem/procedural` primitives (zero room-specific host code;
 * zero concealed proximity-reveal operator so LCR-03 genuinely authors it later).
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const ASSETS_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/assets')
const APPS_DIR = resolve(ROOT, 'docs/plans/evidence/live-computation-1.0/apps')

const CABLES_AMBIENT_SOURCE = `const x = op.inFloat("x", 0);
const a = op.inFloat("a", 0.08);
const b = op.inFloat("b", 1.06);
const out = op.outNumber("out");
function update() {
  const t = Number(x.get()) || 0;
  const amp = Number(a.get()) || 0;
  const base = Number(b.get()) || 1;
  out.set(base + Math.sin(t * 0.85) * amp);
}
x.onChange = update;
a.onChange = update;
b.onChange = update;
update();
`

async function main() {
  await mkdir(APPS_DIR, { recursive: true })
  const platePath = resolve(ASSETS_DIR, 'architectural-pavilion-plate.jpg')
  const plateBytes = await readFile(platePath)
  const plateSha = createHash('sha256').update(plateBytes).digest('hex')
  const plateDataUrl = `data:image/jpeg;base64,${plateBytes.toString('base64')}`

  const pkg = {
    schema: 'theorem.procedural-package/1',
    id: 'architectural-pavilion-sequence',
    title: 'Pavilion Sequence',
    description:
      'Editable procedural plan-to-room-to-plate architectural sequence built strictly from domain-independent @theorem/procedural operators and a pinned cables.gl ambient signal node.',
    worldId: 'world:architectural-pavilion-sequence',
    runId: 'run:architectural-pavilion-sequence:1',
    revision: 1,
    activeBindingRevision: 'binding-1',
    timeline: {
      duration: 16,
      fps: 30,
      seed: 108,
      currentTime: 0,
      playing: false,
    },
    shots: [
      { id: 'plan-wide', label: 'Plan', time: 0.0, description: 'Overhead amber architectural floor plan' },
      { id: 'plan-close', label: 'Close Plan', time: 2.8, description: 'Closer view of kiosk & counter layout' },
      { id: 'extrude', label: 'Extrude', time: 5.4, description: 'Transition from floor plan into 3D pavilion hall' },
      { id: 'aisle', label: 'Walkthrough', time: 10.2, description: 'Camera glide between circular kiosks toward rear oculus' },
      { id: 'plate', label: 'Reference Plate', time: 15.6, description: 'Composited transition into reference architectural plate' },
    ],
    nodes: [
      {
        id: 'clock',
        opType: 'time.clock',
        family: 'TIMING',
        label: 'Sequence Clock',
        params: { timeScale: 1, offset: 0 },
        position: { x: 40, y: 40 },
      },
      {
        id: 'extrude_env',
        opType: 'time.envelope',
        family: 'TIMING',
        label: 'Plan → 3D Extrude',
        params: {
          keyframes: [
            { t: 0.0, v: 0.002, ease: 'linear' },
            { t: 3.1, v: 0.002, ease: 'smooth' },
            { t: 7.0, v: 1.0, ease: 'smooth' },
            { t: 16.0, v: 1.0, ease: 'linear' },
          ],
        },
        position: { x: 240, y: 40 },
      },
      {
        id: 'plate_env',
        opType: 'time.envelope',
        family: 'TIMING',
        label: 'Plate Iris Blend',
        params: {
          keyframes: [
            { t: 0.0, v: 0.0, ease: 'linear' },
            { t: 13.0, v: 0.0, ease: 'smooth' },
            { t: 15.4, v: 1.0, ease: 'smooth' },
            { t: 16.0, v: 1.0, ease: 'linear' },
          ],
        },
        position: { x: 240, y: 140 },
      },
      {
        id: 'cables_glow',
        opType: 'cables.signal',
        family: 'SIGNAL',
        label: 'cables.gl Light Pulse',
        params: {
          opName: 'Ops.Theorem.Pavilion.AmbientPulse',
          outputPort: 'out',
          a: 0.08,
          b: 1.08,
          source: CABLES_AMBIENT_SOURCE,
        },
        position: { x: 240, y: 240 },
      },
      {
        id: 'floor_grid',
        opType: 'geom.grid',
        family: 'GEOMETRY',
        label: 'Plan & Floor Grid',
        params: {
          width: 24,
          depth: 38,
          divisionsX: 12,
          divisionsZ: 19,
          y: 0,
          centerX: 0,
          centerZ: -1,
          color: '#92400e',
          alpha: 0.34,
          groupId: 'floor-grid',
        },
        position: { x: 40, y: 360 },
      },
      {
        id: 'hall_shell',
        opType: 'geom.box',
        family: 'GEOMETRY',
        label: 'Pavilion Hall Shell',
        params: {
          width: 17.6,
          height: 7.4,
          depth: 34.0,
          center: [0, 3.7, -1.0],
          color: '#d97706',
          fillColor: '#060609',
          alpha: 0.92,
          openFront: true,
          openTop: true,
          openBottom: false,
          solid: true,
          baysZ: 7,
          baysX: 4,
          groupId: 'hall-shell',
        },
        position: { x: 40, y: 460 },
      },
      {
        id: 'counter_proto',
        opType: 'geom.cylinder',
        family: 'GEOMETRY',
        label: 'Counter Cylinder',
        params: {
          radiusTop: 1.48,
          radiusBottom: 1.48,
          height: 1.45,
          radialSegments: 36,
          rings: 2,
          verticalRibs: 12,
          center: [0, 0.725, 0],
          color: '#f59e0b',
          fillColor: '#0c0c10',
          alpha: 0.96,
          openEnded: false,
          solid: true,
          groupId: 'counter-proto',
        },
        position: { x: 40, y: 560 },
      },
      {
        id: 'counter_rows',
        opType: 'geom.instance',
        family: 'GEOMETRY',
        label: 'Counter Rows',
        params: {
          mode: 'bilateral-rows',
          countPerSide: 5,
          spacingZ: 5.2,
          startZ: 9.2,
          offsetX: 4.55,
          scaleFactor: 1.0,
          groupId: 'counters',
        },
        position: { x: 240, y: 560 },
      },
      {
        id: 'canopy_proto',
        opType: 'geom.cylinder',
        family: 'GEOMETRY',
        label: 'Overhead Kiosk Ring',
        params: {
          radiusTop: 1.92,
          radiusBottom: 1.92,
          height: 0.36,
          radialSegments: 40,
          rings: 1,
          verticalRibs: 8,
          center: [0, 4.45, 0],
          color: '#fbbf24',
          fillColor: '#0a0a0d',
          alpha: 1.0,
          openEnded: true,
          solid: true,
          highlight: true,
          groupId: 'canopy-proto',
        },
        position: { x: 40, y: 660 },
      },
      {
        id: 'canopy_rows',
        opType: 'geom.instance',
        family: 'GEOMETRY',
        label: 'Overhead Canopy Rows',
        params: {
          mode: 'bilateral-rows',
          countPerSide: 5,
          spacingZ: 5.2,
          startZ: 9.2,
          offsetX: 4.55,
          scaleFactor: 1.0,
          groupId: 'canopies',
        },
        position: { x: 240, y: 660 },
      },
      {
        id: 'rear_oculus',
        opType: 'geom.cylinder',
        family: 'GEOMETRY',
        label: 'Rear Circular Display',
        params: {
          radiusTop: 2.55,
          radiusBottom: 2.55,
          height: 0.42,
          radialSegments: 48,
          rings: 2,
          verticalRibs: 16,
          center: [0, 3.0, -17.7],
          axis: 'z',
          color: '#fde68a',
          fillColor: '#120d08',
          alpha: 1.0,
          openEnded: false,
          solid: true,
          highlight: true,
          groupId: 'rear-display',
        },
        position: { x: 240, y: 760 },
      },
      {
        id: 'aisle_path',
        opType: 'geom.curve',
        family: 'GEOMETRY',
        label: 'Camera Guide Curve',
        params: {
          mode: 'explicit',
          points: [
            [2.4, 0.06, 13.4],
            [1.1, 0.06, 9.0],
            [-0.75, 0.06, 4.6],
            [-0.25, 0.06, 0.2],
            [0.0, 0.06, -4.0],
            [0.0, 0.06, -12.5],
          ],
          color: '#38bdf8',
          alpha: 0.65,
          groupId: 'camera-path',
        },
        position: { x: 240, y: 840 },
      },
      {
        id: 'scene_merge',
        opType: 'geom.merge',
        family: 'GEOMETRY',
        label: 'Pavilion Assembly',
        params: {},
        position: { x: 460, y: 580 },
      },
      {
        id: 'scene_extrude',
        opType: 'geom.transform',
        family: 'GEOMETRY',
        label: 'Elevation Transform',
        params: {
          translate: [0, 0, 0],
          rotateDeg: [0, 0, 0],
          scale: [1, 1, 1],
          flattenY: 1,
        },
        position: { x: 660, y: 580 },
      },
      {
        id: 'camera_rig',
        opType: 'camera.rig',
        family: 'CAMERA',
        label: 'Architectural Camera Rig',
        params: {
          offset: [0, 0, 0],
          waypoints: [
            { t: 0.0, position: [0, 34, 0.6], target: [0, 0, -1.2], fovDeg: 46, orthoBlend: 1.0, orthoHeight: 40 },
            { t: 2.9, position: [0, 26, 2.2], target: [0, 0, -2.5], fovDeg: 46, orthoBlend: 1.0, orthoHeight: 23 },
            { t: 5.4, position: [4.6, 11.5, 13.8], target: [0, 2.2, -6.5], fovDeg: 49, orthoBlend: 0.22, orthoHeight: 20 },
            { t: 7.4, position: [2.2, 3.6, 13.2], target: [0, 2.6, -13.0], fovDeg: 50, orthoBlend: 0.0, orthoHeight: 16 },
            { t: 10.4, position: [-0.75, 2.55, 4.4], target: [0, 2.95, -17.7], fovDeg: 47, orthoBlend: 0.0, orthoHeight: 15 },
            { t: 13.2, position: [0.0, 2.75, -1.6], target: [0, 2.95, -17.7], fovDeg: 45, orthoBlend: 0.0, orthoHeight: 14 },
            { t: 16.0, position: [0.0, 2.75, -3.2], target: [0, 2.95, -17.7], fovDeg: 44, orthoBlend: 0.0, orthoHeight: 14 },
          ],
        },
        position: { x: 660, y: 360 },
      },
      {
        id: 'render_scene',
        opType: 'render.lineScene',
        family: 'RENDER',
        label: 'Depth-Occluded Line Pass',
        params: {
          backgroundColor: '#050507',
          occludedLineAlpha: 0.065,
          showHiddenLines: true,
          lineBrightness: 1.08,
          focalWorldPoint: [0, 2.95, -17.7],
        },
        position: { x: 880, y: 480 },
      },
      {
        id: 'comp_final',
        opType: 'comp.imageBlend',
        family: 'COMP',
        label: 'Plate Iris Compositor',
        params: {
          assetId: 'asset:pavilion-plate',
          opacity: 0,
          mode: 'radial-iris',
          feather: 0.16,
        },
        position: { x: 1080, y: 480 },
      },
    ],
    edges: [
      { id: 'e_clk_ext', fromNode: 'clock', fromPort: 'time', toNode: 'extrude_env', toPort: 'time' },
      { id: 'e_clk_plt', fromNode: 'clock', fromPort: 'time', toNode: 'plate_env', toPort: 'time' },
      { id: 'e_clk_cab', fromNode: 'clock', fromPort: 'time', toNode: 'cables_glow', toPort: 'x' },
      { id: 'e_clk_cam', fromNode: 'clock', fromPort: 'time', toNode: 'camera_rig', toPort: 'time' },
      { id: 'e_cnt_inst', fromNode: 'counter_proto', fromPort: 'geometry', toNode: 'counter_rows', toPort: 'geometry' },
      { id: 'e_can_inst', fromNode: 'canopy_proto', fromPort: 'geometry', toNode: 'canopy_rows', toPort: 'geometry' },
      { id: 'e_m0', fromNode: 'floor_grid', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g0' },
      { id: 'e_m1', fromNode: 'hall_shell', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g1' },
      { id: 'e_m2', fromNode: 'counter_rows', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g2' },
      { id: 'e_m3', fromNode: 'canopy_rows', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g3' },
      { id: 'e_m4', fromNode: 'rear_oculus', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g4' },
      { id: 'e_m5', fromNode: 'aisle_path', fromPort: 'geometry', toNode: 'scene_merge', toPort: 'g5' },
      { id: 'e_merge_ext', fromNode: 'scene_merge', fromPort: 'geometry', toNode: 'scene_extrude', toPort: 'geometry' },
      { id: 'e_env_ext', fromNode: 'extrude_env', fromPort: 'value', toNode: 'scene_extrude', toPort: 'flattenY' },
      { id: 'e_ext_ren', fromNode: 'scene_extrude', fromPort: 'geometry', toNode: 'render_scene', toPort: 'geometry' },
      { id: 'e_cam_ren', fromNode: 'camera_rig', fromPort: 'camera', toNode: 'render_scene', toPort: 'camera' },
      { id: 'e_cab_ren', fromNode: 'cables_glow', fromPort: 'out', toNode: 'render_scene', toPort: 'lineBrightness' },
      { id: 'e_ren_cmp', fromNode: 'render_scene', fromPort: 'render', toNode: 'comp_final', toPort: 'scene' },
      { id: 'e_plt_cmp', fromNode: 'plate_env', fromPort: 'value', toNode: 'comp_final', toPort: 'opacity' },
    ],
    authoredOperators: [],
    reusableComponents: [],
    assets: [
      {
        id: 'asset:pavilion-plate',
        name: 'Architectural Pavilion Reference Plate',
        mimeType: 'image/jpeg',
        dataUrl: plateDataUrl,
        sha256: plateSha,
        width: 1280,
        height: 720,
        license: 'Generated original architectural reference plate for Theorem Live Computation recovery proof',
        provenance: 'docs/plans/evidence/live-computation-1.0/assets/architectural-pavilion-plate.jpg',
      },
    ],
    outputNodeId: 'comp_final',
    savedAt: new Date().toISOString(),
  }

  const pkgPath = resolve(APPS_DIR, 'architectural-sequence.package.json')
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')

  const mainTsx = `import { createRoot } from 'react-dom/client'
import { useMemo } from 'react'
import { ProceduralStageView, ProceduralWorld } from '@theorem/procedural'
import type { GraphEvaluationResult, ProceduralPackage, StageDirectHandle } from '@theorem/procedural'
import { INITIAL_PACKAGE } from './package'

function ArchitecturalSequenceApp() {
  const world = useMemo(() => ProceduralWorld.fromPackage(INITIAL_PACKAGE as ProceduralPackage), [])

  const resolveHandles = (ev: GraphEvaluationResult, w: ProceduralWorld): ReadonlyArray<StageDirectHandle> => {
    // Hide handles cleanly once the photographic reference plate dominates
    if ((ev.composite?.opacity ?? 0) > 0.65) return []
    const counters = w.getNode('counter_rows')
    const canopy = w.getNode('canopy_proto')
    const cam = w.getNode('camera_rig')
    const countVal = Number(counters?.params.countPerSide ?? 5)
    const canopyR = Number(canopy?.params.radiusTop ?? 1.92)
    const camOffset = Array.isArray(cam?.params.offset) ? (cam!.params.offset as [number, number, number]) : [0, 0, 0]
    const ext = ev.time < 3.1 ? 0.02 : Math.min(1, (ev.time - 3.1) / 3.9)

    return [
      {
        id: 'kiosk-count',
        label: 'Kiosk Pairs',
        worldPoint: [4.55, 1.45 * ext, 9.2],
        valueLabel: String(countVal),
        value: countVal,
        step: 1,
        min: 2,
        max: 7,
        onChange: (next) => {
          const rounded = Math.max(2, Math.min(7, Math.round(next)))
          w.setNodeParams('counter_rows', { countPerSide: rounded }, 'Adjust counter count')
          w.setNodeParams('canopy_rows', { countPerSide: rounded }, 'Adjust canopy count')
        },
      },
      {
        id: 'canopy-radius',
        label: 'Ring Radius',
        worldPoint: [-4.55, 4.45 * ext, 4.0],
        valueLabel: canopyR.toFixed(2) + 'm',
        value: canopyR,
        step: 0.12,
        min: 1.1,
        max: 2.7,
        unit: 'm',
        onChange: (next) => {
          w.setNodeParams('canopy_proto', { radiusTop: next, radiusBottom: next }, 'Adjust canopy radius')
        },
      },
      {
        id: 'camera-lateral',
        label: 'Camera Offset X',
        worldPoint: [camOffset[0], 0.35 * ext, 1.5],
        valueLabel: (camOffset[0] >= 0 ? '+' : '') + camOffset[0].toFixed(2) + 'm',
        value: camOffset[0],
        step: 0.25,
        min: -3.0,
        max: 3.0,
        unit: 'm',
        onChange: (next) => {
          w.setNodeParams('camera_rig', { offset: [next, camOffset[1], camOffset[2]] }, 'Adjust camera lateral offset')
        },
      },
    ]
  }

  return <ProceduralStageView world={world} resolveHandles={resolveHandles} />
}

const rootEl = document.getElementById('root')!
createRoot(rootEl).render(<ArchitecturalSequenceApp />)
`

  const escapedPkg = JSON.stringify(pkg).replace(/<\//g, '<\\/')
  const html = `<!doctype html>
<meta charset="utf-8">
<title>Architectural Pavilion Sequence — Theorem Procedural App</title>
<style>
  html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; background: #050507; overflow: hidden; }
</style>
<div id="root"></div>
<script type="text/theorem-source" data-path="package.ts">
export const INITIAL_PACKAGE = ${escapedPkg} as const
</script>
<script type="text/theorem-source" data-path="main.tsx">
${mainTsx}
</script>
`

  const appPath = resolve(APPS_DIR, 'architectural-sequence.app.html')
  await writeFile(appPath, html, 'utf8')
  console.log(
    JSON.stringify(
      {
        packagePath: pkgPath,
        appPath,
        plateSha256: plateSha,
        nodes: pkg.nodes.length,
        edges: pkg.edges.length,
        htmlBytes: Buffer.byteLength(html, 'utf8'),
      },
      null,
      2,
    ),
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
