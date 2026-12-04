// SOURCING: React (a frame's lifetime as a layout effect) over executor.ts's
// FrameConnection, which serves the bridge to the frame's window only;
// @tanstack/react-query reads the block listener's origin. A frame may do
// what any page can on an origin of its own (executor.ts, plan D9), unless the
// person limited it; a snapshot frame is a still copy and runs no scripts.
import { useQuery } from '@tanstack/react-query'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import { createAuthoritativeHost } from '@/lib/blocks/bridge'
import type { BridgeHost } from '@/lib/blocks/bridge'
import type { CompiledCell } from '@/lib/blocks/compile'
import { FrameConnection, openFrame } from '@/lib/blocks/executor'
import { blockOrigin, cellUrl } from '@/lib/blocks/frames'
import {
  FramePresentation,
  followPresentation,
  frameVisible,
  hostExclusions,
  inlineFillHeight,
  presentationRoom,
} from '@/lib/blocks/presentation'
import { useBlocksQueryClient } from '@/lib/blocks/query-client'
import type {
  FrameError,
  FrameReadySignal,
  PresentationMode,
} from '@/lib/blocks/sandbox/protocol'
import type { BlockSession } from '@/lib/blocks/session'
import { saveSnapshot } from '@/lib/blocks/snapshots'
import { cn } from '@/lib/utils'
import { BlockMessage } from './block-status'
import { StandbySwapController } from './standby-swap-controller'
import type {
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from './standby-swap-controller'

export type { StandbyFailure, SwapStatusSnapshot, VisibleActivationReceipt }

interface MountedSlot {
  wrapper: HTMLDivElement
  frame: HTMLIFrameElement
  connection: FrameConnection
  presented: ReturnType<typeof followPresentation>
  resize: () => void
  undo?: () => void
  disposeDom: () => void
}

/**
 * Where a frame is shown, as the holder of a persistent runtime publishes it
 * (artifact-runtime-host, D1): the wire mode and the element whose rectangle
 * the frame fills. Given, it overrides what a frame would read from the page
 * around it.
 */
export type FrameRoom = {
  mode: PresentationMode
  /** The holder's slot; null while it has none, so the frame keeps its own height. */
  room: HTMLElement | null
}

/** The block listener's origin, or null while it is asked for. */
export function useBlockOrigin(): {
  origin: string | null
  error: string | null
} {
  const query = useQuery(
    {
      queryKey: ['blocks', 'origin'],
      queryFn: blockOrigin,
      staleTime: Infinity,
    },
    useBlocksQueryClient(),
  )
  return { origin: query.data ?? null, error: query.error?.message ?? null }
}

/**
 * A block's frame, on an origin of its own, and the page's end of its bridge. The frame is made with
 * its address already set and connected before it is added to the page, so
 * its first load is the block's document and nothing earlier can ask for the
 * port. `host` must keep its identity between renders.
 */
export function BlockFrame({
  src,
  host,
  title,
  onConnection,
  snapshotKey,
  className,
  hidden = false,
  limited = false,
  presentation,
  doubleBuffer = false,
  candidateRevision,
  documentId,
  artifactId,
  cancelled = false,
  verifyStandbyReady,
  onActivated,
  onStandbyFailed,
  onSwapStatus,
}: {
  src: string
  host: BridgeHost
  title: string
  /** Called with each new connection; returns what undoes it. */
  onConnection?: (connection: FrameConnection) => () => void
  /** Where the frame's snapshots are kept (snapshots.ts), for a card far out. */
  snapshotKey?: string
  className?: string
  /** The person limited what this frame may reach (a sandboxed module): scripts only. */
  limited?: boolean
  /** Runs without showing: a code editor's Run, whose values show in its margin. */
  hidden?: boolean
  /** Where a holder shows this frame; absent, the page around it decides. */
  presentation?: FrameRoom
  /** Prepare replacement revisions in an inert, authority-fenced standby slot and swap atomically. */
  doubleBuffer?: boolean
  /** Source revision number associated with `src`, carried on VisibleActivationReceipt. */
  candidateRevision?: number
  documentId?: string
  artifactId?: string
  /** When true, aborts standby staging and fences late completions/writes. */
  cancelled?: boolean
  /** Optional readiness/migration check run before promoting a standby candidate. */
  verifyStandbyReady?: (
    connection: FrameConnection,
    signal?: FrameReadySignal,
  ) => Promise<{ ok: true } | { ok: false; reason: string }>
  onActivated?: (receipt: VisibleActivationReceipt) => void
  onStandbyFailed?: (failure: StandbyFailure) => void
  onSwapStatus?: (status: SwapStatusSnapshot) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const [lost, setLost] = useState(false)
  const [generation, setGeneration] = useState(0)
  const connect = useRef(onConnection)
  const onActivatedRef = useRef(onActivated)
  const onStandbyFailedRef = useRef(onStandbyFailed)
  const onSwapStatusRef = useRef(onSwapStatus)
  const verifyReadyRef = useRef(verifyStandbyReady)
  const hiddenRef = useRef(hidden)
  const documentIdRef = useRef(documentId)
  const artifactIdRef = useRef(artifactId)
  useEffect(() => {
    connect.current = onConnection
    onActivatedRef.current = onActivated
    onStandbyFailedRef.current = onStandbyFailed
    onSwapStatusRef.current = onSwapStatus
    verifyReadyRef.current = verifyStandbyReady
    hiddenRef.current = hidden
    documentIdRef.current = documentId
    artifactIdRef.current = artifactId
  })
  const contextual = useContext(FramePresentation)
  const mode = presentation?.mode ?? contextual
  const held = presentation?.room ?? null
  const modeNow = useRef(mode)
  const heldNow = useRef(held)
  // Whether a holder decides this frame's rectangle, not the page around it.
  const byHolder = useRef(presentation !== undefined)
  const presenting = useRef<ReturnType<typeof followPresentation>>(undefined)
  const standbyPresenting = useRef<ReturnType<typeof followPresentation>>(undefined)
  // The holder decides how much height the frame gets, so a new mode or a new
  // slot is both a new measurement and a new rectangle.
  const resize = useRef<() => void>(() => {})
  const standbyResize = useRef<() => void>(() => {})
  useEffect(() => {
    modeNow.current = mode
    heldNow.current = held
    byHolder.current = presentation !== undefined
    presenting.current?.update()
    standbyPresenting.current?.update()
    resize.current()
    standbyResize.current()
  }, [mode, held, presentation])

  // Double-buffered standby swap controller persists across `src` revisions.
  const controllerRef = useRef<StandbySwapController<MountedSlot> | null>(null)
  const lastSubmittedSrcRef = useRef<string | undefined>(undefined)

  useLayoutEffect(() => {
    if (!doubleBuffer) return
    const parent = container.current
    if (!parent) return

    const controller = new StandbySwapController<MountedSlot>({
      artifactId: artifactIdRef.current,
      documentId: documentIdRef.current,
      isHidden: () => hiddenRef.current,
      isVisible: () => frameVisible(parent),
      onPromote: (next, previous, receipt) => {
        const nextSlot = next.handle
        nextSlot.wrapper.inert = false
        nextSlot.wrapper.removeAttribute('inert')
        nextSlot.wrapper.dataset.slot = 'block-frame-active'
        nextSlot.wrapper.dataset.slotState = 'active'
        nextSlot.wrapper.style.position = 'relative'
        nextSlot.wrapper.style.inset = ''
        nextSlot.wrapper.style.opacity = '1'
        nextSlot.wrapper.style.pointerEvents = ''
        nextSlot.wrapper.style.zIndex = '1'

        if (previous) {
          const prevSlot = previous.handle
          prevSlot.wrapper.inert = true
          prevSlot.wrapper.setAttribute('inert', '')
          prevSlot.wrapper.dataset.slotState = 'retiring'
          prevSlot.wrapper.style.opacity = '0'
          prevSlot.wrapper.style.pointerEvents = 'none'
          prevSlot.undo?.()
          prevSlot.undo = undefined
          nextSlot.undo = connect.current?.(nextSlot.connection)
        }
        presenting.current = nextSlot.presented
        resize.current = nextSlot.resize
        standbyPresenting.current = undefined
        standbyResize.current = () => {}
        nextSlot.presented.update()
        nextSlot.resize()
        onActivatedRef.current?.(receipt)
      },
      onStandbyFailed: (failure) => {
        standbyPresenting.current = undefined
        standbyResize.current = () => {}
        onStandbyFailedRef.current?.(failure)
      },
      onStatusChange: (status) => {
        onSwapStatusRef.current?.(status)
      },
    })
    controllerRef.current = controller
    lastSubmittedSrcRef.current = undefined

    const onPointerDown = () => controller.setUserInteracting(true)
    const onPointerEnd = () => controller.setUserInteracting(false)
    const onCompositionStart = () => controller.setUserInteracting(true)
    const onCompositionEnd = () => controller.setUserInteracting(false)
    parent.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerEnd, true)
    window.addEventListener('pointercancel', onPointerEnd, true)
    parent.addEventListener('compositionstart', onCompositionStart, true)
    parent.addEventListener('compositionend', onCompositionEnd, true)

    return () => {
      parent.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerEnd, true)
      window.removeEventListener('pointercancel', onPointerEnd, true)
      parent.removeEventListener('compositionstart', onCompositionStart, true)
      parent.removeEventListener('compositionend', onCompositionEnd, true)
      presenting.current = undefined
      standbyPresenting.current = undefined
      resize.current = () => {}
      standbyResize.current = () => {}
      controller.dispose()
      controllerRef.current = null
      lastSubmittedSrcRef.current = undefined
    }
  }, [doubleBuffer, limited, generation])

  useEffect(() => {
    const controller = controllerRef.current
    if (!controller) return
    if (cancelled) controller.cancel()
    else controller.resetCancellation()
  }, [cancelled])

  // Double-buffered candidate staging on `src` changes.
  useLayoutEffect(() => {
    if (!doubleBuffer) return
    const parent = container.current
    const controller = controllerRef.current
    if (!parent || !controller) return
    if (lastSubmittedSrcRef.current === src) return
    if (cancelled) return
    lastSubmittedSrcRef.current = src

    const initialActive = !controller.active
    const wrapper = document.createElement('div')
    wrapper.dataset.slot = initialActive
      ? 'block-frame-active'
      : 'block-frame-standby'
    wrapper.dataset.slotState = initialActive ? 'active' : 'standby'
    wrapper.className = 'w-full h-full'
    if (initialActive) {
      wrapper.inert = false
      wrapper.style.position = 'relative'
      wrapper.style.opacity = '1'
      wrapper.style.zIndex = '1'
    } else {
      // Global HTML `inert` removes standby from pointer events, Tab order,
      // and accessibility tree without invalid aria-hidden on focusable elements.
      wrapper.inert = true
      wrapper.setAttribute('inert', '')
      wrapper.style.position = 'absolute'
      wrapper.style.inset = '0'
      wrapper.style.opacity = '0'
      wrapper.style.pointerEvents = 'none'
      wrapper.style.zIndex = '0'
    }

    const frame = document.createElement('iframe')
    frame.title = title
    openFrame(frame, limited)
    frame.className = 'block w-full border-0 bg-transparent'
    wrapper.append(frame)

    let content = { height: 0, fills: false }
    const room = () =>
      byHolder.current
        ? presentationRoom(parent, () => heldNow.current)
        : presentationRoom(parent)
    const size = () => {
      const filled = modeNow.current !== 'inline' ? room() : null
      frame.style.height = filled
        ? `${filled.clientHeight}px`
        : content.fills
          ? `${inlineFillHeight()}px`
          : `${content.height}px`
    }
    const observer = new ResizeObserver(() => size())
    const observe = () => {
      observer.disconnect()
      observer.observe(room() ?? parent)
    }

    let slotId = -1
    let mountedSlot: MountedSlot | undefined
    let disposed = false
    let explicitReadyObserved = false
    let layoutSeen = false
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    const STANDBY_SETTLE_MS = 180

    const scheduleFallbackLayoutReady = () => {
      if (disposed || explicitReadyObserved || !layoutSeen) return
      if (initialActive) {
        controller.markLayoutReady(slotId)
        return
      }
      if (settleTimer !== undefined) return
      // Give standby apps a brief startup window to either signal explicit
      // `readyForInteraction(...)` or surface early startup throws before swap.
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        if (disposed || explicitReadyObserved) return
        controller.markLayoutReady(slotId)
      }, STANDBY_SETTLE_MS)
    }

    const disposeSlot = () => {
      if (disposed) return
      disposed = true
      if (settleTimer !== undefined) {
        clearTimeout(settleTimer)
        settleTimer = undefined
      }
      window.removeEventListener('resize', size)
      observer.disconnect()
      mountedSlot?.presented.stop()
      mountedSlot?.undo?.()
      if (mountedSlot) mountedSlot.undo = undefined
      mountedSlot?.connection.dispose()
      wrapper.remove()
    }

    // Reserve slot identity and live AuthorityGate before creating FrameConnection.
    let connectionRef: FrameConnection | undefined
    const placeholderHandle = {} as MountedSlot
    const admitted = controller.beginCandidate(
      {
        src,
        revision: candidateRevision,
        handle: placeholderHandle,
        dispose: disposeSlot,
        verifyReady: verifyReadyRef.current
          ? (signal) =>
              connectionRef
                ? verifyReadyRef.current!(connectionRef, signal)
                : Promise.resolve({ ok: false, reason: 'Frame connection unavailable' })
          : undefined,
      },
      { initialActive },
    )
    if (!admitted) return
    slotId = admitted.slotId

    const gate = controller.authorityGateFor(slotId)
    const authoritativeHost = createAuthoritativeHost(
      {
        ...host,
        onError: (error: FrameError) => {
          const abortedStandby = controller.reportError(slotId, error)
          if (!abortedStandby) host.onError?.(error)
        },
        onResize: (height, fills) => {
          content = { height, fills: Boolean(fills) }
          size()
          if (height > 0 || fills) {
            layoutSeen = true
            scheduleFallbackLayoutReady()
          }
        },
        onReady: (signal) => {
          explicitReadyObserved = true
          if (settleTimer !== undefined) {
            clearTimeout(settleTimer)
            settleTimer = undefined
          }
          controller.markReadySignal(slotId, signal)
        },
        ...(snapshotKey !== undefined && {
          onSnapshot: (html: string) => saveSnapshot(snapshotKey, html),
        }),
      },
      gate,
    )

    const connection = new FrameConnection(
      frame,
      authoritativeHost,
      () => {
        if (controller.active?.id === slotId) {
          disposeSlot()
          setLost(true)
        } else {
          controller.reportError(slotId, {
            message: 'Standby candidate navigated away before activation.',
          })
        }
      },
    )
    connectionRef = connection

    frame.src = src
    parent.append(wrapper)
    const presented = followPresentation(
      connection,
      parent,
      () => modeNow.current,
      {
        room,
        exclusions: () => hostExclusions(parent),
        visible: () => frameVisible(parent),
      },
    )
    const slotResize = () => {
      observe()
      size()
    }
    const slot: MountedSlot = {
      wrapper,
      frame,
      connection,
      presented,
      resize: slotResize,
      undo: initialActive ? connect.current?.(connection) : undefined,
      disposeDom: disposeSlot,
    }
    Object.assign(placeholderHandle, slot)
    mountedSlot = placeholderHandle

    if (initialActive) {
      presenting.current = presented
      resize.current = slotResize
    } else {
      standbyPresenting.current = presented
      standbyResize.current = slotResize
    }
    slotResize()
    window.addEventListener('resize', size)

    void connection.connected.then(
      () => {
        if (disposed) return
        controller.markConnected(slotId)
        // Full-bleed modes already have an explicit container rectangle; arm the
        // fallback layout settle once connected if no explicit frame.ready arrived.
        requestAnimationFrame(() => {
          if (disposed) return
          if (modeNow.current !== 'inline' || frame.clientHeight > 0) {
            layoutSeen = true
            scheduleFallbackLayoutReady()
          }
        })
      },
      () => {
        if (disposed) return
        controller.reportError(slotId, {
          message: 'Frame disconnected before completing bridge handshake.',
        })
      },
    )
  }, [src, host, title, snapshotKey, candidateRevision, doubleBuffer, limited, generation, cancelled])

  // Single-frame mount path for non-double-buffered blocks (code cells, plain HTML).
  useLayoutEffect(() => {
    if (doubleBuffer) return
    const parent = container.current
    if (!parent) return
    const frame = document.createElement('iframe')
    frame.title = title
    openFrame(frame, limited)
    frame.className = 'block w-full border-0 bg-transparent'
    let undo: (() => void) | undefined
    let activated = false
    let content = { height: 0, fills: false }
    const room = () =>
      byHolder.current
        ? presentationRoom(parent, () => heldNow.current)
        : presentationRoom(parent)
    const size = () => {
      const filled = modeNow.current !== 'inline' ? room() : null
      frame.style.height = filled
        ? `${filled.clientHeight}px`
        : content.fills
          ? `${inlineFillHeight()}px`
          : `${content.height}px`
    }
    const observer = new ResizeObserver(() => size())
    const observe = () => {
      observer.disconnect()
      observer.observe(room() ?? parent)
    }
    const emitSingleActivation = (signal?: FrameReadySignal) => {
      if (activated || !onActivatedRef.current) return
      activated = true
      const visible = !hiddenRef.current && frameVisible(parent)
      onActivatedRef.current({
        ...(artifactIdRef.current !== undefined && {
          artifactId: artifactIdRef.current,
        }),
        ...(documentIdRef.current !== undefined && {
          documentId: documentIdRef.current,
        }),
        ...(candidateRevision !== undefined && {
          sourceRevision: candidateRevision,
        }),
        candidateGeneration: 1,
        ownerEpoch: 1,
        built: true,
        hydrated: signal?.hydrated ?? true,
        subjectRendered: signal?.subjectRendered ?? true,
        interactionReady: signal?.interactionReady ?? true,
        visibleActive: visible,
        collapsedOrHidden: !visible,
        activatedAtMs: Date.now(),
      })
    }
    const connection = new FrameConnection(
      frame,
      {
        ...host,
        onResize: (height, fills) => {
          content = { height, fills: Boolean(fills) }
          size()
        },
        onReady: (signal) => {
          host.onReady?.(signal)
          if (signal.interactionReady !== false) emitSingleActivation(signal)
        },
        ...(snapshotKey !== undefined && {
          onSnapshot: (html: string) => saveSnapshot(snapshotKey, html),
        }),
      },
      () => {
        undo?.()
        undo = undefined
        frame.remove()
        setLost(true)
      },
    )
    frame.src = src
    parent.append(frame)
    undo = connect.current?.(connection)
    const presented = followPresentation(
      connection,
      parent,
      () => modeNow.current,
      {
        room,
        exclusions: () => hostExclusions(parent),
        visible: () => frameVisible(parent),
      },
    )
    presenting.current = presented
    resize.current = () => {
      observe()
      size()
    }
    resize.current()
    window.addEventListener('resize', size)
    void connection.connected.then(
      () => {
        requestAnimationFrame(() => emitSingleActivation())
      },
      () => {},
    )
    return () => {
      resize.current = () => {}
      window.removeEventListener('resize', size)
      observer.disconnect()
      presented.stop()
      undo?.()
      connection.dispose()
      frame.remove()
    }
  }, [src, host, title, snapshotKey, generation, limited, doubleBuffer, candidateRevision])

  return (
    <div
      ref={container}
      hidden={hidden}
      data-slot="block-frame"
      className={cn('relative w-full', className)}
    >
      {lost && (
        <BlockMessage>
          The block left its page, so Theorem disconnected it.{' '}
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              setLost(false)
              setGeneration((value) => value + 1)
            }}
          >
            Reload
          </Button>
        </BlockMessage>
      )}
    </div>
  )
}

/**
 * A frame's last snapshot, shown with no scripts and nothing loaded: what a
 * card shows far out instead of a live frame.
 */
export function SnapshotFrame({
  html,
  title,
}: {
  html: string
  title: string
}) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html}
      tabIndex={-1}
      className="pointer-events-none block size-full border-0 bg-transparent"
    />
  )
}

/** A compiled code block's frame, attached to its session while shown. */
export function CellFrame({
  session,
  blockKey,
  compiled,
  title,
  snapshotKey,
  hidden,
  className,
}: {
  session: BlockSession
  blockKey: string
  compiled: CompiledCell
  title: string
  snapshotKey?: string
  hidden?: boolean
  className?: string
}) {
  const { origin, error } = useBlockOrigin()
  const host = useMemo(
    () => session.hostFor(blockKey),
    [session, blockKey, compiled],
  )
  if (error) return <BlockMessage tone="error">{error}</BlockMessage>
  if (!origin) return null
  return (
    <BlockFrame
      src={cellUrl(origin, session.client.workspace.id, compiled.key)}
      host={host}
      title={title}
      snapshotKey={snapshotKey}
      hidden={hidden}
      className={className}
      onConnection={(connection) =>
        session.attach(blockKey, compiled.key, connection)
      }
    />
  )
}
