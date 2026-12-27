// SOURCING: none. Pure TypeScript paired-support motif derivation, counterexample
// constraint checking, revision pinning, and evidence-isolation contract (Spec §5, AT-05).
import type { Item, JsonValue, OperatorSpec } from './types'

export type MotifRuleKind = 'fixed_margin' | 'fixed_spacing_centred'

export type MotifHypothesis = {
  id: MotifRuleKind
  label: string
  parameterName: string
  parameterMm: number
  formulaLabel: string
  status: 'candidate' | 'supported' | 'rejected'
  /** Predictions for the first example, settling probe, and held-out span. */
  predictions: {
    span400: readonly [number, number]
    span600: readonly [number, number]
    span800: readonly [number, number]
  }
}

export type SupportPlacement = {
  id: string
  positionMm: number
  bracketPresent?: boolean
}

export type MotifConstraintCode =
  | 'impossible_span'
  | 'missing_bracket'
  | 'wrong_support_position'
  | 'wrong_relative_direction'
  | 'single_example_ambiguity'

export type MotifConstraintCheck = {
  id: string
  code: MotifConstraintCode
  passed: boolean
  severity: 'hard' | 'warning'
  message: string
}

export type MotifEvaluationResult = {
  spanMm: number
  rule: MotifRuleKind | 'ambiguous'
  predictedPositionsMm: readonly [number, number]
  placements: Array<SupportPlacement>
  checks: Array<MotifConstraintCheck>
  valid: boolean
  unresolvedQuestions: Array<string>
  rightsNotice: string
}

export type MotifRevisionPin = {
  motifId: string
  revision: string
  rule: MotifRuleKind
  parameterMm: number
  promoted: boolean
  rightsNotice: string
  /** Existing instances pinned to specific revisions stay unchanged when new revisions are authored. */
  pinnedInstances: Array<{
    instanceId: string
    projectId: string
    pinnedRevision: string
    spanMm: number
  }>
}

export const MOTIF_RIGHTS_NOTICE =
  'No private source locators or historical evidence inherited — each instance supplies fresh measurements.'

export const DEFAULT_MOTIF_MARGIN_MM = 50
export const DEFAULT_MOTIF_SPACING_MM = 300
const EPSILON = 1e-6

/** Predict left and right support centres for a rail of `spanMm` under a candidate rule. */
export function predictMotifPositions(
  rule: MotifRuleKind,
  spanMm: number,
  parameterMm?: number,
): readonly [number, number] {
  if (rule === 'fixed_margin') {
    const margin = parameterMm ?? DEFAULT_MOTIF_MARGIN_MM
    return [margin, spanMm - margin]
  }
  const spacing = parameterMm ?? DEFAULT_MOTIF_SPACING_MM
  const left = (spanMm - spacing) / 2
  return [left, left + spacing]
}

/**
 * Derive competing paired-support hypotheses from an initial example (default: 400 mm span
 * with centres at 50 and 350 mm). Exposes BOTH fixed-margin and fixed-spacing explanations
 * until settled by an independent second measurement (e.g. on 600 mm).
 */
