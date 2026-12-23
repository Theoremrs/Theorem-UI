// SOURCING: React (an external store over the one host element, as
// workspace-surface.tsx publishes the surface, and createPortal, so the
// composer's element moves between the conversation and the float without a
// second React tree), and a ResizeObserver, a MutationObserver and the visual
// viewport over the box it reproduces, the way workbench-dock.tsx measures what
// its drawer must keep clear of and what a phone's keyboard takes.
//
// D3, WP8: while a focused artifact owns the workspace the scene runs edge to
// edge behind the real composer, and the composer floats over its foot. The
// conversation's column is an isolated stacking context, so nothing inside it
// can paint above the runtime stage (z-30) whatever its z-index: the composer's
// element has to leave the column. It keeps one element for its whole life
// (ComposerSlot appends it here and back), so the editor is never remounted and
// the draft survives; only the element's parent changes. This host is the
// destination: a fixed layer above the stage, below menus and drawers, that
// reproduces the conversation track's box — its width, its container and its
// appearance variables — so the composer keeps the size and inset it has in the
// thread, and the glass's backdrop-filter sees the scene behind it.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import { refreshLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { keepClear } from '@/lib/blocks/ui/obstacles'

/** The fixed layer's two elements: the box's parent and the composer's box. */
export type ComposerFloat = {
  host: HTMLElement
  track: HTMLElement
}

/** The composer's own card, wherever the shell draws one in the column. */
const COMPOSER = '[data-appearance-part="composer"]'

/** What the shell draws the composer in, and where it stands today. */
export type ComposerPlacement = {
  /** A focused artifact owns the workspace, so the composer stands over it. */
  floating: boolean
  /** The one element the composer's React tree renders into. */
  layer: HTMLElement
  /** The composer's place in the conversation's footer. */
  slot: HTMLElement
  /** What keeps the footer's height while the composer is away. */
  space: HTMLElement
  float: ComposerFloat | null
}

/** One box edge or custom property, written only when it differs. */
function place(element: HTMLElement, name: string, value: string) {
  if (element.style.getPropertyValue(name) === value) return
  element.style.setProperty(name, value)
}

/**
 * The column a composer with no conversation track stands in: the work column
 * beside the navigation (`[data-workbench-anchor]`). The workspace area is wider
 * than that — it runs under the navigation, so a focused artifact can be
 * full-bleed — and a composer centred on it slides under the sidebar. Falls back
 * to the workspace area where nothing marks a column.
 */
function workColumn(slot: HTMLElement | null): HTMLElement | null {
  return (
    slot?.closest<HTMLElement>('[data-workbench-anchor]') ??
    slot?.closest<HTMLElement>('[data-workspace-area]') ??
    document.querySelector<HTMLElement>('[data-workbench-anchor]') ??
    document.querySelector<HTMLElement>('[data-workspace-area]')
  )
}

/**
 * Puts the composer's element where it belongs: in its slot in the footer
 * while the conversation shows, in the float host while a focused scene owns
 * the workspace. It is the same element either way, so the editor is never
 * remounted; the placeholder takes the height it leaves so the transcript
 * keeps its scroll. Returns whether it floated.
 */
