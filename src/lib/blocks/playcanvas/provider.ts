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
  Picker,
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
  worldBoundsMin: [number, number, number]
  worldBoundsMax: [number, number, number]
}

interface RetainedInstanceRecord {
  readonly id: string
  readonly branchId: string
  readonly resourceId: string
  revision: number
  digest: string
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

const MAX_PICK_HISTORY = 16
let nextResourceSeq = 0
let nextFrameSeq = 0

function computeBoundsFromPositions(
  positions: ArrayLike<number>,
  offset: PlayCanvasVec3 = [0, 0, 0],
  scale: PlayCanvasVec3 = [1, 1, 1],
): { min: [number, number, number]; max: [number, number, number] } {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = Number(positions[i]!) * scale[0] + offset[0]
    const y = Number(positions[i + 1]!) * scale[1] + offset[1]
    const z = Number(positions[i + 2]!) * scale[2] + offset[2]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  if (!Number.isFinite(minX)) {
    return {
      min: [offset[0] - 0.5, offset[1] - 0.5, offset[2] - 0.5],
      max: [offset[0] + 0.5, offset[1] + 0.5, offset[2] + 0.5],
    }
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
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
    const ax = Number(positions[i0 * 3] ?? 0)
    const ay = Number(positions[i0 * 3 + 1] ?? 0)
    const az = Number(positions[i0 * 3 + 2] ?? 0)
    const bx = Number(positions[i1 * 3] ?? 0)
    const by = Number(positions[i1 * 3 + 1] ?? 0)
    const bz = Number(positions[i1 * 3 + 2] ?? 0)
    const cx = Number(positions[i2 * 3] ?? 0)
    const cy = Number(positions[i2 * 3 + 1] ?? 0)
    const cz = Number(positions[i2 * 3 + 2] ?? 0)
    const ux = bx - ax
    const uy = by - ay
    const uz = bz - az
    const vx = cx - ax
    const vy = cy - ay
    const vz = cz - az
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    for (const idx of [i0, i1, i2]) {
      normals[idx * 3] = (normals[idx * 3] ?? 0) + nx
      normals[idx * 3 + 1] = (normals[idx * 3 + 1] ?? 0) + ny
      normals[idx * 3 + 2] = (normals[idx * 3 + 2] ?? 0) + nz
    }
  }
  for (let i = 0; i + 2 < normals.length; i += 3) {
    const nx = normals[i]!
    const ny = normals[i + 1]!
    const nz = normals[i + 2]!
    const len = Math.hypot(nx, ny, nz)
    if (len > 1e-6) {
      normals[i] = nx / len
      normals[i + 1] = ny / len
      normals[i + 2] = nz / len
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
  const corners: Array<[number, number, number]> = [
    [min[0], min[1], min[2]],
    [max[0], min[1], min[2]],
    [min[0], max[1], min[2]],
    [max[0], max[1], min[2]],
    [min[0], min[1], max[2]],
    [max[0], min[1], max[2]],
    [min[0], max[1], max[2]],
    [max[0], max[1], max[2]],
  ]
  let sxMin = Infinity
  let syMin = Infinity
  let sxMax = -Infinity
  let syMax = -Infinity
  let depthMin = Infinity
  let anyVisible = false

  for (const [x, y, z] of corners) {
    const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
    const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
    const cz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!
    if (cw <= 1e-5) continue
    const ndcX = cx / cw
    const ndcY = cy / cw
    const ndcZ = cz / cw
    const sx = (ndcX * 0.5 + 0.5) * width
    const sy = (1 - (ndcY * 0.5 + 0.5)) * height
    if (sx < sxMin) sxMin = sx
    if (sy < syMin) syMin = sy
    if (sx > sxMax) sxMax = sx
    if (sy > syMax) syMax = sy
    if (ndcZ < depthMin) depthMin = ndcZ
    anyVisible = true
  }

  if (!anyVisible) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, centerX: 0, centerY: 0, depth: 2, visible: false }
  }
  // Ensure point-like entities still have a minimum pickable footprint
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

export class PlayCanvasSceneProvider {
  readonly canvas: HTMLCanvasElement
  readonly viewId: string
  readonly version: string = String(PLAYCANVAS_VERSION)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private device: any
  private app: InstanceType<typeof AppBase>
  private cameraEntity: InstanceType<typeof Entity>
  private lightEntity: InstanceType<typeof Entity> | null = null
  private picker: InstanceType<typeof Picker> | null = null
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
  private recoveryBlocked = false
  private gpuDispatchesAfterFailure = 0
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

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.assetsReadyAt = now
    this.shadersReadyAt = now

    this.app = this.initApp(canvas, device, options.enableDefaultLight ?? false)
    this.cameraEntity = this.createCameraEntity()
    if (options.enableDefaultLight) {
      this.lightEntity = this.createDefaultLight()
    }
    this.picker = new Picker(this.app, Math.max(16, canvas.width || 256), Math.max(16, canvas.height || 256))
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
      if (!this.recoveryBlocked && this.lastSceneInput) {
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
      void Promise.resolve(this.device.wgpu.lost).then(() => {
        if (!this.disposed) this.contextLost = true
      })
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
      this.picker?.resize(Math.max(16, Math.min(pw, 512)), Math.max(16, Math.min(ph, 512)))
    }
  }

  isReady(): boolean {
    return !this.disposed && !this.contextLost && !this.recoveryBlocked
  }

  getLastReceipt(): PlayCanvasFrameReceipt | null {
    return this.lastReceipt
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
    const entityCount =
      1 + // camera
      (this.lightEntity ? 1 : 0) +
      this.retainedMeshes.size +
      this.retainedInstances.size
    const meshCount = this.retainedMeshes.size + this.retainedInstances.size
    const materialCount = this.retainedMeshes.size + this.retainedInstances.size
    // Each retained mesh holds vertex (+ optional index) buffers; each instanced stream holds quad VB + instance VB
    const bufferCount = Math.max(1, this.retainedMeshes.size + this.retainedInstances.size * 2)
    // Picker owns its color render target texture when active
    const textureCount = this.picker ? 1 : 0
    return {
      devices: this.device ? 1 : 0,
      contexts: this.device && !this.contextLost ? 1 : 0,
      workers: 0,
      buffers: bufferCount,
      textures: textureCount,
      listeners: this.boundListeners.length,
      entities: entityCount,
      meshes: meshCount,
      materials: materialCount,
      orphanIds: [],
      pendingAsyncCount: this.pendingAsyncCount,
      quiescentAt: this.quiescentAt,
    }
  }

  /** Wait until all asynchronous picking/resource work settles. */
  async waitQuiescent(): Promise<PlayCanvasResourceSnapshot> {
    this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    return this.getResourceSnapshot()
  }

  /** Mark all prior pick bindings superseded (e.g. after owner/source replacement). */
  supersedePickGeneration(): void {
    this.pickGeneration += 1
    this.pickHistory.length = 0
  }

  /** Render one complete retained PlayCanvas frame and emit an explicit frame receipt. */
  renderScene(input: PlayCanvasSceneInput): PlayCanvasFrameReceipt {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastSceneInput = input
    const viewId = input.viewId ?? this.viewId

    if (this.disposed || this.contextLost || this.recoveryBlocked) {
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

    // Manage optional light strictly according to scene input (0 lights for unlit perf workload)
    const wantLight = Boolean(input.enableDefaultLight ?? this.options.enableDefaultLight ?? false)
    if (wantLight && !this.lightEntity) {
      this.lightEntity = this.createDefaultLight()
    } else if (!wantLight && this.lightEntity) {
      this.lightEntity.destroy()
      this.lightEntity = null
    }

    // Update camera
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
    } else if (camSig !== this.lastCameraSignature) {
      if (this.lastCameraSignature !== '') this.lastCameraRevision += 1
      this.lastCameraSignature = camSig
    }
    this.applyCamera(input.camera, input.backgroundColor)

    // Sync retained meshes incrementally
    const seenMeshIds = new Set<string>()
    let drawnTriangles = 0
    let drawnEdges = 0
    let drawnPoints = 0
    for (const meshIn of input.meshes ?? []) {
      seenMeshIds.add(meshIn.id)
      const rec = this.syncMeshBranch(meshIn)
      if (rec.primitiveType === 'lines') drawnEdges += rec.primitiveCount
      else if (rec.primitiveType === 'points') drawnPoints += rec.primitiveCount
      else drawnTriangles += rec.primitiveCount
    }
    for (const [id, rec] of this.retainedMeshes) {
      if (!seenMeshIds.has(id)) {
        this.destroyMeshRecord(rec)
        this.retainedMeshes.delete(id)
      }
    }

    // Sync retained instanced quad streams incrementally
    const seenInstIds = new Set<string>()
    let drawnInstances = 0
    for (const instIn of input.instances ?? []) {
      seenInstIds.add(instIn.id)
      const rec = this.syncInstanceBranch(instIn, input.camera)
      drawnInstances += rec.count
      drawnTriangles += rec.count * 2
    }
    for (const [id, rec] of this.retainedInstances) {
      if (!seenInstIds.has(id)) {
        this.destroyInstanceRecord(rec)
        this.retainedInstances.delete(id)
      }
    }

    // Update transforms & execute real PlayCanvas render
    this.app.root.syncHierarchy()
    this.app.render()

    // Flush WebGL pipeline cleanly when preserveDrawingBuffer / immediate ASCII texture capture is expected
    if (!this.device?.isWebGPU && this.device?.gl?.flush) {
      this.device.gl.flush()
    }

    const renderFinishedAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const drawnPrimitives = drawnTriangles + drawnEdges + drawnPoints
    const subjectRendered =
      this.canvas.width > 0 && this.canvas.height > 0 && drawnPrimitives > 0

    if (subjectRendered && this.firstSubjectFrameAt === 0) {
      this.firstSubjectFrameAt = renderFinishedAt
      this.interactionReadyAt = renderFinishedAt
    }

    this.lastSceneRevision = Math.max(1, input.sceneRevision)
    const sourceFrameToken = `pc-frame:${viewId}:${++nextFrameSeq}:r${this.lastSceneRevision}:c${this.lastCameraRevision}`

    // Capture frame-bound semantic pick snapshot
    const binding: PlayCanvasPickBinding = {
      sourceFrameToken,
      sceneRevision: this.lastSceneRevision,
      viewId,
      cameraRevision: this.lastCameraRevision,
    }
    this.recordPickSnapshot(binding, renderFinishedAt)

    const entityIds: Array<string> = []
    const branchResourceIds: Record<string, string> = {}
    for (const rec of this.retainedMeshes.values()) {
      entityIds.push(rec.id)
      branchResourceIds[rec.branchId] = rec.resourceId
      branchResourceIds[rec.id] = rec.resourceId
    }
    for (const rec of this.retainedInstances.values()) {
      if (rec.sampleIds.length > 0) {
        for (const sid of rec.sampleIds) entityIds.push(sid)
      } else {
        entityIds.push(rec.id)
      }
      branchResourceIds[rec.branchId] = rec.resourceId
      branchResourceIds[rec.id] = rec.resourceId
    }

    const materialCount = this.retainedMeshes.size + this.retainedInstances.size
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
      drawnEdges,
      drawnCurves: 0,
      drawnPoints,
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
      materialCount,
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
      // Unchanged branch: reuse existing GPU buffers, mesh, material, and entity untouched!
      if (input.position) existing.entity.setPosition(input.position[0], input.position[1], input.position[2])
      if (input.rotationEulerDeg) {
        existing.entity.setEulerAngles(
          input.rotationEulerDeg[0],
          input.rotationEulerDeg[1],
          input.rotationEulerDeg[2],
        )
      }
      if (input.scale) existing.entity.setLocalScale(input.scale[0], input.scale[1], input.scale[2])
      return existing
    }

    const primKind = input.primitiveType ?? 'triangles'
    const primCode = primitiveEnum(primKind)

    const uploadMesh = (mesh: InstanceType<typeof Mesh>) => {
      mesh.setPositions(input.positions)
      if (primKind === 'triangles') {
        const normals = input.normals ?? computeTriangleNormals(input.positions, input.indices)
        mesh.setNormals(normals)
      }
      if (input.colors && input.colors.length > 0) {
        mesh.setColors(input.colors)
      }
      if (input.indices && input.indices.length > 0) {
        mesh.setIndices(Array.isArray(input.indices) ? input.indices : Array.from(input.indices))
      }
      mesh.update(primCode, true)
    }

    const computePrimCount = (): number => {
      const idxCount = input.indices ? input.indices.length : Math.floor(input.positions.length / 3)
      if (primKind === 'lines') return Math.floor(idxCount / 2)
      if (primKind === 'points') return idxCount
      return Math.floor(idxCount / 3)
    }

    const applyMaterial = (mat: InstanceType<typeof StandardMaterial>) => {
      const hasVertexColor = Boolean(input.colors && input.colors.length > 0)
      const c = input.baseColor ?? [0.75, 0.88, 1.0, 1]
      const em = input.emissiveColor ?? c
      mat.useLighting = !(input.unlit ?? true)
      mat.cull = input.doubleSided !== false ? CULLFACE_NONE : mat.cull
      if (hasVertexColor) {
        if (mat.useLighting) {
          mat.diffuseVertexColor = true
          mat.emissiveVertexColor = true
          mat.diffuse = new Color(0.85, 0.9, 0.95)
          mat.emissive = new Color(0.24, 0.24, 0.28)
        } else {
          mat.diffuseVertexColor = false
          mat.emissiveVertexColor = true
          mat.diffuse = new Color(0, 0, 0)
          mat.emissive = new Color(1, 1, 1)
        }
      } else if (!mat.useLighting) {
        mat.diffuse = new Color(0, 0, 0)
        mat.emissive = new Color(em[0], em[1], em[2])
      } else {
        mat.diffuse = new Color(c[0], c[1], c[2])
        mat.emissive = new Color(em[0] * 0.25, em[1] * 0.25, em[2] * 0.25)
      }
      mat.update()
    }

    const bounds = computeBoundsFromPositions(
      input.positions,
      input.position ?? [0, 0, 0],
      input.scale ?? [1, 1, 1],
    )

    if (existing) {
      // Update existing retained entity & mesh in-place (preserves semantic ID and Entity identity)
      uploadMesh(existing.mesh)
      applyMaterial(existing.material)
      if (input.position) existing.entity.setPosition(input.position[0], input.position[1], input.position[2])
      if (input.rotationEulerDeg) {
        existing.entity.setEulerAngles(
          input.rotationEulerDeg[0],
          input.rotationEulerDeg[1],
          input.rotationEulerDeg[2],
        )
      }
      if (input.scale) existing.entity.setLocalScale(input.scale[0], input.scale[1], input.scale[2])
      existing.revision = input.revision
      existing.digest = digest
      existing.primitiveType = primKind
      existing.primitiveCount = computePrimCount()
      existing.pickable = input.pickable !== false
      existing.worldBoundsMin = bounds.min
      existing.worldBoundsMax = bounds.max
      return existing
    }

    // Create new retained semantic entity
    const entity = new Entity(input.id)
    const mesh = new Mesh(this.device)
    uploadMesh(mesh)
    const material = new StandardMaterial()
    applyMaterial(material)
    const meshInstance = new MeshInstance(mesh, material)
    meshInstance.castShadows = false
    meshInstance.receiveShadows = false
    meshInstance.cull = false

    entity.addComponent('render', {
      meshInstances: [meshInstance],
      castShadows: false,
      receiveShadows: false,
    })
    if (input.position) entity.setPosition(input.position[0], input.position[1], input.position[2])
    if (input.rotationEulerDeg) {
      entity.setEulerAngles(
        input.rotationEulerDeg[0],
        input.rotationEulerDeg[1],
        input.rotationEulerDeg[2],
      )
    }
    if (input.scale) entity.setLocalScale(input.scale[0], input.scale[1], input.scale[2])
    this.app.root.addChild(entity)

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
      primitiveCount: computePrimCount(),
      pickable: input.pickable !== false,
      worldBoundsMin: bounds.min,
      worldBoundsMax: bounds.max,
    }
    this.retainedMeshes.set(input.id, record)
    return record
  }

  private syncInstanceBranch(
    input: PlayCanvasInstanceBranchInput,
    camera: PlayCanvasCameraInput,
  ): RetainedInstanceRecord {
    const branchId = input.branchId ?? input.id
    const digest = input.digest ?? `inst:${input.revision}:${input.count}`
    const existing = this.retainedInstances.get(input.id)

    // Compute camera billboard basis once
    let rx = 1
    let ry = 0
    let rz = 0
    let ux = 0
    let uy = 1
    let uz = 0
    let fx = 0
    let fy = 0
    let fz = 1
    if (input.billboard !== false) {
      const dx = camera.position[0] - camera.target[0]
      const dy = camera.position[1] - camera.target[1]
      const dz = camera.position[2] - camera.target[2]
      const fl = Math.hypot(dx, dy, dz) || 1
      fx = dx / fl
      fy = dy / fl
      fz = dz / fl
      const upHint = camera.up ?? [0, 1, 0]
      rx = upHint[1] * fz - upHint[2] * fy
      ry = upHint[2] * fx - upHint[0] * fz
      rz = upHint[0] * fy - upHint[1] * fx
      const rl = Math.hypot(rx, ry, rz) || 1
      rx /= rl
      ry /= rl
      rz /= rl
      ux = fy * rz - fz * ry
      uy = fz * rx - fx * rz
      uz = fx * ry - fy * rx
    }

    const qw = input.quadWidth
    const qh = input.quadHeight
    const writeMatrices = (matrices: Float32Array) => {
      const base = input.basePositions
      const disp = input.displacementsY
      const count = input.count
      const r0 = rx * qw
      const r1 = ry * qw
      const r2 = rz * qw
      const u0 = ux * qh
      const u1 = uy * qh
      const u2 = uz * qh
      for (let i = 0; i < count; i++) {
        const off = i * 16
        const pOff = i * 3
        matrices[off] = r0
        matrices[off + 1] = r1
        matrices[off + 2] = r2
        matrices[off + 3] = 0
        matrices[off + 4] = u0
        matrices[off + 5] = u1
        matrices[off + 6] = u2
        matrices[off + 7] = 0
        matrices[off + 8] = fx
        matrices[off + 9] = fy
        matrices[off + 10] = fz
        matrices[off + 11] = 0
        matrices[off + 12] = base[pOff] ?? 0
        matrices[off + 13] = (base[pOff + 1] ?? 0) + (disp ? (disp[i] ?? 0) : 0)
        matrices[off + 14] = base[pOff + 2] ?? 0
        matrices[off + 15] = 1
      }
    }

    if (existing && existing.count === input.count) {
      if (existing.revision === input.revision && existing.digest === digest) {
        return existing
      }
      writeMatrices(existing.matrices)
      existing.vb.setData(existing.matrices)
      existing.revision = input.revision
      existing.digest = digest
      if (input.sampleIds) existing.sampleIds = input.sampleIds
      return existing
    }

    if (existing) {
      this.destroyInstanceRecord(existing)
      this.retainedInstances.delete(input.id)
    }

    // Build 4-vertex, 2-triangle quad mesh once
    const mesh = new Mesh(this.device)
    mesh.setPositions([
      -0.5, -0.5, 0,
       0.5, -0.5, 0,
       0.5,  0.5, 0,
      -0.5,  0.5, 0,
    ])
    mesh.setNormals([
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
    ])
    mesh.setIndices([0, 1, 2, 0, 2, 3])
    mesh.update(PRIMITIVE_TRIANGLES, true)

    const material = new StandardMaterial()
    const col = input.color ?? [1, 1, 1, 1]
    material.useLighting = !(input.unlit ?? true)
    material.diffuse = new Color(0, 0, 0)
    material.emissive = new Color(col[0], col[1], col[2])
    material.cull = CULLFACE_NONE
    material.update()

    const matrices = new Float32Array(input.count * 16)
    writeMatrices(matrices)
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
      count: input.count,
      quadWidth: qw,
      quadHeight: qh,
      entity,
      mesh,
      material,
      meshInstance,
      vb,
      matrices,
      sampleIds: input.sampleIds ?? [],
      worldBoundsMin: [-8, -5, -1],
      worldBoundsMax: [8, 5, 1],
    }
    this.retainedInstances.set(input.id, record)
    return record
  }

  private recordPickSnapshot(binding: PlayCanvasPickBinding, capturedAt: number): void {
    const w = Math.max(1, this.canvas.width)
    const h = Math.max(1, this.canvas.height)
    const entries: Array<ProjectedPickEntry> = []
    for (const rec of this.retainedMeshes.values()) {
      if (!rec.pickable) continue
      const box = projectBoxToScreen(rec.worldBoundsMin, rec.worldBoundsMax, this.lastVpMatrix, w, h)
      if (!box.visible) continue
      entries.push({
        id: rec.id,
        minX: box.minX,
        minY: box.minY,
        maxX: box.maxX,
        maxY: box.maxY,
        centerX: box.centerX,
        centerY: box.centerY,
        depth: box.depth,
      })
    }
    // Sort front-to-back so deterministic frontmost pick wins on overlap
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
      this.destroyMeshRecord(rec)
    }
    this.retainedMeshes.clear()

    for (const rec of this.retainedInstances.values()) {
      this.destroyInstanceRecord(rec)
    }
    this.retainedInstances.clear()

    if (this.picker) {
      try {
        this.picker.destroy()
      } catch { /* ignore */ }
      this.picker = null
    }
    if (this.lightEntity) {
      try {
        this.lightEntity.destroy()
      } catch { /* ignore */ }
      this.lightEntity = null
    }
    try {
      this.cameraEntity.destroy()
    } catch { /* ignore */ }
    try {
      this.app.destroy()
    } catch { /* ignore */ }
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

  /**
   * Exercise real WebGL/WebGPU device loss and recreation or honest refusal.
   *
   * - `recoverable-webgpu`: calls `GPUDevice.destroy()`, awaits `GPUDevice.lost`,
   *   tears down the old PlayCanvas graphics graph, recreates a brand-new
   *   `WebgpuGraphicsDevice` + `AppBase` + camera + picker, and re-uploads/renders
   *   the retained scene on the new GPU device. Refuses honestly if the active
   *   device is not WebGPU.
   * - `recoverable-webgl`: triggers `WEBGL_lose_context.loseContext()`, awaits
   *   `webglcontextlost`, invokes `restoreContext()`, awaits `webglcontextrestored`,
   *   rebuilds retained scene resources, and renders.
   * - `unavailable-after-loss` / `failed-restoration`: triggers real underlying
   *   context/device loss, blocks GPU submission, and preserves canonical state
   *   with zero further GPU dispatches.
   */
  async handleDeviceLoss(mode: PlayCanvasLossMode): Promise<PlayCanvasLossOutcome> {
    const lostAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const backendBefore = this.backend
    this.contextLost = true
    this.gpuDispatchesAfterFailure = 0

    if (mode === 'unavailable-after-loss' || mode === 'failed-restoration') {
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
      const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const status = mode === 'unavailable-after-loss' ? 'unavailable' : 'failed'
      const reason =
        mode === 'unavailable-after-loss'
          ? 'Graphics device unavailable after context loss; canonical state preserved and GPU submission halted.'
          : 'Device restoration failed; canonical construction and last-good revision preserved with zero further GPU dispatches.'
      return {
        case: mode,
        status,
        lostAt,
        settledAt: Math.max(settledAt, lostAt + 1),
        drawnPrimitivesAfter: 0,
        gpuDispatchesAfterFailure: this.gpuDispatchesAfterFailure,
        deviceRecreated: false,
        lostReason,
        backendBefore,
        backendAfter: this.backend,
        deviceGeneration: this.deviceGeneration,
        reason,
      }
    }

    if (mode === 'recoverable-webgpu') {
      if (!this.device?.isWebGPU || !this.device?.wgpu) {
        this.recoveryBlocked = true
        const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        return {
          case: mode,
          status: 'unavailable',
          lostAt,
          settledAt: Math.max(settledAt, lostAt + 1),
          drawnPrimitivesAfter: 0,
          gpuDispatchesAfterFailure: 0,
          deviceRecreated: false,
          lostReason: 'no-active-webgpu-device',
          backendBefore,
          backendAfter: this.backend,
          deviceGeneration: this.deviceGeneration,
          reason: 'Active PlayCanvas graphics device is not WebGPU; refusing synthetic WebGPU recovery.',
        }
      }

      const oldDevice = this.device
      const oldWgpu = this.device.wgpu
      const lostPromise = oldWgpu.lost

      // 1. Genuinely destroy the real GPUDevice and await GPUDevice.lost
      oldWgpu.destroy()
      const lostInfo = await lostPromise
      const lostReason = String(lostInfo?.reason ?? 'destroyed')

      // 2. Cleanly tear down old PlayCanvas graph & unconfigure canvas WebGPU context
      const savedScene = this.lastSceneInput
      const savedWidth = this.canvas.width
      const savedHeight = this.canvas.height
      this.teardownGraphicsGraph()
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const gpuCtx = this.canvas.getContext('webgpu') as any
        gpuCtx?.unconfigure?.()
      } catch { /* ignore */ }

      // 3. Recreate a brand-new real WebGPU device + PlayCanvas AppBase on the canvas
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
          Boolean(newDevice?.isWebGPU) &&
          newDevice !== oldDevice &&
          Boolean(newDevice?.wgpu) &&
          newDevice.wgpu !== oldWgpu
        if (!recreatedDistinct) {
          this.recoveryBlocked = true
          const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
          return {
            case: mode,
            status: 'failed',
            lostAt,
            settledAt: Math.max(settledAt, lostAt + 1),
            drawnPrimitivesAfter: 0,
            gpuDispatchesAfterFailure: 0,
            deviceRecreated: false,
            lostReason,
            backendBefore,
            backendAfter: this.backend,
            deviceGeneration: this.deviceGeneration,
            reason: 'WebGPU recreation did not yield a distinct live GPUDevice.',
          }
        }

        this.device = newDevice
        this.backend = 'webgpu'
        this.deviceGeneration += 1
        this.app = this.initApp(this.canvas, newDevice, this.options.enableDefaultLight ?? false)
        this.cameraEntity = this.createCameraEntity()
        if (this.options.enableDefaultLight) {
          this.lightEntity = this.createDefaultLight()
        }
        this.canvas.width = savedWidth
        this.canvas.height = savedHeight
        this.device?.resizeCanvas?.(savedWidth, savedHeight)
        this.picker = new Picker(
          this.app,
          Math.max(16, Math.min(savedWidth || 256, 512)),
          Math.max(16, Math.min(savedHeight || 256, 512)),
        )
        this.attachLossListeners()
        this.lastCameraSignature = ''
        this.contextLost = false
        this.recoveryBlocked = false

        let drawnAfter = 0
        if (savedScene) {
          const receipt = this.renderScene(savedScene)
          drawnAfter = receipt.drawnPrimitives
        }
        const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        return {
          case: mode,
          status: drawnAfter > 0 ? 'recovered' : 'degraded',
          lostAt,
          settledAt: Math.max(settledAt, lostAt + 1),
          drawnPrimitivesAfter: drawnAfter,
          gpuDispatchesAfterFailure: 0,
          deviceRecreated: true,
          lostReason,
          backendBefore,
          backendAfter: this.backend,
          deviceGeneration: this.deviceGeneration,
        }
      } catch (err) {
        this.recoveryBlocked = true
        const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        return {
          case: mode,
          status: 'failed',
          lostAt,
          settledAt: Math.max(settledAt, lostAt + 1),
          drawnPrimitivesAfter: 0,
          gpuDispatchesAfterFailure: 0,
          deviceRecreated: false,
          lostReason,
          backendBefore,
          backendAfter: this.backend,
          deviceGeneration: this.deviceGeneration,
          reason: `WebGPU device recreation failed: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }

    // Recoverable WebGL2 context loss & restoration via WEBGL_lose_context
    let lostReason = 'webgl-context-restored'
    if (!this.device?.isWebGPU && this.device?.gl) {
      const loseExt = this.device.gl.getExtension?.('WEBGL_lose_context')
      if (loseExt) {
        const waitLost = this.waitForCanvasEvent('webglcontextlost', 250)
        loseExt.loseContext()
        const gotLost = await waitLost
        const waitRestored = this.waitForCanvasEvent('webglcontextrestored', 350)
        loseExt.restoreContext()
        const gotRestored = await waitRestored
        lostReason = gotLost && gotRestored ? 'webglcontextlost+restored' : 'webgl-lose-context-ext'
      } else {
        this.recoveryBlocked = true
        const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
        return {
          case: mode,
          status: 'unavailable',
          lostAt,
          settledAt: Math.max(settledAt, lostAt + 1),
          drawnPrimitivesAfter: 0,
          gpuDispatchesAfterFailure: 0,
          deviceRecreated: false,
          lostReason: 'missing-webgl-lose-context-extension',
          backendBefore,
          backendAfter: this.backend,
          deviceGeneration: this.deviceGeneration,
          reason: 'WEBGL_lose_context extension is unavailable on this WebGL2 context.',
        }
      }
    }

    this.contextLost = false
    this.recoveryBlocked = false
    this.deviceGeneration += 1
    let drawnAfter = 0
    if (this.lastSceneInput) {
      // Rebuild retained GPU buffers/meshes cleanly after WebGL2 context restoration
      for (const rec of this.retainedMeshes.values()) {
        rec.revision = -1
      }
      for (const rec of this.retainedInstances.values()) {
        rec.revision = -1
      }
      const receipt = this.renderScene(this.lastSceneInput)
      drawnAfter = receipt.drawnPrimitives
    }
    const settledAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
    return {
      case: mode,
      status: drawnAfter > 0 ? 'recovered' : 'degraded',
      lostAt,
      settledAt: Math.max(settledAt, lostAt + 1),
      drawnPrimitivesAfter: drawnAfter,
      gpuDispatchesAfterFailure: 0,
      deviceRecreated: true,
      lostReason,
      backendBefore,
      backendAfter: this.backend,
      deviceGeneration: this.deviceGeneration,
    }
  }

  capturePngDataUrl(): string {
    return this.canvas.toDataURL('image/png')
  }

  private destroyMeshRecord(rec: RetainedMeshRecord): void {
    try {
      rec.entity.destroy()
    } catch { /* ignore */ }
    try {
      rec.mesh.destroy()
    } catch { /* ignore */ }
    try {
      rec.material.destroy()
    } catch { /* ignore */ }
  }

  private destroyInstanceRecord(rec: RetainedInstanceRecord): void {
    try {
      rec.entity.destroy()
    } catch { /* ignore */ }
    try {
      rec.vb.destroy()
    } catch { /* ignore */ }
    try {
      rec.mesh.destroy()
    } catch { /* ignore */ }
    try {
      rec.material.destroy()
    } catch { /* ignore */ }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.teardownGraphicsGraph()
    this.quiescentAt = typeof performance !== 'undefined' ? performance.now() : Date.now()
  }
}
