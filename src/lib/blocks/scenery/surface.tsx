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
  markInstanceDisposed,
  registerDisplayInstance,
  registerNodeInstance,
  registerOwnedResource,
} from './registry'
import { acquireUiTimer } from './timer'
import type { UiTimerHandle } from './timer'
import { SceneTransform } from './transform'
import type { ScreenToWorldMatrix } from './transform'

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
