// SOURCING: none — a small deterministic walk over a composition's own graph.
// Runs a pinned block and its pinned members in the host's sandbox. Wires are
// checked first; a delayed wire (`delaySteps >= 1`) feeds a later step; a member
// that fails ends the run. The server keeps the only durable record.
import type { LeafRunner } from './sandbox'
import { ReuseRefusalError } from './types'
import type {
  LoadedBlock,
  BlockPortSpec,
  BlockWireEdge,
  CompositionGraphSpec,
  CompositionNodeSpec,
  HeadlessExecutionResult,
  OperationIdentityTrace,
  StepExecutionTrace,
} from './types'

export interface RevisionResolver {
  readonly getRevision: (
    definitionId: string,
    revisionId: string,
  ) => LoadedBlock | undefined
}

export interface RevisionPinRef {
  readonly definitionId: string
  readonly revisionId: string
}

export interface CheckedGraph {
  /** Members in an order where every undelayed input is ready. */
  readonly order: ReadonlyArray<string>
  readonly delayed: ReadonlyArray<BlockWireEdge>
}

const MAX_STEPS = 256
const MAX_RECURSION_DEPTH = 16
const MAX_FANOUT = 64

const isDelayed = (edge: BlockWireEdge) => (edge.delaySteps ?? 0) >= 1

const refusal = (
  code: string,
  message: string,
  details?: Readonly<Record<string, unknown>>,
) => new ReuseRefusalError(code, message, details)

/** Why two ports cannot be joined, or undefined when they can. */
function portMismatch(
  from: BlockPortSpec,
  to: BlockPortSpec,
  converter?: string,
): string | undefined {
  if (from.direction !== 'out' || to.direction !== 'in')
    return `Direction mismatch: ${from.id} is "${from.direction}", ${to.id} is "${to.direction}".`
  if (converter) return undefined
  const differs = (a: string | undefined, b: string | undefined) => a !== b
  if (
    from.valueType !== 'any' &&
    to.valueType !== 'any' &&
    differs(from.valueType, to.valueType)
  )
    return `Port valueType mismatch: ${from.id} produces "${from.valueType}" but ${to.id} expects "${to.valueType}".`
  if (differs(from.unit, to.unit))
    return `Port unit mismatch: ${from.id} is in "${from.unit ?? 'dimensionless'}" but ${to.id} expects "${to.unit ?? 'dimensionless'}".`
  if (from.shapeId && to.shapeId && differs(from.shapeId, to.shapeId))
    return `Port shape mismatch: ${from.id} has shape "${from.shapeId}" but ${to.id} expects "${to.shapeId}".`
  return undefined
}

/**
 * Finds a cycle in the zero-delay subgraph and returns the full ordered `cyclePath`
 * (e.g. `['A', 'B', 'A']`), or `null` if the zero-delay subgraph is acyclic.
 */
function findInstantaneousCycle(
  nodeIds: ReadonlyArray<string>,
  edges: ReadonlyArray<BlockWireEdge>,
): Array<string> | null {
  const adj = new Map<string, Array<string>>()
  for (const id of nodeIds) adj.set(id, [])
  for (const edge of edges) {
    if ((edge.delaySteps ?? 0) >= 1) continue
    const list = adj.get(edge.fromNodeId) ?? []
    list.push(edge.toNodeId)
    adj.set(edge.fromNodeId, list)
  }

  const state = new Map<string, 'visiting' | 'done'>()
  const stack: Array<string> = []

  const dfs = (node: string): Array<string> | null => {
    if (state.get(node) === 'done') return null
    if (state.get(node) === 'visiting') {
      const startIdx = stack.indexOf(node)
      return [...stack.slice(startIdx), node]
    }
    state.set(node, 'visiting')
    stack.push(node)
    for (const next of adj.get(node) ?? []) {
      const found = dfs(next)
      if (found) return found
    }
    stack.pop()
    state.set(node, 'done')
    return null
  }

  for (const id of nodeIds) {
    const cycle = dfs(id)
    if (cycle) return cycle
  }
  return null
}

