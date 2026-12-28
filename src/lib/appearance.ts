// SOURCING: Zustand persist, Zod and Culori, extended for CDF 1.3 (C13-01..05, C13-07..09, C13-12).
// - Single authoritative appearance & CDF 1.3 resolver (`resolveAppearance`) deriving CSS custom
//   properties, type recipes, corner geometry, theme fields, portal styles, and export snapshots.
// - Volatile preview transaction (`previewTransaction`) that NEVER writes uncommitted edits to
//   `localStorage`, with undo/redo, compare-with-saved, and crash/tab-close isolation (C13-04, V08).
// - Immutable revision history (`revisionHistory`, `lastKnownGood`), persisted `customProfiles`,
//   concurrent cross-tab rebase/conflict detection, pin-conflict diagnosis, group reset, reversible
//   factory reset, startup Safe Appearance Mode, and authorized agent appearance proposals (V09, V17).

import { wcagContrast } from 'culori'
import { createContext, useContext } from 'react'
import { z } from 'zod'
import { create } from 'zustand'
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
import { installMotionTokens, springs, exit as motionExit } from './motion'
import {
  lookProperties,
  resolveLook,
  terminalOverrideSchema,
} from './workbench/terminal-appearance'
import type { CdfControlGroup } from './cdf/controls-registry'
import { cornerShapeToExponent } from './cdf/color-material'
import type { CornerRecipe, CornerShapeKind } from './cdf/color-material'
import { inspectFontCapability } from './cdf/typography'
import {
  BUILTIN_CDF_PROFILES,
  importCdfProfilePayload,
  resetProfileOverride,
  resolveCdfProfile,
  withCoarseDensityReceipt,
} from './cdf/profiles'
import type {
  CdfEnvironmentCapabilities,
  CdfProfileRecord,
  CdfProfileValues,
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
import {
  TYPOGRAPHY_LEAF_METADATA,
  typographyLinkCycleRoles,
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
  perCorner: z
    .partialRecord(
      z.enum(['topLeft', 'topRight', 'bottomRight', 'bottomLeft']),
      z.number().min(0).max(48),
    )
    .optional(),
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
      'dusk-violet-gold',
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

const appearanceLeafOptionsSchema = z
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
  })
  .partial()

function checkCustomPalette({
  palette,
  customPalette,
}: z.infer<typeof appearanceLeafOptionsSchema>) {
  return palette !== 'custom' || customPalette !== undefined
}

export const scopedAppearancePatchSchema = appearanceLeafOptionsSchema
  .extend({ font: calibratedFontSchema.optional() })
  .refine(checkCustomPalette, {
    path: ['customPalette'],
    message: 'Select a validated custom palette.',
  })

export type ScopedAppearancePatch = z.infer<typeof scopedAppearancePatchSchema>

export const scopedOverridesSchema = z.strictObject({
  workspaces: z
    .record(z.string().max(120), scopedAppearancePatchSchema)
    .optional(),
  surfaceFamilies: z
    .record(z.string().max(80), scopedAppearancePatchSchema)
    .optional(),
  instances: z
    .record(z.string().max(120), scopedAppearancePatchSchema)
    .optional(),
})

const appearanceOptionsSchema = appearanceLeafOptionsSchema.extend({
  scopedOverrides: scopedOverridesSchema.optional(),
})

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

const scopedDocumentPatchSchema = appearanceLeafOptionsSchema
  .extend({ font: customFontInputSchema.optional() })
  .refine(checkCustomPalette, {
    path: ['customPalette'],
    message: 'Select a validated custom palette.',
  })

