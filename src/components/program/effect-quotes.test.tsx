import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render } from '../../../test/blocks/render'
import type { EffectQuote } from '@/lib/program/media-contracts'
import { EffectQuotes, atlasMethodForOperation } from './effect-quotes'

afterEach(async () => {
  await cleanup()
})

describe('AT-07 / AT-13: EffectQuotes Atlas metadata & rollout slot budget', () => {
  test('renders Atlas project, 128-slot budget, exported data classes, retention, next-task vs chain max & remaining cap', async () => {
    const atlasQuote: EffectQuote = {
      nodeId: 'chisel-node',
      operation: 'theorem.spatial.atlas_chisel',
      modelId: 'worldlabs/atlas-chisel',
      endpointHost: 'api.atlas.worldlabs.ai',
      outputCount: 2,
      inputs: [
        { role: 'depth', assetId: 'front.exr' },
        { role: 'depth', assetId: 'right.exr' },
      ],
      maxCostMicroUsd: 500_000,
      billable: true,
      atlas: {
        method: 'atlasChisel',
        project: 'hinge-study',
        account: 'research-org',
        controlledTargets: 30,
        contextFrames: 8,
        slotBudgetLimit: 128,
        exportedDataClasses: ['EXR linear axial depth', 'PNG keep masks'],
        retentionPolicy: '1h transient outputs · 30d trace',
        nextTaskCredits: 500,
        cumulativeChainMaxCredits: 5500,
        remainingBudgetCredits: 12000,
        rateSource: 'owner-verified 2026-12-25',
        rateExpiresAt: '2027-01-25',
        refine: false,
      },
    }

    const { container } = await render(<EffectQuotes quotes={[atlasQuote]} />)
    expect(container.textContent).toContain('atlasChisel')
    expect(container.textContent).toContain('Project hinge-study')
    expect(container.textContent).toContain('Rollout budget 128 / 128 slots')
    expect(container.textContent).toContain('EXR linear axial depth, PNG keep masks')
    expect(container.textContent).toContain('1h transient outputs · 30d trace')
    expect(container.textContent).toContain('Next task: 500 credits')
    expect(container.textContent).toContain('Chain max: 5,500 credits')
    expect(container.textContent).toContain('Remaining cap: 12,000 credits')
    expect(container.textContent).toContain('Draft (refine: false)')
    expect(
      container
        .querySelector('[data-slot="atlas-slot-budget"]')
        ?.getAttribute('data-accepted'),
    ).toBe('true')
  })

  test('flags 31 controlled targets + 5 contexts as exceeding the 128-slot Atlas limit', async () => {
    const overBudgetQuote: EffectQuote = {
      nodeId: 'chisel-over',
      operation: 'theorem.spatial.atlas_chisel',
      modelId: 'worldlabs/atlas-chisel',
      endpointHost: 'api.atlas.worldlabs.ai',
      outputCount: 31,
      inputs: [],
      maxCostMicroUsd: null,
      billable: true,
      atlas: {
        method: 'atlasChisel',
        controlledTargets: 31,
        contextFrames: 5,
        slotBudgetLimit: 128,
        nextTaskCredits: null,
      },
    }

    const { container } = await render(<EffectQuotes quotes={[overBudgetQuote]} />)
    const slotEl = container.querySelector('[data-slot="atlas-slot-budget"]')
    expect(slotEl?.getAttribute('data-accepted')).toBe('false')
    expect(container.textContent).toContain('129 / 128 slots (exceeds 128-slot limit)')
    expect(container.textContent).toContain('Unknown rate (blocks auto-spend)')
  })

  test('P0 #3b: recognizes camelCase Atlas operations in atlasMethodForOperation and EffectQuotes', async () => {
    const cases: Array<[string, string]> = [
      ['atlas.atlasChisel', 'atlasChisel'],
      ['atlas.atlasGenerate', 'atlasGenerate'],
      ['atlas.posedImages2Splats', 'posedImages2Splats'],
      ['atlas.splats2Mesh', 'splats2Mesh'],
      ['atlas.images2PosedRGBD', 'images2PosedRGBD'],
    ]

    for (const [operation, expectedMethod] of cases) {
      expect(atlasMethodForOperation(operation)).toBe(expectedMethod)
    }

    const quotes: Array<EffectQuote> = cases.map(([operation], idx) => ({
      nodeId: `atlas-node-${idx}`,
      operation,
      modelId: `worldlabs/${operation}`,
      endpointHost: 'api.atlas.worldlabs.ai',
      outputCount: 1,
      inputs: [],
      maxCostMicroUsd: 250_000,
      billable: true,
    }))

    const { container } = await render(<EffectQuotes quotes={quotes} />)
    const details = container.querySelectorAll('[data-slot="atlas-quote-details"]')
    expect(details).toHaveLength(5)
    for (const [, expectedMethod] of cases) {
      expect(container.textContent).toContain(expectedMethod)
    }
  })

  test('P1 #1 wire-parity: renders canonical server EffectQuote.atlas camelCase payload cleanly', async () => {
    const serverAtlasQuote: EffectQuote = {
      nodeId: 'chisel-live',
      operation: 'atlas.atlasChisel',
      modelId: 'worldlabs/atlas-chisel',
      endpointHost: 'api.atlas.worldlabs.ai',
      outputCount: 2,
      inputs: [],
      maxCostMicroUsd: 120_000,
      billable: true,
      atlas: {
        method: 'atlasChisel',
        project: 'proj-hinge',
        account: 'proj-hinge',
        controlledTargets: 2,
        cameraOnlyTargets: 0,
        contextFrames: 0,
        slotBudgetUsed: 8,
        slotBudgetLimit: 128,
        exportedDataClasses: ['exr_linear_depth', 'luma8_keep_mask'],
        retentionPolicy: 'project_retained_30d_trace_24h_download',
        transient: false,
        nextTaskCredits: 120,
        cumulativeChainMaxCredits: 120,
        remainingBudgetCredits: 880,
        rateSource: 'owner-verified-2026-12-25',
        rateExpiresAt: '2027-01-25T00:00:00Z',
      },
    }

    const { container } = await render(<EffectQuotes quotes={[serverAtlasQuote]} />)
    expect(container.textContent).toContain('atlasChisel')
    expect(container.textContent).toContain('Project proj-hinge')
    expect(container.textContent).toContain('Account proj-hinge')
    expect(container.textContent).toContain('8 / 128 slots')
    expect(container.textContent).toContain('exr_linear_depth, luma8_keep_mask')
    expect(container.textContent).toContain('project_retained_30d_trace_24h_download')
    expect(container.textContent).toContain('Next task: 120 credits')
    expect(container.textContent).toContain('Chain max: 120 credits')
    expect(container.textContent).toContain('Remaining cap: 880 credits')
    expect(container.textContent).toContain('owner-verified-2026-12-25')
    expect(container.textContent).toContain('2027-01-25T00:00:00Z')
    expect(
      container
        .querySelector('[data-slot="atlas-slot-budget"]')
        ?.getAttribute('data-accepted'),
    ).toBe('true')
  })
})
