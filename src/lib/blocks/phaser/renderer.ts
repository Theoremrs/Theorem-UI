// SOURCING: phaser@4.2.1 — a real game engine drawing the same projection three
// does, without depending on three. It is the second renderer over one
// interface (TR-11): the same object identities, the same anchors, the same
// resize that keeps its scene, so a component shown in one renderer is shown in
// the other without its identity or its operations changing.
//
// Phaser reads the DOM as it loads, so the library is loaded when a renderer is
// made rather than when this module is imported.
import type * as PhaserLib from 'phaser'
import { anchorStore } from '@theorem/annotate'
import type { AnchorStore } from '@theorem/annotate'
import type { EngineRef } from '@theorem/runtime'
import {
  ADAPTER_SCHEMA,
  objectAnchor,
  refusalReason,
  refuse,
  requireCapability,
} from '@theorem/sdk'
import type {
  AdapterLimits,
  MassState,
  ModelView,
  ObjectRef,
  Point,
  RendererAdapter,
} from '@theorem/sdk'
import { gameSurface, loadPhaser } from './game'
import type { GameSurface, PhaserKind, PhaserNamespace } from './game'

type RendererHealth = RendererAdapter['health']
type RendererRecovery = Awaited<ReturnType<RendererAdapter['rebuild']>>

/** What a static export of a renderer cannot carry (TR-13). */
const RENDER_LIMITS: AdapterLimits = {
  staticExport:
    'A picture carries no camera, no anchors and no picking. A reopened artifact draws again from the model, never from the frame it exported.',
  sessionOnly: ['x-resize', 'x-anchors', 'x-pick'],
}

/**
 * What a Phaser object can do that this adapter needs: be moved.
 */
export type PhaserDrawable = PhaserLib.GameObjects.GameObject &
  PhaserLib.GameObjects.Components.Transform

/**
 * What a Phaser renderer draws one object as. It is the same projection three's
 * shapes describe — where its state puts it, and how big it is — with the
 * factory taking the scene the object is made in, because Phaser builds a game
 * object into one.
 */
export interface PhaserShape {
  at: (state: unknown) => Point
  radius: number
  make: (scene: PhaserLib.Scene, object: ObjectRef) => PhaserDrawable
}

/**
 * What a Phaser renderer keeps: the same three capabilities three keeps, and for
 * the same reason — it is a renderer, so it resumes nothing.
 */
export const PHASER_CAPABILITIES = ['x-resize', 'x-anchors', 'x-pick'] as const

/** The presentation engine a Phaser renderer is, as a run would name it. */
export const PHASER_ENGINE: EngineRef = {
  kind: 'theorem.phaser',
  version: '1',
  adapter: { schema: ADAPTER_SCHEMA, version: '1' },
  observation: { schema: 'theorem.render-projection/1', version: '1' },
  capabilities: [...PHASER_CAPABILITIES],
}

/**
 * The reference object drawn by Phaser: a disc where its state says it is, in the
 * colour the page draws it in — a renderer has no opinion about colour.
 */
export const phaserDisc = (color: number): PhaserShape =>
  phaserShape({ at: (state) => (state as MassState).position, color })

/**
 * A shape from a definition's own geometry: where its state puts it, how big it
 * is, and the colour the page draws it in. A definition with no shape is
 * refused by `present`, never drawn as something else.
 */
export const phaserShape = (given: {
  at: (state: unknown) => Point
  /** How far it is drawn from its centre, in metres. Default: a quarter metre. */
  radius?: number
  color: number
}): PhaserShape => ({
  at: given.at,
  radius: given.radius ?? 0.25,
  make: (scene) => scene.add.circle(0, 0, given.radius ?? 0.25, given.color),
})

/** The reference disc in white, for a dark surface. */
export const phaserMass: PhaserShape = phaserDisc(0xffffff)

/** The key the one scene this renderer owns is known by. */
const STAGE = 'theorem-adapter-stage'

/** Where one object is drawn, and how big: what a projection is made from. */
interface Shown {
  object: ObjectRef
  at: Point
  radius: number
}

/** The pixels Phaser draws through, as this adapter needs them. */
type Pixels = GameSurface

/**
 * A Phaser game over a model (TR-11/13): one game, one scene, one 2D camera and
 * one game object per durable identity, kept for as long as the renderer lives.
 */
