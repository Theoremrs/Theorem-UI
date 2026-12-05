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
}

export interface ProceduralPlayCanvasTelemetry {
  readonly engine: 'playcanvas' | 'webgl2-fallback'
  readonly backend: string
  readonly version: string
  readonly presentationMode: ProceduralPresentationMode
  readonly drawnPrimitives: number
  readonly retainedMeshes: number
  readonly retainedBuffers: number
  readonly frameMs: number
  readonly sourceFrameToken: string
  readonly asciiCols: number
  readonly asciiRows: number
}

function fastBranchDigest(
  kind: string,
  count: number,
  sampleA: number,
  sampleB: number,
  sampleC: number,
  extra = 0,
): string {
  return `${kind}:${count}:${sampleA.toFixed(4)}:${sampleB.toFixed(4)}:${sampleC.toFixed(4)}:${extra.toFixed(3)}`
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
  private lastVp: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  private cssWidth = 1280
  private cssHeight = 720
  private dpr = 1
  private sceneRevision = 0
  private lastPcReceipt: PlayCanvasFrameReceipt | null = null
  private lastFrameMs = 0
  private lastAsciiCols = 0
  private lastAsciiRows = 0
  private disposed = false

  constructor(
    canvas: HTMLCanvasElement,
    options: ProceduralPlayCanvasRendererOptions = {},
  ) {
    this.outputCanvas = canvas
    this.presentationMode = options.presentationMode ?? 'shaded'
    this.onAsciiReady = options.onAsciiReady

    let pc: PlayCanvasSceneProvider | null = null
    let pcCanvas: HTMLCanvasElement | null = null
    let ctx2d: CanvasRenderingContext2D | null = null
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
    } catch {
      pc = null
      pcCanvas = null
    }

    if (pc && pcCanvas && ctx2d) {
      this.playcanvas = pc
      this.pcCanvas = pcCanvas
      this.ctx2d = ctx2d
    } else {
      this.playcanvas = null
      this.pcCanvas = null
      this.ctx2d = null
      this.fallback = new ProceduralWebGLRenderer(canvas)
    }
  }

  getEngine(): 'playcanvas' | 'webgl2-fallback' {
    return this.playcanvas ? 'playcanvas' : 'webgl2-fallback'
  }

  getBackend(): string {
    if (this.playcanvas) {
      return `playcanvas-${this.playcanvas.getCapabilities().backend}`
    }
    return 'webgl2-fallback'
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
      drawnPrimitives: this.lastPcReceipt?.drawnPrimitives ?? 0,
      retainedMeshes: snap?.meshes ?? 0,
      retainedBuffers: snap?.buffers ?? 0,
      frameMs: this.lastFrameMs,
      sourceFrameToken: this.lastPcReceipt?.sourceFrameToken ?? '',
      asciiCols: this.lastAsciiCols,
      asciiRows: this.lastAsciiRows,
    }
  }

  async pickAt(pixelX: number, pixelY: number): Promise<PlayCanvasPickResult | null> {
    if (!this.playcanvas || this.disposed) return null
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
    if (this.fallback) {
      return this.fallback.preloadAsset(assetId, dataUrl)
    }
    const existing = this.imageCache.get(assetId)
    if (existing && existing.complete && existing.naturalWidth > 0) {
      return existing
    }
    const img = new Image()
    img.decoding = 'async'
    const loaded = new Promise<HTMLImageElement>((resolve, reject) => {
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error(`Failed to decode image asset "${assetId}"`))
    })
    img.src = dataUrl
    const resolved = await loaded
    this.imageCache.set(assetId, resolved)
    return resolved
  }

  projectWorldToScreen(point: Vec3): { x: number; y: number; visible: boolean; ndcZ: number } {
    if (this.fallback) {
      return this.fallback.projectWorldToScreen(point)
    }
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
        cellSize: 11,
        dpr: this.dpr,
        mode: this.presentationMode === 'semantic-glyphs' ? 'semantic-glyphs' : 'raster',
        style: {
          colorMode: 'sampled',
          backgroundColor: [5, 5, 7],
        },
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

  render(
    composite: CompositeOutput | null,
    assetLookup?: (id: string) => string | undefined,
  ): ProceduralRenderReceipt {
    if (this.fallback) {
      const rec = this.fallback.render(composite, assetLookup)
      return {
        ...rec,
        engine: 'webgl2-fallback',
        backend: 'webgl2-fallback',
        presentationMode: 'shaded',
      }
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const pw = this.outputCanvas.width
    const ph = this.outputCanvas.height
    const ctx = this.ctx2d
    const pc = this.playcanvas
    const pcCanvas = this.pcCanvas

    if (this.disposed || !ctx || !pc || !pcCanvas || !pc.isReady()) {
      return {
        shadersReady: false,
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
      }
    }

    if (!composite || !composite.scene) {
      ctx.fillStyle = '#050507'
      ctx.fillRect(0, 0, pw, ph)
      return {
        shadersReady: true,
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
      }
    }

    const scene: RenderScenePayload = composite.scene
    const aspect = pw / Math.max(1, ph)
    const vp = buildViewProjection(scene.camera, aspect)
    this.lastVp = vp
    this.sceneRevision += 1

    const meshes: Array<PlayCanvasMeshBranchInput> = []
    let drawnEdgesCount = 0
    let drawnCurvesCount = 0

    // Translate procedural meshes into retained PlayCanvas solid + structural edge branches
    for (const mesh of scene.geometry.meshes) {
      const triPos: Array<number> = []
      const triCol: Array<number> = []
      for (const t of mesh.triangles) {
        if (t.alpha < 0.08) continue
        const ux = t.b[0] - t.a[0]
        const uy = t.b[1] - t.a[1]
        const uz = t.b[2] - t.a[2]
        const vx = t.c[0] - t.a[0]
        const vy = t.c[1] - t.a[1]
        const vz = t.c[2] - t.a[2]
        let nx = uy * vz - uz * vy
        let ny = uz * vx - ux * vz
        let nz = ux * vy - uy * vx
        const nl = Math.hypot(nx, ny, nz) || 1
        nx /= nl
        ny /= nl
        nz /= nl
        const ndl = Math.abs(nx * 0.25 + ny * 0.85 + nz * 0.45) / Math.hypot(0.25, 0.85, 0.45)
        const shade = 0.72 + 0.52 * ndl
        const r = Math.min(1, t.fillColor[0] * shade)
        const g = Math.min(1, t.fillColor[1] * shade)
        const b = Math.min(1, t.fillColor[2] * shade)
        triPos.push(t.a[0], t.a[1], t.a[2], t.b[0], t.b[1], t.b[2], t.c[0], t.c[1], t.c[2])
        triCol.push(r, g, b, 1, r, g, b, 1, r, g, b, 1)
      }
      if (triPos.length >= 9) {
        meshes.push({
          id: `${mesh.id}::solid`,
          branchId: mesh.id,
          revision: this.sceneRevision,
          digest: fastBranchDigest(
            'tri',
            triPos.length,
            triPos[0]!,
            triPos[Math.floor(triPos.length / 2)]!,
            triPos[triPos.length - 1]!,
            triCol[0]!,
          ),
          positions: triPos,
          colors: triCol,
          primitiveType: 'triangles',
          unlit: true,
          doubleSided: true,
          pickable: true,
        })
      }

      const edgePos: Array<number> = []
      const edgeCol: Array<number> = []
      const lineBoost = Math.max(0.2, scene.lineBrightness)
      for (const e of mesh.edges) {
        if (e.alpha < 0.004) continue
        const boost = (e.highlight ? 1.28 : 1.0) * lineBoost * Math.max(0.35, e.alpha)
        const r = Math.min(1, e.color[0] * boost)
        const g = Math.min(1, e.color[1] * boost)
        const b = Math.min(1, e.color[2] * boost)
        edgePos.push(e.a[0], e.a[1], e.a[2], e.b[0], e.b[1], e.b[2])
        edgeCol.push(r, g, b, 1, r, g, b, 1)
        drawnEdgesCount += 1
      }
      if (edgePos.length >= 6) {
        meshes.push({
          id: `${mesh.id}::edges`,
          branchId: `${mesh.id}:edges`,
          revision: this.sceneRevision,
          digest: fastBranchDigest(
            'edge',
            edgePos.length,
            edgePos[0]!,
            edgePos[Math.floor(edgePos.length / 2)]!,
            edgePos[edgePos.length - 1]!,
            scene.lineBrightness,
          ),
          positions: edgePos,
          colors: edgeCol,
          primitiveType: 'lines',
          unlit: true,
          pickable: false,
        })
      }
    }

    // Translate 3D curves into retained PlayCanvas line branches
    for (const curve of scene.geometry.curves) {
      const pts = curve.points
      const segCount = curve.closed ? pts.length : pts.length - 1
      if (segCount <= 0) continue
      const cPos: Array<number> = []
      const cCol: Array<number> = []
      const lineBoost = Math.max(0.2, scene.lineBrightness)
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
        drawnCurvesCount += 1
      }
      if (cPos.length >= 6) {
        meshes.push({
          id: curve.id,
          branchId: curve.id,
          revision: this.sceneRevision,
          digest: fastBranchDigest(
            'curve',
            cPos.length,
            cPos[0]!,
            cPos[Math.floor(cPos.length / 2)]!,
            cPos[cPos.length - 1]!,
            scene.lineBrightness,
          ),
          positions: cPos,
          colors: cCol,
          primitiveType: 'lines',
          unlit: true,
          pickable: true,
        })
      }
    }

    // Translate 3D point fields into retained PlayCanvas point branches
    for (const pcField of scene.geometry.points) {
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
      if (pPos.length >= 3) {
        meshes.push({
          id: pcField.id,
          branchId: pcField.id,
          revision: this.sceneRevision,
          digest: fastBranchDigest(
            'pts',
            pPos.length,
            pPos[0]!,
            pPos[Math.floor(pPos.length / 2)]!,
            pPos[pPos.length - 1]!,
            scene.pointScale,
          ),
          positions: pPos,
          colors: pCol,
          primitiveType: 'points',
          unlit: true,
          pickable: false,
        })
      }
    }

    const pcReceipt = pc.renderScene({
      sceneRevision: this.sceneRevision,
      backgroundColor: [scene.backgroundColor[0], scene.backgroundColor[1], scene.backgroundColor[2], 1],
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

    // Present Shaded, Raster ASCII, or Semantic Glyphs into the stage output canvas
    let drawnSource: HTMLCanvasElement = pcCanvas
    this.lastAsciiCols = 0
    this.lastAsciiRows = 0

    if (this.presentationMode !== 'shaded') {
      const ascii = this.ensureAsciiRenderer()
      if (ascii && this.asciiCanvas) {
        const bgRgb: readonly [number, number, number] = [
          Math.round(scene.backgroundColor[0] * 255),
          Math.round(scene.backgroundColor[1] * 255),
          Math.round(scene.backgroundColor[2] * 255),
        ]
        ascii.setStyle({ backgroundColor: bgRgb, colorMode: 'sampled' })
        const binding = {
          sourceFrameToken: pcReceipt.sourceFrameToken,
          sceneRevision: pcReceipt.sceneRevision,
          viewId: pcReceipt.viewId,
          cameraRevision: pcReceipt.cameraRevision,
        }

        if (this.presentationMode === 'raster-ascii') {
          ascii.setMode('raster')
          ascii.attachSourceCanvas(pcCanvas)
          const asciiReceipt = ascii.renderFrame({ binding })
          if (asciiReceipt.ready) {
            this.lastAsciiCols = asciiReceipt.columns
            this.lastAsciiRows = asciiReceipt.rows
            drawnSource = this.asciiCanvas
          }
        } else {
          ascii.setMode('semantic-glyphs')
          const samples: Array<SemanticGlyphSample> = []
          const pushSample = (
            pt: Vec3,
            glyph: string,
            semanticId: string,
            value: number,
            rgb: readonly [number, number, number],
          ) => {
            const proj = projectPoint(vp, pt, this.cssWidth, this.cssHeight)
            if (!proj.visible) return
            const normX = proj.x / Math.max(1, this.cssWidth)
            const normY = proj.y / Math.max(1, this.cssHeight)
            if (normX < 0 || normX > 1 || normY < 0 || normY > 1) return
            samples.push({
              id: semanticId,
              normX,
              normY,
              value,
              depth: proj.ndcZ,
              glyph,
              color: [
                Math.min(255, Math.round(rgb[0] * 255)),
                Math.min(255, Math.round(rgb[1] * 255)),
                Math.min(255, Math.round(rgb[2] * 255)),
              ],
            })
          }

          for (const mesh of scene.geometry.meshes) {
            for (const e of mesh.edges) {
              const mid: Vec3 = [
                (e.a[0] + e.b[0]) * 0.5,
                (e.a[1] + e.b[1]) * 0.5,
                (e.a[2] + e.b[2]) * 0.5,
              ]
              pushSample(e.a, e.highlight ? '#' : '+', mesh.id, e.highlight ? 0.92 : 0.68, e.color)
              pushSample(mid, ':', mesh.id, 0.52, e.color)
            }
          }
          for (const curve of scene.geometry.curves) {
            for (const pt of curve.points) {
              pushSample(pt, '*', curve.id, 0.78, curve.color)
            }
          }
          for (const pcField of scene.geometry.points) {
            for (let i = 0; i < pcField.points.length; i++) {
              pushSample(
                pcField.points[i]!,
                '.',
                pcField.id,
                0.4,
                pcField.colors[i] ?? [1, 0.78, 0.35],
              )
            }
          }

          const asciiReceipt = ascii.renderFrame({ binding, semanticSamples: samples })
          if (asciiReceipt.ready) {
            this.lastAsciiCols = asciiReceipt.columns
            this.lastAsciiRows = asciiReceipt.rows
            drawnSource = this.asciiCanvas
          }
        }
      }
    }

    // Composite rendered PlayCanvas (or ASCII) surface + optional referenced image plate
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.drawImage(drawnSource, 0, 0, pw, ph)

    let hasCompositeImage = false
    if (composite.assetId && composite.opacity > 0.002) {
      const img = this.imageCache.get(composite.assetId)
      if (!img && assetLookup) {
        const url = assetLookup(composite.assetId)
        if (url) {
          void this.preloadAsset(composite.assetId, url)
        }
      }
      if (img && img.complete && img.naturalWidth > 0) {
        hasCompositeImage = true
        const drawCover = () => {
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

        const alpha = Math.max(0, Math.min(1, composite.opacity))
        if (composite.mode === 'crossfade') {
          ctx.globalAlpha = alpha
          drawCover()
        } else if (composite.mode === 'horizontal-wipe') {
          ctx.beginPath()
          ctx.rect(0, 0, pw * alpha, ph)
          ctx.clip()
          ctx.globalAlpha = 1
          drawCover()
        } else {
          const focal = scene.focalWorldPoint
            ? projectPoint(vp, scene.focalWorldPoint, pw, ph)
            : { x: pw * 0.5, y: ph * 0.5, visible: true }
          const cx = focal.visible ? focal.x : pw * 0.5
          const cy = focal.visible ? focal.y : ph * 0.5
          const maxR = Math.hypot(Math.max(cx, pw - cx), Math.max(cy, ph - cy))
          const radius = maxR * Math.pow(alpha, 0.72)
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, Math.max(1, radius), 0, Math.PI * 2)
          ctx.clip()
          ctx.globalAlpha = Math.min(1, alpha * 1.35)
          drawCover()
          ctx.restore()
          if (alpha > 0.04 && alpha < 0.96) {
            ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - alpha) * 0.55})`
            ctx.lineWidth = 2 * this.dpr
            ctx.beginPath()
            ctx.arc(cx, cy, Math.max(1, radius), 0, Math.PI * 2)
            ctx.stroke()
          }
        }
      }
    }
    ctx.restore()

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastFrameMs = Math.max(0, t1 - t0)
    const drawnTriangles = pcReceipt.drawnTriangles
    const drawnPoints = pcReceipt.drawnPoints
    const drawnPrimitives = drawnTriangles + drawnEdgesCount + drawnCurvesCount + drawnPoints

    return {
      shadersReady: pcReceipt.shadersReady,
      drawnTriangles,
      drawnEdges: drawnEdgesCount,
      drawnCurves: drawnCurvesCount,
      drawnPoints,
      drawnPrimitives,
      hasCompositeImage,
      width: pw,
      height: ph,
      subjectRendered: pw > 0 && ph > 0 && (drawnPrimitives > 0 || hasCompositeImage),
      engine: 'playcanvas',
      backend: this.getBackend(),
      presentationMode: this.presentationMode,
      sourceFrameToken: pcReceipt.sourceFrameToken,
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
    this.asciiRenderer?.dispose()
    this.asciiRenderer = null
    this.asciiCanvas = null
    this.playcanvas?.dispose()
    this.playcanvas = null
    this.fallback?.dispose()
    this.fallback = null
    this.imageCache.clear()
  }
}
