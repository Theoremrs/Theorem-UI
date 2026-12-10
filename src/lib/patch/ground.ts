// SOURCING: zustand (the element the shell offers for the ground), the Spaces route's
// search. The node canvas's ground runs under the whole sheet, so the navigation and
// the chat box sit on it as glass and no row of chrome stands above it. The shell
// owns the sheet and the canvas owns the ground, so they meet here: the shell says
// where the ground can be drawn, and whatever draws a canvas draws it there.
import { create } from 'zustand'
import { parseScope } from '@/lib/theorem/sessions'
import type { SpacesSearch } from '@/routes/_chat/spaces'

/** The sheet's layer for the ground, when the shell offers one. */
export const useGroundHost = create<{ host: HTMLElement | null }>(() => ({
  host: null,
}))

/** A ref for the shell's ground layer. */
export function setGroundHost(host: HTMLElement | null) {
  useGroundHost.setState({ host })
}

/** The ruling's spacing in canvas units: a fine line, and a heavier one every fifth. */
export const GROUND_MINOR = 24
export const GROUND_MAJOR = GROUND_MINOR * 5

/**
 * Whether Spaces, with this search, shows the node canvas or its start screen. A
 * saved session graph and an earlier spatial board keep their own ground and their
 * own top row. The order is the workbench's: a canvas wins over the others.
 */
export function showsNetworkGround(search: SpacesSearch): boolean {
  if (search.patch) return true
  return !(search.view || parseScope(search.sessions) || search.canvas)
}
