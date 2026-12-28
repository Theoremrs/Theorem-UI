// SOURCING: CDF 1.2 §3 & §8 + CDF 1.3 §3 (C13-03; CDF12-R06, CDF12-R30, CDF12-A09).
// Propagates effective CDF 1.3 profile & appearance scope (`All workspaces`, `This workspace`,
// `All matching surfaces`, `This view`) across nested containers and portaled overlays (menus,
// popovers, dialogs, detached panels) so a local surface or portal always resolves its exact
// workspace, surface-family, and instance overrides.

import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  ScopedAppearanceContext,
  appearanceScopeDataAttributes,
  appearanceScopeProperties,
  resolveAppearance,
  textRecipeProperties,
  useAppearance,
  useScopedAppearance,
} from '@/lib/appearance'
import type { ResolvedAppearance } from '@/lib/appearance'
import { withCoarseDensityReceipt } from '@/lib/cdf/profiles'
import type { CdfProfileValues, ResolvedCdfProfile } from '@/lib/cdf/profiles'

type CdfScope = {
  appearance: ResolvedAppearance | null
  profile: ResolvedCdfProfile
  workspaceId?: string
  surfaceFamily?: string
  surfaceFamilyLabel?: string
  instanceId?: string
  /**
   * True when this scope and every scope above it add nothing to the root appearance
   * (no explicit appearance, profile or overrides, and no scoped patch for its
   * workspace, family or view). It then writes no variables and no `data-cdf-scope`, so
   * the subtree inherits the document root and portaled overlays need no scope.
   */
  inert: boolean
  /** The scope's CSS custom properties, for overlays portaled out of its subtree. */
  style: CSSProperties
  dataAttributes: Record<string, string>
  /** What the wrapper element carries: every scope attribute, or only the identity when inert. */
  wrapperAttributes: Record<string, string>
}

const EMPTY_STYLE: CSSProperties = Object.freeze({})
const EMPTY_ATTRIBUTES: Record<string, string> = Object.freeze({})
const CONTENTS_STYLE: CSSProperties = Object.freeze({ display: 'contents' })

const CdfProfileScopeContext = createContext<CdfScope | null>(null)

export { useScopedAppearance }

export function useScopedCdfProfile(): ResolvedCdfProfile {
  const scoped = useContext(CdfProfileScopeContext)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  return scoped?.profile ?? rootProfile
}

export function useScopedCdfIdentity(): {
  workspaceId: string
  surfaceFamily?: string
  surfaceFamilyLabel?: string
  instanceId?: string
} {
  const scoped = useContext(CdfProfileScopeContext)
  const activeWorkspaceId = useAppearance((s) => s.activeWorkspaceId)
  return {
    workspaceId: scoped?.workspaceId ?? activeWorkspaceId,
    surfaceFamily: scoped?.surfaceFamily,
    surfaceFamilyLabel: scoped?.surfaceFamilyLabel,
    instanceId: scoped?.instanceId,
  }
}

/**
 * The scope's variables for a portaled overlay, which renders outside the scope's DOM
 * subtree and would otherwise read the document root's values. Undefined outside a scope,
 * so overlays there keep inheriting the root (CDF12-R30).
 */
export function useCdfPortalScopeStyle(): CSSProperties | undefined {
  const scoped = useContext(CdfProfileScopeContext)
  return scoped && !scoped.inert ? scoped.style : undefined
}

export function mergeCdfPortalStyle<State = unknown>(
  scopeStyle: CSSProperties | undefined,
  style:
    | CSSProperties
    | ((state: State) => CSSProperties | undefined)
    | undefined,
): CSSProperties | ((state: State) => CSSProperties) | undefined {
  if (!scopeStyle) {
    return style as
      | CSSProperties
      | ((state: State) => CSSProperties)
      | undefined
  }
  if (typeof style === 'function') {
    return (state: State) => ({ ...scopeStyle, ...(style(state) ?? {}) })
  }
  return style ? { ...scopeStyle, ...style } : scopeStyle
}

const NO_SCOPE = { dataAttributes: {}, scopeStyle: undefined } as const

/**
 * The scope's profile identity, revision, density and custom properties for a portaled
 * popup (`Dialog`, `Popover`, `Select`, `Menu`, `Tooltip`, `Combobox`, `Autocomplete`,
 * `CommandPalette`, `Sheet`, `Drawer`, `Toast`). Outside a scope it is one constant empty
 * result and reads no store: the popup inherits the document root like everything else.
 */
export function useCdfPortalAttributes(): {
  dataAttributes: Record<string, string>
  scopeStyle: CSSProperties | undefined
} {
  const scoped = useContext(CdfProfileScopeContext)
  if (!scoped || scoped.inert) return NO_SCOPE
  return { dataAttributes: scoped.dataAttributes, scopeStyle: scoped.style }
}

