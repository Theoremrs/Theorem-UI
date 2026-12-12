// SOURCING: SSX 1.0 §3, §7, §8 (SSX10-R03..05, R07, R21, R24..26; SSX10-A01..02, A06..07)
// and Modern Web Guidance (`large-scene-rendering`, `efficient-background-processing`).
// Real WebGL2 / Three.js shared spatial scene renderer with:
// - GLSL derivative-based adaptive 1-2-5 world ground grid shader (`fwidth` AA, major/minor
//   intervals, X/Y axes, grazing & distance fades, real depth occlusion behind 3D solids)
// - Frameless 3D parametric CAD solid meshes + feature creases + selection highlights
// - Tracked GPU resource registry (geometries, materials, textures, listeners, async jobs)
//   guaranteeing zero leaked instance resources and stale-job cancellation on disposal
// - Real WebGL context-loss injection (`WEBGL_lose_context`) & recovery lifecycle.

import * as THREE from 'three'
import type { CadCanonicalObject, CadGeneratedMesh } from './cad-domain'
import { buildCadSolidMesh, pickCadMeshSubentity } from './cad-domain'
import type {
  AdaptiveGridStepResult,
  SpatialCameraState,
  Vec2,
  Vec3,
  ViewportContract,
} from './spatial-core'
import {
  computeCameraBasis,
  projectScenePoint,
  screenCssToRay,
  selectAdaptiveGridStep,
  unprojectCssWithDepth,
} from './spatial-core'

export type RendererBackendKind =
  | 'webgpu'
  | 'webgl2'
  | 'cpu-2d'
  | 'dom-object-list'
  | 'static-preview'

export type GpuLossInjectionMechanism =
  | 'webgl-lose-context'
  | 'webgpu-device-destroy'

export type RendererPaletteTheme = {
  dark: boolean
  backgroundHex: string
  gridMinorHex: string
  gridMajorHex: string
  axisXHex: string
  axisYHex: string
  axisZHex: string
  cadPrimaryHex: string
  cadSecondaryHex: string
  cadOutputHex: string
  creaseHex: string
  selectionHex: string
}

export const LIGHT_SPATIAL_THEME: RendererPaletteTheme = {
  dark: false,
  backgroundHex: '#eef1f4',
  gridMinorHex: '#cfd6de',
  gridMajorHex: '#aeb8c4',
  axisXHex: '#c94a4a',
  axisYHex: '#2f8f5b',
  axisZHex: '#3379b3',
  cadPrimaryHex: '#d8dee6',
  cadSecondaryHex: '#cce4cb',
  cadOutputHex: '#d5e3f2',
  creaseHex: '#6c7682',
  selectionHex: '#3379b3',
}

export const DARK_SPATIAL_THEME: RendererPaletteTheme = {
  dark: true,
  backgroundHex: '#1b1c1e',
  gridMinorHex: '#2c2e32',
  gridMajorHex: '#3f434a',
  axisXHex: '#d95c5c',
  axisYHex: '#56a869',
  axisZHex: '#4f93d2',
  cadPrimaryHex: '#c9cfd8',
  cadSecondaryHex: '#cde3c5',
  cadOutputHex: '#b9d4ee',
  creaseHex: '#454a52',
  selectionHex: '#7ebdf7',
}

// Adapted from CADrs `crates/cadrs_app/src/ground_grid.wesl` (`ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`,
// MIT License, Copyright (c) 2026 Rouan van der Ende): anti-aliased `cover`, `over` premultiplied
// compositing, `crowd` anti-hatching fade as projected line pitch shrinks toward a pixel, eye-depth
// `dist_fade`, and grazing `facing` fade.
const WORLD_GRID_VERTEX_GLSL = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vViewPos;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vec4 mvPosition = viewMatrix * worldPosition;
  vWorldPos = worldPosition.xyz;
  vViewPos = mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
}
`

const WORLD_GRID_FRAGMENT_GLSL = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vViewPos;

uniform float uMinorStep;
uniform float uMajorStep;
uniform float uGrazingFade;
uniform float uFadeRadius;
uniform vec3 uCameraPivot;
uniform vec3 uMinorColor;
uniform vec3 uMajorColor;
uniform vec3 uAxisXColor;
uniform vec3 uAxisYColor;

float cover(float dist, float halfWidth) {
  return clamp(halfWidth + 0.5 - dist, 0.0, 1.0);
}

vec2 crowdFade(vec2 pxPerCell) {
  return smoothstep(vec2(3.0), vec2(8.0), pxPerCell);
}

vec4 over(vec4 top, vec4 bot) {
  return top + bot * (1.0 - top.a);
}

void main() {
  vec2 xy = vWorldPos.xy;
  vec2 fw = max(fwidth(xy), vec2(1e-6));

  float distFromPivot = length(xy - uCameraPivot.xy);
  float radialFade = 1.0 - smoothstep(uFadeRadius * 0.35, uFadeRadius, distFromPivot);
  float eyeDepth = length(vViewPos);
  float distFade = 1.0 - smoothstep(uFadeRadius * 0.45, uFadeRadius * 1.15, eyeDepth);

  vec3 viewDir = normalize(-vViewPos);
  float facing = smoothstep(0.03, 0.18, abs(viewDir.z));
  float fade = radialFade * max(distFade, 0.2) * min(uGrazingFade, max(facing, 0.15));
  if (fade <= 0.002) discard;

  float minorStep = max(uMinorStep, 1e-6);
  float majorStep = max(uMajorStep, minorStep * 2.0);

  vec2 dMinor = abs(xy - round(xy / minorStep) * minorStep) / fw;
  vec2 cMinor = crowdFade(vec2(minorStep) / fw);
  float aMinor = max(cover(dMinor.x, 0.45) * cMinor.x, cover(dMinor.y, 0.45) * cMinor.y) * 0.44;

  vec2 dMajor = abs(xy - round(xy / majorStep) * majorStep) / fw;
  vec2 cMajor = crowdFade(vec2(majorStep) / fw);
  float aMajor = max(cover(dMajor.x, 0.65) * cMajor.x, cover(dMajor.y, 0.65) * cMajor.y) * 0.80;

  vec2 dAxis = abs(xy) / fw;
  float aAxisX = cover(dAxis.y, 0.90) * 0.92;
  float aAxisY = cover(dAxis.x, 0.90) * 0.92;

  vec4 acc = vec4(uMinorColor * aMinor, aMinor);
  acc = over(vec4(uMajorColor * aMajor, aMajor), acc);
  acc = over(vec4(uAxisXColor * aAxisX, aAxisX), acc);
  acc = over(vec4(uAxisYColor * aAxisY, aAxisY), acc);

  acc *= fade;
  if (acc.a <= 0.004) discard;
  gl_FragColor = vec4(acc.rgb / max(acc.a, 1e-5), acc.a);
}
`

