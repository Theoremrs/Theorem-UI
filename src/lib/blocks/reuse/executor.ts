// SOURCING: Bounded headless nested composition validator & executor
// (`BS-013`, `BS-016`, carbon-reuse-contract.md §2.3).
// - Validates port type/unit/shape compatibility (`port_type_mismatch`).
// - Rejects zero-delay combinational cycles (`instantaneous_cycle` with full `cyclePath`).
// - Accepts declared delayed feedback edges (`delaySteps >= 1`, `initialValue`) and
//   executes multi-step runs deterministically via QuickJS WASM.
// - Supports arbitrary composition nesting (C3 -> C2 -> extracted/admitted function)
//   preserving operation identity, cancellation (`AbortSignal` + `activationEpoch`),
//   child failure containment (`child_step_failed`), resource limits, and exact
//   subscription cleanup back to baseline 0.
import type { LeafRunner } from './sandbox'
import { ReuseRefusalError } from './types'
import type {
  LoadedBlock,
  BlockPortSpec,
  BlockWireEdge,
  CompositionGraphSpec,
  ExecutionLimits,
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

export interface GraphValidationResult {
  readonly ok: boolean
  readonly topologicalOrder: ReadonlyArray<string>
  readonly delayedEdges: ReadonlyArray<BlockWireEdge>
  readonly error?: ReuseRefusalError
}

/**
 * Checks whether two ports have compatible types, units, and shapes.
 */
function portsCompatible(
  fromPort: BlockPortSpec,
  toPort: BlockPortSpec,
  converter?: string,
): { ok: true } | { ok: false; reason: string } {
  if (fromPort.direction !== 'out' || toPort.direction !== 'in') {
    return {
      ok: false,
      reason: `Direction mismatch: ${fromPort.id} is "${fromPort.direction}", ${toPort.id} is "${toPort.direction}".`,
    }
  }
  if (
    fromPort.valueType !== 'any' &&
    toPort.valueType !== 'any' &&
    fromPort.valueType !== toPort.valueType &&
    !converter
  ) {
    return {
      ok: false,
      reason: `Port valueType mismatch: ${fromPort.id} produces "${fromPort.valueType}" but ${toPort.id} expects "${toPort.valueType}".`,
    }
  }
  if (
    (fromPort.unit ?? null) !== (toPort.unit ?? null) &&
    !converter
  ) {
    return {
      ok: false,
      reason: `Port unit mismatch: ${fromPort.id} is in "${fromPort.unit ?? 'dimensionless'}" but ${toPort.id} expects "${toPort.unit ?? 'dimensionless'}".`,
    }
  }
  if (
    fromPort.shapeId &&
    toPort.shapeId &&
    fromPort.shapeId !== toPort.shapeId &&
    !converter
  ) {
    return {
      ok: false,
      reason: `Port shape mismatch: ${fromPort.id} has shape "${fromPort.shapeId}" but ${toPort.id} expects "${toPort.shapeId}".`,
    }
  }
  return { ok: true }
}

/**
 * Finds a cycle in the zero-delay subgraph and returns the full ordered `cyclePath`
 * (e.g. `['A', 'B', 'A']`), or `null` if the zero-delay subgraph is acyclic.
 */
export function findInstantaneousCycle(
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

/**
 * Validates a composition graph before activation or execution (`BS-016`):
 * - Every referenced node revision exists and is executable.
 * - Every wire connects compatible ports (`port_type_mismatch`).
 * - No instantaneous zero-delay cycles exist (`instantaneous_cycle` with full `cyclePath`).
 * - Delayed feedback edges (`delaySteps >= 1`) are accepted and separated for latching.
 */
export function validateCompositionGraph(
  graph: CompositionGraphSpec,
  resolver: RevisionResolver,
): GraphValidationResult {
  const nodeMap = new Map(graph.nodes.map((n) => [n.nodeId, n]))
  const nodePorts = new Map<string, ReadonlyArray<BlockPortSpec>>()

  for (const node of graph.nodes) {
    const rev = resolver.getRevision(node.definitionId, node.revisionId)
    if (!rev) {
      return {
        ok: false,
        topologicalOrder: [],
        delayedEdges: [],
        error: new ReuseRefusalError(
          'unknown_revision',
          `Composition node "${node.nodeId}" references missing revision ${node.definitionId}@${node.revisionId}.`,
          {
            nodeId: node.nodeId,
            definitionId: node.definitionId,
            revisionId: node.revisionId,
          },
        ),
      }
    }
    if (!rev.executable) {
      return {
        ok: false,
        topologicalOrder: [],
        delayedEdges: [],
        error: new ReuseRefusalError(
          'not_executable',
          `Composition node "${node.nodeId}" references non-executable revision ${node.definitionId}@${node.revisionId}.`,
          {
            nodeId: node.nodeId,
            definitionId: node.definitionId,
            revisionId: node.revisionId,
            unusableReason: rev.unusableReason,
          },
        ),
      }
    }
    nodePorts.set(node.nodeId, node.ports ?? rev.ports)
  }

  const delayedEdges: Array<BlockWireEdge> = []
  const zeroDelayEdges: Array<BlockWireEdge> = []

  for (const edge of graph.edges) {
    const fromNode = nodeMap.get(edge.fromNodeId)
    const toNode = nodeMap.get(edge.toNodeId)
    if (!fromNode || !toNode) {
      return {
        ok: false,
        topologicalOrder: [],
        delayedEdges: [],
        error: new ReuseRefusalError(
          'invalid_composition',
          `Wire "${edge.id}" references unknown node (${edge.fromNodeId} -> ${edge.toNodeId}).`,
          { edgeId: edge.id, fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId },
        ),
      }
    }

    const fromPorts = nodePorts.get(edge.fromNodeId) ?? []
    const toPorts = nodePorts.get(edge.toNodeId) ?? []
    const fromPort = fromPorts.find((p) => p.id === edge.fromPort)
    const toPort = toPorts.find((p) => p.id === edge.toPort)

    if (fromPorts.length > 0 && !fromPort) {
      return {
        ok: false,
        topologicalOrder: [],
        delayedEdges: [],
        error: new ReuseRefusalError(
          'port_type_mismatch',
          `Wire "${edge.id}": node "${edge.fromNodeId}" has no port "${edge.fromPort}".`,
          { edgeId: edge.id, nodeId: edge.fromNodeId, port: edge.fromPort },
        ),
      }
    }
    if (toPorts.length > 0 && !toPort) {
      return {
        ok: false,
        topologicalOrder: [],
        delayedEdges: [],
        error: new ReuseRefusalError(
          'port_type_mismatch',
          `Wire "${edge.id}": node "${edge.toNodeId}" has no port "${edge.toPort}".`,
          { edgeId: edge.id, nodeId: edge.toNodeId, port: edge.toPort },
        ),
      }
    }
    if (fromPort && toPort) {
      const compat = portsCompatible(fromPort, toPort, edge.converter)
      if (!compat.ok) {
        return {
          ok: false,
          topologicalOrder: [],
          delayedEdges: [],
          error: new ReuseRefusalError(
            'port_type_mismatch',
            `Wire "${edge.id}": ${compat.reason}`,
            {
              edgeId: edge.id,
              fromNodeId: edge.fromNodeId,
              fromPort,
              toNodeId: edge.toNodeId,
              toPort,
            },
          ),
        }
      }
    }

    if ((edge.delaySteps ?? 0) >= 1) {
      delayedEdges.push(edge)
    } else {
      zeroDelayEdges.push(edge)
    }
  }

  const nodeIds = graph.nodes.map((n) => n.nodeId)
  const cyclePath = findInstantaneousCycle(nodeIds, zeroDelayEdges)
  if (cyclePath) {
    return {
      ok: false,
      topologicalOrder: [],
      delayedEdges: [],
      error: new ReuseRefusalError(
        'instantaneous_cycle',
        `Instantaneous zero-delay cycle detected: ${cyclePath.join(' -> ')}. Declare delaySteps >= 1 with initialValue for feedback edges.`,
        { cyclePath },
      ),
    }
  }

  // Kahn's algorithm on zero-delay edges for deterministic topological order
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, Array<string>>()
  for (const id of nodeIds) {
    inDegree.set(id, 0)
    outgoing.set(id, [])
  }
  for (const edge of zeroDelayEdges) {
    outgoing.get(edge.fromNodeId)!.push(edge.toNodeId)
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1)
  }
  const queue: Array<string> = nodeIds.filter((id) => (inDegree.get(id) ?? 0) === 0)
  const order: Array<string> = []
  while (queue.length > 0) {
    const current = queue.shift()!
    order.push(current)
    for (const next of outgoing.get(current) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, deg)
      if (deg === 0) queue.push(next)
    }
  }

  return { ok: true, topologicalOrder: order, delayedEdges }
}

