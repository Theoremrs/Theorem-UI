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
  | 'webgl2'
  | 'cpu-2d'
  | 'dom-object-list'
  | 'static-preview'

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

const WORLD_GRID_VERTEX_GLSL = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`

const WORLD_GRID_FRAGMENT_GLSL = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;

uniform float uMinorStep;
uniform float uMajorStep;
uniform float uGrazingFade;
uniform float uFadeRadius;
uniform vec3 uCameraPivot;
uniform vec3 uMinorColor;
uniform vec3 uMajorColor;
uniform vec3 uAxisXColor;
uniform vec3 uAxisYColor;

float gridLineMask(vec2 coord, float stepSize, float widthPx) {
  vec2 scaled = coord / max(stepSize, 1e-6);
  vec2 deriv = fwidth(scaled);
  vec2 dist = abs(fract(scaled - 0.5) - 0.5) / max(deriv, vec2(1e-6));
  float line = min(dist.x, dist.y);
  return 1.0 - clamp(line / widthPx, 0.0, 1.0);
}

void main() {
  vec2 xy = vWorldPos.xy;
  float distFromPivot = length(xy - uCameraPivot.xy);
  float radialFade = 1.0 - smoothstep(uFadeRadius * 0.45, uFadeRadius, distFromPivot);
  if (radialFade <= 0.002) discard;

  float minorMask = gridLineMask(xy, uMinorStep, 1.15);
  float majorMask = gridLineMask(xy, uMajorStep, 1.55);

  vec2 axisDeriv = max(fwidth(xy), vec2(1e-5));
  float xAxisMask = 1.0 - clamp(abs(xy.y) / (axisDeriv.y * 1.9), 0.0, 1.0);
  float yAxisMask = 1.0 - clamp(abs(xy.x) / (axisDeriv.x * 1.9), 0.0, 1.0);

  vec3 color = uMinorColor;
  float alpha = minorMask * 0.42;

  if (majorMask > 0.01) {
    color = mix(color, uMajorColor, majorMask);
    alpha = max(alpha, majorMask * 0.78);
  }
  if (xAxisMask > 0.01) {
    color = mix(color, uAxisXColor, xAxisMask);
    alpha = max(alpha, xAxisMask * 0.92);
  }
  if (yAxisMask > 0.01) {
    color = mix(color, uAxisYColor, yAxisMask);
    alpha = max(alpha, yAxisMask * 0.92);
  }

  alpha *= radialFade * uGrazingFade;
  if (alpha <= 0.005) discard;
  gl_FragColor = vec4(color, alpha);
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
  private handleContextLostBound: (e: Event) => void
  private handleContextRestoredBound: () => void

  constructor(options: {
    mountId: string
    canvas: HTMLCanvasElement
    forceFallback?: RendererBackendKind
    onContextLost?: () => void
    onContextRestored?: () => void
  }) {
    this.mountId = options.mountId
    this.canvas = options.canvas
    this.onContextLostCallback = options.onContextLost
    this.onContextRestoredCallback = options.onContextRestored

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

    // Large world XY reference plane with derivative shader grid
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
      (this.renderer ? 1 : 0)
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
    if (this.disposed || this.backend !== 'webgl2') return Promise.resolve(null)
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
   * Induces real WebGL context loss via `WEBGL_lose_context` for runtime resilience
   * testing (SSX10-A06); returns false if unsupported on the host context.
   */
  injectRealWebGlContextLoss(): boolean {
    if (!this.renderer) return false
    const gl = this.renderer.getContext()
    const ext = gl.getExtension('WEBGL_lose_context')
    if (!ext) return false
    ext.loseContext()
    // Ensure synchronous state transition even before microtask event dispatch completes.
    if (this.backend === 'webgl2') {
      this.backend = 'dom-object-list'
      this.cancelPendingJobs()
      this.onContextLostCallback?.()
    }
    return true
  }

  restoreWebGlContextLoss(): boolean {
    if (!this.renderer) return false
    const gl = this.renderer.getContext()
    const ext = gl.getExtension('WEBGL_lose_context')
    if (ext) {
      try {
        ext.restoreContext()
      } catch {
        // If context wasn't in lost state according to driver, proceed to fresh allocation.
      }
    }
    this.backend = 'webgl2'
    this.rebuildBaseScene()
    this.onContextRestoredCallback?.()
    return true
  }

  syncSubjects(
    subjects: readonly PlacedCadRenderSubject[],
    theme: RendererPaletteTheme,
  ) {
    this.lastTheme = theme
    if (this.disposed || this.backend !== 'webgl2' || !this.renderer) return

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
    if (this.disposed || this.backend !== 'webgl2' || !this.renderer) return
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
      this.backend === 'webgl2' &&
      this.renderer
    ) {
      const rasterScale = viewport.rasterScale ?? 1
      // Set pixelRatio once to `dpr * rasterScale` and pass CSS size with updateStyle=false
      // so DPR is never multiplied twice (SSX10-R05, SSX10-A01).
      this.renderer.setPixelRatio(viewport.dpr * rasterScale)
      this.renderer.setSize(cssW, cssH, false)

      if (this.gridMesh && this.gridMaterial) {
        this.gridMesh.visible = showWorldGrid
        // The plane follows the pivot so a large canvas stays covered; lines are computed
        // from world position, so the grid itself stays anchored to scene coordinates.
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
      this.renderer.render(this.scene, activeCamera)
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
    this.lastFrameId = ''
  }
}
