// SOURCING: SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §5 (C13-07: One background description for every renderer)
// and Modern Web Guidance (`visual-effects`, `color`):
// - Authored light/dark field in normalized sheet coordinates (u, v) in [0, 1]^2.
// - Retains exact 8-stop vertical curve for migrated `legacy-vertical` themes.
// - Perceptual OKLab stop interpolation, conservative chroma-bisect gamut mapping, and
//   premultiplied linear-light compositing for overlapping radial fields.
// - Single shared evaluation/sampling function consumed identically by CSS/sheet canvas,
//   Liquid Glass WebGL renderer, floating chrome, and portaled menus.

import {
  compositeLinearRgb,
  encodedRgbToHex,
  hexToEncodedRgb,
  hexToOklch,
  interpolateOklch,
  linearChannelToSrgbEncoded,
  projectOklchColor,
  relativeLuminanceLinear,
  srgbEncodedChannelToLinear,
} from './color-material'
import type {
  AuthoredOklchColor,
  EncodedRgb,
  LinearRgb,
} from './color-material'

export const THEME_FIELD_SCHEMA = 'theorem.cdf-field/1.3' as const

export type ThemeFieldKind =
  | 'solid'
  | 'legacy-vertical'
  | 'multistop-linear'
  | 'layered'

export type ThemeFieldInterpolationSpace = 'oklab' | 'srgb' | 'linear-srgb'

export type ThemeFieldStop = {
  /** Normalized position along the gradient axis in [0, 1]. */
  position: number
  /** 6-digit sRGB hex (`#rrggbb`) or authored OKLCH color. */
  color: string | AuthoredOklchColor
  /** Optional stop opacity in [0, 1] (distinct from lightness). */
  opacity?: number
}

export type ThemeFieldRadialFalloff = 'smooth' | 'gaussian' | 'quadratic'

export type ThemeFieldRadialLobe = {
  id: string
  label?: string
  /** Normalized horizontal center in sheet coordinates (0 = left, 1 = right). */
  centerX: number
  /** Normalized vertical center in sheet coordinates (0 = top, 1 = bottom). */
  centerY: number
  /** Normalized horizontal radius (> 0, relative to sheet width). */
  radiusX: number
  /** Normalized vertical radius (> 0, relative to sheet height). */
  radiusY: number
  falloff: ThemeFieldRadialFalloff
  color: string | AuthoredOklchColor
  /** Peak lobe opacity in [0, 1] (distinct from lightness). */
  opacity: number
}

export type ThemeFieldDescription = {
  version: 1
  kind: ThemeFieldKind
  /** Angle in degrees (CSS convention: 0 = bottom-to-top, 90 = left-to-right, 180 = top-to-bottom). */
  angleDeg: number
  /** Interpolation working color space for linear stops (`oklab` default for new fields; `srgb` for legacy). */
  interpolationSpace: ThemeFieldInterpolationSpace
  /** Depth multiplier in [0, 2] scaling stop contrast from the midpoint without flattening by default. */
  depth: number
  /** Solid fallback / base color (`#rrggbb`). */
  solidColor: string
  /** Legacy vertical endpoints (`--sheet-top`, `--sheet-shade`) for `legacy-vertical`. */
  legacyFrom?: string
  legacyShade?: string
  /** Ordered stops in [0, 1] for `multistop-linear` and `layered`. */
  stops: readonly ThemeFieldStop[]
  /** Ordered radial fields composited in premultiplied linear-light over the base ramp. */
  radialLobes: readonly ThemeFieldRadialLobe[]
}

/** Exact 8-stop vertical curve from `styles.css` `--sheet-field` (`0.55y + 0.45y^3`). */
export const LEGACY_SHEET_STOPS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.188, 0.11],
  [0.376, 0.25],
  [0.564, 0.43],
  [0.658, 0.54],
  [0.752, 0.67],
  [0.846, 0.82],
  [0.94, 1],
]

export type ThemeFieldPresetId =
  | 'deep-vertical'
  | 'obsidian-dual-lobe'
  | 'porcelain-warm-field'
  | 'dusk-violet-gold'
  | 'flat-calm'

