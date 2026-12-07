// SOURCING: the drawing of the supplied `why-gradient-descent-zig-zags.html`,
// re-composed for the whole stage. The article drew a square plot in a column;
// this draws the loss landscape across whatever rectangle the page gave the
// frame, keeps one scale on both axes (AP-06) and writes one anchor per thing
// it can be asked about, so a note can follow it (AP-07).
//
// Everything drawn here is in CSS pixels of the stage, and the context arrives
// mapped one CSS pixel to one CSS pixel (StageCanvas): the numbers written into
// the anchor store are the layer's own coordinates.
import type { AnchorStore, Box } from '@theorem/annotate'
import type { StageSize } from '@theorem/ui'
import type { Bowl, Mapper, Path, Point, Settings } from './model'
import { AXES, bowl, gradAt, here, lossAt, mapper } from './model'

/** The frame's colours, as the page set them. */
export interface Tokens {
  background: string
  surface: string
  ink: string
  muted: string
  accent: string
  border: string
  mono: string
  /** Which way round the page is, so thin marks stay visible on either. */
  mode: 'light' | 'dark'
}

/** What the picture is of, now. */
export interface View {
  settings: Settings
  path: Path
  /** The picked step, as an index into the path. */
  selection: number | null
  tokens: Tokens
}

/**
 * A token as the page set it. A hosted App's frame is given the surface, ink
 * and line tokens (`--theorem-surface-artifact`, `--theorem-ink`, …); the older
 * aliases are read first, for an App drawn in place where the page's own
 * stylesheet has both.
 */
const token = (
  root: HTMLElement,
  names: ReadonlyArray<string>,
  fallback: string,
) => {
  const style = getComputedStyle(root)
  for (const name of names) {
    const value = style.getPropertyValue(`--theorem-${name}`).trim()
    if (value) return value
  }
  return fallback
}

/** The frame's colours, as the page wrote them, in the mode it is in. */
export function readTokens(): Tokens {
  const root = document.documentElement
  const dark = getComputedStyle(root).colorScheme.includes('dark')
  return {
    background: token(
      root,
      ['background', 'surface-artifact'],
      dark ? '#14120f' : '#f6f2ea',
    ),
    surface: token(
      root,
      ['surface', 'surface-raised'],
      dark ? '#1f1c18' : '#fbf8f2',
    ),
    ink: token(root, ['ink'], dark ? '#ece7dd' : '#22201c'),
    muted: token(root, ['ink-muted'], dark ? '#b7afa2' : '#5d574d'),
    accent: token(root, ['accent', 'redwood'], dark ? '#dd7a5c' : '#a4442c'),
    border: token(
      root,
      ['border', 'line-separator'],
      dark ? '#3d3832' : '#d9d2c5',
    ),
    mono: token(root, ['font-mono'], 'ui-monospace, Menlo, monospace'),
    mode: dark ? 'dark' : 'light',
  }
}

/** The landscape under everything, cached until its shape or curve changes. */
let field: { key: string; canvas: HTMLCanvasElement } | null = null

function landscape(width: number, height: number, dpr: number, view: View) {
  const key = [
    Math.round(width),
    Math.round(height),
    dpr,
    view.settings.kappa,
    view.tokens.accent,
    view.tokens.background,
  ].join('|')
  if (field?.key === key) return field.canvas
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * dpr))
  canvas.height = Math.max(1, Math.round(height * dpr))
  const context = canvas.getContext('2d')
  if (!context) return canvas
  context.setTransform(dpr, 0, 0, dpr, 0, 0)
  context.fillStyle = view.tokens.background
  context.fillRect(0, 0, width, height)
  const m = mapper(width, height)
  const b = bowl(view.settings.kappa)
  const cells = Math.max(24, Math.round(Math.min(width, height) / 14))
  const cw = width / cells
  const ch = height / cells
  let high = 1e-6
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++)
      high = Math.max(
        high,
        lossAt(m.toWorld([(i + 0.5) * cw, (j + 0.5) * ch]), b),
      )
  context.fillStyle = view.tokens.accent
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const loss = lossAt(m.toWorld([(i + 0.5) * cw, (j + 0.5) * ch]), b)
      const t = Math.log1p(loss * 10) / Math.log1p(high * 10)
      // A light page needs more of the colour to read: the same landscape
      // drawn faintly is a blank page with lines on it.
      context.globalAlpha =
        Math.min(1, Math.pow(t, 0.85)) *
        (view.tokens.mode === 'light' ? 0.34 : 0.22)
      context.fillRect(i * cw - 0.5, j * ch - 0.5, cw + 1, ch + 1)
    }
  }
  context.globalAlpha = 1
  field = { key, canvas }
  return canvas
}

