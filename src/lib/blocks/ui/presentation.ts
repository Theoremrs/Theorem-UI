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
export interface FramePresentation {
  mode: 'inline' | 'panel' | 'expanded'
  width: number
  height: number
  /** Device pixels per CSS pixel, for backing buffers only. */
  dpr?: number
  /** The host's own overlays, in CSS pixels from the frame's top left. */
  exclusions?: ReadonlyArray<Box>
  /** Whether the frame is on screen; a hidden frame need not draw. */
  visible?: boolean
}

/** Host-provided safe-area insets around floating shell chrome (sidebar, rail, composer). */
export interface ChromeInsets {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
  readonly clearRect: Box
  readonly exclusions: ReadonlyArray<Box>
}

interface Bridge {
  presentation?: {
    now: () => FramePresentation | undefined
    onChange: (
      listener: (presentation: FramePresentation) => void,
    ) => () => void
    chromeInsets?: () => ChromeInsets
    onChromeInsets?: (listener: (insets: ChromeInsets) => void) => () => void
  }
}

const DEFAULT_INSETS: ChromeInsets = {
  top: 12,
  right: 12,
  bottom: 12,
  left: 12,
  clearRect: { x: 12, y: 12, width: 1000, height: 744 },
  exclusions: [],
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

/** Current host chrome safe-area insets (sidebar, rail, composer). */
export const chromeInsetsNow = (): ChromeInsets =>
  bridge()?.chromeInsets?.() ?? DEFAULT_INSETS

/** Calls `listener` with current chrome insets and whenever host chrome moves/resizes. */
export function onChromeInsets(
  listener: (insets: ChromeInsets) => void,
): () => void {
  return bridge()?.onChromeInsets?.(listener) ?? (() => {})
}

/** Reactive React hook returning live host chrome safe-area insets. */
export function useChromeInsets(): ChromeInsets {
  return useSyncExternalStore(onChromeInsets, chromeInsetsNow)
}
