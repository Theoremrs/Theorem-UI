import { describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import { holdRgbdPreview, rgbdPreview, unprojectRgbdPoints } from './models'
import {
  DEFAULT_HIDDEN_PIN_CONFIG,
  computePinClearance,
  evaluateDepthResidual,
  evaluatePinReading,
  evaluateRolloutBudget,
  evaluateViewGeometry,
  readInvestigationState,
  readProvenance,
  rayDistanceToAxialDepth,
  round2,
} from './spatial-discovery'
import type { PinDecision, ReadingOrigin } from './spatial-discovery'
import type { Patch } from './types'

describe('AT-04 / Spec §4: hidden-pin spatial discovery geometry & source gate', () => {
  test('computes clearances for A (+25 mm) and B (-15 mm)', () => {
    expect(computePinClearance(20)).toBe(25)
    expect(computePinClearance(60)).toBe(-15)
    expect(DEFAULT_HIDDEN_PIN_CONFIG.envelopeLimitMm).toBe(50)
    expect(DEFAULT_HIDDEN_PIN_CONFIG.rearExtentMm).toBe(5)
  })

  test('reproduces all three view projections and worst-case separation gaps at full precision', () => {
    const expectedViews = [
      { baseline: 0, expected: [640, 640], gap: -6 },
      { baseline: 60, expected: [543.23, 549.09], gap: -0.13 },
      { baseline: 120, expected: [446.45, 458.18], gap: 5.73 },
    ] as const

    for (const view of expectedViews) {
      const geom = evaluateViewGeometry(view.baseline)
      expect(round2(geom.uA)).toBe(view.expected[0])
      expect(round2(geom.uB)).toBe(view.expected[1])
      expect(round2(geom.separationGapPx)).toBe(view.gap)
      expect(geom.separates).toBe(view.gap > 0)
    }
  })

  test('validates every fixture reading case including generated/duplicate/occluded gates', () => {
    const cases: ReadonlyArray<
      readonly [number, number, ReadingOrigin, boolean, PinDecision]
    > = [
      [0, 640, 'independent', true, 'both'],
      [60, 546.16, 'independent', true, 'both'],
      [120, 448, 'independent', true, 'A'],
      [120, 457, 'independent', true, 'B'],
      [120, 452, 'independent', true, 'neither'],
      [120, 448, 'synthetic', true, 'visual_only'],
      [120, 448, 'generated', true, 'visual_only'],
      [120, 448, 'duplicate', true, 'dependent'],
      [120, 448, 'independent', false, 'occluded'],
    ]

    for (const [baselineMm, pixelX, origin, visible, expectedDecision] of cases) {
      const result = evaluatePinReading({ baselineMm, pixelX, origin, visible })
      expect(result.decision).toBe(expectedDecision)
      if (origin === 'synthetic' || origin === 'generated' || origin === 'duplicate' || !visible) {
        expect(result.eligibleAsCorroboration).toBe(false)
        expect(result.supportsA).toBe(false)
        expect(result.supportsB).toBe(false)
      }
      if (expectedDecision === 'neither') {
        expect(result.reopenAssumptions).toBe(true)
      }
    }
  })

  test('runs spatial.investigate completely offline via local-host', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const patch: Patch = {
      id: 'p-inv',
      nodes: [
        {
          id: 'inv',
          op: 'spatial.investigate',
          params: {
            baseline_mm: 120,
            reading_px: 448,
            origin: 'independent',
            visible: true,
          },
        },
      ],
      wires: [],
    }
    host.seed(patch)
    const runRes = await host.send({
      action: 'run',
      patch_id: 'p-inv',
      target: { target: 'node', node_id: 'inv' },
    })
    expect(runRes.result).toBe('run')
    if (runRes.result !== 'run') return
    let run = runRes.run
    for (let i = 0; i < 10 && !run.done; i++) {
      await new Promise((r) => setTimeout(r, 5))
      const polled = await host.send({ action: 'run_status', run_id: run.run_id })
      if (polled.result === 'run') run = polled.run
    }
    const nodeRun = run.report?.nodes.inv
    expect(nodeRun?.state).toBe('done')
    const out = nodeRun?.outputs?.out?.[0]
    expect(out?.body.at).toBe('inline')
    if (out?.body.at === 'inline' && typeof out.body.value === 'object' && out.body.value && !Array.isArray(out.body.value)) {
      expect(out.body.value.decision).toBe('A')
      expect(out.body.value.eligible_as_corroboration).toBe(true)
      expect(round2(Number(out.body.value.separation_gap_px))).toBe(5.73)
    }
  })

  test('BUG-1: readInvestigationState lets explicit params override stale cached outputs immediately', () => {
    const staleCachedOutputs = [
      {
        kind: 'application/json',
        body: {
          at: 'inline' as const,
          value: {
            baseline_mm: 0,
            reading_px: 640,
            origin: 'independent',
            visible: true,
            recommendation: 'Stale front recommendation',
          },
        },
      },
    ]

    const afterEdit = readInvestigationState({
      params: {
        baseline_mm: 120,
        reading_px: 448,
        origin: 'independent',
        visible: true,
      },
      outputs: staleCachedOutputs,
      freshness: 'stale',
    })
    expect(afterEdit.baselineMm).toBe(120)
    expect(afterEdit.pixelX).toBe(448)
    expect(afterEdit.evaluation.decision).toBe('A')
    expect(afterEdit.serverBacked).toBe(false)
    expect(afterEdit.serverSummary).toBeUndefined()

    // When freshness is current and output matches params, serverBacked is true
    const currentSynced = readInvestigationState({
      params: {
        baseline_mm: 0,
        reading_px: 640,
        origin: 'independent',
        visible: true,
      },
      outputs: staleCachedOutputs,
      freshness: 'current',
    })
    expect(currentSynced.serverBacked).toBe(true)
    expect(currentSynced.serverSummary).toBe('Stale front recommendation')
  })
})