export function placeComposer({
  floating,
  layer,
  slot,
  space,
  float,
}: ComposerPlacement): boolean {
  // Moving an element in the document takes focus with it; the person was
  // writing in the composer, so focus goes back where it was — whichever way
  // the element moves.
  const active = document.activeElement
  const writing =
    active instanceof HTMLElement && layer.contains(active) ? active : null
  const move = (parent: HTMLElement) => {
    if (layer.parentElement !== parent) parent.append(layer)
    writing?.focus()
  }
  if (!floating || !float) {
    move(slot)
    space.style.removeProperty('height')
    return false
  }
  const footer = slot.closest<HTMLElement>('.aui-thread-viewport-footer')
  const track = footer?.closest<HTMLElement>('.appearance-conversation-track')
  if (!footer || !track) return false
  const footerBox = footer.getBoundingClientRect()
  const trackBox = track.getBoundingClientRect()
  const hiddenTrack = trackBox.width === 0 || footerBox.height === 0
  const area = hiddenTrack ? workColumn(slot) : null
  const areaBox = area?.getBoundingClientRect()
  const padding = hiddenTrack
    ? 12
    : Number.parseFloat(getComputedStyle(footer).paddingBottom) || 0
  const foot =
    hiddenTrack && areaBox && areaBox.width > 0
      ? areaBox.bottom - padding
      : footerBox.bottom - padding
  // When the conversation track is hidden (e.g. Spaces mode), keep the composer
  // sized to Chat's standard measure and centered strictly inside the work
  // column so `--composer-scale` (1.1x) never overflows across the sidebar or
  // past the viewport edge.
  const chatMaxWidth = 680
  const safeSideInset = 24
  let hostLeft = trackBox.left
  let hostWidth = trackBox.width
  if (hiddenTrack && areaBox && areaBox.width > 0) {
    const usable = Math.max(0, areaBox.width - safeSideInset * 2)
    // Divide by 1.1 because `.appearance-composer-track` scales 100% by `--composer-scale: 1.1`.
    hostWidth = Math.min(Math.round(chatMaxWidth / 1.1), Math.round(usable / 1.1))
    hostLeft = Math.round(areaBox.left + (areaBox.width - hostWidth) / 2)
  }
  const trackStyle = getComputedStyle(track)
  // What the track's own container queries decide (the narrow page padding and
  // avatar gutter) and the limit it resolves against the thread's viewport, so
  // the composer's sizing rules compute the box they compute in the thread.
  for (const name of [
    '--appearance-composer-limit',
    '--appearance-track-side',
    '--appearance-composer-inset',
    '--appearance-avatar-width',
    '--appearance-page-padding',
  ]) {
    const value = trackStyle.getPropertyValue(name)
    if (value) place(float.host, name, value)
  }
  if (hiddenTrack && areaBox && areaBox.width > 0) {
    const limitPx = Math.max(
      240,
      Math.min(chatMaxWidth, Math.round(areaBox.width - safeSideInset * 2)),
    )
    place(float.host, '--appearance-composer-limit', `${limitPx}px`)
  }
  // The height the transcript loses is the composer's own: the footer is down
  // to the placeholder now, and measuring the footer would make the placeholder
  // the height of itself.
  const card = layer.querySelector<HTMLElement>(COMPOSER)
  const height = card
    ? card.getBoundingClientRect().height
    : footerBox.height - padding
  // A fixed box is laid against the layout viewport, which a phone's keyboard
  // does not shrink: the composer rides above the keyboard where there is one.
  const view = window.visualViewport
  const visible = Math.min(
    foot,
    view ? view.offsetTop + view.height : window.innerHeight,
  )
  place(float.host, 'left', `${hostLeft}px`)
  place(float.host, 'width', `${hostWidth}px`)
  place(float.host, 'bottom', `${Math.max(0, window.innerHeight - visible)}px`)
  if (!hiddenTrack) place(space, 'height', `${Math.max(0, height)}px`)
  move(float.track)
  return true
}

/**
 * Measures the floated composer again whenever what it reproduces changes: the
 * column's track resizing with the window, a sidebar or a dock, the composer
 * growing where it stands (a wrapped line, an attachment, the slash menu), the
 * keyboard taking part of a phone's screen, and the page scrolling under a
 * box that is not fixed to it. Once a frame, and no more. What is watched is
 * read again after each measure, so a composer put in the layer afresh is the
 * one measured from then on. Returns the stop, and does nothing while the
 * composer stands in its own place.
 */
