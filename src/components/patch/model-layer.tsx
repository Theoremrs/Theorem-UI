// SOURCING: three (WebGLRenderer, OrthographicCamera, PMREMGenerator and its
// RoomEnvironment for the light a metal needs) and three's own readers: GLTFLoader
// (with its meshopt decoder), STLLoader, OBJLoader, PLYLoader. One drawing surface for
// every 3D model on a canvas, laid in the ground's layer (ground-grid.tsx) so a model
// stands on the ground with no tile around it and passes under the navigation and the
// chat box as the ground does. The camera looks straight down at the canvas and has no
// perspective, so a model keeps its place and size exactly as the canvas pans and
// zooms; each model is turned by itself (lib/patch/models). Nothing is drawn until
// something changes: there is no animation loop.
//
// When the canvas is tilted (lib/patch/world) the same models are drawn through the
// world camera the tilted nodes are drawn through, and stand up out of the ground as the
// eye comes down from straight above: a display turn of the view, which the model's own
// turn and file never see. Their drawing surface then lies over the canvas's tiles,
// since nothing flat on the ground can hide something standing on it.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Camera,
  CanvasTexture,
  DirectionalLight,
  EdgesGeometry,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PMREMGenerator,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Scene,
  Sphere,
  Raycaster,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { Object3D, Texture } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import {
  noteModel,
  offerLayer,
  offerPicker,
  partMesh,
  rgbdPreview,
  showMarks,
  unprojectRgbdPoints,
  useModelSpots,
} from '@/lib/patch/models'
import type {
  DrawnFrame,
  FencedPick,
  LayerRenderer,
  ModelFormat,
  ModelSpot,
  PartHit,
  RgbdDepthFrame,
  RgbdPointCloud,
  ShownMark,
} from '@/lib/patch/models'
import { clipProjection, isPlan, worldFrame } from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'
import { useGround } from './ground-grid'

/** A file larger than this is not fetched to be drawn. */
const LARGEST_FILE = 96 * 1024 * 1024
/** A solid with more triangles than this is drawn without its edges. */
const MOST_EDGED_TRIANGLES = 400_000
/** How much of its square a model fills, as a share of the square's half width. */
const FILL = 0.84
/** A part with no colour of its own: the grey a CAD program gives a new part. */
const PART_COLOUR = 0xcdd1d8
const EDGE_COLOUR = 0x15161a

type View = {
  left: number
  top: number
  x: number
  y: number
  zoom: number
  /** The canvas box, measured when drawing; absent in the plan view. */
  world?: { camera: WorldCamera; anchor: HTMLElement }
}

/** How far a model has stood up: none in the plan view, fully once the eye is 15° down. */
function standing(camera: WorldCamera | undefined): number {
  if (!camera) return 0
  return Math.min(1, Math.max(0, (90 - camera.pitchDeg) / 15))
}

/**
 * Models read once per page: a canvas that is tilted moves its drawing surface and
 * makes a new one, and should not fetch its files again for it.
 */
const fittedModels = new Map<string, Promise<Fitted>>()

const plain = () =>
  new MeshStandardMaterial({
    color: PART_COLOUR,
    roughness: 0.62,
    metalness: 0.04,
  })

/** A solid from bare triangles, with the creases a CAD view draws along its edges. */
function solid(geometry: BufferGeometry): Object3D {
  if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals()
  const mesh = new Mesh(geometry, plain())
  const triangles =
    (geometry.index?.count ?? geometry.getAttribute('position').count) / 3
  if (triangles <= MOST_EDGED_TRIANGLES)
    mesh.add(
      new LineSegments(
        new EdgesGeometry(geometry, 28),
        new LineBasicMaterial({
          color: EDGE_COLOUR,
          transparent: true,
          opacity: 0.55,
        }),
      ),
    )
  return mesh
}

