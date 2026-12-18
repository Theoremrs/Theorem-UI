// SOURCING: none — the SDK's Search Everywhere service (SPEC-THEOREM-IDE-0.1 section 6, SPEC-THEOREM-APPLICATION-SDK-0.1 section 10): one orchestrator over the providers the owners contribute (text search ./search, the host's own operation listing, symbols, views). It fans a query out, merges, and keeps no index of its own and no catalogue of commands. OpenIDEA's provider interface (bounded results, typed targets, cancellable noninteractive calls) is the design reference; no code is taken from it.

export interface EverywhereScope {
  /** The workspace the caller searches; the default scope. */
  workspaceId: string
  /** The user deliberately widened the search beyond the workspace. */
  widened?: boolean
}

/**
 * What the canonical capability descriptor declares about an operation's route, or that it
 * declares nothing. Never a reading of the operation's name.
 */
export type OperationEffect =
  /** The descriptor declares the route reads and changes nothing. */
  | 'read'
  /** The descriptor declares a route that changes something. */
  | 'mutating'
  /** The descriptor carries no effect declaration. Nothing is claimed about it. */
  | 'undeclared'

export type EverywhereTarget =
  | {
      type: 'resource'
      workspaceId: string
      resourceId: string
      path?: string
      location?: { line: number; character?: number }
      /** The revision `location` was computed against. */
      revision?: number
    }
  | { type: 'view'; viewId: string }
  /**
   * Evidence outside the workspace a result was computed from: a fetched source, named by the owner's fetch
   * receipt and content hash. It is shown and linked, never opened in the Editor.
   */
  | {
      type: 'source'
      url: string
      fetchReceipt: string
      contentHash: string
      fetchedAtMs: number
    }
  | {
      type: 'operation'
      operation: string
      /**
       * The effect the canonical capability descriptor declares (SPEC-THEOREM-APPLICATION-SDK-0.1
       * §6.1). Only `read` changes nothing; `undeclared` is gated as conservatively as a change,
       * and is never filled in from what the operation is called.
       */
      effect: OperationEffect
      requiresArguments: string[]
      requiresAuthorization: boolean
    }

export interface ProviderResult {
  /** Stable within the provider. */
  key: string
  kind: string
  title: string
  detail?: string
  target: EverywhereTarget
  /** Comparable only with results of the same provider. */
  score: number
}

export interface ProviderRequest {
  query: string
  generation: number
  scope: EverywhereScope
  limit: number
  /** Aborted when a newer query replaces this one or the budget passes. */
  signal: AbortSignal
}

export interface ProviderAnswer {
  results: ProviderResult[]
  /** The provider has more than it returned or is still indexing. */
  partial?: boolean
}

export interface EverywhereProvider {
  /** Stable provider id; also the order key for the merged groups (registration order). */
  id: string
  /** The short category label the picker shows. */
  category: string
  search: (request: ProviderRequest) => Promise<ProviderAnswer>
}

export interface EverywhereItem extends ProviderResult {
  providerId: string
  category: string
}

export interface ProviderStatus {
  id: string
  category: string
  state: 'loading' | 'done' | 'partial' | 'failed' | 'timed_out'
  /** Local and inspectable: set only for this provider. */
  failure?: { reason: string }
  /** Results this provider sent that the caller's scope does not allow. Counted, never shown. */
  withheld: number
}

export interface EverywhereState {
  query: string
  generation: number
  items: EverywhereItem[]
  providers: ProviderStatus[]
  /** Some provider is still working; the picker announces it once, not per streamed item. */
  loading: boolean
  /** The highlighted result; highlighting never does anything. */
  selected?: string
}

export type Preview =
  | { type: 'resource'; text: string }
  | { type: 'view'; viewId: string }
  | Extract<EverywhereTarget, { type: 'source' }>
  | {
      type: 'operation'
      operation: string
      /** The declared effect, carried through as declared: a preview never upgrades or guesses it. */
      effect: OperationEffect
      requiresArguments: string[]
      requiresAuthorization: boolean
      /** A preview is never an execution. */
      executed: false
    }
  | { type: 'unavailable'; reason: string }

export type OpenOutcome =
  | {
      type: 'navigate'
      resourceId: string
      path?: string
      location?: { line: number; character?: number }
      note?: string
    }
  /** The file is opened without the location: the location is out of date and could select unrelated code. */
  | { type: 'stale_location'; resourceId: string; path?: string; note: string }
  | { type: 'gone'; note: string }
  | { type: 'view'; viewId: string }
  /** Evidence is linked where it lives; nothing in the workspace opens. */
  | Extract<EverywhereTarget, { type: 'source' }>
  | { type: 'refused'; code: string; reason: string }

