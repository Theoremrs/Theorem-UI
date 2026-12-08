// SOURCING: none: where the page shows this frame and the room it has, as the
// page sends it (`presentation.changed`). It is written on the root as
// `data-theorem-presentation`, `--theorem-available-width/height` and the safe
// region `--theorem-safe-top/right/bottom/left` for CSS, and told to listeners, so an App fits its picture to the room it is given
// instead of to the size the host first gave its frame. The App keeps
// running across a change: nothing here reloads it.
import type { Presentation } from './protocol'

/** Dispatched on window after each change, for code that does not use `onChange`. */
export const PRESENTATION_EVENT = 'theorem:presentation'

let current: Presentation | undefined
const listeners = new Set<(presentation: Presentation) => void>()

/** How far in from each edge the host's own overlays reach, in CSS px. */
export interface SafeInsets {
  top: number
  right: number
  bottom: number
  left: number
}

/**
 * The room each edge loses to what the host lays over the frame: a panel as
 * tall as half the frame or more (the glass sidebar, a dossier) takes the side
 * it stands on; anything shorter (the composer, a chip) takes the top or the
 * foot, by which half it sits in. The picture may still run under all of
 * them; this is where an App's own notes and controls stay clear of them.
 */
export function safeInsets(presentation: Presentation): SafeInsets {
  const { width, height } = presentation
  const insets: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 }
  for (const box of presentation.exclusions ?? []) {
    if (box.width <= 0 || box.height <= 0) continue
    if (box.height >= height / 2) {
      if (box.x + box.width / 2 < width / 2) insets.left = Math.max(insets.left, box.x + box.width)
      else insets.right = Math.max(insets.right, width - box.x)
    } else if (box.y + box.height / 2 < height / 2) {
      insets.top = Math.max(insets.top, box.y + box.height)
    } else {
      insets.bottom = Math.max(insets.bottom, height - box.y)
    }
  }
  const clamp = (value: number, most: number) => Math.round(Math.min(most, Math.max(0, value)))
  return {
    top: clamp(insets.top, height),
    right: clamp(insets.right, width),
    bottom: clamp(insets.bottom, height),
    left: clamp(insets.left, width),
  }
}

export function applyPresentation(presentation: Presentation): void {
  current = presentation
  const root = document.documentElement
  root.dataset.theoremPresentation = presentation.mode
  root.style.setProperty('--theorem-available-width', `${presentation.width}px`)
  root.style.setProperty('--theorem-available-height', `${presentation.height}px`)
  const safe = safeInsets(presentation)
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    root.style.setProperty(`--theorem-safe-${edge}`, `${safe[edge]}px`)
  }
  for (const listener of listeners) listener(presentation)
  window.dispatchEvent(new Event(PRESENTATION_EVENT))
}

/** The presentation now, once the page has sent one. */
export const presentationNow = (): Presentation | undefined => current

/** Calls `listener` with the presentation now, if there is one, and after each change. */
export function onPresentation(listener: (presentation: Presentation) => void): () => void {
  listeners.add(listener)
  if (current) listener(current)
  return () => listeners.delete(listener)
}