/** A part's solid from the kernel's triangles and edges, turned from Z up to Y up. */
function partObject(url: string): Object3D {
  const bodies = partMesh(url)
  if (!bodies?.length) throw new Error('The object has no solid')
  const group = new Group()
  for (const body of bodies) {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(Float32Array.from(body.positions), 3),
    )
    if (body.normals.length === body.positions.length)
      geometry.setAttribute(
        'normal',
        new BufferAttribute(Float32Array.from(body.normals), 3),
      )
    geometry.setIndex(new BufferAttribute(Uint32Array.from(body.indices), 1))
    const mesh = new Mesh(geometry, plain())
    // Which body a pick landed on; a copy of the solid keeps it.
    mesh.userData.body = bodies.indexOf(body)
    if (body.edges.length) {
      const lines = new BufferGeometry()
      lines.setAttribute(
        'position',
        new BufferAttribute(Float32Array.from(body.edges), 3),
      )
      mesh.add(
        new LineSegments(
          lines,
          new LineBasicMaterial({
            color: EDGE_COLOUR,
            transparent: true,
            opacity: 0.55,
          }),
        ),
      )
    }
    group.add(mesh)
  }
  group.rotation.x = -Math.PI / 2
  return group
}

/** Build a THREE.Points cloud from an unprojected RGBD preview buffer (SD-02 / SD-04). */
function rgbdPointsObject(cloud: RgbdPointCloud): Object3D {
  if (cloud.pointCount === 0) throw new Error('The RGBD preview has no valid depth points')
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(cloud.positions, 3))
  if (cloud.colors.length === cloud.positions.length) {
    geometry.setAttribute('color', new BufferAttribute(cloud.colors, 3))
  }
  return new Points(
    geometry,
    new PointsMaterial({
      size: 2.5,
      sizeAttenuation: false,
      color: PART_COLOUR,
      vertexColors: geometry.hasAttribute('color'),
    }),
  )
}

/** Read a model file into an object, in the file's own units and place. */
async function read(url: string, format: ModelFormat): Promise<Object3D> {
  if (format === 'part') return partObject(url)
  if (format === 'rgbd_points') {
    const cached = rgbdPreview(url)
    if (cached) return rgbdPointsObject(cached)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`The RGBD preview answered ${response.status}`)
    const payload = (await response.json()) as Partial<RgbdDepthFrame> & {
      positions?: ArrayLike<number>
      colors?: ArrayLike<number>
    }
    if (payload.positions && payload.positions.length >= 3) {
      const positions = Float32Array.from(payload.positions)
      const colors = payload.colors
        ? Float32Array.from(payload.colors)
        : new Float32Array(positions.length).fill(0.8)
      return rgbdPointsObject({
        positions,
        colors,
        pointCount: positions.length / 3,
      })
    }
    if (
      typeof payload.width === 'number' &&
      typeof payload.height === 'number' &&
      typeof payload.fx === 'number' &&
      typeof payload.fy === 'number' &&
      typeof payload.cx === 'number' &&
      typeof payload.cy === 'number' &&
      payload.depth
    ) {
      return rgbdPointsObject(unprojectRgbdPoints(payload as RgbdDepthFrame))
    }
    throw new Error('The RGBD preview payload is missing camera intrinsics or depth data')
  }
  const response = await fetch(url)
  if (!response.ok) throw new Error(`The file answered ${response.status}`)
  if (Number(response.headers.get('content-length') ?? 0) > LARGEST_FILE)
    throw new Error('The file is too large to draw')
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength > LARGEST_FILE)
    throw new Error('The file is too large to draw')
  switch (format) {
    case 'gltf': {
      const loader = new GLTFLoader()
      loader.setMeshoptDecoder(MeshoptDecoder)
      return (await loader.parseAsync(bytes, '')).scene
    }
    case 'stl': {
      // A printing file stands on Z; the canvas's models stand on Y.
      const object = solid(new STLLoader().parse(bytes))
      object.rotation.x = -Math.PI / 2
      return object
    }
    case 'ply': {
      const geometry = new PLYLoader().parse(bytes)
      if (geometry.index) return solid(geometry)
      // No faces: a cloud of points.
      return new Points(
        geometry,
        new PointsMaterial({
          size: 2,
          sizeAttenuation: false,
          color: PART_COLOUR,
          vertexColors: geometry.hasAttribute('color'),
        }),
      )
    }
    case 'obj': {
      const object = new OBJLoader().parse(new TextDecoder().decode(bytes))
      const group = new Group()
      // Its materials live in another file that is not here, so it is drawn as a part.
      object.traverse((child) => {
        if (child instanceof Mesh)
          group.add(solid(child.geometry as BufferGeometry))
      })
      return group
    }
  }
}