export type ThemeFieldModePair = {
  id: ThemeFieldPresetId | string
  label: string
  description: string
  light: ThemeFieldDescription
  dark: ThemeFieldDescription
}

/**
 * Three independent reference treatments from C13-07 plus an expressly flat Calm option:
 * 1. `deep-vertical` — Existing deep vertical gradient, preserving its original character.
 * 2. `obsidian-dual-lobe` — Obsidian with a restrained off-axis warm glow and a cooler second lobe.
 * 3. `porcelain-warm-field` — Porcelain with multiple OKLab lightness stops and an asymmetric lower warm field.
 * 4. `flat-calm` — Expressly flat reading ground.
 */
export const BUILTIN_THEME_FIELD_PRESETS: Readonly<
  Record<ThemeFieldPresetId, ThemeFieldModePair>
> = {
  'deep-vertical': {
    id: 'deep-vertical',
    label: 'Deep Vertical',
    description:
      'Preserves Theorem’s intentional 8-stop vertical sheet gradient and depth.',
    light: {
      version: 1,
      kind: 'legacy-vertical',
      angleDeg: 180,
      interpolationSpace: 'srgb',
      depth: 1,
      solidColor: '#f6f7f8',
      legacyFrom: '#ffffff',
      legacyShade: '#e5e8ec',
      stops: [
        { position: 0, color: '#ffffff', opacity: 1 },
        { position: 1, color: '#e5e8ec', opacity: 1 },
      ],
      radialLobes: [],
    },
    dark: {
      version: 1,
      kind: 'legacy-vertical',
      angleDeg: 180,
      interpolationSpace: 'srgb',
      depth: 1,
      solidColor: '#1e1f21',
      legacyFrom: '#2a2c2f',
      legacyShade: '#141517',
      stops: [
        { position: 0, color: '#2a2c2f', opacity: 1 },
        { position: 1, color: '#141517', opacity: 1 },
      ],
      radialLobes: [],
    },
  },
  'obsidian-dual-lobe': {
    id: 'obsidian-dual-lobe',
    label: 'Obsidian Glow',
    description:
      'Restrained obsidian field with a quiet off-axis warm stone lift and a cool upper counter-light.',
    light: {
      version: 1,
      kind: 'layered',
      angleDeg: 175,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#f5f4f1',
      stops: [
        { position: 0, color: '#faf9f7', opacity: 1 },
        { position: 0.5, color: '#f3f1ed', opacity: 1 },
        { position: 1, color: '#eae7e1', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'warm-lower',
          label: 'Warm stone light',
          centerX: 0.32,
          centerY: 0.82,
          radiusX: 0.54,
          radiusY: 0.44,
          falloff: 'smooth',
          color: '#f2ece2',
          opacity: 0.3,
        },
        {
          id: 'cool-upper',
          label: 'Cool upper light',
          centerX: 0.76,
          centerY: 0.22,
          radiusX: 0.5,
          radiusY: 0.42,
          falloff: 'smooth',
          color: '#e8eef5',
          opacity: 0.24,
        },
      ],
    },
    dark: {
      version: 1,
      kind: 'layered',
      angleDeg: 175,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#141619',
      stops: [
        { position: 0, color: '#1d2025', opacity: 1 },
        { position: 0.52, color: '#16181c', opacity: 1 },
        { position: 1, color: '#101215', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'warm-lower',
          label: 'Warm stone light',
          centerX: 0.32,
          centerY: 0.82,
          radiusX: 0.52,
          radiusY: 0.44,
          falloff: 'smooth',
          color: '#262320',
          opacity: 0.28,
        },
        {
          id: 'cool-upper',
          label: 'Cool upper light',
          centerX: 0.76,
          centerY: 0.24,
          radiusX: 0.5,
          radiusY: 0.42,
          falloff: 'smooth',
          color: '#1b222c',
          opacity: 0.24,
        },
      ],
    },
  },
  'porcelain-warm-field': {
    id: 'porcelain-warm-field',
    label: 'Porcelain Field',
    description:
      'Soft porcelain daylight ramp with a gentle asymmetric lower warmth.',
    light: {
      version: 1,
      kind: 'layered',
      angleDeg: 180,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#f7f6f2',
      stops: [
        { position: 0, color: '#fdfcfa', opacity: 1 },
        { position: 0.36, color: '#f8f6f2', opacity: 1 },
        { position: 0.72, color: '#f1eee8', opacity: 1 },
        { position: 1, color: '#e9e5dd', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'asymmetric-warm',
          label: 'Lower warm daylight',
          centerX: 0.58,
          centerY: 0.84,
          radiusX: 0.56,
          radiusY: 0.45,
          falloff: 'smooth',
          color: '#f1ebe0',
          opacity: 0.32,
        },
      ],
    },
    dark: {
      version: 1,
      kind: 'layered',
      angleDeg: 180,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#181817',
      stops: [
        { position: 0, color: '#232220', opacity: 1 },
        { position: 0.4, color: '#1c1b1a', opacity: 1 },
        { position: 0.75, color: '#161514', opacity: 1 },
        { position: 1, color: '#111110', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'asymmetric-warm',
          label: 'Lower warm graphite',
          centerX: 0.58,
          centerY: 0.84,
          radiusX: 0.56,
          radiusY: 0.45,
          falloff: 'smooth',
          color: '#25221f',
          opacity: 0.24,
        },
      ],
    },
  },
  'dusk-violet-gold': {
    id: 'dusk-violet-gold',
    label: 'Dusk',
    description:
      'Violet-indigo dusk ramp with asymmetric warm gold and iris light sources.',
    light: {
      version: 1,
      kind: 'layered',
      angleDeg: 162,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#f2edf6',
      stops: [
        { position: 0, color: '#f7f2fa', opacity: 1 },
        { position: 0.52, color: '#f3ede7', opacity: 1 },
        { position: 1, color: '#e9e0ef', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'dusk-gold-left',
          label: 'Warm amber horizon',
          centerX: 0.24,
          centerY: 0.80,
          radiusX: 0.44,
          radiusY: 0.36,
          falloff: 'smooth',
          color: '#ffe3a3',
          opacity: 0.52,
        },
        {
          id: 'dusk-plum-corner',
          label: 'Asymmetric twilight shadow',
          centerX: 0.80,
          centerY: 0.84,
          radiusX: 0.30,
          radiusY: 0.24,
          falloff: 'gaussian',
          color: '#392652',
          opacity: 0.46,
        },
      ],
    },
    dark: {
      version: 1,
      kind: 'layered',
      angleDeg: 162,
      interpolationSpace: 'oklab',
      depth: 1,
      solidColor: '#161321',
      stops: [
        { position: 0, color: '#1b162a', opacity: 1 },
        { position: 0.54, color: '#14131e', opacity: 1 },
        { position: 1, color: '#1d1723', opacity: 1 },
      ],
      radialLobes: [
        {
          id: 'dusk-iris-upper',
          label: 'Upper violet counter-light',
          centerX: 0.20,
          centerY: 0.24,
          radiusX: 0.46,
          radiusY: 0.38,
          falloff: 'smooth',
          color: '#6e4bff',
          opacity: 0.28,
        },
        {
          id: 'dusk-gold-hotspot',
          label: 'Asymmetric lower-right gold flare',
          centerX: 0.80,
          centerY: 0.84,
          radiusX: 0.30,
          radiusY: 0.24,
          falloff: 'gaussian',
          color: '#edb95e',
          opacity: 0.56,
        },
      ],
    },
  },
  'flat-calm': {
    id: 'flat-calm',
    label: 'Calm Flat',
    description: 'Expressly flat single-stop reading ground with zero gradient.',
    light: {
      version: 1,
      kind: 'solid',
      angleDeg: 180,
      interpolationSpace: 'oklab',
      depth: 0,
      solidColor: '#ffffff',
      stops: [{ position: 0, color: '#ffffff', opacity: 1 }],
      radialLobes: [],
    },
    dark: {
      version: 1,
      kind: 'solid',
      angleDeg: 180,
      interpolationSpace: 'oklab',
      depth: 0,
      solidColor: '#1c1d1e',
      stops: [{ position: 0, color: '#1c1d1e', opacity: 1 }],
      radialLobes: [],
    },
  },
}