export function derivePairedSupportHypotheses(
  exampleSpanMm = 400,
  observedPositionsMm: readonly [number, number] = [50, 350],
): {
  exampleSpanMm: number
  observedPositionsMm: readonly [number, number]
  hypotheses: Array<MotifHypothesis>
  underconstrained: boolean
  discriminatingQuery: {
    question: string
    probeSpanMm: number
    fixedMarginPrediction: readonly [number, number]
    fixedSpacingPrediction: readonly [number, number]
  }
  rightsNotice: string
} {
  const [left, right] = observedPositionsMm
  const marginMm = left
  const spacingMm = right - left
  const symmetric = Math.abs(exampleSpanMm - right - left) <= EPSILON

  const fixedMargin: MotifHypothesis = {
    id: 'fixed_margin',
    label: `Fixed ${marginMm} mm margins`,
    parameterName: 'margin_mm',
    parameterMm: marginMm,
    formulaLabel: `[${marginMm}, span − ${marginMm}]`,
    status: 'candidate',
    predictions: {
      span400: predictMotifPositions('fixed_margin', 400, marginMm),
      span600: predictMotifPositions('fixed_margin', 600, marginMm),
      span800: predictMotifPositions('fixed_margin', 800, marginMm),
    },
  }

  const fixedSpacing: MotifHypothesis = {
    id: 'fixed_spacing_centred',
    label: `Fixed ${spacingMm} mm centred spacing`,
    parameterName: 'spacing_mm',
    parameterMm: spacingMm,
    formulaLabel: `[(span − ${spacingMm}) / 2, (span + ${spacingMm}) / 2]`,
    status: 'candidate',
    predictions: {
      span400: predictMotifPositions('fixed_spacing_centred', 400, spacingMm),
      span600: predictMotifPositions('fixed_spacing_centred', 600, spacingMm),
      span800: predictMotifPositions('fixed_spacing_centred', 800, spacingMm),
    },
  }

  const probeSpanMm = exampleSpanMm === 400 ? 600 : exampleSpanMm + 200

  return {
    exampleSpanMm,
    observedPositionsMm,
    hypotheses: symmetric ? [fixedMargin, fixedSpacing] : [fixedMargin],
    underconstrained: symmetric,
    discriminatingQuery: {
      question: `Where is the first support on the ${probeSpanMm} mm version?`,
      probeSpanMm,
      fixedMarginPrediction: predictMotifPositions(
        'fixed_margin',
        probeSpanMm,
        marginMm,
      ),
      fixedSpacingPrediction: predictMotifPositions(
        'fixed_spacing_centred',
        probeSpanMm,
        spacingMm,
      ),
    },
    rightsNotice: MOTIF_RIGHTS_NOTICE,
  }
}

/**
 * Settle competing paired-support hypotheses using an independent second measurement
 * (e.g., 600 mm rail with [50, 550] vs [150, 450]). Retains the losing alternative!
 */
export function settleMotifOnExample(args: {
  hypotheses: ReadonlyArray<MotifHypothesis>
  spanMm: number
  observedPositionsMm: readonly [number, number]
  toleranceMm?: number
}): {
  settledRule: MotifRuleKind | 'ambiguous' | 'neither'
  hypotheses: Array<MotifHypothesis>
  heldOut800Prediction?: readonly [number, number]
  losingAlternatives: Array<MotifHypothesis>
} {
  const tolerance = args.toleranceMm ?? 1
  const [obsL, obsR] = args.observedPositionsMm

  const updated = args.hypotheses.map((hyp): MotifHypothesis => {
    const [predL, predR] = predictMotifPositions(
      hyp.id,
      args.spanMm,
      hyp.parameterMm,
    )
    const matches =
      Math.abs(obsL - predL) <= tolerance + EPSILON &&
      Math.abs(obsR - predR) <= tolerance + EPSILON
    return {
      ...hyp,
      status: matches ? 'supported' : 'rejected',
    }
  })

  const supported = updated.filter((h) => h.status === 'supported')
  const losingAlternatives = updated.filter((h) => h.status === 'rejected')

  if (supported.length === 1) {
    const winner = supported[0]!
    return {
      settledRule: winner.id,
      hypotheses: updated,
      heldOut800Prediction: predictMotifPositions(
        winner.id,
        800,
        winner.parameterMm,
      ),
      losingAlternatives,
    }
  }
  if (supported.length > 1) {
    return {
      settledRule: 'ambiguous',
      hypotheses: updated,
      losingAlternatives,
    }
  }
  return {
    settledRule: 'neither',
    hypotheses: updated,
    losingAlternatives,
  }
}

/**
 * Evaluate every required hard constraint by ID on a candidate support layout (Spec §5, AT-05).
 * Never overlooks a single wrong relative direction, missing bracket, impossible span,
 * wrong support position, or single-example ambiguity.
 */
