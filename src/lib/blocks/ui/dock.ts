// SOURCING: none: which corner a Dock takes. The page lays its composer and its
// menu over the frame and says so (`exclusions`), and the App floats its own
// overlays; the dock goes where the picture is not covered, keeps the corner it
// took for as long as that corner is clear (a control that moves about every
// frame is one nobody can press), and opens its panel as a sheet over the
// picture when the stage is too short to hold one beside it. Which corner a
// note takes is a different question with its own scoring (annotate/place.ts):
// a note has a subject to point at, a dock has only the picture.
import type { Box } from './presentation'

export type DockCorner = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end'

/** The corners in the order they are tried after the preferred one. */
const CORNERS: ReadonlyArray<DockCorner> = [
  'bottom-start',
  'bottom-end',
  'top-start',
  'top-end',
]

/** Space between the dock and the stage's edges, in pixels. */
export const DOCK_GAP = 10

/**
 * The shortest a floating panel is worth opening, in pixels: four rows of
 * controls and their padding. Below it the panel takes the whole picture
 * instead, where it scrolls and nothing shrinks.
 */
export const SHEET_BELOW = 200

export interface DockPlacement {
  corner: DockCorner
  /** The panel takes the stage rather than the corner. */
  sheet: boolean
  /** Horizontal edge insets when a full-height floating sidebar overlays the stage (N-07). */
  inset?: { left: number; right: number }
}

export interface DockOptions {
  /** The stage's box, from its own top left. */
  room: Box
  /** The bar's measured size. */
  bar: { width: number; height: number }
  /** The open panel's measured size, when there is one. */
  panel?: { width: number; height: number }
  /** The page's overlays and the frame's own, from the stage's top left. */
  obstacles: ReadonlyArray<Box>
  /** The corner to take while it is as free as any other. */
  preferred?: DockCorner
  /** The corner it took last, kept while that corner is still clear. */
  previous?: DockCorner
  /** Space between the dock and the stage's edges; `DOCK_GAP` unless given. */
  gap?: number
}

const area = (box: Box) => Math.max(0, box.width) * Math.max(0, box.height)

/** The area two boxes share. */
const overlap = (a: Box, b: Box) => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

/**
 * What a corner costs: the area of the dock an overlay covers, and — three
 * times as dear — the area that hangs off the stage, which is clipped where an
 * overlay is only in front of it.
 */
function cost(box: Box, inner: Box, obstacles: ReadonlyArray<Box>): number {
  const covered = obstacles.reduce((sum, each) => sum + overlap(box, each), 0)
  return covered + 3 * Math.max(0, area(box) - overlap(box, inner))
}

/**
 * The corner the dock takes, and whether its panel opens as a sheet. The corner
 * it took last is kept while it is clear, so a stage that changes shape does
 * not send the controls somewhere else for as long as the old corner works.
 */
export function placeDock({
  room,
  bar,
  panel,
  obstacles,
  preferred = 'bottom-start',
  previous,
  gap = DOCK_GAP,
}: DockOptions): DockPlacement {
  // Offset horizontal candidate bounds clear of full-height floating sidebars
  // (e.g. FloatingCard over a full-bleed stage, N-07) so start/end corners
  // anchor cleanly beside the sidebar rather than under it.
  let insetLeft = gap
  let insetRight = gap
  for (const box of obstacles) {
    if (box.width <= 0 || box.height <= 0) continue
    if (
      box.x <= room.x + 28 &&
      box.x + box.width - room.x < room.width * 0.55 &&
      box.height >= room.height * 0.6
    ) {
      insetLeft = Math.max(
        insetLeft,
        Math.round(box.x + box.width - room.x + gap),
      )
    } else if (
      box.x + box.width >= room.x + room.width - 28 &&
      room.x + room.width - box.x < room.width * 0.55 &&
      box.height >= room.height * 0.6
    ) {
      insetRight = Math.max(
        insetRight,
        Math.round(room.x + room.width - box.x + gap),
      )
    }
  }
  if (insetLeft + insetRight > room.width) {
    insetLeft = gap
    insetRight = gap
  }
  const inner: Box = {
    x: room.x + insetLeft,
    y: room.y + gap,
    width: Math.max(0, room.width - insetLeft - insetRight),
    height: Math.max(0, room.height - gap * 2),
  }
  // What is left above the bar, once the bar and the gaps are counted.
  const sheet =
    panel !== undefined && inner.height - bar.height - gap < SHEET_BELOW
  const size =
    sheet || !panel
      ? bar
      : {
          width: Math.max(bar.width, panel.width),
          height: bar.height + gap + panel.height,
        }
  const order = [
    ...new Set([preferred, ...(previous ? [previous] : []), ...CORNERS]),
  ]
  const scored = order.map((corner) => {
    const [vertical, horizontal] = corner.split('-')
    const box: Box = {
      x: horizontal === 'start' ? inner.x : inner.x + inner.width - size.width,
      y: vertical === 'bottom' ? inner.y + inner.height - size.height : inner.y,
      width: size.width,
      height: size.height,
    }
    return { corner, cost: cost(box, inner, obstacles) }
  })
  const chosen =
    scored.find((each) => each.corner === previous && each.cost === 0) ??
    scored.find((each) => each.cost === 0) ??
    scored.reduce((best, each) => (each.cost < best.cost ? each : best))
  const hasSidebarInset = insetLeft > gap || insetRight > gap
  return {
    corner: chosen.corner,
    sheet,
    ...(hasSidebarInset && { inset: { left: insetLeft, right: insetRight } }),
  }
}