type Fitted = {
  model: Object3D
  /** How far the model reaches from its middle along each of its own axes. */
  reach: Vector3
}

/**
 * The model centred on its middle and sized so it fits inside a ball of radius 1, or,
 * given a `frame`, so a ball of that radius would.
 */
function fitted(object: Object3D, frame?: number): Fitted {
  const model = new Group()
  model.add(object)
  model.updateMatrixWorld(true)
  const box = new Box3().setFromObject(object)
  const ball = box.getBoundingSphere(new Sphere())
  const radius = frame || ball.radius || 1
  object.position.sub(ball.center)
  model.scale.setScalar(1 / radius)
  return {
    model,
    reach: box.getSize(new Vector3()).multiplyScalar(0.5 / radius),
  }
}

/**
 * A clone shares its geometry and materials with the read model, which is kept, so only
 * what the clone made for itself is let go: nothing, for three's `clone(true)`.
 */
function discardShared(object: Object3D) {
  object.removeFromParent()
}

/** A soft round shade, for the patch of ground under a model. */
function shade(): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')
  if (context) {
    const fall = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    )
    fall.addColorStop(0, 'rgb(0 0 0 / 1)')
    fall.addColorStop(0.55, 'rgb(0 0 0 / 0.35)')
    fall.addColorStop(1, 'rgb(0 0 0 / 0)')
    context.fillStyle = fall
    context.fillRect(0, 0, size, size)
  }
  return new CanvasTexture(canvas)
}

type Stood = {
  spot: ModelSpot
  /** Stands the model up out of the ground when the canvas is tilted. */
  stand: Group
  /** Placed and sized on the canvas. */
  place: Group
  /** Turned as the person left it. */
  turn: Group
  /** The shade on the ground under it. */
  ground: Mesh
  /** Known once the file has been read. */
  reach?: Vector3
}

/** Everything drawn for one canvas's models. */
class Stage {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new OrthographicCamera(0, 1, 0, -1, 0.1, 40_000)
  /** The tilted canvas's camera, fed lib/patch/world's matrices. */
  private worldCamera = new Camera()
  private stood = new Map<string, Stood>()
  private turning = new Matrix4()
  private shadeMap = shade()
  private shadeShape = new PlaneGeometry(1, 1)
  private shadeLook = new MeshBasicMaterial({
    map: this.shadeMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.3,
  })
  private light: Texture
  private frame = 0
  private view: View = { left: 0, top: 0, x: 0, y: 0, zoom: 1 }
  private gone = false
  /** The camera the last frame was drawn with, so a pick sees what was drawn. */
  private drawnWith: Camera | undefined
  /** The last frame drawn, named, with what was in it. */
  private lastFrame: DrawnFrame | undefined
  private drawnFrames = 0
  private name = Math.random().toString(36).slice(2, 8)
  /** While the WebGL context is lost nothing is drawn, and each model says so. */
  private contextLost = false
  /** Files being read for this surface. */
  private reading = 0
  private ray = new Raycaster()
  private withdraw: () => void
  private withdrawLayer: () => void

