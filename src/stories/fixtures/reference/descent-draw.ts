// SOURCING: the loss model of the gradient-descent exemplar (`bowl`, `lossAt`,
// `gradAt` from `gradient-descent-kit/model.ts`) and the annotation layer's own
// anchor vocabulary (`@theorem/annotate`: a renderer writes where it drew each
// thing, a note reads it). The picture is this reference's own because it is
// full-bleed: one scale on both axes across the whole stage, the level sets of
// the loss itself, and an anchor per thing a note can point at.
import type { AnchorStore, Box } from '@/lib/blocks/annotate'
import type { StageSize } from '@/lib/blocks/ui'
import { bowl, gradAt, lossAt } from '../gradient-descent-kit/model'
import type { Bowl, Point } from '../gradient-descent-kit/model'
import { descentAxes } from './descent-scene'

/** The frame's colours, as the workspace wrote them (the appearance tokens). */
export interface DescentTokens {
  background: string
  surface: string
  ink: string
  muted: string
  accent: string
  line: string
  mono: string
}

/** What the picture is of, now: the run, its settings, and which step is picked. */
export interface DescentView {
  /** The curvature the landscape is drawn with, as the run is declared. */
  kappa: number
  /** The path, in the bowl's own coordinates, oldest first. */
  points: ReadonlyArray<Point>
  /** The loss at each point, in the same order. */
  losses: ReadonlyArray<number>
  /** The step the person picked, as an index into the path. */
  selection: number | null
  tokens: DescentTokens
}

/**
 * World units across the stage's shorter side: enough to hold the bowl and the
 * exemplar's start, with one scale on both axes so a circle of the landscape is
 * a circle on any stage.
 */
export const DESCENT_VIEW = 2.7

/** Where the landscape's coordinates are on the stage, and back. */
export interface DescentMapper {
  /** CSS pixels per world unit: the same on both axes. */
  scale: number
  /** Where the minimum is drawn, in CSS pixels of the stage. */
  centre: Point
  toScreen: (point: Point) => Point
  toWorld: (point: Point) => Point
}

/** The one uniform world-to-screen mapping, both ways, for a stage of any shape. */
export function descentMapper(width: number, height: number): DescentMapper {
  const room = Math.min(width, height)
  const scale = Math.max(1, (room - 56) / (2 * DESCENT_VIEW))
  const centre: Point = [width / 2, height / 2]
  return {
    scale,
    centre,
    toScreen: ([x, y]) => [centre[0] + x * scale, centre[1] - y * scale],
    toWorld: ([x, y]) => [(x - centre[0]) / scale, (centre[1] - y) / scale],
  }
}

/** A box a note can point at, around a place on the stage. */
const boxAt = (mapper: DescentMapper, point: Point, radius = 0): Box => {
  const [x, y] = mapper.toScreen(point)
  return { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 }
}

const onStage = (box: Box, size: StageSize, slack = 48): boolean =>
  box.x + box.width >= -slack &&
  box.y + box.height >= -slack &&
  box.x <= size.width + slack &&
  box.y <= size.height + slack

/** The largest loss the stage shows, at its corners: how many contours fit. */
function peakOf(mapper: DescentMapper, size: StageSize, matrix: Bowl): number {
  const corners: Array<Point> = [
    [0, 0],
    [size.width, 0],
    [0, size.height],
    [size.width, size.height],
  ]
  return Math.max(
    ...corners.map((corner) => lossAt(mapper.toWorld(corner), matrix)),
    1e-6,
  )
}

/**
 * Everything the stage draws, and the anchors for what it can be asked about:
 * the minimum, where the run started, where it is, the two axes, and the step
 * in hand. The path is the run's own observations: nothing here steps it.
 */
