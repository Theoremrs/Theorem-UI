// SOURCING: three (WebGLRenderer, ShaderMaterial, a bare Camera fed the matrices of
// lib/patch/world), react-dom createPortal. The fragment shader is adapted from CADrs
// `crates/cadrs_app/src/ground_grid.wesl` (netrondev/cadrs at
// ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec, MIT, Copyright (c) 2026 Rouan van der
// Ende): derivative-antialiased lines, a crowding fade as lines close up toward a pixel,
// and a fade with distance and toward grazing. Its step and colours are the ground's own
// (lib/patch/ground and the --td-grid tokens), so the ruling a tilted canvas shows is the
// ruling its plan view shows, lying on the ground and running off to the horizon.
//
// It draws only while the canvas is tilted. In the plan view the CSS ruling
// (ground-grid.tsx) draws the ground, as it always has.
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import {
  Camera,
  Color,
  Mesh,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three'
import { GROUND_MAJOR_EVERY, groundStep } from '@/lib/patch/ground'
import {
  clipProjection,
  worldFrame,
} from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'
import { useGround } from './ground-grid'

const VERTEX = /* glsl */ `
varying vec3 vWorld;
varying vec3 vEye;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec4 eye = viewMatrix * world;
  vWorld = world.xyz;
  vEye = eye.xyz;
  gl_Position = projectionMatrix * eye;
}
`

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vWorld;
varying vec3 vEye;
// World to canvas units: canvas = (world * flip + offset) / zoom.
uniform vec2 uOffset;
uniform float uZoom;
uniform float uMinor;
uniform float uMajor;
uniform float uReach;
uniform vec4 uMinorColour;
uniform vec4 uMajorColour;
uniform vec4 uAxisXColour;
uniform vec4 uAxisYColour;

float cover(float dist, float halfWidth) {
  return clamp(halfWidth + 0.5 - dist, 0.0, 1.0);
}
vec2 crowd(vec2 pxPerCell) {
  return smoothstep(vec2(3.0), vec2(8.0), pxPerCell);
}
vec4 over(vec4 top, vec4 bottom) {
  return top + bottom * (1.0 - top.a);
}

void main() {
  vec2 canvas = (vec2(vWorld.x, -vWorld.y) + uOffset) / uZoom;
  vec2 fw = max(fwidth(canvas), vec2(1e-6));

  float depth = length(vEye);
  float far = 1.0 - smoothstep(uReach * 0.35, uReach, depth);
  vec3 toEye = normalize(-vEye);
  float facing = smoothstep(0.02, 0.16, abs(toEye.z));
  float fade = far * max(facing, 0.1);
  if (fade <= 0.002) discard;

  vec2 dMinor = abs(canvas - round(canvas / uMinor) * uMinor) / fw;
  vec2 cMinor = crowd(vec2(uMinor) / fw);
  float aMinor = max(cover(dMinor.x, 0.5) * cMinor.x, cover(dMinor.y, 0.5) * cMinor.y);

  vec2 dMajor = abs(canvas - round(canvas / uMajor) * uMajor) / fw;
  vec2 cMajor = crowd(vec2(uMajor) / fw);
  float aMajor = max(cover(dMajor.x, 0.5) * cMajor.x, cover(dMajor.y, 0.5) * cMajor.y);

  vec2 dAxis = abs(canvas) / fw;
  float aAxisX = cover(dAxis.y, 0.5);
  float aAxisY = cover(dAxis.x, 0.5);

  vec4 minor = vec4(uMinorColour.rgb, 1.0) * uMinorColour.a * aMinor;
  vec4 major = vec4(uMajorColour.rgb, 1.0) * uMajorColour.a * aMajor;
  vec4 axisX = vec4(uAxisXColour.rgb, 1.0) * uAxisXColour.a * aAxisX;
  vec4 axisY = vec4(uAxisYColour.rgb, 1.0) * uAxisYColour.a * aAxisY;
  vec4 colour = over(axisY, over(axisX, over(major, minor)));
  gl_FragColor = colour * fade;
}
`

/** A CSS colour as linear RGB and alpha, read through the page's own resolver. */
function colourOf(element: Element, token: string): [Color, number] {
  const probe = document.createElement('span')
  probe.style.color = `var(${token})`
  element.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  const parts = resolved.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]
  const [r = 0, g = 0, b = 0, a = 1] = parts
  return [new Color().setRGB(r / 255, g / 255, b / 255, 'srgb'), a]
}

type GridView = {
  camera: WorldCamera
  /** The canvas box, and its corner inside the drawing surface. */
  anchor: HTMLElement
  left: number
  top: number
  /** React Flow's pan and zoom. */
  x: number
  y: number
  zoom: number
}

class GridStage {
  private renderer: WebGLRenderer
  private scene = new Scene()
  private camera = new Camera()
  private material: ShaderMaterial
  private plane: Mesh
  private frame = 0
  private view: GridView | undefined
  private gone = false

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.camera.matrixAutoUpdate = false
    this.camera.matrixWorldAutoUpdate = false
    this.material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      uniforms: {
        uOffset: { value: [0, 0] },
        uZoom: { value: 1 },
        uMinor: { value: 1 },
        uMajor: { value: 10 },
        uReach: { value: 1 },
        uMinorColour: { value: [0, 0, 0, 0] },
        uMajorColour: { value: [0, 0, 0, 0] },
        uAxisXColour: { value: [0, 0, 0, 0] },
        uAxisYColour: { value: [0, 0, 0, 0] },
      },
    })
    this.plane = new Mesh(new PlaneGeometry(1, 1), this.material)
    this.plane.frustumCulled = false
    this.scene.add(this.plane)
    this.recolour()
  }

  /** Take the ruling's colours from the page, for the colour mode it is in now. */
  recolour() {
    const scope = this.canvas.parentElement ?? document.documentElement
    const set = (name: string, token: string) => {
      const [colour, alpha] = colourOf(scope, token)
      colour.convertSRGBToLinear()
      this.material.uniforms[name]!.value = [colour.r, colour.g, colour.b, alpha]
    }
    set('uMinorColour', '--td-grid')
    set('uMajorColour', '--td-grid-major')
    set('uAxisXColour', '--td-axis-x')
    set('uAxisYColour', '--td-axis-y')
    this.draw()
  }

  look(view: GridView) {
    this.view = view
    this.draw()
  }

  private draw = () => {
    if (this.frame || this.gone) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      if (!this.gone) this.render()
    })
  }

  private render() {
    const view = this.view
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    if (!view || !width || !height) return
    this.renderer.setSize(width, height, false)
    const box = {
      width: view.anchor.clientWidth,
      height: view.anchor.clientHeight,
    }
    const world = worldFrame(view.camera, box)
    const clip = clipProjection(
      world,
      { width, height },
      { x: view.left + box.width / 2, y: view.top + box.height / 2 },
    )
    this.camera.projectionMatrix.fromArray(Array.from(clip))
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert()
    this.camera.matrixWorldInverse.fromArray(Array.from(world.view))
    this.camera.matrixWorld.copy(this.camera.matrixWorldInverse).invert()
    // A plane wide enough to reach the horizon at the lowest eye.
    const reach = world.distance * 60
    this.plane.scale.set(reach * 2, reach * 2, 1)
    this.plane.updateMatrixWorld(true)
    const step = groundStep(view.zoom)
    const u = this.material.uniforms
    // canvas = (box - pan) / zoom, and box = (world.x + W/2, H/2 - world.y).
    u.uOffset!.value = [box.width / 2 - view.x, box.height / 2 - view.y]
    u.uZoom!.value = view.zoom
    u.uMinor!.value = step
    u.uMajor!.value = step * GROUND_MAJOR_EVERY
    u.uReach!.value = reach
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.gone = true
    cancelAnimationFrame(this.frame)
    this.plane.geometry.dispose()
    this.material.dispose()
    this.renderer.dispose()
  }
}

/** The ruled ground of a tilted canvas, in the ground's layer. */
export default function WorldGrid({
  anchor,
  camera,
  x,
  y,
  zoom,
}: {
  anchor: HTMLElement | null
  camera: WorldCamera
  x: number
  y: number
  zoom: number
}) {
  const { host, left, top } = useGround(anchor)
  const element = useRef<HTMLCanvasElement>(null)
  const stage = useRef<GridStage | null>(null)
  const view = useRef<GridView | undefined>(undefined)

  useEffect(() => {
    const canvas = element.current
    if (!canvas) return
    let made: GridStage | undefined
    try {
      made = new GridStage(canvas)
    } catch {
      // No WebGL here: the tilted canvas shows its plain ground.
    }
    stage.current = made ?? null
    if (view.current) made?.look(view.current)
    const sizes = new ResizeObserver(() => view.current && made?.look(view.current))
    sizes.observe(canvas)
    // The colour mode is a class on the root.
    const modes = new MutationObserver(() => made?.recolour())
    modes.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    })
    return () => {
      sizes.disconnect()
      modes.disconnect()
      made?.dispose()
      stage.current = null
    }
  }, [anchor, host])

  useEffect(() => {
    if (!anchor) return
    view.current = {
      camera,
      anchor,
      left,
      top,
      x,
      y,
      zoom,
    }
    stage.current?.look(view.current)
  }, [anchor, camera, left, top, x, y, zoom])

  const canvas = (
    <canvas
      ref={element}
      aria-hidden="true"
      data-slot="ground-world-grid"
      data-shared={host ? '' : undefined}
      className="ground-models"
    />
  )
  return host ? createPortal(canvas, host) : canvas
}