export function followComposerBox(placement: ComposerPlacement): () => void {
  if (!placement.floating || !placement.float) return () => {}
  let waiting = 0
  const measure = () => {
    waiting = 0
    placeComposer(placement)
  }
  const queue = () => {
    if (waiting) return
    waiting = requestAnimationFrame(measure)
  }
  let watched: Array<HTMLElement | null> = []
  const sizes =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(queue)
  const watch = () => {
    const footer = placement.slot.closest<HTMLElement>(
      '.aui-thread-viewport-footer',
    )
    const next = [
      footer?.closest<HTMLElement>('.appearance-conversation-track') ?? null,
      footer,
      workColumn(placement.slot),
      placement.layer.querySelector<HTMLElement>(COMPOSER),
    ]
    if (
      next.length === watched.length &&
      next.every((element, index) => element === watched[index])
    )
      return
    for (const element of watched) if (element) sizes?.unobserve(element)
    watched = next
    for (const element of watched) if (element) sizes?.observe(element)
  }
  // The composer's element is portalled once, but a layout change may put a
  // different one in the layer: that is a different box to measure.
  const arrived =
    typeof MutationObserver === 'undefined'
      ? undefined
      : new MutationObserver(() => {
          watch()
          queue()
        })
  watch()
  arrived?.observe(placement.layer, { childList: true })
  window.addEventListener('resize', queue)
  window.addEventListener('theorem-appearance-reflow', queue)
  window.addEventListener('scroll', queue, true)
  window.visualViewport?.addEventListener('resize', queue)
  window.visualViewport?.addEventListener('scroll', queue)
  return () => {
    if (waiting) cancelAnimationFrame(waiting)
    sizes?.disconnect()
    arrived?.disconnect()
    window.removeEventListener('resize', queue)
    window.removeEventListener('theorem-appearance-reflow', queue)
    window.removeEventListener('scroll', queue, true)
    window.visualViewport?.removeEventListener('resize', queue)
    window.visualViewport?.removeEventListener('scroll', queue)
    watched = []
  }
}

let host: ComposerFloat | null = null
const listeners = new Set<() => void>()

