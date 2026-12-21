// SOURCING: Gate Reuse (BS-012..BS-017) shared domain & wire types matching
// carbon-reuse-contract.md §2.1-§2.5 and SPEC-THEOREM-BLOCK-SYSTEM-1.0 §2-§4.
import type { BundleSettingSpec } from '@/lib/customize/contracts'

export type BlockProgramKind =
  | 'value'
  | 'headless_function'
  | 'visual_component'
  | 'source_project'

export type BlockRuntimeKind = 'quickjs' | 'wasm' | 'browser' | string

export interface ExportedBlockOperation {
  readonly name: string
  readonly exportName?: string
  readonly memberId?: string
  readonly memberOperation?: string
  readonly summary?: string
  readonly inputs?: ReadonlyArray<BlockPortSpec>
  readonly outputs?: ReadonlyArray<BlockPortSpec>
  readonly effects?: ReadonlyArray<'pure' | 'read' | 'write' | 'external'>
  readonly verified: boolean
}

export interface UnusableReason {
  readonly code: string
  readonly message: string
  readonly failingDependency?: string
}

export interface ProgramAdmissionRecord {
  readonly definitionId: string
  readonly revisionId: string
  readonly kind: BlockProgramKind
  readonly preservedSourceDigest: string
  readonly executable: boolean
  readonly callableOperations: ReadonlyArray<ExportedBlockOperation>
  readonly compatibleTargets: ReadonlyArray<string>
  readonly unusableReason: UnusableReason | null
  readonly baseRevision: string | null
  readonly preservedFiles?: Readonly<Record<string, string>>
  readonly preservedValue?: unknown
}

export interface ProgramAdmissionInput {
  readonly definitionId: string
  readonly version?: string
  readonly kind: BlockProgramKind
  readonly expectedRevision?: string | null
  readonly baseRevision?: string | null
  /** For kind === 'value' */
  readonly value?: unknown
  readonly valueSchema?: Readonly<Record<string, unknown>>
  /** For code-bearing kinds */
  readonly files?: Readonly<Record<string, string>>
  readonly entryPoint?: string
  readonly manifestPath?: string
  readonly exportName?: string
  readonly declaredExports?: ReadonlyArray<string>
  readonly runtime?: BlockRuntimeKind
  readonly targets?: ReadonlyArray<string>
  readonly ports?: ReadonlyArray<BlockPortSpec>
  readonly settingsSchema?: ReadonlyArray<BundleSettingSpec>
  readonly slotsSchema?: ReadonlyArray<BlockSlotSpec>
  readonly declaredOperations?: ReadonlyArray<string>
  readonly effects?: ReadonlyArray<'pure' | 'read' | 'write' | 'external'>
  readonly buildRecipe?: Readonly<Record<string, unknown>>
  /** Optional smoke input to actually execute and verify callable exports */
  readonly smokeInput?: unknown
  readonly smokeSettings?: Readonly<Record<string, unknown>>
}

export interface BlockPortSpec {
  readonly id: string
  readonly direction: 'in' | 'out'
  readonly valueType: string
  readonly unit?: string
  readonly shapeId?: string
  readonly required?: boolean
}

export interface BlockSlotSpec {
  readonly slotId: string
  readonly label?: string
  readonly required: boolean
  readonly maxItems?: number
  readonly acceptedKinds?: ReadonlyArray<BlockProgramKind>
}

export interface BlockWireEdge {
  readonly id: string
  readonly fromNodeId: string
  readonly fromPort: string
  readonly toNodeId: string
  readonly toPort: string
  /** 0 or omitted = instantaneous combinational edge; >= 1 = delayed feedback edge (z^-delaySteps). */
  readonly delaySteps?: number
  /** Initial latched value emitted for steps t < delaySteps when delaySteps >= 1. */
  readonly initialValue?: unknown
  readonly converter?: string
}

export interface BlockMemberSpec {
  readonly memberId: string
  readonly definitionId: string
  readonly revisionId: string
  readonly roleId?: string
  readonly initialSettings?: Readonly<Record<string, unknown>>
  readonly initialState?: unknown
}

export interface BlockControlSpec {
  readonly controlId: string
  readonly label: string
  readonly kind: 'text' | 'number' | 'boolean' | 'select' | 'textarea' | 'action'
  readonly settingName?: string
  readonly operationName?: string
}

export interface BlockRevisionPin {
  readonly definitionId: string
  readonly revisionId: string
  readonly followPolicy: 'pinned' | 'compatible'
}

export interface CompositionNodeSpec {
  readonly nodeId: string
  readonly definitionId: string
  readonly revisionId: string
  readonly operation?: string
  readonly exportName?: string
  readonly settings?: Readonly<Record<string, unknown>>
  readonly ports?: ReadonlyArray<BlockPortSpec>
}

