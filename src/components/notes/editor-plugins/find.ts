// SOURCING: prosemirror-search (the highlighting plugin, the query and its find and replace commands; chosen through the sourcing gate for NP-SEARCH-04); the match count and the per-pane find state are what the bar needs on top
import {
  SearchQuery,
  findNext,
  findPrev,
  replaceAll,
  replaceNext,
  search,
  setSearchState,
} from 'prosemirror-search'
import type { EditorState } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { create } from 'zustand'

export { search }

export type FindOptions = {
  caseSensitive: boolean
  regexp: boolean
}

/** Which pane's find bar is open, and whether it replaces too. */
export const useFindBar = create<{
  paneId: string | undefined
  replace: boolean
  show: (paneId: string, replace: boolean) => void
  hide: () => void
}>()((set) => ({
  paneId: undefined,
  replace: false,
  show: (paneId, replace) => set({ paneId, replace }),
  hide: () => set({ paneId: undefined }),
}))

export const queryOf = (text: string, replace: string, options: FindOptions) =>
  new SearchQuery({
    search: text,
    replace,
    caseSensitive: options.caseSensitive,
    regexp: options.regexp,
  })

/** Highlights the query's matches in the editor; an empty query clears them. */
export function setQuery(view: EditorView, query: SearchQuery) {
  view.dispatch(setSearchState(view.state.tr, query))
}

/** How many matches the query has in the document. */
export function countMatches(state: EditorState, query: SearchQuery) {
  if (!query.valid) return 0
  let count = 0
  let from = 0
  for (;;) {
    const found = query.findNext(state, from)
    if (!found || count >= 9999) return count
    count += 1
    from = found.to
  }
}

/** Find next, previous, replace one and replace all, as one transaction each; Replace all is one change, so one revision. */
export const find = {
  next: (view: EditorView) => findNext(view.state, view.dispatch, view),
  previous: (view: EditorView) => findPrev(view.state, view.dispatch, view),
  replaceOne: (view: EditorView) =>
    replaceNext(view.state, view.dispatch, view),
  replaceAll: (view: EditorView) => replaceAll(view.state, view.dispatch, view),
}
