// SOURCING: safe-boundary activation & swap controller for customizable web surfaces
// (SPEC-THEOREM-BLOCK-SYSTEM-1.0 §5 V1 steps 4–5, V1-12, V1-14, V1-19, BS-008, BS-010).
// Enforces:
// - deferral across IME composition, held pointer, drag, and unresolved form submission
// - cancellation of queued swaps with zero side effects
// - checkpoint prior state BEFORE swap; checkpoint failure aborts back to live previous view
// - ready swap scheduled within <= 2 requestAnimationFrame frames after safe boundary release
// - monotonic delegate epoch fencing so stale callbacks from retired epochs are dropped
// - startup pending activation reconciliation
// - last_working promotion ONLY after a real post-mount refresh succeeds
import type { FrameInteractionState } from '@/lib/blocks/sandbox/protocol'
import type { CustomizeClient } from './client'
import { WEB_HOST_BUILD } from './contracts'
import type {
  FallbackReason,
  ImplementationRef,
  VariantRevisionRef,
} from './contracts'

export type UnsafeBoundaryReason =
  | 'ime_composition'
  | 'pointer_held'
  | 'drag_active'
  | 'form_submitting'
  | 'iframe_pointer'
  | 'iframe_composition'

export interface SwapCandidate {
  readonly attemptId: string | null
  readonly requestId: string
  readonly targetInstance: string
  readonly implementation: ImplementationRef
  readonly revision?: VariantRevisionRef | null
  /** Explicit non-blank readiness verification (rejects blank/hanging guests). */
  readonly verifyReady: () => Promise<
    { ok: true } | { ok: false; reason: string }
  >
}

export interface SwapActivationResult {
  readonly status: 'applied' | 'aborted' | 'cancelled' | 'fellback'
  readonly epoch: number
  readonly framesWaited: number
  readonly reason?: string
}

export interface SafeBoundaryStatus {
  readonly epoch: number
  readonly activeImplementation: ImplementationRef | null
  readonly activeRevision: VariantRevisionRef | null
  readonly activeAttemptId: string | null
  readonly pendingSwap: boolean
  readonly deferredReasons: readonly UnsafeBoundaryReason[]
  readonly lastWorkingVerified: boolean
  readonly lastError: string | null
}

export interface SafeBoundaryControllerOptions {
  readonly targetInstance: string
  readonly client?: CustomizeClient
  readonly initialImplementation?: ImplementationRef
  readonly checkpointPriorState?: () => Promise<void> | void
  readonly onApplyImplementation?: (
    candidate: SwapCandidate,
    epoch: number,
  ) => void
  readonly onFallback?: (
    candidate: SwapCandidate,
    reason: FallbackReason,
    message: string,
  ) => void
  readonly onStatusChange?: (status: SafeBoundaryStatus) => void
  /** An activation report the service did not accept; never swallowed. */
  readonly onObservationError?: (message: string) => void
  /** Injectable rAF scheduler for deterministic frame-budget verification (<= 2 rAF). */
  readonly scheduleFrame?: (cb: FrameRequestCallback) => number
  readonly cancelFrame?: (id: number) => void
}

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err)

export class SafeBoundarySwapController {
  // Advanced from the service's fence (`adoptFence`); a host never assumes one.
  private epoch = 0
  private activeImplementation: ImplementationRef | null
  private activeArtifactDigest: string | null = null
  private activeRevision: VariantRevisionRef | null = null
  private activeAttemptId: string | null = null
  private lastWorkingVerified = false
  private lastError: string | null = null

  private imeComposing = false
  private pointerHeld = false
  private dragActive = false
  private formSubmitting = false
  private iframePointer = false
  private iframeComposition = false

  private pending: {
    candidate: SwapCandidate
    ready: boolean
    cancelled: boolean
    resolve: (result: SwapActivationResult) => void
    releaseFrameCount: number
  } | null = null

  private rafId: number | null = null
  private disposed = false
  private readonly listeners = new Set<() => void>()

  constructor(private readonly options: SafeBoundaryControllerOptions) {
    this.activeImplementation = options.initialImplementation ?? null
    this.activeArtifactDigest =
      options.initialImplementation?.artifactDigest ?? null
  }

  /** Starts from where the service says this host's epochs stand. */
  adoptFence(epoch: number): void {
    if (epoch <= this.epoch) return
    this.epoch = epoch
    this.emitStatus()
  }

  get currentEpoch(): number {
    return this.epoch
  }

  get status(): SafeBoundaryStatus {
    return {
      epoch: this.epoch,
      activeImplementation: this.activeImplementation,
      activeRevision: this.activeRevision,
      activeAttemptId: this.activeAttemptId,
      pendingSwap: this.pending !== null,
      deferredReasons: this.unsafeReasons(),
      lastWorkingVerified: this.lastWorkingVerified,
      lastError: this.lastError,
    }
  }

