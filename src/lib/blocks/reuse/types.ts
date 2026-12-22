// SOURCING: the wire shapes of Theorem's reuse catalog
// (theorem-apps/src/reuse/types.rs, camelCase over serde). The server is the
// only catalog; nothing here stores or commits a record.
import type { BundleSettingSpec } from '@/lib/customize/contracts'
import type { Digest } from '@/lib/blocks/artifact-runtime/types'

export type BlockProgramKind =
  | 'value'
  | 'headless_function'
  | 'visual_component'
  | 'source_project'

export type FollowPolicy = 'pinned' | 'compatible'

export interface PortSpec {
  readonly name: string
  readonly portType: string
  readonly unit?: string
  readonly required?: boolean
}

export interface OperationSpec {
  readonly name: string
  readonly exportName?: string
  readonly description?: string
  readonly inputs?: ReadonlyArray<PortSpec>
  readonly outputs?: ReadonlyArray<PortSpec>
  readonly effects?: ReadonlyArray<string>
  readonly verified?: boolean
}

export interface SettingFieldSpec {
  readonly key: string
  readonly fieldType: string
  readonly defaultValue?: unknown
  readonly required?: boolean
}

export interface SlotSpec {
  readonly slotId: string
  readonly role?: string
  readonly required?: boolean
  readonly maxItems?: number
}

export interface MemberSpec {
  readonly memberId: string
  readonly definitionId: string
  readonly revisionId: string
  readonly operation?: string
}

export interface WireSpec {
  readonly fromNode?: string
  readonly toNode?: string
  readonly fromNodeId?: string
  readonly toNodeId?: string
  readonly fromPort: string
  readonly toPort: string
  readonly delaySteps?: number
  readonly initialValue?: unknown
}

export interface ControlSpec {
  readonly controlId: string
  readonly label: string
  readonly kind: BundleSettingSpec['kind'] | 'action'
  readonly settingName?: string
  readonly operationName?: string
}

/** `implementation` of a revision. Field casing is accepted both ways. */
export interface Implementation {
  readonly kind: string
  readonly runtime?: string
  readonly entryPoint?: string
  readonly exportName?: string
  readonly sourceDigest?: Digest
  readonly source_digest?: Digest
  readonly value?: unknown
  readonly outputMember?: string
  readonly outputPort?: string
}

export interface UnusableReason {
  readonly code: string
  readonly message: string
}

export interface BlockRevision {
  readonly definitionId: string
  readonly revisionId: string
  readonly version: number
  readonly lineageRootId: string
  readonly forkedFrom?: {
    readonly definitionId: string
    readonly revisionId: string
  }
  readonly kind: BlockProgramKind
  readonly settingsSchema: ReadonlyArray<SettingFieldSpec>
  readonly slotsSchema: ReadonlyArray<SlotSpec>
  readonly operations: ReadonlyArray<OperationSpec>
  readonly ports: ReadonlyArray<PortSpec>
  readonly interiorWires: ReadonlyArray<WireSpec>
  readonly members: ReadonlyArray<MemberSpec>
  readonly artifactDigests: ReadonlyArray<string>
  readonly defaults: Readonly<Record<string, unknown>>
  readonly implementation?: Implementation
  readonly executable: boolean
  readonly unusableReason?: UnusableReason
  readonly compatibleTargets?: ReadonlyArray<string>
}

export interface DefinitionSummary {
  readonly definitionId: string
  readonly revisionId: string
  readonly version: number
  readonly kind: BlockProgramKind
  readonly executable: boolean
  readonly operations: ReadonlyArray<string>
  readonly owner?: string
  readonly updatedAt?: number | string
}

export interface BlockInstance {
  readonly instanceId: string
  readonly definitionId: string
  readonly revisionPin: {
    readonly definitionId: string
    readonly revisionId: string
    readonly followPolicy: FollowPolicy
  }
  readonly settingsOverrides: Readonly<Record<string, unknown>>
  readonly filledSlots: Readonly<
    Record<string, { readonly childInstanceId: string }>
  >
  readonly stateSnapshot: Readonly<Record<string, unknown>>
  readonly activationEpoch: number
  readonly owner: string
  /** The revision a run must use: the pin, or the head when it follows. */
  readonly effectiveRevisionId: string
}

export interface BlockPlacement {
  readonly placementId: string
  readonly instanceId: string
  readonly parentId: string
  readonly slotId: string
  readonly order: number
  readonly hidden: boolean
}

export interface InvocationReceipt {
  readonly invocationKey: string
  readonly operation: string
  readonly outputs: Readonly<Record<string, unknown>>
  readonly executedBy?: string
  readonly replayed?: boolean
}

/** What a stored `application/theorem-block+json` blob holds: the whole authored form. */
export interface BlockProgram {
  readonly schema: 'theorem.block-program/1'
  readonly files?: Readonly<Record<string, string>>
  readonly entryPoint?: string
  readonly exportName?: string
  readonly settingsSchema: ReadonlyArray<BundleSettingSpec>
  readonly controls: ReadonlyArray<ControlSpec>
  readonly ports: ReadonlyArray<BlockPortSpec>
  readonly defaults: Readonly<Record<string, unknown>>
  readonly compositionGraph?: CompositionGraphSpec
}

// ── What the headless executor runs ────────────────────────────────────────

export interface BlockPortSpec {
  readonly id: string
  readonly direction: 'in' | 'out'
  readonly valueType: string
  readonly unit?: string
  readonly shapeId?: string
  readonly required?: boolean
}

export interface BlockWireEdge {
  readonly id: string
  readonly fromNodeId: string
  readonly fromPort: string
  readonly toNodeId: string
  readonly toPort: string
  /** 0 or omitted is instantaneous; >= 1 is delayed feedback. */
  readonly delaySteps?: number
  readonly initialValue?: unknown
  readonly converter?: string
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

/** A revision with its verified program, ready to run. */
export interface LoadedBlock {
  readonly definitionId: string
  readonly revisionId: string
  readonly kind: BlockProgramKind
  readonly executable: boolean
  readonly unusableReason?: UnusableReason | null
  readonly operations: ReadonlyArray<OperationSpec>
  readonly ports: ReadonlyArray<BlockPortSpec>
  readonly defaults: Readonly<Record<string, unknown>>
  readonly value?: unknown
  readonly files?: Readonly<Record<string, string>>
  readonly entryPoint?: string
  readonly exportFunction?: string
  readonly compositionGraph?: CompositionGraphSpec
}

export interface ExecutionLimits {
  readonly maxSteps?: number
  readonly maxRecursionDepth?: number
  readonly maxFanout?: number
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

/** A refusal. The engine's codes are the vocabulary; an unknown one keeps its message. */
export class ReuseRefusalError extends Error {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>

  constructor(
    code: string,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message)
    this.name = 'ReuseRefusalError'
    this.code = code
    this.details = details
  }
}