export interface CompositionGraphSpec {
  readonly compositionId: string
  readonly entryNodeId?: string
  readonly outputNodeId?: string
  readonly outputPort?: string
  readonly exportedOperation: string
  readonly nodes: ReadonlyArray<CompositionNodeSpec>
  readonly edges: ReadonlyArray<BlockWireEdge>
  readonly inputBindings?: ReadonlyArray<{
    readonly inputKey?: string
    readonly toNodeId: string
    readonly toPort: string
  }>
}

export interface BlockDefinitionRevision {
  readonly definitionId: string
  readonly revisionId: string
  readonly version: string
  readonly lineageRootId: string
  readonly forkedFrom: {
    readonly definitionId: string
    readonly revisionId: string
  } | null
  readonly kind: BlockProgramKind
  readonly schemaVersion: number
  readonly settingsSchema: ReadonlyArray<BundleSettingSpec>
  readonly slotsSchema: ReadonlyArray<BlockSlotSpec>
  readonly operations: ReadonlyArray<ExportedBlockOperation>
  readonly ports: ReadonlyArray<BlockPortSpec>
  readonly interiorWires: ReadonlyArray<BlockWireEdge>
  readonly members: ReadonlyArray<BlockMemberSpec>
  readonly controls?: ReadonlyArray<BlockControlSpec>
  readonly artifactDigests: ReadonlyArray<string>
  readonly defaults: Readonly<Record<string, unknown>>
  readonly entryPoint?: string
  readonly exportFunction?: string
  readonly files?: Readonly<Record<string, string>>
  readonly value?: unknown
  readonly runtime?: BlockRuntimeKind
  readonly compatibleTargets?: ReadonlyArray<string>
  readonly executable: boolean
  readonly unusableReason: UnusableReason | null
  readonly compositionGraph?: CompositionGraphSpec
  readonly createdAt: string
}

export interface RemappedMemberState {
  readonly remappedId: string
  readonly memberId: string
  readonly definitionId: string
  readonly revisionId: string
  readonly state: unknown
}

export interface BlockInstanceRecord {
  readonly instanceId: string
  readonly definitionId: string
  readonly revisionPin: BlockRevisionPin
  readonly settingsOverrides: Readonly<Record<string, unknown>>
  readonly filledSlots: Readonly<Record<string, { readonly childInstanceId: string }>>
  readonly stateSlotId: string
  readonly stateSnapshot: unknown
  readonly memberInstances: Readonly<Record<string, RemappedMemberState>>
  readonly owner: string
  readonly scope: string
  readonly invocationCount: number
  readonly revision: number
}

export interface BlockPlacementRecord {
  readonly placementId: string
  readonly instanceId: string
  readonly parentId: string
  readonly slotId: string
  readonly order: number
  readonly hidden: boolean
}

export interface PromotionImpact {
  readonly definitionId: string
  readonly sourceInstanceId: string
  readonly settingKeys: ReadonlyArray<string>
  readonly affectedInstances: ReadonlyArray<string>
  readonly affectedDeclarations: ReadonlyArray<string>
  readonly currentDefaults: Readonly<Record<string, unknown>>
  readonly proposedDefaults: Readonly<Record<string, unknown>>
}

export interface PromotionAuthority {
  readonly actor: string
  readonly canEditDefinition: boolean
  readonly scope?: 'personal' | 'shared'
  readonly hasSharedGrant?: boolean
}

export interface StagedBlobRecord {
  readonly digest: string
  readonly byteLength: number
  readonly content: string
  readonly stagedAt: string
}

export interface CatalogProjectionEntry {
  readonly definitionId: string
  readonly latestRevisionId: string
  readonly lineageRootId: string
  readonly forkedFrom: { readonly definitionId: string; readonly revisionId: string } | null
  readonly kind: BlockProgramKind
  readonly executable: boolean
  readonly operations: ReadonlyArray<string>
  readonly dependentInstances: ReadonlyArray<string>
  readonly dependentDefinitions: ReadonlyArray<string>
}

export interface CatalogProjectionState {
  readonly projectedAtRoot: string
  readonly projectedAtSeq: number
  readonly entries: Readonly<Record<string, CatalogProjectionEntry>>
}

export interface ExecutionLimits {
  readonly maxSteps?: number
  readonly maxRecursionDepth?: number
  readonly maxFanout?: number
  readonly timeoutMs?: number
  readonly memoryLimitBytes?: number
  readonly maxStackSizeBytes?: number
}

export interface OperationIdentityTrace {
  readonly operationId: string
  readonly operationName: string
  readonly definitionId: string
  readonly revisionId: string
  readonly memberPath: ReadonlyArray<string>
  readonly depth: number
}