/** Kahn's algorithm; the caller has already refused cycles. */
function topologicalOrder(
  nodeIds: ReadonlyArray<string>,
  edges: ReadonlyArray<BlockWireEdge>,
): string[] {
  const waitingFor = new Map(
    nodeIds.map((id) => [id, edges.filter((e) => e.toNodeId === id).length]),
  )
  const ready = nodeIds.filter((id) => waitingFor.get(id) === 0)
  for (const current of ready)
    for (const edge of edges.filter((e) => e.fromNodeId === current)) {
      const left = waitingFor.get(edge.toNodeId)! - 1
      waitingFor.set(edge.toNodeId, left)
      if (left === 0) ready.push(edge.toNodeId)
    }
  return ready
}

/** The exact revision asked for, only if it can run. */
function runnable(
  resolver: RevisionResolver,
  { definitionId, revisionId }: RevisionPinRef,
  nodeId?: string,
): LoadedBlock {
  const block = resolver.getRevision(definitionId, revisionId)
  const at = nodeId === undefined ? '' : ` (member "${nodeId}")`
  const details = { nodeId, definitionId, revisionId }
  if (!block)
    throw refusal(
      'unknown_revision',
      `Pinned revision ${definitionId}@${revisionId}${at} does not exist.`,
      details,
    )
  if (!block.executable)
    throw refusal(
      'not_executable',
      `Revision ${definitionId}@${revisionId}${at} is not executable: ${block.unusableReason?.message ?? 'unsupported'}.`,
      { ...details, unusableReason: block.unusableReason },
    )
  return block
}

/** The named port. A member that declares no ports accepts any name. */
function wiredPort(
  ports: Map<string, ReadonlyArray<BlockPortSpec>>,
  edge: BlockWireEdge,
  nodeId: string,
  portId: string,
): BlockPortSpec | undefined {
  const declared = ports.get(nodeId)
  if (!declared)
    throw refusal(
      'invalid_composition',
      `Wire "${edge.id}" references unknown node (${edge.fromNodeId} -> ${edge.toNodeId}).`,
      { edgeId: edge.id, nodeId },
    )
  const port = declared.find((candidate) => candidate.id === portId)
  if (declared.length > 0 && !port)
    throw refusal(
      'port_type_mismatch',
      `Wire "${edge.id}": node "${nodeId}" has no port "${portId}".`,
      { edgeId: edge.id, nodeId, port: portId },
    )
  return port
}

/** Checks members, wires and cycles before anything is stored or run. */
export function checkCompositionGraph(
  graph: CompositionGraphSpec,
  resolver: RevisionResolver,
): CheckedGraph {
  const ports = new Map(
    graph.nodes.map((node) => {
      const block = runnable(resolver, node, node.nodeId)
      return [node.nodeId, node.ports ?? block.ports]
    }),
  )
  for (const edge of graph.edges) {
    const from = wiredPort(ports, edge, edge.fromNodeId, edge.fromPort)
    const to = wiredPort(ports, edge, edge.toNodeId, edge.toPort)
    const mismatch = from && to && portMismatch(from, to, edge.converter)
    if (mismatch)
      throw refusal('port_type_mismatch', `Wire "${edge.id}": ${mismatch}`, {
        edgeId: edge.id,
        fromNodeId: edge.fromNodeId,
        fromPort: from,
        toNodeId: edge.toNodeId,
        toPort: to,
      })
  }
  const nodeIds = graph.nodes.map((node) => node.nodeId)
  const cyclePath = findInstantaneousCycle(nodeIds, graph.edges)
  if (cyclePath)
    throw refusal(
      'instantaneous_cycle',
      `Instantaneous zero-delay cycle detected: ${cyclePath.join(' -> ')}. Declare delaySteps >= 1 with initialValue for feedback edges.`,
      { cyclePath },
    )
  return {
    order: topologicalOrder(
      nodeIds,
      graph.edges.filter((edge) => !isDelayed(edge)),
    ),
    delayed: graph.edges.filter(isDelayed),
  }
}

