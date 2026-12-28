// SOURCING: CDF 1.2 §3 + SPEC-THEOREM-UI-CUSTOMIZATION-1.3 §3 (C13-03, C13-04; CDF12-R06..08, R26, R30, R32).
// Versioned design profiles (v1.2 & v1.3), pinned single-parent ancestry, 7-layer precedence resolution
// with internal personal-preference sub-scopes (global -> role -> surface family -> instance),
// explicit zero/false/empty-list preservation, security & capability validation, and rederive diffs.

import type { Material, Palette, SurfaceRole } from '../appearance-policy'
import { SURFACE_ROLES } from '../appearance-policy'
import type { CornerCurveKind, CornerShapeKind } from './color-material'
import {
  BUILTIN_MATERIAL_RECIPES,
  cornerCurveToShape,
  cornerShapeToCurve,
} from './color-material'
import type {
  CdfEvaluationResult,
  CdfRelationship,
  CdfTypedValue,
} from './relationships'
import { evaluateRelationships } from './relationships'
import type {
  ThemeFieldDescription,
  ThemeFieldPresetId,
} from './theme-field'
import { BUILTIN_THEME_FIELD_PRESETS } from './theme-field'
import type {
  CompleteTypeRecipe,
  TypographyCustomizationInput,
} from './typography'
import {
  CDF12_FIXTURE_TYPE_RECIPES,
  CDF13_DEFAULT_TYPE_RECIPES,
  COMPAT_CURRENT_TYPE_RECIPES,
  inspectFontCapability,
  breakTypographyLinkCycles,
  resolveTypographyHierarchy,
} from './typography'

export const CDF_PROFILE_SCHEMA = 'theorem.cdf-profile/1' as const
export const CDF_PROFILE_SCHEMA_V13 = 'theorem.cdf-profile/1.3' as const
export const CDF_ENGINE_VERSION = '1.3.0' as const

export const SUPPORTED_CDF_CAPABILITIES = new Set([
  'typography-v1',
  'typography-roles-v1.3',
  'oklab-theme-fields-v1.3',
  'superellipse-corners-v1.3',
  'adaptive-surface-compensation-v1.3',
  'liquid-glass-webgl1',
  'constructive-relationships-v1.2',
])

export type CdfDensity = 'compact' | 'comfortable' | 'touch'

export type CdfProfileLayer =
  | 'compat-defaults'
  | 'profile-ancestry'
  | 'workspace-override'
  | 'application-override'
  | 'instance-override'
  | 'personal-preference'
  | 'environment-adaptation'

export type CdfScopeTargetKind =
  | 'all-workspaces'
  | 'this-workspace'
  | 'surface-family'
  | 'this-view'

export type CdfMotionMode = 'system' | 'reduced' | 'off'

export type CdfProfileValues = {
  palette?: Palette | 'custom'
  density?: CdfDensity
  scales?: Partial<{ content: number; ui: number; code: number }>
  materials?: Partial<Record<SurfaceRole, Material>>
  cornerCharacter?: CornerCurveKind
  cornerShape?: CornerShapeKind
  composerRadiusPx?: number
  motion?: CdfMotionMode
  motionTempo?: number
  composerLineBudget?: number
  backgroundFieldPreset?: ThemeFieldPresetId | 'custom'
  backgroundFields?: {
    light?: ThemeFieldDescription
    dark?: ThemeFieldDescription
  }
  typography?: TypographyCustomizationInput
  unitCssPx?: number
  minMainCssPx?: number
  minInspectorCssPx?: number
  maxInspectorCssPx?: number
  inspectorFraction?: number
  trackGapCompactPx?: number
  trackGapComfortablePx?: number
  groupGapCompactPx?: number
  groupGapComfortablePx?: number
  sectionToGroupRatio?: number
  proseTargetContrast?: number
  glassAlpha?: number
  typeRecipes?: Record<string, CompleteTypeRecipe>
}

export type CdfProfileRecord = {
  schema: typeof CDF_PROFILE_SCHEMA | typeof CDF_PROFILE_SCHEMA_V13
  id: string
  revision: string
  label: string
  description: string
  parentId?: string
  parentRevision?: string
  minEngineVersion?: string
  requiredCapabilities?: readonly string[]
  values: CdfProfileValues
  relationships: readonly CdfRelationship[]
  /** Unknown optional extension keys preserved verbatim for round-trip recovery (CDF12-R32, C13-04). */
  extensions?: Record<string, unknown>
}

export type CdfEnvironmentCapabilities = {
  prefersReducedMotion?: boolean
  prefersReducedTransparency?: boolean
  forcedColorsActive?: boolean
  coarsePointer?: boolean
  backdropFilterSupported?: boolean
  webglSupported?: boolean
  nativeCornerShapeSupported?: boolean
}

export type CdfOriginExplanation = {
  field: string
  requestedValue: unknown
  inheritedValue?: unknown
  effectiveValue: unknown
  sourceLayer: CdfProfileLayer
  sourceProfileId: string
  sourceRevision: string
  scopeLabel?: string
  adaptationReason?: string
}

export type ResolvedCdfProfile = {
  profileId: string
  profileRevision: string
  lineage: Array<{ id: string; revision: string }>
  palette: Palette | 'custom'
  density: CdfDensity
  scales: { content: number; ui: number; code: number }
  materials: Record<SurfaceRole, Material>
  cornerCharacter: CornerCurveKind
  cornerShape: CornerShapeKind
  composerRadiusPx: number
  motion: CdfMotionMode
  motionTempo: number
  composerLineBudget: number
  backgroundFieldPreset: ThemeFieldPresetId | 'custom'
  backgroundFields: {
    light: ThemeFieldDescription
    dark: ThemeFieldDescription
  }
  unitCssPx: number
  minMainCssPx: number
  minInspectorCssPx: number
  maxInspectorCssPx: number
  inspectorFraction: number
  trackGapPx: number
  groupGapPx: number
  sectionGapPx: number
  proseTargetContrast: number
  glassAlpha: number
  typeRecipes: Record<string, CompleteTypeRecipe>
  typographyHierarchy: ReturnType<typeof resolveTypographyHierarchy>
  relationships: CdfEvaluationResult
  origins: Record<string, CdfOriginExplanation>
  extensions: Record<string, unknown>
}

