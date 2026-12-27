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

export type FocusedViewportInput = {
  nodePos: { x: number; y: number }
  nodeSize: { width: number; height: number }
  paneRect: { left: number; top: number; width: number; height: number }
  viewportSize: { width: number; height: number }
  /** Minimum zoom to guarantee 'working' semantic tier (>= 0.72). Default 0.75. */
  minZoom?: number
  /** Reserved top inset in CSS pixels (e.g., top chrome + wrapped SelectionToolbar). Default 52. */
  topInset?: number
  /** Reserved bottom inset in CSS pixels. Default 12. */
  bottomInset?: number
}

/**
 * Compute a React Flow viewport `{ x, y, zoom }` that places an expanded node cleanly
 * inside the visible window (clamping oversized unconstrained containers to `window`),
 * keeping `zoom >= 0.75` (`working` tier) and never placing the node behind top chrome
 * or a wrapped `SelectionToolbar`.
 */
export function computeFocusedViewport(args: FocusedViewportInput): {
  x: number
  y: number
  zoom: number
} {
  const { nodePos, nodeSize, paneRect, viewportSize } = args
  const minZoom = args.minZoom ?? 0.75
  const topInset = Math.max(0, args.topInset ?? 52)
  const bottomInset = Math.max(0, args.bottomInset ?? 12)
  const rawW = paneRect.width > 0 ? paneRect.width : viewportSize.width
  const rawH = paneRect.height > 0 ? paneRect.height : viewportSize.height
  const paneWidth = Math.min(rawW, viewportSize.width)
  const paneHeight = Math.min(rawH, viewportSize.height)

  const visibleLeftInPane = Math.max(0, -paneRect.left)
  const visibleRightInPane = Math.min(rawW, viewportSize.width - paneRect.left)
  const visibleWidth = Math.max(
    120,
    Math.min(paneWidth, visibleRightInPane - visibleLeftInPane),
  )

  const visibleTopInPane = Math.max(0, -paneRect.top)
  const visibleBottomInPane = Math.min(rawH, viewportSize.height - paneRect.top)
  const visibleHeight = Math.max(
    120,
    Math.min(paneHeight, visibleBottomInPane - visibleTopInPane),
  )

  const usableHeight = Math.max(120, visibleHeight - topInset - bottomInset)
  const nodeW = Math.max(1, nodeSize.width)
  const nodeH = Math.max(1, nodeSize.height)
  const targetZoom = Math.max(
    minZoom,
    Math.min(1, (visibleWidth - 16) / nodeW, usableHeight / nodeH),
  )

  const rawX =
    visibleLeftInPane +
    visibleWidth / 2 -
    (nodePos.x + nodeW / 2) * targetZoom
  const minX = visibleLeftInPane + 8 - nodePos.x * targetZoom
  const maxX =
    visibleLeftInPane +
    visibleWidth -
    8 -
    (nodePos.x + nodeW) * targetZoom
  const x = minX <= maxX ? Math.max(minX, Math.min(maxX, rawX)) : minX

  const scaledH = nodeH * targetZoom
  const minY = visibleTopInPane + topInset - nodePos.y * targetZoom
  const maxY =
    visibleTopInPane +
    visibleHeight -
    bottomInset -
    (nodePos.y + nodeH) * targetZoom
  const centeredY =
    visibleTopInPane +
    topInset +
    usableHeight / 2 -
    (nodePos.y + nodeH / 2) * targetZoom
  const y =
    scaledH <= usableHeight && minY <= maxY
      ? Math.max(minY, Math.min(maxY, centeredY))
      : minY

  return { x, y, zoom: targetZoom }
}
