// SOURCING: Transactional two-phase block reuse catalog, immutable revision
// pinning, projection rebuild, extraction bridge, shared instances vs multiple
// placements, authorized override promotion, and fork lineage (`BS-012`..`BS-017`,
// carbon-reuse-contract.md §2.1-§2.4).
import { canonicalJson } from '@/lib/blocks/artifact-runtime'
import type { Construction } from '@/lib/blocks/sdk/construction'
import { sha256Hex } from '@/lib/customize/contracts'
import type {
  BundleSettingSpec,
  CustomizeArtifactBundle,
} from '@/lib/customize/contracts'
import {
  executeRevisionHeadless,
  validateCompositionGraph,
} from './executor'
import type { HeadlessExecuteOptions, RevisionResolver } from './executor'
import { assertCompatibleSchemaWrite } from './merge'
import { ReuseRefusalError } from './types'
import type {
  BlockControlSpec,
  BlockDefinitionRevision,
  BlockInstanceRecord,
  BlockMemberSpec,
  BlockPlacementRecord,
  BlockPortSpec,
  BlockSlotSpec,
  BlockWireEdge,
  CatalogProjectionEntry,
  CatalogProjectionState,
  CompositionGraphSpec,
  ExportedBlockOperation,
  HeadlessExecutionResult,
  PromotionAuthority,
  PromotionImpact,
  RemappedMemberState,
  StagedBlobRecord,
} from './types'

export interface BlockReuseStorageSnapshot {
  readonly schemaVersion: 1
  readonly catalogSeq: number
  readonly catalogRoot: string
  readonly blobs: Readonly<Record<string, StagedBlobRecord>>
  readonly revisionsByDef: Readonly<
    Record<string, Readonly<Record<string, BlockDefinitionRevision>>>
  >
  readonly latestRevisionByDef: Readonly<Record<string, string>>
  readonly instances: Readonly<Record<string, BlockInstanceRecord>>
  readonly placements: Readonly<Record<string, BlockPlacementRecord>>
  readonly projection: CatalogProjectionState
}

export interface BlockReuseStorageAdapter {
  save(snapshot: BlockReuseStorageSnapshot): void
  load(): BlockReuseStorageSnapshot | null
}

/** In-memory durable storage adapter for shutdown/reopen simulation tests. */
export function createMemoryReuseStorage(): BlockReuseStorageAdapter & {
  getRaw(): string | null
  clear(): void
} {
  let raw: string | null = null
  return {
    save(snapshot) {
      raw = JSON.stringify(snapshot)
    },
    load() {
      return raw ? (JSON.parse(raw) as BlockReuseStorageSnapshot) : null
    },
    getRaw() {
      return raw
    },
    clear() {
      raw = null
    },
  }
}

export function createLocalStorageReuseAdapter(
  storageKey = 'theorem:blocks:reuse:catalog:v1',
): BlockReuseStorageAdapter {
  return {
    save(snapshot) {
      if (typeof window === 'undefined' || !window.localStorage) return
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(snapshot))
      } catch {
        // Ignore quota errors in restricted browser modes
      }
    },
    load() {
      if (typeof window === 'undefined' || !window.localStorage) return null
      try {
        const raw = window.localStorage.getItem(storageKey)
        return raw ? (JSON.parse(raw) as BlockReuseStorageSnapshot) : null
      } catch {
        return null
      }
    },
  }
}

export interface InvocationReceipt {
  readonly instanceId: string
  readonly placementId?: string
  readonly definitionId: string
  readonly revisionId: string
  readonly operation: string
  readonly routedMemberIds: ReadonlyArray<string>
  readonly ownerInvocationCount: number
  readonly output: unknown
  readonly stateSnapshot: unknown
}

export class BlockReuseCatalog implements RevisionResolver {
  private catalogSeq = 0
  private catalogRoot = 'sha256:genesis'
  private readonly blobs = new Map<string, StagedBlobRecord>()
  private readonly revisionsByDef = new Map<
    string,
    Map<string, BlockDefinitionRevision>
  >()
  private readonly latestRevisionByDef = new Map<string, string>()
  private readonly instances = new Map<string, BlockInstanceRecord>()
  private readonly placements = new Map<string, BlockPlacementRecord>()
  private projection: CatalogProjectionState = {
    projectedAtRoot: 'sha256:genesis',
    projectedAtSeq: 0,
    entries: {},
  }

  private readonly instanceListeners = new Map<string, Set<() => void>>()
  private readonly placementListeners = new Map<string, Set<() => void>>()
  private readonly catalogListeners = new Set<() => void>()
  private readonly storage?: BlockReuseStorageAdapter

  constructor(options: { storage?: BlockReuseStorageAdapter } = {}) {
    this.storage = options.storage
    if (this.storage) {
      const restored = this.storage.load()
      if (restored) {
        this.hydrate(restored)
      }
    }
  }

  get seq(): number {
    return this.catalogSeq
  }

  get root(): string {
    return this.catalogRoot
  }

  get projectionState(): CatalogProjectionState {
    return structuredClone(this.projection)
  }

  /** Exact count of active listeners across instances, placements, and catalog (`BS-014`, `BS-016`). */
  activeSubscriptionCount(): number {
    let total = this.catalogListeners.size
    for (const set of this.instanceListeners.values()) total += set.size
    for (const set of this.placementListeners.values()) total += set.size
    return total
  }

  placementSubscriptionCount(placementId: string): number {
    return this.placementListeners.get(placementId)?.size ?? 0
  }

  instanceSubscriptionCount(instanceId: string): number {
    return this.instanceListeners.get(instanceId)?.size ?? 0
  }

  subscribeCatalog(listener: () => void): () => void {
    this.catalogListeners.add(listener)
    return () => {
      this.catalogListeners.delete(listener)
    }
  }

  subscribeInstance(instanceId: string, listener: () => void): () => void {
    let set = this.instanceListeners.get(instanceId)
    if (!set) {
      set = new Set()
      this.instanceListeners.set(instanceId, set)
    }
    set.add(listener)
    return () => {
      const cur = this.instanceListeners.get(instanceId)
      if (!cur) return
      cur.delete(listener)
      if (cur.size === 0) this.instanceListeners.delete(instanceId)
    }
  }

  subscribePlacement(placementId: string, listener: () => void): () => void {
    let set = this.placementListeners.get(placementId)
    if (!set) {
      set = new Set()
      this.placementListeners.set(placementId, set)
    }
    set.add(listener)
    return () => {
      const cur = this.placementListeners.get(placementId)
      if (!cur) return
      cur.delete(listener)
      if (cur.size === 0) this.placementListeners.delete(placementId)
    }
  }