function buildStandardRhythmRelationships(
  profileId: string,
  revision: string,
): CdfRelationship[] {
  return [
    {
      id: `${profileId}:track-gap`,
      version: 1,
      kind: 'conditional',
      target: 'trackGap',
      basis: 'px',
      strength: 'required',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'cond',
        condition: {
          op: 'cmp',
          comparator: '==',
          left: { op: 'ref', name: 'density' },
          right: { op: 'literal', basis: 'enum', value: 'compact' },
        },
        whenTrue: { op: 'ref', name: 'trackGapCompact' },
        whenFalse: { op: 'ref', name: 'trackGapComfortable' },
      },
    },
    {
      id: `${profileId}:group-gap`,
      version: 1,
      kind: 'conditional',
      target: 'groupGap',
      basis: 'px',
      strength: 'required',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'cond',
        condition: {
          op: 'cmp',
          comparator: '==',
          left: { op: 'ref', name: 'density' },
          right: { op: 'literal', basis: 'enum', value: 'compact' },
        },
        whenTrue: { op: 'ref', name: 'groupGapCompact' },
        whenFalse: { op: 'ref', name: 'groupGapComfortable' },
      },
    },
    {
      id: `${profileId}:section-gap`,
      version: 1,
      kind: 'proportional',
      target: 'sectionGap',
      basis: 'px',
      strength: 'required',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'mul',
        left: { op: 'ref', name: 'groupGap' },
        right: { op: 'ref', name: 'sectionToGroupRatio' },
      },
    },
    {
      id: `${profileId}:inspector-width`,
      version: 1,
      kind: 'preference',
      target: 'inspectorWidth',
      basis: 'px',
      strength: 'preferred',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'clamp',
        min: { op: 'ref', name: 'minInspector' },
        preferred: {
          op: 'mul',
          left: { op: 'ref', name: 'contentWidth' },
          right: { op: 'ref', name: 'inspectorFraction' },
        },
        max: { op: 'ref', name: 'maxInspector' },
      },
    },
    {
      id: `${profileId}:proposed-main`,
      version: 1,
      kind: 'invariant',
      target: 'proposedMainWidth',
      basis: 'px',
      strength: 'required',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'sub',
        left: {
          op: 'sub',
          left: { op: 'ref', name: 'contentWidth' },
          right: { op: 'ref', name: 'inspectorWidth' },
        },
        right: { op: 'ref', name: 'trackGap' },
      },
    },
    {
      id: `${profileId}:arrangement-mode`,
      version: 1,
      kind: 'conditional',
      target: 'arrangementMode',
      basis: 'enum',
      strength: 'required',
      sourceProfileId: profileId,
      sourceRevision: revision,
      expression: {
        op: 'cond',
        condition: {
          op: 'cmp',
          comparator: '>=',
          left: { op: 'ref', name: 'proposedMainWidth' },
          right: { op: 'ref', name: 'minMain' },
        },
        whenTrue: { op: 'literal', basis: 'enum', value: 'columns' },
        whenFalse: { op: 'literal', basis: 'enum', value: 'overlay' },
      },
    },
  ]
}

const flatMaterials = Object.fromEntries(
  SURFACE_ROLES.map((role) => [role, 'flat']),
) as Record<SurfaceRole, Material>

export type BuiltinCdfProfileId =
  | 'compat-current'
  | 'theorem-calm-v12'
  | 'theorem-expressive-v12'
  | 'theorem-calm-v13'
  | 'theorem-expressive-v13'
  | 'cdf12-fixture-v1'

export const BUILTIN_CDF_PROFILES: Readonly<
  Record<BuiltinCdfProfileId, CdfProfileRecord>
> = {
  'compat-current': {
    schema: CDF_PROFILE_SCHEMA,
    id: 'compat-current',
    revision: '1.2.0-compat',
    label: 'Current compatibility baseline',
    description:
      'Preserves exact Semantic Design 1.1 and Theorem appearance v1 recipes, radii, and materials.',
    values: {
      palette: 'github-sharp',
      density: 'comfortable',
      scales: { content: 1, ui: 1, code: 1 },
      materials: { ...flatMaterials, chart: 'glass' },
      cornerCharacter: 'continuous-squircle',
      cornerShape: 'squircle',
      composerRadiusPx: 30,
      motion: 'system',
      motionTempo: 1,
      composerLineBudget: 6,
      backgroundFieldPreset: 'deep-vertical',
      unitCssPx: 4,
      minMainCssPx: 320,
      minInspectorCssPx: 220,
      maxInspectorCssPx: 380,
      inspectorFraction: 0.28,
      trackGapCompactPx: 12,
      trackGapComfortablePx: 16,
      groupGapCompactPx: 12,
      groupGapComfortablePx: 16,
      sectionToGroupRatio: 2,
      proseTargetContrast: 4.5,
      glassAlpha: BUILTIN_MATERIAL_RECIPES.glass.fillAlpha,
      typeRecipes: { ...COMPAT_CURRENT_TYPE_RECIPES },
    },
    relationships: buildStandardRhythmRelationships(
      'compat-current',
      '1.2.0-compat',
    ),
  },
  'theorem-calm-v12': {
    schema: CDF_PROFILE_SCHEMA,
    id: 'theorem-calm-v12',
    revision: '1.2.0-calm',
    parentId: 'compat-current',
    parentRevision: '1.2.0-compat',
    label: 'Theorem Calm',
    description:
      'Quiet workbench with IBM Plex Sans & Manrope typography, squircle composer, deep sheet gradient, and 7:1 prose contrast target.',
    values: {
      materials: { ...flatMaterials, chart: 'glass' },
      cornerCharacter: 'continuous-squircle',
      cornerShape: 'squircle',
      composerRadiusPx: 30,
      backgroundFieldPreset: 'deep-vertical',
      unitCssPx: 4,
      minMainCssPx: 320,
      minInspectorCssPx: 200,
      maxInspectorCssPx: 360,
      inspectorFraction: 0.25,
      trackGapCompactPx: 12,
      trackGapComfortablePx: 16,
      groupGapCompactPx: 8,
      groupGapComfortablePx: 12,
      sectionToGroupRatio: 2,
      proseTargetContrast: 7,
      typeRecipes: {
        ...COMPAT_CURRENT_TYPE_RECIPES,
        ...CDF13_DEFAULT_TYPE_RECIPES,
      },
    },
    relationships: buildStandardRhythmRelationships(
      'theorem-calm-v12',
      '1.2.0-calm',
    ),
  },
  'theorem-expressive-v12': {
    schema: CDF_PROFILE_SCHEMA,
    id: 'theorem-expressive-v12',
    revision: '1.2.0-expressive',
    parentId: 'theorem-calm-v12',
    parentRevision: '1.2.0-calm',
    label: 'Theorem Expressive',
    description:
      'Floating functional chrome over rich fields with compensated glass/liquid optics and squircle contours.',
    values: {
      materials: {
        ...flatMaterials,
        canvas: 'paper',
        navigation: 'glass',
        composer: 'glass',
        'user-message': 'paper',
        chart: 'glass',
      },
      cornerCharacter: 'continuous-squircle',
      cornerShape: 'squircle',
      composerRadiusPx: 30,
      backgroundFieldPreset: 'deep-vertical',
      glassAlpha: 0.86,
    },
    relationships: buildStandardRhythmRelationships(
      'theorem-expressive-v12',
      '1.2.0-expressive',
    ),
  },
  'theorem-calm-v13': {
    schema: CDF_PROFILE_SCHEMA_V13,
    id: 'theorem-calm-v13',
    revision: '1.3.0-calm',
    parentId: 'theorem-calm-v12',
    parentRevision: '1.2.0-calm',
    label: 'Theorem Calm 1.3 (Porcelain)',
    description:
      'Porcelain multistop OKLab field with asymmetric lower warm glow, Plex/Manrope hierarchy, and 22px squircle composer.',
    values: {
      backgroundFieldPreset: 'porcelain-warm-field',
      cornerShape: 'squircle',
      composerRadiusPx: 30,
      proseTargetContrast: 7,
    },
    relationships: buildStandardRhythmRelationships(
      'theorem-calm-v13',
      '1.3.0-calm',
    ),
  },
  'theorem-expressive-v13': {
    schema: CDF_PROFILE_SCHEMA_V13,
    id: 'theorem-expressive-v13',
    revision: '1.3.0-expressive',
    parentId: 'theorem-expressive-v12',
    parentRevision: '1.2.0-expressive',
    label: 'Theorem Expressive 1.3 (Obsidian Glow)',
    description:
      'Obsidian dual-lobe warm/cool field with locally compensated liquid glass composer and Plex/Manrope typography.',
    values: {
      backgroundFieldPreset: 'obsidian-dual-lobe',
      materials: {
        ...flatMaterials,
        canvas: 'paper',
        navigation: 'glass',
        composer: 'liquid',
        popover: 'glass',
        'user-message': 'paper',
        chart: 'glass',
      },
      cornerShape: 'squircle',
      composerRadiusPx: 30,
      proseTargetContrast: 7,
    },
    relationships: buildStandardRhythmRelationships(
      'theorem-expressive-v13',
      '1.3.0-expressive',
    ),
  },
  'cdf12-fixture-v1': {
    schema: CDF_PROFILE_SCHEMA,
    id: 'cdf12-fixture-v1',
    revision: '1',
    parentId: 'compat-current',
    parentRevision: '1.2.0-compat',
    label: 'CDF 1.2 Acceptance Specimen',
    description:
      'Evaluator specimen profile from acceptance/manifest.json; retains its authored Inter/JetBrains Mono appearance.',
    values: {
      density: 'comfortable',
      scales: { content: 1, ui: 1, code: 1 },
      unitCssPx: 4,
      minMainCssPx: 320,
      minInspectorCssPx: 160,
      maxInspectorCssPx: 320,
      inspectorFraction: 0.25,
      trackGapCompactPx: 12,
      trackGapComfortablePx: 16,
      groupGapCompactPx: 8,
      groupGapComfortablePx: 12,
      sectionToGroupRatio: 2,
      proseTargetContrast: 4.5,
      glassAlpha: 0.88,
      typeRecipes: {
        ...COMPAT_CURRENT_TYPE_RECIPES,
        ...CDF12_FIXTURE_TYPE_RECIPES,
        prose: CDF12_FIXTURE_TYPE_RECIPES.body,
      },
    },
    relationships: buildStandardRhythmRelationships('cdf12-fixture-v1', '1'),
  },
}