export const appearanceDocumentSchema = appearanceSelectionSchema.extend({
  version: z.literal(APPEARANCE_VERSION),
  mode: modeSchema.optional(),
  life: z.boolean().optional(),
  overrides: appearanceLeafOptionsSchema
    .extend({
      font: customFontInputSchema.optional(),
      scopedOverrides: z
        .strictObject({
          workspaces: z
            .record(z.string().max(120), scopedDocumentPatchSchema)
            .optional(),
          surfaceFamilies: z
            .record(z.string().max(80), scopedDocumentPatchSchema)
            .optional(),
          instances: z
            .record(z.string().max(120), scopedDocumentPatchSchema)
            .optional(),
        })
        .optional(),
    })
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

export type AppearanceScopeLevel =
  | 'all-workspaces'
  | 'this-workspace'
  | 'surface-family'
  | 'this-view'

export type AppearanceScopeTarget =
  | { level: 'all-workspaces'; label?: string }
  | { level: 'this-workspace'; workspaceId: string; label?: string }
  | { level: 'surface-family'; surfaceFamily: string; label?: string }
  | {
      level: 'this-view'
      instanceId: string
      surfaceFamily?: string
      workspaceId?: string
      label?: string
    }

const DEFAULT_ROLE_RADII_PX: Readonly<Record<CornerRoleKey, number>> = {
  composer: 30,
  navigation: 15,
  popover: 8,
  artifact: 15,
  'user-message': 15,
  control: 6,
}

const flatMaterials = Object.fromEntries(
  SURFACE_ROLES.map((role) => [role, 'flat']),
) as Record<SurfaceRole, Material>
// The side panel and the composer are one liquid glass in every preset, the
// glass chosen to sit over the node canvas and the 3D ground (owner, 2026-12-12).
const presetDefaults = {
  calm: {
    materials: { ...flatMaterials, navigation: 'liquid', composer: 'liquid' },
    life: false,
  },
  expressive: {
    materials: {
      ...flatMaterials,
      canvas: 'paper',
      navigation: 'liquid',
      composer: 'liquid',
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

function stripScopedWrapper(
  overrides: AppearanceOverrides,
): ScopedAppearancePatch {
  const { scopedOverrides: _ignored, ...rest } = overrides
  return rest
}

function mergeTwoScopedPatches(
  base: ScopedAppearancePatch,
  patch: ScopedAppearancePatch | undefined,
): ScopedAppearancePatch {
  if (!patch) return base
  const mergedTuning: ScopedAppearancePatch['materialTuning'] =
    base.materialTuning || patch.materialTuning
      ? { ...base.materialTuning, ...patch.materialTuning }
      : undefined
  if (mergedTuning && base.materialTuning && patch.materialTuning) {
    for (const role of Object.keys(patch.materialTuning) as SurfaceRole[]) {
      if (base.materialTuning[role] && patch.materialTuning[role]) {
        mergedTuning[role] = {
          ...base.materialTuning[role],
          ...patch.materialTuning[role],
        }
      }
    }
  }
  const mergedRoleCorners =
    base.corners?.roleCorners || patch.corners?.roleCorners
      ? { ...base.corners?.roleCorners, ...patch.corners?.roleCorners }
      : undefined
  if (
    mergedRoleCorners &&
    base.corners?.roleCorners &&
    patch.corners?.roleCorners
  ) {
    for (const rk of Object.keys(
      patch.corners.roleCorners,
    ) as CornerRoleKey[]) {
      if (base.corners.roleCorners[rk] && patch.corners.roleCorners[rk]) {
        mergedRoleCorners[rk] = {
          ...base.corners.roleCorners[rk],
          ...patch.corners.roleCorners[rk],
        }
      }
    }
  }
  return {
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
          roleCorners: mergedRoleCorners,
        }
      : base.corners,
    materialTuning: mergedTuning,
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
  }
}

function patchToCdfValues(
  patch: ScopedAppearancePatch | undefined,
): CdfProfileValues | undefined {
  if (!patch) return undefined
  const mergedTypo: TypographyCustomizationInput | undefined =
    patch.typography || patch.font
      ? {
          mainFamily: patch.typography?.mainFamily ?? patch.font?.textFamily,
          humanFamily: patch.typography?.humanFamily,
          codeFamily: patch.typography?.codeFamily ?? patch.font?.codeFamily,
          roles: patch.typography?.roles,
        }
      : undefined

  const fieldPresetId = patch.backgroundField?.presetId
  const baseFieldPair =
    fieldPresetId && fieldPresetId !== 'custom'
      ? BUILTIN_THEME_FIELD_PRESETS[fieldPresetId]
      : undefined
  const fieldDepth = patch.backgroundField?.depth
  const applyDepth = (f: ThemeFieldDescription): ThemeFieldDescription =>
    fieldDepth !== undefined ? { ...f, depth: fieldDepth } : f
  const customLightField = patch.backgroundField?.light
  const customDarkField = patch.backgroundField?.dark

  return {
    palette: patch.palette,
    density: patch.density,
    scales: patch.scales,
    materials: patch.materials,
    motion: patch.motionPolicy?.mode ?? patch.motion,
    motionTempo: patch.motionPolicy?.tempo,
    cornerShape: patch.corners?.shape,
    composerRadiusPx: patch.corners?.composerRadiusPx,
    composerLineBudget: patch.geometry?.composerLineBudget,
    proseTargetContrast: patch.contrastTarget,
    backgroundFieldPreset: fieldPresetId,
    backgroundFields:
      customLightField ||
      customDarkField ||
      (baseFieldPair && fieldDepth !== undefined)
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
    typography: mergedTypo,
  }
}

export type ResolveAppearanceOptions = {
  environment?: CdfEnvironmentCapabilities
  coarsePointer?: boolean
  safeMode?: boolean
  workspaceId?: string
  surfaceFamily?: string
  surfaceFamilyLabel?: string
  instanceId?: string
  profileIdOverride?: string
  workspaceOverrides?: CdfProfileValues
  instanceOverrides?: CdfProfileValues
}

export function resolveAppearance(
  { preset, overrides }: AppearanceSelection,
  customProfiles?: Readonly<Record<string, CdfProfileRecord>>,
  optionsOrCoarse?: ResolveAppearanceOptions | boolean,
) {
  const options: ResolveAppearanceOptions | undefined =
    typeof optionsOrCoarse === 'boolean'
      ? { coarsePointer: optionsOrCoarse }
      : optionsOrCoarse
  const coarsePointer = Boolean(
    options?.coarsePointer ?? options?.environment?.coarsePointer,
  )
  const safeMode = Boolean(options?.safeMode)
  const defaults = presetDefaults[preset]

  const globalPatch = stripScopedWrapper(overrides)
  const wsScope =
    !safeMode && options?.workspaceId
      ? overrides.scopedOverrides?.workspaces?.[options.workspaceId]
      : undefined
  const familyScope =
    !safeMode && options?.surfaceFamily
      ? overrides.scopedOverrides?.surfaceFamilies?.[options.surfaceFamily]
      : undefined
  const instScope =
    !safeMode && options?.instanceId
      ? overrides.scopedOverrides?.instances?.[options.instanceId]
      : undefined

  // Strict scope precedence: All workspaces -> This workspace -> All matching surfaces -> This view!
  const effective = safeMode
    ? globalPatch
    : [wsScope, familyScope, instScope].reduce<ScopedAppearancePatch>(
        (acc, layer) => mergeTwoScopedPatches(acc, layer),
        globalPatch,
      )

  const customPalette =
    !safeMode && effective.customPalette
      ? completeCustomPalette(effective.customPalette)
      : undefined
  const defaultProfileId =
    preset === 'expressive' ? 'theorem-expressive-v12' : 'theorem-calm-v12'
  const requestedProfileId = safeMode
    ? defaultProfileId
    : (options?.profileIdOverride ?? effective.cdfProfileId ?? defaultProfileId)
  const registry = safeMode
    ? BUILTIN_CDF_PROFILES
    : { ...customProfiles, ...BUILTIN_CDF_PROFILES }
  const activeProfileId = Object.hasOwn(registry, requestedProfileId)
    ? requestedProfileId
    : defaultProfileId
  const selected =
    !safeMode &&
    (options?.profileIdOverride ?? effective.cdfProfileId) === activeProfileId

  const resolvedPalette =
    safeMode && effective.palette === 'custom'
      ? 'github-sharp'
      : (effective.palette ?? 'github-sharp')

  const fieldPresetId = effective.backgroundField?.presetId
  const fieldDepth = effective.backgroundField?.depth
  const applyDepth = (f: ThemeFieldDescription): ThemeFieldDescription =>
    fieldDepth !== undefined ? { ...f, depth: fieldDepth } : f

  const customLightField = effective.backgroundField?.light
  const customDarkField = effective.backgroundField?.dark

  const cdfProfile: ResolvedCdfProfile = withCoarseDensityReceipt(
    resolveCdfProfile({
      profileId: activeProfileId,
      registry,
      environment: options?.environment
        ? { ...options.environment, coarsePointer: false }
        : undefined,
      workspaceOverrides: options?.workspaceOverrides,
      instanceOverrides: options?.instanceOverrides,
      personalPreferences: patchToCdfValues({
        ...globalPatch,
        palette:
          safeMode && globalPatch.palette === 'custom'
            ? 'github-sharp'
            : selected
              ? globalPatch.palette
              : (globalPatch.palette ?? 'github-sharp'),
        density: selected
          ? globalPatch.density
          : (globalPatch.density ?? 'comfortable'),
        motion: selected
          ? (globalPatch.motionPolicy?.mode ?? globalPatch.motion)
          : (globalPatch.motionPolicy?.mode ?? globalPatch.motion ?? 'system'),
      }),
      personalWorkspacePreferences: patchToCdfValues(wsScope),
      personalSurfaceFamilyPreferences: patchToCdfValues(familyScope),
      personalSurfaceFamilyLabel: options?.surfaceFamilyLabel,
      personalInstancePreferences: patchToCdfValues(instScope),
    }),
    coarsePointer,
  )

  const rawMaterials: Record<SurfaceRole, Material> = selected
    ? {
        ...cdfProfile.materials,
        ...effective.materials,
        'assistant-reading': 'flat' as const,
      }
    : {
        ...defaults.materials,
        ...effective.materials,
        'assistant-reading': 'flat' as const,
        chart: effective.materials?.chart ?? ('glass' as const),
      }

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

  const resolvedScales = { ...cdfProfile.scales }
  const cornerShape: CornerShapeKind = cdfProfile.cornerShape
  const globalBorderPx = effective.corners?.borderPx ?? 1

  const resolvedRoles = {} as Record<
    CornerRoleKey,
    CornerRecipe & { borderPx: number }
  >
  for (const rk of cornerRoleKeys) {
    const roleOv = effective.corners?.roleCorners?.[rk]
    const rShape: CornerShapeKind = roleOv?.shape ?? cornerShape
    const baseRadius =
      rk === 'composer'
        ? cdfProfile.composerRadiusPx
        : DEFAULT_ROLE_RADII_PX[rk]
    const rRadius = rShape === 'square' ? 0 : (roleOv?.radiusPx ?? baseRadius)
    const rExponent = cornerShapeToExponent(
      rShape,
      roleOv?.exponent ?? effective.corners?.exponent,
    )
    const rBorder = roleOv?.borderPx ?? globalBorderPx
    resolvedRoles[rk] = {
      shape: rShape,
      radiusPx: rRadius,
      perCorner: roleOv?.perCorner,
      exponent: rExponent,
      borderPx: rBorder,
    }
  }

  const composerCornerRecipe: CornerRecipe = {
    shape: resolvedRoles.composer.shape,
    radiusPx: resolvedRoles.composer.radiusPx,
    perCorner: resolvedRoles.composer.perCorner,
    exponent: resolvedRoles.composer.exponent,
  }

  const readingMode =
    effective.readingMeasure?.mode ?? effective.reading ?? 'comfortable'
  const customMeasureChars = effective.readingMeasure?.customChars ?? 80
  const paragraphRhythm = effective.readingMeasure?.paragraphRhythm ?? 0.75
  const sectionSpacing = effective.readingMeasure?.sectionSpacing ?? 1.25
  const listIndentEm = effective.readingMeasure?.listIndentEm ?? 1.5
  const codeWrapping = effective.readingMeasure?.codeWrapping ?? 'nowrap'
  const diagramMaxWidthPx = effective.readingMeasure?.diagramMaxWidthPx ?? 920

  const geometry = {
    composerLineBudget:
      effective.geometry?.composerLineBudget ??
      cdfProfile.composerLineBudget ??
      6,
    composerWidthScale: effective.geometry?.composerWidthScale ?? 1.1,
    navigationWidthPx: effective.geometry?.navigationWidthPx ?? 248,
    inspectorWidthPx: effective.geometry?.inspectorWidthPx ?? 340,
    preferredInspectorWidthPx: effective.geometry?.inspectorWidthPx,
    controlMinPx: effective.geometry?.controlMinPx,
    iconSizePx: effective.geometry?.iconSizePx,
  }

  const motionPolicy = {
    mode: cdfProfile.motion,
    tempo: cdfProfile.motionTempo,
    readingMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (effective.motionPolicy?.readingMotion ?? ('subtle' as const)),
    sendMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (effective.motionPolicy?.sendMotion ?? ('subtle' as const)),
    openMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (effective.motionPolicy?.openMotion ?? ('standard' as const)),
    dragMotion:
      cdfProfile.motion === 'off'
        ? ('off' as const)
        : (effective.motionPolicy?.dragMotion ?? ('standard' as const)),
  }

  const readingAloud = {
    follow: effective.readingAloud?.follow ?? true,
    emphasis: effective.readingAloud?.emphasis ?? ('sentence' as const),
    speed: effective.readingAloud?.speed ?? 1,
    highlightOpacity: effective.readingAloud?.highlightOpacity ?? 0.22,
    autoFollowMarginPx: effective.readingAloud?.autoFollowMarginPx ?? 96,
    diagramPolicy:
      effective.readingAloud?.diagramPolicy ?? ('explain' as const),
    codePolicy: effective.readingAloud?.codePolicy ?? ('summarize' as const),
  }

  // The sheet and WebGL must sample the same palette-derived field. Explicit
  // field choices (including a deliberately solid field) take precedence.
  const paletteField = (mode: 'light' | 'dark'): ThemeFieldDescription => {
    const field = cdfProfile.backgroundFields[mode]
    if (
      !customPalette ||
      resolvedPalette !== 'custom' ||
      fieldPresetId ||
      customLightField ||
      customDarkField ||
      (field.kind !== 'legacy-vertical' && field.kind !== 'solid')
    )
      return field
    const colors = customPalette[mode]
    const from = colors['surface-neutral'] ?? field.solidColor
    const edge = colors['surface-sidebar']
    const shade =
      edge && edge !== from
        ? edge
        : mode === 'dark'
          ? from === '#000000'
            ? '#191b20'
            : '#000000'
          : from === '#e5e8ec'
            ? '#ffffff'
            : '#e5e8ec'
    return {
      ...field,
      kind: 'multistop-linear',
      angleDeg: 180,
      solidColor: from,
      depth: 1,
      stops: [
        { position: 0, color: from },
        { position: 1, color: shade },
      ],
    }
  }
  const backgroundFields = {
    presetId: fieldPresetId ?? cdfProfile.backgroundFieldPreset,
    light: applyDepth(customLightField ?? paletteField('light')),
    dark: applyDepth(customDarkField ?? paletteField('dark')),
  }

  return {
    preset,
    palette: selected && !effective.palette ? cdfProfile.palette : resolvedPalette,
    customPalette,
    font: effective.font,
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
    layout: effective.layout ?? 'conversation',
    motion: cdfProfile.motion,
    motionPolicy,
    corners: {
      shape: cornerShape,
      composerCornerRecipe,
      borderPx: globalBorderPx,
      roleCorners: effective.corners?.roleCorners ?? {},
      resolvedRoles,
    },
    materialTuning: effective.materialTuning ?? {},
    backgroundFields,
    geometry,
    readingAloud,
    css: safeMode ? '' : (effective.css ?? ''),
    safeMode,
    terminal: effective.terminal,
    scales: resolvedScales,
    materials: effectiveMaterials,
    /** Whether the person chose the canvas material, rather than inheriting
     *  the preset's. An unchosen flat canvas still shows the dark sheet's
     *  field (appearance.css); a chosen one is flat. */
    canvasMaterialChosen: effective.materials?.canvas !== undefined,
    /** Whether the person chose the composer material. Calm's unchosen flat
     *  composer settles toward the dark sheet beneath it (appearance.css). */
    composerMaterialChosen: effective.materials?.composer !== undefined,
    requestedMaterials: rawMaterials,
    life: defaults.life,
    cdfProfileId: cdfProfile.profileId,
    cdfProfileRevision: cdfProfile.profileRevision,
    cdfProfileSelected: selected,
    cdfProfile,
    scopeContext: {
      workspaceId: options?.workspaceId,
      surfaceFamily: options?.surfaceFamily,
      instanceId: options?.instanceId,
    },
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

function readStorageEnvelope(storage: Pick<Storage, 'getItem'>, key: string) {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null') as {
      state?: unknown
    } | null
  } catch {
    return undefined
  }
}

function storedState(storage: Pick<Storage, 'getItem'>, key: string): unknown {
  return readStorageEnvelope(storage, key)?.state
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

export function readSavedAppearance(storage?: Pick<Storage, 'getItem'>) {
  const customProfiles: Record<string, CdfProfileRecord> = {}
  const profileImports: ProfileImportReceipt[] = []
  let selection = DEFAULT_APPEARANCE
  try {
    if (!storage) return { selection, customProfiles, profileImports }
    const envelope = z
      .object({
        version: z.literal(APPEARANCE_VERSION),
        state: z.unknown(),
      })
      .safeParse(readStorageEnvelope(storage, APPEARANCE_STORAGE_KEY))
    const stored = envelope.data?.state
    const saved = z.object(appearanceSelectionSchema.shape).safeParse(stored)
    selection = saved.success ? saved.data : migrateLegacyAppearance(storage)
    const imports = z
      .object({
        profileImports: z.array(
          z.object({
            originalPayloadJson: z.string(),
            importedAtIso: z.iso.datetime(),
          }),
        ),
      })
      .safeParse(stored)
    if (imports.success) {
      for (const entry of imports.data.profileImports) {
        const { profile, receipt } = importCdfProfilePayload(
          entry.originalPayloadJson,
          {
            ...customProfiles,
            ...BUILTIN_CDF_PROFILES,
          },
        )
        if (!profile) continue
        customProfiles[profile.id] = profile
        profileImports.push({ ...receipt, importedAtIso: entry.importedAtIso })
      }
    }
  } catch {
    // Storage can be unavailable during SSR or blocked by browser policy.
  }
  return { selection, customProfiles, profileImports }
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

export type PersonalChangeEntry = {
  id: string
  scope: AppearanceScopeTarget
  scopeBadge: string
  path: string
  summary: string
}

export function listPersonalChanges(
  overrides: AppearanceOverrides,
): PersonalChangeEntry[] {
  const entries: PersonalChangeEntry[] = []
  const appendFromPatch = (
    patch: Record<string, unknown> | undefined,
    scope: AppearanceScopeTarget,
    scopeBadge: string,
    idPrefix: string,
  ) => {
    if (!patch) return
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || k === 'scopedOverrides') continue
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const subKeys = Object.keys(v as object)
        if (subKeys.length > 0) {
          entries.push({
            id: `${idPrefix}:${k}`,
            scope,
            scopeBadge,
            path: k,
            summary: `${k} (${subKeys.join(', ')})`,
          })
        }
      } else {
        entries.push({
          id: `${idPrefix}:${k}`,
          scope,
          scopeBadge,
          path: k,
          summary: `${k}: ${String(v)}`,
        })
      }
    }
  }

  appendFromPatch(
    overrides as Record<string, unknown>,
    { level: 'all-workspaces', label: 'All workspaces' },
    'All workspaces',
    'global',
  )

  const wsMap = overrides.scopedOverrides?.workspaces
  if (wsMap) {
    for (const [wsId, wsPatch] of Object.entries(wsMap)) {
      appendFromPatch(
        wsPatch as Record<string, unknown>,
        { level: 'this-workspace', workspaceId: wsId, label: `Workspace ${wsId}` },
        `This workspace (${wsId})`,
        `ws:${wsId}`,
      )
    }
  }

  const famMap = overrides.scopedOverrides?.surfaceFamilies
  if (famMap) {
    for (const [famId, famPatch] of Object.entries(famMap)) {
      appendFromPatch(
        famPatch as Record<string, unknown>,
        { level: 'surface-family', surfaceFamily: famId, label: `All ${famId}` },
        `Surface family (${famId})`,
        `family:${famId}`,
      )
    }
  }

  const instMap = overrides.scopedOverrides?.instances
  if (instMap) {
    for (const [instId, instPatch] of Object.entries(instMap)) {
      appendFromPatch(
        instPatch as Record<string, unknown>,
        { level: 'this-view', instanceId: instId, label: `View ${instId}` },
        `This view (${instId})`,
        `inst:${instId}`,
      )
    }
  }

  return entries
}

export interface AppearanceState extends AppearanceSelection {
  coarsePointer: boolean
  appearance: ResolvedAppearance
  /** Active mounted workspace identity (e.g. `project:<id>`), passed into root `resolveAppearance`. */
  activeWorkspaceId: string
  /** Always holds the durable committed selection even while previewing. */
  committedSelection: AppearanceSelection
  committedCustomProfiles: Record<string, CdfProfileRecord>
  customProfiles: Record<string, CdfProfileRecord>
  profileImports: ProfileImportReceipt[]
  activeRevisionId: string
  revisionHistory: AppearanceRevisionRecord[]
  lastKnownGood: AppearanceRevisionRecord | null
  /** Volatile live preview transaction — NEVER persisted to localStorage (C13-04, V08). */
  previewTransaction: PreviewTransaction | null
  /** Scoped Settings preview draft — leaves root `appearance` untouched until committed. */
  previewSelection: AppearanceSelection | null
  /** Legacy compatibility field (`non-null` while previewing). */
  previewBackup: AppearanceSelection | null
  lastImportReceipt: ProfileImportReceipt | null
  conflictNotice: ConcurrentCommitConflict | null
  /** Why the last edit was refused before it applied (C13-03), until the next accepted edit. */
  rejectedEdit: string | null
  /**
   * The light/dark/system mode a just-saved preview chose, for the theme
   * bridge to write to next-themes' committed key, then clear.
   */
  committedThemeMode: AppearanceMode | null
  storageError: string | null
  saveError: string | null
  safeMode: boolean
  agentProposals: AgentAppearanceProposal[]
  environment: CdfEnvironmentCapabilities

  setActiveWorkspaceId: (workspaceId: string) => void
  selectPreset: (preset: AppearancePreset) => void
  selectCdfProfile: (profileId: string, scope?: AppearanceScopeTarget) => void
  setOverrides: (
    overrides: AppearanceOverrides,
    scope?: AppearanceScopeTarget,
  ) => boolean
  setTypographyParent: (
    parent: 'main' | 'human' | 'code',
    family: string,
    scope?: AppearanceScopeTarget,
  ) => void
  setTypographyLeafRole: (
    role: TypographyLeafRole,
    override: TypographyLeafOverride | null,
    scope?: AppearanceScopeTarget,
  ) => void
  resetOverrideKey: (fieldPath: string, scope?: AppearanceScopeTarget) => void
  resetControlGroup: (
    group: CdfControlGroup,
    scope?: AppearanceScopeTarget,
  ) => void
  resetOverrides: () => void
  factoryReset: () => void
  loadSelection: (
    selection: AppearanceSelection,
  ) => { ok: true } | { ok: false; reason: string }
  rehydrateFromStorage: () => void

  beginPreview: (selection?: AppearanceSelection) => void
  undoPreview: () => void
  redoPreview: () => void
  setCompareWithSaved: (compare: boolean) => void
  commitPreview: (options?: { forceOverwriteConflicts?: boolean }) => boolean
  cancelPreview: () => void
  dismissConflictNotice: () => void
  dismissRejectedEdit: () => void
  /** Preview a light/dark/system mode as part of the open preview (undoable, saved only with it). */
  previewFullBackup: (bundle: unknown) => string[]
  setPreviewThemeMode: (mode: AppearanceMode) => void
  clearCommittedThemeMode: () => void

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

type PersistedAppearancePayload = {
  preset: AppearancePreset
  overrides: AppearanceOverrides
  customProfiles: Record<string, CdfProfileRecord>
  profileImports: ProfileImportReceipt[]
  activeRevisionId: string
  revisionHistory: AppearanceRevisionRecord[]
  lastKnownGood: AppearanceRevisionRecord | null
}

function readPersistedEnvelope(): {
  selection: AppearanceSelection
  customProfiles: Record<string, CdfProfileRecord>
  profileImports: ProfileImportReceipt[]
  activeRevisionId?: string
  revisionHistory?: AppearanceRevisionRecord[]
  lastKnownGood?: AppearanceRevisionRecord | null
} | null {
  if (typeof window === 'undefined') return null
  try {
    const rawStr = window.localStorage?.getItem(APPEARANCE_STORAGE_KEY)
    if (!rawStr) return null
    const parsedEnvelope = JSON.parse(rawStr)
    const raw = (parsedEnvelope?.state ?? parsedEnvelope) as
      | Record<string, unknown>
      | undefined
    if (!raw || typeof raw !== 'object') return null
    const parsedSel = appearanceSelectionSchema.safeParse({
      preset: raw.preset,
      overrides: raw.overrides,
    })
    if (!parsedSel.success) {
      console.warn(
        'Invalid saved appearance preferences:',
        parsedSel.error.issues,
      )
      return null
    }
    const savedProfiles =
      raw.customProfiles &&
      typeof raw.customProfiles === 'object' &&
      !Array.isArray(raw.customProfiles)
        ? (raw.customProfiles as Record<string, CdfProfileRecord>)
        : {}
    const restored = readSavedAppearance(window.localStorage)
    const mergedProfiles = { ...restored.customProfiles, ...savedProfiles }
    return {
      selection: parsedSel.data,
      customProfiles: mergedProfiles,
      profileImports: restored.profileImports,
      activeRevisionId:
        typeof raw.activeRevisionId === 'string'
          ? raw.activeRevisionId
          : undefined,
      revisionHistory: Array.isArray(raw.revisionHistory)
        ? (raw.revisionHistory as AppearanceRevisionRecord[])
        : undefined,
      lastKnownGood:
        raw.lastKnownGood && typeof raw.lastKnownGood === 'object'
          ? (raw.lastKnownGood as AppearanceRevisionRecord)
          : undefined,
    }
  } catch {
    return null
  }
}

/**
 * Single-attempt write to durable localStorage with ZERO automatic retry or
 * recursive store mutation (C13-04, Review §1 & §3).
 */
function writePersistedEnvelopeOnce(payload: PersistedAppearancePayload): {
  ok: boolean
  errorMessage?: string
} {
  if (typeof window === 'undefined') return { ok: true }
  try {
    // Reading `localStorage` itself throws where storage is blocked, so it is
    // inside the attempt: a blocked store is a refused save, not a thrown one.
    if (!window.localStorage) return { ok: true }
    window.localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        state: {
          preset: payload.preset,
          overrides: payload.overrides,
          customProfiles: payload.customProfiles,
          profileImports: payload.profileImports,
          activeRevisionId: payload.activeRevisionId,
          revisionHistory: payload.revisionHistory.slice(-MAX_REVISION_HISTORY),
          lastKnownGood: payload.lastKnownGood,
        },
        version: APPEARANCE_VERSION,
      }),
    )
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      errorMessage:
        error instanceof Error
          ? error.message
          : 'Storage quota exceeded; active revision kept in memory.',
    }
  }
}

