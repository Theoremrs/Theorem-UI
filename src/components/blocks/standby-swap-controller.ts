// SOURCING: none — deterministic single-owner standby swap state machine for
// double-buffered Artifact iframes. Enforces:
// - at most 2 frame slots (1 active authoritative owner + 1 bounded standby)
// - host-side write/effect authority fencing (inert alone does not block JS)
// - candidate generation supersession (N+2 ready discards slow N+1)
// - safe swap deferral across active pointer drags and text composition
// - immediate abort on standby startup crash or incompatible state migration
// - cancellation fencing of late standby completions and late old-owner writes
// - revision-bound VisibleActivationReceipt that never misreports hidden/collapsed
import type { AuthorityGate } from '@/lib/blocks/bridge'
import type {
  FrameError,
  FrameInteractionState,
  FrameReadinessPolicy,
  FrameReadySignal,
} from '@/lib/blocks/sandbox/protocol'

export type ReadinessSource = 'explicit-scene' | 'explicit-app' | 'layout-fallback'

export interface VisibleActivationReceipt {
  artifactId?: string
  documentId?: string
  sourceRevision?: number
  candidateGeneration: number
  ownerEpoch: number
  built: boolean
  hydrated: boolean
  stateRestored: boolean
  subjectRendered: boolean
  firstSubjectRendered?: boolean
  interactionReady: boolean
  readinessSource: ReadinessSource
  visibleActive: boolean
  collapsedOrHidden: boolean
  activatedAtMs: number
}

export interface SwapStatusSnapshot {
  preparing: boolean
  deferringForInteraction: boolean
  activeRevision?: number
  standbyRevision?: number
  ownerEpoch: number
  failedReason?: string
}

export interface StandbyFailure {
  src: string
  generation: number
  revision?: number
  reason: string
  error?: FrameError
}

export interface StandbyCandidateSpec<THandle> {
  src: string
  revision?: number
  handle: THandle
  dispose: () => void
  /** Initial readiness policy (e.g. detected statically for 3D/procedural scenes). */
  readinessPolicy?: FrameReadinessPolicy
  verifyReady?: (
    signal?: FrameReadySignal,
    active?: { id: number; src: string; revision?: number; handle: THandle },
  ) => Promise<{ ok: true } | { ok: false; reason: string }>
}

interface SlotRecord<THandle> {
  id: number
  generation: number
  src: string
  revision?: number
  handle: THandle
  dispose: () => void
  connected: boolean
  layoutReady: boolean
  readinessPolicy?: FrameReadinessPolicy
  readySignal?: FrameReadySignal
  verified: boolean
  verifying: boolean
  errors: Array<FrameError>
  verifyReady?: (
    signal?: FrameReadySignal,
    active?: { id: number; src: string; revision?: number; handle: THandle },
  ) => Promise<{ ok: true } | { ok: false; reason: string }>
}

export interface SwapControllerCallbacks<THandle> {
  artifactId?: string
  documentId?: string
  isVisible: () => boolean
  isHidden: () => boolean
  now?: () => number
  onPromote: (
    next: { id: number; generation: number; src: string; revision?: number; handle: THandle },
    previous: { id: number; generation: number; src: string; revision?: number; handle: THandle } | undefined,
    receipt: VisibleActivationReceipt,
  ) => void
  onStandbyFailed?: (failure: StandbyFailure) => void
  onStatusChange?: (status: SwapStatusSnapshot) => void
  /**
   * How long a standby candidate may take to say it is ready before it is
   * reported as a failure, in ms (default 30 s). A candidate that never
   * signals would otherwise wait forever, unseen, while the person is shown
   * the revision before it and nothing says why.
   */
  readyWithinMs?: number
}

/** The default bound on a standby candidate becoming ready. */
export const STANDBY_READY_WITHIN_MS = 30_000

/**
 * Coordinates atomic single-owner swaps between an active frame and at most one
 * prepared `inert` standby candidate.
 */
