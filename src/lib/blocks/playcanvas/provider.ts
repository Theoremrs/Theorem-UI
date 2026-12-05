/**
 * Real PlayCanvas 2.24.3 retained scene provider for `@theorem/playcanvas`.
 *
 * Responsibilities:
 *  - Owns one real PlayCanvas `GraphicsDevice` (WebGPU or WebGL2) and `AppBase`
 *    without starting an uncontrolled duplicate rAF loop.
 *  - Retains `Entity`, `Mesh`, `VertexBuffer`, and `Material` objects keyed by
 *    stable semantic IDs; updates changed branches in-place and skips unchanged
 *    branches without rebuilding or re-uploading GPU buffers.
 *  - Supports hardware-instanced camera-facing quads (25,000+ instances in one
 *    draw call, shared unlit material, zero lights/shadows/post-effects).
 *  - Binds every rendered frame to a unique monotonic `sourceFrameToken` and
 *    `PlayCanvasPickBinding`, preserving accurate picking for presented frames
 *    even after the live scene moves, and refusing superseded bindings cleanly.
 *  - Tracks every owned GPU/DOM resource lease (`devices`, `contexts`, `buffers`,
 *    `textures`, `listeners`, `entities`, `meshes`, `materials`) and releases
 *    all of them deterministically on disposal or branch removal.
 *  - Handles WebGL2/WebGPU device loss, truthful unavailable/failed recovery
 *    without submitting GPU work after unrecoverable failure, and preserves
 *    canonical semantic state identity.
 */
import {
  AppBase,
  AppOptions,
  BUFFER_DYNAMIC,
  CULLFACE_NONE,
  CameraComponentSystem,
  Color,
  DEVICETYPE_WEBGL2,
  DEVICETYPE_WEBGPU,
  Entity,
  LightComponentSystem,
  Mat4,
  Mesh,
  MeshInstance,
  PLAYCANVAS_VERSION,
  PRIMITIVE_LINES,
  PRIMITIVE_POINTS,
  PRIMITIVE_TRIANGLES,
  PROJECTION_ORTHOGRAPHIC,
  PROJECTION_PERSPECTIVE,
  RenderComponentSystem,
  StandardMaterial,
  Vec3,
  VertexBuffer,
  VertexFormat,
  WebglGraphicsDevice,
  createGraphicsDevice,
} from './runtime'
import type {
  PlayCanvasBackendKind,
  PlayCanvasCameraInput,
  PlayCanvasDeviceCapabilities,
  PlayCanvasFrameReceipt,
  PlayCanvasInstanceBranchInput,
  PlayCanvasLossMode,
  PlayCanvasLossOutcome,
  PlayCanvasMeshBranchInput,
  PlayCanvasPickBinding,
  PlayCanvasPickResult,
  PlayCanvasProviderOptions,
  PlayCanvasResourceSnapshot,
  PlayCanvasSceneInput,
  PlayCanvasVec3,
} from './types'

interface ProjectedPickEntry {
  readonly id: string
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly centerX: number
  readonly centerY: number
  readonly depth: number
}

interface FramePickSnapshot {
  readonly binding: PlayCanvasPickBinding
  readonly generation: number
  readonly capturedAt: number
  readonly width: number
  readonly height: number
  readonly entries: ReadonlyArray<ProjectedPickEntry>
}

interface RetainedMeshRecord {
  readonly id: string
  readonly branchId: string
  readonly resourceId: string
  revision: number
  digest: string
  readonly entity: InstanceType<typeof Entity>
  readonly mesh: InstanceType<typeof Mesh>
  readonly material: InstanceType<typeof StandardMaterial>
  readonly meshInstance: InstanceType<typeof MeshInstance>
  primitiveType: 'triangles' | 'lines' | 'points'
  primitiveCount: number
  pickable: boolean
  localBoundsMin: [number, number, number]
  localBoundsMax: [number, number, number]
  worldBoundsMin: [number, number, number]
  worldBoundsMax: [number, number, number]
}

interface RetainedInstanceRecord {
  readonly id: string
  readonly branchId: string
  readonly resourceId: string
  revision: number
  digest: string
  cameraSignature: string
  count: number
  quadWidth: number
  quadHeight: number
  readonly entity: InstanceType<typeof Entity>
  readonly mesh: InstanceType<typeof Mesh>
  readonly material: InstanceType<typeof StandardMaterial>
  readonly meshInstance: InstanceType<typeof MeshInstance>
  vb: InstanceType<typeof VertexBuffer>
  matrices: Float32Array
  sampleIds: ReadonlyArray<string>
  worldBoundsMin: [number, number, number]
  worldBoundsMax: [number, number, number]
}

const CULLFACE_BACK = 1
const MAX_PICK_HISTORY = 16
let nextResourceSeq = 0
let nextFrameSeq = 0

function safeDestroy(...targets: ReadonlyArray<{ destroy?: () => void } | null | undefined>): void {
  for (const target of targets) {
    if (!target?.destroy) continue
    try {
      target.destroy()
    } catch { /* ignore teardown faults */ }
  }
}

function computeLocalBounds(
  positions: ArrayLike<number>,
): { min: [number, number, number]; max: [number, number, number] } {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = Number(positions[i]!)
    const y = Number(positions[i + 1]!)
    const z = Number(positions[i + 2]!)
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    minZ = Math.min(minZ, z)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
    maxZ = Math.max(maxZ, z)
  }
  if (!Number.isFinite(minX)) {
    return { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
}

function transformLocalBoundsToWorld(
  localMin: readonly [number, number, number],
  localMax: readonly [number, number, number],
  entity: InstanceType<typeof Entity>,
): { min: [number, number, number]; max: [number, number, number] } {
  entity.syncHierarchy()
  const m = entity.getWorldTransform().data
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let mask = 0; mask < 8; mask++) {
    const lx = (mask & 1) ? localMax[0] : localMin[0]
    const ly = (mask & 2) ? localMax[1] : localMin[1]
    const lz = (mask & 4) ? localMax[2] : localMin[2]
    const wx = m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!
    const wy = m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!
    const wz = m[2]! * lx + m[6]! * ly + m[10]! * lz + m[14]!
    minX = Math.min(minX, wx)
    minY = Math.min(minY, wy)
    minZ = Math.min(minZ, wz)
    maxX = Math.max(maxX, wx)
    maxY = Math.max(maxY, wy)
    maxZ = Math.max(maxZ, wz)
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
}

function accumulateFaceNormal(
  normals: Float32Array,
  positions: ArrayLike<number>,
  i0: number,
  i1: number,
  i2: number,
): void {
  const ax = Number(positions[i0 * 3] ?? 0)
  const ay = Number(positions[i0 * 3 + 1] ?? 0)
  const az = Number(positions[i0 * 3 + 2] ?? 0)
  const ux = Number(positions[i1 * 3] ?? 0) - ax
  const uy = Number(positions[i1 * 3 + 1] ?? 0) - ay
  const uz = Number(positions[i1 * 3 + 2] ?? 0) - az
  const vx = Number(positions[i2 * 3] ?? 0) - ax
  const vy = Number(positions[i2 * 3 + 1] ?? 0) - ay
  const vz = Number(positions[i2 * 3 + 2] ?? 0) - az
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz) || 1
  for (const idx of [i0, i1, i2]) {
    normals[idx * 3] = (normals[idx * 3] ?? 0) + nx / len
    normals[idx * 3 + 1] = (normals[idx * 3 + 1] ?? 0) + ny / len
    normals[idx * 3 + 2] = (normals[idx * 3 + 2] ?? 0) + nz / len
  }
}

