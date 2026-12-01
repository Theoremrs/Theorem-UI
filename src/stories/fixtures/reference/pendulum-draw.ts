// SOURCING: the pendulum's own model (`./pendulum-scene.ts`: where the pivot is,
// how the bob hangs, the angle it is at) and the annotation layer's anchor
// vocabulary. The picture is a technical drawing of a physical scene: a bracket,
// a rod, a bob, the arc it has travelled, and an anchor per thing a note can be
// about.
import type { AnchorStore, Box } from '@/lib/blocks/annotate'
import type { StageSize } from '@/lib/blocks/ui'
import { angleOf, PIVOT } from './pendulum-scene'
import type { SceneTokens } from './scene-tokens'

/** A place in the workspace, in metres: `y` grows up. */
export interface Place {
  x: number
  y: number
}

/** What the picture is of, now. */
export interface PendulumView {
  /** Where the world shows the bob, in metres. */
  bob: Place
  /** The length it hangs at, in metres. */
  length: number
  /** Where it has been, oldest first: the run's own observations. */
  trail: ReadonlyArray<Place>
  tokens: SceneTokens
}

/** Metres across the stage's shorter side. */
export const PENDULUM_VIEW = 3.4

/** Where a metre is on the stage, and back. `y` grows up in the model. */
export interface PendulumMapper {
  scale: number
  /** Where the workspace's origin is drawn. */
  origin: Place
  toScreen: (point: Place) => Place
  toWorld: (point: Place) => Place
}

export function pendulumMapper(width: number, height: number): PendulumMapper {
  const room = Math.min(width, height)
  const scale = Math.max(1, (room - 72) / PENDULUM_VIEW)
  // The pivot sits high: a pendulum hangs, and what it hangs into is the page.
  const origin: Place = { x: width / 2, y: Math.max(120, height * 0.62) }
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

const boxAt = (mapper: PendulumMapper, point: Place, radius = 0): Box => {
  const at = mapper.toScreen(point)
  return {
    x: at.x - radius,
    y: at.y - radius,
    width: radius * 2,
    height: radius * 2,
  }
}

/**
 * Everything the stage draws, and the anchors for what it can be asked about:
 * the bob, the pivot it hangs from, and the rod between them.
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

  const pivot = mapper.toScreen(PIVOT)
  const px = pivot.x
  const py = pivot.y

  // The arc the bob may swing on: the rod's own reach, drawn as a guide.
  context.save()
  context.setLineDash([4, 8])
  context.strokeStyle = tokens.line
  context.lineWidth = 1
  context.beginPath()
  context.arc(
    px,
    py,
    view.length * mapper.scale,
    Math.PI * 0.08,
    Math.PI * 0.92,
  )
  context.stroke()
  context.restore()

  // Where it has been: the run's observations, fading back.
  const trail = view.trail.map((point) => mapper.toScreen(point))
  trail.forEach((at, index) => {
    context.globalAlpha = 0.1 + 0.5 * (index / Math.max(1, trail.length - 1))
    context.beginPath()
    context.arc(at.x, at.y, 1.8, 0, Math.PI * 2)
    context.fillStyle = tokens.accent
    context.fill()
  })
  context.globalAlpha = 1

  // The bracket the rod hangs from, and the floor it hangs over.
  context.strokeStyle = tokens.ink
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(px - 22, py - 14)
  context.lineTo(px + 22, py - 14)
  context.moveTo(px - 22, py - 14)
  context.lineTo(px - 22, py - 26)
  context.moveTo(px + 22, py - 14)
  context.lineTo(px + 22, py - 26)
  context.stroke()
  context.fillStyle = tokens.ink
  context.beginPath()
  context.arc(px, py, 4, 0, Math.PI * 2)
  context.fill()

  const floor = mapper.toScreen({ x: 0, y: PIVOT.y - view.length - 0.9 }).y
  context.strokeStyle = tokens.line
  context.lineWidth = 1
  context.beginPath()
  context.moveTo(24, floor)
  context.lineTo(width - 24, floor)
  context.stroke()

  // The rod, and the bob at its end.
  const at = mapper.toScreen(view.bob)
  const bx = at.x
  const by = at.y
  context.strokeStyle = tokens.muted
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(px, py)
  context.lineTo(bx, by)
  context.stroke()

  context.beginPath()
  context.arc(bx, by, 14, 0, Math.PI * 2)
  context.fillStyle = tokens.accent
  context.fill()
  context.strokeStyle = tokens.background
  context.lineWidth = 2.5
  context.stroke()

  // The angle from straight down, as a thin arc at the pivot.
  const angle = angleOf(view.bob, view.length)
  context.strokeStyle = tokens.quiet
  context.lineWidth = 1.4
  context.beginPath()
  context.arc(px, py, 46, Math.PI / 2, Math.PI / 2 - angle, angle > 0)
  context.stroke()

  anchors.set('bob', { box: boxAt(mapper, view.bob, 14), visible: true })
  anchors.set('pivot', { box: boxAt(mapper, PIVOT, 10), visible: true })
  anchors.set('rod', {
    box: {
      x: (px + bx) / 2 - 12,
      y: (py + by) / 2 - 12,
      width: 24,
      height: 24,
    },
    visible: true,
  })
  anchors.commit()
}
