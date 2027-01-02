// SOURCING: lib/patch/api (createPatch, adoptProgramRun), lib/patch/assets (assetUrl),
// and lib/program/api (loadProgram). Materializes a conversational `program_run` (from
// chat ProgramRunCard) into an editable PatchCanvas (?patch=), resolving upstream
// `source-image` nodes, edges, references, homogeneous batch edits (`mode: 'batch'`),
// heterogeneous/chained multi-effect graphs, and per-node output adoptions.
import { loadProgram } from '@/lib/program/api'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { mediaValue } from '@/lib/program/media-contracts'
import type {
  EffectQuote,
  ProgramOutput,
  ProgramRunPart,
  RunResult,
} from '@/lib/program/media-contracts'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { adoptProgramRun, createPatch } from './api'
import { rememberPendingRuns } from './run-memory'
import type { PatchTransport } from './api'
import { assetUrl } from './assets'
import type {
  Item,
  JsonObject,
  Node,
  Patch,
  PendingProgramRun,
  Wire,
} from './types'

export type ProgramRunAdoptionTarget = {
  patchNodeId: string
  /** Omit to adopt all media outputs from the run (used for homogeneous batch edits). */
  programNodeId?: string
}

export type BuiltPatchFromProgramRun = {
  patch: Patch
  primaryNodeId: string
  adoptions: Array<ProgramRunAdoptionTarget>
  warnings: Array<string>
}

const IMAGE_EDIT_BLOCK = 'theorem.media.image_edit'
const IMAGE_GENERATE_BLOCK = 'theorem.media.image_generate'

function assetItem(assetId: string, label: string): Item {
  return {
    kind: 'image/png',
    body: { at: 'ref', uri: assetId },
    meta: {
      name: label,
      contentUrl:
        assetUrl(assetId) ??
        `/api/media/v1/assets/${encodeURIComponent(assetId)}`,
    },
  }
}

function readParamString(
  params: Record<string, unknown> | undefined,
  keys: ReadonlyArray<string>,
): string | undefined {
  if (!params) return undefined
  for (const key of keys) {
    const val = params[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return undefined
}

function resolveNodeAssetId(node: ProgramNode | undefined): string | undefined {
  if (!node) return undefined
  const fromParams = readParamString(node.parameters, [
    'assetId',
    'asset_id',
    'sourceAssetId',
    'source_asset_id',
    'image_asset_id',
    'uri',
  ])
  if (fromParams) return fromParams
  if (node.kind === 'source') {
    const selector = (
      node as { selector?: { predicates?: Record<string, unknown> } }
    ).selector
    return readParamString(selector?.predicates, ['assetId', 'asset_id'])
  }
  return undefined
}

function isMediaProducerBlock(blockId: string | undefined): boolean {
  return blockId === IMAGE_EDIT_BLOCK || blockId === IMAGE_GENERATE_BLOCK
}

function isMediaOperation(operation: string | undefined): boolean {
  if (!operation) return false
  return (
    operation.endsWith('image_edit') || operation.endsWith('image_generate')
  )
}

type ResolvedSlot =
  | { kind: 'asset'; assetId: string; fromNode?: string }
  | { kind: 'upstream_producer'; producerNodeId: string }
  | { kind: 'unresolved'; fromNode: string }

type ResolvedMediaEffect = {
  nodeId: string
  isEdit: boolean
  source?: ResolvedSlot
  references: Array<ResolvedSlot>
  prompt: string
  model: string
  aspectRatio?: string
}

function slotIdentity(slot: ResolvedSlot): string {
  switch (slot.kind) {
    case 'asset':
      return `asset:${slot.assetId}`
    case 'upstream_producer':
      return `producer:${slot.producerNodeId}`
    case 'unresolved':
      return `unresolved:${slot.fromNode}`
  }
}

function topoSortIds(
  ids: ReadonlyArray<string>,
  edges: ReadonlyArray<{ from: string; to: string }>,
): Array<string> {
  const idSet = new Set(ids)
  const orderIndex = new Map(ids.map((id, i) => [id, i]))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, Array<string>>()
  for (const id of ids) {
    inDegree.set(id, 0)
    outgoing.set(id, [])
  }
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to) || edge.from === edge.to)
      continue
    const list = outgoing.get(edge.from)!
    if (!list.includes(edge.to)) {
      list.push(edge.to)
      inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1)
    }
  }
  const ready = ids
    .filter((id) => (inDegree.get(id) ?? 0) === 0)
    .sort((a, b) => orderIndex.get(a)! - orderIndex.get(b)!)
  const result: Array<string> = []
  while (ready.length > 0) {
    const current = ready.shift()!
    result.push(current)
    for (const next of outgoing.get(current) ?? []) {
      const deg = (inDegree.get(next) ?? 0) - 1
      inDegree.set(next, deg)
      if (deg === 0) {
        ready.push(next)
        ready.sort((a, b) => orderIndex.get(a)! - orderIndex.get(b)!)
      }
    }
  }
  // Append any remaining nodes (e.g. cycle fallback) in original order.
  for (const id of ids) {
    if (!result.includes(id)) result.push(id)
  }
  return result
}