  constructor(
    private canvas: HTMLCanvasElement,
    viewId?: string,
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = NeutralToneMapping
    this.camera.position.z = 20_000
    this.worldCamera.matrixAutoUpdate = false
    this.worldCamera.matrixWorldAutoUpdate = false
    const rooms = new PMREMGenerator(this.renderer)
    this.light = rooms.fromScene(new RoomEnvironment(), 0.04).texture
    rooms.dispose()
    this.scene.environment = this.light
    this.scene.environmentIntensity = 0.5
    // The lights stay where they are while a model is turned under them.
    this.scene.add(new HemisphereLight(0xffffff, 0x8b9099, 1.1))
    const key = new DirectionalLight(0xffffff, 2.2)
    key.position.set(-1, 1.4, 2)
    const fill = new DirectionalLight(0xffffff, 0.6)
    fill.position.set(1.5, -0.3, 1)
    this.scene.add(key, fill)
    canvas.addEventListener('webglcontextlost', this.lost)
    canvas.addEventListener('webglcontextrestored', this.restored)
    this.withdraw = offerPicker(this.pick)
    this.withdrawLayer = offerLayer({
      viewId,
      frame: () => this.lastFrame,
      pick: this.pickFenced,
      renderer: this.rendererName,
      resources: () => ({
        renderers: this.gone ? 0 : 1,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
      }),
      pending: () => [
        ...(this.frame ? [`frame:${this.name}:${this.drawnFrames + 1}`] : []),
        ...(this.reading ? [`read:${this.name}:${this.reading}`] : []),
      ],
    })
    this.resize()
  }

  private rendererName = (): LayerRenderer =>
    this.contextLost
      ? 'lost'
      : this.renderer.capabilities.isWebGL2
        ? 'webgl2'
        : 'webgl'

  /** What of the part at `key` is under the client point `x`, `y`, as last drawn. */
  pick = (key: string, x: number, y: number): PartHit | undefined => {
    const stood = this.stood.get(key)
    const camera = this.drawnWith
    if (!stood?.place.visible || !camera) return undefined
    const rect = this.canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return undefined
    const nx = ((x - rect.left) / rect.width) * 2 - 1
    const ny = 1 - ((y - rect.top) / rect.height) * 2
    const near = new Vector3(nx, ny, -1).unproject(camera)
    const far = new Vector3(nx, ny, 1).unproject(camera)
    this.ray.set(near, far.sub(near).normalize())
    for (const hit of this.ray.intersectObject(stood.turn, true)) {
      const body = hit.object.userData.body
      if (!(hit.object instanceof Mesh) || typeof body !== 'number') continue
      if (hit.faceIndex === undefined || hit.faceIndex === null) continue
      // The point in the part's own millimetres: its triangles are drawn as the kernel gave them.
      const at = hit.object.worldToLocal(hit.point.clone())
      return { body, triangle: hit.faceIndex, point: [at.x, at.y, at.z] }
    }
    return undefined
  }

