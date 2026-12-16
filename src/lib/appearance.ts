// SOURCING: Zustand persist, Zod and Culori, extended for CDF 1.3 (C13-01..05, C13-07..09, C13-12).
// - Single authoritative appearance & CDF 1.3 resolver (`resolveAppearance`) deriving CSS custom
//   properties, type recipes, corner geometry, theme fields, portal styles, and export snapshots.
// - Volatile preview transaction (`previewTransaction`) that NEVER writes uncommitted edits to
//   `localStorage`, with undo/redo, compare-with-saved, and crash/tab-close isolation (C13-04, V08).
// - Immutable revision history (`revisionHistory`, `lastKnownGood`), persisted `customProfiles`,
//   concurrent cross-tab rebase/conflict detection, pin-conflict diagnosis, group reset, reversible
//   factory reset, startup Safe Appearance Mode, and authorized agent appearance proposals (V09, V17).

import { wcagContrast } from 'culori'
import { z } from 'zod'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import {
  COLOR_PAIRS,
  COLOR_ROLES,
  MATERIALS,
  PALETTES,
  SURFACE_ROLES,
  TEXT_RECIPES,
} from './appearance-policy'
import type { Material, SurfaceRole } from './appearance-policy'
import { paletteTokens } from '../../scripts/palettes'
import {
  lookProperties,
  resolveLook,
  terminalOverrideSchema,
} from './workbench/terminal-appearance'
import type { CdfControlGroup } from './cdf/controls-registry'
import { cornerShapeToExponent } from './cdf/color-material'
import type { CornerRecipe, CornerShapeKind } from './cdf/color-material'
import {
  BUILTIN_CDF_PROFILES,
  importCdfProfilePayload,
  resetProfileOverride,
  resolveCdfProfile,
} from './cdf/profiles'
import type {
  CdfEnvironmentCapabilities,
  CdfProfileRecord,
  ProfileImportReceipt,
  ResolvedCdfProfile,
} from './cdf/profiles'
import { BUILTIN_THEME_FIELD_PRESETS } from './cdf/theme-field'
import type {
  ThemeFieldDescription,
} from './cdf/theme-field'
import type {
  TypographyCustomizationInput,
  TypographyLeafOverride,
  TypographyLeafRole,
} from './cdf/typography'

export const APPEARANCE_STORAGE_KEY = 'theorem-ui:appearance'
export const APPEARANCE_VERSION = 1
const MAX_REVISION_HISTORY = 20

const paletteSchema = z.enum(PALETTES.map(({ value }) => value))
const presetSchema = z.enum(['calm', 'expressive'])
const modeSchema = z.enum(['system', 'light', 'dark'])
const material = z.enum(MATERIALS)
const density = z.enum(['compact', 'comfortable', 'touch'])
const reading = z.enum(['comfortable', 'wide', 'custom'])
const layout = z.enum(['conversation', 'sidecar'])
const motion = z.enum(['system', 'reduced', 'off'])
export const previewPreferenceSchema = z.enum(['pixel', 'full_fidelity'])
const scale = z.number().min(0.75).max(2)
const fontFamily = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u)
const lineHeight = z.number().min(1.1).max(2.5)
const measure = z.number().min(20).max(120)
const opaqueHex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'Use an opaque, six-digit sRGB hex color.')

const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')

