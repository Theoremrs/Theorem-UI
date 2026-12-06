// SOURCING: zustand (the set of open editors, as notes-tools keeps the tools) and prosemirror-state plugin views, which report each editor's creation, document changes and destruction
import type { EditorState } from '@milkdown/kit/prose/state'
import { Plugin } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { create } from 'zustand'
import { foldKey } from './folding'

/** Every open note editor; `version` moves when one appears, goes, or its document changes. */
export const useEditorViews = create<{
  views: ReadonlySet<EditorView>
  version: number
}>()(() => ({ views: new Set(), version: 0 }))

const touch = (change?: (views: Set<EditorView>) => void) =>
  useEditorViews.setState(({ views, version }) => {
    const next = new Set(views)
    change?.(next)
    return { views: next, version: version + 1 }
  })

/** The workspace pane an editor sits in, from the `data-note-pane` wrapper the pane renders. */
export const paneOfView = (view: EditorView) =>
  view.dom.closest<HTMLElement>('[data-note-pane]')?.dataset.notePane

/** The editor in the pane `paneId`. */
export const viewOfPane = (
  views: ReadonlySet<EditorView>,
  paneId: string | undefined,
) =>
  paneId ? [...views].find((view) => paneOfView(view) === paneId) : undefined

/** The editor in `paneId`, re-read whenever editors or documents change. */
export function useEditorView(paneId: string | undefined) {
  useEditorViews((s) => s.version)
  return viewOfPane(useEditorViews.getState().views, paneId)
}

/** Reports an editor to `useEditorViews` for as long as it lives. */
export const trackViews = () =>
  new Plugin({
    view: (view) => {
      touch((views) => views.add(view))
      return {
        update: (_view: EditorView, previous: EditorState) => {
          if (
            !previous.doc.eq(view.state.doc) ||
            previous.selection !== view.state.selection ||
            foldKey.getState(previous) !== foldKey.getState(view.state)
          )
            touch()
        },
        destroy: () => touch((views) => views.delete(view)),
      }
    },
  })
