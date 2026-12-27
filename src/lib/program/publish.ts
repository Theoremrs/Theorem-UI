// SOURCING: none — reads of a program definition and of Theorem's own refusal text, so
// publishing can say in plain words what it covers. Theorem decides what may run.
import type { ProgramDefinition, ProgramNode } from './contracts'

/** A step that can reach the machine Theorem runs on. */
export type HostStep = {
  nodeId: string
  kind: 'code' | 'person' | 'worker' | 'nested'
  /** The code a code step runs, when the definition carries it as text. */
  source?: string
  /** The host of a worker address written into the program. */
  address?: string
}

const CODE_BLOCKS = new Set(['theorem.code.quickjs', 'theorem.code.wasm'])

function codeNodes(program: ProgramDefinition): Record<string, unknown> {
  const nodes: unknown = program.metadata['code_nodes']
  return typeof nodes === 'object' && nodes !== null && !Array.isArray(nodes)
    ? (nodes as Record<string, unknown>)
    : {}
}

function textSource(authored: unknown): string | undefined {
  if (typeof authored !== 'object' || authored === null) return undefined
  const { source } = authored as { source?: unknown }
  return typeof source === 'string' && source.length > 0 ? source : undefined
}

/** Only the host: an address can carry a password or a token. */
function workerAddress(node: ProgramNode): string | undefined {
  const written =
    node.parameters?.['workerUrl'] ?? node.parameters?.['worker_url']
  if (typeof written !== 'string' || !written.trim()) return undefined
  try {
    return new URL(written.trim()).host || 'an unreadable address'
  } catch {
    return 'an unreadable address'
  }
}

export function hostSteps(program: ProgramDefinition): Array<HostStep> {
  const authored = codeNodes(program)
  return program.nodes.flatMap((node): Array<HostStep> => {
    const steps: Array<HostStep> = []
    const authoredNode = Object.hasOwn(authored, node.id)
      ? authored[node.id]
      : undefined
    if (CODE_BLOCKS.has(node.block_id) || authoredNode !== undefined) {
      steps.push({
        nodeId: node.id,
        kind: 'code',
        source: textSource(authoredNode),
      })
    }
    if (node.block_id.startsWith('theorem.person.')) {
      steps.push({ nodeId: node.id, kind: 'person' })
    }
    const address = workerAddress(node)
    if (address) steps.push({ nodeId: node.id, kind: 'worker', address })
    if (node.kind === 'compound') {
      steps.push({ nodeId: node.id, kind: 'nested' })
    }
    return steps
  })
}

/** When a program starts without a person, in words; undefined for one that never does. */
export function startsOnItsOwn(program: ProgramDefinition): string | undefined {
  const { trigger } = program
  if (trigger.kind === 'schedule') return `on the schedule ${trigger.cron}`
  if (trigger.kind === 'coordination_stream') {
    return trigger.stream
      ? `when something arrives on the stream ${trigger.stream}`
      : 'when something arrives on its coordination stream'
  }
  if (trigger.kind === 'graph_change') return 'when the workspace graph changes'
  return undefined
}

/**
 * Why Theorem refused a step host access, read from its refusal. It has one stable code
 * and two sentences: `unpublished` is the one it gives a person who has host access and
 * ran a version nobody with host access published, so publishing it helps. Any other
 * refusal is `no-access`, where publishing it oneself would not.
 */
export function hostRefusal(
  failure: string | undefined,
): 'unpublished' | 'no-access' | undefined {
  if (!failure?.includes('host_access_refused')) return undefined
  return failure.includes('has no publication by anyone holding host access')
    ? 'unpublished'
    : 'no-access'
}
