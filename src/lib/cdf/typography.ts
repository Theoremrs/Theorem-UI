// SOURCING: CDF 1.2 §5 (CDF12-R13..16, CDF12-A02, CDF12-A13..14) and Modern Web Guidance
// (`typography`, `respect-os-text-scale`): root-relative rem sizes scaled by independent
// content/ui/code factors (C, U, K), unitless line-height ratios, non-synthetic weights,
// optical sizing, tabular numerals for counters/metadata, and coding ligatures off by default.

import { TEXT_RECIPES } from '../appearance-policy'

export type TypeScaleOwner = 'content' | 'ui' | 'code'

export type CompleteTypeRecipe = {
  role: string
  familyStack: readonly string[]
  /** Root-relative base size in rem (at 16 CSS px root and scale factor 1). */
  sizeRem: number
  /** Unitless line-height ratio (scales proportionally with computed font-size). */
  lineHeightRatio: number
  weight: number
  style: 'normal' | 'italic'
  stretchPercent: number
  /** Tracking in em (0 = normal). */
  trackingEm: number
  scaleOwner: TypeScaleOwner
  syntheticWeightAllowed: false
  opticalSizing: 'auto' | 'none'
  variableAxes?: Readonly<Record<string, number>>
  ligatures: 'standard' | 'none'
  numericVariant: 'normal' | 'tabular-nums' | 'slashed-zero'
  directionPolicy: 'content-auto' | 'ltr'
  wrapPolicy: 'pretty' | 'balance' | 'nowrap-recoverable' | 'code-preserve'
}

export const CANDIDATE_LATIN_UI_STACK = [
  'Inter',
  'ui-sans-serif',
  'system-ui',
  '-apple-system',
  'BlinkMacSystemFont',
  '"Segoe UI"',
  '"Noto Sans"',
  'sans-serif',
] as const

export const CANDIDATE_MONO_STACK = [
  '"JetBrains Mono"',
  '"SFMono-Regular"',
  'Menlo',
  'Consolas',
  '"Liberation Mono"',
  'monospace',
] as const

export const COMPAT_TEXT_STACK = [
  '"IBM Plex Sans Variable"',
  '"IBM Plex Sans"',
  ...CANDIDATE_LATIN_UI_STACK,
] as const

export const COMPAT_HUMAN_STACK = [
  '"Manrope Variable"',
  'Manrope',
  ...CANDIDATE_LATIN_UI_STACK,
] as const

export const COMPAT_MONO_STACK = [
  '"Paper Mono"',
  ...CANDIDATE_MONO_STACK,
] as const

