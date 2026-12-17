// SOURCING: CDF 1.2 §5 + SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §3 & §4 (C13-02, C13-03, C13-05)
// and Modern Web Guidance (`typography`):
// - Restores independent Main (`IBM Plex Sans`), Human (`Manrope`), and Code (`Paper Mono`) bindings.
// - Selectable `Inter` and arbitrary installed device families with honest capability/fallback reporting.
// - Complete role inheritance graph (`main`, `human`, `code` -> `answer`, `sent`, `draft`, `draftHeading`,
//   `notes`, `headings`, `metadata`, `menu`, `codeBlock`) with detach/override, relink, cycle rejection,
//   and "Used in X places, overridden in Y" provenance summaries.
// - Calibrated reading measure `min(W, 4 * round(N * a / 4))` and line-height-derived vertical rhythm.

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

export type BundledFontId = 'IBM Plex Sans' | 'Manrope' | 'Inter' | 'Paper Mono'

export type FontFaceCapabilityRecord = {
  id: string
  displayName: string
  /** Browser internal family names reported by platform glyph runs (Firefox Inspector / DevTools). */
  internalFamilyNames: readonly string[]
  cssStack: readonly string[]
  bundled: boolean
  category: 'sans' | 'mono' | 'serif'
  weightRange: readonly [number, number]
  hasItalicFace: boolean
  supportedAxes: Readonly<Record<string, readonly [number, number]>>
  opticalSizingAxisSupported: boolean
  missingCapabilityNote?: string
}

export const SYSTEM_SANS_FALLBACK = [
  'ui-sans-serif',
  'system-ui',
  '-apple-system',
  'BlinkMacSystemFont',
  '"Segoe UI"',
  '"Noto Sans"',
  'sans-serif',
] as const

export const SYSTEM_MONO_FALLBACK = [
  '"SFMono-Regular"',
  'Menlo',
  'Consolas',
  '"Liberation Mono"',
  'monospace',
] as const

/**
 * Honest capability catalog for Theorem's bundled web fonts (`src/styles.css` + `src/assets/fonts`).
 * Never invents an optical-size axis or claims an italic face that is not shipped (C13-01, C13-05).
 */
export const KNOWN_FONT_CATALOG: Readonly<
  Record<BundledFontId, FontFaceCapabilityRecord>
> = {
  'IBM Plex Sans': {
    id: 'IBM Plex Sans',
    displayName: 'IBM Plex Sans',
    internalFamilyNames: ['IBM Plex Sans Variable', 'IBM Plex Sans'],
    cssStack: [
      '"IBM Plex Sans Variable"',
      '"IBM Plex Sans"',
      ...SYSTEM_SANS_FALLBACK,
    ],
    bundled: true,
    category: 'sans',
    weightRange: [100, 700],
    hasItalicFace: true,
    supportedAxes: { wght: [100, 700] },
    opticalSizingAxisSupported: false,
  },
  Manrope: {
    id: 'Manrope',
    displayName: 'Manrope',
    internalFamilyNames: ['Manrope Variable', 'Manrope'],
    cssStack: ['"Manrope Variable"', 'Manrope', ...SYSTEM_SANS_FALLBACK],
    bundled: true,
    category: 'sans',
    weightRange: [200, 800],
    hasItalicFace: false,
    supportedAxes: { wght: [200, 800] },
    opticalSizingAxisSupported: false,
    missingCapabilityNote:
      'You chose Manrope. This device is missing the italic face. Italic text uses the fallback or oblique synthesis.',
  },
  Inter: {
    id: 'Inter',
    displayName: 'Inter',
    internalFamilyNames: ['Inter Variable', 'Inter'],
    cssStack: ['"Inter Variable"', 'Inter', ...SYSTEM_SANS_FALLBACK],
    bundled: true,
    category: 'sans',
    weightRange: [100, 900],
    hasItalicFace: true,
    supportedAxes: { wght: [100, 900] },
    opticalSizingAxisSupported: false,
  },
  'Paper Mono': {
    id: 'Paper Mono',
    displayName: 'Paper Mono',
    internalFamilyNames: ['Paper Mono'],
    cssStack: ['"Paper Mono"', ...SYSTEM_MONO_FALLBACK],
    bundled: true,
    category: 'mono',
    weightRange: [100, 800],
    hasItalicFace: false,
    supportedAxes: { wght: [100, 800] },
    opticalSizingAxisSupported: false,
    missingCapabilityNote:
      'Paper Mono ships upright variable weights (100–800) without a separate true italic face.',
  },
}

