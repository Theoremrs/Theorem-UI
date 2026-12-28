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
import { carryPlace, focusPlace, readPlace } from '@/lib/blocks/carried-place'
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
import { call } from '@/lib/blocks/sandbox/protocol'
import type {
  ExportedFrameState,
  FrameError,
  FrameHandoffSnapshot,
  FrameInteractionState,
  FrameReadinessPolicy,
  FrameReadySignal,
  PresentationMode,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import type { BlockSession } from '@/lib/blocks/session'
import { saveSnapshot } from '@/lib/blocks/snapshots'
import { cn } from '@/lib/utils'
import { BlockMessage } from './block-status'
import { StandbySwapController } from './standby-swap-controller'
import type {
  ReadinessSource,
  StalledStandby,
  StandbyCheck,
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from './standby-swap-controller'

export type {
  ReadinessSource,
  StalledStandby,
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
}

/**
 * Statically detect whether an App document requires explicit scene/renderer
 * readiness (disabling the 180ms layout-resize fallback before scripts run).
 */
export function detectExplicitReadinessPolicy(
  html?: string,
): FrameReadinessPolicy | undefined {
  if (!html) return undefined
  const metaMatch =
    /<meta\s+[^>]*name=["']theorem:readiness["'][^>]*content=["']([^"']+)["'][^>]*>/i.exec(
      html,
    ) ??
    /<meta\s+[^>]*content=["']([^"']+)["'][^>]*name=["']theorem:readiness["'][^>]*>/i.exec(
      html,
    )
  const declared = metaMatch?.[1]?.trim().toLowerCase()
  if (declared === 'scene' || declared === 'procedural' || declared === '3d') {
    return {
      explicitOnly: true,
      kind: declared,
      requireSceneEvidence: true,
    }
  }
  if (declared === 'explicit') {
    return {
      explicitOnly: true,
      kind: 'app',
      requireSceneEvidence: false,
    }
  }
  if (
    /from\s+['"]@theorem\/procedural['"]/.test(html) ||
    /\bProceduralStageView\b/.test(html)
  ) {
    return {
      explicitOnly: true,
      kind: 'procedural',
      requireSceneEvidence: true,
    }
  }
  if (
    /from\s+['"]@theorem\/(three|luma|cables|playcanvas|ascii)['"]/.test(html)
  ) {
    return {
      explicitOnly: true,
      kind: '3d',
      requireSceneEvidence: true,
    }
  }
  return undefined
}

/** How long the handoff may take when the person asks for an unready revision. */
const FORCED_HANDOFF_MS = 4000

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: () => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(fallback()), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** The state an App's frame exported, and the generation it was taken at. */
function handoffSnapshotOf(
  exported: ExportedFrameState | FrameHandoffSnapshot | null,
): { snapshot: FrameHandoffSnapshot; generation?: number } | null {
  if (!exported) return null
  if (!('hasExporter' in exported))
    return { snapshot: exported, generation: exported.stateGeneration }
  if (!exported.hasExporter || !exported.state) return null
  return { snapshot: exported.state, generation: exported.stateGeneration }
}

/**
 * Production revision-fenced standby state handoff verifier (Spec §3.2):
 * 1. Exports `{ hasExporter, state, stateGeneration, schemaVersion }` from the
 *    active owner (also accepting legacy `FrameHandoffSnapshot` responses).
 * 2. Asks the standby candidate to adopt it; if `adopted === false`, `ok === false`,
 *    throws, or times out, aborts swap non-destructively so active live state stays intact.
 * 3. Re-queries `frame.state_generation` on the active frame right before returning
 *    `{ ok: true }`: if a concurrent edit occurred mid-handoff, retries once with the
 *    fresher generation, and refuses rather than overwriting newer user edits if it
 *    still diverges, marked `concurrent` so the swap can wait for the edit to end.
 *
 * `shouldStop` is asked after every wait: a superseded candidate is told nothing more.
 */
export async function handoffStandbyState(
  standbyConnection: FrameConnection,
  activeConnection?: FrameConnection,
  options: {
    maxRetries?: number
    adoptTimeoutMs?: number
    shouldStop?: () => boolean
    interactionEpoch?: () => number
    finish?: () => Promise<StandbyCheck>
  } = {},
): Promise<StandbyCheck> {
  const { maxRetries = 1, adoptTimeoutMs = 3000, shouldStop } = options
  const stopped = {
    ok: false as const,
    reason: 'Standby candidate is no longer current.',
  }
  const finish = options.finish ?? (async () => ({ ok: true as const }))
  if (!activeConnection) return finish()
  if (shouldStop?.()) return stopped

  let activeRpc: Awaited<FrameConnection['connected']> | null
  try {
    // If active already completed handshake, resolves in one microtask; if active
    // is dead or unconnected, never blocks standby recovery for longer than 1000ms.
    activeRpc = await withTimeout(activeConnection.connected, 1000, () => null)
  } catch {
    return finish()
  }
  if (shouldStop?.()) return stopped
  if (!activeRpc) return finish()
  const active = activeRpc
  const exportState = () =>
    withTimeout<ExportedFrameState | FrameHandoffSnapshot | null>(
      call<SandboxMethods, 'frame.export_state'>(
        active,
        'frame.export_state',
        {},
      ),
      2000,
      () => null,
    )

  let standbyRpc: Awaited<FrameConnection['connected']> | undefined
  const generation = async () => {
    try {
      const result = await withTimeout(
        call<SandboxMethods, 'frame.state_generation'>(
          active,
          'frame.state_generation',
          {},
        ),
        1000,
        () => null,
      )
      return result?.stateGeneration ?? null
    } catch {
      // Legacy exports without a generation never reach this check.
      return null
    }
  }

  const transfer = async (): Promise<StandbyCheck> => {
    let exported: ExportedFrameState | FrameHandoffSnapshot | null
    try {
      exported = await exportState()
    } catch {
      // Active frame uses an older bridge or disconnected before export.
      return shouldStop?.() ? stopped : finish()
    }
    if (shouldStop?.()) return stopped
    if (!handoffSnapshotOf(exported)) return finish()

    if (!standbyRpc) {
      try {
        standbyRpc = await standbyConnection.connected
      } catch (error) {
        return {
          ok: false,
          reason: `Standby connection failed before state handoff: ${
            error instanceof Error ? error.message : String(error)
          }`,
        }
      }
      if (shouldStop?.()) return stopped
      // A new revision may register its adopter a little after it first renders.
      // After waiting for it the state is read again, as the swap will find it.
      try {
        const { waited } = await withTimeout(
          call<SandboxMethods, 'frame.await_adopter'>(
            standbyRpc,
            'frame.await_adopter',
            {},
          ),
          3000,
          () => ({ waited: false }),
        )
        if (shouldStop?.()) return stopped
        if (waited) {
          const later = await exportState()
          if (handoffSnapshotOf(later)) exported = later
        }
      } catch {
        // An older bridge is asked to adopt at once.
      }
      if (shouldStop?.()) return stopped
    }

    const taken = handoffSnapshotOf(exported)
    if (!taken) return finish()
    const { snapshot, generation: exportedGen } = taken

    try {
      const outcome = await withTimeout(
        call<SandboxMethods, 'frame.adopt_state'>(
          standbyRpc,
          'frame.adopt_state',
          { snapshot },
        ),
        adoptTimeoutMs,
        () => ({
          ok: false as const,
          adopted: false as const,
          conflictReason: 'Standby state adoption timed out.',
          reason: 'Standby state adoption timed out.',
        }),
      )
      if (shouldStop?.()) return stopped
      const adopted =
        outcome.adopted !== undefined ? outcome.adopted : outcome.ok === true
      if (!adopted || outcome.ok === false) {
        const reason =
          outcome.conflictReason ??
          ('reason' in outcome && outcome.reason
            ? outcome.reason
            : undefined) ??
          'Standby candidate rejected state handoff.'
        return { ok: false, reason }
      }
    } catch (error) {
      return {
        ok: false,
        reason: `Standby state adoption RPC failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      }
    }

    // Acknowledgments cover journal entries only. A camera move, for example,
    // can change the exported generation without appearing in the journal.
    const watermark =
      typeof snapshot.payload.deltaSeqWatermark === 'number'
        ? snapshot.payload.deltaSeqWatermark
        : undefined
    if (watermark !== undefined) {
      const deltas = await withTimeout(
        call<SandboxMethods, 'frame.export_deltas_since'>(
          active,
          'frame.export_deltas_since',
          { sinceSeq: watermark },
        ),
        1500,
        () => [],
      ).catch(() => [])
      if (shouldStop?.()) return stopped
      if (deltas.length > 0) {
        const reply = await withTimeout(
          call<SandboxMethods, 'frame.apply_deltas'>(
            standbyRpc,
            'frame.apply_deltas',
            { deltas },
          ),
          1500,
          () => null,
        ).catch(() => null)
        if (shouldStop?.()) return stopped
        const applied = new Set(reply?.appliedDeltaIds)
        if (
          !deltas.every(
            ({ deltaId }) =>
              typeof deltaId === 'string' && applied.has(deltaId),
          )
        ) {
          return {
            ok: false,
            reason: 'Standby did not confirm all live edits.',
          }
        }
      }
    }

    const checked = await finish()
    if (shouldStop?.()) return stopped
    if (!checked.ok) return checked
    if (exportedGen !== undefined) {
      const current = await generation()
      if (shouldStop?.()) return stopped
      if (current === null)
        return {
          ok: false,
          reason: 'Could not verify the active frame’s state generation.',
        }
      if (current !== exportedGen) return concurrent
    }
    return { ok: true }
  }

  const concurrent = {
    ok: false as const,
    concurrent: true as const,
    reason:
      'Concurrent state mutation occurred during standby state handoff; swap aborted to preserve live edits.',
  }
  for (let attempt = 0; ; attempt++) {
    const epoch = options.interactionEpoch?.()
    const result = await transfer()
    if (shouldStop?.()) return stopped
    if (!result.ok && !result.concurrent) return result
    if (result.ok && epoch === options.interactionEpoch?.()) return result
    if (attempt >= maxRetries) return concurrent
  }
}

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
  readinessPolicy,
  stallAfterMs,
  verifyStandbyReady,
  onActivated,
  onStandbyFailed,
  onSwapAborted,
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
  /** Static readiness policy (e.g. disabling layout fallback for 3D/procedural scenes). */
  readinessPolicy?: FrameReadinessPolicy
  /** Override how long a standby waits before reporting stalled (defaults to STANDBY_STALL_MS). */
  stallAfterMs?: number
  /** Optional readiness/migration check run after built-in state handoff before promoting standby. */
  verifyStandbyReady?: (
    connection: FrameConnection,
    signal?: FrameReadySignal,
    activeConnection?: FrameConnection,
  ) => Promise<{ ok: true } | { ok: false; reason: string }>
  onActivated?: (receipt: VisibleActivationReceipt) => void
  onStandbyFailed?: (failure: StandbyFailure) => void
  onSwapAborted?: (failure: StandbyFailure) => void
  onSwapStatus?: (status: SwapStatusSnapshot) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const [lost, setLost] = useState(false)
  const [generation, setGeneration] = useState(0)
  const connect = useRef(onConnection)
  const onActivatedRef = useRef(onActivated)
  const onStandbyFailedRef = useRef(onStandbyFailed)
  const onSwapAbortedRef = useRef(onSwapAborted)
  const onSwapStatusRef = useRef(onSwapStatus)
  const verifyReadyRef = useRef(verifyStandbyReady)
  const hiddenRef = useRef(hidden)
  const documentIdRef = useRef(documentId)
  const artifactIdRef = useRef(artifactId)
  useEffect(() => {
    connect.current = onConnection
    onActivatedRef.current = onActivated
    onStandbyFailedRef.current = onStandbyFailed
    onSwapAbortedRef.current = onSwapAborted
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
  const standbyPresenting =
    useRef<ReturnType<typeof followPresentation>>(undefined)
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
      ...(stallAfterMs !== undefined && { stallAfterMs }),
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
          // Asked before `inert` blurs it: the keyboard follows only if it was
          // in the old frame, never out of the composer or another field.
          const hadFocus = document.activeElement === prevSlot.frame
          prevSlot.wrapper.inert = true
          prevSlot.wrapper.setAttribute('inert', '')
          prevSlot.wrapper.dataset.slotState = 'retiring'
          prevSlot.wrapper.style.opacity = '0'
          prevSlot.wrapper.style.pointerEvents = 'none'
          prevSlot.undo?.()
          prevSlot.undo = undefined
          nextSlot.undo = connect.current?.(nextSlot.connection)
          if (hadFocus) {
            nextSlot.frame.focus({ preventScroll: true })
            focusPlace(nextSlot.connection)
          }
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
      onSwapAborted: (failure) => {
        onSwapAbortedRef.current?.(failure)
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
      // Capture the current owner's final saves before revoking the gate.
      controller.active?.handle.connection.dispose()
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

    const mount = (mode: 'normal' | 'forced' | 'clean') => {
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
      frame.dataset.hostGeometry = 'unread'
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
      const mountedSlot: { current?: MountedSlot } = {}
      let disposed = false
      let explicitReadyObserved = false
      let explicitPolicyOnly = Boolean(readinessPolicy?.explicitOnly)
      let layoutSeen = false
      let loaded = false
      let settleTimer: ReturnType<typeof setTimeout> | undefined
      const STANDBY_SETTLE_MS = 180

      const scheduleFallbackLayoutReady = () => {
        if (
          disposed ||
          explicitReadyObserved ||
          explicitPolicyOnly ||
          !layoutSeen
        )
          return
        if (initialActive) {
          controller.markLayoutReady(slotId)
          return
        }
        // An App's scripts may not have run at its first layout report, so its
        // replacement waits for the document to load.
        if (!loaded || settleTimer !== undefined) return
        // Compatibility startup window for ordinary HTML/React apps that do not
        // declare explicit scene readiness. 3D/procedural scenes disable this path.
        settleTimer = setTimeout(() => {
          settleTimer = undefined
          if (disposed || explicitReadyObserved || explicitPolicyOnly) return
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
        const slot = mountedSlot.current
        if (slot && standbyPresenting.current === slot.presented)
          standbyPresenting.current = undefined
        if (slot && standbyResize.current === slot.resize)
          standbyResize.current = () => {}
        if (slot && presenting.current === slot.presented)
          presenting.current = undefined
        if (slot && resize.current === slot.resize) resize.current = () => {}
        slot?.presented.stop()
        mountedSlot.current?.undo?.()
        if (mountedSlot.current) mountedSlot.current.undo = undefined
        mountedSlot.current?.connection.dispose()
        wrapper.remove()
      }

      // Reserve slot identity and live AuthorityGate before creating FrameConnection.
      const connectionRef: { current?: FrameConnection } = {}
      const placeholderHandle = {} as MountedSlot
      const admitted = controller.beginCandidate(
        {
          src,
          revision: candidateRevision,
          handle: placeholderHandle,
          dispose: disposeSlot,
          readinessPolicy,
          reopen: mode === 'normal' ? () => mount('forced') : undefined,
          verifyReady: async (signal, active) => {
            const stale = () =>
              disposed ||
              controller.standby?.id !== slotId ||
              (active !== undefined && controller.active?.id !== active.id)
            const stopped = {
              ok: false as const,
              reason: 'Standby candidate is no longer current.',
            }
            if (!connectionRef.current) {
              return { ok: false, reason: 'Frame connection unavailable' }
            }
            if (stale()) return stopped
            // A forced handoff that ran out of time may still be writing in
            // its own document. The last instance never runs that handoff.
            if (mode === 'clean') return { ok: true }
            const from = active?.handle.connection
            const before = from && (await readPlace(from))
            if (stale()) return stopped
            if (mode === 'forced') {
              const outcome = await withTimeout(
                handoffStandbyState(connectionRef.current, from, {
                  shouldStop: stale,
                }),
                FORCED_HANDOFF_MS,
                () => null,
              ).catch(() => null)
              if (stale()) return stopped
              if (!outcome?.ok) {
                mount('clean')
                return stopped
              }
              if (from) {
                await carryPlace(from, connectionRef.current, before, stale)
                if (stale()) return stopped
              }
              return { ok: true }
            }
            const target = connectionRef.current
            return handoffStandbyState(target, from, {
              shouldStop: stale,
              interactionEpoch: () => controller.currentInteractionEpoch,
              finish: async () => {
                if (stale()) return stopped
                if (verifyReadyRef.current) {
                  const checked = await verifyReadyRef.current(
                    target,
                    signal,
                    from,
                  )
                  if (stale()) return stopped
                  if (!checked.ok) return checked
                }
                if (from) await carryPlace(from, target, before, stale)
                return stale() ? stopped : { ok: true }
              },
            })
          },
        },
        { initialActive },
      )
      if (!admitted) return
      slotId = admitted.slotId

      const gate = controller.authorityGateFor(slotId)
      const authoritativeHost = createAuthoritativeHost(
        {
          ...host,
          onPresentationRead: () => {
            frame.dataset.hostGeometry = 'read'
          },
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
          onReadinessPolicy: (policy: FrameReadinessPolicy) => {
            if (policy.explicitOnly) {
              explicitPolicyOnly = true
              if (settleTimer !== undefined) {
                clearTimeout(settleTimer)
                settleTimer = undefined
              }
            }
            controller.setReadinessPolicy(slotId, policy)
          },
          onInteractionState: (state: FrameInteractionState) => {
            controller.setIframeInteraction(slotId, state)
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

      const connection = new FrameConnection(frame, authoritativeHost, () => {
        if (controller.active?.id === slotId) {
          disposeSlot()
          setLost(true)
        } else {
          controller.reportError(slotId, {
            message: 'Standby candidate navigated away before activation.',
          })
        }
      })
      connectionRef.current = connection

      frame.addEventListener(
        'load',
        () => {
          loaded = true
          scheduleFallbackLayoutReady()
        },
        { once: true },
      )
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
        if (disposed) return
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
      mountedSlot.current = placeholderHandle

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
      if (mode !== 'normal') controller.openAnyway(admitted.generation)
    }
    mount('normal')
  }, [
    src,
    host,
    title,
    snapshotKey,
    candidateRevision,
    doubleBuffer,
    limited,
    generation,
    cancelled,
    readinessPolicy,
  ])

  // Single-frame mount path for non-double-buffered blocks (code cells, plain HTML).
  useLayoutEffect(() => {
    if (doubleBuffer) return
    const parent = container.current
    if (!parent) return
    const frame = document.createElement('iframe')
    frame.title = title
    openFrame(frame, limited)
    frame.className = 'block w-full border-0 bg-transparent'
    frame.dataset.hostGeometry = 'unread'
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
    let singleExplicitOnly = Boolean(readinessPolicy?.explicitOnly)
    const emitSingleActivation = (signal?: FrameReadySignal) => {
      if (!frame.isConnected || activated || !onActivatedRef.current) return
      if (singleExplicitOnly && !signal) return
      if (readinessPolicy?.requireSceneEvidence && signal) {
        if (
          signal.stateRestored !== true ||
          signal.subjectRendered !== true ||
          signal.firstSubjectRendered !== true ||
          signal.shadersReady === false
        ) {
          return
        }
      }
      activated = true
      const visible = !hiddenRef.current && frameVisible(parent)
      const readinessSource: ReadinessSource = signal
        ? signal.firstSubjectRendered === true ||
          signal.kind === 'procedural' ||
          signal.kind === 'scene' ||
          signal.kind === '3d'
          ? 'explicit-scene'
          : 'explicit-app'
        : 'layout-fallback'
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
        stateRestored: signal?.stateRestored ?? Boolean(signal),
        subjectRendered: signal?.subjectRendered ?? true,
        ...(signal?.firstSubjectRendered !== undefined && {
          firstSubjectRendered: signal.firstSubjectRendered,
        }),
        interactionReady: signal?.interactionReady ?? true,
        readinessSource,
        visibleActive: visible,
        collapsedOrHidden: !visible,
        activatedAtMs: Date.now(),
      })
    }
    const connection = new FrameConnection(
      frame,
      {
        ...host,
        onPresentationRead: () => {
          frame.dataset.hostGeometry = 'read'
        },
        onResize: (height, fills) => {
          content = { height, fills: Boolean(fills) }
          size()
        },
        onReadinessPolicy: (policy: FrameReadinessPolicy) => {
          if (policy.explicitOnly) singleExplicitOnly = true
          host.onReadinessPolicy?.(policy)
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
      presenting.current = undefined
      resize.current = () => {}
      window.removeEventListener('resize', size)
      observer.disconnect()
      presented.stop()
      undo?.()
      connection.dispose()
      frame.remove()
    }
  }, [
    src,
    host,
    title,
    snapshotKey,
    generation,
    limited,
    doubleBuffer,
    candidateRevision,
    readinessPolicy,
  ])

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
  const host = useMemo(() => {
    void compiled
    return session.hostFor(blockKey)
  }, [session, blockKey, compiled])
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