function resolveColorToProjected(color: string | AuthoredOklchColor): {
  oklch: AuthoredOklchColor
  encodedRgb: EncodedRgb
  linearRgb: LinearRgb
} {
  if (typeof color === 'string') {
    const encodedRgb = hexToEncodedRgb(color)
    const linearRgb: LinearRgb = [
      srgbEncodedChannelToLinear(encodedRgb[0]),
      srgbEncodedChannelToLinear(encodedRgb[1]),
      srgbEncodedChannelToLinear(encodedRgb[2]),
    ]
    return {
      oklch: hexToOklch(color, 1),
      encodedRgb,
      linearRgb,
    }
  }
  const projected = projectOklchColor(color, 'srgb')
  return {
    oklch: projected.effectiveOklch,
    encodedRgb: projected.encodedRgb,
    linearRgb: projected.linearRgb,
  }
}

/**
 * Projects normalized sheet coordinates `(u, v)` in `[0, 1]^2` onto a CSS gradient
 * axis at `angleDeg` (`0deg` = up, `90deg` = right, `180deg` = down).
 */
export function gradientAxisPosition(
  u: number,
  v: number,
  angleDeg: number,
): number {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  const dx = Math.cos(rad)
  const dy = Math.sin(rad)
  // Center at (0.5, 0.5); full corner-to-corner span along direction (dx, dy) is |dx| + |dy|
  const span = Math.max(1e-6, Math.abs(dx) + Math.abs(dy))
  const proj = ((u - 0.5) * dx + (v - 0.5) * dy) / span + 0.5
  return Math.min(1, Math.max(0, proj))
}

