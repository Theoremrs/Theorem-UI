/**
 * Managed SceneryStack `Display` lifecycle and `<ScenerySurface />` React host.
 *
 * Implements SCENERY-INTEGRATION.md §4 (SI-03, SI-04, SI-05, SI-06, SI-07):
 * - Mounts a real `scenerystack/scenery` `Display` under the existing host.
 * - Scopes input (`listenToOnlyElement: true`, `assumeFullWindow: false`) so
 *   shell composer focus, typing, selection, and IME stay untouched.
 * - Resizes through an owned `ResizeObserver` with positive-integer clamping
 *   and zero-size suspension (never calling `resizeOnWindowResize()`).
 * - Shares one realm-wide UI `stepTimer` pump (never advancing model clocks).
 * - Cancels active gestures and disposes owned Display, Nodes, listeners,
 *   properties, observers, and timers cleanly on unmount.
 */
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { Bounds2 } from 'scenerystack/dot'
import { Display, Node } from 'scenerystack/scenery'
import { ensureSceneryRealm, incrementRealmDisplayCount } from './init'
import {
  computeSceneryChromeInsets,
  findComposerRect,
  isDarkCssColor,
} from './layout'
import type { SceneryChromeInsets, SceneryRect } from './layout'
import {
  markInstanceDisposed,
  registerDisplayInstance,
  registerNodeInstance,
  registerOwnedResource,
} from './registry'
import { acquireUiTimer } from './timer'
import type { UiTimerHandle } from './timer'
import { SceneTransform } from './transform'
import type { ScreenToWorldMatrix } from './transform'

interface PresentationBridge {
  presentation?: {
    now: () => { exclusions?: ReadonlyArray<SceneryRect> } | undefined
    onChange: (
      listener: (presentation: {
        exclusions?: ReadonlyArray<SceneryRect>
      }) => void,
    ) => () => void
  }
}

const RUNTIME_EXCLUSION_ATTR = 'data-runtime-exclusion'
const RUNTIME_SLOT_SELECTOR = '[data-slot="artifact-runtime"]'

function readPresentationBridge() {
  return (globalThis as { theorem?: PresentationBridge }).theorem?.presentation
}

function queryHostExclusionElements(container: HTMLElement): Array<HTMLElement> {
  if (typeof document === 'undefined') return []
  const own = container.closest(RUNTIME_SLOT_SELECTOR)
  const overlays: Array<HTMLElement> = []
  for (const overlay of document.querySelectorAll<HTMLElement>(
    `[${RUNTIME_EXCLUSION_ATTR}]`,
  )) {
    if (
      overlay === container ||
      overlay.contains(container) ||
      container.contains(overlay)
    ) {
      continue
    }
    const owner = overlay.closest(RUNTIME_SLOT_SELECTOR)
    if (owner && owner !== own) continue
    if (overlay.closest('[inert], [hidden]')) continue
    overlays.push(overlay)
  }
  return overlays
}

