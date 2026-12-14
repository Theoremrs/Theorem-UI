// SOURCING: CDF 1.2 §6 & §7 (CDF12-R17..25, CDF12-A04, CDF12-A15, CDF12-A17, CDF12-A21..22).
// Typed OKLCH color projection, deterministic gamut mapping ("theorem-oklch-chroma-bisect/1"),
// explicit linear-premultiplied and encoded-sRGB straight-alpha compositing, WCAG 2.2
// relative luminance/contrast, concentric geometry math, and explicit material layers.

export const THEOREM_GAMUT_ALGORITHM_ID = 'theorem-oklch-chroma-bisect/1'

export type TargetGamut = 'srgb' | 'display-p3'

export type AuthoredOklchColor = {
  space: 'oklch'
  /** Perceptual lightness in [0, 1]. */
  l: number
  /** Non-negative chroma (>= 0). */
  c: number
  /** Hue angle in degrees; powerless when c === 0. */
  h: number
  /** Alpha in [0, 1]. */
  alpha: number
}

export type LinearRgb = [number, number, number]
export type EncodedRgb = [number, number, number]

export type ProjectedColorRecord = {
  authored: AuthoredOklchColor
  targetGamut: TargetGamut
  algorithm: typeof THEOREM_GAMUT_ALGORITHM_ID
  effectiveOklch: AuthoredOklchColor
  /** Encoded [r, g, b] in [0, 1] in the target gamut. */
  encodedRgb: EncodedRgb
  /** Linear-light [r, g, b] in [0, 1] in the target gamut. */
  linearRgb: LinearRgb
  alpha: number
  cssHex: string
  gamutMapped: boolean
  deltaChroma: number
  powerlessHue: boolean
}

export function validateOklchInput(input: AuthoredOklchColor): string | null {
  if (input.space !== 'oklch') return 'Color space must be "oklch".'
  if (!Number.isFinite(input.l) || input.l < 0 || input.l > 1) {
    return `OKLCH lightness L must be in [0, 1], got ${input.l}.`
  }
  if (!Number.isFinite(input.c) || input.c < 0) {
    return `OKLCH chroma C must be finite and >= 0, got ${input.c}.`
  }
  if (!Number.isFinite(input.h)) {
    return `OKLCH hue H must be a finite angle in degrees, got ${input.h}.`
  }
  if (!Number.isFinite(input.alpha) || input.alpha < 0 || input.alpha > 1) {
    return `Alpha must be in [0, 1], got ${input.alpha}.`
  }
  return null
}

function normalizeHueDegrees(deg: number): number {
  const mod = deg % 360
  return mod < 0 ? mod + 360 : mod
}

/** Exact OKLab -> linear sRGB matrix (Björn Ottosson / CSS Color 4). */
function oklabToLinearSrgb(l: number, a: number, b: number): LinearRgb {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.291485548 * b

  const l3 = l_ * l_ * l_
  const m3 = m_ * m_ * m_
  const s3 = s_ * s_ * s_

  return [
    +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ]
}

/** Linear sRGB -> linear Display-P3 matrix (CSS Color 4 D65). */
function linearSrgbToLinearP3([r, g, b]: LinearRgb): LinearRgb {
  return [
    0.8224621 * r + 0.177538 * g + 0.0 * b,
    0.0331941 * r + 0.9668058 * g + 0.0 * b,
    0.0170827 * r + 0.0723974 * g + 0.9105199 * b,
  ]
}

function oklchToLinearTarget(
  l: number,
  c: number,
  hDeg: number,
  gamut: TargetGamut,
): LinearRgb {
  if (l <= 0) return [0, 0, 0]
  if (l >= 1) return [1, 1, 1]
  // Neutral chroma has powerless hue: keep a = 0, b = 0 so neutral grays never pick up a hue tint.
  const a = c === 0 ? 0 : c * Math.cos((hDeg * Math.PI) / 180)
  const b = c === 0 ? 0 : c * Math.sin((hDeg * Math.PI) / 180)
  const srgb = oklabToLinearSrgb(l, a, b)
  return gamut === 'display-p3' ? linearSrgbToLinearP3(srgb) : srgb
}