  /** Returns active unsafe interaction reasons preventing an immediate swap. */
  unsafeReasons(): UnsafeBoundaryReason[] {
    const reasons: UnsafeBoundaryReason[] = []
    if (this.imeComposing) reasons.push('ime_composition')
    if (this.pointerHeld) reasons.push('pointer_held')
    if (this.dragActive) reasons.push('drag_active')
    if (this.formSubmitting) reasons.push('form_submitting')
    if (this.iframePointer) reasons.push('iframe_pointer')
    if (this.iframeComposition) reasons.push('iframe_composition')
    return reasons
  }

  isSafeBoundary(): boolean {
    return this.unsafeReasons().length === 0
  }

  /** Epoch fence: returns true ONLY if `epoch` matches the currently active delegate epoch. */
  isEpochCurrent(epoch: number): boolean {
    return !this.disposed && epoch === this.epoch
  }

  /**
   * Wraps any delegate callback/subscription with an epoch fence so late
   * callbacks from retired epochs are silently dropped with zero effect.
   */
  guardCallback<TArgs extends unknown[], TResult>(
    epoch: number,
    fn: (...args: TArgs) => TResult,
  ): (...args: TArgs) => TResult | undefined {
    return (...args: TArgs) => {
      if (!this.isEpochCurrent(epoch)) return undefined
      return fn(...args)
    }
  }

  setImeComposing(active: boolean): void {
    if (this.imeComposing === active) return
    this.imeComposing = active
    this.emitStatus()
    if (!active) this.schedulePendingIfSafe()
  }

  setPointerHeld(active: boolean): void {
    if (this.pointerHeld === active) return
    this.pointerHeld = active
    this.emitStatus()
    if (!active) this.schedulePendingIfSafe()
  }

  setDragging(active: boolean): void {
    if (this.dragActive === active) return
    this.dragActive = active
    this.emitStatus()
    if (!active) this.schedulePendingIfSafe()
  }

  setFormSubmitting(active: boolean): void {
    if (this.formSubmitting === active) return
    this.formSubmitting = active
    this.emitStatus()
    if (!active) this.schedulePendingIfSafe()
  }

  setIframeInteraction(state: FrameInteractionState): void {
    if (state.kind === 'pointer') {
      if (this.iframePointer === state.active) return
      this.iframePointer = state.active
    } else {
      if (this.iframeComposition === state.active) return
      this.iframeComposition = state.active
    }
    this.emitStatus()
    if (!state.active) this.schedulePendingIfSafe()
  }

  /**
   * Attaches host DOM listeners tracking IME composition, held pointer, drag,
   * and form submission; returns a deterministic cleanup function.
   */
  attachDomListeners(root: EventTarget, win: EventTarget = window): () => void {
    const onCompStart = () => this.setImeComposing(true)
    const onCompEnd = () => this.setImeComposing(false)
    const onPointerDown = () => this.setPointerHeld(true)
    const onPointerUp = () => this.setPointerHeld(false)
    const onDragStart = () => this.setDragging(true)
    const onDragEnd = () => this.setDragging(false)

    root.addEventListener('compositionstart', onCompStart, true)
    root.addEventListener('compositionend', onCompEnd, true)
    root.addEventListener('pointerdown', onPointerDown, true)
    win.addEventListener('pointerup', onPointerUp, true)
    win.addEventListener('pointercancel', onPointerUp, true)
    root.addEventListener('dragstart', onDragStart, true)
    win.addEventListener('dragend', onDragEnd, true)
    win.addEventListener('drop', onDragEnd, true)

    const detach = () => {
      root.removeEventListener('compositionstart', onCompStart, true)
      root.removeEventListener('compositionend', onCompEnd, true)
      root.removeEventListener('pointerdown', onPointerDown, true)
      win.removeEventListener('pointerup', onPointerUp, true)
      win.removeEventListener('pointercancel', onPointerUp, true)
      root.removeEventListener('dragstart', onDragStart, true)
      win.removeEventListener('dragend', onDragEnd, true)
      win.removeEventListener('drop', onDragEnd, true)
      this.listeners.delete(detach)
    }
    this.listeners.add(detach)
    return detach
  }

