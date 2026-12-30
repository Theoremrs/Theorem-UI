// SOURCING: dockview-core panel parameters (a panel's params travel in the serialized layout, so they are the
// pane's view state: what is folded), written through the workspace store's api.
//
// What a pane remembers about the note it shows that is not in the note: which headings are folded. It is
// kept with the pane's layout, so it comes back with the workspace after a reload, as it did before.
import { saveLayout, useNotesWorkspace } from '../notes-workspace-state'

/** The folds a pane remembers: the note they belong to and the headings folded in it. */
export interface PaneFolds {
  readonly document: string
  readonly headings: readonly string[]
}

const panelOf = (paneId: string) =>
  useNotesWorkspace.getState().api?.getPanel(paneId)

/** What is folded in pane `paneId`, as its view state remembers; nothing when it remembers nothing. */
export function foldsOfPane(paneId: string): PaneFolds | undefined {
  const folds = panelOf(paneId)?.params?.folds as Partial<PaneFolds> | undefined
  if (typeof folds?.document !== 'string' || !Array.isArray(folds.headings)) return undefined
  return {
    document: folds.document,
    headings: folds.headings.filter((id): id is string => typeof id === 'string'),
  }
}

/** Keeps the pane's folds with its layout; false when they were already what is kept (or there is no pane). */
export function keepFolds(paneId: string, folds: PaneFolds): boolean {
  const panel = panelOf(paneId)
  const api = useNotesWorkspace.getState().api
  if (!panel || !api) return false
  const kept = foldsOfPane(paneId)
  if (
    kept?.document === folds.document &&
    kept.headings.length === folds.headings.length &&
    kept.headings.every((id) => folds.headings.includes(id))
  ) {
    return false
  }
  panel.api.updateParameters({ folds })
  saveLayout(api)
  return true
}
