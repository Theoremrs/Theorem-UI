// SOURCING: hand-roll over the core's layout geometry (layout-geometry.ts), an inline SVG path with the even-odd rule, and the page's pointer capture. The immersive workspace tiles its panes edge to edge in the cell grid; a seam thinner than a cell cannot be drawn in cells, so the core leaves its gutters blank (or, between stacked panes, gives them no row at all) and this layer draws the seams in pixels over them. A seam with no cells has no cell to press, so each splitter gets a pixel handle that takes hold of it through the core (`grab_splitter`) and forwards the pointer as the grid does. Layout stays the dock's.
import { useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import type { TerminalPalette } from '@/lib/workbench/terminal-appearance'
import { pointerJson } from './pointer-json'
import { toBox, useLayoutGeometry } from './layout-geometry'
import type {
  Box,
  CellSize,
  LayoutGeometry,
  PaneGeometry,
  SplitterGeometry,
} from './layout-geometry'

/** The seam between panes, in CSS pixels. */
export const SEAM = 3
/** The corner radius of a pane. */
export const RADIUS = 6
/** The thickness of a splitter's pointer target, in CSS pixels. */
const HANDLE = 8

/**
 * Where a pane is drawn: its cells, reaching half way into the gutter beside it and stopping half a
 * seam short of a neighbour above or below, so every seam is SEAM wide whichever way the panes
 * meet. At the workspace's sides the core keeps margin columns (`IMMERSIVE_MARGIN_COLS` in
 * workbench-core); a pane reaches across them to a seam from the edge, so the panes meet the rail
 * and the window across the same seam they meet each other across.
 */
export function paneBox(
  pane: PaneGeometry,
  geometry: Pick<LayoutGeometry, 'area' | 'gutterCols' | 'marginCols'>,
  cell: CellSize,
): Box {
  const { area } = geometry
  const box = toBox(pane.rect, cell)
  const half = SEAM / 2
  const between = (geometry.gutterCols * cell.width) / 2 - half
  const edge = geometry.marginCols * cell.width - SEAM
  const left = box.left - (pane.rect.x > area.x ? between : edge)
  const right =
    box.right +
    (pane.rect.x + pane.rect.width < area.x + area.width ? between : edge)
  const top = box.top + (pane.rect.y > area.y ? half : SEAM)
  const bottom =
    box.bottom -
    (pane.rect.y + pane.rect.height < area.y + area.height ? half : SEAM)
  return { left, right, top, bottom }
}

/** A rounded rectangle as a closed SVG subpath. */
function rounded({ left, top, right, bottom }: Box, r: number): string {
  const radius = Math.max(
    0,
    Math.min(r, (right - left) / 2, (bottom - top) / 2),
  )
  return [
    `M${left + radius},${top}`,
    `H${right - radius}`,
    `A${radius},${radius} 0 0 1 ${right},${top + radius}`,
    `V${bottom - radius}`,
    `A${radius},${radius} 0 0 1 ${right - radius},${bottom}`,
    `H${left + radius}`,
    `A${radius},${radius} 0 0 1 ${left},${bottom - radius}`,
    `V${top + radius}`,
    `A${radius},${radius} 0 0 1 ${left + radius},${top}`,
    'Z',
  ].join('')
}

/**
 * The seams of the immersive workspace and the handles that resize across them. Renders nothing
 * until the core has drawn a frame with the immersive chrome on.
 */
export function WorkbenchSeams({
  host,
  palette,
  active = true,
}: {
  host: Pick<
    WorkbenchHandle,
    'layout_geometry' | 'cell_size' | 'grab_splitter' | 'pointer'
  >
  /** The workspace's own terminal palette, when the person restyled it (WorkbenchAppearance). */
  palette?: Pick<TerminalPalette, 'deep' | 'line' | 'focus'>
  active?: boolean
}) {
  const { geometry, cell } = useLayoutGeometry(host, active)
  const roles = useTerminalTheme((state) => state.roles.chrome)
  const chrome = palette
    ? { deep: palette.deep, line: palette.line, focus: palette.focus }
    : roles
  if (!geometry?.immersive || !cell) return null
  const tiled = geometry.panes.filter((pane) => !pane.overlay)
  const boxes = tiled.map((pane) => ({
    pane,
    box: paneBox(pane, geometry, cell),
  }))
  // The ground everywhere but inside the panes: the seams, the margins, the cells left over past
  // the last whole cell, and the corners the panes round off.
  const ground = [
    'M0,0H100000V100000H0Z',
    ...boxes.map(({ box }) => rounded(box, RADIUS)),
  ].join('')
  return (
    <>
      <svg
        aria-hidden="true"
        data-workbench-seams=""
        className="pointer-events-none absolute inset-0 overflow-hidden"
        width="100%"
        height="100%"
      >
        <path d={ground} fill={chrome.deep} fillRule="evenodd" />
        {boxes.map(({ pane, box }) => (
          <path
            key={pane.group}
            data-pane-frame={pane.group}
            data-focused={pane.focused || undefined}
            d={rounded(
              {
                left: box.left + 0.5,
                top: box.top + 0.5,
                right: box.right - 0.5,
                bottom: box.bottom - 0.5,
              },
              RADIUS - 0.5,
            )}
            fill="none"
            stroke={pane.focused ? chrome.focus : chrome.line}
            strokeOpacity={pane.focused ? 0.9 : 0.7}
            strokeWidth={1}
          />
        ))}
      </svg>
      {geometry.presentation === 'tiled' &&
        geometry.splitters.map((splitter) => (
          <SeamHandle
            key={splitter.path}
            splitter={splitter}
            cell={cell}
            host={host}
          />
        ))}
    </>
  )
}

/** Where a splitter's handle lies: the length of its split, HANDLE thick, centred on the seam. */
export function handleBox(splitter: SplitterGeometry, cell: CellSize): Box {
  const area = toBox(splitter.area, cell)
  const gutter = toBox(splitter.rect, cell)
  if (splitter.axis === 'columns') {
    const centre = (gutter.left + gutter.right) / 2
    return {
      left: centre - HANDLE / 2,
      right: centre + HANDLE / 2,
      top: area.top,
      bottom: area.bottom,
    }
  }
  const centre = (gutter.top + gutter.bottom) / 2
  return {
    left: area.left,
    right: area.right,
    top: centre - HANDLE / 2,
    bottom: centre + HANDLE / 2,
  }
}

/**
 * The pointer target of one seam. A press takes hold of the splitter through the core; the moves
 * and the release that follow go to the core as the grid's own would, so the drag, its limits and
 * Escape to put it back are the dock's.
 */
function SeamHandle({
  splitter,
  cell,
  host,
}: {
  splitter: SplitterGeometry
  cell: CellSize
  host: Pick<WorkbenchHandle, 'grab_splitter' | 'pointer'>
}) {
  const held = useRef(false)
  const box = handleBox(splitter, cell)
  const columns = splitter.axis === 'columns'
  const release = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!held.current) return
    held.current = false
    host.pointer(pointerJson('up', event.nativeEvent))
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return (
    <div
      aria-hidden="true"
      data-seam-handle={splitter.path}
      data-axis={splitter.axis}
      className={columns ? 'cursor-col-resize' : 'cursor-row-resize'}
      style={{
        position: 'absolute',
        left: box.left,
        top: box.top,
        width: box.right - box.left,
        height: box.bottom - box.top,
        touchAction: 'none',
      }}
      // The input keeps focus, as it does for a press on the grid.
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        held.current = true
        host.grab_splitter(splitter.path)
      }}
      onPointerMove={(event) => {
        if (held.current) host.pointer(pointerJson('move', event.nativeEvent))
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    />
  )
}
