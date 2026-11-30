// SOURCING: lib/workbench/presence (where a representation goes: soft constraints over the layout), layout-geometry (the frame the dock drew, the caret's cell), the core's cell occupancy (`set_presence`/`occupied` on the wasm handle) and components/face/driver, which finds `[data-face-perch="workspace"]` each frame and carries Theo's one face to it with its own Rapier motion. This decides where the perch is a few times a second and lays it over the grid; it draws no face, takes no input and moves no focus (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.3).
import { useEffect, useRef, useState } from 'react'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import { useFaceStage } from '@/lib/face/store'
import { presenceTarget } from '@/lib/workbench/presence'
import type {
  Point,
  PresenceInput,
  PresenceMode,
  Size,
} from '@/lib/workbench/presence'
import {
  presenceModeOf,
  usePresencePreference,
} from '@/lib/workbench/presence-preference'
import { watchReducedMotion } from '@/lib/workbench/reduced-motion'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import { toBox, useLayoutGeometry } from './layout-geometry'
import type { Box, CellSize, LayoutGeometry } from './layout-geometry'

/** Theo in the workspace: twice the resting face, which is what reads across a grid of text. */
export const PRESENCE_SIZE: Size = { width: 64, height: 41 }
/** The face's size there, in the driver's units of its resting size. */
const PRESENCE_CAP = 2
/** How often it reconsiders where to be. The face's own motion fills the time between. */
export const PRESENCE_INTERVAL_MS = 160
/** The agent the face is: the one representation this layer carries today. */
export const THEO = 'theo'

/** The columns kept clear around the caret: the characters typed next land to its right. */
const CARET_AHEAD = 8
const CARET_BEHIND = 2

type OccupiedHost = Pick<WorkbenchHandle, 'occupied'>

/**
 * What the placement is given, from the frame the dock drew: the panes and their strips, the pane
 * it works in (the Theo panel's, else the focused one), the caret and the text in the cells.
 */
export function presenceInput(
  geometry: LayoutGeometry,
  cell: CellSize,
  {
    pointer,
    previous,
    host,
  }: { pointer?: Point; previous?: Point; host?: OccupiedHost } = {},
): PresenceInput {
  const panes = geometry.panes
    .filter((pane) => !pane.overlay)
    .map((pane) => ({
      box: toBox(pane.rect, cell),
      strip: toBox(pane.strip, cell),
      pane,
    }))
  const working =
    panes.find(({ pane }) => pane.panel?.kind === 'theo') ??
    panes.find(({ pane }) => pane.focused)
  const avoid: Box[] = []
  if (geometry.caret) {
    const caret = toBox(geometry.caret, cell)
    avoid.push({
      ...caret,
      left: caret.left - CARET_BEHIND * cell.width,
      right: caret.right + CARET_AHEAD * cell.width,
    })
  }
  const occupied = host
    ? (box: Box) => {
        const x = Math.max(0, Math.floor(box.left / cell.width))
        const y = Math.max(0, Math.floor(box.top / cell.height))
        const width = Math.max(1, Math.ceil(box.right / cell.width) - x)
        const height = Math.max(1, Math.ceil(box.bottom / cell.height) - y)
        return host.occupied(x, y, width, height) / (width * height)
      }
    : undefined
  return {
    bounds: toBox(geometry.area, cell),
    panes: panes.map(({ box, strip }) => ({ box, strip })),
    anchor: working?.box,
    size: PRESENCE_SIZE,
    pointer,
    avoid,
    others: [],
    occupied,
    previous,
  }
}

/**
 * Theo's presence over the immersive workspace. Renders the perch the face driver rests on: where
 * the placement puts it (`free`), at its working surface (`still`, and whenever the person asks
 * for reduced motion), or a perch that hides the face from the workspace (`hidden`). Nothing while
 * the face is off or the workspace is not immersive.
 */
export function WorkbenchPresence({
  host,
}: {
  host: Pick<
    WorkbenchHandle,
    'layout_geometry' | 'cell_size' | 'set_presence' | 'occupied'
  >
}) {
  const mounted = useFaceStage((state) => state.mounted)
  const chrome = useTerminalTheme((state) => state.roles.chrome)
  const chosen = usePresencePreference((state) =>
    presenceModeOf(state.modes, THEO),
  )
  const [reduced, setReduced] = useState(false)
  useEffect(() => watchReducedMotion(setReduced), [])
  const mode: PresenceMode =
    chosen === 'free' && reduced ? 'still' : chosen
  const { geometry, cell } = useLayoutGeometry(host)
  const layer = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined)
  const [at, setAt] = useState<Point>()
  const live = Boolean(mounted && geometry?.immersive && cell)

  // Occupancy is recorded only while someone reads it.
  useEffect(() => {
    if (!live || mode !== 'free') return
    host.set_presence(true)
    return () => host.set_presence(false)
  }, [host, live, mode])

  // The pointer, read passively: nothing here takes it from the panes.
  useEffect(() => {
    if (!live) return
    const move = (event: PointerEvent) => {
      const grid = layer.current?.getBoundingClientRect()
      if (!grid) return
      pointer.current = {
        x: event.clientX - grid.left,
        y: event.clientY - grid.top,
      }
    }
    const leave = () => (pointer.current = undefined)
    window.addEventListener('pointermove', move, { passive: true })
    document.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.removeEventListener('pointerleave', leave)
    }
  }, [live])

  // Where to be: now, then a few times a second. A new frame from the dock starts it over.
  useEffect(() => {
    if (!live || mode === 'hidden' || !geometry || !cell) return
    const place = () =>
      setAt((previous) => {
        const input = presenceInput(geometry, cell, {
          pointer: pointer.current,
          previous,
          host: mode === 'free' ? host : undefined,
        })
        const next = presenceTarget(input, mode)
        return previous &&
          Math.abs(previous.x - next.x) < 0.5 &&
          Math.abs(previous.y - next.y) < 0.5
          ? previous
          : next
      })
    place()
    const timer = setInterval(place, PRESENCE_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [host, live, mode, geometry, cell])

  if (!live) return null
  const hidden = mode === 'hidden'
  return (
    <div
      ref={layer}
      aria-hidden
      data-workbench-presence={mode}
      className="pointer-events-none absolute inset-0"
    >
      {hidden || at ? (
        <span
          data-face-perch="workspace"
          data-face-surface={chrome.bg}
          data-face-ink={chrome.text}
          data-face-pass=""
          data-face-cap={PRESENCE_CAP}
          {...(hidden ? { 'data-face-hide': '' } : {})}
          className="pointer-events-none absolute"
          style={
            hidden || !at
              ? { left: 0, top: 0, width: 1, height: 1 }
              : {
                  left: at.x - PRESENCE_SIZE.width / 2,
                  top: at.y - PRESENCE_SIZE.height / 2,
                  width: PRESENCE_SIZE.width,
                  height: PRESENCE_SIZE.height,
                }
          }
        />
      ) : null}
    </div>
  )
}
