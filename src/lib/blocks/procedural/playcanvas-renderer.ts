/**
 * Standard PlayCanvas 2.24.3 + textmode.js 0.18.2 renderer for `@theorem/procedural`
 * (`<ProceduralStageView />`).
 *
 * Replaces the legacy hand-rolled raw WebGL2 renderer as the default procedural
 * stage renderer while preserving 100% compatibility with:
 *  - `ProceduralRenderReceipt` & readiness announcements
 *  - World-to-screen projection for contextual spatial handles
 *  - Scene-to-image plate compositing (`crossfade` / `horizontal-wipe` / `radial-iris`)
 *  - Live presentation switching (`shaded` | `raster-ascii` | `semantic-glyphs`)
 *  - Explicit, honest fallback to `ProceduralWebGLRenderer` only when PlayCanvas
 *    initialization is unavailable in a constrained environment.
 */
import { TextmodeAsciiRenderer } from '@theorem/ascii'
import type { SemanticGlyphSample } from '@theorem/ascii'
import { PlayCanvasSceneProvider } from '@theorem/playcanvas'
import type {
  PlayCanvasFrameReceipt,
  PlayCanvasMeshBranchInput,
  PlayCanvasPickResult,
} from '@theorem/playcanvas'
import type {
  CompositeOutput,
  Mat4,
  RenderScenePayload,
  SceneAtmosphere,
  Vec3,
} from './types'
import {
  ProceduralWebGLRenderer,
  buildViewProjection,
  projectPoint,
} from './webgl-renderer'
import type { ProceduralRenderReceipt } from './webgl-renderer'

export type ProceduralPresentationMode = 'shaded' | 'raster-ascii' | 'semantic-glyphs'

export interface ProceduralPlayCanvasRendererOptions {
  readonly presentationMode?: ProceduralPresentationMode
  readonly enableDefaultLight?: boolean
  readonly onAsciiReady?: () => void
  readonly onDeviceLossChange?: (status: { readonly lost: boolean; readonly reason?: string }) => void
}

export interface ProceduralPlayCanvasTelemetry {
  readonly engine: 'playcanvas' | 'webgl2-fallback'
  readonly backend: string
  readonly version: string
  readonly presentationMode: ProceduralPresentationMode
  readonly effectivePresentationMode: ProceduralPresentationMode
  readonly degradedReason?: string
  readonly deviceLost: boolean
  readonly drawnPrimitives: number
  readonly retainedMeshes: number
  readonly retainedBuffers: number
  readonly frameMs: number
  readonly sourceFrameToken: string
  readonly asciiCols: number
  readonly asciiRows: number
}

