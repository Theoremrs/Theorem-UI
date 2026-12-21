// SOURCING: 3-way structural merge & invariant re-validation on identified
// composition objects (`BS-017`, SPEC-THEOREM-BLOCK-SYSTEM-1.0 §4,
// carbon-reuse-contract.md §2.4). Combines non-overlapping structural edits
// (e.g., moving a control placement while upstream fixes a grouping predicate),
// surfaces structured conflicts when upstream deletes a required role/slot
// targeted by local edits, and refuses incompatible historical schema writes.
import { canonicalJson } from '@/lib/blocks/artifact-runtime'
import { ReuseRefusalError } from './types'
import type {
  BlockWireEdge,
  CompositionMergeResult,
  MergeableCompositionDoc,
  MergeableImplementationSpec,
  MergeablePlacementSpec,
  MergeableRoleSpec,
  MergeableSlotSpec,
  StructuralEditOp,
  StructuralMergeConflict,
} from './types'

function sameJson(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b)
}

/**
 * Extracts explicit structural operations between `base` and `branch` on
 * identified objects (placements, implementations, settings, roles, slots).
 */
export function diffCompositionDocs(
  base: MergeableCompositionDoc,
  branch: MergeableCompositionDoc,
): Array<StructuralEditOp> {
  const ops: Array<StructuralEditOp> = []

  // Roles removed
  for (const roleId of Object.keys(base.roles)) {
    if (!(roleId in branch.roles)) {
      ops.push({ kind: 'RemoveRole', roleId })
    }
  }

  // Slots removed
  for (const slotId of Object.keys(base.slots)) {
    if (!(slotId in branch.slots)) {
      ops.push({ kind: 'RemoveSlot', slotId })
    }
  }

  // Placements inserted, removed, or moved
  for (const [placementId, baseP] of Object.entries(base.placements)) {
    const nextP = branch.placements[placementId]
    if (!nextP) {
      ops.push({ kind: 'RemovePlacement', placementId })
    } else if (
      nextP.parentId !== baseP.parentId ||
      nextP.slotId !== baseP.slotId ||
      nextP.order !== baseP.order
    ) {
      ops.push({
        kind: 'MovePlacement',
        placementId,
        parentId: nextP.parentId,
        slotId: nextP.slotId,
        order: nextP.order,
      })
    }
  }
  for (const [placementId, nextP] of Object.entries(branch.placements)) {
    if (!(placementId in base.placements)) {
      ops.push({ kind: 'InsertPlacement', placement: structuredClone(nextP) })
    }
  }

  // Implementations updated
  for (const [defId, nextImpl] of Object.entries(branch.implementations)) {
    const baseImpl = base.implementations[defId]
    if (!baseImpl || !sameJson(baseImpl, nextImpl)) {
      ops.push({
        kind: 'UpdateImplementation',
        definitionId: defId,
        revisionId: nextImpl.revisionId,
        source: nextImpl.source,
        exportName: nextImpl.exportName,
      })
    }
  }

  // Settings changed
  const settingKeys = new Set([
    ...Object.keys(base.settings),
    ...Object.keys(branch.settings),
  ])
  for (const key of settingKeys) {
    if (!sameJson(base.settings[key], branch.settings[key])) {
      ops.push({
        kind: 'SetProperty',
        key,
        value: structuredClone(branch.settings[key]),
      })
    }
  }

  return ops
}

/**
 * Applies a single structural edit op cleanly onto a mutable composition copy.
 */