function registered(next: ComposerFloat | null) {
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

/** The float's host once the shell has drawn it; the composer's slot reads it. */
export function useComposerFloat(): ComposerFloat | null {
  return useSyncExternalStore(
    subscribe,
    () => host,
    () => null,
  )
}

/**
 * The layer a focused scene lets the real composer stand in: above the artifact
 * stage, at the workspace's foot, as wide as the conversation's track so the
 * composer's own sizing rules compute the box they do in the thread.
 *
 * The layer itself takes no press — it is a column-wide box, and a scene press
 * anywhere in it but the composer's own card is the scene's. The card's box is
 * the one interactive part, and it is registered as the overlay it is: whatever
 * else floats over the same picture (the app's dock, a note) keeps clear of it,
 * the way the dock and the notes keep clear of each other. Without that, a dock
 * that has to leave its preferred corner lands under the composer — the layer
 * paints above the stage — and the composer takes the press that was meant for
 * the dock's control.
 */
/**
 * Measures the live floating composer's top edge (in px from viewport bottom) so
 * the shared workbench dock always sits cleanly above it without overlap (CW-04).
 */
export function useFloatingComposerInset(fallbackPx = 0): {
  bottomPx: number
  heightPx: number
  visible: boolean
  areaLeft: number
  areaWidth: number
} {
  const float = useComposerFloat()
  const [metrics, setMetrics] = useState({
    bottomPx: fallbackPx,
    heightPx: 0,
    visible: false,
    areaLeft: 0,
    areaWidth: 0,
  })
  useEffect(() => {
    const hostEl = float?.host
    const trackEl = float?.track
    const areaEl = workColumn(null)
    const measureArea = () => {
      const box = areaEl?.getBoundingClientRect()
      return box && box.width > 0
        ? { areaLeft: Math.round(box.left), areaWidth: Math.round(box.width) }
        : { areaLeft: 0, areaWidth: 0 }
    }
    if (!hostEl || !trackEl) {
      setMetrics({
        bottomPx: fallbackPx,
        heightPx: 0,
        visible: false,
        ...measureArea(),
      })
      return
    }
    let frame = 0
    const measure = () => {
      frame = 0
      const area = measureArea()
      const card =
        trackEl.querySelector<HTMLElement>(COMPOSER) ??
        (trackEl.children.length > 0 ? trackEl : null)
      if (!card) {
        setMetrics({
          bottomPx: fallbackPx,
          heightPx: 0,
          visible: false,
          ...area,
        })
        return
      }
      const rect = card.getBoundingClientRect()
      if (rect.height <= 0 || rect.width <= 0) {
        setMetrics({
          bottomPx: fallbackPx,
          heightPx: 0,
          visible: false,
          ...area,
        })
        return
      }
      const bottomOffset = Math.max(0, window.innerHeight - rect.top)
      setMetrics((prev) =>
        Math.abs(prev.bottomPx - bottomOffset) < 1 &&
        Math.abs(prev.heightPx - rect.height) < 1 &&
        prev.areaLeft === area.areaLeft &&
        prev.areaWidth === area.areaWidth &&
        prev.visible
          ? prev
          : {
              bottomPx: bottomOffset,
              heightPx: rect.height,
              visible: true,
              ...area,
            },
      )
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    const resize =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(queue)
    resize?.observe(hostEl)
    resize?.observe(trackEl)
    if (areaEl) resize?.observe(areaEl)
    const mutation =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(queue)
    mutation?.observe(trackEl, { childList: true, subtree: true })
    window.addEventListener('resize', queue)
    window.visualViewport?.addEventListener('resize', queue)
    window.visualViewport?.addEventListener('scroll', queue)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize?.disconnect()
      mutation?.disconnect()
      window.removeEventListener('resize', queue)
      window.visualViewport?.removeEventListener('resize', queue)
      window.visualViewport?.removeEventListener('scroll', queue)
    }
  }, [float, fallbackPx])
  return metrics
}

export function ComposerFloatHost() {
  const track = useRef<HTMLElement | null>(null)
  const draggable = useArtifactComposerSlot((s) => s.draggable)
  const stageTone = useArtifactComposerSlot((s) => s.stageTone)
  const dragOffset = useArtifactComposerSlot((s) => s.dragOffset)
  const dragging = useArtifactComposerSlot((s) => s.dragging)
  const bottomInsetPx = useArtifactComposerSlot((s) => s.bottomInsetPx)
  const announcement = useArtifactComposerSlot((s) => s.announcement)
  useEffect(() => {
    refreshLiquidGlass()
  }, [stageTone])
  const attach = useCallback((element: HTMLDivElement | null) => {
    const box = element?.querySelector<HTMLElement>(
      '[data-composer-float-track]',
    )
    track.current = box ?? null
    registered(element && box ? { host: element, track: box } : null)
  }, [])
  // Told again whenever the composer's own box changes, not only when the layer
  // mounts: it floats later than the layer does, and it grows where it floats (a
  // wrapped line, an attachment, the tools). A box of no size covers nothing, so
  // the same registration is the composer standing in the thread.
  useEffect(() => {
    const box = track.current
    if (!box) return
    let cleanup = () => {}
    const announce = () => {
      cleanup()
      cleanup = keepClear(box)
    }
    announce()
    const sizes =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(announce)
    sizes?.observe(box)
    return () => {
      sizes?.disconnect()
      cleanup()
    }
  }, [dragOffset, bottomInsetPx])

  const tx = dragOffset ? dragOffset.x : 0
  const ty = dragOffset ? dragOffset.y : bottomInsetPx > 0 ? -bottomInsetPx : 0
  const hasTransform = dragOffset !== null || bottomInsetPx > 0

  return (
    <div
      ref={attach}
      data-composer-float=""
      data-cdf-surface="bottom-composer"
      data-surface-role="composer"
      data-composer-moved={dragOffset ? 'true' : undefined}
      data-stage-tone={stageTone ?? undefined}
      className={`appearance-conversation-track pointer-events-none fixed z-[31] flex flex-col${
        stageTone === 'dark' ? ' dark' : ''
      }`}
    >
      {draggable && (
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      )}
      <div
        data-composer-float-track=""
        style={
          hasTransform
            ? { transform: `translate3d(${tx}px, ${ty}px, 0)` }
            : undefined
        }
        className={`appearance-composer-track pointer-events-auto${
          draggable && !dragging
            ? ' transition-transform duration-300 ease-out motion-reduce:transition-none'
            : ''
        }`}
      />
    </div>
  )
}