  private notifyInstance(instanceId: string): void {
    for (const cb of this.instanceListeners.get(instanceId) ?? []) cb()
    for (const placement of this.placements.values()) {
      if (placement.instanceId === instanceId) {
        for (const cb of this.placementListeners.get(placement.placementId) ?? []) {
          cb()
        }
      }
    }
    for (const cb of this.catalogListeners) cb()
  }

  private notifyPlacement(placementId: string): void {
    for (const cb of this.placementListeners.get(placementId) ?? []) cb()
    for (const cb of this.catalogListeners) cb()
  }

  private notifyCatalog(): void {
    for (const cb of this.catalogListeners) cb()
  }

  // ── Phase 1: Content-Addressed Immutable Blob Staging (`BS-017`) ─────────

  async stageBlob(content: string): Promise<StagedBlobRecord> {
    const bytes = new TextEncoder().encode(content)
    const digest = `sha256:${await sha256Hex(content)}`
    const record: StagedBlobRecord = {
      digest,
      byteLength: bytes.byteLength,
      content,
      stagedAt: new Date().toISOString(),
    }
    this.blobs.set(digest, record)
    this.persist()
    return record
  }

  getBlob(digest: string): StagedBlobRecord | undefined {
    const rec = this.blobs.get(digest)
    return rec ? structuredClone(rec) : undefined
  }

  async verifyBlobsPresent(digests: ReadonlyArray<string>): Promise<void> {
    for (const digest of digests) {
      const blob = this.blobs.get(digest)
      if (!blob) {
        throw new ReuseRefusalError(
          'missing_staged_blob',
          `Cannot commit catalog revision: required blob "${digest}" is not staged.`,
          { digest },
        )
      }
      const recomputed = `sha256:${await sha256Hex(blob.content)}`
      if (recomputed !== digest) {
        throw new ReuseRefusalError(
          'blob_digest_mismatch',
          `Staged blob "${digest}" failed SHA-256 verification (got "${recomputed}").`,
          { expected: digest, actual: recomputed },
        )
      }
    }
  }

  // ── Phase 2: Atomic Catalog Revision Commit (`BS-013`, `BS-017`) ─────────

  async commitRevision(
    revision: BlockDefinitionRevision,
    options: {
      readonly expectedRevision?: string | null
      readonly injectFaultBeforeCatalogCommit?: boolean
      readonly skipProjectionUpdate?: boolean
    } = {},
  ): Promise<BlockDefinitionRevision> {
    // Stage any inline files or value as content-addressed blobs in Phase 1
    const requiredDigests = new Set<string>(revision.artifactDigests)
    if (revision.files && Object.keys(revision.files).length > 0) {
      const canonicalFiles = canonicalJson(revision.files)
      const blob = await this.stageBlob(canonicalFiles)
      requiredDigests.add(blob.digest)
    } else if (revision.kind === 'value' && revision.value !== undefined) {
      const canonicalVal = canonicalJson(revision.value)
      const blob = await this.stageBlob(canonicalVal)
      requiredDigests.add(blob.digest)
    }

    // Verify all referenced blobs exist & pass SHA-256 verification BEFORE catalog commit
    await this.verifyBlobsPresent([...requiredDigests])

    // CAS basis check if expectedRevision is provided
    const currentHead = this.latestRevisionByDef.get(revision.definitionId) ?? null
    if (
      options.expectedRevision !== undefined &&
      options.expectedRevision !== null &&
      currentHead !== null &&
      currentHead !== options.expectedRevision
    ) {
      const candidatePayload = revision.files
        ? canonicalJson(revision.files)
        : canonicalJson(revision.value ?? null)
      const candidateBlob = await this.stageBlob(candidatePayload)
      throw new ReuseRefusalError(
        'stale_basis_conflict',
        `Stale import basis for "${revision.definitionId}": expected "${options.expectedRevision}" but head is "${currentHead}".`,
        {
          definitionId: revision.definitionId,
          currentRevision: currentHead,
          baseRevision: options.expectedRevision,
          preservedCandidateDigest: candidateBlob.digest,
          preservedCandidateFiles: revision.files
            ? structuredClone(revision.files)
            : undefined,
        },
      )
    }

    // Validate composition graph before publishing
    if (revision.compositionGraph) {
      const check = validateCompositionGraph(revision.compositionGraph, this)
      if (!check.ok) {
        throw check.error!
      }
    }

    // Fault injection between Phase 1 (blob staging) and Phase 2 (catalog commit)
    if (options.injectFaultBeforeCatalogCommit) {
      throw new ReuseRefusalError(
        'catalog_commit_fault',
        `Injected fault between asset staging and catalog commit for ${revision.definitionId}@${revision.revisionId}. Prior accepted revision remains intact.`,
        {
          definitionId: revision.definitionId,
          revisionId: revision.revisionId,
          stagedDigests: [...requiredDigests],
          priorAcceptedRevision: currentHead,
        },
      )
    }

    const committed: BlockDefinitionRevision = {
      ...structuredClone(revision),
      artifactDigests: [...requiredDigests],
    }

    let defRevs = this.revisionsByDef.get(committed.definitionId)
    if (!defRevs) {
      defRevs = new Map()
      this.revisionsByDef.set(committed.definitionId, defRevs)
    }
    defRevs.set(committed.revisionId, committed)
    this.latestRevisionByDef.set(committed.definitionId, committed.revisionId)

    await this.advanceCatalogRoot()

    if (!options.skipProjectionUpdate) {
      this.rebuildProjections()
    } else {
      this.persist()
    }

    this.notifyCatalog()
    return structuredClone(committed)
  }

  private async advanceCatalogRoot(): Promise<void> {
    this.catalogSeq += 1
    const headSummary = Object.fromEntries(
      [...this.latestRevisionByDef.entries()].sort(([a], [b]) =>
        a.localeCompare(b),
      ),
    )
    this.catalogRoot = `sha256:${await sha256Hex(
      canonicalJson({ seq: this.catalogSeq, heads: headSummary }),
    )}`
  }

  getRevision(
    definitionId: string,
    revisionId: string,
  ): BlockDefinitionRevision | undefined {
    const found = this.revisionsByDef.get(definitionId)?.get(revisionId)
    return found ? structuredClone(found) : undefined
  }

  getLatestRevision(definitionId: string): BlockDefinitionRevision | undefined {
    const revId = this.latestRevisionByDef.get(definitionId)
    if (!revId) return undefined
    return this.getRevision(definitionId, revId)
  }

  listDefinitions(): Array<BlockDefinitionRevision> {
    const out: Array<BlockDefinitionRevision> = []
    for (const [defId, revId] of this.latestRevisionByDef.entries()) {
      const rev = this.revisionsByDef.get(defId)?.get(revId)
      if (rev) out.push(structuredClone(rev))
    }
    return out
  }