export const customCssSchema = z
  .string()
  .max(20_000, 'Keep custom CSS under 20,000 characters.')
  .refine(
    (css) => !css.includes('\\'),
    'Custom CSS cannot use backslash escapes.',
  )
  .refine(
    (css) => !/@import/i.test(uncommented(css)),
    'Custom CSS cannot use @import.',
  )
  .refine(
    (css) => !/(?:url|src)\((?!\s*['"]?\s*data:)/i.test(uncommented(css)),
    'Custom CSS can only use data: URLs.',
  )
  .refine(
    (css) => !/(?:image-set|image|cross-fade)\(/i.test(uncommented(css)),
    'Custom CSS cannot use image-set(), image() or cross-fade(); use url() with a data: URL.',
  )

const customColorRoles = z.enum([...new Set(Object.values(COLOR_ROLES))])
const customColors = z.partialRecord(customColorRoles, opaqueHex)

export const EDITABLE_COLOR_ROLES = [
  {
    token: 'surface-neutral',
    label: 'Canvas',
    hint: 'Reading and long-running work',
  },
  {
    token: 'surface-raised',
    label: 'Raised surface',
    hint: 'Cards, previews and popovers',
  },
  {
    token: 'surface-sidebar',
    label: 'Navigation',
    hint: 'The sidebar and rail',
  },
  { token: 'surface-composer', label: 'Composer', hint: 'Where you write' },
  {
    token: 'surface-user-message',
    label: 'Your messages',
    hint: 'The background behind your chat messages',
  },
  {
    token: 'surface-artifact',
    label: 'Artifacts',
    hint: 'The background behind generated content',
  },
  {
    token: 'surface-hover',
    label: 'Hover surface',
    hint: 'Rows and items under the pointer',
  },
  {
    token: 'surface-selected',
    label: 'Selection',
    hint: 'The chosen row or item',
  },
  { token: 'ink', label: 'Primary ink', hint: 'Body text' },
  { token: 'ink-muted', label: 'Secondary ink', hint: 'Labels and metadata' },
  {
    token: 'attention-ink',
    label: 'Code ink',
    hint: 'Inline code on reading surfaces',
  },
  {
    token: 'redwood',
    label: 'Accent',
    hint: 'Brand, active selection, emphasis',
  },
  {
    token: 'redwood-hover',
    label: 'Accent hover',
    hint: 'The accent fill under the pointer',
  },
  {
    token: 'redwood-pressed',
    label: 'Accent pressed',
    hint: 'The accent fill while pressed',
  },
  { token: 'redwood-ink', label: 'Accent ink', hint: 'Links and accent text' },
  { token: 'on-redwood', label: 'On accent', hint: 'Text on the accent fill' },
  {
    token: 'action-ink',
    label: 'Action',
    hint: 'An action available now or a pending decision',
  },
  {
    token: 'action-container',
    label: 'Action fill',
    hint: 'The action accent as a background',
  },
  {
    token: 'insight-ink',
    label: 'Insight',
    hint: 'A learned relationship or capture confirmation',
  },
  {
    token: 'insight-container',
    label: 'Insight fill',
    hint: 'The insight accent as a background',
  },
  { token: 'teal-ink', label: 'Success', hint: 'A completed outcome' },
  {
    token: 'teal-container',
    label: 'Success fill',
    hint: 'Success as a background',
  },
  { token: 'ochre-ink', label: 'Warning', hint: 'Caution' },
  {
    token: 'ochre-container',
    label: 'Warning fill',
    hint: 'Warning as a background',
  },
  { token: 'error-ink', label: 'Error', hint: 'A failed outcome' },
  {
    token: 'error-container',
    label: 'Error fill',
    hint: 'Error as a background',
  },
  {
    token: 'error-solid',
    label: 'Destructive action',
    hint: 'The fill for destructive buttons',
  },
  {
    token: 'on-error',
    label: 'On destructive action',
    hint: 'Text on destructive buttons',
  },
  { token: 'focus', label: 'Focus ring', hint: 'Keyboard focus' },
  {
    token: 'line-separator',
    label: 'Separator',
    hint: 'Hairlines between rows',
  },
  {
    token: 'line-control',
    label: 'Control boundary',
    hint: 'Borders of fields and controls',
  },
  {
    token: 'series-1',
    label: 'Data series 1',
    hint: 'First chart series: line, markers and legend',
  },
  {
    token: 'series-2',
    label: 'Data series 2',
    hint: 'Second chart series',
  },
  {
    token: 'series-3',
    label: 'Data series 3',
    hint: 'Third chart series',
  },
  {
    token: 'series-4',
    label: 'Data series 4',
    hint: 'Fourth chart series',
  },
  {
    token: 'series-5',
    label: 'Data series 5',
    hint: 'Fifth chart series',
  },
] as const satisfies readonly { token: string; label: string; hint: string }[]

const hue = z.number().min(0).max(360)

export const paletteRecipeSchema = z.strictObject({
  base: paletteSchema,
  hue: hue.optional(),
  tint: z.number().min(0).max(3).optional(),
  depth: z.number().min(0.4).max(2).optional(),
  contrast: z.number().min(0.85).max(1.3).optional(),
  accent: hue.optional(),
  colour: z.number().min(0.4).max(1.5).optional(),
  success: hue.optional(),
  warning: hue.optional(),
  error: hue.optional(),
  action: hue.optional(),
  insight: hue.optional(),
  pins: z
    .strictObject({
      light: customColors.optional(),
      dark: customColors.optional(),
    })
    .optional(),
})
export type PaletteRecipeInput = z.infer<typeof paletteRecipeSchema>

export const customPaletteSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(60),
    light: customColors,
    dark: customColors,
    recipe: paletteRecipeSchema.optional(),
  })
  .superRefine((palette, context) => {
    const colors = completeCustomPalette(palette)
    for (const mode of ['light', 'dark'] as const) {
      for (const { foreground, background, minimum } of COLOR_PAIRS) {
        const ink = colors[mode][COLOR_ROLES[foreground]]
        const fill = colors[mode][COLOR_ROLES[background]]
        if (ink && fill && wcagContrast(ink, fill) < minimum) {
          context.addIssue({
            code: 'custom',
            path: [mode, foreground],
            message: `${foreground} on ${background} needs ${minimum}:1 contrast.`,
          })
        }
      }
    }
  })

export type PinConflictReport = {
  mode: 'light' | 'dark'
  foregroundRole: string
  foregroundToken: string
  foregroundHex: string
  backgroundRole: string
  backgroundToken: string
  backgroundHex: string
  measuredContrast: number
  requiredContrast: number
  oneClickFixes: Array<{
    label: string
    unpinToken: string
    previewHex: string
  }>
}

/**
 * Checks whether two pinned semantic colors conflict with a hard contrast requirement,
 * naming both conflicting settings and providing one-click feasible fixes (C13-03, V09).
 */
export function detectPalettePinConflicts(
  pins: {
    light?: Record<string, string | undefined>
    dark?: Record<string, string | undefined>
  },
  fallbackModeColors?: {
    light: Record<string, string>
    dark: Record<string, string>
  },
): PinConflictReport[] {
  const conflicts: PinConflictReport[] = []
  for (const mode of ['light', 'dark'] as const) {
    const modePins = pins[mode]
    if (!modePins) continue
    const defaults = fallbackModeColors?.[mode] ?? DEFAULT_TOKENS?.[mode] ?? {}
    for (const { foreground, background, minimum } of COLOR_PAIRS) {
      const fgToken = COLOR_ROLES[foreground]
      const bgToken = COLOR_ROLES[background]
      const fgPin = modePins[fgToken]
      const bgPin = modePins[bgToken]
      if (!fgPin || !bgPin) continue
      const cr = wcagContrast(fgPin, bgPin)
      if (cr < minimum) {
        const defaultFg = defaults[fgToken] ?? (mode === 'light' ? '#1f2328' : '#e6edf3')
        const defaultBg = defaults[bgToken] ?? (mode === 'light' ? '#ffffff' : '#16181a')
        conflicts.push({
          mode,
          foregroundRole: foreground,
          foregroundToken: fgToken,
          foregroundHex: fgPin,
          backgroundRole: background,
          backgroundToken: bgToken,
          backgroundHex: bgPin,
          measuredContrast: Number(cr.toFixed(2)),
          requiredContrast: minimum,
          oneClickFixes: [
            {
              label: `Unpin ${foreground} (${fgToken}) in ${mode}`,
              unpinToken: fgToken,
              previewHex: defaultFg,
            },
            {
              label: `Unpin ${background} (${bgToken}) in ${mode}`,
              unpinToken: bgToken,
              previewHex: defaultBg,
            },
          ],
        })
      }
    }
  }
  return conflicts
}

export const customFontInputSchema = z.strictObject({
  textFamily: fontFamily,
  codeFamily: fontFamily.optional(),
  contentLineHeight: lineHeight.optional(),
  uiLineHeight: lineHeight.optional(),
  codeLineHeight: lineHeight.optional(),
  comfortableMeasure: measure.optional(),
  wideMeasure: measure.optional(),
})

const calibratedFontSchema = customFontInputSchema
  .extend({
    comfortableMeasure: measure,
    wideMeasure: measure,
  })
  .refine(
    ({ comfortableMeasure, wideMeasure }) => comfortableMeasure <= wideMeasure,
    {
      path: ['wideMeasure'],
      message:
        'The wide measure must be at least as large as the comfortable measure.',
    },
  )

// CDF 1.3 structured sub-schemas (C13-02)
const typographyLeafRoles = [
  'answer',
  'sent',
  'draft',
  'draftHeading',
  'notes',
  'headings',
  'metadata',
  'menu',
  'codeBlock',
] as const

const typographyTargetRoles = [
  'main',
  'human',
  'code',
  ...typographyLeafRoles,
] as const

export const typographyLeafOverrideSchema = z.strictObject({
  mode: z.enum(['inherit', 'override', 'link']),
  linkedTo: z.enum(typographyTargetRoles).optional(),
  family: fontFamily.optional(),
  sizeRem: z.number().min(0.625).max(3).optional(),
  weight: z.number().min(100).max(900).optional(),
  lineHeightRatio: lineHeight.optional(),
  trackingEm: z.number().min(-0.1).max(0.25).optional(),
  variableAxes: z.record(z.string().max(8), z.number().finite()).optional(),
})

export const typographyCustomizationSchema = z.strictObject({
  mainFamily: fontFamily.optional(),
  humanFamily: fontFamily.optional(),
  codeFamily: fontFamily.optional(),
  roles: z
    .partialRecord(z.enum(typographyLeafRoles), typographyLeafOverrideSchema)
    .optional(),
})

export const readingMeasureSchema = z.strictObject({
  mode: z.enum(['comfortable', 'wide', 'custom']).optional(),
  customChars: z.number().min(45).max(120).optional(),
  paragraphRhythm: z.number().min(0.35).max(1.5).optional(),
  sectionSpacing: z.number().min(0.6).max(2.5).optional(),
  listIndentEm: z.number().min(0.75).max(3).optional(),
  codeWrapping: z.enum(['nowrap', 'wrap']).optional(),
  diagramMaxWidthPx: z.number().min(480).max(1440).optional(),
})

const cornerShapeSchema = z.enum(['square', 'round', 'squircle'])
const cornerRoleKeys = [
  'composer',
  'navigation',
  'popover',
  'artifact',
  'user-message',
  'control',
] as const
export type CornerRoleKey = (typeof cornerRoleKeys)[number]

export const roleCornerOverrideSchema = z.strictObject({
  shape: cornerShapeSchema.optional(),
  radiusPx: z.number().min(0).max(48).optional(),
  exponent: z.number().min(2).max(12).optional(),
  borderPx: z.number().min(0).max(4).optional(),
})

export const cornersCustomizationSchema = z.strictObject({
  shape: cornerShapeSchema.optional(),
  composerRadiusPx: z.number().min(0).max(40).optional(),
  exponent: z.number().min(2).max(12).optional(),
  borderPx: z.number().min(0).max(4).optional(),
  roleCorners: z
    .partialRecord(z.enum(cornerRoleKeys), roleCornerOverrideSchema)
    .optional(),
})

export const materialSurfaceTuningSchema = z.strictObject({
  tintAlpha: z.number().min(0).max(1).optional(),
  transmission: z.number().min(0).max(1).optional(),
  blurPx: z.number().min(0).max(40).optional(),
  refractionPx: z.number().min(0).max(24).optional(),
  grainAlpha: z.number().min(0).max(0.25).optional(),
  shadowScale: z.number().min(0).max(2).optional(),
  readabilityTarget: z.number().min(4.5).max(9).optional(),
})

const themeFieldStopSchema = z.strictObject({
  position: z.number().min(0).max(1),
  color: opaqueHex,
  opacity: z.number().min(0).max(1).optional(),
})

const themeFieldRadialLobeSchema = z.strictObject({
  id: z.string().min(1).max(60),
  label: z.string().max(80).optional(),
  centerX: z.number().min(-0.5).max(1.5),
  centerY: z.number().min(-0.5).max(1.5),
  radiusX: z.number().min(0.05).max(2),
  radiusY: z.number().min(0.05).max(2),
  falloff: z.enum(['smooth', 'gaussian', 'quadratic']),
  color: opaqueHex,
  opacity: z.number().min(0).max(1),
})

export const themeFieldDescriptionSchema = z.strictObject({
  version: z.literal(1),
  kind: z.enum(['solid', 'legacy-vertical', 'multistop-linear', 'layered']),
  angleDeg: z.number().min(0).max(360),
  interpolationSpace: z.enum(['oklab', 'srgb', 'linear-srgb']),
  depth: z.number().min(0).max(2),
  solidColor: opaqueHex,
  legacyFrom: opaqueHex.optional(),
  legacyShade: opaqueHex.optional(),
  stops: z.array(themeFieldStopSchema).max(16),
  radialLobes: z.array(themeFieldRadialLobeSchema).max(8),
})

export const backgroundFieldCustomizationSchema = z.strictObject({
  presetId: z
    .enum([
      'deep-vertical',
      'obsidian-dual-lobe',
      'porcelain-warm-field',
      'flat-calm',
      'custom',
    ])
    .optional(),
  depth: z.number().min(0).max(2).optional(),
  light: themeFieldDescriptionSchema.optional(),
  dark: themeFieldDescriptionSchema.optional(),
})

export const geometryCustomizationSchema = z.strictObject({
  composerLineBudget: z.number().int().min(3).max(14).optional(),
  composerWidthScale: z.number().min(0.85).max(1.35).optional(),
  navigationWidthPx: z.number().min(180).max(420).optional(),
  inspectorWidthPx: z.number().min(220).max(520).optional(),
  controlMinPx: z.number().min(24).max(52).optional(),
  iconSizePx: z.number().min(12).max(24).optional(),
})

export const motionPolicyCustomizationSchema = z.strictObject({
  mode: z.enum(['system', 'reduced', 'off']).optional(),
  tempo: z.number().min(0.5).max(1.5).optional(),
  readingMotion: z.enum(['subtle', 'off']).optional(),
  sendMotion: z.enum(['subtle', 'off']).optional(),
  openMotion: z.enum(['standard', 'subtle', 'off']).optional(),
  dragMotion: z.enum(['standard', 'off']).optional(),
})

export const readingAloudCustomizationSchema = z.strictObject({
  follow: z.boolean().optional(),
  emphasis: z.enum(['sentence', 'word', 'subtle', 'none']).optional(),
  speed: z.number().min(0.75).max(2).optional(),
  highlightOpacity: z.number().min(0.08).max(0.6).optional(),
  autoFollowMarginPx: z.number().min(24).max(240).optional(),
  diagramPolicy: z.enum(['explain', 'skip']).optional(),
  codePolicy: z.enum(['summarize', 'read']).optional(),
})

const scopedLeafPatchSchema = z
  .strictObject({
    density,
    materials: z.partialRecord(z.enum(SURFACE_ROLES), material),
    corners: cornersCustomizationSchema,
    typography: typographyCustomizationSchema,
    scales: z.strictObject({ content: scale, ui: scale, code: scale }).partial(),
  })
  .partial()

export const scopedOverridesSchema = z.strictObject({
  workspaces: z.record(z.string().max(120), scopedLeafPatchSchema).optional(),
  surfaceFamilies: z
    .record(z.string().max(80), scopedLeafPatchSchema)
    .optional(),
  instances: z.record(z.string().max(120), scopedLeafPatchSchema).optional(),
})

const appearanceOptionsSchema = z
  .strictObject({
    palette: z.union([paletteSchema, z.literal('custom')]),
    customPalette: customPaletteSchema,
    density,
    reading,
    layout,
    motion,
    preview: previewPreferenceSchema,
    css: customCssSchema,
    terminal: terminalOverrideSchema,
    scales: z
      .strictObject({ content: scale, ui: scale, code: scale })
      .partial(),
    materials: z
      .partialRecord(z.enum(SURFACE_ROLES), material)
      .transform((materials) => {
        delete materials['assistant-reading']
        return materials
      }),
    cdfProfileId: z.string().min(1).max(80),
    contrastTarget: z.number().min(4.5).max(9),
    typography: typographyCustomizationSchema,
    readingMeasure: readingMeasureSchema,
    corners: cornersCustomizationSchema,
    materialTuning: z.partialRecord(
      z.enum(SURFACE_ROLES),
      materialSurfaceTuningSchema,
    ),
    backgroundField: backgroundFieldCustomizationSchema,
    geometry: geometryCustomizationSchema,
    motionPolicy: motionPolicyCustomizationSchema,
    readingAloud: readingAloudCustomizationSchema,
    scopedOverrides: scopedOverridesSchema,
  })
  .partial()

function checkCustomPalette({
  palette,
  customPalette,
}: z.infer<typeof appearanceOptionsSchema>) {
  return palette !== 'custom' || customPalette !== undefined
}

export const appearanceOverridesSchema = appearanceOptionsSchema
  .extend({ font: calibratedFontSchema.optional() })
  .refine(checkCustomPalette, {
    path: ['customPalette'],
    message: 'Select a validated custom palette.',
  })

export const appearanceSelectionSchema = z.strictObject({
  preset: presetSchema,
  overrides: appearanceOverridesSchema,
})

export const appearanceDocumentSchema = appearanceSelectionSchema.extend({
  version: z.literal(APPEARANCE_VERSION),
  mode: modeSchema.optional(),
  life: z.boolean().optional(),
  overrides: appearanceOptionsSchema
    .extend({ font: customFontInputSchema.optional() })
    .refine(checkCustomPalette, {
      path: ['customPalette'],
      message: 'Select a validated custom palette.',
    }),
})

export type AppearancePreset = z.infer<typeof presetSchema>
export type AppearanceMode = z.infer<typeof modeSchema>
export type AppearanceInput = z.infer<
  typeof appearanceDocumentSchema
>['overrides']
export type AppearanceOverrides = z.infer<typeof appearanceOverridesSchema>
export type AppearanceSelection = z.infer<typeof appearanceSelectionSchema>

const flatMaterials = Object.fromEntries(
  SURFACE_ROLES.map((role) => [role, 'flat']),
) as Record<SurfaceRole, Material>

const presetDefaults = {
  calm: { materials: flatMaterials, life: false },
  expressive: {
    materials: {
      ...flatMaterials,
      canvas: 'paper',
      navigation: 'glass',
      composer: 'glass',
      'user-message': 'paper',
    },
    life: true,
  },
} as const

export const DEFAULT_APPEARANCE: AppearanceSelection = {
  preset: 'calm',
  overrides: {},
}

export function detectBrowserEnvironment(): CdfEnvironmentCapabilities {
  if (typeof window === 'undefined') return {}
  const mq = (q: string) => {
    try {
      return window.matchMedia(q).matches
    } catch {
      return false
    }
  }
  const backdropFilterSupported =
    typeof CSS === 'undefined' || typeof CSS.supports !== 'function'
      ? true
      : CSS.supports('backdrop-filter', 'blur(1px)') ||
        CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  const nativeCornerShapeSupported =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('corner-shape', 'squircle')

  return {
    prefersReducedMotion: mq('(prefers-reduced-motion: reduce)'),
    prefersReducedTransparency: mq('(prefers-reduced-transparency: reduce)'),
    forcedColorsActive: mq('(forced-colors: active)'),
    coarsePointer: mq('(pointer: coarse)'),
    backdropFilterSupported,
    nativeCornerShapeSupported,
  }
}

export function resolveAppearance(
  { preset, overrides }: AppearanceSelection,
  customProfiles?: Readonly<Record<string, CdfProfileRecord>>,
  options?: {
    environment?: CdfEnvironmentCapabilities
    safeMode?: boolean
    workspaceId?: string
    surfaceFamily?: string
    instanceId?: string
  },
) {
  const safeMode = Boolean(options?.safeMode)
  const defaults = presetDefaults[preset]
  const customPalette =
    !safeMode && overrides.customPalette
      ? completeCustomPalette(overrides.customPalette)
      : undefined
  const defaultProfileId =
    preset === 'expressive' ? 'theorem-expressive-v12' : 'theorem-calm-v12'
  const requestedProfileId = safeMode
    ? defaultProfileId
    : (overrides.cdfProfileId ?? defaultProfileId)
  const registry = safeMode
    ? BUILTIN_CDF_PROFILES
    : { ...BUILTIN_CDF_PROFILES, ...customProfiles }
  const activeProfileId =
    requestedProfileId in registry ? requestedProfileId : defaultProfileId

  const rawMaterials: Record<SurfaceRole, Material> = {
    ...defaults.materials,
    ...overrides.materials,
    'assistant-reading': 'flat' as const,
    chart: overrides.materials?.chart ?? ('glass' as const),
  }

  const resolvedScales = { content: 1, ui: 1, code: 1, ...overrides.scales }
  const resolvedDensity = overrides.density ?? 'comfortable'
  const requestedMotion =
    overrides.motionPolicy?.mode ?? overrides.motion ?? 'system'
  const resolvedPalette =
    safeMode && overrides.palette === 'custom'
      ? 'github-sharp'
      : (overrides.palette ?? 'github-sharp')

  // Merge legacy `overrides.font` (Appearance v1) into CDF 1.3 typography customization if present.
  const mergedTypography: TypographyCustomizationInput | undefined =
    overrides.typography || overrides.font
      ? {
          mainFamily:
            overrides.typography?.mainFamily ?? overrides.font?.textFamily,
          humanFamily: overrides.typography?.humanFamily,
          codeFamily:
            overrides.typography?.codeFamily ?? overrides.font?.codeFamily,
          roles: overrides.typography?.roles,
        }
      : undefined

  // Resolve background field preset + custom mode fields.
  const fieldPresetId = overrides.backgroundField?.presetId
  const baseFieldPair =
    fieldPresetId && fieldPresetId !== 'custom'
      ? BUILTIN_THEME_FIELD_PRESETS[fieldPresetId]
      : undefined
  const fieldDepth = overrides.backgroundField?.depth
  const applyDepth = (f: ThemeFieldDescription): ThemeFieldDescription =>
    fieldDepth !== undefined ? { ...f, depth: fieldDepth } : f

  const customLightField = overrides.backgroundField?.light
  const customDarkField = overrides.backgroundField?.dark

  // Scope sub-layers inside personalPreferences
  const wsScope = options?.workspaceId
    ? overrides.scopedOverrides?.workspaces?.[options.workspaceId]
    : undefined
  const familyScope = options?.surfaceFamily
    ? overrides.scopedOverrides?.surfaceFamilies?.[options.surfaceFamily]
    : undefined
  const instScope = options?.instanceId
    ? overrides.scopedOverrides?.instances?.[options.instanceId]
    : undefined

  const cdfProfile: ResolvedCdfProfile = resolveCdfProfile({
    profileId: activeProfileId,
    registry,
    environment: options?.environment,
    workspaceOverrides: wsScope
      ? {
          density: wsScope.density,
          scales: wsScope.scales,
          materials: wsScope.materials,
          cornerShape: wsScope.corners?.shape,
          composerRadiusPx: wsScope.corners?.composerRadiusPx,
          typography: wsScope.typography,
        }
      : undefined,
    personalPreferences: {
      palette: resolvedPalette,
      density: resolvedDensity,
      scales: overrides.scales,
      materials: overrides.materials,
      motion: requestedMotion,
      motionTempo: overrides.motionPolicy?.tempo,
      cornerShape: overrides.corners?.shape,
      composerRadiusPx: overrides.corners?.composerRadiusPx,
      composerLineBudget: overrides.geometry?.composerLineBudget,
      proseTargetContrast: overrides.contrastTarget,
      backgroundFieldPreset: fieldPresetId,
      backgroundFields:
        customLightField || customDarkField || (baseFieldPair && fieldDepth !== undefined)
          ? {
              light: customLightField
                ? applyDepth(customLightField)
                : baseFieldPair
                  ? applyDepth(baseFieldPair.light)
                  : undefined,
              dark: customDarkField
                ? applyDepth(customDarkField)
                : baseFieldPair
                  ? applyDepth(baseFieldPair.dark)
                  : undefined,
            }
          : undefined,
      typography: mergedTypography,
    },
    personalSurfaceFamilyPreferences: familyScope
      ? {
          density: familyScope.density,
          scales: familyScope.scales,
          materials: familyScope.materials,
          cornerShape: familyScope.corners?.shape,
          composerRadiusPx: familyScope.corners?.composerRadiusPx,
          typography: familyScope.typography,
        }
      : undefined,
    personalInstancePreferences: instScope
      ? {
          density: instScope.density,
          scales: instScope.scales,
          materials: instScope.materials,
          cornerShape: instScope.corners?.shape,
          composerRadiusPx: instScope.corners?.composerRadiusPx,
          typography: instScope.typography,
        }
      : undefined,
  })

  // Reflect environment-adapted materials when forced-colors or reduced-transparency intervened.
  const effectiveMaterials: Record<SurfaceRole, Material> = { ...rawMaterials }
  if (
    options?.environment?.forcedColorsActive ||
    options?.environment?.prefersReducedTransparency ||
    options?.environment?.backdropFilterSupported === false
  ) {
    for (const role of SURFACE_ROLES) {
      if (
        effectiveMaterials[role] === 'glass' ||
        effectiveMaterials[role] === 'liquid'
      ) {
        effectiveMaterials[role] = 'flat'
      }
    }
  }

  const cornerShape: CornerShapeKind = cdfProfile.cornerShape
  const composerRadiusPx =
    cornerShape === 'square'
      ? 0
      : (overrides.corners?.roleCorners?.composer?.radiusPx ??
        overrides.corners?.composerRadiusPx ??
        cdfProfile.composerRadiusPx)
  const composerShape: CornerShapeKind =
    overrides.corners?.roleCorners?.composer?.shape ?? cornerShape
  const composerExponent = cornerShapeToExponent(
    composerShape,
    overrides.corners?.roleCorners?.composer?.exponent ??
      overrides.corners?.exponent,
  )
  const composerCornerRecipe: CornerRecipe = {
    shape: composerShape,
    radiusPx: composerShape === 'square' ? 0 : composerRadiusPx,
    exponent: composerExponent,
  }

  const readingMode =
    overrides.readingMeasure?.mode ?? overrides.reading ?? 'comfortable'
  const customMeasureChars = overrides.readingMeasure?.customChars ?? 80
  const paragraphRhythm = overrides.readingMeasure?.paragraphRhythm ?? 0.75
  const sectionSpacing = overrides.readingMeasure?.sectionSpacing ?? 1.25
  const listIndentEm = overrides.readingMeasure?.listIndentEm ?? 1.5
  const codeWrapping = overrides.readingMeasure?.codeWrapping ?? 'nowrap'
  const diagramMaxWidthPx =
    overrides.readingMeasure?.diagramMaxWidthPx ?? 920

  const geometry = {
    composerLineBudget:
      overrides.geometry?.composerLineBudget ??
      cdfProfile.composerLineBudget ??
      6,
    composerWidthScale: overrides.geometry?.composerWidthScale ?? 1.1,
    navigationWidthPx: overrides.geometry?.navigationWidthPx ?? 248,
    inspectorWidthPx: overrides.geometry?.inspectorWidthPx ?? 340,
    controlMinPx: overrides.geometry?.controlMinPx,
    iconSizePx: overrides.geometry?.iconSizePx,
  }

  const motionPolicy = {
    mode: cdfProfile.motion,
    tempo: cdfProfile.motionTempo,
    readingMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (overrides.motionPolicy?.readingMotion ?? ('subtle' as const)),
    sendMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (overrides.motionPolicy?.sendMotion ?? ('subtle' as const)),
    openMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (overrides.motionPolicy?.openMotion ?? ('standard' as const)),
    dragMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (overrides.motionPolicy?.dragMotion ?? ('standard' as const)),
  }

  const readingAloud = {
    follow: overrides.readingAloud?.follow ?? true,
    emphasis: overrides.readingAloud?.emphasis ?? ('sentence' as const),
    speed: overrides.readingAloud?.speed ?? 1,
    highlightOpacity: overrides.readingAloud?.highlightOpacity ?? 0.22,
    autoFollowMarginPx: overrides.readingAloud?.autoFollowMarginPx ?? 96,
    diagramPolicy: overrides.readingAloud?.diagramPolicy ?? ('explain' as const),
    codePolicy: overrides.readingAloud?.codePolicy ?? ('summarize' as const),
  }

  const backgroundFields = {
    presetId:
      fieldPresetId ??
      ( effectiveMaterials.canvas === 'flat' && preset === 'calm'
        ? cdfProfile.backgroundFieldPreset
        : cdfProfile.backgroundFieldPreset),
    light: applyDepth(customLightField ?? cdfProfile.backgroundFields.light),
    dark: applyDepth(customDarkField ?? cdfProfile.backgroundFields.dark),
  }

  return {
    preset,
    palette: resolvedPalette,
    customPalette,
    font: overrides.font,
    density: cdfProfile.density,
    reading: readingMode,
    readingMeasure: {
      mode: readingMode,
      customChars: customMeasureChars,
      paragraphRhythm,
      sectionSpacing,
      listIndentEm,
      codeWrapping,
      diagramMaxWidthPx,
    },
    layout: overrides.layout ?? 'conversation',
    motion: cdfProfile.motion,
    motionPolicy,
    corners: {
      shape: cornerShape,
      composerCornerRecipe,
      borderPx: overrides.corners?.borderPx ?? 1,
      roleCorners: overrides.corners?.roleCorners ?? {},
    },
    materialTuning: overrides.materialTuning ?? {},
    backgroundFields,
    geometry,
    readingAloud,
    css: safeMode ? '' : (overrides.css ?? ''),
    safeMode,
    terminal: overrides.terminal,
    scales: resolvedScales,
    materials: effectiveMaterials,
    requestedMaterials: rawMaterials,
    life: defaults.life,
    cdfProfileId: cdfProfile.profileId,
    cdfProfileRevision: cdfProfile.profileRevision,
    cdfProfileSelected: overrides.cdfProfileId === activeProfileId,
    cdfProfile,
  }
}

const DEFAULT_TOKENS = paletteTokens('github-sharp')

function completeCustomPalette(palette: {
  name: string
  light: Record<string, string | undefined>
  dark: Record<string, string | undefined>
}) {
  const fill = (mode: 'light' | 'dark') => {
    const saved = palette[mode]
    const fallback = DEFAULT_TOKENS?.[mode] ?? {}
    const alternate =
      DEFAULT_TOKENS?.[mode === 'light' ? 'dark' : 'light'] ?? {}
    const complete: Record<string, string> = {}
    for (const token of new Set(Object.values(COLOR_ROLES))) {
      const value = saved[token] ?? fallback[token]
      if (value) complete[token] = value
    }

    const fillMissing = (
      token: string,
      inheritedToken: string,
      pendingBackground?: string,
    ) => {
      if (saved[token] !== undefined) return
      const chosen = [
        complete[token],
        alternate[token],
        complete[inheritedToken],
        complete.ink,
      ].find(
        (value) =>
          value !== undefined &&
          COLOR_PAIRS.every(({ foreground, background, minimum }) => {
            const inkToken = COLOR_ROLES[foreground]
            const fillToken = COLOR_ROLES[background]
            if (inkToken !== token && fillToken !== token) return true
            if (fillToken === pendingBackground) return true
            const ink = inkToken === token ? value : complete[inkToken]
            const backdrop = fillToken === token ? value : complete[fillToken]
            return Boolean(
              ink && backdrop && wcagContrast(ink, backdrop) >= minimum,
            )
          }),
      )
      if (chosen !== undefined) complete[token] = chosen
    }
    for (const [ink, container, inherited] of [
      ['action-ink', 'action-container', 'redwood-ink'],
      ['insight-ink', 'insight-container', 'ochre-ink'],
    ] as const) {
      fillMissing(
        ink,
        inherited,
        saved[container] === undefined ? container : undefined,
      )
      fillMissing(container, 'surface-neutral')
    }
    for (const [series, inherited] of [
      ['series-1', 'redwood-ink'],
      ['series-2', 'teal-ink'],
      ['series-3', 'ochre-ink'],
      ['series-4', 'ink'],
      ['series-5', 'ink-muted'],
    ] as const)
      fillMissing(series, inherited)

    return complete
  }
  return { name: palette.name, light: fill('light'), dark: fill('dark') }
}

export type ResolvedAppearance = ReturnType<typeof resolveAppearance>

function storedState(storage: Pick<Storage, 'getItem'>, key: string): unknown {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null')?.state
  } catch {
    return undefined
  }
}

export function migrateLegacyAppearance(
  storage: Pick<Storage, 'getItem'>,
): AppearanceSelection {
  const oldPalette = z
    .object({ palette: paletteSchema })
    .safeParse(storedState(storage, 'theorem-ui:palette'))
  const oldSurface = z
    .object({ composer: material })
    .safeParse(storedState(storage, 'theorem-ui:surfaces'))
  const oldLife = z
    .object({ shown: z.boolean() })
    .safeParse(storedState(storage, 'theorem-ui:life'))
  if (!oldPalette.success && !oldSurface.success && !oldLife.success)
    return DEFAULT_APPEARANCE
  return {
    preset: 'expressive',
    overrides: {
      ...(oldPalette.success && { palette: oldPalette.data.palette }),
      ...(oldSurface.success && {
        materials: {
          composer: oldSurface.data.composer,
          navigation:
            oldSurface.data.composer === 'liquid' ? 'liquid' : 'glass',
        },
      }),
    },
  }
}

export type AppearanceRevisionRecord = {
  revisionId: string
  createdAtIso: string
  label: string
  selection: AppearanceSelection
}

export type PreviewSnapshot = {
  preset: AppearancePreset
  overrides: AppearanceOverrides
  customProfiles: Record<string, CdfProfileRecord>
  mode?: AppearanceMode
  life?: boolean
}

export type PreviewTransaction = {
  baseRevisionId: string
  initialSnapshot: PreviewSnapshot
  currentSnapshot: PreviewSnapshot
  undoStack: PreviewSnapshot[]
  redoStack: PreviewSnapshot[]
  compareWithSaved: boolean
}

export type ConcurrentCommitConflict = {
  baseRevisionId: string
  remoteRevisionId: string
  conflictingKeys: string[]
  pendingSelection: AppearanceSelection
  remoteSelection: AppearanceSelection
}

export type AgentAppearanceProposal = {
  id: string
  actorId: string
  authorized: boolean
  baseRevisionId: string
  scope: 'all-workspaces' | 'this-workspace' | 'surface-family' | 'this-view'
  scopeKey?: string
  description: string
  patch: Partial<AppearanceOverrides>
  createdAtIso: string
  status: 'pending' | 'previewing' | 'applied' | 'rejected'
  rejectedReason?: string
}

function makeRevisionId(): string {
  const ts = Date.now().toString(36)
  const rand = Math.random().toString(36).slice(2, 8)
  return `rev-${ts}-${rand}`
}

function isUrlSafeModeRequested(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return (
      new URLSearchParams(window.location.search).get('safe-appearance') === '1'
    )
  } catch {
    return false
  }
}

