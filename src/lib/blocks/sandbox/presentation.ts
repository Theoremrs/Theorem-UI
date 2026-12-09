// SOURCING: none: where the page shows this frame and the room it has, as the
// page sends it (`presentation.changed`). It is written on the root as
// `data-theorem-presentation`, `--theorem-available-width/height`, and host
// chrome safe-area CSS custom properties (`--theorem-chrome-top/right/bottom/left`),
// so full-bleed artifacts extend behind the sidebar and composer while authored
// labels and controls automatically stay clear of application chrome.
import type { ChromeInsets, Presentation, PresentationExclusion } from './protocol'

/** Dispatched on window after each change, for code that does not use `onChange`. */
export const PRESENTATION_EVENT = 'theorem:presentation'
/** Dispatched on window when host chrome safe-area insets change. */
export const CHROME_INSETS_EVENT = 'theorem:chrome-insets'

const DEFAULT_INSET_PAD = 12
const CHROME_GAP = 10

let current: Presentation | undefined
let currentInsets: ChromeInsets | undefined
const listeners = new Set<(presentation: Presentation) => void>()
const insetListeners = new Set<(insets: ChromeInsets) => void>()

/**
 * Derives clear safe-area insets (sidebar, rail, composer, top pill) from the
 * host's live `presentation.exclusions` without wasting an entire edge band for
 * tiny corner badges.
 */
export function computeChromeInsets(
  viewport: { width: number; height: number },
  exclusions: ReadonlyArray<PresentationExclusion> = [],
): ChromeInsets {
  const vw = Math.max(1, Math.round(viewport.width))
  const vh = Math.max(1, Math.round(viewport.height))
  let left = DEFAULT_INSET_PAD
  let top = DEFAULT_INSET_PAD
  let right = DEFAULT_INSET_PAD
  let bottom = DEFAULT_INSET_PAD

  const minClearW = Math.min(vw - 24, Math.max(140, vw * 0.42))
  const minClearH = Math.min(vh - 24, Math.max(140, vh * 0.36))

  for (const raw of exclusions) {
    if (raw.width <= 0 || raw.height <= 0) continue
    const exLeft = Math.max(0, raw.x)
    const exTop = Math.max(0, raw.y)
    const exRight = Math.min(vw, raw.x + raw.width)
    const exBottom = Math.min(vh, raw.y + raw.height)
    const exW = exRight - exLeft
    const exH = exBottom - exTop
    if (exW <= 0 || exH <= 0) continue

    const widthRatio = exW / vw
    const heightRatio = exH / vh
    const crossesHorizCenter = exLeft < vw * 0.6 && exRight > vw * 0.4
    const crossesVertCenter = exTop < vh * 0.6 && exBottom > vh * 0.4

    // Left sidebar or vertical navigation rail.
    if (
      exLeft <= vw * 0.22 &&
      exRight < vw * 0.55 &&
      (heightRatio >= 0.45 || (crossesVertCenter && heightRatio >= 0.32))
    ) {
      left = Math.max(left, Math.min(vw - right - minClearW, Math.round(exRight + CHROME_GAP)))
      continue
    }

    // Right vertical dock / inspector sidebar.
    if (
      exRight >= vw * 0.78 &&
      exLeft > vw * 0.45 &&
      (heightRatio >= 0.45 || (crossesVertCenter && heightRatio >= 0.32))
    ) {
      right = Math.max(right, Math.min(vw - left - minClearW, Math.round(vw - exLeft + CHROME_GAP)))
      continue
    }

    // Bottom composer / dock / status bar.
    if (
      exBottom >= vh * 0.72 &&
      exTop > vh * 0.35 &&
      heightRatio < 0.55 &&
      (widthRatio >= 0.3 || (crossesHorizCenter && widthRatio >= 0.2))
    ) {
      bottom = Math.max(bottom, Math.min(vh - top - minClearH, Math.round(vh - exTop + CHROME_GAP)))
      continue
    }

    // Top bar / stage chrome (`Show conversation` pill, header bar).
    if (exTop <= vh * 0.18 && exBottom < vh * 0.35 && exH <= 72) {
      top = Math.max(top, Math.min(vh - bottom - minClearH, Math.round(exBottom + CHROME_GAP)))
    }
  }

  left = Math.max(DEFAULT_INSET_PAD, Math.round(left))
  top = Math.max(DEFAULT_INSET_PAD, Math.round(top))
  right = Math.max(DEFAULT_INSET_PAD, Math.round(right))
  bottom = Math.max(DEFAULT_INSET_PAD, Math.round(bottom))

  return {
    top,
    right,
    bottom,
    left,
    clearRect: {
      x: left,
      y: top,
      width: Math.max(1, vw - left - right),
      height: Math.max(1, vh - top - bottom),
    },
    exclusions,
  }
}

export function applyPresentation(presentation: Presentation): void {
  current = presentation
  const root = document.documentElement
  root.dataset.theoremPresentation = presentation.mode
  root.style.setProperty('--theorem-available-width', `${presentation.width}px`)
  root.style.setProperty('--theorem-available-height', `${presentation.height}px`)
  const insets = computeChromeInsets(
    { width: presentation.width, height: presentation.height },
    presentation.exclusions ?? [],
  )
  currentInsets = insets
  root.style.setProperty('--theorem-chrome-top', `${insets.top}px`)
  root.style.setProperty('--theorem-chrome-right', `${insets.right}px`)
  root.style.setProperty('--theorem-chrome-bottom', `${insets.bottom}px`)
  root.style.setProperty('--theorem-chrome-left', `${insets.left}px`)
  if (typeof window !== 'undefined') {
    ;(window as unknown as { __THEOREM_CHROME_INSETS__?: ChromeInsets }).__THEOREM_CHROME_INSETS__ =
      insets
  }
  for (const listener of listeners) listener(presentation)
  for (const listener of insetListeners) listener(insets)
  window.dispatchEvent(new Event(PRESENTATION_EVENT))
  window.dispatchEvent(new Event(CHROME_INSETS_EVENT))
}

/** The presentation now, once the page has sent one. */
export const presentationNow = (): Presentation | undefined => current

/** Current host chrome safe-area insets (with safe defaults before first host message). */
export function chromeInsetsNow(): ChromeInsets {
  if (currentInsets) return currentInsets
  const w = typeof window !== 'undefined' ? window.innerWidth || 1024 : 1024
  const h = typeof window !== 'undefined' ? window.innerHeight || 768 : 768
  return computeChromeInsets({ width: w, height: h }, [])
}

/** Calls `listener` with the presentation now, if there is one, and after each change. */
export function onPresentation(listener: (presentation: Presentation) => void): () => void {
  listeners.add(listener)
  if (current) listener(current)
  return () => listeners.delete(listener)
}

/** Calls `listener` immediately with current chrome insets and whenever host chrome moves/resizes. */
export function onChromeInsets(listener: (insets: ChromeInsets) => void): () => void {
  insetListeners.add(listener)
  listener(chromeInsetsNow())
  return () => insetListeners.delete(listener)
}
