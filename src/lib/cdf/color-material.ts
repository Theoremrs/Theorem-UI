// SOURCING: CDF 1.2 §6 & §7 + CDF 1.3 §5 (C13-07..09; CDF12-R17..25, CDF12-A04, CDF12-A15, CDF12-A17).
// Self-contained zero-import math module so isolated Node verification (`node --experimental-strip-types`)
// can load exported helpers directly without bundler aliases.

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

export type AuthoredOklabColor = {
  space: 'oklab'
  l: number
  a: number
  b: number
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
export function oklabToLinearSrgb(l: number, a: number, b: number): LinearRgb {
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

/** Exact linear sRGB -> OKLab matrix (Björn Ottosson / CSS Color 4). */
export function linearSrgbToOklab([r, g, b]: LinearRgb): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b

  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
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

export function encodedSrgbToOklch(
  rgb: EncodedRgb,
  alpha = 1,
): AuthoredOklchColor {
  const lin: LinearRgb = [
    srgbEncodedChannelToLinear(rgb[0]),
    srgbEncodedChannelToLinear(rgb[1]),
    srgbEncodedChannelToLinear(rgb[2]),
  ]
  const [l, a, b] = linearSrgbToOklab(lin)
  const clampedL = Math.min(1, Math.max(0, l))
  const c = Math.hypot(a, b)
  const h = c < 1e-7 ? 0 : normalizeHueDegrees((Math.atan2(b, a) * 180) / Math.PI)
  return {
    space: 'oklch',
    l: clampedL,
    c: c < 1e-7 ? 0 : c,
    h,
    alpha: Math.min(1, Math.max(0, alpha)),
  }
}

export function hexToOklch(hex: string, alpha = 1): AuthoredOklchColor {
  return encodedSrgbToOklch(hexToEncodedRgb(hex), alpha)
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
 * and hue path, handling powerless neutral hues without fabricating reddish drift (CDF12-A15, C13-07).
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
 * Linear-light premultiplied source-over compositing (CDF 1.2 §6.1, C13-07):
 *   outPremul = sourcePremul + backdropPremul * (1 - sourceAlpha)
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
 * Fast linear-RGB premultiplied source-over directly in linear-light space (C13-07).
 */
export function compositeLinearRgb(
  sourceLinear: LinearRgb,
  sourceAlpha: number,
  backdropLinear: LinearRgb,
  backdropAlpha = 1,
): { linearRgb: LinearRgb; alpha: number } {
  const sa = Math.min(1, Math.max(0, sourceAlpha))
  const ba = Math.min(1, Math.max(0, backdropAlpha))
  const outAlpha = sa + ba * (1 - sa)
  if (outAlpha <= 0) {
    return { linearRgb: [0, 0, 0], alpha: 0 }
  }
  return {
    linearRgb: [
      (sourceLinear[0] * sa + backdropLinear[0] * ba * (1 - sa)) / outAlpha,
      (sourceLinear[1] * sa + backdropLinear[1] * ba * (1 - sa)) / outAlpha,
      (sourceLinear[2] * sa + backdropLinear[2] * ba * (1 - sa)) / outAlpha,
    ],
    alpha: outAlpha,
  }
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

export function relativeLuminanceLinear([r, g, b]: LinearRgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function relativeLuminanceSrgb(rgb: EncodedRgb): number {
  const r = srgbEncodedChannelToLinear(rgb[0])
  const g = srgbEncodedChannelToLinear(rgb[1])
  const b = srgbEncodedChannelToLinear(rgb[2])
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatioLuminance(la: number, lb: number): number {
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

export function contrastRatioSrgb(a: EncodedRgb, b: EncodedRgb): number {
  return contrastRatioLuminance(
    relativeLuminanceSrgb(a),
    relativeLuminanceSrgb(b),
  )
}

export function linearContrastRatio(a: LinearRgb, b: LinearRgb): number {
  return contrastRatioLuminance(
    relativeLuminanceLinear(a),
    relativeLuminanceLinear(b),
  )
}

export function quantizeEncodedRgb8([r, g, b]: EncodedRgb): EncodedRgb {
  return [
    Math.round(Math.min(1, Math.max(0, r)) * 255) / 255,
    Math.round(Math.min(1, Math.max(0, g)) * 255) / 255,
    Math.round(Math.min(1, Math.max(0, b)) * 255) / 255,
  ]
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

/**
 * Linear-light surface contrast compensation solver (C13-08):
 * - For dark ink on lighter ground (`direction: 'lighten'`):
 *     T = K * (F + 0.05) - 0.05
 *     If B >= T, required repair is 0 (clamped up to `minAlpha`).
 *     Else if V > B, solve alpha = (T - B) / (V - B).
 * - For light ink on darker ground (`direction: 'darken'`):
 *     T = (F + 0.05) / K - 0.05
 *     If B <= T, required repair is 0 (clamped up to `minAlpha`).
 *     Else if V < B, solve alpha = (B - T) / (B - V) = (T - B) / (V - B).
 * Rejects wrong-direction or zero-denominator repairs, composites in linear light,
 * quantizes to 8-bit sRGB, and recomputes actual final contrast without rounding up.
 */
export type LocalContrastRepairResult = {
  direction: 'lighten' | 'darken'
  targetBackgroundLuminance: number
  requiredAlpha: number
  appliedAlpha: number
  infeasible: boolean
  fallbackActive: boolean
  fallbackReason?: string
  finalEncodedSrgb: EncodedRgb
  finalLuminance: number
  finalContrastRatio: number
  passesMinimum: boolean
  passesTarget: boolean
}

/** Linear luminance boundary shared by the CPU solver and live pane shader. */
export function contrastBoundary(ink: number, target: number) {
  return ink <= 0.18 ? target * (ink + 0.05) - 0.05 : (ink + 0.05) / target - 0.05
}

export function computeLocalContrastRepair(params: {
  foregroundEncodedSrgb: EncodedRgb
  backdropEncodedSrgb: EncodedRgb
  veilEncodedSrgb: EncodedRgb
  targetContrast?: number
  minimumContrast?: number
  minAlpha?: number
}): LocalContrastRepairResult {
  const F = relativeLuminanceSrgb(params.foregroundEncodedSrgb)
  const B = relativeLuminanceSrgb(params.backdropEncodedSrgb)
  const V = relativeLuminanceSrgb(params.veilEncodedSrgb)
  const K = params.targetContrast ?? 7
  const minK = params.minimumContrast ?? 4.5
  const minAlpha = Math.min(1, Math.max(0, params.minAlpha ?? 0))

  // Dark foreground uses a lighter veil; light foreground uses a darker veil.
  const direction: 'lighten' | 'darken' = F <= 0.18 ? 'lighten' : 'darken'
  const T =
    contrastBoundary(F, K)

  let requiredAlpha = 0
  let infeasible = false
  let fallbackReason: string | undefined

  if (direction === 'lighten') {
    if (T > 1) {
      infeasible = true
      requiredAlpha = 1
      fallbackReason =
        'Requested contrast target exceeds white luminance ceiling for this ink; using scoped opaque veil.'
    } else if (B >= T) {
      requiredAlpha = 0
    } else if (V <= B + 1e-6) {
      infeasible = true
      requiredAlpha = 1
      fallbackReason =
        'Veil is not lighter than the local backdrop; wrong-direction or zero-denominator repair refused.'
    } else {
      requiredAlpha = (T - B) / (V - B)
      if (requiredAlpha > 1) {
        infeasible = true
        fallbackReason =
          'Required veil exceeds full opacity; engaging scoped opaque surface protection.'
      }
    }
  } else {
    if (T < 0) {
      infeasible = true
      requiredAlpha = 1
      fallbackReason =
        'Requested contrast target requires luminance below black for this ink; using scoped opaque veil.'
    } else if (B <= T) {
      requiredAlpha = 0
    } else if (V >= B - 1e-6) {
      infeasible = true
      requiredAlpha = 1
      fallbackReason =
        'Veil is not darker than the local backdrop; wrong-direction or zero-denominator repair refused.'
    } else {
      requiredAlpha = (B - T) / (B - V)
      if (requiredAlpha > 1) {
        infeasible = true
        fallbackReason =
          'Required dark veil exceeds full opacity; engaging scoped opaque surface protection.'
      }
    }
  }

  let appliedAlpha = infeasible
    ? 1
    : Math.min(1, Math.max(minAlpha, requiredAlpha))

  // Composite in linear light, quantize to 8-bit sRGB, and recompute actual contrast.
  let composited = quantizeEncodedRgb8(
    compositeLinearPremultiplied(
      params.veilEncodedSrgb,
      appliedAlpha,
      params.backdropEncodedSrgb,
    ).encodedSrgb,
  )
  let finalLum = relativeLuminanceSrgb(composited)
  let finalCR = contrastRatioLuminance(F, finalLum)

  // If 8-bit quantization nudged a borderline pixel just below minimumContrast, step alpha up slightly.
  if (!infeasible && finalCR < minK && appliedAlpha < 1) {
    const bumped = Math.min(1, appliedAlpha + 0.015)
    const retry = quantizeEncodedRgb8(
      compositeLinearPremultiplied(
        params.veilEncodedSrgb,
        bumped,
        params.backdropEncodedSrgb,
      ).encodedSrgb,
    )
    const retryLum = relativeLuminanceSrgb(retry)
    const retryCR = contrastRatioLuminance(F, retryLum)
    if (retryCR > finalCR) {
      appliedAlpha = bumped
      composited = retry
      finalLum = retryLum
      finalCR = retryCR
    }
  }

  return {
    direction,
    targetBackgroundLuminance: T,
    requiredAlpha,
    appliedAlpha,
    infeasible,
    fallbackActive: infeasible,
    fallbackReason,
    finalEncodedSrgb: composited,
    finalLuminance: finalLum,
    finalContrastRatio: finalCR,
    passesMinimum: finalCR >= minK,
    passesTarget: finalCR >= K,
  }
}

/**
 * Hysteresis controller for accessibility veil protection (C13-08):
 * Increases protection immediately (0 ms) when contrast would drop toward a hard boundary,
 * and eases excess protection away gradually only once the target has cleared a hysteresis margin.
 */
export function stepAdaptiveVeilHysteresis(params: {
  previousAlpha: number
  targetAlpha: number
  hardMinimumAlpha: number
  releaseHysteresis?: number
  relaxFactor?: number
}): number {
  const {
    previousAlpha,
    targetAlpha,
    hardMinimumAlpha,
    releaseHysteresis = 0.02,
    relaxFactor = 0.35,
  } = params
  // Immediate protection whenever more veil is required or hard minimum rises.
  const floor = Math.max(targetAlpha, hardMinimumAlpha)
  if (floor >= previousAlpha) {
    return Math.min(1, Math.max(0, floor))
  }
  // Hold within hysteresis band to avoid shimmer on subtle backdrop changes.
  if (previousAlpha - floor <= releaseHysteresis) {
    return previousAlpha
  }
  const eased = previousAlpha - (previousAlpha - floor) * relaxFactor
  return Math.abs(eased - floor) < 0.004 ? floor : eased
}

export type ContrastVeil2DInput = {
  cols: number
  rows: number
  foregroundEncodedSrgb: EncodedRgb
  veilEncodedSrgb: EncodedRgb
  targetContrast?: number
  minimumContrast?: number
  minAlpha: number
  maxAlpha?: number
  previousAlphas?: Float32Array | readonly number[]
  smoothingSigmaCells?: number
  dilationRadiusCells?: number
  sampleBackdropAt: (
    uSurface: number,
    vSurface: number,
    col: number,
    row: number,
  ) => EncodedRgb
}

export type ContrastVeil2DResult = {
  cols: number
  rows: number
  requiredAlphas: Float32Array
  smoothedAlphas: Float32Array
  appliedAlphas: Float32Array
  minAppliedAlpha: number
  maxAppliedAlpha: number
  meanAppliedAlpha: number
  worstPostRepairContrast: number
  isUniform: boolean
}

/**
 * Continuous two-dimensional spatial optical contrast compensation solver (C13-07, C13-08):
 * 1. Samples the 2D local backdrop at `(col, row)` over `[0, 1]^2` and solves exact linear-light
 *    per-cell required alpha `alpha_req(x, y)`.
 * 2. Applies 2D Chebyshev max-dilation of radius `dilationRadiusCells` so bright/clashing edges
 *    never bleed under adjacent glyph strokes.
 * 3. Applies separable 2D Gaussian convolution (`sigma = smoothingSigmaCells`, clamped edges).
 * 4. Enforces a monotone contrast-preserving clamp `max(alpha_req, alpha_gauss)` so spatial
 *    smoothing never reduces protection below any cell's contrast floor while smoothly tapering
 *    in both X and Y into safe regions.
 * 5. Applies per-cell temporal hysteresis (`stepAdaptiveVeilHysteresis`) when `previousAlphas`
 *    is supplied, preserving immediate protection and steady-state contrast targets.
 */
export function compute2dContrastVeilGrid(
  input: ContrastVeil2DInput,
): ContrastVeil2DResult {
  const cols = Math.max(2, Math.min(64, Math.round(input.cols)))
  const rows = Math.max(2, Math.min(64, Math.round(input.rows)))
  const count = cols * rows
  const targetContrast = input.targetContrast ?? 7
  const minimumContrast = input.minimumContrast ?? 4.5
  const minAlpha = Math.min(1, Math.max(0, input.minAlpha))
  const maxAlpha = Math.min(1, Math.max(minAlpha, input.maxAlpha ?? 0.94))
  const sigma = Math.max(0, input.smoothingSigmaCells ?? 1.15)
  const dilationRadius = Math.max(
    0,
    Math.min(4, Math.round(input.dilationRadiusCells ?? 1)),
  )

  const fgLin: LinearRgb = [
    srgbEncodedChannelToLinear(input.foregroundEncodedSrgb[0]),
    srgbEncodedChannelToLinear(input.foregroundEncodedSrgb[1]),
    srgbEncodedChannelToLinear(input.foregroundEncodedSrgb[2]),
  ]

  const requiredAlphas = new Float32Array(count)
  const backdrops: EncodedRgb[] = new Array<EncodedRgb>(count)

  for (let row = 0; row < rows; row++) {
    const vSurface = rows === 1 ? 0.5 : row / (rows - 1)
    const rowOffset = row * cols
    for (let col = 0; col < cols; col++) {
      const uSurface = cols === 1 ? 0.5 : col / (cols - 1)
      const idx = rowOffset + col
      const backdrop = input.sampleBackdropAt(uSurface, vSurface, col, row)
      backdrops[idx] = backdrop
      const repair = computeLocalContrastRepair({
        foregroundEncodedSrgb: input.foregroundEncodedSrgb,
        backdropEncodedSrgb: backdrop,
        veilEncodedSrgb: input.veilEncodedSrgb,
        targetContrast,
        minimumContrast,
        minAlpha,
      })
      let req = Math.min(maxAlpha, Math.max(minAlpha, repair.appliedAlpha))
      // Protect against Float32 downward rounding on borderline target-contrast cells.
      if (!repair.infeasible && repair.requiredAlpha > minAlpha && req < maxAlpha) {
        const rounded = Math.fround(req)
        const comp = compositeLinearPremultiplied(
          input.veilEncodedSrgb,
          rounded,
          backdrop,
        )
        if (linearContrastRatio(fgLin, comp.linearSrgb) < targetContrast) {
          req = Math.min(maxAlpha, req + 1e-4)
        }
      }
      requiredAlphas[idx] = req
    }
  }

  // Step 2: Separable 2D Chebyshev max-dilation of radius `dilationRadius`
  let dilated: Float32Array
  if (dilationRadius > 0) {
    const dilH = new Float32Array(count)
    for (let row = 0; row < rows; row++) {
      const rowOffset = row * cols
      for (let col = 0; col < cols; col++) {
        let best = requiredAlphas[rowOffset + col] ?? minAlpha
        const cStart = Math.max(0, col - dilationRadius)
        const cEnd = Math.min(cols - 1, col + dilationRadius)
        for (let cc = cStart; cc <= cEnd; cc++) {
          const val = requiredAlphas[rowOffset + cc] ?? minAlpha
          if (val > best) best = val
        }
        dilH[rowOffset + col] = best
      }
    }
    dilated = new Float32Array(count)
    for (let row = 0; row < rows; row++) {
      const rStart = Math.max(0, row - dilationRadius)
      const rEnd = Math.min(rows - 1, row + dilationRadius)
      for (let col = 0; col < cols; col++) {
        let best = dilH[row * cols + col] ?? minAlpha
        for (let rr = rStart; rr <= rEnd; rr++) {
          const val = dilH[rr * cols + col] ?? minAlpha
          if (val > best) best = val
        }
        dilated[row * cols + col] = best
      }
    }
  } else {
    dilated = requiredAlphas
  }

  // Step 3: Separable 2D Gaussian convolution with clamped-edge boundaries
  let gauss: Float32Array
  if (sigma > 1e-4) {
    const radius = Math.max(1, Math.ceil(2.5 * sigma))
    const kLen = 2 * radius + 1
    const kernel = new Float64Array(kLen)
    const invTwoSigmaSq = 1 / (2 * sigma * sigma)
    let sum = 0
    for (let d = -radius; d <= radius; d++) {
      const w = Math.exp(-(d * d) * invTwoSigmaSq)
      kernel[d + radius] = w
      sum += w
    }
    for (let i = 0; i < kLen; i++) {
      kernel[i] = (kernel[i] ?? 0) / sum
    }

    const temp = new Float32Array(count)
    for (let row = 0; row < rows; row++) {
      const rowOffset = row * cols
      for (let col = 0; col < cols; col++) {
        let acc = 0
        for (let d = -radius; d <= radius; d++) {
          const cc = col + d < 0 ? 0 : col + d >= cols ? cols - 1 : col + d
          acc += (dilated[rowOffset + cc] ?? minAlpha) * (kernel[d + radius] ?? 0)
        }
        temp[rowOffset + col] = acc
      }
    }

    gauss = new Float32Array(count)
    for (let row = 0; row < rows; row++) {
      const rowOffset = row * cols
      for (let col = 0; col < cols; col++) {
        let acc = 0
        for (let d = -radius; d <= radius; d++) {
          const rr = row + d < 0 ? 0 : row + d >= rows ? rows - 1 : row + d
          acc += (temp[rr * cols + col] ?? minAlpha) * (kernel[d + radius] ?? 0)
        }
        gauss[rowOffset + col] = acc
      }
    }
  } else {
    gauss = dilated
  }

  // Step 4: Monotone contrast-preserving clamp (`smoothed >= required` everywhere)
  const smoothedAlphas = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const req = requiredAlphas[i] ?? minAlpha
    const sm = gauss[i] ?? minAlpha
    smoothedAlphas[i] = Math.min(maxAlpha, Math.max(req, sm))
  }

  // Step 5: Per-cell temporal hysteresis when `previousAlphas` length matches
  const appliedAlphas = new Float32Array(count)
  const hasPrev =
    input.previousAlphas !== undefined && input.previousAlphas.length === count

  if (!hasPrev) {
    appliedAlphas.set(smoothedAlphas)
  } else {
    const prevArr = input.previousAlphas!
    for (let i = 0; i < count; i++) {
      const req = requiredAlphas[i] ?? minAlpha
      const target = smoothedAlphas[i] ?? req
      const prev = Math.min(maxAlpha, Math.max(minAlpha, prevArr[i] ?? minAlpha))
      const hyst = stepAdaptiveVeilHysteresis({
        previousAlpha: prev,
        targetAlpha: target,
        hardMinimumAlpha: req,
      })
      let applied = Math.min(maxAlpha, Math.max(minAlpha, hyst))
      if (applied < req) {
        const comp = compositeLinearPremultiplied(
          input.veilEncodedSrgb,
          applied,
          backdrops[i]!,
        )
        const cr = linearContrastRatio(fgLin, comp.linearSrgb)
        if (cr < minimumContrast || cr < targetContrast - 0.15) {
          applied = req
        }
      }
      appliedAlphas[i] = Math.max(req, applied)
    }
  }

  // Step 6: Compute summary statistics and exact worst post-repair linear contrast
  let minAppliedAlpha = Number.POSITIVE_INFINITY
  let maxAppliedAlpha = Number.NEGATIVE_INFINITY
  let sumApplied = 0
  let worstPostRepairContrast = Number.POSITIVE_INFINITY

  for (let i = 0; i < count; i++) {
    const a = appliedAlphas[i] ?? minAlpha
    if (a < minAppliedAlpha) minAppliedAlpha = a
    if (a > maxAppliedAlpha) maxAppliedAlpha = a
    sumApplied += a

    const comp = compositeLinearPremultiplied(
      input.veilEncodedSrgb,
      a,
      backdrops[i]!,
    )
    const cr = linearContrastRatio(fgLin, comp.linearSrgb)
    if (cr < worstPostRepairContrast) {
      worstPostRepairContrast = cr
    }
  }

  return {
    cols,
    rows,
    requiredAlphas,
    smoothedAlphas,
    appliedAlphas,
    minAppliedAlpha,
    maxAppliedAlpha,
    meanAppliedAlpha: sumApplied / count,
    worstPostRepairContrast,
    isUniform: maxAppliedAlpha - minAppliedAlpha < 0.004,
  }
}

export type CornerCurveKind =
  | 'circular-rounded'
  | 'continuous-squircle'
  | 'capsule'

export type CornerShapeKind = 'square' | 'round' | 'squircle'

export type PerCornerRadii = {
  topLeft: number
  topRight: number
  bottomRight: number
  bottomLeft: number
}

export type CornerRecipe = {
  shape: CornerShapeKind
  /** Logical requested radius in CSS px (0 when shape === 'square'). */
  radiusPx: number
  /** Superellipse exponent n: 2 for round, 4 for default squircle (C13-09). */
  exponent: number
  perCorner?: Partial<PerCornerRadii>
}

export function cornerShapeToExponent(
  shape: CornerShapeKind,
  customExponent?: number,
): number {
  if (shape === 'square') return 2
  if (shape === 'round') return 2
  if (
    customExponent !== undefined &&
    Number.isFinite(customExponent) &&
    customExponent >= 2
  ) {
    return Math.min(12, customExponent)
  }
  return 4
}

export function cornerCurveToShape(curve: CornerCurveKind): CornerShapeKind {
  return curve === 'circular-rounded' ? 'round' : 'squircle'
}

export function cornerShapeToCurve(shape: CornerShapeKind): CornerCurveKind {
  return shape === 'squircle' ? 'continuous-squircle' : 'circular-rounded'
}

/**
 * Fits requested corner radii proportionally to available box edges per CSS Backgrounds
 * & Borders corner-overlap rules and C13-09 ("Fit adjacent radii proportionally to the
 * available edges... Show requested and effective values when limited by size").
 */
export function resolveEffectiveCornerGeometry(
  widthPx: number,
  heightPx: number,
  recipe: CornerRecipe,
): {
  shape: CornerShapeKind
  exponent: number
  requestedRadiiPx: PerCornerRadii
  effectiveRadiiPx: PerCornerRadii
  scaleFactor: number
  clampedBySize: boolean
} {
  const w = Math.max(0, widthPx)
  const h = Math.max(0, heightPx)
  const baseR = recipe.shape === 'square' ? 0 : Math.max(0, recipe.radiusPx)
  const req: PerCornerRadii = {
    topLeft:
      recipe.shape === 'square'
        ? 0
        : Math.max(0, recipe.perCorner?.topLeft ?? baseR),
    topRight:
      recipe.shape === 'square'
        ? 0
        : Math.max(0, recipe.perCorner?.topRight ?? baseR),
    bottomRight:
      recipe.shape === 'square'
        ? 0
        : Math.max(0, recipe.perCorner?.bottomRight ?? baseR),
    bottomLeft:
      recipe.shape === 'square'
        ? 0
        : Math.max(0, recipe.perCorner?.bottomLeft ?? baseR),
  }

  const ratios: number[] = [1]
  if (req.topLeft + req.topRight > 0) ratios.push(w / (req.topLeft + req.topRight))
  if (req.bottomLeft + req.bottomRight > 0)
    ratios.push(w / (req.bottomLeft + req.bottomRight))
  if (req.topLeft + req.bottomLeft > 0)
    ratios.push(h / (req.topLeft + req.bottomLeft))
  if (req.topRight + req.bottomRight > 0)
    ratios.push(h / (req.topRight + req.bottomRight))

  const scale = Math.max(0, Math.min(...ratios))
  const clamped = scale < 1 - 1e-6
  return {
    shape: recipe.shape,
    exponent: cornerShapeToExponent(recipe.shape, recipe.exponent),
    requestedRadiiPx: req,
    effectiveRadiiPx: {
      topLeft: req.topLeft * scale,
      topRight: req.topRight * scale,
      bottomRight: req.bottomRight * scale,
      bottomLeft: req.bottomLeft * scale,
    },
    scaleFactor: scale,
    clampedBySize: clamped,
  }
}

/**
 * Generates an exact SVG path `M ... Z` for a rectangle of `widthPx × heightPx`
 * whose four corner quadrants each satisfy `|x/r|^n + |y/r|^n = 1` (C13-09).
 * Used for `clip-path: path(...)`, SVG border/focus strokes, and silhouette probes
 * in browsers lacking native `corner-shape: squircle` (Firefox, Safari).
 */
export function buildSuperellipseBoxSvgPath(
  widthPx: number,
  heightPx: number,
  recipe: CornerRecipe,
  insetPx = 0,
  stepsPerCorner = 24,
): string {
  const inset = Math.max(0, insetPx)
  const w = Math.max(0, widthPx - 2 * inset)
  const h = Math.max(0, heightPx - 2 * inset)
  if (w <= 0 || h <= 0) return 'M 0 0 Z'

  const resolved = resolveEffectiveCornerGeometry(widthPx, heightPx, recipe)
  const n = resolved.exponent
  const curve: CornerCurveKind =
    resolved.shape === 'squircle' ? 'continuous-squircle' : 'circular-rounded'

  const insetCorner = (outerR: number) =>
    inset <= 0
      ? outerR
      : concentricCornerInset({
          curve,
          outerRadiusPx: outerR,
          insetPx: inset,
          exponent: n,
        }).innerRadiusPx

  const innerRecipe: CornerRecipe = {
    shape: resolved.shape,
    radiusPx: insetCorner(recipe.radiusPx),
    exponent: n,
    perCorner: {
      topLeft: insetCorner(resolved.effectiveRadiiPx.topLeft),
      topRight: insetCorner(resolved.effectiveRadiiPx.topRight),
      bottomRight: insetCorner(resolved.effectiveRadiiPx.bottomRight),
      bottomLeft: insetCorner(resolved.effectiveRadiiPx.bottomLeft),
    },
  }
  const inner = resolveEffectiveCornerGeometry(w, h, innerRecipe).effectiveRadiiPx
  const ox = inset
  const oy = inset
  const fmt = (v: number) => Number(v.toFixed(3)).toString()
  const cmds: string[] = []

  // Clockwise from top edge start (ox + rTL, oy)
  cmds.push(`M ${fmt(ox + inner.topLeft)} ${fmt(oy)}`)
  cmds.push(`L ${fmt(ox + w - inner.topRight)} ${fmt(oy)}`)

  // Top-right quadrant: center (ox + w - rTR, oy + rTR), angle from -pi/2 to 0 -> u from 0 to 1
  if (inner.topRight > 0) {
    const r = inner.topRight
    const cx = ox + w - r
    const cy = oy + r
    for (let i = 1; i <= stepsPerCorner; i++) {
      const theta = (Math.PI * 0.5 * i) / stepsPerCorner
      const dx = r * Math.pow(Math.sin(theta), 2 / n)
      const dy = -r * Math.pow(Math.cos(theta), 2 / n)
      cmds.push(`L ${fmt(cx + dx)} ${fmt(cy + dy)}`)
    }
  }

  cmds.push(`L ${fmt(ox + w)} ${fmt(oy + h - inner.bottomRight)}`)

  // Bottom-right quadrant: center (ox + w - rBR, oy + h - rBR)
  if (inner.bottomRight > 0) {
    const r = inner.bottomRight
    const cx = ox + w - r
    const cy = oy + h - r
    for (let i = 1; i <= stepsPerCorner; i++) {
      const theta = (Math.PI * 0.5 * i) / stepsPerCorner
      const dx = r * Math.pow(Math.cos(theta), 2 / n)
      const dy = r * Math.pow(Math.sin(theta), 2 / n)
      cmds.push(`L ${fmt(cx + dx)} ${fmt(cy + dy)}`)
    }
  }

  cmds.push(`L ${fmt(ox + inner.bottomLeft)} ${fmt(oy + h)}`)

  // Bottom-left quadrant: center (ox + rBL, oy + h - rBL)
  if (inner.bottomLeft > 0) {
    const r = inner.bottomLeft
    const cx = ox + r
    const cy = oy + h - r
    for (let i = 1; i <= stepsPerCorner; i++) {
      const theta = (Math.PI * 0.5 * i) / stepsPerCorner
      const dx = -r * Math.pow(Math.sin(theta), 2 / n)
      const dy = r * Math.pow(Math.cos(theta), 2 / n)
      cmds.push(`L ${fmt(cx + dx)} ${fmt(cy + dy)}`)
    }
  }

  cmds.push(`L ${fmt(ox)} ${fmt(oy + inner.topLeft)}`)

  // Top-left quadrant: center (ox + rTL, oy + rTL)
  if (inner.topLeft > 0) {
    const r = inner.topLeft
    const cx = ox + r
    const cy = oy + r
    for (let i = 1; i <= stepsPerCorner; i++) {
      const theta = (Math.PI * 0.5 * i) / stepsPerCorner
      const dx = -r * Math.pow(Math.cos(theta), 2 / n)
      const dy = -r * Math.pow(Math.sin(theta), 2 / n)
      cmds.push(`L ${fmt(cx + dx)} ${fmt(cy + dy)}`)
    }
  }

  cmds.push('Z')
  return cmds.join(' ')
}

/**
 * Exact hit-test predicate for pointer events against a superellipse corner box (C13-09).
 */
export function pointInCornerContour(
  x: number,
  y: number,
  widthPx: number,
  heightPx: number,
  recipe: CornerRecipe,
): boolean {
  if (x < 0 || y < 0 || x > widthPx || y > heightPx) return false
  const { effectiveRadiiPx: r, exponent: n } = resolveEffectiveCornerGeometry(
    widthPx,
    heightPx,
    recipe,
  )
  if (r.topLeft > 0 && x < r.topLeft && y < r.topLeft) {
    const dx = (r.topLeft - x) / r.topLeft
    const dy = (r.topLeft - y) / r.topLeft
    return Math.pow(dx, n) + Math.pow(dy, n) <= 1
  }
  if (r.topRight > 0 && x > widthPx - r.topRight && y < r.topRight) {
    const dx = (x - (widthPx - r.topRight)) / r.topRight
    const dy = (r.topRight - y) / r.topRight
    return Math.pow(dx, n) + Math.pow(dy, n) <= 1
  }
  if (
    r.bottomRight > 0 &&
    x > widthPx - r.bottomRight &&
    y > heightPx - r.bottomRight
  ) {
    const dx = (x - (widthPx - r.bottomRight)) / r.bottomRight
    const dy = (y - (heightPx - r.bottomRight)) / r.bottomRight
    return Math.pow(dx, n) + Math.pow(dy, n) <= 1
  }
  if (r.bottomLeft > 0 && x < r.bottomLeft && y > heightPx - r.bottomLeft) {
    const dx = (r.bottomLeft - x) / r.bottomLeft
    const dy = (y - (heightPx - r.bottomLeft)) / r.bottomLeft
    return Math.pow(dx, n) + Math.pow(dy, n) <= 1
  }
  return true
}

/**
 * Computes the true supremum Euclidean error across `[0, pi/2]` between the exact inward
 * normal offset of an outer superellipse corner `(outer, n)` shifted inward by `inset`
 * and an inset superellipse box `[inset, inset]` with fitted corner radius `inner`.
 */
export function superellipseInsetMaxError(
  outer: number,
  inset: number,
  inner: number,
  n: number,
): number {
  const samples = 256
  const arcSteps = 512
  const ptsX: number[] = []
  const ptsY: number[] = []
  if (inner > 0) {
    for (let s = 0; s <= arcSteps; s++) {
      const phi = (Math.PI * 0.5 * s) / arcSteps
      ptsX.push(inset + inner * (1 - Math.pow(Math.cos(phi), 2 / n)))
      ptsY.push(inset + inner * (1 - Math.pow(Math.sin(phi), 2 / n)))
    }
  } else {
    ptsX.push(inset)
    ptsY.push(inset)
  }

  // Exploit x/y symmetry: evaluate [0, pi/4] since both curves are symmetric across y = x.
  const halfSamples = samples >> 1
  let maxErr = 0
  for (let i = 0; i <= halfSamples; i++) {
    const theta = (Math.PI * 0.5 * i) / samples
    const c = Math.cos(theta)
    const s = Math.sin(theta)
    const x = outer * (1 - Math.pow(c, 2 / n))
    const y = outer * (1 - Math.pow(s, 2 / n))
    let nx: number
    let ny: number
    if (i === 0) {
      nx = 1
      ny = 0
    } else {
      const ux = Math.pow(s, 2 / n - 1) * c
      const uy = Math.pow(c, 2 / n - 1) * s
      const len = Math.hypot(ux, uy)
      nx = ux / len
      ny = uy / len
    }
    const px = x + inset * nx
    const py = y + inset * ny
    // Exact analytical projection onto the two straight rays x = inset (y >= inset + inner)
    // and y = inset (x >= inset + inner), avoiding discrete sampling ripples.
    let bestSq = Number.POSITIVE_INFINITY
    if (py >= inset + inner) {
      const dx = px - inset
      bestSq = Math.min(bestSq, dx * dx)
    }
    if (px >= inset + inner) {
      const dy = py - inset
      bestSq = Math.min(bestSq, dy * dy)
    }
    for (let j = 0; j < ptsX.length; j++) {
      const dx = px - (ptsX[j] ?? 0)
      const dy = py - (ptsY[j] ?? 0)
      const dSq = dx * dx + dy * dy
      if (dSq < bestSq) bestSq = dSq
    }
    const err = Math.sqrt(bestSq)
    if (err > maxErr) maxErr = err
  }
  const k = 1 - Math.pow(2, -1 / n)
  const diagErr = Math.abs(Math.SQRT2 * (inset + (inner - outer) * k) - inset)
  return Math.max(maxErr, diagErr)
}

/**
 * Honest concentric inset radius for circular and superellipse corners (CDF12-R21, C13-09).
 * - Preserves exact zero-inset identity (`inset === 0` => `inner === outer`, `error === 0`).
 * - Circular (`n = 2`) uses exact parallel offset `max(0, outer - inset)`.
 * - Squircle (`n = 4` or custom `exponent`) solves minimax Hausdorff fit against the true
 *   inward normal-offset curve over `[0, pi/2]` and reports the verified upper bound.
 */
export function concentricCornerInset(params: {
  curve: CornerCurveKind
  outerRadiusPx: number
  insetPx: number
  boxHeightPx?: number
  exponent?: number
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
  if (outer === 0) {
    return {
      innerRadiusPx: 0,
      opticalContentInsetPx: Math.ceil(inset),
      maxApproximationErrorPx: 0,
    }
  }
  if (params.curve === 'circular-rounded') {
    const inner = inset === 0 ? outer : Math.max(0, outer - inset)
    const clearance = outer * (1 - Math.SQRT1_2)
    return {
      innerRadiusPx: inner,
      opticalContentInsetPx: Math.ceil(inset + clearance * 0.5),
      maxApproximationErrorPx: 0,
    }
  }

  const n =
    params.exponent !== undefined &&
    Number.isFinite(params.exponent) &&
    params.exponent >= 2
      ? params.exponent
      : 4
  const k = 1 - Math.pow(2, -1 / n)
  if (inset === 0) {
    return {
      innerRadiusPx: outer,
      opticalContentInsetPx: Math.ceil(outer * k),
      maxApproximationErrorPx: 0,
    }
  }
  if (inset >= outer) {
    const trueErr = superellipseInsetMaxError(outer, inset, 0, n)
    return {
      innerRadiusPx: 0,
      opticalContentInsetPx: Math.ceil(inset + outer * k),
      maxApproximationErrorPx: Math.ceil(trueErr * 10000) / 10000,
    }
  }

  // Coarse 24-point bracket scan over [0, outer] + golden-section refinement around global minimum.
  const coarseSteps = 24
  let bestIdx = 0
  let bestCoarseErr = Number.POSITIVE_INFINITY
  for (let s = 0; s <= coarseSteps; s++) {
    const candidate = (outer * s) / coarseSteps
    const err = superellipseInsetMaxError(outer, inset, candidate, n)
    if (err < bestCoarseErr) {
      bestCoarseErr = err
      bestIdx = s
    }
  }
  let lo = (outer * Math.max(0, bestIdx - 1)) / coarseSteps
  let hi = (outer * Math.min(coarseSteps, bestIdx + 1)) / coarseSteps
  const gr = (Math.sqrt(5) - 1) * 0.5
  for (let iter = 0; iter < 28; iter++) {
    const m1 = hi - gr * (hi - lo)
    const m2 = lo + gr * (hi - lo)
    if (
      superellipseInsetMaxError(outer, inset, m1, n) <
      superellipseInsetMaxError(outer, inset, m2, n)
    ) {
      hi = m2
    } else {
      lo = m1
    }
  }
  const fittedInner = Number(((lo + hi) * 0.5).toFixed(4))
  const trueErr = superellipseInsetMaxError(outer, inset, fittedInner, n)
  const claimed = Math.ceil(trueErr * 10000) / 10000

  return {
    innerRadiusPx: fittedInner,
    opticalContentInsetPx: Math.ceil(inset + outer * k),
    maxApproximationErrorPx: claimed,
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
  grainAlpha: number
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
    grainAlpha: 0,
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
    grainAlpha: 0.04,
    elevationLayer: 1,
    fallbackMaterialId: 'flat',
  },
  // Distinct frosted matte backdrop without WebGL bevel refraction (C13-02, §2 row 6).
  glass: {
    id: 'glass',
    capability: 'frosted-backdrop',
    fillAlpha: 0.86,
    blurCssPx: 18,
    refractionDisplacementPx: 0,
    edgeSheenAlpha: 0.02,
    borderAlpha: 0.16,
    grainAlpha: 0,
    elevationLayer: 2,
    fallbackMaterialId: 'flat',
  },
  // Distinct WebGL refractive liquid glass with curved rim refraction and specular contour.
  liquid: {
    id: 'liquid',
    capability: 'refractive-glass',
    fillAlpha: 0.72,
    blurCssPx: 14,
    refractionDisplacementPx: 8,
    edgeSheenAlpha: 0.08,
    borderAlpha: 0.2,
    grainAlpha: 0,
    elevationLayer: 2,
    fallbackMaterialId: 'flat',
  },
}
