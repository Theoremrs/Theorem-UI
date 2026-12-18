// SOURCING: Zustand persist, Zod and Culori, already used by the app's settings and palette generator.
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
import {
  BUILTIN_CDF_PROFILES,
  importCdfProfilePayload,
  resetProfileOverride,
  resolveCdfProfile,
} from './cdf/profiles'
import type {
  CdfProfileRecord,
  ProfileImportReceipt,
  ResolvedCdfProfile,
} from './cdf/profiles'

export const APPEARANCE_STORAGE_KEY = 'theorem-ui:appearance'
export const APPEARANCE_VERSION = 1

const paletteSchema = z.enum(PALETTES.map(({ value }) => value))
const presetSchema = z.enum(['calm', 'expressive'])
const modeSchema = z.enum(['system', 'light', 'dark'])
const material = z.enum(MATERIALS)
const density = z.enum(['compact', 'comfortable', 'touch'])
const reading = z.enum(['comfortable', 'wide'])
const layout = z.enum(['conversation', 'sidecar'])
const motion = z.enum(['system', 'reduced'])
// The cabinet's preview preference. Absent is "use theme default": the
// preset decides (expressive → pixel, calm → full_fidelity).
export const previewPreferenceSchema = z.enum(['pixel', 'full_fidelity'])
const scale = z.number().min(0.75).max(2)
const fontFamily = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u)
const lineHeight = z.number().min(1.2).max(2.5)
const measure = z.number().min(20).max(100)
const opaqueHex = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'Use an opaque, six-digit sRGB hex color.')
/** The snippet with its comments taken out, so a comment cannot split a word the checks look for. */
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')

/**
 * A custom CSS snippet, applied after the app's own styles. It travels with
 * an exported appearance, so it may not reach the network: no @import, and no
 * url() or src() but data: URLs. A browser decodes CSS escapes before it
 * reads a word (`@\69 mport` is `@import`), so the snippet may hold none,
 * and the functions that take a bare string as an address are refused.
 */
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
/** A saved palette's colours. New tokens (action/insight/series) are optional
 *  on read so an older saved palette still loads. The contrast gate completes
 *  missing tokens with the same defaults used when the palette is applied. */
const customColors = z.partialRecord(customColorRoles, opaqueHex)

/** The color roles a person edits in Settings, in the order they are shown:
 *  the surfaces first, then the inks, then the semantic accents. Each entry
 *  names the CSS token it paints and what the colour means. */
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

/**
 * How a made palette was made (scripts/palettes.ts `PaletteRecipe`): the
 * built-in it started from, the controls moved and the colours pinned. The
 * colours themselves are still saved whole beside it, so a palette paints the
 * same whatever later changes the generator; the recipe is what the editor
 * moves from.
 */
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
    // How every terminal looks before a workspace or a pane says otherwise
    // (lib/workbench/terminal-appearance).
    terminal: terminalOverrideSchema,
    scales: z
      .strictObject({ content: scale, ui: scale, code: scale })
      .partial(),
    // Accept v1 reply overrides without resetting the rest of a saved theme.
    // Replies now share the canvas, so this obsolete override is not exported.
    materials: z
      .partialRecord(z.enum(SURFACE_ROLES), material)
      .transform((materials) => {
        delete materials['assistant-reading']
        return materials
      }),
    cdfProfileId: z.string().min(1).max(80),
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

