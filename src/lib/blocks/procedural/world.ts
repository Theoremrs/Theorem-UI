/**
 * `ProceduralWorld` — Single canonical construction owner for live procedural
 * operator graphs (`@theorem/procedural`).
 *
 * Capabilities:
 *  - One canonical `worldId` / `runId` / monotonic `revision` / `bindingEpoch` / Undo stack.
 *  - Strict causal topological evaluation from explicit `(time, seed)` with
 *    incremental subgraph caching & per-node evaluation/resource tracking
 *    (unaffected branches preserve retained resource IDs without re-evaluating).
 *  - Single clock owner (`clockOwnerId`, `coordinatorTicks`) + isolated per-view
 *    camera/selection presentation state across multiple mounted views.
 *  - Revision/write-set/idempotency preconditions on `setNodeParamsFenced`,
 *    ordered delta journal (`exportDeltasSince` / `applyHandoffDeltas`) for
 *    lossless post-snapshot concurrent edit reconciliation.
 *  - Dual-fence live operator extension (`prepareExtension` / `cancelPreparedExtension` /
 *    supersession / `activateExtension` / `activateExtensionAtomic` with staged
 *    pre-publish fault barrier and zero torn publication snapshots).
 *  - Reusable component extraction & installation (`theorem.procedural-component/1`).
 *  - Durable package v2 (`theorem.procedural-package/2`) with real SHA-256 digests,
 *    legacy v1 read & migration without write-on-read or digest relabelling, and
 *    existing-owner blob materialization before package publication.
 *  - Factual `SemanticGraph` preservation independent of decorative visual topology,
 *    plus native Rust reconstruction `SceneAtom` projection.
 */
import { canonicalJson, digestBytes } from '@theorem/runtime'
import { PreparedActivationCoordinator, refuse } from '@theorem/sdk'
import { summarizeGeometry } from './geometry-ops'
import {
  CablesNodePool,
  compileAuthoredOperator,
  createBuiltinOperators,
  createOperatorContext,
} from './operators'
import { resolveContributionPlacement } from './interaction-profile'
import type {
  ArtifactCompatiblePresenter,
  ArtifactContributionDescriptor,
  ArtifactDispatchContext,
  ArtifactDispatchOutcome,
  ContributionPlacementReport,
} from './interaction-profile'
import type {
  AnyProceduralPackage,
  AuthoredOperatorSpec,
  CameraPose,
  CompositeOutput,
  GraphEvaluationResult,
  MaterializedAssetRef,
  NodeEvaluationTrace,
  NodeMutationReceipt,
  OperatorDefinition,
  ProceduralAssetEntry,
  ProceduralEdgeSpec,
  ProceduralMutationDelta,
  ProceduralNodeSpec,
  ProceduralPackage,
  ProceduralPackageV2,
  ProceduralProvenanceRecord,
  ProceduralShotMarker,
  ProceduralTimelineConfig,
  PublicationSnapshot,
  ReconstructionProjectionRecord,
  RenderScenePayload,
  ReusableComponentPackage,
  SceneGeometryStream,
  SemanticGraphData,
  SetNodeParamsOptions,
  TimingSignal,
  Vec3,
  VisualTopologyOverlay,
} from './types'

const TIME_DEPENDENT_OPS = new Set([
  'time.clock',
  'time.envelope',
  'camera.rig',
  'camera.orbit',
  'cables.signal',
])