function evalLegacyVerticalWeight(v: number): number {
  const clamped = Math.min(1, Math.max(0, v))
  const first = LEGACY_SHEET_STOPS[0]!
  const last = LEGACY_SHEET_STOPS[LEGACY_SHEET_STOPS.length - 1]!
  if (clamped <= first[0]) return first[1]
  if (clamped >= last[0]) return last[1]
  for (let i = 0; i < LEGACY_SHEET_STOPS.length - 1; i++) {
    const a = LEGACY_SHEET_STOPS[i]!
    const b = LEGACY_SHEET_STOPS[i + 1]!
    if (clamped >= a[0] && clamped <= b[0]) {
      const t = (clamped - a[0]) / Math.max(1e-6, b[0] - a[0])
      return a[1] + (b[1] - a[1]) * t
    }
  }
  return last[1]
}

function evaluateFalloff(
  distNorm: number,
  falloff: ThemeFieldRadialFalloff,
): number {
  if (distNorm >= 1) return 0
  if (distNorm <= 0) return 1
  if (falloff === 'quadratic') {
    const inv = 1 - distNorm
    return inv * inv
  }
  if (falloff === 'gaussian') {
    // Smooth Gaussian attenuated cleanly to 0 at distNorm = 1
    const g = Math.exp(-3.5 * distNorm * distNorm)
    const edge = Math.exp(-3.5)
    return Math.max(0, (g - edge) / (1 - edge))
  }
  // Smoothstep C1 falloff
  const t = 1 - distNorm
  return t * t * (3 - 2 * t)
}

export type ThemeFieldSample = {
  linearRgb: LinearRgb
  encodedRgb: EncodedRgb
  luminance: number
  cssHex: string
}

/**
 * Evaluates a `ThemeFieldDescription` deterministically at normalized sheet coordinates
 * `(u, v)` in `[0, 1]^2` (C13-07). Used identically by CSS/canvas sheet backgrounds,
 * Liquid Glass scene textures, floating chrome, and local surface contrast envelopes.
 */