export function drawDescent(
  context: CanvasRenderingContext2D,
  size: StageSize,
  view: DescentView,
  anchors: AnchorStore,
): void {
  const { width, height } = size
  if (width < 8 || height < 8) return
  const mapper = descentMapper(width, height)
  const matrix = bowl(view.kappa)
  const axes = descentAxes(matrix)
  const tokens = view.tokens

  context.clearRect(0, 0, width, height)
  context.fillStyle = tokens.background
  context.fillRect(0, 0, width, height)

  // The height field: a banded wash of the loss, so the bowl reads as a place
  // with a floor rather than as a line drawing.
  const cells = Math.max(24, Math.round(Math.min(width, height) / 18))
  const cellWidth = width / cells
  const cellHeight = height / cells
  const grid: Array<Array<number>> = []
  let peak = 1e-6
  for (let row = 0; row < cells; row++) {
    const line: Array<number> = []
    for (let column = 0; column < cells; column++) {
      const loss = lossAt(
        mapper.toWorld([(column + 0.5) * cellWidth, (row + 0.5) * cellHeight]),
        matrix,
      )
      line.push(loss)
      peak = Math.max(peak, loss)
    }
    grid.push(line)
  }
  context.fillStyle = tokens.accent
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const weight =
        Math.log1p(grid[row]![column]! * 10) / Math.log1p(peak * 10)
      context.globalAlpha = Math.min(1, Math.pow(weight, 0.9)) * 0.16
      context.fillRect(
        column * cellWidth - 0.5,
        row * cellHeight - 0.5,
        cellWidth + 1,
        cellHeight + 1,
      )
    }
  }
  context.globalAlpha = 1

  // The level sets themselves: an ellipse whose semi-axes are sqrt(2L / \u03bb)
  // along the eigenvectors, so a line means one loss. The steep axis is the one
  // whose error shrinks fastest, so its semi-axis is the short one.
  const steepOnScreen: Point = [
    axes.steep[0] * mapper.scale,
    -axes.steep[1] * mapper.scale,
  ]
  const rotation = Math.atan2(steepOnScreen[1], steepOnScreen[0])
  const top = peakOf(mapper, size, matrix)
  const levels: Array<number> = []
  for (let level = top * 0.008; level < top; level *= 1.45) levels.push(level)
  context.lineWidth = 1
  context.strokeStyle = tokens.ink
  levels.forEach((level, index) => {
    context.globalAlpha = 0.04 + 0.2 * (1 - index / levels.length)
    context.beginPath()
    context.ellipse(
      mapper.centre[0],
      mapper.centre[1],
      Math.sqrt((2 * level) / matrix.lSteep) * mapper.scale,
      Math.sqrt((2 * level) / matrix.lFlat) * mapper.scale,
      rotation,
      0,
      Math.PI * 2,
    )
    context.stroke()
  })
  context.globalAlpha = 1

  // The bowl's own axes, the whole way across: the frame the path moves in.
  context.save()
  context.setLineDash([5, 7])
  context.lineWidth = 1
  context.strokeStyle = tokens.ink
  context.globalAlpha = 0.14
  for (const axis of [axes.steep, axes.flat]) {
    const far = (Math.max(width, height) / mapper.scale) * 2
    const [x1, y1] = mapper.toScreen([axis[0] * far, axis[1] * far])
    const [x2, y2] = mapper.toScreen([-axis[0] * far, -axis[1] * far])
    context.beginPath()
    context.moveTo(x1, y1)
    context.lineTo(x2, y2)
    context.stroke()
  }
  context.restore()

  // The minimum, where the run is going.
  const [mx, my] = mapper.toScreen([0, 0])
  context.strokeStyle = tokens.ink
  context.globalAlpha = 0.55
  context.lineWidth = 1.4
  context.beginPath()
  context.moveTo(mx - 7, my)
  context.lineTo(mx + 7, my)
  context.moveTo(mx, my - 7)
  context.lineTo(mx, my + 7)
  context.stroke()
  context.globalAlpha = 1

  const screen = view.points.map((point) => mapper.toScreen(point))
  if (screen.length > 1) {
    context.strokeStyle = tokens.accent
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.lineWidth = 1.9
    context.globalAlpha = 0.9
    context.beginPath()
    screen.forEach(([x, y], index) =>
      index ? context.lineTo(x, y) : context.moveTo(x, y),
    )
    context.stroke()
    context.globalAlpha = 1
    for (let index = 0; index < screen.length - 1; index++) {
      const [x, y] = screen[index]!
      context.globalAlpha = Math.max(0.14, (index / (screen.length - 1)) * 0.7)
      context.beginPath()
      context.arc(x, y, index === screen.length - 2 ? 2.8 : 2, 0, Math.PI * 2)
      context.fillStyle = tokens.accent
      context.fill()
    }
    context.globalAlpha = 1
  }

  // The step the person picked, as the segment it travelled.
  if (view.selection !== null) {
    const from = screen[Math.max(0, view.selection - 1)]
    const to = screen[view.selection]
    if (from && to) {
      context.strokeStyle = tokens.ink
      context.lineWidth = 3
      context.globalAlpha = 0.85
      context.beginPath()
      context.moveTo(from[0], from[1])
      context.lineTo(to[0], to[1])
      context.stroke()
      context.globalAlpha = 1
    }
  }

  // The start, as an open ring; the iterate, as the disc a person drags.
  const start = screen[0]
  if (start) {
    context.beginPath()
    context.arc(start[0], start[1], 6, 0, Math.PI * 2)
    context.strokeStyle = tokens.ink
    context.globalAlpha = 0.7
    context.lineWidth = 1.6
    context.stroke()
    context.globalAlpha = 1
  }
  const here = screen.at(-1)
  if (here) {
    context.beginPath()
    context.arc(here[0], here[1], 7, 0, Math.PI * 2)
    context.fillStyle = tokens.ink
    context.fill()
    context.strokeStyle = tokens.background
    context.lineWidth = 2
    context.stroke()

    // Downhill, from where it stands: the direction the next step leans.
    const at = view.points.at(-1)
    if (at) {
      const gradient = gradAt(at, matrix)
      const length = Math.hypot(gradient[0], gradient[1])
      if (Number.isFinite(length) && length > 1e-6) {
        const reach = Math.min(
          46,
          18 + 26 * Math.min(1, Math.log1p(length * 6) / 4),
        )
        const tip: Point = [
          here[0] - (gradient[0] / length) * reach,
          here[1] + (gradient[1] / length) * reach,
        ]
        const angle = Math.atan2(tip[1] - here[1], tip[0] - here[0])
        context.strokeStyle = tokens.ink
        context.globalAlpha = 0.5
        context.lineWidth = 1.4
        context.beginPath()
        context.moveTo(here[0], here[1])
        context.lineTo(tip[0], tip[1])
        context.moveTo(tip[0], tip[1])
        context.lineTo(
          tip[0] - Math.cos(angle - 0.4) * 7,
          tip[1] - Math.sin(angle - 0.4) * 7,
        )
        context.moveTo(tip[0], tip[1])
        context.lineTo(
          tip[0] - Math.cos(angle + 0.4) * 7,
          tip[1] - Math.sin(angle + 0.4) * 7,
        )
        context.stroke()
        context.globalAlpha = 1
      }
    }
  }

  // What a note points at: a place each, by identity, never by order.
  const reach = (Math.min(width, height) / mapper.scale) * 0.32
  const boxes: Record<string, Box> = {
    minimum: boxAt(mapper, [0, 0]),
    start: boxAt(mapper, view.points[0] ?? [0, 0], 6),
    current: boxAt(mapper, view.points.at(-1) ?? [0, 0], 7),
    steep: boxAt(mapper, [axes.steep[0] * reach, axes.steep[1] * reach], 6),
    flat: boxAt(mapper, [axes.flat[0] * reach, axes.flat[1] * reach], 6),
    step: boxAt(mapper, view.points.at(-1) ?? [0, 0], 7),
  }
  for (const [id, box] of Object.entries(boxes))
    anchors.set(id, { box, visible: onStage(box, size) })
  anchors.commit()
}