export function cdfScopeVariables(
  profile: ResolvedCdfProfile,
  font: Parameters<typeof textRecipeProperties>[0],
  appearance?: ResolvedAppearance | null,
): CSSProperties {
  if (appearance) {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(appearanceScopeProperties(appearance))) {
      if (v !== undefined && v !== '') out[k] = v
    }
    return out as CSSProperties
  }
  const vars: Record<string, string> = {
    '--cdf-unit': `${profile.unitCssPx}px`,
    '--cdf-track-gap': `${profile.trackGapPx}px`,
    '--cdf-group-gap': `${profile.groupGapPx}px`,
    '--cdf-section-gap': `${profile.sectionGapPx}px`,
    '--cdf-min-main': `${profile.minMainCssPx}px`,
    '--cdf-min-inspector': `${profile.minInspectorCssPx}px`,
    '--cdf-max-inspector': `${profile.maxInspectorCssPx}px`,
    '--cdf-inspector-fraction': `${profile.inspectorFraction}`,
    '--appearance-scale-content': `${profile.scales.content}`,
    '--appearance-scale-ui': `${profile.scales.ui}`,
    '--appearance-scale-code': `${profile.scales.code}`,
    '--appearance-radius-composer': `${profile.composerRadiusPx}px`,
    '--composer-radius': `${profile.composerRadiusPx}px`,
  }
  return { ...vars, ...textRecipeProperties(font, profile) } as CSSProperties
}

/** A scoped patch that sets nothing (a reset can leave `{ corners: {} }` behind). */
function patchSetsNothing(patch: unknown): boolean {
  if (patch === undefined || patch === null) return true
  if (typeof patch !== 'object' || Array.isArray(patch)) return false
  return Object.values(patch).every(patchSetsNothing)
}

function workspacePatchesMatch(a: unknown, b: unknown): boolean {
  return a === b || (patchSetsNothing(a) && patchSetsNothing(b))
}

