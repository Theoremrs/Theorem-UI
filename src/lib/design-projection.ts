// SOURCING: Zod and the appearance owner (lib/appearance), which already validate and apply every appearance import.
/**
 * A design from Platinum's Design Lab, projected for Theorem UI
 * (`theorem.design-web-projection/1`, written by `project::web` in the
 * theorem-design-language crate). It maps onto this app's appearance owner as
 * a custom palette and per-surface materials, through the same schema and
 * contrast gate as any other custom appearance.
 *
 * Nothing claims parity it does not have. The producer lists the effects the
 * web cannot draw (corner geometry, elevation, spring motion, refraction);
 * this module lists anything this build does not take (a token or surface it
 * does not know). Both reach the person in the report; neither is applied
 * silently or approximated here.
 */
import { z } from 'zod'
import { appearanceOverridesSchema, useAppearance } from './appearance'
import type { AppearanceOverrides } from './appearance'
import { COLOR_ROLES, MATERIALS, SURFACE_ROLES } from './appearance-policy'
import type { Material, SurfaceRole } from './appearance-policy'

export const DESIGN_WEB_PROJECTION_SCHEMA = 'theorem.design-web-projection/1'

const unsupportedEffectSchema = z.object({
  role: z.string(),
  effect: z.string(),
  consumer: z.string(),
  reason: z.string(),
})
const tokenAdjustmentSchema = z.object({
  scheme: z.enum(['light', 'dark']),
  token: z.string(),
  from: z.string(),
  to: z.string(),
  reason: z.string(),
})
const tokensSchema = z.record(z.string(), z.string())

/** The envelope. Token and surface names stay open so a newer producer's
 *  additions are reported as not applied rather than refusing the design. */
export const designWebProjectionSchema = z.object({
  schema: z.literal(DESIGN_WEB_PROJECTION_SCHEMA),
  program_id: z.string().min(1),
  overrides: z.object({
    palette: z.literal('custom'),
    customPalette: z.object({
      name: z.string(),
      light: tokensSchema,
      dark: tokensSchema,
    }),
    materials: z.record(z.string(), z.string()),
  }),
  unsupported: z.array(unsupportedEffectSchema),
  adjustments: z.array(tokenAdjustmentSchema),
  unresolved: z.array(tokenAdjustmentSchema),
})

export type DesignWebProjection = z.infer<typeof designWebProjectionSchema>
export type UnsupportedEffect = z.infer<typeof unsupportedEffectSchema>
export type TokenAdjustment = z.infer<typeof tokenAdjustmentSchema>

/** Something in the projection this build of Theorem UI does not take. */
export type NotApplied = {
  kind: 'token' | 'surface'
  name: string
  reason: string
}

const KIND_ORDER: Record<NotApplied['kind'], number> = { token: 0, surface: 1 }

export type DesignProjectionReport = {
  /** The design program the projection was made from. */
  programId: string
  name: string
  /** Effects the producer says the web cannot draw, with what it does instead. */
  unsupported: UnsupportedEffect[]
  /** Inks the producer moved to meet this app's contrast pairs. */
  adjustments: TokenAdjustment[]
  /** Tokens before surfaces, each in name order, whatever the file's key order. */
  notApplied: NotApplied[]
}

export type DesignProjectionPatch = Required<
  Pick<AppearanceOverrides, 'palette' | 'customPalette' | 'materials'>
>

export type DesignProjectionResult =
  | { ok: true; patch: DesignProjectionPatch; report: DesignProjectionReport }
  | { ok: false; issues: string[] }

/** Whether a parsed JSON document says it is a design projection. */
export function isDesignProjection(input: unknown) {
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as { schema?: unknown }).schema === DESIGN_WEB_PROJECTION_SCHEMA
  )
}

const TOKENS = new Set<string>(Object.values(COLOR_ROLES))
const SURFACES = new Set<string>(SURFACE_ROLES)
const MATERIAL_NAMES = new Set<string>(MATERIALS)

const issuesOf = (error: z.ZodError) =>
  error.issues.map(
    ({ path, message }) => `${path.join('.') || 'Design'}: ${message}`,
  )

/**
 * Map a projection onto appearance overrides without applying it. Refuses
 * (with the reasons) when the envelope is not a projection or the palette
 * fails this app's own checks; the report lists every effect not carried.
 */
export function mapDesignProjection(input: unknown): DesignProjectionResult {
  const parsed = designWebProjectionSchema.safeParse(input)
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) }
  const projection = parsed.data
  const notApplied: NotApplied[] = []

  const palette = (scheme: 'light' | 'dark') => {
    const colors: Record<string, string> = {}
    for (const [token, value] of Object.entries(
      projection.overrides.customPalette[scheme],
    )) {
      if (TOKENS.has(token)) colors[token] = value
      else if (
        !notApplied.some(
          (entry) => entry.kind === 'token' && entry.name === token,
        )
      )
        notApplied.push({
          kind: 'token',
          name: token,
          reason: 'Theorem UI has no color token by this name.',
        })
    }
    return colors
  }
  const light = palette('light')
  const dark = palette('dark')

  const materials: Partial<Record<SurfaceRole, Material>> = {}
  for (const [surface, material] of Object.entries(
    projection.overrides.materials,
  )) {
    if (!SURFACES.has(surface))
      notApplied.push({
        kind: 'surface',
        name: surface,
        reason: 'Theorem UI has no surface by this name.',
      })
    else if (surface === 'assistant-reading')
      notApplied.push({
        kind: 'surface',
        name: surface,
        reason:
          'Replies share the canvas; this surface has no material of its own.',
      })
    else if (!MATERIAL_NAMES.has(material))
      notApplied.push({
        kind: 'surface',
        name: surface,
        reason: `Theorem UI has no material "${material}"; the surface keeps its own.`,
      })
    else materials[surface as SurfaceRole] = material as Material
  }

  const checked = appearanceOverridesSchema.safeParse({
    palette: 'custom',
    customPalette: {
      name: projection.overrides.customPalette.name,
      light,
      dark,
    },
    materials,
  })
  if (!checked.success) {
    const unresolved = projection.unresolved.map(
      ({ scheme, token, reason }) =>
        `The design could not meet ${reason} for ${token} (${scheme}).`,
    )
    return { ok: false, issues: [...issuesOf(checked.error), ...unresolved] }
  }
  return {
    ok: true,
    patch: checked.data as DesignProjectionPatch,
    report: {
      programId: projection.program_id,
      name: projection.overrides.customPalette.name,
      unsupported: projection.unsupported,
      adjustments: projection.adjustments,
      notApplied: notApplied.sort(
        (a, b) =>
          KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
          a.name.localeCompare(b.name),
      ),
    },
  }
}

/**
 * Map a projection and, when it passes, make it the current appearance: the
 * palette becomes the custom palette and the listed surfaces take their
 * materials. The preset, sizes, fonts and other overrides stay as they are.
 * A refused projection changes nothing.
 */
export function applyDesignProjection(input: unknown): DesignProjectionResult {
  const result = mapDesignProjection(input)
  if (result.ok) useAppearance.getState().setOverrides(result.patch)
  return result
}
