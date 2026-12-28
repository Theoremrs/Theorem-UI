// SOURCING: @tanstack/react-router (the Spaces search), the shell's mode. Whether the
// sheet is the node canvas's ground just now (lib/patch/ground), read from the route so
// the sheet changes with the navigation and not a moment after the canvas has loaded.
import { useSearch } from '@tanstack/react-router'
import { showsNetworkGround } from '@/lib/patch/ground'
import type { SpacesSearch } from '@/routes/_chat/spaces'
import { useShellMode } from './shell-mode'

export function useOnNetworkGround(): boolean {
  const spaces = useShellMode() === 'spaces'
  const network = useSearch({
    strict: false,
    select: (search) => showsNetworkGround(search as SpacesSearch),
  })
  return spaces && network
}
