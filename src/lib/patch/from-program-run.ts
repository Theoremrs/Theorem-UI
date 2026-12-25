// SOURCING: lib/patch/api (createPatch, adoptProgramRun) and lib/patch/assets (assetUrl).
// Materializes a conversational `program_run` (from chat ProgramRunCard) into an editable
// PatchCanvas (?patch=), creating Original & Reference image input blocks wired into
// `edit.image` / `generate.image` with its prompt, model, aspect ratio, and adopted output.
import type { ProgramDefinition } from '@/lib/program/contracts'
import type { ProgramRunPart, RunResult } from '@/lib/program/media-contracts'
import { adoptProgramRun, createPatch } from './api'
import type { PatchTransport } from './api'
import { assetUrl } from './assets'
import type { Item, JsonObject, Node, Patch, Wire } from './types'

function assetItem(assetId: string, label: string): Item {
  return {
    kind: 'image/png',
    body: { at: 'ref', uri: assetId },
    meta: {
      name: label,
      contentUrl: assetUrl(assetId) ?? `/api/media/v1/assets/${encodeURIComponent(assetId)}`,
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

/** Build an editable Patch representing a conversational image generation or edit run. */
export function buildPatchFromProgramRun(args: {
  part: ProgramRunPart
  program?: ProgramDefinition
}): { patch: Patch; primaryNodeId: string } {
  const { part, program } = args
  const effect = part.effects[0]
  const programNode = program?.nodes.find(
    (node) =>
      (effect && node.id === effect.nodeId) ||
      node.block_id === 'theorem.media.image_edit' ||
      node.block_id === 'theorem.media.image_generate',
  )
  const rawParams = programNode?.parameters as
    | Record<string, unknown>
    | undefined

  const sourceAssetId =
    effect?.inputs.find(
      (i) => i.role === 'source' || i.role === 'image',
    )?.assetId ??
    readParamString(rawParams, ['source_asset_id', 'sourceAssetId', 'image_asset_id'])

  const refAssetIds: Array<string> = []
  for (const input of effect?.inputs ?? []) {
    if (
      input.assetId &&
      input.assetId !== sourceAssetId &&
      (input.role === 'reference' || input.role === 'references')
    ) {
      if (!refAssetIds.includes(input.assetId)) refAssetIds.push(input.assetId)
    }
  }
  const paramRefs = rawParams?.reference_asset_ids ?? rawParams?.referenceAssetIds
  if (Array.isArray(paramRefs)) {
    for (const entry of paramRefs) {
      if (
        typeof entry === 'string' &&
        entry.trim() &&
        entry !== sourceAssetId &&
        !refAssetIds.includes(entry)
      ) {
        refAssetIds.push(entry)
      }
    }
  }

  const isEdit =
    Boolean(sourceAssetId) ||
    effect?.operation.endsWith('image_edit') ||
    programNode?.block_id === 'theorem.media.image_edit'

  const prompt =
    readParamString(rawParams, ['prompt', 'edit_prompt', 'text']) ?? ''
  const model =
    effect?.modelId ||
    readParamString(rawParams, ['model', 'model_id', 'modelId']) ||
    'google/gemini-2.5-flash-image'
  const aspectRatio = readParamString(rawParams, ['aspect_ratio', 'aspectRatio'])

  const nodes: Array<Node> = []
  const wires: Array<Wire> = []
  const primaryNodeId = 'gen'

  let order = 0
  if (sourceAssetId) {
    const id = 'src-original'
    nodes.push({
      id,
      op: 'input',
      label: 'Original',
      params: { items: [assetItem(sourceAssetId, 'Original')] },
      ui: { x: 40, y: 40 },
    })
    wires.push({
      id: `w-orig`,
      from: { node: id, port: 'out' },
      to: { node: primaryNodeId, port: 'image' },
      role: 'source',
      order: order++,
    })
  }

  refAssetIds.forEach((assetId, idx) => {
    const id = `src-ref-${idx + 1}`
    nodes.push({
      id,
      op: 'input',
      label: `Reference ${idx + 1}`,
      params: { items: [assetItem(assetId, `Reference ${idx + 1}`)] },
      ui: { x: 40, y: 40 + (order + 1) * 180 },
    })
    wires.push({
      id: `w-ref-${idx + 1}`,
      from: { node: id, port: 'out' },
      to: { node: primaryNodeId, port: 'references' },
      role: 'reference',
      order: order++,
    })
  })

  const primaryParams: JsonObject = {
    ...(prompt ? { prompt } : {}),
    model,
    ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
    ...(isEdit ? { mode: 'combined' } : {}),
  }

  nodes.push({
    id: primaryNodeId,
    op: isEdit ? 'edit.image' : 'generate.image',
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
  }
}

/** Create an editable canvas from a conversational ProgramRun and adopt its finished output if available. */
export async function materializeProgramRunOnCanvas(args: {
  part: ProgramRunPart
  program?: ProgramDefinition
  runResult?: RunResult
  spaceId?: string
  send?: PatchTransport
}): Promise<string> {
  const { patch, primaryNodeId } = buildPatchFromProgramRun(args)
  const created = await createPatch(
    {
      title: patch.title,
      ...(args.spaceId ? { space_id: args.spaceId } : {}),
      patch,
    },
    args.send,
  )
  if (args.runResult?.status === 'finished' && args.runResult.run_id) {
    try {
      await adoptProgramRun(
        created.patch.id,
        primaryNodeId,
        args.runResult.run_id,
        args.send,
      )
    } catch {
      // Best-effort adoption: the editable canvas still opens cleanly.
    }
  }
  return created.patch.id
}
