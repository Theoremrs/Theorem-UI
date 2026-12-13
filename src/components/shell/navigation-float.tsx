// SOURCING: React (external store over the single float host element, matching
// composer-float.tsx, so the desktop navigation card moves between the
// Splitview panel and the fixed layer above the runtime stage without
// remounting its React tree or losing sidebar state), ResizeObserver and
// requestAnimationFrame for tracking the panel's live box.
//
// While a focused artifact owns the workspace on desktop, the artifact stage
// extends edge-to-edge across the entire `.sheet` behind the sidebar so the
// scene shows through the sidebar's liquid glass. Because `.sheet` creates an
// isolated stacking context below `<dialog data-runtime-stage>` (z-30), the
// docked navigation card reparents into this fixed host at z-[31] (matching
// ComposerFloatHost), keeping one DOM element for its whole life.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import {
  useArtifactComposerSlot,
  useStageScope,
} from '@/components/artifacts/artifact-composer-slot'
import { refreshLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { keepClear } from '@/lib/blocks/ui/obstacles'
import { FLOATING_CARD_VARS } from './floating-card'

/** The fixed layer's two elements: the positioned box and the card container. */
export type NavigationFloat = {
  host: HTMLElement
  card: HTMLElement
}

/** What the shell draws the desktop navigation panel in, and where it stands. */
export type NavigationPlacement = {
  /** A focused artifact owns the workspace, so the docked panel floats over it. */
  floating: boolean
  /** The one element the navigation panel's React tree renders into. */
  layer: HTMLElement
  /** The panel's docked slot inside SplitviewReact. */
  slot: HTMLElement
  float: NavigationFloat | null
}

function setStyle(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) === value) return
  element.style.setProperty(name, value)
}

function visibleSlotRect(slot: HTMLElement): DOMRect | null {
  if (!slot.isConnected) return null
  if (slot.closest('[inert], [hidden]')) return null
  const check = (slot as { checkVisibility?: (options: object) => boolean })
    .checkVisibility
  if (
    check &&
    !check.call(slot, { checkOpacity: true, checkVisibilityCSS: true })
  ) {
    return null
  }
  const rect = slot.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  return rect
}

/**
 * Moves the desktop navigation card into the fixed float host above the
 * expanded artifact stage while an artifact is expanded and the docked panel
 * is visible; moves it cleanly back into its Splitview slot otherwise.
 * Preserves focus and never remounts the navigation React subtree.
 */
export function placeNavigation({
  floating,
  layer,
  slot,
  float,
}: NavigationPlacement): boolean {
  const active = document.activeElement
  const focusedInside =
    active instanceof HTMLElement && layer.contains(active) ? active : null
  const move = (parent: HTMLElement) => {
    if (layer.parentElement !== parent) {
      parent.append(layer)
      focusedInside?.focus({ preventScroll: true })
      refreshLiquidGlass()
    }
  }

  const rect = floating && float ? visibleSlotRect(slot) : null
  if (!floating || !float || !rect) {
    move(slot)
    if (float) {
      setStyle(float.host, 'visibility', 'hidden')
      delete float.host.dataset.navigationFloating
      float.card.removeAttribute('data-runtime-exclusion')
    }
    return false
  }

  setStyle(float.host, 'left', `${rect.left}px`)
  setStyle(float.host, 'top', `${rect.top}px`)
  setStyle(float.host, 'width', `${rect.width}px`)
  setStyle(float.host, 'height', `${rect.height}px`)
  setStyle(float.host, 'visibility', 'visible')
  float.host.dataset.navigationFloating = 'true'
  float.card.setAttribute('data-runtime-exclusion', '')
  move(float.card)
  refreshLiquidGlass()
  return true
}

/**
 * Re-measures the floated desktop navigation panel whenever its docked slot or
 * enclosing sheet resizes, or the viewport changes. Once per animation frame.
 */
