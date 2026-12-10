// SOURCING: three (WebGLRenderer, OrthographicCamera, PMREMGenerator and its
// RoomEnvironment for the light a metal needs) and three's own readers: GLTFLoader
// (with its meshopt decoder), STLLoader, OBJLoader, PLYLoader. One drawing surface for
// every 3D model on a canvas, laid in the ground's layer (ground-grid.tsx) so a model
// stands on the ground with no tile around it and passes under the navigation and the
// chat box as the ground does. The camera looks straight down at the canvas and has no
// perspective, so a model keeps its place and size exactly as the canvas pans and
// zooms; each model is turned by itself (lib/patch/models). Nothing is drawn until
// something changes: there is no animation loop.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Box3,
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
  Vector3,
  WebGLRenderer,
} from 'three'
import type { BufferGeometry, Object3D, Texture } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { noteModel, useModelSpots } from '@/lib/patch/models'
import type { ModelFormat, ModelSpot } from '@/lib/patch/models'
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

type View = { left: number; top: number; x: number; y: number; zoom: number }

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

/** Read a model file into an object, in the file's own units and place. */
async function read(url: string, format: ModelFormat): Promise<Object3D> {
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

/** The model centred on its middle and sized so it fits inside a ball of radius 1. */
function fitted(object: Object3D): Fitted {
  const model = new Group()
  model.add(object)
  model.updateMatrixWorld(true)
  const box = new Box3().setFromObject(object)
  const ball = box.getBoundingSphere(new Sphere())
  const radius = ball.radius || 1
  object.position.sub(ball.center)
  model.scale.setScalar(1 / radius)
  return {
    model,
    reach: box.getSize(new Vector3()).multiplyScalar(0.5 / radius),
  }
}

function discard(object: Object3D) {
  object.traverse((child) => {
    const part = child as Partial<Mesh>
    part.geometry?.dispose()
    const materials = Array.isArray(part.material)
      ? part.material
      : part.material
        ? [part.material]
        : []
    for (const material of materials) {
      for (const value of Object.values(material))
        if ((value as Texture | undefined)?.isTexture)
          (value as Texture).dispose()
      material.dispose()
    }
  })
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
  private stood = new Map<string, Stood>()
  private read = new Map<string, Promise<Fitted>>()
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

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.toneMapping = NeutralToneMapping
    this.camera.position.z = 20_000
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
    canvas.addEventListener('webglcontextrestored', this.draw)
    this.resize()
  }

  private lost = (event: Event) => event.preventDefault()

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
        spot.format !== stood.spot.format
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
    const turn = new Group()
    const ground = new Mesh(this.shadeShape, this.shadeLook)
    // Behind all of the model; `arrange` puts it under the model's lowest point.
    ground.renderOrder = -1
    place.add(ground, turn)
    place.visible = false
    this.scene.add(place)
    const stood: Stood = { spot, place, turn, ground }
    this.stood.set(key, stood)
    const source = `${spot.format}:${spot.url}`
    let reading = this.read.get(source)
    if (!reading) {
      reading = read(spot.url, spot.format).then(fitted)
      this.read.set(source, reading)
    }
    reading.then(
      ({ model, reach }) => {
        if (this.gone || this.stood.get(key) !== stood) return
        turn.add(model.clone(true))
        stood.reach = reach
        place.visible = true
        noteModel(key, 'ready')
        this.arrange()
      },
      () => {
        // A file that failed is asked for again the next time it is shown.
        this.read.delete(source)
        if (!this.gone && this.stood.get(key) === stood) noteModel(key, 'failed')
      },
    )
  }

  private arrange() {
    const { left, top, x, y, zoom } = this.view
    for (const { spot, place, turn, ground, reach } of this.stood.values()) {
      const half = (spot.size * zoom) / 2
      place.position.set(
        left + x + spot.x * zoom + half,
        -(top + y + spot.y * zoom + half),
        0,
      )
      place.scale.setScalar(half * FILL)
      turn.quaternion.set(...spot.turn)
      if (!reach) continue
      // How wide and how low the turned model comes on the screen: each of its
      // own axes adds its share along the screen's.
      const to = this.turning.makeRotationFromQuaternion(turn.quaternion).elements
      const wide =
        Math.abs(to[0]) * reach.x +
        Math.abs(to[4]) * reach.y +
        Math.abs(to[8]) * reach.z
      const low =
        Math.abs(to[1]) * reach.x +
        Math.abs(to[5]) * reach.y +
        Math.abs(to[9]) * reach.z
      ground.position.set(0, -low - 0.03, -2)
      ground.scale.set(wide * 2.3, wide * 0.5, 1)
    }
    this.draw()
  }

  /** Draw once, on the next frame, however many things asked. */
  draw = () => {
    if (this.frame || this.gone) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      if (!this.gone) this.renderer.render(this.scene, this.camera)
    })
  }

  dispose() {
    this.gone = true
    cancelAnimationFrame(this.frame)
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    this.canvas.removeEventListener('webglcontextrestored', this.draw)
    for (const reading of this.read.values())
      void reading.then(({ model }) => discard(model), () => {})
    this.shadeMap.dispose()
    this.shadeShape.dispose()
    this.shadeLook.dispose()
    this.light.dispose()
    this.renderer.dispose()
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
}: {
  anchor: HTMLElement | null
  x: number
  y: number
  zoom: number
}) {
  const { host, left, top } = useGround(anchor)
  const element = useRef<HTMLCanvasElement>(null)
  const stage = useRef<Stage | null>(null)
  const view = useRef<View>({ left, top, x, y, zoom })

  useEffect(() => {
    const canvas = element.current
    if (!canvas) return
    let made: Stage | undefined
    try {
      made = new Stage(canvas)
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
  }, [anchor, host])

  useEffect(() => {
    view.current = { left, top, x, y, zoom }
    stage.current?.look(view.current)
  }, [left, top, x, y, zoom])

  const canvas = (
    <canvas
      ref={element}
      aria-hidden="true"
      data-slot="ground-models"
      data-shared={host ? '' : undefined}
      className="ground-models"
    />
  )
  return host ? createPortal(canvas, host) : canvas
}