export function validateSupportConstraints(args: {
  spanMm: number
  rule: MotifRuleKind
  parameterMm?: number
  placements: ReadonlyArray<SupportPlacement>
  toleranceMm?: number
  singleExampleOnly?: boolean
}): MotifEvaluationResult {
  const tolerance = args.toleranceMm ?? 1
  const parameterMm =
    args.parameterMm ??
    (args.rule === 'fixed_margin'
      ? DEFAULT_MOTIF_MARGIN_MM
      : DEFAULT_MOTIF_SPACING_MM)
  const predicted = predictMotifPositions(args.rule, args.spanMm, parameterMm)
  const checks: Array<MotifConstraintCheck> = []
  const unresolvedQuestions: Array<string> = []

  // 1. Impossible span check
  const minSpan =
    args.rule === 'fixed_margin' ? parameterMm * 2 + 1 : parameterMm
  const spanOk =
    Number.isFinite(args.spanMm) &&
    args.spanMm > 0 &&
    args.spanMm >= minSpan &&
    predicted[0] >= 0 &&
    predicted[1] <= args.spanMm &&
    predicted[0] < predicted[1]
  checks.push({
    id: 'constraint:span_feasible',
    code: 'impossible_span',
    passed: spanOk,
    severity: 'hard',
    message: spanOk
      ? `Span ${args.spanMm} mm accommodates both supports (${predicted[0]} mm and ${predicted[1]} mm).`
      : `Impossible span ${args.spanMm} mm for ${args.rule === 'fixed_margin' ? `2 × ${parameterMm} mm margins` : `${parameterMm} mm spacing`}.`,
  })

  // 2. Bracket presence / count check
  const present = args.placements.filter((p) => p.bracketPresent !== false)
  const bracketsOk = present.length >= 2
  checks.push({
    id: 'constraint:brackets_present',
    code: 'missing_bracket',
    passed: bracketsOk,
    severity: 'hard',
    message: bracketsOk
      ? `Both required support brackets present (${present.length} bound).`
      : `Missing bracket: expected 2 supports, found ${present.length}.`,
  })

  // 3. Relative direction check (left support strictly left of right support)
  if (present.length >= 2) {
    const left = present[0]!
    const right = present[1]!
    const directionOk = left.positionMm < right.positionMm
    checks.push({
      id: 'constraint:relative_direction',
      code: 'wrong_relative_direction',
      passed: directionOk,
      severity: 'hard',
      message: directionOk
        ? `Relative order valid: ${left.id} (${left.positionMm} mm) < ${right.id} (${right.positionMm} mm).`
        : `Wrong relative direction: ${left.id} (${left.positionMm} mm) is not left of ${right.id} (${right.positionMm} mm).`,
    })

    // 4. Per-pair exact position checks (never average away one wrong support)
    const pairs: Array<[SupportPlacement, number, string]> = [
      [left, predicted[0], 'left'],
      [right, predicted[1], 'right'],
    ]
    for (const [placement, expectedMm, side] of pairs) {
      const errorMm = Math.abs(placement.positionMm - expectedMm)
      const posOk = errorMm <= tolerance + EPSILON
      checks.push({
        id: `constraint:support_${side}_position`,
        code: 'wrong_support_position',
        passed: posOk,
        severity: 'hard',
        message: posOk
          ? `${placement.id} (${side}) at ${placement.positionMm} mm matches expected ${expectedMm} mm.`
          : `Wrong support (${placement.id}): at ${placement.positionMm} mm, expected ${expectedMm} mm (off by ${errorMm.toFixed(1)} mm).`,
      })
    }
  }

  // 5. Single-example ambiguity disclosure
  if (args.singleExampleOnly) {
    checks.push({
      id: 'constraint:single_example_ambiguity',
      code: 'single_example_ambiguity',
      passed: false,
      severity: 'warning',
      message:
        'Single-example ambiguity: a 400 mm rail alone cannot distinguish fixed margins from fixed spacing. Supply a 600 mm observation.',
    })
    unresolvedQuestions.push(
      'Where is the first support on the 600 mm version?',
    )
  }

  const valid = checks
    .filter((c) => c.severity === 'hard')
    .every((c) => c.passed)

  return {
    spanMm: args.spanMm,
    rule: args.singleExampleOnly ? 'ambiguous' : args.rule,
    predictedPositionsMm: predicted,
    placements: [...args.placements],
    checks,
    valid,
    unresolvedQuestions,
    rightsNotice: MOTIF_RIGHTS_NOTICE,
  }
}

