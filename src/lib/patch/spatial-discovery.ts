// SOURCING: none. Pure TypeScript geometry, provenance, depth residual, and Atlas
// rollout-budget evaluators for Theorem Atlas & Spatial Discovery 1.0 (Spec §§3–4, 6, 10, 12).
// Runs 100% offline with Atlas disabled and uses full IEEE-754 double precision before rounding.
import type { Item, JsonObject, JsonValue, Node } from './types'

export type ReadingOrigin =
  | 'independent'
  | 'generated'
  | 'synthetic'
  | 'duplicate'

export type PinDecision =
  | 'A'
  | 'B'
  | 'both'
  | 'neither'
  | 'visual_only'
  | 'dependent'
  | 'occluded'
  | 'invalid'

export type HiddenPinConfig = {
  /** Distance from camera to mounting datum in millimetres. */
  distanceMm: number
  /** Horizontal focal length in pixels. */
  fxPx: number
  /** Horizontal principal point in pixels. */
  cxPx: number
  /** Candidate pin centre offsets behind the datum [A, B] in millimetres. */
  centresMm: readonly [number, number]
  /** Pin rear extent beyond centre in millimetres. */
  rearExtentMm: number
  /** Proposed mounting envelope depth behind datum in millimetres. */
  envelopeLimitMm: number
  /** Combined ± pixel acceptance half-band per prediction. */
  allowancePx: number
  /** Image width in pixels (valid x in [0, imageWidthPx)). */
  imageWidthPx: number
}

export const DEFAULT_HIDDEN_PIN_CONFIG: HiddenPinConfig = {
  distanceMm: 600,
  fxPx: 1000,
  cxPx: 640,
  centresMm: [20, 60],
  rearExtentMm: 5,
  envelopeLimitMm: 50,
  allowancePx: 3,
  imageWidthPx: 1280,
}

export const HIDDEN_PIN_PRESETS_MM = [0, 60, 120] as const

export type PinHypothesis = {
  id: 'A' | 'B'
  label: string
  offsetMm: number
  clearanceMm: number
  fitsEnvelope: boolean
  projectedUPx: number
  bandMinPx: number
  bandMaxPx: number
}

export type ViewGeometryEvaluation = {
  baselineMm: number
  hypotheses: readonly [PinHypothesis, PinHypothesis]
  uA: number
  uB: number
  centreDeltaPx: number
  /** Worst-case separation after subtracting both ±allowance bands: (|uB - uA| - 2 * allowance). */
  separationGapPx: number
  separates: boolean
  midpointPx: number
  suggestion: string
  recommendation: string
}

export type PinReadingEvaluation = {
  baselineMm: number
  pixelX: number
  origin: ReadingOrigin
  visible: boolean
  decision: PinDecision
  supportsA: boolean
  supportsB: boolean
  /** True only when an independent physical reading discriminates or refutes hypotheses. */
  eligibleAsCorroboration: boolean
  reopenAssumptions: boolean
  headline: string
  explanation: string
  severity: 'success' | 'warning' | 'error' | 'neutral'
  geometry: ViewGeometryEvaluation
}

const EPSILON = 1e-10

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Clearance = envelopeLimit - offset - rearExtent (mm). Positive fits; negative protrudes. */
export function computePinClearance(
  offsetMm: number,
  config: HiddenPinConfig = DEFAULT_HIDDEN_PIN_CONFIG,
): number {
  return config.envelopeLimitMm - offsetMm - config.rearExtentMm
}

/** Full-precision pinhole projection u = cx - fx * b / (distance + offset). */
export function projectPinX(
  baselineMm: number,
  offsetMm: number,
  config: HiddenPinConfig = DEFAULT_HIDDEN_PIN_CONFIG,
): number {
  return config.cxPx - (config.fxPx * baselineMm) / (config.distanceMm + offsetMm)
}

