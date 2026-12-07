/**
 * `ProceduralWorld` — Single canonical construction owner for live procedural
 * operator graphs (`@theorem/procedural`).
 *
 * Preserves and expands `@theorem/sdk`:
 *  - One canonical `worldId` / `runId` / monotonic `revision` / Undo stack.
 *  - Strict causal topological evaluation from explicit `(time, seed)` —
 *    disconnecting or bypassing any upstream node visibly alters downstream output.
 *  - Multi-view projection: opening Graph, Scene, and Intermediate Data viewers
 *    reads the exact same evaluated state without advancing the clock twice.
 *  - Dual-fence live operator extension (`prepareExtension` / `activateExtension`):
 *    unrelated human edits made during preparation survive cleanly; same-slot
 *    concurrent edits report an explicit conflict.
 *  - Reusable component extraction & installation (`theorem.procedural-component/1`).
 *  - Durable package export & fresh-process import (`theorem.procedural-package/1`).
 */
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
  AuthoredOperatorSpec,
  CameraPose,
  CompositeOutput,
  GraphEvaluationResult,
  NodeEvaluationTrace,
  OperatorDefinition,
  ProceduralAssetEntry,
  ProceduralEdgeSpec,
  ProceduralNodeSpec,
  ProceduralPackage,
  ProceduralShotMarker,
  ProceduralTimelineConfig,
  RenderScenePayload,
  ReusableComponentPackage,
  SceneGeometryStream,
  TimingSignal,
} from './types'

function fnv1aHex(text: string): string {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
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
}

export interface PreparedExtensionHandle {
  readonly preparedId: string
  readonly expectedConstructionRevision: number
  readonly expectedActiveBindingRevision: string
  readonly plan: ExtensionEditPlan
  readonly preparedAt: string
}

export interface ProceduralHandoffSnapshot {
  readonly schema: 'theorem.procedural-handoff/1'
  readonly package: ProceduralPackage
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
      readonly summary: string
    }
  | {
      readonly ok: false
      readonly reason: string
    }

export interface ActivationOutcome {
  readonly status: 'applied' | 'conflict'
  readonly reason?: string
  readonly constructionRevision: number
  readonly activeBindingRevision: string
  readonly preservedConcurrentEdits: ReadonlyArray<string>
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

  private _revision = 1
  private _bindingBase = 0
  private timeline: ProceduralTimelineConfig
  private shots: Array<ProceduralShotMarker>
  private nodes = new Map<string, ProceduralNodeSpec>()
  private edges = new Map<string, ProceduralEdgeSpec>()
  private authoredOps = new Map<string, AuthoredOperatorSpec>()
  private reusableComponents = new Map<string, ReusableComponentPackage>()
  private assets = new Map<string, ProceduralAssetEntry>()
  private outputNodeId: string

