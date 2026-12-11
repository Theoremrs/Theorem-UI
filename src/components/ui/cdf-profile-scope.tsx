// SOURCING: CDF 1.2 §3 & §8 (CDF12-R06, CDF12-R30, CDF12-A09).
// Propagates effective CDF 1.2 profile scope across nested containers and portaled
// overlays (menus, popovers, dialogs, detached panels) so a portal never falls back
// to an unscoped document-root default when a local profile override is active.

import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useAppearance } from '@/lib/appearance'
import { resolveCdfProfile } from '@/lib/cdf/profiles'
import type { CdfProfileValues, ResolvedCdfProfile } from '@/lib/cdf/profiles'
import { resolveTypeRecipe } from '@/lib/cdf/typography'

const CdfProfileScopeContext = createContext<ResolvedCdfProfile | null>(null)

export function useScopedCdfProfile(): ResolvedCdfProfile {
  const scoped = useContext(CdfProfileScopeContext)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  return scoped ?? rootProfile
}

export function cdfScopeVariables(profile: ResolvedCdfProfile): CSSProperties {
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
  for (const [role, recipe] of Object.entries(profile.typeRecipes)) {
    const metrics = resolveTypeRecipe(recipe, { scales: profile.scales })
    const key = `--recipe-${role.replace('.', '-')}`
    vars[key] =
      `${metrics.weight} ${metrics.fontSizeRem}rem / ${metrics.lineHeightRatio} ${metrics.fontFamilyCss}`
  }
  return vars as CSSProperties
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

  const style = useMemo(() => cdfScopeVariables(resolved), [resolved])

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
