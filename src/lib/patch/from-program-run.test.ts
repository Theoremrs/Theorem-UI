import { describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import {
  buildPatchFromProgramRun,
  materializeProgramRunOnCanvas,
} from './from-program-run'
import type { ProgramDefinition } from '@/lib/program/contracts'
import type { ProgramRunPart, RunResult } from '@/lib/program/media-contracts'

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

const EDIT_PROGRAM: ProgramDefinition = {
  tenant_id: 'tenant-1',
  name: 'Chair in sunlit room',
  intent: 'Reupholster the chair in this fabric inside the room',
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
  nodes: [
    {
      id: 'edit',
      block_id: 'theorem.media.image_edit',
      kind: 'stochastic',
      affordance_id: 'theorem.media.image_edit',
      contract: {
        id: 'contract:theorem.media.image_edit',
        name: 'image_edit',
        version: '1',
        description: 'Edit image',
        capabilities: [],
      },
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
  edges: [],
}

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
    const { patch, primaryNodeId } = buildPatchFromProgramRun({
      part: EDIT_PART,
      program: EDIT_PROGRAM,
    })
    expect(primaryNodeId).toBe('gen')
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
          r.program_run_id === 'run-55',
      ),
    ).toBe(true)
  })
})
