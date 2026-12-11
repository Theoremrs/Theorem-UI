// SOURCING: ResizeObserver; the page's end of `presentation.changed`
// (sandbox/presentation.ts). A frame is told where it is shown and the room
// it has once it connects and whenever either changes, so an App sizes its
// picture to the room and is never reloaded to fit.
import { createContext } from 'react'
import type { FrameConnection } from './executor'
import { call } from './sandbox/protocol'
import type {
  Presentation,
  PresentationClearBounds,
  PresentationExclusion,
  PresentationMode,
  PresentationSafeArea,
  SandboxMethods,
} from './sandbox/protocol'

/** Where the frames inside are shown; a reply's are `inline` unless a surface says otherwise. */
export const FramePresentation = createContext<PresentationMode>('inline')

/** The attribute on the element whose height a panel's or an expanded frame's room is. */
export const PRESENTATION_ROOM = 'data-presentation-room'

/** The mark the host sets on the element it shows a runtime in, and its on-screen value. */
export const PRESENTATION_VISIBLE = 'data-visible'

/**
 * The mark on a host overlay a frame must keep clear of: the composer that
 * stays usable over a scene, the App's own actions menu, the host's own
 * control. Nothing inside a frame sets it.
 */
export const PRESENTATION_EXCLUSION = 'data-runtime-exclusion'

/**
 * The element the host shows a runtime in (artifact-runtime-host). An overlay
 * inside one is that runtime's frame's to keep clear of; a frame is told about
 * its own and the page's, never another runtime's.
 */
export const RUNTIME_ELEMENT = '[data-slot="artifact-runtime"]'

// The height an inline frame may fill: a page laid out by its viewport (100vh)
// has none of its own, so it gets most of the window, within what reads as one
// figure in a reply. The bounds are written once, here, for both the page's own
// frame and what `presentation.changed` tells it.
const INLINE_FILL_MIN = 360
const INLINE_FILL_MAX = 720
const INLINE_FILL_SHARE = 0.7

/** The height an inline frame may fill, in pixels now. */
export function inlineFillHeight(): number {
  return Math.round(
    Math.min(
      INLINE_FILL_MAX,
      Math.max(INLINE_FILL_MIN, window.innerHeight * INLINE_FILL_SHARE),
    ),
  )
}

/**
 * What the holder of a frame tells it about where it is shown, beyond its mode
 * (D1, D5). Every part is a getter: the holder may publish a different room,
 * other overlays or another on-screen state between two measurements.
 */
export type PresentationEnvironment = {
  /**
   * The element whose rectangle the frame fills: the holder's own slot. Given,
   * it is the room; a frame drawn in place keeps the ancestry lookup.
   */
  room?: () => HTMLElement | null
  /** Host overlays to keep clear of, in CSS px from the frame's top-left. */
  exclusions?: () => Array<PresentationExclusion> | undefined
  /** Whether the frame is on screen now: a hidden frame should pause drawing. */
  visible?: () => boolean
}

/**
 * The element whose height this frame's rectangle follows, if it has one: the
 * room its holder publishes, or else the one it is drawn inside.
 */
export function presentationRoom(
  element: HTMLElement,
  room?: () => HTMLElement | null,
): HTMLElement | null {
  return room ? room() : element.closest<HTMLElement>(`[${PRESENTATION_ROOM}]`)
}

/**
 * Whether the element the host shows this frame in is on screen: the host keeps
 * the runtime working while it is hidden (`data-visible`), and the frame may
 * stop drawing then.
 */
export function frameVisible(element: HTMLElement): boolean {
  return (
    element.closest<HTMLElement>(`[${PRESENTATION_VISIBLE}]`)?.dataset
      .visible !== 'false'
  )
}

/**
 * Derive convenience rectangular safe-area insets and clear usable bounds from
 * live host exclusions without discarding the full irregular exclusions array (N-07).
 */