export function resolveAppearance(
  { preset, overrides }: AppearanceSelection,
  customProfiles?: Readonly<Record<string, CdfProfileRecord>>,
) {
  const defaults = presetDefaults[preset]
  // An older saved custom palette predates the action/insight/series tokens.
  // Fill those from the default palette so the custom surface keeps a complete,
  // contrast-checked set instead of dropping the whole saved appearance.
  const customPalette = overrides.customPalette
    ? completeCustomPalette(overrides.customPalette)
    : undefined
  const defaultProfileId =
    preset === 'expressive' ? 'theorem-expressive-v12' : 'theorem-calm-v12'
  const requestedProfileId = overrides.cdfProfileId ?? defaultProfileId
  const registry = { ...BUILTIN_CDF_PROFILES, ...customProfiles }
  const activeProfileId =
    requestedProfileId in registry ? requestedProfileId : defaultProfileId
  const resolvedMaterials: Record<SurfaceRole, Material> = {
    ...defaults.materials,
    ...overrides.materials,
    'assistant-reading': 'flat' as const,
    // The chart frame is glass by default (owner, 2026-11-19); its plotted
    // data stays on a stable reading surface. An explicit override wins.
    chart: overrides.materials?.chart ?? ('glass' as const),
  }
  const resolvedScales = { content: 1, ui: 1, code: 1, ...overrides.scales }
  const resolvedDensity = overrides.density ?? 'comfortable'
  const resolvedMotion = overrides.motion ?? 'system'
  const resolvedPalette = overrides.palette ?? 'github-sharp'
  const cdfProfile: ResolvedCdfProfile = resolveCdfProfile({
    profileId: activeProfileId,
    registry,
    personalPreferences: {
      palette: resolvedPalette,
      density: resolvedDensity,
      scales: overrides.scales,
      materials: overrides.materials,
      motion: overrides.motion,
    },
  })

  return {
    preset,
    palette: resolvedPalette,
    customPalette,
    font: overrides.font,
    density: resolvedDensity,
    reading: overrides.reading ?? 'comfortable',
    layout: overrides.layout ?? 'conversation',
    motion: resolvedMotion,
    css: overrides.css ?? '',
    terminal: overrides.terminal,
    scales: resolvedScales,
    materials: resolvedMaterials,
    life: defaults.life,
    cdfProfileId: cdfProfile.profileId,
    cdfProfileRevision: cdfProfile.profileRevision,
    // Only a profile the person chose drives the interface's rhythm; without one the
    // preset's profile is named but the current pixel rhythm stays (CDF 1.2 §3.1).
    cdfProfileSelected: overrides.cdfProfileId === activeProfileId,
    cdfProfile,
  }
}

/** The default palette's tokens, used to fill tokens an older custom palette
 *  lacks. Read from the generated stylesheet's :root/.dark calm blocks. */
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

    // A saved light mode can have dark surfaces, or the reverse. Missing
    // new roles prefer the built-in colors, then inherit a saved ink or
    // surface that satisfies their actual pairs. Saved colors stay intact.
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