function flattenLeafKeys(
  obj: Record<string, unknown>,
  prefix = '',
): Map<string, string> {
  const map = new Map<string, string>()
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [ck, cv] of flattenLeafKeys(
        v as Record<string, unknown>,
        path,
      )) {
        map.set(ck, cv)
      }
    } else {
      map.set(path, JSON.stringify(v))
    }
  }
  return map
}

function setNestedLeafValue(
  target: Record<string, unknown>,
  path: string,
  serialized: string | undefined,
) {
  const parts = path.split('.')
  if (parts.length === 0) return
  if (serialized === undefined) {
    const cleaned = resetProfileOverride(target, path)
    for (const k of Object.keys(target)) delete target[k]
    Object.assign(target, cleaned)
    return
  }
  let cur: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]!
    if (!cur[p] || typeof cur[p] !== 'object' || Array.isArray(cur[p])) {
      cur[p] = {}
    }
    cur = cur[p] as Record<string, unknown>
  }
  cur[parts[parts.length - 1]!] = JSON.parse(serialized)
}

export const GROUP_OVERRIDE_PATHS: Readonly<
  Record<CdfControlGroup, readonly string[]>
> = {
  type: ['typography', 'font', 'scales'],
  reading: ['reading', 'readingMeasure'],
  color: ['palette', 'customPalette', 'contrastTarget'],
  background: ['backgroundField'],
  corners: ['corners'],
  material: ['materials', 'materialTuning'],
  geometry: ['density', 'layout', 'geometry'],
  motion: ['motion', 'motionPolicy'],
  'reading-aloud': ['readingAloud'],
}

