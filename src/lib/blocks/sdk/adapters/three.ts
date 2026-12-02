// SOURCING: three@0.187.0 — the renderer the presentation work already draws
// spatial models with (`../spatial/view.ts`). This is the same scene, camera and
// projection, narrowed to what TR-13 asks of a renderer adapter: it projects
// model state, it resizes its surface while keeping the scene it has, it projects
// semantic anchors through its own camera, and it reads the model — the adapter
// has no state setter to call, because what it is given is a `ModelView`.
//
// The one seam is the `ThreeSurface`: everything above it (scene graph, camera,
// frustum, anchors, picking) is three's own math, and everything below it is
// pixels. A headless host — a unit test, an export pipeline — substitutes the
// surface and keeps the rest; `webglSurface` is what a page uses.
import * as THREE from 'three'
import type { AnchorStore } from '../../annotate/anchors'
import { anchorStore } from '../../annotate/anchors'
import type { EngineRef } from '@theorem/runtime'
import type { MassState, Point } from '../mass'
import { refuse, refusalReason } from '../refusal'
import type { ObjectRef } from '../types'
import { ADAPTER_SCHEMA, objectAnchor, requireCapability } from './contract'
import type {
  AdapterLimits,
  ModelView,
  RendererAdapter,
  RendererHealth,
  RendererRecovery,
  Shape,
} from './contract'

/** What a three renderer draws one object as. */
export type ThreeShape = Shape<THREE.Object3D>

/** The pixels a three renderer draws through, and the only thing a headless host replaces. */
export interface ThreeSurface {
  readonly domElement: HTMLCanvasElement
  setSize: (width: number, height: number, updateStyle?: boolean) => void
  setPixelRatio: (ratio: number) => void
  render: (scene: THREE.Scene, camera: THREE.Camera) => void
  dispose: () => void
}

/** The surface a page uses: three's own WebGL renderer, on a canvas of its own. */
export function webglSurface(): ThreeSurface {
  // A renderer that draws when the model changes, not sixty times a second: the
  // drawing buffer is kept, because a buffer the browser discards after the
  // composite it drew would leave a canvas that is only right for one frame.
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  })
  renderer.setClearColor(0x000000, 0)
  return {
    domElement: renderer.domElement,
    setSize: (width, height, updateStyle) =>
      renderer.setSize(width, height, updateStyle),
    setPixelRatio: (ratio) => renderer.setPixelRatio(ratio),
    render: (scene, camera) => renderer.render(scene, camera),
    dispose: () => renderer.dispose(),
  }
}

/**
 * What a three renderer keeps. It is a renderer, so it keeps no engine state to
 * resume from: `checkpoint` and `restore` are absent from this list and from its
 * `EngineRef`, because the scene is reconstructed from the model every time it
 * is drawn.
 */
export const THREE_CAPABILITIES = ['x-resize', 'x-anchors', 'x-pick'] as const

/** The presentation engine a three renderer is, as a run would name it. */
export const THREE_ENGINE: EngineRef = {
  kind: 'theorem.three',
  version: '1',
  adapter: { schema: ADAPTER_SCHEMA, version: '1' },
  // What it produces is its projection: what it drew, and where.
  observation: { schema: 'theorem.render-projection/1', version: '1' },
  capabilities: [...THREE_CAPABILITIES],
}

/** What a static export of a renderer cannot carry (TR-13). */
export const RENDER_LIMITS: AdapterLimits = {
  staticExport:
    'A picture carries no camera, no anchors and no picking. A reopened artifact draws again from the model, never from the frame it exported.',
  sessionOnly: ['x-resize', 'x-anchors', 'x-pick'],
}

/** The reference object drawn by three: a disc where its state says it is. */
/**
 * The reference object drawn by three: a disc where its state says it is, in the
 * colour the page draws it in — a renderer has no opinion about colour, and a
 * theme is the page's.
 */
export const threeDisc = (color: THREE.ColorRepresentation): ThreeShape => ({
  at: (state) => (state as MassState).position,
  radius: 0.25,
  make: () =>
    new THREE.Mesh(
      new THREE.CircleGeometry(0.25, 48),
      new THREE.MeshBasicMaterial({ color }),
    ),
})

/** The reference disc in white, for a dark surface. */
export const threeMass: ThreeShape = threeDisc(0xffffff)

/** Where one object is drawn, and how big: what a projection is made from. */
interface Shown {
  object: ObjectRef
  at: Point
  radius: number
}

/**
 * A three scene over a model (TR-11/13): one scene, one camera and one node per
 * object by durable identity, kept for as long as the renderer lives, so a
 * resize changes the frustum and nothing else.
 */