export function sampleThemeFieldAt(
  field: ThemeFieldDescription,
  u: number,
  v: number,
  sheetOverrides?: { fromRgb?: EncodedRgb; shadeRgb?: EncodedRgb },
): ThemeFieldSample {
  const cu = Math.min(1, Math.max(0, u))
  const cv = Math.min(1, Math.max(0, v))
  const depth = Number.isFinite(field.depth)
    ? Math.min(2, Math.max(0, field.depth))
    : 1

  if (field.kind === 'solid' || depth === 0) {
    const solid = resolveColorToProjected(field.solidColor)
    return {
      linearRgb: solid.linearRgb,
      encodedRgb: solid.encodedRgb,
      luminance: relativeLuminanceLinear(solid.linearRgb),
      cssHex: encodedRgbToHex(solid.encodedRgb),
    }
  }

  let baseLinear: LinearRgb
  let baseEncoded: EncodedRgb

  if (field.kind === 'legacy-vertical') {
    const fromEnc =
      sheetOverrides?.fromRgb ??
      hexToEncodedRgb(field.legacyFrom ?? field.solidColor)
    const shadeEnc =
      sheetOverrides?.shadeRgb ??
      hexToEncodedRgb(field.legacyShade ?? field.solidColor)
    const rawW = evalLegacyVerticalWeight(cv)
    const w = Math.min(1, Math.max(0, 0.5 + (rawW - 0.5) * depth))
    baseEncoded = [
      fromEnc[0] + (shadeEnc[0] - fromEnc[0]) * w,
      fromEnc[1] + (shadeEnc[1] - fromEnc[1]) * w,
      fromEnc[2] + (shadeEnc[2] - fromEnc[2]) * w,
    ]
    baseLinear = [
      srgbEncodedChannelToLinear(baseEncoded[0]),
      srgbEncodedChannelToLinear(baseEncoded[1]),
      srgbEncodedChannelToLinear(baseEncoded[2]),
    ]
  } else {
    const ordered = [...field.stops].sort((a, b) => a.position - b.position)
    if (ordered.length === 0) {
      const solid = resolveColorToProjected(field.solidColor)
      baseLinear = solid.linearRgb
      baseEncoded = solid.encodedRgb
    } else if (ordered.length === 1) {
      const single = resolveColorToProjected(ordered[0]!.color)
      baseLinear = single.linearRgb
      baseEncoded = single.encodedRgb
    } else {
      const rawAxis = gradientAxisPosition(cu, cv, field.angleDeg)
      const axis = Math.min(1, Math.max(0, 0.5 + (rawAxis - 0.5) * depth))
      let left = ordered[0]!
      let right = ordered[ordered.length - 1]!
      for (let i = 0; i < ordered.length - 1; i++) {
        const a = ordered[i]!
        const b = ordered[i + 1]!
        if (axis >= a.position && axis <= b.position) {
          left = a
          right = b
          break
        }
      }
      const span = Math.max(1e-6, right.position - left.position)
      const t =
        axis <= left.position
          ? 0
          : axis >= right.position
            ? 1
            : (axis - left.position) / span
      const cA = resolveColorToProjected(left.color)
      const cB = resolveColorToProjected(right.color)

      if (field.interpolationSpace === 'srgb') {
        baseEncoded = [
          cA.encodedRgb[0] + (cB.encodedRgb[0] - cA.encodedRgb[0]) * t,
          cA.encodedRgb[1] + (cB.encodedRgb[1] - cA.encodedRgb[1]) * t,
          cA.encodedRgb[2] + (cB.encodedRgb[2] - cA.encodedRgb[2]) * t,
        ]
        baseLinear = [
          srgbEncodedChannelToLinear(baseEncoded[0]),
          srgbEncodedChannelToLinear(baseEncoded[1]),
          srgbEncodedChannelToLinear(baseEncoded[2]),
        ]
      } else if (field.interpolationSpace === 'linear-srgb') {
        baseLinear = [
          cA.linearRgb[0] + (cB.linearRgb[0] - cA.linearRgb[0]) * t,
          cA.linearRgb[1] + (cB.linearRgb[1] - cA.linearRgb[1]) * t,
          cA.linearRgb[2] + (cB.linearRgb[2] - cA.linearRgb[2]) * t,
        ]
        baseEncoded = [
          linearChannelToSrgbEncoded(baseLinear[0]),
          linearChannelToSrgbEncoded(baseLinear[1]),
          linearChannelToSrgbEncoded(baseLinear[2]),
        ]
      } else {
        // Default perceptual OKLab interpolation + conservative chroma-bisect gamut mapping
        const mixed = interpolateOklch(cA.oklch, cB.oklch, t, {
          space: 'oklab',
        })
        const projected = projectOklchColor(mixed, 'srgb')
        baseLinear = projected.linearRgb
        baseEncoded = projected.encodedRgb
      }
    }
  }

  // Composite ordered radial lobes in premultiplied linear-light sRGB (C13-07).
  if (field.kind === 'layered' && field.radialLobes.length > 0) {
    let accLinear = baseLinear
    for (const lobe of field.radialLobes) {
      const rx = Math.max(1e-4, lobe.radiusX)
      const ry = Math.max(1e-4, lobe.radiusY)
      const dx = (cu - lobe.centerX) / rx
      const dy = (cv - lobe.centerY) / ry
      const dist = Math.hypot(dx, dy)
      if (dist >= 1) continue
      const weight = evaluateFalloff(dist, lobe.falloff)
      const alpha = Math.min(1, Math.max(0, lobe.opacity * depth * weight))
      if (alpha <= 1e-5) continue
      const lobeColor = resolveColorToProjected(lobe.color)
      accLinear = compositeLinearRgb(lobeColor.linearRgb, alpha, accLinear).linearRgb
    }
    baseLinear = accLinear
    baseEncoded = [
      linearChannelToSrgbEncoded(baseLinear[0]),
      linearChannelToSrgbEncoded(baseLinear[1]),
      linearChannelToSrgbEncoded(baseLinear[2]),
    ]
  }

  return {
    linearRgb: baseLinear,
    encodedRgb: baseEncoded,
    luminance: relativeLuminanceLinear(baseLinear),
    cssHex: encodedRgbToHex(baseEncoded),
  }
}

