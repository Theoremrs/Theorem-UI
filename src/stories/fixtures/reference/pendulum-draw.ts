// SOURCING: the pendulum's own model (`./pendulum-scene.ts`: where a support
// stands, where a rod hangs, how long it is) and the annotation layer's anchor
// vocabulary. The picture is a technical drawing of a physical scene: a beam with
// the points a rod may take, a gate line each bob crosses, the arc it has
// travelled, the rod, the bob, and an anchor per thing a note can be about.
//
// What is drawn is what the RUN shows: every bob's place comes from an
// observation, and a gate's ticks are the crossings those observations made. The
// picture never advances anything.
import type { AnchorStore, Box } from '@/lib/blocks/annotate'
import { objectAnchor } from '@/lib/blocks/sdk/adapters/contract'
import type { StageSize } from '@/lib/blocks/ui'
import type { Point } from '@/lib/blocks/sdk/mass'
import { BOB_RADIUS } from './pendulum-scene'
import type { Crossing } from './pendulum-measure'
import type { SceneTokens } from './scene-tokens'

/** A place in the workspace, in metres: `y` grows up. */
export type Place = Point

/** The most metres the picture frames, against the stage's shorter side. */
export const PENDULUM_VIEW = 4.6

/** Roughly where the scene's mass is, so the picture is framed on the scene. */
export const SCENE_FOCUS: Place = { x: 1.1, y: 1.4 }

/** Where a metre is on the stage, and back. `y` grows up in the model. */
export interface PendulumMapper {
  scale: number
  /** Where the workspace's origin is drawn. */
  origin: Place
  toScreen: (point: Place) => Place
  toWorld: (point: Place) => Place
}

export function pendulumMapper(
  width: number,
  height: number,
  focus: Place = SCENE_FOCUS,
): PendulumMapper {
  const room = Math.min(width, height)
  const scale = Math.max(1, (room * 0.88) / PENDULUM_VIEW)
  const origin: Place = {
    x: width / 2 - focus.x * scale,
    y: Math.max(96, height * 0.16) + focus.y * scale,
  }
  return {
    scale,
    origin,
    toScreen: (point) => ({
      x: origin.x + point.x * scale,
      y: origin.y - point.y * scale,
    }),
    toWorld: (point) => ({
      x: (point.x - origin.x) / scale,
      y: (origin.y - point.y) / scale,
    }),
  }
}

/** A support as the picture draws it, and the state of each of its points. */
export interface SupportDraw {
  id: string
  at: Place
  span: number
  points: ReadonlyArray<{
    port: string
    at: Place
    /** Whether a rod already hangs from it. */
    taken: boolean
    /**
     * Whether it is offered right now: a hand carrying an arm reveals the free
     * points, and reveals nothing else.
     */
    offered: boolean
  }>
}

/** One pendulum as the picture draws it. */
export interface ArmDraw {
  /** The bob's identity, and the rod's: what its anchors are named by. */
  bobId: string
  rodId: string
  /** Where the run shows the bob, or where a hand holds it. */
  bob: Place
  pivot: Place
  length: number
  /** Where it has been, oldest first: the run's own observations. */
  trail: ReadonlyArray<Place>
  /** The passes through its gate, oldest first. */
  crossings: ReadonlyArray<Crossing>
  /** Whether a hand is on it, and whether the person picked it out. */
  held: boolean
  selected: boolean
  /** Whether the swing is inside what the small-angle formula assumes. */
  small: boolean
}

/** What the picture is of, now. */
export interface PendulumView {
  supports: ReadonlyArray<SupportDraw>
  arms: ReadonlyArray<ArmDraw>
  /** The arm a hand is carrying to a support, if any. */
  carrying?: { at: Place; length: number }
  /** The rod whose two ends a person has selected, and where they are. */
  ends?: { from: Place; to: Place }
  tokens: SceneTokens
}

const boxAt = (mapper: PendulumMapper, point: Place, radius = 0): Box => {
  const at = mapper.toScreen(point)
  return {
    x: at.x - radius,
    y: at.y - radius,
    width: radius * 2,
    height: radius * 2,
  }
}