export interface AppearanceState extends AppearanceSelection {
  appearance: ResolvedAppearance
  /** Always holds the durable committed selection even while previewing. */
  committedSelection: AppearanceSelection
  committedCustomProfiles: Record<string, CdfProfileRecord>
  customProfiles: Record<string, CdfProfileRecord>
  activeRevisionId: string
  revisionHistory: AppearanceRevisionRecord[]
  lastKnownGood: AppearanceRevisionRecord | null
  /** Volatile preview transaction — NEVER persisted to localStorage (C13-04, V08). */
  previewTransaction: PreviewTransaction | null
  /** Legacy compatibility field (`non-null` while previewing). */
  previewBackup: AppearanceSelection | null
  lastImportReceipt: ProfileImportReceipt | null
  conflictNotice: ConcurrentCommitConflict | null
  storageError: string | null
  safeMode: boolean
  agentProposals: AgentAppearanceProposal[]
  environment: CdfEnvironmentCapabilities

  selectPreset: (preset: AppearancePreset) => void
  selectCdfProfile: (profileId: string) => void
  setOverrides: (overrides: AppearanceOverrides) => void
  setTypographyParent: (
    parent: 'main' | 'human' | 'code',
    family: string,
  ) => void
  setTypographyLeafRole: (
    role: TypographyLeafRole,
    override: TypographyLeafOverride | null,
  ) => void
  resetOverrideKey: (fieldPath: string) => void
  resetControlGroup: (group: CdfControlGroup) => void
  resetOverrides: () => void
  factoryReset: () => void
  loadSelection: (selection: AppearanceSelection) => void

  beginPreview: (selection?: AppearanceSelection) => void
  undoPreview: () => void
  redoPreview: () => void
  setCompareWithSaved: (compare: boolean) => void
  commitPreview: (options?: { forceOverwriteConflicts?: boolean }) => boolean
  cancelPreview: () => void
  dismissConflictNotice: () => void

  restoreRevision: (revisionId: string) => boolean
  restoreLastKnownGood: () => boolean
  setSafeAppearanceMode: (enabled: boolean) => void

  importCdfProfile: (
    rawJson: string,
    options?: { allowRevisionOverwrite?: boolean },
  ) => ProfileImportReceipt
  duplicateProfile: (
    sourceProfileId: string,
    newId: string,
    newLabel: string,
  ) => CdfProfileRecord | null
  renameCustomProfile: (profileId: string, newLabel: string) => boolean
  deleteCustomProfile: (profileId: string) => boolean

  proposeAgentAppearancePatch: (input: {
    actorId: string
    authorized: boolean
    baseRevisionId: string
    scope?: AgentAppearanceProposal['scope']
    scopeKey?: string
    description: string
    patch: Partial<AppearanceOverrides>
  }) => AgentAppearanceProposal
  previewAgentProposal: (proposalId: string) => boolean
  applyAgentProposal: (proposalId: string) => boolean
  rejectAgentProposal: (proposalId: string) => void
  refreshEnvironment: () => void
}

function initialAppearance() {
  try {
    return typeof window === 'undefined'
      ? DEFAULT_APPEARANCE
      : migrateLegacyAppearance(window.localStorage)
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function deepMergeOverrides(
  base: AppearanceOverrides,
  patch: AppearanceOverrides,
): AppearanceOverrides {
  return appearanceOverridesSchema.parse({
    ...base,
    ...patch,
    scales: patch.scales ? { ...base.scales, ...patch.scales } : base.scales,
    materials: patch.materials
      ? { ...base.materials, ...patch.materials }
      : base.materials,
    typography: patch.typography
      ? {
          ...base.typography,
          ...patch.typography,
          roles:
            base.typography?.roles || patch.typography.roles
              ? { ...base.typography?.roles, ...patch.typography.roles }
              : undefined,
        }
      : base.typography,
    readingMeasure: patch.readingMeasure
      ? { ...base.readingMeasure, ...patch.readingMeasure }
      : base.readingMeasure,
    corners: patch.corners
      ? {
          ...base.corners,
          ...patch.corners,
          roleCorners:
            base.corners?.roleCorners || patch.corners.roleCorners
              ? { ...base.corners?.roleCorners, ...patch.corners.roleCorners }
              : undefined,
        }
      : base.corners,
    materialTuning: patch.materialTuning
      ? { ...base.materialTuning, ...patch.materialTuning }
      : base.materialTuning,
    backgroundField: patch.backgroundField
      ? { ...base.backgroundField, ...patch.backgroundField }
      : base.backgroundField,
    geometry: patch.geometry
      ? { ...base.geometry, ...patch.geometry }
      : base.geometry,
    motionPolicy: patch.motionPolicy
      ? { ...base.motionPolicy, ...patch.motionPolicy }
      : base.motionPolicy,
    readingAloud: patch.readingAloud
      ? { ...base.readingAloud, ...patch.readingAloud }
      : base.readingAloud,
    scopedOverrides: patch.scopedOverrides
      ? {
          workspaces:
            base.scopedOverrides?.workspaces ||
            patch.scopedOverrides.workspaces
              ? {
                  ...base.scopedOverrides?.workspaces,
                  ...patch.scopedOverrides.workspaces,
                }
              : undefined,
          surfaceFamilies:
            base.scopedOverrides?.surfaceFamilies ||
            patch.scopedOverrides.surfaceFamilies
              ? {
                  ...base.scopedOverrides?.surfaceFamilies,
                  ...patch.scopedOverrides.surfaceFamilies,
                }
              : undefined,
          instances:
            base.scopedOverrides?.instances || patch.scopedOverrides.instances
              ? {
                  ...base.scopedOverrides?.instances,
                  ...patch.scopedOverrides.instances,
                }
              : undefined,
        }
      : base.scopedOverrides,
  })
}

const initial = initialAppearance()
const initialEnv = detectBrowserEnvironment()
const initialSafe = isUrlSafeModeRequested()
const initialRevId = 'rev-initial'

function computeEffectiveView(params: {
  committedSelection: AppearanceSelection
  committedCustomProfiles: Record<string, CdfProfileRecord>
  previewTransaction: PreviewTransaction | null
  environment: CdfEnvironmentCapabilities
  safeMode: boolean
}) {
  const {
    committedSelection,
    committedCustomProfiles,
    previewTransaction,
    environment,
    safeMode,
  } = params
  const showPreview =
    previewTransaction !== null && !previewTransaction.compareWithSaved
  const activeSelection: AppearanceSelection = showPreview
    ? {
        preset: previewTransaction.currentSnapshot.preset,
        overrides: previewTransaction.currentSnapshot.overrides,
      }
    : committedSelection
  const activeProfiles = showPreview
    ? previewTransaction.currentSnapshot.customProfiles
    : committedCustomProfiles

  return {
    preset: activeSelection.preset,
    overrides: activeSelection.overrides,
    customProfiles: activeProfiles,
    committedSelection,
    committedCustomProfiles,
    previewTransaction,
    previewBackup: previewTransaction ? committedSelection : null,
    appearance: resolveAppearance(activeSelection, activeProfiles, {
      environment,
      safeMode,
    }),
  }
}

function readRemotePersistedState(): {
  activeRevisionId?: string
  preset?: AppearancePreset
  overrides?: AppearanceOverrides
} | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.state ?? null
  } catch {
    return null
  }
}

