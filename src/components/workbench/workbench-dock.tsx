// The shell keeps one mounted workspace. The right-hand placement uses the
// conversation edge for its overlay and can also dock beside the sheet.
// The bottom placement spans the frame, with the composer lifted above it.
import { createDraggable } from 'animejs'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import type {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  RefObject,
} from 'react'
import { useShell } from '@/components/shell/shell-state'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import { useCloseOnOutsideDoubleClick } from '@/components/terminal/close-on-outside-double-click'
import { cn } from '@/lib/utils'
import type { Placement } from './placement'
import { dockPresentation } from './placement'
import { dockMaxWidth, dockMinWidth } from './dock-geometry'
import { WORKBENCH_LABEL } from './label'
import {
  DRAWER_TRUNCATED_CIRCLE_CUT_PX,
  useTruncatedCircleClip,
} from '@/components/activity/truncated-circle'

/** The shortest and tallest it gets under the sheet, as shares of the window. */
const MIN_SHARE = 0.2
const MAX_SHARE = 0.8
const closeWorkbench = () => useShell.getState().setWorkbench('closed')
const viewportWidth = () =>
  typeof window === 'undefined' ? 1440 : window.innerWidth

const maxWidth = dockMaxWidth

const subscribeViewport = (listener: () => void) => {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

function useViewportWidth() {
  return useSyncExternalStore(subscribeViewport, viewportWidth, () => 1440)
}

/**
 * The workbench's inner edge, dragged (or stepped with the arrows) to set its
 * size, written live to `target` as --dock-width or --dock-height. Beside the
 * sheet the edge is its left side and dragging left widens it; at the bottom
 * it is the top and dragging up makes it taller. A docked side's edge is the
 * gap between the two sheets; a card over the conversation carries its edge
 * as a grip along its own inner side.
 */
function EdgeHandle({
  axis,
  target,
  grip,
  controls,
  onClose,
}: {
  axis: 'x' | 'y'
  target: HTMLElement | null
  /** On the card's own edge, with the grip showing; otherwise the gap beside it. */
  grip: boolean
  /** Element id of the workbench region this handle resizes or closes. */
  controls?: string
  onClose?: () => void
}) {
  const handle = useRef<HTMLDivElement>(null)
  // Track movement independently of Anime's drag threshold on either axis.
  const dragged = useRef(false)
  const press = useRef<{
    id: number
    x: number
    y: number
    threshold: number
  } | null>(null)
  const drag = useRef<ReturnType<typeof createDraggable> | undefined>(undefined)
  const width = useShell((s) => s.sideWidth)
  const share = useShell((s) => s.terminalHeight)
  const viewport = useViewportWidth()
  const maximum = maxWidth(viewport)
  const minimum = dockMinWidth(viewport)

  useEffect(() => {
    const element = handle.current
    if (!element) return
    // Track both axes even outside the grip. Anime only counts movement on
    // its resize axis, but moving away on either axis cancels a click.
    const track = (event: PointerEvent) => {
      const start = press.current
      if (!start || event.pointerId !== start.id) return
      if (
        Math.abs(event.clientX - start.x) > start.threshold ||
        Math.abs(event.clientY - start.y) > start.threshold
      )
        dragged.current = true
      if (event.type === 'pointercancel') dragged.current = true
      if (event.type !== 'pointermove') {
        press.current = null
        // Anime calls onRelease for *every* mouseup, including a middle
        // release while left is still held. Only a matching primary pointerup
        // is a click-to-close; cancelled/moved gestures must keep resizing.
        if (
          event.type === 'pointerup' &&
          event.isPrimary &&
          event.button === 0 &&
          !dragged.current
        )
          onClose?.()
      }
    }
    for (const type of ['pointermove', 'pointerup', 'pointercancel'])
      document.addEventListener(type, track as EventListener, true)
    const shell = useShell.getState()
    const pxOf = (fraction: number) => fraction * window.innerHeight
    const draggable = createDraggable(element, {
      x: axis === 'x' ? { mapTo: '--drag-x' } : false,
      y: axis === 'y' ? { mapTo: '--drag-y' } : false,
      container: () =>
        axis === 'x'
          ? [0, -minimum, 0, -maximum]
          : [-pxOf(MAX_SHARE), 0, -pxOf(MIN_SHARE), 0],
      velocityMultiplier: 0,
      onGrab: () => {
        dragged.current = false
      },
      onDrag: () => {
        dragged.current = true
      },
      cursor:
        axis === 'x'
          ? { onHover: 'ew-resize', onGrab: 'ew-resize' }
          : { onHover: 'ns-resize', onGrab: 'ns-resize' },
      onUpdate: (self) => {
        if (axis === 'x')
          target?.style.setProperty('--dock-width', `${-self.x}px`)
        else target?.style.setProperty('--dock-height', `${-self.y}px`)
      },
      onSettle: (self) => {
        if (axis === 'x') useShell.getState().setSideWidth(Math.round(-self.x))
        else
          useShell
            .getState()
            .setTerminalHeight(
              Math.round((-self.y / window.innerHeight) * 1000) / 1000,
            )
      },
    })
    if (axis === 'x') draggable.setX(-Math.min(shell.sideWidth, maximum), true)
    else draggable.setY(-pxOf(shell.terminalHeight), true)
    drag.current = draggable
    return () => {
      drag.current = undefined
      draggable.revert()
      for (const type of ['pointermove', 'pointerup', 'pointercancel'])
        document.removeEventListener(type, track as EventListener, true)
    }
  }, [axis, target, maximum, minimum, onClose])

  // The keyboard equivalent of dragging: arrows step the edge, Shift steps
  // further, Home and End go to the limits.
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (onClose && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    const step = event.shiftKey ? 64 : 16
    const grow = axis === 'x' ? 'ArrowLeft' : 'ArrowUp'
    const shrink = axis === 'x' ? 'ArrowRight' : 'ArrowDown'
    const current = axis === 'x' ? width : share * window.innerHeight
    const min = axis === 'x' ? minimum : MIN_SHARE * window.innerHeight
    const max = axis === 'x' ? maximum : MAX_SHARE * window.innerHeight
    const next =
      event.key === grow
        ? current + step
        : event.key === shrink
          ? current - step
          : event.key === 'Home'
            ? max
            : event.key === 'End'
              ? min
              : undefined
    if (next === undefined) return
    event.preventDefault()
    const clamped = Math.round(Math.min(max, Math.max(min, next)))
    if (axis === 'x') {
      drag.current?.setX(-clamped, true)
      target?.style.setProperty('--dock-width', `${clamped}px`)
      useShell.getState().setSideWidth(clamped)
    } else {
      drag.current?.setY(-clamped, true)
      target?.style.setProperty('--dock-height', `${clamped}px`)
      useShell
        .getState()
        .setTerminalHeight(
          Math.round((clamped / window.innerHeight) * 1000) / 1000,
        )
    }
  }

  return (
    <div
      ref={handle}
      role="separator"
      aria-controls={controls}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={
        axis === 'x' ? `${WORKBENCH_LABEL} width` : `${WORKBENCH_LABEL} height`
      }
      aria-valuemin={axis === 'x' ? minimum : Math.round(MIN_SHARE * 100)}
      aria-valuemax={axis === 'x' ? maximum : Math.round(MAX_SHARE * 100)}
      aria-valuenow={
        axis === 'x' ? Math.min(width, maximum) : Math.round(share * 100)
      }
      tabIndex={0}
      aria-description={
        onClose
          ? 'Drag or use arrow keys to resize. Click or press Enter or Space to close.'
          : undefined
      }
      onKeyDown={onKeyDown}
      onPointerDownCapture={(event) => {
        dragged.current = false
        const primaryPress = event.isPrimary && event.button === 0
        press.current = primaryPress
          ? {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              threshold: event.pointerType === 'touch' ? 7 : 3,
            }
          : null
      }}
      // Keyboard/assistive clicks have no pointer sequence (detail=0).
      // Actual mouse/touch clicks are handled by their matching pointerup.
      onClick={(event) => {
        if (event.button === 0 && event.detail === 0) onClose?.()
      }}
      onPointerCancelCapture={() => {
        dragged.current = true
        press.current = null
      }}
      onTouchCancelCapture={() => {
        dragged.current = true
        press.current = null
      }}
      className={cn(
        'group z-10 flex shrink-0 touch-none items-center justify-center outline-none focus-visible:outline-1 focus-visible:outline-term-sage',
        grip
          ? axis === 'x'
            ? 'absolute inset-y-0 left-0 w-3'
            : 'absolute inset-x-0 top-0 h-3'
          : axis === 'x'
            ? "relative w-[var(--sheet-inset)] before:absolute before:inset-y-0 before:-left-1.5 before:-right-1.5 before:content-['']"
            : "relative h-[var(--sheet-inset)] before:absolute before:inset-x-0 before:-top-1.5 before:-bottom-1.5 before:content-['']",
      )}
    >
      <span
        className={cn(
          'rounded-full bg-term-line transition-[opacity,background-color] duration-(--duration-snap) ease-snap motion-reduce:transition-none',
          // A card's grip shows, as the drawer's always did; the gap between
          // two sheets shows its grip only when reached.
          grip
            ? 'group-hover:bg-term-muted group-focus-visible:bg-term-muted'
            : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
          axis === 'x' ? 'h-9 w-1' : 'h-1 w-9',
        )}
      />
    </div>
  )
}

/**
 * Writes the conversation column's edges (the element marked
 * data-workbench-anchor inside `frame`), less the side panel's gutter, to
 * `region` as lengths from `frame`'s edges, so a card over the column covers
 * the column and never the panel beside it.
 */
function useColumnEdges(
  active: boolean,
  box: HTMLElement | null,
  region: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    const element = region.current
    const column = box?.querySelector<HTMLElement>('[data-workbench-anchor]')
    if (!active || !box || !element || !column) return
    const sheet = box.querySelector<HTMLElement>(
      '[data-appearance-part="sheet-frame"]',
    )
    let frameId = 0
    const measure = () => {
      frameId = 0
      const outer = box.getBoundingClientRect()
      const inner = column.getBoundingClientRect()
      // Span the full sheet height (including over a compact chat header) while
      // still respecting the conversation column's horizontal edge beside the sidebar.
      const vertical = (sheet ?? column).getBoundingClientRect()
      const gap =
        parseFloat(getComputedStyle(box).getPropertyValue('--panel-float')) || 8
      // The side panel's card keeps its gutter on the column's side already;
      // with the panel closed the column starts at the sheet's own edge.
      const panel = box
        .querySelector('[data-appearance-part="navigation"]')
        ?.getBoundingClientRect()
      const panelBeside =
        panel !== undefined && panel.width > 0 && panel.right <= inner.left + 1
      const edges = {
        '--wb-left': inner.left - outer.left + (panelBeside ? 0 : gap),
        '--wb-right': outer.right - inner.right + gap,
        '--wb-top': vertical.top - outer.top + gap,
        '--wb-bottom': outer.bottom - vertical.bottom + gap,
        '--wb-room-x': inner.width - (panelBeside ? 1 : 2) * gap,
        '--wb-room-y': vertical.height - 2 * gap,
      }
      for (const [name, value] of Object.entries(edges))
        element.style.setProperty(name, `${Math.max(0, value)}px`)
    }
    measure()
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (!frameId) frameId = requestAnimationFrame(measure)
          })
    observer?.observe(column)
    if (sheet) observer?.observe(sheet)
    observer?.observe(box)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      cancelAnimationFrame(frameId)
      window.removeEventListener('resize', measure)
    }
  }, [active, box, region])
}