function initialHydratedState() {
  const persisted = readPersistedEnvelope()
  if (persisted) {
    const revId = persisted.activeRevisionId ?? 'rev-initial'
    const fallbackRec: AppearanceRevisionRecord = {
      revisionId: revId,
      createdAtIso: new Date().toISOString(),
      label: 'Hydrated saved appearance',
      selection: structuredClone(persisted.selection),
    }
    return {
      selection: persisted.selection,
      customProfiles: persisted.customProfiles,
      profileImports: persisted.profileImports,
      activeRevisionId: revId,
      revisionHistory:
        persisted.revisionHistory && persisted.revisionHistory.length > 0
          ? persisted.revisionHistory
          : [fallbackRec],
      lastKnownGood: persisted.lastKnownGood ?? fallbackRec,
    }
  }
  let legacy = DEFAULT_APPEARANCE
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      legacy = migrateLegacyAppearance(window.localStorage)
    }
  } catch {
    legacy = DEFAULT_APPEARANCE
  }
  const revId = 'rev-initial'
  const rec: AppearanceRevisionRecord = {
    revisionId: revId,
    createdAtIso: new Date().toISOString(),
    label: 'Initial baseline',
    selection: structuredClone(legacy),
  }
  return {
    selection: legacy,
    customProfiles: {} as Record<string, CdfProfileRecord>,
    profileImports: [] as ProfileImportReceipt[],
    activeRevisionId: revId,
    revisionHistory: [rec],
    lastKnownGood: rec,
  }
}

