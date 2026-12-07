/**
 * Durable state persistence & conflict-fencing coordinator for `<ProceduralStageView />`.
 *
 * Uses Theorem's existing `window.theorem.state('procedural-world')` owner (atomic
 * whole-JSON LoroMap entry `snapshotJson`, no new storage backend) while enforcing:
 *  - No premature durable-key advancement before `store.set(...)` actually resolves
 *  - No spurious write on initial open of an unmodified world
 *  - Monotonic write sequence & owner epoch guards preventing out-of-order delayed
 *    writes (A finishing after B) from clobbering newer state or marking stale success
 *  - Explicit concurrent revision conflict fencing against newer stored snapshots
 *  - Pending-edit flush on unmount before debounce expiry (zero silently dropped edits)
 *  - Complete round-trip persistence of world package (including camera node params),
 *    presentation mode, semantic selection identity (rebound to fresh frame token on
 *    reopen, never stale), and single-clock timeline state
 *  - Honest dirty/error tracking with clean retry preserving draft edits.
 */
import type { ProceduralPresentationMode } from './playcanvas-renderer'
import type { ProceduralWorld } from './world'

export interface ProceduralStateStore {
  get?: (key: string) => unknown
  set?: (key: string, value: unknown) => Promise<void> | void
}

export interface PersistedSelectionIdentity {
  readonly id: string
  readonly label: string
  readonly selectedHandleId?: string | null
}

export interface PersistedTimelineSnapshot {
  readonly playing: boolean
  readonly currentTime: number
  readonly duration: number
  readonly fps: number
  readonly continuous: boolean
}

export interface ProceduralPersistedSnapshotV1 {
  readonly schema: 'theorem.procedural-state/1'
  readonly snapshotSeq: number
  readonly presentationMode: ProceduralPresentationMode
  readonly timeline?: PersistedTimelineSnapshot
  readonly selection?: PersistedSelectionIdentity | null
  readonly package: Record<string, unknown>
}

export type PersistAttemptOutcome =
  | { readonly status: 'noop' }
  | { readonly status: 'committed'; readonly seq: number; readonly snapshotSeq: number; readonly key: string }
  | { readonly status: 'superseded'; readonly seq: number }
  | {
      readonly status: 'conflict'
      readonly reason: string
      readonly remoteSnapshotSeq: number
      readonly expectedSnapshotSeq: number
      readonly remoteRevision: number
      readonly expectedRevision: number
    }
  | { readonly status: 'failed'; readonly seq: number; readonly error: string }

export interface HydrateResult {
  readonly adopted: boolean
  readonly presentationMode?: ProceduralPresentationMode
  readonly timeline?: PersistedTimelineSnapshot
  readonly selection?: PersistedSelectionIdentity | null
  readonly snapshotSeq: number
}

export interface PersistenceStatusSnapshot {
  readonly dirty: boolean
  readonly inFlight: boolean
  readonly lastDurableKey: string
  readonly lastDurableSeq: number
  readonly lastError: string | null
  readonly conflict: {
    readonly reason: string
    readonly remoteSnapshotSeq: number
    readonly expectedSnapshotSeq: number
    readonly remoteRevision: number
    readonly expectedRevision: number
  } | null
}

export interface PersistedUiStateRead {
  readonly presentationMode: ProceduralPresentationMode
  readonly selection: PersistedSelectionIdentity | null
  readonly timelinePlaying: boolean
  readonly timelineTimeSec: number
}

function parseSnapshot(raw: unknown): ProceduralPersistedSnapshotV1 | null {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!obj || typeof obj !== 'object') return null
  const rec = obj as Record<string, unknown>
  if (!rec.package || typeof rec.package !== 'object') return null
  return {
    schema: 'theorem.procedural-state/1',
    snapshotSeq: typeof rec.snapshotSeq === 'number' && Number.isFinite(rec.snapshotSeq) ? rec.snapshotSeq : 0,
    presentationMode:
      rec.presentationMode === 'raster-ascii' || rec.presentationMode === 'semantic-glyphs'
        ? rec.presentationMode
        : 'shaded',
    ...(rec.timeline && typeof rec.timeline === 'object'
      ? { timeline: rec.timeline as PersistedTimelineSnapshot }
      : {}),
    ...(rec.selection !== undefined
      ? { selection: rec.selection as PersistedSelectionIdentity | null }
      : {}),
    package: rec.package as Record<string, unknown>,
  }
}

