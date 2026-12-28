// SOURCING: none. Geometry for how the canvas frames its blocks above the floating message box
// and how big words stay when the canvas is zoomed far out. Pure, so each rule is measured.

/** Even margin around a fit when nothing stands over the foot of the pane. */
const EVEN = 0.2
/** Air kept between the lowest block and the message box. */
const CLEAR = 24

/**
 * The padding for `fitView`: the usual margin, and at the foot room for the floating message
 * box (`reservePx` from the bottom of the pane to its top edge), so a tall block is not drawn
 * under it.
 */
export function fitPadding(reservePx: number) {
  return {
    top: EVEN,
    right: EVEN,
    bottom: reservePx > 0 ? (`${Math.round(reservePx + CLEAR)}px` as const) : EVEN,
    left: EVEN,
  }
}

/**
 * The canvas y to centre the view on so that a block's centre `y` sits in the middle of the
 * pane above the message box rather than of the whole pane.
 */
export function revealCenterY(y: number, reservePx: number, zoom: number) {
  return y + reservePx / (2 * Math.max(zoom, 0.01))
}

/** The size, in canvas pixels, a label is drawn at so it measures `targetPx` on screen. */
const READABLE_PX = 13
const CEILING_PX = 72
export function legibleFontPx(zoom: number) {
  return Math.round(
    Math.min(CEILING_PX, Math.max(READABLE_PX, READABLE_PX / Math.max(zoom, 0.01))),
  )
}
