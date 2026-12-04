// SOURCING: dockview-core panel parameters (a panel's params travel in the serialized layout, so they are the pane's view state: what is folded, whether it is pinned), written through the workspace store's api
import type { EditorView } from '@milkdown/kit/prose/view'
import { useEffect, useRef } from 'react'
import { useEditorView } from '../editor-plugins/editor-views'
import { foldKey, foldedIn, setFolds } from '../editor-plugins/folding'
import { saveLayout, useNotesWorkspace } from '../notes-workspace-state'

const panelOf = (paneId: string) =>
  useNotesWorkspace.getState().api?.getPanel(paneId)

/** What is folded in pane `paneId`, as its view state remembers. */
export const foldsOfPane = (paneId: string): string[] => {
  const folds = panelOf(paneId)?.params?.folds
  return Array.isArray(folds) ? folds.filter((k) => typeof k === 'string') : []
}

/** Keeps the pane's folds with its layout; false when they were already what is kept. */
export function keepFolds(paneId: string, folds: string[]) {
  const panel = panelOf(paneId)
  const api = useNotesWorkspace.getState().api
  if (!panel || !api) return false
  const kept = foldsOfPane(paneId)
  if (kept.length === folds.length && kept.every((k) => folds.includes(k)))
    return false
  panel.api.updateParameters({ folds })
  saveLayout(api)
  return true
}

/** Restores a pane's folds when its editor appears, and keeps them as they change. */
export function useFoldMemory(paneId: string) {
  const view = useEditorView(paneId)
  const restored = useRef<EditorView | undefined>(undefined)
  useEffect(() => {
    if (!view) return
    if (restored.current !== view) {
      restored.current = view
      const saved = foldsOfPane(paneId)
      if (saved.length)
        view.dispatch(view.state.tr.setMeta(foldKey, setFolds(saved)))
      return
    }
    keepFolds(paneId, [...foldedIn(view.state)])
  })
}
