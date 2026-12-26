import { describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import {
  buildPatchFromProgramRun,
  materializeProgramRunOnCanvas,
} from './from-program-run'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import type { ProgramRunPart, RunResult } from '@/lib/program/media-contracts'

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

  test('resolves real engine chat_program shape where source arrives via source-image node + edge without inline assetId', () => {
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
      name: 'Continue edit',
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
    expect(
      (inputs[0]?.params?.items as Array<{ body: { uri: string } }>)[0]?.body
        .uri,
    ).toBe('asset:sha256:outdoor')
    expect(
      (inputs[1]?.params?.items as Array<{ body: { uri: string } }>)[0]?.body
        .uri,
    ).toBe('asset:sha256:guide1')
    expect(
      (inputs[2]?.params?.items as Array<{ body: { uri: string } }>)[0]?.body
        .uri,
    ).toBe('asset:sha256:guide2')
    const primary = patch.nodes.find((n) => n.id === 'gen')!
    expect(primary.op).toBe('edit.image')
    expect(primary.params?.mode).toBe('combined')
    expect(primary.params?.prompt).toBe('Continue')
    expect(primary.params?.aspect_ratio).toBe('4:3')
  })

  test('reconstructs homogeneous batch_edit_program into 3 inputs wired into ONE edit.image with mode: batch', () => {
    const batchPart: ProgramRunPart = {
      ...EDIT_PART,
      name: 'Batch edit 3 photos',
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
    const uris = ['asset:sha256:photoA', 'asset:sha256:photoB', 'asset:sha256:photoC']
    const batchProgram = makeProgram({
      name: 'Batch edit 3 photos',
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
            prompt: 'Continue',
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
    expect(patch.wires).toHaveLength(3)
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
    const patchId = await materializeProgramRunOnCanvas({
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
    const patchId = await materializeProgramRunOnCanvas({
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
})
