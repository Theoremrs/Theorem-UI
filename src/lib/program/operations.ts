// SOURCING: @tanstack/react-query over the catalog. An operation's effect and availability
// are the server's descriptor; nothing here infers them from a block's name or kind.
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { loadCatalog, programKeys } from './api'
import type { CatalogEntry, ProgramDefinition, ProgramNode } from './contracts'
import { blockedBy } from './media-contracts'
import type { OperationDescriptor } from './media-contracts'

export type Operations = ReadonlyMap<string, OperationDescriptor>

export function useOperations(): Operations {
  const catalog = useQuery({
    queryKey: programKeys.catalog(),
    queryFn: loadCatalog,
  })
  return useMemo(
    () => new Map((catalog.data ?? []).map((entry) => [entry.id, entry])),
    [catalog.data],
  )
}

/**
 * The effect a new sink is authored with: the descriptor's, and for a server that does not
 * report one yet, what its contract says about side effects, as before.
 */
export function sinkEffect(entry: CatalogEntry): 'external' | 'advisory' {
  const { effect } = entry as OperationDescriptor
  if (effect) return effect === 'external' ? 'external' : 'advisory'
  return entry.contract?.capabilities.some(
    (capability) => capability.has_side_effects,
  )
    ? 'external'
    : 'advisory'
}

/** Nodes that send outside Theorem: the server says so, or the program already does. */
export const externalNodes = (
  program: ProgramDefinition,
  operations: Operations,
): Array<ProgramNode> =>
  program.nodes.filter(
    (node) =>
      !node.muted &&
      (operations.get(node.block_id)?.effect === 'external' ||
        (node.kind === 'sink' && node.effect === 'external')),
  )

export const blockedNodes = (
  program: ProgramDefinition,
  operations: Operations,
) =>
  program.nodes.flatMap((node) => {
    if (node.muted) return []
    const blocked = blockedBy(operations.get(node.block_id))
    return blocked ? [{ node, ...blocked }] : []
  })

/** An external operation in a program that only advises, or in a sink that says it does. */
export const needsApproval = (
  program: ProgramDefinition,
  operations: Operations,
) => {
  const external = externalNodes(program, operations)
  return (
    external.length > 0 &&
    (program.authority === 'advisory' ||
      external.some(
        (node) => node.kind === 'sink' && node.effect !== 'external',
      ))
  )
}

/** The same program, asking its person before it sends anything. */
export function requiringApproval(
  program: ProgramDefinition,
  operations: Operations,
): ProgramDefinition {
  const external = new Set(
    externalNodes(program, operations).map((node) => node.id),
  )
  return {
    ...program,
    authority: 'authorization_commit',
    approval:
      program.approval.mode === 'preapproved_within_grants'
        ? program.approval
        : { ...program.approval, mode: 'require_side_effects' },
    nodes: program.nodes.map((node) =>
      node.kind === 'sink' && external.has(node.id)
        ? { ...node, effect: 'external' }
        : node,
    ),
  }
}
