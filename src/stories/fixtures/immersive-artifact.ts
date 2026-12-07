// SOURCING: none: the reference scene of the Immersive Artifact Framework's
// first object (PLAN-IMMERSIVE-ARTIFACT-FRAMEWORK-1.0.md, WP2 exit): a mass in a
// 10 m workspace that a person drags, nudges with the arrow keys and asks an
// agent to move — three ways to ONE semantic operation. Plain data and plain
// functions, so a story can draw it and a test can drive it without a DOM of its
// own.
//
// The scene owns the view's own conventions here and nowhere else: how many
// pixels a metre is, where the workspace's origin is drawn, and what a pointer
// over the surface means in metres.
import {
  MASS_BOUNDS,
  MASS_DEFINITION,
  MASS_MOVE,
  massMove,
} from '@/lib/blocks/sdk/mass'
import type { MassState, Point } from '@/lib/blocks/sdk/mass'
import { Construction } from '@/lib/blocks/sdk/construction'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Drag, Keys } from '@/lib/blocks/sdk/input'
import type { AnyDefinition, DefinitionRef } from '@/lib/blocks/sdk/types'

/** The one object a scene holds, as it starts. */
export interface SceneObject {
  id: string
  definition: DefinitionRef
  args?: Point
}

/** A scene: what it is made of, and how its view reads a pointer and draws a mass. */
export interface ImmersiveScene {
  title: string
  definitions: ReadonlyArray<AnyDefinition>
  objects: ReadonlyArray<SceneObject>
  /** Screen pixels one metre is drawn at. */
  scale: number
  /** The radius a mass is drawn and grabbed at, in pixels. */
  radius: number
  /** Where a mass is drawn, from the surface's own box. */
  drawn: (
    state: MassState,
    box: { width: number; height: number },
  ) => { cx: number; cy: number; r: number }
  /** The place a pointer over the surface names, in metres from the workspace's origin. */
  toArgs: (pointer: { x: number; y: number }, box: DOMRect) => Point
  /** Whether a pointer is on a mass: the hit test, with its tolerance in metres. */
  grab: (state: MassState, at: Point) => boolean
  /** What one arrow press is worth, and what a modified one is. */
  step: number
  coarse: number
}

const MASS: DefinitionRef = {
  id: MASS_DEFINITION.id,
  version: MASS_DEFINITION.version,
}

/** Screen pixels one metre is drawn at. */
export const SCENE_SCALE = 100

/** The radius a mass is drawn and grabbed at, in pixels. */
export const SCENE_RADIUS = 12

/** The reference scene: one mass at the workspace's origin. */
export const MASS_SCENE: ImmersiveScene = {
  title: 'A mass you can move',
  definitions: [MASS_DEFINITION],
  objects: [{ id: 'mass/a', definition: MASS, args: { x: 0, y: 0 } }],
  scale: SCENE_SCALE,
  radius: SCENE_RADIUS,
  step: 0.1,
  coarse: 1,
  drawn: (state, box) => ({
    cx: box.width / 2 + state.position.x * SCENE_SCALE,
    // The workspace's y grows up; the page's grows down.
    cy: box.height / 2 - state.position.y * SCENE_SCALE,
    r: SCENE_RADIUS,
  }),
  toArgs: (pointer, box) => ({
    x: (pointer.x - box.left - box.width / 2) / SCENE_SCALE,
    // The page's y grows down; the workspace's grows up.
    y: -(pointer.y - box.top - box.height / 2) / SCENE_SCALE,
  }),
  grab: (state, at) => {
    const dx = (at.x - state.position.x) * SCENE_SCALE
    const dy = (at.y - state.position.y) * SCENE_SCALE
    return Math.hypot(dx, dy) <= SCENE_RADIUS
  },
}

/** A scene as a construction, with the drag and the keys its surface binds. */
export interface RunningScene {
  scene: ImmersiveScene
  construction: Construction
  /** The object every act on this scene reaches, by identity. */
  id: string
  /** Binds a pointer drag on `surface`. */
  drag: (surface: HTMLElement, view?: Window) => Drag
  /** Binds the arrow keys for the mass. */
  keys: (view?: Window) => Keys
  /** Where the mass is now. */
  state: () => MassState
}

/** Starts the scene: one construction, its objects, and the one operation they offer. */
export function startScene(
  given: {
    /** The artifact revision its calls keep their results under. */
    source?: { documentId: string; position: string; contentDigest: string }
    scene?: ImmersiveScene
  } = {},
): RunningScene {
  const scene = given.scene ?? MASS_SCENE
  const id = scene.objects[0]!.id
  const construction = new Construction({
    definitions: scene.definitions,
    source: {
      kind: 'document',
      documentId: given.source?.documentId ?? 'immersive-mass',
      position: given.source?.position ?? '1',
      contentDigest: given.source?.contentDigest ?? 'sha256:immersive-mass',
    },
  })
  construction.define(massMove)
  for (const object of scene.objects) construction.instantiate(object)
  const state = () => construction.state(id) as MassState
  return {
    scene,
    construction,
    id,
    state,
    drag: (surface, view) =>
      attachDrag<Point>({
        construction,
        operation: MASS_MOVE,
        target: id,
        surface,
        toArgs: (pointer, where) => scene.toArgs(pointer, where.box),
        grab: (at, held) => scene.grab(held as MassState, at),
        ...(view && { view }),
      }),
    keys: (view) =>
      attachNudge({
        construction,
        operation: MASS_MOVE,
        target: id,
        step: scene.step,
        coarse: scene.coarse,
        // A key moves the mass from where it is: the domain's rule, not the key's.
        argsFor: (held, delta) => {
          const position = (held as MassState).position
          return { x: position.x + delta.x, y: position.y + delta.y }
        },
        ...(view && { view }),
      }),
  }
}

/** The workspace's bound, for a story to draw or a control to respect. */
export const SCENE_BOUNDS = MASS_BOUNDS
