// SOURCING: CDF 1.2 §3 (CDF12-R06..08, CDF12-R26, CDF12-R30, CDF12-R32; CDF-PRO-01..06).
// Versioned design profiles, pinned single-parent ancestry, 7-layer precedence resolution,
// independent dimensions, reversible preview/commit/cancel, and migration receipts.

import type { Material, Palette, SurfaceRole } from '../appearance-policy'
import { z } from 'zod'
import { MATERIALS, PALETTES, SURFACE_ROLES } from '../appearance-policy'
import type { CornerCurveKind } from './color-material'
import { BUILTIN_MATERIAL_RECIPES } from './color-material'
import type {
  CdfEvaluationResult,
  CdfRelationship,
  CdfTypedValue,
} from './relationships'
import { evaluateRelationships } from './relationships'
import type { CompleteTypeRecipe } from './typography'
import {
  CDF12_CANDIDATE_TYPE_RECIPES,
  CDF12_FIXTURE_TYPE_RECIPES,
  COMPAT_CURRENT_TYPE_RECIPES,
} from './typography'

export const CDF_PROFILE_SCHEMA = 'theorem.cdf-profile/1' as const

export type CdfDensity = 'compact' | 'comfortable' | 'touch'

export type CdfProfileLayer =
  | 'compat-defaults'
  | 'profile-ancestry'
  | 'workspace-override'
  | 'application-override'
  | 'instance-override'
  | 'personal-preference'
  | 'environment-adaptation'

export type CdfProfileValues = {
  palette?: Palette | 'custom'
  density?: CdfDensity
  scales?: Partial<{ content: number; ui: number; code: number }>
  materials?: Partial<Record<SurfaceRole, Material>>
  cornerCharacter?: CornerCurveKind
  motion?: 'system' | 'reduced'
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
  schema: typeof CDF_PROFILE_SCHEMA
  id: string
  revision: string
  label: string
  description: string
  parentId?: string
  parentRevision?: string
  values: CdfProfileValues
  relationships: readonly CdfRelationship[]
  /** Unknown optional extension keys preserved verbatim for round-trip recovery (CDF12-R32). */
  extensions?: Record<string, unknown>
}

export type CdfEnvironmentCapabilities = {
  prefersReducedMotion?: boolean
  prefersReducedTransparency?: boolean
  forcedColorsActive?: boolean
  coarsePointer?: boolean
  backdropFilterSupported?: boolean
}