/** Evaluate both competing pin hypotheses and their ±allowance separation at camera baseline `b`. */
export function evaluateViewGeometry(
  baselineMm: number,
  visible = true,
  config: HiddenPinConfig = DEFAULT_HIDDEN_PIN_CONFIG,
): ViewGeometryEvaluation {
  const [offsetA, offsetB] = config.centresMm
  const uA = projectPinX(baselineMm, offsetA, config)
  const uB = projectPinX(baselineMm, offsetB, config)
  const clearanceA = computePinClearance(offsetA, config)
  const clearanceB = computePinClearance(offsetB, config)
  const centreDeltaPx = Math.abs(uB - uA)
  const separationGapPx = centreDeltaPx - 2 * config.allowancePx
  const separates = visible && separationGapPx > 0
  const midpointPx = (uA + uB) / 2

  const hypA: PinHypothesis = {
    id: 'A',
    label: `A · ${offsetA} mm`,
    offsetMm: offsetA,
    clearanceMm: clearanceA,
    fitsEnvelope: clearanceA >= 0,
    projectedUPx: uA,
    bandMinPx: uA - config.allowancePx,
    bandMaxPx: uA + config.allowancePx,
  }
  const hypB: PinHypothesis = {
    id: 'B',
    label: `B · ${offsetB} mm`,
    offsetMm: offsetB,
    clearanceMm: clearanceB,
    fitsEnvelope: clearanceB >= 0,
    projectedUPx: uB,
    bandMinPx: uB - config.allowancePx,
    bandMaxPx: uB + config.allowancePx,
  }

  let suggestion: string
  let recommendation: string
  if (!visible) {
    suggestion = 'Pin is obscured from this camera pose'
    recommendation =
      'Prefer an accessible dimensioned side drawing or keep the question open. Moving the camera alone will not resolve an occluded pin.'
  } else if (separationGapPx > 0) {
    suggestion = 'This view separates the predictions'
    recommendation =
      'Keep the camera parallel and include registration marks. Compare an independent capture against both ±3 px acceptance bands.'
  } else {
    const gap120 =
      Math.abs(
        projectPinX(120, offsetB, config) - projectPinX(120, offsetA, config),
      ) -
      2 * config.allowancePx
    suggestion = 'Try a 120 mm lateral move'
    recommendation = `Predicted bands overlap here (${Math.abs(separationGapPx).toFixed(2)} px overlap). Moving 120 mm right leaves a +${gap120.toFixed(2)} px separation gap if unobstructed, or use a dimensioned side drawing.`
  }

  return {
    baselineMm,
    hypotheses: [hypA, hypB],
    uA,
    uB,
    centreDeltaPx,
    separationGapPx,
    separates,
    midpointPx,
    suggestion,
    recommendation,
  }
}

/** Normalize reading origin values from UI or fixtures. */
export function normalizeReadingOrigin(value: unknown): ReadingOrigin {
  if (value === 'generated' || value === 'synthetic') return value
  if (value === 'duplicate') return 'duplicate'
  return 'independent'
}

/**
 * Evaluate a pixel reading against competing hypotheses A and B.
 * Strictly refuses `generated`/`synthetic` and `duplicate` origins as physical corroboration
 * even when pixels are numerically identical to an independent capture.
 */
