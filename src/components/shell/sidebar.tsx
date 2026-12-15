// SOURCING: coss sidebar (the panel's provider and frame), the navigation compositor and catalog (./navigation, lib/navigation), and the shell's mode and files state. Which composition shows is the shell's selection by route; how any composition draws is the compositor's (SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D4).
import type { ReactNode } from 'react'
import { Sidebar, SidebarProvider } from '@/components/coss/sidebar'
import { useNavigationCatalog } from '@/lib/navigation/registry'
import { navigatorMode, useShellMode } from './modes'
import { installNavigation } from './navigation/contributions'
import { NavigationPanel } from './navigation/compositor'
import { useShell } from './shell-state'

export { ProjectSwitcher } from './project-switcher'

installNavigation()

/**
 * The navigator beside the rail: the active application's composition, or
 * the files when the rail's Files control reveals them. A composition that
 * keeps itself mounted (Chat) stays behind the others, so its search, scroll
 * and open branches survive a switch.
 */
export function ContextPanel({
  sections,
  footer,
}: { sections?: ReactNode; footer?: ReactNode } = {}) {
  const mode = useShellMode()
  const filesShown = useShell((s) => s.filesShown)
  const active = filesShown ? 'files' : navigatorMode(mode)
  const compositions = useNavigationCatalog((s) => s.compositions)
  const drawn = compositions
    .filter((composition) => composition.keepMounted || composition.id === active)
    .map((composition) => composition.id)
  if (!drawn.includes(active)) drawn.push(active)
  return (
    <SidebarProvider
      data-appearance-recipe="ui.label"
      className="appearance-navigation on-sheet h-full min-h-0"
    >
      <Sidebar collapsible="none" className="w-full bg-transparent">
        {drawn.map((id) => (
          <NavigationPanel key={id} id={id} hidden={id !== active} />
        ))}
        {sections}
        {footer}
      </Sidebar>
    </SidebarProvider>
  )
}
