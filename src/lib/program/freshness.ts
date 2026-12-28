// Computational freshness & input-signature tracking for Programmable Canvas (`MM-02`).
//
// Separates layout-only changes (node positions, notes, groups, canvas name) from
// computational changes (parameters, uploaded asset bindings, bypass/mute flags,
// incoming wires, tweaks, pins). Allows the UI to keep the previous successful
// preview visible while truthfully marking it as "Previous result · Inputs changed"
// whenever inputs change after a run — including edits made while a run is in flight.
import type {
  JsonValue,
  ProgramDefinition,
  ProgramNode,
  ProgramRunReceipt,
} from './contracts'

export type RunBasis = {
  runId?: string
  definitionRevision: number
  nodeSignatures: Record<string, string>
  reattached?: boolean
  reattachedMismatch?: boolean
}

export type NodeFreshness = {
  hasOutput: boolean
  isCurrent: boolean
  isStale: boolean
  reason?: 'inputs_changed' | 'upstream_stale' | 'run_mismatch' | 'server_stale'
  runId?: string
}

/** Deterministic sorted-key JSON serialization so object property order never triggers false staleness. */
export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(record[k])}`).join(',')}}`
}

/** Extract only the computational fields of a node (never positions, layout, or canvas metadata). */
function computationalNodeSelf(
  node: ProgramNode,
  tweak: JsonValue | undefined,
  pin: unknown,
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: node.id,
    kind: node.kind,
    block_id: node.block_id,
    bypassed: Boolean(node.bypassed),
    muted: Boolean(node.muted),
    parameters: node.parameters ?? {},
    inputs: node.inputs.map((p) => ({ id: p.id, shape_id: p.shape_id })),
    outputs: node.outputs.map((p) => ({ id: p.id, shape_id: p.shape_id })),
  }
  if (tweak !== undefined) base.tweak = tweak
  if (pin !== undefined) base.pin = pin
  switch (node.kind) {
    case 'source':
      base.selector = node.selector
      break
    case 'sentinel':
      base.question = node.question
      base.watch = node.watch
      base.target_derivation_id = node.target_derivation_id
      break
    case 'rule':
      base.expression_root = node.expression_root
      break
    case 'stochastic':
      base.affordance_id = node.affordance_id
      break
    case 'verify':
      base.verifier_id = node.verifier_id
      break
    case 'fold':
      base.target_derivation_id = node.target_derivation_id
      break
    case 'human_input':
      base.prompt = node.prompt
      base.coordination_stream = node.coordination_stream
      break
    case 'sink':
      base.sink_id = node.sink_id
      base.asserts = node.asserts
      base.effect = node.effect
      break
    case 'compound':
      base.interior_program_id = node.interior_program_id
      base.pinned_content_id = node.pinned_content_id
      break
    case 'view':
      base.surface_id = node.surface_id
      break
    case 'external_endpoint':
      base.external = node
      break
  }
  return base
}

/**
 * Compute a deterministic computational input signature for every node in `program`.
 * Includes each node's computational config, active tweaks/pins, incoming wires, and
 * recursively upstream node signatures. Completely invariant to layout moves, notes,
 * groups, collapsed state, and canvas title/intent edits.
 */
export function computeNodeInputSignatures(
  program: ProgramDefinition,
  tweaks: Record<string, JsonValue> = {},
  pins: Record<string, unknown> = {},
): Record<string, string> {
  const byId = new Map(program.nodes.map((node) => [node.id, node]))
  const incoming = new Map<
    string,
    Array<{ from_node: string; from_port: string; to_port: string }>
  >()
  for (const edge of program.edges) {
    const list = incoming.get(edge.to_node) ?? []
    list.push({
      from_node: edge.from_node,
      from_port: edge.from_port,
      to_port: edge.to_port,
    })
    incoming.set(edge.to_node, list)
  }
  for (const list of incoming.values()) {
    list.sort((a, b) =>
      `${a.to_port}:${a.from_node}:${a.from_port}`.localeCompare(
        `${b.to_port}:${b.from_node}:${b.from_port}`,
      ),
    )
  }

  const memo = new Map<string, string>()
  const visiting = new Set<string>()

  const sigOf = (nodeId: string): string => {
    const cached = memo.get(nodeId)
    if (cached !== undefined) return cached
    if (visiting.has(nodeId)) return `"cycle:${nodeId}"`
    const node = byId.get(nodeId)
    if (!node) return `"missing:${nodeId}"`
    visiting.add(nodeId)
    const upstream = (incoming.get(nodeId) ?? []).map((edge) => ({
      from_node: edge.from_node,
      from_port: edge.from_port,
      to_port: edge.to_port,
      upstream_sig: sigOf(edge.from_node),
    }))
    const signature = stableSerialize({
      self: computationalNodeSelf(node, tweaks[nodeId], pins[nodeId]),
      upstream,
    })
    visiting.delete(nodeId)
    memo.set(nodeId, signature)
    return signature
  }

  const out: Record<string, string> = {}
  for (const node of program.nodes) {
    out[node.id] = sigOf(node.id)
  }
  return out
}

/**
 * Evaluate whether a node's displayed receipt output matches the current graph inputs.
 */
export function evaluateNodeFreshness(
  nodeId: string,
  currentSignatures: Record<string, string>,
  receipt: ProgramRunReceipt | undefined,
  receiptBasis: RunBasis | undefined,
): NodeFreshness {
  const inspection = receipt?.inspections[nodeId]
  const outRef = inspection?.outputs
  const hasOutput = Boolean(
    outRef &&
      'value' in outRef &&
      outRef.value !== undefined &&
      outRef.value !== null,
  )
  if (!receipt || !inspection || !hasOutput) {
    return {
      hasOutput: false,
      isCurrent: false,
      isStale: Boolean(inspection?.stale),
      reason: inspection?.stale ? 'server_stale' : undefined,
      runId: receipt?.run_id,
    }
  }
  if (receiptBasis?.reattachedMismatch) {
    return {
      hasOutput: true,
      isCurrent: false,
      isStale: true,
      reason: 'run_mismatch',
      runId: receipt.run_id,
    }
  }
  if (inspection.stale) {
    return {
      hasOutput: true,
      isCurrent: false,
      isStale: true,
      reason: 'server_stale',
      runId: receipt.run_id,
    }
  }
  const producedSig = receiptBasis?.nodeSignatures[nodeId]
  const currentSig = currentSignatures[nodeId]
  if (producedSig !== undefined && currentSig !== undefined && producedSig !== currentSig) {
    return {
      hasOutput: true,
      isCurrent: false,
      isStale: true,
      reason: 'inputs_changed',
      runId: receipt.run_id,
    }
  }
  return {
    hasOutput: true,
    isCurrent: true,
    isStale: false,
    runId: receipt.run_id,
  }
}