function hashNumberArray(seed: number, values: ReadonlyArray<number>): number {
  let h = seed >>> 0
  for (let i = 0; i < values.length; i++) {
    const scaled = Math.round((values[i] ?? 0) * 10_000) | 0
    h ^= scaled & 0xff
    h = Math.imul(h, 0x01000193)
    h ^= (scaled >>> 8) & 0xff
    h = Math.imul(h, 0x01000193)
    h ^= (scaled >>> 16) & 0xff
    h = Math.imul(h, 0x01000193)
    h ^= (scaled >>> 24) & 0xff
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

function computeBranchDigest(
  kind: string,
  positions: ReadonlyArray<number>,
  colors: ReadonlyArray<number>,
  extra = 0,
): string {
  let h = 0x811c9dc5
  h = hashNumberArray(h, positions)
  h = hashNumberArray(h, colors)
  h = hashNumberArray(h, [extra])
  return `${kind}:${positions.length}:${colors.length}:${h.toString(16).padStart(8, '0')}`
}

interface BranchState {
  digest: string
  revision: number
}

function resolveRetainedRevision(
  cache: Map<string, BranchState>,
  id: string,
  digest: string,
): number {
  const prev = cache.get(id)
  if (prev && prev.digest === digest) return prev.revision
  const nextRev = (prev?.revision ?? 0) + 1
  cache.set(id, { digest, revision: nextRev })
  return nextRev
}

function buildSolidMeshBranch(
  mesh: RenderScenePayload['geometry']['meshes'][number],
  cache: Map<string, BranchState>,
  atmosphere?: SceneAtmosphere,
  cameraPos?: Vec3,
): PlayCanvasMeshBranchInput | null {
  const triPos: Array<number> = []
  const triCol: Array<number> = []

  const hasAtmo = atmosphere !== undefined
  const elevRad = (((atmosphere?.sunElevationDeg ?? 48) * Math.PI) / 180)
  const azimRad = (((atmosphere?.sunAzimuthDeg ?? 42) * Math.PI) / 180)
  const keyX = hasAtmo ? Math.cos(elevRad) * Math.cos(azimRad) : 0.46
  const keyY = hasAtmo ? Math.max(0.08, Math.sin(elevRad)) : 0.78
  const keyZ = hasAtmo ? Math.cos(elevRad) * Math.sin(azimRad) : 0.42
  const keyNorm = Math.hypot(keyX, keyY, keyZ) || 1
  const lx = keyX / keyNorm
  const ly = keyY / keyNorm
  const lz = keyZ / keyNorm

  const rimX = -lx * 0.75
  const rimY = 0.35
  const rimZ = -lz * 0.75
  const rimNorm = Math.hypot(rimX, rimY, rimZ) || 1
  const rx = rimX / rimNorm
  const ry = rimY / rimNorm
  const rz = rimZ / rimNorm

  const sunCol = atmosphere?.sunColor ?? [1.06, 1.01, 0.93]
  const skyCol = atmosphere?.skyZenithColor ?? [0.66, 0.76, 0.94]
  const gndCol = atmosphere?.groundBounceColor ?? [0.44, 0.45, 0.49]
  const fogCol = atmosphere?.fogColor ?? atmosphere?.skyHorizonColor ?? [0.74, 0.82, 0.88]
  const fogDensity = Math.max(0, atmosphere?.fogDensity ?? 0)
  const waterSurfaceY = atmosphere?.waterSurfaceY
  const depthAtten = Math.max(0, atmosphere?.depthAttenuation ?? 0)
  const depthTint = atmosphere?.depthTintColor ?? fogCol
  const causticStrength = Math.max(0, Math.min(0.8, atmosphere?.causticIntensity ?? 0))
  const causticScale = Math.max(0.15, atmosphere?.causticScale ?? 1.15)
  const causticPhase = atmosphere?.causticPhase ?? 0
  const cam = cameraPos ?? [0, 8, 16]

  const shadeVertex = (
    pt: Vec3,
    n: Vec3,
    base: Vec3,
    specular: number,
  ): readonly [number, number, number] => {
    const nl = Math.hypot(n[0], n[1], n[2]) || 1
    const nnx = n[0] / nl
    const nny = n[1] / nl
    const nnz = n[2] / nl

    const rawKey = nnx * lx + nny * ly + nnz * lz
    const keyFactor = Math.max(0, rawKey) * 0.72 + Math.max(0, rawKey * 0.5 + 0.5) * 0.24
    const rimFactor = Math.max(0, nnx * rx + nny * ry + nnz * rz) * 0.22
    const hemiT = Math.max(0, Math.min(1, nny * 0.5 + 0.5))
    const hemiR = gndCol[0] * (1 - hemiT) + skyCol[0] * hemiT
    const hemiG = gndCol[1] * (1 - hemiT) + skyCol[1] * hemiT
    const hemiB = gndCol[2] * (1 - hemiT) + skyCol[2] * hemiT
    const heightAo = 0.84 + 0.16 * Math.max(0, Math.min(1, (pt[1] + 0.5) / 4.0))

    let r = base[0] * (hemiR * 0.56 + keyFactor * sunCol[0] + rimFactor * 0.78) * heightAo
    let g = base[1] * (hemiG * 0.56 + keyFactor * sunCol[1] + rimFactor * 0.88) * heightAo
    let b = base[2] * (hemiB * 0.58 + keyFactor * sunCol[2] + rimFactor * 1.05) * heightAo

    // Dappled caustic / canopy-filtered sunlight projection on upward-facing surfaces
    if (causticStrength > 1e-4 && nny > 0.08) {
      const px = pt[0] * causticScale
      const pz = pt[2] * causticScale
      const w1 = Math.sin(px + causticPhase * 1.15) * Math.cos(pz * 1.13 - causticPhase * 0.85)
      const w2 = Math.sin((px * 0.72 - pz * 0.88) * 1.4 - causticPhase * 0.72)
      const rawBand = Math.max(0, (w1 * 0.58 + w2 * 0.42 + 0.55) * 0.62)
      const depthFade =
        waterSurfaceY !== undefined && depthAtten > 0
          ? Math.exp(-Math.max(0, waterSurfaceY - pt[1]) * depthAtten * 0.55)
          : 1
      const cTerm = Math.pow(rawBand, 2.1) * causticStrength * Math.min(1, nny * 1.25) * depthFade
      r += sunCol[0] * cTerm * 0.75
      g += sunCol[1] * cTerm * 0.92
      b += sunCol[2] * cTerm * 0.96
    }

    if (specular > 0.01) {
      const vx = cam[0] - pt[0]
      const vy = cam[1] - pt[1]
      const vz = cam[2] - pt[2]
      const vl = Math.hypot(vx, vy, vz) || 1
      const hx = vx / vl + lx
      const hy = vy / vl + ly
      const hz = vz / vl + lz
      const hl = Math.hypot(hx, hy, hz) || 1
      const ndoth = Math.max(0, (nnx * hx + nny * hy + nnz * hz) / hl)
      const specTerm = Math.pow(ndoth, 28) * specular * 0.65
      r += sunCol[0] * specTerm
      g += sunCol[1] * specTerm
      b += sunCol[2] * specTerm
    }

    // Depth-dependent Beer-Lambert spectral absorption (submerged / deep basin lighting)
    if (waterSurfaceY !== undefined && depthAtten > 1e-4 && pt[1] < waterSurfaceY) {
      const depth = Math.max(0, waterSurfaceY - pt[1])
      const tr = Math.exp(-depth * depthAtten * 2.1)
      const tg = Math.exp(-depth * depthAtten * 0.88)
      const tb = Math.exp(-depth * depthAtten * 0.44)
      const scatter = 1 - Math.exp(-depth * depthAtten * 0.68)
      r = r * tr + depthTint[0] * scatter * 0.55
      g = g * tg + depthTint[1] * scatter * 0.72
      b = b * tb + depthTint[2] * scatter * 0.82
    }

    if (fogDensity > 1e-4) {
      const dist = Math.hypot(cam[0] - pt[0], cam[1] - pt[1], cam[2] - pt[2])
      const fogT = 1 - Math.exp(-Math.max(0, dist - 6) * fogDensity)
      r = r * (1 - fogT) + fogCol[0] * fogT
      g = g * (1 - fogT) + fogCol[1] * fogT
      b = b * (1 - fogT) + fogCol[2] * fogT
    }

    return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))]
  }

  for (const t of mesh.triangles) {
    if (t.alpha < 0.08) continue
    const spec = t.specular ?? 0
    if (t.normals) {
      const cA = shadeVertex(t.a, t.normals[0], t.fillColor, spec)
      const cB = shadeVertex(t.b, t.normals[1], t.fillColor, spec)
      const cC = shadeVertex(t.c, t.normals[2], t.fillColor, spec)
      triPos.push(t.a[0], t.a[1], t.a[2], t.b[0], t.b[1], t.b[2], t.c[0], t.c[1], t.c[2])
      triCol.push(cA[0], cA[1], cA[2], 1, cB[0], cB[1], cB[2], 1, cC[0], cC[1], cC[2], 1)
    } else {
      const ux = t.b[0] - t.a[0]
      const uy = t.b[1] - t.a[1]
      const uz = t.b[2] - t.a[2]
      const vx = t.c[0] - t.a[0]
      const vy = t.c[1] - t.a[1]
      const vz = t.c[2] - t.a[2]
      const fn: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
      const mid: Vec3 = [
        (t.a[0] + t.b[0] + t.c[0]) / 3,
        (t.a[1] + t.b[1] + t.c[1]) / 3,
        (t.a[2] + t.b[2] + t.c[2]) / 3,
      ]
      const c = shadeVertex(mid, fn, t.fillColor, spec)
      triPos.push(t.a[0], t.a[1], t.a[2], t.b[0], t.b[1], t.b[2], t.c[0], t.c[1], t.c[2])
      triCol.push(c[0], c[1], c[2], 1, c[0], c[1], c[2], 1, c[0], c[1], c[2], 1)
    }
  }
  if (triPos.length < 9) return null
  const digest = computeBranchDigest('tri', triPos, triCol)
  return {
    id: mesh.id,
    branchId: mesh.id,
    revision: resolveRetainedRevision(cache, mesh.id, digest),
    digest,
    positions: triPos,
    colors: triCol,
    primitiveType: 'triangles',
    unlit: true,
    doubleSided: true,
    pickable: true,
  }
}

