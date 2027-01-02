// SOURCING: none. TypeScript mirror of the `theorem-patch` crate's wire contract
// (rustyredcore_THG/crates/theorem-patch/src: host.rs, patch.rs, spec.rs, item.rs,
// eval.rs, diagnose.rs, route.rs, convert.rs). Field names, tags and snake_case are
// the crate's serde output; optional fields are the ones serde skips when empty.
// The golden shapes are pinned in types.test.ts against the crate's own tests.

import type { EffectQuote, ProgramOutput } from '@/lib/program/media-contracts'

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | Array<JsonValue>
  | { [key: string]: JsonValue }

export type JsonObject = { [key: string]: JsonValue }

// ---- item.rs ---------------------------------------------------------------

/** Where an item's content lives. Tagged by `at`. */
export type Body =
  | { at: 'inline'; value: JsonValue }
  | { at: 'ref'; uri: string; digest?: string; bytes?: number }

/** One unit of content on a wire. `kind` is an open MIME-shaped string. */
export type Item = {
  kind: string
  body: Body
  /** Descriptive only (name, dimensions, provenance). Never part of identity. */
  meta?: JsonObject
}

/** What a port holds and a wire carries. */
export type Bundle = Array<Item>

/** Items per output port name. */
export type Outputs = Record<string, Bundle>

// ---- spec.rs ---------------------------------------------------------------

export type Effect = 'pure' | 'reads' | 'generates' | 'acts'

export type PortSpec = {
  name: string
  title?: string
  /** Kind patterns. Empty means anything. */
  kinds: Array<string>
  required: boolean
  many: boolean
  role?: string
  description?: string
}

export type OperatorSpec = {
  id: string
  title: string
  summary?: string
  family?: string
  version: string
  inputs: Array<PortSpec>
  outputs: Array<PortSpec>
  /** JSON Schema (`type: object`) for parameters. */
  params: JsonSchema
  effect: Effect
  source?: string
  hints?: Record<string, JsonValue>
}

/** The subset of JSON Schema the interface reads. Anything else is kept as-is. */
export type JsonSchema = {
  type?: string | Array<string>
  title?: string
  description?: string
  format?: string
  enum?: Array<JsonValue>
  default?: JsonValue
  minimum?: number
  maximum?: number
  examples?: Array<JsonValue>
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: Array<string>
  [key: string]: unknown
}

// ---- patch.rs --------------------------------------------------------------

export type Node = {
  id: string
  op: string
  params?: JsonObject
  label?: string
  disabled?: boolean
  /** Presentation the engine never reads: position, size, collapsed state. */
  ui?: JsonValue
}

export type Endpoint = {
  node: string
  /** Empty or absent on the target: route each item to the port that fits it. */
  port?: string
}

export type Wire = {
  id: string
  from: Endpoint
  to: Endpoint
  role?: string
  /** Position among wires into the same node. Ties break by id. */
  order?: number
}

export type Patch = {
  id: string
  title?: string
  nodes: Array<Node>
  wires: Array<Wire>
  meta?: Record<string, JsonValue>
}

export type PatchEdit =
  | { edit: 'add_node'; node: Node }
  | { edit: 'remove_node'; node_id: string }
  | { edit: 'set_param'; node_id: string; name: string; value: JsonValue }
  | { edit: 'set_operator'; node_id: string; op: string }
  | { edit: 'set_label'; node_id: string; label: string | null }
  | { edit: 'set_disabled'; node_id: string; disabled: boolean }
  | { edit: 'set_ui'; node_id: string; ui: JsonValue }
  | { edit: 'connect'; wire: Wire }
  | { edit: 'disconnect'; wire_id: string }
  | {
      edit: 'set_wire'
      wire_id: string
      to_port?: string
      /** `null` clears the role; absent leaves it. */
      role?: string | null
      order?: number
    }
  | { edit: 'set_title'; title: string }

// ---- route.rs / convert.rs -------------------------------------------------

export type Need = { port?: string; message: string }

export type Unused = {
  wire_id: string
  kind: string
  count: number
  reason: string
}

