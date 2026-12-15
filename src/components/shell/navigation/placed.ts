// SOURCING: React context: what the compositor shares with the controls and modules it draws.
import { createContext, useContext } from 'react'
import type { ModuleInstance } from '@/lib/navigation/registry'

/** Where the panel is placed: what hiding it means there (fold the dock's column, close the drawer). */
export type NavHost = { hide: () => void }
export const NavHostContext = createContext<NavHost | null>(null)

export type Placed = {
  id: string
  label: string
  /** The person's arrangement, or the application's default. */
  placed: readonly ModuleInstance[]
  customized: boolean
  change: (next: readonly ModuleInstance[]) => void
  restore: () => void
}
export const PlacedContext = createContext<Placed | null>(null)

/** The composition being drawn, and how to change its arrangement. */
export function usePlaced() {
  const placed = useContext(PlacedContext)
  if (!placed) throw new Error('Rendered outside a navigation panel')
  return placed
}

/** A header or module icon button on the navigation grid. */
export const NAV_ICON_BUTTON =
  'flex size-(--nav-action) shrink-0 items-center justify-center rounded-(--nav-radius) text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-pressed:text-ink data-popup-open:bg-hover'