/**
 * Author a new motif revision while keeping all previously pinned instances locked
 * to their original `@rev` (Spec §5, AT-05).
 */
export function authorMotifRevision(
  current: MotifRevisionPin,
  next: { revision: string; rule: MotifRuleKind; parameterMm: number },
): MotifRevisionPin {
  return {
    ...current,
    revision: next.revision,
    rule: next.rule,
    parameterMm: next.parameterMm,
    promoted: false,
    // Existing instances remain pinned to their prior revision until explicitly migrated.
    pinnedInstances: current.pinnedInstances.map((inst) => ({ ...inst })),
  }
}

/**
 * Strip any private source locators, credentials, or historical assertions when
 * invoking a pinned motif in a new project (AT-05 rights isolation).
 */
export function instantiatePinnedMotif(args: {
  pin: MotifRevisionPin
  instanceId: string
  projectId: string
  freshSpanMm: number
  rawContext?: Record<string, unknown>
}): {
  pin: MotifRevisionPin
  evaluation: MotifEvaluationResult
  inheritedPrivateFields: Array<string>
  instanceBinding: {
    instanceId: string
    projectId: string
    motifRef: string
    spanMm: number
    rightsNotice: string
  }
} {
  const predicted = predictMotifPositions(
    args.pin.rule,
    args.freshSpanMm,
    args.pin.parameterMm,
  )
  const evaluation = validateSupportConstraints({
    spanMm: args.freshSpanMm,
    rule: args.pin.rule,
    parameterMm: args.pin.parameterMm,
    placements: [
      { id: 'support_left', positionMm: predicted[0], bracketPresent: true },
      { id: 'support_right', positionMm: predicted[1], bracketPresent: true },
    ],
  })

  const nextPin: MotifRevisionPin = {
    ...args.pin,
    pinnedInstances: [
      ...args.pin.pinnedInstances,
      {
        instanceId: args.instanceId,
        projectId: args.projectId,
        pinnedRevision: args.pin.revision,
        spanMm: args.freshSpanMm,
      },
    ],
  }

  return {
    pin: nextPin,
    evaluation,
    // Strictly zero private locators or historical evidence inherited!
    inheritedPrivateFields: [],
    instanceBinding: {
      instanceId: args.instanceId,
      projectId: args.projectId,
      motifRef: `${args.pin.motifId}@${args.pin.revision}`,
      spanMm: args.freshSpanMm,
      rightsNotice: MOTIF_RIGHTS_NOTICE,
    },
  }
}

export function serializeMotifOutput(
  evaluation: MotifEvaluationResult,
  revision = 'paired-supports@rev1',
): JsonValue {
  return {
    kind: 'theorem.spatial.motif/1',
    revision,
    span_mm: evaluation.spanMm,
    rule: evaluation.rule,
    predicted_positions_mm: [...evaluation.predictedPositionsMm],
    valid: evaluation.valid,
    checks: evaluation.checks.map((c) => ({
      id: c.id,
      code: c.code,
      passed: c.passed,
      severity: c.severity,
      message: c.message,
    })),
    unresolved_questions: evaluation.unresolvedQuestions,
    rights_notice: evaluation.rightsNotice,
  }
}

/**
 * Filter a candidate `set_param` patch against the operator's JSON schema so strict
 * tools (such as `tool:motif_derive` with `additionalProperties: false`) never receive
 * unknown keys like `settling`, `rule`, or `revision`.
 */