function normalizeFontSlug(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '').toLowerCase().replace(/[-_\s]+/g, ' ')
}

export function resolveFontFamilyStack(
  familyName: string,
  category: 'sans' | 'mono' = 'sans',
): readonly string[] {
  const trimmed = familyName.trim().replace(/^['"]|['"]$/g, '')
  const slug = normalizeFontSlug(trimmed)
  for (const entry of Object.values(KNOWN_FONT_CATALOG)) {
    if (
      normalizeFontSlug(entry.id) === slug ||
      entry.internalFamilyNames.some((n) => normalizeFontSlug(n) === slug)
    ) {
      return entry.cssStack
    }
  }
  const quoted = /\s/.test(trimmed) ? `"${trimmed}"` : trimmed
  return category === 'mono'
    ? [quoted, ...SYSTEM_MONO_FALLBACK]
    : [quoted, ...SYSTEM_SANS_FALLBACK]
}

export function inspectFontCapability(familyName: string): {
  known: FontFaceCapabilityRecord | null
  requestedFamily: string
  hasItalicFace: boolean | 'unknown'
  weightRange: readonly [number, number]
  opticalSizing: 'none'
  explanation: string
} {
  const trimmed = familyName.trim().replace(/^['"]|['"]$/g, '')
  const slug = normalizeFontSlug(trimmed)
  for (const entry of Object.values(KNOWN_FONT_CATALOG)) {
    if (
      normalizeFontSlug(entry.id) === slug ||
      entry.internalFamilyNames.some((n) => normalizeFontSlug(n) === slug)
    ) {
      return {
        known: entry,
        requestedFamily: entry.displayName,
        hasItalicFace: entry.hasItalicFace,
        weightRange: entry.weightRange,
        opticalSizing: 'none',
        explanation:
          entry.missingCapabilityNote ??
          `You chose ${entry.displayName} (bundled variable face, weights ${entry.weightRange[0]}–${entry.weightRange[1]}${entry.hasItalicFace ? ', upright + italic' : ''}).`,
      }
    }
  }
  return {
    known: null,
    requestedFamily: trimmed,
    hasItalicFace: 'unknown',
    weightRange: [400, 700],
    opticalSizing: 'none',
    explanation: `You chose installed family "${trimmed}". Availability and glyph coverage depend on this device; missing glyphs fall back visibly.`,
  }
}

export const CANDIDATE_LATIN_UI_STACK = [
  '"Inter Variable"',
  'Inter',
  ...SYSTEM_SANS_FALLBACK,
] as const

export const CANDIDATE_MONO_STACK = [
  '"JetBrains Mono"',
  ...SYSTEM_MONO_FALLBACK,
] as const

export const COMPAT_TEXT_STACK = KNOWN_FONT_CATALOG['IBM Plex Sans'].cssStack
export const COMPAT_HUMAN_STACK = KNOWN_FONT_CATALOG.Manrope.cssStack
export const COMPAT_MONO_STACK = KNOWN_FONT_CATALOG['Paper Mono'].cssStack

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
        opticalSizing: 'none',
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
 * CDF 1.3 §4 (C13-05) default typography hierarchy at a 16 CSS px root:
 * - Main (`IBM Plex Sans`): Interface & menus 14/20, Response 17/27, Section title 20/28 (600),
 *   Secondary information (`metadata`) 13/18, Notes body 16/26 (linked to Main).
 * - Human (`Manrope`): Sent message 16/26 (400), Draft 16/24 (400), Draft heading 17/24 (600).
 * - Code (`Paper Mono`): 14/21 (400).
 * Removes competing Inter-first defaults while keeping Inter selectable.
 */
export const CDF13_DEFAULT_TYPE_RECIPES: Readonly<
  Record<string, CompleteTypeRecipe>
> = {
  ...COMPAT_CURRENT_TYPE_RECIPES,
  prose: {
    role: 'prose',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 17 / 16,
    lineHeightRatio: 27 / 17,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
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
    opticalSizing: 'none',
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
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'composer.heading': {
    role: 'composer.heading',
    familyStack: COMPAT_HUMAN_STACK,
    sizeRem: 17 / 16,
    lineHeightRatio: 24 / 17,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  'notes.body': {
    role: 'notes.body',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 16 / 16,
    lineHeightRatio: 26 / 16,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'notes.heading': {
    role: 'notes.heading',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 20 / 16,
    lineHeightRatio: 28 / 20,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  'ui.label': {
    role: 'ui.label',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 20 / 14,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'ui.menu': {
    role: 'ui.menu',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 20 / 14,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'ui.nav-title': {
    role: 'ui.nav-title',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 14 / 16,
    lineHeightRatio: 20 / 14,
    weight: 500,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'nowrap-recoverable',
  },
  metadata: {
    role: 'metadata',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 13 / 16,
    lineHeightRatio: 18 / 13,
    weight: 400,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'tabular-nums',
    directionPolicy: 'content-auto',
    wrapPolicy: 'pretty',
  },
  'heading.section': {
    role: 'heading.section',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 20 / 16,
    lineHeightRatio: 28 / 20,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'content',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  'heading.page': {
    role: 'heading.page',
    familyStack: COMPAT_TEXT_STACK,
    sizeRem: 24 / 16,
    lineHeightRatio: 32 / 24,
    weight: 600,
    style: 'normal',
    stretchPercent: 100,
    trackingEm: 0,
    scaleOwner: 'ui',
    syntheticWeightAllowed: false,
    opticalSizing: 'none',
    ligatures: 'standard',
    numericVariant: 'normal',
    directionPolicy: 'content-auto',
    wrapPolicy: 'balance',
  },
  code: {
    role: 'code',
    familyStack: COMPAT_MONO_STACK,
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

/** Retained alias so CDF 1.2 imports continue compiling cleanly while superseded by CDF 1.3 Plex/Manrope defaults. */
export const CDF12_CANDIDATE_TYPE_RECIPES = CDF13_DEFAULT_TYPE_RECIPES

/**
 * Fixed evaluator specimen typography recipes for `cdf12-fixture-v1` (CDF 1.2 §5.1, manifest.json).
 * Preserved untouched for legacy specimen compatibility (§1: "Legacy recipes retain their authored appearance").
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
    opticalSizing: 'none',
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
    opticalSizing: 'none',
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

/**
 * Typography parent & leaf role inheritance model (C13-02, C13-03, C13-05, `check.py` ROLES).
 */
export type TypographyParentRole = 'main' | 'human' | 'code'

export type TypographyLeafRole =
  | 'answer'
  | 'sent'
  | 'draft'
  | 'draftHeading'
  | 'notes'
  | 'headings'
  | 'metadata'
  | 'menu'
  | 'codeBlock'

export const TYPOGRAPHY_LEAF_METADATA: Readonly<
  Record<
    TypographyLeafRole,
    {
      label: string
      defaultParent: TypographyParentRole
      recipeKeys: readonly string[]
      exampleRoute: string
      exampleSurface: string
    }
  >
> = {
  answer: {
    label: 'Assistant response',
    defaultParent: 'main',
    recipeKeys: ['prose', 'prose.table', 'prose.table-header'],
    exampleRoute: '/',
    exampleSurface: 'Chat transcript',
  },
  sent: {
    label: 'Sent human message',
    defaultParent: 'human',
    recipeKeys: ['prose.human'],
    exampleRoute: '/',
    exampleSurface: 'Sent turn in chat',
  },
  draft: {
    label: 'Open composer draft',
    defaultParent: 'human',
    recipeKeys: ['composer.content'],
    exampleRoute: '/',
    exampleSurface: 'Bottom composer',
  },
  draftHeading: {
    label: 'Draft heading',
    defaultParent: 'human',
    recipeKeys: ['composer.heading'],
    exampleRoute: '/',
    exampleSurface: 'Composer heading block',
  },
  notes: {
    label: 'Notes & pages body',
    defaultParent: 'main',
    recipeKeys: ['notes.body'],
    exampleRoute: '/notes',
    exampleSurface: 'Notes & Notebooks',
  },
  headings: {
    label: 'Section & note headings',
    defaultParent: 'main',
    recipeKeys: [
      'heading.section',
      'heading.page',
      'heading.small',
      'heading.medium',
      'heading.large',
      'notes.heading',
    ],
    exampleRoute: '/',
    exampleSurface: 'Section titles & headings',
  },
  metadata: {
    label: 'Secondary metadata & counts',
    defaultParent: 'main',
    recipeKeys: ['metadata'],
    exampleRoute: '/',
    exampleSurface: 'Timestamps & status metadata',
  },
  menu: {
    label: 'Interface & menus',
    defaultParent: 'main',
    recipeKeys: ['ui.menu', 'ui.label', 'ui.section', 'ui.group', 'ui.nav-title'],
    exampleRoute: '/',
    exampleSurface: 'Context menus, command palette & navigation',
  },
  codeBlock: {
    label: 'Code & terminal',
    defaultParent: 'code',
    recipeKeys: ['code'],
    exampleRoute: '/code',
    exampleSurface: 'Code blocks & terminal',
  },
}

export type TypographyRoleBindingMode = 'inherit' | 'override' | 'link'

export type TypographyLeafOverride = {
  mode: TypographyRoleBindingMode
  /** Target parent or sibling role when `mode === 'link'`. */
  linkedTo?: TypographyParentRole | TypographyLeafRole
  family?: string
  sizeRem?: number
  weight?: number
  lineHeightRatio?: number
  trackingEm?: number
  variableAxes?: Record<string, number>
}

export type TypographyCustomizationInput = {
  mainFamily?: string
  humanFamily?: string
  codeFamily?: string
  roles?: Partial<Record<TypographyLeafRole, TypographyLeafOverride>>
}

type TypographyRoleMap = Partial<Record<TypographyLeafRole, TypographyLeafOverride>>

/** The leaf a role's family comes from next, or null when it ends at a parent face. */
function nextTypographyLeaf(
  leaf: TypographyLeafRole,
  roles: TypographyRoleMap,
): TypographyLeafRole | null {
  const entry = roles[leaf]
  if (!entry || entry.mode === 'inherit')
    return leaf === 'draftHeading' ? 'draft' : null
  if (
    entry.mode === 'link' &&
    entry.linkedTo &&
    entry.linkedTo !== 'main' &&
    entry.linkedTo !== 'human' &&
    entry.linkedTo !== 'code'
  )
    return entry.linkedTo
  return null
}

/**
 * The roles that sit on a link loop in these bindings, e.g. draft → sent →
 * draft (C13-03: reject cycles before applying). Empty when every role
 * reaches a face.
 */
export function typographyLinkCycleRoles(
  roles: TypographyRoleMap | undefined,
): TypographyLeafRole[] {
  if (!roles) return []
  const onCycle = new Set<TypographyLeafRole>()
  for (const start of Object.keys(TYPOGRAPHY_LEAF_METADATA) as TypographyLeafRole[]) {
    const path: TypographyLeafRole[] = []
    let at: TypographyLeafRole | null = start
    while (at && !path.includes(at)) {
      path.push(at)
      at = nextTypographyLeaf(at, roles)
    }
    if (at) for (const leaf of path.slice(path.indexOf(at))) onCycle.add(leaf)
  }
  return [...onCycle]
}

/**
 * The same bindings with every link that closes a loop let go, so a role on
 * the loop inherits its usual face. Stored data written before cycles were
 * refused must still render, never crash the scope that reads it.
 */
export function breakTypographyLinkCycles(
  roles: TypographyRoleMap | undefined,
): TypographyRoleMap | undefined {
  const looped = typographyLinkCycleRoles(roles)
  if (!roles || looped.length === 0) return roles
  const next: TypographyRoleMap = { ...roles }
  for (const leaf of looped)
    if (next[leaf]?.mode === 'link') delete next[leaf]
  return next
}

export type ResolvedTypographyRoleSummary = {
  role: TypographyLeafRole
  label: string
  effectiveFamily: string
  familyStack: readonly string[]
  mode: TypographyRoleBindingMode
  inheritedFrom: TypographyParentRole | TypographyLeafRole
  detached: boolean
  sizeRem: number
  lineHeightRatio: number
  weight: number
  trackingEm: number
  capability: ReturnType<typeof inspectFontCapability>
  /** The stored binding for this role, if any: a metric edit keeps its family source and other metrics. */
  binding?: TypographyLeafOverride
}

export type ParentUsageSummary = {
  parent: TypographyParentRole
  effectiveFamily: string
  usedInCount: number
  overriddenInCount: number
  allTargetsMasked: boolean
  activeConsumers: TypographyLeafRole[]
  overriddenConsumers: TypographyLeafRole[]
  summaryText: string
}

/**
 * Resolves the complete parent -> leaf typography inheritance graph with cycle detection,
 * producing both updated `CompleteTypeRecipe` records and "Used in X places, overridden in Y"
 * diagnostics for Settings and Inspect (C13-02, C13-03, C13-05).
 */
export function resolveTypographyHierarchy(
  baseRecipes: Readonly<Record<string, CompleteTypeRecipe>>,
  customization?: TypographyCustomizationInput,
): {
  parentFamilies: Record<TypographyParentRole, string>
  typeRecipes: Record<string, CompleteTypeRecipe>
  leaves: Record<TypographyLeafRole, ResolvedTypographyRoleSummary>
  parentUsage: Record<TypographyParentRole, ParentUsageSummary>
} {
  const parentFamilies: Record<TypographyParentRole, string> = {
    main: customization?.mainFamily?.trim() || 'IBM Plex Sans',
    human: customization?.humanFamily?.trim() || 'Manrope',
    code: customization?.codeFamily?.trim() || 'Paper Mono',
  }

  const nextRecipes: Record<string, CompleteTypeRecipe> = { ...baseRecipes }
  const roleMap = customization?.roles ?? {}

  const resolveLeafFamily = (
    leaf: TypographyLeafRole,
    visited = new Set<string>(),
  ): {
    family: string
    mode: TypographyRoleBindingMode
    source: TypographyParentRole | TypographyLeafRole
    detached: boolean
  } => {
    if (visited.has(leaf)) {
      throw new Error(`Typography role link cycle detected at "${leaf}".`)
    }
    visited.add(leaf)
    const meta = TYPOGRAPHY_LEAF_METADATA[leaf]
    const entry = roleMap[leaf]
    if (!entry || entry.mode === 'inherit') {
      if (leaf === 'draftHeading') {
        const draftRes = resolveLeafFamily('draft', visited)
        if (draftRes.detached) {
          return {
            family: draftRes.family,
            mode: 'inherit',
            source: 'draft',
            detached: false,
          }
        }
      }
      return {
        family: parentFamilies[meta.defaultParent],
        mode: 'inherit',
        source: meta.defaultParent,
        detached: false,
      }
    }
    if (entry.mode === 'link' && entry.linkedTo) {
      if (
        entry.linkedTo === 'main' ||
        entry.linkedTo === 'human' ||
        entry.linkedTo === 'code'
      ) {
        return {
          family: parentFamilies[entry.linkedTo],
          mode: 'link',
          source: entry.linkedTo,
          detached: entry.linkedTo !== meta.defaultParent,
        }
      }
      const target = resolveLeafFamily(entry.linkedTo, visited)
      return {
        family: target.family,
        mode: 'link',
        source: entry.linkedTo,
        detached: true,
      }
    }
    if (entry.mode === 'override' && entry.family?.trim()) {
      return {
        family: entry.family.trim(),
        mode: 'override',
        source: meta.defaultParent,
        detached: true,
      }
    }
    // Partial metric override (size/weight/line-height) while keeping inherited family
    return {
      family: parentFamilies[meta.defaultParent],
      mode: entry.mode,
      source: meta.defaultParent,
      detached: Boolean(
        entry.sizeRem !== undefined ||
          entry.weight !== undefined ||
          entry.lineHeightRatio !== undefined ||
          entry.trackingEm !== undefined,
      ),
    }
  }

  const leaves = {} as Record<TypographyLeafRole, ResolvedTypographyRoleSummary>

  for (const leaf of Object.keys(TYPOGRAPHY_LEAF_METADATA) as TypographyLeafRole[]) {
    const meta = TYPOGRAPHY_LEAF_METADATA[leaf]
    const entry = roleMap[leaf]
    const resolved = resolveLeafFamily(leaf)
    const category = meta.defaultParent === 'code' ? 'mono' : 'sans'
    const stack = resolveFontFamilyStack(resolved.family, category)
    const cap = inspectFontCapability(resolved.family)
    const primaryKey = meta.recipeKeys[0]!
    const basePrimary =
      nextRecipes[primaryKey] ?? CDF13_DEFAULT_TYPE_RECIPES[primaryKey]!

    // Clamp weight to the chosen font's actual supported weight range (no silent synthetic bold!).
    const clampWeight = (w: number) =>
      Math.min(cap.weightRange[1], Math.max(cap.weightRange[0], w))

    const sizeScale =
      entry?.sizeRem !== undefined && basePrimary.sizeRem > 0
        ? entry.sizeRem / basePrimary.sizeRem
        : 1

    for (const rKey of meta.recipeKeys) {
      const existing = nextRecipes[rKey] ?? CDF13_DEFAULT_TYPE_RECIPES[rKey]
      if (!existing) continue
      const isPrimary = rKey === primaryKey
      nextRecipes[rKey] = {
        ...existing,
        familyStack: stack,
        sizeRem:
          entry?.sizeRem !== undefined
            ? isPrimary
              ? entry.sizeRem
              : Number((existing.sizeRem * sizeScale).toFixed(4))
            : existing.sizeRem,
        lineHeightRatio:
          entry?.lineHeightRatio !== undefined
            ? entry.lineHeightRatio
            : existing.lineHeightRatio,
        weight: clampWeight(
          entry?.weight !== undefined ? entry.weight : existing.weight,
        ),
        trackingEm:
          entry?.trackingEm !== undefined
            ? entry.trackingEm
            : existing.trackingEm,
        opticalSizing: 'none',
        variableAxes: entry?.variableAxes ?? existing.variableAxes,
      }
    }

    const updatedPrimary = nextRecipes[primaryKey] ?? basePrimary
    leaves[leaf] = {
      role: leaf,
      label: meta.label,
      effectiveFamily: resolved.family,
      familyStack: stack,
      mode: resolved.mode,
      inheritedFrom: resolved.source,
      detached: resolved.detached,
      sizeRem: updatedPrimary.sizeRem,
      lineHeightRatio: updatedPrimary.lineHeightRatio,
      weight: updatedPrimary.weight,
      trackingEm: updatedPrimary.trackingEm,
      capability: cap,
      ...(entry ? { binding: entry } : {}),
    }
  }

  const parentUsage = {} as Record<TypographyParentRole, ParentUsageSummary>
  for (const parent of ['main', 'human', 'code'] as const) {
    const defaultLeaves = (
      Object.keys(TYPOGRAPHY_LEAF_METADATA) as TypographyLeafRole[]
    ).filter((l) => TYPOGRAPHY_LEAF_METADATA[l].defaultParent === parent)
    const activeConsumers: TypographyLeafRole[] = []
    const overriddenConsumers: TypographyLeafRole[] = []
    for (const l of Object.keys(TYPOGRAPHY_LEAF_METADATA) as TypographyLeafRole[]) {
      const summary = leaves[l]
      const meta = TYPOGRAPHY_LEAF_METADATA[l]
      const usesParent =
        (summary.mode === 'inherit' && meta.defaultParent === parent) ||
        (summary.mode === 'link' && summary.inheritedFrom === parent) ||
        (summary.mode === 'override' &&
          !roleMap[l]?.family &&
          meta.defaultParent === parent)
      if (usesParent) {
        activeConsumers.push(l)
      } else if (meta.defaultParent === parent) {
        overriddenConsumers.push(l)
      }
    }
    const allMasked = defaultLeaves.length > 0 && activeConsumers.length === 0
    const summaryText = allMasked
      ? `Masked in all ${overriddenConsumers.length} places — relink ${overriddenConsumers.map((r) => TYPOGRAPHY_LEAF_METADATA[r].label).join(', ')} to see changes.`
      : overriddenConsumers.length > 0
        ? `Used in ${activeConsumers.length} ${activeConsumers.length === 1 ? 'place' : 'places'}, overridden in ${overriddenConsumers.length}`
        : `Used in ${activeConsumers.length} ${activeConsumers.length === 1 ? 'place' : 'places'}`
    parentUsage[parent] = {
      parent,
      effectiveFamily: parentFamilies[parent],
      usedInCount: activeConsumers.length,
      overriddenInCount: overriddenConsumers.length,
      allTargetsMasked: allMasked,
      activeConsumers,
      overriddenConsumers,
      summaryText,
    }
  }

  return {
    parentFamilies,
    typeRecipes: nextRecipes,
    leaves,
    parentUsage,
  }
}

/**
 * Calibrated reading column width formula from C13-05:
 *   columnWidth = min(W, 4 * round((N * a) / 4))
 * where `W` is available width in CSS px, `N` is target character count (e.g. 80 comfortable,
 * 100 wide, or custom target), and `a` is measured advance per grapheme in CSS px.
 */
export function computeCalibratedMeasureCssPx(params: {
  availableWidthCssPx: number
  targetCharacters: number
  advancePerGraphemeCssPx: number
}): number {
  const W = Math.max(0, params.availableWidthCssPx)
  const N = Math.max(20, params.targetCharacters)
  const a = Math.max(1, params.advancePerGraphemeCssPx)
  return Math.min(W, 4 * Math.round((N * a) / 4))
}

/**
 * Computes body-line-height-derived vertical rhythm tokens from C13-05:
 *   paragraphSpace = 0.75 * H
 *   sectionBefore  = 1.25 * H
 *   sectionAfter   = 0.40 * H
 *   listItemGap    = 0.25 * H
 */
export function computeProseVerticalRhythm(
  bodyLineHeightCssPx: number,
  multipliers?: {
    paragraph?: number
    sectionBefore?: number
    sectionAfter?: number
    listItem?: number
  },
): {
  paragraphSpacePx: number
  sectionBeforePx: number
  sectionAfterPx: number
  listItemGapPx: number
} {
  const H = Math.max(12, bodyLineHeightCssPx)
  return {
    paragraphSpacePx: Number(
      (H * (multipliers?.paragraph ?? 0.75)).toFixed(2),
    ),
    sectionBeforePx: Number(
      (H * (multipliers?.sectionBefore ?? 1.25)).toFixed(2),
    ),
    sectionAfterPx: Number(
      (H * (multipliers?.sectionAfter ?? 0.4)).toFixed(2),
    ),
    listItemGapPx: Number((H * (multipliers?.listItem ?? 0.25)).toFixed(2)),
  }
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
  fontOpticalSizing: 'auto' | 'none'
  fontVariationSettings: string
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
  const axesEntries = recipe.variableAxes
    ? Object.entries(recipe.variableAxes)
    : []
  const fontVariationSettings =
    axesEntries.length > 0
      ? axesEntries.map(([axis, val]) => `"${axis}" ${val}`).join(', ')
      : 'normal'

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
    fontOpticalSizing: recipe.opticalSizing,
    fontVariationSettings,
    fontVariantLigatures: useLigatures
      ? 'common-ligatures'
      : 'no-common-ligatures no-discretionary-ligatures no-contextual',
    fontVariantNumeric: recipe.numericVariant,
  }
}