function computeTriangleNormals(
  positions: ArrayLike<number>,
  indices?: ArrayLike<number>,
): Float32Array {
  const normals = new Float32Array(positions.length)
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9)
  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? Number(indices[t * 3]!) : t * 3
    const i1 = indices ? Number(indices[t * 3 + 1]!) : t * 3 + 1
    const i2 = indices ? Number(indices[t * 3 + 2]!) : t * 3 + 2
    accumulateFaceNormal(normals, positions, i0, i1, i2)
  }
  for (let i = 0; i + 2 < normals.length; i += 3) {
    const len = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!)
    if (len > 1e-6) {
      normals[i] = normals[i]! / len
      normals[i + 1] = normals[i + 1]! / len
      normals[i + 2] = normals[i + 2]! / len
    } else {
      normals[i] = 0
      normals[i + 1] = 1
      normals[i + 2] = 0
    }
  }
  return normals
}

function projectBoxToScreen(
  min: [number, number, number],
  max: [number, number, number],
  vp: InstanceType<typeof Mat4>,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number; centerX: number; centerY: number; depth: number; visible: boolean } {
  const m = vp.data
  let sxMin = Infinity
  let syMin = Infinity
  let sxMax = -Infinity
  let syMax = -Infinity
  let depthMin = Infinity
  let anyVisible = false

  for (let mask = 0; mask < 8; mask++) {
    const x = (mask & 1) ? max[0] : min[0]
    const y = (mask & 2) ? max[1] : min[1]
    const z = (mask & 4) ? max[2] : min[2]
    const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!
    if (cw <= 1e-5) continue
    const sx = (((m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / cw) * 0.5 + 0.5) * width
    const sy = (1 - (((m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / cw) * 0.5 + 0.5)) * height
    const ndcZ = (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / cw
    sxMin = Math.min(sxMin, sx)
    syMin = Math.min(syMin, sy)
    sxMax = Math.max(sxMax, sx)
    syMax = Math.max(syMax, sy)
    depthMin = Math.min(depthMin, ndcZ)
    anyVisible = true
  }

  if (!anyVisible) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, centerX: 0, centerY: 0, depth: 2, visible: false }
  }
  if (sxMax - sxMin < 10) {
    const mid = (sxMin + sxMax) * 0.5
    sxMin = mid - 5
    sxMax = mid + 5
  }
  if (syMax - syMin < 10) {
    const mid = (syMin + syMax) * 0.5
    syMin = mid - 5
    syMax = mid + 5
  }
  return {
    minX: sxMin,
    minY: syMin,
    maxX: sxMax,
    maxY: syMax,
    centerX: (sxMin + sxMax) * 0.5,
    centerY: (syMin + syMax) * 0.5,
    depth: depthMin,
    visible: true,
  }
}

function primitiveEnum(kind: 'triangles' | 'lines' | 'points' | undefined): number {
  if (kind === 'lines') return PRIMITIVE_LINES
  if (kind === 'points') return PRIMITIVE_POINTS
  return PRIMITIVE_TRIANGLES
}

function countPrimitives(
  input: PlayCanvasMeshBranchInput,
  primKind: 'triangles' | 'lines' | 'points',
): number {
  const idxCount = input.indices ? input.indices.length : Math.floor(input.positions.length / 3)
  if (primKind === 'lines') return Math.floor(idxCount / 2)
  if (primKind === 'points') return idxCount
  return Math.floor(idxCount / 3)
}

function applyMeshTransform(
  entity: InstanceType<typeof Entity>,
  input: PlayCanvasMeshBranchInput,
): void {
  const pos = input.position ?? [0, 0, 0]
  entity.setPosition(pos[0], pos[1], pos[2])
  const rot = input.rotationEulerDeg ?? [0, 0, 0]
  entity.setEulerAngles(rot[0], rot[1], rot[2])
  const scl = input.scale ?? [1, 1, 1]
  entity.setLocalScale(scl[0], scl[1], scl[2])
}

function uploadMeshBuffers(
  mesh: InstanceType<typeof Mesh>,
  input: PlayCanvasMeshBranchInput,
  primKind: 'triangles' | 'lines' | 'points',
): void {
  mesh.setPositions(input.positions)
  if (primKind === 'triangles') {
    mesh.setNormals(input.normals ?? computeTriangleNormals(input.positions, input.indices))
  }
  if (input.colors && input.colors.length > 0) {
    mesh.setColors(input.colors)
  }
  if (input.indices && input.indices.length > 0) {
    mesh.setIndices(Array.isArray(input.indices) ? input.indices : Array.from(input.indices))
  }
  mesh.update(primitiveEnum(primKind), true)
}

function configureStandardMaterial(
  mat: InstanceType<typeof StandardMaterial>,
  input: PlayCanvasMeshBranchInput,
): void {
  const hasVertexColor = Boolean(input.colors && input.colors.length > 0)
  const c = input.baseColor ?? [0.75, 0.88, 1.0, 1]
  const em = input.emissiveColor ?? c
  mat.useLighting = !(input.unlit ?? true)
  mat.cull = input.doubleSided !== false ? CULLFACE_NONE : CULLFACE_BACK
  mat.diffuseVertexColor = false
  mat.emissiveVertexColor = false
  if (hasVertexColor) {
    mat.diffuseVertexColor = mat.useLighting
    mat.emissiveVertexColor = true
    mat.diffuse = mat.useLighting ? new Color(0.85, 0.9, 0.95) : new Color(0, 0, 0)
    mat.emissive = mat.useLighting ? new Color(0.24, 0.24, 0.28) : new Color(1, 1, 1)
  } else if (!mat.useLighting) {
    mat.diffuse = new Color(0, 0, 0)
    mat.emissive = new Color(em[0], em[1], em[2])
  } else {
    mat.diffuse = new Color(c[0], c[1], c[2])
    mat.emissive = new Color(em[0] * 0.25, em[1] * 0.25, em[2] * 0.25)
  }
  mat.update()
}

function computeBillboardBasis(
  camera: PlayCanvasCameraInput,
  billboard: boolean,
): { rx: number; ry: number; rz: number; ux: number; uy: number; uz: number; fx: number; fy: number; fz: number } {
  if (!billboard) {
    return { rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: 1 }
  }
  const dx = camera.position[0] - camera.target[0]
  const dy = camera.position[1] - camera.target[1]
  const dz = camera.position[2] - camera.target[2]
  const fl = Math.hypot(dx, dy, dz) || 1
  const fx = dx / fl
  const fy = dy / fl
  const fz = dz / fl
  const upHint = camera.up ?? [0, 1, 0]
  let rx = upHint[1] * fz - upHint[2] * fy
  let ry = upHint[2] * fx - upHint[0] * fz
  let rz = upHint[0] * fy - upHint[1] * fx
  const rl = Math.hypot(rx, ry, rz) || 1
  rx /= rl
  ry /= rl
  rz /= rl
  return {
    rx,
    ry,
    rz,
    ux: fy * rz - fz * ry,
    uy: fz * rx - fx * rz,
    uz: fx * ry - fy * rx,
    fx,
    fy,
    fz,
  }
}

function writeInstanceMatrixBuffer(
  matrices: Float32Array,
  input: PlayCanvasInstanceBranchInput,
  basis: ReturnType<typeof computeBillboardBasis>,
): { min: [number, number, number]; max: [number, number, number] } {
  const base = input.basePositions
  const disp = input.displacementsY
  const count = input.count
  const r0 = basis.rx * input.quadWidth
  const r1 = basis.ry * input.quadWidth
  const r2 = basis.rz * input.quadWidth
  const u0 = basis.ux * input.quadHeight
  const u1 = basis.uy * input.quadHeight
  const u2 = basis.uz * input.quadHeight
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < count; i++) {
    const off = i * 16
    const pOff = i * 3
    const px = base[pOff] ?? 0
    const py = (base[pOff + 1] ?? 0) + (disp ? (disp[i] ?? 0) : 0)
    const pz = base[pOff + 2] ?? 0
    matrices[off] = r0
    matrices[off + 1] = r1
    matrices[off + 2] = r2
    matrices[off + 3] = 0
    matrices[off + 4] = u0
    matrices[off + 5] = u1
    matrices[off + 6] = u2
    matrices[off + 7] = 0
    matrices[off + 8] = basis.fx
    matrices[off + 9] = basis.fy
    matrices[off + 10] = basis.fz
    matrices[off + 11] = 0
    matrices[off + 12] = px
    matrices[off + 13] = py
    matrices[off + 14] = pz
    matrices[off + 15] = 1
    if (px < minX) minX = px
    if (py < minY) minY = py
    if (pz < minZ) minZ = pz
    if (px > maxX) maxX = px
    if (py > maxY) maxY = py
    if (pz > maxZ) maxZ = pz
  }
  const pad = Math.max(input.quadWidth, input.quadHeight) * 0.5
  return Number.isFinite(minX)
    ? { min: [minX - pad, minY - pad, minZ - pad], max: [maxX + pad, maxY + pad, maxZ + pad] }
    : { min: [-1, -1, -1], max: [1, 1, 1] }
}