export type ResolveCdfProfileOptions = {
  profileId: string
  registry?: Readonly<Record<string, CdfProfileRecord>>
  workspaceOverrides?: CdfProfileValues
  applicationOverrides?: CdfProfileValues
  instanceOverrides?: CdfProfileValues
  /** Global personal preferences + optional sub-scope overrides (`All workspaces` -> `This workspace` -> `All <surfaces>` -> `This view`). */
  personalPreferences?: CdfProfileValues
  personalWorkspacePreferences?: CdfProfileValues
  personalSurfaceFamilyPreferences?: CdfProfileValues
  personalSurfaceFamilyLabel?: string
  personalInstancePreferences?: CdfProfileValues
  environment?: CdfEnvironmentCapabilities
  contentWidthCssPx?: number
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da - db
  }
  return 0
}

function coarseDensityOrigin(
  profileId: string,
  profileRevision: string,
  origin: CdfOriginExplanation | undefined,
): CdfOriginExplanation {
  return {
    field: 'density',
    requestedValue: origin?.requestedValue ?? 'comfortable',
    effectiveValue: 'touch',
    sourceLayer: 'environment-adaptation',
    sourceProfileId: origin?.sourceProfileId ?? profileId,
    sourceRevision: origin?.sourceRevision ?? profileRevision,
    scopeLabel: 'Input mode',
    adaptationReason:
      'Coarse pointer detected; comfortable density uses touch spacing and control sizes while preserving text size.',
  }
}

/** Explain CSS's coarse-pointer projection without changing the authored density selector. */
export function withCoarseDensityReceipt(
  profile: ResolvedCdfProfile,
  coarsePointer: boolean,
): ResolvedCdfProfile {
  if (!coarsePointer || profile.density !== 'comfortable') return profile
  return {
    ...profile,
    origins: {
      ...profile.origins,
      density: coarseDensityOrigin(
        profile.profileId,
        profile.profileRevision,
        profile.origins.density,
      ),
    },
  }
}

/**
 * Resolves single-parent profile ancestry + 7 precedence layers + personal preference
 * sub-scopes (`All workspaces` -> `This workspace` -> `All <surfaces>` -> `This view`) +
 * environmental accessibility/capability adaptations with full field-by-field origin provenance
 * (CDF12-R06..08, C13-03).
 */