const dot = (
  context: CanvasRenderingContext2D,
  at: Place,
  radius: number,
  fill: string,
) => {
  context.beginPath()
  context.arc(at.x, at.y, radius, 0, Math.PI * 2)
  context.fillStyle = fill
  context.fill()
}

/**
 * Everything the stage draws, and the anchors for what it can be asked about.
 * Each object's anchor is `object:<id>` — the name every renderer and every
 * annotation uses — so a note about the bob is about the bob after any move, and
 * a gate is `gate:<bob>`: the line, not the object, is what a period is about.
 */
export function drawPendulum(
  context: CanvasRenderingContext2D,
  size: StageSize,
  view: PendulumView,
  anchors: AnchorStore,
): void {
  const { width, height } = size
  if (width < 8 || height < 8) return
  const mapper = pendulumMapper(width, height)
  const tokens = view.tokens

  context.clearRect(0, 0, width, height)
  context.fillStyle = tokens.background
  context.fillRect(0, 0, width, height)

  // The supports: a beam, and the points a rod may take.
  for (const support of view.supports) {
    const at = mapper.toScreen(support.at)
    const half = (support.span / 2) * mapper.scale
    context.strokeStyle = tokens.ink
    context.lineWidth = 3
    context.beginPath()
    context.moveTo(at.x - half, at.y)
    context.lineTo(at.x + half, at.y)
    // The beam's two hangers, so it reads as something built rather than a line.
    context.moveTo(at.x - half, at.y)
    context.lineTo(at.x - half, at.y - 14)
    context.moveTo(at.x + half, at.y)
    context.lineTo(at.x + half, at.y - 14)
    context.stroke()
    for (const point of support.points) {
      const screen = mapper.toScreen(point.at)
      if (point.offered) {
        // A point a hand may take: a ring, and the reason it cannot when taken.
        context.strokeStyle = point.taken ? tokens.quiet : tokens.accent
        context.lineWidth = point.taken ? 1.5 : 2.5
        context.beginPath()
        context.arc(screen.x, screen.y, 13, 0, Math.PI * 2)
        context.stroke()
      }
      dot(
        context,
        screen,
        point.taken ? 4 : 3,
        point.taken ? tokens.muted : tokens.ink,
      )
    }
    anchors.set(objectAnchor(support.id), {
      box: {
        x: at.x - half,
        y: at.y - 14,
        width: half * 2,
        height: 20,
      },
      visible: true,
    })
    // The points themselves, for a view that points at one.
    for (const point of support.points)
      anchors.set(`${objectAnchor(support.id)}#${point.port}`, {
        box: boxAt(mapper, point.at, 14),
        visible: true,
      })
  }

  for (const arm of view.arms) {
    const pivot = mapper.toScreen(arm.pivot)
    const bob = mapper.toScreen(arm.bob)

    // The gate: the line straight down from the pivot, which a bob crosses twice
    // a swing. It is drawn as an instrument, so it is visible before it is used.
    context.save()
    context.setLineDash([2, 7])
    context.strokeStyle = arm.small ? tokens.line : tokens.quiet
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(pivot.x, pivot.y)
    context.lineTo(pivot.x, pivot.y + arm.length * mapper.scale * 1.12)
    context.stroke()
    context.restore()

    // The arc the bob may swing on: the rod's own reach.
    context.save()
    context.setLineDash([4, 9])
    context.strokeStyle = tokens.line
    context.lineWidth = 1
    context.beginPath()
    context.arc(
      pivot.x,
      pivot.y,
      arm.length * mapper.scale,
      Math.PI * 0.06,
      Math.PI * 0.94,
    )
    context.stroke()
    context.restore()

    // The passes: a tick on the gate where each crossing happened, fading back.
    const last = arm.crossings.at(-1)?.time
    arm.crossings.forEach((crossing, index) => {
      const age = last === undefined ? 1 : 1 - (last - crossing.time) / 12
      const at = mapper.toScreen({
        x: arm.pivot.x,
        y: arm.pivot.y - arm.length * Math.cos(crossing.amplitude),
      })
      context.globalAlpha = Math.max(0.18, Math.min(1, age))
      context.strokeStyle = tokens.accent
      context.lineWidth = 2
      context.beginPath()
      context.moveTo(at.x - 7, at.y)
      context.lineTo(at.x + 7, at.y)
      context.stroke()
      // A tick is where the swing went through; the newest is the one a period
      // is measured to.
      if (index === arm.crossings.length - 1)
        anchors.set(`gate:${arm.bobId}`, {
          box: { x: at.x - 14, y: at.y - 10, width: 28, height: 20 },
          visible: true,
        })
    })
    context.globalAlpha = 1
    if (arm.crossings.length === 0)
      anchors.set(`gate:${arm.bobId}`, {
        box: {
          x: pivot.x - 14,
          y: pivot.y + arm.length * mapper.scale - 10,
          width: 28,
          height: 20,
        },
        visible: true,
      })

    // Where it has been: the run's observations, fading back.
    const trail = arm.trail.map((point) => mapper.toScreen(point))
    trail.forEach((at, index) => {
      context.globalAlpha =
        0.08 + 0.42 * (index / Math.max(1, trail.length - 1))
      dot(context, at, 1.8, tokens.accent)
    })
    context.globalAlpha = 1

    // The rod, and the bob at its end.
    context.strokeStyle = arm.selected ? tokens.ink : tokens.muted
    context.lineWidth = arm.selected ? 3 : 2
    context.beginPath()
    context.moveTo(pivot.x, pivot.y)
    context.lineTo(bob.x, bob.y)
    context.stroke()

    // The angle from straight down, as a thin arc at the pivot.
    const across = arm.bob.x - arm.pivot.x
    const down = arm.pivot.y - arm.bob.y
    const angle = Math.atan2(across, down)
    context.strokeStyle = tokens.quiet
    context.lineWidth = 1.4
    context.beginPath()
    context.arc(
      pivot.x,
      pivot.y,
      40,
      Math.PI / 2,
      Math.PI / 2 - angle,
      angle > 0,
    )
    context.stroke()

    const radius = Math.max(10, BOB_RADIUS * mapper.scale * 1.4)
    if (arm.held) {
      // A hand is on it: a ring that says so, and nothing else changes.
      context.strokeStyle = tokens.accent
      context.lineWidth = 2
      context.beginPath()
      context.arc(bob.x, bob.y, radius + 7, 0, Math.PI * 2)
      context.stroke()
    }
    dot(context, bob, radius, tokens.accent)
    context.strokeStyle = tokens.background
    context.lineWidth = 2.5
    context.beginPath()
    context.arc(bob.x, bob.y, radius, 0, Math.PI * 2)
    context.stroke()
    anchors.set(objectAnchor(arm.bobId), {
      box: boxAt(mapper, arm.bob, radius),
      visible: true,
    })
    anchors.set(objectAnchor(arm.rodId), {
      box: {
        x: (pivot.x + bob.x) / 2 - 12,
        y: (pivot.y + bob.y) / 2 - 12,
        width: 24,
        height: 24,
      },
      visible: true,
    })
  }

  // A rod a person has selected shows its two ends, which are what an edit takes.
  if (view.ends) {
    for (const end of [view.ends.from, view.ends.to]) {
      const at = mapper.toScreen(end)
      context.strokeStyle = tokens.ink
      context.fillStyle = tokens.background
      context.lineWidth = 1.6
      context.beginPath()
      context.arc(at.x, at.y, 7, 0, Math.PI * 2)
      context.fill()
      context.stroke()
    }
  }

  // The arm a hand is carrying, at the pointer: what it would be if it landed.
  if (view.carrying) {
    const held = mapper.toScreen(view.carrying.at)
    context.globalAlpha = 0.7
    context.strokeStyle = tokens.accent
    context.lineWidth = 2
    context.beginPath()
    context.moveTo(held.x, held.y)
    context.lineTo(held.x, held.y + view.carrying.length * mapper.scale)
    context.stroke()
    dot(
      context,
      { x: held.x, y: held.y + view.carrying.length * mapper.scale },
      Math.max(8, BOB_RADIUS * mapper.scale),
      tokens.accent,
    )
    context.globalAlpha = 1
  }

  anchors.commit()
}
