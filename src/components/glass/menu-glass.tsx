// SOURCING: glass/liquid-glass (useLiquidGlass, the renderer the composer and the navigation panel run), the surface materials from lib/appearance, and a React context so the menus a surface opens follow it through their portals; a callback ref because Base UI and Floating UI mount a popup only while it is open, after the menu's own component has mounted.
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react'
import type { ReactNode, RefObject } from 'react'
import { useLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { useSurfaceMaterial } from '@/lib/appearance'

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
 * A menu a surface opens wears that surface's glass: while the surface is
 * glass, the popup is a liquid pane in the shared glass tone, with what lies
 * behind showing through its thinned body as it does through the surface's
 * (styles.css glass-menu). Without `surface` it follows the nearest
 * MenuGlass, and stays as it is outside one. Pass `attach` as the ref of the
 * element that paints the popup's box and add `className` to it.
 */
export function useMenuGlass(
  surface?: MenuGlassSurface,
  anchor?: RefObject<HTMLElement | null>,
) {
  const nearest = useContext(MenuGlassContext)
  const owner = surface ?? nearest
  // Every role has a material; an unowned menu asks for one it then ignores.
  const material = useSurfaceMaterial(owner ?? 'popover')
  const liquid =
    owner !== undefined && (material === 'liquid' || material === 'glass')
  const [node, setNode] = useState<HTMLElement | null>(null)
  const ref = useMemo(() => ({ current: node }), [node])
  // A portal cannot inherit the float host's material through DOM ancestry.
  // Resolve the actual opening control, not a global "current composer".
  useLayoutEffect(() => {
    const trigger = anchor?.current
    if (!liquid || !node || !trigger) return
    const update = () => {
      const host = trigger.closest<HTMLElement>(
        '[data-composer-float], [data-navigation-float]',
      )
      if (host) {
        node.setAttribute('data-glass-backdrop', 'live-backdrop')
        node.setAttribute(
          'data-stage-tone',
          host.dataset.stageTone === 'dark' ||
            host.dataset.stageTone === 'light'
            ? host.dataset.stageTone
            : document.documentElement.classList.contains('dark')
              ? 'dark'
              : 'light',
        )
      } else {
        node.removeAttribute('data-glass-backdrop')
        node.removeAttribute('data-stage-tone')
      }
      // Observe the current ancestors again after reparenting the composer.
      observer.disconnect()
      for (
        let parent: HTMLElement | null = trigger;
        parent;
        parent = parent.parentElement
      ) {
        observer.observe(parent, {
          attributes: true,
          attributeFilter: ['data-stage-tone', 'class'],
          childList: true,
        })
      }
    }
    const observer = new MutationObserver(update)
    update()
    return () => {
      observer.disconnect()
      node.removeAttribute('data-glass-backdrop')
      node.removeAttribute('data-stage-tone')
    }
  }, [anchor, liquid, node])
  useLiquidGlass(ref, liquid)
  return {
    attach: setNode,
    className: liquid ? 'surface-liquid glass-menu' : undefined,
  }
}