function buildGroundShadowBranch(
  scene: RenderScenePayload,
  cache: Map<string, BranchState>,
): PlayCanvasMeshBranchInput | null {
  const atmo = scene.atmosphere
  if (!atmo || atmo.groundShadowY === undefined) return null
  const strength = Math.max(0, Math.min(0.75, atmo.shadowStrength ?? 0.38))
  if (strength <= 0.01) return null
  const groundY = atmo.groundShadowY
  const elevRad = Math.max(0.14, ((atmo.sunElevationDeg ?? 48) * Math.PI) / 180)
  const azimRad = ((atmo.sunAzimuthDeg ?? 42) * Math.PI) / 180
  const lx = Math.cos(elevRad) * Math.cos(azimRad)
  const ly = Math.max(0.15, Math.sin(elevRad))
  const lz = Math.cos(elevRad) * Math.sin(azimRad)
  const invLy = 1 / ly

  const gnd = atmo.groundBounceColor ?? [0.22, 0.28, 0.22]
  const sr = gnd[0] * (1 - strength * 0.72)
  const sg = gnd[1] * (1 - strength * 0.72)
  const sb = gnd[2] * (1 - strength * 0.65)
  const shadowY = groundY + 0.018

  const pos: Array<number> = []
  const col: Array<number> = []
  const project = (pt: Vec3): Vec3 => {
    const h = Math.max(0, pt[1] - groundY)
    return [pt[0] - lx * h * invLy, shadowY, pt[2] - lz * h * invLy]
  }
  for (const mesh of scene.geometry.meshes) {
    for (const t of mesh.triangles) {
      if (t.alpha < 0.25) continue
      if (t.a[1] <= groundY + 0.12 && t.b[1] <= groundY + 0.12 && t.c[1] <= groundY + 0.12) continue
      const pa = project(t.a)
      const pb = project(t.b)
      const pc = project(t.c)
      pos.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2])
      col.push(sr, sg, sb, 1, sr, sg, sb, 1, sr, sg, sb, 1)
    }
  }
  if (pos.length < 9) return null
  const id = '__atmosphere_ground_shadows__'
  const digest = computeBranchDigest('shadow', pos, col, strength)
  return {
    id,
    branchId: id,
    revision: resolveRetainedRevision(cache, id, digest),
    digest,
    positions: pos,
    colors: col,
    primitiveType: 'triangles',
    unlit: true,
    doubleSided: true,
    pickable: false,
  }
}

function buildEdgeMeshBranch(
  mesh: RenderScenePayload['geometry']['meshes'][number],
  lineBrightness: number,
  cache: Map<string, BranchState>,
  edgeAlphaScale = 1,
): { branch: PlayCanvasMeshBranchInput | null; edgeCount: number } {
  const edgePos: Array<number> = []
  const edgeCol: Array<number> = []
  const lineBoost = Math.max(0.2, lineBrightness)
  let edgeCount = 0
  if (edgeAlphaScale <= 0.004) return { branch: null, edgeCount: 0 }
  for (const e of mesh.edges) {
    const effAlpha = e.alpha * edgeAlphaScale
    if (effAlpha < 0.004) continue
    const boost = (e.highlight ? 1.28 : 1.0) * lineBoost * Math.max(0.35, effAlpha)
    const r = Math.min(1, e.color[0] * boost)
    const g = Math.min(1, e.color[1] * boost)
    const b = Math.min(1, e.color[2] * boost)
    edgePos.push(e.a[0], e.a[1], e.a[2], e.b[0], e.b[1], e.b[2])
    edgeCol.push(r, g, b, 1, r, g, b, 1)
    edgeCount += 1
  }
  if (edgePos.length < 6) return { branch: null, edgeCount }
  const edgeId = `${mesh.id}::edges`
  const digest = computeBranchDigest('edge', edgePos, edgeCol, lineBrightness)
  return {
    edgeCount,
    branch: {
      id: edgeId,
      branchId: `${mesh.id}:edges`,
      revision: resolveRetainedRevision(cache, edgeId, digest),
      digest,
      positions: edgePos,
      colors: edgeCol,
      primitiveType: 'lines',
      unlit: true,
      pickable: false,
    },
  }
}

function buildCurveBranch(
  curve: RenderScenePayload['geometry']['curves'][number],
  lineBrightness: number,
  cache: Map<string, BranchState>,
): { branch: PlayCanvasMeshBranchInput | null; curveCount: number } {
  const pts = curve.points
  const segCount = curve.closed ? pts.length : pts.length - 1
  if (segCount <= 0) return { branch: null, curveCount: 0 }
  const cPos: Array<number> = []
  const cCol: Array<number> = []
  const lineBoost = Math.max(0.2, lineBrightness)
  let curveCount = 0
  for (let i = 0; i < segCount; i++) {
    const a = pts[i]!
    const b = pts[(i + 1) % pts.length]!
    const alphaA = curve.alphas ? (curve.alphas[i] ?? curve.alpha) : curve.alpha
    const alphaB = curve.alphas ? (curve.alphas[(i + 1) % pts.length] ?? curve.alpha) : curve.alpha
    if (alphaA < 0.004 && alphaB < 0.004) continue
    const sA = lineBoost * Math.max(0.35, alphaA)
    const sB = lineBoost * Math.max(0.35, alphaB)
    cPos.push(a[0], a[1], a[2], b[0], b[1], b[2])
    cCol.push(
      Math.min(1, curve.color[0] * sA),
      Math.min(1, curve.color[1] * sA),
      Math.min(1, curve.color[2] * sA),
      1,
      Math.min(1, curve.color[0] * sB),
      Math.min(1, curve.color[1] * sB),
      Math.min(1, curve.color[2] * sB),
      1,
    )
    curveCount += 1
  }
  if (cPos.length < 6) return { branch: null, curveCount }
  const digest = computeBranchDigest('curve', cPos, cCol, lineBrightness)
  return {
    curveCount,
    branch: {
      id: curve.id,
      branchId: curve.id,
      revision: resolveRetainedRevision(cache, curve.id, digest),
      digest,
      positions: cPos,
      colors: cCol,
      primitiveType: 'lines',
      unlit: true,
      pickable: true,
    },
  }
}