function resolveEffect(args: {
  effect: EffectQuote
  program?: ProgramDefinition
  mediaProducerIds: ReadonlySet<string>
}): ResolvedMediaEffect {
  const { effect, program, mediaProducerIds } = args
  const nodeById = new Map((program?.nodes ?? []).map((n) => [n.id, n]))
  const programNode = nodeById.get(effect.nodeId)
  const rawParams = programNode?.parameters as
    Record<string, unknown> | undefined

  const resolveFromNode = (fromNode: string): ResolvedSlot => {
    if (mediaProducerIds.has(fromNode)) {
      return { kind: 'upstream_producer', producerNodeId: fromNode }
    }
    const upNode = nodeById.get(fromNode)
    const assetId = resolveNodeAssetId(upNode)
    if (assetId) return { kind: 'asset', assetId, fromNode }
    return { kind: 'unresolved', fromNode }
  }

  // 1. Resolve source slot.
  let source: ResolvedSlot | undefined
  for (const input of effect.inputs) {
    if (input.role !== 'source' && input.role !== 'image') continue
    if (input.assetId?.trim()) {
      source = {
        kind: 'asset',
        assetId: input.assetId.trim(),
        fromNode: input.fromNode,
      }
      break
    }
    if (input.fromNode?.trim()) {
      source = resolveFromNode(input.fromNode.trim())
      break
    }
  }
  if (!source && program?.edges) {
    for (const edge of program.edges) {
      if (edge.to_node !== effect.nodeId) continue
      const port = edge.to_port.toLowerCase()
      if (port === 'references' || port === 'reference' || port === 'prompt') {
        continue
      }
      if (
        port === 'asset' ||
        port === 'source' ||
        port === 'image' ||
        port === ''
      ) {
        source = resolveFromNode(edge.from_node)
        break
      }
    }
  }
  if (!source) {
    const paramSource = readParamString(rawParams, [
      'source_asset_id',
      'sourceAssetId',
      'image_asset_id',
    ])
    if (paramSource) source = { kind: 'asset', assetId: paramSource }
  }

  // 2. Resolve reference slots (preserving order, deduplicating, excluding source assetId).
  const sourceAssetId = source?.kind === 'asset' ? source.assetId : undefined
  const references: Array<ResolvedSlot> = []
  const seenRefs = new Set<string>()
  const addRef = (slot: ResolvedSlot) => {
    if (slot.kind === 'asset' && slot.assetId === sourceAssetId) return
    const key = slotIdentity(slot)
    if (seenRefs.has(key)) return
    seenRefs.add(key)
    references.push(slot)
  }

  for (const input of effect.inputs) {
    if (input.role !== 'reference' && input.role !== 'references') continue
    if (input.assetId?.trim()) {
      addRef({
        kind: 'asset',
        assetId: input.assetId.trim(),
        fromNode: input.fromNode,
      })
    } else if (input.fromNode?.trim()) {
      addRef(resolveFromNode(input.fromNode.trim()))
    }
  }
  if (program?.edges) {
    for (const edge of program.edges) {
      if (edge.to_node !== effect.nodeId) continue
      const port = edge.to_port.toLowerCase()
      if (port === 'references' || port === 'reference') {
        addRef(resolveFromNode(edge.from_node))
      }
    }
  }
  const paramRefs =
    rawParams?.referenceAssetIds ?? rawParams?.reference_asset_ids
  if (Array.isArray(paramRefs)) {
    for (const entry of paramRefs) {
      if (typeof entry === 'string' && entry.trim()) {
        addRef({ kind: 'asset', assetId: entry.trim() })
      }
    }
  }

  const isEdit =
    effect.operation.endsWith('image_edit') ||
    programNode?.block_id === IMAGE_EDIT_BLOCK ||
    source !== undefined

  if (isEdit && !source) {
    source = { kind: 'unresolved', fromNode: 'source-image' }
  }

  const prompt =
    readParamString(rawParams, ['prompt', 'edit_prompt', 'text']) ??
    program?.intent.trim() ??
    ''
  const model =
    effect.modelId.trim() ||
    readParamString(rawParams, ['model_id', 'modelId', 'model']) ||
    'google/gemini-2.5-flash-image'
  const aspectRatio = readParamString(rawParams, [
    'aspect_ratio',
    'aspectRatio',
  ])

  return {
    nodeId: effect.nodeId,
    isEdit,
    source,
    references,
    prompt,
    model,
    aspectRatio,
  }
}