export interface HeadlessExecuteOptions {
  /** Where a leaf function runs: a sandbox, never this thread. */
  readonly runLeaf: LeafRunner
  /** The block's own state, handed to a leaf operation. */
  readonly state?: unknown
  readonly operationName?: string
  readonly operationId?: string
  readonly settings?: Readonly<Record<string, unknown>>
  /** Number of discrete steps to execute (defaults to 1; >1 exercises delayed feedback z^-k). */
  readonly steps?: number
  /** Per-step inputs array when steps > 1 (falls back to `input` for each step). */
  readonly stepInputs?: ReadonlyArray<unknown>
  readonly limits?: ExecutionLimits
  readonly signal?: AbortSignal
  readonly activationEpoch?: number
  readonly getCurrentEpoch?: () => number
  /** Optional subscription tracker hook to verify subscriptions release back to baseline 0. */
  readonly subscriptionTracker?: {
    subscribe: (id: string, cb: () => void) => () => void
  }
  /** Optional async delay hook per node step (for testing cancellation/epoch fencing). */
  readonly onBeforeNodeStep?: (info: {
    nodeId: string
    stepIndex: number
    depth: number
  }) => Promise<void> | void
}

const DEFAULT_MAX_STEPS = 256
const DEFAULT_MAX_RECURSION_DEPTH = 16
const DEFAULT_MAX_FANOUT = 64