function parseTrackingEm(tracking: string): number {
  if (tracking === 'normal') return 0
  const parsed = Number.parseFloat(tracking)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Preserves exact existing approved recipes from `appearance-policy.ts` as `compat-current`
 * (CDF12-R01, §3.1, §5.1).
 */
export const COMPAT_CURRENT_TYPE_RECIPES: Readonly<
  Record<string, CompleteTypeRecipe>
> = Object.fromEntries(
  Object.entries(TEXT_RECIPES).map(([role, r]) => {
    const stack =
      r.family === 'human'
        ? COMPAT_HUMAN_STACK
        : r.family === 'mono'
          ? COMPAT_MONO_STACK
          : COMPAT_TEXT_STACK
    return [
      role,
      {
        role,
        familyStack: stack,
        sizeRem: r.size,
        lineHeightRatio: r.lineHeight,
        weight: r.weight,
        style: 'normal',
        stretchPercent: 100,
        trackingEm: parseTrackingEm(r.tracking),
        scaleOwner: r.scale,
        syntheticWeightAllowed: false,
        opticalSizing: 'auto',
        ligatures: r.family === 'mono' ? 'none' : 'standard',
        numericVariant:
          role === 'metadata'
            ? 'tabular-nums'
            : r.family === 'mono'
              ? 'slashed-zero'
              : 'normal',
        directionPolicy: r.family === 'mono' ? 'ltr' : 'content-auto',
        wrapPolicy:
          r.family === 'mono'
            ? 'code-preserve'
            : role.startsWith('heading.')
              ? 'balance'
              : 'pretty',
      } satisfies CompleteTypeRecipe,
    ]
  }),
)

/**
 * Authored CDF 1.2 §5.1 role recipes for `theorem-calm-v12` and `theorem-expressive-v12`.
 * Preserves calibrated Semantic 1.1 source-card sub-roles alongside CDF 1.2 role baselines.
 */
export const CDF12_CANDIDATE_TYPE_RECIPES: Readonly<
  Record<string, CompleteTypeRecipe>
> = {
  ...COMPAT_CURRENT_TYPE_RECIPES,
  prose: {
    role: 'prose',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 17 / 16,
    lineHeightRatio: 27 / 17,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'prose.human': {
    role: 'prose.human',
    familyStack: COMPAT_HUMAN_STACK,
    sizeRem: 16 / 16,
    lineHeightRatio: 26 / 16,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'composer.content': {
    role: 'composer.content',
    familyStack: COMPAT_HUMAN_STACK,
    sizeRem: 16 / 16,
    lineHeightRatio: 24 / 16,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'ui.label': {
    role: 'ui.label',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 20 / 14,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'ui.nav-title': {
    role: 'ui.nav-title',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 20 / 14,
    weight: 500,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'nowrap-recoverable',
  },
  metadata: {
    role: 'metadata',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 12 / 16,
    lineHeightRatio: 18 / 12,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'tabular-nums',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'heading.section': {
    role: 'heading.section',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 20 / 16,
    lineHeightRatio: 28 / 20,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  'heading.page': {
    role: 'heading.page',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 24 / 16,
    lineHeightRatio: 32 / 24,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  code: {
    role: 'code',
    familyStack: CANDIDATE_MONO_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 21 / 14,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'code',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'none',
    numericVariant: 'slashed-zero',
    directionPolicy: 'ltr',
    wrapPolicy: 'code-preserve',
  },
}

/**
 * Fixed evaluator specimen typography recipes for `cdf12-fixture-v1` (CDF 1.2 §5.1, manifest.json):
 *   body: 16 * textScale, lineHeight 1.5, Inter 400, tracking 0
 *   title: body * 1.25^2 = 25 * textScale, lineHeight 1.5, Inter 700, tracking -0.015em
 *   code: 14 * textScale, lineHeight 1.5, JetBrains Mono 400, tracking 0
 */
export const CDF12_FIXTURE_TYPE_RECIPES: Readonly<
  Record<'body' | 'title' | 'code', CompleteTypeRecipe>
> = {
  body: {
    role: 'body',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 1,
    lineHeightRatio: 1.5,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  title: {
    role: 'title',
    familyStack: CANDIDATE_LATIN_UI_STACK,
    sizeRem: 1.25 * 1.25,
    lineHeightRatio: 1.5,
    weight: 700,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: -0.015,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'auto',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  code: {
    role: 'code',
    familyStack: CANDIDATE_MONO_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 1.5,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'code',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'none',
    numericVariant: 'normal',
    directionPolicy: 'ltr',
    wrapPolicy: 'code-preserve',
  },
}

export type ResolvedTypeMetrics = {
  role: string
  fontFamilyCss: string
  fontSizeRem: number
  fontSizeCssPx: number
  lineHeightRatio: number
  lineHeightCssPx: number
  weight: number
  letterSpacingCssPx: number
  letterSpacingCss: string
  fontSynthesis: 'none'
  fontVariantLigatures: string
  fontVariantNumeric: string
}

export function resolveTypeRecipe(
  recipe: CompleteTypeRecipe,
  options: {
    rootFontSizePx?: number
    scales?: { content?: number; ui?: number; code?: number }
    codingLigatures?: boolean
  } = {},
): ResolvedTypeMetrics {
  const rootPx = options.rootFontSizePx ?? 16
  const factor = options.scales?.[recipe.scaleOwner] ?? 1
  const fontSizeRem = recipe.sizeRem * factor
  const fontSizeCssPx = fontSizeRem * rootPx
  const lineHeightCssPx = fontSizeCssPx * recipe.lineHeightRatio
  const letterSpacingCssPx = fontSizeCssPx * recipe.trackingEm
  const useLigatures =
    recipe.scaleOwner === 'code'
      ? Boolean(options.codingLigatures)
      : recipe.ligatures === 'standard'

  return {
    role: recipe.role,
    fontFamilyCss: recipe.familyStack.join(', '),
    fontSizeRem,
    fontSizeCssPx,
    lineHeightRatio: recipe.lineHeightRatio,
    lineHeightCssPx,
    weight: recipe.weight,
    letterSpacingCssPx,
    letterSpacingCss:
      recipe.trackingEm === 0 ? 'normal' : `${recipe.trackingEm}em`,
    fontSynthesis: 'none',
    fontVariantLigatures: useLigatures
      ? 'common-ligatures'
      : 'no-common-ligatures no-discretionary-ligatures no-contextual',
    fontVariantNumeric: recipe.numericVariant,
  }
}
