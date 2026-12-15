// SOURCING: CDF 1.2 §3 & §8 + CDF 1.3 §3 (C13-03; CDF12-R06, CDF12-R30, CDF12-A09).
// Propagates effective CDF 1.3 profile scope (including personal global/role/surface preferences,
// typography families, corner shape, and Editorcn tokens) across nested containers and portaled
// overlays (menus, popovers, dialogs, detached panels) so a portal never falls back to an unscoped
// default when a local profile or personal override is active.

import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { textRecipeProperties, useAppearance } from '@/lib/appearance'
import { resolveCdfProfile } from '@/lib/cdf/profiles'
import type { CdfProfileValues, ResolvedCdfProfile } from '@/lib/cdf/profiles'

type CdfScope = {
  profile: ResolvedCdfProfile
  /** The scope's variables, for overlays portaled out of its subtree. */
  style: CSSProperties
  dataAttributes: {
    'data-cdf-profile': string
    'data-cdf-profile-revision': string
    'data-density': ResolvedCdfProfile['density']
    'data-corner-shape': ResolvedCdfProfile['cornerShape']
  }
}

const CdfProfileScopeContext = createContext<CdfScope | null>(null)

export function useScopedCdfProfile(): ResolvedCdfProfile {
  const scoped = useContext(CdfProfileScopeContext)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  return scoped?.profile ?? rootProfile
}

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

export function useCdfPortalAttributes(): {
  dataAttributes: Partial<CdfScope['dataAttributes']>
  scopeStyle: CSSProperties | undefined
} {
  const scoped = useContext(CdfProfileScopeContext)
  if (!scoped) return NO_SCOPE
  return { dataAttributes: scoped.dataAttributes, scopeStyle: scoped.style }
}

export function cdfScopeVariables(
  profile: ResolvedCdfProfile,
  font: Parameters<typeof textRecipeProperties>[0],
): CSSProperties {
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
  profileId,
  workspaceOverrides,
  instanceOverrides,
  resolved: explicitResolved,
  className,
  children,
}: {
  profileId?: string
  workspaceOverrides?: CdfProfileValues
  instanceOverrides?: CdfProfileValues
  resolved?: ResolvedCdfProfile
  className?: string
  children: ReactNode
}) {
  const customProfiles = useAppearance((s) => s.customProfiles)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  const environment = useAppearance((s) => s.environment)
  const overrides = useAppearance((s) => s.overrides)
  const font = useAppearance((s) => s.appearance.font)

  const resolved = useMemo(() => {
    if (explicitResolved) return explicitResolved
    if (!profileId && !workspaceOverrides && !instanceOverrides)
      return rootProfile
    return resolveCdfProfile({
      profileId: profileId ?? rootProfile.profileId,
      registry: customProfiles,
      environment,
      workspaceOverrides,
      instanceOverrides,
      personalPreferences: {
        palette: overrides.palette,
        density: overrides.density,
        scales: overrides.scales,
        materials: overrides.materials,
        cornerShape: overrides.corners?.shape,
        composerRadiusPx: overrides.corners?.composerRadiusPx,
        motion: overrides.motionPolicy?.mode ?? overrides.motion,
        motionTempo: overrides.motionPolicy?.tempo,
        typography: overrides.typography,
      },
    })
  }, [
    explicitResolved,
    profileId,
    workspaceOverrides,
    instanceOverrides,
    customProfiles,
    rootProfile,
    environment,
    overrides,
  ])

  const scope = useMemo<CdfScope>(
    () => ({
      profile: resolved,
      style: cdfScopeVariables(resolved, font),
      dataAttributes: {
        'data-cdf-profile': resolved.profileId,
        'data-cdf-profile-revision': resolved.profileRevision,
        'data-density': resolved.density,
        'data-corner-shape': resolved.cornerShape,
      },
    }),
    [resolved, font],
  )
  const { style } = scope

  return (
    <CdfProfileScopeContext.Provider value={scope}>
      <div
        data-cdf-scope=""
        data-cdf-profile={resolved.profileId}
        data-cdf-profile-revision={resolved.profileRevision}
        data-density={resolved.density}
        data-corner-shape={resolved.cornerShape}
        style={style}
        className={className}
      >
        {children}
      </div>
    </CdfProfileScopeContext.Provider>
  )
}
