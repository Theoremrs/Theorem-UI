// SOURCING: zustand (the element the shell offers for the ground), the Spaces route's
// search, and CADrs's ground grid for how the ruling is stepped (netrondev/cadrs,
// crates/cadrs_app/src/ground_grid.rs, MIT or Apache-2.0: the rule, written again here). The node canvas's ground runs under the whole sheet, so the navigation and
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

/** The least distance between two lines of the ruling on screen, in pixels. */
export const GROUND_SPACING = 28
/** A heavier line on every tenth line. */
export const GROUND_MAJOR_EVERY = 10

/**
 * The ruling's step in canvas units at `zoom`: 1, 2 or 5 times a power of ten, the
 * smallest whose lines are at least GROUND_SPACING apart on screen. The ruling stays
 * the same density at any zoom, as a CAD viewport's ground does (the rule is CADrs's
 * `step_for`), where a fixed step crowds when zoomed out and empties when zoomed in.
 */
export function groundStep(zoom: number): number {
  const want = GROUND_SPACING / Math.min(Math.max(zoom, 1e-4), 1e4)
  const decade = 10 ** Math.floor(Math.log10(want))
  for (const times of [1, 2, 5])
    if (times * decade >= want * 0.9999) return times * decade
  return 10 * decade
}

/**
 * Whether Spaces, with this search, shows the node canvas or its start screen. A
 * saved session graph and an earlier spatial board keep their own ground and their
 * own top row. The order is the workbench's: a canvas wins over the others.
 */
export function showsNetworkGround(search: SpacesSearch): boolean {
  if (search.patch) return true
  return !(search.view || parseScope(search.sessions) || search.canvas)
}