export function computeProceduralPersistKey(
  world: ProceduralWorld,
  ui: PersistedUiStateRead,
): string {
  const sel = ui.selection
    ? `${ui.selection.id}:${ui.selection.selectedHandleId ?? ''}`
    : ''
  // Intentionally excludes per-frame continuous playback ticks (`currentTime` while playing)
  // so steady animation never starves debounce; paused time seeks DO advance the key.
  const pausedTimeKey = ui.timelinePlaying ? 'playing' : `paused:${ui.timelineTimeSec.toFixed(2)}`
  return [
    world.revision,
    world.activeBindingRevision,
    ui.presentationMode,
    world.listAuthoredOperators().length,
    sel,
    pausedTimeKey,
  ].join('|')
}

export interface FreshSelectionBinding {
  readonly id: string
  readonly label: string
  readonly value?: number
  readonly unit?: string
  readonly provenance?: string
  readonly uncertainty?: string | number
  readonly sourceFrameToken: string
  readonly sceneRevision: number
  readonly metadata?: Record<string, unknown>
}

/**
 * Re-binds a semantic selection strictly against a NEWLY presented frame receipt
 * (never copying an old frame's `sourceFrameToken` or `sceneRevision` onto new
 * post-edit values).
 */
export function buildFreshSelectionBinding(
  world: ProceduralWorld,
  currentId: string,
  fallbackLabel: string,
  freshReceipt: { readonly sourceFrameToken: string; readonly sceneRevision?: number } | null,
): FreshSelectionBinding | null {
  if (!freshReceipt || !freshReceipt.sourceFrameToken) return null
  const semNode = world.getSemanticGraph()?.nodes.find((n) => n.id === currentId)
  const sceneRevision = freshReceipt.sceneRevision ?? world.revision
  if (semNode) {
    const { id, label, value, unit, provenance, uncertainty, ...rest } = semNode
    return {
      id,
      label: label ?? id,
      value,
      ...(unit !== undefined ? { unit } : {}),
      ...(provenance !== undefined ? { provenance } : {}),
      ...(uncertainty !== undefined ? { uncertainty } : {}),
      sourceFrameToken: freshReceipt.sourceFrameToken,
      sceneRevision,
      ...(Object.keys(rest).length > 0 ? { metadata: rest } : {}),
    }
  }
  return {
    id: currentId,
    label: fallbackLabel,
    sourceFrameToken: freshReceipt.sourceFrameToken,
    sceneRevision,
  }
}