export const useAppearance = create<AppearanceState>()(
  persist(
    (set, get) => {
      const mutateSelection = (
        label: string,
        produce: (
          current: AppearanceSelection,
          profiles: Record<string, CdfProfileRecord>,
        ) => {
          selection: AppearanceSelection
          profiles?: Record<string, CdfProfileRecord>
        },
      ) => {
        set((state) => {
          if (state.previewTransaction) {
            const tx = state.previewTransaction
            const curSel: AppearanceSelection = {
              preset: tx.currentSnapshot.preset,
              overrides: tx.currentSnapshot.overrides,
            }
            const res = produce(curSel, tx.currentSnapshot.customProfiles)
            const nextSnap: PreviewSnapshot = {
              ...tx.currentSnapshot,
              preset: res.selection.preset,
              overrides: res.selection.overrides,
              customProfiles: res.profiles ?? tx.currentSnapshot.customProfiles,
            }
            const nextTx: PreviewTransaction = {
              ...tx,
              undoStack: [...tx.undoStack.slice(-29), tx.currentSnapshot],
              redoStack: [],
              currentSnapshot: nextSnap,
              compareWithSaved: false,
            }
            return computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: nextTx,
              environment: state.environment,
              safeMode: state.safeMode,
            })
          }

          // Committed mutation: create immutable revision record + update lastKnownGood.
          const res = produce(
            state.committedSelection,
            state.committedCustomProfiles,
          )
          const nextProfiles = res.profiles ?? state.committedCustomProfiles
          const revId = makeRevisionId()
          const record: AppearanceRevisionRecord = {
            revisionId: revId,
            createdAtIso: new Date().toISOString(),
            label,
            selection: structuredClone(res.selection),
          }
          const prevRecord: AppearanceRevisionRecord = {
            revisionId: state.activeRevisionId,
            createdAtIso: new Date().toISOString(),
            label: 'Prior committed state',
            selection: structuredClone(state.committedSelection),
          }
          const history = [
            ...(state.revisionHistory.length === 0 ? [prevRecord] : state.revisionHistory),
            record,
          ].slice(-MAX_REVISION_HISTORY)

          return {
            activeRevisionId: revId,
            revisionHistory: history,
            lastKnownGood: record,
            storageError: null,
            ...computeEffectiveView({
              committedSelection: res.selection,
              committedCustomProfiles: nextProfiles,
              previewTransaction: null,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          }
        })
      }

      return {
        ...computeEffectiveView({
          committedSelection: initial,
          committedCustomProfiles: {},
          previewTransaction: null,
          environment: initialEnv,
          safeMode: initialSafe,
        }),
        activeRevisionId: initialRevId,
        revisionHistory: [
          {
            revisionId: initialRevId,
            createdAtIso: new Date().toISOString(),
            label: 'Initial baseline',
            selection: structuredClone(initial),
          },
        ],
        lastKnownGood: {
          revisionId: initialRevId,
          createdAtIso: new Date().toISOString(),
          label: 'Initial baseline',
          selection: structuredClone(initial),
        },
        lastImportReceipt: null,
        conflictNotice: null,
        storageError: null,
        safeMode: initialSafe,
        agentProposals: [],
        environment: initialEnv,

        selectPreset: (preset) =>
          mutateSelection(`Preset → ${preset}`, (current) => {
            const nextOverrides = { ...current.overrides }
            if (
              nextOverrides.cdfProfileId === 'theorem-calm-v12' ||
              nextOverrides.cdfProfileId === 'theorem-expressive-v12'
            ) {
              delete nextOverrides.cdfProfileId
            }
            return {
              selection: appearanceSelectionSchema.parse({
                preset,
                overrides: nextOverrides,
              }),
            }
          }),

        selectCdfProfile: (profileId) =>
          mutateSelection(`Profile → ${profileId}`, (current) => {
            const preset: AppearancePreset =
              profileId === 'theorem-expressive-v12' ||
              profileId === 'theorem-expressive-v13'
                ? 'expressive'
                : profileId === 'theorem-calm-v12' ||
                    profileId === 'theorem-calm-v13' ||
                    profileId === 'compat-current'
                  ? 'calm'
                  : current.preset
            const overrides = appearanceOverridesSchema.parse({
              ...current.overrides,
              cdfProfileId: profileId,
            })
            return { selection: { preset, overrides } }
          }),

        setOverrides: (patch) =>
          mutateSelection('Updated appearance setting', (current) => ({
            selection: {
              preset: current.preset,
              overrides: deepMergeOverrides(current.overrides, patch),
            },
          })),

        setTypographyParent: (parent, family) =>
          mutateSelection(`Type ${parent} → ${family}`, (current) => {
            const key =
              parent === 'main'
                ? 'mainFamily'
                : parent === 'human'
                  ? 'humanFamily'
                  : 'codeFamily'
            const nextTypo: TypographyCustomizationInput = {
              ...current.overrides.typography,
              [key]: family,
            }
            return {
              selection: {
                preset: current.preset,
                overrides: appearanceOverridesSchema.parse({
                  ...current.overrides,
                  typography: nextTypo,
                }),
              },
            }
          }),

        setTypographyLeafRole: (role, override) =>
          mutateSelection(
            override ? `Detached/edited ${role}` : `Relinked ${role}`,
            (current) => {
              const existingRoles = { ...current.overrides.typography?.roles }
              if (!override || override.mode === 'inherit') {
                delete existingRoles[role]
              } else {
                existingRoles[role] = typographyLeafOverrideSchema.parse(override)
              }
              const nextTypo: TypographyCustomizationInput = {
                ...current.overrides.typography,
                roles:
                  Object.keys(existingRoles).length > 0
                    ? existingRoles
                    : undefined,
              }
              const hasAnyTypo =
                Boolean(nextTypo.mainFamily) ||
                Boolean(nextTypo.humanFamily) ||
                Boolean(nextTypo.codeFamily) ||
                Boolean(nextTypo.roles)
              const cloned = { ...current.overrides }
              if (hasAnyTypo) cloned.typography = nextTypo
              else delete cloned.typography
              return {
                selection: {
                  preset: current.preset,
                  overrides: appearanceOverridesSchema.parse(cloned),
                },
              }
            },
          ),

        resetOverrideKey: (fieldPath) =>
          mutateSelection(`Reset ${fieldPath}`, (current) => {
            const cleaned = resetProfileOverride(
              current.overrides as Record<string, unknown>,
              fieldPath,
            )
            return {
              selection: {
                preset: current.preset,
                overrides: appearanceOverridesSchema.parse(cleaned),
              },
            }
          }),

        resetControlGroup: (group) =>
          mutateSelection(`Reset ${group} group`, (current) => {
            let cleaned = structuredClone(
              current.overrides,
            ) as Record<string, unknown>
            for (const p of GROUP_OVERRIDE_PATHS[group]) {
              cleaned = resetProfileOverride(cleaned, p)
            }
            return {
              selection: {
                preset: current.preset,
                overrides: appearanceOverridesSchema.parse(cleaned),
              },
            }
          }),

        resetOverrides: () =>
          set((state) => {
            const nextSel: AppearanceSelection = {
              preset: state.committedSelection.preset,
              overrides: {},
            }
            const revId = makeRevisionId()
            const record: AppearanceRevisionRecord = {
              revisionId: revId,
              createdAtIso: new Date().toISOString(),
              label: 'Reset personal overrides',
              selection: structuredClone(nextSel),
            }
            return {
              activeRevisionId: revId,
              revisionHistory: [...state.revisionHistory, record].slice(
                -MAX_REVISION_HISTORY,
              ),
              lastKnownGood: record,
              ...computeEffectiveView({
                committedSelection: nextSel,
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: null,
                environment: state.environment,
                safeMode: state.safeMode,
              }),
            }
          }),

        factoryReset: () =>
          set((state) => {
            // Reversible factory reset: retain pre-reset revision in history so the user can restore it (C13-03)!
            const beforeRecord: AppearanceRevisionRecord = {
              revisionId: state.activeRevisionId,
              createdAtIso: new Date().toISOString(),
              label: 'Before factory reset',
              selection: structuredClone(state.committedSelection),
            }
            const revId = makeRevisionId()
            const resetRecord: AppearanceRevisionRecord = {
              revisionId: revId,
              createdAtIso: new Date().toISOString(),
              label: 'Factory reset',
              selection: structuredClone(DEFAULT_APPEARANCE),
            }
            return {
              activeRevisionId: revId,
              revisionHistory: [
                ...state.revisionHistory,
                beforeRecord,
                resetRecord,
              ].slice(-MAX_REVISION_HISTORY),
              lastKnownGood: beforeRecord,
              conflictNotice: null,
              ...computeEffectiveView({
                committedSelection: structuredClone(DEFAULT_APPEARANCE),
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: null,
                environment: state.environment,
                safeMode: false,
              }),
            }
          }),

        loadSelection: (selection) =>
          mutateSelection('Loaded appearance document', () => ({
            selection: appearanceSelectionSchema.parse(selection),
          })),

        beginPreview: (selection) =>
          set((state) => {
            const targetSel = selection
              ? appearanceSelectionSchema.parse(selection)
              : structuredClone(state.committedSelection)
            if (state.previewTransaction) {
              const tx = state.previewTransaction
              const nextSnap: PreviewSnapshot = {
                ...tx.currentSnapshot,
                preset: targetSel.preset,
                overrides: targetSel.overrides,
              }
              const nextTx: PreviewTransaction = {
                ...tx,
                undoStack: [...tx.undoStack.slice(-29), tx.currentSnapshot],
                redoStack: [],
                currentSnapshot: nextSnap,
                compareWithSaved: false,
              }
              return computeEffectiveView({
                committedSelection: state.committedSelection,
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: nextTx,
                environment: state.environment,
                safeMode: state.safeMode,
              })
            }

            const baseSnap: PreviewSnapshot = {
              preset: state.committedSelection.preset,
              overrides: structuredClone(state.committedSelection.overrides),
              customProfiles: structuredClone(state.committedCustomProfiles),
            }
            const curSnap: PreviewSnapshot = {
              preset: targetSel.preset,
              overrides: structuredClone(targetSel.overrides),
              customProfiles: structuredClone(state.committedCustomProfiles),
            }
            const tx: PreviewTransaction = {
              baseRevisionId: state.activeRevisionId,
              initialSnapshot: baseSnap,
              currentSnapshot: curSnap,
              undoStack: selection ? [baseSnap] : [],
              redoStack: [],
              compareWithSaved: false,
            }
            return computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: tx,
              environment: state.environment,
              safeMode: state.safeMode,
            })
          }),

        undoPreview: () =>
          set((state) => {
            const tx = state.previewTransaction
            if (!tx || tx.undoStack.length === 0) return {}
            const prev = tx.undoStack[tx.undoStack.length - 1]!
            const nextTx: PreviewTransaction = {
              ...tx,
              undoStack: tx.undoStack.slice(0, -1),
              redoStack: [tx.currentSnapshot, ...tx.redoStack],
              currentSnapshot: prev,
              compareWithSaved: false,
            }
            return computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: nextTx,
              environment: state.environment,
              safeMode: state.safeMode,
            })
          }),

        redoPreview: () =>
          set((state) => {
            const tx = state.previewTransaction
            if (!tx || tx.redoStack.length === 0) return {}
            const [next, ...rest] = tx.redoStack
            const nextTx: PreviewTransaction = {
              ...tx,
              undoStack: [...tx.undoStack, tx.currentSnapshot],
              redoStack: rest,
              currentSnapshot: next!,
              compareWithSaved: false,
            }
            return computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: nextTx,
              environment: state.environment,
              safeMode: state.safeMode,
            })
          }),

        setCompareWithSaved: (compare) =>
          set((state) => {
            if (!state.previewTransaction) return {}
            return computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: {
                ...state.previewTransaction,
                compareWithSaved: compare,
              },
              environment: state.environment,
              safeMode: state.safeMode,
            })
          }),

        commitPreview: (options) => {
          const state = get()
          const tx = state.previewTransaction
          if (!tx) return true

          const candidateSel: AppearanceSelection = {
            preset: tx.currentSnapshot.preset,
            overrides: tx.currentSnapshot.overrides,
          }
          const candidateProfiles = tx.currentSnapshot.customProfiles

          // Check for concurrent commits in another tab (C13-04, V09)!
          const remote = readRemotePersistedState()
          if (
            !options?.forceOverwriteConflicts &&
            remote?.activeRevisionId &&
            remote.activeRevisionId !== tx.baseRevisionId &&
            remote.overrides
          ) {
            const baseLeaves = flattenLeafKeys(
              tx.initialSnapshot.overrides as Record<string, unknown>,
            )
            const localLeaves = flattenLeafKeys(
              candidateSel.overrides as Record<string, unknown>,
            )
            const remoteLeaves = flattenLeafKeys(
              remote.overrides as Record<string, unknown>,
            )
            const allKeys = new Set([
              ...baseLeaves.keys(),
              ...localLeaves.keys(),
              ...remoteLeaves.keys(),
            ])
            const conflicts: string[] = []
            const rebasedObj = structuredClone(
              remote.overrides,
            ) as Record<string, unknown>

            for (const key of allKeys) {
              const bVal = baseLeaves.get(key)
              const lVal = localLeaves.get(key)
              const rVal = remoteLeaves.get(key)
              const localChanged = lVal !== bVal
              const remoteChanged = rVal !== bVal
              if (localChanged && remoteChanged && lVal !== rVal) {
                conflicts.push(key)
              } else if (localChanged && !remoteChanged) {
                setNestedLeafValue(rebasedObj, key, lVal)
              }
            }

            if (conflicts.length > 0) {
              const remoteSelection = appearanceSelectionSchema.parse({
                preset: remote.preset ?? state.committedSelection.preset,
                overrides: remote.overrides,
              })
              set({
                conflictNotice: {
                  baseRevisionId: tx.baseRevisionId,
                  remoteRevisionId: remote.activeRevisionId,
                  conflictingKeys: conflicts,
                  pendingSelection: candidateSel,
                  remoteSelection,
                },
              })
              return false
            }

            // Disjoint leaf changes rebase cleanly onto remote commit!
            const rebasedSelection = appearanceSelectionSchema.parse({
              preset:
                candidateSel.preset !== tx.initialSnapshot.preset
                  ? candidateSel.preset
                  : (remote.preset ?? candidateSel.preset),
              overrides: rebasedObj,
            })
            const revId = makeRevisionId()
            const record: AppearanceRevisionRecord = {
              revisionId: revId,
              createdAtIso: new Date().toISOString(),
              label: 'Committed preview (rebased onto concurrent update)',
              selection: structuredClone(rebasedSelection),
            }
            set({
              activeRevisionId: revId,
              revisionHistory: [...state.revisionHistory, record].slice(
                -MAX_REVISION_HISTORY,
              ),
              lastKnownGood: record,
              conflictNotice: null,
              ...computeEffectiveView({
                committedSelection: rebasedSelection,
                committedCustomProfiles: candidateProfiles,
                previewTransaction: null,
                environment: state.environment,
                safeMode: state.safeMode,
              }),
            })
            return true
          }

          const revId = makeRevisionId()
          const record: AppearanceRevisionRecord = {
            revisionId: revId,
            createdAtIso: new Date().toISOString(),
            label: 'Saved appearance preview',
            selection: structuredClone(candidateSel),
          }
          set({
            activeRevisionId: revId,
            revisionHistory: [...state.revisionHistory, record].slice(
              -MAX_REVISION_HISTORY,
            ),
            lastKnownGood: record,
            conflictNotice: null,
            ...computeEffectiveView({
              committedSelection: candidateSel,
              committedCustomProfiles: candidateProfiles,
              previewTransaction: null,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          })
          return true
        },

        cancelPreview: () =>
          set((state) => {
            if (!state.previewTransaction) return {}
            return {
              conflictNotice: null,
              ...computeEffectiveView({
                committedSelection: state.committedSelection,
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: null,
                environment: state.environment,
                safeMode: state.safeMode,
              }),
            }
          }),

        dismissConflictNotice: () => set({ conflictNotice: null }),

        restoreRevision: (revisionId) => {
          const state = get()
          const found = state.revisionHistory.find(
            (r) => r.revisionId === revisionId,
          )
          if (!found) return false
          const nextRevId = makeRevisionId()
          const restoredRecord: AppearanceRevisionRecord = {
            revisionId: nextRevId,
            createdAtIso: new Date().toISOString(),
            label: `Restored ${found.label}`,
            selection: structuredClone(found.selection),
          }
          set({
            activeRevisionId: nextRevId,
            revisionHistory: [...state.revisionHistory, restoredRecord].slice(
              -MAX_REVISION_HISTORY,
            ),
            lastKnownGood: restoredRecord,
            conflictNotice: null,
            ...computeEffectiveView({
              committedSelection: structuredClone(found.selection),
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: null,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          })
          return true
        },

        restoreLastKnownGood: () => {
          const state = get()
          if (!state.lastKnownGood) return false
          return state.restoreRevision(state.lastKnownGood.revisionId)
        },

        setSafeAppearanceMode: (enabled) =>
          set((state) => ({
            safeMode: enabled,
            ...computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: state.previewTransaction,
              environment: state.environment,
              safeMode: enabled,
            }),
          })),

        importCdfProfile: (rawJson, options) => {
          const state = get()
          const activeRegistry = {
            ...BUILTIN_CDF_PROFILES,
            ...state.customProfiles,
          }
          const { receipt, profile } = importCdfProfilePayload(
            rawJson,
            activeRegistry,
            options,
          )
          if (!receipt.accepted || !profile) {
            set({ lastImportReceipt: receipt })
            return receipt
          }

          if (state.previewTransaction) {
            const tx = state.previewTransaction
            const nextProfiles = {
              ...tx.currentSnapshot.customProfiles,
              [profile.id]: profile,
            }
            const nextOverrides = appearanceOverridesSchema.parse({
              ...tx.currentSnapshot.overrides,
              cdfProfileId: profile.id,
            })
            const nextSnap: PreviewSnapshot = {
              ...tx.currentSnapshot,
              overrides: nextOverrides,
              customProfiles: nextProfiles,
            }
            set({
              lastImportReceipt: receipt,
              ...computeEffectiveView({
                committedSelection: state.committedSelection,
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: {
                  ...tx,
                  undoStack: [...tx.undoStack, tx.currentSnapshot],
                  redoStack: [],
                  currentSnapshot: nextSnap,
                },
                environment: state.environment,
                safeMode: state.safeMode,
              }),
            })
            return receipt
          }

          const nextProfiles = {
            ...state.committedCustomProfiles,
            [profile.id]: profile,
          }
          const nextOverrides = appearanceOverridesSchema.parse({
            ...state.committedSelection.overrides,
            cdfProfileId: profile.id,
          })
          const nextSel: AppearanceSelection = {
            preset: state.committedSelection.preset,
            overrides: nextOverrides,
          }
          const revId = makeRevisionId()
          const record: AppearanceRevisionRecord = {
            revisionId: revId,
            createdAtIso: new Date().toISOString(),
            label: `Imported profile ${profile.label}`,
            selection: structuredClone(nextSel),
          }
          set({
            activeRevisionId: revId,
            revisionHistory: [...state.revisionHistory, record].slice(
              -MAX_REVISION_HISTORY,
            ),
            lastKnownGood: record,
            lastImportReceipt: receipt,
            ...computeEffectiveView({
              committedSelection: nextSel,
              committedCustomProfiles: nextProfiles,
              previewTransaction: null,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          })
          return receipt
        },

        duplicateProfile: (sourceProfileId, newId, newLabel) => {
          const state = get()
          const all: Record<string, CdfProfileRecord> = {
            ...BUILTIN_CDF_PROFILES,
            ...state.customProfiles,
          }
          const source = all[sourceProfileId]
          const cleanId = newId.trim()
          if (!source || !cleanId || cleanId in BUILTIN_CDF_PROFILES)
            return null
          const copy: CdfProfileRecord = {
            ...structuredClone(source),
            id: cleanId,
            revision: '1.3.0-personal-1',
            label: newLabel.trim() || `${source.label} (Copy)`,
            parentId: source.id,
            parentRevision: source.revision,
            values: {},
          }
          const json = JSON.stringify(copy)
          const receipt = state.importCdfProfile(json, {
            allowRevisionOverwrite: true,
          })
          return receipt.accepted ? copy : null
        },

        renameCustomProfile: (profileId, newLabel) => {
          const state = get()
          const target = state.committedCustomProfiles[profileId]
          if (!target || !newLabel.trim()) return false
          const updated: CdfProfileRecord = {
            ...target,
            label: newLabel.trim(),
          }
          const nextProfiles = {
            ...state.committedCustomProfiles,
            [profileId]: updated,
          }
          set(
            computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: nextProfiles,
              previewTransaction: state.previewTransaction,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          )
          return true
        },

        deleteCustomProfile: (profileId) => {
          const state = get()
          if (!(profileId in state.committedCustomProfiles)) return false
          const nextProfiles = { ...state.committedCustomProfiles }
          delete nextProfiles[profileId]
          const nextOverrides = { ...state.committedSelection.overrides }
          if (nextOverrides.cdfProfileId === profileId) {
            delete nextOverrides.cdfProfileId
          }
          set(
            computeEffectiveView({
              committedSelection: {
                preset: state.committedSelection.preset,
                overrides: nextOverrides,
              },
              committedCustomProfiles: nextProfiles,
              previewTransaction: null,
              environment: state.environment,
              safeMode: state.safeMode,
            }),
          )
          return true
        },

        proposeAgentAppearancePatch: (input) => {
          const state = get()
          const id = `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          if (!input.authorized) {
            const refused: AgentAppearanceProposal = {
              id,
              actorId: input.actorId,
              authorized: false,
              baseRevisionId: input.baseRevisionId,
              scope: input.scope ?? 'all-workspaces',
              scopeKey: input.scopeKey,
              description: input.description,
              patch: input.patch,
              createdAtIso: new Date().toISOString(),
              status: 'rejected',
              rejectedReason:
                'Unauthorized agent appearance edit refused (requires explicit user authority).',
            }
            set({ agentProposals: [...state.agentProposals, refused] })
            return refused
          }
          if (input.baseRevisionId !== state.activeRevisionId) {
            const stale: AgentAppearanceProposal = {
              id,
              actorId: input.actorId,
              authorized: true,
              baseRevisionId: input.baseRevisionId,
              scope: input.scope ?? 'all-workspaces',
              scopeKey: input.scopeKey,
              description: input.description,
              patch: input.patch,
              createdAtIso: new Date().toISOString(),
              status: 'rejected',
              rejectedReason: `Stale base revision "${input.baseRevisionId}" (active revision is "${state.activeRevisionId}").`,
            }
            set({ agentProposals: [...state.agentProposals, stale] })
            return stale
          }
          // Validate patch schema through the exact same Zod schema as human edits!
          const check = appearanceOverridesSchema.safeParse(
            deepMergeOverrides(
              state.committedSelection.overrides,
              input.patch as AppearanceOverrides,
            ),
          )
          if (!check.success) {
            const invalid: AgentAppearanceProposal = {
              id,
              actorId: input.actorId,
              authorized: true,
              baseRevisionId: input.baseRevisionId,
              scope: input.scope ?? 'all-workspaces',
              scopeKey: input.scopeKey,
              description: input.description,
              patch: input.patch,
              createdAtIso: new Date().toISOString(),
              status: 'rejected',
              rejectedReason: check.error.issues
                .map((i) => i.message)
                .join(' '),
            }
            set({ agentProposals: [...state.agentProposals, invalid] })
            return invalid
          }

          const accepted: AgentAppearanceProposal = {
            id,
            actorId: input.actorId,
            authorized: true,
            baseRevisionId: input.baseRevisionId,
            scope: input.scope ?? 'all-workspaces',
            scopeKey: input.scopeKey,
            description: input.description,
            patch: input.patch,
            createdAtIso: new Date().toISOString(),
            status: 'pending',
          }
          set({ agentProposals: [...state.agentProposals, accepted] })
          return accepted
        },

        previewAgentProposal: (proposalId) => {
          const state = get()
          const prop = state.agentProposals.find((p) => p.id === proposalId)
          if (
            !prop ||
            !prop.authorized ||
            prop.status === 'rejected' ||
            prop.baseRevisionId !== state.activeRevisionId
          ) {
            return false
          }
          const merged = deepMergeOverrides(
            state.committedSelection.overrides,
            prop.patch as AppearanceOverrides,
          )
          state.beginPreview({
            preset: state.committedSelection.preset,
            overrides: merged,
          })
          set((s) => ({
            agentProposals: s.agentProposals.map((p) =>
              p.id === proposalId ? { ...p, status: 'previewing' } : p,
            ),
          }))
          return true
        },

        applyAgentProposal: (proposalId) => {
          const state = get()
          const prop = state.agentProposals.find((p) => p.id === proposalId)
          if (!prop || !prop.authorized || prop.status === 'rejected') {
            return false
          }
          if (prop.baseRevisionId !== state.activeRevisionId) {
            set((s) => ({
              agentProposals: s.agentProposals.map((p) =>
                p.id === proposalId
                  ? {
                      ...p,
                      status: 'rejected',
                      rejectedReason: `Stale base revision "${prop.baseRevisionId}" at apply time (current "${s.activeRevisionId}").`,
                    }
                  : p,
              ),
            }))
            return false
          }
          const merged = deepMergeOverrides(
            state.committedSelection.overrides,
            prop.patch as AppearanceOverrides,
          )
          if (state.previewTransaction) state.cancelPreview()
          state.loadSelection({
            preset: state.committedSelection.preset,
            overrides: merged,
          })
          set((s) => ({
            agentProposals: s.agentProposals.map((p) =>
              p.id === proposalId ? { ...p, status: 'applied' } : p,
            ),
          }))
          return true
        },

        rejectAgentProposal: (proposalId) => {
          const state = get()
          const prop = state.agentProposals.find((p) => p.id === proposalId)
          if (prop?.status === 'previewing') state.cancelPreview()
          set((s) => ({
            agentProposals: s.agentProposals.map((p) =>
              p.id === proposalId
                ? { ...p, status: 'rejected', rejectedReason: 'Dismissed by user.' }
                : p,
            ),
          }))
        },

        refreshEnvironment: () =>
          set((state) => {
            const nextEnv = detectBrowserEnvironment()
            return {
              environment: nextEnv,
              ...computeEffectiveView({
                committedSelection: state.committedSelection,
                committedCustomProfiles: state.committedCustomProfiles,
                previewTransaction: state.previewTransaction,
                environment: nextEnv,
                safeMode: state.safeMode,
              }),
            }
          }),
      }
    },
    {
      name: APPEARANCE_STORAGE_KEY,
      version: APPEARANCE_VERSION,
      storage: {
        getItem: (name) => {
          try {
            const str = window.localStorage.getItem(name)
            return str ? JSON.parse(str) : null
          } catch {
            return null
          }
        },
        setItem: (name, value) => {
          try {
            window.localStorage.setItem(name, JSON.stringify(value))
          } catch (error) {
            // Quota failure retains valid in-memory active reference and records error (C13-04, V09).
            queueMicrotask(() => {
              useAppearance.setState({
                storageError:
                  error instanceof Error
                    ? error.message
                    : 'Storage quota exceeded; active revision kept in memory.',
              })
            })
          }
        },
        removeItem: (name) => {
          try {
            window.localStorage.removeItem(name)
          } catch {
            // Ignore restricted storage removal errors
          }
        },
      },
      // CRITICAL (C13-04, V08): `partialize` ONLY ever persists `committedSelection`, `committedCustomProfiles`,
      // and bounded revision history — NEVER `previewTransaction`! Preview edits stay strictly volatile.
      partialize: (state) =>
        ({
          preset: state.committedSelection.preset,
          overrides: state.committedSelection.overrides,
          customProfiles: state.committedCustomProfiles,
          activeRevisionId: state.activeRevisionId,
          revisionHistory: state.revisionHistory.slice(-MAX_REVISION_HISTORY),
          lastKnownGood: state.lastKnownGood,
        }) as unknown as AppearanceState,
      merge: (persisted, state) => {
        if (!persisted || typeof persisted !== 'object') return state
        const raw = persisted as Record<string, unknown>
        const selectionCandidate = {
          preset: raw.preset,
          overrides: raw.overrides,
        }
        const parsed = appearanceSelectionSchema.safeParse(selectionCandidate)
        if (!parsed.success) {
          if (persisted !== undefined)
            console.warn(
              'Invalid saved appearance preferences:',
              parsed.error.issues,
            )
          return state
        }
        const savedProfiles =
          raw.customProfiles &&
          typeof raw.customProfiles === 'object' &&
          !Array.isArray(raw.customProfiles)
            ? (raw.customProfiles as Record<string, CdfProfileRecord>)
            : {}
        const savedRevId =
          typeof raw.activeRevisionId === 'string'
            ? raw.activeRevisionId
            : state.activeRevisionId
        const savedHistory = Array.isArray(raw.revisionHistory)
          ? (raw.revisionHistory as AppearanceRevisionRecord[])
          : state.revisionHistory
        const savedLkg =
          raw.lastKnownGood && typeof raw.lastKnownGood === 'object'
            ? (raw.lastKnownGood as AppearanceRevisionRecord)
            : state.lastKnownGood

        return {
          ...state,
          activeRevisionId: savedRevId,
          revisionHistory: savedHistory,
          lastKnownGood: savedLkg,
          ...computeEffectiveView({
            committedSelection: parsed.data,
            committedCustomProfiles: savedProfiles,
            previewTransaction: null,
            environment: state.environment,
            safeMode: state.safeMode,
          }),
        }
      },
    },
  ),
)

export const useSurfaceMaterial = (role: SurfaceRole) =>
  useAppearance((state) => state.appearance.materials[role])

/**
 * Emits all `--recipe-*` font shorthands AND explicit `--recipe-*-family`, `--recipe-*-tracking`,
 * `--font-sans`, `--font-human`, `--font-mono`, `--font-notes-body`, `--font-notes-display`,
 * and `--editorcn-font` variables from the single resolved CDF 1.3 typography snapshot (C13-03, C13-05).
 */
export function textRecipeProperties(
  font: ResolvedAppearance['font'],
  cdfProfile?: Pick<
    ResolvedCdfProfile,
    'profileId' | 'typeRecipes' | 'typographyHierarchy'
  >,
): Record<string, string> {
  const properties: Record<string, string> = {}
  const useProfileRecipes = Boolean(cdfProfile)

  if (cdfProfile?.typographyHierarchy) {
    const { leaves } = cdfProfile.typographyHierarchy
    const mainStack = leaves.answer.familyStack.join(', ')
    const humanStack = leaves.sent.familyStack.join(', ')
    const draftStack = leaves.draft.familyStack.join(', ')
    const notesStack = leaves.notes.familyStack.join(', ')
    const headingsStack = leaves.headings.familyStack.join(', ')
    const menuStack = leaves.menu.familyStack.join(', ')
    const monoStack = leaves.codeBlock.familyStack.join(', ')

    properties['--font-sans'] = mainStack
    properties['--font-human'] = humanStack
    properties['--font-draft'] = draftStack
    properties['--font-menu'] = menuStack
    properties['--font-mono'] = monoStack
    properties['--font-notes-body'] = notesStack
    properties['--font-notes-display'] = headingsStack
    properties['--cdf-font-notes-body'] = notesStack
    properties['--cdf-font-notes-display'] = headingsStack
    properties['--editorcn-font'] = menuStack
  }

  for (const [name, recipe] of Object.entries(TEXT_RECIPES)) {
    const resolvedRecipe = useProfileRecipes
      ? cdfProfile?.typeRecipes[name]
      : undefined
    const family = resolvedRecipe
      ? resolvedRecipe.familyStack.join(', ')
      : recipe.family === 'human'
        ? 'var(--font-human)'
        : `var(--appearance-font-${recipe.family}, var(--font-${recipe.family === 'text' ? 'sans' : 'mono'}))`
    const scale = resolvedRecipe ? resolvedRecipe.scaleOwner : recipe.scale
    const baseLineHeight = resolvedRecipe
      ? resolvedRecipe.lineHeightRatio
      : recipe.lineHeight
    const ratio = font?.[`${scale}LineHeight`] ?? baseLineHeight
    const weight = resolvedRecipe ? resolvedRecipe.weight : recipe.weight
    const size = resolvedRecipe ? resolvedRecipe.sizeRem : recipe.size
    const tracking = resolvedRecipe
      ? resolvedRecipe.trackingEm === 0
        ? 'normal'
        : `${resolvedRecipe.trackingEm}em`
      : recipe.tracking
    const slug = name.replaceAll('.', '-')
    properties[`--recipe-${slug}`] =
      `${weight} calc(${size}rem * var(--appearance-scale-${scale})) / ${ratio} ${family}`
    properties[`--recipe-${slug}-tracking`] = tracking
  }

  if (useProfileRecipes && cdfProfile) {
    for (const [name, extra] of Object.entries(cdfProfile.typeRecipes)) {
      const slug = name.replaceAll('.', '-')
      const key = `--recipe-${slug}`
      if (key in properties) continue
      const family = extra.familyStack.join(', ')
      const ratio =
        font?.[`${extra.scaleOwner}LineHeight`] ?? extra.lineHeightRatio
      properties[key] =
        `${extra.weight} calc(${extra.sizeRem}rem * var(--appearance-scale-${extra.scaleOwner})) / ${ratio} ${family}`
      properties[`${key}-tracking`] =
        extra.trackingEm === 0 ? 'normal' : `${extra.trackingEm}em`
    }
  }
  return properties
}

function applyAppearance(appearance: ResolvedAppearance) {
  const root = document.documentElement
  root.dataset.appearancePreset = appearance.preset
  root.dataset.cdfProfile = appearance.cdfProfileId
  root.dataset.cdfProfileRevision = appearance.cdfProfileRevision
  if (appearance.cdfProfileSelected) root.dataset.cdfProfileSelected = ''
  else delete root.dataset.cdfProfileSelected
  if (appearance.safeMode) root.dataset.safeAppearance = 'true'
  else delete root.dataset.safeAppearance
  root.dataset.palette = appearance.palette
  root.dataset.density = appearance.density
  root.dataset.readingWidth = appearance.reading
  root.dataset.appearanceMotion = appearance.motion
  root.dataset.cornerShape = appearance.corners.shape
  root.dataset.composerCornerShape =
    appearance.corners.composerCornerRecipe.shape
  root.dataset.backgroundFieldPreset = appearance.backgroundFields.presetId

  // Compact diagnostic summary attribute (avoid dumping multi-megabyte ASTs on every tick).
  root.dataset.appearanceState = JSON.stringify({
    preset: appearance.preset,
    palette: appearance.palette,
    density: appearance.density,
    reading: appearance.reading,
    motion: appearance.motion,
    materials: appearance.materials,
    scales: appearance.scales,
    cdfProfileId: appearance.cdfProfileId,
    cdfProfileRevision: appearance.cdfProfileRevision,
    corners: appearance.corners,
    typographyParents:
      appearance.cdfProfile.typographyHierarchy.parentFamilies,
    safeMode: appearance.safeMode,
  })

  root.style.setProperty('--cdf-unit', `${appearance.cdfProfile.unitCssPx}px`)
  root.style.setProperty(
    '--cdf-track-gap',
    `${appearance.cdfProfile.trackGapPx}px`,
  )
  root.style.setProperty(
    '--cdf-group-gap',
    `${appearance.cdfProfile.groupGapPx}px`,
  )
  root.style.setProperty(
    '--cdf-section-gap',
    `${appearance.cdfProfile.sectionGapPx}px`,
  )
  root.style.setProperty(
    '--cdf-min-main',
    `${appearance.cdfProfile.minMainCssPx}px`,
  )
  root.style.setProperty(
    '--cdf-min-inspector',
    `${appearance.cdfProfile.minInspectorCssPx}px`,
  )
  root.style.setProperty(
    '--cdf-max-inspector',
    `${appearance.cdfProfile.maxInspectorCssPx}px`,
  )
  root.style.setProperty(
    '--cdf-inspector-fraction',
    `${appearance.cdfProfile.inspectorFraction}`,
  )

  // Public radius equals effective unconstrained visible radius (C13-09: never multiplied a second time by --composer-scale!).
  const composerRadius = appearance.corners.composerCornerRecipe.radiusPx
  root.style.setProperty(
    '--appearance-radius-composer',
    `${composerRadius}px`,
  )
  root.style.setProperty('--composer-radius', `${composerRadius}px`)
  root.style.setProperty(
    '--cdf-composer-corner-exponent',
    `${appearance.corners.composerCornerRecipe.exponent}`,
  )
  root.style.setProperty(
    '--appearance-border',
    `${appearance.corners.borderPx}px`,
  )
  root.style.setProperty(
    '--cdf-composer-line-budget',
    `${appearance.geometry.composerLineBudget}`,
  )
  root.style.setProperty(
    '--cdf-composer-width-scale',
    `${appearance.geometry.composerWidthScale}`,
  )
  root.style.setProperty(
    '--cdf-diagram-max-width',
    `${appearance.readingMeasure.diagramMaxWidthPx}px`,
  )
  root.style.setProperty(
    '--cdf-motion-tempo',
    `${appearance.motionPolicy.tempo}`,
  )
  root.style.setProperty(
    '--cdf-speech-highlight-opacity',
    `${appearance.readingAloud.highlightOpacity}`,
  )

  // Map Editorcn (`packages/editorjs-cn/src/style.css`) tokens to Theorem's live resolved palette & radius!
  root.style.setProperty('--editorcn-surface', 'var(--popover)')
  root.style.setProperty('--editorcn-surface-raised', 'var(--surface-raised)')
  root.style.setProperty('--editorcn-foreground', 'var(--ink)')
  root.style.setProperty('--editorcn-muted', 'var(--ink-muted)')
  root.style.setProperty('--editorcn-border', 'var(--line-separator)')
  root.style.setProperty('--editorcn-hover', 'var(--surface-hover)')
  root.style.setProperty('--editorcn-pressed', 'var(--surface-selected)')
  root.style.setProperty('--editorcn-pressed-edge', 'var(--line-control)')
  root.style.setProperty('--editorcn-accent', 'var(--redwood)')
  root.style.setProperty('--editorcn-accent-foreground', 'var(--on-redwood)')
  root.style.setProperty('--editorcn-danger', 'var(--error-ink)')
  root.style.setProperty('--editorcn-ring', 'var(--focus)')

  for (const role of SURFACE_ROLES)
    root.setAttribute(`data-material-${role}`, appearance.materials[role])

  for (const [name, value] of Object.entries(appearance.scales)) {
    if (value === 1) root.style.removeProperty(`--appearance-scale-${name}`)
    else root.style.setProperty(`--appearance-scale-${name}`, `${value}`)
  }

  applyCustomCss(appearance.css)

  const { font, customPalette } = appearance
  const proseRecipe = appearance.cdfProfile.typeRecipes.prose
  const proseSizeRem = proseRecipe?.sizeRem ?? TEXT_RECIPES.prose.size
  const proseBaseLineHeight =
    proseRecipe?.lineHeightRatio ?? TEXT_RECIPES.prose.lineHeight
  const proseLineHeightRem =
    proseSizeRem * (font?.contentLineHeight ?? proseBaseLineHeight)

  // C13-05 vertical rhythm tokens derived from body line height H:
  // paragraph = 0.75H, section before/after = 1.25H / 0.4H, list item = 0.25H.
  const customMeasureEm =
    appearance.readingMeasure.mode === 'custom'
      ? `${Number((appearance.readingMeasure.customChars * 0.447).toFixed(2))}em`
      : undefined

  const properties: Record<string, string | undefined> = {
    '--appearance-prose-line-height': `calc(${proseLineHeightRem}rem * var(--appearance-scale-content))`,
    '--cdf-paragraph-gap': `calc(${proseLineHeightRem * appearance.readingMeasure.paragraphRhythm}rem * var(--appearance-scale-content))`,
    '--cdf-section-before-gap': `calc(${proseLineHeightRem * appearance.readingMeasure.sectionSpacing}rem * var(--appearance-scale-content))`,
    '--cdf-section-after-gap': `calc(${proseLineHeightRem * 0.4}rem * var(--appearance-scale-content))`,
    '--cdf-list-item-gap': `calc(${proseLineHeightRem * 0.25}rem * var(--appearance-scale-content))`,
    '--appearance-font-text':
      font && `${JSON.stringify(font.textFamily)}, var(--font-sans)`,
    '--appearance-font-mono':
      font?.codeFamily &&
      `${JSON.stringify(font.codeFamily)}, var(--font-mono)`,
    '--appearance-measure-comfortable': font && `${font.comfortableMeasure}em`,
    '--appearance-measure-wide': font && `${font.wideMeasure}em`,
    '--appearance-measure-custom': customMeasureEm,
  }

  // Composer material tuning CSS properties (`--lg-*`) when customized
  const composerTuning = appearance.materialTuning.composer
  properties['--lg-blur-override'] =
    composerTuning?.blurPx !== undefined
      ? `${composerTuning.blurPx}`
      : undefined
  properties['--lg-refract-override'] =
    composerTuning?.refractionPx !== undefined
      ? `${composerTuning.refractionPx}`
      : undefined
  properties['--lg-body-override'] =
    composerTuning?.tintAlpha !== undefined
      ? `${composerTuning.tintAlpha}`
      : undefined

  for (const [name, value] of Object.entries({
    ...properties,
    ...lookProperties(resolveLook(appearance.terminal)),
  })) {
    if (value) root.style.setProperty(name, value)
    else root.style.removeProperty(name)
  }

  for (const [key, value] of Object.entries(
    textRecipeProperties(font, appearance.cdfProfile),
  ))
    root.style.setProperty(key, value)

  for (const token of new Set(Object.values(COLOR_ROLES))) {
    for (const mode of ['light', 'dark'] as const) {
      const name = `--custom-${mode}-${token}`
      const value = customPalette?.[mode][token]
      if (value && appearance.palette === 'custom')
        root.style.setProperty(name, value)
      else root.style.removeProperty(name)
    }
  }
}

const CUSTOM_CSS_ID = 'theorem-custom-css'

function applyCustomCss(css: string) {
  let style = document.getElementById(CUSTOM_CSS_ID)
  if (!css) {
    style?.remove()
    return
  }
  if (!style) {
    style = document.createElement('style')
    style.id = CUSTOM_CSS_ID
  }
  if (style.textContent !== css) style.textContent = css
  const body = () => document.body as HTMLElement | null
  const place = () => {
    const parent = body() ?? document.head
    if (style.parentNode !== parent || style.nextElementSibling)
      parent.append(style)
  }
  place()
  if (!body())
    document.addEventListener('DOMContentLoaded', place, { once: true })
}

if (typeof window !== 'undefined') {
  applyAppearance(useAppearance.getState().appearance)
  useAppearance.subscribe(({ appearance }, { appearance: before }) => {
    if (appearance === before) return
    const reflows =
      appearance.density !== before.density ||
      appearance.reading !== before.reading ||
      appearance.layout !== before.layout ||
      appearance.font !== before.font ||
      appearance.cdfProfile.typeRecipes !== before.cdfProfile.typeRecipes ||
      Object.keys(appearance.scales).some(
        (key) =>
          appearance.scales[key as keyof typeof appearance.scales] !==
          before.scales[key as keyof typeof before.scales],
      )
    if (reflows) document.dispatchEvent(new Event('theorem-appearance-reflow'))
    applyAppearance(appearance)
  })

  // Live host capability listeners (prefers-reduced-motion, prefers-reduced-transparency, forced-colors, pointer: coarse)
  for (const q of [
    '(prefers-reduced-motion: reduce)',
    '(prefers-reduced-transparency: reduce)',
    '(forced-colors: active)',
    '(pointer: coarse)',
  ]) {
    try {
      const mql = window.matchMedia(q)
      mql.addEventListener('change', () => {
        useAppearance.getState().refreshEnvironment()
      })
    } catch {
      // MatchMedia unavailable in synthetic test environments
    }
  }

  // Emergency keyboard shortcut `Ctrl+Shift+Alt+R` toggles Safe Appearance Mode even if user CSS broke Settings (C13-04, V09)!
  window.addEventListener('keydown', (event) => {
    if (
      event.ctrlKey &&
      event.shiftKey &&
      event.altKey &&
      event.code === 'KeyR'
    ) {
      event.preventDefault()
      const current = useAppearance.getState().safeMode
      useAppearance.getState().setSafeAppearanceMode(!current)
    }
  })

  // Cross-tab storage listener: keep non-previewing tabs synchronized with committed saves,
  // while leaving an active preview tab isolated (C13-04, V08).
  window.addEventListener('storage', (event) => {
    if (event.key !== APPEARANCE_STORAGE_KEY || !event.newValue) return
    const st = useAppearance.getState()
    if (st.previewTransaction) return
    try {
      const parsed = JSON.parse(event.newValue)?.state
      const sel = appearanceSelectionSchema.safeParse({
        preset: parsed?.preset,
        overrides: parsed?.overrides,
      })
      if (sel.success) {
        useAppearance.setState({
          activeRevisionId:
            typeof parsed?.activeRevisionId === 'string'
              ? parsed.activeRevisionId
              : st.activeRevisionId,
          ...computeEffectiveView({
            committedSelection: sel.data,
            committedCustomProfiles:
              parsed?.customProfiles ?? st.committedCustomProfiles,
            previewTransaction: null,
            environment: st.environment,
            safeMode: st.safeMode,
          }),
        })
      }
    } catch {
      // Ignore malformed external storage writes
    }
  })
}

export const appearanceScript = `try {
  var safe = new URLSearchParams(location.search).get('safe-appearance') === '1';
  var read = function(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } };
  var saved = read(${JSON.stringify(APPEARANCE_STORAGE_KEY)});
  var state = saved?.version === ${APPEARANCE_VERSION} && ['calm', 'expressive'].includes(saved?.state?.preset) ? saved.state : null;
  var palettes = ${JSON.stringify(PALETTES.map(({ value }) => value))};
  var oldPalette = read('theorem-ui:palette')?.state?.palette;
  var oldSurface = read('theorem-ui:surfaces')?.state?.composer;
  var oldLife = read('theorem-ui:life')?.state?.shown;
  var legacy = palettes.includes(oldPalette) || ${JSON.stringify(MATERIALS)}.includes(oldSurface) || typeof oldLife === 'boolean';
  var root = document.documentElement;
  if (safe) root.dataset.safeAppearance = 'true';
  root.dataset.appearancePreset = state?.preset ?? (legacy ? 'expressive' : 'calm');
  var palette = state ? state.overrides?.palette : oldPalette;
  if (!safe && (palettes.includes(palette) || palette === 'custom')) root.dataset.palette = palette;
  var density = state?.overrides?.density;
  if (['compact', 'comfortable', 'touch'].includes(density)) root.dataset.density = density;
  var rw = state?.overrides?.readingMeasure?.mode ?? state?.overrides?.reading;
  if (['comfortable', 'wide', 'custom'].includes(rw)) root.dataset.readingWidth = rw;
  var cs = state?.overrides?.corners?.shape;
  if (['square', 'round', 'squircle'].includes(cs)) root.dataset.cornerShape = cs;
  var cr = state?.overrides?.corners?.composerRadiusPx;
  if (typeof cr === 'number' && cr >= 0 && cr <= 40) {
    var eff = cs === 'square' ? 0 : cr;
    root.style.setProperty('--appearance-radius-composer', eff + 'px');
    root.style.setProperty('--composer-radius', eff + 'px');
  }
} catch (e) {}`