export function resolveCdfProfile(
  options: ResolveCdfProfileOptions,
): ResolvedCdfProfile {
  const registry: Readonly<Record<string, CdfProfileRecord>> = {
    ...BUILTIN_CDF_PROFILES,
    ...options.registry,
  }
  const target = registry[options.profileId]
  if (!target) {
    throw new Error(`Missing required profile "${options.profileId}".`)
  }

  // Walk single-parent chain from leaf to root, detecting cycles and pinned revision mismatches.
  const chain: CdfProfileRecord[] = []
  const visited = new Set<string>()
  let cursor: CdfProfileRecord | undefined = target
  while (cursor) {
    if (visited.has(cursor.id)) {
      throw new Error(
        `Profile inheritance cycle detected involving "${cursor.id}".`,
      )
    }
    visited.add(cursor.id)
    chain.unshift(cursor)
    if (!cursor.parentId) break
    const parent: CdfProfileRecord | undefined = registry[cursor.parentId]
    if (!parent) {
      throw new Error(
        `Profile "${cursor.id}" references missing parent "${cursor.parentId}".`,
      )
    }
    if (cursor.parentRevision && parent.revision !== cursor.parentRevision) {
      throw new Error(
        `Profile "${cursor.id}" pins parent "${cursor.parentId}" at revision "${cursor.parentRevision}", found "${parent.revision}".`,
      )
    }
    cursor = parent
  }

  // Layer 1: framework compatibility defaults.
  const compat = BUILTIN_CDF_PROFILES['compat-current']
  const origins: Record<string, CdfOriginExplanation> = {}
  const defaultFieldPair = BUILTIN_THEME_FIELD_PRESETS['deep-vertical']

  const merged = {
    palette: (compat.values.palette ?? 'github-sharp') as Palette | 'custom',
    density: (compat.values.density ?? 'comfortable') as CdfDensity,
    scales: { content: 1, ui: 1, code: 1, ...compat.values.scales },
    materials: {
      ...flatMaterials,
      chart: 'glass' as Material,
      ...compat.values.materials,
    },
    cornerCharacter: (compat.values.cornerCharacter ??
      'continuous-squircle') as CornerCurveKind,
    cornerShape: (compat.values.cornerShape ?? 'squircle') as CornerShapeKind,
    composerRadiusPx: compat.values.composerRadiusPx ?? 30,
    motion: (compat.values.motion ?? 'system') as CdfMotionMode,
    motionTempo: compat.values.motionTempo ?? 1,
    composerLineBudget: compat.values.composerLineBudget ?? 6,
    backgroundFieldPreset: (compat.values.backgroundFieldPreset ??
      'deep-vertical') as ThemeFieldPresetId | 'custom',
    backgroundFields: {
      light: defaultFieldPair.light,
      dark: defaultFieldPair.dark,
    },
    typography: undefined as TypographyCustomizationInput | undefined,
    unitCssPx: compat.values.unitCssPx ?? 4,
    minMainCssPx: compat.values.minMainCssPx ?? 320,
    minInspectorCssPx: compat.values.minInspectorCssPx ?? 160,
    maxInspectorCssPx: compat.values.maxInspectorCssPx ?? 360,
    inspectorFraction: compat.values.inspectorFraction ?? 0.25,
    trackGapCompactPx: compat.values.trackGapCompactPx ?? 12,
    trackGapComfortablePx: compat.values.trackGapComfortablePx ?? 16,
    groupGapCompactPx: compat.values.groupGapCompactPx ?? 8,
    groupGapComfortablePx: compat.values.groupGapComfortablePx ?? 12,
    sectionToGroupRatio: compat.values.sectionToGroupRatio ?? 2,
    proseTargetContrast: compat.values.proseTargetContrast ?? 4.5,
    glassAlpha: compat.values.glassAlpha ?? 0.86,
    typeRecipes: { ...compat.values.typeRecipes },
  }

  const recordOrigin = (
    field: string,
    value: unknown,
    layer: CdfProfileLayer,
    profileId: string,
    revision: string,
    scopeLabel?: string,
  ) => {
    const prev = origins[field]
    origins[field] = {
      field,
      requestedValue: value,
      inheritedValue: prev?.effectiveValue,
      effectiveValue: value,
      sourceLayer: layer,
      sourceProfileId: profileId,
      sourceRevision: revision,
      scopeLabel,
    }
  }

  for (const key of Object.keys(merged)) {
    recordOrigin(
      key,
      (merged as Record<string, unknown>)[key],
      'compat-defaults',
      compat.id,
      compat.revision,
      'Compatibility baseline',
    )
  }

  const applyLayer = (
    values: CdfProfileValues | undefined,
    layer: CdfProfileLayer,
    sourceId: string,
    sourceRev: string,
    scopeLabel: string,
  ) => {
    if (!values) return
    const scalarKeys = [
      'palette',
      'density',
      'motion',
      'motionTempo',
      'composerLineBudget',
      'unitCssPx',
      'minMainCssPx',
      'minInspectorCssPx',
      'maxInspectorCssPx',
      'inspectorFraction',
      'trackGapCompactPx',
      'trackGapComfortablePx',
      'groupGapCompactPx',
      'groupGapComfortablePx',
      'sectionToGroupRatio',
      'proseTargetContrast',
      'glassAlpha',
    ] as const
    for (const k of scalarKeys) {
      // Explicit zero and false survive (`!== undefined`); missing fields are never materialized.
      if (values[k] !== undefined) {
        ;(merged as Record<string, unknown>)[k] = values[k]
        recordOrigin(k, values[k], layer, sourceId, sourceRev, scopeLabel)
      }
    }

    if (values.cornerShape !== undefined) {
      merged.cornerShape = values.cornerShape
      merged.cornerCharacter = cornerShapeToCurve(values.cornerShape)
      recordOrigin(
        'cornerShape',
        values.cornerShape,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
      recordOrigin(
        'cornerCharacter',
        merged.cornerCharacter,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
      if (values.cornerShape === 'square' && values.composerRadiusPx === undefined) {
        merged.composerRadiusPx = 0
        recordOrigin(
          'composerRadiusPx',
          0,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
    } else if (values.cornerCharacter !== undefined) {
      merged.cornerCharacter = values.cornerCharacter
      merged.cornerShape = cornerCurveToShape(values.cornerCharacter)
      recordOrigin(
        'cornerCharacter',
        values.cornerCharacter,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
      recordOrigin(
        'cornerShape',
        merged.cornerShape,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
    }

    // Explicit zero radius survives (`values.composerRadiusPx === 0` stays `0`!).
    if (values.composerRadiusPx !== undefined) {
      merged.composerRadiusPx = Math.max(0, values.composerRadiusPx)
      recordOrigin(
        'composerRadiusPx',
        merged.composerRadiusPx,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
    }

    if (values.backgroundFieldPreset !== undefined) {
      merged.backgroundFieldPreset = values.backgroundFieldPreset
      if (
        values.backgroundFieldPreset !== 'custom' &&
        values.backgroundFieldPreset in BUILTIN_THEME_FIELD_PRESETS
      ) {
        const pair = BUILTIN_THEME_FIELD_PRESETS[values.backgroundFieldPreset]
        merged.backgroundFields = { light: pair.light, dark: pair.dark }
      }
      recordOrigin(
        'backgroundFieldPreset',
        values.backgroundFieldPreset,
        layer,
        sourceId,
        sourceRev,
        scopeLabel,
      )
    }
    if (values.backgroundFields) {
      if (values.backgroundFields.light) {
        merged.backgroundFields = {
          ...merged.backgroundFields,
          light: values.backgroundFields.light,
        }
        recordOrigin(
          'backgroundFields.light',
          values.backgroundFields.light,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
      if (values.backgroundFields.dark) {
        merged.backgroundFields = {
          ...merged.backgroundFields,
          dark: values.backgroundFields.dark,
        }
        recordOrigin(
          'backgroundFields.dark',
          values.backgroundFields.dark,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
    }

    if (values.scales) {
      for (const [sk, sv] of Object.entries(values.scales)) {
        if (sv !== undefined) {
          ;(merged.scales as Record<string, number>)[sk] = sv
          recordOrigin(
            `scales.${sk}`,
            sv,
            layer,
            sourceId,
            sourceRev,
            scopeLabel,
          )
        }
      }
    }
    if (values.materials) {
      for (const [mk, mv] of Object.entries(values.materials)) {
        if (mv !== undefined) {
          merged.materials[mk as SurfaceRole] = mv
          recordOrigin(
            `materials.${mk}`,
            mv,
            layer,
            sourceId,
            sourceRev,
            scopeLabel,
          )
        }
      }
    }
    if (values.typeRecipes) {
      for (const [rk, rv] of Object.entries(values.typeRecipes)) {
        merged.typeRecipes[rk] = rv
        recordOrigin(
          `typeRecipes.${rk}`,
          rv,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
    }
    if (values.typography) {
      const prevTypo = merged.typography ?? {}
      merged.typography = {
        ...prevTypo,
        ...values.typography,
        roles:
          prevTypo.roles || values.typography.roles
            ? { ...prevTypo.roles, ...values.typography.roles }
            : undefined,
      }
      if (values.typography.mainFamily !== undefined) {
        recordOrigin(
          'typography.mainFamily',
          values.typography.mainFamily,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
      if (values.typography.humanFamily !== undefined) {
        recordOrigin(
          'typography.humanFamily',
          values.typography.humanFamily,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
      if (values.typography.codeFamily !== undefined) {
        recordOrigin(
          'typography.codeFamily',
          values.typography.codeFamily,
          layer,
          sourceId,
          sourceRev,
          scopeLabel,
        )
      }
      if (values.typography.roles) {
        for (const [rk, rv] of Object.entries(values.typography.roles)) {
          if (rv !== undefined) {
            recordOrigin(
              `typography.roles.${rk}`,
              rv,
              layer,
              sourceId,
              sourceRev,
              scopeLabel,
            )
          }
        }
      }
    }
  }

  // Layer 2: profile ancestry root -> selected leaf
  const extensions: Record<string, unknown> = {}
  for (const node of chain) {
    applyLayer(
      node.values,
      node.id === 'compat-current' ? 'compat-defaults' : 'profile-ancestry',
      node.id,
      node.revision,
      `Profile (${node.label})`,
    )
    if (node.extensions) Object.assign(extensions, node.extensions)
  }

  // Layers 3–6: workspace -> application -> view instance -> personal preferences
  applyLayer(
    options.workspaceOverrides,
    'workspace-override',
    'workspace',
    'local',
    'This workspace',
  )
  applyLayer(
    options.applicationOverrides,
    'application-override',
    'application',
    'local',
    'Application',
  )
  applyLayer(
    options.instanceOverrides,
    'instance-override',
    'instance',
    'local',
    'This view',
  )
  // Inside personal preferences: global ("All workspaces") -> personal workspace ("This workspace") -> surface family ("All composers") -> targeted instance ("This view")
  applyLayer(
    options.personalPreferences,
    'personal-preference',
    'personal-global',
    'local',
    'All workspaces',
  )
  applyLayer(
    options.personalWorkspacePreferences,
    'personal-preference',
    'personal-workspace',
    'local',
    'This workspace',
  )
  applyLayer(
    options.personalSurfaceFamilyPreferences,
    'personal-preference',
    'personal-surface-family',
    'local',
    options.personalSurfaceFamilyLabel ?? 'All matching surfaces',
  )
  applyLayer(
    options.personalInstancePreferences,
    'personal-preference',
    'personal-instance',
    'local',
    'This view',
  )

  // Resolve typography role links & detachments once over the accumulated typeRecipes!
  // Preserve legacy specimen recipes untouched when no user typography customization is applied on `cdf12-fixture-v1` / `compat-current`.
  const shouldApplyTypographyHierarchy =
    Boolean(merged.typography) ||
    (target.id !== 'cdf12-fixture-v1' && target.id !== 'compat-current')
  // A link loop saved before loops were refused falls back to inherited
  // faces here rather than throwing inside a rendering scope.
  const typographyHierarchy = resolveTypographyHierarchy(
    merged.typeRecipes,
    merged.typography && {
      ...merged.typography,
      roles: breakTypographyLinkCycles(merged.typography.roles),
    },
  )
  if (shouldApplyTypographyHierarchy) {
    merged.typeRecipes = typographyHierarchy.typeRecipes
  }

  // Layer 7: host/environment accessibility and capability adaptations (explained, never silent!).
  const env = options.environment ?? {}
  if (env.prefersReducedMotion && merged.motion === 'system') {
    const prev = origins.motion
    merged.motion = 'reduced'
    origins.motion = {
      field: 'motion',
      requestedValue: prev?.requestedValue ?? 'system',
      inheritedValue: prev?.inheritedValue,
      effectiveValue: 'reduced',
      sourceLayer: 'environment-adaptation',
      sourceProfileId: prev?.sourceProfileId ?? target.id,
      sourceRevision: prev?.sourceRevision ?? target.revision,
      scopeLabel: 'System accessibility',
      adaptationReason: 'Host prefers-reduced-motion is active; system motion reductions always win.',
    }
  }

  const forceOpaque =
    Boolean(env.forcedColorsActive) ||
    Boolean(env.prefersReducedTransparency) ||
    env.backdropFilterSupported === false
  if (forceOpaque) {
    const reason = env.forcedColorsActive
      ? 'Forced-colors mode active; translucent materials fall back to opaque flat surface.'
      : env.prefersReducedTransparency
        ? 'Host prefers-reduced-transparency active; using opaque flat fallback.'
        : 'Backdrop blur unsupported on target; using opaque flat fallback.'
    for (const role of SURFACE_ROLES) {
      const currentMat = merged.materials[role]
      if (currentMat === 'glass' || currentMat === 'liquid') {
        const key = `materials.${role}`
        const prev = origins[key]
        merged.materials[role] = 'flat'
        origins[key] = {
          field: key,
          requestedValue: prev?.requestedValue ?? currentMat,
          inheritedValue: prev?.inheritedValue,
          effectiveValue: 'flat',
          sourceLayer: 'environment-adaptation',
          sourceProfileId: prev?.sourceProfileId ?? target.id,
          sourceRevision: prev?.sourceRevision ?? target.revision,
          scopeLabel: 'Environment capability',
          adaptationReason: reason,
        }
      }
    }
  } else if (env.webglSupported === false) {
    // WebGL unavailable while CSS backdrop-filter IS available: liquid degrades honestly to frosted glass!
    for (const role of SURFACE_ROLES) {
      if (merged.materials[role] === 'liquid') {
        const key = `materials.${role}`
        const prev = origins[key]
        merged.materials[role] = 'glass'
        origins[key] = {
          field: key,
          requestedValue: prev?.requestedValue ?? 'liquid',
          inheritedValue: prev?.inheritedValue,
          effectiveValue: 'glass',
          sourceLayer: 'environment-adaptation',
          sourceProfileId: prev?.sourceProfileId ?? target.id,
          sourceRevision: prev?.sourceRevision ?? target.revision,
          scopeLabel: 'Renderer capability',
          adaptationReason:
            'WebGL refractive shader unavailable on this device; adapted liquid optics to frosted CSS glass.',
        }
      }
    }
  }

  if (env.coarsePointer && merged.density === 'comfortable') {
    const prev = origins.density
    merged.density = 'touch'
    origins.density = {
      field: 'density',
      requestedValue: prev?.requestedValue ?? 'comfortable',
      inheritedValue: prev?.inheritedValue,
      effectiveValue: 'touch',
      sourceLayer: 'environment-adaptation',
      sourceProfileId: prev?.sourceProfileId ?? target.id,
      sourceRevision: prev?.sourceRevision ?? target.revision,
      scopeLabel: 'Input mode',
      adaptationReason:
        'Coarse pointer detected; adapted comfortable control geometry to touch target minimums while preserving user text scale.',
    }
  }

  // Evaluate profile's constructive relationships.
  const contentWidth = options.contentWidthCssPx ?? 1024
  const relInputs: Record<string, CdfTypedValue> = {
    density: { basis: 'enum', value: merged.density },
    contentWidth: { basis: 'px', value: contentWidth },
    minMain: { basis: 'px', value: merged.minMainCssPx },
    minInspector: { basis: 'px', value: merged.minInspectorCssPx },
    maxInspector: { basis: 'px', value: merged.maxInspectorCssPx },
    inspectorFraction: { basis: 'scalar', value: merged.inspectorFraction },
    trackGapCompact: { basis: 'px', value: merged.trackGapCompactPx },
    trackGapComfortable: { basis: 'px', value: merged.trackGapComfortablePx },
    groupGapCompact: { basis: 'px', value: merged.groupGapCompactPx },
    groupGapComfortable: { basis: 'px', value: merged.groupGapComfortablePx },
    sectionToGroupRatio: { basis: 'scalar', value: merged.sectionToGroupRatio },
  }
  const evaluated = evaluateRelationships(target.relationships, relInputs)
  const numVal = (key: string, fallback: number) => {
    const v = evaluated.values[key]
    return v && typeof v.value === 'number' ? v.value : fallback
  }
  const trackGapPx = numVal(
    'trackGap',
    merged.density === 'compact'
      ? merged.trackGapCompactPx
      : merged.trackGapComfortablePx,
  )
  const groupGapPx = numVal(
    'groupGap',
    merged.density === 'compact'
      ? merged.groupGapCompactPx
      : merged.groupGapComfortablePx,
  )
  const sectionGapPx = numVal(
    'sectionGap',
    groupGapPx * merged.sectionToGroupRatio,
  )

  return {
    profileId: target.id,
    profileRevision: target.revision,
    lineage: chain.map((c) => ({ id: c.id, revision: c.revision })),
    palette: merged.palette,
    density: merged.density,
    scales: {
      content: merged.scales.content ?? 1,
      ui: merged.scales.ui ?? 1,
      code: merged.scales.code ?? 1,
    },
    materials: merged.materials as Record<SurfaceRole, Material>,
    cornerCharacter: merged.cornerCharacter,
    cornerShape: merged.cornerShape,
    composerRadiusPx:
      merged.cornerShape === 'square' ? 0 : merged.composerRadiusPx,
    motion: merged.motion,
    motionTempo: merged.motionTempo,
    composerLineBudget: merged.composerLineBudget,
    backgroundFieldPreset: merged.backgroundFieldPreset,
    backgroundFields: merged.backgroundFields,
    unitCssPx: merged.unitCssPx,
    minMainCssPx: merged.minMainCssPx,
    minInspectorCssPx: merged.minInspectorCssPx,
    maxInspectorCssPx: merged.maxInspectorCssPx,
    inspectorFraction: merged.inspectorFraction,
    trackGapPx,
    groupGapPx,
    sectionGapPx,
    proseTargetContrast: merged.proseTargetContrast,
    glassAlpha: merged.glassAlpha,
    typeRecipes: merged.typeRecipes,
    typographyHierarchy,
    relationships: evaluated,
    origins,
    extensions,
  }
}

/**
 * Removes an override key cleanly (including deep nested paths like `typography.roles.draft`
 * or `corners.composerRadiusPx`) so resolution resumes inheriting from its parent rather than
 * inserting `null` or masking future inheritance (CDF-PRO-03, C13-03, V08).
 */
export function resetProfileOverride<const T extends Record<string, unknown>>(
  overrides: T,
  fieldPath: string,
): T {
  const clone = structuredClone(overrides)
  const parts = fieldPath.split('.').filter(Boolean)
  if (parts.length === 0) return clone

  const deleteAt = (obj: Record<string, unknown>, idx: number) => {
    const key = parts[idx]
    if (!key || !(key in obj)) return
    if (idx === parts.length - 1) {
      delete obj[key]
      return
    }
    const child = obj[key]
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      deleteAt(child as Record<string, unknown>, idx + 1)
      if (Object.keys(child as object).length === 0) {
        delete obj[key]
      }
    }
  }

  deleteAt(clone as Record<string, unknown>, 0)
  return clone
}

export type ProfileImportReceipt = {
  accepted: boolean
  migratedFromSchema: string
  originalPayloadJson: string
  profileId?: string
  profileRevision?: string
  preservedUnknownExtensions: string[]
  warnings?: string[]
  conflictWithExistingRevision?: string
  rejectedReason?: string
  importedAtIso: string
}

const FORBIDDEN_IMPORT_KEYS = [
  'executableCode',
  'grants',
  'credentials',
  'providers',
  'script',
  'fontUrls',
  'remoteFonts',
  'fontSrc',
] as const

function containsNetworkFontUrl(value: unknown): boolean {
  if (typeof value === 'string') {
    return /^https?:\/\/.*\.(woff2?|ttf|otf|eot)(\?|$)/i.test(value.trim()) ||
      /@font-face[\s\S]*url\(\s*['"]?https?:/i.test(value)
  }
  if (Array.isArray(value)) return value.some(containsNetworkFontUrl)
  if (value && typeof value === 'object') {
    return Object.values(value).some(containsNetworkFontUrl)
  }
  return false
}

/**
 * Validates and imports a portable CDF 1.2 / 1.3 profile or legacy v1 appearance payload
 * while preserving unknown optional extensions and rejecting code/grant injection, arbitrary
 * remote font URLs, missing parents, revision collisions, unknown required capabilities, or
 * newer required engine versions without corrupting active settings (C13-04, V08, V09).
 */
export function importCdfProfilePayload(
  rawJson: string,
  registry: Readonly<Record<string, CdfProfileRecord>> = BUILTIN_CDF_PROFILES,
  options: { allowRevisionOverwrite?: boolean } = {},
): {
  receipt: ProfileImportReceipt
  profile?: CdfProfileRecord
} {
  const now = new Date().toISOString()
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch (error) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: 'invalid-json',
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason:
          error instanceof Error ? error.message : 'Malformed JSON payload.',
        importedAtIso: now,
      },
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: 'unknown',
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason: 'Profile payload must be a JSON object.',
        importedAtIso: now,
      },
    }
  }

  const obj = parsed as Record<string, unknown>

  for (const forbidden of FORBIDDEN_IMPORT_KEYS) {
    if (forbidden in obj) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema ?? 'unknown'),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: `Forbidden authority, code, or remote-font field "${forbidden}" in profile import.`,
          importedAtIso: now,
        },
      }
    }
  }

  if (containsNetworkFontUrl(obj)) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema ?? 'unknown'),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason:
          'Imported profiles cannot fetch arbitrary remote font URLs.',
        importedAtIso: now,
      },
    }
  }

  // Legacy v1 appearance document migration path (CDF-PRO-05, CDF12-A07).
  if (obj.version === 1 && ('preset' in obj || 'overrides' in obj)) {
    const preset = obj.preset === 'expressive' ? 'expressive' : 'calm'
    const parentId =
      preset === 'expressive' ? 'theorem-expressive-v12' : 'theorem-calm-v12'
    const parent = registry[parentId] ?? BUILTIN_CDF_PROFILES['compat-current']
    const overrides =
      obj.overrides && typeof obj.overrides === 'object'
        ? (obj.overrides as Record<string, unknown>)
        : {}
    const values: CdfProfileValues = {}
    if (typeof overrides.density === 'string') {
      if (
        overrides.density === 'compact' ||
        overrides.density === 'comfortable' ||
        overrides.density === 'touch'
      ) {
        values.density = overrides.density
      }
    }
    if (overrides.scales && typeof overrides.scales === 'object') {
      values.scales = overrides.scales as CdfProfileValues['scales']
    }
    if (overrides.materials && typeof overrides.materials === 'object') {
      values.materials = overrides.materials as CdfProfileValues['materials']
    }
    const migrated: CdfProfileRecord = {
      schema: CDF_PROFILE_SCHEMA,
      id: `migrated-v1-${preset}`,
      revision: '1.2.0-migrated',
      label: `Migrated v1 (${preset})`,
      description: 'Migrated from Theorem Appearance v1 export.',
      parentId: parent.id,
      parentRevision: parent.revision,
      values,
      relationships: parent.relationships,
    }
    if (registry[migrated.id] && !options.allowRevisionOverwrite) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: 'theorem-appearance/v1',
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          importedAtIso: now,
          rejectedReason: 'This legacy style has already been imported.',
        },
      }
    }
    return {
      profile: migrated,
      receipt: {
        accepted: true,
        migratedFromSchema: 'theorem-appearance/v1',
        originalPayloadJson: rawJson,
        profileId: migrated.id,
        profileRevision: migrated.revision,
        preservedUnknownExtensions: [],
        importedAtIso: now,
      },
    }
  }

  if (
    obj.schema !== CDF_PROFILE_SCHEMA &&
    obj.schema !== CDF_PROFILE_SCHEMA_V13
  ) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema ?? 'unknown'),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason: `Unsupported profile schema "${String(obj.schema)}".`,
        importedAtIso: now,
      },
    }
  }

  if (
    typeof obj.id !== 'string' ||
    !obj.id.trim() ||
    typeof obj.revision !== 'string' ||
    !obj.revision.trim()
  ) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason: 'Profile requires non-empty string "id" and "revision".',
        importedAtIso: now,
      },
    }
  }

  // Validate required engine version (`C13-04`: newer engine refused cleanly).
  if (typeof obj.minEngineVersion === 'string') {
    if (compareSemver(obj.minEngineVersion, CDF_ENGINE_VERSION) > 0) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: `Profile requires CDF engine >= ${obj.minEngineVersion} (current engine is ${CDF_ENGINE_VERSION}).`,
          importedAtIso: now,
        },
      }
    }
  }

  // Validate required capabilities (`C13-04`: unknown required capability refused cleanly).
  if (Array.isArray(obj.requiredCapabilities)) {
    const missingCap = obj.requiredCapabilities.find(
      (c) => typeof c !== 'string' || !SUPPORTED_CDF_CAPABILITIES.has(c),
    )
    if (missingCap !== undefined) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: `Profile requires unsupported capability "${String(missingCap)}".`,
          importedAtIso: now,
        },
      }
    }
  }

  if (
    (obj.parentId !== undefined || obj.parentRevision !== undefined) &&
    (typeof obj.parentId !== 'string' ||
      !obj.parentId.trim() ||
      typeof obj.parentRevision !== 'string' ||
      !obj.parentRevision.trim())
  ) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason:
          'A profile must supply both a nonblank parent identity and a pinned revision, or omit both.',
        importedAtIso: now,
      },
    }
  }

  if (obj.relationships !== undefined && !Array.isArray(obj.relationships)) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason: 'Invalid profile relationships.',
        importedAtIso: now,
      },
    }
  }

  if (obj.values !== undefined) {
    if (!obj.values || typeof obj.values !== 'object' || Array.isArray(obj.values)) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: 'Invalid profile values.',
          importedAtIso: now,
        },
      }
    }
    const vals = obj.values as Record<string, unknown>
    if (
      vals.density !== undefined &&
      vals.density !== 'compact' &&
      vals.density !== 'comfortable' &&
      vals.density !== 'touch'
    ) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: 'Invalid profile values.',
          importedAtIso: now,
        },
      }
    }
    if (
      vals.motion !== undefined &&
      vals.motion !== 'system' &&
      vals.motion !== 'reduced' &&
      vals.motion !== 'off'
    ) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: 'Invalid profile values.',
          importedAtIso: now,
        },
      }
    }
  }

  // Even matching revisions may contain different personal settings.
  const existing = registry[obj.id]
  if (
    existing &&
    (obj.id in BUILTIN_CDF_PROFILES || !options.allowRevisionOverwrite)
  ) {
    if (obj.id in BUILTIN_CDF_PROFILES) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          conflictWithExistingRevision: existing.revision,
          rejectedReason: `Cannot overwrite built-in profile "${obj.id}" (revision "${existing.revision}") with "${obj.revision}". Duplicate under a personal ID instead.`,
          importedAtIso: now,
        },
      }
    }
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        conflictWithExistingRevision: existing.revision,
        rejectedReason: `Profile "${obj.id}" already exists at revision "${existing.revision}" (incoming "${obj.revision}"). Confirm rederive/replace or import as a duplicate.`,
        importedAtIso: now,
      },
    }
  }

  const knownKeys = new Set([
    'schema',
    'id',
    'revision',
    'label',
    'description',
    'parentId',
    'parentRevision',
    'minEngineVersion',
    'requiredCapabilities',
    'values',
    'relationships',
    'extensions',
  ])
  const extraExtensions: Record<string, unknown> =
    obj.extensions && typeof obj.extensions === 'object'
      ? { ...(obj.extensions as Record<string, unknown>) }
      : {}
  for (const [k, v] of Object.entries(obj)) {
    if (!knownKeys.has(k)) extraExtensions[k] = v
  }

  const candidate: CdfProfileRecord = {
    schema: obj.schema,
    id: obj.id,
    revision: obj.revision,
    label: typeof obj.label === 'string' ? obj.label : obj.id,
    description: typeof obj.description === 'string' ? obj.description : '',
    parentId: typeof obj.parentId === 'string' ? obj.parentId : undefined,
    parentRevision:
      typeof obj.parentRevision === 'string' ? obj.parentRevision : undefined,
    minEngineVersion:
      typeof obj.minEngineVersion === 'string'
        ? obj.minEngineVersion
        : undefined,
    requiredCapabilities: Array.isArray(obj.requiredCapabilities)
      ? (obj.requiredCapabilities as string[])
      : undefined,
    values:
      obj.values && typeof obj.values === 'object'
        ? (obj.values as CdfProfileValues)
        : {},
    relationships: Array.isArray(obj.relationships)
      ? (obj.relationships as CdfRelationship[])
      : [],
    extensions: extraExtensions,
  }

  const warnings: string[] = []
  // Dry-run full resolution + relationship validation before accepting activation!
  try {
    const check = resolveCdfProfile({
      profileId: candidate.id,
      registry: { ...registry, [candidate.id]: candidate },
    })
    for (const family of new Set(
      Object.values(check.typographyHierarchy.leaves).map(
        (leaf) => leaf.effectiveFamily,
      ),
    )) {
      if (!inspectFontCapability(family).known)
        warnings.push(
          `“${family}” is not bundled. A fallback will be used if it is unavailable on this device.`,
        )
    }
    if (!check.relationships.canActivate) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: Object.keys(extraExtensions),
          rejectedReason: check.relationships.diagnostics
            .map((d) => d.message)
            .join(' '),
          importedAtIso: now,
        },
      }
    }
  } catch (error) {
    return {
      receipt: {
        accepted: false,
        migratedFromSchema: String(obj.schema),
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: Object.keys(extraExtensions),
        rejectedReason:
          error instanceof Error ? error.message : 'Profile resolution failed.',
        importedAtIso: now,
      },
    }
  }

  return {
    profile: candidate,
    receipt: {
      accepted: true,
      migratedFromSchema: String(obj.schema),
      originalPayloadJson: rawJson,
      profileId: candidate.id,
      warnings,
      profileRevision: candidate.revision,
      preservedUnknownExtensions: Object.keys(extraExtensions),
      importedAtIso: now,
    },
  }
}