function fnv1aHex(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

async function sha256Hex(textOrBytes: string | Uint8Array): Promise<string> {
  const bytes =
    typeof textOrBytes === 'string'
      ? new TextEncoder().encode(textOrBytes)
      : textOrBytes
  const d = await digestBytes(bytes)
  return d.replace(/^sha256:/, '')
}

function decodeDataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return new TextEncoder().encode(dataUrl)
  const meta = dataUrl.slice(0, comma)
  const body = dataUrl.slice(comma + 1)
  if (/;base64/i.test(meta)) {
    const bin = atob(body)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  return new TextEncoder().encode(decodeURIComponent(body))
}

export interface DurableBlobOwner {
  putBlob(
    bytes: Uint8Array,
    options?: { readonly contentType?: string },
  ): Promise<{ readonly digest: string; readonly sizeBytes: number }>
}

export interface ExtensionEditPlan {
  readonly operator?: AuthoredOperatorSpec
  readonly addNodes?: ReadonlyArray<ProceduralNodeSpec>
  readonly addEdges?: ReadonlyArray<ProceduralEdgeSpec>
  readonly removeEdgeIds?: ReadonlyArray<string>
  readonly rewireTarget?: {
    readonly existingEdgeId: string
    readonly insertNodeId: string
    readonly inPort: string
    readonly outPort: string
  }
  readonly touchedNodeIds?: ReadonlyArray<string>
  readonly targetSlot?: string
  readonly operationKey?: string
}

export interface PreparedExtensionHandle {
  readonly preparedId: string
  readonly expectedConstructionRevision: number
  readonly expectedActiveBindingRevision: string
  readonly targetSlot: string
  readonly plan: ExtensionEditPlan
  readonly preparedAt: string
}

export interface ProceduralHandoffSnapshot {
  readonly schema: 'theorem.procedural-handoff/1'
  readonly package: ProceduralPackage
  readonly deltaSeqWatermark?: number
  readonly runtime?: {
    readonly selectedSubject?: boolean
    readonly activePanel?: string | null
    readonly cameraOffset?: [number, number, number]
    readonly customState?: Record<string, unknown>
  }
}

export type ProceduralHandoffAdoption =
  | {
      readonly ok: true
      readonly adoptedSchema: 'theorem.procedural-handoff/1'
      readonly revision: number
      readonly stateDigest: string
      readonly preservedNodeIds: ReadonlyArray<string>
      readonly appliedDeltaIds: ReadonlyArray<string>
      readonly summary: string
    }
  | {
      readonly ok: false
      readonly reason: string
    }

export interface ActivationOutcome {
  readonly status: 'applied' | 'activated' | 'already-applied' | 'conflict' | 'cancelled' | 'superseded' | 'failed'
  readonly reason?: string
  readonly constructionRevision: number
  readonly bindingEpoch: number
  readonly activeBindingRevision: string
  readonly preservedConcurrentEdits: ReadonlyArray<string>
}

export interface ViewPresentationState {
  readonly viewId: string
  readonly cameraOffset: Vec3
  readonly selectedId: string | null
}

interface NodeCacheEntry {
  readonly signature: string
  readonly outputs: Record<string, unknown>
  readonly trace: NodeEvaluationTrace
  readonly resourceId: string
}

interface UndoSnapshot {
  readonly nodes: Array<ProceduralNodeSpec>
  readonly edges: Array<ProceduralEdgeSpec>
  readonly authoredOperators: Array<AuthoredOperatorSpec>
  readonly outputNodeId: string
  readonly label: string
}

let nextWorldInstanceSeq = 0

export class ProceduralWorld {
  readonly id: string
  title: string
  description: string
  readonly worldId: string
  readonly runId: string
  /** Unique live instance identity for instance-scoped control/bridge isolation (`AIC-06`). */
  readonly instanceId: string
  /** Legacy FNV digest preserved without relabelling when opened from a v1 package. */
  readonly legacyDigest?: string
  /** Read-side mutation counter proving reopening never writes canonical state during read. */
  readonly canonicalWritesDuringRead: number = 0

  private _revision = 1
  private _bindingEpoch = 0
  private timeline: ProceduralTimelineConfig
  private shots: Array<ProceduralShotMarker>
  private nodes = new Map<string, ProceduralNodeSpec>()
  private edges = new Map<string, ProceduralEdgeSpec>()
  private authoredOps = new Map<string, AuthoredOperatorSpec>()
  private reusableComponents = new Map<string, ReusableComponentPackage>()
  private assets = new Map<string, ProceduralAssetEntry>()
  private publishedAssetRefs: Array<MaterializedAssetRef> = []
  private lastPublishedPackage: ProceduralPackageV2 | null = null
  private outputNodeId: string

  private semanticGraph: SemanticGraphData | null = null
  private visualTopology: VisualTopologyOverlay | null = null
  private visualEncoding = 'shaded'
  private reconstructionProjection: ReconstructionProjectionRecord | null = null

  private readonly cablesPool = new CablesNodePool()
  private readonly operators = new Map<string, OperatorDefinition>()
  private readonly activation = new PreparedActivationCoordinator()
  private readonly preparedPlans = new Map<string, PreparedExtensionHandle>()
  private readonly preparedStatus = new Map<
    string,
    'prepared' | 'cancelled' | 'superseded' | 'activated' | 'failed'
  >()
  private readonly activatedOperationKeys = new Map<
    string,
    { readonly preparedId: string; readonly outcome: ActivationOutcome }
  >()
  private readonly appliedParamOperationKeys = new Map<
    string,
    { readonly payloadDigest: string; readonly receipt: NodeMutationReceipt }
  >()
  private readonly editedNodesByRevision = new Map<number, Set<string>>()
  private readonly undoStack: Array<UndoSnapshot> = []
  private readonly listeners = new Set<() => void>()
  private readonly mountedViews = new Set<string>()
  private readonly viewStates = new Map<string, { cameraOffset: Vec3; selectedId: string | null }>()
  private clockOwnerId: string | null = null
  private coordinatorTicks = 0
  private readonly contributions = new Map<string, ArtifactContributionDescriptor>()
  private readonly presenters = new Map<string, ArtifactCompatiblePresenter>()
  private readonly pendingContributions = new Map<string, number>()

  private readonly nodeCache = new Map<string, NodeCacheEntry>()
  private readonly nodeEvalCounts = new Map<string, number>()
  private readonly nodeResourceIds = new Map<string, string>()

  private readonly deltaJournal: Array<ProceduralMutationDelta> = []
  private deltaSeq = 0
  private readonly appliedDeltaIds = new Set<string>()

  private dispatchSeq = 0
  private lastEvaluation: GraphEvaluationResult | null = null
  private disposed = false

  constructor(init: {
    id: string
    title: string
    description?: string
    worldId?: string
    runId?: string
    timeline?: Partial<ProceduralTimelineConfig>
    shots?: ReadonlyArray<ProceduralShotMarker>
    nodes?: ReadonlyArray<ProceduralNodeSpec>
    edges?: ReadonlyArray<ProceduralEdgeSpec>
    authoredOperators?: ReadonlyArray<AuthoredOperatorSpec>
    reusableComponents?: ReadonlyArray<ReusableComponentPackage>
    assets?: ReadonlyArray<ProceduralAssetEntry>
    semanticGraph?: SemanticGraphData
    reconstructionProjection?: ReconstructionProjectionRecord
    legacyDigest?: string
    outputNodeId: string
  }) {
    this.id = init.id
    this.title = init.title
    this.description = init.description ?? ''
    this.worldId = init.worldId ?? `world:${init.id}`
    this.runId = init.runId ?? `run:${init.id}:1`
    this.instanceId = `${this.worldId}#inst-${++nextWorldInstanceSeq}`
    this.legacyDigest = init.legacyDigest
    this.timeline = {
      duration: init.timeline?.duration ?? 16,
      fps: init.timeline?.fps ?? 30,
      seed: init.timeline?.seed ?? 42,
      currentTime: init.timeline?.currentTime ?? 0,
      playing: init.timeline?.playing ?? false,
      ...(init.timeline?.continuous !== undefined ? { continuous: init.timeline.continuous } : {}),
    }
    this.shots = (init.shots ?? []).map((s) => ({ ...s }))
    this.outputNodeId = init.outputNodeId
    if (init.semanticGraph) {
      this.semanticGraph = structuredClone(init.semanticGraph)
    }
    if (init.reconstructionProjection) {
      this.reconstructionProjection = structuredClone(init.reconstructionProjection)
    }

    for (const [k, def] of createBuiltinOperators(this.cablesPool)) {
      this.operators.set(k, def)
    }

    for (const op of init.authoredOperators ?? []) {
      this.installAuthoredOperator(op, false)
    }
    for (const comp of init.reusableComponents ?? []) {
      this.reusableComponents.set(comp.id, structuredClone(comp))
      if (!this.operators.has(comp.operator.opType)) {
        this.installAuthoredOperator(comp.operator, false)
      }
    }
    for (const asset of init.assets ?? []) {
      this.assets.set(asset.id, { ...asset })
    }
    for (const node of init.nodes ?? []) {
      this.nodes.set(node.id, structuredClone(node))
    }
    for (const edge of init.edges ?? []) {
      this.edges.set(edge.id, { ...edge })
    }
  }

  get revision(): number {
    return this._revision
  }

  get bindingEpoch(): number {
    return this._bindingEpoch
  }

  get activeBindingRevision(): string {
    return this.activation.activeBindingRevision
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get undoDepth(): number {
    return this.undoStack.length
  }

  get currentDeltaSeq(): number {
    return this.deltaSeq
  }

  get currentClockOwnerId(): string | null {
    return this.clockOwnerId
  }

  get totalCoordinatorTicks(): number {
    return this.coordinatorTicks
  }

  getTimeline(): ProceduralTimelineConfig {
    return { ...this.timeline }
  }

  getShots(): Array<ProceduralShotMarker> {
    return this.shots.map((s) => ({ ...s }))
  }

  listNodes(): Array<ProceduralNodeSpec> {
    return [...this.nodes.values()].map((n) => structuredClone(n))
  }

  getNode(nodeId: string): ProceduralNodeSpec | undefined {
    const n = this.nodes.get(nodeId)
    return n ? structuredClone(n) : undefined
  }

  listEdges(): Array<ProceduralEdgeSpec> {
    return [...this.edges.values()].map((e) => ({ ...e }))
  }

  listOperatorDefinitions(): Array<OperatorDefinition> {
    return [...this.operators.values()]
  }

  listAuthoredOperators(): Array<AuthoredOperatorSpec> {
    return [...this.authoredOps.values()].map((o) => structuredClone(o))
  }

  listReusableComponents(): Array<ReusableComponentPackage> {
    return [...this.reusableComponents.values()].map((c) => structuredClone(c))
  }

  listAssets(): Array<ProceduralAssetEntry> {
    return [...this.assets.values()].map((a) => ({ ...a }))
  }

  getAsset(assetId: string): ProceduralAssetEntry | undefined {
    return this.assets.get(assetId)
  }

  setAsset(asset: ProceduralAssetEntry): void {
    this.assets.set(asset.id, { ...asset })
    this.notify()
  }

  getPublishedAssetRefs(): Array<MaterializedAssetRef> {
    return this.publishedAssetRefs.map((r) => ({ ...r }))
  }

  getLastPublishedPackage(): ProceduralPackageV2 | null {
    return this.lastPublishedPackage ? structuredClone(this.lastPublishedPackage) : null
  }

  // ── Semantic Graph & Reconstruction Projection (PAP-T12) ─────────────────

  private updateCloned<T>(value: T, assign: (cloned: T) => void): void {
    assign(structuredClone(value))
    this.notify()
  }

  setSemanticGraph(graph: SemanticGraphData): void {
    this.updateCloned(graph, (cloned) => {
      this.semanticGraph = cloned
    })
  }

  getSemanticGraph(): SemanticGraphData | null {
    return this.semanticGraph ? structuredClone(this.semanticGraph) : null
  }

  getVisualEncoding(): string {
    return this.visualEncoding
  }

  getVisualTopology(): VisualTopologyOverlay | null {
    return this.visualTopology ? structuredClone(this.visualTopology) : null
  }

  /**
   * Updates decorative visual encoding / topology overlay WITHOUT mutating
   * canonical factual `semanticGraph` nodes, edges, weights, or units.
   */
  setVisualEncoding(encoding: string, decorativeOverlay?: VisualTopologyOverlay): void {
    this.visualEncoding = encoding
    if (decorativeOverlay !== undefined) {
      this.visualTopology = structuredClone(decorativeOverlay)
    }
    this.notify()
  }

  setReconstructionProjection(projection: ReconstructionProjectionRecord): void {
    this.updateCloned(projection, (cloned) => {
      this.reconstructionProjection = cloned
    })
  }

  getReconstructionProjection(): ReconstructionProjectionRecord | null {
    return this.reconstructionProjection
      ? structuredClone(this.reconstructionProjection)
      : null
  }

  // ── Multi-View Mounting & Single Clock Owner (PAP-T10) ───────────────────

  /** Register a mounted view; multiple views share one clock & never multiply ticks (LCR-05 / PAP-T10). */
  mountView(viewId: string): () => void {
    this.mountedViews.add(viewId)
    if (!this.viewStates.has(viewId)) {
      this.viewStates.set(viewId, { cameraOffset: [0, 0, 0], selectedId: null })
    }
    if (this.clockOwnerId === null) {
      this.clockOwnerId = viewId
    }
    return () => {
      this.mountedViews.delete(viewId)
      if (this.clockOwnerId === viewId) {
        const nextOwner = this.mountedViews.values().next().value
        this.clockOwnerId = nextOwner ?? null
      }
    }
  }

  mountedViewCount(): number {
    return this.mountedViews.size
  }

  /**
   * Coordinator-owned clock advance for multi-view setups: ONLY the single
   * `clockOwnerId` advances simulation time and `coordinatorTicks`. Calls from
   * secondary views are no-ops returning the current evaluation.
   */
  tickCoordinator(dtSeconds: number, callerViewId: string, loop = true): GraphEvaluationResult {
    if (this.clockOwnerId !== null && callerViewId !== this.clockOwnerId) {
      return this.getLatestEvaluation()
    }
    this.coordinatorTicks += 1
    return this.advanceClock(dtSeconds, loop)
  }

  getViewState(viewId: string): ViewPresentationState {
    const entry = this.viewStates.get(viewId)
    return {
      viewId,
      cameraOffset: entry ? [...entry.cameraOffset] as Vec3 : [0, 0, 0],
      selectedId: entry ? entry.selectedId : null,
    }
  }

  setViewCameraOffset(viewId: string, offset: Vec3): void {
    const entry = this.viewStates.get(viewId) ?? { cameraOffset: [0, 0, 0] as Vec3, selectedId: null }
    this.viewStates.set(viewId, {
      ...entry,
      cameraOffset: [offset[0], offset[1], offset[2]],
    })
    this.notify()
  }

  setViewSelection(viewId: string, selectedId: string | null): void {
    const entry = this.viewStates.get(viewId) ?? { cameraOffset: [0, 0, 0] as Vec3, selectedId: null }
    this.viewStates.set(viewId, {
      ...entry,
      selectedId,
    })
    this.notify()
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  // ── Node Evaluation & Resource Accounting (PAP-T03, PAP-T07) ─────────────

  getNodeEvaluationCount(nodeId: string): number {
    return this.nodeEvalCounts.get(nodeId) ?? 0
  }

  getNodeResourceId(nodeId: string): string | undefined {
    return this.nodeResourceIds.get(nodeId)
  }

  getResourceMap(): Record<string, string> {
    const map: Record<string, string> = {}
    for (const id of [...this.nodes.keys()].sort()) {
      map[id] = this.nodeResourceIds.get(id) ?? `res:${id}:v0`
    }
    return map
  }

  /** Atomic snapshot of `(constructionRevision, bindingEpoch, resourceMap, resourceMapSha256, receiptRevision)`. */
  async getPublicationSnapshot(): Promise<PublicationSnapshot> {
    const constructionRevision = this._revision
    const bindingEpoch = this._bindingEpoch
    const resourceMap = this.getResourceMap()
    const resourceMapSha256 = await sha256Hex(canonicalJson(resourceMap))
    return {
      constructionRevision,
      bindingEpoch,
      resourceMap,
      resourceMapSha256,
      receiptRevision: constructionRevision,
    }
  }

  // ── Open Contribution & Presenter Registry ───────────────────────────────

  registerContribution(descriptor: ArtifactContributionDescriptor): () => void {
    if (!descriptor.id || !descriptor.label) {
      throw refuse('invalid-contribution', 'Contribution requires non-empty id and label.')
    }
    this.contributions.set(descriptor.id, descriptor)
    this.notify()
    return () => {
      if (this.contributions.get(descriptor.id) === descriptor) {
        this.contributions.delete(descriptor.id)
        this.notify()
      }
    }
  }

  unregisterContribution(id: string): boolean {
    const removed = this.contributions.delete(id)
    if (removed) this.notify()
    return removed
  }

  registerPresenter(contributionId: string, presenter: ArtifactCompatiblePresenter): () => void {
    this.presenters.set(contributionId, presenter)
    this.notify()
    return () => {
      if (this.presenters.get(contributionId) === presenter) {
        this.presenters.delete(contributionId)
        this.notify()
      }
    }
  }

  listContributions(): Array<ArtifactContributionDescriptor> {
    return [...this.contributions.values()].map((c) => {
      const override = this.presenters.get(c.id)
      return override ? { ...c, presenter: override } : c
    })
  }

  getContribution(id: string): ArtifactContributionDescriptor | undefined {
    const c = this.contributions.get(id)
    if (!c) return undefined
    const override = this.presenters.get(id)
    return override ? { ...c, presenter: override } : c
  }

  getPlacementReport(options?: {
    readonly compact?: boolean
    readonly maxCustomDockItems?: number
  }): ContributionPlacementReport {
    return resolveContributionPlacement(this.listContributions(), options)
  }

  isContributionBusy(id: string): boolean {
    const desc = this.contributions.get(id)
    return (this.pendingContributions.get(id) ?? 0) > 0 || Boolean(desc?.busy?.())
  }

  async dispatchContribution(
    id: string,
    payload?: unknown,
    options?: {
      readonly expectedInstanceId?: string
      readonly expectedRevision?: number
      readonly source?: ArtifactDispatchContext['source']
      readonly notify?: (message: string) => void
    },
  ): Promise<ArtifactDispatchOutcome> {
    const seq = ++this.dispatchSeq
    if (this.disposed) {
      return {
        status: 'stale-instance',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: `Artifact instance "${this.instanceId}" has been disposed.`,
      }
    }
    if (options?.expectedInstanceId && options.expectedInstanceId !== this.instanceId) {
      return {
        status: 'stale-instance',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: `Instance mismatch: expected "${options.expectedInstanceId}", received "${this.instanceId}".`,
      }
    }
    if (options?.expectedRevision !== undefined && options.expectedRevision !== this._revision) {
      return {
        status: 'refused',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: `Revision mismatch: expected ${options.expectedRevision}, current is ${this._revision}.`,
      }
    }
    const desc = this.getContribution(id)
    if (!desc) {
      return {
        status: 'refused',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: `No contribution registered with id "${id}".`,
      }
    }
    if (desc.available && !desc.available()) {
      return {
        status: 'refused',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: desc.unavailableReason?.() ?? `Contribution "${desc.label}" is currently unavailable.`,
      }
    }

    const ctx: ArtifactDispatchContext = {
      instanceId: this.instanceId,
      worldId: this.worldId,
      runId: this.runId,
      expectedRevision: options?.expectedRevision,
      source: options?.source ?? 'menu',
      dispatchSeq: seq,
      notify: options?.notify ?? (() => {}),
    }

    this.pendingContributions.set(id, (this.pendingContributions.get(id) ?? 0) + 1)
    this.notify()
    try {
      const value = await desc.run(payload, ctx)
      if (this.disposed) {
        return {
          status: 'stale-instance',
          contributionId: id,
          instanceId: this.instanceId,
          dispatchSeq: seq,
          reason: `Artifact instance "${this.instanceId}" was disposed while "${id}" was pending.`,
        }
      }
      return {
        status: 'applied',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        value: value !== undefined ? value : desc.read?.(),
      }
    } catch (err) {
      return {
        status: 'error',
        contributionId: id,
        instanceId: this.instanceId,
        dispatchSeq: seq,
        reason: err instanceof Error ? err.message : String(err),
      }
    } finally {
      const cur = (this.pendingContributions.get(id) ?? 1) - 1
      if (cur <= 0) this.pendingContributions.delete(id)
      else this.pendingContributions.set(id, cur)
      if (!this.disposed) this.notify()
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    for (const fn of this.listeners) fn()
  }

  private pushUndo(label: string): void {
    this.undoStack.push({
      nodes: this.listNodes(),
      edges: this.listEdges(),
      authoredOperators: this.listAuthoredOperators(),
      outputNodeId: this.outputNodeId,
      label,
    })
    if (this.undoStack.length > 64) this.undoStack.shift()
  }

  private bumpRevision(touchedNodes: ReadonlyArray<string>): void {
    this._revision += 1
    this.editedNodesByRevision.set(this._revision, new Set(touchedNodes))
    this.lastEvaluation = null
    this.notify()
  }

  /** Explicitly seek the shared timeline to deterministic time `t` (never wall-clock). */
  seek(time: number): GraphEvaluationResult {
    const clamped = this.timeline.continuous
      ? Math.max(0, Number(time) || 0)
      : Math.max(0, Math.min(this.timeline.duration, Number(time) || 0))
    this.timeline = { ...this.timeline, currentTime: clamped }
    const res = this.evaluateAt(clamped, this.timeline.seed)
    this.notify()
    return res
  }

  setPlaying(playing: boolean): void {
    this.timeline = { ...this.timeline, playing }
    this.notify()
  }

  /** Advance the single shared timeline clock by `dtSeconds` (owned by one coordinator, never per view). */
  advanceClock(dtSeconds: number, loop = true): GraphEvaluationResult {
    const raw = this.timeline.currentTime + Math.max(0, dtSeconds)
    const next =
      this.timeline.continuous
        ? raw
        : loop && this.timeline.duration > 0
          ? raw % this.timeline.duration
          : Math.min(this.timeline.duration, raw)
    return this.seek(next)
  }

  /** Commit a canonical parameter edit to a node (records undo unit + delta + increments revision). */
  setNodeParams(nodeId: string, patch: Record<string, unknown>, label = `Edit ${nodeId}`): void {
    const node = this.nodes.get(nodeId)
    if (!node) throw refuse('unknown-node', `Node "${nodeId}" does not exist.`)
    this.pushUndo(label)
    const clonedPatch = structuredClone(patch)
    this.nodes.set(nodeId, {
      ...node,
      params: { ...node.params, ...clonedPatch },
    })
    this.recordDelta(nodeId, clonedPatch, label)
    this.bumpRevision([nodeId])
  }

  private checkParamPreconditions(
    nodeId: string,
    options: SetNodeParamsOptions,
  ): NodeMutationReceipt | null {
    if (options.legacyMode) return null
    if (
      options.expectedBindingRevision !== undefined &&
      options.expectedBindingRevision !== this.activeBindingRevision
    ) {
      return {
        status: 'conflict',
        reason: `Binding revision mismatch: expected ${options.expectedBindingRevision}, current is ${this.activeBindingRevision}.`,
        revision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
      }
    }
    if (options.expectedRevision === undefined || options.expectedRevision === this._revision) {
      return null
    }
    if (options.expectedRevision > this._revision) {
      return {
        status: 'conflict',
        reason: `Future revision precondition: expected ${options.expectedRevision}, current is ${this._revision}.`,
        revision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
      }
    }
    const writeSet = new Set(options.writeSet && options.writeSet.length > 0 ? options.writeSet : [nodeId])
    const overlapping = this.collectTouchedSince(options.expectedRevision).filter((id) => writeSet.has(id))
    if (overlapping.length > 0 || !options.writeSet) {
      return {
        status: 'conflict',
        reason:
          overlapping.length > 0
            ? `Write-set conflict on node(s): ${overlapping.join(', ')}.`
            : `Revision mismatch: expected ${options.expectedRevision}, current is ${this._revision}.`,
        revision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
      }
    }
    return null
  }

  private collectTouchedSince(sinceRevision: number): Array<string> {
    const touched = new Set<string>()
    for (let r = sinceRevision + 1; r <= this._revision; r++) {
      const set = this.editedNodesByRevision.get(r)
      if (set) for (const id of set) touched.add(id)
    }
    return [...touched]
  }

  /**
   * Fenced parameter mutation supporting revision/binding preconditions, write-set
   * conflict checks, payload-checked idempotent `operationKey` replay, and explicit legacy opt-in.
   */
  setNodeParamsFenced(
    nodeId: string,
    patch: Record<string, unknown>,
    options: SetNodeParamsOptions = {},
  ): NodeMutationReceipt {
    const payloadDigest = fnv1aHex(canonicalJson({ nodeId, patch }))
    if (options.operationKey && this.appliedParamOperationKeys.has(options.operationKey)) {
      const prior = this.appliedParamOperationKeys.get(options.operationKey)!
      if (prior.payloadDigest !== payloadDigest) {
        return {
          status: 'conflict',
          reason: `Operation key "${options.operationKey}" was previously used for a different parameter mutation.`,
          revision: this._revision,
          activeBindingRevision: this.activeBindingRevision,
        }
      }
      return { ...prior.receipt, status: 'already-applied' }
    }
    const node = this.nodes.get(nodeId)
    if (!node) {
      return {
        status: 'failed',
        reason: `Node "${nodeId}" does not exist.`,
        revision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
      }
    }
    const preconditionFailure = this.checkParamPreconditions(nodeId, options)
    if (preconditionFailure) return preconditionFailure

    const label = options.label ?? `Edit ${nodeId}`
    this.pushUndo(label)
    const clonedPatch = structuredClone(patch)
    this.nodes.set(nodeId, { ...node, params: { ...node.params, ...clonedPatch } })
    const delta = this.recordDelta(nodeId, clonedPatch, label, options.operationKey)
    this.bumpRevision([nodeId])

    const receipt: NodeMutationReceipt = {
      status: 'applied',
      revision: this._revision,
      activeBindingRevision: this.activeBindingRevision,
      deltaId: delta.deltaId,
      deltaSeq: delta.seq,
      ...(options.operationKey !== undefined ? { operationKey: options.operationKey } : {}),
    }
    if (options.operationKey) {
      this.appliedParamOperationKeys.set(options.operationKey, { payloadDigest, receipt })
    }
    return receipt
  }

  private recordDelta(
    nodeId: string,
    params: Record<string, unknown>,
    label: string,
    operationKey?: string,
  ): ProceduralMutationDelta {
    const seq = ++this.deltaSeq
    const delta: ProceduralMutationDelta = {
      deltaId: `delta:${this.worldId}:${seq}`,
      seq,
      timestamp: Date.now(),
      nodeId,
      params: structuredClone(params),
      label,
      ...(operationKey !== undefined ? { operationKey } : {}),
    }
    this.deltaJournal.push(delta)
    if (this.deltaJournal.length > 256) this.deltaJournal.shift()
    return delta
  }

  /** Returns accepted mutation deltas after `sinceSeq` for lossless post-snapshot handoff (`PAP-T08`). */
  exportDeltasSince(sinceSeq: number): Array<ProceduralMutationDelta> {
    return this.deltaJournal
      .filter((d) => d.seq > sinceSeq)
      .map((d) => structuredClone(d))
  }

  /** Applies exported mutation deltas exactly once (idempotent by `deltaId`). */
  applyHandoffDeltas(
    deltas: ReadonlyArray<ProceduralMutationDelta>,
  ): { readonly appliedDeltaIds: Array<string> } {
    const applied: Array<string> = []
    for (const delta of deltas) {
      if (this.appliedDeltaIds.has(delta.deltaId)) continue
      const node = this.nodes.get(delta.nodeId)
      if (!node) continue
      this.appliedDeltaIds.add(delta.deltaId)
      this.nodes.set(delta.nodeId, {
        ...node,
        params: { ...node.params, ...structuredClone(delta.params) },
      })
      this.deltaSeq = Math.max(this.deltaSeq, delta.seq)
      this.bumpRevision([delta.nodeId])
      applied.push(delta.deltaId)
    }
    return { appliedDeltaIds: applied }
  }

  setNodeBypass(nodeId: string, bypass: boolean): void {
    const node = this.nodes.get(nodeId)
    if (!node) throw refuse('unknown-node', `Node "${nodeId}" does not exist.`)
    this.pushUndo(`${bypass ? 'Bypass' : 'Enable'} ${nodeId}`)
    this.nodes.set(nodeId, { ...node, bypass })
    this.bumpRevision([nodeId])
  }

  addNode(node: ProceduralNodeSpec): void {
    if (!this.operators.has(node.opType)) {
      throw refuse('unknown-operator', `Operator "${node.opType}" is not registered.`)
    }
    this.pushUndo(`Add node ${node.id}`)
    this.nodes.set(node.id, structuredClone(node))
    this.bumpRevision([node.id])
  }

  connect(edge: ProceduralEdgeSpec): void {
    if (!this.nodes.has(edge.fromNode) || !this.nodes.has(edge.toNode)) {
      throw refuse('unknown-node', `Cannot connect missing node(s): ${edge.fromNode} -> ${edge.toNode}.`)
    }
    const candidateEdges = new Map<string, ProceduralEdgeSpec>()
    for (const [id, existing] of this.edges) {
      if (existing.toNode === edge.toNode && existing.toPort === edge.toPort) continue
      candidateEdges.set(id, { ...existing })
    }
    candidateEdges.set(edge.id, { ...edge })
    validateCandidateGraph(this.nodes, candidateEdges, this.operators)

    this.pushUndo(`Connect ${edge.fromNode}.${edge.fromPort} -> ${edge.toNode}.${edge.toPort}`)
    this.edges = candidateEdges
    this.bumpRevision([edge.fromNode, edge.toNode])
  }

  disconnect(edgeId: string): boolean {
    const existing = this.edges.get(edgeId)
    if (!existing) return false
    this.pushUndo(`Disconnect ${edgeId}`)
    this.edges.delete(edgeId)
    this.bumpRevision([existing.fromNode, existing.toNode])
    return true
  }

  undo(): boolean {
    const snap = this.undoStack.pop()
    if (!snap) return false
    const touched = new Set<string>()
    for (const id of this.nodes.keys()) touched.add(id)
    for (const n of snap.nodes) touched.add(n.id)

    this.nodes.clear()
    for (const n of snap.nodes) this.nodes.set(n.id, n)
    this.edges.clear()
    for (const e of snap.edges) this.edges.set(e.id, e)
    this.authoredOps.clear()
    for (const o of snap.authoredOperators) this.installAuthoredOperator(o, false)
    this.outputNodeId = snap.outputNodeId
    this.nodeCache.clear()
    this.bumpRevision([...touched])
    return true
  }

  /** Public extension contract: compile and register a user/agent-authored operator. */
  installAuthoredOperator(spec: AuthoredOperatorSpec, notify = true): OperatorDefinition {
    const isRealSha = typeof spec.sourceSha256 === 'string' && /^[a-f0-9]{64}$/.test(spec.sourceSha256)
    const cloned = structuredClone(spec)
    if (!isRealSha) {
      delete (cloned as { sourceSha256?: string }).sourceSha256
    }
    const normalized: AuthoredOperatorSpec = {
      ...cloned,
      ...(isRealSha
        ? { sourceSha256: spec.sourceSha256 }
        : { legacyDigest: spec.legacyDigest ?? `fnv1a32:${fnv1aHex(spec.source)}` }),
      createdAt: spec.createdAt ?? new Date().toISOString(),
    }
    const def = compileAuthoredOperator(normalized)
    this.authoredOps.set(normalized.opType, normalized)
    this.operators.set(normalized.opType, def)
    if (notify) this.notify()
    return def
  }

  private trimSettledPreparedPlans(): void {
    const MAX_STATUS_ENTRIES = 128
    for (const [id, status] of this.preparedStatus) {
      if (status !== 'prepared') {
        this.preparedPlans.delete(id)
      }
    }
    while (this.preparedStatus.size > MAX_STATUS_ENTRIES) {
      const oldest = this.preparedStatus.keys().next().value
      if (!oldest) break
      if (this.preparedStatus.get(oldest) === 'prepared') break
      this.preparedStatus.delete(oldest)
      this.preparedPlans.delete(oldest)
    }
  }

  /**
   * Prepare a live operator/graph extension against the current revision &
   * active-binding revision (LCR-06 / PAP-T06 / PAP-T07).
   * Compiles and validates eagerly (including operator registration, port
   * compatibility, and graph acyclicity) WITHOUT mutating the live running graph.
   * Supersedes any earlier unactivated prepared plan on the same target slot.
   */
  prepareExtension(plan: ExtensionEditPlan): PreparedExtensionHandle {
    if (plan.operator) {
      compileAuthoredOperator(plan.operator)
    }
    // Validate staged graph eagerly before admitting the preparation
    const previewHandle: PreparedExtensionHandle = {
      preparedId: '__preview__',
      expectedConstructionRevision: this._revision,
      expectedActiveBindingRevision: this.activeBindingRevision,
      targetSlot: plan.targetSlot ?? 'preview',
      plan: structuredClone(plan),
      preparedAt: '',
    }
    const previewStaged = this.stageExtensionPlan(previewHandle)
    validateCandidateGraph(previewStaged.nextNodes, previewStaged.nextEdges, previewStaged.nextOperators)

    const targetSlot =
      plan.targetSlot ??
      plan.operator?.opType ??
      (plan.touchedNodeIds && plan.touchedNodeIds.length > 0
        ? `nodes:${[...plan.touchedNodeIds].sort().join(',')}`
        : 'graph-extension')

    // Supersede earlier unactivated plans targeting the same slot (`PAP-T07`)
    for (const [existingId, existingHandle] of this.preparedPlans) {
      if (
        existingHandle.targetSlot === targetSlot &&
        this.preparedStatus.get(existingId) === 'prepared'
      ) {
        this.preparedStatus.set(existingId, 'superseded')
      }
    }
    this.trimSettledPreparedPlans()

    const prep = this.activation.prepare(
      {
        kind: 'observer-build',
        slot: targetSlot,
        variant: plan.operator?.id ?? 'extension',
        expectedConstructionRevision: String(this._revision),
        expectedActiveBindingRevision: this.activeBindingRevision,
      },
      { constructionRevision: String(this._revision) },
    )
    if (prep.status !== 'prepared' || !prep.preparedId) {
      throw refuse('prepare-failed', prep.reason ?? 'Failed to prepare extension.')
    }
    const handle: PreparedExtensionHandle = {
      preparedId: prep.preparedId,
      expectedConstructionRevision: this._revision,
      expectedActiveBindingRevision: this.activeBindingRevision,
      targetSlot,
      plan: structuredClone(plan),
      preparedAt: new Date().toISOString(),
    }
    this.preparedPlans.set(handle.preparedId, handle)
    this.preparedStatus.set(handle.preparedId, 'prepared')
    return handle
  }

  /** Explicitly cancel a prepared extension so later activation attempts return `cancelled` (`PAP-T07`). */
  cancelPreparedExtension(preparedId: string): { readonly status: 'cancelled' | 'not-found' } {
    if (!this.preparedPlans.has(preparedId) && this.preparedStatus.get(preparedId) !== 'prepared') {
      return { status: 'not-found' }
    }
    this.preparedStatus.set(preparedId, 'cancelled')
    this.trimSettledPreparedPlans()
    return { status: 'cancelled' }
  }

  private lookupActivatedOperationKey(key: string, preparedId: string): ActivationOutcome | null {
    const prior = this.activatedOperationKeys.get(key)
    if (!prior) return null
    if (prior.preparedId !== preparedId) {
      return {
        status: 'conflict',
        reason: `Operation key "${key}" was already used for preparedId "${prior.preparedId}".`,
        constructionRevision: this._revision,
        bindingEpoch: this._bindingEpoch,
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [],
      }
    }
    return { ...prior.outcome, status: 'already-applied' }
  }

  private computeNextResourceMap(targets: ReadonlySet<string>, nextBindingEpoch: number): Record<string, string> {
    const nextMap = this.getResourceMap()
    for (const id of targets) {
      const nextCount = (this.nodeEvalCounts.get(id) ?? 0) + 1
      nextMap[id] = `res:${id}:b${nextBindingEpoch}:v${nextCount}`
    }
    return nextMap
  }

  /**
   * Synchronous activation for backward compatibility (calls atomic staging internally
   * without an async pre-publish hook). Returns `'applied'` on success for existing callers.
   */
  activateExtension(preparedId: string, operationKey?: string): ActivationOutcome {
    const key = operationKey ?? this.preparedPlans.get(preparedId)?.plan.operationKey
    if (key) {
      const replay = this.lookupActivatedOperationKey(key, preparedId)
      if (replay) return replay
    }
    const check = this.validatePreparedActivation(preparedId)
    if (!check.ok) return check.outcome

    const { handle, concurrentTouched, extensionTargets } = check
    const staged = this.stageExtensionPlan(handle)
    validateCandidateGraph(staged.nextNodes, staged.nextEdges, staged.nextOperators)
    const committed = this.commitStagedExtension(handle, staged, concurrentTouched, extensionTargets, 'applied')
    if (key && (committed.status === 'applied' || committed.status === 'activated')) {
      this.activatedOperationKeys.set(key, { preparedId, outcome: committed })
    }
    return committed
  }

  /**
   * Async atomic activation with pre-publish barrier (`PAP-T07`).
   * Runs `onBeforePublish(staged)` BEFORE committing any live graph revision,
   * bindingEpoch, or resource map; if `onBeforePublish` throws, rolls back
   * completely with ZERO torn snapshots and returns `status: 'failed'`.
   */
  async activateExtensionAtomic(
    preparedId: string,
    options?: {
      readonly operationKey?: string
      readonly onBeforePublish?: (staged: {
        readonly preparedId: string
        readonly nextRevision: number
        readonly nextBindingEpoch: number
        readonly nextResourceMap: Record<string, string>
      }) => Promise<void> | void
    },
  ): Promise<ActivationOutcome> {
    const key = options?.operationKey ?? this.preparedPlans.get(preparedId)?.plan.operationKey
    if (key) {
      const replay = this.lookupActivatedOperationKey(key, preparedId)
      if (replay) return replay
    }
    const check = this.validatePreparedActivation(preparedId)
    if (!check.ok) return check.outcome

    const { handle, concurrentTouched, extensionTargets } = check
    const staged = this.stageExtensionPlan(handle)
    validateCandidateGraph(staged.nextNodes, staged.nextEdges, staged.nextOperators)
    const nextBindingEpoch = this._bindingEpoch + 1
    const nextResourceMap = this.computeNextResourceMap(extensionTargets, nextBindingEpoch)

    if (options?.onBeforePublish) {
      try {
        await options.onBeforePublish({
          preparedId,
          nextRevision: this._revision + 1,
          nextBindingEpoch,
          nextResourceMap,
        })
      } catch (err) {
        this.preparedStatus.set(preparedId, 'failed')
        this.trimSettledPreparedPlans()
        return {
          status: 'failed',
          reason: err instanceof Error ? err.message : String(err),
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [...concurrentTouched],
        }
      }
    }

    // Re-verify fences after async pre-publish barrier (no silent stomp!)
    const recheck = this.validatePreparedActivation(preparedId)
    if (!recheck.ok) return recheck.outcome

    // Re-stage over any unrelated concurrent human edits made during async barrier!
    const freshStaged = this.stageExtensionPlan(recheck.handle)
    validateCandidateGraph(freshStaged.nextNodes, freshStaged.nextEdges, freshStaged.nextOperators)
    const committed = this.commitStagedExtension(
      recheck.handle,
      freshStaged,
      recheck.concurrentTouched,
      recheck.extensionTargets,
      'activated',
    )
    if (key && (committed.status === 'activated' || committed.status === 'applied')) {
      this.activatedOperationKeys.set(key, { preparedId, outcome: committed })
    }
    return committed
  }

  private validatePreparedActivation(preparedId: string):
    | {
        readonly ok: true
        readonly handle: PreparedExtensionHandle
        readonly concurrentTouched: Set<string>
        readonly extensionTargets: Set<string>
      }
    | { readonly ok: false; readonly outcome: ActivationOutcome } {
    const status = this.preparedStatus.get(preparedId)
    const handle = this.preparedPlans.get(preparedId)
    if (status === 'cancelled') {
      return {
        ok: false,
        outcome: {
          status: 'cancelled',
          reason: `Prepared extension "${preparedId}" was cancelled.`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [],
        },
      }
    }
    if (status === 'superseded') {
      return {
        ok: false,
        outcome: {
          status: 'superseded',
          reason: `Prepared extension "${preparedId}" was superseded by a newer plan.`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [],
        },
      }
    }
    if (status === 'activated') {
      return {
        ok: false,
        outcome: {
          status: 'already-applied',
          reason: `Prepared extension "${preparedId}" was already activated.`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [],
        },
      }
    }
    if (!handle) {
      return {
        ok: false,
        outcome: {
          status: 'conflict',
          reason: `Unknown preparedId "${preparedId}".`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [],
        },
      }
    }

    if (handle.expectedActiveBindingRevision !== this.activeBindingRevision) {
      return {
        ok: false,
        outcome: {
          status: 'conflict',
          reason: `Active binding advanced from ${handle.expectedActiveBindingRevision} to ${this.activeBindingRevision}.`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [],
        },
      }
    }

    const concurrentTouched = new Set<string>()
    for (let r = handle.expectedConstructionRevision + 1; r <= this._revision; r++) {
      const set = this.editedNodesByRevision.get(r)
      if (set) for (const id of set) concurrentTouched.add(id)
    }

    const extensionTargets = new Set<string>(handle.plan.touchedNodeIds ?? [])
    for (const n of handle.plan.addNodes ?? []) extensionTargets.add(n.id)
    if (handle.plan.rewireTarget) {
      extensionTargets.add(handle.plan.rewireTarget.insertNodeId)
      const orig = this.edges.get(handle.plan.rewireTarget.existingEdgeId)
      if (orig) {
        extensionTargets.add(orig.fromNode)
        extensionTargets.add(orig.toNode)
      }
    }
    for (const e of handle.plan.addEdges ?? []) {
      extensionTargets.add(e.fromNode)
      extensionTargets.add(e.toNode)
    }
    for (const eid of handle.plan.removeEdgeIds ?? []) {
      const existing = this.edges.get(eid)
      if (existing) {
        extensionTargets.add(existing.fromNode)
        extensionTargets.add(existing.toNode)
      }
    }

    const overlapping = [...concurrentTouched].filter((id) => extensionTargets.has(id))
    if (overlapping.length > 0) {
      return {
        ok: false,
        outcome: {
          status: 'conflict',
          reason: `Concurrent edit conflict on node(s): ${overlapping.join(', ')}.`,
          constructionRevision: this._revision,
          bindingEpoch: this._bindingEpoch,
          activeBindingRevision: this.activeBindingRevision,
          preservedConcurrentEdits: [...concurrentTouched],
        },
      }
    }

    return { ok: true, handle, concurrentTouched, extensionTargets }
  }

  private stageExtensionPlan(handle: PreparedExtensionHandle) {
    const nextNodes = new Map<string, ProceduralNodeSpec>()
    for (const [k, v] of this.nodes) nextNodes.set(k, structuredClone(v))
    const nextEdges = new Map<string, ProceduralEdgeSpec>()
    for (const [k, v] of this.edges) nextEdges.set(k, { ...v })
    const nextAuthored = new Map<string, AuthoredOperatorSpec>()
    for (const [k, v] of this.authoredOps) nextAuthored.set(k, structuredClone(v))
    const nextOperators = new Map<string, OperatorDefinition>(this.operators)

    if (handle.plan.operator) {
      const spec = structuredClone(handle.plan.operator)
      const def = compileAuthoredOperator(spec)
      nextAuthored.set(spec.opType, spec)
      nextOperators.set(spec.opType, def)
    }
    for (const node of handle.plan.addNodes ?? []) {
      nextNodes.set(node.id, structuredClone(node))
    }
    for (const eid of handle.plan.removeEdgeIds ?? []) {
      nextEdges.delete(eid)
    }
    if (handle.plan.rewireTarget) {
      const rw = handle.plan.rewireTarget
      const orig = nextEdges.get(rw.existingEdgeId)
      if (orig) {
        nextEdges.delete(rw.existingEdgeId)
        nextEdges.set(`${rw.existingEdgeId}:in`, {
          id: `${rw.existingEdgeId}:in`,
          fromNode: orig.fromNode,
          fromPort: orig.fromPort,
          toNode: rw.insertNodeId,
          toPort: rw.inPort,
        })
        nextEdges.set(`${rw.existingEdgeId}:out`, {
          id: `${rw.existingEdgeId}:out`,
          fromNode: rw.insertNodeId,
          fromPort: rw.outPort,
          toNode: orig.toNode,
          toPort: orig.toPort,
        })
      }
    }
    for (const edge of handle.plan.addEdges ?? []) {
      for (const [id, existing] of nextEdges) {
        if (existing.toNode === edge.toNode && existing.toPort === edge.toPort) {
          nextEdges.delete(id)
        }
      }
      nextEdges.set(edge.id, { ...edge })
    }

    return { nextNodes, nextEdges, nextAuthored, nextOperators }
  }

  private commitStagedExtension(
    handle: PreparedExtensionHandle,
    staged: ReturnType<ProceduralWorld['stageExtensionPlan']>,
    concurrentTouched: Set<string>,
    extensionTargets: Set<string>,
    successStatus: 'applied' | 'activated',
  ): ActivationOutcome {
    const livePrep =
      handle.expectedConstructionRevision === this._revision
        ? handle.preparedId
        : this.activation.prepare(
            {
              kind: 'observer-build',
              slot: handle.targetSlot,
              variant: handle.plan.operator?.id ?? 'extension-rebased',
              expectedConstructionRevision: String(this._revision),
              expectedActiveBindingRevision: this.activeBindingRevision,
            },
            { constructionRevision: String(this._revision) },
          ).preparedId!

    const act = this.activation.activate(livePrep, {
      constructionRevision: String(this._revision),
      runId: this.runId,
      createSuccessorRun: (p) => `${p}-succ`,
    })
    if (act.status !== 'applied') {
      return {
        status: 'conflict',
        reason: act.reason,
        constructionRevision: this._revision,
        bindingEpoch: this._bindingEpoch,
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [...concurrentTouched],
      }
    }

    // Synchronous atomic commit of all live fields in one turn
    this.pushUndo(`Activate extension ${handle.plan.operator?.opType ?? handle.preparedId}`)
    this.nodes.clear()
    for (const [k, v] of staged.nextNodes) this.nodes.set(k, v)
    this.edges.clear()
    for (const [k, v] of staged.nextEdges) this.edges.set(k, v)
    this.authoredOps.clear()
    for (const [k, v] of staged.nextAuthored) this.authoredOps.set(k, v)
    this.operators.clear()
    for (const [k, v] of staged.nextOperators) this.operators.set(k, v)

    this._bindingEpoch += 1
    this.preparedStatus.set(handle.preparedId, 'activated')
    this.trimSettledPreparedPlans()
    // Refresh resource IDs for touched/added nodes atomically so resourceMapSha256 updates in lockstep
    const nextResourceMap = this.computeNextResourceMap(extensionTargets, this._bindingEpoch)
    for (const id of extensionTargets) {
      this.nodeResourceIds.set(id, nextResourceMap[id]!)
      this.nodeCache.delete(id)
    }
    this.bumpRevision([...extensionTargets])

    return {
      status: successStatus,
      constructionRevision: this._revision,
      bindingEpoch: this._bindingEpoch,
      activeBindingRevision: this.activeBindingRevision,
      preservedConcurrentEdits: [...concurrentTouched],
    }
  }

  /**
   * Extract an authored operator node into a portable reusable component package
   * (`theorem.procedural-component/1`) that a later agent can install in a
   * structurally different composition without host edits (LCR-03 / LCR-04).
   */
  extractReusableComponent(given: {
    opType: string
    nodeId?: string
    name: string
    description: string
    version?: string
  }): ReusableComponentPackage {
    const spec = this.authoredOps.get(given.opType)
    if (!spec) {
      throw refuse('not-authored-operator', `Authored operator "${given.opType}" not found for extraction.`)
    }
    const base = {
      schema: 'theorem.procedural-component/1' as const,
      id: `component:${given.opType}`,
      name: given.name,
      description: given.description,
      version: given.version ?? '1.0.0',
      operator: structuredClone(spec),
      extractedFrom: {
        packageId: this.id,
        nodeId: given.nodeId ?? given.opType,
        extractedAt: new Date().toISOString(),
      },
    }
    const pkg: ReusableComponentPackage = {
      ...base,
      digest: `fnv1a32:${fnv1aHex(JSON.stringify(base))}`,
    }
    this.reusableComponents.set(pkg.id, structuredClone(pkg))
    this.notify()
    return pkg
  }

  /** Install an extracted reusable component package into this world (LCR-04). */
  installReusableComponent(pkg: ReusableComponentPackage): OperatorDefinition {
    if (pkg.schema !== 'theorem.procedural-component/1') {
      throw refuse('invalid-component', `Unsupported component schema: ${String((pkg as { schema?: unknown }).schema)}`)
    }
    this.reusableComponents.set(pkg.id, structuredClone(pkg))
    return this.installAuthoredOperator(pkg.operator, true)
  }

  private topologicalOrder(): Array<string> {
    const inDeg = new Map<string, number>()
    const adj = new Map<string, Array<string>>()
    for (const id of this.nodes.keys()) {
      inDeg.set(id, 0)
      adj.set(id, [])
    }
    for (const e of this.edges.values()) {
      if (!this.nodes.has(e.fromNode) || !this.nodes.has(e.toNode)) continue
      adj.get(e.fromNode)!.push(e.toNode)
      inDeg.set(e.toNode, (inDeg.get(e.toNode) ?? 0) + 1)
    }
    const queue: Array<string> = []
    for (const [id, deg] of inDeg) {
      if (deg === 0) queue.push(id)
    }
    queue.sort()
    const order: Array<string> = []
    while (queue.length > 0) {
      const id = queue.shift()!
      order.push(id)
      for (const next of adj.get(id) ?? []) {
        const d = (inDeg.get(next) ?? 1) - 1
        inDeg.set(next, d)
        if (d === 0) queue.push(next)
      }
    }
    if (order.length !== this.nodes.size) {
      throw refuse('cyclic-graph', 'Procedural operator graph contains an instantaneous cycle.')
    }
    return order
  }

  private isNodeTimeDependent(node: ProceduralNodeSpec, def: OperatorDefinition | undefined): boolean {
    if (def?.metadata?.timeDependent !== undefined) return def.metadata.timeDependent
    if (TIME_DEPENDENT_OPS.has(node.opType)) return true
    if (def?.authored) return true
    return false
  }

  /**
   * Deterministically evaluate the operator graph at explicit `(time, seed)`
   * with incremental subgraph caching: pure, non-time-dependent nodes whose
   * parameters and upstream resource IDs are unchanged reuse their cached output
   * and retained `resourceId` without re-evaluating (`PAP-T03`).
   */
  evaluateAt(time = this.timeline.currentTime, seed = this.timeline.seed): GraphEvaluationResult {
    const order = this.topologicalOrder()
    const timing: TimingSignal = {
      time,
      duration: this.timeline.duration,
      normalized: this.timeline.duration > 0 ? Math.max(0, Math.min(1, time / this.timeline.duration)) : 0,
      fps: this.timeline.fps,
      seed,
      playing: this.timeline.playing,
    }

    const nodeOutputs = new Map<string, Record<string, unknown>>()
    const traces: Array<NodeEvaluationTrace> = []

    for (const nodeId of order) {
      const node = this.nodes.get(nodeId)!
      const def = this.operators.get(node.opType)
      const t0 = typeof performance !== 'undefined' ? performance.now() : 0

      const inputs: Record<string, unknown> = {}
      const upstreamSignatureParts: Array<string> = []
      const incomingEdges = [...this.edges.values()]
        .filter((e) => e.toNode === nodeId)
        .sort((a, b) => a.toPort.localeCompare(b.toPort))

      for (const e of incomingEdges) {
        const upstream = nodeOutputs.get(e.fromNode)
        if (upstream && Object.hasOwn(upstream, e.fromPort)) {
          inputs[e.toPort] = upstream[e.fromPort]
          upstreamSignatureParts.push(
            `${e.toPort}=${e.fromNode}:${e.fromPort}:${this.nodeResourceIds.get(e.fromNode) ?? 'none'}`,
          )
        }
      }

      if (node.bypass) {
        const passThrough: Record<string, unknown> = {}
        if (inputs.geometry !== undefined) passThrough.geometry = inputs.geometry
        else if (inputs.scene !== undefined)
          passThrough.output = {
            kind: 'composite',
            scene: inputs.scene,
            assetId: null,
            opacity: 0,
            mode: 'crossfade',
            feather: 0.1,
          }
        const resId = `res:${nodeId}:bypass:${fnv1aHex(upstreamSignatureParts.join('|'))}`
        this.nodeResourceIds.set(nodeId, resId)
        nodeOutputs.set(nodeId, passThrough)
        traces.push({
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: true,
          cached: false,
          resourceId: resId,
          durationMs: 0,
          outputKeys: Object.keys(passThrough),
          summary: 'bypassed',
          preview: { bypassed: true },
        })
        continue
      }

      if (!def) {
        nodeOutputs.set(nodeId, {})
        traces.push({
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: false,
          durationMs: 0,
          outputKeys: [],
          summary: `Missing operator ${node.opType}`,
          preview: {},
          error: `Operator "${node.opType}" is not registered.`,
        })
        continue
      }

      const timeDep = this.isNodeTimeDependent(node, def)
      const signature = JSON.stringify({
        opType: node.opType,
        source: def.source ?? '',
        params: node.params,
        upstream: upstreamSignatureParts,
        seed,
        time: timeDep ? Number(time.toFixed(6)) : 'static',
      })

      const cached = this.nodeCache.get(nodeId)
      if (cached && cached.signature === signature) {
        nodeOutputs.set(nodeId, cached.outputs)
        this.nodeResourceIds.set(nodeId, cached.resourceId)
        traces.push({ ...cached.trace, cached: true, durationMs: 0 })
        continue
      }

      try {
        const mergedParams = { ...def.defaultParams, ...node.params }
        const ctx = createOperatorContext({ time: timing, seed, nodeId })
        const out = def.evaluate(inputs, mergedParams, ctx)
        const evalCount = (this.nodeEvalCounts.get(nodeId) ?? 0) + 1
        this.nodeEvalCounts.set(nodeId, evalCount)
        const resourceId = `res:${nodeId}:b${this._bindingEpoch}:v${evalCount}`
        this.nodeResourceIds.set(nodeId, resourceId)
        nodeOutputs.set(nodeId, out)
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : 0) - t0
        const { summary, preview } = summarizeNodeOutput(out)
        const trace: NodeEvaluationTrace = {
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: false,
          cached: false,
          resourceId,
          durationMs: Number(elapsed.toFixed(3)),
          outputKeys: Object.keys(out),
          summary,
          preview,
        }
        this.nodeCache.set(nodeId, { signature, outputs: out, trace, resourceId })
        traces.push(trace)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        nodeOutputs.set(nodeId, {})
        traces.push({
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: false,
          durationMs: 0,
          outputKeys: [],
          summary: `Error: ${msg}`,
          preview: { error: msg },
          error: msg,
        })
      }
    }

    const outObj = nodeOutputs.get(this.outputNodeId) ?? {}
    let composite: CompositeOutput | null = null
    let renderScene: RenderScenePayload | null = null
    if (outObj.output && (outObj.output as CompositeOutput).kind === 'composite') {
      composite = outObj.output as CompositeOutput
      renderScene = composite.scene
    } else if (outObj.render && (outObj.render as RenderScenePayload).kind === 'render') {
      renderScene = outObj.render as RenderScenePayload
      composite = {
        kind: 'composite',
        scene: renderScene,
        assetId: null,
        opacity: 0,
        mode: 'crossfade',
        feather: 0.1,
      }
    }

    const digestPayload = JSON.stringify({
      rev: this._revision,
      ab: this.activeBindingRevision,
      t: Number(time.toFixed(5)),
      seed,
      traces: traces.map((tr) => ({ id: tr.nodeId, b: tr.bypassed, s: tr.summary, p: tr.preview })),
    })
    const result: GraphEvaluationResult = {
      worldId: this.worldId,
      runId: this.runId,
      revision: this._revision,
      activeBindingRevision: this.activeBindingRevision,
      time,
      seed,
      evaluationOrder: order,
      nodeOutputs,
      traces,
      outputNodeId: this.outputNodeId,
      composite,
      renderScene,
      stateDigest: `fnv1a32:${fnv1aHex(digestPayload)}`,
    }
    this.lastEvaluation = result
    return result
  }

  getLatestEvaluation(): GraphEvaluationResult {
    return this.lastEvaluation ?? this.evaluateAt(this.timeline.currentTime, this.timeline.seed)
  }

  /** Export legacy v1 package (`theorem.procedural-package/1`, retained for compatibility & migration testing). */
  exportPackage(): ProceduralPackage {
    return {
      schema: 'theorem.procedural-package/1',
      id: this.id,
      title: this.title,
      description: this.description,
      worldId: this.worldId,
      runId: this.runId,
      revision: this._revision,
      activeBindingRevision: this.activeBindingRevision,
      timeline: this.getTimeline(),
      shots: this.getShots(),
      nodes: this.listNodes(),
      edges: this.listEdges(),
      authoredOperators: this.listAuthoredOperators(),
      reusableComponents: this.listReusableComponents(),
      assets: this.listAssets(),
      outputNodeId: this.outputNodeId,
      savedAt: new Date().toISOString(),
      ...(this.semanticGraph ? { semanticGraph: this.getSemanticGraph()! } : {}),
      ...(this.legacyDigest ? { legacyDigest: this.legacyDigest } : {}),
    }
  }

  /**
   * Export durable v2 package (`theorem.procedural-package/2`) with real SHA-256
   * source, operator, asset, and package integrity digests (`PAP-T11`).
   */
  async exportPackageV2(options?: {
    readonly provenance?: ReadonlyArray<ProceduralProvenanceRecord>
    readonly assetRefs?: ReadonlyArray<MaterializedAssetRef>
    readonly migratedFrom?: 'theorem.procedural-package/1'
    readonly legacyDigest?: string
  }): Promise<ProceduralPackageV2> {
    const authoredOperators: Array<AuthoredOperatorSpec> = []
    for (const op of this.listAuthoredOperators()) {
      const realSha = await sha256Hex(op.source)
      authoredOperators.push({
        ...op,
        sourceSha256: realSha,
      })
    }

    const assets: Array<ProceduralAssetEntry> = []
    const derivedProvenance: Array<ProceduralProvenanceRecord> = []
    for (const asset of this.listAssets()) {
      const assetBytes = decodeDataUrlBytes(asset.dataUrl)
      const realSha = await sha256Hex(assetBytes)
      assets.push({ ...asset, sha256: realSha })
      derivedProvenance.push({
        origin: asset.provenance ?? `asset:${asset.id}`,
        license: asset.license ?? 'MIT',
        sha256: realSha,
        kind: 'asset',
        name: asset.name,
      })
    }

    for (const op of authoredOperators) {
      derivedProvenance.push({
        origin: `authored-operator:${op.opType}`,
        license: op.license ?? 'MIT',
        sha256: op.sourceSha256!,
        kind: 'authored-operator',
        name: op.label,
      })
    }

    const nodes = this.listNodes()
    const edges = this.listEdges()
    const sourceBasis = canonicalJson({
      id: this.id,
      worldId: this.worldId,
      nodes,
      edges,
      authoredOperators: authoredOperators.map((o) => ({
        opType: o.opType,
        source: o.source,
        sourceSha256: o.sourceSha256,
      })),
      outputNodeId: this.outputNodeId,
    })
    const sourceSha256 = await sha256Hex(sourceBasis)

    const provenance = options?.provenance
      ? [...options.provenance]
      : derivedProvenance.length > 0
        ? derivedProvenance
        : [
            {
              origin: `procedural-world:${this.worldId}`,
              license: 'MIT',
              sha256: sourceSha256,
              kind: 'world-source',
              name: this.title,
            },
          ]

    const unsignedPayload = {
      schema: 'theorem.procedural-package/2' as const,
      id: this.id,
      title: this.title,
      description: this.description,
      worldId: this.worldId,
      runId: this.runId,
      revision: this._revision,
      bindingEpoch: this._bindingEpoch,
      activeBindingRevision: this.activeBindingRevision,
      timeline: this.getTimeline(),
      shots: this.getShots(),
      nodes,
      edges,
      authoredOperators,
      reusableComponents: this.listReusableComponents(),
      assets,
      assetRefs: options?.assetRefs ? [...options.assetRefs] : [...this.publishedAssetRefs],
      provenance,
      ...(this.semanticGraph ? { semanticGraph: this.getSemanticGraph()! } : {}),
      ...(this.reconstructionProjection
        ? { reconstructionProjection: this.getReconstructionProjection()! }
        : {}),
      outputNodeId: this.outputNodeId,
      sourceSha256,
      ...(options?.legacyDigest ?? this.legacyDigest
        ? { legacyDigest: options?.legacyDigest ?? this.legacyDigest }
        : {}),
      ...(options?.migratedFrom ? { migratedFrom: options.migratedFrom } : {}),
    }

    const packageSha256 = await sha256Hex(canonicalJson(unsignedPayload))
    return {
      ...unsignedPayload,
      savedAt: new Date().toISOString(),
      packageSha256,
    }
  }

  /**
   * Materializes every asset's raw bytes into the existing Theorem blob owner
   * (`/api/apps/v1/artifacts/blobs`) BEFORE publishing the `ProceduralPackageV2`.
   * If any blob materialization fails, aborts immediately without mutating
   * `publishedAssetRefs` or `lastPublishedPackage` (zero dangling refs, `PAP-T11`).
   */
  async saveDurablePackage(
    blobOwner: DurableBlobOwner,
    options?: {
      readonly provenance?: ReadonlyArray<ProceduralProvenanceRecord>
      readonly migratedFrom?: 'theorem.procedural-package/1'
    },
  ): Promise<ProceduralPackageV2> {
    const stagedRefs: Array<MaterializedAssetRef> = []
    for (const asset of this.listAssets()) {
      const bytes = decodeDataUrlBytes(asset.dataUrl)
      const sha256 = await sha256Hex(bytes)
      const receipt = await blobOwner.putBlob(bytes, { contentType: asset.mimeType })
      stagedRefs.push({
        id: asset.id,
        name: asset.name,
        mimeType: asset.mimeType,
        sha256,
        blobDigest: receipt.digest,
        sizeBytes: receipt.sizeBytes,
        origin: asset.provenance ?? `asset:${asset.id}`,
        license: asset.license ?? 'MIT',
      })
    }

    const pkg = await this.exportPackageV2({
      provenance: options?.provenance,
      assetRefs: stagedRefs,
      migratedFrom: options?.migratedFrom,
    })

    // Commit published state only AFTER all blobs materialized cleanly
    this.publishedAssetRefs = stagedRefs
    this.lastPublishedPackage = structuredClone(pkg)
    return pkg
  }

  /**
   * Explicit migration from legacy `theorem.procedural-package/1` to
   * `theorem.procedural-package/2`: preserves IDs, legacy FNV digest without
   * relabelling, and computes real SHA-256 over asset bytes & sources (`PAP-T11`).
   */
  static async migratePackageV1ToV2(v1Pkg: ProceduralPackage): Promise<{
    readonly migrated: ProceduralPackageV2
    readonly legacyAssetBytesSha256: string
    readonly migratedAssetBytesSha256: string
  }> {
    if (v1Pkg.schema !== 'theorem.procedural-package/1') {
      throw refuse('invalid-migration-source', `Expected theorem.procedural-package/1; got ${String(v1Pkg.schema)}.`)
    }
    const world = ProceduralWorld.fromPackage(v1Pkg)
    const legacyAssetChunks: Array<Uint8Array> = []
    for (const asset of v1Pkg.assets) {
      legacyAssetChunks.push(decodeDataUrlBytes(asset.dataUrl))
    }
    const concat = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
      const total = chunks.reduce((sum, c) => sum + c.byteLength, 0)
      const out = new Uint8Array(total)
      let offset = 0
      for (const c of chunks) {
        out.set(c, offset)
        offset += c.byteLength
      }
      return out
    }
    const legacyAssetBytesSha256 = await sha256Hex(concat(legacyAssetChunks))
    const legacyDigest =
      v1Pkg.legacyDigest ?? `fnv1a32:${fnv1aHex(JSON.stringify(v1Pkg))}`
    const migrated = await world.exportPackageV2({
      migratedFrom: 'theorem.procedural-package/1',
      legacyDigest,
    })
    const migratedAssetBytesSha256 = await sha256Hex(
      concat(migrated.assets.map((a) => decodeDataUrlBytes(a.dataUrl))),
    )
    world.dispose()
    return {
      migrated,
      legacyAssetBytesSha256,
      migratedAssetBytesSha256,
    }
  }

  /** Export a full handoff snapshot with delta watermark for zero-loss source replacement (`PAP-T08`). */
  exportHandoff(runtime?: ProceduralHandoffSnapshot['runtime']): ProceduralHandoffSnapshot {
    return {
      schema: 'theorem.procedural-handoff/1',
      package: this.exportPackage(),
      deltaSeqWatermark: this.deltaSeq,
      ...(runtime ? { runtime } : {}),
    }
  }

  private validateHandoffInput(
    snapshot: { schema?: unknown; payload?: unknown } | ProceduralHandoffSnapshot,
  ):
    | { readonly ok: true; readonly pkg: AnyProceduralPackage; readonly deltaSeqWatermark: number }
    | { readonly ok: false; readonly reason: string } {
    const schema = (snapshot as { schema?: unknown } | null)?.schema
    if (schema !== 'theorem.procedural-handoff/1') {
      return {
        ok: false,
        reason: `Incompatible procedural handoff schema "${String(schema)}"; expected "theorem.procedural-handoff/1".`,
      }
    }
    const payload = (snapshot as { payload?: { package?: unknown; deltaSeqWatermark?: unknown } }).payload
    const rawPkg = 'package' in snapshot && snapshot.package ? snapshot.package : payload?.package
    if (!rawPkg || typeof rawPkg !== 'object') {
      return { ok: false, reason: 'Procedural handoff payload is missing its ProceduralPackage.' }
    }
    const pkg = rawPkg as AnyProceduralPackage
    if (pkg.schema !== 'theorem.procedural-package/1' && pkg.schema !== 'theorem.procedural-package/2') {
      return { ok: false, reason: `Incompatible procedural package schema "${String((pkg as { schema?: unknown }).schema)}".` }
    }
    if (!Array.isArray(pkg.nodes) || !Array.isArray(pkg.edges)) {
      return { ok: false, reason: 'Procedural handoff package has malformed nodes or edges.' }
    }
    const rawWatermark =
      'deltaSeqWatermark' in snapshot ? snapshot.deltaSeqWatermark : payload?.deltaSeqWatermark
    const deltaSeqWatermark = typeof rawWatermark === 'number' && Number.isFinite(rawWatermark) ? rawWatermark : 0
    return { ok: true, pkg, deltaSeqWatermark }
  }

  private mergeHandoffOperators(pkg: AnyProceduralPackage):
    | {
        readonly ok: true
        readonly nextAuthored: Map<string, AuthoredOperatorSpec>
        readonly nextOperators: Map<string, OperatorDefinition>
      }
    | { readonly ok: false; readonly reason: string } {
    const nextAuthored = new Map(this.authoredOps)
    const nextOperators = new Map(this.operators)
    for (const op of pkg.authoredOperators ?? []) {
      if (nextAuthored.has(op.opType)) continue
      try {
        const compiled = compileAuthoredOperator(op)
        nextAuthored.set(op.opType, structuredClone(op))
        nextOperators.set(op.opType, compiled)
      } catch (err) {
        return {
          ok: false,
          reason: `Failed to compile handed-off authored operator "${op.opType}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        }
      }
    }
    return { ok: true, nextAuthored, nextOperators }
  }

  private mergeHandoffGraph(
    pkg: AnyProceduralPackage,
    nextOperators: ReadonlyMap<string, OperatorDefinition>,
  ):
    | {
        readonly ok: true
        readonly nextNodes: Map<string, ProceduralNodeSpec>
        readonly nextEdges: Map<string, ProceduralEdgeSpec>
        readonly preservedNodeIds: Array<string>
      }
    | { readonly ok: false; readonly reason: string } {
    const nextNodes = new Map<string, ProceduralNodeSpec>()
    for (const [id, node] of this.nodes) nextNodes.set(id, structuredClone(node))
    const preservedNodeIds: Array<string> = []
    for (const incoming of pkg.nodes) {
      if (!nextOperators.has(incoming.opType)) {
        return { ok: false, reason: `Handed-off node "${incoming.id}" references unregistered operator "${incoming.opType}".` }
      }
      const existing = nextNodes.get(incoming.id)
      nextNodes.set(
        incoming.id,
        existing
          ? {
              ...existing,
              bypass: incoming.bypass ?? existing.bypass,
              params: { ...existing.params, ...structuredClone(incoming.params) },
            }
          : structuredClone(incoming),
      )
      preservedNodeIds.push(incoming.id)
    }
    const nextEdges = new Map<string, ProceduralEdgeSpec>()
    for (const [id, edge] of this.edges) nextEdges.set(id, { ...edge })
    for (const incomingEdge of pkg.edges) {
      if (!nextNodes.has(incomingEdge.fromNode) || !nextNodes.has(incomingEdge.toNode)) continue
      if (nextEdges.has(incomingEdge.id)) continue
      const targetBound = [...nextEdges.values()].some(
        (e) => e.toNode === incomingEdge.toNode && e.toPort === incomingEdge.toPort,
      )
      if (!targetBound) nextEdges.set(incomingEdge.id, { ...incomingEdge })
    }
    if (!isGraphAcyclic(nextNodes, nextEdges)) {
      return { ok: false, reason: 'Refused procedural handoff: merged operator graph contains a cycle.' }
    }
    return { ok: true, nextNodes, nextEdges, preservedNodeIds }
  }

  private applyHandoffMetadata(pkg: AnyProceduralPackage, deltaSeqWatermark: number): void {
    for (const comp of pkg.reusableComponents ?? []) {
      if (!this.reusableComponents.has(comp.id)) this.reusableComponents.set(comp.id, structuredClone(comp))
    }
    for (const asset of pkg.assets ?? []) {
      if (!this.assets.has(asset.id)) this.assets.set(asset.id, structuredClone(asset))
    }
    if (pkg.semanticGraph) this.semanticGraph = structuredClone(pkg.semanticGraph)
    if (pkg.schema === 'theorem.procedural-package/2') {
      if (pkg.reconstructionProjection) this.reconstructionProjection = structuredClone(pkg.reconstructionProjection)
      this._bindingEpoch = Math.max(this._bindingEpoch, pkg.bindingEpoch ?? 0)
    }
    if (pkg.timeline) {
      const duration = this.timeline.duration > 0 ? this.timeline.duration : pkg.timeline.duration
      const rawTime = Number.isFinite(pkg.timeline.currentTime) ? pkg.timeline.currentTime : this.timeline.currentTime
      this.timeline = {
        ...this.timeline,
        currentTime: this.timeline.continuous ? Math.max(0, rawTime) : Math.max(0, Math.min(duration, rawTime)),
        playing: Boolean(pkg.timeline.playing),
        seed: Number.isFinite(pkg.timeline.seed) ? pkg.timeline.seed : this.timeline.seed,
      }
    }
    this._revision = Math.max(this._revision, pkg.revision ?? 1)
    this.deltaSeq = Math.max(this.deltaSeq, deltaSeqWatermark)
    if (pkg.activeBindingRevision && /^binding-\d+$/.test(pkg.activeBindingRevision)) {
      this.activation.restoreState({ activeBindingRevision: pkg.activeBindingRevision })
    }
  }

  /**
   * Adopt live simulation/procedural state exported from an active frame into
   * this replacement world before atomic standby swap, with optional post-snapshot
   * concurrent deltas reconciled exactly once (`PAP-T08`).
   */
  adoptHandoff(
    snapshot: { schema?: unknown; payload?: unknown } | ProceduralHandoffSnapshot,
    postSnapshotDeltas: ReadonlyArray<ProceduralMutationDelta> = [],
  ): ProceduralHandoffAdoption {
    const validated = this.validateHandoffInput(snapshot)
    if (!validated.ok) return validated

    const ops = this.mergeHandoffOperators(validated.pkg)
    if (!ops.ok) return ops

    const graph = this.mergeHandoffGraph(validated.pkg, ops.nextOperators)
    if (!graph.ok) return graph

    this.authoredOps = ops.nextAuthored
    this.operators.clear()
    for (const [k, v] of ops.nextOperators) this.operators.set(k, v)
    this.nodes = graph.nextNodes
    this.edges = graph.nextEdges
    this.nodeCache.clear()
    this.applyHandoffMetadata(validated.pkg, validated.deltaSeqWatermark)

    const { appliedDeltaIds } = this.applyHandoffDeltas(postSnapshotDeltas)
    const evaluated = this.evaluateAt(this.timeline.currentTime, this.timeline.seed)
    this.notify()
    return {
      ok: true,
      adoptedSchema: 'theorem.procedural-handoff/1',
      revision: this._revision,
      stateDigest: evaluated.stateDigest,
      preservedNodeIds: graph.preservedNodeIds,
      appliedDeltaIds,
      summary: `Adopted rev ${this._revision} (${graph.preservedNodeIds.length} nodes, ${appliedDeltaIds.length} deltas, t=${this.timeline.currentTime.toFixed(2)}s)`,
    }
  }

  /**
   * Reopen a saved durable procedural package (v1 or v2) in a fresh process/session
   * (`LCR-08`, `PAP-T11`). Never writes to canonical storage during read
   * (`canonicalWritesDuringRead === 0`) and never relabels legacy FNV digests as SHA-256.
   */
  static fromPackage(pkg: AnyProceduralPackage): ProceduralWorld {
    if (
      pkg.schema !== 'theorem.procedural-package/1' &&
      pkg.schema !== 'theorem.procedural-package/2'
    ) {
      throw refuse(
        'invalid-procedural-package',
        `Unsupported package schema: ${String((pkg as { schema?: unknown }).schema)}`,
      )
    }
    const world = new ProceduralWorld({
      id: pkg.id,
      title: pkg.title,
      description: pkg.description,
      worldId: pkg.worldId,
      runId: pkg.runId,
      timeline: pkg.timeline,
      shots: pkg.shots,
      nodes: pkg.nodes,
      edges: pkg.edges,
      authoredOperators: pkg.authoredOperators,
      reusableComponents: pkg.reusableComponents,
      assets: pkg.assets,
      semanticGraph: pkg.semanticGraph,
      reconstructionProjection:
        pkg.schema === 'theorem.procedural-package/2' ? pkg.reconstructionProjection : undefined,
      legacyDigest: pkg.legacyDigest,
      outputNodeId: pkg.outputNodeId,
    })
    world._revision = Math.max(1, pkg.revision)
    if (pkg.schema === 'theorem.procedural-package/2') {
      world._bindingEpoch = Math.max(0, pkg.bindingEpoch ?? 0)
      world.publishedAssetRefs = (pkg.assetRefs ?? []).map((r) => ({ ...r }))
    }
    if (pkg.activeBindingRevision && /^binding-\d+$/.test(pkg.activeBindingRevision)) {
      world.activation.restoreState({ activeBindingRevision: pkg.activeBindingRevision })
    }
    return world
  }

  exportCablesPatches(): Record<string, unknown> {
    return this.cablesPool.exportAll()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cablesPool.dispose()
    this.listeners.clear()
    this.mountedViews.clear()
    this.viewStates.clear()
    this.clockOwnerId = null
    this.contributions.clear()
    this.presenters.clear()
    this.pendingContributions.clear()
    this.preparedPlans.clear()
    this.preparedStatus.clear()
    this.nodeCache.clear()
  }
}

function isGraphAcyclic(
  nodes: ReadonlyMap<string, ProceduralNodeSpec>,
  edges: ReadonlyMap<string, ProceduralEdgeSpec>,
): boolean {
  const inDeg = new Map<string, number>()
  const adj = new Map<string, Array<string>>()
  for (const id of nodes.keys()) {
    inDeg.set(id, 0)
    adj.set(id, [])
  }
  for (const e of edges.values()) {
    if (!nodes.has(e.fromNode) || !nodes.has(e.toNode)) continue
    adj.get(e.fromNode)!.push(e.toNode)
    inDeg.set(e.toNode, (inDeg.get(e.toNode) ?? 0) + 1)
  }
  const queue = [...inDeg.entries()].filter(([, d]) => d === 0).map(([id]) => id)
  let visited = 0
  while (queue.length > 0) {
    const id = queue.shift()!
    visited += 1
    for (const next of adj.get(id) ?? []) {
      const d = (inDeg.get(next) ?? 1) - 1
      inDeg.set(next, d)
      if (d === 0) queue.push(next)
    }
  }
  return visited === nodes.size
}

function validateCandidateGraph(
  nodes: ReadonlyMap<string, ProceduralNodeSpec>,
  edges: ReadonlyMap<string, ProceduralEdgeSpec>,
  operators: ReadonlyMap<string, OperatorDefinition>,
): void {
  for (const node of nodes.values()) {
    if (!operators.has(node.opType)) {
      throw refuse('unknown-operator', `Node "${node.id}" references unregistered operator "${node.opType}".`)
    }
  }
  for (const edge of edges.values()) {
    const fromNode = nodes.get(edge.fromNode)
    const toNode = nodes.get(edge.toNode)
    if (!fromNode || !toNode) {
      throw refuse('unknown-node', `Edge "${edge.id}" references missing node(s): ${edge.fromNode} -> ${edge.toNode}.`)
    }
    const fromDef = operators.get(fromNode.opType)
    const toDef = operators.get(toNode.opType)
    const fromPort = fromDef?.outputs.find((p) => p.name === edge.fromPort)
    const toPort = toDef?.inputs.find((p) => p.name === edge.toPort)
    if (fromPort && toPort && fromPort.kind !== 'any' && toPort.kind !== 'any' && fromPort.kind !== toPort.kind) {
      throw refuse(
        'incompatible-ports',
        `Edge "${edge.id}" connects ${fromPort.kind} (${edge.fromNode}.${edge.fromPort}) to ${toPort.kind} (${edge.toNode}.${edge.toPort}).`,
      )
    }
  }
  if (!isGraphAcyclic(nodes, edges)) {
    throw refuse('cyclic-graph', 'Procedural operator graph contains a cycle.')
  }
}

function summarizeNodeOutput(out: Record<string, unknown>): {
  summary: string
  preview: Record<string, unknown>
} {
  if (out.geometry && (out.geometry as SceneGeometryStream).kind === 'geometry') {
    const sum = summarizeGeometry(out.geometry as SceneGeometryStream)
    return {
      summary: `${sum.meshCount}m · ${sum.visibleEdgeCount}/${sum.edgeCount}e · ${sum.curveCount}c · ${sum.visiblePointCount}/${sum.pointCount}pt`,
      preview: {
        meshes: sum.meshCount,
        triangles: sum.triangleCount,
        edges: sum.edgeCount,
        visibleEdges: sum.visibleEdgeCount,
        curves: sum.curveCount,
        points: sum.pointCount,
        visiblePoints: sum.visiblePointCount,
        groups: sum.groups,
        boundsMin: sum.boundsMin.map((n) => Number(n.toFixed(2))),
        boundsMax: sum.boundsMax.map((n) => Number(n.toFixed(2))),
      },
    }
  }
  if (out.camera && (out.camera as CameraPose).kind === 'camera') {
    const c = out.camera as CameraPose
    return {
      summary: `pos(${c.position.map((v) => v.toFixed(1)).join(',')}) ortho=${c.orthoBlend.toFixed(2)}`,
      preview: {
        position: c.position.map((v) => Number(v.toFixed(3))),
        target: c.target.map((v) => Number(v.toFixed(3))),
        fovDeg: Number(c.fovDeg.toFixed(1)),
        orthoBlend: Number(c.orthoBlend.toFixed(3)),
        orthoHeight: Number(c.orthoHeight.toFixed(2)),
      },
    }
  }
  if (out.render && (out.render as RenderScenePayload).kind === 'render') {
    const r = out.render as RenderScenePayload
    const sum = summarizeGeometry(r.geometry)
    return {
      summary: `render ${sum.visibleEdgeCount}e ${sum.visiblePointCount}pt ortho=${r.camera.orthoBlend.toFixed(2)}`,
      preview: {
        visibleEdges: sum.visibleEdgeCount,
        visiblePoints: sum.visiblePointCount,
        triangles: sum.triangleCount,
        cameraPosition: r.camera.position.map((v) => Number(v.toFixed(2))),
        orthoBlend: Number(r.camera.orthoBlend.toFixed(3)),
      },
    }
  }
  if (out.output && (out.output as CompositeOutput).kind === 'composite') {
    const comp = out.output as CompositeOutput
    return {
      summary: `comp ${comp.mode} α=${comp.opacity.toFixed(2)}`,
      preview: {
        mode: comp.mode,
        opacity: Number(comp.opacity.toFixed(3)),
        assetId: comp.assetId,
        hasScene: Boolean(comp.scene),
      },
    }
  }
  if (out.timing && typeof (out.timing as TimingSignal).time === 'number') {
    const tm = out.timing as TimingSignal
    return {
      summary: `t=${tm.time.toFixed(2)}s (${Math.round(tm.normalized * 100)}%)`,
      preview: {
        time: Number(tm.time.toFixed(3)),
        duration: tm.duration,
        normalized: Number(tm.normalized.toFixed(4)),
        seed: tm.seed,
      },
    }
  }
  const scalar = out.value ?? out.out ?? out.time
  if (typeof scalar === 'number') {
    return {
      summary: `val=${scalar.toFixed(3)}`,
      preview: { value: Number(scalar.toFixed(4)) },
    }
  }
  return {
    summary: Object.keys(out).join(', ') || 'empty',
    preview: { keys: Object.keys(out) },
  }
}