describe('AT-02, AT-07, AT-08 & SD-02/SD-04 pure spatial evaluators', () => {
  test('AT-02: converts normalized ray hit distance to axial depth exactly', () => {
    const z = rayDistanceToAxialDepth(1.25, 0.75, 0)
    expect(Math.abs(z - 1)).toBeLessThanOrEqual(1e-12)
  })

  test('AT-07: enforces 128-slot Atlas rollout budget across all fixture cases', () => {
    const cases = [
      { targets: 30, controlled: true, contexts: 8, accept: true },
      { targets: 31, controlled: true, contexts: 5, accept: false },
      { targets: 32, controlled: true, contexts: 0, accept: true },
      { targets: 33, controlled: true, contexts: 0, accept: false },
      { targets: 128, controlled: false, contexts: 0, accept: true },
    ]

    for (const c of cases) {
      const res = evaluateRolloutBudget({
        controlledTargets: c.controlled ? c.targets : 0,
        cameraOnlyTargets: c.controlled ? 0 : c.targets,
        contextFrames: c.contexts,
        limit: 128,
      })
      expect(res.accepted).toBe(c.accept)
    }
  })

  test('AT-08: evaluates depth residuals (consistent, drift, insufficient coverage)', () => {
    const cases = [
      { valid: 100, shifted: 0, shiftMm: 0, result: 'consistent' },
      { valid: 100, shifted: 20, shiftMm: 30, result: 'drift' },
      { valid: 50, shifted: 0, shiftMm: 0, result: 'insufficient coverage' },
    ] as const

    for (const c of cases) {
      const errors = new Array<number>(c.valid).fill(0)
      for (let i = 0; i < c.shifted; i++) errors[i] = c.shiftMm
      const res = evaluateDepthResidual({
        totalPixels: 100,
        validPixels: c.valid,
        errorsMm: errors,
        minCoverage: 0.8,
        maxP95Mm: 10,
      })
      expect(res.status).toBe(c.result)
      expect(res.requiresSeparateAppearanceCheck).toBe(true)
    }
  })

  test('SD-02/SD-04: unprojects RGBD depth+camera buffer into THREE.Points preview cloud', () => {
    const cloud = unprojectRgbdPoints({
      width: 2,
      height: 2,
      fx: 100,
      fy: 100,
      cx: 1,
      cy: 1,
      depth: [1.0, 0, Number.NaN, 2.0],
      rgb: [255, 0, 0, 0, 255, 0, 0, 0, 255, 128, 128, 255],
      mask: [1, 1, 1, 1],
      coordinateSystem: 'rub',
    })
    expect(cloud.pointCount).toBe(2)
    expect(cloud.positions.length).toBe(6)
    expect(cloud.colors.length).toBe(6)
    // First pixel (u=0,v=0,z=1): x = (0-1)*1/100 = -0.01, z = -1
    expect(cloud.positions[0]).toBeCloseTo(-0.01, 5)
    expect(cloud.positions[2]).toBeCloseTo(-1, 5)
    expect(cloud.colors[0]).toBeCloseTo(1, 5)
    holdRgbdPreview('rgbd://preview-1', cloud)
    expect(rgbdPreview('rgbd://preview-1')?.pointCount).toBe(2)
  })

  test('extracts layered provenance with unobserved sides and contrary evidence', () => {
    const prov = readProvenance({
      node: { id: 'n1', op: 'spatial.interpret' },
      items: [
        {
          kind: 'application/json',
          body: { at: 'inline', value: {} },
          meta: {
            provenance: {
              part_id: 'hinge_pin',
              layer: 'Generated',
              derivation: 'synthesized',
              review_state: 'proposed',
              source_locator: {
                source_id: 'drawing-1914',
                label: 'Hinge elevation sheet 2',
                span: 'p.2 rect(120,84,240,190)',
              },
              unobserved_sides: ['Rear cover wall', 'Pin back face'],
              contrary_evidence: [
                {
                  id: 'obs-2',
                  label: 'Side caliper note',
                  summary: 'Recorded 452 px outside both A and B bands',
                  jump_target: { kind: 'claim', ref: 'claim-clearance' },
                },
              ],
            },
          },
        },
      ],
    })
    expect(prov.layer).toBe('Generated')
    expect(prov.derivation).toBe('synthesized')
    expect(prov.sourceLocator?.span).toBe('p.2 rect(120,84,240,190)')
    expect(prov.unobservedSides).toEqual(['Rear cover wall', 'Pin back face'])
    expect(prov.contraryEvidence).toHaveLength(1)
  })
})
