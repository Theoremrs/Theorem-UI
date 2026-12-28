// SOURCING: zustand + persist. The panel beside a graph or a canvas as a design: an interface like
// any other (./interface.ts), so it is drawn, saved, undone, compared and opened in the
// canvas the same way. All it holds is where the app's own parts stand.
//
// The standard panel is not a design and cannot be changed by one, so it is always
// there to go back to.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { HostRegion } from './contract'
import { addControl, newInterface } from './interface'
import type { StudioInterface } from './interface'

export const REGION_WORDS: Record<HostRegion, string> = {
  'command.bar': 'Commands',
  'selection.inspector': 'Selected node',
  'run.history': 'Runs and results',
  life: 'Life',
  'graph.interface': 'Interface',
}

/**
 * The panels a person can arrange: one for every graph they open, one for every canvas.
 * `id` is the interface it is saved as, and `parts` what a new one starts with.
 */
export const CHROMES = {
  program: { id: 'chrome.program', title: 'Graph panel', parts: ['command.bar', 'selection.inspector', 'run.history'] },
  patch: { id: 'chrome.patch', title: 'Canvas panel', parts: ['command.bar', 'selection.inspector'] },
} as const satisfies Record<string, { id: string; title: string; parts: ReadonlyArray<HostRegion> }>
export type ChromeOf = keyof typeof CHROMES

/** What a new layout starts as: its parts, one under the other. */
export const newChrome = (of: ChromeOf): StudioInterface => {
  const made = newInterface(CHROMES[of].title)
  const [board] = made.design.children
  const bare: StudioInterface = {
    ...made,
    design: { ...made.design, children: [{ ...board!, width: 384, maxWidth: null, padding: 0, gap: 0, children: [] }] },
  }
  return CHROMES[of].parts.reduce<StudioInterface>(placeRegion, bare)
}

export const placeRegion = (held: StudioInterface, region: HostRegion): StudioInterface =>
  addControl(held, { label: REGION_WORDS[region], kind: 'region', target: { kind: 'hostRegion', region } })

/** The parts of the app a design gives a place to. */
export const regionsIn = (held: StudioInterface): ReadonlySet<HostRegion> =>
  new Set(held.controls.flatMap(({ target }) => (target.kind === 'hostRegion' ? [target.region] : [])))

/** Whether the panel beside each is the person's own. */
export const useChromeLayout = create<Record<ChromeOf, boolean>>()(
  persist((): Record<ChromeOf, boolean> => ({ program: false, patch: false }), { name: 'theorem.studio.chrome' }),
)