  listRevisions(definitionId: string): Array<BlockDefinitionRevision> {
    const map = this.revisionsByDef.get(definitionId)
    if (!map) return []
    return [...map.values()].map((r) => structuredClone(r))
  }

  // ── Derived Projections & Deterministic Rebuild (`BS-017`) ───────────────

  /** Intentionally lags/corrupts the derived projection for BS-017 negative testing. */
  simulateProjectionLag(staleRoot = 'sha256:stale-lagging-projection'): void {
    this.projection = {
      ...this.projection,
      projectedAtRoot: staleRoot,
      projectedAtSeq: Math.max(0, this.catalogSeq - 1),
    }
    this.persist()
  }

  /**
   * Selects a definition from the derived projection — strictly refuses stale
   * projections (`stale_projection`) until `rebuildProjections()` brings them
   * up to the accepted catalog root.
   */
  selectFromProjection(definitionId: string): CatalogProjectionEntry {
    if (
      this.projection.projectedAtRoot !== this.catalogRoot ||
      this.projection.projectedAtSeq !== this.catalogSeq
    ) {
      throw new ReuseRefusalError(
        'stale_projection',
        `Derived projection is stale (projectedAtSeq=${this.projection.projectedAtSeq}, catalogSeq=${this.catalogSeq}). Rebuild projections from accepted catalog records first.`,
        {
          projectedAtRoot: this.projection.projectedAtRoot,
          catalogRoot: this.catalogRoot,
          projectedAtSeq: this.projection.projectedAtSeq,
          catalogSeq: this.catalogSeq,
        },
      )
    }
    const entry = this.projection.entries[definitionId]
    if (!entry) {
      throw new ReuseRefusalError(
        'unknown_definition',
        `Definition "${definitionId}" is not present in the rebuilt projection.`,
        { definitionId },
      )
    }
    return structuredClone(entry)
  }

  /** Deterministically rebuilds the entire search/lineage/dependents projection from accepted catalog records. */
  rebuildProjections(): CatalogProjectionState {
    const entries: Record<string, CatalogProjectionEntry> = {}
    for (const [defId, latestRevId] of this.latestRevisionByDef.entries()) {
      const rev = this.revisionsByDef.get(defId)?.get(latestRevId)
      if (!rev) continue

      const dependentInstances = [...this.instances.values()]
        .filter((inst) => inst.definitionId === defId)
        .map((inst) => inst.instanceId)
        .sort()

      const dependentDefinitions: Array<string> = []
      for (const [otherDefId, otherRevId] of this.latestRevisionByDef.entries()) {
        if (otherDefId === defId) continue
        const otherRev = this.revisionsByDef.get(otherDefId)?.get(otherRevId)
        if (!otherRev) continue
        const usesAsMember = otherRev.members.some(
          (m) => m.definitionId === defId,
        )
        const usesInGraph = otherRev.compositionGraph?.nodes.some(
          (n) => n.definitionId === defId,
        )
        if (usesAsMember || usesInGraph) {
          dependentDefinitions.push(otherDefId)
        }
      }

      entries[defId] = {
        definitionId: defId,
        latestRevisionId: latestRevId,
        lineageRootId: rev.lineageRootId,
        forkedFrom: rev.forkedFrom ? { ...rev.forkedFrom } : null,
        kind: rev.kind,
        executable: rev.executable,
        operations: rev.operations.map((o) => o.name),
        dependentInstances,
        dependentDefinitions: dependentDefinitions.sort(),
      }
    }

    this.projection = {
      projectedAtRoot: this.catalogRoot,
      projectedAtSeq: this.catalogSeq,
      entries,
    }
    this.persist()
    return structuredClone(this.projection)
  }

  // ── Block Extraction Bridges (`BS-012`) ──────────────────────────────────

  /**
   * Extracts a V1 `CustomizeArtifactBundle` (controls, sealed state, typed
   * settings such as `otherLabel`, interior wires, and exported operations such
   * as `refresh` / `group`) into a reusable `BlockDefinitionRevision`.
   */
  async extractFromCustomizeBundle(input: {
    readonly bundle: CustomizeArtifactBundle
    readonly definitionId?: string
    readonly version?: string
    readonly settingsOverrides?: Readonly<Record<string, unknown>>
    readonly exportedOperations?: ReadonlyArray<string>
    readonly interiorWires?: ReadonlyArray<BlockWireEdge>
    readonly slotsSchema?: ReadonlyArray<BlockSlotSpec>
    readonly initialState?: unknown
  }): Promise<BlockDefinitionRevision> {
    const defId = input.definitionId ?? `block.${input.bundle.moduleId}`
    const version = input.version ?? input.bundle.version
    const defaults: Record<string, unknown> = {}
    for (const spec of input.bundle.settingsSchema) {
      if (spec.default !== undefined) defaults[spec.name] = spec.default
    }
    if (input.settingsOverrides) {
      Object.assign(defaults, input.settingsOverrides)
    }

    const exportFn = input.bundle.exportFunction ?? 'groupChanges'
    const opNames = input.exportedOperations?.length
      ? [...input.exportedOperations]
      : Array.from(
          new Set([
            'refresh',
            exportFn,
            ...input.bundle.declaredOperations.filter(
              (op) => op === 'refresh' || op === exportFn,
            ),
          ]),
        )

    const operations: Array<ExportedBlockOperation> = opNames.map((name) => ({
      name,
      exportName: exportFn,
      memberId: 'grouper',
      memberOperation: name === 'refresh' ? exportFn : name,
      effects: ['pure'],
      verified: true,
    }))

    const controls: Array<BlockControlSpec> = [
      ...input.bundle.settingsSchema.map((spec) => ({
        controlId: `ctrl:${spec.name}`,
        label: spec.label,
        kind: spec.kind,
        settingName: spec.name,
      })),
      ...operations.map((op) => ({
        controlId: `action:${op.name}`,
        label: op.name === 'refresh' ? 'Refresh' : op.name,
        kind: 'action' as const,
        operationName: op.name,
      })),
    ]

    const digestSuffix = input.bundle.artifactDigest
      .replace(/^sha256:/, '')
      .slice(0, 12)
    const existingCount = this.listRevisions(defId).length
    const revisionId = `rev-${existingCount + 1}-${digestSuffix}`

    const members: Array<BlockMemberSpec> = [
      {
        memberId: 'controls',
        definitionId: `${defId}.controls`,
        revisionId,
        initialSettings: structuredClone(defaults),
        initialState: {
          controls: controls.map((c) => c.controlId),
          settings: structuredClone(defaults),
        },
      },
      {
        memberId: 'grouper',
        definitionId: `${defId}.grouper`,
        revisionId,
        initialState:
          input.initialState !== undefined
            ? structuredClone(input.initialState)
            : { lastGrouped: null, refreshCount: 0 },
      },
    ]

    const interiorWires: Array<BlockWireEdge> =
      input.interiorWires && input.interiorWires.length > 0
        ? structuredClone([...input.interiorWires])
        : [
            {
              id: 'wire:controls->grouper',
              fromNodeId: 'controls',
              fromPort: 'settings',
              toNodeId: 'grouper',
              toPort: 'settings',
            },
          ]

    const ports: Array<BlockPortSpec> = [
      { id: 'records', direction: 'in', valueType: 'json', required: true },
      { id: 'groups', direction: 'out', valueType: 'json' },
    ]

    const slotsSchema: Array<BlockSlotSpec> = input.slotsSchema
      ? structuredClone([...input.slotsSchema])
      : [
          {
            slotId: 'headerExtra',
            label: 'Header accessory',
            required: false,
            maxItems: 1,
          },
        ]

    const rev: BlockDefinitionRevision = {
      definitionId: defId,
      revisionId,
      version,
      lineageRootId: this.getLatestRevision(defId)?.lineageRootId ?? defId,
      forkedFrom: null,
      kind: 'visual_component',
      schemaVersion: 1,
      settingsSchema: structuredClone([...input.bundle.settingsSchema]),
      slotsSchema,
      operations,
      ports,
      interiorWires,
      members,
      controls,
      artifactDigests: [],
      defaults,
      entryPoint: input.bundle.entryPoint,
      exportFunction: exportFn,
      files: structuredClone(input.bundle.files),
      runtime: 'quickjs',
      compatibleTargets: ['headless', 'web'],
      executable: true,
      unusableReason: null,
      createdAt: new Date().toISOString(),
    }

    return this.commitRevision(rev)
  }