  private readonly cablesPool = new CablesNodePool()
  private readonly operators = new Map<string, OperatorDefinition>()
  private readonly activation = new PreparedActivationCoordinator()
  private readonly preparedPlans = new Map<string, PreparedExtensionHandle>()
  private readonly editedNodesByRevision = new Map<number, Set<string>>()
  private readonly undoStack: Array<UndoSnapshot> = []
  private readonly listeners = new Set<() => void>()
  private readonly mountedViews = new Set<string>()
  private readonly contributions = new Map<string, ArtifactContributionDescriptor>()
  private readonly presenters = new Map<string, ArtifactCompatiblePresenter>()
  private readonly pendingContributions = new Map<string, number>()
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
    outputNodeId: string
  }) {
    this.id = init.id
    this.title = init.title
    this.description = init.description ?? ''
    this.worldId = init.worldId ?? `world:${init.id}`
    this.runId = init.runId ?? `run:${init.id}:1`
    this.instanceId = `${this.worldId}#inst-${++nextWorldInstanceSeq}`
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

  get activeBindingRevision(): string {
    if (this._bindingBase === 0) return this.activation.activeBindingRevision
    const m = /^binding-(\d+)$/.exec(this.activation.activeBindingRevision)
    const cur = m ? Number(m[1]) : 1
    return `binding-${this._bindingBase + cur - 1}`
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  get undoDepth(): number {
    return this.undoStack.length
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

  /** Register a mounted view; multiple views share one clock & never multiply ticks (LCR-05). */
  mountView(viewId: string): () => void {
    this.mountedViews.add(viewId)
    return () => {
      this.mountedViews.delete(viewId)
    }
  }

  mountedViewCount(): number {
    return this.mountedViews.size
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  /**
   * Register an open control contribution (action, property, or compatible presenter)
   * on this canonical world instance (`AIC-02`, `AIC-03`, `AIC-06`).
   * Host source need not know the role or operation at build time.
   */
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

  /** Attach or override a compatible presenter slot for an existing or future contribution (`AIC-02`). */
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

  /**
   * Dispatch a contributed action/property with strict instance-scope and
   * optional revision fencing (`AIC-03`, `AIC-06`).
   */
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
    const clamped = Math.max(0, Math.min(this.timeline.duration, Number(time) || 0))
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
    const next = loop && this.timeline.duration > 0
      ? raw % this.timeline.duration
      : Math.min(this.timeline.duration, raw)
    return this.seek(next)
  }

  /** Commit a canonical parameter edit to a node (records undo unit + increments revision). */
  setNodeParams(nodeId: string, patch: Record<string, unknown>, label = `Edit ${nodeId}`): void {
    const node = this.nodes.get(nodeId)
    if (!node) throw refuse('unknown-node', `Node "${nodeId}" does not exist.`)
    this.pushUndo(label)
    this.nodes.set(nodeId, {
      ...node,
      params: { ...node.params, ...structuredClone(patch) },
    })
    this.bumpRevision([nodeId])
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
    this.pushUndo(`Connect ${edge.fromNode}.${edge.fromPort} -> ${edge.toNode}.${edge.toPort}`)
    // Single-writer per destination port: replace existing incoming edge on same (toNode, toPort)
    for (const [id, existing] of this.edges) {
      if (existing.toNode === edge.toNode && existing.toPort === edge.toPort) {
        this.edges.delete(id)
      }
    }
    this.edges.set(edge.id, { ...edge })
    // Verify acyclic topology immediately
    this.topologicalOrder()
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
    this.nodes.clear()
    for (const n of snap.nodes) this.nodes.set(n.id, n)
    this.edges.clear()
    for (const e of snap.edges) this.edges.set(e.id, e)
    this.authoredOps.clear()
    for (const o of snap.authoredOperators) this.installAuthoredOperator(o, false)
    this.outputNodeId = snap.outputNodeId
    this.bumpRevision([])
    return true
  }

  /** Public extension contract: compile and register a user/agent-authored operator. */
  installAuthoredOperator(spec: AuthoredOperatorSpec, notify = true): OperatorDefinition {
    const normalized: AuthoredOperatorSpec = {
      ...structuredClone(spec),
      sourceSha256: spec.sourceSha256 ?? `fnv1a32:${fnv1aHex(spec.source)}`,
      createdAt: spec.createdAt ?? new Date().toISOString(),
    }
    const def = compileAuthoredOperator(normalized)
    this.authoredOps.set(normalized.opType, normalized)
    this.operators.set(normalized.opType, def)
    if (notify) this.notify()
    return def
  }

  /**
   * Prepare a live operator/graph extension against the current revision &
   * active-binding revision (LCR-06 / LC-AC-06). Compiles and validates the
   * authored operator WITHOUT mutating the live running graph yet.
   */
  prepareExtension(plan: ExtensionEditPlan): PreparedExtensionHandle {
    if (plan.operator) {
      // Compile & validate eagerly during preparation; failure leaves live graph untouched!
      compileAuthoredOperator(plan.operator)
    }
    const prep = this.activation.prepare(
      {
        kind: 'observer-build',
        slot: plan.operator?.opType ?? 'graph-extension',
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
      plan: structuredClone(plan),
      preparedAt: new Date().toISOString(),
    }
    this.preparedPlans.set(handle.preparedId, handle)
    return handle
  }

  /**
   * Activate a prepared extension with dual revision fences:
   * - Active binding revision must still match (no concurrent activation race).
   * - If the human edited UNRELATED nodes while the extension was being prepared,
   *   those human edits are preserved cleanly and recorded in `preservedConcurrentEdits`!
   * - If the human concurrently edited a node targeted by the extension's direct
   *   replacement/rewire, return an explicit `conflict` without overwriting human work!
   */
  activateExtension(preparedId: string): ActivationOutcome {
    const handle = this.preparedPlans.get(preparedId)
    if (!handle) {
      return {
        status: 'conflict',
        reason: `Unknown preparedId "${preparedId}".`,
        constructionRevision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [],
      }
    }

    // Fence 1: Active binding revision must match exactly
    if (handle.expectedActiveBindingRevision !== this.activeBindingRevision) {
      return {
        status: 'conflict',
        reason: `Active binding advanced from ${handle.expectedActiveBindingRevision} to ${this.activeBindingRevision}.`,
        constructionRevision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [],
      }
    }

    // Inspect any concurrent human edits made between expectedConstructionRevision and now
    const concurrentTouched = new Set<string>()
    for (let r = handle.expectedConstructionRevision + 1; r <= this._revision; r++) {
      const set = this.editedNodesByRevision.get(r)
      if (set) for (const id of set) concurrentTouched.add(id)
    }

    const extensionTargets = new Set<string>(handle.plan.touchedNodeIds ?? [])
    for (const n of handle.plan.addNodes ?? []) extensionTargets.add(n.id)

    const overlapping = [...concurrentTouched].filter((id) => extensionTargets.has(id))
    if (overlapping.length > 0) {
      return {
        status: 'conflict',
        reason: `Concurrent edit conflict on node(s): ${overlapping.join(', ')}.`,
        constructionRevision: this._revision,
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [...concurrentTouched],
      }
    }

    // Advance active binding coordinator cleanly (rebased onto current revision when non-conflicting)
    const livePrep =
      handle.expectedConstructionRevision === this._revision
        ? handle.preparedId
        : this.activation.prepare(
            {
              kind: 'observer-build',
              slot: handle.plan.operator?.opType ?? 'graph-extension',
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
        activeBindingRevision: this.activeBindingRevision,
        preservedConcurrentEdits: [...concurrentTouched],
      }
    }

    // Apply the prepared plan while preserving ALL live state, timeline time, and concurrent unrelated edits!
    this.pushUndo(`Activate extension ${handle.plan.operator?.opType ?? preparedId}`)
    if (handle.plan.operator) {
      this.installAuthoredOperator(handle.plan.operator, false)
    }
    for (const node of handle.plan.addNodes ?? []) {
      this.nodes.set(node.id, structuredClone(node))
    }
    for (const eid of handle.plan.removeEdgeIds ?? []) {
      this.edges.delete(eid)
    }
    if (handle.plan.rewireTarget) {
      const rw = handle.plan.rewireTarget
      const orig = this.edges.get(rw.existingEdgeId)
      if (orig) {
        this.edges.delete(rw.existingEdgeId)
        this.edges.set(`${rw.existingEdgeId}:in`, {
          id: `${rw.existingEdgeId}:in`,
          fromNode: orig.fromNode,
          fromPort: orig.fromPort,
          toNode: rw.insertNodeId,
          toPort: rw.inPort,
        })
        this.edges.set(`${rw.existingEdgeId}:out`, {
          id: `${rw.existingEdgeId}:out`,
          fromNode: rw.insertNodeId,
          fromPort: rw.outPort,
          toNode: orig.toNode,
          toPort: orig.toPort,
        })
      }
    }
    for (const edge of handle.plan.addEdges ?? []) {
      for (const [id, existing] of this.edges) {
        if (existing.toNode === edge.toNode && existing.toPort === edge.toPort) {
          this.edges.delete(id)
        }
      }
      this.edges.set(edge.id, { ...edge })
    }

    this.preparedPlans.delete(preparedId)
    this.bumpRevision([...extensionTargets])
    return {
      status: 'applied',
      constructionRevision: this._revision,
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

  /** Deterministically evaluate the entire operator graph at explicit `(time, seed)`. */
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

      // Gather upstream inputs strictly via live edges
      const inputs: Record<string, unknown> = {}
      for (const e of this.edges.values()) {
        if (e.toNode !== nodeId) continue
        const upstream = nodeOutputs.get(e.fromNode)
        if (upstream && Object.hasOwn(upstream, e.fromPort)) {
          inputs[e.toPort] = upstream[e.fromPort]
        }
      }

      if (node.bypass) {
        // Bypass passes through primary matching stream if present, else empty output
        const passThrough: Record<string, unknown> = {}
        if (inputs.geometry !== undefined) passThrough.geometry = inputs.geometry
        else if (inputs.scene !== undefined) passThrough.output = { kind: 'composite', scene: inputs.scene, assetId: null, opacity: 0, mode: 'crossfade', feather: 0.1 }
        nodeOutputs.set(nodeId, passThrough)
        traces.push({
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: true,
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

      try {
        const mergedParams = { ...def.defaultParams, ...node.params }
        const ctx = createOperatorContext({ time: timing, seed, nodeId })
        const out = def.evaluate(inputs, mergedParams, ctx)
        nodeOutputs.set(nodeId, out)
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : 0) - t0
        const { summary, preview } = summarizeNodeOutput(out)
        traces.push({
          nodeId,
          opType: node.opType,
          family: node.family,
          label: node.label,
          bypassed: false,
          durationMs: Number(elapsed.toFixed(3)),
          outputKeys: Object.keys(out),
          summary,
          preview,
        })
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

  /** Export the full durable editable procedural package (source, assets, params, components). */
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
    }
  }

  /**
   * Adopt live simulation/procedural state exported from an active frame into
   * this replacement world before atomic standby swap.
   *
   * Preserves:
   * - live timeline (`currentTime`, `playing`, `seed`),
   * - live user-edited node parameters & bypass flags merged onto matching nodes
   *   (keeping any newly authored parameters or nodes added in the replacement),
   * - dynamically installed runtime nodes, authored operators, reusable
   *   components, and assets (validating acyclicity before committing).
   *
   * Refuses incompatible schemas or cyclic/broken graphs without mutating live state.
   */
  adoptHandoff(
    snapshot: { schema?: unknown; payload?: unknown } | ProceduralHandoffSnapshot,
  ): ProceduralHandoffAdoption {
    const schema = (snapshot as { schema?: unknown } | null)?.schema
    if (schema !== 'theorem.procedural-handoff/1') {
      return {
        ok: false,
        reason: `Incompatible procedural handoff schema "${String(schema)}"; expected "theorem.procedural-handoff/1".`,
      }
    }
    const rawPkg =
      'package' in snapshot && snapshot.package
        ? snapshot.package
        : (snapshot as { payload?: { package?: unknown } }).payload?.package
    if (!rawPkg || typeof rawPkg !== 'object') {
      return {
        ok: false,
        reason: 'Procedural handoff payload is missing its ProceduralPackage.',
      }
    }
    const pkg = rawPkg as ProceduralPackage
    if (pkg.schema !== 'theorem.procedural-package/1') {
      return {
        ok: false,
        reason: `Incompatible procedural package schema "${String((pkg as { schema?: unknown }).schema)}".`,
      }
    }
    if (!Array.isArray(pkg.nodes) || !Array.isArray(pkg.edges)) {
      return {
        ok: false,
        reason: 'Procedural handoff package has malformed nodes or edges.',
      }
    }

    // Validate authored operators & graph acyclicity on a candidate copy BEFORE mutating.
    const nextAuthored = new Map(this.authoredOps)
    const nextOperators = new Map(this.operators)
    for (const op of pkg.authoredOperators ?? []) {
      if (!nextAuthored.has(op.opType)) {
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
    }

    const nextNodes = new Map<string, ProceduralNodeSpec>()
    for (const [id, node] of this.nodes) {
      nextNodes.set(id, structuredClone(node))
    }
    const preservedNodeIds: Array<string> = []
    for (const incoming of pkg.nodes) {
      const existing = nextNodes.get(incoming.id)
      if (existing) {
        // Merge live runtime params onto replacement defaults so live human edits
        // (camera offsets, geometry params, shader/signal tuning) survive while
        // new params introduced by the replacement revision remain available.
        nextNodes.set(incoming.id, {
          ...existing,
          bypass: incoming.bypass ?? existing.bypass,
          params: {
            ...existing.params,
            ...structuredClone(incoming.params),
          },
        })
        preservedNodeIds.push(incoming.id)
      } else {
        // Preserve dynamically added runtime nodes (e.g. live agent extensions).
        nextNodes.set(incoming.id, structuredClone(incoming))
        preservedNodeIds.push(incoming.id)
      }
    }

    const nextEdges = new Map<string, ProceduralEdgeSpec>()
    for (const [id, edge] of this.edges) {
      nextEdges.set(id, { ...edge })
    }
    for (const incomingEdge of pkg.edges) {
      if (!nextNodes.has(incomingEdge.fromNode) || !nextNodes.has(incomingEdge.toNode)) {
        continue
      }
      if (!nextEdges.has(incomingEdge.id)) {
        // Adopt edges for runtime-added nodes without breaking existing target bindings.
        const targetAlreadyBound = [...nextEdges.values()].some(
          (e) => e.toNode === incomingEdge.toNode && e.toPort === incomingEdge.toPort,
        )
        if (!targetAlreadyBound) {
          nextEdges.set(incomingEdge.id, { ...incomingEdge })
        }
      }
    }

    // Check acyclicity on candidate graph before mutating `this`.
    const inDeg = new Map<string, number>()
    const adj = new Map<string, Array<string>>()
    for (const id of nextNodes.keys()) {
      inDeg.set(id, 0)
      adj.set(id, [])
    }
    for (const e of nextEdges.values()) {
      if (!nextNodes.has(e.fromNode) || !nextNodes.has(e.toNode)) continue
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
    if (visited !== nextNodes.size) {
      return {
        ok: false,
        reason: 'Refused procedural handoff: merged operator graph contains a cycle.',
      }
    }

    // Commit validated handoff state atomically.
    this.authoredOps.clear()
    for (const [k, v] of nextAuthored) this.authoredOps.set(k, v)
    this.operators.clear()
    for (const [k, v] of nextOperators) this.operators.set(k, v)
    this.nodes.clear()
    for (const [k, v] of nextNodes) this.nodes.set(k, v)
    this.edges.clear()
    for (const [k, v] of nextEdges) this.edges.set(k, v)

    for (const comp of pkg.reusableComponents ?? []) {
      if (!this.reusableComponents.has(comp.id)) {
        this.reusableComponents.set(comp.id, structuredClone(comp))
      }
    }
    for (const asset of pkg.assets ?? []) {
      if (!this.assets.has(asset.id)) {
        this.assets.set(asset.id, structuredClone(asset))
      }
    }

    if (pkg.timeline) {
      const duration = this.timeline.duration > 0 ? this.timeline.duration : pkg.timeline.duration
      const rawTime = Number.isFinite(pkg.timeline.currentTime)
        ? pkg.timeline.currentTime
        : this.timeline.currentTime
      this.timeline = {
        ...this.timeline,
        currentTime: this.timeline.continuous
          ? Math.max(0, rawTime)
          : Math.max(0, Math.min(duration, rawTime)),
        playing: Boolean(pkg.timeline.playing),
        seed: Number.isFinite(pkg.timeline.seed) ? pkg.timeline.seed : this.timeline.seed,
      }
    }

    this._revision = Math.max(this._revision, pkg.revision ?? 1)
    const bm = /^binding-(\d+)$/.exec(pkg.activeBindingRevision ?? '')
    if (bm && Number(bm[1]) > this._bindingBase) {
      this._bindingBase = Number(bm[1])
    }

    const evaluated = this.evaluateAt(this.timeline.currentTime, this.timeline.seed)
    this.notify()
    return {
      ok: true,
      adoptedSchema: 'theorem.procedural-handoff/1',
      revision: this._revision,
      stateDigest: evaluated.stateDigest,
      preservedNodeIds,
      summary: `Adopted rev ${this._revision} (${preservedNodeIds.length} nodes, t=${this.timeline.currentTime.toFixed(2)}s)`,
    }
  }

  /** Reopen a saved durable procedural package in a fresh process/session (LCR-08). */
  static fromPackage(pkg: ProceduralPackage): ProceduralWorld {
    if (pkg.schema !== 'theorem.procedural-package/1') {
      throw refuse('invalid-procedural-package', `Unsupported package schema: ${String((pkg as { schema?: unknown }).schema)}`)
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
      outputNodeId: pkg.outputNodeId,
    })
    world._revision = Math.max(1, pkg.revision)
    const bm = /^binding-(\d+)$/.exec(pkg.activeBindingRevision ?? '')
    if (bm && Number(bm[1]) > 1) {
      world._bindingBase = Number(bm[1])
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
    this.contributions.clear()
    this.presenters.clear()
    this.pendingContributions.clear()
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