export function evaluatePinReading(args: {
  baselineMm: number
  pixelX: number
  origin: ReadingOrigin
  visible: boolean
  config?: HiddenPinConfig
}): PinReadingEvaluation {
  const config = args.config ?? DEFAULT_HIDDEN_PIN_CONFIG
  const geometry = evaluateViewGeometry(args.baselineMm, args.visible, config)
  const { uA, uB, hypotheses } = geometry
  const [hypA, hypB] = hypotheses

  if (!args.visible) {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: false,
      decision: 'occluded',
      supportsA: false,
      supportsB: false,
      eligibleAsCorroboration: false,
      reopenAssumptions: false,
      headline: 'No usable reading · pin occluded',
      explanation:
        'Occlusion prevents comparing predictions. Prefer an accessible dimensioned drawing or keep both hypotheses open.',
      severity: 'warning',
      geometry,
    }
  }

  const valid =
    Number.isFinite(args.pixelX) &&
    args.pixelX >= 0 &&
    args.pixelX < config.imageWidthPx
  if (!valid) {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'invalid',
      supportsA: false,
      supportsB: false,
      eligibleAsCorroboration: false,
      reopenAssumptions: false,
      headline: 'Enter a valid horizontal pixel',
      explanation: `Use a calibrated horizontal coordinate in [0, ${config.imageWidthPx}) px.`,
      severity: 'warning',
      geometry,
    }
  }

  if (args.origin === 'generated' || args.origin === 'synthetic') {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'visual_only',
      supportsA: false,
      supportsB: false,
      eligibleAsCorroboration: false,
      reopenAssumptions: false,
      headline: 'Visual check only · ineligible as corroboration',
      explanation:
        'A generated or synthetic image can expose rendering drift, but never establishes physical pin depth. Both hypotheses remain open.',
      severity: 'warning',
      geometry,
    }
  }

  if (args.origin === 'duplicate') {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'dependent',
      supportsA: false,
      supportsB: false,
      eligibleAsCorroboration: false,
      reopenAssumptions: false,
      headline: 'Dependent source · no new evidence',
      explanation:
        'A duplicate or common-ancestor crop shares lineage with the existing source. Count it once and seek an independent observation.',
      severity: 'warning',
      geometry,
    }
  }

  const inA = Math.abs(args.pixelX - uA) <= config.allowancePx + EPSILON
  const inB = Math.abs(args.pixelX - uB) <= config.allowancePx + EPSILON

  if (inA && inB) {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'both',
      supportsA: true,
      supportsB: true,
      eligibleAsCorroboration: true,
      reopenAssumptions: false,
      headline: 'Both depths remain possible',
      explanation:
        'This reading falls inside both ±3 px acceptance bands. The clearance decision remains open.',
      severity: 'neutral',
      geometry,
    }
  }

  if (inA) {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'A',
      supportsA: true,
      supportsB: false,
      eligibleAsCorroboration: true,
      reopenAssumptions: false,
      headline: `A is supported · fits (+${hypA.clearanceMm} mm clearance)`,
      explanation: `Only candidate A (${hypA.offsetMm} mm) matches within ±${config.allowancePx} px. Review provenance and calibration before committing the branch.`,
      severity: 'success',
      geometry,
    }
  }

  if (inB) {
    return {
      baselineMm: args.baselineMm,
      pixelX: args.pixelX,
      origin: args.origin,
      visible: true,
      decision: 'B',
      supportsA: false,
      supportsB: true,
      eligibleAsCorroboration: true,
      reopenAssumptions: false,
      headline: `B is supported · interference (${hypB.clearanceMm} mm clearance)`,
      explanation: `Only candidate B (${hypB.offsetMm} mm) matches within ±${config.allowancePx} px. It protrudes ${Math.abs(hypB.clearanceMm)} mm past the ${config.envelopeLimitMm} mm envelope.`,
      severity: 'warning',
      geometry,
    }
  }

  return {
    baselineMm: args.baselineMm,
    pixelX: args.pixelX,
    origin: args.origin,
    visible: true,
    decision: 'neither',
    supportsA: false,
    supportsB: false,
    eligibleAsCorroboration: true,
    reopenAssumptions: true,
    headline: 'Neither model fits · reopen assumptions',
    explanation:
      'Independent measurement falls outside both A and B bands. Check datum registration, camera calibration, feature identity, and reopen alternatives.',
    severity: 'error',
    geometry,
  }
}

// ---- Spec §6 / AT-02 / AT-07 / AT-08 pure evaluators ------------------------

/** Convert normalized-ray hit distance `d` to axial depth `z` (AT-02). */
export function rayDistanceToAxialDepth(
  rayMeters: number,
  dxNormalized: number,
  dyNormalized: number,
): number {
  return (
    rayMeters /
    Math.sqrt(1 + dxNormalized * dxNormalized + dyNormalized * dyNormalized)
  )
}

export type RolloutBudgetResult = {
  slots: number
  limit: number
  accepted: boolean
  remaining: number
  reason?: string
}

/**
 * Enforce Atlas rollout slot budget (Spec §6, AT-07):
 * controlled target = 4 slots, camera-only target = 1 slot, context frame = 1 slot; max 128.
 */