/** Build an editable Patch representing a conversational image generation or edit run. */
export function buildPatchFromProgramRun(args: {
  part: ProgramRunPart
  program?: ProgramDefinition
}): BuiltPatchFromProgramRun {
  const { part, program } = args
  const nodeById = new Map((program?.nodes ?? []).map((n) => [n.id, n]))

  // Discover media effects from part.effects, or fall back to program.nodes in topological order.
  let rawEffects: Array<EffectQuote> = part.effects.filter(
    (effect) =>
      isMediaOperation(effect.operation) ||
      isMediaProducerBlock(nodeById.get(effect.nodeId)?.block_id),
  )

  if (rawEffects.length === 0 && program?.nodes.length) {
    const producerNodes = program.nodes.filter((n) =>
      isMediaProducerBlock(n.block_id),
    )
    const sortedIds = topoSortIds(
      producerNodes.map((n) => n.id),
      program.edges.map((e) => ({ from: e.from_node, to: e.to_node })),
    )
    rawEffects = sortedIds.map((id): EffectQuote => {
      const pNode = nodeById.get(id)!
      const params = pNode.parameters as Record<string, unknown> | undefined
      return {
        nodeId: id,
        operation: pNode.block_id,
        modelId:
          readParamString(params, ['model_id', 'modelId', 'model']) ?? '',
        endpointHost: '',
        outputCount: 1,
        inputs: [],
        maxCostMicroUsd: null,
        billable: true,
      }
    })
  }

  if (rawEffects.length === 0) {
    throw new Error(
      'This program run has no image generation or editing blocks to open on the canvas.',
    )
  }

  const mediaProducerIds = new Set<string>([
    ...rawEffects.map((e) => e.nodeId),
    ...(program?.nodes
      .filter((n) => isMediaProducerBlock(n.block_id))
      .map((n) => n.id) ?? []),
  ])

  const resolvedEffects = rawEffects.map((effect) =>
    resolveEffect({ effect, program, mediaProducerIds }),
  )

  const warnings: Array<string> = []
  const nodes: Array<Node> = []
  const wires: Array<Wire> = []

  // Case 1: Homogeneous independent batch (N >= 2 edits with identical params, 0 refs, no inter-effect links).
  const first = resolvedEffects[0]!
  const isHomogeneousBatch =
    resolvedEffects.length >= 2 &&
    resolvedEffects.every(
      (effect) =>
        effect.isEdit &&
        effect.references.length === 0 &&
        effect.source?.kind !== 'upstream_producer' &&
        effect.model === first.model &&
        effect.prompt === first.prompt &&
        effect.aspectRatio === first.aspectRatio,
    )

  if (isHomogeneousBatch) {
    const primaryNodeId = 'gen'
    const seenCounts = new Map<string, number>()
    const imageOrder: Array<string> = []

    resolvedEffects.forEach((effect, idx) => {
      const inputId = `src-${idx + 1}`
      const source = effect.source
      if (source?.kind === 'asset') {
        const label = `Image ${idx + 1}`
        nodes.push({
          id: inputId,
          op: 'input',
          label,
          params: { items: [assetItem(source.assetId, label)] },
          ui: { x: 40, y: 40 + idx * 180 },
        })
        const count = (seenCounts.get(source.assetId) ?? 0) + 1
        seenCounts.set(source.assetId, count)
        imageOrder.push(
          count === 1 ? source.assetId : `${source.assetId}#${count}`,
        )
      } else {
        const fromNode =
          source?.kind === 'unresolved'
            ? source.fromNode
            : `source-image-${idx}`
        warnings.push(`Could not resolve source image from node "${fromNode}".`)
        nodes.push({
          id: inputId,
          op: 'input',
          label: `Unresolved source (${fromNode})`,
          params: { items: [] },
          ui: { x: 40, y: 40 + idx * 180 },
        })
      }
      wires.push({
        id: `w-batch-${idx + 1}`,
        from: { node: inputId, port: 'out' },
        to: {
          node: primaryNodeId,
          port: idx === 0 ? 'image' : 'references',
        },
        role: idx === 0 ? 'source' : 'reference',
        order: idx,
      })
    })

    const primaryParams: JsonObject = {
      ...(first.prompt ? { prompt: first.prompt } : {}),
      model: first.model,
      ...(first.aspectRatio ? { aspect_ratio: first.aspectRatio } : {}),
      mode: 'batch',
      ...(imageOrder.length > 0 ? { image_order: imageOrder } : {}),
    }

    nodes.push({
      id: primaryNodeId,
      op: 'edit.image',
      label: part.name,
      params: primaryParams,
      ui: { x: 400, y: 80 },
    })

    return {
      patch: {
        id: '',
        title: part.name || 'Media canvas',
        nodes,
        wires,
      },
      primaryNodeId,
      // Omit programNodeId so adopt_program_run adopts all N batch outputs onto `gen`.
      adoptions: [{ patchNodeId: primaryNodeId }],
      warnings,
    }
  }

  // Case 2: Single effect.
  if (resolvedEffects.length === 1) {
    const effect = resolvedEffects[0]!
    const primaryNodeId = 'gen'
    let order = 0

    if (effect.source) {
      const id = 'src-original'
      if (effect.source.kind === 'asset') {
        nodes.push({
          id,
          op: 'input',
          label: 'Original',
          params: { items: [assetItem(effect.source.assetId, 'Original')] },
          ui: { x: 40, y: 40 },
        })
      } else {
        const fromNode =
          effect.source.kind === 'unresolved'
            ? effect.source.fromNode
            : effect.source.producerNodeId
        warnings.push(
          `Could not resolve original image from node "${fromNode}".`,
        )
        nodes.push({
          id,
          op: 'input',
          label: `Missing original (${fromNode})`,
          params: { items: [] },
          ui: { x: 40, y: 40 },
        })
      }
      wires.push({
        id: 'w-orig',
        from: { node: id, port: 'out' },
        to: { node: primaryNodeId, port: 'image' },
        role: 'source',
        order: order++,
      })
    }

    effect.references.forEach((ref, idx) => {
      const id = `src-ref-${idx + 1}`
      if (ref.kind === 'asset') {
        nodes.push({
          id,
          op: 'input',
          label: `Reference ${idx + 1}`,
          params: {
            items: [assetItem(ref.assetId, `Reference ${idx + 1}`)],
          },
          ui: { x: 40, y: 40 + (order + 1) * 180 },
        })
      } else {
        const fromNode =
          ref.kind === 'unresolved' ? ref.fromNode : ref.producerNodeId
        warnings.push(
          `Could not resolve reference image from node "${fromNode}".`,
        )
        nodes.push({
          id,
          op: 'input',
          label: `Missing reference (${fromNode})`,
          params: { items: [] },
          ui: { x: 40, y: 40 + (order + 1) * 180 },
        })
      }
      wires.push({
        id: `w-ref-${idx + 1}`,
        from: { node: id, port: 'out' },
        to: { node: primaryNodeId, port: 'references' },
        role: 'reference',
        order: order++,
      })
    })

    const primaryParams: JsonObject = {
      ...(effect.prompt ? { prompt: effect.prompt } : {}),
      model: effect.model,
      ...(effect.aspectRatio ? { aspect_ratio: effect.aspectRatio } : {}),
      ...(effect.isEdit ? { mode: 'combined' } : {}),
    }

    nodes.push({
      id: primaryNodeId,
      op: effect.isEdit ? 'edit.image' : 'generate.image',
      label: part.name,
      params: primaryParams,
      ui: { x: 400, y: 80 },
    })

    return {
      patch: {
        id: '',
        title: part.name || 'Media canvas',
        nodes,
        wires,
      },
      primaryNodeId,
      adoptions: [{ patchNodeId: primaryNodeId, programNodeId: effect.nodeId }],
      warnings,
    }
  }

  // Case 3: Heterogeneous or chained multi-effect topology.
  const depEdges: Array<{ from: string; to: string }> = []
  for (const effect of resolvedEffects) {
    if (effect.source?.kind === 'upstream_producer') {
      depEdges.push({ from: effect.source.producerNodeId, to: effect.nodeId })
    }
    for (const ref of effect.references) {
      if (ref.kind === 'upstream_producer') {
        depEdges.push({ from: ref.producerNodeId, to: effect.nodeId })
      }
    }
  }
  const effectById = new Map(resolvedEffects.map((e) => [e.nodeId, e]))
  const orderedEffects = topoSortIds(
    resolvedEffects.map((e) => e.nodeId),
    depEdges,
  ).map((id) => effectById.get(id)!)

  const programToPatchId = new Map<string, string>()
  const depthByProgramId = new Map<string, number>()
  const rowCountAtDepth = new Map<number, number>()
  const assetToInputId = new Map<string, string>()
  let inputCount = 0
  let wireCount = 0
  const adoptions: Array<ProgramRunAdoptionTarget> = []

  const ensureAssetInput = (assetId: string, label: string): string => {
    const existing = assetToInputId.get(assetId)
    if (existing) return existing
    const id = `src-asset-${++inputCount}`
    assetToInputId.set(assetId, id)
    nodes.push({
      id,
      op: 'input',
      label,
      params: { items: [assetItem(assetId, label)] },
      ui: { x: 40, y: 40 + (inputCount - 1) * 180 },
    })
    return id
  }

  const addMissingInput = (label: string, warning: string): string => {
    warnings.push(warning)
    const id = `src-missing-${++inputCount}`
    nodes.push({
      id,
      op: 'input',
      label,
      params: { items: [] },
      ui: { x: 40, y: 40 + (inputCount - 1) * 180 },
    })
    return id
  }

  orderedEffects.forEach((effect, idx) => {
    const patchNodeId = `gen-${idx + 1}`
    programToPatchId.set(effect.nodeId, patchNodeId)

    let depth = 0
    const upstreamProducerIds: Array<string> = []
    if (effect.source?.kind === 'upstream_producer') {
      upstreamProducerIds.push(effect.source.producerNodeId)
    }
    for (const ref of effect.references) {
      if (ref.kind === 'upstream_producer') {
        upstreamProducerIds.push(ref.producerNodeId)
      }
    }
    for (const upId of upstreamProducerIds) {
      depth = Math.max(depth, (depthByProgramId.get(upId) ?? 0) + 1)
    }
    depthByProgramId.set(effect.nodeId, depth)
    const row = rowCountAtDepth.get(depth) ?? 0
    rowCountAtDepth.set(depth, row + 1)

    let order = 0
    if (effect.source) {
      let fromId: string
      if (effect.source.kind === 'asset') {
        fromId = ensureAssetInput(effect.source.assetId, `Source ${idx + 1}`)
      } else if (effect.source.kind === 'upstream_producer') {
        fromId =
          programToPatchId.get(effect.source.producerNodeId) ??
          addMissingInput(
            `Missing original (${effect.source.producerNodeId})`,
            `Could not resolve upstream producer "${effect.source.producerNodeId}".`,
          )
      } else {
        fromId = addMissingInput(
          `Missing original (${effect.source.fromNode})`,
          `Could not resolve original image from node "${effect.source.fromNode}".`,
        )
      }
      wires.push({
        id: `w-${++wireCount}`,
        from: { node: fromId, port: 'out' },
        to: { node: patchNodeId, port: 'image' },
        role: 'source',
        order: order++,
      })
    }

    effect.references.forEach((ref, refIdx) => {
      let fromId: string
      if (ref.kind === 'asset') {
        fromId = ensureAssetInput(
          ref.assetId,
          `Reference ${idx + 1}.${refIdx + 1}`,
        )
      } else if (ref.kind === 'upstream_producer') {
        fromId =
          programToPatchId.get(ref.producerNodeId) ??
          addMissingInput(
            `Missing reference (${ref.producerNodeId})`,
            `Could not resolve upstream reference "${ref.producerNodeId}".`,
          )
      } else {
        fromId = addMissingInput(
          `Missing reference (${ref.fromNode})`,
          `Could not resolve reference image from node "${ref.fromNode}".`,
        )
      }
      wires.push({
        id: `w-${++wireCount}`,
        from: { node: fromId, port: 'out' },
        to: { node: patchNodeId, port: 'references' },
        role: 'reference',
        order: order++,
      })
    })

    const params: JsonObject = {
      ...(effect.prompt ? { prompt: effect.prompt } : {}),
      model: effect.model,
      ...(effect.aspectRatio ? { aspect_ratio: effect.aspectRatio } : {}),
      ...(effect.isEdit ? { mode: 'combined' } : {}),
    }

    nodes.push({
      id: patchNodeId,
      op: effect.isEdit ? 'edit.image' : 'generate.image',
      label: effect.nodeId,
      params,
      ui: { x: 400 + depth * 380, y: 80 + row * 280 },
    })

    adoptions.push({ patchNodeId, programNodeId: effect.nodeId })
  })

  const primaryNodeId = adoptions.at(-1)!.patchNodeId
  return {
    patch: {
      id: '',
      title: part.name || 'Media canvas',
      nodes,
      wires,
    },
    primaryNodeId,
    adoptions,
    warnings,
  }
}