export type InvokeOutcome =
  | { type: 'invoked'; operation: string; value: unknown }
  | { type: 'refused'; code: string; reason: string }

export interface ResolvedResource {
  status: 'current' | 'moved' | 'missing'
  resourceId?: string
  path?: string
  /** The resource's revision now. */
  revision?: number
}

export interface EverywhereOptions {
  providers: EverywhereProvider[]
  scope: EverywhereScope
  /** The most results kept per provider. */
  limit?: number
  /** Providers still working after this long are marked `timed_out` and ignored. 0 or absent: no budget. */
  budgetMs?: number
  /** Whether the caller may read this target now; checked on arrival, on preview and on open. */
  canRead?: (target: EverywhereTarget) => boolean
  /** Reads a read-only preview of a resource. Never invoked for an operation. */
  readPreview?: (
    target: Extract<EverywhereTarget, { type: 'resource' }>,
  ) => Promise<string>
  /** The resource resolver: where a result's resource is now. */
  resolve?: (
    target: Extract<EverywhereTarget, { type: 'resource' }>,
  ) => Promise<ResolvedResource>
  /** Maps a location from the revision it was computed against to the resource's current one; absent or undefined means no mapping is known. */
  mapLocation?: (
    target: Extract<EverywhereTarget, { type: 'resource' }>,
    to: ResolvedResource,
  ) => { line: number; character?: number } | undefined
  /** Asks the existing authorization flow; resolves true when the operation is allowed to run now. */
  authorize?: (operation: string) => Promise<boolean>
  /** The existing operation dispatcher. Called only by an explicit `invoke`. */
  dispatch?: (
    operation: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>
  /** Timer for the budget; the default is setTimeout. */
  setTimer?: (task: () => void, ms: number) => () => void
}

export interface Everywhere {
  /** Starts a new query generation. Work for the previous one is aborted and whatever it still delivers is dropped. */
  setQuery: (query: string) => Promise<void>
  state: () => EverywhereState
  subscribe: (listener: (state: EverywhereState) => void) => () => void
  /** Highlights a result; does nothing else. */
  select: (key: string) => void
  preview: (key: string) => Promise<Preview>
  open: (key: string) => Promise<OpenOutcome>
  /** The only way an operation runs. */
  invoke: (
    key: string,
    args?: Record<string, unknown>,
  ) => Promise<InvokeOutcome>
  /** Permissions changed: results and previews the caller can no longer read are removed. */
  revalidate: () => void
  /** Remembers what to give back when the picker closes. */
  begin: (restore: unknown) => void
  close: () => unknown
  /** Results from an older generation, or from a provider after its budget, that were ignored. */
  dropped: () => number
  dispose: () => void
}

const itemKey = (providerId: string, key: string) => `${providerId}:${key}`

/**
 * Why a location is not selected, in the words the picker shows. Each case names only what is
 * actually known: an unrecorded revision is not reported as a mismatch, and a file whose current
 * revision the host does not report is not given a revision it does not have.
 */
function staleNote(found: number | undefined, now: number | undefined): string {
  if (found === undefined && now === undefined)
    return 'Neither the search result nor the host states a revision for this file, so the line is not selected'
  if (found === undefined)
    return `The search result recorded no revision for this location; the file is now at revision ${now}, so the line is not selected`
  if (now === undefined)
    return `Location was found in revision ${found}; the host reports no current revision for the file, so the line is not selected`
  return `Location was found in revision ${found}; the file is now at revision ${now}, so the line is not selected`
}

/** Where a mapping took a location found in `found`; the current revision may be unreported. */
function mappedNote(found: number, now: number | undefined): string {
  return now === undefined
    ? `Location mapped from revision ${found} to the current revision`
    : `Location mapped from revision ${found} to ${now}`
}

const sorted = (items: EverywhereItem[]) =>
  [...items].sort(
    (a, b) =>
      b.score - a.score ||
      a.title.localeCompare(b.title) ||
      a.key.localeCompare(b.key),
  )

export function createEverywhere(options: EverywhereOptions): Everywhere {
  const { providers, scope } = options
  const limit = options.limit ?? 20
  const setTimer =
    options.setTimer ??
    ((task, ms) => {
      const id = setTimeout(task, ms)
      return () => clearTimeout(id)
    })
  const listeners = new Set<(state: EverywhereState) => void>()
  let generation = 0
  let controller = new AbortController()
  let dropped = 0
  let restore: unknown
  let cancelBudget: (() => void) | undefined
  /** Items per provider for the current generation, already ordered. */
  let byProvider = new Map<string, EverywhereItem[]>()
  let statuses: ProviderStatus[] = []
  let query = ''
  let selected: string | undefined

  const allowed = (target: EverywhereTarget): boolean => {
    if (target.type === 'resource') {
      if (target.workspaceId !== scope.workspaceId && !scope.widened)
        return false
    }
    return options.canRead ? options.canRead(target) : true
  }

  const merged = (): EverywhereItem[] =>
    providers.flatMap(({ id }) => byProvider.get(id) ?? [])

  function snapshot(): EverywhereState {
    const items = merged()
    const keys = new Set(
      items.map((item) => itemKey(item.providerId, item.key)),
    )
    // The highlight stays on the result the user chose while others arrive, unless it disappears.
    if (selected === undefined || !keys.has(selected)) {
      const first = items[0]
      selected = first ? itemKey(first.providerId, first.key) : undefined
    }
    return {
      query,
      generation,
      items,
      providers: statuses.map((status) => ({ ...status })),
      loading: statuses.some(({ state }) => state === 'loading'),
      ...(selected !== undefined ? { selected } : {}),
    }
  }

  const emit = () => {
    const next = snapshot()
    for (const listener of [...listeners]) {
      try {
        listener(next)
      } catch (error) {
        console.warn('A search listener failed', error)
      }
    }
  }

  const find = (key: string): EverywhereItem | undefined =>
    merged().find((item) => itemKey(item.providerId, item.key) === key)

  function statusFor(id: string): ProviderStatus | undefined {
    return statuses.find((entry) => entry.id === id)
  }

  async function ask(
    provider: EverywhereProvider,
    mine: number,
    signal: AbortSignal,
  ) {
    let answer: ProviderAnswer
    try {
      answer = await provider.search({
        query,
        generation: mine,
        scope,
        limit,
        signal,
      })
    } catch (error) {
      if (mine !== generation) {
        dropped += 1
        return
      }
      const entry = statusFor(provider.id)
      if (entry && entry.state === 'loading') {
        entry.state = 'failed'
        entry.failure = {
          reason: error instanceof Error ? error.message : String(error),
        }
        emit()
      }
      return
    }
    const entry = statusFor(provider.id)
    if (mine !== generation || !entry || entry.state !== 'loading') {
      dropped += 1
      return
    }
    const kept: EverywhereItem[] = []
    for (const result of answer.results) {
      // Filtered at arrival as well as at the provider: a result outside the scope is counted, not kept.
      if (!allowed(result.target)) {
        entry.withheld += 1
        continue
      }
      kept.push({
        ...result,
        providerId: provider.id,
        category: provider.category,
      })
    }
    byProvider.set(provider.id, sorted(kept).slice(0, limit))
    entry.state = answer.partial ? 'partial' : 'done'
    emit()
  }

  return {
    async setQuery(next) {
      controller.abort()
      cancelBudget?.()
      controller = new AbortController()
      generation += 1
      const mine = generation
      const { signal } = controller
      query = next
      byProvider = new Map()
      if (next.trim() === '') {
        statuses = []
        emit()
        return
      }
      statuses = providers.map(({ id, category }) => ({
        id,
        category,
        state: 'loading',
        withheld: 0,
      }))
      emit()
      if (options.budgetMs) {
        cancelBudget = setTimer(() => {
          if (mine !== generation) return
          for (const entry of statuses) {
            if (entry.state === 'loading') entry.state = 'timed_out'
          }
          emit()
        }, options.budgetMs)
      }
      await Promise.all(
        providers.map((provider) => ask(provider, mine, signal)),
      )
      if (mine === generation) cancelBudget?.()
    },

    state: snapshot,

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    select(key) {
      if (!find(key)) return
      selected = key
      emit()
    },

    async preview(key) {
      const item = find(key)
      if (!item) return { type: 'unavailable', reason: 'The result is gone' }
      const { target } = item
      if (!allowed(target)) {
        return { type: 'unavailable', reason: 'Not available in this scope' }
      }
      switch (target.type) {
        case 'operation':
          return {
            type: 'operation',
            operation: target.operation,
            effect: target.effect,
            requiresArguments: target.requiresArguments,
            requiresAuthorization: target.requiresAuthorization,
            executed: false,
          }
        case 'view':
          return { type: 'view', viewId: target.viewId }
        case 'source':
          return { ...target }
        case 'resource': {
          if (!options.readPreview) {
            return { type: 'unavailable', reason: 'No preview is offered' }
          }
          try {
            return {
              type: 'resource',
              text: await options.readPreview(target),
            }
          } catch (error) {
            return {
              type: 'unavailable',
              reason: error instanceof Error ? error.message : String(error),
            }
          }
        }
      }
    },

    async open(key) {
      const item = find(key)
      if (!item) {
        return { type: 'refused', code: 'gone', reason: 'The result is gone' }
      }
      const { target } = item
      if (!allowed(target)) {
        return {
          type: 'refused',
          code: 'not_in_scope',
          reason: 'Not available in this scope',
        }
      }
      if (target.type === 'view') {
        return { type: 'view', viewId: target.viewId }
      }
      if (target.type === 'source') return { ...target }
      if (target.type === 'operation') {
        return {
          type: 'refused',
          code: 'use_invoke',
          reason: 'An operation runs only by explicit invocation',
        }
      }
      const resolved = options.resolve
        ? await options.resolve(target)
        : ({
            status: 'current',
            resourceId: target.resourceId,
            ...(target.path ? { path: target.path } : {}),
            ...(target.revision !== undefined
              ? { revision: target.revision }
              : {}),
          } satisfies ResolvedResource)
      if (resolved.status === 'missing' || !resolved.resourceId) {
        return {
          type: 'gone',
          note: `${target.path ?? target.resourceId} no longer exists`,
        }
      }
      const where = {
        ...target,
        resourceId: resolved.resourceId,
        ...(resolved.path ? { path: resolved.path } : {}),
      }
      if (!allowed(where)) {
        return {
          type: 'refused',
          code: 'not_in_scope',
          reason: 'Not available in this scope',
        }
      }
      const base = {
        resourceId: resolved.resourceId,
        ...(resolved.path ? { path: resolved.path } : {}),
      }
      const movedNote =
        resolved.status === 'moved'
          ? `Moved from ${target.path ?? target.resourceId}`
          : undefined
      if (!target.location) {
        return {
          type: 'navigate',
          ...base,
          ...(movedNote ? { note: movedNote } : {}),
        }
      }
      // A line is selected only when the revision it was computed against is known on both
      // sides and still current. An unknown revision on either side proves nothing about the
      // location, so it cannot be treated as matching: the file opens, no line is selected, and
      // the note says what is missing (SPEC-THEOREM-IDE-0.1 §6.2, “A line number alone must not
      // silently select unrelated code”; SPEC-THEOREM-APPLICATION-SDK-0.1 §“Concurrent changes”,
      // which requires a stale inspection to stay visible instead of applying silently).
      const found = target.revision
      const now = resolved.revision
      if (found !== undefined && found === now) {
        return {
          type: 'navigate',
          ...base,
          location: target.location,
          ...(movedNote ? { note: movedNote } : {}),
        }
      }
      // A mapping says where a location went, which answers a revision mismatch and an
      // unreported current revision alike. Nothing can be mapped from a revision no one recorded.
      if (found !== undefined) {
        const mapped = options.mapLocation?.(target, resolved)
        if (mapped) {
          return {
            type: 'navigate',
            ...base,
            location: mapped,
            note: `${movedNote ? `${movedNote}; ` : ''}${mappedNote(found, now)}`,
          }
        }
      }
      return {
        type: 'stale_location',
        ...base,
        note: `${movedNote ? `${movedNote}; ` : ''}${staleNote(found, now)}`,
      }
    },

    async invoke(key, args = {}) {
      const item = find(key)
      if (!item) {
        return { type: 'refused', code: 'gone', reason: 'The result is gone' }
      }
      const { target } = item
      if (target.type !== 'operation') {
        return {
          type: 'refused',
          code: 'not_an_operation',
          reason: 'Only an operation result is invoked',
        }
      }
      if (!allowed(target)) {
        return {
          type: 'refused',
          code: 'not_in_scope',
          reason: 'Not available in this scope',
        }
      }
      const missing = target.requiresArguments.filter(
        (name) => args[name] === undefined,
      )
      if (missing.length > 0) {
        return {
          type: 'refused',
          code: 'arguments_required',
          reason: `Needs ${missing.join(', ')}`,
        }
      }
      if (target.requiresAuthorization) {
        const ok = (await options.authorize?.(target.operation)) === true
        if (!ok) {
          return {
            type: 'refused',
            code: 'authorization_required',
            reason: `${target.operation} needs authorization`,
          }
        }
      }
      if (!options.dispatch) {
        return {
          type: 'refused',
          code: 'no_dispatcher',
          reason: 'No dispatcher is connected',
        }
      }
      return {
        type: 'invoked',
        operation: target.operation,
        value: await options.dispatch(target.operation, args),
      }
    },

    revalidate() {
      for (const [id, items] of byProvider) {
        byProvider.set(
          id,
          items.filter((item) => allowed(item.target)),
        )
      }
      emit()
    },

    begin(value) {
      restore = value
    },
    close() {
      controller.abort()
      cancelBudget?.()
      generation += 1
      const value = restore
      restore = undefined
      return value
    },

    dropped: () => dropped,

    dispose() {
      controller.abort()
      cancelBudget?.()
      listeners.clear()
    },
  }
}