export function evaluateRolloutBudget(args: {
  controlledTargets: number
  cameraOnlyTargets?: number
  contextFrames: number
  limit?: number
}): RolloutBudgetResult {
  const limit = args.limit ?? 128
  const controlled = Math.max(0, Math.floor(args.controlledTargets))
  const cameraOnly = Math.max(0, Math.floor(args.cameraOnlyTargets ?? 0))
  const contexts = Math.max(0, Math.floor(args.contextFrames))
  const slots = controlled * 4 + cameraOnly + contexts
  const accepted = slots <= limit
  return {
    slots,
    limit,
    accepted,
    remaining: limit - slots,
    ...(accepted
      ? {}
      : {
          reason: `Requires ${slots} rollout slots, exceeding the ${limit}-slot Atlas budget (${controlled} controlled × 4 + ${cameraOnly} camera-only + ${contexts} context).`,
        }),
  }
}

export type DepthResidualStatus = 'consistent' | 'drift' | 'insufficient coverage'

export type DepthResidualSummary = {
  totalPixels: number
  validPixels: number
  excludedPixels: number
  coverageFraction: number
  excludedFraction: number
  medianAbsErrorMm: number
  p95AbsErrorMm: number
  minCoverage: number
  maxP95Mm: number
  status: DepthResidualStatus
  reason: string
  /** Appearance differences (e.g. inscription/texture) require a separate appearance check even when depth is consistent. */
  requiresSeparateAppearanceCheck: boolean
}

/** Nearest-rank percentile on a non-empty array of finite numbers. */
export function nearestRankPercentile(
  values: ReadonlyArray<number>,
  percentile: number,
): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(
    sorted.length,
    Math.max(1, Math.ceil((percentile / 100) * sorted.length)),
  )
  return sorted[rank - 1]!
}

/**
 * Evaluate per-part axial depth residual over a protected patch (Spec §6, AT-08).
 * Missing coverage is never a pass; requires valid coverage >= minCoverage and nearest-rank p95 <= maxP95Mm.
 */
export function evaluateDepthResidual(args: {
  totalPixels: number
  validPixels: number
  errorsMm: ReadonlyArray<number>
  minCoverage?: number
  maxP95Mm?: number
}): DepthResidualSummary {
  const minCoverage = args.minCoverage ?? 0.8
  const maxP95Mm = args.maxP95Mm ?? 10
  const totalPixels = Math.max(0, Math.floor(args.totalPixels))
  const validPixels = Math.min(totalPixels, Math.max(0, Math.floor(args.validPixels)))
  const excludedPixels = Math.max(0, totalPixels - validPixels)
  const coverageFraction = totalPixels > 0 ? validPixels / totalPixels : 0
  const excludedFraction = 1 - coverageFraction

  const finiteErrors = args.errorsMm
    .filter((v) => Number.isFinite(v))
    .map((v) => Math.abs(v))
  const medianAbsErrorMm = nearestRankPercentile(finiteErrors, 50)
  const p95AbsErrorMm = nearestRankPercentile(finiteErrors, 95)

  let status: DepthResidualStatus
  let reason: string
  if (totalPixels === 0 || coverageFraction < minCoverage - EPSILON) {
    status = 'insufficient coverage'
    reason = `Valid coverage ${(coverageFraction * 100).toFixed(1)}% (${validPixels}/${totalPixels} px) is below the ${(minCoverage * 100).toFixed(0)}% minimum.`
  } else if (p95AbsErrorMm > maxP95Mm + EPSILON) {
    status = 'drift'
    reason = `Nearest-rank p95 error ${p95AbsErrorMm.toFixed(2)} mm exceeds the ${maxP95Mm.toFixed(1)} mm threshold.`
  } else {
    status = 'consistent'
    reason = `Coverage ${(coverageFraction * 100).toFixed(1)}% and p95 ${p95AbsErrorMm.toFixed(2)} mm within tolerance.`
  }

  return {
    totalPixels,
    validPixels,
    excludedPixels,
    coverageFraction,
    excludedFraction,
    medianAbsErrorMm,
    p95AbsErrorMm,
    minCoverage,
    maxP95Mm,
    status,
    reason,
    requiresSeparateAppearanceCheck: true,
  }
}

// ---- Layered Provenance (Spec §3 & §10 "What is this based on?") ------------