export function applyStructuralOp(
  doc: MergeableCompositionDoc,
  op: StructuralEditOp,
): MergeableCompositionDoc {
  const next: {
    compositionId: string
    revisionId: string
    schemaVersion: number
    roles: Record<string, MergeableRoleSpec>
    slots: Record<string, MergeableSlotSpec>
    placements: Record<string, MergeablePlacementSpec>
    implementations: Record<string, MergeableImplementationSpec>
    settings: Record<string, unknown>
    wires?: BlockWireEdge[]
    portsByNode?: MergeableCompositionDoc['portsByNode']
  } = {
    compositionId: doc.compositionId,
    revisionId: doc.revisionId,
    schemaVersion: doc.schemaVersion,
    roles: structuredClone(doc.roles) as Record<string, MergeableRoleSpec>,
    slots: structuredClone(doc.slots) as Record<string, MergeableSlotSpec>,
    placements: structuredClone(doc.placements) as Record<
      string,
      MergeablePlacementSpec
    >,
    implementations: structuredClone(doc.implementations) as Record<
      string,
      MergeableImplementationSpec
    >,
    settings: structuredClone(doc.settings) as Record<string, unknown>,
    ...(doc.wires ? { wires: structuredClone(doc.wires) as BlockWireEdge[] } : {}),
    ...(doc.portsByNode
      ? { portsByNode: structuredClone(doc.portsByNode) }
      : {}),
  }

  switch (op.kind) {
    case 'MovePlacement': {
      const existing = next.placements[op.placementId]
      if (existing) {
        next.placements[op.placementId] = {
          ...existing,
          parentId: op.parentId,
          slotId: op.slotId,
          order: op.order ?? existing.order,
        }
      }
      break
    }
    case 'InsertPlacement': {
      next.placements[op.placement.placementId] = structuredClone(op.placement)
      break
    }
    case 'RemovePlacement': {
      delete next.placements[op.placementId]
      break
    }
    case 'SetProperty': {
      next.settings[op.key] = structuredClone(op.value)
      break
    }
    case 'BindSlot': {
      const existing = next.placements[op.placementId]
      if (existing) {
        next.placements[op.placementId] = { ...existing, slotId: op.slotId }
      }
      break
    }
    case 'UpdateImplementation': {
      const existing = next.implementations[op.definitionId]
      next.implementations[op.definitionId] = {
        definitionId: op.definitionId,
        revisionId: op.revisionId,
        source: op.source,
        exportName: op.exportName ?? existing?.exportName ?? 'default',
        ...(existing?.schemaVersion !== undefined
          ? { schemaVersion: existing.schemaVersion }
          : {}),
      }
      break
    }
    case 'RemoveRole': {
      delete next.roles[op.roleId]
      break
    }
    case 'RemoveSlot': {
      delete next.slots[op.slotId]
      break
    }
  }
  return next
}

/**
 * Refuses writes from an incompatible historical view schema to today's active schema (`BS-017`).
 */
export function assertCompatibleSchemaWrite(
  historicalSchemaVersion: number,
  currentSchemaVersion: number,
  context: string,
): void {
  if (historicalSchemaVersion < currentSchemaVersion) {
    throw new ReuseRefusalError(
      'incompatible_schema_write',
      `Historical view schema v${historicalSchemaVersion} cannot write to current schema v${currentSchemaVersion} (${context}).`,
      {
        historicalSchemaVersion,
        currentSchemaVersion,
        context,
      },
    )
  }
}

/**
 * Validates merged composition invariants:
 * - Every required role still exists and is satisfied.
 * - Every placement references an existing slot and (if tagged with a roleId) an existing role.
 * - Slot cardinality (`maxItems`) is not exceeded.
 * - No instantaneous zero-delay cycles exist in wires (if wires are present).
 */
function validateMergedInvariants(
  base: MergeableCompositionDoc,
  merged: MergeableCompositionDoc,
): Array<StructuralMergeConflict> {
  const conflicts: Array<StructuralMergeConflict> = []

  // Required roles removed without compatible substitute
  for (const [roleId, baseRole] of Object.entries(base.roles)) {
    if (baseRole.required && !(roleId in merged.roles)) {
      conflicts.push({
        code: 'required_role_removed',
        targetId: roleId,
        message: `Required role "${roleId}" was removed upstream without a compatible substitute.`,
        rightOp: 'RemoveRole',
      })
    }
  }

  // Placements referencing removed roles or removed slots
  const slotCounts = new Map<string, number>()
  for (const placement of Object.values(merged.placements)) {
    if (placement.roleId && !(placement.roleId in merged.roles)) {
      conflicts.push({
        code: 'placement_missing_role',
        targetId: placement.placementId,
        message: `Placement "${placement.placementId}" targets removed role "${placement.roleId}".`,
      })
    }
    if (
      Object.keys(merged.slots).length > 0 &&
      !(placement.slotId in merged.slots)
    ) {
      conflicts.push({
        code: 'placement_missing_slot',
        targetId: placement.placementId,
        message: `Placement "${placement.placementId}" targets removed slot "${placement.slotId}".`,
      })
    }
    slotCounts.set(
      placement.slotId,
      (slotCounts.get(placement.slotId) ?? 0) + 1,
    )
  }

  // Slot cardinality checks
  for (const [slotId, slot] of Object.entries(merged.slots)) {
    const count = slotCounts.get(slotId) ?? 0
    if (slot.required && count === 0) {
      conflicts.push({
        code: 'required_slot_empty',
        targetId: slotId,
        message: `Required slot "${slotId}" has no placement.`,
      })
    }
    if (slot.maxItems !== undefined && count > slot.maxItems) {
      conflicts.push({
        code: 'slot_cardinality_exceeded',
        targetId: slotId,
        message: `Slot "${slotId}" allows at most ${slot.maxItems} placements, got ${count}.`,
      })
    }
  }

  // Instantaneous cycle check on wires if present
  if (merged.wires && merged.wires.length > 0) {
    const adj = new Map<string, Set<string>>()
    for (const w of merged.wires) {
      if ((w.delaySteps ?? 0) >= 1) continue
      const set = adj.get(w.fromNodeId) ?? new Set<string>()
      set.add(w.toNodeId)
      adj.set(w.fromNodeId, set)
    }
    const state = new Map<string, 'visiting' | 'done'>()
    const path: string[] = []
    const dfs = (node: string): string[] | null => {
      if (state.get(node) === 'done') return null
      if (state.get(node) === 'visiting') {
        return [...path.slice(path.indexOf(node)), node]
      }
      state.set(node, 'visiting')
      path.push(node)
      for (const next of adj.get(node) ?? []) {
        const cycle = dfs(next)
        if (cycle) return cycle
      }
      path.pop()
      state.set(node, 'done')
      return null
    }
    for (const node of adj.keys()) {
      const cycle = dfs(node)
      if (cycle) {
        conflicts.push({
          code: 'instantaneous_cycle',
          targetId: cycle.join(' -> '),
          message: `Merged composition contains an instantaneous cycle: ${cycle.join(' -> ')}.`,
        })
        break
      }
    }
  }

  return conflicts
}