  /**
   * Bridges an extracted definition from `@theorem/sdk` `Construction` into the
   * reusable block catalog, preserving sealed member states, interior wires,
   * settings, and exported member operations.
   */
  async extractFromConstruction(input: {
    readonly construction: Construction
    readonly extractedDefinitionId: string
    readonly slotsSchema?: ReadonlyArray<BlockSlotSpec>
  }): Promise<BlockDefinitionRevision> {
    const declaration = input.construction
      .extracted()
      .find((d) => d.id === input.extractedDefinitionId)
    if (!declaration) {
      throw new ReuseRefusalError(
        'unknown_definition',
        `Construction has no extracted definition "${input.extractedDefinitionId}".`,
        { extractedDefinitionId: input.extractedDefinitionId },
      )
    }

    const defaults: Record<string, unknown> = {}
    const settingsSchema: Array<BundleSettingSpec> = []
    for (const s of declaration.settings ?? []) {
      const defaultVal =
        typeof s.default === 'string' ||
        typeof s.default === 'number' ||
        typeof s.default === 'boolean'
          ? s.default
          : undefined
      settingsSchema.push({
        name: s.name,
        label: s.label ?? s.name,
        kind: s.kind,
        ...(defaultVal !== undefined ? { default: defaultVal } : {}),
      })
      if (s.default !== undefined) defaults[s.name] = s.default
    }

    const members: Array<BlockMemberSpec> = declaration.members.map((m) => ({
      memberId: m.id,
      definitionId: m.definition.id,
      revisionId: m.definition.version,
      initialState: input.construction.object(m.id)?.state ?? null,
    }))

    const interiorWires: Array<BlockWireEdge> = (
      declaration.interiorWires ?? []
    ).map((w) => ({
      id: w.id,
      fromNodeId: w.from.object.id,
      fromPort: w.from.port,
      toNodeId: w.to.object.id,
      toPort: w.to.port,
      ...(w.delay?.modelTicks ? { delaySteps: w.delay.modelTicks } : {}),
      ...(w.converter ? { converter: w.converter } : {}),
    }))

    const operations: Array<ExportedBlockOperation> = (
      declaration.operations ?? []
    ).map((op) => ({
      name: op.name,
      memberId: op.memberId,
      memberOperation: op.memberOperation,
      verified: true,
    }))

    const ports: Array<BlockPortSpec> = declaration.ports.map((p) => ({
      id: p.id,
      direction: p.direction,
      valueType: p.scalar?.valueType ?? p.dtype ?? 'json',
      ...(p.unit ? { unit: p.unit } : {}),
      shapeId: p.shapeId,
    }))

    const revDigest = (
      await sha256Hex(canonicalJson(declaration))
    ).slice(0, 12)
    const rev: BlockDefinitionRevision = {
      definitionId: declaration.id,
      revisionId: `rev-${declaration.version}-${revDigest}`,
      version: declaration.version,
      lineageRootId: declaration.id,
      forkedFrom: null,
      kind: 'visual_component',
      schemaVersion: 1,
      settingsSchema,
      slotsSchema: input.slotsSchema ? structuredClone([...input.slotsSchema]) : [],
      operations,
      ports,
      interiorWires,
      members,
      artifactDigests: [],
      defaults,
      compatibleTargets: ['headless', 'web'],
      executable: true,
      unusableReason: null,
      createdAt: new Date().toISOString(),
    }

    return this.commitRevision(rev)
  }

  // ── Composition Definition Registration (`BS-013`, `BS-016`) ─────────────

  async registerComposition(input: {
    readonly definitionId: string
    readonly version?: string
    readonly graph: CompositionGraphSpec
    readonly ports?: ReadonlyArray<BlockPortSpec>
    readonly settingsSchema?: ReadonlyArray<BundleSettingSpec>
    readonly defaults?: Readonly<Record<string, unknown>>
    readonly expectedRevision?: string | null
  }): Promise<BlockDefinitionRevision> {
    const check = validateCompositionGraph(input.graph, this)
    if (!check.ok) {
      throw check.error!
    }
    const existingCount = this.listRevisions(input.definitionId).length
    const digest = (await sha256Hex(canonicalJson(input.graph))).slice(0, 12)
    const revisionId = `rev-${existingCount + 1}-${digest}`

    const rev: BlockDefinitionRevision = {
      definitionId: input.definitionId,
      revisionId,
      version: input.version ?? `${existingCount + 1}.0.0`,
      lineageRootId:
        this.getLatestRevision(input.definitionId)?.lineageRootId ??
        input.definitionId,
      forkedFrom: null,
      kind: 'headless_function',
      schemaVersion: 1,
      settingsSchema: structuredClone([...(input.settingsSchema ?? [])]),
      slotsSchema: [],
      operations: [
        {
          name: input.graph.exportedOperation,
          exportName: input.graph.exportedOperation,
          verified: true,
        },
      ],
      ports: structuredClone(
        [
          ...(input.ports ?? [
            { id: 'input', direction: 'in' as const, valueType: 'json' },
            { id: 'output', direction: 'out' as const, valueType: 'json' },
          ]),
        ],
      ),
      interiorWires: structuredClone([...input.graph.edges]),
      members: input.graph.nodes.map((n) => ({
        memberId: n.nodeId,
        definitionId: n.definitionId,
        revisionId: n.revisionId,
        ...(n.settings ? { initialSettings: structuredClone(n.settings) } : {}),
      })),
      artifactDigests: [],
      defaults: structuredClone(input.defaults ?? {}),
      runtime: 'quickjs',
      compatibleTargets: ['headless', 'web'],
      executable: true,
      unusableReason: null,
      compositionGraph: structuredClone(input.graph),
      createdAt: new Date().toISOString(),
    }

    return this.commitRevision(rev, {
      expectedRevision: input.expectedRevision,
    })
  }