export type PlacedCadRenderSubject = {
  placementId: string
  object: CadCanonicalObject
  scenePosition: Vec3
  presentationRotationDeg?: number
  selected?: boolean
  tintRole?: 'primary' | 'secondary' | 'output'
}

/**
 * A 2D canvas placement projected onto a declared plane of the shared scene (SSX10-R27).
 * The owner is the Spaces placement; the slab is a disposable presentation of its rect.
 */
export type PlacementSlabSubject = {
  placementId: string
  /** Owner revision the slab was built from, used to fence picks (SSX10-R10). */
  ownerRevision: string
  centerScene: Vec3
  sizeScene: Vec3
  selected?: boolean
  tintRole?: 'primary' | 'secondary'
}

export type PlacementSlabPick = {
  placementId: string | null
  ownerRevision: string | null
  pickFrameId: string
  hitScenePoint: Vec3 | null
}

export type PickObservationResult = {
  pickedObjectId: string | null
  pickedSubentitySelector: string | null
  pickFrameId: string
  pickedRevision: string | null
  hitScenePoint: Vec3 | null
}

/** Global live allocation counter across all renderer instances for leak verification (SSX10-A06). */
let globalLiveRendererResources = 0

export function getGlobalLiveRendererResourceCount(): number {
  return globalLiveRendererResources
}

/** Slab entry distance along a ray (slab method), or null when the ray misses. */
function rayAabbDistance(
  origin: Vec3,
  dir: Vec3,
  slab: PlacementSlabSubject,
): number | null {
  let tMin = 0
  let tMax = Number.POSITIVE_INFINITY
  for (let axis = 0; axis < 3; axis++) {
    const half = slab.sizeScene[axis]! / 2
    const lo = slab.centerScene[axis]! - half
    const hi = slab.centerScene[axis]! + half
    const o = origin[axis]!
    const d = dir[axis]!
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return null
      continue
    }
    let t1 = (lo - o) / d
    let t2 = (hi - o) / d
    if (t1 > t2) [t1, t2] = [t2, t1]
    tMin = Math.max(tMin, t1)
    tMax = Math.min(tMax, t2)
    if (tMin > tMax) return null
  }
  return tMin
}

export class SpatialWebGlSceneRenderer {
  readonly mountId: string
  private canvas: HTMLCanvasElement
  private renderer: THREE.WebGLRenderer | null = null
  private webgpuRenderer: {
    setPixelRatio: (v: number) => void
    setSize: (w: number, h: number, updateStyle?: boolean) => void
    render: (scene: THREE.Scene, camera: THREE.Camera) => void
    dispose: () => void
    backend?: { device?: { destroy?: () => void; lost?: Promise<unknown> } }
  } | null = null
  private webgpuDevice: { destroy?: () => void; lost?: Promise<unknown> } | null =
    null
  private webgpuGridGroup: THREE.Group | null = null
  private webgpuGridBuiltKey = ''
  private scene: THREE.Scene
  private perspCamera: THREE.PerspectiveCamera
  private orthoCamera: THREE.OrthographicCamera
  private gridMesh: THREE.Mesh | null = null
  private gridMaterial: THREE.ShaderMaterial | null = null
  private zAxisLine: THREE.Line | null = null

  private trackedGeometries = new Set<THREE.BufferGeometry>()
  private trackedMaterials = new Set<THREE.Material>()
  private trackedTextures = new Set<THREE.Texture>()
  private unsettledJobs = new Map<string, () => void>()
  private subjectGroups = new Map<
    string,
    {
      revision: string
      selected: boolean
      group: THREE.Group
      cadMesh: CadGeneratedMesh
      object: CadCanonicalObject
      scenePosition: Vec3
    }
  >()

  private slabGroups = new Map<
    string,
    {
      key: string
      group: THREE.Group
      subject: PlacementSlabSubject
    }
  >()

  private backend: RendererBackendKind = 'webgl2'
  private disposed = false
  private suspended = false
  private frameSeq = 0
  private lastFrameId = ''
  private lastGridStep?: number
  private lastTheme: RendererPaletteTheme = DARK_SPATIAL_THEME
  private onContextLostCallback?: () => void
  private onContextRestoredCallback?: () => void
  private onBackendChangedCallback?: (backend: RendererBackendKind) => void
  private onWebGpuFailedCallback?: (reason: string) => void
  private handleContextLostBound: (e: Event) => void
  private handleContextRestoredBound: () => void

