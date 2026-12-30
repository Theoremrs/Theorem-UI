// SOURCING: none: where the page shows this frame and the room it has, as the
// page sends it (`presentation.changed`). It is written on the root as
// `data-theorem-presentation` and `--theorem-available-width/height` for CSS,
// and told to listeners, so an App fits its picture to the room it is given
// instead of to the size the host first gave its frame. The App keeps
// running across a change: nothing here reloads it.
import type { Presentation } from './protocol'

/** Dispatched on window after each change, for code that does not use `onChange`. */
export const PRESENTATION_EVENT = 'theorem:presentation'

let current: Presentation | undefined
const listeners = new Set<(presentation: Presentation) => void>()
let asked = false
let report: (() => void) | undefined

/**
 * Calls `tell` once this App has asked where it is shown. The page keeps an App
 * that never asks out from under what it lays over the stage, since that App
 * cannot keep its own controls clear of it.
 */
export function whenPresentationRead(tell: () => void): void {
  report = tell
  if (asked) tell()
}

function read(): void {
  if (asked) return
  asked = true
  report?.()
}

export function applyPresentation(presentation: Presentation): void {
  current = presentation
  const root = document.documentElement
  root.dataset.theoremPresentation = presentation.mode
  root.style.setProperty('--theorem-available-width', `${presentation.width}px`)
  root.style.setProperty('--theorem-available-height', `${presentation.height}px`)
  const safe = presentation.safeArea ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const clear = presentation.clearBounds ?? {
    x: safe.left,
    y: safe.top,
    width: Math.max(0, presentation.width - safe.left - safe.right),
    height: Math.max(0, presentation.height - safe.top - safe.bottom),
  }
  root.style.setProperty('--theorem-safe-area-top', `${safe.top}px`)
  root.style.setProperty('--theorem-safe-area-right', `${safe.right}px`)
  root.style.setProperty('--theorem-safe-area-bottom', `${safe.bottom}px`)
  root.style.setProperty('--theorem-safe-area-left', `${safe.left}px`)
  root.style.setProperty('--theorem-clear-x', `${clear.x}px`)
  root.style.setProperty('--theorem-clear-y', `${clear.y}px`)
  root.style.setProperty('--theorem-clear-width', `${clear.width}px`)
  root.style.setProperty('--theorem-clear-height', `${clear.height}px`)
  for (const listener of listeners) listener(presentation)
  window.dispatchEvent(new Event(PRESENTATION_EVENT))
}

/** The presentation now, once the page has sent one. */
export const presentationNow = (): Presentation | undefined => {
  read()
  return current
}

/** Calls `listener` with the presentation now, if there is one, and after each change. */
export function onPresentation(listener: (presentation: Presentation) => void): () => void {
  read()
  listeners.add(listener)
  if (current) listener(current)
  return () => listeners.delete(listener)
}