export type ProvenanceLayer = 'Captured' | 'Asserted' | 'Generated'
export type ProvenanceDerivation =
  | 'measured'
  | 'extracted'
  | 'inferred'
  | 'simulated'
  | 'synthesized'

export type ContraryEvidenceRef = {
  id: string
  label: string
  summary: string
  locator?: string
  jumpTarget?: {
    kind: 'time' | 'operation' | 'claim' | 'source'
    ref: string
  }
}

export type ProvenanceRecord = {
  partId?: string
  layer: ProvenanceLayer
  derivation: ProvenanceDerivation
  reviewState: 'unreviewed' | 'proposed' | 'accepted' | 'disputed'
  sourceLocator?: {
    sourceId: string
    label: string
    span?: string
    revision?: string
  }
  basisRevision?: string
  unobservedSides: Array<string>
  contraryEvidence: Array<ContraryEvidenceRef>
  jumpLinks: Array<{
    kind: 'time' | 'operation' | 'claim' | 'source'
    label: string
    ref: string
  }>
}

const VALID_LAYERS = new Set<ProvenanceLayer>(['Captured', 'Asserted', 'Generated'])
const VALID_DERIVATIONS = new Set<ProvenanceDerivation>([
  'measured',
  'extracted',
  'inferred',
  'simulated',
  'synthesized',
])

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function parseRawProvenance(raw: Record<string, unknown>): ProvenanceRecord | undefined {
  const layerRaw = asString(raw.layer)
  const derivRaw = asString(raw.derivation)
  const layer: ProvenanceLayer =
    layerRaw && VALID_LAYERS.has(layerRaw as ProvenanceLayer)
      ? (layerRaw as ProvenanceLayer)
      : 'Asserted'
  const derivation: ProvenanceDerivation =
    derivRaw && VALID_DERIVATIONS.has(derivRaw as ProvenanceDerivation)
      ? (derivRaw as ProvenanceDerivation)
      : 'inferred'
  const reviewRaw = asString(raw.reviewState ?? raw.review_state)
  const reviewState: ProvenanceRecord['reviewState'] =
    reviewRaw === 'accepted' ||
    reviewRaw === 'proposed' ||
    reviewRaw === 'disputed' ||
    reviewRaw === 'unreviewed'
      ? reviewRaw
      : 'unreviewed'

  const locObj = asObject(raw.sourceLocator ?? raw.source_locator)
  const sourceLocator = locObj
    ? {
        sourceId: asString(locObj.sourceId ?? locObj.source_id) ?? 'unknown',
        label: asString(locObj.label) ?? asString(locObj.sourceId ?? locObj.source_id) ?? 'Source',
        span: asString(locObj.span ?? locObj.rect ?? locObj.page),
        revision: asString(locObj.revision),
      }
    : undefined

  const unobservedSides = Array.isArray(raw.unobservedSides ?? raw.unobserved_sides)
    ? ((raw.unobservedSides ?? raw.unobserved_sides) as unknown[])
        .map(asString)
        .filter((s): s is string => Boolean(s))
    : []

  const contraryRaw = raw.contraryEvidence ?? raw.contrary_evidence
  const contraryEvidence: Array<ContraryEvidenceRef> = Array.isArray(contraryRaw)
    ? contraryRaw
        .map((entry, idx): ContraryEvidenceRef | undefined => {
          const obj = asObject(entry)
          if (!obj) return undefined
          const label = asString(obj.label) ?? `Contrary #${idx + 1}`
          const summary = asString(obj.summary) ?? ''
          const jumpObj = asObject(obj.jumpTarget ?? obj.jump_target)
          const jumpKind = asString(jumpObj?.kind)
          const jumpRef = asString(jumpObj?.ref)
          return {
            id: asString(obj.id) ?? `contrary-${idx + 1}`,
            label,
            summary,
            locator: asString(obj.locator),
            ...(jumpKind &&
            jumpRef &&
            (jumpKind === 'time' ||
              jumpKind === 'operation' ||
              jumpKind === 'claim' ||
              jumpKind === 'source')
              ? { jumpTarget: { kind: jumpKind, ref: jumpRef } }
              : {}),
          }
        })
        .filter((e): e is ContraryEvidenceRef => Boolean(e))
    : []

  const jumpsRaw = raw.jumpLinks ?? raw.jump_links
  const jumpLinks: ProvenanceRecord['jumpLinks'] = Array.isArray(jumpsRaw)
    ? jumpsRaw
        .map((entry) => {
          const obj = asObject(entry)
          if (!obj) return undefined
          const kind = asString(obj.kind)
          const label = asString(obj.label)
          const ref = asString(obj.ref)
          if (
            !label ||
            !ref ||
            (kind !== 'time' &&
              kind !== 'operation' &&
              kind !== 'claim' &&
              kind !== 'source')
          ) {
            return undefined
          }
          return { kind, label, ref }
        })
        .filter((e): e is ProvenanceRecord['jumpLinks'][number] => Boolean(e))
    : []

  return {
    partId: asString(raw.partId ?? raw.part_id),
    layer,
    derivation,
    reviewState,
    sourceLocator,
    basisRevision: asString(raw.basisRevision ?? raw.basis_revision),
    unobservedSides,
    contraryEvidence,
    jumpLinks,
  }
}