export type ThemeFieldEnvelope = {
  minLuminance: number
  maxLuminance: number
  meanLuminance: number
  darkestSample: EncodedRgb
  brightestSample: EncodedRgb
  gridWidth: number
  gridHeight: number
  samples: readonly ThemeFieldSample[]
}

/**
 * Evaluates a surface's occupied sheet sub-rectangle `[u0, u1] × [v0, v1]` across a 2D grid
 * (including corners, center, and any lobe centers that fall inside the rectangle!) so
 * interior extrema are never missed by endpoint or frame-average checks (C13-08).
 */
export function sampleThemeFieldEnvelope(
  field: ThemeFieldDescription,
  rectNorm: { u0: number; v0: number; u1: number; v1: number },
  gridCols = 5,
  gridRows = 3,
  sheetOverrides?: { fromRgb?: EncodedRgb; shadeRgb?: EncodedRgb },
): ThemeFieldEnvelope {
  const u0 = Math.min(1, Math.max(0, rectNorm.u0))
  const v0 = Math.min(1, Math.max(0, rectNorm.v0))
  const u1 = Math.min(1, Math.max(u0, rectNorm.u1))
  const v1 = Math.min(1, Math.max(v0, rectNorm.v1))
  const cols = Math.max(2, gridCols)
  const rows = Math.max(2, gridRows)

  const samples: ThemeFieldSample[] = []
  let minLum = Number.POSITIVE_INFINITY
  let maxLum = Number.NEGATIVE_INFINITY
  let sumLum = 0
  let darkest: EncodedRgb = [0, 0, 0]
  let brightest: EncodedRgb = [1, 1, 1]

  const record = (s: ThemeFieldSample) => {
    samples.push(s)
    sumLum += s.luminance
    if (s.luminance < minLum) {
      minLum = s.luminance
      darkest = s.encodedRgb
    }
    if (s.luminance > maxLum) {
      maxLum = s.luminance
      brightest = s.encodedRgb
    }
  }

  for (let r = 0; r < rows; r++) {
    const ty = rows === 1 ? 0.5 : r / (rows - 1)
    const v = v0 + (v1 - v0) * ty
    for (let c = 0; c < cols; c++) {
      const tx = cols === 1 ? 0.5 : c / (cols - 1)
      const u = u0 + (u1 - u0) * tx
      record(sampleThemeFieldAt(field, u, v, sheetOverrides))
    }
  }

  // Explicitly sample any radial lobe center lying inside the occupied rectangle (interior extrema!).
  if (field.kind === 'layered') {
    for (const lobe of field.radialLobes) {
      if (
        lobe.centerX >= u0 &&
        lobe.centerX <= u1 &&
        lobe.centerY >= v0 &&
        lobe.centerY <= v1
      ) {
        record(
          sampleThemeFieldAt(field, lobe.centerX, lobe.centerY, sheetOverrides),
        )
      }
    }
  }

  return {
    minLuminance: minLum,
    maxLuminance: maxLum,
    meanLuminance: sumLum / Math.max(1, samples.length),
    darkestSample: darkest,
    brightestSample: brightest,
    gridWidth: cols,
    gridHeight: rows,
    samples,
  }
}

