// SOURCING: Mirrors composer-float.tsx for the desktop floating glass sidebar
// (N-01, N-07, AC-14, AC-25, AC-26). While a focused artifact owns the full-bleed
// sheet stage (z-30), the real FloatingCard DOM subtree moves into this fixed z-[31]
// host matching its Splitview slot's exact box without remounting ContextPanel,
// preserving search input, focus, scroll, and dnd-kit state while letting CSS
// backdrop-filter transmit the live full-bleed artifact underneath.
import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { FLOATING_CARD_VARS } from './floating-card'
import { PANEL_WIDTH, useShell } from './shell-state'

export type SidebarFloat = {
  host: HTMLElement
  content: HTMLElement
}

export type SidebarPlacement = {
  floating: boolean
  layer: HTMLElement
  slot: HTMLElement
  float: SidebarFloat | null
}

function setStyle(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) === value) return
  element.style.setProperty(name, value)
}

function reparentPreservingFocus(layer: HTMLElement, parent: HTMLElement) {
  if (layer.parentElement === parent) return
  const active = document.activeElement
  const focused =
    active instanceof HTMLElement && layer.contains(active) ? active : null
  const moveBefore = (
    parent as HTMLElement & {
      moveBefore?: (node: Node, child: Node | null) => void
    }
  ).moveBefore
  if (typeof moveBefore === 'function') {
    try {
      moveBefore.call(parent, layer, null)
    } catch {
      parent.append(layer)
    }
  } else {
    parent.append(layer)
  }
  focused?.focus({ preventScroll: true })
}

export function placeSidebar({
  floating,
  layer,
  slot,
  float,
}: SidebarPlacement): boolean {
  if (!floating || !float) {
    reparentPreservingFocus(layer, slot)
    if (float) {
      float.host.dataset.active = 'false'
      setStyle(float.host, 'display', 'none')
    }
    return false
  }
  const box = slot.getBoundingClientRect()
  if (box.width < 1 || box.height < 1) {
    reparentPreservingFocus(layer, slot)
    float.host.dataset.active = 'false'
    setStyle(float.host, 'display', 'none')
    return false
  }
  float.host.dataset.active = 'true'
  setStyle(float.host, 'display', 'block')
  setStyle(float.host, 'left', `${box.left}px`)
  setStyle(float.host, 'top', `${box.top}px`)
  setStyle(float.host, 'width', `${box.width}px`)
  setStyle(float.host, 'height', `${box.height}px`)
  reparentPreservingFocus(layer, float.content)
  return true
}

export function followSidebarBox(placement: SidebarPlacement): () => void {
  if (!placement.floating || !placement.float) return () => {}
  let waiting = 0
  const measure = () => {
    waiting = 0
    placeSidebar(placement)
  }
  const queue = () => {
    if (waiting) return
    waiting = requestAnimationFrame(measure)
  }
  const sizes =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(queue)
  sizes?.observe(placement.slot)
  if (placement.slot.parentElement) sizes?.observe(placement.slot.parentElement)
  window.addEventListener('resize', queue)
  window.addEventListener('theorem-appearance-reflow', queue)
  window.addEventListener('scroll', queue, true)
  window.visualViewport?.addEventListener('resize', queue)
  window.visualViewport?.addEventListener('scroll', queue)
  return () => {
    if (waiting) cancelAnimationFrame(waiting)
    sizes?.disconnect()
    window.removeEventListener('resize', queue)
    window.removeEventListener('theorem-appearance-reflow', queue)
    window.removeEventListener('scroll', queue, true)
    window.visualViewport?.removeEventListener('resize', queue)
    window.visualViewport?.removeEventListener('scroll', queue)
  }
}

let host: SidebarFloat | null = null
const listeners = new Set<() => void>()

function registered(next: SidebarFloat | null) {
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

export function useSidebarFloat(): SidebarFloat | null {
  return useSyncExternalStore(
    subscribe,
    () => host,
    () => null,
  )
}

export function SidebarFloatHost() {
  const dragStart = useRef<{ startX: number; startWidth: number } | null>(null)
  const attach = useCallback((element: HTMLDivElement | null) => {
    const content = element?.querySelector<HTMLElement>(
      '[data-sidebar-float-content]',
    )
    registered(element && content ? { host: element, content } : null)
  }, [])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStart.current = {
      startX: event.clientX,
      startWidth: useShell.getState().panelWidth,
    }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStart.current
    if (!drag) return
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl'
    const delta = (event.clientX - drag.startX) * (rtl ? -1 : 1)
    const next = Math.min(
      PANEL_WIDTH.max,
      Math.max(PANEL_WIDTH.min, Math.round(drag.startWidth + delta)),
    )
    useShell.getState().setPanelWidth(next)
  }
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return
    dragStart.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      ref={attach}
      data-sidebar-float=""
      data-active="false"
      style={{ display: 'none' }}
      className={`pointer-events-none fixed z-[31] ${FLOATING_CARD_VARS}`}
    >
      <div data-sidebar-float-content="" className="h-full w-full" />
      <div
        data-sidebar-float-sash=""
        aria-hidden="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        className="pointer-events-auto absolute top-0 end-0 h-full w-2 cursor-col-resize"
      />
    </div>
  )
}