export function computePresentationSafeArea(
  width: number,
  height: number,
  exclusions: ReadonlyArray<PresentationExclusion> | undefined,
): { safeArea: PresentationSafeArea; clearBounds: PresentationClearBounds } {
  const w = Math.max(0, Math.round(width))
  const h = Math.max(0, Math.round(height))
  if (!exclusions?.length || w === 0 || h === 0) {
    return {
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
      clearBounds: { x: 0, y: 0, width: w, height: h },
    }
  }
  let top = 0
  let right = 0
  let bottom = 0
  let left = 0

  for (const box of exclusions) {
    const x0 = Math.max(0, box.x)
    const y0 = Math.max(0, box.y)
    const x1 = Math.min(w, box.x + box.width)
    const y1 = Math.min(h, box.y + box.height)
    const bw = x1 - x0
    const bh = y1 - y0
    if (bw <= 0 || bh <= 0) continue

    // Left vertical navigation / drawer overlay.
    if (x0 <= 28 && x1 < w * 0.6 && bh >= h * 0.45) {
      left = Math.max(left, Math.round(x1))
      continue
    }
    // Right vertical side panel / inspector overlay.
    if (x1 >= w - 28 && x0 > w * 0.4 && bh >= h * 0.45) {
      right = Math.max(right, Math.round(w - x0))
      continue
    }
    // Bottom horizontal / floating composer or status overlay.
    if (y1 >= h * 0.72 && y0 >= h * 0.4 && bh < h * 0.6) {
      bottom = Math.max(bottom, Math.round(h - y0))
      continue
    }
    // Top standing host control ("Show conversation") or header band.
    if (y0 <= 36 && y1 <= h * 0.35) {
      top = Math.max(top, Math.round(y1))
    }
  }

  if (left + right > w) {
    right = Math.max(0, w - left)
  }
  if (top + bottom > h) {
    bottom = Math.max(0, h - top)
  }
  return {
    safeArea: { top, right, bottom, left },
    clearBounds: {
      x: left,
      y: top,
      width: Math.max(0, w - left - right),
      height: Math.max(0, h - top - bottom),
    },
  }
}

function measure(
  element: HTMLElement,
  mode: PresentationMode,
  environment: PresentationEnvironment,
): Presentation {
  const room = presentationRoom(element, environment.room)
  const width = Math.round(
    element.clientWidth || element.getBoundingClientRect().width,
  )
  const height =
    mode === 'inline' || !room ? inlineFillHeight() : room.clientHeight
  const exclusions = environment.exclusions?.()
  const derived =
    exclusions && exclusions.length > 0
      ? computePresentationSafeArea(width, height, exclusions)
      : undefined
  return {
    mode,
    width,
    height,
    dpr: window.devicePixelRatio,
    ...(environment.visible && { visible: environment.visible() }),
    ...(exclusions && { exclusions }),
    ...(derived && {
      safeArea: derived.safeArea,
      clearBounds: derived.clearBounds,
    }),
  }
}

/**
 * The host's own overlays standing over `element`: the elements the page marks
 * as over a frame's content (D3, D5), such as the composer that stays usable
 * while a scene is open. A rectangle can lie at or past the frame's own foot —
 * the overlay is where the host put it, and a frame that ends before it has
 * nothing to keep clear — so nothing is dropped for being outside it.
 */
export function hostOverlays(element: HTMLElement): Array<HTMLElement> {
  const own = element.closest(RUNTIME_ELEMENT)
  const overlays: Array<HTMLElement> = []
  for (const overlay of document.querySelectorAll<HTMLElement>(
    `[${PRESENTATION_EXCLUSION}]`,
  )) {
    // A mark inside the frame's own container is the frame's, not an overlay.
    if (overlay === element || overlay.contains(element)) continue
    // Another runtime's overlay stands over that runtime's frame, not this
    // one's: a hidden runtime keeps its last transform, so its menu would
    // otherwise be reported at a place it no longer occupies. The host's own
    // chrome — the composer, the focused workspace's control — belongs to no
    // runtime and is every frame's to keep clear of.
    const owner = overlay.closest(RUNTIME_ELEMENT)
    if (owner && owner !== own) continue
    // A hidden or inert overlay is not in the way.
    if (overlay.closest('[inert], [hidden]')) continue
    overlays.push(overlay)
  }
  return overlays
}

/**
 * Where the host's own overlays are, in CSS px from `element`'s top-left (D3,
 * D5): what a Dock, a Stage or a note keeps clear of.
 */