export interface StepExecutionTrace {
  readonly stepIndex: number
  readonly nodeOutputs: Readonly<Record<string, unknown>>
  readonly trace: ReadonlyArray<OperationIdentityTrace>
}

export interface HeadlessExecutionResult {
  readonly ok: true
  readonly operationId: string
  readonly definitionId: string
  readonly revisionId: string
  readonly output: unknown
  readonly stepOutputs: ReadonlyArray<StepExecutionTrace>
  readonly trace: ReadonlyArray<OperationIdentityTrace>
  readonly stepsExecuted: number
}

export type LimitKind = 'recursion' | 'steps' | 'fanout' | 'timeout' | 'memory'

export type ReuseRefusalCode =
  | 'stale_basis_conflict'
  | 'permission_denied'
  | 'port_type_mismatch'
  | 'instantaneous_cycle'
  | 'resource_limit_exceeded'
  | 'child_step_failed'
  | 'cancelled_or_stale_epoch'
  | 'stale_projection'
  | 'missing_staged_blob'
  | 'blob_digest_mismatch'
  | 'catalog_commit_fault'
  | 'unknown_definition'
  | 'unknown_revision'
  | 'unknown_instance'
  | 'unknown_placement'
  | 'unknown_operation'
  | 'not_executable'
  | 'incompatible_schema_write'
  | 'invalid_composition'

export class ReuseRefusalError extends Error {
  readonly code: ReuseRefusalCode
  readonly details: Readonly<Record<string, unknown>>

  constructor(
    code: ReuseRefusalCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message)
    this.name = 'ReuseRefusalError'
    this.code = code
    this.details = details
  }
}

// ── 3-Way Structural Merge Types (BS-017) ──────────────────────────────────

export interface MergeableRoleSpec {
  readonly roleId: string
  readonly required: boolean
  readonly label?: string
}

export interface MergeableSlotSpec {
  readonly slotId: string
  readonly roleId?: string
  readonly required: boolean
  readonly maxItems?: number
}

export interface MergeablePlacementSpec {
  readonly placementId: string
  readonly instanceId: string
  readonly parentId: string
  readonly slotId: string
  readonly roleId?: string
  readonly order: number
}

export interface MergeableImplementationSpec {
  readonly definitionId: string
  readonly revisionId: string
  readonly source: string
  readonly exportName: string
  readonly schemaVersion?: number
}

export interface MergeableCompositionDoc {
  readonly compositionId: string
  readonly revisionId: string
  readonly schemaVersion: number
  readonly roles: Readonly<Record<string, MergeableRoleSpec>>
  readonly slots: Readonly<Record<string, MergeableSlotSpec>>
  readonly placements: Readonly<Record<string, MergeablePlacementSpec>>
  readonly implementations: Readonly<Record<string, MergeableImplementationSpec>>
  readonly settings: Readonly<Record<string, unknown>>
  readonly wires?: ReadonlyArray<BlockWireEdge>
  readonly portsByNode?: Readonly<Record<string, ReadonlyArray<BlockPortSpec>>>
}

export type StructuralEditOp =
  | {
      readonly kind: 'MovePlacement'
      readonly placementId: string
      readonly parentId: string
      readonly slotId: string
      readonly order?: number
    }
  | {
      readonly kind: 'InsertPlacement'
      readonly placement: MergeablePlacementSpec
    }
  | {
      readonly kind: 'RemovePlacement'
      readonly placementId: string
    }
  | {
      readonly kind: 'SetProperty'
      readonly key: string
      readonly value: unknown
    }
  | {
      readonly kind: 'BindSlot'
      readonly slotId: string
      readonly placementId: string
    }
  | {
      readonly kind: 'UpdateImplementation'
      readonly definitionId: string
      readonly revisionId: string
      readonly source: string
      readonly exportName?: string
    }
  | {
      readonly kind: 'RemoveRole'
      readonly roleId: string
    }
  | {
      readonly kind: 'RemoveSlot'
      readonly slotId: string
    }

export interface StructuralMergeConflict {
  readonly code: string
  readonly targetId: string
  readonly message: string
  readonly leftOp?: string
  readonly rightOp?: string
}

export type CompositionMergeResult =
  | {
      readonly status: 'merged'
      readonly merged: MergeableCompositionDoc
      readonly appliedLeftOps: ReadonlyArray<StructuralEditOp>
      readonly appliedRightOps: ReadonlyArray<StructuralEditOp>
      readonly conflicts: readonly []
    }
  | {
      readonly status: 'conflict'
      readonly merged: null
      readonly conflicts: ReadonlyArray<StructuralMergeConflict>
      readonly preservedLastUsableRevision: string
      readonly preservedDocument: MergeableCompositionDoc
    }