export type MaterializedProgramRun = {
  patchId: string
  /** What the builder could not place exactly, in words for the person. */
  warnings: Array<string>
  /** Adoptions that did not land, each with the reason. */
  failed: Array<string>
}

/**
 * A run still going has no picture to adopt yet: leave it on the new canvas as the block's
 * pending run, so the canvas follows it and files the picture there when it ends. A run
 * waiting for approval is registered on the block it will make, ready to approve there.
 */
function followOnCanvas(args: {
  part: ProgramRunPart
  patch: Patch
  adoptions: Array<ProgramRunAdoptionTarget>
  runId: string | undefined
  status: string | undefined
  patchId: string
}): string | undefined {
  const { part, patch, adoptions, runId, status, patchId } = args
  const waiting = !runId && part.state === 'awaiting_approval'
  const going =
    Boolean(runId) &&
    (status === undefined || status === 'running' || status === 'parked')
  if (!waiting && !going) return undefined
  const owner = useScopedCanvasViews.getState().owner
  if (!owner)
    return 'The canvas opened, but it will not follow this run: sign in again to have its picture arrive there.'
  const entry = (target: ProgramRunAdoptionTarget): PendingProgramRun => ({
    kind: 'program_run',
    partId: part.partId,
    nodeId: part.nodeId,
    programId: part.programId,
    name: part.name,
    state: waiting
      ? 'awaiting_approval'
      : status === 'parked'
        ? 'parked'
        : 'running',
    proposalId: part.proposalId,
    runId: runId ?? null,
    outputs: part.outputs,
    effects: part.effects,
    ...(target.programNodeId ? { programNodeId: target.programNodeId } : {}),
  })
  // One approval serves the whole run; a started run fills every block it has a step for.
  const targets = waiting ? adoptions.slice(-1) : adoptions
  rememberPendingRuns(
    owner,
    patchId,
    Object.fromEntries(
      targets.map((target) => [target.patchNodeId, entry(target)]),
    ),
    new Set(patch.nodes.map((node) => node.id)),
  )
  return undefined
}