function checkFence(options: HeadlessExecuteOptions, context: string): void {
  if (options.signal?.aborted) {
    throw new ReuseRefusalError(
      'cancelled_or_stale_epoch',
      `Execution cancelled via AbortSignal (${context}).`,
      { reason: 'aborted', context },
    )
  }
  if (
    options.activationEpoch !== undefined &&
    options.getCurrentEpoch &&
    options.getCurrentEpoch() !== options.activationEpoch
  ) {
    throw new ReuseRefusalError(
      'cancelled_or_stale_epoch',
      `Execution fenced: activationEpoch ${options.activationEpoch} is stale (current ${options.getCurrentEpoch()}) during ${context}.`,
      {
        reason: 'stale_epoch',
        expectedEpoch: options.activationEpoch,
        currentEpoch: options.getCurrentEpoch(),
        context,
      },
    )
  }
}

/**
 * Executes a pinned `LoadedBlock` headlessly — whether it is a
 * `"value"`, `"headless_function"`, `"visual_component"` with pure export,
 * `"source_project"` with verified export, or an arbitrarily nested
 * `compositionGraph` (`C3 -> C2 -> extracted function`).
 *
 * Guarantees:
 * - Zero Review dependencies, zero DOM, zero model access.
 * - Enforces port compatibility, cycle rejection, delayed feedback, resource caps,
 *   cancellation/epoch fencing, child failure containment, and complete subscription cleanup.
 */