export type Conversion = { port: string; from: string; to: string; via: string }

// ---- eval.rs ---------------------------------------------------------------

/** Tagged by `target`, content in `node_id`. */
export type Target = { target: 'all' } | { target: 'node'; node_id: string }

export type Force = 'none' | 'target' | 'all'

export type NodeState =
  | 'done'
  | 'cached'
  | 'bypassed'
  | 'waiting'
  | 'failed'
  | 'blocked'
  | 'cancelled'

export type NodeRun = {
  node_id: string
  state: NodeState
  key?: string
  outputs?: Outputs
  message?: string
  needs?: Array<Need>
  blocked_by?: Array<string>
  conversions?: Array<Conversion>
  unused?: Array<Unused>
  detail?: JsonValue
  elapsed_ms: number
}

export type Phase =
  | 'started'
  | 'progress'
  | 'done'
  | 'cached'
  | 'bypassed'
  | 'waiting'
  | 'failed'
  | 'blocked'
  | 'cancelled'

export type RunEvent = {
  seq: number
  node_id: string
  phase: Phase
  message?: string
  fraction?: number
  /** The node's result, on the event that settles it. */
  settled?: NodeRun
}

export type RunReport = {
  order: Array<string>
  nodes: Record<string, NodeRun>
  executed: number
  reused: number
}

export type Freshness = 'current' | 'stale' | 'empty'

export type NodeStatus = {
  freshness: Freshness
  outputs?: Outputs
  key?: string
  needs?: Array<Need>
}

// ---- diagnose.rs -----------------------------------------------------------

export type Level = 'note' | 'needs' | 'warning' | 'problem'

export type Diagnostic = {
  level: Level
  code: string
  message: string
  node_id?: string
  wire_id?: string
  port?: string
}

// ---- host.rs ---------------------------------------------------------------

export const ASSET_URI_PREFIX = 'asset:'

export type PatchRequest =
  | { action: 'catalog'; query?: string; family?: string; limit?: number }
  | { action: 'describe'; op: string }
  | { action: 'list'; space_id?: string }
  | { action: 'create'; title?: string; space_id?: string; patch?: Patch }
  | { action: 'get'; patch_id: string }
  | {
      action: 'edit'
      patch_id: string
      edits: Array<PatchEdit>
      base_revision?: number
    }
  | { action: 'move'; patch_id: string; space_id: string | null }
  | { action: 'delete'; patch_id: string }
  | { action: 'run'; patch_id: string; target?: Target; force?: Force }
  | { action: 'run_status'; run_id: string; after_seq?: number }
  | { action: 'cancel'; run_id: string }
  | {
      action: 'adopt_program_run'
      patch_id: string
      node_id: string
      program_run_id: string
      program_node_id?: string
    }
  | { action: 'publish'; patch_id: string }
  | { action: 'unpublish'; patch_id: string }

export type PatchSummary = {
  id: string
  title: string
  space_id?: string
  revision: number
  /** RFC 3339. */
  updated_at: string
  node_count: number
  published?: boolean
}

export type PatchView = {
  patch: Patch
  revision: number
  space_id?: string
  updated_at?: string
  published?: boolean
  /** Spec of every operator the patch uses, by operator id. */
  specs: Record<string, OperatorSpec>
  /** Where each node stands, by node id. */
  status: Record<string, NodeStatus>
  diagnostics: Array<Diagnostic>
}

export type RunView = {
  run_id: string
  patch_id: string
  done: boolean
  events: Array<RunEvent>
  last_seq: number
  report?: RunReport
}

export type PatchResponse =
  | { result: 'catalog'; operators: Array<OperatorSpec>; total: number }
  | { result: 'operator'; spec: OperatorSpec }
  | { result: 'patches'; patches: Array<PatchSummary> }
  | {
      result: 'patch'
      view: PatchView
      /**
       * What `adopt_program_run` did. `superseded`: a newer run's picture (`currentRunId`) is
       * already on the block and stays. An engine that says nothing adopted the run.
       */
      adoption?: {
        programRunId: string
        outcome: 'adopted' | 'superseded'
        currentRunId?: string
      }
    }
  | { result: 'deleted'; patch_id: string }
  | { result: 'run'; run: RunView }
  | { result: 'refused'; code: string; message: string }

