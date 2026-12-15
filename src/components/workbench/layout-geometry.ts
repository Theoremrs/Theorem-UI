// SOURCING: hand-roll over the core's own projection (terminal/crates/workbench-core/src/geometry.rs, `layout_geometry` on the wasm handle) and requestAnimationFrame. The dock is the one owner of layout; this only follows the frame it drew, so the seams, splitter handles and presence layer drawn over the grid stay on the cells the core laid out. Nothing here decides where a pane goes.
import { useEffect, useState } from 'react'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'

/** A rectangle in whole cells from the grid's top left corner. */
export type Cells = { x: number; y: number; width: number; height: number }

export type PaneGeometry = {
  /** The dock group's id, stable while the group lives. */
  group: number
  rect: Cells
  strip: Cells
  body: Cells
  focused: boolean
  /** A drawer drawn over the others. */
  overlay: boolean
  panel: {
    id: string
    kind: string
    title: string
    /** What the view is bound to (the core's ResourceRef): a conversation, a terminal session, a document. */
    resource?: PaneResource
  } | null
}

/** The resources presence relates panes by; the core sends others too, read as `{ type }` alone. */
export type PaneResource =
  | { type: 'conversation'; project: string; thread: string }
  | { type: 'terminal'; workspace: string; session: string }
  | { type: string }

export type SplitterGeometry = {
  /** `0`/`1` digits: the id `grab_splitter` takes and the tree's `split:<path>`. */
  path: string
  /** `columns`: side-by-side panes (a vertical seam). `rows`: stacked panes. */
  axis: 'columns' | 'rows'
  /** The gutter; zero thick where the page draws the seam. */
  rect: Cells
  /** The whole split, so a handle spans the seam's full length. */
  area: Cells
}

export type LayoutGeometry = {
  area: Cells
  presentation: 'tiled' | 'principal' | 'maximized'
  immersive: boolean
  /** The columns between side-by-side panes. */
  gutterCols: number
  /** The columns kept at either side of the dock, outside `area`. */
  marginCols: number
  panes: PaneGeometry[]
  splitters: SplitterGeometry[]
  /** The caret's cell while a panel owns text input: where a person is typing. */
  caret?: Cells | null
}

export type CellSize = { width: number; height: number }

export type GeometryHost = Pick<WorkbenchHandle, 'layout_geometry' | 'cell_size'>

/** A rectangle in CSS pixels relative to the grid. */
export type Box = { left: number; top: number; right: number; bottom: number }

export const toBox = (rect: Cells, cell: CellSize): Box => ({
  left: rect.x * cell.width,
  top: rect.y * cell.height,
  right: (rect.x + rect.width) * cell.width,
  bottom: (rect.y + rect.height) * cell.height,
})

/**
 * The frame the core last drew and the measured cell, followed each animation frame. The core
 * answers only when the panes moved (an epoch), so a still workspace costs a call and a compare.
 */
export function useLayoutGeometry(
  host: GeometryHost | undefined,
  active = true,
) {
  const [geometry, setGeometry] = useState<LayoutGeometry>()
  const [cell, setCell] = useState<CellSize>()
  useEffect(() => {
    if (!host || !active) return
    let epoch = 0
    let frame = 0
    let lastCellJson = ''
    const tick = () => {
      const json = host.layout_geometry(epoch)
      if (json) {
        const next = JSON.parse(json) as {
          epoch: number
          geometry: LayoutGeometry
        }
        epoch = next.epoch
        setGeometry(next.geometry)
      }
      const measured = host.cell_size()
      if (measured && measured !== lastCellJson) {
        lastCellJson = measured
        const next = JSON.parse(measured) as CellSize
        setCell((held) =>
          held && held.width === next.width && held.height === next.height
            ? held
            : next,
        )
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [host, active])
  return { geometry, cell }
}