  /**
   * A canvas takes one context type for its life, so a renderer is bound to one canvas
   * and one backend. Switching backend, or recovering from a lost WebGPU device, means a
   * fresh canvas and a new renderer.
   *
   * With `preferredBackend: 'webgpu'` the canvas is left alone until WebGPU is ready;
   * if it cannot start, `onWebGpuFailed` fires and the caller mounts a fresh canvas for
   * WebGL2 (the failed attempt may already hold this canvas's context).
   */
  constructor(options: {
    mountId: string
    canvas: HTMLCanvasElement
    forceFallback?: RendererBackendKind
    preferredBackend?: 'webgl2' | 'webgpu'
    onContextLost?: () => void
    onContextRestored?: () => void
    onBackendChanged?: (backend: RendererBackendKind) => void
    onWebGpuFailed?: (reason: string) => void
  }) {
    this.mountId = options.mountId
    this.canvas = options.canvas
    this.onContextLostCallback = options.onContextLost
    this.onContextRestoredCallback = options.onContextRestored
    this.onBackendChangedCallback = options.onBackendChanged
    this.onWebGpuFailedCallback = options.onWebGpuFailed

    this.scene = new THREE.Scene()
    this.perspCamera = new THREE.PerspectiveCamera(45, 1, 1, 10000)
    this.orthoCamera = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 10000)

    this.handleContextLostBound = (event: Event) => {
      event.preventDefault()
      if (this.disposed) return
      this.backend = 'dom-object-list'
      this.cancelPendingJobs()
      this.onContextLostCallback?.()
    }

    this.handleContextRestoredBound = () => {
      if (this.disposed) return
      this.backend = 'webgl2'
      this.rebuildBaseScene()
      this.onContextRestoredCallback?.()
    }

    this.canvas.addEventListener('webglcontextlost', this.handleContextLostBound)
    this.canvas.addEventListener(
      'webglcontextrestored',
      this.handleContextRestoredBound,
    )

