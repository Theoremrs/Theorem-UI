// SOURCING: none — the query-generation rule of the Application SDK's DataGrid contract ("a stale page must not replace results for a newer query") as one small owner for any paged data query; no upstream models it. Search Everywhere (./everywhere) uses the same generation rule per provider.

export interface PageRequest {
  /** What the query asks for: filter, sort, anything the fetch needs. Opaque here. */
  descriptor: unknown
  generation: number
  /** The continuation the previous page of this same generation gave; absent for the first page. */
  cursor?: string
  signal: AbortSignal
}

export interface PageAnswer<TRow> {
  rows: TRow[]
  /** Opaque continuation for the same generation; absent on the last page. */
  next?: string
}

export interface PagedQueryState<TRow> {
  descriptor: unknown
  generation: number
  rows: TRow[]
  loading: boolean
  /** True once a page without a continuation has arrived. */
  complete: boolean
  /** The current generation's own failure; rows already read stay. */
  error?: string
}

export interface PagedQuery<TRow> {
  /** Starts a new query: the previous one is cancelled and its pages, whenever they arrive, are dropped. */
  run: (descriptor: unknown) => Promise<void>
  /** Reads the next page of the current query; nothing when it is complete or loading. */
  more: () => Promise<void>
  state: () => PagedQueryState<TRow>
  subscribe: (listener: (state: PagedQueryState<TRow>) => void) => () => void
  /** Pages that arrived for a query that was no longer the current one. */
  dropped: () => number
}

export function createPagedQuery<TRow>(
  fetchPage: (request: PageRequest) => Promise<PageAnswer<TRow>>,
): PagedQuery<TRow> {
  let state: PagedQueryState<TRow> = {
    descriptor: undefined,
    generation: 0,
    rows: [],
    loading: false,
    complete: false,
  }
  let cursor: string | undefined
  let controller = new AbortController()
  let dropped = 0
  const listeners = new Set<(state: PagedQueryState<TRow>) => void>()

  const publish = (next: PagedQueryState<TRow>) => {
    state = next
    for (const listener of [...listeners]) listener(state)
  }

  async function read(generation: number, append: boolean) {
    const { signal } = controller
    publish({ ...state, loading: true, error: undefined })
    let answer: PageAnswer<TRow>
    try {
      answer = await fetchPage({
        descriptor: state.descriptor,
        generation,
        ...(cursor !== undefined ? { cursor } : {}),
        signal,
      })
    } catch (error) {
      if (generation !== state.generation) {
        dropped += 1
        return
      }
      publish({
        ...state,
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }
    if (generation !== state.generation) {
      dropped += 1
      return
    }
    cursor = answer.next
    publish({
      ...state,
      rows: append ? [...state.rows, ...answer.rows] : answer.rows,
      loading: false,
      complete: answer.next === undefined,
    })
  }

  return {
    async run(descriptor) {
      controller.abort()
      controller = new AbortController()
      cursor = undefined
      const generation = state.generation + 1
      publish({
        descriptor,
        generation,
        rows: [],
        loading: true,
        complete: false,
      })
      await read(generation, false)
    },
    async more() {
      if (state.loading || state.complete || state.generation === 0) return
      await read(state.generation, true)
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    dropped: () => dropped,
  }
}