function buildPointBranch(
  pcField: RenderScenePayload['geometry']['points'][number],
  pointScale: number,
  cache: Map<string, BranchState>,
): PlayCanvasMeshBranchInput | null {
  const pPos: Array<number> = []
  const pCol: Array<number> = []
  for (let i = 0; i < pcField.points.length; i++) {
    const alpha = pcField.alphas[i] ?? 1
    if (alpha < 0.005) continue
    const p = pcField.points[i]!
    const c = pcField.colors[i] ?? [1, 0.75, 0.2]
    const boost = Math.max(0.45, alpha)
    pPos.push(p[0], p[1], p[2])
    pCol.push(Math.min(1, c[0] * boost), Math.min(1, c[1] * boost), Math.min(1, c[2] * boost), 1)
  }
  if (pPos.length < 3) return null
  const digest = computeBranchDigest('pts', pPos, pCol, pointScale)
  return {
    id: pcField.id,
    branchId: pcField.id,
    revision: resolveRetainedRevision(cache, pcField.id, digest),
    digest,
    positions: pPos,
    colors: pCol,
    primitiveType: 'points',
    unlit: true,
    pickable: false,
  }
}

function collectSemanticGlyphSamples(
  scene: RenderScenePayload,
  project: (pt: Vec3) => { x: number; y: number; visible: boolean; ndcZ: number },
  cssWidth: number,
  cssHeight: number,
): Array<SemanticGlyphSample> {
  const samples: Array<SemanticGlyphSample> = []
  const push = (
    pt: Vec3,
    glyph: string,
    semanticId: string,
    value: number,
    rgb: readonly [number, number, number],
  ) => {
    const proj = project(pt)
    if (!proj.visible) return
    const normX = proj.x / Math.max(1, cssWidth)
    const normY = proj.y / Math.max(1, cssHeight)
    if (normX < 0 || normX > 1 || normY < 0 || normY > 1) return
    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    const lift = luma < 0.48 ? 0.48 / Math.max(0.14, luma) : 1.0
    samples.push({
      id: semanticId,
      normX,
      normY,
      value,
      depth: proj.ndcZ,
      glyph,
      color: [
        Math.min(255, Math.round(Math.min(1, rgb[0] * lift) * 255)),
        Math.min(255, Math.round(Math.min(1, rgb[1] * lift) * 255)),
        Math.min(255, Math.round(Math.min(1, rgb[2] * lift) * 255)),
      ],
    })
  }
  for (const mesh of scene.geometry.meshes) {
    for (const e of mesh.edges) {
      const mid: Vec3 = [(e.a[0] + e.b[0]) * 0.5, (e.a[1] + e.b[1]) * 0.5, (e.a[2] + e.b[2]) * 0.5]
      push(e.a, e.highlight ? '#' : '+', mesh.id, e.highlight ? 0.92 : 0.68, e.color)
      push(mid, ':', mesh.id, 0.52, e.color)
    }
  }
  for (const curve of scene.geometry.curves) {
    for (const pt of curve.points) push(pt, '*', curve.id, 0.78, curve.color)
  }
  for (const pcField of scene.geometry.points) {
    for (let i = 0; i < pcField.points.length; i++) {
      push(pcField.points[i]!, '.', pcField.id, 0.4, pcField.colors[i] ?? [1, 0.78, 0.35])
    }
  }
  return samples
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  pw: number,
  ph: number,
): void {
  const imgAspect = img.naturalWidth / img.naturalHeight
  const canvasAspect = pw / Math.max(1, ph)
  let sx = 0
  let sy = 0
  let sw = img.naturalWidth
  let sh = img.naturalHeight
  if (imgAspect > canvasAspect) {
    sw = img.naturalHeight * canvasAspect
    sx = (img.naturalWidth - sw) * 0.5
  } else {
    sh = img.naturalWidth / canvasAspect
    sy = (img.naturalHeight - sh) * 0.5
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, pw, ph)
}