interface AppearanceState extends AppearanceSelection {
  appearance: ResolvedAppearance
  customProfiles: Record<string, CdfProfileRecord>
  previewBackup: AppearanceSelection | null
  lastImportReceipt: ProfileImportReceipt | null
  selectPreset: (preset: AppearancePreset) => void
  selectCdfProfile: (profileId: string) => void
  setOverrides: (overrides: AppearanceOverrides) => void
  resetOverrideKey: (fieldPath: string) => void
  resetOverrides: () => void
  loadSelection: (selection: AppearanceSelection) => void
  beginPreview: (selection: AppearanceSelection) => void
  commitPreview: () => void
  cancelPreview: () => void
  importCdfProfile: (rawJson: string) => ProfileImportReceipt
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

const initial = initialAppearance()
const withResolved = (
  selection: AppearanceSelection,
  customProfiles?: Readonly<Record<string, CdfProfileRecord>>,
) => ({
  ...selection,
  appearance: resolveAppearance(selection, customProfiles),
})

export const useAppearance = create<AppearanceState>()(
  persist(
    (set, get) => ({
      ...withResolved(initial),
      customProfiles: {},
      previewBackup: null,
      lastImportReceipt: null,
      selectPreset: (preset) =>
        set((state) => {
          const nextOverrides = { ...state.overrides }
          // Clear automatic preset-tied profile ID when user switches preset directly, unless custom imported.
          if (
            nextOverrides.cdfProfileId === 'theorem-calm-v12' ||
            nextOverrides.cdfProfileId === 'theorem-expressive-v12'
          ) {
            delete nextOverrides.cdfProfileId
          }
          return withResolved(
            appearanceSelectionSchema.parse({
              preset,
              overrides: nextOverrides,
            }),
            state.customProfiles,
          )
        }),
      selectCdfProfile: (profileId) =>
        set((state) => {
          const preset: AppearancePreset =
            profileId === 'theorem-expressive-v12'
              ? 'expressive'
              : profileId === 'theorem-calm-v12' ||
                  profileId === 'compat-current'
                ? 'calm'
                : state.preset
          const overrides = appearanceOverridesSchema.parse({
            ...state.overrides,
            cdfProfileId: profileId,
          })
          return withResolved({ preset, overrides }, state.customProfiles)
        }),
      setOverrides: (patch) =>
        set((state) => {
          const overrides = appearanceOverridesSchema.parse({
            ...state.overrides,
            ...patch,
            scales: patch.scales
              ? { ...state.overrides.scales, ...patch.scales }
              : state.overrides.scales,
            materials: patch.materials
              ? { ...state.overrides.materials, ...patch.materials }
              : state.overrides.materials,
          })
          return withResolved(
            { preset: state.preset, overrides },
            state.customProfiles,
          )
        }),
      resetOverrideKey: (fieldPath) =>
        set((state) => {
          const cleaned = resetProfileOverride(
            state.overrides as Record<string, unknown>,
            fieldPath,
          )
          const overrides = appearanceOverridesSchema.parse(cleaned)
          return withResolved(
            { preset: state.preset, overrides },
            state.customProfiles,
          )
        }),
      resetOverrides: () =>
        set(({ preset, customProfiles }) => ({
          ...withResolved({ preset, overrides: {} }, customProfiles),
          previewBackup: null,
        })),
      loadSelection: (selection) =>
        set((state) =>
          withResolved(
            appearanceSelectionSchema.parse(selection),
            state.customProfiles,
          ),
        ),
      beginPreview: (selection) =>
        set((state) => ({
          ...withResolved(
            appearanceSelectionSchema.parse(selection),
            state.customProfiles,
          ),
          previewBackup: state.previewBackup ?? {
            preset: state.preset,
            overrides: structuredClone(state.overrides),
          },
        })),
      commitPreview: () => set({ previewBackup: null }),
      cancelPreview: () =>
        set((state) => {
          if (!state.previewBackup) return {}
          return {
            ...withResolved(state.previewBackup, state.customProfiles),
            previewBackup: null,
          }
        }),
      importCdfProfile: (rawJson) => {
        const state = get()
        const { receipt, profile } = importCdfProfilePayload(rawJson, {
          ...BUILTIN_CDF_PROFILES,
          ...state.customProfiles,
        })
        if (!receipt.accepted || !profile) {
          set({ lastImportReceipt: receipt })
          return receipt
        }
        const customProfiles = {
          ...state.customProfiles,
          [profile.id]: profile,
        }
        const nextOverrides = appearanceOverridesSchema.parse({
          ...state.overrides,
          ...(profile.values.density
            ? { density: profile.values.density }
            : {}),
          ...(profile.values.scales
            ? {
                scales: { ...state.overrides.scales, ...profile.values.scales },
              }
            : {}),
          cdfProfileId: profile.id,
        })
        set({
          customProfiles,
          lastImportReceipt: receipt,
          ...withResolved(
            { preset: state.preset, overrides: nextOverrides },
            customProfiles,
          ),
        })
        return receipt
      },
    }),
    {
      name: APPEARANCE_STORAGE_KEY,
      version: APPEARANCE_VERSION,
      partialize: ({ preset, overrides }) => ({ preset, overrides }),
      merge: (persisted, state) => {
        const parsed = appearanceSelectionSchema.safeParse(persisted)
        if (!parsed.success) {
          if (persisted !== undefined)
            console.warn(
              'Invalid saved appearance preferences:',
              parsed.error.issues,
            )
          return state
        }
        return { ...state, ...withResolved(parsed.data) }
      },
    },
  ),
)

export const useSurfaceMaterial = (role: SurfaceRole) =>
  useAppearance((state) => state.appearance.materials[role])

/**
 * The `--recipe-*` font shorthands the interface's text roles read. Each scales through
 * `--appearance-scale-*` where it is declared, so a scope that sets its own scales must
 * declare these again for its subtree (CDF12-R06, R30).
 */
export function textRecipeProperties(
  font: ResolvedAppearance['font'],
  cdfProfile?: Pick<ResolvedCdfProfile, 'profileId' | 'typeRecipes'>,
): Record<string, string> {
  const properties: Record<string, string> = {}
  const useProfileOverrides =
    Boolean(cdfProfile) && cdfProfile?.profileId !== 'compat-current'
  for (const [name, recipe] of Object.entries(TEXT_RECIPES)) {
    const override = useProfileOverrides
      ? cdfProfile?.typeRecipes[name]
      : undefined
    // A custom font replaces the interface's text and code faces; what the
    // person writes keeps Manrope and its own line.
    const family =
      recipe.family === 'human'
        ? 'var(--font-human)'
        : `var(--appearance-font-${recipe.family}, var(--font-${recipe.family === 'text' ? 'sans' : 'mono'}))`
    const scale = override ? override.scaleOwner : recipe.scale
    const baseLineHeight = override
      ? override.lineHeightRatio
      : recipe.lineHeight
    const ratio =
      recipe.family === 'human'
        ? baseLineHeight
        : (font?.[`${scale}LineHeight`] ?? baseLineHeight)
    const weight = override ? override.weight : recipe.weight
    const size = override ? override.sizeRem : recipe.size
    properties[`--recipe-${name.replaceAll('.', '-')}`] =
      `${weight} calc(${size}rem * var(--appearance-scale-${scale})) / ${ratio} ${family}`
  }
  if (useProfileOverrides && cdfProfile) {
    for (const [name, extra] of Object.entries(cdfProfile.typeRecipes)) {
      const key = `--recipe-${name.replaceAll('.', '-')}`
      if (key in properties) continue
      const isMono = extra.scaleOwner === 'code'
      const family = `var(--appearance-font-${isMono ? 'mono' : 'text'}, var(--font-${isMono ? 'mono' : 'sans'}))`
      const ratio =
        font?.[`${extra.scaleOwner}LineHeight`] ?? extra.lineHeightRatio
      properties[key] =
        `${extra.weight} calc(${extra.sizeRem}rem * var(--appearance-scale-${extra.scaleOwner})) / ${ratio} ${family}`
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
  root.dataset.palette = appearance.palette
  root.dataset.density = appearance.density
  root.dataset.readingWidth = appearance.reading
  root.dataset.appearanceMotion = appearance.motion
  root.dataset.appearanceState = JSON.stringify(appearance)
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
  for (const role of SURFACE_ROLES)
    root.setAttribute(`data-material-${role}`, appearance.materials[role])
  // Only a chosen size goes on the root, so custom CSS can set the rest
  // (appearance.css holds the defaults).
  for (const [name, value] of Object.entries(appearance.scales)) {
    if (value === 1) root.style.removeProperty(`--appearance-scale-${name}`)
    else root.style.setProperty(`--appearance-scale-${name}`, `${value}`)
  }
  applyCustomCss(appearance.css)
  const { font, customPalette } = appearance
  const proseSizeRem =
    appearance.cdfProfile.profileId !== 'compat-current'
      ? (appearance.cdfProfile.typeRecipes.prose?.sizeRem ??
        TEXT_RECIPES.prose.size)
      : TEXT_RECIPES.prose.size
  const proseBaseLineHeight =
    appearance.cdfProfile.profileId !== 'compat-current'
      ? (appearance.cdfProfile.typeRecipes.prose?.lineHeightRatio ??
        TEXT_RECIPES.prose.lineHeight)
      : TEXT_RECIPES.prose.lineHeight
  const properties = {
    '--appearance-prose-line-height': `calc(${proseSizeRem * (font?.contentLineHeight ?? proseBaseLineHeight)}rem * var(--appearance-scale-content))`,
    '--appearance-font-text':
      font && `${JSON.stringify(font.textFamily)}, var(--font-sans)`,
    '--appearance-font-mono':
      font?.codeFamily &&
      `${JSON.stringify(font.codeFamily)}, var(--font-mono)`,
    '--appearance-measure-comfortable': font && `${font.comfortableMeasure}em`,
    '--appearance-measure-wide': font && `${font.wideMeasure}em`,
  }
  for (const [name, value] of Object.entries({
    ...properties,
    // The application's terminal type; a workspace's sits on its own root.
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

/**
 * The snippet goes last in the document, after every stylesheet the app
 * loads, so a rule of equal weight to the app's own wins.
 */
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
  // The DOM types call body non-null, but it is null until the parser reaches it.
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
      Object.keys(appearance.scales).some(
        (key) =>
          appearance.scales[key as keyof typeof appearance.scales] !==
          before.scales[key as keyof typeof before.scales],
      )
    if (reflows) document.dispatchEvent(new Event('theorem-appearance-reflow'))
    applyAppearance(appearance)
  })
}

// Keep this early paint script to known enum values. The store validates the
// full envelope, custom data, and persisted overrides before applying them.
export const appearanceScript = `try {
  var read = function(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } };
  var saved = read(${JSON.stringify(APPEARANCE_STORAGE_KEY)});
  var state = saved?.version === ${APPEARANCE_VERSION} && ['calm', 'expressive'].includes(saved?.state?.preset) ? saved.state : null;
  var palettes = ${JSON.stringify(PALETTES.map(({ value }) => value))};
  var oldPalette = read('theorem-ui:palette')?.state?.palette;
  var oldSurface = read('theorem-ui:surfaces')?.state?.composer;
  var oldLife = read('theorem-ui:life')?.state?.shown;
  var legacy = palettes.includes(oldPalette) || ${JSON.stringify(MATERIALS)}.includes(oldSurface) || typeof oldLife === 'boolean';
  var root = document.documentElement;
  root.dataset.appearancePreset = state?.preset ?? (legacy ? 'expressive' : 'calm');
  var palette = state ? state.overrides?.palette : oldPalette;
  if (palettes.includes(palette)) root.dataset.palette = palette;
  var density = state?.overrides?.density;
  if (['compact', 'comfortable', 'touch'].includes(density)) root.dataset.density = density;
  if (state?.overrides?.reading === 'wide') root.dataset.readingWidth = 'wide';
} catch (e) {}`
