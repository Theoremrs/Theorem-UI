// SOURCING: React (an external store over the one host element and
// createPortal), as composer-float.tsx floats the composer: the same move of
// one element between its place in the column and a fixed layer above the
// runtime stage, measured by a ResizeObserver over the box it leaves. No
// library models moving a live subtree across stacking contexts; this is the
// composer's own mechanism applied to the navigation card.
//
// D3: while a focused artifact owns the workspace the scene runs under the
// whole sheet, the navigation column included, and the navigation card — liquid
// glass, as the composer is — stands over it so the scene shows through the
// card's glass. The sheet's columns are an isolated stacking context, so the
// card's element has to leave it to paint above the stage (z-30). The card's
// React tree renders into one element for its whole life; only that element's
// parent changes, so nothing in the navigation remounts.
import { useCallback, useSyncExternalStore } from 'react'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import { refreshLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'

let host: HTMLElement | null = null
const listeners = new Set<() => void>()

function registered(next: HTMLElement | null) {
  if (host === next) return
  host = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The navigation float's host once the shell has drawn it. */
export function usePanelFloat(): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => host,
    () => null,
  )
}

/** What the card is drawn in, and where it stands today. */
export type PanelPlacement = {
  /** A focused artifact owns the workspace, so the card stands over it. */
  floating: boolean
  /** The one element the card's React tree renders into. */
  layer: HTMLElement
  /** The card's place in the sheet's navigation column. */
  slot: HTMLElement
  float: HTMLElement | null
}

function place(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) === value) return
  element.style.setProperty(name, value)
}

/**
 * Puts the card's element where it belongs: in its column while the
 * conversation shows, in the float host, over the very box it left, while a
 * focused scene owns the workspace. Returns whether it floated.
 */
export function placePanel({
  floating,
  layer,
  slot,
  float,
}: PanelPlacement): boolean {
  const active = document.activeElement
  const holding =
    active instanceof HTMLElement && layer.contains(active) ? active : null
  const move = (parent: HTMLElement) => {
    if (layer.parentElement !== parent) {
      parent.append(layer)
      holding?.focus({ preventScroll: true })
      refreshLiquidGlass()
    }
  }
  const box = slot.getBoundingClientRect()
  if (!floating || !float || box.width === 0 || box.height === 0) {
    move(slot)
    return false
  }
  place(float, 'left', `${box.left}px`)
  place(float, 'top', `${box.top}px`)
  place(float, 'width', `${box.width}px`)
  place(float, 'height', `${box.height}px`)
  move(float)
  return true
}

/**
 * Measures the floated card again whenever the box it left changes: the window
 * resizing, the column dragged wider, the sheet's inset changing. Once a frame.
 * Returns the stop; does nothing while the card stands in its column.
 */
export function followPanelBox(placement: PanelPlacement): () => void {
  if (!placement.floating || !placement.float) return () => {}
  let waiting = 0
  const queue = () => {
    if (waiting) return
    waiting = requestAnimationFrame(() => {
      waiting = 0
      placePanel(placement)
    })
  }
  const sizes =
    typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(queue)
  sizes?.observe(placement.slot)
  window.addEventListener('resize', queue)
  return () => {
    if (waiting) cancelAnimationFrame(waiting)
    sizes?.disconnect()
    window.removeEventListener('resize', queue)
  }
}

/**
 * The layer the navigation card stands in while a focused scene owns the
 * workspace: fixed, above the stage, over the box the card left. The card is
 * marked as the host overlay it is (`data-runtime-exclusion`), so an App's own
 * chrome keeps clear of it the way it keeps clear of the composer.
 */
export function PanelFloatHost() {
  const stageTone = useArtifactComposerSlot((s) => s.stageTone)
  const attach = useCallback((element: HTMLDivElement | null) => {
    registered(element)
  }, [])
  return (
    <div
      ref={attach}
      data-panel-float-host=""
      data-runtime-exclusion=""
      data-stage-tone={stageTone ?? undefined}
      className="pointer-events-auto fixed z-[31] empty:hidden"
    />
  )
}