class PhaserRenderer implements RendererAdapter {
  readonly engine = PHASER_ENGINE
  readonly limits = RENDER_LIMITS
  readonly id = `phaser-${Math.random().toString(36).slice(2, 10)}`
  readonly anchors: AnchorStore = anchorStore()
  private readonly shapes: Record<string, PhaserShape>
  /** How tall the workspace is drawn, in metres: the framing a resize keeps. */
  private readonly height: number
  private game: Pixels
  private scene: PhaserLib.Scene
  private camera: PhaserLib.Cameras.Scene2D.Camera
  private readonly reopen: () => Promise<{
    game: Pixels
    scene: PhaserLib.Scene
    camera: PhaserLib.Cameras.Scene2D.Camera
  }>
  private readonly nodes = new Map<
    string,
    { object: ObjectRef; node: PhaserDrawable }
  >()
  private shown: Array<Shown> = []
  private anchored = new Set<string>()
  private size = { width: 0, height: 0 }
  private host: HTMLElement | undefined
  private root: HTMLDivElement | undefined
  private surfaceHealth: RendererHealth = 'live'
  private lost: (() => void) | undefined
  private disposed = false

  constructor(given: {
    shapes: Record<string, PhaserShape>
    height: number
    game: Pixels
    scene: PhaserLib.Scene
    camera: PhaserLib.Cameras.Scene2D.Camera
    /** A second game, made the way the first one was: what a lost context needs. */
    reopen: () => Promise<{
      game: Pixels
      scene: PhaserLib.Scene
      camera: PhaserLib.Cameras.Scene2D.Camera
    }>
  }) {
    this.shapes = given.shapes
    this.height = given.height
    this.game = given.game
    this.scene = given.scene
    this.camera = given.camera
    this.reopen = given.reopen
  }

  /** Whether its surface still holds its context. */
  get health(): RendererHealth {
    return this.surfaceHealth
  }

  mount(host: HTMLElement): void {
    if (this.root) return
    this.host = host
    const canvas = this.game.canvas
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;touch-action:none'
    canvas.setAttribute('aria-hidden', 'true')
    const root = document.createElement('div')
    root.className = 'theorem-adapter-surface'
    root.style.cssText =
      'position:relative;width:100%;height:100%;overflow:hidden'
    root.append(canvas)
    host.append(root)
    this.root = root
    // A context the page lost is the surface's: the game above it can be made
    // again from the model, which the renderer never owned.
    this.lost = () => {
      this.surfaceHealth = 'lost'
    }
    canvas.addEventListener('webglcontextlost', this.lost)
    if (host.clientWidth > 0 && host.clientHeight > 0)
      this.resize(host.clientWidth, host.clientHeight)
  }

  resize(width: number, height: number): void {
    requireCapability(this.engine, 'x-resize')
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
    this.game.scale.resize(width, height)
    // The scene is untouched: the camera's own size and scale follow the
    // surface, and it is framed in metres, so a resize never rescales what is
    // drawn.
    this.camera.setSize(width, height)
    this.camera.setZoom(height / this.height)
    this.camera.centerOn(0, 0)
    this.project()
  }