export class StandbySwapController<THandle> {
  private nextSlotId = 1
  private latestGeneration = 0
  private ownerEpoch = 0
  private activeSlot: SlotRecord<THandle> | undefined
  private standbySlot: SlotRecord<THandle> | undefined
  private parentInteracting = false
  private iframePointerActive = false
  private iframeCompositionActive = false
  private cancelled = false
  private failedReason: string | undefined
  private disposed = false
  private readinessTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly callbacks: SwapControllerCallbacks<THandle>) {}

  private get isUserInteracting(): boolean {
    return (
      this.parentInteracting ||
      this.iframePointerActive ||
      this.iframeCompositionActive
    )
  }

  get active(): { id: number; src: string; revision?: number; handle: THandle } | undefined {
    if (!this.activeSlot) return undefined
    return {
      id: this.activeSlot.id,
      src: this.activeSlot.src,
      revision: this.activeSlot.revision,
      handle: this.activeSlot.handle,
    }
  }

  get standby(): { id: number; src: string; revision?: number; handle: THandle } | undefined {
    if (!this.standbySlot) return undefined
    return {
      id: this.standbySlot.id,
      src: this.standbySlot.src,
      revision: this.standbySlot.revision,
      handle: this.standbySlot.handle,
    }
  }

  get currentEpoch(): number {
    return this.ownerEpoch
  }

  get isCancelled(): boolean {
    return this.cancelled
  }

  /**
   * Create a live `AuthorityGate` bound to `slotId`. Returns `true` ONLY while
   * `slotId` is the single active authoritative owner and the turn/controller
   * has not been cancelled or disposed.
   */
  authorityGateFor(slotId: number): AuthorityGate {
    return {
      isAuthoritative: () =>
        !this.disposed &&
        !this.cancelled &&
        this.activeSlot?.id === slotId,
      reason: () => {
        if (this.cancelled) return 'The active turn was cancelled.'
        if (this.standbySlot?.id === slotId)
          return 'Standby candidate frames are fenced from shared writes and external effects until atomic activation.'
        return 'This revision was superseded by a newer active owner.'
      },
    }
  }

  /**
   * Mount the very first frame directly as the initial active owner, or stage a
   * replacement candidate in the single bounded standby slot when an active
   * owner already exists.
   */
  beginCandidate(
    spec: StandbyCandidateSpec<THandle>,
    options: { initialActive?: boolean } = {},
  ): { slotId: number; generation: number; role: 'active' | 'standby' } | null {
    if (this.disposed || this.cancelled) {
      spec.dispose()
      return null
    }
    const slotId = this.nextSlotId++
    const generation = ++this.latestGeneration
    const record: SlotRecord<THandle> = {
      id: slotId,
      generation,
      src: spec.src,
      revision: spec.revision,
      handle: spec.handle,
      dispose: spec.dispose,
      connected: false,
      layoutReady: false,
      readinessPolicy: spec.readinessPolicy,
      verified: false,
      verifying: false,
      errors: [],
      verifyReady: spec.verifyReady,
    }

    if (!this.activeSlot && options.initialActive) {
      this.activeSlot = record
      this.ownerEpoch += 1
      this.failedReason = undefined
      this.emitStatus()
      return { slotId, generation, role: 'active' }
    }

    // Supersession: dispose any slower older standby so at most 1 standby exists.
    if (this.standbySlot) {
      const superseded = this.standbySlot
      this.standbySlot = undefined
      superseded.dispose()
    }
    this.standbySlot = record
    this.failedReason = undefined
    this.armReadinessDeadline(record)
    this.emitStatus()
    return { slotId, generation, role: 'standby' }
  }

  /** Mark the frame's bridge connected. */
  markConnected(slotId: number): void {
    const slot = this.findSlot(slotId)
    if (!slot || this.disposed) return
    slot.connected = true
    this.maybeAdvance(slot)
  }

  /** Mark the frame as having rendered non-zero layout. */
  markLayoutReady(slotId: number): void {
    const slot = this.findSlot(slotId)
    if (!slot || this.disposed) return
    slot.layoutReady = true
    this.maybeAdvance(slot)
  }

  /** Enforce or update a slot's readiness policy (e.g. disabling layout fallback for 3D scenes). */
  setReadinessPolicy(slotId: number, policy: FrameReadinessPolicy): void {
    const slot = this.findSlot(slotId)
    if (!slot || this.disposed) return
    slot.readinessPolicy = {
      explicitOnly:
        Boolean(slot.readinessPolicy?.explicitOnly) || policy.explicitOnly,
      kind: policy.kind ?? slot.readinessPolicy?.kind,
      requireSceneEvidence:
        Boolean(slot.readinessPolicy?.requireSceneEvidence) ||
        Boolean(policy.requireSceneEvidence),
    }
    this.maybeAdvance(slot)
  }

  /** Record an explicit `window.theorem.readyForInteraction` signal. */
  markReadySignal(slotId: number, signal: FrameReadySignal): void {
    const slot = this.findSlot(slotId)
    if (!slot || this.disposed) return
    // Evidence accumulates: a later, plainer signal (an App's own bare
    // `readyForInteraction()` after its stage reported the scene drawn) adds
    // what it says and erases nothing the frame already showed.
    const said = Object.fromEntries(
      Object.entries(signal).filter(([, value]) => value !== undefined),
    ) as FrameReadySignal
    slot.readySignal = { ...slot.readySignal, ...said }
    this.maybeAdvance(slot)
  }

  /**
   * Record an uncaught runtime error. If it occurred on a standby candidate,
   * immediately abort and dispose the standby while preserving the live active
   * revision untouched.
   */
  reportError(slotId: number, error: FrameError): boolean {
    const slot = this.findSlot(slotId)
    if (!slot) return false
    slot.errors.push(error)
    if (this.standbySlot?.id === slotId) {
      this.abortStandby(
        `Standby candidate threw during startup: ${error.message}`,
        error,
      )
      return true
    }
    return false
  }

  /**
   * Defer standby swap while the person is actively dragging a handle or
   * composing text (IME) on the parent document. Once interaction ends,
   * promote immediately if ready.
   */
  setUserInteracting(interacting: boolean): void {
    if (this.parentInteracting === interacting) return
    this.parentInteracting = interacting
    this.emitStatus()
    if (!this.isUserInteracting && this.standbySlot) {
      this.maybeAdvance(this.standbySlot)
    }
  }

  /**
   * Relay pointer drag and IME composition lifecycle from inside the active
   * iframe. Only the authoritative active slot can defer swaps.
   */
  setIframeInteraction(slotId: number, state: FrameInteractionState): void {
    if (this.disposed || this.activeSlot?.id !== slotId) return
    if (state.kind === 'pointer') {
      if (this.iframePointerActive === state.active) return
      this.iframePointerActive = state.active
    } else {
      if (this.iframeCompositionActive === state.active) return
      this.iframeCompositionActive = state.active
    }
    this.emitStatus()
    if (!this.isUserInteracting && this.standbySlot) {
      this.maybeAdvance(this.standbySlot)
    }
  }

  /**
   * Cancel active staging and fence late completions and writes.
   */
  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    if (this.standbySlot) {
      const pending = this.standbySlot
      this.standbySlot = undefined
      pending.dispose()
    }
    this.emitStatus()
  }

  /** Resume allowing new candidates when a new turn starts (not mid-cancel). */
  resetCancellation(): void {
    if (!this.cancelled) return
    this.cancelled = false
    this.emitStatus()
  }

  /** Dispose both active and standby slots cleanly. */
  dispose(): void {
    this.disposed = true
    clearTimeout(this.readinessTimer)
    const standby = this.standbySlot
    const active = this.activeSlot
    this.standbySlot = undefined
    this.activeSlot = undefined
    standby?.dispose()
    active?.dispose()
  }

  /**
   * Reports a standby candidate that has not become ready in time, naming
   * the evidence it never gave. One that is ready and only held back by the
   * person's drag, by its state handoff, or by a hidden App waits on.
   */
  private armReadinessDeadline(record: SlotRecord<THandle>): void {
    clearTimeout(this.readinessTimer)
    const within = this.callbacks.readyWithinMs ?? STANDBY_READY_WITHIN_MS
    this.readinessTimer = setTimeout(() => {
      if (this.disposed || this.cancelled || this.standbySlot?.id !== record.id) return
      if (
        record.verifying ||
        this.isSlotReadyToVerify(record) ||
        this.callbacks.isHidden()
      ) {
        this.armReadinessDeadline(record)
        return
      }
      const seconds = Math.round(within / 100) / 10
      const what = record.revision !== undefined ? `Revision ${record.revision}` : 'The new revision'
      this.abortStandby(
        `${what} did not become ready within ${seconds} s: ${this.missingReadiness(record)}. Showing the revision before it.`,
      )
    }, within)
  }

  /** What a candidate has not yet shown, in the terms of its readiness policy. */
  private missingReadiness(slot: SlotRecord<THandle>): string {
    if (!slot.connected) return 'its page never connected'
    const policy = slot.readinessPolicy
    const signal = slot.readySignal
    if (!policy?.explicitOnly) {
      return signal ? 'its ready signal reported it was not ready' : 'it never laid out'
    }
    if (!signal) {
      return `it never called window.theorem.readyForInteraction (a ${policy.kind ?? 'scene'} App says when its subject is drawn)`
    }
    const wanted: Array<[keyof FrameReadySignal, boolean]> = policy.requireSceneEvidence
      ? [
          ['hydrated', signal.hydrated !== false],
          ['stateRestored', signal.stateRestored === true],
          ['subjectRendered', signal.subjectRendered === true],
          ['firstSubjectRendered', signal.firstSubjectRendered === true],
          ['shadersReady', signal.shadersReady !== false],
          ['interactionReady', signal.interactionReady !== false],
        ]
      : [
          ['hydrated', signal.hydrated !== false],
          ['subjectRendered', signal.subjectRendered !== false],
          ['interactionReady', signal.interactionReady !== false],
        ]
    const missing = wanted.filter(([, ok]) => !ok).map(([name]) => name)
    return `its ready signal lacked ${missing.join(', ')}`
  }

  private findSlot(slotId: number): SlotRecord<THandle> | undefined {
    if (this.activeSlot?.id === slotId) return this.activeSlot
    if (this.standbySlot?.id === slotId) return this.standbySlot
    return undefined
  }

  private isSlotReadyToVerify(slot: SlotRecord<THandle>): boolean {
    if (!slot.connected || slot.errors.length > 0) return false
    const policy = slot.readinessPolicy
    if (policy?.explicitOnly) {
      if (!slot.readySignal) return false
      if (policy.requireSceneEvidence) {
        return (
          slot.readySignal.hydrated !== false &&
          slot.readySignal.stateRestored === true &&
          slot.readySignal.subjectRendered === true &&
          slot.readySignal.firstSubjectRendered === true &&
          slot.readySignal.shadersReady !== false &&
          slot.readySignal.interactionReady !== false
        )
      }
      return (
        slot.readySignal.hydrated !== false &&
        slot.readySignal.subjectRendered !== false &&
        slot.readySignal.interactionReady !== false
      )
    }
    if (slot.readySignal) {
      return (
        slot.readySignal.hydrated !== false &&
        slot.readySignal.subjectRendered !== false &&
        slot.readySignal.interactionReady !== false
      )
    }
    return slot.layoutReady
  }

  private maybeAdvance(slot: SlotRecord<THandle>): void {
    if (this.disposed || this.cancelled) return

    // Case 1: initial active slot emitting its first VisibleActivationReceipt.
    if (this.activeSlot?.id === slot.id) {
      if (slot.verified || !this.isSlotReadyToVerify(slot)) return
      slot.verified = true
      const receipt = this.buildReceipt(slot, this.ownerEpoch)
      this.callbacks.onPromote(
        {
          id: slot.id,
          generation: slot.generation,
          src: slot.src,
          revision: slot.revision,
          handle: slot.handle,
        },
        undefined,
        receipt,
      )
      this.emitStatus()
      return
    }

    // Case 2: standby candidate preparing to replace the active owner.
    if (this.standbySlot?.id !== slot.id) return
    // Generation supersession guard.
    if (slot.generation !== this.latestGeneration) {
      this.standbySlot = undefined
      slot.dispose()
      this.emitStatus()
      return
    }
    if (!this.isSlotReadyToVerify(slot)) return

    // Defer BEFORE running live state handoff (`verifyReady`) when the user is
    // actively dragging or composing inside the active frame, so handoff
    // captures the user's final post-interaction state rather than a mid-drag value.
    if (this.isUserInteracting) {
      this.emitStatus()
      return
    }

    if (!slot.verified) {
      if (slot.verifying) return
      if (!slot.verifyReady) {
        slot.verified = true
      } else {
        slot.verifying = true
        const currentActive = this.activeSlot
          ? {
              id: this.activeSlot.id,
              src: this.activeSlot.src,
              revision: this.activeSlot.revision,
              handle: this.activeSlot.handle,
            }
          : undefined
        void slot
          .verifyReady(slot.readySignal, currentActive)
          .then(
            (outcome) => {
              slot.verifying = false
              if (
                this.disposed ||
                this.cancelled ||
                this.standbySlot?.id !== slot.id ||
                slot.generation !== this.latestGeneration
              ) {
                if (this.standbySlot?.id === slot.id) {
                  this.standbySlot = undefined
                  slot.dispose()
                  this.emitStatus()
                }
                return
              }
              if (slot.errors.length > 0) return
              if (!outcome.ok) {
                this.abortStandby(outcome.reason)
                return
              }
              // If the user began interacting while async verification ran,
              // defer and re-run handoff once the interaction ends so no edit is lost.
              if (this.isUserInteracting) {
                slot.verified = false
                this.emitStatus()
                return
              }
              slot.verified = true
              this.maybeAdvance(slot)
            },
            (err: unknown) => {
              slot.verifying = false
              if (this.standbySlot?.id === slot.id) {
                this.abortStandby(
                  err instanceof Error ? err.message : String(err),
                )
              }
            },
          )
        return
      }
    }

    // Safe swap boundary: defer while user is dragging or composing text.
    if (this.isUserInteracting) {
      this.emitStatus()
      return
    }

    // Atomic ownership transfer:
    // Flip activeSlot FIRST so old owner's AuthorityGate immediately returns
    // false and new owner's AuthorityGate returns true in one synchronous turn.
    const previous = this.activeSlot
    this.standbySlot = undefined
    this.activeSlot = slot
    this.iframePointerActive = false
    this.iframeCompositionActive = false
    this.ownerEpoch += 1
    this.failedReason = undefined

    const receipt = this.buildReceipt(slot, this.ownerEpoch)
    this.callbacks.onPromote(
      {
        id: slot.id,
        generation: slot.generation,
        src: slot.src,
        revision: slot.revision,
        handle: slot.handle,
      },
      previous
        ? {
            id: previous.id,
            generation: previous.generation,
            src: previous.src,
            revision: previous.revision,
            handle: previous.handle,
          }
        : undefined,
      receipt,
    )
    previous?.dispose()
    this.emitStatus()
  }

  private abortStandby(reason: string, error?: FrameError): void {
    const failed = this.standbySlot
    if (!failed) return
    this.standbySlot = undefined
    this.failedReason = reason
    failed.dispose()
    this.callbacks.onStandbyFailed?.({
      src: failed.src,
      generation: failed.generation,
      revision: failed.revision,
      reason,
      error,
    })
    this.emitStatus()
  }

  private buildReceipt(
    slot: SlotRecord<THandle>,
    ownerEpoch: number,
  ): VisibleActivationReceipt {
    const hidden = this.callbacks.isHidden()
    const visible = !hidden && this.callbacks.isVisible()
    const collapsedOrHidden = !visible
    const readinessSource: ReadinessSource = slot.readySignal
      ? slot.readySignal.firstSubjectRendered === true ||
        slot.readySignal.kind === 'procedural' ||
        slot.readySignal.kind === 'scene' ||
        slot.readySignal.kind === '3d'
        ? 'explicit-scene'
        : 'explicit-app'
      : 'layout-fallback'
    return {
      ...(this.callbacks.artifactId !== undefined && {
        artifactId: this.callbacks.artifactId,
      }),
      ...(this.callbacks.documentId !== undefined && {
        documentId: this.callbacks.documentId,
      }),
      ...(slot.revision !== undefined && { sourceRevision: slot.revision }),
      candidateGeneration: slot.generation,
      ownerEpoch,
      built: true,
      hydrated: slot.readySignal?.hydrated ?? true,
      stateRestored: slot.readySignal?.stateRestored ?? Boolean(slot.readySignal),
      subjectRendered: slot.readySignal?.subjectRendered ?? slot.layoutReady,
      ...(slot.readySignal?.firstSubjectRendered !== undefined && {
        firstSubjectRendered: slot.readySignal.firstSubjectRendered,
      }),
      interactionReady: slot.readySignal?.interactionReady ?? true,
      readinessSource,
      visibleActive: visible,
      collapsedOrHidden,
      activatedAtMs: (this.callbacks.now ?? Date.now)(),
    }
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange?.({
      preparing: this.standbySlot !== undefined,
      deferringForInteraction:
        this.standbySlot !== undefined &&
        this.isSlotReadyToVerify(this.standbySlot) &&
        this.isUserInteracting,
      activeRevision: this.activeSlot?.revision,
      standbyRevision: this.standbySlot?.revision,
      ownerEpoch: this.ownerEpoch,
      failedReason: this.failedReason,
    })
  }
}
