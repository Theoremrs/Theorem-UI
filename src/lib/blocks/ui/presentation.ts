// SOURCING: none: the presentation a page sends a frame (sandbox/presentation.ts),
// as a component inside that frame reads it. A library module cannot import the
// frame's own modules (a library resolves only `./name` beside it), so the kit
// reads the same facts where the App reads them: `theorem.presentation` on the
// frame's bridge. Outside a Theorem frame there is no bridge, and a Stage there
// is a plain picture with the aspect it was given.
import { useSyncExternalStore } from 'react'

/** A rectangle in CSS pixels. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Where a frame is shown and the room it has: what `presentation.changed`
 * carries (sandbox/protocol.ts: Presentation), every part optional beyond the
 * mode and the room so an older page that sends less changes nothing.
 */
export interface SafeArea {
  top: number
  right: number
  bottom: number
  left: number
}

export interface FramePresentation {
  mode: 'inline' | 'panel' | 'expanded'
  width: number
  height: number
  /** Device pixels per CSS pixel, for backing buffers only. */
  dpr?: number
  /** The host's own overlays, in CSS pixels from the frame's top left. */
  exclusions?: ReadonlyArray<Box>
  /** Rectangular convenience safe-area insets derived from host overlays (N-07). */
  safeArea?: SafeArea
  /** Primary unobstructed usable interaction bounds within the frame (N-07). */
  clearBounds?: Box
  /** Whether the frame is on screen; a hidden frame need not draw. */
  visible?: boolean
}

interface Bridge {
  presentation?: {
    now: () => FramePresentation | undefined
    onChange: (
      listener: (presentation: FramePresentation) => void,
    ) => () => void
  }
}

// Read each time, not held: a frame's bridge is made before the App's own
// scripts run (hosted-app.ts), and a test may give one later.
const bridge = () => (globalThis as { theorem?: Bridge }).theorem?.presentation

/** The presentation now, once the page has sent one. */
export const presentationNow = (): FramePresentation | undefined =>
  bridge()?.now()

/** Calls `listener` with the presentation now, if there is one, and after each change. */
export function onPresentation(
  listener: (presentation: FramePresentation) => void,
): () => void {
  return bridge()?.onChange(listener) ?? (() => {})
}

/** The presentation now, and again after each change. */
export function usePresentation(): FramePresentation | undefined {
  return useSyncExternalStore(onPresentation, presentationNow)
}
