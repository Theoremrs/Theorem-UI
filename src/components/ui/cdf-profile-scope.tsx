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
  /** The scope's CSS custom properties, for overlays portaled out of its subtree. */
  style: CSSProperties
  dataAttributes: Record<string, string>
}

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
  return useContext(CdfProfileScopeContext)?.style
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
  if (!scoped) return NO_SCOPE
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
    if (
      !profileId &&
      !workspaceOverrides &&
      !instanceOverrides &&
      !effSurfaceFamily &&
      !effInstanceId &&
      effWorkspaceId === activeWorkspaceId
    ) {
      return rootAppearance
    }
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
    profileId,
    workspaceOverrides,
    instanceOverrides,
    effWorkspaceId,
    effSurfaceFamily,
    effSurfaceFamilyLabel,
    effInstanceId,
    activeWorkspaceId,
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
    if (effWorkspaceId) dataAttributes['data-cdf-workspace-id'] = effWorkspaceId
    if (effSurfaceFamily)
      dataAttributes['data-cdf-surface-family'] = effSurfaceFamily
    if (effInstanceId) dataAttributes['data-cdf-instance-id'] = effInstanceId

    return {
      appearance: resolvedAppearance,
      profile,
      workspaceId: effWorkspaceId,
      surfaceFamily: effSurfaceFamily,
      surfaceFamilyLabel: effSurfaceFamilyLabel,
      instanceId: effInstanceId,
      style: baseStyle,
      dataAttributes,
    }
  }, [
    profile,
    font,
    resolvedAppearance,
    effWorkspaceId,
    effSurfaceFamily,
    effSurfaceFamilyLabel,
    effInstanceId,
  ])

  const wrapperStyle = useMemo<CSSProperties | undefined>(() => {
    if (!enabled) return asContents ? { display: 'contents' } : undefined
    return asContents ? { display: 'contents', ...scope.style } : scope.style
  }, [enabled, asContents, scope.style])

  return (
    <CdfProfileScopeContext.Provider value={enabled ? scope : parent}>
      <ScopedAppearanceContext.Provider
        value={enabled ? (resolvedAppearance ?? rootAppearance) : rootAppearance}
      >
        <div
          {...(enabled ? scope.dataAttributes : {})}
          style={wrapperStyle}
          className={className}
        >
          {children}
        </div>
      </ScopedAppearanceContext.Provider>
    </CdfProfileScopeContext.Provider>
  )
}