/**
 * Paints the shared resolved `ThemeFieldDescription` into a 2D canvas crop aligned to
 * `sheetRect` (`left`, `top`, `width`, `height` in the same coordinate space as `cropOrigin`),
 * used identically by the sheet background canvas and `GlassRenderer.paintScene` (C13-07).
 */
export function paintThemeFieldToCanvas(params: {
  context: CanvasRenderingContext2D
  field: ThemeFieldDescription
  cropLeft: number
  cropTop: number
  cropWidth: number
  cropHeight: number
  sheetLeft: number
  sheetTop: number
  sheetWidth: number
  sheetHeight: number
  sheetOverrides?: { fromRgb?: EncodedRgb; shadeRgb?: EncodedRgb }
  /** Internal sampling resolution cap for fast 60fps bilinear upscale on smooth fields. */
  maxSampleDimension?: number
}): void {
  const {
    context,
    field,
    cropLeft,
    cropTop,
    cropWidth,
    cropHeight,
    sheetLeft,
    sheetTop,
    sheetWidth,
    sheetHeight,
    sheetOverrides,
    maxSampleDimension = 192,
  } = params
  if (cropWidth <= 0 || cropHeight <= 0) return

  const sw = Math.max(1, sheetWidth)
  const sh = Math.max(1, sheetHeight)
  const scale = Math.min(
    1,
    maxSampleDimension / Math.max(cropWidth, cropHeight, 1),
  )
  const gridW = Math.max(2, Math.round(cropWidth * scale))
  const gridH = Math.max(2, Math.round(cropHeight * scale))

  const img = context.createImageData(gridW, gridH)
  const data = img.data
  for (let gy = 0; gy < gridH; gy++) {
    const py = cropTop + ((gy + 0.5) / gridH) * cropHeight
    const v = (py - sheetTop) / sh
    for (let gx = 0; gx < gridW; gx++) {
      const px = cropLeft + ((gx + 0.5) / gridW) * cropWidth
      const u = (px - sheetLeft) / sw
      const sample = sampleThemeFieldAt(field, u, v, sheetOverrides)
      const offset = (gy * gridW + gx) * 4
      data[offset] = Math.round(sample.encodedRgb[0] * 255)
      data[offset + 1] = Math.round(sample.encodedRgb[1] * 255)
      data[offset + 2] = Math.round(sample.encodedRgb[2] * 255)
      data[offset + 3] = 255
    }
  }

  if (gridW === cropWidth && gridH === cropHeight) {
    context.putImageData(img, 0, 0)
    return
  }

  // Bilinear upscale from offscreen scratch buffer when downsampled.
  const scratch =
    typeof document !== 'undefined' ? document.createElement('canvas') : null
  if (!scratch) {
    context.putImageData(img, 0, 0)
    return
  }
  scratch.width = gridW
  scratch.height = gridH
  const sctx = scratch.getContext('2d')
  if (!sctx) {
    context.putImageData(img, 0, 0)
    return
  }
  sctx.putImageData(img, 0, 0)
  const prevSmoothing = context.imageSmoothingEnabled
  context.imageSmoothingEnabled = true
  context.drawImage(scratch, 0, 0, gridW, gridH, 0, 0, cropWidth, cropHeight)
  context.imageSmoothingEnabled = prevSmoothing
}

