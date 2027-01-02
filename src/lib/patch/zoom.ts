// SOURCING: none. Discrete 4-tier semantic zoom classification for canvas blocks so nodes
// re-render only when crossing a zoom tier boundary, while focus-lock prevents a block
// from collapsing while someone is typing or editing a control inside it.

export type ZoomTier = 'distant' | 'overview' | 'working' | 'focused'

export const ZOOM_TIER_THRESHOLDS = {
  overview: 0.42,
  working: 0.72,
  focused: 1.25,
} as const

/** Map a React Flow viewport zoom factor into one of 4 semantic presentation tiers. */
export function zoomTierFor(zoom: number, focusLocked = false): ZoomTier {
  const raw: ZoomTier =
    zoom < ZOOM_TIER_THRESHOLDS.overview
      ? 'distant'
      : zoom < ZOOM_TIER_THRESHOLDS.working
        ? 'overview'
        : zoom < ZOOM_TIER_THRESHOLDS.focused
          ? 'working'
          : 'focused'
  if (focusLocked && (raw === 'distant' || raw === 'overview')) {
    return 'working'
  }
  return raw
}

export type Block = { x: number; y: number; width: number; height: number }

/**
 * Is any block at least partly inside the pane? `blocks` are in canvas coordinates; the
 * viewport is the camera (screen offset and zoom); the pane is the visible size.
 */
export function anyBlockVisible(
  blocks: ReadonlyArray<Block>,
  viewport: { x: number; y: number; zoom: number },
  pane: { width: number; height: number },
): boolean {
  return blocks.some((block) => {
    const left = block.x * viewport.zoom + viewport.x
    const top = block.y * viewport.zoom + viewport.y
    return (
      left < pane.width &&
      left + block.width * viewport.zoom > 0 &&
      top < pane.height &&
      top + block.height * viewport.zoom > 0
    )
  })
}