/** Extract layered provenance from a patch node's params/outputs or an item's metadata. */
export function readProvenance(args: {
  node?: Node
  items?: ReadonlyArray<Item>
}): ProvenanceRecord {
  const { node, items } = args
  for (const item of items ?? []) {
    const metaProv = asObject(item.meta?.provenance)
    if (metaProv) {
      const parsed = parseRawProvenance(metaProv)
      if (parsed) return parsed
    }
    if (item.body.at === 'inline') {
      const inlineObj = asObject(item.body.value)
      const inlineProv = asObject(inlineObj?.provenance)
      if (inlineProv) {
        const parsed = parseRawProvenance(inlineProv)
        if (parsed) return parsed
      }
    }
  }
  const paramProv = asObject(node?.params?.provenance)
  if (paramProv) {
    const parsed = parseRawProvenance(paramProv)
    if (parsed) return parsed
  }

  // Honest default when a block has no explicit provenance metadata attached yet.
  const isGeneratedOp =
    node?.op === 'generate.image' ||
    node?.op === 'edit.image' ||
    node?.op === 'spatial.interpret' ||
    node?.op === 'spatial.reconstruct_asset' ||
    node?.op === 'demo.generate'
  const isInputOp = node?.op === 'input'
  const firstItem = items?.[0]
  const refUri = firstItem?.body.at === 'ref' ? firstItem.body.uri : undefined
  const itemName = asString(firstItem?.meta?.name)

  return {
    partId: node?.id,
    layer: isGeneratedOp ? 'Generated' : isInputOp ? 'Captured' : 'Asserted',
    derivation: isGeneratedOp ? 'synthesized' : isInputOp ? 'measured' : 'inferred',
    reviewState: 'unreviewed',
    ...(refUri || itemName
      ? {
          sourceLocator: {
            sourceId: refUri ?? node?.id ?? 'local',
            label: itemName ?? refUri ?? 'Local input',
          },
        }
      : {}),
    unobservedSides: isInputOp
      ? ['Rear / occluded faces not captured in this source']
      : [],
    contraryEvidence: [],
    jumpLinks: node
      ? [
          {
            kind: 'operation',
            label: `Native operation (${node.op})`,
            ref: node.id,
          },
        ]
      : [],
  }
}