export function hostExclusions(
  element: HTMLElement,
): Array<PresentationExclusion> | undefined {
  const origin = element.getBoundingClientRect()
  const exclusions: Array<PresentationExclusion> = []
  for (const overlay of hostOverlays(element)) {
    const rect = overlay.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    exclusions.push({
      x: Math.round(rect.left - origin.left),
      y: Math.round(rect.top - origin.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
  }
  return exclusions.length ? exclusions : undefined
}

/**
 * Sends `connection`'s frame its presentation, measured on `element`, now and
 * after each change of size, of `mode()`, or of what its holder publishes.
 * Returns `update`, to call when the mode changes, and `stop`.
 */
export function followPresentation(
  connection: FrameConnection,
  element: HTMLElement,
  mode: () => PresentationMode,
  environment: PresentationEnvironment = {},
): { update: () => void; stop: () => void } {
  let sent = ''
  let send = () => {}
  let active = true
  /** The scroll frame already waiting, if one is. */
  let waiting = 0
  // A scroll moves the frame and the page's overlays over each other without
  // resizing either, so the room a frame keeps clear changes with nothing
  // observed. Re-measure once per frame, not once per scroll event.
  const scrolled = () => {
    if (waiting) return
    waiting = requestAnimationFrame(() => {
      waiting = 0
      send()
    })
  }
  const observer = new ResizeObserver(() => send())
  // An overlay stands over a frame by the page's mark, not by being inside it,
  // so it can move or grow without resizing the frame or its room: the composer
  // takes a wrapped line where it floats, and the scene has to keep clear of
  // where it is now. Each overlay is watched for its own size; which ones there
  // are is read again after every measure, so one that arrives is watched from
  // then on.
  let overlays: Array<HTMLElement> = []
  const overlaySizes =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => send())
  const watchOverlays = () => {
    if (!environment.exclusions) return
    const next = hostOverlays(element)
    if (
      next.length === overlays.length &&
      next.every((overlay, index) => overlay === overlays[index])
    )
      return
    overlays = next
    overlaySizes?.disconnect()
    for (const overlay of overlays) overlaySizes?.observe(overlay)
  }
  // The host takes a runtime off screen by marking the element it shows it in;
  // that is a change to tell the frame about, though nothing was resized.
  const marked = environment.visible
    ? element.closest(`[${PRESENTATION_VISIBLE}]`)
    : null
  const marking =
    marked && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => send())
      : undefined
  // When host overlays mount, unmount, toggle inert/hidden, or reposition
  // (floating sidebar, drawer, floating composer, or Show conversation pill),
  // their box may move or appear without resizing the frame. Watch document
  // exclusion mutations cleanly and coalesce to at most one frame.
  let observedRoom: HTMLElement | null = null
  const syncRoom = () => {
    const nextRoom = presentationRoom(element, environment.room)
    if (nextRoom === observedRoom) return
    if (observedRoom) observer.unobserve(observedRoom)
    observedRoom = nextRoom
    if (observedRoom) observer.observe(observedRoom)
  }
  const overlayTreeObserver =
    environment.exclusions &&
    typeof document !== 'undefined' &&
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
          for (const rec of records) {
            if (element.contains(rec.target)) continue
            if (
              rec.target instanceof Element &&
              rec.target.closest('[data-slot="artifact-runtime-layer"]')
            )
              continue
            scrolled()
            break
          }
        })
      : undefined
  void connection.connected.then(
    (rpc) => {
      if (!active) return
      send = () => {
        syncRoom()
        const presentation = measure(element, mode(), environment)
        watchOverlays()
        const key = JSON.stringify(presentation)
        if (key === sent) return
        sent = key
        // A frame without the App bridge (a cell's) does not serve it.
        void call<SandboxMethods, 'presentation.changed'>(
          rpc,
          'presentation.changed',
          presentation,
        ).catch(() => {})
      }
      send()
      observer.observe(element)
      syncRoom()
      marking?.observe(marked!, {
        attributes: true,
        attributeFilter: ['data-visible'],
      })
      overlayTreeObserver?.observe(document.body, {
        attributes: true,
        attributeFilter: [
          PRESENTATION_EXCLUSION,
          'style',
          'class',
          'hidden',
          'inert',
        ],
        childList: true,
        subtree: true,
      })
      window.addEventListener('resize', send)
      window.addEventListener('theorem-appearance-reflow', scrolled)
      window.addEventListener('scroll', scrolled, true)
      window.visualViewport?.addEventListener('resize', scrolled)
      window.visualViewport?.addEventListener('scroll', scrolled)
    },
    () => {},
  )
  return {
    update: () => send(),
    stop: () => {
      active = false
      observer.disconnect()
      observedRoom = null
      overlaySizes?.disconnect()
      marking?.disconnect()
      overlayTreeObserver?.disconnect()
      if (waiting) cancelAnimationFrame(waiting)
      window.removeEventListener('resize', send)
      window.removeEventListener('theorem-appearance-reflow', scrolled)
      window.removeEventListener('scroll', scrolled, true)
      window.visualViewport?.removeEventListener('resize', scrolled)
      window.visualViewport?.removeEventListener('scroll', scrolled)
    },
  }
}