  /**
   * Stages a candidate implementation for safe-boundary activation:
   * 1. Verifies non-blank readiness (`candidate.verifyReady`).
   * 2. Waits if an unsafe boundary (IME, pointer, drag, form submit) is active.
   * 3. Schedules commit within <= 2 rAF frames once safe.
   * 4. Checkpoints prior state first; if checkpoint fails, aborts back to previous view.
   * 5. Bumps epoch, applies implementation, and reports `applied` with `verifiedOperation: false`.
   */
  stageSwap(candidate: SwapCandidate): Promise<SwapActivationResult> {
    if (this.disposed) {
      return Promise.resolve({
        status: 'cancelled',
        epoch: this.epoch,
        framesWaited: 0,
        reason: 'Controller disposed.',
      })
    }

    // Supersede any earlier queued swap cleanly.
    if (this.pending) {
      this.cancelPending('Superseded by a newer activation candidate.')
    }

    return new Promise<SwapActivationResult>((resolve) => {
      const entry = {
        candidate,
        ready: false,
        cancelled: false,
        resolve,
        releaseFrameCount: 0,
      }
      this.pending = entry
      this.lastError = null
      this.emitStatus()

      void Promise.resolve()
        .then(() => candidate.verifyReady())
        .then(
          async (check) => {
            if (this.disposed || entry.cancelled || this.pending !== entry) {
              return
            }
            if (!check.ok) {
              this.pending = null
              this.lastError = check.reason
              const reason: FallbackReason = {
                kind: 'runtime_failure',
                detail: check.reason,
              }
              this.options.onFallback?.(candidate, reason, check.reason)
              await this.reportObservation(candidate, this.epoch, 'fellback', {
                fallbackReason: reason,
                message: check.reason,
                verifiedOperation: false,
              })
              this.emitStatus()
              resolve({
                status: 'fellback',
                epoch: this.epoch,
                framesWaited: 0,
                reason: check.reason,
              })
              return
            }
            entry.ready = true
            this.emitStatus()
            this.schedulePendingIfSafe()
          },
          async (err: unknown) => {
            if (this.disposed || entry.cancelled || this.pending !== entry) {
              return
            }
            const detail = err instanceof Error ? err.message : String(err)
            this.pending = null
            this.lastError = detail
            const reason: FallbackReason = {
              kind: 'runtime_failure',
              detail,
            }
            this.options.onFallback?.(candidate, reason, detail)
            await this.reportObservation(candidate, this.epoch, 'fellback', {
              fallbackReason: reason,
              message: detail,
              verifiedOperation: false,
            })
            this.emitStatus()
            resolve({
              status: 'fellback',
              epoch: this.epoch,
              framesWaited: 0,
              reason: detail,
            })
          },
        )
    })
  }

  /** Cancels a queued or preparing swap, leaving the live active view untouched. */
  cancelPending(reason = 'Activation cancelled before swap.'): boolean {
    if (!this.pending) return false
    const entry = this.pending
    entry.cancelled = true
    this.pending = null
    this.clearScheduledFrame()
    this.emitStatus()
    entry.resolve({
      status: 'cancelled',
      epoch: this.epoch,
      framesWaited: entry.releaseFrameCount,
      reason,
    })
    return true
  }

  /**
   * Promotes `last_working` ONLY after a real post-mount operation (e.g. `refresh`)
   * succeeds on the active epoch. Late calls from retired epochs are dropped.
   */
  async markVerifiedOperation(
    epoch: number,
    operationName: string,
  ): Promise<{ promoted: boolean; staleEpoch?: boolean }> {
    if (!this.isEpochCurrent(epoch)) {
      return { promoted: false, staleEpoch: true }
    }
    if (this.lastWorkingVerified) {
      return { promoted: false }
    }
    this.lastWorkingVerified = true
    this.emitStatus()
    if (!this.options.client || !this.activeAttemptId) {
      return { promoted: true }
    }
    try {
      const response = await this.options.client.observeActivation({
        requestId: `verify-${this.activeAttemptId}-${epoch}-${operationName}`,
        attemptId: this.activeAttemptId,
        targetInstance: this.options.targetInstance,
        runtime: 'browser',
        renderer: 'web',
        epoch,
        status: 'applied',
        fallbackReason: null,
        message: `Verified post-mount ${operationName}`,
        verifiedOperation: true,
        resolvedArtifactDigest:
          this.activeArtifactDigest ??
          this.activeImplementation?.artifactDigest ??
          null,
        hostBuild: WEB_HOST_BUILD,
      })
      return { promoted: response.lastWorkingPromoted }
    } catch (err: unknown) {
      this.options.onObservationError?.(errorText(err))
      return { promoted: false }
    }
  }

  /** Reconciles interrupted pending/committed activations on host startup. */
  async reconcileOnStartup(
    targetInstances: readonly string[] = [this.options.targetInstance],
  ): Promise<{ reconciledCount: number }> {
    if (!this.options.client) return { reconciledCount: 0 }
    const observedEpochs: Record<string, number> = {}
    for (const inst of targetInstances) {
      observedEpochs[inst] = this.epoch
    }
    const response = await this.options.client.reconcileActivations({
      targetInstances: [...targetInstances],
      runtime: 'browser',
      observedEpochs,
    })
    return { reconciledCount: response.reconciled.length }
  }