/** Keep the bottom overlay above the safe area and the chat composer above it. */
function useBottomClearance(
  bottom: boolean,
  frame: HTMLElement | null,
  region: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    const drawer = region.current
    if (!bottom || !frame || !drawer) return
    const selector = '[data-appearance-role="composer-form"]'
    let composers = frame.querySelectorAll<HTMLElement>(selector)
    let pending = 0
    const measure = () => {
      pending = 0
      const box = frame.getBoundingClientRect()
      const viewport = window.visualViewport
      const occluded = viewport
        ? Math.max(0, box.bottom - viewport.offsetTop - viewport.height)
        : 0
      frame.style.setProperty('--workbench-occluded', `${occluded}px`)
      const height = Math.max(
        0,
        ...Array.from(composers, (item) => item.offsetHeight),
      )
      frame.style.setProperty(
        '--workbench-composer-clearance',
        `${Math.max(96, height + 64)}px`,
      )
      const edge = drawer.getBoundingClientRect().top
      frame.style.setProperty(
        '--workbench-reserve',
        `${Math.max(0, box.bottom - edge + 8)}px`,
      )
    }
    const queue = () => {
      if (!pending) pending = requestAnimationFrame(measure)
    }
    const sizes = new ResizeObserver(queue)
    const observeComposers = () => {
      composers.forEach((element) => sizes.unobserve(element))
      composers = frame.querySelectorAll(selector)
      composers.forEach((element) => sizes.observe(element))
    }
    const nodes = new MutationObserver((changes) => {
      if (
        changes.some((change) =>
          [...change.addedNodes, ...change.removedNodes].some(
            (node) =>
              node instanceof Element &&
              (node.matches(selector) || node.querySelector(selector)),
          ),
        )
      ) {
        observeComposers()
        queue()
      }
    })
    sizes.observe(frame)
    sizes.observe(drawer)
    observeComposers()
    nodes.observe(frame, { subtree: true, childList: true })
    window.visualViewport?.addEventListener('resize', queue)
    window.visualViewport?.addEventListener('scroll', queue)
    measure()
    return () => {
      cancelAnimationFrame(pending)
      sizes.disconnect()
      nodes.disconnect()
      window.visualViewport?.removeEventListener('resize', queue)
      window.visualViewport?.removeEventListener('scroll', queue)
      for (const name of [
        '--workbench-reserve',
        '--workbench-composer-clearance',
        '--workbench-occluded',
      ])
        frame.style.removeProperty(name)
    }
  }, [bottom, frame, region])
}

