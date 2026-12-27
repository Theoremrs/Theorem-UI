import { describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import {
  DEFAULT_MOTIF_MARGIN_MM,
  DEFAULT_MOTIF_SPACING_MM,
  MOTIF_RIGHTS_NOTICE,
  authorMotifRevision,
  derivePairedSupportHypotheses,
  filterAllowedMotifParams,
  instantiatePinnedMotif,
  predictMotifPositions,
  readLiveMotifOutput,
  settleMotifOnExample,
  validateSupportConstraints,
} from './spatial-motif'
import type { MotifRevisionPin } from './spatial-motif'
import type { Patch } from './types'

describe('AT-05 / Spec §5: paired-support motif derivation, counterexamples & pinned reuse', () => {
  test('fits both fixed-margin and fixed-spacing rules on 400 mm and queries 600 mm', () => {
    const derived = derivePairedSupportHypotheses(400, [50, 350])
    expect(derived.underconstrained).toBe(true)
    expect(derived.hypotheses).toHaveLength(2)
    expect(derived.discriminatingQuery.probeSpanMm).toBe(600)
    expect(derived.discriminatingQuery.fixedMarginPrediction).toEqual([50, 550])
    expect(derived.discriminatingQuery.fixedSpacingPrediction).toEqual([150, 450])
    expect(derived.rightsNotice).toBe(MOTIF_RIGHTS_NOTICE)
  })

  test('matches all fixture spans (400, 600, 800 mm) for both rules', () => {
    const fixtures = [
      { span: 400, margins: [50, 350], centred: [50, 350] },
      { span: 600, margins: [50, 550], centred: [150, 450] },
      { span: 800, margins: [50, 750], centred: [250, 550] },
    ] as const

    for (const row of fixtures) {
      expect(predictMotifPositions('fixed_margin', row.span, 50)).toEqual(row.margins)
      expect(predictMotifPositions('fixed_spacing_centred', row.span, 300)).toEqual(
        row.centred,
      )
    }
  })

  test('settles rule on 600 mm while retaining losing alternative and predicting 800 mm', () => {
    const derived = derivePairedSupportHypotheses(400, [50, 350])

    const settledMargins = settleMotifOnExample({
      hypotheses: derived.hypotheses,
      spanMm: 600,
      observedPositionsMm: [50, 550],
    })
    expect(settledMargins.settledRule).toBe('fixed_margin')
    expect(settledMargins.heldOut800Prediction).toEqual([50, 750])
    expect(settledMargins.losingAlternatives).toHaveLength(1)
    expect(settledMargins.losingAlternatives[0]?.id).toBe('fixed_spacing_centred')

    const settledCentred = settleMotifOnExample({
      hypotheses: derived.hypotheses,
      spanMm: 600,
      observedPositionsMm: [150, 450],
    })
    expect(settledCentred.settledRule).toBe('fixed_spacing_centred')
    expect(settledCentred.heldOut800Prediction).toEqual([250, 550])
    expect(settledCentred.losingAlternatives).toHaveLength(1)
    expect(settledCentred.losingAlternatives[0]?.id).toBe('fixed_margin')
  })

  test('flags wrong support, missing bracket, impossible span, reversed direction & single-example ambiguity', () => {
    const wrongSupport = validateSupportConstraints({
      spanMm: 800,
      rule: 'fixed_margin',
      parameterMm: 50,
      placements: [
        { id: 'support_left', positionMm: 50, bracketPresent: true },
        { id: 'support_right', positionMm: 710, bracketPresent: true },
      ],
    })
    expect(wrongSupport.valid).toBe(false)
    expect(
      wrongSupport.checks.some(
        (c) => c.code === 'wrong_support_position' && !c.passed,
      ),
    ).toBe(true)

    const missingBracket = validateSupportConstraints({
      spanMm: 800,
      rule: 'fixed_margin',
      parameterMm: 50,
      placements: [
        { id: 'support_left', positionMm: 50, bracketPresent: true },
        { id: 'support_right', positionMm: 750, bracketPresent: false },
      ],
    })
    expect(missingBracket.valid).toBe(false)
    expect(
      missingBracket.checks.some(
        (c) => c.code === 'missing_bracket' && !c.passed,
      ),
    ).toBe(true)

    const impossibleSpan = validateSupportConstraints({
      spanMm: 80,
      rule: 'fixed_margin',
      parameterMm: 50,
      placements: [
        { id: 'support_left', positionMm: 50, bracketPresent: true },
        { id: 'support_right', positionMm: 30, bracketPresent: true },
      ],
    })
    expect(impossibleSpan.valid).toBe(false)
    expect(
      impossibleSpan.checks.some(
        (c) => c.code === 'impossible_span' && !c.passed,
      ),
    ).toBe(true)
    expect(
      impossibleSpan.checks.some(
        (c) => c.code === 'wrong_relative_direction' && !c.passed,
      ),
    ).toBe(true)

    const underconstrained = validateSupportConstraints({
      spanMm: 400,
      rule: 'fixed_margin',
      parameterMm: 50,
      placements: [
        { id: 'support_left', positionMm: 50, bracketPresent: true },
        { id: 'support_right', positionMm: 350, bracketPresent: true },
      ],
      singleExampleOnly: true,
    })
    expect(underconstrained.rule).toBe('ambiguous')
    expect(
      underconstrained.checks.some(
        (c) => c.code === 'single_example_ambiguity' && !c.passed,
      ),
    ).toBe(true)
  })

  test('preserves @rev1 pinned instances when authoring @rev2 and strips private evidence', () => {
    const rev1: MotifRevisionPin = {
      motifId: 'paired-supports',
      revision: 'rev1',
      rule: 'fixed_margin',
      parameterMm: DEFAULT_MOTIF_MARGIN_MM,
      promoted: true,
      rightsNotice: MOTIF_RIGHTS_NOTICE,
      pinnedInstances: [],
    }
    const inst = instantiatePinnedMotif({
      pin: rev1,
      instanceId: 'inst-project-b',
      projectId: 'project-b',
      freshSpanMm: 800,
      rawContext: {
        privateSourceLocator: 'secret://archive/1914',
        apiKey: 'should-never-copy',
      },
    })
    expect(inst.inheritedPrivateFields).toEqual([])
    expect(inst.instanceBinding.motifRef).toBe('paired-supports@rev1')
    expect(inst.evaluation.predictedPositionsMm).toEqual([50, 750])
    expect(inst.evaluation.valid).toBe(true)

    const rev2 = authorMotifRevision(inst.pin, {
      revision: 'rev2',
      rule: 'fixed_spacing_centred',
      parameterMm: DEFAULT_MOTIF_SPACING_MM,
    })
    expect(rev2.revision).toBe('rev2')
    // Existing instance stays pinned to rev1!
    expect(rev2.pinnedInstances[0]?.pinnedRevision).toBe('rev1')
  })

  test('executes spatial.motif offline via local-host', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const patch: Patch = {
      id: 'p-motif',
      nodes: [
        {
          id: 'm1',
          op: 'spatial.motif',
          params: {
            span_mm: 800,
            rule: 'fixed_margin',
            settling: 'margins_50_550',
            revision: 'rev1',
          },
        },
      ],
      wires: [],
    }
    host.seed(patch)
    const runRes = await host.send({
      action: 'run',
      patch_id: 'p-motif',
      target: { target: 'node', node_id: 'm1' },
    })
    expect(runRes.result).toBe('run')
    if (runRes.result !== 'run') return
    let run = runRes.run
    for (let i = 0; i < 10 && !run.done; i++) {
      await new Promise((r) => setTimeout(r, 5))
      const polled = await host.send({ action: 'run_status', run_id: run.run_id })
      if (polled.result === 'run') run = polled.run
    }
    const out = run.report?.nodes.m1?.outputs?.out?.[0]
    expect(out?.body.at).toBe('inline')
    if (out?.body.at === 'inline' && typeof out.body.value === 'object' && out.body.value && !Array.isArray(out.body.value)) {
      expect(out.body.value.predicted_positions_mm).toEqual([50, 750])
      expect(out.body.value.valid).toBe(true)
      expect(out.body.value.rights_notice).toBe(MOTIF_RIGHTS_NOTICE)
    }
  })

  test('P1 #8b: filterAllowedMotifParams strips unknown keys on strict tool:motif_derive schema while allowing spatial.motif / tool:motif_evaluate', () => {
    const strictDeriveSpec = {
      id: 'tool:motif_derive',
      params: {
        type: 'object',
        additionalProperties: false,
        properties: {
          examples: { type: 'array' },
          span_mm: { type: 'number' },
        },
      },
    }
    expect(
      filterAllowedMotifParams(
        { settling: 'margins_50_550', rule: 'fixed_margin', revision: 'rev2', span_mm: 800 },
        strictDeriveSpec,
      ),
    ).toEqual({ span_mm: 800 })

    expect(
      filterAllowedMotifParams(
        { settling: 'margins_50_550', rule: 'fixed_margin' },
        strictDeriveSpec,
      ),
    ).toEqual({})

    const permissiveSpec = {
      id: 'spatial.motif',
      params: {
        type: 'object',
        properties: {
          settling: { type: 'string' },
          rule: { type: 'string' },
          revision: { type: 'string' },
          span_mm: { type: 'number' },
        },
      },
    }
    expect(
      filterAllowedMotifParams(
        { settling: 'centred_150_450', rule: 'fixed_spacing_centred', revision: 'rev2' },
        permissiveSpec,
      ),
    ).toEqual({
      settling: 'centred_150_450',
      rule: 'fixed_spacing_centred',
      revision: 'rev2',
    })
  })

  test('P1 #8b: readLiveMotifOutput parses tool:motif_evaluate outputs only when freshness is current', () => {
    const outputs = {
      out: [
        {
          kind: 'application/json',
          body: {
            at: 'inline' as const,
            value: {
              predictedCentresMm: [250, 550],
              valid: false,
              violations: ['Right bracket shifted by 12 mm'],
            },
          },
        },
      ],
    }

    expect(readLiveMotifOutput({ outputs, freshness: 'stale' })).toBeUndefined()
    const live = readLiveMotifOutput({ outputs, freshness: 'current' })
    expect(live).toBeDefined()
    expect(live?.predictedPositionsMm).toEqual([250, 550])
    expect(live?.valid).toBe(false)
    expect(live?.violations).toEqual([
      {
        id: 'server-violation-0',
        passed: false,
        severity: 'hard',
        message: 'Right bracket shifted by 12 mm',
      },
    ])

    // Exact engine `motif_evaluate` wire shape (`passed`, `predicateId`, `hard` boolean)
    const engineOutputs = {
      out: [
        {
          kind: 'application/json',
          body: {
            at: 'inline' as const,
            value: {
              passed: false,
              predictedCentresMm: [50, 750],
              violations: [
                {
                  code: 'missing_bracket',
                  predicateId: 'support_right_present',
                  message: 'Right bracket missing',
                  hard: true,
                },
                {
                  code: 'scope_note',
                  predicateId: 'line_scope',
                  message: 'Scoped to line A',
                  hard: false,
                },
              ],
            },
          },
        },
      ],
    }
    const engineLive = readLiveMotifOutput({
      outputs: engineOutputs,
      freshness: 'current',
    })
    expect(engineLive).toBeDefined()
    expect(engineLive?.valid).toBe(false)
    expect(engineLive?.predictedPositionsMm).toEqual([50, 750])
    expect(engineLive?.violations).toEqual([
      {
        id: 'support_right_present',
        passed: false,
        severity: 'hard',
        message: 'Right bracket missing',
      },
      {
        id: 'line_scope',
        passed: false,
        severity: 'warning',
        message: 'Scoped to line A',
      },
    ])
  })
})