  /**
   * The context is gone (the GPU was reset, or the browser took it back): keep the
   * context's promise to return, and let each model show its plain stand-in meanwhile.
   */
  private lost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
    this.lastFrame = undefined
    for (const [key, { place }] of this.stood)
      if (place.visible) noteModel(key, 'failed')
  }

  private restored = () => {
    this.contextLost = false
    for (const [key, { place }] of this.stood)
      if (place.visible) noteModel(key, 'ready')
    this.draw()
  }

  /**
   * What is under the client point `x`, `y` in the frame named by `fence`, as it was
   * drawn: refused when a newer frame is drawn or waiting, or when the model hit was
   * drawn at another revision than the one asked about.
   */
  pickFenced = (
    x: number,
    y: number,
    fence: { frameId: string; revision?: string },
  ): FencedPick => {
    const drawn = this.lastFrame
    const camera = this.drawnWith
    if (!drawn || !camera) return { outcome: 'refused', code: 'no_frame' }
    if (this.frame || this.contextLost || drawn.frameId !== fence.frameId)
      return { outcome: 'refused', code: 'stale_frame', frameId: drawn.frameId }
    const rect = this.canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return { outcome: 'missed', frameId: drawn.frameId }
    const nx = ((x - rect.left) / rect.width) * 2 - 1
    const ny = 1 - ((y - rect.top) / rect.height) * 2
    const near = new Vector3(nx, ny, -1).unproject(camera)
    const far = new Vector3(nx, ny, 1).unproject(camera)
    this.ray.set(near, far.sub(near).normalize())
    let best: { key: string; body: number; triangle: number; distance: number; point: Vector3 } | undefined
    for (const [key, stood] of this.stood) {
      if (!stood.place.visible || !drawn.drawn[key]) continue
      for (const hit of this.ray.intersectObject(stood.turn, true)) {
        const body = hit.object.userData.body
        if (!(hit.object instanceof Mesh) || typeof body !== 'number') continue
        if (hit.faceIndex === undefined || hit.faceIndex === null) continue
        if (!best || hit.distance < best.distance)
          best = { key, body, triangle: hit.faceIndex, distance: hit.distance, point: hit.point }
        break
      }
    }
    if (!best) return { outcome: 'missed', frameId: drawn.frameId }
    const was = drawn.drawn[best.key]!
    if (fence.revision !== undefined && fence.revision !== was.revision)
      return {
        outcome: 'refused',
        code: 'stale_revision',
        frameId: drawn.frameId,
        revision: was.revision,
      }
    return {
      outcome: 'picked',
      frameId: drawn.frameId,
      key: best.key,
      object: was.object,
      revision: was.revision,
      body: best.body,
      triangle: best.triangle,
      point: [best.point.x, best.point.y, best.point.z],
    }
  }

  /** Match the drawing surface to the box it fills. */
  resize = () => {
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (!width || !height) return
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setSize(width, height, false)
    // One unit is one pixel, and down the screen is down the canvas.
    this.camera.right = width
    this.camera.bottom = -height
    this.camera.updateProjectionMatrix()
    this.draw()
  }

  look(view: View) {
    this.view = view
    this.arrange()
  }

  /** Stand the models of `canvas`, and take away the ones that are gone. */
  show(spots: Record<string, ModelSpot>, canvas: HTMLElement | null) {
    for (const [key, stood] of this.stood) {
      const spot = spots[key]
      if (
        !spot ||
        spot.canvas !== canvas ||
        spot.url !== stood.spot.url ||
        spot.format !== stood.spot.format ||
        spot.frame !== stood.spot.frame
      ) {
        this.scene.remove(stood.place)
        this.stood.delete(key)
      }
    }
    for (const [key, spot] of Object.entries(spots)) {
      if (spot.canvas !== canvas) continue
      const stood = this.stood.get(key)
      if (stood) stood.spot = spot
      else this.stand(key, spot)
    }
    this.arrange()
  }

  private stand(key: string, spot: ModelSpot) {
    const place = new Group()
    const stand = new Group()
    const turn = new Group()
    const ground = new Mesh(this.shadeShape, this.shadeLook)
    // Behind all of the model; `arrange` puts it under the model's lowest point.
    ground.renderOrder = -1
    stand.add(ground, turn)
    place.add(stand)
    place.visible = false
    this.scene.add(place)
    const stood: Stood = { spot, place, stand, turn, ground }
    this.stood.set(key, stood)
    const source = `${spot.format}:${spot.url}:${spot.frame ?? ''}`
    let reading = fittedModels.get(source)
    if (!reading) {
      reading = read(spot.url, spot.format).then((object) =>
        fitted(object, spot.frame),
      )
      fittedModels.set(source, reading)
    }
    this.reading++
    reading.then(
      ({ model, reach }) => {
        this.reading--
        if (this.gone || this.stood.get(key) !== stood) return
        turn.add(model.clone(true))
        stood.reach = reach
        place.visible = true
        noteModel(key, 'ready')
        this.arrange()
      },
      () => {
        this.reading--
        // A file that failed is asked for again the next time it is shown.
        fittedModels.delete(source)
        if (!this.gone && this.stood.get(key) === stood) noteModel(key, 'failed')
      },
    )
  }

  private arrange() {
    const { left, top, x, y, zoom, world } = this.view
    const up = standing(world?.camera)
    // In the plan view, place in the drawing surface's pixels (y up); tilted, place in
    // the world, whose origin is the canvas box's middle.
    const box = world
      ? { width: world.anchor.clientWidth, height: world.anchor.clientHeight }
      : undefined
    for (const { spot, place, stand, turn, ground, reach } of this.stood.values()) {
      const half = (spot.size * zoom) / 2
      const across = x + spot.x * zoom + half
      const down = y + spot.y * zoom + half
      if (box) place.position.set(across - box.width / 2, box.height / 2 - down, 0)
      else place.position.set(left + across, -(top + down), 0)
      place.scale.setScalar(half * FILL)
      stand.rotation.x = (Math.PI / 2) * up
      turn.quaternion.set(...spot.turn)
      if (!reach) continue
      // How wide, how low and how deep the turned model comes: each of its own axes
      // adds its share along the view's.
      const to = this.turning.makeRotationFromQuaternion(turn.quaternion).elements
      const wide =
        Math.abs(to[0]) * reach.x +
        Math.abs(to[4]) * reach.y +
        Math.abs(to[8]) * reach.z
      const low =
        Math.abs(to[1]) * reach.x +
        Math.abs(to[5]) * reach.y +
        Math.abs(to[9]) * reach.z
      const deep =
        Math.abs(to[2]) * reach.x +
        Math.abs(to[6]) * reach.y +
        Math.abs(to[10]) * reach.z
      // Standing, its lowest point rests on the ground.
      place.position.z = low * half * FILL * up
      // The shade: under the model on the screen in the plan view, flat on the ground
      // under its foot once standing.
      ground.position.set(0, -low - 0.03, -2 * (1 - up))
      ground.rotation.x = (-Math.PI / 2) * up
      ground.scale.set(
        wide * (2.3 - 0.2 * up),
        wide * 0.5 * (1 - up) + deep * 2.2 * up,
        1,
      )
    }
    this.draw()
  }

  /** Draw once, on the next frame, however many things asked. */
  draw = () => {
    if (this.frame || this.gone) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      if (!this.gone) this.render()
    })
  }

  private render() {
    const world = this.view.world
    if (this.contextLost) return
    if (!world) {
      this.renderer.render(this.scene, this.camera)
      this.drawnWith = this.camera
      this.note(this.camera, false)
      this.mark(this.camera)
      return
    }
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const box = {
      width: world.anchor.clientWidth,
      height: world.anchor.clientHeight,
    }
    if (!width || !height || !box.width || !box.height) return
    const frame = worldFrame(world.camera, box)
    const clip = clipProjection(
      frame,
      { width, height },
      { x: box.width / 2, y: box.height / 2 },
    )
    const camera = this.worldCamera
    camera.projectionMatrix.fromArray(Array.from(clip))
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    camera.matrixWorldInverse.fromArray(Array.from(frame.view))
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert()
    this.renderer.render(this.scene, camera)
    this.drawnWith = camera
    this.note(camera, true)
    this.mark(camera)
  }

  /** Name the frame just drawn and keep what it was drawn with. */
  private note(camera: Camera, tilted: boolean) {
    this.drawnFrames++
    const rect = this.canvas.getBoundingClientRect()
    const drawn: DrawnFrame['drawn'] = {}
    const middle = new Vector3()
    for (const [key, { spot, place, turn }] of this.stood) {
      if (!place.visible) continue
      turn.getWorldPosition(middle)
      drawn[key] = {
        ...(spot.object ? { object: spot.object } : {}),
        revision: spot.url,
        middle: [middle.x, middle.y, middle.z],
      }
    }
    this.lastFrame = {
      frameId: `${this.name}:${this.drawnFrames}`,
      view: [...camera.matrixWorldInverse.elements],
      projection: [...camera.projectionMatrix.elements],
      surface: [rect.left, rect.top, rect.width, rect.height],
      pixelRatio: this.renderer.getPixelRatio(),
      tilted,
      drawn,
    }
  }

  private point = new Vector3()
  private ahead = new Vector3()

  /** Tell each part where its marks were drawn, in the page's pixels. */
  private mark(camera: Camera) {
    const rect = this.canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const toPage = (v: Vector3) => ({
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    })
    for (const [key, { spot, turn, place }] of this.stood) {
      if (!spot.marks?.length) continue
      // The part as drawn: the copy's own object carries every turn and size.
      const drawn = turn.children[0]?.children[0]
      if (!drawn || !place.visible) continue
      const shown: Array<ShownMark> = []
      for (const mark of spot.marks) {
        this.point.set(...mark.at).applyMatrix4(drawn.matrixWorld)
        this.ahead
          .set(
            mark.at[0] + mark.dir[0],
            mark.at[1] + mark.dir[1],
            mark.at[2] + mark.dir[2],
          )
          .applyMatrix4(drawn.matrixWorld)
        const at = toPage(this.point.project(camera))
        const to = toPage(this.ahead.project(camera))
        shown.push({ id: mark.id, x: at.x, y: at.y, dx: to.x - at.x, dy: to.y - at.y })
      }
      showMarks(key, shown)
    }
  }

  dispose() {
    this.gone = true
    this.withdraw()
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.lastFrame = undefined
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    this.canvas.removeEventListener('webglcontextrestored', this.restored)
    // The read models stay for the page (fittedModels): only this surface's copies go.
    for (const { turn } of this.stood.values())
      for (const copy of turn.children) discardShared(copy)
    this.shadeMap.dispose()
    this.shadeShape.dispose()
    this.shadeLook.dispose()
    this.light.dispose()
    this.renderer.dispose()
    // Last, so what three.js still counts after all that is counted as left behind.
    this.withdrawLayer()
    // The context stays with the canvas: the next stage on this canvas (a remount, a
    // new view) is handed the same one, and a context lost on purpose would leave it
    // nothing to draw with.
  }
}