  // ── First-Class Instance vs Placement Runtime (`BS-012`, `BS-014`) ───────

  createInstance(input: {
    readonly instanceId: string
    readonly definitionId: string
    readonly revisionId?: string
    readonly followPolicy?: 'pinned' | 'compatible'
    readonly settingsOverrides?: Readonly<Record<string, unknown>>
    readonly filledSlots?: Readonly<
      Record<string, { readonly childInstanceId: string }>
    >
    readonly initialState?: unknown
    readonly owner?: string
    readonly scope?: string
  }): BlockInstanceRecord {
    const rev = input.revisionId
      ? this.getRevision(input.definitionId, input.revisionId)
      : this.getLatestRevision(input.definitionId)
    if (!rev) {
      throw new ReuseRefusalError(
        'unknown_revision',
        `Cannot instantiate ${input.definitionId}@${input.revisionId ?? 'latest'}: revision not found.`,
        { definitionId: input.definitionId, revisionId: input.revisionId },
      )
    }

    // Remap internal member IDs per outer instance (`${outerInstanceId}::${memberId}`)
    const memberInstances: Record<string, RemappedMemberState> = {}
    for (const member of rev.members) {
      memberInstances[member.memberId] = {
        remappedId: `${input.instanceId}::${member.memberId}`,
        memberId: member.memberId,
        definitionId: member.definitionId,
        revisionId: member.revisionId,
        state: structuredClone(member.initialState ?? null),
      }
    }

    const record: BlockInstanceRecord = {
      instanceId: input.instanceId,
      definitionId: rev.definitionId,
      revisionPin: {
        definitionId: rev.definitionId,
        revisionId: rev.revisionId,
        followPolicy: input.followPolicy ?? 'compatible',
      },
      settingsOverrides: structuredClone(input.settingsOverrides ?? {}),
      filledSlots: structuredClone(input.filledSlots ?? {}),
      stateSlotId: `state:${input.instanceId}`,
      stateSnapshot:
        input.initialState !== undefined
          ? structuredClone(input.initialState)
          : {
              lastOutput: null,
              lastOperation: null,
              refreshCount: 0,
            },
      memberInstances,
      owner: input.owner ?? 'local',
      scope: input.scope ?? 'instance',
      invocationCount: 0,
      revision: 1,
    }

    this.instances.set(record.instanceId, record)
    this.rebuildProjections()
    this.notifyInstance(record.instanceId)
    return structuredClone(record)
  }

  getInstance(instanceId: string): BlockInstanceRecord | undefined {
    const inst = this.instances.get(instanceId)
    return inst ? structuredClone(inst) : undefined
  }

  listInstances(): Array<BlockInstanceRecord> {
    return [...this.instances.values()].map((i) => structuredClone(i))
  }

