import { useCallback } from 'react'
import { useScopedAppearance } from '@/lib/appearance'
import {
  buildSuperellipseBoxSvgPath,
  resolveEffectiveCornerGeometry,
} from '@/lib/cdf/color-material'

/** Popups mount after their owner, so measure the mounted node, not its trigger. */
export function useSmallContour(role: 'control' | 'popover') {
  const recipe = useScopedAppearance().corners.resolvedRoles[role]
  return useCallback(
    (el: HTMLElement | null) => {
      if (!el) return
      el.dataset.cdfContour = role
      el.dataset.cornerShape = recipe.shape
      const native =
        typeof CSS !== 'undefined' && CSS.supports?.('corner-shape', 'squircle')
      const clip =
        recipe.shape === 'squircle' && (!native || recipe.exponent !== 4)
      const paint = () => {
        const w = el.offsetWidth
        const h = el.offsetHeight
        if (!w || !h) return
        const r = resolveEffectiveCornerGeometry(w, h, recipe).effectiveRadiiPx
        const radii = [r.topLeft, r.topRight, r.bottomRight, r.bottomLeft]
        el.dataset.effectiveRadii = radii.join(' ')
        el.style.setProperty(
          '--cdf-radii',
          radii.map((v) => v + 'px').join(' '),
        )
        if (clip)
          el.style.setProperty(
            '--cdf-clip',
            `path("${buildSuperellipseBoxSvgPath(w, h, recipe, 0, 16)}")`,
          )
      }
      const observer =
        (clip || recipe.perCorner) && typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(paint)
          : null
      if (observer) {
        paint()
        observer.observe(el)
      }
      return () => {
        observer?.disconnect()
        delete el.dataset.cdfContour
        delete el.dataset.effectiveRadii
        delete el.dataset.cornerShape
        el.style.removeProperty('--cdf-radii')
        el.style.removeProperty('--cdf-clip')
      }
    },
    [role, recipe],
  )
}