function measureDomExclusions(
  container: HTMLElement,
  overlays: ReadonlyArray<HTMLElement>,
): Array<SceneryRect> {
  if (overlays.length === 0) return []
  const origin = container.getBoundingClientRect()
  const boxes: Array<SceneryRect> = []
  for (const overlay of overlays) {
    const rect = overlay.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    boxes.push({
      x: Math.round(rect.left - origin.left),
      y: Math.round(rect.top - origin.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
  }
  return boxes
}

function normalizeExclusions(
  boxes: ReadonlyArray<SceneryRect> | undefined,
): ReadonlyArray<SceneryRect> {
  if (!boxes || boxes.length === 0) return []
  const out: Array<SceneryRect> = []
  for (const b of boxes) {
    if (b.width <= 0 || b.height <= 0) continue
    out.push({
      x: Math.round(b.x),
      y: Math.round(b.y),
      width: Math.round(b.width),
      height: Math.round(b.height),
    })
  }
  return out
}

function exclusionSignature(boxes: ReadonlyArray<SceneryRect>): string {
  return boxes.map((b) => `${b.x},${b.y},${b.width},${b.height}`).join(';')
}

export interface ScenerySurfaceOptions {
  /** Durable artifact identity for resource/instance provenance. */
  artifactId: string
  /** Initial domain bounds mapped to the stage. */
  domainBounds?: Bounds2
  /** Whether domain +Y points upward (default: true). */
  yUp?: boolean
  /** Presentation-only camera rotation in radians (default: 0). */
  cameraRotationRadians?: number
  /** Padding in CSS pixels around domainBounds (default: 32). */
  padding?: number
  /** Stage background fill (default: 'transparent'). */
  backgroundColor?: string
  /** Enable Scenery Parallel DOM accessibility (default: true). */
  accessibility?: boolean
  /** Fallback initial width when container has not yet laid out (default: 800). */
  initialWidth?: number
  /** Fallback initial height when container has not yet laid out (default: 600). */
  initialHeight?: number
}

export interface ScenerySurfaceHandle {
  readonly artifactId: string
  readonly display: Display
  readonly displayInstanceId: string
  readonly root: Node
  readonly rootNodeInstanceId: string
  readonly container: HTMLElement
  readonly transform: SceneTransform
  readonly disposed: boolean
  /** Stage-local CSS-pixel rectangles occupied by host overlays (e.g. composer, sidebar). */
  readonly exclusions: ReadonlyArray<SceneryRect>
  /** Host-provided safe-area insets and clear rectangle excluding sidebar, rail, and composer. */
  readonly chromeInsets: SceneryChromeInsets
  /** Usable clear stage rectangle excluding host chrome (sidebar, rail, composer). */
  readonly clearRect: SceneryRect
  /** Convenience rect for the primary bottom-half floating composer, if present. */
  readonly composerRect: SceneryRect | null
  /** Subscribes to stage-local exclusion updates without resetting the Display or gestures. */
  subscribeExclusions: (
    listener: (exclusions: ReadonlyArray<SceneryRect>) => void,
  ) => () => void
  /** Explicit seam for testing or host override of exclusion geometry. Pass `null` to restore live observation. */
  setExclusionsOverride: (exclusions: ReadonlyArray<SceneryRect> | null) => void
  /** Forces an immediate Scenery display update if mounted and non-zero. */
  renderNow: () => void
  /** Exact 2D affine matrix from browser `(clientX, clientY)` to domain `(x, y)`. */
  screenToWorldMatrix: () => ScreenToWorldMatrix
  /** Registers a cleanup callback executed before Display/Node disposal. */
  registerCleanup: (cleanup: () => void) => () => void
  /** Registers a cancel callback for an active gesture (invoked on Escape/blur/dispose). */
  registerActiveGesture: (cancel: (reason: 'escape' | 'focus-lost' | 'surface-removed') => void) => () => void
  /** Cancels all active gestures and interrupts Scenery pointer/keyboard input. */
  cancelAllGestures: (reason: 'escape' | 'focus-lost' | 'surface-removed') => void
  /** Idempotent full lifecycle disposal. */
  dispose: () => void
}

function isExternalEditableElement(
  el: Element | null,
  container: HTMLElement,
): boolean {
  if (!el || container.contains(el)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if ((el as HTMLElement).isContentEditable) return true
  if (el.getAttribute('role') === 'textbox') return true
  return false
}

export function mountSceneryDisplay(
  container: HTMLElement,
  options: ScenerySurfaceOptions,
): ScenerySurfaceHandle {
  ensureSceneryRealm()
  incrementRealmDisplayCount()

  const rect = container.getBoundingClientRect()
  const initialW = Math.max(1, Math.round(rect.width || options.initialWidth || 800))
  const initialH = Math.max(1, Math.round(rect.height || options.initialHeight || 600))

  const transform = new SceneTransform({
    domainBounds: options.domainBounds ?? new Bounds2(-5, -5, 5, 5),
    width: initialW,
    height: initialH,
    yUp: options.yUp ?? true,
    cameraRotationRadians: options.cameraRotationRadians ?? 0,
    padding: options.padding ?? 32,
  })

  const root = new Node({ tagName: 'div', accessibleName: 'Interactive artifact stage' })
  const bgToneDark = isDarkCssColor(options.backgroundColor)
  if (bgToneDark !== null) {
    container.dataset.surfaceTone = bgToneDark ? 'dark' : 'light'
    const bridgeStage = (
      globalThis as unknown as {
        theorem?: { stage?: (info: { tone: 'dark' | 'light' }) => Promise<void> }
      }
    ).theorem?.stage
    if (typeof bridgeStage === 'function') {
      void bridgeStage({ tone: bgToneDark ? 'dark' : 'light' }).catch(() => {})
    }
  }
  const display = new Display(root, {
    width: initialW,
    height: initialH,
    assumeFullWindow: false,
    listenToOnlyElement: true,
    allowCSSHacks: false,
    accessibility: options.accessibility ?? true,
    backgroundColor: options.backgroundColor ?? 'transparent',
  })

  const dom = display.domElement
  dom.style.position = 'absolute'
  dom.style.inset = '0'
  dom.style.width = '100%'
  dom.style.height = '100%'
  dom.style.zIndex = '0'
  dom.style.touchAction = 'none'
  dom.dataset.theoremSceneryStage = options.artifactId
  container.appendChild(dom)

  display.initializeEvents()

  const displayInstanceId = registerDisplayInstance(display, options.artifactId)
  const rootNodeInstanceId = registerNodeInstance(root, options.artifactId, {
    displayInstanceId,
  })

  let isDisposed = false
  let suspendedZeroSize = false
  const cleanups = new Set<() => void>()
  const activeGestures = new Set<
    (reason: 'escape' | 'focus-lost' | 'surface-removed') => void
  >()
  const exclusionListeners = new Set<
    (exclusions: ReadonlyArray<SceneryRect>) => void
  >()

  let exclusionsOverride: ReadonlyArray<SceneryRect> | null = null
  let bridgeExclusions: ReadonlyArray<SceneryRect> | undefined =
    readPresentationBridge()?.now()?.exclusions
  let currentExclusions: ReadonlyArray<SceneryRect> = []
  let currentExclusionsKey = ''
  let watchedOverlayElements: Array<HTMLElement> = []
  let scrollFrameId = 0

  let overlayResizeObserver: ResizeObserver | null = null
  let overlayResizeResourceId: string | null = null
  let overlayMutationObserver: MutationObserver | null = null
  let overlayMutationResourceId: string | null = null
  let bridgeUnsubscribe: (() => void) | null = null
  let bridgeSubResourceId: string | null = null

  const syncObservedOverlays = (next: Array<HTMLElement>) => {
    if (!overlayResizeObserver) return
    if (
      next.length === watchedOverlayElements.length &&
      next.every((el, idx) => el === watchedOverlayElements[idx])
    ) {
      return
    }
    watchedOverlayElements = next
    overlayResizeObserver.disconnect()
    for (const el of watchedOverlayElements) {
      overlayResizeObserver.observe(el)
    }
  }

  const computeEffectiveExclusions = (): ReadonlyArray<SceneryRect> => {
    if (exclusionsOverride !== null) {
      return exclusionsOverride
    }
    const fromBridge = normalizeExclusions(bridgeExclusions)
    if (fromBridge.length > 0) {
      return fromBridge
    }
    const overlayEls = queryHostExclusionElements(container)
    syncObservedOverlays(overlayEls)
    return measureDomExclusions(container, overlayEls)
  }

  const refreshExclusions = (notify = true) => {
    if (isDisposed) return
    const next = computeEffectiveExclusions()
    const nextKey = exclusionSignature(next)
    if (nextKey === currentExclusionsKey) return
    currentExclusions = next
    currentExclusionsKey = nextKey
    if (notify) {
      for (const listener of [...exclusionListeners]) {
        try {
          listener(currentExclusions)
        } catch {
          // Keep notifying remaining listeners cleanly.
        }
      }
    }
  }

  const onWindowResizeForExclusions = () => {
    refreshExclusions(true)
  }
  const onWindowScrollForExclusions = () => {
    if (isDisposed || scrollFrameId) return
    if (typeof requestAnimationFrame === 'function') {
      scrollFrameId = requestAnimationFrame(() => {
        scrollFrameId = 0
        refreshExclusions(true)
      })
    } else {
      refreshExclusions(true)
    }
  }

  if (typeof ResizeObserver !== 'undefined') {
    overlayResizeResourceId = registerOwnedResource('observer', options.artifactId)
    overlayResizeObserver = new ResizeObserver(() => {
      refreshExclusions(true)
    })
  }
  if (typeof MutationObserver !== 'undefined' && document.body) {
    overlayMutationResourceId = registerOwnedResource('observer', options.artifactId)
    overlayMutationObserver = new MutationObserver((records) => {
      if (isDisposed) return
      // Ignore Scenery's own internal DOM/PDOM mutations inside container.
      const hasExternalChange = records.some(
        (rec) => !container.contains(rec.target),
      )
      if (hasExternalChange) {
        refreshExclusions(true)
      }
    })
    overlayMutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        RUNTIME_EXCLUSION_ATTR,
        'hidden',
        'inert',
        'style',
        'class',
      ],
    })
  }

  const presBridge = readPresentationBridge()
  if (presBridge) {
    bridgeSubResourceId = registerOwnedResource('subscription', options.artifactId)
    bridgeUnsubscribe = presBridge.onChange((pres) => {
      bridgeExclusions = pres.exclusions
      refreshExclusions(true)
    })
  }
  window.addEventListener('resize', onWindowResizeForExclusions)
  window.addEventListener('scroll', onWindowScrollForExclusions, true)
  refreshExclusions(false)

  const renderNow = () => {
    if (isDisposed || suspendedZeroSize) return
    display.updateDisplay()
  }

  const cancelAllGestures = (
    reason: 'escape' | 'focus-lost' | 'surface-removed',
  ) => {
    for (const cancel of [...activeGestures]) {
      try {
        cancel(reason)
      } catch {
        // Continue cancelling remaining gestures cleanly.
      }
    }
    if (!isDisposed) {
      try {
        display.interruptInput()
      } catch {
        // Ignore interrupt errors during teardown.
      }
    }
  }

  // Composer-safe Escape and blur handlers: never intercept typing inside the shell composer.
  const onWindowKeyDown = (event: KeyboardEvent) => {
    if (isDisposed || event.key !== 'Escape') return
    if (activeGestures.size === 0) return
    if (isExternalEditableElement(document.activeElement, container)) return
    cancelAllGestures('escape')
  }
  const onWindowBlur = () => {
    if (isDisposed || activeGestures.size === 0) return
    cancelAllGestures('focus-lost')
  }
  const onWindowPointerCancel = () => {
    if (isDisposed || activeGestures.size === 0) return
    cancelAllGestures('surface-removed')
  }
  window.addEventListener('keydown', onWindowKeyDown, true)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('pointercancel', onWindowPointerCancel)

  // Owned ResizeObserver (never Display.resizeOnWindowResize which leaks window listeners).
  let observer: ResizeObserver | null = null
  let observerResourceId: string | null = null
  if (typeof ResizeObserver !== 'undefined') {
    observerResourceId = registerOwnedResource('observer', options.artifactId)
    observer = new ResizeObserver((entries) => {
      if (isDisposed) return
      const entry = entries[entries.length - 1]
      if (!entry) return
      const w = Math.round(entry.contentRect.width)
      const h = Math.round(entry.contentRect.height)
      if (w <= 0 || h <= 0) {
        suspendedZeroSize = true
        return
      }
      suspendedZeroSize = false
      if (display.width !== w || display.height !== h) {
        display.setWidthHeight(w, h)
      }
      transform.setViewport(w, h)
      refreshExclusions(true)
      display.updateDisplay()
    })
    observer.observe(container)
  }

  const timerHandle: UiTimerHandle = acquireUiTimer(options.artifactId, () => {
    renderNow()
  })

  renderNow()

  const dispose = () => {
    if (isDisposed) return
    cancelAllGestures('surface-removed')
    isDisposed = true

    window.removeEventListener('keydown', onWindowKeyDown, true)
    window.removeEventListener('blur', onWindowBlur)
    window.removeEventListener('pointercancel', onWindowPointerCancel)
    window.removeEventListener('resize', onWindowResizeForExclusions)
    window.removeEventListener('scroll', onWindowScrollForExclusions, true)
    if (scrollFrameId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollFrameId)
      scrollFrameId = 0
    }

    if (bridgeUnsubscribe) {
      try {
        bridgeUnsubscribe()
      } catch {
        // Ignore bridge cleanup error.
      }
      bridgeUnsubscribe = null
    }
    if (bridgeSubResourceId) {
      markInstanceDisposed(bridgeSubResourceId)
      bridgeSubResourceId = null
    }

    if (overlayResizeObserver) {
      overlayResizeObserver.disconnect()
      overlayResizeObserver = null
    }
    if (overlayResizeResourceId) {
      markInstanceDisposed(overlayResizeResourceId)
      overlayResizeResourceId = null
    }
    watchedOverlayElements = []

    if (overlayMutationObserver) {
      overlayMutationObserver.disconnect()
      overlayMutationObserver = null
    }
    if (overlayMutationResourceId) {
      markInstanceDisposed(overlayMutationResourceId)
      overlayMutationResourceId = null
    }
    exclusionListeners.clear()

    if (observer) {
      observer.disconnect()
      observer = null
    }
    if (observerResourceId) {
      markInstanceDisposed(observerResourceId)
      observerResourceId = null
    }

    timerHandle.release()

    for (const cleanup of [...cleanups]) {
      try {
        cleanup()
      } catch {
        // Ensure all remaining owned resources still dispose.
      }
    }
    cleanups.clear()
    activeGestures.clear()

    try {
      display.interruptInput()
    } catch {
      // Ignore if already interrupted.
    }
    try {
      display.detachEvents()
    } catch {
      // Ignore if already detached.
    }
    try {
      display.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    try {
      root.disposeSubtree()
    } catch {
      // Ignore already-disposed children.
    }
    if (dom.parentNode === container) {
      container.removeChild(dom)
    }

    markInstanceDisposed(rootNodeInstanceId)
    markInstanceDisposed(displayInstanceId)
  }

  return {
    artifactId: options.artifactId,
    display,
    displayInstanceId,
    root,
    rootNodeInstanceId,
    container,
    transform,
    get disposed() {
      return isDisposed
    },
    get exclusions() {
      return currentExclusions
    },
    get chromeInsets() {
      return computeSceneryChromeInsets(transform.viewport, currentExclusions)
    },
    get clearRect() {
      return computeSceneryChromeInsets(transform.viewport, currentExclusions).clearRect
    },
    get composerRect() {
      return findComposerRect(transform.viewport, currentExclusions)
    },
    subscribeExclusions: (listener) => {
      exclusionListeners.add(listener)
      return () => {
        exclusionListeners.delete(listener)
      }
    },
    setExclusionsOverride: (exclusions) => {
      exclusionsOverride =
        exclusions === null ? null : normalizeExclusions(exclusions)
      refreshExclusions(true)
    },
    renderNow,
    screenToWorldMatrix: () => {
      const box = dom.getBoundingClientRect()
      return transform.screenToWorldMatrix({ left: box.left, top: box.top })
    },
    registerCleanup: (cleanup) => {
      cleanups.add(cleanup)
      return () => {
        cleanups.delete(cleanup)
      }
    },
    registerActiveGesture: (cancel) => {
      activeGestures.add(cancel)
      return () => {
        activeGestures.delete(cancel)
      }
    },
    cancelAllGestures,
    dispose,
  }
}

const ScenerySurfaceContext = createContext<ScenerySurfaceHandle | null>(null)

export function useScenerySurface(): ScenerySurfaceHandle | null {
  return useContext(ScenerySurfaceContext)
}

export interface ScenerySurfaceProps extends ScenerySurfaceOptions {
  /** Called once the real Scenery Display has mounted; return optional cleanup. */
  onMount?: (surface: ScenerySurfaceHandle) => void | (() => void)
  /** Optional React children rendered as overlays (e.g., AnnotationLayer) above the stage. */
  children?: ReactNode
  className?: string
  style?: React.CSSProperties
}

/**
 * Full-workspace Scenery stage component. Fills 100% of its host container
 * edge-to-edge behind the floating composer without shrinking the stage.
 */
export function ScenerySurface({
  artifactId,
  domainBounds,
  yUp,
  cameraRotationRadians,
  padding,
  backgroundColor,
  accessibility,
  initialWidth,
  initialHeight,
  onMount,
  children,
  className,
  style,
}: ScenerySurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const onMountRef = useRef(onMount)
  onMountRef.current = onMount
  const [surface, setSurface] = useState<ScenerySurfaceHandle | null>(null)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const mounted = mountSceneryDisplay(el, {
      artifactId,
      domainBounds,
      yUp,
      cameraRotationRadians,
      padding,
      backgroundColor,
      accessibility,
      initialWidth,
      initialHeight,
    })
    setSurface(mounted)
    const userCleanup = onMountRef.current?.(mounted)
    mounted.renderNow()
    return () => {
      if (typeof userCleanup === 'function') userCleanup()
      mounted.dispose()
      setSurface(null)
    }
  }, [artifactId])

  useEffect(() => {
    if (!surface || surface.disposed) return
    if (domainBounds) surface.transform.setDomainBounds(domainBounds)
    if (cameraRotationRadians !== undefined) {
      surface.transform.setCameraRotation(cameraRotationRadians)
    }
    surface.renderNow()
  }, [surface, domainBounds, cameraRotationRadians])

  return (
    <ScenerySurfaceContext.Provider value={surface}>
      <div
        ref={hostRef}
        data-theorem-scenery-host={artifactId}
        className={className}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          isolation: 'isolate',
          zIndex: 0,
          ...style,
        }}
      >
        {children}
      </div>
    </ScenerySurfaceContext.Provider>
  )
}