export interface HeadlessExecuteOptions {
  /** Where a leaf function runs: a sandbox, never this thread. */
  readonly runLeaf: LeafRunner
  /** The block's own state, handed to a leaf operation. */
  readonly state?: unknown
  readonly operationName?: string
  readonly settings?: Readonly<Record<string, unknown>>
  /** Discrete steps to execute; more than one exercises delayed wires. */
  readonly steps?: number
  readonly signal?: AbortSignal
}

/** What one whole run shares, nested members included. */
interface Run {
  readonly resolver: RevisionResolver
  readonly runLeaf: LeafRunner
  readonly signal?: AbortSignal
  spent: number
}

/** One block's place in the run. */
interface Call {
  readonly pin: RevisionPinRef
  readonly input: unknown
  readonly path: ReadonlyArray<string>
  readonly operationName?: string
  readonly parentOperationId?: string
  readonly settings?: Readonly<Record<string, unknown>>
  readonly state?: unknown
}

/** A call once its block, operation and settings are known. */
interface Opened extends Call {
  readonly block: LoadedBlock
  readonly identity: OperationIdentityTrace
  readonly settings: Readonly<Record<string, unknown>>
}

function refuseCancelled(run: Run, context: string): void {
  if (run.signal?.aborted)
    throw refusal(
      'cancelled_or_stale_epoch',
      `Execution cancelled (${context}).`,
      { reason: 'aborted', context },
    )
}

const overLimit = (
  limitKind: string,
  used: number,
  limit: number,
  path: ReadonlyArray<string>,
) =>
  refusal(
    'resource_limit_exceeded',
    `The run needs ${used} ${limitKind} at ${path.join(' -> ')}; the limit is ${limit}.`,
    { limitKind, used, limit, memberPath: path },
  )

function spendStep(run: Run, path: ReadonlyArray<string>): void {
  run.spent += 1
  if (run.spent > MAX_STEPS)
    throw overLimit('steps', run.spent, MAX_STEPS, path)
}

function open(run: Run, call: Call): Opened {
  const { pin, path } = call
  refuseCancelled(run, `enter:${pin.definitionId}@${pin.revisionId}`)
  const depth = path.length - 1
  if (depth > MAX_RECURSION_DEPTH)
    throw overLimit('recursion', depth, MAX_RECURSION_DEPTH, path)
  const block = runnable(run.resolver, pin)
  const operationName =
    call.operationName ??
    block.compositionGraph?.exportedOperation ??
    block.operations.at(0)?.name ??
    block.exportFunction ??
    'default'
  return {
    ...call,
    block,
    settings: { ...block.defaults, ...call.settings },
    identity: {
      operationId: call.parentOperationId
        ? `${call.parentOperationId}/${path.at(-1)}`
        : `op:${pin.definitionId}@${pin.revisionId}:${operationName}`,
      operationName,
      definitionId: block.definitionId,
      revisionId: block.revisionId,
      memberPath: path,
      depth,
    },
  }
}

function resultOf(
  { identity }: Opened,
  output: unknown,
  stepOutputs: ReadonlyArray<StepExecutionTrace>,
  trace: ReadonlyArray<OperationIdentityTrace>,
): HeadlessExecutionResult {
  return {
    ok: true,
    operationId: identity.operationId,
    definitionId: identity.definitionId,
    revisionId: identity.revisionId,
    output,
    stepOutputs,
    trace,
    stepsExecuted: stepOutputs.length,
  }
}

