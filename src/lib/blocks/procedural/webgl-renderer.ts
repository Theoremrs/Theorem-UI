/**
 * Real hardware WebGL2 depth-occluded 3D line/surface/curve/point renderer +
 * scene-to-image compositor for `@theorem/procedural`.
 *
 * Rendering pipeline (zero domain-specific hardcoding):
 *  Pass 1 — Depth pre-pass & obsidian matte fill (real hardware 24-bit Z-buffer
 *           with GL_POLYGON_OFFSET_FILL so coplanar edges never z-fight).
 *  Pass 2 — Subtle hidden-line pass (GL_GREATER, low alpha) for CAD/blueprint legibility.
 *  Pass 3 — Depth-tested luminous structural edges (GL_LEQUAL, additive/alpha).
 *  Pass 4 — 3D curves & perspective-attenuated anti-aliased point fields.
 *  Pass 5 — 2D compositor canvas combining the live WebGL2 framebuffer with any
 *           referenced image plate (`comp.imageBlend`: crossfade / radial-iris / wipe).
 */
import type {
  CameraPose,
  CompositeOutput,
  Mat4,
  RenderScenePayload,
  Vec3,
} from './types'

const SOLID_VS = `#version 300 es
precision highp float;
in vec3 aPos;
in vec3 aNormal;
in vec4 aColor;
uniform mat4 uViewProj;
out vec3 vNormal;
out vec4 vColor;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vNormal = aNormal;
  vColor = aColor;
}
`