/** Parse either a live server spatial/inquiry JSON payload or derive from local node params. */
export function readInvestigationState(args: {
  params?: JsonObject
  outputs?: ReadonlyArray<Item>
  /** Node freshness from PatchView status; explicit params always win over stale cached outputs. */
  freshness?: string
}): {
  baselineMm: number
  pixelX: number
  origin: ReadingOrigin
  visible: boolean
  serverBacked: boolean
  serverSummary?: string
  evaluation: PinReadingEvaluation
} {
  const { params, outputs, freshness } = args
  const hasParamBaseline =
    typeof params?.baseline_mm === 'number' && Number.isFinite(params.baseline_mm)
  const hasParamReading =
    typeof params?.reading_px === 'number' && Number.isFinite(params.reading_px)
  const hasParamVisible = typeof params?.visible === 'boolean'
  const hasParamOrigin = typeof params?.origin === 'string'

  let outBaseline: number | undefined
  let outReading: number | undefined
  let outVisible: boolean | undefined
  let outOrigin: ReadingOrigin | undefined
  let outSummary: string | undefined
  let hasOutputPayload = false

  for (const item of outputs ?? []) {
    if (item.body.at !== 'inline') continue
    const obj = asObject(item.body.value)
    if (!obj) continue
    if (typeof obj.baseline_mm === 'number' && Number.isFinite(obj.baseline_mm)) {
      outBaseline = Math.max(0, Math.min(120, obj.baseline_mm))
      hasOutputPayload = true
    }
    if (typeof obj.reading_px === 'number' && Number.isFinite(obj.reading_px)) {
      outReading = obj.reading_px
      hasOutputPayload = true
    }
    if (typeof obj.visible === 'boolean') {
      outVisible = obj.visible
      hasOutputPayload = true
    }
    if (typeof obj.origin === 'string') {
      outOrigin = normalizeReadingOrigin(obj.origin)
      hasOutputPayload = true
    }
    const summary = asString(obj.recommendation ?? obj.rationale ?? obj.summary)
    if (summary) {
      outSummary = summary
      hasOutputPayload = true
    }
  }

  const outputIsFresh = freshness === undefined || freshness === 'current'

  // Explicit user params ALWAYS win over cached outputs so interactive edits never freeze.
  const baselineMm = hasParamBaseline
    ? Math.max(0, Math.min(120, params.baseline_mm as number))
    : outputIsFresh && outBaseline !== undefined
      ? outBaseline
      : 0
  const visible = hasParamVisible
    ? (params.visible as boolean)
    : outputIsFresh && outVisible !== undefined
      ? outVisible
      : true
  const origin = hasParamOrigin
    ? normalizeReadingOrigin(params.origin)
    : outputIsFresh && outOrigin !== undefined
      ? outOrigin
      : 'independent'
  const pixelX = hasParamReading
    ? (params.reading_px as number)
    : outputIsFresh && outReading !== undefined
      ? outReading
      : evaluateViewGeometry(baselineMm, visible).midpointPx

  const outputsMatchActive =
    (outBaseline === undefined || Math.abs(outBaseline - baselineMm) <= 1e-6) &&
    (outReading === undefined || Math.abs(outReading - pixelX) <= 1e-6) &&
    (outVisible === undefined || outVisible === visible) &&
    (outOrigin === undefined || outOrigin === origin)

  const serverBacked = hasOutputPayload && outputIsFresh && outputsMatchActive
  const serverSummary = serverBacked ? outSummary : undefined

  const evaluation = evaluatePinReading({
    baselineMm,
    pixelX,
    origin,
    visible,
  })

  return {
    baselineMm,
    pixelX,
    origin,
    visible,
    serverBacked,
    serverSummary,
    evaluation,
  }
}

/** Serialize an investigation evaluation to a JSON value suitable for local-host outputs. */
export function serializeInvestigationOutput(
  evaluation: PinReadingEvaluation,
): JsonValue {
  return {
    kind: 'theorem.spatial.investigation/1',
    baseline_mm: evaluation.baselineMm,
    reading_px: evaluation.pixelX,
    origin: evaluation.origin,
    visible: evaluation.visible,
    decision: evaluation.decision,
    eligible_as_corroboration: evaluation.eligibleAsCorroboration,
    reopen_assumptions: evaluation.reopenAssumptions,
    u_a_px: evaluation.geometry.uA,
    u_b_px: evaluation.geometry.uB,
    separation_gap_px: evaluation.geometry.separationGapPx,
    headline: evaluation.headline,
    recommendation: evaluation.geometry.recommendation,
    provenance: {
      layer: evaluation.origin === 'independent' ? 'Asserted' : 'Generated',
      derivation: evaluation.origin === 'independent' ? 'inferred' : 'synthesized',
      review_state: 'proposed',
      unobserved_sides: evaluation.visible
        ? ['Rear of mounting cover (50 mm limit)']
        : ['Pin centre occluded in current camera pose'],
    },
  }
}
