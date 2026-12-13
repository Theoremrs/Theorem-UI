// SOURCING: delegates filter/sort serialization directly to @nteract/sift's
// `engineStateToExplorerState` and `predicateToEnglish` so filter semantics stay
// owned by Sift in one place. Loaded only inside the lazy Sift explorer chunk.
import {
  engineStateToExplorerState,
  predicateToEnglish,
} from '@nteract/sift'
import type {
  ExplorerState,
  FilterPredicate,
  TableEngineState,
} from '@nteract/sift'

export type SiftStateSummary = {
  activeFilterCount: number
  filteredCount: number
  totalCount: number
  filterSummary: string | null
  sortSummary: string | null
  predicates: Array<FilterPredicate>
  explorerState: ExplorerState
}

/** Project Sift's live engine state into a compact summary for host chrome. */
export function summarizeSiftState(state: TableEngineState): SiftStateSummary {
  const explorerState = engineStateToExplorerState(state)
  const predicates = explorerState.filters
  const filterSummary =
    predicates.length > 0
      ? predicates.map(predicateToEnglish).join(' · ')
      : null
  const firstSort = explorerState.sort[0]
  const sortSummary = firstSort
    ? `${firstSort.column} ${firstSort.direction === 'asc' ? '↑' : '↓'}`
    : null

  return {
    activeFilterCount: predicates.length,
    filteredCount: state.filteredCount,
    totalCount: state.totalCount,
    filterSummary,
    sortSummary,
    predicates,
    explorerState,
  }
}
