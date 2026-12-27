import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { readRunMemory } from './run-memory'
import { createLocalHost } from './local-host'
import {
  buildPatchFromProgramRun,
  materializeProgramRunOnCanvas,
  pictureItemsOf,
  producerKindForOperation,
  videoItemsOf,
} from './from-program-run'
import type { OperatorSpec, PatchRequest, PatchResponse } from './types'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import type {
  ProgramOutput,
  ProgramRunPart,
  RunResult,
} from '@/lib/program/media-contracts'

const EDIT_IMAGE_SPEC: OperatorSpec = {
  id: 'edit.image',
  title: 'Change an image',
  version: '1',
  effect: 'generates',
  inputs: [
    {
      name: 'image',
      title: 'Original',
      kinds: ['image/*'],
      required: true,
      many: false,
      role: 'source',
    },
    {
      name: 'references',
      title: 'References',
      kinds: ['image/*'],
      required: false,
      many: true,
      role: 'reference',
    },
  ],
  outputs: [{ name: 'out', kinds: ['image/*'], required: false, many: true }],
  params: {
    type: 'object',
    properties: {
      prompt: { type: 'string' },
      model: { type: 'string' },
      aspect_ratio: { type: 'string' },
      mode: { type: 'string', enum: ['combined', 'batch'], default: 'combined' },
    },
  },
}

function makeProgram(
  overrides: Partial<ProgramDefinition>,
): ProgramDefinition {
  return {
    tenant_id: 'tenant-1',
    name: 'Media program',
    intent: 'Edit the image',
    authority: 'authorization_commit',
    environment: { bindings: [] },
    trigger: { kind: 'manual' },
    budget: {
      max_invocations: 10,
      window_seconds: 3600,
      max_cost_microunits: 1_000_000,
    },
    approval: { mode: 'require_side_effects', grant_ids: [] },
    metadata: {},
    nodes: [],
    edges: [],
    ...overrides,
  }
}

const CONTRACT_EDIT = {
  id: 'contract:theorem.media.image_edit',
  name: 'image_edit',
  version: '1',
  description: 'Edit image',
  capabilities: [],
}

const CONTRACT_GEN = {
  id: 'contract:theorem.media.image_generate',
  name: 'image_generate',
  version: '1',
  description: 'Generate image',
  capabilities: [],
}

const CONTRACT_SRC = {
  id: 'contract:theorem.media.asset',
  name: 'asset',
  version: '1',
  description: 'Source image',
  capabilities: [],
}

const EDIT_PART: ProgramRunPart = {
  partId: 'part-1',
  nodeId: 'graph-1',
  programId: 'content-1',
  name: 'Chair in sunlit room',
  state: 'started',
  proposalId: null,
  runId: 'run-55',
  outputs: [],
  effects: [
    {
      nodeId: 'edit',
      operation: 'theorem.media.image_edit',
      modelId: 'google/gemini-2.5-flash-image',
      endpointHost: 'openrouter.ai',
      outputCount: 1,
      inputs: [
        { role: 'source', assetId: 'asset:sha256:chair' },
        { role: 'reference', assetId: 'asset:sha256:fabric' },
        { role: 'reference', assetId: 'asset:sha256:room' },
      ],
      maxCostMicroUsd: 40_000,
      billable: true,
    },
  ],
}

const EDIT_PROGRAM: ProgramDefinition = makeProgram({
  name: 'Chair in sunlit room',
  intent: 'Reupholster the chair in this fabric inside the room',
  nodes: [
    {
      id: 'edit',
      block_id: 'theorem.media.image_edit',
      kind: 'stochastic',
      affordance_id: 'theorem.media.image_edit',
      contract: CONTRACT_EDIT,
      parameters: {
        prompt: 'Reupholster the chair in this fabric inside the room',
        model_id: 'google/gemini-2.5-flash-image',
        aspect_ratio: '4:3',
      },
      inputs: [],
      outputs: [],
      bypassed: false,
      muted: false,
    },
  ],
})

const FINISHED_RUN: RunResult = {
  run_id: 'run-55',
  program_id: 'content-1',
  status: 'finished',
  outputs: [
    {
      name: 'out',
      nodeId: 'edit',
      port: 'image',
      kind: 'media_asset',
      value: { assetId: 'asset:sha256:final', mediaType: 'image/png' },
    },
  ],
  effects: [],
}