  present(view: ModelView): void {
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
        held = { object: ref, node: shape.make(this.scene, ref) }
        held.node.name = objectAnchor(instance.id)
        this.nodes.set(instance.id, held)
      }
      held.object = ref
      const at = shape.at(instance.state)
      // The page's y grows down and the workspace's grows up: the scene is drawn
      // in the workspace's frame and the camera does the turning.
      held.node.setPosition(at.x, -at.y)
      shown.push({ object: ref, at, radius: shape.radius })
      seen.add(instance.id)
    }
    for (const [id, held] of this.nodes)
      if (!seen.has(id)) {
        held.node.destroy()
        this.nodes.delete(id)
      }
    this.shown = shown
    this.project()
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
   * Builds the game again from the model: a lost context cannot be given back,
   * so a renderer that lost one makes a new game in the host it was mounted in,
   * draws the model as it now stands, and says what it did. A rebuild it cannot
   * make answers with the failure instead of starting over silently.
   */
  async rebuild(view: ModelView): Promise<RendererRecovery> {
    if (this.disposed)
      return {
        status: 'failed',
        rebuilt: false,
        reason: {
          code: 'disposed',
          message:
            'This renderer was taken down; a page that lost it mounts a new one.',
        },
      }
    if (this.surfaceHealth === 'live') return { status: 'live', rebuilt: false }
    const host = this.host
    if (!host)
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
      this.teardownSurface()
      const opened = await this.reopen()
      this.game = opened.game
      this.scene = opened.scene
      this.camera = opened.camera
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
    this.teardownSurface()
    this.shown = []
    if (this.disposed) return
    this.disposed = true
  }

  /** Takes the game and what it drew down, keeping the host it was mounted in. */
  private teardownSurface(): void {
    if (this.lost)
      this.game.canvas.removeEventListener('webglcontextlost', this.lost)
    this.lost = undefined
    for (const held of this.nodes.values()) held.node.destroy()
    this.nodes.clear()
    for (const id of this.anchored) this.anchors.set(id, undefined)
    this.anchored.clear()
    this.anchors.commit()
    this.game.destroy()
    this.root?.remove()
    this.root = undefined
  }

  /**
   * Where each object it draws is now on screen, by its own identity: the
   * camera's frame and zoom, asked of the camera rather than computed beside it.
   */
  private project(): void {
    requireCapability(this.engine, 'x-anchors')
    if (this.size.width === 0 || this.size.height === 0) return
    const { zoom, scrollX, scrollY } = this.camera
    const written = new Set<string>()
    for (const shown of this.shown) {
      const centre = {
        x: shown.at.x * zoom - scrollX,
        y: -shown.at.y * zoom - scrollY,
      }
      const radius = shown.radius * Math.abs(zoom)
      const box = {
        x: centre.x - radius,
        y: centre.y - radius,
        width: radius * 2,
        height: radius * 2,
      }
      const visible =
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

/**
 * A Phaser renderer over a model. The game is made and booted here, so a caller
 * mounts a renderer whose scene already exists rather than one that will.
 */
export async function phaserRenderer(given: {
  shapes: Record<string, PhaserShape>
  /** How tall the workspace is drawn, in metres. Default: 24, which holds the 10 m workspace. */
  height?: number
  /**
   * Which of Phaser's renderers the host wants: `AUTO` (or `CANVAS`/`WEBGL`) on a
   * page, `HEADLESS` where there are no pixels to draw into. Default: `AUTO`.
   */
  renderer?: PhaserKind
  /** The Phaser module, when the host already has one. Default: loaded here. */
  phaser?: PhaserNamespace
  /**
   * What the surface clears to. `'transparent'` — the default — lets the page
   * show through, which is what a scene drawn inside a workspace wants; a colour
   * gives it a surface of its own.
   */
  clear?: 'transparent' | string
}): Promise<RendererAdapter> {
  const Phaser = given.phaser ?? (await loadPhaser())
  const height = given.height ?? 24
  const kind = given.renderer ?? 'AUTO'
  const clear = given.clear ?? 'transparent'
  const transparent = clear === 'transparent'
  const background = transparent ? 'rgba(0,0,0,0)' : clear
  /** A game with one scene, booted; the second call makes the second game. */
  const open = async (): Promise<Open> => {
    let booted: () => void = () => {}
    const up = new Promise<void>((done) => {
      booted = done
    })
    class Stage extends Phaser.Scene {
      constructor() {
        super({ key: STAGE })
      }
      create(): void {
        this.cameras.main.setBackgroundColor(background)
        booted()
      }
    }
    const game = new Phaser.Game({
      type: Phaser[kind],
      width: 1,
      height: 1,
      scene: [Stage],
      banner: false,
      audio: { noAudio: true },
      backgroundColor: background,
      render: { transparent },
      // A headless host has no canvas to decode the texture manager's own
      // placeholder images into, and asking it to try only produces a failed
      // decode per image. A game with pixels keeps them.
      ...(kind === 'HEADLESS' && {
        defaultImage: null,
        missingImage: null,
        whiteImage: null,
      }),
    })
    await Promise.race([
      up,
      new Promise<never>((_done, fail) =>
        setTimeout(
          () =>
            fail(
              refuse('boot-timeout', 'Phaser did not boot a scene in time.'),
            ),
          10_000,
        ),
      ),
    ])
    const scene: PhaserLib.Scene | undefined = game.scene.getScene(STAGE)
    // Phaser types a scene as booted once the game is; a boot that failed reads as
    // nothing.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!scene)
      throw refuse(
        'boot-failed',
        'Phaser booted without the scene it was given.',
      )
    return {
      game: gameSurface(game, Phaser),
      scene,
      camera: scene.cameras.main,
    }
  }
  const first = await open()
  return new PhaserRenderer({
    shapes: given.shapes,
    height,
    game: first.game,
    scene: first.scene,
    camera: first.camera,
    reopen: open,
  })
}

/** One booted game, as this renderer keeps it: its pixels, its scene, its camera. */
interface Open {
  game: Pixels
  scene: PhaserLib.Scene
  camera: PhaserLib.Cameras.Scene2D.Camera
}
