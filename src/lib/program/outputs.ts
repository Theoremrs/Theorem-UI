// SOURCING: none — reading a program's declared outputs (metadata.outputs) and a run
// receipt's inline node values; Theorem's run_result answers the same shape when it is read
// from a run id instead.
import type { ProgramDefinition, ProgramRunReceipt } from './contracts'
import { mediaValue, mixedValue, publishedValue } from './media-contracts'
import type { ProgramOutput } from './media-contracts'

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
      : mediaValue(value)
        ? 'media'
        : publishedValue(value)
          ? 'published_artifact'
          : undefined
    if (value === undefined || !kind) return []
    return [{ name: node.id, nodeId: node.id, port: '', kind, value }]
  })
}