function deepMergeScopedMaps<T extends Record<string, ScopedAppearancePatch>>(
  baseMap: T | undefined,
  patchMap: T | undefined,
): Record<string, ScopedAppearancePatch> | undefined {
  if (!baseMap && !patchMap) return undefined
  const out: Record<string, ScopedAppearancePatch> = { ...baseMap }
  if (patchMap) {
    for (const [k, v] of Object.entries(patchMap)) {
      out[k] = scopedAppearancePatchSchema.parse(
        mergeTwoScopedPatches(out[k] ?? {}, v),
      )
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function deepMergeOverrides(
  base: AppearanceOverrides,
  patch: AppearanceOverrides,
): AppearanceOverrides {
  const mergedLeaf = mergeTwoScopedPatches(
    stripScopedWrapper(base),
    stripScopedWrapper(patch),
  )
  const mergedScoped =
    base.scopedOverrides || patch.scopedOverrides
      ? {
          workspaces: deepMergeScopedMaps(
            base.scopedOverrides?.workspaces,
            patch.scopedOverrides?.workspaces,
          ),
          surfaceFamilies: deepMergeScopedMaps(
            base.scopedOverrides?.surfaceFamilies,
            patch.scopedOverrides?.surfaceFamilies,
          ),
          instances: deepMergeScopedMaps(
            base.scopedOverrides?.instances,
            patch.scopedOverrides?.instances,
          ),
        }
      : undefined
  const hasAnyScoped =
    Boolean(mergedScoped?.workspaces) ||
    Boolean(mergedScoped?.surfaceFamilies) ||
    Boolean(mergedScoped?.instances)

  return appearanceOverridesSchema.parse({
    ...mergedLeaf,
    ...(hasAnyScoped ? { scopedOverrides: mergedScoped } : {}),
  })
}

function cleanEmptyScopedPatch(
  patch: Record<string, unknown>,
): ScopedAppearancePatch | undefined {
  const parsed = scopedAppearancePatchSchema.parse(patch)
  return Object.keys(parsed).length > 0 ? parsed : undefined
}

function resetFieldInRecord(
  record: Record<string, unknown>,
  fieldPath: string,
): Record<string, unknown> {
  let cleaned = resetProfileOverride(record, fieldPath)
  // Keep coupled legacy/v1.3 aliases synchronized on reset so neither masks the other!
  if (fieldPath === 'motion' || fieldPath === 'motionPolicy.mode') {
    cleaned = resetProfileOverride(cleaned, 'motion')
    cleaned = resetProfileOverride(cleaned, 'motionPolicy.mode')
  } else if (fieldPath === 'reading' || fieldPath === 'readingMeasure.mode') {
    cleaned = resetProfileOverride(cleaned, 'reading')
    cleaned = resetProfileOverride(cleaned, 'readingMeasure.mode')
  }
  return cleaned
}

/**
 * The roles on a font link loop in any chain of scopes this selection can
 * resolve (all workspaces, then a workspace, a surface family and a view;
 * the more specific binding wins per role).
 */
function typographyLinkLoopInOverrides(
  overrides: AppearanceOverrides,
): TypographyLeafRole[] {
  type Roles = TypographyCustomizationInput['roles']
  const global: Roles = overrides.typography?.roles
  const scoped = overrides.scopedOverrides
  const layer = (
    map: Record<string, ScopedAppearancePatch> | undefined,
  ): Roles[] => [
    undefined,
    ...Object.values(map ?? {}).map((patch) => patch.typography?.roles),
  ]
  for (const workspace of layer(scoped?.workspaces))
    for (const family of layer(scoped?.surfaceFamilies))
      for (const view of layer(scoped?.instances)) {
        const looped = typographyLinkCycleRoles({
          ...global,
          ...workspace,
          ...family,
          ...view,
        })
        if (looped.length > 0) return looped
      }
  return []
}

function transformOverridesAtScope(
  current: AppearanceOverrides,
  scope: AppearanceScopeTarget | undefined,
  transform: (leaf: ScopedAppearancePatch) => ScopedAppearancePatch | undefined,
): AppearanceOverrides {
  if (!scope || scope.level === 'all-workspaces') {
    const nextGlobal = transform(stripScopedWrapper(current)) ?? {}
    return appearanceOverridesSchema.parse({
      ...nextGlobal,
      ...(current.scopedOverrides
        ? { scopedOverrides: current.scopedOverrides }
        : {}),
    })
  }

  const nextScoped = structuredClone(current.scopedOverrides ?? {})
  if (scope.level === 'this-workspace') {
    const key = scope.workspaceId || 'default'
    const existing = nextScoped.workspaces?.[key] ?? {}
    const updated = transform(existing)
    const cleaned = updated
      ? cleanEmptyScopedPatch(updated as Record<string, unknown>)
      : undefined
    const map = { ...nextScoped.workspaces }
    if (cleaned) map[key] = cleaned
    else delete map[key]
    nextScoped.workspaces = Object.keys(map).length > 0 ? map : undefined
  } else if (scope.level === 'surface-family') {
    const key = scope.surfaceFamily || 'composer'
    const existing = nextScoped.surfaceFamilies?.[key] ?? {}
    const updated = transform(existing)
    const cleaned = updated
      ? cleanEmptyScopedPatch(updated as Record<string, unknown>)
      : undefined
    const map = { ...nextScoped.surfaceFamilies }
    if (cleaned) map[key] = cleaned
    else delete map[key]
    nextScoped.surfaceFamilies = Object.keys(map).length > 0 ? map : undefined
  } else if (scope.level === 'this-view') {
    const key = scope.instanceId || 'primary'
    const existing = nextScoped.instances?.[key] ?? {}
    const updated = transform(existing)
    const cleaned = updated
      ? cleanEmptyScopedPatch(updated as Record<string, unknown>)
      : undefined
    const map = { ...nextScoped.instances }
    if (cleaned) map[key] = cleaned
    else delete map[key]
    nextScoped.instances = Object.keys(map).length > 0 ? map : undefined
  }

  const hasAnyScoped =
    Boolean(nextScoped.workspaces) ||
    Boolean(nextScoped.surfaceFamilies) ||
    Boolean(nextScoped.instances)

  const baseGlobal = stripScopedWrapper(current)
  return appearanceOverridesSchema.parse({
    ...baseGlobal,
    ...(hasAnyScoped ? { scopedOverrides: nextScoped } : {}),
  })
}

const initialBoot = initialHydratedState()
const initialEnv = detectBrowserEnvironment()
const initialSafe = isUrlSafeModeRequested()
const DEFAULT_WORKSPACE_ID = 'default'

function computeEffectiveView(params: {
  committedSelection: AppearanceSelection
  committedCustomProfiles: Record<string, CdfProfileRecord>
  previewTransaction: PreviewTransaction | null
  environment: CdfEnvironmentCapabilities
  coarsePointer?: boolean
  safeMode: boolean
  activeWorkspaceId: string
}) {
  const {
    committedSelection,
    committedCustomProfiles,
    previewTransaction,
    environment,
    coarsePointer,
    safeMode,
    activeWorkspaceId,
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
      coarsePointer: coarsePointer ?? Boolean(environment.coarsePointer),
      safeMode,
      workspaceId: activeWorkspaceId,
    }),
  }
}

type UseAppearanceStore = ReturnType<typeof createAppearanceStore> & {
  persist: {
    rehydrate: () => void
    hasHydrated: () => boolean
    getOptions: () => { name: string; version: number }
  }
}

function createAppearanceStore() {
  return create<AppearanceState>()((set, get) => {
    /**
     * Durable commit pipeline:
     * - Checks `localStorage` for concurrent edits from other tabs BEFORE writing.
     * - Attempts `localStorage.setItem` ONCE before switching `activeRevisionId`.
     * - On storage write failure, makes ZERO retries, preserves prior `activeRevisionId`
     *   and `committedSelection`, keeps unsaved candidate visible in volatile `previewTransaction`,
     *   and records `storageError`.
     */
    const commitDurableSelection = (params: {
      label: string
      baseRevisionId: string
      baseSelection: AppearanceSelection
      candidateSelection: AppearanceSelection
      candidateProfiles: Record<string, CdfProfileRecord>
      candidateProfileImports?: ProfileImportReceipt[]
      fromPreview: PreviewTransaction | null
      keepScopedPreviewOnFailure?: boolean
      forceOverwriteConflicts?: boolean
      extraState?: Partial<AppearanceState>
      preservePreResetHistory?: AppearanceRevisionRecord
    }): boolean => {
      const state = get()
      let finalSelection = params.candidateSelection
      let finalProfiles = params.candidateProfiles
      const finalImports = params.candidateProfileImports ?? state.profileImports

      const candidateResolved = resolveAppearance(
        finalSelection,
        finalProfiles,
        {
          environment: state.environment,
          coarsePointer: state.coarsePointer,
          safeMode: state.safeMode,
          workspaceId: state.activeWorkspaceId,
        },
      )
      if (
        candidateResolved.palette === 'custom' &&
        !candidateResolved.customPalette
      ) {
        const msg = 'This profile requires a validated custom palette.'
        set({ storageError: msg, saveError: msg })
        return false
      }

      const remote = readPersistedEnvelope()
      if (
        remote?.activeRevisionId &&
        remote.activeRevisionId !== params.baseRevisionId
      ) {
        const baseLeaves = flattenLeafKeys(
          params.baseSelection.overrides as Record<string, unknown>,
        )
        const localLeaves = flattenLeafKeys(
          params.candidateSelection.overrides as Record<string, unknown>,
        )
        const remoteLeaves = flattenLeafKeys(
          remote.selection.overrides as Record<string, unknown>,
        )
        const allKeys = new Set([
          ...baseLeaves.keys(),
          ...localLeaves.keys(),
          ...remoteLeaves.keys(),
        ])
        const conflicts: string[] = []
        const rebasedObj = structuredClone(
          remote.selection.overrides,
        ) as Record<string, unknown>

        const localPresetChanged =
          params.candidateSelection.preset !== params.baseSelection.preset
        const remotePresetChanged =
          remote.selection.preset !== params.baseSelection.preset
        if (
          localPresetChanged &&
          remotePresetChanged &&
          params.candidateSelection.preset !== remote.selection.preset
        ) {
          conflicts.push('preset')
        }

        for (const key of allKeys) {
          const bVal = baseLeaves.get(key)
          const lVal = localLeaves.get(key)
          const rVal = remoteLeaves.get(key)
          const localChanged = lVal !== bVal
          const remoteChanged = rVal !== bVal
          if (localChanged && remoteChanged && lVal !== rVal) {
            if (params.forceOverwriteConflicts || !params.fromPreview) {
              setNestedLeafValue(rebasedObj, key, lVal)
            } else {
              conflicts.push(key)
            }
          } else if (localChanged && !remoteChanged) {
            setNestedLeafValue(rebasedObj, key, lVal)
          }
        }

        if (conflicts.length > 0 && params.fromPreview && !params.forceOverwriteConflicts) {
          // Preserve remote committed state in localStorage AND sync local `committedSelection`
          // to remote while keeping user's `previewTransaction` open with conflict alert!
          set({
            activeRevisionId: remote.activeRevisionId,
            conflictNotice: {
              baseRevisionId: params.baseRevisionId,
              remoteRevisionId: remote.activeRevisionId,
              conflictingKeys: conflicts,
              pendingSelection: params.candidateSelection,
              remoteSelection: remote.selection,
            },
            ...computeEffectiveView({
              committedSelection: remote.selection,
              committedCustomProfiles: {
                ...remote.customProfiles,
                ...state.committedCustomProfiles,
              },
              previewTransaction: params.fromPreview,
              environment: state.environment,
              safeMode: state.safeMode,
              activeWorkspaceId: state.activeWorkspaceId,
            }),
          })
          return false
        }

        finalSelection = appearanceSelectionSchema.parse({
          preset: localPresetChanged
            ? params.candidateSelection.preset
            : remote.selection.preset,
          overrides: rebasedObj,
        })
        finalProfiles = {
          ...remote.customProfiles,
          ...params.candidateProfiles,
        }
      }

      const revId = makeRevisionId()
      const record: AppearanceRevisionRecord = {
        revisionId: revId,
        createdAtIso: new Date().toISOString(),
        label: params.label,
        selection: structuredClone(finalSelection),
      }
      const prevRecord: AppearanceRevisionRecord =
        params.preservePreResetHistory ?? {
          revisionId: state.activeRevisionId,
          createdAtIso: new Date().toISOString(),
          label: 'Prior committed state',
          selection: structuredClone(state.committedSelection),
        }
      const nextHistory = [
        ...(state.revisionHistory.length === 0
          ? [prevRecord]
          : state.revisionHistory),
        ...(params.preservePreResetHistory
          ? [params.preservePreResetHistory]
          : []),
        record,
      ].slice(-MAX_REVISION_HISTORY)
      // Last known good is the committed state this save replaces: it has
      // already rendered, so it is the way back if this one makes the app
      // unusable. (The new record itself is unproven.)
      const nextLkg = prevRecord

      const writeRes = writePersistedEnvelopeOnce({
        preset: finalSelection.preset,
        overrides: finalSelection.overrides,
        customProfiles: finalProfiles,
        profileImports: finalImports,
        activeRevisionId: revId,
        revisionHistory: nextHistory,
        lastKnownGood: nextLkg,
      })

      if (!writeRes.ok) {
        const errorMsg =
          writeRes.errorMessage ?? 'Appearance changes could not be saved.'
        if (params.keepScopedPreviewOnFailure) {
          set({
            storageError: errorMsg,
            saveError: errorMsg,
          })
          return false
        }
        // Write failed: ZERO retries, retain prior valid `activeRevisionId` and `committedSelection`,
        // stage unsaved candidate into volatile preview so user's visual change is not lost in RAM!
        const fallbackTx: PreviewTransaction =
          params.fromPreview ?? {
            baseRevisionId: state.activeRevisionId,
            initialSnapshot: {
              preset: state.committedSelection.preset,
              overrides: structuredClone(state.committedSelection.overrides),
              customProfiles: structuredClone(state.committedCustomProfiles),
            },
            currentSnapshot: {
              preset: finalSelection.preset,
              overrides: structuredClone(finalSelection.overrides),
              customProfiles: structuredClone(finalProfiles),
            },
            undoStack: [
              {
                preset: state.committedSelection.preset,
                overrides: structuredClone(state.committedSelection.overrides),
                customProfiles: structuredClone(state.committedCustomProfiles),
              },
            ],
            redoStack: [],
            compareWithSaved: false,
          }
        set({
          storageError: errorMsg,
          saveError: errorMsg,
          ...params.extraState,
          ...computeEffectiveView({
            committedSelection: state.committedSelection,
            committedCustomProfiles: state.committedCustomProfiles,
            previewTransaction: fallbackTx,
            environment: state.environment,
            coarsePointer: state.coarsePointer,
            safeMode:
              typeof params.extraState?.safeMode === 'boolean'
                ? params.extraState.safeMode
                : state.safeMode,
            activeWorkspaceId: state.activeWorkspaceId,
          }),
        })
        return false
      }

      const nextSafeMode =
        typeof params.extraState?.safeMode === 'boolean'
          ? params.extraState.safeMode
          : state.safeMode

      set({
        activeRevisionId: revId,
        revisionHistory: nextHistory,
        lastKnownGood: nextLkg,
        profileImports: finalImports,
        previewSelection: null,
        storageError: null,
        saveError: null,
        conflictNotice: null,
        ...params.extraState,
        ...computeEffectiveView({
          committedSelection: finalSelection,
          committedCustomProfiles: finalProfiles,
          previewTransaction: null,
          environment: state.environment,
          coarsePointer: state.coarsePointer,
          safeMode: nextSafeMode,
          activeWorkspaceId: state.activeWorkspaceId,
        }),
      })
      return true
    }

    /**
     * Refuse an edit that cannot resolve before it applies (C13-03): a font
     * link loop in any scope chain. Names the roles; clears on the next
     * accepted edit.
     */
    const refuseInvalidSelection = (selection: AppearanceSelection) => {
      const looped = typographyLinkLoopInOverrides(selection.overrides)
      if (looped.length === 0) {
        if (get().rejectedEdit) set({ rejectedEdit: null })
        return false
      }
      const names = looped.map((leaf) => TYPOGRAPHY_LEAF_METADATA[leaf].label)
      set({
        rejectedEdit: `Not applied: ${names.join(' and ')} would take their typeface from each other. Link one of them to a typeface (Main, Human or Code) instead.`,
      })
      return true
    }

    const mutateSelection = (
      label: string,
      produce: (
        current: AppearanceSelection,
        profiles: Record<string, CdfProfileRecord>,
      ) => {
        selection: AppearanceSelection
        profiles?: Record<string, CdfProfileRecord>
      },
    ): boolean => {
      const state = get()
      if (state.previewSelection) {
        const res = produce(state.previewSelection, state.customProfiles)
        if (refuseInvalidSelection(res.selection)) return false
        set({ previewSelection: res.selection })
        return true
      }
      if (state.previewTransaction) {
        // STRICT VOLATILE PREVIEW: zero localStorage writes!
        const tx = state.previewTransaction
        const curSel: AppearanceSelection = {
          preset: tx.currentSnapshot.preset,
          overrides: tx.currentSnapshot.overrides,
        }
        const res = produce(curSel, tx.currentSnapshot.customProfiles)
        if (refuseInvalidSelection(res.selection)) return false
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
        set(
          computeEffectiveView({
            committedSelection: state.committedSelection,
            committedCustomProfiles: state.committedCustomProfiles,
            previewTransaction: nextTx,
            environment: state.environment,
            coarsePointer: state.coarsePointer,
            safeMode: state.safeMode,
            activeWorkspaceId: state.activeWorkspaceId,
          }),
        )
        return true
      }

      const res = produce(
        state.committedSelection,
        state.committedCustomProfiles,
      )
      if (refuseInvalidSelection(res.selection)) return false
      return commitDurableSelection({
        label,
        baseRevisionId: state.activeRevisionId,
        baseSelection: state.committedSelection,
        candidateSelection: res.selection,
        candidateProfiles: res.profiles ?? state.committedCustomProfiles,
        fromPreview: null,
      })
    }

    return {
      coarsePointer: Boolean(initialEnv.coarsePointer),
      activeWorkspaceId: DEFAULT_WORKSPACE_ID,
      ...computeEffectiveView({
        committedSelection: initialBoot.selection,
        committedCustomProfiles: initialBoot.customProfiles,
        previewTransaction: null,
        environment: initialEnv,
        coarsePointer: Boolean(initialEnv.coarsePointer),
        safeMode: initialSafe,
        activeWorkspaceId: DEFAULT_WORKSPACE_ID,
      }),
      profileImports: initialBoot.profileImports,
      previewSelection: null,
      activeRevisionId: initialBoot.activeRevisionId,
      revisionHistory: initialBoot.revisionHistory,
      lastKnownGood: initialBoot.lastKnownGood,
      lastImportReceipt: initialBoot.profileImports.at(-1) ?? null,
      conflictNotice: null,
      rejectedEdit: null,
      committedThemeMode: null,
      storageError: null,
      saveError: null,
      safeMode: initialSafe,
      agentProposals: [],
      environment: initialEnv,

      setActiveWorkspaceId: (workspaceId) =>
        set((state) => {
          const clean = workspaceId.trim() || DEFAULT_WORKSPACE_ID
          if (clean === state.activeWorkspaceId) return {}
          return {
            activeWorkspaceId: clean,
            ...computeEffectiveView({
              committedSelection: state.committedSelection,
              committedCustomProfiles: state.committedCustomProfiles,
              previewTransaction: state.previewTransaction,
              environment: state.environment,
              safeMode: state.safeMode,
              activeWorkspaceId: clean,
            }),
          }
        }),

      rehydrateFromStorage: () => {
        const persisted = readPersistedEnvelope()
        if (!persisted) return
        const st = get()
        if (st.previewTransaction) return
        set({
          activeRevisionId: persisted.activeRevisionId ?? st.activeRevisionId,
          revisionHistory: persisted.revisionHistory ?? st.revisionHistory,
          lastKnownGood: persisted.lastKnownGood ?? st.lastKnownGood,
          storageError: null,
          conflictNotice: null,
          ...computeEffectiveView({
            committedSelection: persisted.selection,
            committedCustomProfiles: persisted.customProfiles,
            previewTransaction: null,
            environment: st.environment,
            safeMode: st.safeMode,
            activeWorkspaceId: st.activeWorkspaceId,
          }),
        })
      },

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

      selectCdfProfile: (profileId, scope) =>
        mutateSelection(`Profile → ${profileId}`, (current) => {
          const isGlobal = !scope || scope.level === 'all-workspaces'
          const preset: AppearancePreset =
            isGlobal &&
            (profileId === 'theorem-expressive-v12' ||
              profileId === 'theorem-expressive-v13')
              ? 'expressive'
              : isGlobal &&
                  (profileId === 'theorem-calm-v12' ||
                    profileId === 'theorem-calm-v13' ||
                    profileId === 'compat-current')
                ? 'calm'
                : current.preset
          const overrides = transformOverridesAtScope(
            current.overrides,
            scope,
            (leaf) => ({ ...leaf, cdfProfileId: profileId }),
          )
          return { selection: { preset, overrides } }
        }),

      setOverrides: (patch, scope) =>
        mutateSelection(
          scope && scope.level !== 'all-workspaces'
            ? `Updated appearance (${scope.level})`
            : 'Updated appearance setting',
          (current) => ({
            selection: {
              preset: current.preset,
              overrides:
                !scope || scope.level === 'all-workspaces'
                  ? deepMergeOverrides(current.overrides, patch)
                  : transformOverridesAtScope(
                      current.overrides,
                      scope,
                      (leaf) =>
                        mergeTwoScopedPatches(
                          leaf,
                          stripScopedWrapper(patch),
                        ),
                    ),
            },
          }),
        ),

      setTypographyParent: (parent, family, scope) =>
        mutateSelection(`Type ${parent} → ${family}`, (current) => {
          const key =
            parent === 'main'
              ? 'mainFamily'
              : parent === 'human'
                ? 'humanFamily'
                : 'codeFamily'
          const overrides = transformOverridesAtScope(
            current.overrides,
            scope,
            (leaf) => ({
              ...leaf,
              typography: {
                ...leaf.typography,
                [key]: family,
              },
            }),
          )
          return {
            selection: {
              preset: current.preset,
              overrides,
            },
          }
        }),

      setTypographyLeafRole: (role, override, scope) =>
        mutateSelection(
          override ? `Detached/edited ${role}` : `Relinked ${role}`,
          (current) => {
            const overrides = transformOverridesAtScope(
              current.overrides,
              scope,
              (leaf) => {
                const existingRoles = { ...leaf.typography?.roles }
                if (!override || override.mode === 'inherit') {
                  delete existingRoles[role]
                } else {
                  existingRoles[role] =
                    typographyLeafOverrideSchema.parse(override)
                }
                const nextTypo: TypographyCustomizationInput = {
                  ...leaf.typography,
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
                const cloned = { ...leaf }
                if (hasAnyTypo) cloned.typography = nextTypo
                else delete cloned.typography
                return cloned
              },
            )
            return {
              selection: {
                preset: current.preset,
                overrides,
              },
            }
          },
        ),

      resetOverrideKey: (fieldPath, scope) =>
        mutateSelection(`Reset ${fieldPath}`, (current) => {
          const overrides = transformOverridesAtScope(
            current.overrides,
            scope,
            (leaf) =>
              scopedAppearancePatchSchema.parse(
                resetFieldInRecord(leaf as Record<string, unknown>, fieldPath),
              ),
          )
          return {
            selection: {
              preset: current.preset,
              overrides,
            },
          }
        }),

      resetControlGroup: (group, scope) =>
        mutateSelection(`Reset ${group} group`, (current) => {
          const overrides = transformOverridesAtScope(
            current.overrides,
            scope,
            (leaf) => {
              let cleaned = structuredClone(leaf) as Record<string, unknown>
              for (const p of GROUP_OVERRIDE_PATHS[group]) {
                cleaned = resetFieldInRecord(cleaned, p)
              }
              return scopedAppearancePatchSchema.parse(cleaned)
            },
          )
          return {
            selection: {
              preset: current.preset,
              overrides,
            },
          }
        }),

      resetOverrides: () => {
        const state = get()
        if (state.previewSelection) {
          set({
            previewSelection: {
              preset: state.previewSelection.preset,
              overrides: {},
            },
          })
          return
        }
        const nextSel: AppearanceSelection = {
          preset: state.committedSelection.preset,
          overrides: {},
        }
        commitDurableSelection({
          label: 'Reset personal overrides',
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: nextSel,
          candidateProfiles: state.committedCustomProfiles,
          fromPreview: null,
        })
      },

      factoryReset: () => {
        const state = get()
        const beforeRecord: AppearanceRevisionRecord = {
          revisionId: state.activeRevisionId,
          createdAtIso: new Date().toISOString(),
          label: 'Before factory reset',
          selection: structuredClone(state.committedSelection),
        }
        commitDurableSelection({
          label: 'Factory reset',
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: structuredClone(DEFAULT_APPEARANCE),
          candidateProfiles: state.committedCustomProfiles,
          fromPreview: null,
          preservePreResetHistory: beforeRecord,
          extraState: { safeMode: false },
        })
      },

      loadSelection: (selection) => {
        const state = get()
        if (state.previewSelection) {
          return {
            ok: false as const,
            reason: 'Finish or cancel the appearance preview first.',
          }
        }
        const parsed = appearanceSelectionSchema.parse(selection)
        if (state.previewTransaction) {
          const ok = mutateSelection('Loaded appearance document', () => ({
            selection: parsed,
          }))
          return ok
            ? { ok: true as const }
            : {
                ok: false as const,
                reason:
                  get().rejectedEdit ??
                  get().saveError ??
                  'Appearance changes could not be saved.',
              }
        }
        const ok = commitDurableSelection({
          label: 'Loaded appearance document',
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: parsed,
          candidateProfiles: state.committedCustomProfiles,
          fromPreview: null,
          forceOverwriteConflicts: true,
          // A loaded document that could not be saved is refused, as the caller is
          // told, so it is not also staged as an unsaved preview.
          keepScopedPreviewOnFailure: true,
        })
        return ok
          ? { ok: true as const }
          : {
              ok: false as const,
              reason:
                get().saveError ?? 'Appearance changes could not be saved.',
            }
      },

      beginPreview: (selection) =>
        set((state) => {
          if (selection) {
            return {
              previewSelection: appearanceSelectionSchema.parse(selection),
              saveError: null,
              storageError: null,
            }
          }
          const targetSel = structuredClone(state.committedSelection)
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
              coarsePointer: state.coarsePointer,
              safeMode: state.safeMode,
              activeWorkspaceId: state.activeWorkspaceId,
            })
          }

          // Refresh baseline revision from localStorage at preview entry so `baseRevisionId`
          // reflects the true durable state when the user opened preview!
          const remote = readPersistedEnvelope()
          const baseCommitted = remote ? remote.selection : state.committedSelection
          const baseProfiles = remote
            ? { ...remote.customProfiles, ...state.committedCustomProfiles }
            : state.committedCustomProfiles
          const baseRevId = remote?.activeRevisionId ?? state.activeRevisionId

          const baseSnap: PreviewSnapshot = {
            preset: baseCommitted.preset,
            overrides: structuredClone(baseCommitted.overrides),
            customProfiles: structuredClone(baseProfiles),
          }
          const curSnap: PreviewSnapshot = {
            preset: baseCommitted.preset,
            overrides: structuredClone(baseCommitted.overrides),
            customProfiles: structuredClone(baseProfiles),
          }
          const tx: PreviewTransaction = {
            baseRevisionId: baseRevId,
            initialSnapshot: baseSnap,
            currentSnapshot: curSnap,
            undoStack: [],
            redoStack: [],
            compareWithSaved: false,
          }
          return {
            activeRevisionId: baseRevId,
            ...computeEffectiveView({
              committedSelection: baseCommitted,
              committedCustomProfiles: baseProfiles,
              previewTransaction: tx,
              environment: state.environment,
              coarsePointer: state.coarsePointer,
              safeMode: state.safeMode,
              activeWorkspaceId: state.activeWorkspaceId,
            }),
          }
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
            activeWorkspaceId: state.activeWorkspaceId,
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
            activeWorkspaceId: state.activeWorkspaceId,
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
            activeWorkspaceId: state.activeWorkspaceId,
          })
        }),

      commitPreview: (options) => {
        const state = get()
        if (state.previewSelection) {
          return commitDurableSelection({
            label: 'Saved appearance preview',
            baseRevisionId: state.activeRevisionId,
            baseSelection: state.committedSelection,
            candidateSelection: state.previewSelection,
            candidateProfiles: state.committedCustomProfiles,
            fromPreview: null,
            keepScopedPreviewOnFailure: true,
            forceOverwriteConflicts: options?.forceOverwriteConflicts,
          })
        }
        const tx = state.previewTransaction
        if (!tx) return true

        const candidateSel: AppearanceSelection = {
          preset: tx.currentSnapshot.preset,
          overrides: tx.currentSnapshot.overrides,
        }
        const candidateProfiles = tx.currentSnapshot.customProfiles
        const baseSel: AppearanceSelection = {
          preset: tx.initialSnapshot.preset,
          overrides: tx.initialSnapshot.overrides,
        }

        const saved = commitDurableSelection({
          label: 'Saved appearance preview',
          baseRevisionId: tx.baseRevisionId,
          baseSelection: baseSel,
          candidateSelection: candidateSel,
          candidateProfiles,
          fromPreview: tx,
          forceOverwriteConflicts: options?.forceOverwriteConflicts,
        })
        if (saved && tx.currentSnapshot.mode)
          set({ committedThemeMode: tx.currentSnapshot.mode })
        return saved
      },

      cancelPreview: () =>
        set((state) => {
          if (state.previewSelection && !state.previewTransaction) {
            return {
              previewSelection: null,
              saveError: null,
              storageError: null,
            }
          }
          if (!state.previewTransaction) {
            return { saveError: null, storageError: null }
          }
          const remote = readPersistedEnvelope()
          const latestCommitted = remote
            ? remote.selection
            : state.committedSelection
          const latestProfiles = remote
            ? remote.customProfiles
            : state.committedCustomProfiles
          const latestRevId = remote?.activeRevisionId ?? state.activeRevisionId
          return {
            activeRevisionId: latestRevId,
            previewSelection: null,
            saveError: null,
            storageError: null,
            conflictNotice: null,
            ...computeEffectiveView({
              committedSelection: latestCommitted,
              committedCustomProfiles: latestProfiles,
              previewTransaction: null,
              environment: state.environment,
              coarsePointer: state.coarsePointer,
              safeMode: state.safeMode,
              activeWorkspaceId: state.activeWorkspaceId,
            }),
          }
        }),

      dismissConflictNotice: () => set({ conflictNotice: null }),
      dismissRejectedEdit: () => set({ rejectedEdit: null }),

      previewFullBackup: (bundle) => {
        const { personal, mode } = z.object({
          bundleSchema: z.literal('theorem.cdf-export-bundle/1.3'),
          format: z.literal('full-backup'),
          personal: appearanceSelectionSchema.extend({customProfiles: z.record(z.string(), z.unknown())}),
          mode: z.enum(['system','light','dark']),
        }).parse(bundle)
        const {preset, overrides} = personal
        const profiles: Record<string,CdfProfileRecord> = {}
        const pending = new Map(Object.entries(personal.customProfiles))
        const warnings = new Set<string>()
        while (pending.size) {
          const before = pending.size
          for (const [id, raw] of pending) {
            const record = z.object({id:z.literal(id), parentId:z.string().optional()}).parse(raw)
            if (record.parentId && pending.has(record.parentId)) continue
            const {profile,receipt} = importCdfProfilePayload(JSON.stringify(raw), {...BUILTIN_CDF_PROFILES, ...profiles})
            if (!profile || profile.id !== id || id in Object.prototype) throw new Error(receipt.rejectedReason ?? 'Invalid profile')
            profiles[id] = profile
            for (const message of receipt.warnings ?? []) warnings.add(message)
            pending.delete(id)
          }
          if (before === pending.size) throw new Error('Circular profile ancestry')
        }
        if (overrides.cdfProfileId && !Object.hasOwn({...BUILTIN_CDF_PROFILES,...profiles}, overrides.cdfProfileId)) throw new Error('Missing selected profile')
        const resolved = resolveAppearance({preset, overrides}, profiles)
        for (const leaf of Object.values(resolved.cdfProfile.typographyHierarchy.leaves)) {
          if (!inspectFontCapability(leaf.effectiveFamily).known) warnings.add(`Check that “${leaf.effectiveFamily}” is installed on this device.`)
        }
        if (!get().previewTransaction) get().beginPreview()
        set(state => {
          const tx = state.previewTransaction!
          return computeEffectiveView({
            committedSelection: state.committedSelection, committedCustomProfiles: state.committedCustomProfiles,
            environment: state.environment, safeMode: state.safeMode, activeWorkspaceId: state.activeWorkspaceId,
            previewTransaction: {...tx, currentSnapshot:{preset,overrides,customProfiles:profiles,mode},
              undoStack:[...tx.undoStack.slice(-29),tx.currentSnapshot],redoStack:[],compareWithSaved:false},
          })
        })
        return [...warnings]
      },

      setPreviewThemeMode: (mode) =>
        set((state) => {
          const tx = state.previewTransaction
          if (!tx || tx.currentSnapshot.mode === mode) return {}
          return {
            previewTransaction: {
              ...tx,
              undoStack: [...tx.undoStack.slice(-29), tx.currentSnapshot],
              redoStack: [],
              currentSnapshot: { ...tx.currentSnapshot, mode },
              compareWithSaved: false,
            },
          }
        }),

      clearCommittedThemeMode: () => set({ committedThemeMode: null }),

      restoreRevision: (revisionId) => {
        const state = get()
        const found = state.revisionHistory.find(
          (r) => r.revisionId === revisionId,
        )
        if (!found) return false
        return commitDurableSelection({
          label: `Restored ${found.label}`,
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: structuredClone(found.selection),
          candidateProfiles: state.committedCustomProfiles,
          fromPreview: null,
          forceOverwriteConflicts: true,
        })
      },

      restoreLastKnownGood: () => {
        const state = get()
        const good = state.lastKnownGood
        if (!good) return false
        // Commit the recorded selection itself: bounded history may already
        // have dropped its record.
        return commitDurableSelection({
          label: `Restored ${good.label}`,
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: structuredClone(good.selection),
          candidateProfiles: state.committedCustomProfiles,
          fromPreview: null,
          forceOverwriteConflicts: true,
        })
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
            activeWorkspaceId: state.activeWorkspaceId,
          }),
        })),

      importCdfProfile: (rawJson, options) => {
        const state = get()
        const activeRegistry = {
          ...state.customProfiles,
          ...BUILTIN_CDF_PROFILES,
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

        if (state.previewSelection) {
          receipt.accepted = false
          receipt.rejectedReason =
            'Finish or cancel the preview before importing a profile.'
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
              coarsePointer: state.coarsePointer,
              safeMode: state.safeMode,
              activeWorkspaceId: state.activeWorkspaceId,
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
        const saved = commitDurableSelection({
          label: `Imported profile ${profile.label}`,
          baseRevisionId: state.activeRevisionId,
          baseSelection: state.committedSelection,
          candidateSelection: nextSel,
          candidateProfiles: nextProfiles,
          candidateProfileImports: [...state.profileImports, receipt],
          fromPreview: null,
          keepScopedPreviewOnFailure: true,
          extraState: { lastImportReceipt: receipt },
        })
        if (!saved) {
          receipt.accepted = false
          receipt.rejectedReason = get().saveError ?? undefined
          set({ lastImportReceipt: receipt })
        }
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
        if (!source || !cleanId || cleanId in all)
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
        const target = state.customProfiles[profileId]
        if (!target || !newLabel.trim()) return false
        const trimmed = newLabel.trim()
        mutateSelection(
          `Renamed profile ${trimmed}`,
          (current, activeProfiles) => ({
            selection: current,
            profiles: {
              ...activeProfiles,
              [profileId]: {
                ...target,
                label: trimmed,
              },
            },
          }),
        )
        return state.storageError === null || Boolean(state.previewTransaction)
      },

      deleteCustomProfile: (profileId) => {
        const state = get()
        if (!(profileId in state.customProfiles)) return false
        mutateSelection(
          `Deleted profile ${profileId}`,
          (current, activeProfiles) => {
            const nextProfiles = { ...activeProfiles }
            delete nextProfiles[profileId]
            const nextOverrides = { ...current.overrides }
            if (nextOverrides.cdfProfileId === profileId) {
              delete nextOverrides.cdfProfileId
            }
            return {
              selection: {
                preset: current.preset,
                overrides: nextOverrides,
              },
              profiles: nextProfiles,
            }
          },
        )
        return state.storageError === null || Boolean(state.previewTransaction)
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
            rejectedReason: check.error.issues.map((i) => i.message).join(' '),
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
        const scopeTarget: AppearanceScopeTarget | undefined =
          prop.scope === 'this-workspace' && prop.scopeKey
            ? { level: 'this-workspace', workspaceId: prop.scopeKey }
            : prop.scope === 'surface-family' && prop.scopeKey
              ? { level: 'surface-family', surfaceFamily: prop.scopeKey }
              : prop.scope === 'this-view' && prop.scopeKey
                ? { level: 'this-view', instanceId: prop.scopeKey }
                : undefined
        const merged = scopeTarget
          ? transformOverridesAtScope(
              state.committedSelection.overrides,
              scopeTarget,
              (leaf) =>
                mergeTwoScopedPatches(
                  leaf,
                  stripScopedWrapper(prop.patch as AppearanceOverrides),
                ),
            )
          : deepMergeOverrides(
              state.committedSelection.overrides,
              prop.patch as AppearanceOverrides,
            )
        // A proposal previews in the one preview transaction the whole product
        // reads (and that Save or Cancel ends). `beginPreview(selection)` is only a
        // Settings draft, which the rest of the product does not show.
        if (!get().previewTransaction) get().beginPreview()
        set((s) => {
          const tx = s.previewTransaction!
          return {
            ...computeEffectiveView({
              committedSelection: s.committedSelection,
              committedCustomProfiles: s.committedCustomProfiles,
              environment: s.environment,
              coarsePointer: s.coarsePointer,
              safeMode: s.safeMode,
              activeWorkspaceId: s.activeWorkspaceId,
              previewTransaction: {
                ...tx,
                currentSnapshot: {
                  ...tx.currentSnapshot,
                  preset: s.committedSelection.preset,
                  overrides: merged,
                },
                undoStack: [...tx.undoStack.slice(-29), tx.currentSnapshot],
                redoStack: [],
                compareWithSaved: false,
              },
            }),
            agentProposals: s.agentProposals.map((p) =>
              p.id === proposalId ? { ...p, status: 'previewing' } : p,
            ),
          }
        })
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
        const scopeTarget: AppearanceScopeTarget | undefined =
          prop.scope === 'this-workspace' && prop.scopeKey
            ? { level: 'this-workspace', workspaceId: prop.scopeKey }
            : prop.scope === 'surface-family' && prop.scopeKey
              ? { level: 'surface-family', surfaceFamily: prop.scopeKey }
              : prop.scope === 'this-view' && prop.scopeKey
                ? { level: 'this-view', instanceId: prop.scopeKey }
                : undefined
        const merged = scopeTarget
          ? transformOverridesAtScope(
              state.committedSelection.overrides,
              scopeTarget,
              (leaf) =>
                mergeTwoScopedPatches(
                  leaf,
                  stripScopedWrapper(prop.patch as AppearanceOverrides),
                ),
            )
          : deepMergeOverrides(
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
              activeWorkspaceId: state.activeWorkspaceId,
            }),
          }
        }),
    }
  })
}

