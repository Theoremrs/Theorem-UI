// SOURCING: none — the selection semantics a bulk action or export states (DATA-03): the exact ids
// a person picked, or every authorized match of a saved query as the owner runs it. A list's loaded
// rows are never either of those by accident.

/** What a bulk action or export acts on. */
export type ViewSelection =
  /** Exactly these ids, whatever else matches. */
  | { kind: 'ids'; ids: readonly string[] }
  /**
   * Every match the owner finds for this query when it runs the action, under
   * the caller's current permissions: not the rows loaded here.
   */
  | {
      kind: 'query'
      viewId: string
      revision: string | number
      query: unknown
      /** The owner's count when this was chosen; it may change before it runs. */
      total?: number
    }

/** How many items a list has loaded, and how many the owner says match. */
export type LoadedExtent = {
  loaded: number
  /** The owner's total for the query; absent when it does not say. */
  total?: number
  /** More pages wait at the owner. */
  more: boolean
}

const items = (count: number) => `${count} ${count === 1 ? 'item' : 'items'}`

/** The selection in one sentence: what an action on it will touch, and what it will not. */
export function describeSelection(
  selection: ViewSelection,
  extent?: LoadedExtent,
): string {
  if (selection.kind === 'query')
    return selection.total === undefined
      ? 'Every item this view matches when the action runs, as the server finds them, including any not loaded here.'
      : `Every item this view matches when the action runs: ${items(selection.total)} now, as the server finds them, including any not loaded here.`
  const picked = selection.ids.length
  const matching = extent?.total
  return matching !== undefined && matching > picked
    ? `Applies to the ${items(picked)} selected, not to all ${matching} that match.`
    : `Applies to the ${items(picked)} selected.`
}

/**
 * What a list says of its rows: a loaded page is not the whole result. Sorting
 * and grouping are the server's, over every match, so the rows shown are its
 * first ones in its order.
 */
export function describeExtent(extent: LoadedExtent): string | undefined {
  if (!extent.more) return undefined
  return extent.total === undefined
    ? `Showing the first ${extent.loaded}; more load as you scroll.`
    : `Showing ${extent.loaded} of ${extent.total}; more load as you scroll. Order and groups are the server's, over all ${extent.total}.`
}
