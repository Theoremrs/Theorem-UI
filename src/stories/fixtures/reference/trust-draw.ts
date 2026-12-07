// SOURCING: the trust toy's own scene (`./trust-scene.ts`: the knots, the
// springs and what a spring is doing) and the annotation layer's anchor
// vocabulary. The picture is a network drawing: the springs as they stand, the
// knots on top, and an anchor per knot and per spring so a note can follow one.
import type { AnchorStore, Box } from '@/lib/blocks/annotate'
import type { StageSize } from '@/lib/blocks/ui'
import type { SpringView } from './trust-scene'
import type { SceneTokens } from './scene-tokens'

/** A place in the network, in metres: `y` grows up. */
export interface Place {
  x: number
  y: number
}

/** One knot as the picture draws it. */
export interface KnotView {
  id: string
  at: Place
  selected: boolean
}

/** What the picture is of, now. */
export interface TrustView {
  knots: ReadonlyArray<KnotView>
  springs: ReadonlyArray<SpringView>
  tokens: SceneTokens
}

/** Metres across the stage's shorter side. */
export const TRUST_VIEW = 11

/** How wide a knot is drawn and grabbed at, in metres. */
export const KNOT_REACH = 0.42

export interface TrustMapper {
  scale: number
  origin: Place
  toScreen: (point: Place) => Place
  toWorld: (point: Place) => Place
}

export function trustMapper(width: number, height: number): TrustMapper {
  const room = Math.min(width, height)
  const scale = Math.max(1, (room - 64) / TRUST_VIEW)
  const origin: Place = { x: width / 2, y: height / 2 }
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

const boxAt = (mapper: TrustMapper, point: Place, radius = 0): Box => {
  const at = mapper.toScreen(point)
  return {
    x: at.x - radius,
    y: at.y - radius,
    width: radius * 2,
    height: radius * 2,
  }
}

/**
 * Everything the stage draws, and an anchor per knot and per spring. A spring's
 * line is as firm as it is stretched: what the picture says about it is the
 * model's own number, not a decoration.
 */
export function drawTrust(
  context: CanvasRenderingContext2D,
  size: StageSize,
  view: TrustView,
  anchors: AnchorStore,
): void {
  const { width, height } = size
  if (width < 8 || height < 8) return
  const mapper = trustMapper(width, height)
  const tokens = view.tokens

  context.clearRect(0, 0, width, height)
  context.fillStyle = tokens.background
  context.fillRect(0, 0, width, height)

  // The field the network is drawn on: a metre grid, quiet enough to read
  // through and firm enough to see a knot move against.
  const step = mapper.scale
  context.strokeStyle = tokens.line
  context.globalAlpha = 0.35
  context.lineWidth = 1
  for (let x = mapper.origin.x % step; x < width; x += step) {
    context.beginPath()
    context.moveTo(x, 0)
    context.lineTo(x, height)
    context.stroke()
  }
  for (let y = mapper.origin.y % step; y < height; y += step) {
    context.beginPath()
    context.moveTo(0, y)
    context.lineTo(width, y)
    context.stroke()
  }
  context.globalAlpha = 1

  // The springs: a line between the two knots, sagging less as it is stretched.
  for (const spring of view.springs) {
    const a = mapper.toScreen(spring.a)
    const b = mapper.toScreen(spring.b)
    const stretch = Math.min(1, spring.stretch)
    const sag = (1 - stretch) * 18
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2 + sag
    context.strokeStyle = tokens.quiet
    context.globalAlpha = 0.35 + 0.55 * stretch
    context.lineWidth = 1.4 + 2.2 * stretch
    context.beginPath()
    context.moveTo(a.x, a.y)
    context.quadraticCurveTo(mx, my, b.x, b.y)
    context.stroke()
    anchors.set(`wire:${spring.id}`, {
      box: { x: mx - 10, y: my - 10, width: 20, height: 20 },
      visible: true,
    })
  }
  context.globalAlpha = 1

  // The knots, on top of their springs.
  for (const knot of view.knots) {
    const at = mapper.toScreen(knot.at)
    const radius = Math.max(9, KNOT_REACH * mapper.scale * 0.5)
    context.beginPath()
    context.arc(at.x, at.y, radius, 0, Math.PI * 2)
    context.fillStyle = knot.selected ? tokens.accent : tokens.surface
    context.fill()
    context.strokeStyle = knot.selected ? tokens.ink : tokens.muted
    context.lineWidth = knot.selected ? 2.4 : 1.4
    context.stroke()
    if (knot.selected) {
      context.beginPath()
      context.arc(at.x, at.y, radius + 6, 0, Math.PI * 2)
      context.strokeStyle = tokens.accent
      context.globalAlpha = 0.5
      context.lineWidth = 1.4
      context.stroke()
      context.globalAlpha = 1
    }
    anchors.set(`knot:${knot.id}`, {
      box: boxAt(mapper, knot.at, radius),
      visible: true,
    })
  }
  anchors.commit()
}