const rawAppearanceStore = createAppearanceStore()
export const useAppearance: UseAppearanceStore = Object.assign(
  rawAppearanceStore,
  {
    persist: {
      rehydrate: () => rawAppearanceStore.getState().rehydrateFromStorage(),
      hasHydrated: () => true,
      getOptions: () => ({
        name: APPEARANCE_STORAGE_KEY,
        version: APPEARANCE_VERSION,
      }),
    },
  },
)

/** Settings controls share one draft while the rest of the product reads committed appearance. */
export function useAppearanceSettings() {
  const state = useAppearance()
  if (!state.previewSelection) return state
  return {
    ...state,
    ...state.previewSelection,
    appearance: resolveAppearance(state.previewSelection, state.customProfiles, {
      environment: state.environment,
      coarsePointer: state.coarsePointer,
      safeMode: state.safeMode,
      workspaceId: state.activeWorkspaceId,
    }),
  }
}

/** Preserve shipped role outlines until a profile supplies a different corner character. */
export function cdfCornerCharacter(
  profile: ResolvedCdfProfile,
  selected: boolean,
) {
  const source = profile.origins.cornerCharacter?.sourceProfileId
  return selected && source && !Object.hasOwn(BUILTIN_CDF_PROFILES, source)
    ? profile.cornerCharacter
    : 'compat'
}