function drawCompositePlate(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  composite: CompositeOutput,
  focalScreen: { x: number; y: number; visible: boolean },
  pw: number,
  ph: number,
  dpr: number,
): void {
  const alpha = Math.max(0, Math.min(1, composite.opacity))
  if (composite.mode === 'crossfade') {
    ctx.globalAlpha = alpha
    drawCoverImage(ctx, img, pw, ph)
    return
  }
  if (composite.mode === 'horizontal-wipe') {
    ctx.beginPath()
    ctx.rect(0, 0, pw * alpha, ph)
    ctx.clip()
    ctx.globalAlpha = 1
    drawCoverImage(ctx, img, pw, ph)
    return
  }
  const cx = focalScreen.visible ? focalScreen.x : pw * 0.5
  const cy = focalScreen.visible ? focalScreen.y : ph * 0.5
  const maxR = Math.hypot(Math.max(cx, pw - cx), Math.max(cy, ph - cy))
  const radius = maxR * Math.pow(alpha, 0.72)
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, Math.max(1, radius), 0, Math.PI * 2)
  ctx.clip()
  ctx.globalAlpha = Math.min(1, alpha * 1.35)
  drawCoverImage(ctx, img, pw, ph)
  ctx.restore()
  if (alpha > 0.04 && alpha < 0.96) {
    ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - alpha) * 0.55})`
    ctx.lineWidth = 2 * dpr
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(1, radius), 0, Math.PI * 2)
    ctx.stroke()
  }
}

export class ProceduralPlayCanvasRenderer {
  readonly outputCanvas: HTMLCanvasElement
  private readonly ctx2d: CanvasRenderingContext2D | null
  private readonly pcCanvas: HTMLCanvasElement | null
  private playcanvas: PlayCanvasSceneProvider | null = null
  private fallback: ProceduralWebGLRenderer | null = null

  private asciiCanvas: HTMLCanvasElement | null = null
  private asciiRenderer: TextmodeAsciiRenderer | null = null
  private presentationMode: ProceduralPresentationMode
  private readonly onAsciiReady: (() => void) | undefined

  private readonly imageCache = new Map<string, HTMLImageElement>()
  private readonly branchCache = new Map<string, BranchState>()
  private lastVp: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  private cssWidth = 1280
  private cssHeight = 720
  private dpr = 1
  private sceneRevision = 0
  private lastGeometrySignature = ''
  private lastPcReceipt: PlayCanvasFrameReceipt | null = null
  private lastFrameMs = 0
  private lastAsciiCols = 0
  private lastAsciiRows = 0
  private lastEffectiveMode: ProceduralPresentationMode = 'shaded'
  private lastDegradedReason: string | undefined = undefined
  private deviceLost = false
  private readonly onDeviceLossChange?: (status: { readonly lost: boolean; readonly reason?: string }) => void
  private readonly handlePcContextLost = (event: Event): void => {
    event.preventDefault()
    this.deviceLost = true
    this.lastDegradedReason = 'playcanvas-webgl-context-lost'
    this.onDeviceLossChange?.({ lost: true, reason: this.lastDegradedReason })
  }
  private readonly handlePcContextRestored = (): void => {
    this.deviceLost = false
    this.lastDegradedReason = undefined
    this.branchCache.clear()
    this.onDeviceLossChange?.({ lost: false })
  }
  private disposed = false

  constructor(
    canvas: HTMLCanvasElement,
    options: ProceduralPlayCanvasRendererOptions = {},
  ) {
    this.outputCanvas = canvas
    this.presentationMode = options.presentationMode ?? 'shaded'
    this.lastEffectiveMode = this.presentationMode
    this.onAsciiReady = options.onAsciiReady
    this.onDeviceLossChange = options.onDeviceLossChange

    let pc: PlayCanvasSceneProvider | null = null
    let pcCanvas: HTMLCanvasElement | null = null
    let ctx2d: CanvasRenderingContext2D | null = null
    let initError: string | undefined
    try {
      ctx2d = canvas.getContext('2d')
      if (!ctx2d) throw new Error('2D compositor context unavailable.')
      pcCanvas = document.createElement('canvas')
      pcCanvas.width = Math.max(16, canvas.width || 1280)
      pcCanvas.height = Math.max(16, canvas.height || 720)
      pc = PlayCanvasSceneProvider.createWebGL2Sync(pcCanvas, {
        preserveDrawingBuffer: true,
        antialias: true,
        enableDefaultLight: options.enableDefaultLight ?? false,
      })
    } catch (err) {
      initError = err instanceof Error ? err.message : 'playcanvas-webgl2-init-failed'
      pc = null
      pcCanvas = null
    }

    if (pc && pcCanvas && ctx2d) {
      this.playcanvas = pc
      this.pcCanvas = pcCanvas
      this.ctx2d = ctx2d
      pcCanvas.addEventListener('webglcontextlost', this.handlePcContextLost)
      pcCanvas.addEventListener('webglcontextrestored', this.handlePcContextRestored)
    } else {
      this.playcanvas = null
      this.pcCanvas = null
      this.ctx2d = null
      this.lastEffectiveMode = 'shaded'
      this.lastDegradedReason = initError ?? 'playcanvas-unavailable:webgl2-fallback'
      this.fallback = new ProceduralWebGLRenderer(canvas)
    }
  }

  getEngine(): 'playcanvas' | 'webgl2-fallback' {
    return this.playcanvas ? 'playcanvas' : 'webgl2-fallback'
  }

  getBackend(): string {
    return this.playcanvas ? `playcanvas-${this.playcanvas.getCapabilities().backend}` : 'webgl2-fallback'
  }

  getPresentationMode(): ProceduralPresentationMode {
    return this.presentationMode
  }

  setPresentationMode(mode: ProceduralPresentationMode): void {
    this.presentationMode = mode
    if (mode !== 'shaded') {
      const ascii = this.ensureAsciiRenderer()
      ascii?.setMode(mode === 'raster-ascii' ? 'raster' : 'semantic-glyphs')
    }
  }

  getPlayCanvasProvider(): PlayCanvasSceneProvider | null {
    return this.playcanvas
  }

  getAsciiRenderer(): TextmodeAsciiRenderer | null {
    return this.asciiRenderer
  }

  getTelemetry(): ProceduralPlayCanvasTelemetry {
    const snap = this.playcanvas?.getResourceSnapshot()
    return {
      engine: this.getEngine(),
      backend: this.getBackend(),
      version: this.playcanvas?.version ?? 'webgl2-legacy',
      presentationMode: this.presentationMode,
      effectivePresentationMode: this.lastEffectiveMode,
      ...(this.lastDegradedReason ? { degradedReason: this.lastDegradedReason } : {}),
      deviceLost: this.deviceLost || Boolean(this.playcanvas && !this.playcanvas.isReady()),
      drawnPrimitives: this.lastPcReceipt?.drawnPrimitives ?? 0,
      retainedMeshes: snap?.meshes ?? 0,
      retainedBuffers: snap?.buffers ?? 0,
      frameMs: this.lastFrameMs,
      sourceFrameToken: this.lastPcReceipt?.sourceFrameToken ?? '',
      asciiCols: this.lastAsciiCols,
      asciiRows: this.lastAsciiRows,
    }
  }

  async handleDeviceLoss(
    mode: 'recoverable-webgpu' | 'recoverable-webgl' | 'unavailable-after-loss' | 'failed-restoration',
  ): Promise<{ readonly recovered: boolean; readonly reason?: string }> {
    if (!this.playcanvas) {
      return { recovered: false, reason: this.lastDegradedReason ?? 'playcanvas-unavailable' }
    }
    this.deviceLost = true
    this.onDeviceLossChange?.({ lost: true, reason: `device-loss:${mode}` })
    const res = await this.playcanvas.handleDeviceLoss(mode)
    const recovered = res.status === 'recovered'
    this.deviceLost = !recovered
    this.lastDegradedReason = recovered ? undefined : (res.reason ?? `device-loss-unrecovered:${mode}`)
    if (recovered) {
      this.branchCache.clear()
    }
    this.onDeviceLossChange?.({ lost: this.deviceLost, reason: this.lastDegradedReason })
    return { recovered, ...(this.lastDegradedReason ? { reason: this.lastDegradedReason } : {}) }
  }

  /** DPR-safe semantic picking across Shaded, Raster ASCII, and Semantic Glyphs modes. */
  async pickAt(pixelX: number, pixelY: number): Promise<PlayCanvasPickResult | null> {
    if (!this.playcanvas || this.disposed) return null
    if (this.presentationMode !== 'shaded' && this.asciiRenderer?.isReady) {
      const mapped = this.asciiRenderer.mapDisplayToSource(pixelX, pixelY)
      if (this.presentationMode === 'semantic-glyphs' && mapped.semanticCell && mapped.semanticCell.sampleIds.length > 0) {
        return {
          status: 'hit',
          pickedId: mapped.semanticCell.sampleIds[0]!,
          candidates: [...mapped.semanticCell.sampleIds],
          binding: mapped.binding,
        }
      }
      return this.playcanvas.pickAt(mapped.sourceX, mapped.sourceY, mapped.binding)
    }
    return this.playcanvas.pickAt(pixelX, pixelY)
  }

  resize(cssWidth: number, cssHeight: number, dpr = 1): void {
    if (this.disposed) return
    this.cssWidth = Math.max(16, Math.round(cssWidth))
    this.cssHeight = Math.max(16, Math.round(cssHeight))
    this.dpr = Math.max(1, Math.min(2, dpr))

    if (this.fallback) {
      this.fallback.resize(this.cssWidth, this.cssHeight, this.dpr)
      return
    }

    const pw = Math.round(this.cssWidth * this.dpr)
    const ph = Math.round(this.cssHeight * this.dpr)
    if (this.outputCanvas.width !== pw || this.outputCanvas.height !== ph) {
      this.outputCanvas.width = pw
      this.outputCanvas.height = ph
    }
    this.playcanvas?.resize(this.cssWidth, this.cssHeight, this.dpr)
    this.asciiRenderer?.resize(this.cssWidth, this.cssHeight, this.dpr)
  }

  async preloadAsset(assetId: string, dataUrl: string): Promise<HTMLImageElement> {
    if (this.fallback) return this.fallback.preloadAsset(assetId, dataUrl)
    const existing = this.imageCache.get(assetId)
    if (existing && existing.complete && existing.naturalWidth > 0) return existing
    const img = new Image()
    img.decoding = 'async'
    const resolved = await new Promise<HTMLImageElement>((resolve, reject) => {
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error(`Failed to decode image asset "${assetId}"`))
      img.src = dataUrl
    })
    this.imageCache.set(assetId, resolved)
    return resolved
  }

  projectWorldToScreen(point: Vec3): { x: number; y: number; visible: boolean; ndcZ: number } {
    if (this.fallback) return this.fallback.projectWorldToScreen(point)
    if (this.playcanvas) return this.playcanvas.projectWorldToScreen(point)
    return projectPoint(this.lastVp, point, this.cssWidth, this.cssHeight)
  }

  isReady(): boolean {
    if (this.disposed) return false
    if (this.fallback) return this.fallback.isReady()
    return Boolean(this.playcanvas?.isReady())
  }

  private ensureAsciiRenderer(): TextmodeAsciiRenderer | null {
    if (this.disposed || !this.playcanvas || !this.pcCanvas) return null
    if (this.asciiRenderer) return this.asciiRenderer
    try {
      const canvas = document.createElement('canvas')
      this.asciiCanvas = canvas
      const renderer = new TextmodeAsciiRenderer(canvas, {
        width: this.cssWidth,
        height: this.cssHeight,
        cellSize: this.cssWidth < 520 ? 9 : 10,
        dpr: this.dpr,
        mode: this.presentationMode === 'semantic-glyphs' ? 'semantic-glyphs' : 'raster',
        style: { colorMode: 'sampled', backgroundColor: [11, 15, 24] },
      })
      renderer.attachSourceCanvas(this.pcCanvas)
      this.asciiRenderer = renderer
      void renderer.waitReady().then(() => {
        if (!this.disposed) this.onAsciiReady?.()
      })
      return renderer
    } catch {
      this.asciiCanvas = null
      this.asciiRenderer = null
      return null
    }
  }

  private emptyReceipt(pw: number, ph: number, shadersReady: boolean): ProceduralRenderReceipt {
    return {
      shadersReady,
      drawnTriangles: 0,
      drawnEdges: 0,
      drawnCurves: 0,
      drawnPoints: 0,
      drawnPrimitives: 0,
      hasCompositeImage: false,
      width: pw,
      height: ph,
      subjectRendered: false,
      engine: 'playcanvas',
      backend: this.getBackend(),
      presentationMode: this.presentationMode,
      effectivePresentationMode: this.lastEffectiveMode,
      ...(this.lastDegradedReason ? { degradedReason: this.lastDegradedReason } : {}),
      deviceLost: this.deviceLost,
    }
  }

  private translateSceneBranches(scene: RenderScenePayload): {
    meshes: Array<PlayCanvasMeshBranchInput>
    drawnEdgesCount: number
    drawnCurvesCount: number
    geometrySignature: string
  } {
    const meshes: Array<PlayCanvasMeshBranchInput> = []
    let drawnEdgesCount = 0
    let drawnCurvesCount = 0
    const seenIds = new Set<string>()
    const sigParts: Array<string> = []

    const edgeScale = scene.atmosphere?.edgeAlphaScale ?? 1
    const shadowBranch = buildGroundShadowBranch(scene, this.branchCache)
    if (shadowBranch) {
      meshes.push(shadowBranch)
      seenIds.add(shadowBranch.id)
      sigParts.push(`${shadowBranch.id}:${shadowBranch.digest}`)
    }
    for (const mesh of scene.geometry.meshes) {
      const solid = buildSolidMeshBranch(mesh, this.branchCache, scene.atmosphere, scene.camera.position)
      if (solid) {
        meshes.push(solid)
        seenIds.add(solid.id)
        sigParts.push(`${solid.id}:${solid.digest}`)
      }
      const edgeRes = buildEdgeMeshBranch(mesh, scene.lineBrightness, this.branchCache, edgeScale)
      drawnEdgesCount += edgeRes.edgeCount
      if (edgeRes.branch) {
        meshes.push(edgeRes.branch)
        seenIds.add(edgeRes.branch.id)
        sigParts.push(`${edgeRes.branch.id}:${edgeRes.branch.digest}`)
      }
    }
    for (const curve of scene.geometry.curves) {
      const curveRes = buildCurveBranch(curve, scene.lineBrightness, this.branchCache)
      drawnCurvesCount += curveRes.curveCount
      if (curveRes.branch) {
        meshes.push(curveRes.branch)
        seenIds.add(curveRes.branch.id)
        sigParts.push(`${curveRes.branch.id}:${curveRes.branch.digest}`)
      }
    }
    for (const pcField of scene.geometry.points) {
      const ptBranch = buildPointBranch(pcField, scene.pointScale, this.branchCache)
      if (ptBranch) {
        meshes.push(ptBranch)
        seenIds.add(ptBranch.id)
        sigParts.push(`${ptBranch.id}:${ptBranch.digest}`)
      }
    }
    for (const cachedId of this.branchCache.keys()) {
      if (!seenIds.has(cachedId)) this.branchCache.delete(cachedId)
    }
    return { meshes, drawnEdgesCount, drawnCurvesCount, geometrySignature: sigParts.join('|') }
  }

  private renderAsciiPresentation(
    scene: RenderScenePayload,
    pcCanvas: HTMLCanvasElement,
    pcReceipt: PlayCanvasFrameReceipt,
  ): { readonly canvas: HTMLCanvasElement; readonly effectiveMode: ProceduralPresentationMode; readonly degradedReason?: string } {
    this.lastAsciiCols = 0
    this.lastAsciiRows = 0
    if (this.presentationMode === 'shaded') {
      return { canvas: pcCanvas, effectiveMode: 'shaded' }
    }
    const ascii = this.ensureAsciiRenderer()
    if (!ascii || !this.asciiCanvas) {
      return {
        canvas: pcCanvas,
        effectiveMode: 'shaded',
        degradedReason: 'ascii-renderer-unavailable',
      }
    }

    ascii.setStyle({
      backgroundColor: [
        Math.round(scene.backgroundColor[0] * 255),
        Math.round(scene.backgroundColor[1] * 255),
        Math.round(scene.backgroundColor[2] * 255),
      ],
      colorMode: 'sampled',
    })
    const binding = {
      sourceFrameToken: pcReceipt.sourceFrameToken,
      sceneRevision: pcReceipt.sceneRevision,
      viewId: pcReceipt.viewId,
      cameraRevision: pcReceipt.cameraRevision,
    }
    if (this.presentationMode === 'raster-ascii') {
      ascii.setMode('raster')
      ascii.attachSourceCanvas(pcCanvas)
      const receipt = ascii.renderFrame({ binding })
      if (receipt.ready) {
        this.lastAsciiCols = receipt.columns
        this.lastAsciiRows = receipt.rows
        return { canvas: this.asciiCanvas, effectiveMode: 'raster-ascii' }
      }
      return {
        canvas: pcCanvas,
        effectiveMode: 'shaded',
        degradedReason: ascii.getCapabilities().reason ?? 'ascii-raster-not-ready',
      }
    }
    ascii.setMode('semantic-glyphs')
    const samples = collectSemanticGlyphSamples(
      scene,
      (pt) => this.projectWorldToScreen(pt),
      this.cssWidth,
      this.cssHeight,
    )
    const receipt = ascii.renderFrame({ binding, semanticSamples: samples })
    if (receipt.ready) {
      this.lastAsciiCols = receipt.columns
      this.lastAsciiRows = receipt.rows
      return { canvas: this.asciiCanvas, effectiveMode: 'semantic-glyphs' }
    }
    return {
      canvas: pcCanvas,
      effectiveMode: 'shaded',
      degradedReason: ascii.getCapabilities().reason ?? 'ascii-semantic-not-ready',
    }
  }

  private compositeToStage(
    ctx: CanvasRenderingContext2D,
    drawnSource: HTMLCanvasElement,
    composite: CompositeOutput,
    scene: RenderScenePayload,
    pw: number,
    ph: number,
    assetLookup?: (id: string) => string | undefined,
  ): boolean {
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.drawImage(drawnSource, 0, 0, pw, ph)
    // Atmospheric zenith-to-horizon tint in shaded mode so 3D subjects sit inside
    // a legible daylight or studio depth field rather than an unlit void.
    if (this.lastEffectiveMode === 'shaded') {
      const skyGrad = ctx.createLinearGradient(0, 0, 0, ph)
      const zc = scene.atmosphere?.skyZenithColor
      const hc = scene.atmosphere?.skyHorizonColor
      if (zc || hc) {
        const z = zc ?? [0.35, 0.55, 0.78]
        const h = hc ?? [0.76, 0.84, 0.88]
        skyGrad.addColorStop(
          0,
          `rgba(${Math.round(z[0] * 255)}, ${Math.round(z[1] * 255)}, ${Math.round(z[2] * 255)}, 0.22)`,
        )
        skyGrad.addColorStop(
          0.55,
          `rgba(${Math.round(h[0] * 255)}, ${Math.round(h[1] * 255)}, ${Math.round(h[2] * 255)}, 0.1)`,
        )
        skyGrad.addColorStop(1, 'rgba(18, 22, 20, 0.08)')
      } else {
        skyGrad.addColorStop(0, 'rgba(64, 98, 156, 0.16)')
        skyGrad.addColorStop(0.55, 'rgba(26, 40, 68, 0.04)')
        skyGrad.addColorStop(1, 'rgba(10, 14, 22, 0.14)')
      }
      ctx.globalCompositeOperation = 'screen'
      ctx.fillStyle = skyGrad
      ctx.fillRect(0, 0, pw, ph)
      ctx.globalCompositeOperation = 'source-over'
    }
    let hasCompositeImage = false
    if (composite.assetId && composite.opacity > 0.002) {
      const img = this.imageCache.get(composite.assetId)
      if (!img && assetLookup) {
        const url = assetLookup(composite.assetId)
        if (url) void this.preloadAsset(composite.assetId, url)
      }
      if (img && img.complete && img.naturalWidth > 0) {
        hasCompositeImage = true
        const focalCss = scene.focalWorldPoint
          ? this.projectWorldToScreen(scene.focalWorldPoint)
          : { x: this.cssWidth * 0.5, y: this.cssHeight * 0.5, visible: true }
        drawCompositePlate(
          ctx,
          img,
          composite,
          { x: focalCss.x * this.dpr, y: focalCss.y * this.dpr, visible: focalCss.visible },
          pw,
          ph,
          this.dpr,
        )
      }
    }
    ctx.restore()
    return hasCompositeImage
  }

  render(
    composite: CompositeOutput | null,
    assetLookup?: (id: string) => string | undefined,
  ): ProceduralRenderReceipt {
    if (this.fallback) {
      const fb = this.fallback.render(composite, assetLookup)
      this.lastEffectiveMode = 'shaded'
      return {
        ...fb,
        engine: 'webgl2-fallback',
        backend: 'webgl2-fallback',
        presentationMode: this.presentationMode,
        effectivePresentationMode: 'shaded',
        degradedReason:
          fb.degradedReason ??
          this.lastDegradedReason ??
          (this.presentationMode !== 'shaded'
            ? 'playcanvas-unavailable:ascii-disabled-in-webgl2-fallback'
            : 'playcanvas-unavailable:webgl2-fallback'),
      }
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const pw = this.outputCanvas.width
    const ph = this.outputCanvas.height
    const ctx = this.ctx2d
    const pc = this.playcanvas
    const pcCanvas = this.pcCanvas
    if (this.disposed || !ctx || !pc || !pcCanvas || !pc.isReady()) {
      return this.emptyReceipt(pw, ph, false)
    }
    if (!composite || !composite.scene) {
      ctx.fillStyle = '#050507'
      ctx.fillRect(0, 0, pw, ph)
      return this.emptyReceipt(pw, ph, true)
    }

    const scene: RenderScenePayload = composite.scene
    this.lastVp = buildViewProjection(scene.camera, pw / Math.max(1, ph))
    const { meshes, drawnEdgesCount, drawnCurvesCount, geometrySignature } =
      this.translateSceneBranches(scene)
    if (geometrySignature !== this.lastGeometrySignature || this.sceneRevision === 0) {
      this.sceneRevision += 1
      this.lastGeometrySignature = geometrySignature
    }

    const skyBg = scene.atmosphere?.skyHorizonColor
    const bgR = skyBg
      ? Math.max(0.045, Math.min(1, scene.backgroundColor[0] * 0.4 + skyBg[0] * 0.6))
      : Math.max(0.045, scene.backgroundColor[0])
    const bgG = skyBg
      ? Math.max(0.062, Math.min(1, scene.backgroundColor[1] * 0.4 + skyBg[1] * 0.6))
      : Math.max(0.062, scene.backgroundColor[1])
    const bgB = skyBg
      ? Math.max(0.095, Math.min(1, scene.backgroundColor[2] * 0.4 + skyBg[2] * 0.6))
      : Math.max(0.095, scene.backgroundColor[2])
    const pcReceipt = pc.renderScene({
      sceneRevision: this.sceneRevision,
      backgroundColor: [bgR, bgG, bgB, 1],
      camera: {
        position: scene.camera.position,
        target: scene.camera.target,
        up: scene.camera.up,
        fovDeg: scene.camera.fovDeg,
        orthoBlend: scene.camera.orthoBlend,
        orthoHeight: scene.camera.orthoHeight,
        near: scene.camera.near,
        far: scene.camera.far,
      },
      meshes,
      enableDefaultLight: false,
    })
    this.lastPcReceipt = pcReceipt

    const asciiPass = this.renderAsciiPresentation(scene, pcCanvas, pcReceipt)
    this.lastEffectiveMode = asciiPass.effectiveMode
    this.lastDegradedReason = asciiPass.degradedReason
    const hasCompositeImage = this.compositeToStage(ctx, asciiPass.canvas, composite, scene, pw, ph, assetLookup)
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastFrameMs = Math.max(0, t1 - t0)
    const drawnPrimitives = pcReceipt.drawnTriangles + drawnEdgesCount + drawnCurvesCount + pcReceipt.drawnPoints

    return {
      shadersReady: pcReceipt.shadersReady,
      drawnTriangles: pcReceipt.drawnTriangles,
      drawnEdges: drawnEdgesCount,
      drawnCurves: drawnCurvesCount,
      drawnPoints: pcReceipt.drawnPoints,
      drawnPrimitives,
      hasCompositeImage,
      width: pw,
      height: ph,
      subjectRendered: pw > 0 && ph > 0 && (drawnPrimitives > 0 || hasCompositeImage),
      engine: 'playcanvas',
      backend: this.getBackend(),
      presentationMode: this.presentationMode,
      effectivePresentationMode: asciiPass.effectiveMode,
      ...(asciiPass.degradedReason ? { degradedReason: asciiPass.degradedReason } : {}),
      deviceLost: this.deviceLost,
      sourceFrameToken: pcReceipt.sourceFrameToken,
      sceneRevision: pcReceipt.sceneRevision,
      frameMs: this.lastFrameMs,
    }
  }

  capturePngDataUrl(): string {
    if (this.fallback) return this.fallback.capturePngDataUrl()
    return this.outputCanvas.toDataURL('image/png')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.pcCanvas) {
      this.pcCanvas.removeEventListener('webglcontextlost', this.handlePcContextLost)
      this.pcCanvas.removeEventListener('webglcontextrestored', this.handlePcContextRestored)
    }
    this.asciiRenderer?.dispose()
    this.asciiRenderer = null
    this.asciiCanvas = null
    this.playcanvas?.dispose()
    this.playcanvas = null
    this.fallback?.dispose()
    this.fallback = null
    this.imageCache.clear()
    this.branchCache.clear()
  }
}