/** Tell every model of `canvas` that it cannot be drawn here. */
function refuse(spots: Record<string, ModelSpot>, canvas: HTMLElement | null) {
  for (const [key, spot] of Object.entries(spots))
    if (spot.canvas === canvas) noteModel(key, 'failed')
}

/** The models of the canvas at `anchor`, drawn where that canvas puts them. */
export default function ModelLayer({
  anchor,
  x,
  y,
  zoom,
  camera,
  viewId,
}: {
  anchor: HTMLElement | null
  /** The canvas view the layer draws, so its frames can be found by it. */
  viewId?: string
  x: number
  y: number
  zoom: number
  /** The canvas view's camera: in the plan view the layer stays under the canvas. */
  camera?: WorldCamera
}) {
  const ground = useGround(anchor)
  const tilted = camera !== undefined && !isPlan(camera)
  // Tilted, the models are drawn over the canvas's tiles, inside its own box.
  const host = tilted ? anchor : ground.host
  const left = tilted ? 0 : ground.left
  const top = tilted ? 0 : ground.top
  const element = useRef<HTMLCanvasElement>(null)
  const stage = useRef<Stage | null>(null)
  const world = tilted && anchor ? { camera, anchor } : undefined
  const view = useRef<View>({ left, top, x, y, zoom, world })

  useEffect(() => {
    const canvas = element.current
    if (!canvas) return
    let made: Stage | undefined
    try {
      made = new Stage(canvas, viewId)
    } catch {
      // No 3D drawing in this browser: each model says so where it stands.
    }
    const show = (spots: Record<string, ModelSpot>) =>
      made ? made.show(spots, anchor) : refuse(spots, anchor)
    stage.current = made ?? null
    made?.look(view.current)
    show(useModelSpots.getState().spots)
    const stop = useModelSpots.subscribe((now, before) => {
      if (now.spots !== before.spots) show(now.spots)
    })
    const sizes = new ResizeObserver(() => made?.resize())
    sizes.observe(canvas)
    return () => {
      stop()
      sizes.disconnect()
      made?.dispose()
      stage.current = null
    }
    // A canvas moved into or out of the sheet's layer is a new drawing surface.
  }, [anchor, host, viewId])

  useEffect(() => {
    view.current = {
      left,
      top,
      x,
      y,
      zoom,
      world: tilted && anchor ? { camera, anchor } : undefined,
    }
    stage.current?.look(view.current)
  }, [anchor, camera, left, tilted, top, x, y, zoom])

  const canvas = (
    <canvas
      ref={element}
      aria-hidden="true"
      data-slot="ground-models"
      data-shared={host && !tilted ? '' : undefined}
      data-tilted={tilted ? '' : undefined}
      className="ground-models"
    />
  )
  return host ? createPortal(canvas, host) : canvas
}