/**
 * React context populated by `<CdfProfileScope>` so nested surfaces (`Composer`,
 * `FloatingCard`, `UserMessage`, `AssistantMessage`, portaled menus/popovers)
 * automatically read their locally resolved `ResolvedAppearance` (`This view`,
 * `All matching surfaces`, `This workspace`, `All workspaces`) without coupling!
 */
export const ScopedAppearanceContext = createContext<ResolvedAppearance | null>(
  null,
)

export function useScopedAppearance(): ResolvedAppearance {
  const scoped = useContext(ScopedAppearanceContext)
  const rootAppearance = useAppearance((state) => state.appearance)
  return scoped ?? rootAppearance
}

export const useSurfaceMaterial = (role: SurfaceRole) => {
  const scoped = useContext(ScopedAppearanceContext)
  const rootMaterial = useAppearance((state) => state.appearance.materials[role])
  return scoped ? scoped.materials[role] : rootMaterial
}

function formatVariableAxes(
  axes: Record<string, number> | undefined,
): string | undefined {
  if (!axes) return undefined
  const entries = Object.entries(axes).filter(([, v]) => Number.isFinite(v))
  if (entries.length === 0) return undefined
  return entries.map(([tag, val]) => `"${tag}" ${val}`).join(', ')
}

/**
 * Emits all `--recipe-*` font shorthands AND explicit `--recipe-*-family`, `--recipe-*-tracking`,
 * `--recipe-*-axes`, `--font-sans`, `--font-human`, `--font-mono`, `--font-notes-body`,
 * `--font-notes-display`, and `--editorcn-font` variables from the single resolved CDF 1.3
 * typography snapshot (C13-03, C13-05).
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
    const family =
      font && recipe.family !== 'human'
        ? `var(--appearance-font-${recipe.family}, var(--font-${recipe.family === 'text' ? 'sans' : 'mono'}))`
        : resolvedRecipe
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
    const axes = formatVariableAxes(resolvedRecipe?.variableAxes)
    if (axes) properties[`--recipe-${slug}-axes`] = axes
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
      const axes = formatVariableAxes(extra.variableAxes)
      if (axes) properties[`${key}-axes`] = axes
    }
  }
  return properties
}

/**
 * Computes the complete map of CSS custom properties for a `ResolvedAppearance`
 * so BOTH `document.documentElement` (`applyAppearance`) AND any `<CdfProfileScope>`
 * container / portaled overlay share identical styling semantics!
 */