  dispose(): void {
    this.disposed = true
    this.cancelPending('Controller disposed.')
    for (const detach of [...this.listeners]) detach()
    this.listeners.clear()
  }

  private schedulePendingIfSafe(): void {
    if (this.disposed || !this.pending || !this.pending.ready) return
    if (!this.isSafeBoundary()) return
    if (this.rafId !== null) return

    const schedule =
      this.options.scheduleFrame ??
      ((cb: FrameRequestCallback) =>
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(cb)
          : (setTimeout(() => cb(performance.now()), 0) as unknown as number))

    const entry = this.pending
    this.rafId = schedule(() => {
      this.rafId = null
      if (this.disposed || entry.cancelled || this.pending !== entry) return
      entry.releaseFrameCount += 1
      if (!this.isSafeBoundary()) {
        // User re-entered an unsafe boundary before the frame landed; defer again.
        this.emitStatus()
        return
      }
      void this.commitPending(entry)
    })
  }

  private clearScheduledFrame(): void {
    if (this.rafId === null) return
    const cancel =
      this.options.cancelFrame ??
      ((id: number) => {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id)
        else clearTimeout(id)
      })
    cancel(this.rafId)
    this.rafId = null
  }

  private async commitPending(
    entry: NonNullable<SafeBoundarySwapController['pending']>,
  ): Promise<void> {
    if (this.disposed || entry.cancelled || this.pending !== entry) return

    // Step 1: Checkpoint prior state BEFORE mutating active delegate.
    // On checkpoint error, abort and preserve the live previous view untouched!
    if (this.options.checkpointPriorState) {
      try {
        await this.options.checkpointPriorState()
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : `Checkpoint write failed: ${String(err)}`
        if (this.pending === entry) this.pending = null
        this.lastError = message
        await this.reportObservation(entry.candidate, this.epoch, 'failed', {
          fallbackReason: null,
          message,
          verifiedOperation: false,
        })
        this.emitStatus()
        entry.resolve({
          status: 'aborted',
          epoch: this.epoch,
          framesWaited: entry.releaseFrameCount,
          reason: message,
        })
        return
      }
    }

    // Re-check cancellation and safe boundary after async checkpoint.
    if (this.disposed || entry.cancelled || this.pending !== entry) return
    if (!this.isSafeBoundary()) {
      this.emitStatus()
      return
    }

    // Step 2: Atomic epoch increment & active delegate flip.
    this.pending = null
    this.epoch += 1
    const nextEpoch = this.epoch
    this.activeImplementation = entry.candidate.implementation
    this.activeArtifactDigest = entry.candidate.implementation.artifactDigest
    this.activeRevision = entry.candidate.revision ?? null
    this.activeAttemptId = entry.candidate.attemptId
    this.lastWorkingVerified = false
    this.lastError = null

    this.options.onApplyImplementation?.(entry.candidate, nextEpoch)
    this.emitStatus()

    // Step 3: Report target applied (verifiedOperation: false until real post-mount refresh).
    await this.reportObservation(entry.candidate, nextEpoch, 'applied', {
      fallbackReason: null,
      message: null,
      verifiedOperation: false,
    })

    entry.resolve({
      status: 'applied',
      epoch: nextEpoch,
      framesWaited: entry.releaseFrameCount,
    })
  }

  private async reportObservation(
    candidate: SwapCandidate,
    epoch: number,
    status: 'applied' | 'fellback' | 'failed',
    detail: {
      fallbackReason: FallbackReason | null
      message: string | null
      verifiedOperation: boolean
    },
  ): Promise<void> {
    // With no attempt from the service there is nothing to report on.
    if (!this.options.client || !candidate.attemptId) return
    try {
      await this.options.client.observeActivation({
        requestId: `${candidate.requestId}:obs:${epoch}:${status}`,
        attemptId: candidate.attemptId,
        targetInstance: candidate.targetInstance,
        runtime: 'browser',
        renderer: 'web',
        epoch,
        status,
        fallbackReason: detail.fallbackReason,
        message: detail.message,
        verifiedOperation: detail.verifiedOperation,
        resolvedArtifactDigest: candidate.implementation.artifactDigest,
        hostBuild: WEB_HOST_BUILD,
      })
    } catch (err: unknown) {
      // The local state stands; the person is told the report did not land.
      this.options.onObservationError?.(errorText(err))
    }
  }

  private emitStatus(): void {
    this.options.onStatusChange?.(this.status)
  }
}