class ThreeRenderer implements RendererAdapter {
  readonly engine = THREE_ENGINE
  readonly limits = RENDER_LIMITS
  readonly id = `three-${Math.random().toString(36).slice(2, 10)}`
  readonly anchors: AnchorStore = anchorStore()
  private readonly shapes: Record<string, ThreeShape>
  private readonly makeSurface: () => ThreeSurface
  /** How tall the workspace is drawn, in metres: the framing a resize keeps. */
  private readonly height: number
  private surface: ThreeSurface | undefined
  private scene: THREE.Scene | undefined
  private camera: THREE.OrthographicCamera | undefined
  private root: HTMLDivElement | undefined
  private size = { width: 0, height: 0 }
  private readonly nodes = new Map<
    string,
    { object: ObjectRef; node: THREE.Object3D }
  >()
  private shown: Array<Shown> = []
  private anchored = new Set<string>()
  private surfaceHealth: RendererHealth = 'live'
  private lost: ((event: Event) => void) | undefined

  constructor(given: {
    shapes: Record<string, ThreeShape>
    height: number
    makeSurface: () => ThreeSurface
  }) {
    this.shapes = given.shapes
    this.height = given.height
    this.makeSurface = given.makeSurface
  }

  /** Whether its surface still holds its context. */
  get health(): RendererHealth {
    return this.surfaceHealth
  }