/** The largest loss the stage can show, at its corners: how many contours fit. */
function peak(m: Mapper, size: StageSize, view: View): number {
  const b = bowl(view.settings.kappa)
  return Math.max(
    lossAt(m.toWorld([0, 0]), b),
    lossAt(m.toWorld([size.width, 0]), b),
    lossAt(m.toWorld([0, size.height]), b),
    lossAt(m.toWorld([size.width, size.height]), b),
    1e-6,
  )
}

const MARK = 6

/**
 * One contour of the loss, as the ellipse it is: the level set
 * \u00bd p\u1d40Ap = L. Its semi-axes are sqrt(2L / \u03bb) along the bowl's
 * eigenvectors, and `rotation` is the steep semi-axis' angle on the stage, which
 * is where canvas y growing down has to be taken into account. A caller draws
 * it with `ellipse(cx, cy, steep, flat, rotation, 0, 2\u03c0)`, so the picture
 * and the test that samples the loss along it use one geometry.
 */
export interface Contour {
  centre: Point
  /** Semi-axis along the steep eigenvector, in CSS pixels: the short one. */
  steep: number
  /** Semi-axis along the flat eigenvector, in CSS pixels: the long one. */
  flat: number
  /** The steep semi-axis' angle on the stage, in radians. */
  rotation: number
}

/** The contour of one loss, as the ellipse a canvas draws. */
export function contourOf(level: number, b: Bowl, m: Mapper): Contour {
  const steepOnScreen: Point = [
    AXES.steep[0] * m.scale,
    -AXES.steep[1] * m.scale,
  ]
  return {
    centre: m.centre,
    steep: Math.sqrt((2 * level) / b.lSteep) * m.scale,
    flat: Math.sqrt((2 * level) / b.lFlat) * m.scale,
    rotation: Math.atan2(steepOnScreen[1], steepOnScreen[0]),
  }
}

/**
 * The contours of the loss, as the stage draws them. One place draws them and
 * one place says what they are, so a test can hand this a recording context and
 * sample the loss along the very ellipses a person sees.
 */
export function drawContours(
  context: CanvasRenderingContext2D,
  levels: ReadonlyArray<number>,
  b: Bowl,
  m: Mapper,
  ink: string,
  mode: 'dark' | 'light' = 'dark',
): void {
  context.lineWidth = 1
  context.strokeStyle = ink
  levels.forEach((level, index) => {
    const contour = contourOf(level, b, m)
    context.globalAlpha =
      (0.05 + 0.22 * (1 - index / levels.length)) *
      (mode === 'light' ? 1.7 : 1)
    context.beginPath()
    context.ellipse(
      contour.centre[0],
      contour.centre[1],
      contour.steep,
      contour.flat,
      contour.rotation,
      0,
      Math.PI * 2,
    )
    context.stroke()
  })
  context.globalAlpha = 1
}

/** Where a point is on the stage. */
function anchorBox(m: Mapper, p: Point, radius = 0): Box {
  const [x, y] = m.toScreen(p)
  return { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 }
}

const onStage = (box: Box, size: StageSize, slack = 40) =>
  box.x + box.width >= -slack &&
  box.y + box.height >= -slack &&
  box.x <= size.width + slack &&
  box.y <= size.height + slack

/**
 * Everything the stage draws, and the anchors for what it can be asked about:
 * the minimum, the start, the current iterate, each axis, where the negative
 * gradient points, and the selected step.
 */