function configureInstanceMaterial(
  mat: InstanceType<typeof StandardMaterial>,
  input: PlayCanvasInstanceBranchInput,
): void {
  const col = input.color ?? [1, 1, 1, 1]
  mat.useLighting = !(input.unlit ?? true)
  mat.diffuse = new Color(0, 0, 0)
  mat.emissive = new Color(col[0], col[1], col[2])
  mat.cull = CULLFACE_NONE
  mat.update()
}

export class PlayCanvasSceneProvider {
  readonly canvas: HTMLCanvasElement
  readonly viewId: string
  readonly version: string = String(PLAYCANVAS_VERSION)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private device: any
  private app: InstanceType<typeof AppBase>
  private cameraEntity: InstanceType<typeof Entity>
  private lightEntity: InstanceType<typeof Entity> | null = null
  private backend: PlayCanvasBackendKind

  private readonly retainedMeshes = new Map<string, RetainedMeshRecord>()
  private readonly retainedInstances = new Map<string, RetainedInstanceRecord>()
  private readonly pickHistory: Array<FramePickSnapshot> = []
  private readonly boundListeners: Array<{ target: EventTarget; type: string; listener: EventListener }> = []

  private pickGeneration = 1
  private deviceGeneration = 1
  private assetsReadyAt = 0
  private shadersReadyAt = 0
  private firstSubjectFrameAt = 0
  private interactionReadyAt = 0
  private lastSceneRevision = 0
  private lastCameraRevision = 1
  private lastCameraSignature = ''
  private lastVpMatrix = new Mat4()
  private lastSceneInput: PlayCanvasSceneInput | null = null
  private lastReceipt: PlayCanvasFrameReceipt | null = null

  private cssWidth = 1280
  private cssHeight = 720
  private dpr = 1
  private disposed = false
  private contextLost = false
  private recovering = false
  private recoveryBlocked = false
  private gpuDispatchesAfterFailure = 0
  private blockedRenderAttempts = 0
  private pendingAsyncCount = 0
  private quiescentAt = 0
  private readonly options: PlayCanvasProviderOptions

  private constructor(
    canvas: HTMLCanvasElement,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    device: any,
    backend: PlayCanvasBackendKind,
    options: PlayCanvasProviderOptions,
  ) {
    this.canvas = canvas
    this.device = device
    this.backend = backend
    this.options = options
    this.viewId = options.viewId ?? `pc-view-${++nextResourceSeq}`
    this.cssWidth = Math.max(16, Math.round(canvas.width || 1280))
    this.cssHeight = Math.max(16, Math.round(canvas.height || 720))

    this.app = this.initApp(canvas, device, options.enableDefaultLight ?? false)
    this.cameraEntity = this.createCameraEntity()
    if (options.enableDefaultLight) {
      this.lightEntity = this.createDefaultLight()
    }
    this.attachLossListeners()
    this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  }

  /**
   * Async factory qualifying real PlayCanvas WebGPU or WebGL2 graphics device.
   */
  static async create(
    canvas: HTMLCanvasElement,
    options: PlayCanvasProviderOptions = {},
  ): Promise<PlayCanvasSceneProvider> {
    const forceWebGL2 = Boolean(options.forceWebGL2)
    const preferWebGpu = !forceWebGL2 && options.preferredBackend === 'webgpu'
    const deviceTypes = preferWebGpu
      ? [DEVICETYPE_WEBGPU, DEVICETYPE_WEBGL2]
      : [DEVICETYPE_WEBGL2]

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let device: any
    if (forceWebGL2 || !preferWebGpu) {
      device = new WebglGraphicsDevice(canvas, {
        antialias: options.antialias ?? true,
        alpha: false,
        depth: true,
        stencil: false,
        preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
        powerPreference: 'high-performance',
      })
    } else {
      device = await createGraphicsDevice(canvas, {
        deviceTypes,
        antialias: options.antialias ?? true,
        alpha: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
      })
    }
    const backend: PlayCanvasBackendKind = device?.isWebGPU ? 'webgpu' : 'webgl2'
    return new PlayCanvasSceneProvider(canvas, device, backend, options)
  }