  /** Resolves effective settings for an instance: definition defaults + instance overrides. */
  getEffectiveSettings(instanceId: string): Record<string, unknown> {
    const inst = this.instances.get(instanceId)
    if (!inst) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Instance "${instanceId}" does not exist.`,
        { instanceId },
      )
    }
    const rev = this.resolveEffectiveRevision(inst)
    return {
      ...structuredClone(rev.defaults),
      ...structuredClone(inst.settingsOverrides),
    }
  }

  resolveEffectiveRevision(
    instance: BlockInstanceRecord,
  ): BlockDefinitionRevision {
    const rev =
      instance.revisionPin.followPolicy === 'compatible'
        ? this.getLatestRevision(instance.definitionId) ??
          this.getRevision(
            instance.revisionPin.definitionId,
            instance.revisionPin.revisionId,
          )
        : this.getRevision(
            instance.revisionPin.definitionId,
            instance.revisionPin.revisionId,
          )
    if (!rev) {
      throw new ReuseRefusalError(
        'unknown_revision',
        `Unable to resolve revision for instance "${instance.instanceId}".`,
        { instanceId: instance.instanceId, pin: instance.revisionPin },
      )
    }
    return rev
  }

  setInstanceSettings(
    instanceId: string,
    patch: Readonly<Record<string, unknown>>,
    options: { readonly viewSchemaVersion?: number } = {},
  ): BlockInstanceRecord {
    const inst = this.instances.get(instanceId)
    if (!inst) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Instance "${instanceId}" does not exist.`,
        { instanceId },
      )
    }
    const rev = this.resolveEffectiveRevision(inst)
    if (options.viewSchemaVersion !== undefined) {
      assertCompatibleSchemaWrite(
        options.viewSchemaVersion,
        rev.schemaVersion,
        `setInstanceSettings(${instanceId})`,
      )
    }
    const updated: BlockInstanceRecord = {
      ...inst,
      settingsOverrides: {
        ...inst.settingsOverrides,
        ...structuredClone(patch),
      },
      revision: inst.revision + 1,
    }
    this.instances.set(instanceId, updated)
    this.persist()
    this.notifyInstance(instanceId)
    return structuredClone(updated)
  }

  fillInstanceSlot(
    instanceId: string,
    slotId: string,
    childInstanceId: string,
  ): BlockInstanceRecord {
    const inst = this.instances.get(instanceId)
    if (!inst) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Instance "${instanceId}" does not exist.`,
        { instanceId },
      )
    }
    const updated: BlockInstanceRecord = {
      ...inst,
      filledSlots: {
        ...inst.filledSlots,
        [slotId]: { childInstanceId },
      },
      revision: inst.revision + 1,
    }
    this.instances.set(instanceId, updated)
    this.persist()
    this.notifyInstance(instanceId)
    return structuredClone(updated)
  }

  /**
   * Invokes an exported operation on `instanceId` (optionally originating from
   * `placementId`). Routes through the instance's single owner **exactly once**,
   * using its remapped member IDs (`${instanceId}::${memberId}`), updates its
   * persisted state snapshot, and notifies ALL placements observing `instanceId`
   * without touching any other instance.
   */
  async invokeInstanceOperation(
    instanceId: string,
    operationName: string,
    input: unknown,
    options: HeadlessExecuteOptions & { readonly placementId?: string } = {},
  ): Promise<InvocationReceipt> {
    const inst = this.instances.get(instanceId)
    if (!inst) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Instance "${instanceId}" does not exist.`,
        { instanceId },
      )
    }
    const rev = this.resolveEffectiveRevision(inst)
    const opDecl = rev.operations.find((o) => o.name === operationName)
    if (!opDecl && operationName !== rev.exportFunction) {
      throw new ReuseRefusalError(
        'unknown_operation',
        `Definition ${rev.definitionId}@${rev.revisionId} does not expose operation "${operationName}".`,
        {
          definitionId: rev.definitionId,
          revisionId: rev.revisionId,
          operationName,
        },
      )
    }

    const effectiveSettings = this.getEffectiveSettings(instanceId)
    const routedMemberIds = opDecl?.memberId
      ? [
          inst.memberInstances[opDecl.memberId]?.remappedId ??
            `${instanceId}::${opDecl.memberId}`,
        ]
      : Object.values(inst.memberInstances).map((m) => m.remappedId)

    const execRes = await executeRevisionHeadless(
      this,
      { definitionId: rev.definitionId, revisionId: rev.revisionId },
      input,
      {
        ...options,
        operationName,
        operationId: `inst:${instanceId}:${operationName}:${inst.invocationCount + 1}`,
        settings: { ...effectiveSettings, ...(options.settings ?? {}) },
      },
    )

    // Re-read current instance after async QuickJS execution to avoid clobbering concurrent slot/setting updates
    const latestInst = this.instances.get(instanceId) ?? inst
    const prevSnapshot =
      latestInst.stateSnapshot && typeof latestInst.stateSnapshot === 'object'
        ? (latestInst.stateSnapshot as Record<string, unknown>)
        : {}

    const nextMemberInstances = structuredClone(
      latestInst.memberInstances,
    ) as Record<string, RemappedMemberState>
    if (opDecl?.memberId && nextMemberInstances[opDecl.memberId]) {
      const m = nextMemberInstances[opDecl.memberId]!
      nextMemberInstances[opDecl.memberId] = {
        ...m,
        state: {
          lastOutput: execRes.output,
          lastOperation: operationName,
          invocations: latestInst.invocationCount + 1,
        },
      }
    }

    const nextSnapshot = {
      ...prevSnapshot,
      lastOutput: execRes.output,
      lastOperation: operationName,
      lastSettings: effectiveSettings,
      refreshCount:
        typeof prevSnapshot.refreshCount === 'number'
          ? prevSnapshot.refreshCount + 1
          : 1,
      routedMemberIds,
    }

    const updated: BlockInstanceRecord = {
      ...latestInst,
      stateSnapshot: nextSnapshot,
      memberInstances: nextMemberInstances,
      invocationCount: latestInst.invocationCount + 1,
      revision: latestInst.revision + 1,
    }

    this.instances.set(instanceId, updated)
    this.persist()
    this.notifyInstance(instanceId)

    return {
      instanceId,
      ...(options.placementId ? { placementId: options.placementId } : {}),
      definitionId: rev.definitionId,
      revisionId: rev.revisionId,
      operation: operationName,
      routedMemberIds,
      ownerInvocationCount: updated.invocationCount,
      output: execRes.output,
      stateSnapshot: structuredClone(updated.stateSnapshot),
    }
  }

  // ── Placements (separate from Instances!) (`BS-012`, `BS-014`) ───────────

  createPlacement(input: {
    readonly placementId: string
    readonly instanceId: string
    readonly parentId: string
    readonly slotId: string
    readonly order?: number
    readonly hidden?: boolean
  }): BlockPlacementRecord {
    if (!this.instances.has(input.instanceId)) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Cannot place unknown instance "${input.instanceId}".`,
        { instanceId: input.instanceId },
      )
    }
    const record: BlockPlacementRecord = {
      placementId: input.placementId,
      instanceId: input.instanceId,
      parentId: input.parentId,
      slotId: input.slotId,
      order: input.order ?? 0,
      hidden: input.hidden ?? false,
    }
    this.placements.set(record.placementId, record)
    this.persist()
    this.notifyPlacement(record.placementId)
    return structuredClone(record)
  }

  getPlacement(placementId: string): BlockPlacementRecord | undefined {
    const p = this.placements.get(placementId)
    return p ? structuredClone(p) : undefined
  }

  listPlacements(instanceId?: string): Array<BlockPlacementRecord> {
    return [...this.placements.values()]
      .filter((p) => !instanceId || p.instanceId === instanceId)
      .map((p) => structuredClone(p))
  }

  /** Moves a placement to a new `{ parentId, slotId }` while retaining `instanceId`, state, overrides & filled slots. */
  movePlacement(
    placementId: string,
    target: {
      readonly parentId: string
      readonly slotId: string
      readonly order?: number
    },
  ): BlockPlacementRecord {
    const existing = this.placements.get(placementId)
    if (!existing) {
      throw new ReuseRefusalError(
        'unknown_placement',
        `Placement "${placementId}" does not exist.`,
        { placementId },
      )
    }
    const moved: BlockPlacementRecord = {
      ...existing,
      parentId: target.parentId,
      slotId: target.slotId,
      order: target.order ?? existing.order,
    }
    this.placements.set(placementId, moved)
    this.persist()
    this.notifyPlacement(placementId)
    return structuredClone(moved)
  }

  /**
   * Removes ONLY the specified placement and detaches its placement listeners.
   * NEVER destroys the shared `BlockInstanceRecord`, remaining placements,
   * instance state, or filled slot content (`BS-014`).
   */
  removePlacement(placementId: string): {
    readonly removed: boolean
    readonly instanceId: string
    readonly remainingPlacements: ReadonlyArray<string>
  } {
    const existing = this.placements.get(placementId)
    if (!existing) {
      throw new ReuseRefusalError(
        'unknown_placement',
        `Placement "${placementId}" does not exist.`,
        { placementId },
      )
    }
    this.placements.delete(placementId)
    // Notify mounted views BEFORE detaching placement listeners so still-mounted
    // `<BlockPlacementView>` components transition cleanly to `block-placement-missing`.
    this.notifyPlacement(placementId)
    this.placementListeners.delete(placementId)
    const remainingPlacements = [...this.placements.values()]
      .filter((p) => p.instanceId === existing.instanceId)
      .map((p) => p.placementId)
    this.persist()
    this.notifyCatalog()
    return {
      removed: true,
      instanceId: existing.instanceId,
      remainingPlacements,
    }
  }

  // ── Compatible Updates, Authorized Promotion (`impact()`), Fork (`BS-013`, `BS-014`) ──

  /**
   * Evolves a definition to a new immutable revision while preserving earlier
   * revisions verbatim for pinned callers (`BS-013`, `BS-014`).
   */
  async updateDefinition(
    definitionId: string,
    patch: {
      readonly version?: string
      readonly revisionId?: string
      readonly files?: Readonly<Record<string, string>>
      readonly entryPoint?: string
      readonly exportFunction?: string
      readonly defaults?: Readonly<Record<string, unknown>>
      readonly settingsSchema?: ReadonlyArray<BundleSettingSpec>
      readonly slotsSchema?: ReadonlyArray<BlockSlotSpec>
      readonly operations?: ReadonlyArray<ExportedBlockOperation>
      readonly schemaVersion?: number
      readonly compositionGraph?: CompositionGraphSpec
      readonly expectedRevision?: string | null
    },
  ): Promise<BlockDefinitionRevision> {
    const current = this.getLatestRevision(definitionId)
    if (!current) {
      throw new ReuseRefusalError(
        'unknown_definition',
        `Definition "${definitionId}" does not exist.`,
        { definitionId },
      )
    }
    const existingCount = this.listRevisions(definitionId).length
    const nextFiles = patch.files
      ? structuredClone(patch.files)
      : current.files
        ? structuredClone(current.files)
        : undefined
    const nextDefaults = patch.defaults
      ? { ...current.defaults, ...structuredClone(patch.defaults) }
      : structuredClone(current.defaults)
    const digestInput = canonicalJson({
      files: nextFiles ?? null,
      defaults: nextDefaults,
      graph: patch.compositionGraph ?? current.compositionGraph ?? null,
      version: patch.version ?? `${existingCount + 1}.0.0`,
    })
    const shortDigest = (await sha256Hex(digestInput)).slice(0, 12)
    const nextRevision: BlockDefinitionRevision = {
      ...structuredClone(current),
      revisionId: patch.revisionId ?? `rev-${existingCount + 1}-${shortDigest}`,
      version: patch.version ?? `${existingCount + 1}.0.0`,
      schemaVersion: patch.schemaVersion ?? current.schemaVersion,
      defaults: nextDefaults,
      ...(nextFiles ? { files: nextFiles } : {}),
      ...(patch.entryPoint !== undefined ? { entryPoint: patch.entryPoint } : {}),
      ...(patch.exportFunction !== undefined
        ? { exportFunction: patch.exportFunction }
        : {}),
      ...(patch.settingsSchema
        ? { settingsSchema: structuredClone([...patch.settingsSchema]) }
        : {}),
      ...(patch.slotsSchema
        ? { slotsSchema: structuredClone([...patch.slotsSchema]) }
        : {}),
      ...(patch.operations
        ? { operations: structuredClone([...patch.operations]) }
        : {}),
      ...(patch.compositionGraph
        ? { compositionGraph: structuredClone(patch.compositionGraph) }
        : {}),
      createdAt: new Date().toISOString(),
    }

    const committed = await this.commitRevision(nextRevision, {
      expectedRevision: patch.expectedRevision,
    })

    // Compatible instances track new revisionPin while preserving their per-instance
    // `settingsOverrides`, `filledSlots`, and `stateSnapshot`! Pinned instances stay pinned.
    for (const [instId, inst] of this.instances.entries()) {
      if (
        inst.definitionId === definitionId &&
        inst.revisionPin.followPolicy === 'compatible'
      ) {
        this.instances.set(instId, {
          ...inst,
          revisionPin: {
            ...inst.revisionPin,
            revisionId: committed.revisionId,
          },
        })
        this.notifyInstance(instId)
      }
    }
    this.persist()
    return committed
  }

  /**
   * Computes `impact()` before promoting per-instance setting overrides to the
   * definition defaults (`BS-014`). Pure read — mutates nothing.
   */
  previewPromotion(
    definitionId: string,
    instanceId: string,
    settingKeys: ReadonlyArray<string>,
  ): PromotionImpact {
    const def = this.getLatestRevision(definitionId)
    if (!def) {
      throw new ReuseRefusalError(
        'unknown_definition',
        `Definition "${definitionId}" does not exist.`,
        { definitionId },
      )
    }
    const inst = this.instances.get(instanceId)
    if (!inst || inst.definitionId !== definitionId) {
      throw new ReuseRefusalError(
        'unknown_instance',
        `Instance "${instanceId}" is not an instance of "${definitionId}".`,
        { definitionId, instanceId },
      )
    }

    const affectedInstances = [...this.instances.values()]
      .filter(
        (candidate) =>
          candidate.definitionId === definitionId &&
          candidate.revisionPin.followPolicy === 'compatible',
      )
      .map((c) => c.instanceId)
      .sort()

    const affectedDeclarations = this.listDefinitions()
      .filter(
        (candidate) =>
          candidate.definitionId !== definitionId &&
          (candidate.members.some((m) => m.definitionId === definitionId) ||
            candidate.compositionGraph?.nodes.some(
              (n) => n.definitionId === definitionId,
            )),
      )
      .map((c) => c.definitionId)
      .sort()

    const currentDefaults = structuredClone(def.defaults)
    const proposedDefaults: Record<string, unknown> = { ...currentDefaults }
    for (const key of settingKeys) {
      if (key in inst.settingsOverrides) {
        proposedDefaults[key] = structuredClone(inst.settingsOverrides[key])
      }
    }

    return {
      definitionId,
      sourceInstanceId: instanceId,
      settingKeys: [...settingKeys],
      affectedInstances,
      affectedDeclarations,
      currentDefaults,
      proposedDefaults,
    }
  }

  /**
   * Promotes ONLY the selected `settingKeys` from `instanceId` into a new
   * compatible definition revision, leaving unrelated overrides untouched.
   * Requires explicit definition-edit / shared-scope authority — refuses with
   * `permission_denied` and zero mutation if unauthorized (`BS-014`).
   */
  async promoteOverridesToDefinition(input: {
    readonly definitionId: string
    readonly instanceId: string
    readonly settingKeys: ReadonlyArray<string>
    readonly authority: PromotionAuthority
  }): Promise<{
    readonly impact: PromotionImpact
    readonly revision: BlockDefinitionRevision
  }> {
    const impact = this.previewPromotion(
      input.definitionId,
      input.instanceId,
      input.settingKeys,
    )

    const allowed =
      input.authority.canEditDefinition &&
      (input.authority.scope !== 'shared' || Boolean(input.authority.hasSharedGrant))
    if (!allowed) {
      throw new ReuseRefusalError(
        'permission_denied',
        `Actor "${input.authority.actor}" lacks authority to promote overrides onto definition "${input.definitionId}".`,
        {
          actor: input.authority.actor,
          definitionId: input.definitionId,
          scope: input.authority.scope ?? 'personal',
          impact,
        },
      )
    }

    // Build delta containing ONLY the selected settingKeys (never unrelated keys!)
    const selectedDelta: Record<string, unknown> = {}
    const sourceInst = this.instances.get(input.instanceId)!
    for (const key of input.settingKeys) {
      if (key in sourceInst.settingsOverrides) {
        selectedDelta[key] = structuredClone(sourceInst.settingsOverrides[key])
      }
    }

    const revision = await this.updateDefinition(input.definitionId, {
      defaults: selectedDelta,
    })

    // Remove only the promoted keys from the source instance's overrides when
    // the source instance follows compatible defaults (keep overrides intact if pinned!).
    const latestSource = this.instances.get(input.instanceId)
    if (
      latestSource &&
      latestSource.revisionPin.followPolicy === 'compatible'
    ) {
      const remainingOverrides: Record<string, unknown> = {}
      const promotedSet = new Set(input.settingKeys)
      for (const [k, v] of Object.entries(latestSource.settingsOverrides)) {
        if (!promotedSet.has(k)) {
          remainingOverrides[k] = structuredClone(v)
        }
      }
      this.instances.set(input.instanceId, {
        ...latestSource,
        settingsOverrides: remainingOverrides,
        revision: latestSource.revision + 1,
      })
      this.persist()
      this.notifyInstance(input.instanceId)
    }

    return { impact, revision }
  }

  /**
   * Forks an existing definition at `sourceRevisionId` into a new independent
   * `definitionId` with recorded `forkedFrom: { definitionId, revisionId }`.
   * Later updates to the parent definition NEVER mutate or track into the fork (`BS-014`).
   */
  async forkDefinition(input: {
    readonly sourceDefinitionId: string
    readonly sourceRevisionId?: string
    readonly newDefinitionId: string
  }): Promise<BlockDefinitionRevision> {
    const source = input.sourceRevisionId
      ? this.getRevision(input.sourceDefinitionId, input.sourceRevisionId)
      : this.getLatestRevision(input.sourceDefinitionId)
    if (!source) {
      throw new ReuseRefusalError(
        'unknown_revision',
        `Cannot fork missing source ${input.sourceDefinitionId}@${input.sourceRevisionId ?? 'latest'}.`,
        {
          sourceDefinitionId: input.sourceDefinitionId,
          sourceRevisionId: input.sourceRevisionId,
        },
      )
    }
    const forkDigest = (
      await sha256Hex(
        canonicalJson({
          forkOf: {
            definitionId: source.definitionId,
            revisionId: source.revisionId,
          },
          newDefinitionId: input.newDefinitionId,
        }),
      )
    ).slice(0, 12)

    const forked: BlockDefinitionRevision = {
      ...structuredClone(source),
      definitionId: input.newDefinitionId,
      revisionId: `rev-1-fork-${forkDigest}`,
      version: '1.0.0',
      lineageRootId: source.lineageRootId,
      forkedFrom: {
        definitionId: source.definitionId,
        revisionId: source.revisionId,
      },
      createdAt: new Date().toISOString(),
    }

    return this.commitRevision(forked)
  }

  /** Convenience headless executor on a pinned revision. */
  executePinned(
    pin: { readonly definitionId: string; readonly revisionId: string },
    input: unknown,
    options?: HeadlessExecuteOptions,
  ): Promise<HeadlessExecutionResult> {
    return executeRevisionHeadless(this, pin, input, options)
  }

  // ── Durable Snapshot Serialization & Reopen Hydration ────────────────────

  snapshot(): BlockReuseStorageSnapshot {
    const blobs: Record<string, StagedBlobRecord> = {}
    for (const [k, v] of this.blobs.entries()) blobs[k] = structuredClone(v)

    const revisionsByDef: Record<
      string,
      Record<string, BlockDefinitionRevision>
    > = {}
    for (const [defId, revMap] of this.revisionsByDef.entries()) {
      revisionsByDef[defId] = {}
      for (const [revId, rev] of revMap.entries()) {
        revisionsByDef[defId][revId] = structuredClone(rev)
      }
    }

    const latestRevisionByDef: Record<string, string> = {}
    for (const [k, v] of this.latestRevisionByDef.entries()) {
      latestRevisionByDef[k] = v
    }

    const instances: Record<string, BlockInstanceRecord> = {}
    for (const [k, v] of this.instances.entries()) {
      instances[k] = structuredClone(v)
    }

    const placements: Record<string, BlockPlacementRecord> = {}
    for (const [k, v] of this.placements.entries()) {
      placements[k] = structuredClone(v)
    }

    return {
      schemaVersion: 1,
      catalogSeq: this.catalogSeq,
      catalogRoot: this.catalogRoot,
      blobs,
      revisionsByDef,
      latestRevisionByDef,
      instances,
      placements,
      projection: structuredClone(this.projection),
    }
  }

  private persist(): void {
    this.storage?.save(this.snapshot())
  }

  private hydrate(snap: BlockReuseStorageSnapshot): void {
    this.catalogSeq = snap.catalogSeq
    this.catalogRoot = snap.catalogRoot
    this.blobs.clear()
    for (const [k, v] of Object.entries(snap.blobs)) {
      this.blobs.set(k, structuredClone(v))
    }
    this.revisionsByDef.clear()
    for (const [defId, revMap] of Object.entries(snap.revisionsByDef)) {
      const m = new Map<string, BlockDefinitionRevision>()
      for (const [revId, rev] of Object.entries(revMap)) {
        m.set(revId, structuredClone(rev))
      }
      this.revisionsByDef.set(defId, m)
    }
    this.latestRevisionByDef.clear()
    for (const [k, v] of Object.entries(snap.latestRevisionByDef)) {
      this.latestRevisionByDef.set(k, v)
    }
    this.instances.clear()
    for (const [k, v] of Object.entries(snap.instances)) {
      this.instances.set(k, structuredClone(v))
    }
    this.placements.clear()
    for (const [k, v] of Object.entries(snap.placements)) {
      this.placements.set(k, structuredClone(v))
    }
    this.projection = structuredClone(snap.projection)
  }
}
