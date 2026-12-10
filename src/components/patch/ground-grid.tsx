// SOURCING: @xyflow/react (the canvas's pan and zoom, read from its store as its own
// Background does), react-dom createPortal, native ResizeObserver, CSS gradients for the
// ruling (network.css). React Flow's Background draws inside the canvas only, and the
// ground has to run under the navigation beside it with every line meeting, so one
// ruling is drawn for the whole sheet. No library draws a canvas's ground outside the
// canvas, so this is the app's own.
import { useStore as useFlowStore } from '@xyflow/react'
import { useLayoutEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { GROUND_MAJOR, GROUND_MINOR, useGroundHost } from '@/lib/patch/ground'

/** Below this many pixels between fine lines they crowd, and only the heavy ones show. */
const FINE_FLOOR = 9

/**
 * The ruled ground, moved and scaled with a canvas. Where the shell offers its sheet
 * (lib/patch/ground) the ruling fills the sheet, set off so its lines fall where the
 * canvas at `anchor` puts them; anywhere else it fills the box it is in.
 */
export function GroundGrid({
  anchor,
  x = 0,
  y = 0,
  zoom = 1,
}: {
  /** The box the canvas is drawn in: canvas position 0,0 is its top left corner. */
  anchor: HTMLElement | null
  x?: number
  y?: number
  zoom?: number
}) {
  const host = useGroundHost((state) => state.host)
  const [offset, setOffset] = useState({ left: 0, top: 0 })
  useLayoutEffect(() => {
    if (!host || !anchor) return
    const measure = () => {
      const sheet = host.getBoundingClientRect()
      const box = anchor.getBoundingClientRect()
      const left = box.left - sheet.left
      const top = box.top - sheet.top
      setOffset((current) =>
        current.left === left && current.top === top ? current : { left, top },
      )
    }
    // The canvas moves when the navigation beside it is resized or closed, which
    // changes its own width, so its box says when to measure again.
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    observer.observe(anchor)
    measure()
    return () => observer.disconnect()
  }, [host, anchor])
  const shared = host !== null && anchor !== null
  const style = {
    '--ground-x': `${Math.round((shared ? offset.left : 0) + x)}px`,
    '--ground-y': `${Math.round((shared ? offset.top : 0) + y)}px`,
    '--ground-minor': `${GROUND_MINOR * zoom}px`,
    '--ground-major': `${GROUND_MAJOR * zoom}px`,
  } as CSSProperties
  const grid = (
    <div
      aria-hidden="true"
      data-slot="ground-grid"
      data-shared={shared ? '' : undefined}
      data-coarse={GROUND_MINOR * zoom < FINE_FLOOR ? '' : undefined}
      className="ground-grid"
      style={style}
    />
  )
  return shared ? createPortal(grid, host) : grid
}

/** The ground of the canvas it is rendered in: it follows that canvas's pan and zoom. */
export function CanvasGround() {
  const anchor = useFlowStore((state) => state.domNode)
  const x = useFlowStore((state) => state.transform[0])
  const y = useFlowStore((state) => state.transform[1])
  const zoom = useFlowStore((state) => state.transform[2])
  return <GroundGrid anchor={anchor} x={x} y={y} zoom={zoom} />
}