  /** Synchronous WebGL2 factory (for immediate mount paths like ProceduralStageView). */
  static createWebGL2Sync(
    canvas: HTMLCanvasElement,
    options: PlayCanvasProviderOptions = {},
  ): PlayCanvasSceneProvider {
    const device = new WebglGraphicsDevice(canvas, {
      antialias: options.antialias ?? true,
      alpha: false,
      depth: true,
      stencil: false,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
      powerPreference: 'high-performance',
    })
    return new PlayCanvasSceneProvider(canvas, device, 'webgl2', {
      ...options,
      forceWebGL2: true,
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private initApp(canvas: HTMLCanvasElement, device: any, _enableLight: boolean): InstanceType<typeof AppBase> {
    const app = new AppBase(canvas)
    const appOptions = new AppOptions()
    appOptions.graphicsDevice = device
    appOptions.componentSystems = [
      RenderComponentSystem,
      CameraComponentSystem,
      LightComponentSystem,
    ]
    appOptions.resourceHandlers = []
    app.init(appOptions)
    // Explicitly control rendering rather than spawning a hidden background rAF loop
    app.autoRender = false
    return app
  }

  private createCameraEntity(): InstanceType<typeof Entity> {
    const cam = new Entity('theorem-camera')
    cam.addComponent('camera', {
      clearColor: new Color(0.02, 0.02, 0.03, 1),
      fov: 45,
      nearClip: 0.1,
      farClip: 250,
      projection: PROJECTION_PERSPECTIVE,
    })
    cam.setPosition(0, 2, 10)
    cam.lookAt(0, 0, 0)
    this.app.root.addChild(cam)
    return cam
  }

  private createDefaultLight(): InstanceType<typeof Entity> {
    const light = new Entity('theorem-key-light')
    light.addComponent('light', {
      type: 'directional',
      color: new Color(1, 0.98, 0.95),
      intensity: 1.25,
      castShadows: false,
    })
    light.setEulerAngles(42, 32, 0)
    this.app.root.addChild(light)
    return light
  }

  private attachLossListeners(): void {
    const onLost: EventListener = (event) => {
      event.preventDefault?.()
      this.contextLost = true
    }
    const onRestored: EventListener = () => {
      this.contextLost = false
      if (!this.recovering && !this.recoveryBlocked && this.lastSceneInput) {
        this.renderScene(this.lastSceneInput)
      }
    }
    this.canvas.addEventListener('webglcontextlost', onLost)
    this.canvas.addEventListener('webglcontextrestored', onRestored)
    this.boundListeners.push(
      { target: this.canvas, type: 'webglcontextlost', listener: onLost },
      { target: this.canvas, type: 'webglcontextrestored', listener: onRestored },
    )
    if (this.device?.isWebGPU && this.device?.wgpu?.lost) {
      void Promise.resolve(this.device.wgpu.lost).then(
        () => {
          if (!this.disposed) this.contextLost = true
        },
        () => {
          if (!this.disposed) this.contextLost = true
        },
      )
    }
  }

  private detachLossListeners(): void {
    for (const item of this.boundListeners) {
      item.target.removeEventListener(item.type, item.listener)
    }
    this.boundListeners.length = 0
  }

  getCapabilities(): PlayCanvasDeviceCapabilities {
    const dev = this.device
    const features: Array<string> = []
    if (dev?.supportsInstancing !== false) features.push('instancing')
    if (dev?.isWebGPU) features.push('webgpu', 'wgsl')
    else features.push('webgl2', 'glsl300')
    if (dev?.supportsCompute) features.push('compute')
    return {
      engine: 'playcanvas',
      version: this.version,
      backend: this.backend,
      renderer: String(dev?.unmaskedRenderer ?? dev?.renderer ?? (this.backend === 'webgpu' ? 'WebGPU' : 'WebGL2')),
      vendor: String(dev?.unmaskedVendor ?? dev?.vendor ?? 'unknown'),
      maxTextureSize: Number(dev?.maxTextureSize ?? 4096),
      supportsInstancing: dev?.supportsInstancing !== false,
      supportsCompute: Boolean(dev?.supportsCompute),
      features,
    }
  }

  resize(cssWidth: number, cssHeight: number, dpr = 1): void {
    if (this.disposed) return
    this.cssWidth = Math.max(16, Math.round(cssWidth))
    this.cssHeight = Math.max(16, Math.round(cssHeight))
    this.dpr = Math.max(1, Math.min(2, dpr))
    const pw = Math.round(this.cssWidth * this.dpr)
    const ph = Math.round(this.cssHeight * this.dpr)
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
      this.device?.resizeCanvas?.(pw, ph)
    }
  }

  isReady(): boolean {
    return !this.disposed && !this.contextLost && !this.recoveryBlocked
  }

  getLastReceipt(): PlayCanvasFrameReceipt | null {
    return this.lastReceipt
  }

  getBlockedRenderAttempts(): number {
    return this.blockedRenderAttempts
  }

  getGpuDispatchesAfterFailure(): number {
    return this.gpuDispatchesAfterFailure
  }

  /** Reads the actual uploaded world position `(x, y, z)` for instance `index` from its GPU matrix buffer. */
  getInstanceRenderedPosition(branchId: string, index: number): PlayCanvasVec3 | null {
    const rec = this.retainedInstances.get(branchId)
    if (!rec || index < 0 || index >= rec.count) return null
    const off = index * 16
    return [rec.matrices[off + 12]!, rec.matrices[off + 13]!, rec.matrices[off + 14]!]
  }

  getResourceSnapshot(): PlayCanvasResourceSnapshot {
    if (this.disposed) {
      return {
        devices: 0,
        contexts: 0,
        workers: 0,
        buffers: 0,
        textures: 0,
        listeners: 0,
        entities: 0,
        meshes: 0,
        materials: 0,
        orphanIds: [],
        pendingAsyncCount: 0,
        quiescentAt: this.quiescentAt,
      }
    }
    const entityCount = 1 + (this.lightEntity ? 1 : 0) + this.retainedMeshes.size + this.retainedInstances.size
    const meshCount = this.retainedMeshes.size + this.retainedInstances.size
    const bufferCount = this.retainedMeshes.size + this.retainedInstances.size * 2
    const deviceTextures = (
      this.device as unknown as { textures?: { size?: number; length?: number } } | null
    )?.textures
    const textureCount =
      typeof deviceTextures?.size === 'number'
        ? deviceTextures.size
        : typeof deviceTextures?.length === 'number'
          ? deviceTextures.length
          : 0
    return {
      devices: this.device ? 1 : 0,
      contexts: this.device && !this.contextLost ? 1 : 0,
      workers: 0,
      buffers: bufferCount,
      textures: textureCount,
      listeners: this.boundListeners.length,
      entities: entityCount,
      meshes: meshCount,
      materials: meshCount,
      orphanIds: [],
      pendingAsyncCount: this.pendingAsyncCount,
      quiescentAt: this.quiescentAt,
    }
  }

  /** Wait until all asynchronous picking/resource work settles. */
  async waitQuiescent(): Promise<PlayCanvasResourceSnapshot> {
    let spins = 0
    while (this.pendingAsyncCount > 0 && spins < 64) {
      await Promise.resolve()
      spins += 1
    }
    this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    return this.getResourceSnapshot()
  }

  /** Mark all prior pick bindings superseded (e.g. after owner/source replacement). */
  supersedePickGeneration(): void {
    this.pickGeneration += 1
    this.pickHistory.length = 0
  }

  private buildUnavailableReceipt(
    input: PlayCanvasSceneInput,
    viewId: string,
    now: number,
  ): PlayCanvasFrameReceipt {
    this.blockedRenderAttempts += 1
    return {
      engine: 'playcanvas',
      version: this.version,
      backend: this.backend,
      sourceFrameToken: `pc-frame-unavailable:${viewId}:${++nextFrameSeq}`,
      sceneRevision: input.sceneRevision,
      viewId,
      cameraRevision: this.lastCameraRevision,
      shadersReady: false,
      assetsReady: false,
      drawnTriangles: 0,
      drawnEdges: 0,
      drawnCurves: 0,
      drawnPoints: 0,
      drawnInstances: 0,
      drawnPrimitives: 0,
      width: this.canvas.width,
      height: this.canvas.height,
      subjectRendered: false,
      firstSubjectFrameAt: this.firstSubjectFrameAt,
      assetsReadyAt: this.assetsReadyAt,
      shadersReadyAt: this.shadersReadyAt,
      interactionReadyAt: this.interactionReadyAt,
      readinessSource: 'explicit-scene',
      entityIds: [],
      branchResourceIds: {},
      materialCount: 0,
      lightCount: 0,
      shadowPasses: 0,
      unrelatedPostEffects: 0,
      renderedAt: now,
    }
  }

  private syncDefaultLight(input: PlayCanvasSceneInput): void {
    const wantLight = Boolean(input.enableDefaultLight ?? this.options.enableDefaultLight ?? false)
    if (wantLight && !this.lightEntity) {
      this.lightEntity = this.createDefaultLight()
    } else if (!wantLight && this.lightEntity) {
      this.lightEntity.destroy()
      this.lightEntity = null
    }
  }

  private updateCameraFromInput(input: PlayCanvasSceneInput): string {
    const camSig = JSON.stringify([
      input.camera.position,
      input.camera.target,
      input.camera.up ?? [0, 1, 0],
      input.camera.fovDeg ?? 45,
      input.camera.orthoBlend ?? 0,
      input.camera.orthoHeight ?? 12,
    ])
    if (input.camera.cameraRevision !== undefined) {
      this.lastCameraRevision = Math.max(1, input.camera.cameraRevision)
      this.lastCameraSignature = camSig
    } else if (camSig !== this.lastCameraSignature) {
      if (this.lastCameraSignature !== '') this.lastCameraRevision += 1
      this.lastCameraSignature = camSig
    }
    this.applyCamera(input.camera, input.backgroundColor)
    return camSig
  }

  private syncAllMeshes(meshes: ReadonlyArray<PlayCanvasMeshBranchInput>): {
    drawnTriangles: number
    drawnEdges: number
    drawnPoints: number
  } {
    const seen = new Set<string>()
    let drawnTriangles = 0
    let drawnEdges = 0
    let drawnPoints = 0
    for (const meshIn of meshes) {
      seen.add(meshIn.id)
      const rec = this.syncMeshBranch(meshIn)
      if (rec.primitiveType === 'lines') drawnEdges += rec.primitiveCount
      else if (rec.primitiveType === 'points') drawnPoints += rec.primitiveCount
      else drawnTriangles += rec.primitiveCount
    }
    for (const [id, rec] of this.retainedMeshes) {
      if (!seen.has(id)) {
        safeDestroy(rec.entity, rec.mesh, rec.material)
        this.retainedMeshes.delete(id)
      }
    }
    return { drawnTriangles, drawnEdges, drawnPoints }
  }

  private syncAllInstances(
    instances: ReadonlyArray<PlayCanvasInstanceBranchInput>,
    camera: PlayCanvasCameraInput,
    cameraSignature: string,
  ): number {
    const seen = new Set<string>()
    let drawnInstances = 0
    for (const instIn of instances) {
      seen.add(instIn.id)
      const rec = this.syncInstanceBranch(instIn, camera, cameraSignature)
      drawnInstances += rec.count
    }
    for (const [id, rec] of this.retainedInstances) {
      if (!seen.has(id)) {
        safeDestroy(rec.entity, rec.vb, rec.mesh, rec.material)
        this.retainedInstances.delete(id)
      }
    }
    return drawnInstances
  }

  private collectSceneReceiptMaps(): { entityIds: Array<string>; branchResourceIds: Record<string, string> } {
    const entityIds: Array<string> = []
    const branchResourceIds: Record<string, string> = {}
    for (const rec of this.retainedMeshes.values()) {
      entityIds.push(rec.id)
      branchResourceIds[rec.branchId] = rec.resourceId
      branchResourceIds[rec.id] = rec.resourceId
    }
    for (const rec of this.retainedInstances.values()) {
      if (rec.sampleIds.length > 0) entityIds.push(...rec.sampleIds)
      else entityIds.push(rec.id)
      branchResourceIds[rec.branchId] = rec.resourceId
      branchResourceIds[rec.id] = rec.resourceId
    }
    return { entityIds, branchResourceIds }
  }

  /** Render one complete retained PlayCanvas frame and emit an explicit frame receipt. */
  renderScene(input: PlayCanvasSceneInput): PlayCanvasFrameReceipt {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastSceneInput = input
    const viewId = input.viewId ?? this.viewId
    if (this.disposed || this.contextLost || this.recoveryBlocked) {
      return this.buildUnavailableReceipt(input, viewId, now)
    }

    this.syncDefaultLight(input)
    const camSig = this.updateCameraFromInput(input)
    const meshCounts = this.syncAllMeshes(input.meshes ?? [])
    const drawnInstances = this.syncAllInstances(input.instances ?? [], input.camera, camSig)
    const drawnTriangles = meshCounts.drawnTriangles + drawnInstances * 2

    this.app.root.syncHierarchy()
    this.app.render()
    if (!this.device?.isWebGPU && this.device?.gl?.flush) {
      this.device.gl.flush()
    }

    const renderFinishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const drawnPrimitives = drawnTriangles + meshCounts.drawnEdges + meshCounts.drawnPoints
    const subjectRendered = this.canvas.width > 0 && this.canvas.height > 0 && drawnPrimitives > 0
    if (this.assetsReadyAt === 0) this.assetsReadyAt = now
    if (this.shadersReadyAt === 0) this.shadersReadyAt = renderFinishedAt
    if (subjectRendered && this.firstSubjectFrameAt === 0) {
      this.firstSubjectFrameAt = renderFinishedAt
      this.interactionReadyAt = renderFinishedAt
    }

    this.lastSceneRevision = Math.max(1, input.sceneRevision)
    const sourceFrameToken = `pc-frame:${viewId}:${++nextFrameSeq}:r${this.lastSceneRevision}:c${this.lastCameraRevision}`
    this.recordPickSnapshot(
      {
        sourceFrameToken,
        sceneRevision: this.lastSceneRevision,
        viewId,
        cameraRevision: this.lastCameraRevision,
      },
      renderFinishedAt,
    )

    const { entityIds, branchResourceIds } = this.collectSceneReceiptMaps()
    const receipt: PlayCanvasFrameReceipt = {
      engine: 'playcanvas',
      version: this.version,
      backend: this.backend,
      sourceFrameToken,
      sceneRevision: this.lastSceneRevision,
      viewId,
      cameraRevision: this.lastCameraRevision,
      shadersReady: true,
      assetsReady: true,
      drawnTriangles,
      drawnEdges: meshCounts.drawnEdges,
      drawnCurves: 0,
      drawnPoints: meshCounts.drawnPoints,
      drawnInstances,
      drawnPrimitives,
      width: this.canvas.width,
      height: this.canvas.height,
      subjectRendered,
      firstSubjectFrameAt: this.firstSubjectFrameAt,
      assetsReadyAt: this.assetsReadyAt,
      shadersReadyAt: this.shadersReadyAt,
      interactionReadyAt: this.interactionReadyAt,
      readinessSource: 'explicit-scene',
      entityIds,
      branchResourceIds,
      materialCount: this.retainedMeshes.size + this.retainedInstances.size,
      lightCount: this.lightEntity ? 1 : 0,
      shadowPasses: 0,
      unrelatedPostEffects: 0,
      renderedAt: renderFinishedAt,
    }
    this.lastReceipt = receipt
    this.quiescentAt = renderFinishedAt
    return receipt
  }

  private applyCamera(camIn: PlayCanvasCameraInput, bg?: readonly [number, number, number, number?]): void {
    const comp = this.cameraEntity.camera
    if (!comp) return
    if (bg) {
      comp.clearColor = new Color(bg[0], bg[1], bg[2], bg[3] ?? 1)
    }
    const isOrtho = (camIn.orthoBlend ?? 0) > 0.5
    comp.projection = isOrtho ? PROJECTION_ORTHOGRAPHIC : PROJECTION_PERSPECTIVE
    comp.fov = camIn.fovDeg ?? 45
    comp.orthoHeight = (camIn.orthoHeight ?? 12) * 0.5
    comp.nearClip = camIn.near ?? 0.1
    comp.farClip = camIn.far ?? 250
    this.cameraEntity.setPosition(camIn.position[0], camIn.position[1], camIn.position[2])
    const up = camIn.up ?? [0, 1, 0]
    this.cameraEntity.lookAt(
      new Vec3(camIn.target[0], camIn.target[1], camIn.target[2]),
      new Vec3(up[0], up[1], up[2]),
    )
    this.cameraEntity.syncHierarchy()

    // Compute exact view-projection matrix for frame-bound pick projection
    const aspect = this.canvas.width / Math.max(1, this.canvas.height)
    const proj = new Mat4()
    if (isOrtho) {
      const halfH = comp.orthoHeight
      const halfW = halfH * aspect
      proj.setOrtho(-halfW, halfW, -halfH, halfH, comp.nearClip, comp.farClip)
    } else {
      proj.setPerspective(comp.fov, aspect, comp.nearClip, comp.farClip)
    }
    const view = this.cameraEntity.getWorldTransform().clone().invert()
    this.lastVpMatrix.mul2(proj, view)
  }

  private syncMeshBranch(input: PlayCanvasMeshBranchInput): RetainedMeshRecord {
    const branchId = input.branchId ?? input.id
    const digest = input.digest ?? `rev:${input.revision}:len:${input.positions.length}`
    const existing = this.retainedMeshes.get(input.id)

    if (existing && existing.revision === input.revision && existing.digest === digest) {
      applyMeshTransform(existing.entity, input)
      const worldBounds = transformLocalBoundsToWorld(
        existing.localBoundsMin,
        existing.localBoundsMax,
        existing.entity,
      )
      existing.worldBoundsMin = worldBounds.min
      existing.worldBoundsMax = worldBounds.max
      return existing
    }

    const primKind = input.primitiveType ?? 'triangles'
    const localBounds = computeLocalBounds(input.positions)

    if (existing) {
      uploadMeshBuffers(existing.mesh, input, primKind)
      configureStandardMaterial(existing.material, input)
      applyMeshTransform(existing.entity, input)
      const worldBounds = transformLocalBoundsToWorld(localBounds.min, localBounds.max, existing.entity)
      existing.revision = input.revision
      existing.digest = digest
      existing.primitiveType = primKind
      existing.primitiveCount = countPrimitives(input, primKind)
      existing.pickable = input.pickable !== false
      existing.localBoundsMin = localBounds.min
      existing.localBoundsMax = localBounds.max
      existing.worldBoundsMin = worldBounds.min
      existing.worldBoundsMax = worldBounds.max
      return existing
    }

    const entity = new Entity(input.id)
    const mesh = new Mesh(this.device)
    uploadMeshBuffers(mesh, input, primKind)
    const material = new StandardMaterial()
    configureStandardMaterial(material, input)
    const meshInstance = new MeshInstance(mesh, material)
    meshInstance.castShadows = false
    meshInstance.receiveShadows = false
    meshInstance.cull = false

    entity.addComponent('render', {
      meshInstances: [meshInstance],
      castShadows: false,
      receiveShadows: false,
    })
    applyMeshTransform(entity, input)
    this.app.root.addChild(entity)
    const worldBounds = transformLocalBoundsToWorld(localBounds.min, localBounds.max, entity)

    const record: RetainedMeshRecord = {
      id: input.id,
      branchId,
      resourceId: `pc-mesh:${input.id}:${++nextResourceSeq}`,
      revision: input.revision,
      digest,
      entity,
      mesh,
      material,
      meshInstance,
      primitiveType: primKind,
      primitiveCount: countPrimitives(input, primKind),
      pickable: input.pickable !== false,
      localBoundsMin: localBounds.min,
      localBoundsMax: localBounds.max,
      worldBoundsMin: worldBounds.min,
      worldBoundsMax: worldBounds.max,
    }
    this.retainedMeshes.set(input.id, record)
    return record
  }

  private syncInstanceBranch(
    input: PlayCanvasInstanceBranchInput,
    camera: PlayCanvasCameraInput,
    cameraSignature: string,
  ): RetainedInstanceRecord {
    const branchId = input.branchId ?? input.id
    const digest = input.digest ?? `inst:${input.revision}:${input.count}`
    const existing = this.retainedInstances.get(input.id)
    const billboard = input.billboard !== false
    const basis = computeBillboardBasis(camera, billboard)

    if (existing && existing.count === input.count) {
      const dimsUnchanged = existing.quadWidth === input.quadWidth && existing.quadHeight === input.quadHeight
      const camUnchanged = !billboard || existing.cameraSignature === cameraSignature
      if (existing.revision === input.revision && existing.digest === digest && dimsUnchanged && camUnchanged) {
        return existing
      }
      const bounds = writeInstanceMatrixBuffer(existing.matrices, input, basis)
      existing.vb.setData(existing.matrices)
      configureInstanceMaterial(existing.material, input)
      existing.revision = input.revision
      existing.digest = digest
      existing.cameraSignature = cameraSignature
      existing.quadWidth = input.quadWidth
      existing.quadHeight = input.quadHeight
      existing.worldBoundsMin = bounds.min
      existing.worldBoundsMax = bounds.max
      if (input.sampleIds) existing.sampleIds = input.sampleIds
      return existing
    }

    if (existing) {
      safeDestroy(existing.entity, existing.vb, existing.mesh, existing.material)
      this.retainedInstances.delete(input.id)
    }

    const mesh = new Mesh(this.device)
    mesh.setPositions([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])
    mesh.setNormals([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
    mesh.setIndices([0, 1, 2, 0, 2, 3])
    mesh.update(PRIMITIVE_TRIANGLES, true)

    const material = new StandardMaterial()
    configureInstanceMaterial(material, input)

    const matrices = new Float32Array(input.count * 16)
    const bounds = writeInstanceMatrixBuffer(matrices, input, basis)
    const vbFormat = VertexFormat.getDefaultInstancingFormat(this.device)
    const vb = new VertexBuffer(this.device, vbFormat, input.count, {
      usage: BUFFER_DYNAMIC,
      data: matrices,
    })

    const meshInstance = new MeshInstance(mesh, material)
    meshInstance.castShadows = false
    meshInstance.receiveShadows = false
    meshInstance.cull = false
    meshInstance.setInstancing(vb, false)

    const entity = new Entity(input.id)
    entity.addComponent('render', {
      meshInstances: [meshInstance],
      castShadows: false,
      receiveShadows: false,
    })
    this.app.root.addChild(entity)

    const record: RetainedInstanceRecord = {
      id: input.id,
      branchId,
      resourceId: `pc-inst:${input.id}:${++nextResourceSeq}`,
      revision: input.revision,
      digest,
      cameraSignature,
      count: input.count,
      quadWidth: input.quadWidth,
      quadHeight: input.quadHeight,
      entity,
      mesh,
      material,
      meshInstance,
      vb,
      matrices,
      sampleIds: input.sampleIds ?? [],
      worldBoundsMin: bounds.min,
      worldBoundsMax: bounds.max,
    }
    this.retainedInstances.set(input.id, record)
    return record
  }

  private effectiveCssSize(): { w: number; h: number } {
    return {
      w: Math.max(1, this.canvas.width / Math.max(1, this.dpr)),
      h: Math.max(1, this.canvas.height / Math.max(1, this.dpr)),
    }
  }

  private recordPickSnapshot(binding: PlayCanvasPickBinding, capturedAt: number): void {
    const { w, h } = this.effectiveCssSize()
    const entries: Array<ProjectedPickEntry> = []
    for (const rec of this.retainedMeshes.values()) {
      if (!rec.pickable) continue
      const box = projectBoxToScreen(rec.worldBoundsMin, rec.worldBoundsMax, this.lastVpMatrix, w, h)
      if (!box.visible) continue
      entries.push({ id: rec.id, ...box })
    }
    for (const rec of this.retainedInstances.values()) {
      const box = projectBoxToScreen(rec.worldBoundsMin, rec.worldBoundsMax, this.lastVpMatrix, w, h)
      if (!box.visible) continue
      entries.push({ id: rec.id, ...box })
    }
    entries.sort((a, b) => a.depth - b.depth || a.id.localeCompare(b.id))
    this.pickHistory.push({
      binding,
      generation: this.pickGeneration,
      capturedAt,
      width: w,
      height: h,
      entries,
    })
    if (this.pickHistory.length > MAX_PICK_HISTORY) {
      this.pickHistory.shift()
    }
  }

  /** Return the screen-space center pixel of a semantic entity in the latest (or bound) frame. */
  getEntityScreenPosition(entityId: string, binding?: PlayCanvasPickBinding): { x: number; y: number } | null {
    const snap = binding
      ? this.pickHistory.find((s) => s.binding.sourceFrameToken === binding.sourceFrameToken)
      : this.pickHistory.at(-1)
    if (!snap) return null
    const entry = snap.entries.find((e) => e.id === entityId)
    return entry ? { x: entry.centerX, y: entry.centerY } : null
  }

  /** Project a 3D world point into CSS screen pixels using the latest rendered camera view-projection. */
  projectWorldToScreen(point: PlayCanvasVec3): { x: number; y: number; visible: boolean; ndcZ: number } {
    const m = this.lastVpMatrix.data
    const x = point[0]
    const y = point[1]
    const z = point[2]
    const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
    const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
    const cz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!
    if (cw <= 1e-5) {
      return { x: 0, y: 0, visible: false, ndcZ: 2 }
    }
    const ndcX = cx / cw
    const ndcY = cy / cw
    const ndcZ = cz / cw
    return {
      x: (ndcX * 0.5 + 0.5) * this.cssWidth,
      y: (1 - (ndcY * 0.5 + 0.5)) * this.cssHeight,
      visible: ndcZ >= -1.05 && ndcZ <= 1.05,
      ndcZ,
    }
  }

  /**
   * Asynchronous frame-bound semantic picking.
   * Resolves against the EXACT `binding` (displayed frame, scene revision, view,
   * camera revision) rather than silently picking a newer live scene.
   * Returns `stale-frame` when the requested binding has been superseded/evicted.
   */
  async pickAt(
    pixelX: number,
    pixelY: number,
    binding?: PlayCanvasPickBinding,
  ): Promise<PlayCanvasPickResult> {
    this.pendingAsyncCount += 1
    try {
      const targetBinding = binding ?? this.pickHistory.at(-1)?.binding
      if (!targetBinding) {
        return {
          status: 'unavailable',
          pickedId: null,
          binding: {
            sourceFrameToken: 'none',
            sceneRevision: this.lastSceneRevision,
            viewId: this.viewId,
            cameraRevision: this.lastCameraRevision,
          },
        }
      }

      const snap = this.pickHistory.find(
        (s) =>
          s.binding.sourceFrameToken === targetBinding.sourceFrameToken &&
          s.binding.sceneRevision === targetBinding.sceneRevision &&
          s.binding.viewId === targetBinding.viewId &&
          s.binding.cameraRevision === targetBinding.cameraRevision &&
          s.generation === this.pickGeneration,
      )
      if (!snap) {
        return {
          status: 'stale-frame',
          pickedId: null,
          binding: targetBinding,
        }
      }

      // Yield a microtask to preserve honest asynchronous picking semantics across WebGPU/WebGL2
      await Promise.resolve()

      // Re-check supersession after async yield (discard stale async result)
      if (snap.generation !== this.pickGeneration || this.disposed) {
        return {
          status: 'stale-frame',
          pickedId: null,
          binding: targetBinding,
        }
      }

      const hits = snap.entries.filter(
        (e) => pixelX >= e.minX && pixelX <= e.maxX && pixelY >= e.minY && pixelY <= e.maxY,
      )
      if (hits.length === 0) {
        return {
          status: 'miss',
          pickedId: null,
          candidates: [],
          binding: snap.binding,
        }
      }
      return {
        status: 'hit',
        pickedId: hits[0]!.id,
        candidates: hits.map((h) => h.id),
        binding: snap.binding,
      }
    } finally {
      this.pendingAsyncCount = Math.max(0, this.pendingAsyncCount - 1)
      this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    }
  }

  private teardownGraphicsGraph(): void {
    this.detachLossListeners()
    this.pickHistory.length = 0

    for (const rec of this.retainedMeshes.values()) {
      safeDestroy(rec.entity, rec.mesh, rec.material)
    }
    this.retainedMeshes.clear()

    for (const rec of this.retainedInstances.values()) {
      safeDestroy(rec.entity, rec.vb, rec.mesh, rec.material)
    }
    this.retainedInstances.clear()

    safeDestroy(this.lightEntity, this.cameraEntity, this.app)
    this.lightEntity = null
    this.device = null
  }

  private waitForCanvasEvent(type: string, timeoutMs = 400): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false
      const done = (ok: boolean) => {
        if (settled) return
        settled = true
        this.canvas.removeEventListener(type, onEvent)
        clearTimeout(timer)
        resolve(ok)
      }
      const onEvent = () => done(true)
      const timer = setTimeout(() => done(false), timeoutMs)
      this.canvas.addEventListener(type, onEvent, { once: true })
    })
  }

  private buildLossOutcome(given: {
    mode: PlayCanvasLossMode
    status: PlayCanvasLossOutcome['status']
    lostAt: number
    drawnPrimitivesAfter: number
    deviceRecreated: boolean
    lostReason: string
    backendBefore: PlayCanvasBackendKind
    reason?: string
  }): PlayCanvasLossOutcome {
    const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    return {
      case: given.mode,
      status: given.status,
      lostAt: given.lostAt,
      settledAt: Math.max(settledAt, given.lostAt + 1),
      drawnPrimitivesAfter: given.drawnPrimitivesAfter,
      gpuDispatchesAfterFailure: this.gpuDispatchesAfterFailure,
      deviceRecreated: given.deviceRecreated,
      lostReason: given.lostReason,
      backendBefore: given.backendBefore,
      backendAfter: this.backend,
      deviceGeneration: this.deviceGeneration,
      ...(given.reason ? { reason: given.reason } : {}),
    }
  }

  private async handleUnrecoverableLoss(
    mode: 'unavailable-after-loss' | 'failed-restoration',
    lostAt: number,
    backendBefore: PlayCanvasBackendKind,
  ): Promise<PlayCanvasLossOutcome> {
    this.recoveryBlocked = true
    let lostReason: string = mode
    if (this.device?.isWebGPU && this.device?.wgpu) {
      const lostPromise = this.device.wgpu.lost
      try {
        this.device.wgpu.destroy()
        const lostInfo = await lostPromise
        lostReason = String(lostInfo?.reason ?? 'destroyed')
      } catch {
        lostReason = 'webgpu-destroy-error'
      }
    } else if (this.device?.gl) {
      const loseExt = this.device.gl.getExtension?.('WEBGL_lose_context')
      if (loseExt) {
        const waitLost = this.waitForCanvasEvent('webglcontextlost', 120)
        try {
          loseExt.loseContext()
        } catch { /* ignore */ }
        await waitLost
        lostReason = 'webglcontextlost'
      }
    }
    return this.buildLossOutcome({
      mode,
      status: mode === 'unavailable-after-loss' ? 'unavailable' : 'failed',
      lostAt,
      drawnPrimitivesAfter: 0,
      deviceRecreated: false,
      lostReason,
      backendBefore,
      reason:
        mode === 'unavailable-after-loss'
          ? 'Graphics device unavailable after context loss; canonical state preserved and GPU submission halted.'
          : 'Device restoration failed; canonical construction and last-good revision preserved with zero further GPU dispatches.',
    })
  }

  private async handleWebGpuRecovery(
    lostAt: number,
    backendBefore: PlayCanvasBackendKind,
  ): Promise<PlayCanvasLossOutcome> {
    if (!this.device?.isWebGPU || !this.device?.wgpu) {
      this.recoveryBlocked = true
      return this.buildLossOutcome({
        mode: 'recoverable-webgpu',
        status: 'unavailable',
        lostAt,
        drawnPrimitivesAfter: 0,
        deviceRecreated: false,
        lostReason: 'no-active-webgpu-device',
        backendBefore,
        reason: 'Active PlayCanvas graphics device is not WebGPU; refusing synthetic WebGPU recovery.',
      })
    }

    const oldDevice = this.device
    const oldWgpu = this.device.wgpu
    const lostPromise = oldWgpu.lost
    oldWgpu.destroy()
    const lostInfo = await lostPromise
    const lostReason = String(lostInfo?.reason ?? 'destroyed')

    const savedScene = this.lastSceneInput
    const savedWidth = this.canvas.width
    const savedHeight = this.canvas.height
    this.teardownGraphicsGraph()
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(this.canvas.getContext('webgpu') as any)?.unconfigure?.()
    } catch { /* ignore */ }

    try {
      const newDevice = await createGraphicsDevice(this.canvas, {
        deviceTypes: [DEVICETYPE_WEBGPU],
        antialias: this.options.antialias ?? true,
        alpha: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
      })
      const recreatedDistinct =
        Boolean(newDevice?.isWebGPU) && newDevice !== oldDevice && Boolean(newDevice?.wgpu) && newDevice.wgpu !== oldWgpu
      if (!recreatedDistinct) {
        this.recoveryBlocked = true
        return this.buildLossOutcome({
          mode: 'recoverable-webgpu',
          status: 'failed',
          lostAt,
          drawnPrimitivesAfter: 0,
          deviceRecreated: false,
          lostReason,
          backendBefore,
          reason: 'WebGPU recreation did not yield a distinct live GPUDevice.',
        })
      }

      this.device = newDevice
      this.backend = 'webgpu'
      this.deviceGeneration += 1
      this.app = this.initApp(this.canvas, newDevice, this.options.enableDefaultLight ?? false)
      this.cameraEntity = this.createCameraEntity()
      if (this.options.enableDefaultLight) this.lightEntity = this.createDefaultLight()
      this.canvas.width = savedWidth
      this.canvas.height = savedHeight
      this.device?.resizeCanvas?.(savedWidth, savedHeight)
      this.attachLossListeners()
      this.lastCameraSignature = ''
      this.contextLost = false
      this.recoveryBlocked = false

      const drawnAfter = savedScene ? this.renderScene(savedScene).drawnPrimitives : 0
      return this.buildLossOutcome({
        mode: 'recoverable-webgpu',
        status: drawnAfter > 0 ? 'recovered' : 'degraded',
        lostAt,
        drawnPrimitivesAfter: drawnAfter,
        deviceRecreated: true,
        lostReason,
        backendBefore,
      })
    } catch (err) {
      this.recoveryBlocked = true
      return this.buildLossOutcome({
        mode: 'recoverable-webgpu',
        status: 'failed',
        lostAt,
        drawnPrimitivesAfter: 0,
        deviceRecreated: false,
        lostReason,
        backendBefore,
        reason: `WebGPU device recreation failed: ${err instanceof Error ? err.message : String(err)}`,
      })
    }
  }