/** The result of a block that has no members. */
const singleResult = (opened: Opened, output: unknown) =>
  resultOf(
    opened,
    output,
    [
      {
        stepIndex: 0,
        nodeOutputs: { [opened.block.definitionId]: output },
        trace: [opened.identity],
      },
    ],
    [opened.identity],
  )

/** An operation may name its export; otherwise the block's own function answers. */
function exportNameOf({ block, operationName, identity }: Opened): string {
  const declared = block.operations.find(
    (operation) =>
      operation.name === identity.operationName ||
      operation.exportName === identity.operationName,
  )
  if (declared?.exportName) return declared.exportName
  if (operationName && operationName !== 'refresh') return operationName
  return block.exportFunction ?? declared?.name ?? 'default'
}

async function runFunction(run: Run, opened: Opened): Promise<unknown> {
  const { block, path } = opened
  const { definitionId, revisionId } = block
  if (!block.files || !block.entryPoint)
    throw refusal(
      'not_executable',
      `Revision ${definitionId}@${revisionId} has no code this page can run.`,
      { definitionId, revisionId },
    )
  const exportName = exportNameOf(opened)
  const result = await run.runLeaf({
    files: block.files,
    entryPoint: block.entryPoint,
    exportName,
    arg: opened.input,
    settings: opened.settings,
    state: opened.state,
  })
  refuseCancelled(run, `after:${definitionId}@${revisionId}`)
  if (result.ok) return result.value
  const details = { definitionId, revisionId, exportName, memberPath: path }
  if (result.limitKind)
    throw refusal('resource_limit_exceeded', result.error, {
      ...details,
      limitKind: result.limitKind,
    })
  throw refusal(
    'child_step_failed',
    `${definitionId}@${revisionId}.${exportName} failed: ${result.error}`,
    details,
  )
}

/** The part of the step's input a binding names, or all of it. */
function boundValue(stepInput: unknown, inputKey: string | undefined): unknown {
  if (!inputKey || !stepInput || typeof stepInput !== 'object') return stepInput
  return inputKey in stepInput
    ? (stepInput as Record<string, unknown>)[inputKey]
    : stepInput
}

/**
 * What a member receives: the step's input when nothing is wired to it, the
 * value itself from a single undelayed source, else one entry per port.
 */
function memberInput(
  graph: CompositionGraphSpec,
  nodeId: string,
  stepInput: unknown,
  outputs: Readonly<Record<string, unknown>>,
  latches: ReadonlyMap<string, unknown[]>,
): unknown {
  const incoming = graph.edges.filter((edge) => edge.toNodeId === nodeId)
  const delayed = incoming.filter(isDelayed)
  const sources: Array<[port: string, value: unknown]> = [
    ...(graph.inputBindings ?? [])
      .filter((binding) => binding.toNodeId === nodeId)
      .map((binding): [string, unknown] => [
        binding.toPort,
        boundValue(stepInput, binding.inputKey),
      ]),
    ...incoming
      .filter((edge) => !isDelayed(edge))
      .map((edge): [string, unknown] => [
        edge.toPort,
        outputs[edge.fromNodeId],
      ]),
    ...delayed.map((edge): [string, unknown] => [
      edge.toPort,
      latches.get(edge.id)!.shift(),
    ]),
  ]
  const [first] = sources
  if (!first) return stepInput
  if (sources.length === 1 && delayed.length === 0) return first[1]
  return Object.fromEntries(sources)
}

const ENDS_THE_RUN = new Set([
  'resource_limit_exceeded',
  'cancelled_or_stale_epoch',
  'child_step_failed',
])