export function appearanceScopeProperties(
  appearance: ResolvedAppearance,
): Record<string, string | undefined> {
  const { font, customPalette } = appearance
  const roles = appearance.corners.resolvedRoles
  const composerRadius = roles.composer.radiusPx

  const proseRecipe = appearance.cdfProfile.typeRecipes.prose
  const proseSizeRem = proseRecipe?.sizeRem ?? TEXT_RECIPES.prose.size
  const proseBaseLineHeight =
    proseRecipe?.lineHeightRatio ?? TEXT_RECIPES.prose.lineHeight
  const proseLineHeightRem =
    proseSizeRem * (font?.contentLineHeight ?? proseBaseLineHeight)

  // Calibrate custom character target against the active reading face's measured advance!
  const answerFace =
    appearance.cdfProfile.typographyHierarchy.leaves.answer.effectiveFamily
  const measuredAdvanceRatio =
    answerFace === 'Manrope'
      ? 0.462
      : answerFace === 'Inter'
        ? 0.454
        : answerFace === 'Paper Mono'
          ? 0.6
          : 0.447
  const advanceRatioEm = font
    ? font.comfortableMeasure / 80
    : measuredAdvanceRatio
  const customMeasureEm =
    appearance.readingMeasure.mode === 'custom'
      ? `${Number((appearance.readingMeasure.customChars * advanceRatioEm).toFixed(2))}em`
      : undefined

  // One physical column for metadata, text and editor controls. Resolving em
  // separately on these elements would give each a different inline edge.
  const noteMeasure =
    appearance.reading === 'wide'
      ? (font?.wideMeasure ?? 100 * advanceRatioEm)
      : (appearance.reading === 'custom'
          ? appearance.readingMeasure.customChars
          : 80) * advanceRatioEm
  const tempo = appearance.motionPolicy.tempo

  const props: Record<string, string | undefined> = {
    '--cdf-contrast-target': String(appearance.cdfProfile.proseTargetContrast),
    '--cdf-unit': `${appearance.cdfProfile.unitCssPx}px`,
    '--cdf-track-gap': `${appearance.cdfProfile.trackGapPx}px`,
    '--cdf-group-gap': `${appearance.cdfProfile.groupGapPx}px`,
    '--cdf-section-gap': `${appearance.cdfProfile.sectionGapPx}px`,
    '--cdf-min-main': `${appearance.cdfProfile.minMainCssPx}px`,
    '--cdf-min-inspector': `${appearance.cdfProfile.minInspectorCssPx}px`,
    '--cdf-max-inspector': `${appearance.cdfProfile.maxInspectorCssPx}px`,
    '--cdf-inspector-fraction': `${appearance.cdfProfile.inspectorFraction}`,

    // Scales
    '--appearance-scale-content': `${appearance.scales.content}`,
    '--appearance-scale-ui': `${appearance.scales.ui}`,
    '--appearance-scale-code': `${appearance.scales.code}`,

    // Per-role corner radii, exponents, and border widths
    '--appearance-radius-composer': `${composerRadius}px`,
    '--composer-radius': `${composerRadius}px`,
    '--cdf-composer-corner-exponent': `${roles.composer.exponent}`,
    '--appearance-border-composer': `${roles.composer.borderPx}px`,

    '--panel-radius': `${roles.navigation.radiusPx}px`,
    '--appearance-radius-navigation': `${roles.navigation.radiusPx}px`,
    '--cdf-navigation-corner-exponent': `${roles.navigation.exponent}`,
    '--appearance-border-navigation': `${roles.navigation.borderPx}px`,

    '--appearance-radius-popover': `${roles.popover.radiusPx}px`,
    '--appearance-radius-field': `${roles.popover.radiusPx}px`,
    '--cdf-popover-corner-exponent': `${roles.popover.exponent}`,
    '--appearance-border-popover': `${roles.popover.borderPx}px`,

    '--appearance-radius-artifact': `${roles.artifact.radiusPx}px`,
    '--cdf-artifact-corner-exponent': `${roles.artifact.exponent}`,
    '--appearance-border-artifact': `${roles.artifact.borderPx}px`,

    '--appearance-radius-message': `${roles['user-message'].radiusPx}px`,
    '--appearance-radius-user-message': `${roles['user-message'].radiusPx}px`,
    '--cdf-user-message-corner-exponent': `${roles['user-message'].exponent}`,
    '--appearance-border-user-message': `${roles['user-message'].borderPx}px`,

    '--appearance-radius-control': `${roles.control.radiusPx}px`,
    '--cdf-control-corner-exponent': `${roles.control.exponent}`,
    '--appearance-border-control': `${roles.control.borderPx}px`,

    '--appearance-border': `${appearance.corners.borderPx}px`,

    // Geometry
    '--cdf-composer-line-budget': `${appearance.geometry.composerLineBudget}`,
    '--cdf-composer-width-scale': `${appearance.geometry.composerWidthScale}`,
    '--cdf-navigation-width': `${appearance.geometry.navigationWidthPx}px`,
    '--cdf-inspector-width': `${appearance.geometry.inspectorWidthPx}px`,
    '--appearance-control-min':
      appearance.geometry.controlMinPx !== undefined
        ? `${appearance.geometry.controlMinPx}px`
        : undefined,
    '--appearance-icon-size':
      appearance.geometry.iconSizePx !== undefined
        ? `${appearance.geometry.iconSizePx}px`
        : undefined,

    // Reading rhythm, list indent, code wrapping & diagram width
    '--appearance-prose-line-height': `calc(${proseLineHeightRem}rem * var(--appearance-scale-content))`,
    '--cdf-paragraph-gap': `calc(${proseLineHeightRem * appearance.readingMeasure.paragraphRhythm}rem * var(--appearance-scale-content))`,
    '--cdf-section-before-gap': `calc(${proseLineHeightRem * appearance.readingMeasure.sectionSpacing}rem * var(--appearance-scale-content))`,
    '--cdf-section-after-gap': `calc(${proseLineHeightRem * 0.4}rem * var(--appearance-scale-content))`,
    '--cdf-list-item-gap': `calc(${proseLineHeightRem * 0.25}rem * var(--appearance-scale-content))`,
    '--cdf-list-indent': `${appearance.readingMeasure.listIndentEm}em`,
    '--cdf-code-white-space':
      appearance.readingMeasure.codeWrapping === 'wrap' ? 'pre-wrap' : 'pre',
    '--cdf-code-overflow-wrap':
      appearance.readingMeasure.codeWrapping === 'wrap' ? 'anywhere' : 'normal',
    '--cdf-diagram-max-width': `${appearance.readingMeasure.diagramMaxWidthPx}px`,

    '--appearance-font-text':
      font && `${JSON.stringify(font.textFamily)}, var(--font-sans)`,
    '--appearance-font-mono':
      font?.codeFamily &&
      `${JSON.stringify(font.codeFamily)}, var(--font-mono)`,
    '--appearance-measure-comfortable': font && `${font.comfortableMeasure}em`,
    '--appearance-measure-wide': font && `${font.wideMeasure}em`,
    '--appearance-measure-custom': customMeasureEm,
    '--cdf-note-measure': `calc(${noteMeasure * proseSizeRem}rem * var(--appearance-scale-content))`,

    // Motion tempo + scaled CSS spring durations
    '--cdf-motion-tempo': `${tempo}`,
    '--duration-snap': `${Math.round(springs.snap.settlingDuration * tempo)}ms`,
    '--duration-settle': `${Math.round(springs.settle.settlingDuration * tempo)}ms`,
    '--duration-lift': `${Math.round(springs.lift.settlingDuration * tempo)}ms`,
    '--duration-glide': `${Math.round(springs.glide.settlingDuration * tempo)}ms`,
    '--duration-shift': `${Math.round(springs.shift.settlingDuration * tempo)}ms`,
    '--duration-exit': `${Math.round(motionExit.duration * tempo)}ms`,

    // Speech highlight
    '--cdf-speech-highlight-opacity': `${appearance.readingAloud.highlightOpacity}`,

    // Editorcn tokens
    '--editorcn-surface': 'var(--popover)',
    '--editorcn-surface-raised': 'var(--surface-raised)',
    '--editorcn-foreground': 'var(--ink)',
    '--editorcn-muted': 'var(--ink-muted)',
    '--editorcn-border': 'var(--line-separator)',
    '--editorcn-hover': 'var(--surface-hover)',
    '--editorcn-pressed': 'var(--surface-selected)',
    '--editorcn-pressed-edge': 'var(--line-control)',
    '--editorcn-accent': 'var(--redwood)',
    '--editorcn-accent-foreground': 'var(--on-redwood)',
    '--editorcn-danger': 'var(--error-ink)',
    '--editorcn-ring': 'var(--focus)',
    '--editorcn-font-size': 'calc(0.875rem * var(--appearance-scale-ui))',
    '--editorcn-radius': `${roles.popover.radiusPx}px`,
    '--editorcn-control-radius': `${roles.control.radiusPx}px`,
    '--editorcn-control-size': 'var(--appearance-control-min)',
  }
  // Per-role optical material tuning variables (consumed per-role in appearance.css + WebGL)
  for (const role of [
    'composer',
    'navigation',
    'popover',
    'artifact',
    'user-message',
    'chart',
    'canvas',
  ] as const) {
    const tuning = appearance.materialTuning[role]
    props[`--cdf-${role}-blur-px`] =
      tuning?.blurPx !== undefined ? `${tuning.blurPx}` : undefined
    props[`--cdf-${role}-blur-css`] =
      tuning?.blurPx !== undefined ? `${tuning.blurPx}px` : undefined
    props[`--cdf-${role}-refract-px`] =
      tuning?.refractionPx !== undefined ? `${tuning.refractionPx}` : undefined
    props[`--cdf-${role}-tint-alpha`] =
      tuning?.tintAlpha !== undefined ? `${tuning.tintAlpha}` : undefined
    props[`--cdf-${role}-transmission`] =
      tuning?.transmission !== undefined ? `${tuning.transmission}` : undefined
    props[`--cdf-${role}-grain-alpha`] =
      tuning?.grainAlpha !== undefined ? `${tuning.grainAlpha}` : undefined
    props[`--cdf-${role}-shadow-scale`] =
      tuning?.shadowScale !== undefined ? `${tuning.shadowScale}` : undefined
  }

  Object.assign(
    props,
    lookProperties(resolveLook(appearance.terminal)),
    textRecipeProperties(font, appearance.cdfProfile),
  )
  for (const token of new Set(Object.values(COLOR_ROLES))) {
    for (const mode of ['light', 'dark'] as const) {
      const name = `--custom-${mode}-${token}`
      const value = customPalette?.[mode][token]
      props[name] =
        value && appearance.palette === 'custom' ? value : undefined
    }
  }

  return props
}