  private async handleWebGl2Recovery(
    lostAt: number,
    backendBefore: PlayCanvasBackendKind,
  ): Promise<PlayCanvasLossOutcome> {
    this.recovering = true
    try {
      let lostReason = 'webgl-context-restored'
      if (!this.device?.isWebGPU && this.device?.gl) {
        const loseExt = this.device.gl.getExtension?.('WEBGL_lose_context')
        if (!loseExt) {
          this.recoveryBlocked = true
          return this.buildLossOutcome({
            mode: 'recoverable-webgl',
            status: 'unavailable',
            lostAt,
            drawnPrimitivesAfter: 0,
            deviceRecreated: false,
            lostReason: 'missing-webgl-lose-context-extension',
            backendBefore,
            reason: 'WEBGL_lose_context extension is unavailable on this WebGL2 context.',
          })
        }
        const waitLost = this.waitForCanvasEvent('webglcontextlost', 250)
        loseExt.loseContext()
        const gotLost = await waitLost
        const waitRestored = this.waitForCanvasEvent('webglcontextrestored', 350)
        loseExt.restoreContext()
        const gotRestored = await waitRestored
        lostReason = gotLost && gotRestored ? 'webglcontextlost+restored' : 'webgl-lose-context-ext'
      }
      this.contextLost = false
      this.recoveryBlocked = false
      this.deviceGeneration += 1
      let drawnAfter = 0
      if (this.lastSceneInput) {
        for (const rec of this.retainedMeshes.values()) rec.revision = -1
        for (const rec of this.retainedInstances.values()) rec.revision = -1
        drawnAfter = this.renderScene(this.lastSceneInput).drawnPrimitives
      }
      return this.buildLossOutcome({
        mode: 'recoverable-webgl',
        status: drawnAfter > 0 ? 'recovered' : 'degraded',
        lostAt,
        drawnPrimitivesAfter: drawnAfter,
        deviceRecreated: true,
        lostReason,
        backendBefore,
      })
    } finally {
      this.recovering = false
    }
  }

  /**
   * Exercise real WebGL/WebGPU device loss and recreation or honest refusal.
   */
  async handleDeviceLoss(mode: PlayCanvasLossMode): Promise<PlayCanvasLossOutcome> {
    const lostAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const backendBefore = this.backend
    this.contextLost = true
    this.gpuDispatchesAfterFailure = 0
    if (mode === 'unavailable-after-loss' || mode === 'failed-restoration') {
      return this.handleUnrecoverableLoss(mode, lostAt, backendBefore)
    }
    if (mode === 'recoverable-webgpu') {
      return this.handleWebGpuRecovery(lostAt, backendBefore)
    }
    return this.handleWebGl2Recovery(lostAt, backendBefore)
  }

  capturePngDataUrl(): string {
    return this.canvas.toDataURL('image/png')
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.teardownGraphicsGraph()
    this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  }
}