const SOLID_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec3 lightDir = normalize(vec3(0.25, 0.85, 0.45));
  float ndl = abs(dot(normalize(vNormal), lightDir));
  vec3 shade = vColor.rgb * (0.72 + 0.55 * ndl);
  outColor = vec4(shade, vColor.a);
}
`

const LINE_VS = `#version 300 es
precision highp float;
in vec3 aPos;
in vec4 aColor;
uniform mat4 uViewProj;
out vec4 vColor;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vColor = aColor;
}
`

const LINE_FS = `#version 300 es
precision highp float;
in vec4 vColor;
uniform float uAlphaScale;
uniform float uBrightness;
out vec4 outColor;
void main() {
  float a = clamp(vColor.a * uAlphaScale, 0.0, 1.0);
  if (a < 0.004) discard;
  outColor = vec4(vColor.rgb * uBrightness, a);
}
`

const POINT_VS = `#version 300 es
precision highp float;
in vec3 aPos;
in vec4 aColor;
in float aSize;
uniform mat4 uViewProj;
uniform float uPointScale;
uniform float uDpr;
out vec4 vColor;
void main() {
  vec4 clip = uViewProj * vec4(aPos, 1.0);
  gl_Position = clip;
  float distScale = 12.0 / max(1.5, clip.w);
  gl_PointSize = clamp(aSize * uPointScale * uDpr * distScale, 1.5, 28.0);
  vColor = aColor;
}
`

const POINT_FS = `#version 300 es
precision highp float;
in vec4 vColor;
out vec4 outColor;
void main() {
  vec2 c = gl_PointCoord - vec2(0.5);
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  float soft = smoothstep(1.0, 0.15, r);
  float a = vColor.a * soft;
  if (a < 0.01) discard;
  outColor = vec4(vColor.rgb * (0.9 + 0.35 * (1.0 - r)), a);
}
`

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const sh = gl.createShader(type)
  if (!sh) throw new Error('WebGL2 createShader failed')
  gl.shaderSource(sh, source)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown error'
    gl.deleteShader(sh)
    throw new Error(`WebGL2 shader compile failed: ${log}`)
  }
  return sh
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc)
  const prog = gl.createProgram()
  if (!prog) throw new Error('WebGL2 createProgram failed')
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'unknown error'
    gl.deleteProgram(prog)
    throw new Error(`WebGL2 program link failed: ${log}`)
  }
  return prog
}

// Column-major 4x4 matrix math (matches OpenGL / WebGL)
function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0) as Mat4
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row]! * b[col * 4 + 0]! +
        a[1 * 4 + row]! * b[col * 4 + 1]! +
        a[2 * 4 + row]! * b[col * 4 + 2]! +
        a[3 * 4 + row]! * b[col * 4 + 3]!
    }
  }
  return out
}

function lookAtMat4(eye: Vec3, target: Vec3, upHint: Vec3): Mat4 {
  let zx = eye[0] - target[0]
  let zy = eye[1] - target[1]
  let zz = eye[2] - target[2]
  const zLen = Math.hypot(zx, zy, zz) || 1
  zx /= zLen
  zy /= zLen
  zz /= zLen

  // Guard top-down gimbal lock when looking straight down -Y
  let ux = upHint[0]
  let uy = upHint[1]
  let uz = upHint[2]
  if (Math.abs(zx * ux + zy * uy + zz * uz) > 0.995) {
    ux = 0
    uy = 0
    uz = -1
  }

  let xx = uy * zz - uz * zy
  let xy = uz * zx - ux * zz
  let xz = ux * zy - uy * zx
  const xLen = Math.hypot(xx, xy, xz) || 1
  xx /= xLen
  xy /= xLen
  xz /= xLen

  const yx = zy * xz - zz * xy
  const yy = zz * xx - zx * xz
  const yz = zx * xy - zy * xx

  return [
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]
}

function perspectiveMat4(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(((fovDeg * Math.PI) / 180) * 0.5)
  const nf = 1 / (near - far)
  return [
    f / Math.max(0.1, aspect), 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]
}

function orthoMat4(orthoHeight: number, aspect: number, near: number, far: number): Mat4 {
  const halfH = Math.max(0.5, orthoHeight * 0.5)
  const halfW = halfH * Math.max(0.1, aspect)
  const rl = 1 / (halfW * 2)
  const tb = 1 / (halfH * 2)
  const fn = 1 / (near - far)
  return [
    2 * rl, 0, 0, 0,
    0, 2 * tb, 0, 0,
    0, 0, 2 * fn, 0,
    0, 0, (far + near) * fn, 1,
  ]
}

export function buildViewProjection(camera: CameraPose, aspect: number): Mat4 {
  const view = lookAtMat4(camera.position, camera.target, camera.up)
  const persp = perspectiveMat4(camera.fovDeg, aspect, camera.near, camera.far)
  const ortho = orthoMat4(camera.orthoHeight, aspect, camera.near, camera.far)
  const b = Math.max(0, Math.min(1, camera.orthoBlend))
  const proj = new Array<number>(16) as Mat4
  for (let i = 0; i < 16; i++) {
    proj[i] = persp[i]! * (1 - b) + ortho[i]! * b
  }
  return mulMat4(proj, view)
}

export function projectPoint(vp: Mat4, pt: Vec3, width: number, height: number): { x: number; y: number; visible: boolean; ndcZ: number } {
  const x = vp[0] * pt[0] + vp[4] * pt[1] + vp[8] * pt[2] + vp[12]
  const y = vp[1] * pt[0] + vp[5] * pt[1] + vp[9] * pt[2] + vp[13]
  const z = vp[2] * pt[0] + vp[6] * pt[1] + vp[10] * pt[2] + vp[14]
  const w = vp[3] * pt[0] + vp[7] * pt[1] + vp[11] * pt[2] + vp[15]
  if (Math.abs(w) < 1e-6 || w < 0) {
    return { x: width * 0.5, y: height * 0.5, visible: false, ndcZ: 2 }
  }
  const ndcX = x / w
  const ndcY = y / w
  const ndcZ = z / w
  return {
    x: (ndcX * 0.5 + 0.5) * width,
    y: (1 - (ndcY * 0.5 + 0.5)) * height,
    visible: ndcZ >= -1 && ndcZ <= 1,
    ndcZ,
  }
}

export interface ProceduralRenderReceipt {
  readonly shadersReady: boolean
  readonly drawnTriangles: number
  readonly drawnEdges: number
  readonly drawnCurves: number
  readonly drawnPoints: number
  readonly drawnPrimitives: number
  readonly hasCompositeImage: boolean
  readonly width: number
  readonly height: number
  /** True only when GPU shaders are ready, canvas has non-zero size, and meaningful subject geometry or composite image rendered. */
  readonly subjectRendered: boolean
  readonly engine?: 'playcanvas' | 'webgl2-fallback'
  readonly backend?: string
  readonly presentationMode?: 'shaded' | 'raster-ascii' | 'semantic-glyphs'
  readonly effectivePresentationMode?: 'shaded' | 'raster-ascii' | 'semantic-glyphs'
  readonly degradedReason?: string
  readonly deviceLost?: boolean
  readonly sourceFrameToken?: string
  readonly sceneRevision?: number
  readonly frameMs?: number
}

export class ProceduralWebGLRenderer {
  readonly outputCanvas: HTMLCanvasElement
  private readonly glCanvas: HTMLCanvasElement
  private readonly gl: WebGL2RenderingContext
  private readonly ctx2d: CanvasRenderingContext2D

  private solidProg: WebGLProgram
  private lineProg: WebGLProgram
  private pointProg: WebGLProgram
  private vbo: WebGLBuffer
  private readonly imageCache = new Map<string, HTMLImageElement>()

  private lastVp: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  private cssWidth = 1280
  private cssHeight = 720
  private dpr = 1
  private disposed = false
  private contextLost = false
  private readonly onContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
  }
  private readonly onContextRestored = (): void => {
    if (this.disposed) return
    try {
      this.solidProg = linkProgram(this.gl, SOLID_VS, SOLID_FS)
      this.lineProg = linkProgram(this.gl, LINE_VS, LINE_FS)
      this.pointProg = linkProgram(this.gl, POINT_VS, POINT_FS)
      const vbo = this.gl.createBuffer()
      if (!vbo) throw new Error('WebGL2 createBuffer failed after context restore.')
      this.vbo = vbo
      this.contextLost = false
    } catch {
      this.contextLost = true
    }
  }

  constructor(canvas: HTMLCanvasElement) {
    this.outputCanvas = canvas
    const ctx2d = canvas.getContext('2d')
    if (!ctx2d) throw new Error('ProceduralWebGLRenderer: 2D compositor context unavailable.')
    this.ctx2d = ctx2d

    this.glCanvas = document.createElement('canvas')
    const gl = this.glCanvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      preserveDrawingBuffer: true,
    })
    if (!gl) {
      throw new Error('ProceduralWebGLRenderer: WebGL2 context unavailable.')
    }
    this.gl = gl
    this.solidProg = linkProgram(gl, SOLID_VS, SOLID_FS)
    this.lineProg = linkProgram(gl, LINE_VS, LINE_FS)
    this.pointProg = linkProgram(gl, POINT_VS, POINT_FS)
    const vbo = gl.createBuffer()
    if (!vbo) throw new Error('ProceduralWebGLRenderer: createBuffer failed.')
    this.vbo = vbo
    this.glCanvas.addEventListener('webglcontextlost', this.onContextLost)
    this.glCanvas.addEventListener('webglcontextrestored', this.onContextRestored)
  }

  resize(cssWidth: number, cssHeight: number, dpr = 1): void {
    if (this.disposed) return
    this.cssWidth = Math.max(16, Math.round(cssWidth))
    this.cssHeight = Math.max(16, Math.round(cssHeight))
    this.dpr = Math.max(1, Math.min(2, dpr))
    const pw = Math.round(this.cssWidth * this.dpr)
    const ph = Math.round(this.cssHeight * this.dpr)
    if (this.outputCanvas.width !== pw || this.outputCanvas.height !== ph) {
      this.outputCanvas.width = pw
      this.outputCanvas.height = ph
    }
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw
      this.glCanvas.height = ph
    }
  }

  async preloadAsset(assetId: string, dataUrl: string): Promise<HTMLImageElement> {
    const existing = this.imageCache.get(assetId)
    if (existing && existing.complete && existing.naturalWidth > 0) return existing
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
    return projectPoint(this.lastVp, point, this.cssWidth, this.cssHeight)
  }

  isReady(): boolean {
    return !this.disposed && !this.contextLost && !this.gl.isContextLost()
  }

  render(
    composite: CompositeOutput | null,
    assetLookup?: (id: string) => string | undefined,
  ): ProceduralRenderReceipt {
    const pw = this.outputCanvas.width
    const ph = this.outputCanvas.height
    if (this.disposed || this.contextLost || this.gl.isContextLost()) {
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
        deviceLost: this.contextLost || this.gl.isContextLost(),
        degradedReason: this.contextLost || this.gl.isContextLost() ? 'webgl-context-lost' : undefined,
      }
    }
    const gl = this.gl

    if (!composite || !composite.scene) {
      this.ctx2d.fillStyle = '#050507'
      this.ctx2d.fillRect(0, 0, pw, ph)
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
      }
    }

    const scene: RenderScenePayload = composite.scene
    const aspect = pw / Math.max(1, ph)
    const vp = buildViewProjection(scene.camera, aspect)
    this.lastVp = vp
    const vpFloat = new Float32Array(vp)

    gl.viewport(0, 0, pw, ph)
    gl.clearColor(scene.backgroundColor[0], scene.backgroundColor[1], scene.backgroundColor[2], 1)
    gl.clearDepth(1)
    gl.depthMask(true)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    // ── Pass 1: Solid matte surfaces into real 24-bit WebGL2 depth buffer ──
    const triVerts: Array<number> = []
    for (const mesh of scene.geometry.meshes) {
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
        const verts: Array<Vec3> = [t.a, t.b, t.c]
        for (const pt of verts) {
          triVerts.push(pt[0], pt[1], pt[2], nx, ny, nz, t.fillColor[0], t.fillColor[1], t.fillColor[2], 1.0)
        }
      }
    }

    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)

    if (triVerts.length > 0) {
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(1.4, 2.0)
      gl.useProgram(this.solidProg)
      gl.uniformMatrix4fv(gl.getUniformLocation(this.solidProg, 'uViewProj'), false, vpFloat)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(triVerts), gl.DYNAMIC_DRAW)
      const stride = 10 * 4
      const locPos = gl.getAttribLocation(this.solidProg, 'aPos')
      const locNorm = gl.getAttribLocation(this.solidProg, 'aNormal')
      const locCol = gl.getAttribLocation(this.solidProg, 'aColor')
      gl.enableVertexAttribArray(locPos)
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(locNorm)
      gl.vertexAttribPointer(locNorm, 3, gl.FLOAT, false, stride, 3 * 4)
      gl.enableVertexAttribArray(locCol)
      gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, stride, 6 * 4)
      gl.drawArrays(gl.TRIANGLES, 0, triVerts.length / 10)
      gl.disableVertexAttribArray(locPos)
      gl.disableVertexAttribArray(locNorm)
      gl.disableVertexAttribArray(locCol)
      gl.disable(gl.POLYGON_OFFSET_FILL)
    }

    // ── Pass 2 & 3: Architectural structural edges + curves (hidden + visible passes) ──
    const lineVerts: Array<number> = []
    let drawnEdges = 0
    let drawnCurves = 0
    for (const mesh of scene.geometry.meshes) {
      for (const e of mesh.edges) {
        if (e.alpha < 0.004) continue
        const boost = e.highlight ? 1.28 : 1.0
        const r = Math.min(1, e.color[0] * boost)
        const g = Math.min(1, e.color[1] * boost)
        const b = Math.min(1, e.color[2] * boost)
        lineVerts.push(e.a[0], e.a[1], e.a[2], r, g, b, e.alpha)
        lineVerts.push(e.b[0], e.b[1], e.b[2], r, g, b, e.alpha)
        drawnEdges += 1
      }
    }
    for (const curve of scene.geometry.curves) {
      const pts = curve.points
      const count = curve.closed ? pts.length : pts.length - 1
      for (let i = 0; i < count; i++) {
        const a = pts[i]!
        const b = pts[(i + 1) % pts.length]!
        const alphaA = curve.alphas ? (curve.alphas[i] ?? curve.alpha) : curve.alpha
        const alphaB = curve.alphas ? (curve.alphas[(i + 1) % pts.length] ?? curve.alpha) : curve.alpha
        if (alphaA < 0.004 && alphaB < 0.004) continue
        lineVerts.push(a[0], a[1], a[2], curve.color[0], curve.color[1], curve.color[2], alphaA)
        lineVerts.push(b[0], b[1], b[2], curve.color[0], curve.color[1], curve.color[2], alphaB)
        drawnCurves += 1
      }
    }

    if (lineVerts.length > 0) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      gl.useProgram(this.lineProg)
      gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProg, 'uViewProj'), false, vpFloat)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lineVerts), gl.DYNAMIC_DRAW)
      const stride = 7 * 4
      const locPos = gl.getAttribLocation(this.lineProg, 'aPos')
      const locCol = gl.getAttribLocation(this.lineProg, 'aColor')
      gl.enableVertexAttribArray(locPos)
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(locCol)
      gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, stride, 3 * 4)

      const uAlphaScale = gl.getUniformLocation(this.lineProg, 'uAlphaScale')
      const uBrightness = gl.getUniformLocation(this.lineProg, 'uBrightness')

      // Subtle depth-occluded blueprint hint lines behind solids
      if (scene.showHiddenLines && scene.occludedLineAlpha > 0.002) {
        gl.depthFunc(gl.GREATER)
        gl.uniform1f(uAlphaScale, scene.occludedLineAlpha)
        gl.uniform1f(uBrightness, scene.lineBrightness * 0.65)
        gl.drawArrays(gl.LINES, 0, lineVerts.length / 7)
      }

      // Crisp depth-visible structural lines in front of solid surfaces
      gl.depthFunc(gl.LEQUAL)
      gl.uniform1f(uAlphaScale, 1.0)
      gl.uniform1f(uBrightness, scene.lineBrightness)
      gl.drawArrays(gl.LINES, 0, lineVerts.length / 7)

      gl.disableVertexAttribArray(locPos)
      gl.disableVertexAttribArray(locCol)
    }

    // ── Pass 4: 3D Point Fields with perspective size attenuation & soft discs ──
    const pointVerts: Array<number> = []
    for (const pc of scene.geometry.points) {
      for (let i = 0; i < pc.points.length; i++) {
        const alpha = pc.alphas[i] ?? 1
        if (alpha < 0.005) continue
        const p = pc.points[i]!
        const c = pc.colors[i] ?? [1, 0.75, 0.2]
        const s = pc.sizes[i] ?? 4
        pointVerts.push(p[0], p[1], p[2], c[0], c[1], c[2], alpha, s)
      }
    }
    if (pointVerts.length > 0) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      gl.depthMask(false)
      gl.depthFunc(gl.LEQUAL)
      gl.useProgram(this.pointProg)
      gl.uniformMatrix4fv(gl.getUniformLocation(this.pointProg, 'uViewProj'), false, vpFloat)
      gl.uniform1f(gl.getUniformLocation(this.pointProg, 'uPointScale'), scene.pointScale)
      gl.uniform1f(gl.getUniformLocation(this.pointProg, 'uDpr'), this.dpr)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pointVerts), gl.DYNAMIC_DRAW)
      const stride = 8 * 4
      const locPos = gl.getAttribLocation(this.pointProg, 'aPos')
      const locCol = gl.getAttribLocation(this.pointProg, 'aColor')
      const locSize = gl.getAttribLocation(this.pointProg, 'aSize')
      gl.enableVertexAttribArray(locPos)
      gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(locCol)
      gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, stride, 3 * 4)
      gl.enableVertexAttribArray(locSize)
      gl.vertexAttribPointer(locSize, 1, gl.FLOAT, false, stride, 7 * 4)
      gl.drawArrays(gl.POINTS, 0, pointVerts.length / 8)
      gl.disableVertexAttribArray(locPos)
      gl.disableVertexAttribArray(locCol)
      gl.disableVertexAttribArray(locSize)
    }

    gl.depthMask(true)

    // ── Pass 5: Composite WebGL2 scene + referenced architectural image plate ──
    const ctx = this.ctx2d
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.drawImage(this.glCanvas, 0, 0, pw, ph)

    let hasCompositeImage = false
    if (composite.assetId && composite.opacity > 0.002) {
      let img = this.imageCache.get(composite.assetId)
      if (!img && assetLookup) {
        const url = assetLookup(composite.assetId)
        if (url) {
          void this.preloadAsset(composite.assetId, url)
        }
      }
      if (img && img.complete && img.naturalWidth > 0) {
        hasCompositeImage = true
        const drawCover = () => {
          const imgAspect = img!.naturalWidth / img!.naturalHeight
          const canvasAspect = pw / ph
          let sx = 0
          let sy = 0
          let sw = img!.naturalWidth
          let sh = img!.naturalHeight
          if (imgAspect > canvasAspect) {
            sw = img!.naturalHeight * canvasAspect
            sx = (img!.naturalWidth - sw) * 0.5
          } else {
            sh = img!.naturalWidth / canvasAspect
            sy = (img!.naturalHeight - sh) * 0.5
          }
          ctx.drawImage(img!, sx, sy, sw, sh, 0, 0, pw, ph)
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
          // radial-iris expanding from the projected focal point (e.g. rear circular portal)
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
          // Subtle luminous iris ring edge during the mid-transition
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
    const drawnTriangles = Math.floor(triVerts.length / 30)
    const drawnPoints = Math.floor(pointVerts.length / 8)
    const drawnPrimitives = drawnTriangles + drawnEdges + drawnCurves + drawnPoints
    return {
      shadersReady: true,
      drawnTriangles,
      drawnEdges,
      drawnCurves,
      drawnPoints,
      drawnPrimitives,
      hasCompositeImage,
      width: pw,
      height: ph,
      subjectRendered: pw > 0 && ph > 0 && (drawnPrimitives > 0 || hasCompositeImage),
    }
  }

  capturePngDataUrl(): string {
    return this.outputCanvas.toDataURL('image/png')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.glCanvas.removeEventListener('webglcontextlost', this.onContextLost)
    this.glCanvas.removeEventListener('webglcontextrestored', this.onContextRestored)
    this.gl.deleteBuffer(this.vbo)
    this.gl.deleteProgram(this.solidProg)
    this.gl.deleteProgram(this.lineProg)
    this.gl.deleteProgram(this.pointProg)
    this.imageCache.clear()
  }
}