export type ProfileRederiveDiffEntry = {
  field: string
  before: unknown
  after: unknown
}

/**
 * Computes a human-readable diff between two resolved profiles so a rederive or
 * full-profile replacement action can show exact property changes up front (C13-03, C13-04).
 */
export function computeResolvedProfileDiff(
  before: ResolvedCdfProfile,
  after: ResolvedCdfProfile,
): ProfileRederiveDiffEntry[] {
  const diffs: ProfileRederiveDiffEntry[] = []
  const check = (field: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      diffs.push({ field, before: a, after: b })
    }
  }
  check('palette', before.palette, after.palette)
  check('density', before.density, after.density)
  check('cornerShape', before.cornerShape, after.cornerShape)
  check('composerRadiusPx', before.composerRadiusPx, after.composerRadiusPx)
  check('motion', before.motion, after.motion)
  check('motionTempo', before.motionTempo, after.motionTempo)
  check(
    'composerLineBudget',
    before.composerLineBudget,
    after.composerLineBudget,
  )
  check(
    'backgroundFieldPreset',
    before.backgroundFieldPreset,
    after.backgroundFieldPreset,
  )
  check(
    'proseTargetContrast',
    before.proseTargetContrast,
    after.proseTargetContrast,
  )
  check('scales.content', before.scales.content, after.scales.content)
  check('scales.ui', before.scales.ui, after.scales.ui)
  check('scales.code', before.scales.code, after.scales.code)
  for (const role of SURFACE_ROLES) {
    check(`materials.${role}`, before.materials[role], after.materials[role])
  }
  for (const parent of ['main', 'human', 'code'] as const) {
    check(
      `typography.${parent}`,
      before.typographyHierarchy.parentFamilies[parent],
      after.typographyHierarchy.parentFamilies[parent],
    )
  }
  return diffs
}

