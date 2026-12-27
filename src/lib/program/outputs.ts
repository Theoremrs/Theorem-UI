// SOURCING: none — reading a program's declared outputs (metadata.outputs) and a run
// receipt's inline node values; Theorem's run_result answers the same shape when it is read
// from a run id instead.
import type {
  ProgramDefinition,
  ProgramNode,
  ProgramRunReceipt,
} from './contracts'
import {
  mediaValue,
  mixedValue,
  publishedValue,
  videoValue,
} from './media-contracts'
import type { OperationDescriptor, ProgramOutput } from './media-contracts'
import { declaredParameters } from './parameters'

const declared = (program: ProgramDefinition): Array<ProgramOutput> => {
  const found = (program.metadata as Record<string, unknown> | undefined)
    ?.outputs
  return Array.isArray(found) ? (found as Array<ProgramOutput>) : []
}

/**
 * The images and artifacts a run made. Declared outputs come first and by name; with none
 * declared, every node's value that is an image or artifact, except what a source only read.
 */
export function outputsOfReceipt(
  receipt: ProgramRunReceipt,
  program: ProgramDefinition,
): Array<ProgramOutput> {
  const valueOf = (nodeId: string) => {
    const value = receipt.inspections[nodeId]?.outputs
    return value?.storage === 'inline' ? value.value : undefined
  }
  const named = declared(program)
  if (named.length)
    return named.flatMap((output) => {
      const value = valueOf(output.nodeId)
      return value === undefined ? [] : [{ ...output, value }]
    })
  return program.nodes.flatMap((node): Array<ProgramOutput> => {
    if (node.kind === 'source') return []
    const value = valueOf(node.id)
    const kind = mixedValue(value)
      ? 'mixed_artifact'
      : mediaValue(value) || videoValue(value)
        ? 'media'
        : publishedValue(value)
          ? 'published_artifact'
          : undefined
    if (value === undefined || !kind) return []
    return [{ name: node.id, nodeId: node.id, port: '', kind, value }]
  })
}

/**
 * What a result is called: the title the person set on its node, else the block's name.
 * A title still at the contract's default was not set by anyone.
 */
export function resultTitle(
  node: ProgramNode | undefined,
  operation: OperationDescriptor | undefined,
): string | undefined {
  const set = node?.parameters?.title
  const unset =
    node &&
    declaredParameters(node).find((parameter) => parameter.name === 'title')
      ?.defaultValue
  if (typeof set === 'string' && set.trim() && set !== unset) return set
  return operation?.class_name ?? undefined
}
