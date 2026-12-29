// SOURCING: none — deterministic single-owner standby swap state machine for
// double-buffered Artifact iframes. Enforces:
// - at most 2 frame slots (1 active authoritative owner + 1 bounded standby)
// - host-side write/effect authority fencing (inert alone does not block JS)
// - candidate generation supersession (N+2 ready discards slow N+1)
// - safe swap deferral across active pointer drags and text composition
// - immediate abort on standby startup crash or incompatible state migration
// - a standby that does not report ready is said to be stalled, and replaces the
//   active owner without its readiness only when the person asks
// - cancellation fencing of late standby completions and late old-owner writes
// - revision-bound VisibleActivationReceipt that never misreports hidden/collapsed
import type { AuthorityGate } from '@/lib/blocks/bridge'
import type {
  FrameError,
  FrameInteractionState,
  FrameReadinessPolicy,
  FrameReadySignal,
} from '@/lib/blocks/sandbox/protocol'

export type ReadinessSource =
  'explicit-scene' | 'explicit-app' | 'layout-fallback'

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

/** How long a replacement may take before the person is told it is not ready. */
export const STANDBY_STALL_MS = 10_000

/** A replacement that has taken too long, while the active owner keeps running. */
export interface StalledStandby {
  revision?: number
  /** The person asked for it, and it is being opened. */
  opening: boolean
  /** Replaces the active owner without waiting for readiness. */
  openAnyway: () => void
}

export interface SwapStatusSnapshot {
  stalled?: StalledStandby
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
  /** Discard this frame and open the same revision in an isolated instance. */
  reopen?: () => void
  /** Initial readiness policy (e.g. detected statically for 3D/procedural scenes). */
  readinessPolicy?: FrameReadinessPolicy
  /**
   * `forced`: the person asked for this candidate before it was ready, so the
   * handoff carries what it can in bounded time and refuses nothing.
   */
  verifyReady?: (
    signal?: FrameReadySignal,
    active?: { id: number; src: string; revision?: number; handle: THandle },
    options?: { forced: boolean },
  ) => Promise<StandbyCheck>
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
  stallTimer?: ReturnType<typeof setTimeout>
  stallRemainingMs: number
  stallStartedAt?: number
  stalled: boolean
  forced: boolean
  reopen?: () => void
  verifyReady?: StandbyCandidateSpec<THandle>['verifyReady']
}

/** What a standby check answers; `concurrent`: the person kept editing while it ran. */
export type StandbyCheck =
  { ok: true } | { ok: false; reason: string; concurrent?: true }

export interface SwapControllerCallbacks<THandle> {
  artifactId?: string
  documentId?: string
  isVisible: () => boolean
  isHidden: () => boolean
  now?: () => number
  stallAfterMs?: number
  onPromote: (
    next: {
      id: number
      generation: number
      src: string
      revision?: number
      handle: THandle
    },
    previous:
      | {
          id: number
          generation: number
          src: string
          revision?: number
          handle: THandle
        }
      | undefined,
    receipt: VisibleActivationReceipt,
  ) => void
  onStandbyFailed?: (failure: StandbyFailure) => void
  onSwapAborted?: (failure: StandbyFailure) => void
  onStatusChange?: (status: SwapStatusSnapshot) => void
}