export function followNavigationBox(
  placement: NavigationPlacement,
): () => void {
  if (!placement.floating || !placement.float) return () => {}
  let waiting = 0
  const measure = () => {
    waiting = 0
    placeNavigation(placement)
  }
  const queue = () => {
    if (waiting) return
    waiting = requestAnimationFrame(measure)
  }
  const sizes =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(queue)
  const sheet = placement.slot.closest<HTMLElement>('.sheet')
  sizes?.observe(placement.slot)
  if (sheet) sizes?.observe(sheet)
  // Watch ancestor inert/hidden/display toggles (e.g. switching to Vault, full
  // workbench, or collapsing the Splitview panel).
  const mutations =
    typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(queue)
  for (
    let node: HTMLElement | null = placement.slot;
    node && node !== document.body;
    node = node.parentElement
  ) {
    mutations?.observe(node, {
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'inert'],
    })
  }
  window.addEventListener('resize', queue)
  window.addEventListener('scroll', queue, true)
  return () => {
    if (waiting) cancelAnimationFrame(waiting)
    sizes?.disconnect()
    mutations?.disconnect()
    window.removeEventListener('resize', queue)
    window.removeEventListener('scroll', queue, true)
  }
}

let host: NavigationFloat | null = null
const listeners = new Set<() => void>()

function registered(next: NavigationFloat | null) {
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

/** The navigation float host once ChatShell has mounted it. */
export function useNavigationFloat(): NavigationFloat | null {
  return useSyncExternalStore(
    subscribe,
    () => host,
    () => null,
  )
}

/**
 * Fixed overlay host for the desktop liquid-glass sidebar while a focused
 * artifact runs full-bleed behind it. Sits at z-[31] alongside
 * ComposerFloatHost — above `<dialog data-runtime-stage>` (z-30), below
 * drawers and popovers (z-40+).
 */
export function NavigationFloatHost() {
  const cardRef = useRef<HTMLElement | null>(null)
  const stageTone = useArtifactComposerSlot((s) => s.stageTone)
  // The panel wears the composer's glass, so it takes the same stage scope:
  // the theme's own ink scheme for the stage's tone, and no colour of its own.
  const scope = useStageScope(stageTone)

  useEffect(() => {
    refreshLiquidGlass()
  }, [scope])

  const attach = useCallback((element: HTMLDivElement | null) => {
    const card = element?.querySelector<HTMLElement>(
      '[data-navigation-float-card]',
    )
    cardRef.current = card ?? null
    registered(element && card ? { host: element, card } : null)
  }, [])

  // Register the floated sidebar in the shared keepClear obstacle registry
  // whenever it is mounted/resized so app-level floating controls and notes
  // stay clear of it while the canvas bleeds behind it.
  useEffect(() => {
    const card = cardRef.current
    if (!card) return
    let cleanup = () => {}
    const announce = () => {
      cleanup()
      if (card.hasAttribute('data-runtime-exclusion')) {
        cleanup = keepClear(card)
      } else {
        cleanup = () => {}
      }
    }
    announce()
    const sizes =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(announce)
    sizes?.observe(card)
    const attrs =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(announce)
    attrs?.observe(card, {
      attributes: true,
      attributeFilter: ['data-runtime-exclusion'],
    })
    return () => {
      sizes?.disconnect()
      attrs?.disconnect()
      cleanup()
    }
  }, [stageTone])

  return (
    <div
      ref={attach}
      data-navigation-float=""
      data-stage-tone={stageTone ?? undefined}
      {...scope?.attributes}
      style={{ visibility: 'hidden' }}
      className={`pointer-events-none fixed z-[31] ${FLOATING_CARD_VARS}${
        scope?.className ? ` ${scope.className}` : ''
      }`}
    >
      <div
        data-navigation-float-card=""
        className="pointer-events-none h-full w-full [&_[data-surface-role='navigation']]:pointer-events-auto"
      />
    </div>
  )
}