export function appearanceScopeDataAttributes(
  appearance: ResolvedAppearance,
): Record<string, string> {
  const attrs: Record<string, string> = {
    'data-cdf-profile': appearance.cdfProfileId,
    'data-cdf-profile-revision': appearance.cdfProfileRevision,
    'data-palette': appearance.palette,
    'data-density': appearance.density,
    'data-reading-width': appearance.reading,
    'data-code-wrapping': appearance.readingMeasure.codeWrapping,
    'data-appearance-motion': appearance.motion,
    'data-reading-motion': appearance.motionPolicy.readingMotion,
    'data-send-motion': appearance.motionPolicy.sendMotion,
    'data-open-motion': appearance.motionPolicy.openMotion,
    'data-drag-motion': appearance.motionPolicy.dragMotion,
    'data-speech-emphasis': appearance.readingAloud.emphasis,
    'data-corner-shape': appearance.corners.shape,
    'data-composer-corner-shape':
      appearance.corners.composerCornerRecipe.shape,
  }
  for (const rk of cornerRoleKeys) {
    attrs[`data-corner-shape-${rk}`] =
      appearance.corners.resolvedRoles[rk].shape
  }
  for (const role of SURFACE_ROLES) {
    attrs[`data-material-${role}`] = appearance.materials[role]
  }
  return attrs
}

function applyAppearance(appearance: ResolvedAppearance) {
  const root = document.documentElement
  root.dataset.appearancePreset = appearance.preset
  if (appearance.cdfProfileSelected) root.dataset.cdfProfileSelected = ''
  else delete root.dataset.cdfProfileSelected
  if (appearance.safeMode) root.dataset.safeAppearance = 'true'
  else delete root.dataset.safeAppearance
  root.dataset.backgroundFieldPreset = appearance.backgroundFields.presetId
  root.dataset.materialCanvasSource = appearance.canvasMaterialChosen
    ? 'chosen'
    : 'default'
  root.dataset.materialComposerSource = appearance.composerMaterialChosen
    ? 'chosen'
    : 'default'

  for (const [attr, val] of Object.entries(
    appearanceScopeDataAttributes(appearance),
  )) {
    root.setAttribute(attr, val)
  }

  root.dataset.cdfCorner = cdfCornerCharacter(
    appearance.cdfProfile,
    appearance.cdfProfileSelected,
  )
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
    cdfProfile: {
      profileId: appearance.cdfProfile.profileId,
      profileRevision: appearance.cdfProfile.profileRevision,
      origins: appearance.cdfProfile.origins,
    },
    corners: appearance.corners,
    typographyParents:
      appearance.cdfProfile.typographyHierarchy.parentFamilies,
    safeMode: appearance.safeMode,
  })

  applyCustomCss(appearance.css)
  installMotionTokens(root, appearance.motionPolicy.tempo)

  const props = appearanceScopeProperties(appearance)
  for (const [name, value] of Object.entries(props)) {
    if (
      (name === '--appearance-scale-content' ||
        name === '--appearance-scale-ui' ||
        name === '--appearance-scale-code') &&
      value === '1'
    ) {
      root.style.removeProperty(name)
      continue
    }
    if (value !== undefined && value !== '') root.style.setProperty(name, value)
    else root.style.removeProperty(name)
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

/** Observe the same primary-pointer query used by appearance.css. */
export function observeAppearancePointer(
  media: Pick<MediaQueryList, 'matches'> &
    Partial<Pick<MediaQueryList, 'addEventListener' | 'removeEventListener' | 'addListener' | 'removeListener'>>,
) {
  const update = () => {
    const state = useAppearance.getState()
    if (media.matches === state.coarsePointer) return
    useAppearance.setState({
      coarsePointer: media.matches,
      appearance: resolveAppearance(
        { preset: state.preset, overrides: state.overrides },
        state.customProfiles,
        {
          environment: state.environment,
          coarsePointer: media.matches,
          safeMode: state.safeMode,
          workspaceId: state.activeWorkspaceId,
        },
      ),
    })
  }
  update()
  const { addEventListener, removeEventListener, addListener, removeListener } = media
  if (typeof addEventListener === 'function' && typeof removeEventListener === 'function') {
    addEventListener.call(media, 'change', update)
    return () => removeEventListener.call(media, 'change', update)
  }
  if (typeof addListener === 'function' && typeof removeListener === 'function') {
    addListener.call(media, update)
    return () => removeListener.call(media, update)
  }
  return () => {}
}

if (typeof window !== 'undefined') {
  const host: Partial<Pick<Window, 'matchMedia'>> = window
  if (typeof host.matchMedia === 'function') {
    observeAppearancePointer(host.matchMedia('(pointer: coarse)'))
  }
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
    st.rehydrateFromStorage()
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