describe('MG-P3-01: progressive graph reveal from conversational ProgramRun', () => {
  test('buildPatchFromProgramRun creates Original + Reference inputs wired into edit.image with prompt, model, and aspect_ratio', () => {
    const { patch, primaryNodeId, adoptions, warnings } =
      buildPatchFromProgramRun({
        part: EDIT_PART,
        program: EDIT_PROGRAM,
      })
    expect(primaryNodeId).toBe('gen')
    expect(warnings).toEqual([])
    expect(adoptions).toEqual([{ patchNodeId: 'gen', programNodeId: 'edit' }])
    const primary = patch.nodes.find((n) => n.id === primaryNodeId)!
    expect(primary.op).toBe('edit.image')
    expect(primary.params).toEqual({
      prompt: 'Reupholster the chair in this fabric inside the room',
      model: 'google/gemini-2.5-flash-image',
      aspect_ratio: '4:3',
      mode: 'combined',
    })

    const inputs = patch.nodes.filter((n) => n.op === 'input')
    expect(inputs).toHaveLength(3)
    expect(patch.wires).toHaveLength(3)
    expect(patch.wires[0]).toMatchObject({
      to: { node: 'gen', port: 'image' },
      role: 'source',
      order: 0,
    })
    expect(patch.wires[1]).toMatchObject({
      to: { node: 'gen', port: 'references' },
      role: 'reference',
      order: 1,
    })
    expect(patch.wires[2]).toMatchObject({
      to: { node: 'gen', port: 'references' },
      role: 'reference',
      order: 2,
    })
  })

  test('resolves real engine chat_program shape where source arrives via source-image node + edge without inline assetId and adopts exact output URI', async () => {
    const chatPart: ProgramRunPart = {
      ...EDIT_PART,
      effects: [
        {
          nodeId: 'edit',
          operation: 'theorem.media.image_edit',
          modelId: 'google/gemini-2.5-flash-image',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [
            { role: 'source', fromNode: 'source-image' },
            { role: 'reference', assetId: 'asset:sha256:guide1' },
            { role: 'reference', assetId: 'asset:sha256:guide2' },
          ],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
      ],
    }
    const chatProgram = makeProgram({
      name: 'Chat image edit',
      intent: 'Continue',
      nodes: [
        {
          id: 'source-image',
          block_id: 'theorem.media.asset',
          kind: 'source',
          selector: { plane: 'tenant_graph', label: 'media', predicates: {} },
          contract: CONTRACT_SRC,
          parameters: { assetId: 'asset:sha256:outdoor' },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: 'edit',
          block_id: 'theorem.media.image_edit',
          kind: 'stochastic',
          affordance_id: 'theorem.media.image_edit',
          contract: CONTRACT_EDIT,
          parameters: {
            model_id: 'google/gemini-2.5-flash-image',
            prompt: 'Continue',
            aspect_ratio: '4:3',
            referenceAssetIds: ['asset:sha256:guide1', 'asset:sha256:guide2'],
          },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
      ],
      edges: [
        {
          id: 'e-src-edit',
          from_node: 'source-image',
          from_port: 'asset',
          to_node: 'edit',
          to_port: 'asset',
        },
      ],
    })

    const { patch, adoptions, warnings } = buildPatchFromProgramRun({
      part: chatPart,
      program: chatProgram,
    })
    expect(warnings).toEqual([])
    expect(adoptions).toEqual([{ patchNodeId: 'gen', programNodeId: 'edit' }])
    const inputs = patch.nodes.filter((n) => n.op === 'input')
    expect(inputs).toHaveLength(3)
    const inputUris = inputs.map(
      (n) => (n.params?.items as Array<{ body: { uri: string } }>)[0]?.body.uri,
    )
    expect(inputUris).toEqual([
      'asset:sha256:outdoor',
      'asset:sha256:guide1',
      'asset:sha256:guide2',
    ])
    const primary = patch.nodes.find((n) => n.id === 'gen')!
    expect(primary.op).toBe('edit.image')
    expect(primary.params?.mode).toBe('combined')
    expect(primary.params?.prompt).toBe('Continue')
    expect(primary.params?.aspect_ratio).toBe('4:3')

    // Materialize against a host that returns the exact program output URI for `edit`
    const runResult: RunResult = {
      run_id: 'run-chat-1plus2',
      program_id: 'content-1',
      status: 'finished',
      outputs: [
        {
          name: 'image',
          nodeId: 'edit',
          port: 'asset',
          kind: 'media',
          value: { assetId: 'asset:sha256:edited-single', mediaType: 'image/png' },
        },
      ],
      effects: [],
    }
    const baseHost = createLocalHost({
      delayMs: 0,
      operators: [{ spec: EDIT_IMAGE_SPEC, run: () => ({ out: [] }) }],
    })
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      const answer = await baseHost.send(request)
      if (
        request.action === 'adopt_program_run' &&
        answer.result === 'patch'
      ) {
        const matched = runResult.outputs.filter(
          (o) => !request.program_node_id || o.nodeId === request.program_node_id,
        )
        answer.view.status[request.node_id] = {
          freshness: 'current',
          outputs: {
            out: matched.map((o) => ({
              kind: 'image/png',
              body: {
                at: 'ref',
                uri: (o.value as { assetId: string }).assetId,
              },
            })),
          },
        }
      }
      return answer
    }
    const { patchId } = await materializeProgramRunOnCanvas({
      part: chatPart,
      program: chatProgram,
      runResult,
      send,
    })
    const adoptReq = baseHost.requests.find(
      (r) => r.action === 'adopt_program_run' && r.patch_id === patchId,
    )
    expect(adoptReq).toEqual({
      action: 'adopt_program_run',
      patch_id: patchId,
      node_id: 'gen',
      program_run_id: 'run-chat-1plus2',
      program_node_id: 'edit',
    })
    const adoptedView = await send({
      action: 'adopt_program_run',
      patch_id: patchId,
      node_id: 'gen',
      program_run_id: 'run-chat-1plus2',
      program_node_id: 'edit',
    })
    expect(adoptedView.result).toBe('patch')
    if (adoptedView.result === 'patch') {
      expect(
        adoptedView.view.status.gen?.outputs?.out?.map((i) =>
          i.body.at === 'ref' ? i.body.uri : undefined,
        ),
      ).toEqual(['asset:sha256:edited-single'])
    }
  })

  test('reconstructs homogeneous batch_edit_program into 3 inputs wired into ONE edit.image with mode: batch and adopts all 3 distinct output URIs', async () => {
    const batchPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Chat image edit',
      effects: [0, 1, 2].map((i) => ({
        nodeId: `edit-${i}`,
        operation: 'theorem.media.image_edit',
        modelId: 'google/gemini-2.5-flash-image',
        endpointHost: 'openrouter.ai',
        outputCount: 1,
        inputs: [{ role: 'source', fromNode: `source-image-${i}` }],
        maxCostMicroUsd: 40_000,
        billable: true,
      })),
    }
    const uris = ['asset:sha256:photoC', 'asset:sha256:photoA', 'asset:sha256:photoB']
    const batchProgram = makeProgram({
      name: 'Chat image edit',
      intent: 'Continue batch',
      nodes: uris.flatMap((assetId, i): Array<ProgramNode> => [
        {
          id: `source-image-${i}`,
          block_id: 'theorem.media.asset',
          kind: 'source' as const,
          selector: { plane: 'tenant_graph' as const, label: 'media', predicates: {} },
          contract: CONTRACT_SRC,
          parameters: { assetId },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: `edit-${i}`,
          block_id: 'theorem.media.image_edit',
          kind: 'stochastic' as const,
          affordance_id: 'theorem.media.image_edit',
          contract: CONTRACT_EDIT,
          parameters: {
            model_id: 'google/gemini-2.5-flash-image',
            prompt: 'Continue batch',
            aspect_ratio: '4:3',
          },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
      ]),
      edges: [0, 1, 2].map((i) => ({
        id: `e-source-edit-${i}`,
        from_node: `source-image-${i}`,
        from_port: 'asset',
        to_node: `edit-${i}`,
        to_port: 'asset',
      })),
    })

    const { patch, primaryNodeId, adoptions, warnings } =
      buildPatchFromProgramRun({
        part: batchPart,
        program: batchProgram,
      })
    expect(warnings).toEqual([])
    expect(primaryNodeId).toBe('gen')
    // No programNodeId filter so adopt_program_run adopts all 3 batch outputs onto 'gen'
    expect(adoptions).toEqual([{ patchNodeId: 'gen' }])
    const editNodes = patch.nodes.filter((n) => n.op === 'edit.image')
    expect(editNodes).toHaveLength(1)
    expect(editNodes[0]?.params?.mode).toBe('batch')
    expect(editNodes[0]?.params?.image_order).toEqual(uris)
    const inputs = patch.nodes.filter((n) => n.op === 'input')
    expect(inputs).toHaveLength(3)
    expect(
      inputs.map(
        (n) => (n.params?.items as Array<{ body: { uri: string } }>)[0]?.body.uri,
      ),
    ).toEqual(uris)
    expect(patch.wires).toHaveLength(3)

    const batchOutUris = [
      'asset:sha256:batch-out-0',
      'asset:sha256:batch-out-1',
      'asset:sha256:batch-out-2',
    ]
    const batchRunResult: RunResult = {
      run_id: 'run-batch-3',
      program_id: 'content-1',
      status: 'finished',
      outputs: batchOutUris.map((assetId, i) => ({
        name: `image-${i}`,
        nodeId: `edit-${i}`,
        port: 'asset',
        kind: 'media',
        value: { assetId, mediaType: 'image/png' },
      })),
      effects: [],
    }
    const baseHost = createLocalHost({
      delayMs: 0,
      operators: [{ spec: EDIT_IMAGE_SPEC, run: () => ({ out: [] }) }],
    })
    let adoptedOutputUris: Array<string> = []
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      const answer = await baseHost.send(request)
      if (
        request.action === 'adopt_program_run' &&
        answer.result === 'patch'
      ) {
        const matched = batchRunResult.outputs.filter(
          (o) => !request.program_node_id || o.nodeId === request.program_node_id,
        )
        adoptedOutputUris = matched.map(
          (o) => (o.value as { assetId: string }).assetId,
        )
        answer.view.status[request.node_id] = {
          freshness: 'current',
          outputs: {
            out: adoptedOutputUris.map((uri) => ({
              kind: 'image/png',
              body: { at: 'ref', uri },
            })),
          },
        }
      }
      return answer
    }

    const { patchId } = await materializeProgramRunOnCanvas({
      part: batchPart,
      program: batchProgram,
      runResult: batchRunResult,
      send,
    })
    expect(
      baseHost.requests.filter(
        (r) => r.action === 'adopt_program_run' && r.patch_id === patchId,
      ),
    ).toEqual([
      {
        action: 'adopt_program_run',
        patch_id: patchId,
        node_id: 'gen',
        program_run_id: 'run-batch-3',
      },
    ])
    expect(adoptedOutputUris).toEqual(batchOutUris)
  })

  test('never silently downgrades unresolved image_edit source to generate.image and records warning', () => {
    const unresolvedPart: ProgramRunPart = {
      ...EDIT_PART,
      effects: [
        {
          nodeId: 'edit',
          operation: 'theorem.media.image_edit',
          modelId: 'google/gemini-2.5-flash-image',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [{ role: 'source', fromNode: 'source-image' }],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
      ],
    }
    const { patch, warnings } = buildPatchFromProgramRun({
      part: unresolvedPart,
      program: undefined,
    })
    const primary = patch.nodes.find((n) => n.id === 'gen')!
    expect(primary.op).toBe('edit.image')
    const srcInput = patch.nodes.find((n) => n.op === 'input')!
    expect(srcInput.label).toContain('source-image')
    expect(srcInput.params?.items).toEqual([])
    expect(patch.wires[0]).toMatchObject({
      from: { node: srcInput.id },
      to: { node: 'gen', port: 'image' },
      role: 'source',
    })
    expect(warnings.length).toBeGreaterThan(0)
  })

  test('materializes heterogeneous chained generate -> edit as two blocks with inter-effect wire and per-node adoptions', async () => {
    const chainPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Generate then refine',
      effects: [
        {
          nodeId: 'generate',
          operation: 'theorem.media.image_generate',
          modelId: 'google/gemini-2.5-flash-image',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
        {
          nodeId: 'edit',
          operation: 'theorem.media.image_edit',
          modelId: 'qwen/qwen-image-3',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [
            { role: 'source', fromNode: 'generate' },
            { role: 'reference', assetId: 'asset:sha256:style' },
          ],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
      ],
    }
    const chainProgram = makeProgram({
      name: 'Generate then refine',
      nodes: [
        {
          id: 'generate',
          block_id: 'theorem.media.image_generate',
          kind: 'stochastic',
          affordance_id: 'theorem.media.image_generate',
          contract: CONTRACT_GEN,
          parameters: { prompt: 'A sunlit patio', model_id: 'google/gemini-2.5-flash-image' },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: 'edit',
          block_id: 'theorem.media.image_edit',
          kind: 'stochastic',
          affordance_id: 'theorem.media.image_edit',
          contract: CONTRACT_EDIT,
          parameters: {
            prompt: 'Apply warm watercolor finish',
            model_id: 'qwen/qwen-image-3',
            referenceAssetIds: ['asset:sha256:style'],
          },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
      ],
      edges: [
        {
          id: 'e-gen-edit',
          from_node: 'generate',
          from_port: 'asset',
          to_node: 'edit',
          to_port: 'asset',
        },
      ],
    })

    const { patch, adoptions } = buildPatchFromProgramRun({
      part: chainPart,
      program: chainProgram,
    })
    const genNode = patch.nodes.find((n) => n.op === 'generate.image')
    const editNode = patch.nodes.find((n) => n.op === 'edit.image')
    expect(genNode).toBeDefined()
    expect(editNode).toBeDefined()
    expect(
      patch.wires.some(
        (w) =>
          w.from.node === genNode!.id &&
          w.to.node === editNode!.id &&
          w.role === 'source',
      ),
    ).toBe(true)
    expect(adoptions).toEqual([
      { patchNodeId: genNode!.id, programNodeId: 'generate' },
      { patchNodeId: editNode!.id, programNodeId: 'edit' },
    ])

    const host = createLocalHost({ delayMs: 0 })
    const { patchId } = await materializeProgramRunOnCanvas({
      part: chainPart,
      program: chainProgram,
      runResult: { ...FINISHED_RUN, run_id: 'run-chain' },
      send: host.send,
    })
    const adoptReqs = host.requests.filter(
      (r) => r.action === 'adopt_program_run' && r.patch_id === patchId,
    )
    expect(adoptReqs).toEqual([
      {
        action: 'adopt_program_run',
        patch_id: patchId,
        node_id: genNode!.id,
        program_run_id: 'run-chain',
        program_node_id: 'generate',
      },
      {
        action: 'adopt_program_run',
        patch_id: patchId,
        node_id: editNode!.id,
        program_run_id: 'run-chain',
        program_node_id: 'edit',
      },
    ])
  })

  test('throws a descriptive error when a program run has no image generation or editing blocks', () => {
    const emptyPart: ProgramRunPart = {
      ...EDIT_PART,
      effects: [],
    }
    expect(() =>
      buildPatchFromProgramRun({
        part: emptyPart,
        program: makeProgram({ nodes: [] }),
      }),
    ).toThrow(/no image generation or editing blocks/i)
  })

  test('materializeProgramRunOnCanvas creates the patch and adopts the finished program run output', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const { patchId } = await materializeProgramRunOnCanvas({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
      runResult: FINISHED_RUN,
      send: host.send,
    })
    expect(patchId).toBeTruthy()
    expect(host.requests.some((r) => r.action === 'create')).toBe(true)
    expect(
      host.requests.some(
        (r) =>
          r.action === 'adopt_program_run' &&
          r.patch_id === patchId &&
          r.node_id === 'gen' &&
          r.program_run_id === 'run-55' &&
          r.program_node_id === 'edit',
      ),
    ).toBe(true)
  })

  test('SD-04 / AT-07: reconstructs theorem.spatial.atlas_chisel, spatial_interpret & spatial_reconstruct_asset runs', () => {
    const atlasPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Two-view Atlas hinge interpretation',
      effects: [
        {
          nodeId: 'chisel',
          operation: 'theorem.spatial.atlas_chisel',
          modelId: 'worldlabs/atlas-chisel',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 2,
          inputs: [{ role: 'source', assetId: 'asset:sha256:front-exr' }],
          maxCostMicroUsd: 500_000,
          billable: true,
        },
        {
          nodeId: 'splat',
          operation: 'spatial_reconstruct_asset',
          modelId: 'worldlabs/posed-images-2-splats',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 1,
          inputs: [{ role: 'source', fromNode: 'chisel' }],
          maxCostMicroUsd: 500_000,
          billable: true,
          atlas: {
            method: 'posedImages2Splats',
            refine: false,
          },
        },
      ],
    }

    const atlasProgram = makeProgram({
      name: 'Two-view Atlas hinge interpretation',
      nodes: [
        {
          id: 'chisel',
          block_id: 'theorem.spatial.atlas_chisel',
          kind: 'stochastic',
          affordance_id: 'theorem.spatial.atlas_chisel',
          contract: CONTRACT_GEN,
          parameters: {
            prompt: 'Matte steel hinge in a neutral workshop.',
            returnDepth: true,
          },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: 'splat',
          block_id: 'theorem.spatial.reconstruct_asset',
          kind: 'stochastic',
          affordance_id: 'theorem.spatial.reconstruct_asset',
          contract: CONTRACT_GEN,
          parameters: { refine: false },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
      ],
      edges: [
        {
          id: 'e-chisel-splat',
          from_node: 'chisel',
          from_port: 'out',
          to_node: 'splat',
          to_port: 'source',
        },
      ],
    })

    const { patch, adoptions } = buildPatchFromProgramRun({
      part: atlasPart,
      program: atlasProgram,
    })

    const interpretNode = patch.nodes.find((n) => n.op === 'spatial.interpret')
    const reconNode = patch.nodes.find(
      (n) => n.op === 'spatial.reconstruct_asset',
    )
    expect(interpretNode).toBeDefined()
    expect(interpretNode?.params?.return_depth).toBe(true)
    expect(reconNode).toBeDefined()
    expect(reconNode?.params?.refine).toBe(false)
    expect(adoptions).toEqual([
      { patchNodeId: interpretNode!.id, programNodeId: 'chisel' },
      { patchNodeId: reconNode!.id, programNodeId: 'splat' },
    ])
  })

  test('P0 #3b: recognizes engine camelCase Atlas operations (atlasChisel, atlasGenerate, posedImages2Splats, splats2Mesh, images2PosedRGBD)', () => {
    expect(producerKindForOperation('atlas.atlasChisel')).toBe('spatial_interpret')
    expect(producerKindForOperation('atlas.atlasGenerate')).toBe('spatial_interpret')
    expect(producerKindForOperation('atlas.posedImages2Splats')).toBe(
      'spatial_reconstruct_asset',
    )
    expect(producerKindForOperation('atlas.splats2Mesh')).toBe(
      'spatial_reconstruct_asset',
    )
    expect(producerKindForOperation('atlas.images2PosedRGBD')).toBe(
      'spatial_register',
    )
    // Existing snake_case operations continue matching
    expect(producerKindForOperation('theorem.spatial.atlas_chisel')).toBe(
      'spatial_interpret',
    )
    expect(producerKindForOperation('theorem.spatial.atlas_generate')).toBe(
      'spatial_interpret',
    )
    expect(producerKindForOperation('atlas.posed_images_2_splats')).toBe(
      'spatial_reconstruct_asset',
    )
    expect(producerKindForOperation('atlas.splats_2_mesh')).toBe(
      'spatial_reconstruct_asset',
    )
    expect(producerKindForOperation('atlas.images_2_posed_rgbd')).toBe(
      'spatial_register',
    )
    expect(producerKindForOperation('spatial_register')).toBe('spatial_register')

    const camelAtlasPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'CamelCase Atlas Pipeline',
      effects: [
        {
          nodeId: 'reg',
          operation: 'atlas.images2PosedRGBD',
          modelId: 'worldlabs/images2posed-rgbd',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 1,
          inputs: [{ role: 'source', assetId: 'asset:sha256:capture-1' }],
          maxCostMicroUsd: 200_000,
          billable: true,
        },
        {
          nodeId: 'gen_world',
          operation: 'atlas.atlasGenerate',
          modelId: 'worldlabs/atlas-generate',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 1,
          inputs: [{ role: 'source', fromNode: 'reg' }],
          maxCostMicroUsd: 400_000,
          billable: true,
        },
        {
          nodeId: 'chisel',
          operation: 'atlas.atlasChisel',
          modelId: 'worldlabs/atlas-chisel',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 2,
          inputs: [{ role: 'source', fromNode: 'gen_world' }],
          maxCostMicroUsd: 500_000,
          billable: true,
        },
        {
          nodeId: 'splat',
          operation: 'atlas.posedImages2Splats',
          modelId: 'worldlabs/posed-images-2-splats',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 1,
          inputs: [{ role: 'source', fromNode: 'chisel' }],
          maxCostMicroUsd: 500_000,
          billable: true,
        },
        {
          nodeId: 'mesh',
          operation: 'atlas.splats2Mesh',
          modelId: 'worldlabs/splats-2-mesh',
          endpointHost: 'api.atlas.worldlabs.ai',
          outputCount: 1,
          inputs: [{ role: 'source', fromNode: 'splat' }],
          maxCostMicroUsd: 500_000,
          billable: true,
        },
      ],
    }

    const { patch } = buildPatchFromProgramRun({ part: camelAtlasPart })
    const ops = patch.nodes.filter((n) => n.op !== 'input').map((n) => n.op)
    expect(ops).toEqual([
      'spatial.register',
      'spatial.interpret',
      'spatial.interpret',
      'spatial.reconstruct_asset',
      'spatial.reconstruct_asset',
    ])
  })

  test('P2 #1: falls back to program.nodes when part.effects is empty for theorem.spatial.atlas_execute', () => {
    const emptyEffectsPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Atlas execute fallback program',
      effects: [],
    }
    const atlasExecProgram = makeProgram({
      name: 'Atlas execute fallback program',
      nodes: [
        {
          id: 'reg',
          block_id: 'theorem.spatial.atlas_execute',
          kind: 'stochastic',
          affordance_id: 'theorem.spatial.atlas_execute',
          contract: CONTRACT_GEN,
          parameters: { method: 'images2PosedRGBD' },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: 'chisel',
          block_id: 'theorem.spatial.atlas_execute',
          kind: 'stochastic',
          affordance_id: 'theorem.spatial.atlas_execute',
          contract: CONTRACT_GEN,
          parameters: { method: 'atlasChisel', returnDepth: true },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
        {
          id: 'splat',
          block_id: 'theorem.spatial.atlas_execute',
          kind: 'stochastic',
          affordance_id: 'theorem.spatial.atlas_execute',
          contract: CONTRACT_GEN,
          parameters: { operation: 'atlas.posedImages2Splats', refine: false },
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
        },
      ],
      edges: [
        {
          id: 'e1',
          from_node: 'reg',
          from_port: 'out',
          to_node: 'chisel',
          to_port: 'source',
        },
        {
          id: 'e2',
          from_node: 'chisel',
          from_port: 'out',
          to_node: 'splat',
          to_port: 'source',
        },
      ],
    })

    const { patch } = buildPatchFromProgramRun({
      part: emptyEffectsPart,
      program: atlasExecProgram,
    })
    const ops = patch.nodes.filter((n) => n.op !== 'input').map((n) => n.op)
    expect(ops).toEqual([
      'spatial.register',
      'spatial.interpret',
      'spatial.reconstruct_asset',
    ])
  })
})

describe('U10: Open on canvas says what happened and keeps following the run', () => {
  const owner = { tenantId: 't1', principalId: 'alice' }
  beforeEach(() => useScopedCanvasViews.setState({ owner }))
  afterEach(() => {
    window.localStorage.clear()
    useScopedCanvasViews.getState().reset()
  })
  const remembered = (patchId: string, nodes: Array<string>) =>
    readRunMemory(owner, patchId, new Set(nodes)).pending

  test('returns the build warnings, and a failed adoption by name, instead of dropping them', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const send = async (request: PatchRequest): Promise<PatchResponse> =>
      request.action === 'adopt_program_run'
        ? { result: 'refused', code: 'not_found', message: 'No such run.' }
        : host.send(request)
    const unresolved: ProgramRunPart = {
      ...EDIT_PART,
      effects: [
        {
          ...EDIT_PART.effects[0]!,
          inputs: [{ role: 'source', fromNode: 'source-image' }],
        },
      ],
    }
    const made = await materializeProgramRunOnCanvas({
      part: unresolved,
      program: EDIT_PROGRAM,
      runResult: FINISHED_RUN,
      send,
    })
    expect(made.warnings.join(' ')).toContain('Could not resolve original image')
    expect(made.failed).toEqual([
      expect.stringContaining('No such run.'),
    ])
  })

  test('a run still awaiting approval is registered on the new canvas, ready to approve there', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const made = await materializeProgramRunOnCanvas({
      part: { ...EDIT_PART, state: 'awaiting_approval', runId: null, proposalId: 'prop-9' },
      program: EDIT_PROGRAM,
      send: host.send,
    })
    expect(remembered(made.patchId, ['gen'])).toEqual({
      gen: expect.objectContaining({
        state: 'awaiting_approval',
        proposalId: 'prop-9',
        nodeId: 'graph-1',
        programId: 'content-1',
        runId: null,
      }),
    })
  })

  test('a running run is registered on every block it will fill, with its program node', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const made = await materializeProgramRunOnCanvas({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
      runResult: { ...FINISHED_RUN, status: 'running', outputs: [] },
      send: host.send,
    })
    expect(remembered(made.patchId, ['gen'])).toEqual({
      gen: expect.objectContaining({
        state: 'running',
        runId: 'run-55',
        programNodeId: 'edit',
      }),
    })
    expect(host.requests.some((r) => r.action === 'adopt_program_run')).toBe(false)
  })

  test('a finished or failed run leaves nothing to follow', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const done = await materializeProgramRunOnCanvas({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
      runResult: FINISHED_RUN,
      send: host.send,
    })
    const failed = await materializeProgramRunOnCanvas({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
      runResult: { ...FINISHED_RUN, status: 'failed', outputs: [] },
      send: host.send,
    })
    expect(remembered(done.patchId, ['gen'])).toEqual({})
    expect(remembered(failed.patchId, ['gen'])).toEqual({})
  })

  test('with nobody signed in it cannot follow, and says so', async () => {
    useScopedCanvasViews.setState({ owner: null })
    const host = createLocalHost({ delayMs: 0 })
    const made = await materializeProgramRunOnCanvas({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
      runResult: { ...FINISHED_RUN, status: 'running', outputs: [] },
      send: host.send,
    })
    expect(made.warnings.join(' ')).toMatch(/will not follow|not be followed/i)
  })

  test('video results land on the canvas as video items while pictureItemsOf stays images only', async () => {
    const videoAsset =
      'asset:sha256:5555555555555555555555555555555555555555555555555555555555555555'
    const posterAsset =
      'asset:sha256:6666666666666666666666666666666666666666666666666666666666666666'
    const imageAsset =
      'asset:sha256:7777777777777777777777777777777777777777777777777777777777777777'
    const mixedOutputs: Array<ProgramOutput> = [
      {
        name: 'render',
        nodeId: 'render',
        port: 'video',
        kind: 'media',
        value: {
          assetId: videoAsset,
          mediaType: 'video/mp4',
          width: 1920,
          height: 1080,
          durationS: 28.5,
          posterAssetId: posterAsset,
        },
      },
      {
        name: 'still',
        nodeId: 'still',
        port: 'image',
        kind: 'media',
        value: {
          assetId: imageAsset,
          mediaType: 'image/png',
        },
      },
      {
        name: 'unknown',
        nodeId: 'unknown',
        port: 'out',
        kind: 'media',
        value: {
          assetId: 'asset:sha256:8888',
          mediaType: 'application/x-unknown',
        },
      },
    ]

    // pictureItemsOf MUST remain images only.
    const pictures = pictureItemsOf(mixedOutputs)
    expect(pictures).toHaveLength(1)
    expect(pictures[0]?.kind).toBe('image/png')
    expect(pictures[0]?.body).toEqual({ at: 'ref', uri: imageAsset })

    // videoItemsOf MUST return video items only.
    const videos = videoItemsOf(mixedOutputs)
    expect(videos).toHaveLength(1)
    expect(videos[0]?.kind).toBe('video/mp4')
    expect(videos[0]?.body).toEqual({ at: 'ref', uri: videoAsset })
    expect(videos[0]?.meta?.posterAssetId).toBe(posterAsset)

    // Materializing a finished video program run lands a video item on the canvas.
    const host = createLocalHost({ delayMs: 0 })
    const videoPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Blender turntable',
      effects: [],
      outputs: [],
    }
    const videoRun: RunResult = {
      run_id: 'run-video-1',
      program_id: 'content-1',
      status: 'finished',
      outputs: [mixedOutputs[0]!],
      effects: [],
    }
    const built = buildPatchFromProgramRun({
      part: videoPart,
      program: makeProgram({ nodes: [] }),
      runResult: videoRun,
    })
    expect(built.patch.nodes).toHaveLength(1)
    expect(built.patch.nodes[0]?.op).toBe('input')
    expect(built.patch.nodes[0]?.params?.items).toEqual([
      expect.objectContaining({
        kind: 'video/mp4',
        body: { at: 'ref', uri: videoAsset },
      }),
    ])

    const materialized = await materializeProgramRunOnCanvas({
      part: videoPart,
      program: makeProgram({ nodes: [] }),
      runResult: videoRun,
      send: host.send,
    })
    expect(materialized.patchId).toBeTruthy()
    expect(materialized.failed).toEqual([])
  })
})