/** Stable refusal codes (host.rs `refusal`). */
export const REFUSAL = {
  notFound: 'not_found',
  staleRevision: 'stale_revision',
  invalidEdit: 'invalid_edit',
  unknownOperator: 'unknown_operator',
  unknownRun: 'unknown_run',
  operationNotRunning: 'operation_not_running',
  notAllowed: 'not_allowed',
} as const

/** Custody-governed `program_run` envelope attached to a patch node's `NodeRun.detail`. */
export type PendingProgramRun = {
  kind: 'program_run'
  partId: string | null
  nodeId: string
  programId: string
  name: string
  /**
   * `failed` is ours: the run is over without a picture; kept to say why and offer a retry.
   * `interrupted` is the host's: the run stopped but can be resumed, so it is kept under read.
   */
  state:
    | 'awaiting_approval'
    | 'started'
    | 'running'
    | 'parked'
    | 'failed'
    | 'interrupted'
  proposalId: string | null
  runId: string | null
  outputs: Array<ProgramOutput>
  effects: Array<EffectQuote>
  granted?: boolean
  /** The pictures a failed batch made were kept on the canvas: kept once, also after reopening. */
  kept?: boolean
  /** Downstream patch node originally targeted for execution, to continue after adoption. */
  continuationTargetId?: string
  /** The step of a multi-step run whose picture belongs on this block. */
  programNodeId?: string
}

const PENDING_PROGRAM_STATES = new Set<PendingProgramRun['state']>([
  'awaiting_approval',
  'started',
  'running',
  'parked',
  'failed',
  'interrupted',
])

/** A run exists and is not over: started, running or parked. */
export const isLiveProgramRun = (pending: PendingProgramRun | undefined) =>
  pending?.state === 'started' ||
  pending?.state === 'running' ||
  pending?.state === 'parked'

/** Parse a `program_run` detail object from a `NodeRun.detail` payload, or return undefined. */
export function readPendingProgramRun(
  detail: JsonValue | undefined,
): PendingProgramRun | undefined {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail))
    return undefined
  const record = detail as Record<string, unknown>
  if (record.kind !== 'program_run' && record.type !== 'program_run')
    return undefined
  const nodeId = typeof record.nodeId === 'string' ? record.nodeId : ''
  const programId = typeof record.programId === 'string' ? record.programId : ''
  const state =
    typeof record.state === 'string' &&
    PENDING_PROGRAM_STATES.has(record.state as PendingProgramRun['state'])
      ? (record.state as PendingProgramRun['state'])
      : undefined
  if (!nodeId || !programId || !state) return undefined
  return {
    kind: 'program_run',
    partId: typeof record.partId === 'string' ? record.partId : null,
    nodeId,
    programId,
    name:
      typeof record.name === 'string' && record.name
        ? record.name
        : 'Media run',
    state,
    proposalId:
      typeof record.proposalId === 'string' ? record.proposalId : null,
    runId: typeof record.runId === 'string' ? record.runId : null,
    outputs: Array.isArray(record.outputs)
      ? (record.outputs as Array<ProgramOutput>)
      : [],
    effects: Array.isArray(record.effects)
      ? (record.effects as Array<EffectQuote>)
      : [],
    ...(typeof record.granted === 'boolean' ? { granted: record.granted } : {}),
    ...(record.kept === true ? { kept: true } : {}),
    ...(typeof record.continuationTargetId === 'string'
      ? { continuationTargetId: record.continuationTargetId }
      : {}),
    ...(typeof record.programNodeId === 'string'
      ? { programNodeId: record.programNodeId }
      : {}),
  }
}

/** The node has outputs downstream nodes can use (`NodeState::produced`). */
export function produced(state: NodeState): boolean {
  return state === 'done' || state === 'cached' || state === 'bypassed'
}
