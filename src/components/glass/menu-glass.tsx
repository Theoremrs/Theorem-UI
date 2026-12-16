// SOURCING: glass/liquid-glass (useLiquidGlass, the renderer the composer and the navigation panel run), the surface materials from lib/appearance, surface-optical-veil (useSurfaceOpticalVeil for managed 2D spatial contrast protection on portaled popups), and a React context so the menus a surface opens follow it through their portals; a callback ref because Base UI and Floating UI mount a popup only while it is open, after the menu's own component has mounted.
import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useSurfaceOpticalVeil } from '@/components/appearance/surface-optical-veil'
import { useLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { useScopedCdfIdentity } from '@/components/ui/cdf-profile-scope'
import { useAppearance, useSurfaceMaterial } from '@/lib/appearance'
import type { SurfaceRole } from '@/lib/appearance-policy'

/** The surfaces whose menus wear their glass. */
export type MenuGlassSurface = 'composer' | 'navigation'

const MenuGlassContext = createContext<MenuGlassSurface | undefined>(undefined)

/**
 * The menus opened from inside `children` (coss MenuPopup reads this) wear
 * `surface`'s glass while that surface is glass.
 */
export function MenuGlass({
  surface,
  children,
}: {
  surface: MenuGlassSurface
  children: ReactNode
}) {
  return <MenuGlassContext value={surface}>{children}</MenuGlassContext>
}

/**
 * A menu or popover wears the effective material for its surface role:
 * when `overrides.materials.popover` is explicitly customized, popovers honor
 * that choice directly; otherwise they follow the nearest owning `MenuGlass`
 * surface (or `'popover'` when unowned). Distinct painting paths (C13-06,
 * C13-08): `'liquid'` runs WebGL refraction + 2D optical veil, `'glass'` runs
 * frosted CSS + 2D optical veil, `'paper'` runs textured paper, `'flat'` stays
 * opaque.
 */
export function useMenuGlass(surface?: MenuGlassSurface) {
  const nearest = useContext(MenuGlassContext)
  const owner = surface ?? nearest
  const scopeCtx = useScopedCdfIdentity()
  const popoverExplicit = useAppearance((s) => {
    const sc = s.overrides.scopedOverrides
    const inst = scopeCtx.instanceId
      ? sc?.instances?.[scopeCtx.instanceId]?.materials?.popover
      : undefined
    const fam = scopeCtx.surfaceFamily
      ? sc?.surfaceFamilies?.[scopeCtx.surfaceFamily]?.materials?.popover
      : sc?.surfaceFamilies?.popover?.materials?.popover
    const wsKey = scopeCtx.workspaceId || s.activeWorkspaceId || undefined
    const ws = wsKey
      ? sc?.workspaces?.[wsKey]?.materials?.popover
      : undefined
    return inst ?? fam ?? ws ?? s.overrides.materials?.popover
  })
  const effectiveRole: SurfaceRole =
    popoverExplicit !== undefined ? 'popover' : (owner ?? 'popover')
  const material = useSurfaceMaterial(effectiveRole)

  const liquid = material === 'liquid'
  const frostedGlass = material === 'glass'
  const paper = material === 'paper'

  const [node, setNode] = useState<HTMLElement | null>(null)
  const ref = useMemo(() => ({ current: node }), [node])

  useLiquidGlass(ref, liquid)
  useSurfaceOpticalVeil(ref, material, { surfaceRole: effectiveRole })

  return {
    attach: setNode,
    material,
    className: liquid
      ? 'surface-liquid glass-menu'
      : frostedGlass
        ? 'surface-glass glass-menu'
        : paper
          ? 'surface-paper'
          : undefined,
  }
}