export function filterAllowedMotifParams(
  patch: Record<string, JsonValue>,
  spec: Pick<OperatorSpec, 'id' | 'params'> | undefined,
): Record<string, JsonValue> {
  const properties = spec?.params.properties
  const strict =
    spec?.params.additionalProperties === false ||
    spec?.id === 'tool:motif_derive'
  if (!strict) return { ...patch }
  if (!properties) return {}
  const allowed: Record<string, JsonValue> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (Object.prototype.hasOwnProperty.call(properties, key)) {
      allowed[key] = value
    }
  }
  return allowed
}

export type LiveMotifViolation = {
  id: string
  passed: boolean
  severity: 'hard' | 'warning'
  message: string
}

export type LiveMotifSync = {
  fingerprint: string
  predictedPositionsMm?: [number, number]
  valid?: boolean
  violations: Array<LiveMotifViolation>
}

function asNumberPair(raw: unknown): [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined
  const a = raw[0]
  const b = raw[1]
  if (
    typeof a === 'number' &&
    Number.isFinite(a) &&
    typeof b === 'number' &&
    Number.isFinite(b)
  ) {
    return [a, b]
  }
  return undefined
}

function asString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : undefined
}

/**
 * Parse live `tool:motif_evaluate` inline JSON output from `status.outputs.out`
 * when `status.freshness === 'current'`, surfacing server-computed predicted positions
 * and violations without locking local interactive controls.
 */
export function readLiveMotifOutput(args: {
  outputs?: Record<string, Array<Item>>
  freshness?: string
}): LiveMotifSync | undefined {
  if (args.freshness !== 'current') return undefined
  const first = args.outputs?.out?.[0]
  if (!first || first.body.at !== 'inline') return undefined
  const value = first.body.value
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const obj = value as Record<string, unknown>

  const predictedPositionsMm =
    asNumberPair(obj.predictedCentresMm) ??
    asNumberPair(obj.predicted_positions_mm)
  const valid =
    typeof obj.valid === 'boolean'
      ? obj.valid
      : typeof obj.passed === 'boolean'
        ? obj.passed
        : undefined
  const violations: Array<LiveMotifViolation> = []

  if (Array.isArray(obj.checks)) {
    obj.checks.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return
      const rec = entry as Record<string, unknown>
      const msg = asString(rec.message) ?? asString(rec.code)
      if (!msg) return
      violations.push({
        id: asString(rec.id) ?? asString(rec.predicateId) ?? `server-check-${idx}`,
        passed: rec.passed === true,
        severity:
          rec.severity === 'warning' || rec.hard === false ? 'warning' : 'hard',
        message: msg,
      })
    })
  } else if (Array.isArray(obj.violations)) {
    obj.violations.forEach((entry, idx) => {
      if (typeof entry === 'string' && entry.trim()) {
        violations.push({
          id: `server-violation-${idx}`,
          passed: false,
          severity: 'hard',
          message: entry,
        })
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>
        const msg =
          asString(rec.message) ?? asString(rec.reason) ?? asString(rec.code)
        if (msg) {
          violations.push({
            id:
              asString(rec.id) ??
              asString(rec.predicateId) ??
              `server-violation-${idx}`,
            passed: false,
            severity:
              rec.severity === 'warning' || rec.hard === false
                ? 'warning'
                : 'hard',
            message: msg,
          })
        }
      }
    })
  }

  if (
    predictedPositionsMm === undefined &&
    valid === undefined &&
    violations.length === 0
  ) {
    return undefined
  }

  return {
    fingerprint: JSON.stringify({
      predictedPositionsMm: predictedPositionsMm ?? null,
      valid: valid ?? null,
      violations,
    }),
    ...(predictedPositionsMm ? { predictedPositionsMm } : {}),
    ...(valid !== undefined ? { valid } : {}),
    violations,
  }
}