/**
 * Produces a progressive CSS background-image value for 1D ramps (`solid`, `legacy-vertical`,
 * `multistop-linear`) using Modern Web Guidance's `var(--in-oklab)` `@supports` token, and marks
 * whether the 2D premultiplied linear-light canvas sampler is required for exact rendering (`layered`).
 */
export function themeFieldToCssProjection(field: ThemeFieldDescription): {
  backgroundColor: string
  backgroundImage: string
  requiresSampledLayer: boolean
} {
  if (field.kind === 'solid' || field.depth === 0) {
    const hex = resolveColorToProjected(field.solidColor). encodedRgb
    return {
      backgroundColor: encodedRgbToHex(hex),
      backgroundImage: 'none',
      requiresSampledLayer: false,
    }
  }

  if (field.kind === 'legacy-vertical') {
    const fromHex = field.legacyFrom ?? field.solidColor
    const shadeHex = field.legacyShade ?? field.solidColor
    const stops = LEGACY_SHEET_STOPS.map(([at, rawW]) => {
      const sample = sampleThemeFieldAt(field, 0.5, at)
      void rawW
      return `${sample.cssHex} ${Number((at * 100).toFixed(2))}%`
    }).join(', ')
    return {
      backgroundColor: shadeHex || fromHex,
      backgroundImage: `linear-gradient(to bottom, ${stops})`,
      requiresSampledLayer: false,
    }
  }

  const ordered = [...field.stops].sort((a, b) => a.position - b.position)
  const spaceToken =
    field.interpolationSpace === 'oklab'
      ? ' var(--in-oklab,)'
      : field.interpolationSpace === 'linear-srgb'
        ? ' in srgb-linear'
        : ''
  const linearStops =
    ordered.length > 0
      ? ordered
          .map((s) => {
            const hex = encodedRgbToHex(resolveColorToProjected(s.color).encodedRgb)
            return `${hex} ${Number((s.position * 100).toFixed(2))}%`
          })
          .join(', ')
      : `${field.solidColor} 0%, ${field.solidColor} 100%`

  const baseGrad = `linear-gradient(${field.angleDeg}deg${spaceToken}, ${linearStops})`
  if (field.kind !== 'layered' || field.radialLobes.length === 0) {
    return {
      backgroundColor: field.solidColor,
      backgroundImage: baseGrad,
      requiresSampledLayer: field.depth !== 1,
    }
  }

  // Include CSS radial-gradient layers as progressive pre-hydration approximation while flagging
  // `requiresSampledLayer: true` so the shared premultiplied linear-light canvas renders exact pixels.
  const radials = [...field.radialLobes]
    .reverse()
    .map((lobe) => {
      const hex = encodedRgbToHex(resolveColorToProjected(lobe.color).encodedRgb)
      const alphaPct = Math.round(
        Math.min(1, Math.max(0, lobe.opacity * field.depth)) * 100,
      )
      const rxPct = Math.round(lobe.radiusX * 100)
      const ryPct = Math.round(lobe.radiusY * 100)
      const cxPct = Math.round(lobe.centerX * 100)
      const cyPct = Math.round(lobe.centerY * 100)
      return `radial-gradient(${rxPct}% ${ryPct}% at ${cxPct}% ${cyPct}%, color-mix(in oklab, ${hex} ${alphaPct}%, transparent) 0%, transparent 100%)`
    })
  return {
    backgroundColor: field.solidColor,
    backgroundImage: [...radials, baseGrad].join(', '),
    requiresSampledLayer: true,
  }
}