export function drawSurface(
  context: CanvasRenderingContext2D,
  size: StageSize,
  view: View,
  anchors: AnchorStore,
): void {
  const { width, height } = size
  if (width < 8 || height < 8) return
  const m = mapper(width, height)
  const b = bowl(view.settings.kappa)
  const t = view.tokens

  context.clearRect(0, 0, width, height)
  context.drawImage(
    landscape(width, height, size.dpr, view),
    0,
    0,
    width,
    height,
  )

  // The bowl's own axes, drawn the whole way across: the frame the path moves in.
  context.save()
  context.setLineDash([5, 7])
  context.lineWidth = 1
  context.strokeStyle = t.ink
  context.globalAlpha = t.mode === 'light' ? 0.26 : 0.16
  for (const axis of [AXES.steep, AXES.flat]) {
    const far = (Math.max(width, height) / m.scale) * 2
    const [x1, y1] = m.toScreen([axis[0] * far, axis[1] * far])
    const [x2, y2] = m.toScreen([-axis[0] * far, -axis[1] * far])
    context.beginPath()
    context.moveTo(x1, y1)
    context.lineTo(x2, y2)
    context.stroke()
  }
  context.restore()

  // Equal loss: the level sets themselves, each an ellipse whose semi-axes are
  // sqrt(2L / \u03bb) along the eigenvectors, so a line means one loss.
  const top = peak(m, size, view)
  const levels: Array<number> = []
  for (let level = 0.01; level < top; level *= 1.42) levels.push(level)
  drawContours(context, levels, b, m, t.ink, t.mode)

  // The minimum.
  context.strokeStyle = t.ink
  context.globalAlpha = 0.55
  context.lineWidth = 1.4
  context.beginPath()
  context.moveTo(m.centre[0] - 7, m.centre[1])
  context.lineTo(m.centre[0] + 7, m.centre[1])
  context.moveTo(m.centre[0], m.centre[1] - 7)
  context.lineTo(m.centre[0], m.centre[1] + 7)
  context.stroke()
  context.globalAlpha = 1

  const path = view.path
  const screen = path.points.map((p) => m.toScreen(p))

  // The path, so far.
  if (screen.length > 1) {
    context.strokeStyle = t.accent
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.lineWidth = 1.8
    context.globalAlpha = 0.85
    context.beginPath()
    screen.forEach(([x, y], index) =>
      index ? context.lineTo(x, y) : context.moveTo(x, y),
    )
    context.stroke()
    // Every iterate but the one in hand is a small dot; the recent ones are
    // the ones worth seeing.
    for (let index = 0; index < screen.length - 1; index++) {
      const [x, y] = screen[index]!
      context.globalAlpha = Math.max(0.12, (index / (screen.length - 1)) * 0.7)
      context.beginPath()
      context.arc(x, y, index === screen.length - 2 ? 2.6 : 2, 0, Math.PI * 2)
      context.fillStyle = t.accent
      context.fill()
    }
    context.globalAlpha = 1
  }

  // The step the person picked, as the segment it travelled.
  if (view.selection !== null) {
    const start = screen[Math.max(0, view.selection - 1)]
    const end = screen[view.selection]
    if (start && end) {
      context.strokeStyle = t.ink
      context.lineWidth = 3
      context.globalAlpha = 0.9
      context.beginPath()
      context.moveTo(start[0], start[1])
      context.lineTo(end[0], end[1])
      context.stroke()
      context.globalAlpha = 1
    }
  }

  // The start, as an open ring.
  const startAt = m.toScreen(path.points[0] ?? here(path))
  context.beginPath()
  context.arc(startAt[0], startAt[1], 5, 0, Math.PI * 2)
  context.strokeStyle = t.ink
  context.globalAlpha = 0.7
  context.lineWidth = 1.6
  context.stroke()
  context.globalAlpha = 1

  // Where the run is: a filled disc, ringed in the page's colour so it reads
  // over the path it sits on.
  const at = here(path)
  const now = m.toScreen(at)
  context.beginPath()
  context.arc(now[0], now[1], 5.5, 0, Math.PI * 2)
  context.fillStyle = t.ink
  context.fill()
  context.strokeStyle = t.background
  context.lineWidth = 2
  context.stroke()

  // The negative gradient at the iterate: the direction of the slope, and —
  // with momentum on — not the step that is taken.
  const g = gradAt(at, b)
  const gn = Math.hypot(g[0], g[1])
  if (Number.isFinite(gn) && gn > 1e-6) {
    const length = Math.min(44, 16 + 28 * Math.min(1, Math.log1p(gn * 6) / 4))
    const tip: Point = [
      now[0] - (g[0] / gn) * length,
      now[1] + (g[1] / gn) * length,
    ]
    const angle = Math.atan2(tip[1] - now[1], tip[0] - now[0])
    context.strokeStyle = t.ink
    context.globalAlpha = 0.55
    context.lineWidth = 1.4
    context.beginPath()
    context.moveTo(now[0], now[1])
    context.lineTo(tip[0], tip[1])
    context.moveTo(tip[0], tip[1])
    context.lineTo(
      tip[0] - Math.cos(angle - 0.4) * 6,
      tip[1] - Math.sin(angle - 0.4) * 6,
    )
    context.moveTo(tip[0], tip[1])
    context.lineTo(
      tip[0] - Math.cos(angle + 0.4) * 6,
      tip[1] - Math.sin(angle + 0.4) * 6,
    )
    context.stroke()
    context.globalAlpha = 1
  }

  // Where the two axes' labels point: a way down each from the minimum.
  const far = Math.min(width, height) / m.scale
  const steepAt: Point = [
    AXES.steep[0] * far * 0.34,
    AXES.steep[1] * far * 0.34,
  ]
  const flatAt: Point = [AXES.flat[0] * far * 0.3, AXES.flat[1] * far * 0.3]

  const boxes: Record<string, Box> = {
    minimum: anchorBox(m, [0, 0]),
    start: anchorBox(m, path.points[0] ?? here(path), MARK),
    current: anchorBox(m, at, MARK),
    steep: anchorBox(m, steepAt, MARK),
    flat: anchorBox(m, flatAt, MARK),
    ...(view.selection !== null && {
      segment: anchorBox(m, path.points[view.selection] ?? at, MARK),
    }),
  }
  for (const [id, box] of Object.entries(boxes))
    anchors.set(id, { box, visible: onStage(box, size) })
  const held = new Set(Object.keys(boxes))
  for (const id of ['minimum', 'start', 'current', 'steep', 'flat', 'segment'])
    if (!held.has(id)) anchors.set(id, undefined)
  anchors.commit()
}

