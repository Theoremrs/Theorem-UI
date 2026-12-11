// SOURCING: CDF 1.2 §3 & §8 (CDF12-R06, CDF12-R30, CDF12-A09).
// Propagates effective CDF 1.2 profile scope across nested containers and portaled
// overlays (menus, popovers, dialogs, detached panels) so a portal never falls back
// to an unscoped document-root default when a local profile override is active.

import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { textRecipeProperties, useAppearance } from '@/lib/appearance'
import { resolveCdfProfile } from '@/lib/cdf/profiles'
import type { CdfProfileValues, ResolvedCdfProfile } from '@/lib/cdf/profiles'

const CdfProfileScopeContext = createContext<ResolvedCdfProfile | null>(null)

export function useScopedCdfProfile(): ResolvedCdfProfile {
  const scoped = useContext(CdfProfileScopeContext)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  return scoped ?? rootProfile
}

/**
 * The scope's variables for a portaled overlay, which renders outside the scope's DOM
 * subtree and would otherwise read the document root's values. Undefined outside a scope,
 * so overlays there keep inheriting the root (CDF12-R30).
 */
export function useCdfPortalScopeStyle(): CSSProperties | undefined {
  const scoped = useContext(CdfProfileScopeContext)
  const font = useAppearance((s) => s.appearance.font)
  return useMemo(
    () => (scoped ? cdfScopeVariables(scoped, font) : undefined),
    [scoped, font],
  )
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
  }
  // The owner's recipes, declared again so they pick up this scope's scales.
  return { ...vars, ...textRecipeProperties(font) } as CSSProperties
}

export function CdfProfileScope({
  profileId,
  instanceOverrides,
  resolved: explicitResolved,
  className,
  children,
}: {
  profileId?: string
  instanceOverrides?: CdfProfileValues
  resolved?: ResolvedCdfProfile
  className?: string
  children: ReactNode
}) {
  const customProfiles = useAppearance((s) => s.customProfiles)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  const font = useAppearance((s) => s.appearance.font)

  const resolved = useMemo(() => {
    if (explicitResolved) return explicitResolved
    if (!profileId && !instanceOverrides) return rootProfile
    return resolveCdfProfile({
      profileId: profileId ?? rootProfile.profileId,
      registry: customProfiles,
      instanceOverrides,
    })
  }, [
    explicitResolved,
    profileId,
    instanceOverrides,
    customProfiles,
    rootProfile,
  ])

  const style = useMemo(() => cdfScopeVariables(resolved, font), [resolved, font])

  return (
    <CdfProfileScopeContext.Provider value={resolved}>
      <div
        data-cdf-scope=""
        data-cdf-profile={resolved.profileId}
        data-cdf-profile-revision={resolved.profileRevision}
        data-density={resolved.density}
        style={style}
        className={className}
      >
        {children}
      </div>
    </CdfProfileScopeContext.Provider>
  )
}