/** Keep the same workbench mounted as its placement and visibility change. */
export function WorkbenchDock({
  placement,
  frame,
  activityHost,
  activityShown = false,
  children,
}: {
  placement: Placement | undefined
  frame: HTMLElement | null
  activityHost?: HTMLDivElement | null
  activityShown?: boolean
  /** The workbench, told whether it shows and whether it stands beside the conversation. */
  children: (view: {
    shown: boolean
    companion: boolean
    /** Full screen: the panes tile edge to edge, split by the rules the core draws in the grid. */
    immersive: boolean
  }) => ReactNode
}) {
  const region = useRef<HTMLDivElement>(null)
  const regionId = useId()
  const parked = useRef<HTMLDivElement>(null)
  const [surface, setSurface] = useState<HTMLDivElement>()
  useLayoutEffect(() => {
    const node = document.createElement('div')
    node.className = 'h-full min-h-0 min-w-0'
    setSurface(node)
    return () => node.remove()
  }, [])
  useLayoutEffect(() => {
    const owner = activityHost ?? parked.current
    if (surface && owner && surface.parentElement !== owner) owner.append(surface)
  }, [activityHost, surface])
  const width = useShell((s) => s.sideWidth)
  const share = useShell((s) => s.terminalHeight)
  const attachment = useShell((s) => s.workbenchAttachment)
  const openedByAgent = useShell((s) => s.workbenchOpenedByAgent)
  const ground = useTerminalTheme((s) => s.roles.chrome.bg)
  const viewport = useViewportWidth()
  const dockPlacement = activityHost ? undefined : placement
  const drawn = dockPresentation(dockPlacement, viewport)
  const bottom = drawn === 'bottom'
  const sideDrawer = drawn === 'side' && attachment === 'drawer'
  const drawer = bottom || sideDrawer
  const dockedSide = drawn === 'side' && !sideDrawer
  // The immersive workspace has no sheet of its own: the terminal runs to the rail and the window's
  // edges on its own ground, with no frame round it.
  const immersive = drawn === 'full'
  const { ref: clippedSurface, clipPath: drawerClipPath } =
    useTruncatedCircleClip(sideDrawer, DRAWER_TRUNCATED_CIRCLE_CUT_PX)

  useCloseOnOutsideDoubleClick(drawer, closeWorkbench)
  useColumnEdges(sideDrawer, frame, region)
  useBottomClearance(bottom, frame, region)

  useLayoutEffect(() => {
    const box = frame
    if (!box) return
    box.style.setProperty(
      '--dock-width',
      `${Math.min(width, maxWidth(viewport))}px`,
    )
    box.style.setProperty('--dock-height', `${share * 100}dvh`)
  }, [frame, width, share, viewport])
  useLayoutEffect(() => {
    const box = frame
    return () => {
      for (const name of ['--dock-width', '--dock-height'])
        box?.style.removeProperty(name)
    }
  }, [frame])

  return (
    <>
      {dockedSide && (
        <EdgeHandle
          key="side"
          axis="x"
          target={frame}
          grip={false}
          controls={regionId}
        />
      )}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {drawn !== undefined && openedByAgent
          ? `${WORKBENCH_LABEL} opened by agent.`
          : ''}
      </div>
      <div
        id={regionId}
        ref={region}
        role="region"
        aria-label={WORKBENCH_LABEL}
        data-cdf-surface="terminal-hosts"
        data-workbench-placement={drawn ?? 'closed'}
        data-workbench-requested-placement={placement ?? 'closed'}
        data-workbench-attachment={
          bottom ? 'drawer' : drawn === 'side' ? attachment : undefined
        }
        data-active-surface={drawn === 'full' ? '' : undefined}
        // The drawers' shared hook leaves a double-click inside any drawer alone.
        data-terminal-drawer={drawer ? '' : undefined}
        hidden={dockPlacement === undefined}
        style={
          bottom
            ? { background: ground }
            : immersive
              ? { background: ground }
              : undefined
        }
        className={cn(
          'min-h-0 min-w-0 flex-col',
          !sideDrawer && 'overflow-hidden',
          drawn && 'flex',
          !immersive && !sideDrawer && 'rounded-xl',
          !drawer && 'relative',
          !drawer && !immersive && 'bg-sheet shadow-sheet',
          immersive && 'flex-1',
          dockedSide &&
            'my-(--sheet-inset) me-(--sheet-inset) w-(--dock-width) shrink-0',
          drawer && 'absolute',
          bottom &&
            'inset-x-(--sheet-inset) bottom-[calc(var(--workbench-occluded,0px)+max(var(--sheet-inset),env(safe-area-inset-bottom)))] h-(--dock-height) max-h-[calc(100%-var(--workbench-occluded,0px)-var(--workbench-composer-clearance,10rem)-env(safe-area-inset-bottom))] pt-3',
          // On the right: full sheet height, softened truncated-circle silhouette & tight lifted shadow
          // (uses native GPU box-shadow on a static backdrop sibling instead of CSS filter: drop-shadow()
          // so Firefox WebRender never runs full-height Gaussian blur passes during live terminal frames).
          sideDrawer &&
            'top-(--wb-top) right-(--wb-right) bottom-(--wb-bottom) w-[min(var(--dock-width),var(--wb-room-x))]',
          // A drawer slides in over everything on the sheet.
          drawer &&
            'z-30 transition-[translate] duration-(--duration-glide) ease-glide motion-reduce:transition-none',
          bottom &&
            'shadow-(--shadow-terminal-lift) starting:translate-y-full',
          sideDrawer && 'starting:translate-x-[calc(100%+var(--wb-right))]',
        )}
      >
        {sideDrawer && (
          <div
            aria-hidden="true"
            style={{ background: ground }}
            className="pointer-events-none absolute inset-0 rounded-[14px] shadow-(--shadow-terminal-lift)"
          />
        )}
        <div
          ref={clippedSurface}
          data-truncated-circle={sideDrawer ? '' : undefined}
          style={
            sideDrawer
              ? {
                  background: ground,
                  ...(drawerClipPath ? { clipPath: drawerClipPath } : {}),
                }
              : undefined
          }
          className={cn(
            'relative flex min-h-0 flex-1 flex-col',
            sideDrawer && 'overflow-hidden ps-3',
            sideDrawer && !drawerClipPath && 'rounded-xl',
          )}
        >
          {drawer && (
            <EdgeHandle
              key={drawn}
              axis={drawn === 'side' ? 'x' : 'y'}
              target={frame}
              grip
              controls={regionId}
              onClose={closeWorkbench}
            />
          )}
          <div ref={parked} className="min-h-0 flex-1" />
        </div>
      </div>
      {surface &&
        createPortal(
          children({
            shown: activityHost ? activityShown : drawn !== undefined,
            companion:
              Boolean(activityHost) || drawn === 'side' || drawn === 'bottom',
            immersive: !activityHost && immersive,
          }),
          surface,
        )}
    </>
  )
}