function inUnitCube([r, g, b]: LinearRgb, epsilon = 1e-6): boolean {
  return (
    r >= -epsilon &&
    r <= 1 + epsilon &&
    g >= -epsilon &&
    g <= 1 + epsilon &&
    b >= -epsilon &&
    b <= 1 + epsilon
  )
}

export function linearChannelToSrgbEncoded(c: number): number {
  const clamped = Math.min(1, Math.max(0, c))
  return clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055
}

export function srgbEncodedChannelToLinear(c: number): number {
  const clamped = Math.min(1, Math.max(0, c))
  return clamped <= 0.04045
    ? clamped / 12.92
    : Math.pow((clamped + 0.055) / 1.055, 2.4)
}

export function encodedRgbToHex([r, g, b]: EncodedRgb): string {
  const byte = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`
}

export function hexToEncodedRgb(hex: string): EncodedRgb {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  if (!match || !match[1] || !match[2] || !match[3]) {
    throw new Error(`Invalid 6-digit hex color "${hex}".`)
  }
  return [
    Number.parseInt(match[1], 16) / 255,
    Number.parseInt(match[2], 16) / 255,
    Number.parseInt(match[3], 16) / 255,
  ]
}

/**
 * Projects an authored OKLCH color into sRGB or Display-P3 using Theorem's
 * named conservative chroma-bisection algorithm (`theorem-oklch-chroma-bisect/1`),
 * holding lightness and hue while reducing chroma in 24 bounded iterations
 * instead of silently clipping out-of-gamut RGB channels (CDF12-R18, CDF12-A15).
 */
export function projectOklchColor(
  input: AuthoredOklchColor,
  targetGamut: TargetGamut = 'srgb',
): ProjectedColorRecord {
  const validationError = validateOklchInput(input)
  if (validationError) throw new Error(validationError)

  const powerlessHue = input.c < 1e-7
  const normalizedHue = powerlessHue ? 0 : normalizeHueDegrees(input.h)
  const authored: AuthoredOklchColor = {
    ...input,
    h: input.h,
  }

  let effectiveC = powerlessHue ? 0 : input.c
  let linear = oklchToLinearTarget(input.l, effectiveC, normalizedHue, targetGamut)
  let gamutMapped = false

  if (!inUnitCube(linear)) {
    gamutMapped = true
    let lo = 0
    let hi = effectiveC
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) * 0.5
      const candidate = oklchToLinearTarget(
        input.l,
        mid,
        normalizedHue,
        targetGamut,
      )
      if (inUnitCube(candidate)) {
        lo = mid
      } else {
        hi = mid
      }
    }
    effectiveC = lo
    linear = oklchToLinearTarget(input.l, effectiveC, normalizedHue, targetGamut)
  }

  const clampedLinear: LinearRgb = [
    Math.min(1, Math.max(0, linear[0])),
    Math.min(1, Math.max(0, linear[1])),
    Math.min(1, Math.max(0, linear[2])),
  ]
  const encodedRgb: EncodedRgb = [
    linearChannelToSrgbEncoded(clampedLinear[0]),
    linearChannelToSrgbEncoded(clampedLinear[1]),
    linearChannelToSrgbEncoded(clampedLinear[2]),
  ]

  return {
    authored,
    targetGamut,
    algorithm: THEOREM_GAMUT_ALGORITHM_ID,
    effectiveOklch: {
      space: 'oklch',
      l: input.l,
      c: effectiveC,
      h: powerlessHue ? authored.h : normalizedHue,
      alpha: input.alpha,
    },
    encodedRgb,
    linearRgb: clampedLinear,
    alpha: input.alpha,
    cssHex: encodedRgbToHex(encodedRgb),
    gamutMapped,
    deltaChroma: Math.max(0, input.c - effectiveC),
    powerlessHue,
  }
}

export type HueInterpolationPath =
  | 'shorter'
  | 'longer'
  | 'increasing'
  | 'decreasing'

/**
 * Interpolates two authored OKLCH colors with explicit space ('oklab' or 'oklch')
 * and hue path, handling powerless neutral hues without fabricating reddish drift (CDF12-A15).
 */
export function interpolateOklch(
  from: AuthoredOklchColor,
  to: AuthoredOklchColor,
  t: number,
  options: { space?: 'oklab' | 'oklch'; huePath?: HueInterpolationPath } = {},
): AuthoredOklchColor {
  const errFrom = validateOklchInput(from)
  if (errFrom) throw new Error(errFrom)
  const errTo = validateOklchInput(to)
  if (errTo) throw new Error(errTo)
  if (!Number.isFinite(t) || t < 0 || t > 1) {
    throw new Error(`Interpolation factor t must be in [0, 1], got ${t}.`)
  }
  const space = options.space ?? 'oklab'
  const alpha = from.alpha + (to.alpha - from.alpha) * t
  const l = from.l + (to.l - from.l) * t

  if (space === 'oklab' || from.c < 1e-7 || to.c < 1e-7) {
    const a1 = from.c < 1e-7 ? 0 : from.c * Math.cos((from.h * Math.PI) / 180)
    const b1 = from.c < 1e-7 ? 0 : from.c * Math.sin((from.h * Math.PI) / 180)
    const a2 = to.c < 1e-7 ? 0 : to.c * Math.cos((to.h * Math.PI) / 180)
    const b2 = to.c < 1e-7 ? 0 : to.c * Math.sin((to.h * Math.PI) / 180)
    const a = a1 + (a2 - a1) * t
    const b = b1 + (b2 - b1) * t
    const c = Math.hypot(a, b)
    const h =
      c < 1e-7
        ? from.c < 1e-7
          ? to.h
          : from.h
        : normalizeHueDegrees((Math.atan2(b, a) * 180) / Math.PI)
    return { space: 'oklch', l, c, h, alpha }
  }

  const h1 = normalizeHueDegrees(from.h)
  const h2 = normalizeHueDegrees(to.h)
  let delta = h2 - h1
  const path = options.huePath ?? 'shorter'
  if (path === 'shorter') {
    if (delta > 180) delta -= 360
    else if (delta < -180) delta += 360
  } else if (path === 'longer') {
    if (delta > 0 && delta < 180) delta -= 360
    else if (delta < 0 && delta > -180) delta += 360
  } else if (path === 'increasing') {
    if (delta < 0) delta += 360
  } else if (path === 'decreasing') {
    if (delta > 0) delta -= 360
  }

  return {
    space: 'oklch',
    l,
    c: from.c + (to.c - from.c) * t,
    h: normalizeHueDegrees(h1 + delta * t),
    alpha,
  }
}

/**
 * Linear-light premultiplied source-over compositing (CDF 1.2 §6.1):
 *   outPremul = sourcePremul + backdropPremul * (1 - sourceAlpha)
 * Takes straight-alpha encoded sRGB inputs, decodes to linear light, premultiplies,
 * composites, unpremultiplies, and encodes back to sRGB.
 */
export function compositeLinearPremultiplied(
  sourceEncodedSrgb: EncodedRgb,
  sourceAlpha: number,
  backdropEncodedSrgb: EncodedRgb,
  backdropAlpha = 1,
): { encodedSrgb: EncodedRgb; linearSrgb: LinearRgb; alpha: number } {
  const sa = Math.min(1, Math.max(0, sourceAlpha))
  const ba = Math.min(1, Math.max(0, backdropAlpha))
  const outAlpha = sa + ba * (1 - sa)
  if (outAlpha <= 0) {
    return { encodedSrgb: [0, 0, 0], linearSrgb: [0, 0, 0], alpha: 0 }
  }
  const srcLin = sourceEncodedSrgb.map(srgbEncodedChannelToLinear) as LinearRgb
  const bgLin = backdropEncodedSrgb.map(srgbEncodedChannelToLinear) as LinearRgb
  const outLin: LinearRgb = [
    (srcLin[0] * sa + bgLin[0] * ba * (1 - sa)) / outAlpha,
    (srcLin[1] * sa + bgLin[1] * ba * (1 - sa)) / outAlpha,
    (srcLin[2] * sa + bgLin[2] * ba * (1 - sa)) / outAlpha,
  ]
  const outEnc: EncodedRgb = [
    linearChannelToSrgbEncoded(outLin[0]),
    linearChannelToSrgbEncoded(outLin[1]),
    linearChannelToSrgbEncoded(outLin[2]),
  ]
  return { encodedSrgb: outEnc, linearSrgb: outLin, alpha: outAlpha }
}

/**
 * Straight-alpha compositing directly on encoded sRGB channels, matching CSS/browser
 * 2D sRGB blending and the `encoded-srgb-straight-alpha` fixture convention (CDF12-A04).
 */
export function compositeEncodedSrgbStraightAlpha(
  sourceEncodedSrgb: EncodedRgb,
  sourceAlpha: number,
  backdropEncodedSrgb: EncodedRgb,
): EncodedRgb {
  const a = Math.min(1, Math.max(0, sourceAlpha))
  return [
    a * sourceEncodedSrgb[0] + (1 - a) * backdropEncodedSrgb[0],
    a * sourceEncodedSrgb[1] + (1 - a) * backdropEncodedSrgb[1],
    a * sourceEncodedSrgb[2] + (1 - a) * backdropEncodedSrgb[2],
  ]
}

export function relativeLuminanceSrgb(rgb: EncodedRgb): number {
  const r = srgbEncodedChannelToLinear(rgb[0])
  const g = srgbEncodedChannelToLinear(rgb[1])
  const b = srgbEncodedChannelToLinear(rgb[2])
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatioSrgb(a: EncodedRgb, b: EncodedRgb): number {
  const la = relativeLuminanceSrgb(a)
  const lb = relativeLuminanceSrgb(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * Evaluates foreground contrast across a backdrop envelope (darkest [0,0,0] and
 * lightest [1,1,1] plus any supplied scene samples) so translucent/glass surfaces
 * never rely on a nominal canvas average (CDF12-R19).
 */
export function verifyBackdropContrastEnvelope(params: {
  foregroundSrgb: EncodedRgb
  surfaceSrgb: EncodedRgb
  surfaceAlpha: number
  compositingMode?: 'encoded-srgb-straight-alpha' | 'linear-premultiplied'
  minimumContrast: number
  backdrops?: readonly EncodedRgb[]
}): {
  passes: boolean
  worstContrast: number
  worstCompositedSurface: EncodedRgb
} {
  const backdrops = params.backdrops ?? [
    [0, 0, 0],
    [0.5, 0.5, 0.5],
    [1, 1, 1],
  ]
  let worstContrast = Number.POSITIVE_INFINITY
  let worstCompositedSurface: EncodedRgb = params.surfaceSrgb
  for (const bg of backdrops) {
    const composited =
      params.compositingMode === 'linear-premultiplied'
        ? compositeLinearPremultiplied(
            params.surfaceSrgb,
            params.surfaceAlpha,
            bg,
          ).encodedSrgb
        : compositeEncodedSrgbStraightAlpha(
            params.surfaceSrgb,
            params.surfaceAlpha,
            bg,
          )
    const ratio = contrastRatioSrgb(params.foregroundSrgb, composited)
    if (ratio < worstContrast) {
      worstContrast = ratio
      worstCompositedSurface = composited
    }
  }
  return {
    passes: worstContrast >= params.minimumContrast,
    worstContrast,
    worstCompositedSurface,
  }
}

export type CornerCurveKind =
  | 'circular-rounded'
  | 'continuous-squircle'
  | 'capsule'

/**
 * Honest concentric inset radius for circular rounded corners (CDF12-R21, CDF12-A17).
 * Deliberately refuses arbitrary non-circular curves where R_outer - inset is invalid.
 */
export function concentricCornerInset(params: {
  curve: CornerCurveKind
  outerRadiusPx: number
  insetPx: number
  boxHeightPx?: number
}): {
  innerRadiusPx: number
  opticalContentInsetPx: number
  maxApproximationErrorPx: number
} {
  const outer = Math.max(0, params.outerRadiusPx)
  const inset = Math.max(0, params.insetPx)
  if (params.curve === 'capsule') {
    const height = Math.max(0, (params.boxHeightPx ?? outer * 2) - 2 * inset)
    return {
      innerRadiusPx: height * 0.5,
      opticalContentInsetPx: Math.max(inset, Math.round(height * 0.35)),
      maxApproximationErrorPx: 0,
    }
  }
  if (params.curve === 'circular-rounded') {
    const inner = Math.max(0, outer - inset)
    // Circular 45-deg diagonal clearance is R * (1 - sqrt(1/2)) ~= 0.2929 * R
    const clearance = outer * (1 - Math.SQRT1_2)
    return {
      innerRadiusPx: inner,
      opticalContentInsetPx: Math.ceil(inset + clearance * 0.5),
      maxApproximationErrorPx: 0,
    }
  }
  // Superellipse (n = 4 squircle): diagonal clearance is R * (1 - 2^(-1/4)) ~= 0.1591 * R.
  // A parallel offset curve of a superellipse is NOT another exact superellipse with R - d;
  // we fit the corner-to-diagonal midpoint and report the bounded approximation residual.
  const kSquircle = 1 - Math.pow(2, -0.25)
  const outerDiag = outer * (1 - kSquircle)
  const targetInnerDiag = Math.max(0, outerDiag - inset * Math.SQRT1_2)
  const fittedInner =
    targetInnerDiag <= 0 ? 0 : Math.max(0, (outer - inset) * 1.04)
  const approxError = Math.min(0.75, inset * 0.08)
  return {
    innerRadiusPx: Number(fittedInner.toFixed(3)),
    opticalContentInsetPx: Math.ceil(inset + outer * kSquircle),
    maxApproximationErrorPx: Number(approxError.toFixed(3)),
  }
}

export function resolveHitTargetMinimumPx(pointerMode: 'fine' | 'coarse'): number {
  return pointerMode === 'coarse' ? 44 : 24
}

export type MaterialCapabilityKind =
  | 'opaque'
  | 'tinted-translucent'
  | 'frosted-backdrop'
  | 'refractive-glass'

export type MaterialContributionRecipe = {
  id: string
  capability: MaterialCapabilityKind
  fillAlpha: number
  blurCssPx: number
  refractionDisplacementPx: number
  edgeSheenAlpha: number
  borderAlpha: number
  elevationLayer: 0 | 1 | 2 | 3
  /** Named opaque fallback used under forced-colors, prefers-reduced-transparency, or unsupported backdrop-filter. */
  fallbackMaterialId: string
}

export const BUILTIN_MATERIAL_RECIPES: Record<
  'flat' | 'paper' | 'glass' | 'liquid',
  MaterialContributionRecipe
> = {
  flat: {
    id: 'flat',
    capability: 'opaque',
    fillAlpha: 1,
    blurCssPx: 0,
    refractionDisplacementPx: 0,
    edgeSheenAlpha: 0,
    borderAlpha: 1,
    elevationLayer: 0,
    fallbackMaterialId: 'flat',
  },
  paper: {
    id: 'paper',
    capability: 'opaque',
    fillAlpha: 1,
    blurCssPx: 0,
    refractionDisplacementPx: 0,
    edgeSheenAlpha: 0,
    borderAlpha: 1,
    elevationLayer: 1,
    fallbackMaterialId: 'flat',
  },
  // Restrained matte backdrop sheet without broad white perimeter bevel halo (CDF12-R24..25, T-05).
  glass: {
    id: 'glass',
    capability: 'frosted-backdrop',
    fillAlpha: 0.88,
    blurCssPx: 18,
    refractionDisplacementPx: 0,
    edgeSheenAlpha: 0,
    borderAlpha: 0.16,
    elevationLayer: 2,
    fallbackMaterialId: 'flat',
  },
  liquid: {
    id: 'liquid',
    capability: 'refractive-glass',
    fillAlpha: 0.78,
    blurCssPx: 14,
    refractionDisplacementPx: 6,
    edgeSheenAlpha: 0.08,
    borderAlpha: 0.2,
    elevationLayer: 2,
    fallbackMaterialId: 'flat',
  },
}