/**
 * Exports a portable versioned CDF 1.3 bundle containing both pinned-parent source semantics,
 * flattened portable fallback values, asset identities, both modes, and the resolved snapshot (C13-04).
 */
export function exportPortableCdfProfileBundle(params: {
  profile: CdfProfileRecord
  resolved: ResolvedCdfProfile
  format: 'profile-only' | 'palette-only' | 'full-backup'
  customPalette?: unknown
  personal?: {
    preset: string
    overrides: unknown
    customProfiles: Record<string, CdfProfileRecord>
  }
  mode?: 'light' | 'dark' | 'system'
}) {
  const { profile, resolved, format, customPalette, mode } = params
  if (format === 'full-backup' && !params.personal)
    throw new Error('Missing personal settings for full backup')
  const replacesDescription =
    format === 'palette-only'
      ? 'Replaces only the color palette (leaves fonts, materials, corners, motion, density and geometry untouched).'
      : format === 'profile-only'
        ? 'Imports and selects this design profile without overwriting unrelated device preferences.'
        : 'Full appearance backup: replaces preset, profile selection, personal overrides, custom palette and display mode.'

  return {
    bundleSchema: 'theorem.cdf-export-bundle/1.3',
    format,
    replacesDescription,
    exportedAtIso: new Date().toISOString(),
    engineVersion: CDF_ENGINE_VERSION,
    profile: format === 'palette-only' ? undefined : profile,
    flattenedPortableValues:
      format === 'palette-only'
        ? undefined
        : {
            palette: resolved.palette,
            density: resolved.density,
            scales: resolved.scales,
            materials: resolved.materials,
            cornerShape: resolved.cornerShape,
            composerRadiusPx: resolved.composerRadiusPx,
            motion: resolved.motion,
            motionTempo: resolved.motionTempo,
            composerLineBudget: resolved.composerLineBudget,
            backgroundFieldPreset: resolved.backgroundFieldPreset,
            backgroundFields: resolved.backgroundFields,
            proseTargetContrast: resolved.proseTargetContrast,
            typographyParents: resolved.typographyHierarchy.parentFamilies,
          },
    palette:
      format === 'palette-only' || format === 'full-backup'
        ? { selected: resolved.palette, customPalette }
        : undefined,
    personal: format === 'full-backup' ? params.personal : undefined,
    mode: format === 'full-backup' ? (mode ?? 'system') : undefined,
    fontAssetIdentities: Object.values(
      resolved.typographyHierarchy.parentFamilies,
    ).map((family) => ({
      family,
      embeddedBinaryIncluded: false,
    })),
    resolvedSnapshotDigest: {
      profileId: resolved.profileId,
      profileRevision: resolved.profileRevision,
      lineage: resolved.lineage,
    },
  }
}