const passed = () => ({ ok: true as const })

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
  private interactionEpoch = 0

  /** Includes gestures that ended before an asynchronous check returned. */
  get currentInteractionEpoch(): number {
    return this.interactionEpoch
  }

  private parentInteracting = false
  private iframePointerActive = false
  private iframeCompositionActive = false
  private iframeEditingActive = false
  private cancelled = false
  private failedReason: string | undefined
  private disposed = false

  constructor(private readonly callbacks: SwapControllerCallbacks<THandle>) {}

  private get isUserInteracting(): boolean {
    return (
      this.parentInteracting ||
      this.iframePointerActive ||
      this.iframeCompositionActive ||
      this.iframeEditingActive
    )
  }

  get active():
    | { id: number; src: string; revision?: number; handle: THandle }
    | undefined {
    if (!this.activeSlot) return undefined
    return {
      id: this.activeSlot.id,
      src: this.activeSlot.src,
      revision: this.activeSlot.revision,
      handle: this.activeSlot.handle,
    }
  }

  get standby():
    | { id: number; src: string; revision?: number; handle: THandle }
    | undefined {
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
        !this.disposed && !this.cancelled && this.activeSlot?.id === slotId,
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
      stallRemainingMs: this.callbacks.stallAfterMs ?? STANDBY_STALL_MS,
      stalled: false,
      forced: false,
      reopen: spec.reopen,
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
    if (this.standbySlot) this.dropStandby()
    this.standbySlot = record
    this.syncStallTimer()
    this.failedReason = undefined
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
    // A later bare `readyForInteraction()` does not take back what an earlier
    // call showed, such as a scene's two readiness flags.
    slot.readySignal = { ...slot.readySignal, ...signal }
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
   * The person asked for the stalled candidate as it is. Nothing else calls
   * this: a candidate that never reports ready is never swapped in by itself.
   */
  openAnyway(generation: number): void {
    const slot = this.standbySlot
    if (this.disposed || this.cancelled || !slot) return
    if (slot.generation !== generation || slot.forced) return
    if (slot.reopen) {
      this.dropStandby()
      slot.reopen()
      return
    }
    // A running adopter cannot be revoked in its own document.
    if (slot.verifying) return
    slot.stalled = true
    slot.forced = true
    clearTimeout(slot.stallTimer)
    slot.stallTimer = undefined
    slot.stallStartedAt = undefined
    this.emitStatus()
    this.maybeAdvance(slot)
  }

  /**
   * Defer standby swap while the person is actively dragging a handle or
   * composing text (IME) on the parent document. Once interaction ends,
   * promote immediately if ready.
   */
  setUserInteracting(interacting: boolean): void {
    if (this.parentInteracting === interacting) return
    this.parentInteracting = interacting
    this.syncStallTimer()
    this.emitStatus()
    if (!this.isUserInteracting && this.standbySlot) {
      this.maybeAdvance(this.standbySlot)
    }
  }

  /**
   * Relay pointer drag, IME composition, and recent field-editing lifecycle
   * from inside the active iframe. Only the authoritative active slot can defer
   * swaps.
   */
  setIframeInteraction(slotId: number, state: FrameInteractionState): void {
    if (this.disposed || this.activeSlot?.id !== slotId) return
    if (state.kind === 'pointer') {
      if (this.iframePointerActive === state.active) return
      this.iframePointerActive = state.active
    } else if (state.kind === 'composition') {
      if (this.iframeCompositionActive === state.active) return
      this.iframeCompositionActive = state.active
    } else {
      if (this.iframeEditingActive === state.active) return
      this.iframeEditingActive = state.active
    }
    if (state.active) this.interactionEpoch++
    this.syncStallTimer()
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
    if (this.standbySlot) this.dropStandby()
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
    if (this.standbySlot) this.dropStandby()
    const active = this.activeSlot
    this.activeSlot = undefined
    active?.dispose()
  }

  /**
   * Counts only non-interacting time toward the stall notice: while the swap is
   * waiting for the person to finish dragging, composing, or editing, the stall
   * clock pauses and resumes when interaction ends.
   */
  private syncStallTimer(): void {
    const slot = this.standbySlot
    if (!slot || slot.stalled || slot.forced) return
    const now = (this.callbacks.now ?? Date.now)()
    if (this.isUserInteracting) {
      if (slot.stallTimer !== undefined) {
        clearTimeout(slot.stallTimer)
        slot.stallTimer = undefined
        if (slot.stallStartedAt !== undefined) {
          slot.stallRemainingMs = Math.max(
            0,
            slot.stallRemainingMs - (now - slot.stallStartedAt),
          )
          slot.stallStartedAt = undefined
        }
      }
      return
    }
    if (slot.stallTimer !== undefined) return
    slot.stallStartedAt = now
    slot.stallTimer = setTimeout(() => {
      if (this.standbySlot !== slot) return
      slot.stallTimer = undefined
      slot.stallStartedAt = undefined
      slot.stallRemainingMs = 0
      slot.stalled = true
      this.emitStatus()
    }, slot.stallRemainingMs)
  }

  /** The standby slot is empty afterwards and its stall timer is gone. */
  private takeStandby(): SlotRecord<THandle> | undefined {
    const slot = this.standbySlot
    if (!slot) return undefined
    clearTimeout(slot.stallTimer)
    this.standbySlot = undefined
    return slot
  }

  private dropStandby(): void {
    this.takeStandby()?.dispose()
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
      this.dropStandby()
      this.emitStatus()
      return
    }
    if (!slot.forced && !this.isSlotReadyToVerify(slot)) return

    // Defer BEFORE running live state handoff (`verifyReady`) when the user is
    // actively dragging, composing, or editing inside the active frame, unless
    // the person explicitly asked to open this revision anyway.
    if (!slot.forced && this.isUserInteracting) {
      this.emitStatus()
      return
    }

    if (!slot.verified) {
      if (slot.verifying) return
      if (!slot.verifyReady) {
        slot.verified = true
      } else {
        slot.verifying = true
        const epoch = this.interactionEpoch
        const currentActive = this.activeSlot
          ? {
              id: this.activeSlot.id,
              src: this.activeSlot.src,
              revision: this.activeSlot.revision,
              handle: this.activeSlot.handle,
            }
          : undefined
        const forced = slot.forced
        const verification = slot.verifyReady(slot.readySignal, currentActive, {
          forced,
        })
        void (
          forced
            ? // The person chose it: what the handoff says stops nothing.
              verification.then(passed, passed)
            : verification
        ).then(
          (outcome) => {
            // Superseded by the person asking for it as it is.
            if (slot.forced !== forced) return
            slot.verifying = false
            if (
              this.disposed ||
              this.cancelled ||
              this.standbySlot?.id !== slot.id ||
              slot.generation !== this.latestGeneration
            ) {
              if (this.standbySlot?.id === slot.id) {
                this.dropStandby()
                this.emitStatus()
              }
              return
            }
            if (slot.errors.length > 0) return
            // The person kept editing the active frame while its state was
            // handed over: take the state again once they stop.
            if (!outcome.ok && outcome.concurrent) {
              if (this.isUserInteracting) {
                this.emitStatus()
                return
              }
              // A tap can start and end within each attempt. Only a new
              // gesture in the active frame earns another verification.
              if (epoch !== this.interactionEpoch) {
                queueMicrotask(() => this.maybeAdvance(slot))
                return
              }
            }
            if (!outcome.ok) {
              this.abortStandby(outcome.reason)
              return
            }
            // If the user began interacting while async verification ran,
            // defer and re-run handoff once the interaction ends so no edit is lost.
            if (!slot.forced && this.isUserInteracting) {
              slot.verified = false
              this.emitStatus()
              return
            }
            slot.verified = true
            this.maybeAdvance(slot)
          },
          (err: unknown) => {
            if (slot.forced !== forced) return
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

    // Atomic ownership transfer:
    // Flip activeSlot FIRST so old owner's AuthorityGate immediately returns
    // false and new owner's AuthorityGate returns true in one synchronous turn.
    const previous = this.activeSlot
    this.takeStandby()
    this.activeSlot = slot
    this.iframePointerActive = false
    this.iframeCompositionActive = false
    this.iframeEditingActive = false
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
    const failed = this.takeStandby()
    if (!failed) return
    this.failedReason = reason
    failed.dispose()
    const failure: StandbyFailure = {
      src: failed.src,
      generation: failed.generation,
      revision: failed.revision,
      reason,
      error,
    }
    this.callbacks.onStandbyFailed?.(failure)
    this.callbacks.onSwapAborted?.(failure)
    this.emitStatus()
  }

  private buildReceipt(
    slot: SlotRecord<THandle>,
    ownerEpoch: number,
  ): VisibleActivationReceipt {
    const hidden = this.callbacks.isHidden()
    const visible = !hidden && this.callbacks.isVisible()
    const collapsedOrHidden = !visible
    // Opened on the person's word: claim nothing the candidate did not show.
    const unproven = slot.forced && !this.isSlotReadyToVerify(slot)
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
      hydrated: slot.readySignal?.hydrated ?? !unproven,
      stateRestored:
        slot.readySignal?.stateRestored ??
        (!unproven && Boolean(slot.readySignal)),
      subjectRendered: slot.readySignal?.subjectRendered ?? slot.layoutReady,
      ...(slot.readySignal?.firstSubjectRendered !== undefined && {
        firstSubjectRendered: slot.readySignal.firstSubjectRendered,
      }),
      interactionReady:
        !unproven && (slot.readySignal?.interactionReady ?? true),
      readinessSource,
      visibleActive: visible,
      collapsedOrHidden,
      activatedAtMs: (this.callbacks.now ?? Date.now)(),
    }
  }

  private stalledStandby(): StalledStandby | undefined {
    const slot = this.standbySlot
    if (!slot?.stalled) return undefined
    // Ready and waiting only for the person to finish dragging or composing.
    if (this.isUserInteracting && this.isSlotReadyToVerify(slot))
      return undefined
    const { generation, revision, forced } = slot
    return {
      revision,
      opening: forced,
      openAnyway: () => this.openAnyway(generation),
    }
  }

  private emitStatus(): void {
    const stalled = this.stalledStandby()
    this.callbacks.onStatusChange?.({
      ...(stalled && { stalled }),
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
