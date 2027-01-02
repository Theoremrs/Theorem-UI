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

/**
 * The zoom to reveal a block at: the current one but at least 1, brought down (never below the
 * working tier's floor, where its controls still show) until a block taller than the room above
 * the message box fits that room, with some air.
 */
const WORKING_FLOOR = 0.72
const AIR_PX = 48
export function revealZoom(
  current: number,
  blockHeight: number,
  paneHeight: number,
  reservePx: number,
) {
  const wanted = Math.max(current, 1)
  const room = paneHeight - reservePx - AIR_PX
  if (!(blockHeight > 0) || !(room > 0)) return wanted
  return Math.min(wanted, Math.max(WORKING_FLOOR, room / blockHeight))
}

/** The size, in canvas pixels, a label is drawn at so it measures `READABLE_PX` on screen. */
const READABLE_PX = 13
const CEILING_PX = 72
/** The width a label may use across a block, and how wide a letter is in em. */
const BLOCK_ROOM_PX = 260
const LETTER_EM = 0.58

export function legibleFontPx(zoom: number, label = '') {
  // Whole words never break, so the longest word must still fit across the block.
  const longest = Math.max(1, ...label.split(/\s+/).map((word) => word.length))
  const ceiling = label
    ? Math.min(CEILING_PX, Math.floor(BLOCK_ROOM_PX / (LETTER_EM * longest)))
    : CEILING_PX
  return Math.round(
    Math.min(ceiling, Math.max(READABLE_PX, READABLE_PX / Math.max(zoom, 0.01))),
  )
}
