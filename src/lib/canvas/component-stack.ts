// Editable capability component stacks inside nodes (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// N-01, N-02, N-03, N-04, N-05, N-06; CAN-007, CAN-010, AC-03, AC-04, AC-05).
//
// Preserves the three distinct forms of nesting, enforces definition/preset/override
// precedence with owner-sealed fields, separates display order from explicit execution
// order, and ensures attaching a tool makes it available in scope without creating
// another graph node or scheduling an invocation.

export type NestingKind =
  | 'visual_group'
  | 'component_stack'
  | 'executable_composition'

export type ComponentSlotKind =
  | 'parameter'
  | 'source_context'
  | 'model_binding'
  | 'tool_skill'
  | 'policy_budget'
  | 'validator'
  | 'output_contract'
  | 'result_view'
  | 'inline_note'

export type NodeComponentEntry = {
  id: string
  slot: ComponentSlotKind
  /** Canonical definition/capability reference for executable components; absent on inline notes (N-01). */
  definitionRef?: {
    id: string
    revision: string
  }
  label: string
  enabled: boolean
  /** Visual ordering inside the stack — presentation only by default (N-05). */
  displayOrder: number
  /** Explicit execution stage/dependency order ONLY when declared (N-05). */
  executionStage?: number
  /** Configuration values submitted by the browser; owner validates against sealed fields (N-04). */
  config: Record<string, unknown>
}

export type StationSealedPolicy = {
  sealedFields: readonly string[]
  compiledReplicationFloor: number
  budgetCeilingUnits?: number
  approvedEvaluatorIds?: readonly string[]
}

export type PromotedParameterPort = {
  portId: string
  direction: 'input' | 'output'
  /** Stable path inside the node instance / component stack (N-06). */
  parameterPath: string
  componentId: string
  shapeId: string
  /** Whether an incoming edge currently overrides the local default (N-06). */
  suppliedBy: 'connection' | 'local_override' | 'preset' | 'definition_default'
}

export type ComponentResolutionResult = {
  resolvedConfig: Record<string, unknown>
  enabledTools: Array<{ id: string; revision: string }>
  rejectedOverrides: Array<{ field: string; reason: string }>
  /** True ONLY if attaching a tool created a scheduled graph node — always false per N-02. */
  scheduledInvocationCreated: false
}

/**
 * Describe what folding/opening one of the three nesting forms affects (N-03).
 */
export function foldingSemantics(kind: NestingKind): {
  mutatesProgramContentId: false
  invokesExpandOrCollapseNode: false
  description: string
} {
  switch (kind) {
    case 'visual_group':
      return {
        mutatesProgramContentId: false,
        invokesExpandOrCollapseNode: false,
        description: 'Presentation-only spatial grouping of placements',
      }
    case 'component_stack':
      return {
        mutatesProgramContentId: false,
        invokesExpandOrCollapseNode: false,
        description: 'Presentation-only fold/open of one instance configuration stack',
      }
    case 'executable_composition':
      return {
        mutatesProgramContentId: false,
        invokesExpandOrCollapseNode: false,
        description: 'Inspecting an interior program is presentation; editing its interior creates a semantic revision',
      }
  }
}

/**
 * Resolve definition defaults -> preset -> instance overrides while refusing
 * overrides of owner-sealed fields, replication floors, budget ceilings, or
 * approved evaluator bindings (N-04, W-10).
 */
export function resolveComponentStack(params: {
  definitionDefaults: Record<string, unknown>
  preset?: Record<string, unknown>
  instanceOverrides?: Record<string, unknown>
  components: readonly NodeComponentEntry[]
  sealed: StationSealedPolicy
  callerIsImplementer?: boolean
}): ComponentResolutionResult {
  const merged: Record<string, unknown> = {
    ...params.definitionDefaults,
    ...(params.preset ?? {}),
  }
  const rejectedOverrides: Array<{ field: string; reason: string }> = []
  const sealedSet = new Set(params.sealed.sealedFields)

  for (const [field, value] of Object.entries(params.instanceOverrides ?? {})) {
    if (sealedSet.has(field)) {
      rejectedOverrides.push({
        field,
        reason: `Field "${field}" is sealed by the station/definition owner`,
      })
      continue
    }
    if (
      field === 'replication' &&
      typeof value === 'number' &&
      value < params.sealed.compiledReplicationFloor
    ) {
      rejectedOverrides.push({
        field,
        reason: `Requested replication ${value} is below compiled floor ${params.sealed.compiledReplicationFloor}`,
      })
      continue
    }
    if (
      field === 'budget_units' &&
      typeof value === 'number' &&
      params.sealed.budgetCeilingUnits !== undefined &&
      value > params.sealed.budgetCeilingUnits
    ) {
      rejectedOverrides.push({
        field,
        reason: `Requested budget ${value} exceeds owner ceiling ${params.sealed.budgetCeilingUnits}`,
      })
      continue
    }
    if (
      params.callerIsImplementer &&
      (field === 'evaluator_binding' || field === 'approved_evaluators')
    ) {
      rejectedOverrides.push({
        field,
        reason: 'Implementing actors cannot replace approved evaluator bindings (W-10)',
      })
      continue
    }
    merged[field] = value
  }

  // Merge tool/skill components by stable capability identity with explicit enable/disable (N-04).
  const toolsById = new Map<string, { id: string; revision: string; enabled: boolean }>()
  for (const entry of params.components) {
    if (entry.slot !== 'tool_skill' || !entry.definitionRef) continue
    toolsById.set(entry.definitionRef.id, {
      id: entry.definitionRef.id,
      revision: entry.definitionRef.revision,
      enabled: entry.enabled,
    })
  }

  const enabledTools = [...toolsById.values()]
    .filter((t) => t.enabled)
    .map(({ id, revision }) => ({ id, revision }))

  return {
    resolvedConfig: merged,
    enabledTools,
    rejectedOverrides,
    scheduledInvocationCreated: false,
  }
}

/**
 * Reordering visual display order in a component stack must NOT alter explicit
 * execution order (N-05).
 */
export function executionOrderOf(components: readonly NodeComponentEntry[]): NodeComponentEntry[] {
  return components
    .filter((c) => c.enabled && c.executionStage !== undefined)
    .slice()
    .sort((a, b) => (a.executionStage! - b.executionStage!) || a.id.localeCompare(b.id))
}

export function displayOrderOf(components: readonly NodeComponentEntry[]): NodeComponentEntry[] {
  return components
    .slice()
    .sort((a, b) => (a.displayOrder - b.displayOrder) || a.id.localeCompare(b.id))
}