export type CdfOriginExplanation = {
  field: string
  requestedValue: unknown
  effectiveValue: unknown
  sourceLayer: CdfProfileLayer
  sourceProfileId: string
  sourceRevision: string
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
  motion: 'system' | 'reduced'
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
      motion: 'system',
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
    label: 'Theorem Calm 1.2',
    description:
      'Quiet opaque workbench with continuous ground, restrained elevation, clear focus, and 7:1 prose contrast target.',
    values: {
      materials: { ...flatMaterials, chart: 'glass' },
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
        ...CDF12_CANDIDATE_TYPE_RECIPES,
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
    label: 'Theorem Expressive 1.2',
    description:
      'Floating functional chrome over content with restrained real-backdrop matte glass for navigation and composer.',
    values: {
      materials: {
        ...flatMaterials,
        canvas: 'paper',
        navigation: 'glass',
        composer: 'glass',
        'user-message': 'paper',
        chart: 'glass',
      },
      glassAlpha: 0.88,
    },
    relationships: buildStandardRhythmRelationships(
      'theorem-expressive-v12',
      '1.2.0-expressive',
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
      'Evaluator specimen profile from acceptance/manifest.json; does not overwrite shipped defaults.',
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
  personalPreferences?: CdfProfileValues
  environment?: CdfEnvironmentCapabilities
  contentWidthCssPx?: number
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
 * Resolves single-parent profile ancestry + 7 precedence layers + environmental
 * accessibility/capability adaptations with full field-by-field origin provenance
 * (CDF12-R06..08, CDF12-A05, CDF12-A09).
 */
export function resolveCdfProfile(
  options: ResolveCdfProfileOptions,
): ResolvedCdfProfile {
  const registry: Readonly<Record<string, CdfProfileRecord>> = {
    ...options.registry,
    ...BUILTIN_CDF_PROFILES,
  }
  const target = Object.hasOwn(registry, options.profileId)
    ? registry[options.profileId]
    : undefined
  if (!target) {
    throw new Error(`Missing required profile "${options.profileId}".`)
  }

  // Walk single-parent chain from leaf to root, detecting cycles and pinned revision mismatches.
  const chain: CdfProfileRecord[] = []
  const visited = new Set<string>()
  let cursor = target
  for (;;) {
    if (visited.has(cursor.id)) {
      throw new Error(
        `Profile inheritance cycle detected involving "${cursor.id}".`,
      )
    }
    visited.add(cursor.id)
    chain.unshift(cursor)
    if (!cursor.parentId) break
    const parent: CdfProfileRecord | undefined = Object.hasOwn(
      registry,
      cursor.parentId,
    )
      ? registry[cursor.parentId]
      : undefined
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

  // Start at Layer 1: framework compatibility defaults.
  const compat = BUILTIN_CDF_PROFILES['compat-current']
  const origins: Record<string, CdfOriginExplanation> = {}
  const merged: Required<CdfProfileValues> = {
    palette: compat.values.palette ?? 'github-sharp',
    density: compat.values.density ?? 'comfortable',
    scales: { content: 1, ui: 1, code: 1, ...compat.values.scales },
    materials: {
      ...flatMaterials,
      chart: 'glass',
      ...compat.values.materials,
    },
    cornerCharacter: compat.values.cornerCharacter ?? 'continuous-squircle',
    motion: compat.values.motion ?? 'system',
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
    glassAlpha: compat.values.glassAlpha ?? 0.88,
    typeRecipes: { ...compat.values.typeRecipes },
  }

  const recordOrigin = (
    field: string,
    value: unknown,
    layer: CdfProfileLayer,
    profileId: string,
    revision: string,
  ) => {
    origins[field] = {
      field,
      requestedValue: value,
      effectiveValue: value,
      sourceLayer: layer,
      sourceProfileId: profileId,
      sourceRevision: revision,
    }
  }

  for (const key of Object.keys(merged) as Array<keyof CdfProfileValues>) {
    recordOrigin(
      key,
      merged[key],
      'compat-defaults',
      compat.id,
      compat.revision,
    )
  }

  const applyLayer = (
    values: CdfProfileValues | undefined,
    layer: CdfProfileLayer,
    sourceId: string,
    sourceRev: string,
  ) => {
    if (!values) return
    const scalarKeys = [
      'palette',
      'density',
      'cornerCharacter',
      'motion',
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
      if (values[k] !== undefined) {
        ;(merged as Record<string, unknown>)[k] = values[k]
        recordOrigin(k, values[k], layer, sourceId, sourceRev)
      }
    }
    if (values.scales) {
      for (const sk of ['content', 'ui', 'code'] as const) {
        const sv = values.scales[sk]
        if (sv !== undefined) {
          merged.scales[sk] = sv
          recordOrigin(`scales.${sk}`, sv, layer, sourceId, sourceRev)
        }
      }
    }
    if (values.materials) {
      for (const mk of SURFACE_ROLES) {
        const mv = values.materials[mk]
        if (mv !== undefined) {
          merged.materials[mk] = mv
          recordOrigin(`materials.${mk}`, mv, layer, sourceId, sourceRev)
        }
      }
    }
    if (values.typeRecipes) {
      for (const [rk, rv] of Object.entries(values.typeRecipes)) {
        merged.typeRecipes[rk] = rv
        recordOrigin(`typeRecipes.${rk}`, rv, layer, sourceId, sourceRev)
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
    )
    if (node.extensions) Object.assign(extensions, node.extensions)
  }

  // Layers 3–6: workspace -> application -> instance -> personal preference
  applyLayer(
    options.workspaceOverrides,
    'workspace-override',
    'workspace',
    'local',
  )
  applyLayer(
    options.applicationOverrides,
    'application-override',
    'application',
    'local',
  )
  applyLayer(
    options.instanceOverrides,
    'instance-override',
    'instance',
    'local',
  )
  applyLayer(
    options.personalPreferences,
    'personal-preference',
    'personal',
    'local',
  )

  // Layer 7: host/environment accessibility and capability adaptations (explained, never silent!).
  const env = options.environment ?? {}
  if (env.prefersReducedMotion && merged.motion !== 'reduced') {
    const prev = origins.motion
    merged.motion = 'reduced'
    origins.motion = {
      field: 'motion',
      requestedValue: prev?.requestedValue ?? 'system',
      effectiveValue: 'reduced',
      sourceLayer: 'environment-adaptation',
      sourceProfileId: prev?.sourceProfileId ?? target.id,
      sourceRevision: prev?.sourceRevision ?? target.revision,
      adaptationReason: 'Host prefers-reduced-motion is active.',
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
          effectiveValue: 'flat',
          sourceLayer: 'environment-adaptation',
          sourceProfileId: prev?.sourceProfileId ?? target.id,
          sourceRevision: prev?.sourceRevision ?? target.revision,
          adaptationReason: reason,
        }
      }
    }
  }
  if (env.coarsePointer && merged.density === 'comfortable') {
    merged.density = 'touch'
    origins.density = coarseDensityOrigin(target.id, target.revision, origins.density)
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
    motion: merged.motion,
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
    relationships: evaluated,
    origins,
    extensions,
  }
}

/**
 * Removes an override key cleanly so resolution resumes inheriting from its parent
 * rather than inserting `null` (CDF-PRO-03, CDF12-A09).
 */
export function resetProfileOverride<T extends CdfProfileValues>(
  overrides: T,
  fieldPath: string,
): T {
  const clone = structuredClone(overrides)
  const parts = fieldPath.split('.')
  if (parts.length === 1 && parts[0]) {
    delete (clone as Record<string, unknown>)[parts[0]]
    return clone
  }
  if (parts.length === 2 && parts[0] && parts[1]) {
    const [group, key] = parts
    const nested = (clone as Record<string, unknown>)[group]
    if (nested && typeof nested === 'object') {
      delete (nested as Record<string, unknown>)[key]
      if (Object.keys(nested).length === 0) {
        delete (clone as Record<string, unknown>)[group]
      }
    }
  }
  return clone
}

export type ProfileImportReceipt = {
  accepted: boolean
  migratedFromSchema: string
  originalPayloadJson: string
  profileId?: string
  profileRevision?: string
  preservedUnknownExtensions: string[]
  rejectedReason?: string
  importedAtIso: string
}

/**
 * Validates and imports a portable CDF 1.2 profile or legacy v1 appearance payload
 * while preserving the original payload and migration receipt and rejecting code/grant
 * injection or malformed inputs without corrupting the current state (CDF12-R08, R32, A24).
 */
const profileScaleSchema = z.object({
  content: z.number().min(0.75).max(2).optional(),
  ui: z.number().min(0.75).max(2).optional(),
  code: z.number().min(0.75).max(2).optional(),
})
const profileTypeRecipeSchema = z.object({
  role: z.string(),
  // CSS family identifiers or safely quoted installed family names.
  familyStack: z
    .array(
      z
        .string()
        .trim()
        .regex(
          /^(?:(?!inherit$|initial$|unset$|revert$|revert-layer$)[-\p{L}_][\p{L}\p{N}_-]*(?: +[-\p{L}_][\p{L}\p{N}_-]*)*|"[\p{L}\p{N}_ -]*[\p{L}\p{N}][\p{L}\p{N}_ -]*"|'[\p{L}\p{N}_ -]*[\p{L}\p{N}][\p{L}\p{N}_ -]*')$/iu,
        ),
    )
    .nonempty(),
  sizeRem: z.number().positive().max(10),
  lineHeightRatio: z.number().positive().max(10),
  weight: z.number().min(1).max(1000),
  style: z.enum(['normal', 'italic']),
  stretchPercent: z.number().positive().max(200),
  trackingEm: z.number().min(-1).max(1),
  scaleOwner: z.enum(['content', 'ui', 'code']),
  syntheticWeightAllowed: z.literal(false),
  opticalSizing: z.enum(['auto', 'none']),
  variableAxes: z
    .record(z.string().regex(/^[a-zA-Z0-9]{4}$/), z.number())
    .optional(),
  ligatures: z.enum(['standard', 'none']),
  numericVariant: z.enum(['normal', 'tabular-nums', 'slashed-zero']),
  directionPolicy: z.enum(['content-auto', 'ltr']),
  wrapPolicy: z.enum([
    'pretty',
    'balance',
    'nowrap-recoverable',
    'code-preserve',
  ]),
})
const profileLength = z.number().positive().max(4096).optional()
const profileValuesSchema = z.object({
  palette: z.enum([...PALETTES.map(({ value }) => value), 'custom']).optional(),
  density: z.enum(['comfortable', 'compact', 'touch']).optional(),
  scales: profileScaleSchema.optional(),
  materials: z
    .partialRecord(z.enum(SURFACE_ROLES), z.enum(MATERIALS))
    .optional(),
  cornerCharacter: z
    .enum(['circular-rounded', 'continuous-squircle', 'capsule'])
    .optional(),
  motion: z.enum(['system', 'reduced']).optional(),
  unitCssPx: profileLength,
  minMainCssPx: profileLength,
  minInspectorCssPx: profileLength,
  maxInspectorCssPx: profileLength,
  inspectorFraction: z.number().min(0).max(1).optional(),
  trackGapCompactPx: profileLength,
  trackGapComfortablePx: profileLength,
  groupGapCompactPx: profileLength,
  groupGapComfortablePx: profileLength,
  sectionToGroupRatio: profileLength,
  proseTargetContrast: z.number().min(1).max(21).optional(),
  glassAlpha: z.number().min(0).max(1).optional(),
  typeRecipes: z
    .record(z.string().regex(/^[a-z][a-z0-9.-]*$/), profileTypeRecipeSchema)
    .optional(),
})

export function importCdfProfilePayload(
  rawJson: string,
  registry: Readonly<Record<string, CdfProfileRecord>> = BUILTIN_CDF_PROFILES,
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
  const reject = (
    rejectedReason: string,
  ): { receipt: ProfileImportReceipt } => ({
    receipt: {
      accepted: false,
      migratedFromSchema: String(obj.schema ?? 'unknown'),
      originalPayloadJson: rawJson,
      preservedUnknownExtensions: [],
      rejectedReason,
      importedAtIso: now,
    },
  })
  const occupied = (id: string) =>
    Object.hasOwn(registry, id) ||
    Object.hasOwn(BUILTIN_CDF_PROFILES, id) ||
    Object.hasOwn(Object.prototype, id)

  // Security & authority boundary: profile import is never code installation or grant elevation (CDF12-R32).
  for (const forbidden of [
    'executableCode',
    'grants',
    'credentials',
    'providers',
    'script',
  ]) {
    if (forbidden in obj) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: String(obj.schema ?? 'unknown'),
          originalPayloadJson: rawJson,
          preservedUnknownExtensions: [],
          rejectedReason: `Forbidden authority/code field "${forbidden}" in profile import.`,
          importedAtIso: now,
        },
      }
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
    if (occupied(`migrated-v1-${preset}`))
      return reject('A profile already uses this identity.')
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
      const scales = profileScaleSchema.safeParse(overrides.scales)
      if (!scales.success) return reject('Invalid legacy text scales.')
      values.scales = scales.data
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

  if (obj.schema !== CDF_PROFILE_SCHEMA) {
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
        migratedFromSchema: CDF_PROFILE_SCHEMA,
        originalPayloadJson: rawJson,
        preservedUnknownExtensions: [],
        rejectedReason:
          'Profile requires non-empty string "id" and "revision".',
        importedAtIso: now,
      },
    }
  }

  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/.test(obj.id) || occupied(obj.id)) {
    return reject('Invalid or already registered profile identity.')
  }
  if (
    (obj.parentId !== undefined || obj.parentRevision !== undefined) &&
    (typeof obj.parentId !== 'string' ||
      !obj.parentId.trim() ||
      typeof obj.parentRevision !== 'string' ||
      !obj.parentRevision.trim())
  ) {
    return reject(
      'A profile must supply both a nonblank parent identity and a pinned revision, or omit both.',
    )
  }
  const values = profileValuesSchema.safeParse(obj.values ?? {})
  if (!values.success) return reject('Invalid profile values.')
  if (obj.relationships !== undefined && !Array.isArray(obj.relationships)) {
    return reject('Invalid profile relationships.')
  }
  const knownKeys = new Set([
    'schema',
    'id',
    'revision',
    'label',
    'description',
    'parentId',
    'parentRevision',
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
    schema: CDF_PROFILE_SCHEMA,
    id: obj.id,
    revision: obj.revision,
    label: typeof obj.label === 'string' ? obj.label : obj.id,
    description: typeof obj.description === 'string' ? obj.description : '',
    parentId: typeof obj.parentId === 'string' ? obj.parentId : undefined,
    parentRevision:
      typeof obj.parentRevision === 'string' ? obj.parentRevision : undefined,
    values: values.data,
    relationships: Array.isArray(obj.relationships)
      ? (obj.relationships as CdfRelationship[])
      : [],
    extensions: extraExtensions,
  }

  // Dry-run full resolution + relationship validation before accepting activation!
  try {
    const check = resolveCdfProfile({
      profileId: candidate.id,
      registry: { ...registry, [candidate.id]: candidate },
    })
    if (!check.relationships.canActivate) {
      return {
        receipt: {
          accepted: false,
          migratedFromSchema: CDF_PROFILE_SCHEMA,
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
        migratedFromSchema: CDF_PROFILE_SCHEMA,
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
      migratedFromSchema: CDF_PROFILE_SCHEMA,
      originalPayloadJson: rawJson,
      profileId: candidate.id,
      profileRevision: candidate.revision,
      preservedUnknownExtensions: Object.keys(extraExtensions),
      importedAtIso: now,
    },
  }
}