    if (options.forceFallback) {
      this.backend = options.forceFallback
    } else if (options.preferredBackend === 'webgpu') {
      // Nothing draws until WebGPU is ready or has failed.
      this.backend = 'static-preview'
      void this.initWebGpu().then((result) => {
        if (result.ok || this.disposed) return
        this.webGpuFailed(result.reason)
      })
    } else {
      this.initWebGl2()
    }
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geom: T): T {
    if (!this.trackedGeometries.has(geom)) {
      this.trackedGeometries.add(geom)
      globalLiveRendererResources += 1
    }
    return geom
  }

  private untrackAndDisposeGeometry(geom: THREE.BufferGeometry) {
    if (this.trackedGeometries.delete(geom)) {
      globalLiveRendererResources = Math.max(0, globalLiveRendererResources - 1)
    }
    geom.dispose()
  }

  private trackMaterial<T extends THREE.Material>(mat: T): T {
    if (!this.trackedMaterials.has(mat)) {
      this.trackedMaterials.add(mat)
      globalLiveRendererResources += 1
    }
    return mat
  }

  private untrackAndDisposeMaterial(mat: THREE.Material) {
    if (this.trackedMaterials.delete(mat)) {
      globalLiveRendererResources = Math.max(0, globalLiveRendererResources - 1)
    }
    mat.dispose()
  }

  private isGpuActive(): boolean {
    return this.backend === 'webgl2' || this.backend === 'webgpu'
  }

  static async isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined') return false
    const gpu = (
      navigator as unknown as {
        gpu?: { requestAdapter?: () => Promise<unknown | null> }
      }
    ).gpu
    if (!gpu?.requestAdapter) return false
    try {
      const adapter = await gpu.requestAdapter()
      return Boolean(adapter)
    } catch {
      return false
    }
  }

  private webGpuFailed(reason: string) {
    if (this.disposed) return
    this.backend = 'dom-object-list'
    this.cancelPendingJobs()
    this.onBackendChangedCallback?.(this.backend)
    this.onWebGpuFailedCallback?.(reason)
  }

  /** Starts WebGPU on this renderer's canvas, which must not hold a WebGL context. */
  private async initWebGpu(): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (this.disposed) return { ok: false, reason: 'renderer disposed' }
    if (this.renderer) {
      return { ok: false, reason: 'this canvas already holds a WebGL2 context' }
    }
    const hasGpu = await SpatialWebGlSceneRenderer.isWebGpuAvailable()
    if (this.disposed) return { ok: false, reason: 'renderer disposed' }
    if (!hasGpu) return { ok: false, reason: 'no WebGPU adapter' }

    try {
      const mod = await import('three/webgpu')
      if (this.disposed) return { ok: false, reason: 'renderer disposed' }
      const wgpu = new mod.WebGPURenderer({
        canvas: this.canvas,
        antialias: true,
        forceWebGL: false,
      })
      await wgpu.init()
      if (this.disposed) {
        wgpu.dispose()
        return { ok: false, reason: 'renderer disposed' }
      }
      wgpu.outputColorSpace = THREE.SRGBColorSpace
      wgpu.autoClear = true
      this.webgpuRenderer = wgpu as unknown as typeof this.webgpuRenderer
      this.webgpuDevice =
        (
          wgpu as unknown as {
            backend?: { device?: { destroy?: () => void; lost?: Promise<unknown> } }
          }
        ).backend?.device ?? null
      if (this.webgpuDevice?.lost) {
        // A lost device takes the same path as a lost WebGL context: the readable list
        // shows, and restoring mounts a fresh canvas.
        void this.webgpuDevice.lost.then(() => {
          if (this.disposed || this.backend !== 'webgpu') return
          this.backend = 'dom-object-list'
          this.cancelPendingJobs()
          this.onContextLostCallback?.()
          this.onBackendChangedCallback?.(this.backend)
        })
      }
      globalLiveRendererResources += 1
      this.backend = 'webgpu'
      this.rebuildBaseScene()
      this.onBackendChangedCallback?.('webgpu')
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private rebuildWebGpuGridLines(
    gridStep: AdaptiveGridStepResult,
    pivot: Vec3,
    theme: RendererPaletteTheme,
  ) {
    const snapX =
      Math.round(pivot[0] / gridStep.majorStepScene) * gridStep.majorStepScene
    const snapY =
      Math.round(pivot[1] / gridStep.majorStepScene) * gridStep.majorStepScene
    const key = [
      gridStep.minorStepScene,
      gridStep.majorStepScene,
      snapX,
      snapY,
      theme.gridMinorHex,
      theme.gridMajorHex,
      theme.axisXHex,
      theme.axisYHex,
    ].join('|')
    if (this.webgpuGridGroup && this.webgpuGridBuiltKey === key) return

    if (this.webgpuGridGroup) {
      this.disposeSubjectGroup(this.webgpuGridGroup)
      this.webgpuGridGroup = null
    }

    const group = new THREE.Group()
    const extent = gridStep.majorStepScene * 12
    const minorPts: number[] = []
    const majorPts: number[] = []
    const minor = gridStep.minorStepScene
    const major = gridStep.majorStepScene
    const count = Math.min(120, Math.round(extent / Math.max(1e-6, minor)))

    for (let i = -count; i <= count; i++) {
      const x = snapX + i * minor
      const y = snapY + i * minor
      const isMajorX = Math.abs(Math.round(x / major) * major - x) <= minor * 1e-3
      const isMajorY = Math.abs(Math.round(y / major) * major - y) <= minor * 1e-3
      if (Math.abs(x) > minor * 1e-3) {
        ;(isMajorX ? majorPts : minorPts).push(
          x,
          snapY - extent,
          0,
          x,
          snapY + extent,
          0,
        )
      }
      if (Math.abs(y) > minor * 1e-3) {
        ;(isMajorY ? majorPts : minorPts).push(
          snapX - extent,
          y,
          0,
          snapX + extent,
          y,
          0,
        )
      }
    }

    if (minorPts.length > 0) {
      const g = this.trackGeometry(new THREE.BufferGeometry())
      g.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3))
      const m = this.trackMaterial(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(theme.gridMinorHex),
          transparent: true,
          opacity: 0.42 * gridStep.grazingFade,
        }),
      )
      group.add(new THREE.LineSegments(g, m))
    }
    if (majorPts.length > 0) {
      const g = this.trackGeometry(new THREE.BufferGeometry())
      g.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3))
      const m = this.trackMaterial(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(theme.gridMajorHex),
          transparent: true,
          opacity: 0.78 * gridStep.grazingFade,
        }),
      )
      group.add(new THREE.LineSegments(g, m))
    }
    const axG = this.trackGeometry(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(snapX - extent, 0, 0.01),
        new THREE.Vector3(snapX + extent, 0, 0.01),
      ]),
    )
    const axM = this.trackMaterial(
      new THREE.LineBasicMaterial({ color: new THREE.Color(theme.axisXHex) }),
    )
    group.add(new THREE.LineSegments(axG, axM))

    const ayG = this.trackGeometry(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, snapY - extent, 0.01),
        new THREE.Vector3(0, snapY + extent, 0.01),
      ]),
    )
    const ayM = this.trackMaterial(
      new THREE.LineBasicMaterial({ color: new THREE.Color(theme.axisYHex) }),
    )
    group.add(new THREE.LineSegments(ayG, ayM))

    this.webgpuGridGroup = group
    this.webgpuGridBuiltKey = key
    this.scene.add(group)
  }

  private initWebGl2() {
    try {
      const gl = this.canvas.getContext('webgl2', {
        antialias: true,
        alpha: false,
        depth: true,
        preserveDrawingBuffer: true,
      })
      if (!gl) {
        this.backend = 'dom-object-list'
        return
      }
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        context: gl,
        antialias: true,
        preserveDrawingBuffer: true,
      })
      this.renderer.outputColorSpace = THREE.SRGBColorSpace
      this.renderer.autoClear = true
      globalLiveRendererResources += 1
      this.backend = 'webgl2'
      this.rebuildBaseScene()
    } catch {
      this.backend = 'dom-object-list'
      this.renderer = null
    }
  }

  private rebuildBaseScene() {
    // Clear existing scene geometries/materials cleanly before rebuilding after context restore.
    this.releaseSceneObjectsOnly()
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(this.lastTheme.backgroundHex)

    const hemi = new THREE.HemisphereLight(0xffffff, 0x444c56, 1.05)
    hemi.position.set(0, 0, 100)
    this.scene.add(hemi)

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15)
    keyLight.position.set(45, -55, 80)
    this.scene.add(keyLight)

    const fillLight = new THREE.DirectionalLight(0xdbe8f8, 0.48)
    fillLight.position.set(-50, 40, 35)
    this.scene.add(fillLight)

    if (this.backend === 'webgl2') {
      // Large world XY reference plane with CADrs-adapted derivative shader grid
      const planeGeom = this.trackGeometry(new THREE.PlaneGeometry(8000, 8000, 1, 1))
      this.gridMaterial = this.trackMaterial(
        new THREE.ShaderMaterial({
          vertexShader: WORLD_GRID_VERTEX_GLSL,
          fragmentShader: WORLD_GRID_FRAGMENT_GLSL,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          side: THREE.DoubleSide,
          uniforms: {
            uMinorStep: { value: 2 },
            uMajorStep: { value: 10 },
            uGrazingFade: { value: 1 },
            uFadeRadius: { value: 300 },
            uCameraPivot: { value: new THREE.Vector3(0, 0, 0) },
            uMinorColor: { value: new THREE.Color(this.lastTheme.gridMinorHex) },
            uMajorColor: { value: new THREE.Color(this.lastTheme.gridMajorHex) },
            uAxisXColor: { value: new THREE.Color(this.lastTheme.axisXHex) },
            uAxisYColor: { value: new THREE.Color(this.lastTheme.axisYHex) },
          },
        }),
      )
      this.gridMesh = new THREE.Mesh(planeGeom, this.gridMaterial)
      this.gridMesh.renderOrder = -1
      this.scene.add(this.gridMesh)
    }

    // Quiet vertical +Z origin axis line
    const zGeom = this.trackGeometry(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 0, 24),
      ]),
    )
    const zMat = this.trackMaterial(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(this.lastTheme.axisZHex),
        transparent: true,
        opacity: 0.65,
      }),
    )
    this.zAxisLine = new THREE.Line(zGeom, zMat)
    this.scene.add(this.zAxisLine)
  }

  getBackend(): RendererBackendKind {
    return this.backend
  }

  getLiveResourceCount(): number {
    return (
      this.trackedGeometries.size +
      this.trackedMaterials.size +
      this.trackedTextures.size +
      (this.renderer ? 1 : 0) +
      (this.webgpuRenderer ? 1 : 0)
    )
  }

  getUnsettledJobIds(): string[] {
    return [...this.unsettledJobs.keys()]
  }

  /**
   * Registers an async preparation/pick job bound to this mount instance so cancellation
   * or disposal cleanly discards late completions (SSX10-R26, SSX10-A06).
   */
  scheduleCancellableJob<T>(
    jobId: string,
    executor: (isCancelled: () => boolean) => Promise<T>,
  ): Promise<T | null> {
    if (this.disposed || !this.isGpuActive()) return Promise.resolve(null)
    let cancelled = false
    this.unsettledJobs.set(jobId, () => {
      cancelled = true
    })
    return executor(() => cancelled || this.disposed)
      .then((res) => {
        this.unsettledJobs.delete(jobId)
        if (cancelled || this.disposed) return null
        return res
      })
      .catch(() => {
        this.unsettledJobs.delete(jobId)
        return null
      })
  }

  cancelPendingJobs() {
    for (const cancel of this.unsettledJobs.values()) {
      cancel()
    }
    this.unsettledJobs.clear()
  }

  setSuspended(suspended: boolean) {
    this.suspended = suspended
  }

  /**
   * Induces real GPU loss (`webgpu-device-destroy` on WebGPU or `webgl-lose-context`
   * on WebGL2) for runtime resilience testing (`SSX10-A06`).
   */
  injectRealGpuLoss(): GpuLossInjectionMechanism | null {
    if (this.backend === 'webgpu' && this.webgpuDevice?.destroy) {
      this.webgpuDevice.destroy()
      this.backend = 'dom-object-list'
      this.cancelPendingJobs()
      this.onContextLostCallback?.()
      this.onBackendChangedCallback?.(this.backend)
      return 'webgpu-device-destroy'
    }
    if (this.injectRealWebGlContextLoss()) {
      return 'webgl-lose-context'
    }
    return null
  }

  /**
   * Induces real WebGL context loss via `WEBGL_lose_context` for runtime resilience
   * testing (SSX10-A06); returns false if unsupported on the host context.
   */
  injectRealWebGlContextLoss(): boolean {
    if (this.backend === 'webgpu' && this.webgpuDevice?.destroy) {
      this.webgpuDevice.destroy()
      this.backend = 'dom-object-list'
      this.cancelPendingJobs()
      this.onContextLostCallback?.()
      this.onBackendChangedCallback?.(this.backend)
      return true
    }
    if (!this.renderer) return false
    try {
      this.renderer.forceContextLoss()
    } catch {
      return false
    }
    // Ensure synchronous state transition even before microtask event dispatch completes.
    if (this.backend === 'webgl2') {
      this.backend = 'dom-object-list'
      this.cancelPendingJobs()
      this.onContextLostCallback?.()
    }
    return true
  }

  /**
   * Asks a lost WebGL2 context back in place. The `webglcontextrestored` event rebuilds
   * the scene, once. Returns false when this renderer cannot recover in place (WebGPU,
   * or no WebGL2 context): the caller mounts a fresh canvas instead.
   */
  restoreWebGlContextLoss(): boolean {
    if (this.disposed || !this.renderer) return false
    if (!this.renderer.getContext().isContextLost()) return this.backend === 'webgl2'
    try {
      this.renderer.forceContextRestore()
      return true
    } catch {
      return false
    }
  }

  syncSubjects(
    subjects: readonly PlacedCadRenderSubject[],
    theme: RendererPaletteTheme,
  ) {
    this.lastTheme = theme
    if (
      this.disposed ||
      !this.isGpuActive() ||
      (!this.renderer && !this.webgpuRenderer)
    )
      return

    this.scene.background = new THREE.Color(theme.backgroundHex)
    if (this.gridMaterial) {
      const u = this.gridMaterial.uniforms
      ;(u.uMinorColor?.value as THREE.Color | undefined)?.set(theme.gridMinorHex)
      ;(u.uMajorColor?.value as THREE.Color | undefined)?.set(theme.gridMajorHex)
      ;(u.uAxisXColor?.value as THREE.Color | undefined)?.set(theme.axisXHex)
      ;(u.uAxisYColor?.value as THREE.Color | undefined)?.set(theme.axisYHex)
    }

    const activeIds = new Set(subjects.map((s) => s.placementId))
    for (const [pid, entry] of this.subjectGroups) {
      if (!activeIds.has(pid)) {
        this.disposeSubjectGroup(entry.group)
        this.subjectGroups.delete(pid)
      }
    }

    for (const item of subjects) {
      const existing = this.subjectGroups.get(item.placementId)
      const selected = Boolean(item.selected)
      if (
        existing &&
        existing.revision === item.object.revision &&
        existing.selected === selected
      ) {
        existing.group.position.set(
          item.scenePosition[0],
          item.scenePosition[1],
          item.scenePosition[2],
        )
        existing.group.rotation.set(
          0,
          0,
          ((item.presentationRotationDeg ?? 0) * Math.PI) / 180,
        )
        existing.scenePosition = item.scenePosition
        continue
      }

      if (existing) {
        this.disposeSubjectGroup(existing.group)
        this.subjectGroups.delete(item.placementId)
      }

      const cadMesh = buildCadSolidMesh(item.object)
      const geom = this.trackGeometry(new THREE.BufferGeometry())
      geom.setAttribute(
        'position',
        new THREE.BufferAttribute(cadMesh.positions, 3),
      )
      geom.setAttribute('normal', new THREE.BufferAttribute(cadMesh.normals, 3))
      geom.setIndex(new THREE.BufferAttribute(cadMesh.indices, 1))

      const fillHex =
        item.tintRole === 'secondary'
          ? theme.cadSecondaryHex
          : item.tintRole === 'output'
            ? theme.cadOutputHex
            : theme.cadPrimaryHex
      const bodyMat = this.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(fillHex),
          roughness: 0.56,
          metalness: 0.12,
          side: THREE.DoubleSide,
          emissive: selected
            ? new THREE.Color(theme.selectionHex)
            : new THREE.Color(0x000000),
          emissiveIntensity: selected ? 0.18 : 0,
        }),
      )

      const group = new THREE.Group()
      const solidMesh = new THREE.Mesh(geom, bodyMat)
      group.add(solidMesh)

      const creaseGeom = this.trackGeometry(new THREE.BufferGeometry())
      creaseGeom.setAttribute(
        'position',
        new THREE.BufferAttribute(cadMesh.creaseSegmentPositions, 3),
      )
      const creaseMat = this.trackMaterial(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(
            selected ? theme.selectionHex : theme.creaseHex,
          ),
          transparent: true,
          opacity: selected ? 0.95 : 0.65,
        }),
      )
      const creaseLines = new THREE.LineSegments(creaseGeom, creaseMat)
      group.add(creaseLines)

      group.position.set(
        item.scenePosition[0],
        item.scenePosition[1],
        item.scenePosition[2],
      )
      group.rotation.set(
        0,
        0,
        ((item.presentationRotationDeg ?? 0) * Math.PI) / 180,
      )
      this.scene.add(group)

      this.subjectGroups.set(item.placementId, {
        revision: item.object.revision,
        selected,
        group,
        cadMesh,
        object: item.object,
        scenePosition: item.scenePosition,
      })
    }
  }

  /**
   * Builds thin slabs for placements projected from a 2D canvas owner. Geometry is keyed
   * by rect, selection and theme so unchanged placements keep their GPU resources.
   */
  syncPlacementSlabs(
    slabs: readonly PlacementSlabSubject[],
    theme: RendererPaletteTheme,
  ) {
    this.lastTheme = theme
    if (
      this.disposed ||
      !this.isGpuActive() ||
      (!this.renderer && !this.webgpuRenderer)
    )
      return
    this.scene.background = new THREE.Color(theme.backgroundHex)

    const active = new Set(slabs.map((s) => s.placementId))
    for (const [pid, entry] of this.slabGroups) {
      if (!active.has(pid)) {
        this.disposeSubjectGroup(entry.group)
        this.slabGroups.delete(pid)
      }
    }

    for (const slab of slabs) {
      const key = [
        ...slab.centerScene,
        ...slab.sizeScene,
        slab.selected ? 1 : 0,
        slab.tintRole ?? 'primary',
        theme.cadPrimaryHex,
        theme.selectionHex,
      ].join('|')
      const existing = this.slabGroups.get(slab.placementId)
      if (existing && existing.key === key) {
        existing.subject = slab
        continue
      }
      if (existing) {
        this.disposeSubjectGroup(existing.group)
        this.slabGroups.delete(slab.placementId)
      }

      const [w, h, d] = slab.sizeScene
      const geom = this.trackGeometry(new THREE.BoxGeometry(w, h, d))
      const fill =
        slab.tintRole === 'secondary' ? theme.cadSecondaryHex : theme.cadPrimaryHex
      const bodyMat = this.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(fill),
          roughness: 0.7,
          metalness: 0.05,
          emissive: slab.selected
            ? new THREE.Color(theme.selectionHex)
            : new THREE.Color(0x000000),
          emissiveIntensity: slab.selected ? 0.2 : 0,
        }),
      )
      const edgeGeom = this.trackGeometry(new THREE.EdgesGeometry(geom))
      const edgeMat = this.trackMaterial(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(
            slab.selected ? theme.selectionHex : theme.creaseHex,
          ),
          transparent: true,
          opacity: slab.selected ? 0.95 : 0.6,
        }),
      )
      const group = new THREE.Group()
      group.add(new THREE.Mesh(geom, bodyMat))
      group.add(new THREE.LineSegments(edgeGeom, edgeMat))
      group.position.set(
        slab.centerScene[0],
        slab.centerScene[1],
        slab.centerScene[2],
      )
      this.scene.add(group)
      this.slabGroups.set(slab.placementId, { key, group, subject: slab })
    }
  }

  /** Ray/AABB pick over placement slabs, fenced to the last presented frame (SSX10-R10). */
  pickPlacementSlabAtScreenCss(
    screenCss: Vec2,
    cameraState: SpatialCameraState,
    viewport: ViewportContract,
  ): PlacementSlabPick {
    if (this.disposed || !this.lastFrameId) {
      return {
        placementId: null,
        ownerRevision: null,
        pickFrameId: '',
        hitScenePoint: null,
      }
    }
    const ray = screenCssToRay(screenCss, cameraState, viewport)
    let best: { slab: PlacementSlabSubject; t: number } | null = null
    for (const { subject } of this.slabGroups.values()) {
      const t = rayAabbDistance(ray.origin, ray.direction, subject)
      if (t !== null && (!best || t < best.t)) best = { slab: subject, t }
    }
    return {
      placementId: best?.slab.placementId ?? null,
      ownerRevision: best?.slab.ownerRevision ?? null,
      pickFrameId: this.lastFrameId,
      hitScenePoint: best
        ? [
            ray.origin[0] + ray.direction[0] * best.t,
            ray.origin[1] + ray.direction[1] * best.t,
            ray.origin[2] + ray.direction[2] * best.t,
          ]
        : null,
    }
  }

  private disposeSubjectGroup(group: THREE.Group) {
    this.scene.remove(group)
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        if (obj.geometry) this.untrackAndDisposeGeometry(obj.geometry)
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) this.untrackAndDisposeMaterial(m)
        } else if (obj.material) {
          this.untrackAndDisposeMaterial(obj.material)
        }
      }
    })
  }

  renderFrame(params: {
    cameraState: SpatialCameraState
    viewport: ViewportContract
    showWorldGrid: boolean
    declaredSceneUnit?: string
  }): {
    frameId: string
    gridStep: AdaptiveGridStepResult
    activeCamera: THREE.Camera
  } {
    const { cameraState, viewport, showWorldGrid } = params
    const [, , cssW, cssH] = viewport.viewportCss
    const gridStep = selectAdaptiveGridStep({
      camera: cameraState,
      viewportCssHeight: cssH,
      previousMinorStep: this.lastGridStep,
      declaredSceneUnit: params.declaredSceneUnit ?? 'wu',
    })
    this.lastGridStep = gridStep.minorStepScene

    this.frameSeq += 1
    this.lastFrameId = `frame:${this.mountId}:g${cameraState.generation}:f${this.frameSeq}`

    const basis = computeCameraBasis(cameraState)
    const upVec =
      cameraState.basis === 'right-handed-z-up'
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(0, 1, 0)
    const aspect = Math.max(1e-4, cssW / Math.max(1, cssH))

    let activeCamera: THREE.Camera
    if (cameraState.projection === 'perspective') {
      this.perspCamera.fov = cameraState.fovYDeg
      this.perspCamera.aspect = aspect
      this.perspCamera.near = cameraState.nearScene
      this.perspCamera.far = cameraState.farScene
      this.perspCamera.up.copy(upVec)
      this.perspCamera.position.set(basis.eye[0], basis.eye[1], basis.eye[2])
      this.perspCamera.lookAt(
        cameraState.pivot[0],
        cameraState.pivot[1],
        cameraState.pivot[2],
      )
      this.perspCamera.updateProjectionMatrix()
      this.perspCamera.updateMatrixWorld(true)
      activeCamera = this.perspCamera
    } else {
      const halfH = cameraState.orthoHeightScene / 2
      const halfW = halfH * aspect
      this.orthoCamera.left = -halfW
      this.orthoCamera.right = halfW
      this.orthoCamera.top = halfH
      this.orthoCamera.bottom = -halfH
      this.orthoCamera.near = cameraState.nearScene
      this.orthoCamera.far = cameraState.farScene
      this.orthoCamera.up.copy(upVec)
      this.orthoCamera.position.set(basis.eye[0], basis.eye[1], basis.eye[2])
      this.orthoCamera.lookAt(
        cameraState.pivot[0],
        cameraState.pivot[1],
        cameraState.pivot[2],
      )
      this.orthoCamera.updateProjectionMatrix()
      this.orthoCamera.updateMatrixWorld(true)
      activeCamera = this.orthoCamera
    }

    if (
      !this.disposed &&
      !this.suspended &&
      this.isGpuActive() &&
      (this.renderer || this.webgpuRenderer)
    ) {
      const rasterScale = viewport.rasterScale ?? 1
      const activeGpu = this.backend === 'webgpu' ? this.webgpuRenderer : this.renderer
      if (activeGpu) {
        // Set pixelRatio once to `dpr * rasterScale` and pass CSS size with updateStyle=false
        // so DPR is never multiplied twice (SSX10-R05, SSX10-A01).
        activeGpu.setPixelRatio(viewport.dpr * rasterScale)
        activeGpu.setSize(cssW, cssH, false)

        if (this.backend === 'webgpu') {
          if (showWorldGrid) {
            this.rebuildWebGpuGridLines(
              gridStep,
              cameraState.pivot,
              this.lastTheme,
            )
            if (this.webgpuGridGroup) this.webgpuGridGroup.visible = true
          } else if (this.webgpuGridGroup) {
            this.webgpuGridGroup.visible = false
          }
        } else if (this.gridMesh && this.gridMaterial) {
          this.gridMesh.visible = showWorldGrid
          if (cameraState.basis === 'right-handed-z-up') {
            this.gridMesh.position.set(
              Math.round(cameraState.pivot[0] / gridStep.majorStepScene) *
                gridStep.majorStepScene,
              Math.round(cameraState.pivot[1] / gridStep.majorStepScene) *
                gridStep.majorStepScene,
              this.gridMesh.position.z,
            )
          }
          const u = this.gridMaterial.uniforms
          if (u.uMinorStep) u.uMinorStep.value = gridStep.minorStepScene
          if (u.uMajorStep) u.uMajorStep.value = gridStep.majorStepScene
          if (u.uGrazingFade) u.uGrazingFade.value = gridStep.grazingFade
          if (u.uFadeRadius) {
            u.uFadeRadius.value = Math.max(250, gridStep.majorStepScene * 24)
          }
          ;(u.uCameraPivot?.value as THREE.Vector3 | undefined)?.set(
            cameraState.pivot[0],
            cameraState.pivot[1],
            cameraState.pivot[2],
          )
        }
        if (this.zAxisLine) {
          this.zAxisLine.visible = showWorldGrid
        }
        if (this.backend === 'webgpu') {
          try {
            activeGpu.render(this.scene, activeCamera)
          } catch (error) {
            this.webGpuFailed(
              error instanceof Error ? error.message : String(error),
            )
          }
        } else {
          activeGpu.render(this.scene, activeCamera)
        }
      }
    }

    return { frameId: this.lastFrameId, gridStep, activeCamera }
  }

  /**
   * Projects a scene point with the spatial-core camera math (not the THREE camera that
   * drew the frame), returning logical CSS coordinates, device coordinates, OpenGL NDC
   * depth `[-1,1]` and the roundtrip unprojection. Acceptance reads the drawn camera's
   * matrices from `renderFrame().activeCamera` instead.
   */
  observeProjectedPoint(
    scenePoint: Vec3,
    cameraState: SpatialCameraState,
    viewport: ViewportContract,
  ) {
    const projected = projectScenePoint(scenePoint, cameraState, viewport)
    const roundtripScene = unprojectCssWithDepth(
      projected.screenCss,
      projected.ndcDepthGl,
      cameraState,
      viewport,
    )
    return {
      ...projected,
      roundtripScene,
      renderedFrameId: this.lastFrameId,
    }
  }

  /**
   * Fenced 3D picking against currently rendered CAD solid meshes at the exact
   * rendered frame generation, resolving both canonical `objectId` and persistent
   * topological `subentitySelector` (`face:...`) (SSX10-R09, R10; SSX10-A01, A05).
   */
  pickAtScreenCss(
    screenCss: Vec2,
    cameraState: SpatialCameraState,
    viewport: ViewportContract,
  ): PickObservationResult {
    if (this.disposed || !this.lastFrameId) {
      return {
        pickedObjectId: null,
        pickedSubentitySelector: null,
        pickFrameId: '',
        pickedRevision: null,
        hitScenePoint: null,
      }
    }
    const ray = screenCssToRay(screenCss, cameraState, viewport)
    let closestDist = Number.POSITIVE_INFINITY
    let winner: {
      objectId: string
      revision: string
      selector: string
      point: Vec3
    } | null = null

    for (const entry of this.subjectGroups.values()) {
      const hit = pickCadMeshSubentity({
        mesh: entry.cadMesh,
        placementSceneOffset: entry.scenePosition,
        rayOriginScene: ray.origin,
        rayDirScene: ray.direction,
      })
      if (hit && hit.distance < closestDist) {
        closestDist = hit.distance
        winner = {
          objectId: entry.object.objectId,
          revision: entry.object.revision,
          selector: hit.subentitySelector,
          point: hit.pointScene,
        }
      }
    }

    return {
      pickedObjectId: winner?.objectId ?? null,
      pickedSubentitySelector: winner?.selector ?? null,
      pickFrameId: this.lastFrameId,
      pickedRevision: winner?.revision ?? null,
      hitScenePoint: winner?.point ?? null,
    }
  }

  private releaseSceneObjectsOnly() {
    for (const entry of this.subjectGroups.values()) {
      this.disposeSubjectGroup(entry.group)
    }
    this.subjectGroups.clear()
    for (const entry of this.slabGroups.values()) {
      this.disposeSubjectGroup(entry.group)
    }
    this.slabGroups.clear()
    if (this.gridMesh) {
      this.scene.remove(this.gridMesh)
      this.gridMesh = null
    }
    if (this.webgpuGridGroup) {
      this.disposeSubjectGroup(this.webgpuGridGroup)
      this.webgpuGridGroup = null
      this.webgpuGridBuiltKey = ''
    }
    if (this.zAxisLine) {
      this.scene.remove(this.zAxisLine)
      this.zAxisLine = null
    }
    for (const geom of [...this.trackedGeometries]) {
      this.untrackAndDisposeGeometry(geom)
    }
    for (const mat of [...this.trackedMaterials]) {
      this.untrackAndDisposeMaterial(mat)
    }
    for (const tex of [...this.trackedTextures]) {
      this.trackedTextures.delete(tex)
      globalLiveRendererResources = Math.max(0, globalLiveRendererResources - 1)
      tex.dispose()
    }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.cancelPendingJobs()
    this.canvas.removeEventListener(
      'webglcontextlost',
      this.handleContextLostBound,
    )
    this.canvas.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestoredBound,
    )
    this.releaseSceneObjectsOnly()
    if (this.renderer) {
      this.renderer.dispose()
      this.renderer = null
      globalLiveRendererResources = Math.max(0, globalLiveRendererResources - 1)
    }
    if (this.webgpuRenderer) {
      this.webgpuRenderer.dispose()
      this.webgpuRenderer = null
      this.webgpuDevice = null
      globalLiveRendererResources = Math.max(0, globalLiveRendererResources - 1)
    }
    this.lastFrameId = ''
  }
}