export class ProceduralStatePersistenceCoordinator {
  private epoch = 1
  private nextWriteSeq = 0
  private latestDispatchedSeq = 0
  private latestCompletedSeq = 0
  private lastDurableKey = ''
  private lastDurableSnapshotSeq = 0
  private lastDurableWorldRevision = 0
  private lastError: string | null = null
  private conflict: PersistenceStatusSnapshot['conflict'] = null
  private inFlightCount = 0
  private pendingTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    private readonly world: ProceduralWorld,
    private store: ProceduralStateStore | null,
    private readonly readUiState: () => PersistedUiStateRead,
    private readonly hooks: {
      readonly debounceMs?: number
      readonly onStatusChange?: (status: PersistenceStatusSnapshot) => void
      readonly onDurableCommit?: (outcome: {
        readonly seq: number
        readonly snapshotSeq: number
        readonly key: string
      }) => void
    } = {},
  ) {
    this.lastDurableWorldRevision = world.revision
  }

  get currentEpoch(): number {
    return this.epoch
  }

  setStore(store: ProceduralStateStore | null): void {
    this.store = store
  }

  /** Advance owner epoch (e.g., on world/owner switch or explicit reload), invalidating older in-flight writes. */
  supersedeEpoch(): number {
    this.clearTimer()
    this.epoch += 1
    this.conflict = null
    this.lastError = null
    this.emitStatus()
    return this.epoch
  }

  getStatus(): PersistenceStatusSnapshot {
    const currentKey = computeProceduralPersistKey(this.world, this.readUiState())
    return {
      dirty: this.lastDurableKey !== '' && currentKey !== this.lastDurableKey,
      inFlight: this.inFlightCount > 0,
      lastDurableKey: this.lastDurableKey,
      lastDurableSeq: this.lastDurableSnapshotSeq,
      lastError: this.lastError,
      conflict: this.conflict,
    }
  }

  private emitStatus(): void {
    if (this.disposed) return
    this.hooks.onStatusChange?.(this.getStatus())
  }

  private clearTimer(): void {
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer)
      this.pendingTimer = null
    }
  }

  private readRemoteSnapshot(): ProceduralPersistedSnapshotV1 | null {
    if (!this.store?.get) return null
    const rawJson = this.store.get('snapshotJson')
    return parseSnapshot(rawJson ?? this.store.get('snapshot'))
  }

  /**
   * Hydrate once from `store` and record the baseline durable key so an unmodified
   * world does NOT emit a spurious write on initial open.
   */
  hydrate(): HydrateResult {
    const remote = this.readRemoteSnapshot()
    let adopted = false
    let restoredMode: ProceduralPresentationMode | undefined
    let restoredTimeline: PersistedTimelineSnapshot | undefined
    let restoredSelection: PersistedSelectionIdentity | null | undefined

    if (remote) {
      const pkg = remote.package
      const matchesWorld = pkg.id === this.world.id || pkg.worldId === this.world.worldId
      if (matchesWorld && typeof pkg.revision === 'number' && pkg.revision >= this.world.revision) {
        const res = this.world.adoptHandoff({
          schema: 'theorem.procedural-handoff/1',
          payload: { package: pkg },
        })
        if (res.ok) {
          adopted = true
          this.lastDurableSnapshotSeq = remote.snapshotSeq
          this.lastDurableWorldRevision = this.world.revision
        }
      }
      restoredMode = remote.presentationMode
      if (remote.timeline) {
        restoredTimeline = remote.timeline
        // Preserve single clock cleanly: restore paused/playing state and seek exact time
        if (typeof remote.timeline.currentTime === 'number' && Number.isFinite(remote.timeline.currentTime)) {
          this.world.seek(remote.timeline.currentTime)
        }
        if (typeof remote.timeline.playing === 'boolean') {
          this.world.setPlaying(remote.timeline.playing)
        }
      }
      if (remote.selection !== undefined) {
        restoredSelection = remote.selection
      }
    }

    const effectiveUi: PersistedUiStateRead = {
      presentationMode: restoredMode ?? this.readUiState().presentationMode,
      selection: restoredSelection !== undefined ? restoredSelection : this.readUiState().selection,
      timelinePlaying: restoredTimeline ? restoredTimeline.playing : this.world.getTimeline().playing,
      timelineTimeSec: restoredTimeline ? restoredTimeline.currentTime : this.world.getTimeline().currentTime,
    }
    this.lastDurableKey = computeProceduralPersistKey(this.world, effectiveUi)
    this.lastDurableWorldRevision = this.world.revision
    this.conflict = null
    this.lastError = null
    this.emitStatus()

    return {
      adopted,
      presentationMode: restoredMode,
      timeline: restoredTimeline,
      selection: restoredSelection,
      snapshotSeq: this.lastDurableSnapshotSeq,
    }
  }

  /** Schedule a debounced persist if current state differs from `lastDurableKey`. */
  schedulePersist(): void {
    if (this.disposed || !this.store?.set) return
    const currentKey = computeProceduralPersistKey(this.world, this.readUiState())
    if (currentKey === this.lastDurableKey && !this.lastError) return
    this.clearTimer()
    this.emitStatus()
    const delay = this.hooks.debounceMs ?? 150
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null
      void this.flushNow()
    }, delay)
  }

  /** Retry a failed save immediately while preserving draft edits. */
  retryPersist(): Promise<PersistAttemptOutcome> {
    this.clearTimer()
    return this.flushNow({ force: true })
  }

  /**
   * Immediately attempt to persist current state to `store.set('snapshotJson', ...)`.
   * Never marks `lastDurableKey` before `store.set` resolves, fences against concurrent
   * whole-snapshot conflicts, and guards against delayed out-of-order completion.
   */
  async flushNow(options?: {
    readonly force?: boolean
    readonly allowAfterDispose?: boolean
  }): Promise<PersistAttemptOutcome> {
    this.clearTimer()
    if (!this.store?.set) return { status: 'noop' }
    if (this.disposed && !options?.allowAfterDispose) return { status: 'noop' }

    const ui = this.readUiState()
    const targetKey = computeProceduralPersistKey(this.world, ui)
    if (!options?.force && targetKey === this.lastDurableKey && !this.lastError) {
      return { status: 'noop' }
    }

    // Whole-JSON snapshot conflict fencing: inspect remote snapshot before clobbering
    const remote = this.readRemoteSnapshot()
    if (remote) {
      const pkg = remote.package
      const sameWorld = pkg.id === this.world.id || pkg.worldId === this.world.worldId
      const remoteRev = typeof pkg.revision === 'number' ? pkg.revision : 0
      if (
        sameWorld &&
        (remote.snapshotSeq > this.lastDurableSnapshotSeq ||
          remoteRev > Math.max(this.lastDurableWorldRevision, this.world.revision))
      ) {
        const reason = `Concurrent external snapshot conflict (remote snapshotSeq=${remote.snapshotSeq}, rev=${remoteRev}; local base seq=${this.lastDurableSnapshotSeq}, rev=${this.lastDurableWorldRevision}). Reload before overwriting.`
        this.conflict = {
          reason,
          remoteSnapshotSeq: remote.snapshotSeq,
          expectedSnapshotSeq: this.lastDurableSnapshotSeq,
          remoteRevision: remoteRev,
          expectedRevision: this.lastDurableWorldRevision,
        }
        this.lastError = reason
        this.emitStatus()
        return {
          status: 'conflict',
          reason,
          remoteSnapshotSeq: remote.snapshotSeq,
          expectedSnapshotSeq: this.lastDurableSnapshotSeq,
          remoteRevision: remoteRev,
          expectedRevision: this.lastDurableWorldRevision,
        }
      }
    }

    const epoch = this.epoch
    const seq = ++this.nextWriteSeq
    this.latestDispatchedSeq = seq
    const nextSnapshotSeq = this.lastDurableSnapshotSeq + 1
    const pkg = this.world.exportPackage() as unknown as Record<string, unknown>
    const tl = this.world.getTimeline()
    const payload: ProceduralPersistedSnapshotV1 = {
      schema: 'theorem.procedural-state/1',
      snapshotSeq: nextSnapshotSeq,
      presentationMode: ui.presentationMode,
      timeline: {
        playing: tl.playing,
        currentTime: Number(tl.currentTime.toFixed(3)),
        duration: tl.duration,
        fps: tl.fps,
        continuous: Boolean(tl.continuous),
      },
      selection: ui.selection,
      package: pkg,
    }
    const encoded = JSON.stringify(payload)

    this.inFlightCount += 1
    this.emitStatus()
    try {
      await Promise.resolve(this.store.set('snapshotJson', encoded))
      // Reject stale/out-of-order completion if owner epoch changed OR a newer write
      // was dispatched/completed while this write was delayed in flight.
      if (
        epoch !== this.epoch ||
        seq < this.latestCompletedSeq ||
        seq !== this.latestDispatchedSeq
      ) {
        return { status: 'superseded', seq }
      }
      this.latestCompletedSeq = seq
      this.lastDurableKey = targetKey
      this.lastDurableSnapshotSeq = nextSnapshotSeq
      this.lastDurableWorldRevision = this.world.revision
      this.lastError = null
      this.conflict = null
      this.emitStatus()
      if (!this.disposed) {
        this.hooks.onDurableCommit?.({ seq, snapshotSeq: nextSnapshotSeq, key: targetKey })
      }
      return { status: 'committed', seq, snapshotSeq: nextSnapshotSeq, key: targetKey }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // Only surface error if this attempt has not been superseded by a newer epoch/write
      if (epoch === this.epoch && seq >= this.latestCompletedSeq) {
        this.lastError = msg
        // CRITICAL: DO NOT advance `lastDurableKey` on failure — keep dirty for clean retry!
        this.emitStatus()
      }
      return { status: 'failed', seq, error: msg }
    } finally {
      this.inFlightCount = Math.max(0, this.inFlightCount - 1)
      this.emitStatus()
    }
  }

  /**
   * Unmount cleanup: if a debounced save is still pending (user edited and left before
   * the 150ms debounce fired), flush it best-effort without mutating unmounted UI state.
   */
  dispose(): Promise<PersistAttemptOutcome> {
    const hadPending = this.pendingTimer !== null
    this.clearTimer()
    this.disposed = true
    if (hadPending && this.store?.set) {
      return this.flushNow({ allowAfterDispose: true })
    }
    return Promise.resolve({ status: 'noop' })
  }
}