export async function executeRevisionHeadless(
  resolver: RevisionResolver,
  pin: { readonly definitionId: string; readonly revisionId: string },
  input: unknown,
  options: HeadlessExecuteOptions,
  internalState: {
    readonly depth?: number
    readonly memberPath?: ReadonlyArray<string>
    readonly totalStepsRef?: { count: number }
    readonly activeCleanups?: Array<() => void>
  } = {},
): Promise<HeadlessExecutionResult> {
  const depth = internalState.depth ?? 0
  const memberPath = internalState.memberPath ?? [pin.definitionId]
  const totalStepsRef = internalState.totalStepsRef ?? { count: 0 }
  const ownsCleanups = !internalState.activeCleanups
  const cleanups = internalState.activeCleanups ?? []

  const maxDepth = options.limits?.maxRecursionDepth ?? DEFAULT_MAX_RECURSION_DEPTH
  const maxSteps = options.limits?.maxSteps ?? DEFAULT_MAX_STEPS
  const maxFanout = options.limits?.maxFanout ?? DEFAULT_MAX_FANOUT

  const releaseAll = () => {
    while (cleanups.length > 0) {
      const unsub = cleanups.pop()
      try {
        unsub?.()
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  try {
    checkFence(options, `enter:${pin.definitionId}@${pin.revisionId}`)

    if (depth > maxDepth) {
      throw new ReuseRefusalError(
        'resource_limit_exceeded',
        `Recursion depth ${depth} exceeded maxRecursionDepth (${maxDepth}) at ${memberPath.join(' -> ')}.`,
        {
          limitKind: 'recursion',
          depth,
          maxRecursionDepth: maxDepth,
          memberPath,
        },
      )
    }

    const rev = resolver.getRevision(pin.definitionId, pin.revisionId)
    if (!rev) {
      throw new ReuseRefusalError(
        'unknown_revision',
        `Pinned revision ${pin.definitionId}@${pin.revisionId} does not exist.`,
        { definitionId: pin.definitionId, revisionId: pin.revisionId },
      )
    }
    if (!rev.executable) {
      throw new ReuseRefusalError(
        'not_executable',
        `Revision ${pin.definitionId}@${pin.revisionId} is not executable: ${rev.unusableReason?.message ?? 'unsupported'}.`,
        {
          definitionId: pin.definitionId,
          revisionId: pin.revisionId,
          unusableReason: rev.unusableReason,
        },
      )
    }

    const opName =
      options.operationName ??
      rev.compositionGraph?.exportedOperation ??
      rev.operations[0]?.name ??
      rev.exportFunction ??
      'default'
    const operationId =
      options.operationId ??
      `op:${pin.definitionId}@${pin.revisionId}:${opName}`

    // Register a tracked execution subscription if tracker is supplied (to prove
    // cleanup returns active subscriptions to exact baseline 0 on success, error, or cancel).
    if (options.subscriptionTracker) {
      const unsub = options.subscriptionTracker.subscribe(
        `${operationId}:depth${depth}`,
        () => {},
      )
      cleanups.push(unsub)
    }

    const mergedSettings = {
      ...rev.defaults,
      ...(options.settings ?? {}),
    }

    // 1. Value block
    if (rev.kind === 'value' && !rev.compositionGraph) {
      totalStepsRef.count += 1
      if (totalStepsRef.count > maxSteps) {
        throw new ReuseRefusalError(
          'resource_limit_exceeded',
          `Execution exceeded maxSteps (${maxSteps}).`,
          { limitKind: 'steps', maxSteps, executed: totalStepsRef.count },
        )
      }
      const traceEntry: OperationIdentityTrace = {
        operationId,
        operationName: opName,
        definitionId: rev.definitionId,
        revisionId: rev.revisionId,
        memberPath,
        depth,
      }
      const output = structuredClone(rev.value)
      return {
        ok: true,
        operationId,
        definitionId: rev.definitionId,
        revisionId: rev.revisionId,
        output,
        stepOutputs: [
          {
            stepIndex: 0,
            nodeOutputs: { [rev.definitionId]: output },
            trace: [traceEntry],
          },
        ],
        trace: [traceEntry],
        stepsExecuted: 1,
      }
    }

    // 2. Composed graph block (supports arbitrary nesting + delayed feedback z^-k)
    if (rev.compositionGraph) {
      const graph = rev.compositionGraph
      const validation = validateCompositionGraph(graph, resolver)
      if (!validation.ok) {
        throw validation.error!
      }

      // Fan-out check per node
      const outDegree = new Map<string, number>()
      for (const edge of graph.edges) {
        const count = (outDegree.get(edge.fromNodeId) ?? 0) + 1
        outDegree.set(edge.fromNodeId, count)
        if (count > maxFanout) {
          throw new ReuseRefusalError(
            'resource_limit_exceeded',
            `Node "${edge.fromNodeId}" fan-out (${count}) exceeded maxFanout (${maxFanout}).`,
            {
              limitKind: 'fanout',
              nodeId: edge.fromNodeId,
              fanout: count,
              maxFanout,
            },
          )
        }
      }

      const steps = options.steps ?? 1
      if (steps > maxSteps) {
        throw new ReuseRefusalError(
          'resource_limit_exceeded',
          `Requested steps (${steps}) exceeded maxSteps (${maxSteps}).`,
          { limitKind: 'steps', maxSteps, requestedSteps: steps },
        )
      }

      const nodeMap = new Map(graph.nodes.map((n) => [n.nodeId, n]))
      const incomingZeroDelay = new Map<string, Array<BlockWireEdge>>()
      const incomingDelayed = new Map<string, Array<BlockWireEdge>>()
      for (const node of graph.nodes) {
        incomingZeroDelay.set(node.nodeId, [])
        incomingDelayed.set(node.nodeId, [])
      }
      for (const edge of graph.edges) {
        if ((edge.delaySteps ?? 0) >= 1) {
          incomingDelayed.get(edge.toNodeId)!.push(edge)
        } else {
          incomingZeroDelay.get(edge.toNodeId)!.push(edge)
        }
      }

      // Delayed edge FIFO queues: initialized with `delaySteps` copies of `initialValue`.
      const delayQueues = new Map<string, Array<unknown>>()
      for (const edge of validation.delayedEdges) {
        const k = edge.delaySteps ?? 1
        delayQueues.set(
          edge.id,
          Array.from({ length: k }, () => structuredClone(edge.initialValue)),
        )
      }

      const stepTraces: Array<StepExecutionTrace> = []
      const allTraces: Array<OperationIdentityTrace> = [
        {
          operationId,
          operationName: opName,
          definitionId: rev.definitionId,
          revisionId: rev.revisionId,
          memberPath,
          depth,
        },
      ]
      let lastOutput: unknown = null

      for (let t = 0; t < steps; t++) {
        checkFence(options, `step:${t}:${pin.definitionId}`)
        const stepInput =
          options.stepInputs && t < options.stepInputs.length
            ? options.stepInputs[t]
            : input
        const nodeOutputs: Record<string, unknown> = {}
        const thisStepTrace: Array<OperationIdentityTrace> = []

        for (const nodeId of validation.topologicalOrder) {
          checkFence(options, `node:${nodeId}:step:${t}`)
          totalStepsRef.count += 1
          if (totalStepsRef.count > maxSteps) {
            throw new ReuseRefusalError(
              'resource_limit_exceeded',
              `Execution exceeded maxSteps (${maxSteps}) at node "${nodeId}", step ${t}.`,
              {
                limitKind: 'steps',
                maxSteps,
                executed: totalStepsRef.count,
                nodeId,
                stepIndex: t,
              },
            )
          }

          if (options.onBeforeNodeStep) {
            await options.onBeforeNodeStep({ nodeId, stepIndex: t, depth })
            checkFence(options, `after-hook:${nodeId}:step:${t}`)
          }

          const node = nodeMap.get(nodeId)!
          const zeroEdges = incomingZeroDelay.get(nodeId) ?? []
          const delayedEdges = incomingDelayed.get(nodeId) ?? []
          const boundInputs = (graph.inputBindings ?? []).filter(
            (b) => b.toNodeId === nodeId,
          )

          // Assemble node input cleanly:
          // - If node has multiple named inputs (e.g. external + feedback), pass an object keyed by `toPort`.
          // - If node has a single incoming wire and no delayed feedback, pass the direct upstream value (preserving simple pipelines).
          // - If node is the entry node with no incoming edges, pass `stepInput` directly.
          let nodeArg: unknown
          const totalSources =
            zeroEdges.length + delayedEdges.length + boundInputs.length
          if (totalSources === 0) {
            nodeArg = stepInput
          } else if (
            totalSources === 1 &&
            delayedEdges.length === 0 &&
            boundInputs.length === 0
          ) {
            const single = zeroEdges[0]!
            nodeArg = nodeOutputs[single.fromNodeId]
          } else if (
            totalSources === 1 &&
            zeroEdges.length === 0 &&
            delayedEdges.length === 0
          ) {
            const binding = boundInputs[0]!
            nodeArg =
              binding.inputKey &&
              stepInput &&
              typeof stepInput === 'object' &&
              binding.inputKey in (stepInput as Record<string, unknown>)
                ? (stepInput as Record<string, unknown>)[binding.inputKey]
                : stepInput
          } else {
            const portBag: Record<string, unknown> = {}
            for (const binding of boundInputs) {
              portBag[binding.toPort] =
                binding.inputKey &&
                stepInput &&
                typeof stepInput === 'object' &&
                binding.inputKey in (stepInput as Record<string, unknown>)
                  ? (stepInput as Record<string, unknown>)[binding.inputKey]
                  : stepInput
            }
            for (const edge of zeroEdges) {
              portBag[edge.toPort] = nodeOutputs[edge.fromNodeId]
            }
            for (const edge of delayedEdges) {
              const queue = delayQueues.get(edge.id)!
              portBag[edge.toPort] = queue.shift()
            }
            nodeArg = portBag
          }

          const nodeSettings = {
            ...mergedSettings,
            ...(node.settings ?? {}),
          }

          let childResult: HeadlessExecutionResult
          try {
            childResult = await executeRevisionHeadless(
              resolver,
              {
                definitionId: node.definitionId,
                revisionId: node.revisionId,
              },
              nodeArg,
              {
                ...options,
                operationName: node.operation ?? node.exportName,
                operationId: `${operationId}/${node.nodeId}`,
                settings: nodeSettings,
                state: undefined,
                steps: 1,
                stepInputs: undefined,
              },
              {
                depth: depth + 1,
                memberPath: [...memberPath, node.nodeId],
                totalStepsRef,
                activeCleanups: cleanups,
              },
            )
          } catch (err: unknown) {
            if (err instanceof ReuseRefusalError) {
              if (
                err.code === 'resource_limit_exceeded' ||
                err.code === 'cancelled_or_stale_epoch' ||
                err.code === 'child_step_failed'
              ) {
                throw err
              }
              throw new ReuseRefusalError(
                'child_step_failed',
                `Child step "${node.nodeId}" (${node.definitionId}@${node.revisionId}) failed: ${err.message}`,
                {
                  nodeId: node.nodeId,
                  definitionId: node.definitionId,
                  revisionId: node.revisionId,
                  stepIndex: t,
                  causeCode: err.code,
                  causeMessage: err.message,
                  memberPath: [...memberPath, node.nodeId],
                },
              )
            }
            throw new ReuseRefusalError(
              'child_step_failed',
              `Child step "${node.nodeId}" (${node.definitionId}@${node.revisionId}) failed: ${
                err instanceof Error ? err.message : String(err)
              }`,
              {
                nodeId: node.nodeId,
                definitionId: node.definitionId,
                revisionId: node.revisionId,
                stepIndex: t,
                memberPath: [...memberPath, node.nodeId],
              },
            )
          }

          checkFence(options, `post-node:${nodeId}:step:${t}`)
          nodeOutputs[nodeId] = childResult.output
          thisStepTrace.push(...childResult.trace)
          allTraces.push(...childResult.trace)
        }

        // Latch outputs onto delayed feedback queues for future steps t + delaySteps
        for (const edge of validation.delayedEdges) {
          const queue = delayQueues.get(edge.id)!
          queue.push(structuredClone(nodeOutputs[edge.fromNodeId]))
        }

        const outNodeId =
          graph.outputNodeId ?? validation.topologicalOrder.at(-1)!
        lastOutput = nodeOutputs[outNodeId]
        stepTraces.push({
          stepIndex: t,
          nodeOutputs: structuredClone(nodeOutputs),
          trace: thisStepTrace,
        })
      }

      checkFence(options, `exit:${pin.definitionId}@${pin.revisionId}`)
      return {
        ok: true,
        operationId,
        definitionId: rev.definitionId,
        revisionId: rev.revisionId,
        output: lastOutput,
        stepOutputs: stepTraces,
        trace: allTraces,
        stepsExecuted: steps,
      }
    }

    // 3. Leaf executable QuickJS block (headless_function / visual_component / source_project)
    if (!rev.files || !rev.entryPoint) {
      throw new ReuseRefusalError(
        'not_executable',
        `Revision ${rev.definitionId}@${rev.revisionId} has no executable entryPoint/files.`,
        { definitionId: rev.definitionId, revisionId: rev.revisionId },
      )
    }

    totalStepsRef.count += 1
    if (totalStepsRef.count > maxSteps) {
      throw new ReuseRefusalError(
        'resource_limit_exceeded',
        `Execution exceeded maxSteps (${maxSteps}).`,
        { limitKind: 'steps', maxSteps, executed: totalStepsRef.count },
      )
    }

    const opDecl = rev.operations.find(
      (o) => o.name === opName || o.exportName === opName,
    )
    const exportName =
      opDecl?.exportName ??
      (options.operationName && options.operationName !== 'refresh'
        ? options.operationName
        : rev.exportFunction ?? opDecl?.name ?? 'default')

    const runRes = await options.runLeaf({
      files: rev.files,
      entryPoint: rev.entryPoint,
      exportName,
      arg: input,
      settings: mergedSettings,
      state: options.state,
      options: {
        memoryLimitBytes: options.limits?.memoryLimitBytes,
        maxStackSizeBytes: options.limits?.maxStackSizeBytes,
      },
    })

    checkFence(options, `post-quickjs:${rev.definitionId}@${rev.revisionId}`)

    if (!runRes.ok) {
      if (runRes.limitKind) {
        throw new ReuseRefusalError(
          'resource_limit_exceeded',
          runRes.error,
          {
            limitKind: runRes.limitKind,
            definitionId: rev.definitionId,
            revisionId: rev.revisionId,
            memberPath,
          },
        )
      }
      throw new ReuseRefusalError(
        'child_step_failed',
        `QuickJS execution of ${rev.definitionId}@${rev.revisionId}.${exportName} failed: ${runRes.error}`,
        {
          definitionId: rev.definitionId,
          revisionId: rev.revisionId,
          exportName,
          memberPath,
        },
      )
    }

    const traceEntry: OperationIdentityTrace = {
      operationId,
      operationName: opName,
      definitionId: rev.definitionId,
      revisionId: rev.revisionId,
      memberPath,
      depth,
    }
    return {
      ok: true,
      operationId,
      definitionId: rev.definitionId,
      revisionId: rev.revisionId,
      output: runRes.value,
      stepOutputs: [
        {
          stepIndex: 0,
          nodeOutputs: { [rev.definitionId]: runRes.value },
          trace: [traceEntry],
        },
      ],
      trace: [traceEntry],
      stepsExecuted: 1,
    }
  } finally {
    if (ownsCleanups) {
      releaseAll()
    }
  }
}