/** Create an editable canvas from a conversational ProgramRun and adopt its finished outputs if available. */
export async function materializeProgramRunOnCanvas(args: {
  part: ProgramRunPart
  program?: ProgramDefinition
  runResult?: RunResult
  spaceId?: string
  send?: PatchTransport
}): Promise<MaterializedProgramRun> {
  let program = args.program
  if (!program && args.part.nodeId) {
    try {
      const loaded = await loadProgram(args.part.nodeId)
      program = loaded.program
    } catch {
      // Offline test hosts or unavailable program fetches still degrade cleanly with explicit warnings.
    }
  }
  const { patch, adoptions, warnings } = buildPatchFromProgramRun({
    part: args.part,
    program,
  })
  const created = await createPatch(
    {
      title: patch.title,
      ...(args.spaceId ? { space_id: args.spaceId } : {}),
      patch,
    },
    args.send,
  )
  const patchId = created.patch.id
  const failed: Array<string> = []
  const runId = args.runResult?.run_id ?? args.part.runId ?? undefined
  if (args.runResult?.status === 'finished' && args.runResult.run_id) {
    for (const target of adoptions) {
      try {
        await adoptProgramRun(
          patchId,
          target.patchNodeId,
          args.runResult.run_id,
          args.send,
          target.programNodeId,
        )
      } catch (error) {
        // The editable canvas still opens cleanly; the person is told which picture is missing.
        failed.push(
          `${target.programNodeId ?? target.patchNodeId}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
  } else {
    const notice = followOnCanvas({
      part: args.part,
      patch,
      adoptions,
      runId,
      status: args.runResult?.status,
      patchId,
    })
    if (notice) warnings.push(notice)
  }
  return { patchId, warnings, failed }
}

/**
 * The pictures a run made, as items a canvas input can hold (proper asset refs). Used when a
 * batch ends refused after some of its edits were made and paid for.
 */
export function pictureItemsOf(
  outputs: ReadonlyArray<ProgramOutput>,
): Array<Item> {
  const items: Array<Item> = []
  for (const output of outputs) {
    const value = mediaValue(output.value)
    if (!value || !(value.mediaType ?? 'image/png').startsWith('image/'))
      continue
    items.push({
      ...assetItem(value.assetId, `Picture ${items.length + 1}`),
      kind: value.mediaType ?? 'image/png',
    })
  }
  return items
}