/**
 * Performs a 3-way structural merge (`base`, `left`, `right`) over identified
 * composition objects. Non-overlapping edits combine cleanly and re-validate all
 * invariants; conflicting edits preserve the last usable revision cleanly.
 */
export function mergeCompositions(
  base: MergeableCompositionDoc,
  left: MergeableCompositionDoc,
  right: MergeableCompositionDoc,
  options?: {
    readonly mergedRevisionId?: string
    readonly lastUsableRevision?: string
  },
): CompositionMergeResult {
  const preservedLastUsableRevision =
    options?.lastUsableRevision ?? base.revisionId

  if (left.schemaVersion < base.schemaVersion || right.schemaVersion < base.schemaVersion) {
    return {
      status: 'conflict',
      merged: null,
      conflicts: [
        {
          code: 'incompatible_schema_write',
          targetId: base.compositionId,
          message: `Cannot merge historical schema (left=v${left.schemaVersion}, right=v${right.schemaVersion}) into base schema v${base.schemaVersion}.`,
        },
      ],
      preservedLastUsableRevision,
      preservedDocument: structuredClone(base),
    }
  }

  const leftOps = diffCompositionDocs(base, left)
  const rightOps = diffCompositionDocs(base, right)
  const conflicts: Array<StructuralMergeConflict> = []

  // Detect direct structural conflicts between leftOps and rightOps
  const rightRemovedRoles = new Set(
    rightOps
      .filter((o): o is Extract<StructuralEditOp, { kind: 'RemoveRole' }> => o.kind === 'RemoveRole')
      .map((o) => o.roleId),
  )
  const leftRemovedRoles = new Set(
    leftOps
      .filter((o): o is Extract<StructuralEditOp, { kind: 'RemoveRole' }> => o.kind === 'RemoveRole')
      .map((o) => o.roleId),
  )
  const rightRemovedSlots = new Set(
    rightOps
      .filter((o): o is Extract<StructuralEditOp, { kind: 'RemoveSlot' }> => o.kind === 'RemoveSlot')
      .map((o) => o.slotId),
  )
  const leftRemovedSlots = new Set(
    leftOps
      .filter((o): o is Extract<StructuralEditOp, { kind: 'RemoveSlot' }> => o.kind === 'RemoveSlot')
      .map((o) => o.slotId),
  )

  // Check placement conflicts (concurrent different moves/deletes or targeting removed role/slot)
  for (const lOp of leftOps) {
    if (lOp.kind === 'MovePlacement' || lOp.kind === 'InsertPlacement') {
      const placementId =
        lOp.kind === 'MovePlacement' ? lOp.placementId : lOp.placement.placementId
      const targetSlot =
        lOp.kind === 'MovePlacement' ? lOp.slotId : lOp.placement.slotId
      const roleId =
        lOp.kind === 'MovePlacement'
          ? base.placements[placementId]?.roleId
          : lOp.placement.roleId
      const slotRoleId = base.slots[targetSlot]?.roleId

      if (rightRemovedSlots.has(targetSlot)) {
        conflicts.push({
          code: 'slot_deleted_conflict',
          targetId: targetSlot,
          message: `Local branch moved/inserted placement "${placementId}" into slot "${targetSlot}", which upstream removed.`,
          leftOp: lOp.kind,
          rightOp: 'RemoveSlot',
        })
      }
      if (roleId && rightRemovedRoles.has(roleId)) {
        conflicts.push({
          code: 'role_deleted_conflict',
          targetId: roleId,
          message: `Local branch edited placement "${placementId}" for role "${roleId}", which upstream removed.`,
          leftOp: lOp.kind,
          rightOp: 'RemoveRole',
        })
      }
      if (slotRoleId && rightRemovedRoles.has(slotRoleId)) {
        conflicts.push({
          code: 'role_deleted_conflict',
          targetId: slotRoleId,
          message: `Local branch placed "${placementId}" in slot "${targetSlot}" owned by role "${slotRoleId}", which upstream removed.`,
          leftOp: lOp.kind,
          rightOp: 'RemoveRole',
        })
      }

      for (const rOp of rightOps) {
        if (
          rOp.kind === 'MovePlacement' &&
          rOp.placementId === placementId &&
          !sameJson(lOp, rOp)
        ) {
          conflicts.push({
            code: 'concurrent_placement_move',
            targetId: placementId,
            message: `Both branches moved placement "${placementId}" to different targets.`,
            leftOp: lOp.kind,
            rightOp: rOp.kind,
          })
        }
        if (rOp.kind === 'RemovePlacement' && rOp.placementId === placementId) {
          conflicts.push({
            code: 'move_delete_conflict',
            targetId: placementId,
            message: `Local branch moved placement "${placementId}" while upstream removed it.`,
            leftOp: lOp.kind,
            rightOp: rOp.kind,
          })
        }
      }
    }

    if (lOp.kind === 'SetProperty') {
      for (const rOp of rightOps) {
        if (
          rOp.kind === 'SetProperty' &&
          rOp.key === lOp.key &&
          !sameJson(lOp.value, rOp.value)
        ) {
          conflicts.push({
            code: 'concurrent_property_edit',
            targetId: lOp.key,
            message: `Both branches edited setting "${lOp.key}" to conflicting values.`,
            leftOp: lOp.kind,
            rightOp: rOp.kind,
          })
        }
      }
    }

    if (lOp.kind === 'UpdateImplementation') {
      for (const rOp of rightOps) {
        if (
          rOp.kind === 'UpdateImplementation' &&
          rOp.definitionId === lOp.definitionId &&
          !sameJson(lOp.source, rOp.source)
        ) {
          conflicts.push({
            code: 'concurrent_implementation_edit',
            targetId: lOp.definitionId,
            message: `Both branches modified implementation "${lOp.definitionId}" with different source.`,
            leftOp: lOp.kind,
            rightOp: rOp.kind,
          })
        }
      }
    }
  }

  // Symmetric check: right moves/inserts targeting left removed roles/slots
  for (const rOp of rightOps) {
    if (rOp.kind === 'MovePlacement' || rOp.kind === 'InsertPlacement') {
      const placementId =
        rOp.kind === 'MovePlacement' ? rOp.placementId : rOp.placement.placementId
      const targetSlot =
        rOp.kind === 'MovePlacement' ? rOp.slotId : rOp.placement.slotId
      const roleId =
        rOp.kind === 'MovePlacement'
          ? base.placements[placementId]?.roleId
          : rOp.placement.roleId
      if (leftRemovedSlots.has(targetSlot)) {
        conflicts.push({
          code: 'slot_deleted_conflict',
          targetId: targetSlot,
          message: `Upstream moved/inserted placement "${placementId}" into slot "${targetSlot}", which local branch removed.`,
          leftOp: 'RemoveSlot',
          rightOp: rOp.kind,
        })
      }
      if (roleId && leftRemovedRoles.has(roleId)) {
        conflicts.push({
          code: 'role_deleted_conflict',
          targetId: roleId,
          message: `Upstream edited placement "${placementId}" for role "${roleId}", which local branch removed.`,
          leftOp: 'RemoveRole',
          rightOp: rOp.kind,
        })
      }
    }
  }

  if (conflicts.length > 0) {
    return {
      status: 'conflict',
      merged: null,
      conflicts,
      preservedLastUsableRevision,
      preservedDocument: structuredClone(base),
    }
  }

  // Apply non-overlapping edits from both branches onto base
  let merged: MergeableCompositionDoc = {
    ...structuredClone(base),
    revisionId:
      options?.mergedRevisionId ??
      `merged:${base.revisionId}:${left.revisionId}+${right.revisionId}`,
    schemaVersion: Math.max(
      base.schemaVersion,
      left.schemaVersion,
      right.schemaVersion,
    ),
  }
  for (const op of leftOps) {
    merged = applyStructuralOp(merged, op)
  }
  for (const op of rightOps) {
    merged = applyStructuralOp(merged, op)
  }

  // Re-validate all structural & graph invariants on the merged result
  const invariantConflicts = validateMergedInvariants(base, merged)
  if (invariantConflicts.length > 0) {
    return {
      status: 'conflict',
      merged: null,
      conflicts: invariantConflicts,
      preservedLastUsableRevision,
      preservedDocument: structuredClone(base),
    }
  }

  return {
    status: 'merged',
    merged,
    appliedLeftOps: leftOps,
    appliedRightOps: rightOps,
    conflicts: [],
  }
}