export function CdfProfileScope({
  workspaceId,
  surfaceFamily,
  surfaceFamilyLabel,
  instanceId,
  profileId,
  enabled = true,
  appearance: explicitAppearance,
  workspaceOverrides,
  instanceOverrides,
  resolved: explicitResolved,
  asContents = false,
  className,
  children,
}: {
  workspaceId?: string
  surfaceFamily?: string
  surfaceFamilyLabel?: string
  instanceId?: string
  profileId?: string
  enabled?: boolean
  appearance?: ResolvedAppearance
  workspaceOverrides?: CdfProfileValues
  instanceOverrides?: CdfProfileValues
  resolved?: ResolvedCdfProfile
  asContents?: boolean
  className?: string
  children: ReactNode
}) {
  const parent = useContext(CdfProfileScopeContext)
  const parentAppearance = useContext(ScopedAppearanceContext)
  const preset = useAppearance((s) => s.preset)
  const overrides = useAppearance((s) => s.overrides)
  const customProfiles = useAppearance((s) => s.customProfiles)
  const environment = useAppearance((s) => s.environment)
  const coarsePointer = useAppearance((s) => s.coarsePointer)
  const safeMode = useAppearance((s) => s.safeMode)
  const activeWorkspaceId = useAppearance((s) => s.activeWorkspaceId)
  const rootAppearance = useAppearance((s) => s.appearance)

  const effWorkspaceId = workspaceId ?? parent?.workspaceId ?? activeWorkspaceId
  const effSurfaceFamily = surfaceFamily ?? parent?.surfaceFamily
  const effSurfaceFamilyLabel =
    surfaceFamilyLabel ?? parent?.surfaceFamilyLabel
  const effInstanceId = instanceId ?? parent?.instanceId

  // Whether this scope's own layers resolve to exactly what the root already shows:
  // nothing explicit, and no scoped patch for its family or view, and the same
  // workspace patch (by reference) as the active workspace the root was resolved with.
  // Safe mode ignores every scoped patch, as `resolveAppearance` does.
  const scoped = overrides.scopedOverrides
  const layersMatchRoot =
    !explicitAppearance &&
    !explicitResolved &&
    !profileId &&
    !workspaceOverrides &&
    !instanceOverrides &&
    (safeMode ||
      (patchSetsNothing(
        effSurfaceFamily ? scoped?.surfaceFamilies?.[effSurfaceFamily] : undefined,
      ) &&
        patchSetsNothing(
          effInstanceId ? scoped?.instances?.[effInstanceId] : undefined,
        ) &&
        workspacePatchesMatch(
          effWorkspaceId ? scoped?.workspaces?.[effWorkspaceId] : undefined,
          activeWorkspaceId ? scoped?.workspaces?.[activeWorkspaceId] : undefined,
        )))
  // A scope whose layers match the root but sits under one that adds something is not
  // inert: it emits the full root values so the parent's variables do not leak into it.
  const inert = layersMatchRoot && (!parent || parent.inert)

  const resolvedAppearance = useMemo<ResolvedAppearance | null>(() => {
    if (explicitAppearance) {
      const cdfProfile = withCoarseDensityReceipt(
        explicitAppearance.cdfProfile,
        coarsePointer,
      )
      return cdfProfile === explicitAppearance.cdfProfile
        ? explicitAppearance
        : { ...explicitAppearance, cdfProfile }
    }
    if (explicitResolved) return null
    if (layersMatchRoot) return rootAppearance
    const next = resolveAppearance({ preset, overrides }, customProfiles, {
      environment,
      coarsePointer,
      safeMode,
      workspaceId: effWorkspaceId,
      surfaceFamily: effSurfaceFamily,
      surfaceFamilyLabel: effSurfaceFamilyLabel,
      instanceId: effInstanceId,
      profileIdOverride: profileId,
      workspaceOverrides,
      instanceOverrides,
    })
    return next
  }, [
    explicitAppearance,
    explicitResolved,
    layersMatchRoot,
    profileId,
    workspaceOverrides,
    instanceOverrides,
    effWorkspaceId,
    effSurfaceFamily,
    effSurfaceFamilyLabel,
    effInstanceId,
    rootAppearance,
    preset,
    overrides,
    customProfiles,
    environment,
    coarsePointer,
    safeMode,
  ])

  const profile = useMemo(() => {
    if (explicitResolved) {
      return withCoarseDensityReceipt(explicitResolved, coarsePointer)
    }
    return resolvedAppearance?.cdfProfile ?? rootAppearance.cdfProfile
  }, [explicitResolved, coarsePointer, resolvedAppearance, rootAppearance])

  const font = resolvedAppearance?.font ?? rootAppearance.font

  const scope = useMemo<CdfScope>(() => {
    const identity: Record<string, string> = {}
    if (effWorkspaceId) identity['data-cdf-workspace-id'] = effWorkspaceId
    if (effSurfaceFamily) identity['data-cdf-surface-family'] = effSurfaceFamily
    if (effInstanceId) identity['data-cdf-instance-id'] = effInstanceId
    if (inert) {
      return {
        appearance: null,
        profile,
        workspaceId: effWorkspaceId,
        surfaceFamily: effSurfaceFamily,
        surfaceFamilyLabel: effSurfaceFamilyLabel,
        instanceId: effInstanceId,
        inert: true,
        style: EMPTY_STYLE,
        dataAttributes: EMPTY_ATTRIBUTES,
        wrapperAttributes: identity,
      }
    }
    const baseStyle = cdfScopeVariables(profile, font, resolvedAppearance)
    const dataAttributes: Record<string, string> = resolvedAppearance
      ? appearanceScopeDataAttributes(resolvedAppearance)
      : {
          'data-cdf-profile': profile.profileId,
          'data-cdf-profile-revision': profile.profileRevision,
          'data-density': profile.density,
          'data-corner-shape': profile.cornerShape,
        }
    dataAttributes['data-cdf-scope'] = ''
    Object.assign(dataAttributes, identity)

    return {
      appearance: resolvedAppearance,
      profile,
      workspaceId: effWorkspaceId,
      surfaceFamily: effSurfaceFamily,
      surfaceFamilyLabel: effSurfaceFamilyLabel,
      instanceId: effInstanceId,
      inert: false,
      style: baseStyle,
      dataAttributes,
      wrapperAttributes: dataAttributes,
    }
  }, [
    inert,
    profile,
    font,
    resolvedAppearance,
    effWorkspaceId,
    effSurfaceFamily,
    effSurfaceFamilyLabel,
    effInstanceId,
  ])

  const wrapperStyle = useMemo<CSSProperties | undefined>(() => {
    if (!enabled || scope.inert) return asContents ? CONTENTS_STYLE : undefined
    return asContents ? { display: 'contents', ...scope.style } : scope.style
  }, [enabled, asContents, scope.inert, scope.style])

  // One element tree whether or not the scope adds anything: an override turning on or
  // off changes attributes and variables only, so the children keep their state.
  return (
    <CdfProfileScopeContext.Provider value={enabled ? scope : parent}>
      <ScopedAppearanceContext.Provider
        value={
          enabled
            ? (resolvedAppearance ?? rootAppearance)
            : (parentAppearance ?? rootAppearance)
        }
      >
        <div
          {...(enabled ? scope.wrapperAttributes : undefined)}
          style={wrapperStyle}
          className={className}
        >
          {children}
        </div>
      </ScopedAppearanceContext.Provider>
    </CdfProfileScopeContext.Provider>
  )
}