/** The loss at each step, as the detail view's inset draws it. */
export function drawChart(
  context: CanvasRenderingContext2D,
  box: { width: number; height: number },
  view: { path: Path; tokens: Tokens },
): void {
  const { width, height } = box
  const t = view.tokens
  context.clearRect(0, 0, width, height)
  context.fillStyle = t.background
  context.fillRect(0, 0, width, height)
  const padLeft = 40
  const padTop = 10
  const padBottom = 18
  const innerWidth = Math.max(8, width - padLeft - 10)
  const innerHeight = Math.max(8, height - padTop - padBottom)
  const losses = view.path.losses.filter(
    (value) => Number.isFinite(value) && value > 0,
  )
  let low = -6
  let high = 2
  if (losses.length) {
    low = Math.floor(Math.log10(Math.max(Math.min(...losses), 1e-12)))
    high = Math.ceil(Math.log10(Math.max(...losses)))
    if (high - low < 2) high = low + 2
    low = Math.max(low, -14)
    high = Math.min(high, 10)
  }
  const yFor = (value: number) => {
    const at = (Math.log10(Math.max(value, 1e-300)) - low) / (high - low)
    return padTop + innerHeight * (1 - Math.min(1, Math.max(0, at)))
  }
  const span = Math.max(1, view.path.losses.length - 1)
  const xFor = (index: number) => padLeft + innerWidth * (index / span)

  context.font = `10px ${t.mono}`
  context.textBaseline = 'middle'
  context.textAlign = 'right'
  for (let power = Math.max(-14, low); power <= high; power++) {
    const y = yFor(Math.pow(10, power))
    context.strokeStyle = t.ink
    context.globalAlpha = power === 0 ? 0.2 : 0.08
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(padLeft, Math.round(y) + 0.5)
    context.lineTo(padLeft + innerWidth, Math.round(y) + 0.5)
    context.stroke()
    context.globalAlpha = 0.7
    context.fillStyle = t.muted
    context.fillText(`1e${power}`, padLeft - 6, y)
  }
  context.globalAlpha = 1
  context.textAlign = 'left'
  context.textBaseline = 'top'
  context.fillStyle = t.muted
  context.fillText('loss by step', padLeft, padTop + innerHeight + 5)

  if (!losses.length) return
  context.strokeStyle = t.accent
  context.lineWidth = 1.8
  context.lineJoin = 'round'
  context.beginPath()
  losses.forEach((value, index) => {
    const x = xFor(index)
    const y = yFor(value)
    if (index) context.lineTo(x, y)
    else context.moveTo(x, y)
  })
  context.stroke()
}
