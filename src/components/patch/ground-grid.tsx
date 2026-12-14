// SOURCING: @xyflow/react (the canvas's pan and zoom, read from its store as its own
// Background does), react-dom createPortal, native ResizeObserver, CSS gradients for the
// ruling (network.css). React Flow's Background draws inside the canvas only, and the
// ground has to run under the navigation beside it with every line meeting, so one
// ruling is drawn for the whole sheet. No library draws a canvas's ground outside the
// canvas, so this is the app's own. The ruling is a CAD viewport's, after CADrs: its
// step follows the zoom, every tenth line is heavier, and the two axes through the
// canvas's origin are drawn in their colours.
import { useStore as useFlowStore } from '@xyflow/react'
import {
  Suspense,
  createContext,
  lazy,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react'
import type { CSSProperties, ComponentType } from 'react'
import { createPortal } from 'react-dom'
import {
  GROUND_MAJOR_EVERY,
  groundStep,
  useGroundHost,
} from '@/lib/patch/ground'
import { noteModel, useModelSpots } from '@/lib/patch/models'
import { isPlan, useWorldCamera } from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'

type LayerProps = {
  anchor: HTMLElement | null
  x: number
  y: number
  zoom: number
  camera?: WorldCamera
  viewId?: string
}

/** The canvas view whose camera the ground is drawn through (lib/patch/world). */
export const WorldViewContext = createContext<string | undefined>(undefined)

/**
 * Stands in when the drawing code could not be fetched (a dropped connection, a page
 * left open across a release): each model says it cannot be shown, and the canvas
 * carries on.
 */
function NoModelLayer({ anchor }: LayerProps) {
  const spots = useModelSpots((state) => state.spots)
  useEffect(() => {
    for (const [key, spot] of Object.entries(spots))
      if (spot.canvas === anchor) noteModel(key, 'failed')
  }, [spots, anchor])
  return null
}

// Three and its loaders are only fetched by a canvas that has something to draw.
const ModelLayer = lazy<ComponentType<LayerProps>>(() =>
  import('./model-layer').catch(() => ({ default: NoModelLayer })),
)

// The tilted ground's ruling, fetched the first time a canvas is tilted.
const WorldGrid = lazy<ComponentType<LayerProps & { camera: WorldCamera }>>(
  () => import('./world-grid').catch(() => ({ default: () => null })),
)

/**
 * Where the ground is drawn and how far the canvas at `anchor` is from its corner.
 * Where the shell offers its sheet (lib/patch/ground) the ground fills the sheet;
 * anywhere else it fills the box it is in.
 */
export function useGround(anchor: HTMLElement | null) {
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
  return {
    host: shared ? host : null,
    left: shared ? offset.left : 0,
    top: shared ? offset.top : 0,
  }
}

/**
 * The ruled ground, moved and scaled with a canvas: its lines fall where the canvas at
 * `anchor` puts them.
 */
export function GroundGrid({
  anchor,
  x = 0,
  y = 0,
  zoom = 1,
  tilted = false,
}: {
  /** The box the canvas is drawn in: canvas position 0,0 is its top left corner. */
  anchor: HTMLElement | null
  x?: number
  y?: number
  zoom?: number
  /** Tilted, the WebGL ruling (world-grid.tsx) draws the lines and this only the ground. */
  tilted?: boolean
}) {
  const { host, left, top } = useGround(anchor)
  const step = groundStep(zoom) * zoom
  const style = {
    '--ground-x': `${Math.round(left + x)}px`,
    '--ground-y': `${Math.round(top + y)}px`,
    '--ground-minor': `${step}px`,
    '--ground-major': `${step * GROUND_MAJOR_EVERY}px`,
  } as CSSProperties
  const grid = (
    <div
      aria-hidden="true"
      data-slot="ground-grid"
      data-shared={host ? '' : undefined}
      data-tilted={tilted ? '' : undefined}
      className="ground-grid"
      style={style}
    />
  )
  return host ? createPortal(grid, host) : grid
}

/**
 * The ground of the canvas it is rendered in: it follows that canvas's pan and zoom,
 * and carries whatever on the canvas stands on the ground with no tile around it.
 */
export function CanvasGround() {
  const anchor = useFlowStore((state) => state.domNode)
  const x = useFlowStore((state) => state.transform[0])
  const y = useFlowStore((state) => state.transform[1])
  const zoom = useFlowStore((state) => state.transform[2])
  const models = useModelSpots((state) => state.count > 0)
  const viewId = useContext(WorldViewContext)
  const camera = useWorldCamera(viewId)
  const tilted = !isPlan(camera)
  return (
    <>
      <GroundGrid anchor={anchor} x={x} y={y} zoom={zoom} tilted={tilted} />
      {tilted && (
        <Suspense fallback={null}>
          <WorldGrid
            anchor={anchor}
            x={x}
            y={y}
            zoom={zoom}
            camera={camera}
          />
        </Suspense>
      )}
      {models && (
        <Suspense fallback={null}>
          <ModelLayer
            anchor={anchor}
            x={x}
            y={y}
            zoom={zoom}
            camera={camera}
            viewId={viewId}
          />
        </Suspense>
      )}
    </>
  )
}
