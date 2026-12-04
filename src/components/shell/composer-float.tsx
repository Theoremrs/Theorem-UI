// SOURCING: React (an external store over the one host element, as
// workspace-surface.tsx publishes the surface, and createPortal, so the
// composer's element moves between the conversation and the float without a
// second React tree).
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
import { useCallback, useSyncExternalStore } from 'react'

/** The fixed layer's two elements: the box's parent and the composer's box. */
export type ComposerFloat = {
  host: HTMLElement
  track: HTMLElement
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
}: {
  floating: boolean
  layer: HTMLElement
  slot: HTMLElement
  space: HTMLElement
  float: ComposerFloat | null
}): boolean {
  if (!floating || !float) {
    if (layer.parentElement !== slot) slot.append(layer)
    space.style.height = ''
    return false
  }
  const footer = slot.closest<HTMLElement>('.aui-thread-viewport-footer')
  const track = footer?.closest<HTMLElement>('.appearance-conversation-track')
  if (!footer || !track) return false
  const footerBox = footer.getBoundingClientRect()
  const trackBox = track.getBoundingClientRect()
  const padding = Number.parseFloat(getComputedStyle(footer).paddingBottom) || 0
  const foot = footerBox.bottom - padding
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
    if (value) float.host.style.setProperty(name, value)
  }
  float.host.style.left = `${trackBox.left}px`
  float.host.style.width = `${trackBox.width}px`
  float.host.style.bottom = `${window.innerHeight - foot}px`
  space.style.height = `${Math.max(0, footerBox.height - padding)}px`
  const active = document.activeElement
  const held = active instanceof HTMLElement && layer.contains(active)
  if (layer.parentElement !== float.track) float.track.append(layer)
  // Moving an element in the document takes focus with it; the person was
  // writing in the composer, so focus goes back where it was.
  if (held) active.focus()
  return true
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
 */
export function ComposerFloatHost() {
  const attach = useCallback((element: HTMLDivElement | null) => {
    const track = element?.querySelector<HTMLElement>(
      '[data-composer-float-track]',
    )
    registered(element && track ? { host: element, track } : null)
  }, [])
  return (
    <div
      ref={attach}
      data-composer-float=""
      className="appearance-conversation-track pointer-events-none fixed z-[31] flex flex-col"
    >
      <div
        data-composer-float-track=""
        className="appearance-composer-track pointer-events-auto"
      />
    </div>
  )
}
