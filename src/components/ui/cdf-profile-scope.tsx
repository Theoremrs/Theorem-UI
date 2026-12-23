// SOURCING: CDF 1.2 §3 & §8 (CDF12-R06, CDF12-R30, CDF12-A09).
// Propagates effective CDF 1.2 profile scope across nested containers and portaled
// overlays (menus, popovers, dialogs, detached panels) so a portal never falls back
// to an unscoped document-root default when a local profile override is active.

import { createContext, useContext, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  cdfCornerCharacter,
  textRecipeProperties,
  useAppearance,
} from '@/lib/appearance'
import type { ResolvedAppearance } from '@/lib/appearance'
import { paletteTokens } from '../../../scripts/palettes'
import { resolveCdfProfile, withCoarseDensityReceipt } from '@/lib/cdf/profiles'
import type { CdfProfileValues, ResolvedCdfProfile } from '@/lib/cdf/profiles'

type CdfScope = {
  profile: ResolvedCdfProfile
  /** The scope's variables, for overlays portaled out of its subtree. */
  style: CSSProperties
  dataAttributes: {
    'data-cdf-scope': ''
    'data-cdf-profile': string
    'data-cdf-profile-revision': string
    'data-density': ResolvedCdfProfile['density']
    'data-material-popover': ResolvedCdfProfile['materials']['popover']
    'data-appearance-motion': ResolvedCdfProfile['motion']
    'data-cdf-corner': ResolvedCdfProfile['cornerCharacter'] | 'compat'
  }
}

const CdfProfileScopeContext = createContext<CdfScope | null>(null)

export function useScopedCdfProfile(): ResolvedCdfProfile {
  const scoped = useContext(CdfProfileScopeContext)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  return scoped?.profile ?? rootProfile
}

/**
 * The scope's variables for a portaled overlay, which renders outside the scope's DOM
 * subtree and would otherwise read the document root's values. Undefined outside a scope,
 * so overlays there keep inheriting the root (CDF12-R30).
 */
export function useCdfPortalScopeStyle(): CSSProperties | undefined {
  return useContext(CdfProfileScopeContext)?.style
}

export function mergeCdfPortalStyle<TState = unknown>(
  scopeStyle: CSSProperties | undefined,
  style:
    CSSProperties | ((state: TState) => CSSProperties | undefined) | undefined,
): CSSProperties | ((state: TState) => CSSProperties) | undefined {
  if (!scopeStyle) {
    return style as
      CSSProperties | ((state: TState) => CSSProperties) | undefined
  }
  if (typeof style === 'function') {
    return (state: TState) => ({ ...scopeStyle, ...(style(state) ?? {}) })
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
  }
  // The scope's rhythm binds through appearance.css from `--cdf-group-gap`, where touch
  // and coarse-pointer density still win.
  // The owner's recipes, declared again so they pick up this scope's scales and profile recipes.
  return { ...vars, ...textRecipeProperties(font, profile) }
}

export function CdfProfileScope({
  profileId,
  enabled = true,
  appearance,
  instanceOverrides,
  resolved: explicitResolved,
  className,
  children,
}: {
  profileId?: string
  enabled?: boolean
  appearance?: ResolvedAppearance
  instanceOverrides?: CdfProfileValues
  resolved?: ResolvedCdfProfile
  className?: string
  children: ReactNode
}) {
  const customProfiles = useAppearance((s) => s.customProfiles)
  const rootProfile = useAppearance((s) => s.appearance.cdfProfile)
  const coarsePointer = useAppearance((s) => s.coarsePointer)
  const rootFont = useAppearance((s) => s.appearance.font)
  const font = appearance ? appearance.font : rootFont

  const resolved = useMemo(() => {
    if (appearance) return withCoarseDensityReceipt(appearance.cdfProfile, coarsePointer)
    if (explicitResolved) return withCoarseDensityReceipt(explicitResolved, coarsePointer)
    if (!profileId && !instanceOverrides) return rootProfile
    return withCoarseDensityReceipt(
      resolveCdfProfile({
        profileId: profileId ?? rootProfile.profileId,
        registry: customProfiles,
        instanceOverrides,
      }),
      coarsePointer,
    )
  }, [
    appearance,
    explicitResolved,
    profileId,
    instanceOverrides,
    coarsePointer,
    customProfiles,
    rootProfile,
  ])

  const scope = useMemo<CdfScope>(() => {
    const style = cdfScopeVariables(resolved, font)
    const effectivePalette = appearance?.palette ?? resolved.palette
    const palette =
      effectivePalette === 'custom'
        ? appearance?.customPalette
        : paletteTokens(effectivePalette, appearance?.preset !== 'expressive')
    if (palette) {
      for (const [token, light] of Object.entries(palette.light)) {
        const dark = palette.dark[token] ?? light
        Object.assign(style, {
          [`--${token}`]: `light-dark(${light}, ${dark})`,
        })
      }
    }
    Object.assign(style, {
      '--appearance-font-text': font
        ? `${JSON.stringify(font.textFamily)}, var(--font-sans)`
        : 'var(--font-sans)',
      '--appearance-font-mono': font?.codeFamily
        ? `${JSON.stringify(font.codeFamily)}, var(--font-mono)`
        : 'var(--font-mono)',
    })
    return {
      profile: resolved,
      style,
      dataAttributes: {
        'data-cdf-scope': '',
        'data-cdf-profile': resolved.profileId,
        'data-cdf-profile-revision': resolved.profileRevision,
        'data-density': appearance?.density ?? resolved.density,
        'data-material-popover':
          appearance?.materials.popover ?? resolved.materials.popover,
        'data-appearance-motion': appearance?.motion ?? resolved.motion,
        'data-cdf-corner': cdfCornerCharacter(
          resolved,
          appearance?.cdfProfileSelected ?? true,
        ),
      },
    }
  }, [resolved, font, appearance])
  const { style } = scope

  return (
    <CdfProfileScopeContext.Provider value={enabled ? scope : null}>
      <div
        {...(enabled ? scope.dataAttributes : {})}
        style={enabled ? style : undefined}
        className={className}
      >
        {children}
      </div>
    </CdfProfileScopeContext.Provider>
  )
}