  mount(host: HTMLElement): void {
    if (this.surface) return
    const surface = this.makeSurface()
    const canvas = surface.domElement
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none'
    // What it draws is decoration over the model: the object model a person
    // hears is `semantics.ts`'s projection, not the canvas.
    canvas.setAttribute('aria-hidden', 'true')
    const root = document.createElement('div')
    root.className = 'theorem-adapter-surface'
    root.style.cssText =
      'position:relative;width:100%;height:100%;overflow:hidden'
    root.append(canvas)
    host.append(root)
    surface.setPixelRatio(Math.min(devicePixelRatio || 1, 2))

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100)
    camera.position.set(0, 0, 10)
    scene.add(camera)
    this.surface = surface
    this.scene = scene
    this.camera = camera
    this.root = root
    // A context the page lost is the SURFACE's; the scene above it is still the
    // model's, so what is left to do is build the surface again.
    this.lost = () => {
      this.surfaceHealth = 'lost'
    }
    canvas.addEventListener('webglcontextlost', this.lost)
    // A host that already has layout gives its size; one that does not (a
    // headless host) is resized by whoever mounts it.
    if (host.clientWidth > 0 && host.clientHeight > 0)
      this.resize(host.clientWidth, host.clientHeight)
  }

  resize(width: number, height: number): void {
    requireCapability(this.engine, 'x-resize')
    const surface = this.surface
    const camera = this.camera
    if (!surface || !camera)
      throw refuse('unmounted', 'A renderer is resized after it is mounted.')
    if (
      !(width > 0) ||
      !(height > 0) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    )
      throw refuse(
        'invalid-viewport',
        `A viewport is a positive size; ${width}x${height} is not.`,
        { width, height },
      )
    this.size = { width, height }
    surface.setSize(width, height, false)
    // The scene is untouched: only the frustum follows the surface, and it is
    // measured in metres, so a resize never rescales what is drawn.
    const half = this.height / 2
    const aspect = width / height
    camera.top = half
    camera.bottom = -half
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.updateProjectionMatrix()
    // What was drawn stands where it stood in the model, so its anchors follow
    // the new framing without the scene being rebuilt.
    this.project()
    // A resized surface is a cleared one: the scene it kept is drawn again, so a
    // resize never leaves a blank canvas until the model happens to change.
    if (this.shown.length > 0 && this.scene) surface.render(this.scene, camera)
  }

  present(view: ModelView): void {
    const scene = this.scene
    const surface = this.surface
    if (!scene || !surface)
      throw refuse('unmounted', 'A renderer draws after it is mounted.')
    const shown: Array<Shown> = []
    const seen = new Set<string>()
    for (const instance of view.objects()) {
      const ref: ObjectRef = {
        id: instance.id,
        definition: instance.definition,
      }
      const shape = this.shapes[instance.definition.id]
      if (!shape)
        throw refuse(
          'unknown-shape',
          `${instance.id} is a ${instance.definition.id}, which this renderer has no shape for; it draws ${Object.keys(this.shapes).join(', ') || 'nothing'}.`,
          { definition: instance.definition },
        )
      let held = this.nodes.get(instance.id)
      if (!held) {
        held = { object: ref, node: shape.make(ref) }
        held.node.name = objectAnchor(instance.id)
        scene.add(held.node)
        this.nodes.set(instance.id, held)
      }
      held.object = ref
      const at = shape.at(instance.state)
      held.node.position.set(at.x, at.y, 0)
      shown.push({ object: ref, at, radius: shape.radius })
      seen.add(instance.id)
    }
    // An object the model no longer holds leaves the scene; an identity is never
    // handed to whatever takes its place.
    for (const [id, held] of this.nodes)
      if (!seen.has(id)) {
        scene.remove(held.node)
        disposeNode(held.node)
        this.nodes.delete(id)
      }
    this.shown = shown
    this.project()
    surface.render(scene, this.camera!)
  }

  drawn(): ReadonlyArray<ObjectRef> {
    return [...this.nodes.values()].map((held) => held.object)
  }

  pick(x: number, y: number): ObjectRef | undefined {
    requireCapability(this.engine, 'x-pick')
    for (let index = this.shown.length - 1; index >= 0; index--) {
      const { object } = this.shown[index]!
      const anchor = this.anchors.get(objectAnchor(object.id))
      if (!anchor?.visible) continue
      const { box } = anchor
      if (
        x >= box.x &&
        x <= box.x + box.width &&
        y >= box.y &&
        y <= box.y + box.height
      )
        return object
    }
    return undefined
  }

  /**
   * Builds the surface again from the model: a context the page took away cannot
   * be given back, so a renderer that lost one makes a new surface, mounts it
   * where the old one was, and draws the model as it now stands. What it never
   * does is start over silently from nothing: a rebuild that cannot be made
   * answers with the failure, which is the caller's to show.
   */
  async rebuild(view: ModelView): Promise<RendererRecovery> {
    if (this.surfaceHealth === 'live') return { status: 'live', rebuilt: false }
    const host = this.root?.parentElement
    if (!host || !this.root)
      return {
        status: 'failed',
        rebuilt: false,
        reason: {
          code: 'unmounted',
          message:
            'A renderer rebuilds after it is mounted, into the element it was given.',
        },
      }
    const { width, height } = this.size
    try {
      this.teardown()
      this.mount(host)
      if (width > 0 && height > 0) this.resize(width, height)
      this.present(view)
      this.surfaceHealth = 'live'
      return { status: 'live', rebuilt: true }
    } catch (error) {
      return {
        status: 'failed',
        rebuilt: false,
        reason: refusalReason(error, 'rebuild-failed'),
      }
    }
  }

  dispose(): void {
    this.teardown()
  }

  /** Takes the surface and the scene down, keeping the host it was mounted in. */
  private teardown(): void {
    if (this.lost && this.surface)
      this.surface.domElement.removeEventListener('webglcontextlost', this.lost)
    this.lost = undefined
    for (const held of this.nodes.values()) disposeNode(held.node)
    this.nodes.clear()
    for (const id of this.anchored) this.anchors.set(id, undefined)
    this.anchored.clear()
    this.anchors.commit()
    this.surface?.dispose()
    this.root?.remove()
    this.shown = []
    this.surface = undefined
    this.scene = undefined
    this.camera = undefined
    this.root = undefined
    this.surfaceHealth = 'live'
  }

  /** One point of the model, as the camera projects it: CSS pixels from the surface's top left. */
  private screen(at: Point): { x: number; y: number; z: number } {
    const camera = this.camera!
    const projected = new THREE.Vector3(at.x, at.y, 0).project(camera)
    return {
      x: ((projected.x + 1) / 2) * this.size.width,
      y: ((1 - projected.y) / 2) * this.size.height,
      z: projected.z,
    }
  }

  /** Where each object it draws is now on screen, by its own identity. */
  private project(): void {
    requireCapability(this.engine, 'x-anchors')
    const camera = this.camera
    if (!camera || this.size.width === 0 || this.size.height === 0) return
    camera.updateMatrixWorld()
    const written = new Set<string>()
    for (const shown of this.shown) {
      const centre = this.screen(shown.at)
      const edge = this.screen({ x: shown.at.x + shown.radius, y: shown.at.y })
      const radius = Math.abs(edge.x - centre.x)
      const box = {
        x: centre.x - radius,
        y: centre.y - radius,
        width: radius * 2,
        height: radius * 2,
      }
      const visible =
        centre.z <= 1 &&
        box.x + box.width >= 0 &&
        box.y + box.height >= 0 &&
        box.x <= this.size.width &&
        box.y <= this.size.height
      const id = objectAnchor(shown.object.id)
      written.add(id)
      this.anchors.set(id, { box, visible })
    }
    for (const id of this.anchored)
      if (!written.has(id)) this.anchors.set(id, undefined)
    this.anchored = written
    this.anchors.commit()
  }
}

const disposeNode = (node: THREE.Object3D): void => {
  node.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    child.geometry.dispose()
    for (const material of [child.material].flat()) material.dispose()
  })
}

/**
 * A three renderer over a model, for a host that mounts it into an element. The
 * shapes are what each definition is drawn as; a definition with none is refused
 * when it is drawn, not drawn as something else.
 */
export function threeRenderer(given: {
  shapes: Record<string, ThreeShape>
  /** How tall the workspace is drawn, in metres. Default: 24, which holds the 10 m workspace. */
  height?: number
  /** The pixels to draw through. Default: three's own WebGL renderer. */
  surface?: () => ThreeSurface
}): RendererAdapter {
  return new ThreeRenderer({
    shapes: given.shapes,
    height: given.height ?? 24,
    makeSurface: given.surface ?? webglSurface,
  })
}