async function runMember(
  run: Run,
  opened: Opened,
  node: CompositionNodeSpec,
  input: unknown,
  stepIndex: number,
): Promise<HeadlessExecutionResult> {
  const path = [...opened.path, node.nodeId]
  spendStep(run, path)
  try {
    return await runBlockTree(run, {
      pin: node,
      input,
      path,
      operationName: node.operation ?? node.exportName,
      parentOperationId: opened.identity.operationId,
      settings: { ...opened.settings, ...node.settings },
    })
  } catch (error) {
    if (error instanceof ReuseRefusalError && ENDS_THE_RUN.has(error.code))
      throw error
    const message = error instanceof Error ? error.message : String(error)
    throw refusal(
      'child_step_failed',
      `Child step "${node.nodeId}" (${node.definitionId}@${node.revisionId}) failed: ${message}`,
      {
        nodeId: node.nodeId,
        definitionId: node.definitionId,
        revisionId: node.revisionId,
        stepIndex,
        memberPath: path,
        ...(error instanceof ReuseRefusalError
          ? { causeCode: error.code, causeMessage: message }
          : {}),
      },
    )
  }
}

function refuseWideFanout(
  graph: CompositionGraphSpec,
  path: ReadonlyArray<string>,
): void {
  for (const { nodeId } of graph.nodes) {
    const fanout = graph.edges.filter((e) => e.fromNodeId === nodeId).length
    if (fanout > MAX_FANOUT)
      throw overLimit('fanout', fanout, MAX_FANOUT, [...path, nodeId])
  }
}

async function runComposition(
  run: Run,
  opened: Opened,
  graph: CompositionGraphSpec,
  steps: number,
): Promise<HeadlessExecutionResult> {
  const { order, delayed } = checkCompositionGraph(graph, run.resolver)
  refuseWideFanout(graph, opened.path)
  if (steps > MAX_STEPS) throw overLimit('steps', steps, MAX_STEPS, opened.path)
  const members = new Map(graph.nodes.map((node) => [node.nodeId, node]))
  const latches = new Map(
    delayed.map((edge) => [
      edge.id,
      Array.from({ length: edge.delaySteps! }, () =>
        structuredClone(edge.initialValue),
      ),
    ]),
  )
  const outputNode = graph.outputNodeId ?? order.at(-1)!
  const stepOutputs: StepExecutionTrace[] = []
  for (let stepIndex = 0; stepIndex < steps; stepIndex++) {
    const nodeOutputs: Record<string, unknown> = {}
    const trace: OperationIdentityTrace[] = []
    for (const nodeId of order) {
      const input = memberInput(
        graph,
        nodeId,
        opened.input,
        nodeOutputs,
        latches,
      )
      const done = await runMember(
        run,
        opened,
        members.get(nodeId)!,
        input,
        stepIndex,
      )
      nodeOutputs[nodeId] = done.output
      trace.push(...done.trace)
    }
    for (const edge of delayed)
      latches.get(edge.id)!.push(structuredClone(nodeOutputs[edge.fromNodeId]))
    stepOutputs.push({ stepIndex, nodeOutputs, trace })
  }
  return resultOf(
    opened,
    stepOutputs.at(-1)?.nodeOutputs[outputNode] ?? null,
    stepOutputs,
    [opened.identity, ...stepOutputs.flatMap((step) => step.trace)],
  )
}

async function runBlockTree(
  run: Run,
  call: Call,
  steps = 1,
): Promise<HeadlessExecutionResult> {
  const opened = open(run, call)
  const { block } = opened
  if (block.compositionGraph)
    return runComposition(run, opened, block.compositionGraph, steps)
  return singleResult(
    opened,
    block.kind === 'value'
      ? structuredClone(block.value)
      : await runFunction(run, opened),
  )
}

/** Runs a pinned block, and any members it pins, with no page and no model. */
export function executeRevisionHeadless(
  resolver: RevisionResolver,
  pin: RevisionPinRef,
  input: unknown,
  options: HeadlessExecuteOptions,
): Promise<HeadlessExecutionResult> {
  return runBlockTree(
    { resolver, runLeaf: options.runLeaf, signal: options.signal, spent: 0 },
    {
      pin,
      input,
      path: [pin.definitionId],
      operationName: options.operationName,
      settings: options.settings,
      state: options.state,
    },
    options.steps,
  )
}
