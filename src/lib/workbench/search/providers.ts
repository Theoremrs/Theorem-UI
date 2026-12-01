// SOURCING: none — the adapters that let the existing owners contribute to ./everywhere: the text search owner (./search) as the text provider, and the host's own operation listing (environment.operations) as the operations provider. Neither keeps an index or a command catalogue; both read what their owner holds at the moment of the query. What an operation does comes from its canonical capability descriptor, never from its name.
import type { Theorem } from '@theoremharness/sdk'
import type { Environment } from '../environment/environment'
import type {
  EverywhereProvider,
  OperationEffect,
  ProviderResult,
} from './everywhere'
import type { Search, SearchPage } from './search'

export interface OperationDeclaration {
  /**
   * The effect the operation's canonical capability descriptor declares for the route it actually
   * takes: `CapabilityDescriptor.exposure.effect`, as the host's capability catalog reports it.
   * Absent means the descriptor carries no effect declaration — which is not a read, and is not
   * filled in by guessing.
   *
   * Deliberately stricter than the Nu bridge: this classifier reads only the canonical exposure
   * effect, so a declared `compute` is a change here, while the bridge additionally honors a
   * proposed `mutates_state` route field and may call a non-writing compute a read. Both err
   * toward gating; one rule must be pinned when the host declaration surface lands (recorded
   * follow-up), so the same capability is not a read in the shell and a change in the picker.
   */
  effect?: Theorem.CapabilityExposure.Effect
  requiresArguments?: string[]
  /** Defaults to what the declared effect implies: only a declared read needs no authorization. */
  requiresAuthorization?: boolean
}

export interface OperationsProviderOptions {
  id?: string
  /** The host's listing, as the environment holds it. */
  operations: Pick<Environment, 'operations'>['operations']
  /** What the operation's own descriptor declares for invocation, where it has one. */
  declare?: (operation: string) => OperationDeclaration | undefined
}

/**
 * What the canonical descriptor says the route does. Only a declared `read` changes nothing: a
 * computation that is mathematically pure may still be dispatched through a journaled route that
 * writes, and §6.1 requires the actual owner route to survive classification — so every other
 * declared effect (`compute`, `modify_properties`, `write`, `destructive`) is a change. A
 * descriptor that declares no effect stays `undeclared`: the name is not evidence of anything.
 */
function effectOf(declared: OperationDeclaration | undefined): OperationEffect {
  const effect = declared?.effect
  if (effect === undefined) return 'undeclared'
  return effect === 'read' ? 'read' : 'mutating'
}

/** The picker's own words for each declared effect. */
const EFFECT_DETAIL: Record<OperationEffect, string> = {
  read: 'Reads',
  mutating: 'Changes something',
  undeclared: 'Descriptor declares no effect',
}

function rank(name: string, query: string): number {
  const lower = name.toLowerCase()
  const needle = query.toLowerCase()
  if (lower === needle) return 100
  if (lower.endsWith(`.${needle}`)) return 80
  if (lower.startsWith(needle)) return 60
  return lower.includes(needle) ? 40 : 0
}

/** Operations the host lists as available, matched by name. Finding one does nothing but name it; running one is the picker's explicit `invoke`. */
export function operationsProvider(
  options: OperationsProviderOptions,
): EverywhereProvider {
  return {
    id: options.id ?? 'operations',
    category: 'Actions',
    async search({ query, limit }) {
      const results: ProviderResult[] = []
      for (const { name, state } of options.operations()) {
        if (state.state !== 'available') continue
        const score = rank(name, query)
        if (score === 0) continue
        const declared = options.declare?.(name)
        const effect = effectOf(declared)
        results.push({
          key: name,
          kind: 'operation',
          title: name,
          detail: EFFECT_DETAIL[effect],
          score,
          target: {
            type: 'operation',
            operation: name,
            effect,
            requiresArguments: declared?.requiresArguments ?? [],
            requiresAuthorization:
              declared?.requiresAuthorization ?? effect !== 'read',
          },
        })
      }
      results.sort((a, b) => b.score - a.score)
      return {
        results: results.slice(0, limit),
        partial: results.length > limit,
      }
    },
  }
}

export interface TextProviderOptions {
  id?: string
  search: Pick<Search, 'workspaceId' | 'query' | 'cancel' | 'onPage'>
  /** Files the host scans per call. */
  scanLimit?: number
  /** Request ids; the default counts. */
  requestId?: () => string
}

/** The text search owner as a provider: one owner query per Search Everywhere query, cancelled when the query is replaced. */
export function textProvider(options: TextProviderOptions): EverywhereProvider {
  const { search } = options
  let counter = 0
  const nextId = options.requestId ?? (() => `everywhere-${(counter += 1)}`)
  return {
    id: options.id ?? 'text',
    category: 'Text',
    async search({ query, limit, signal }) {
      const results: ProviderResult[] = []
      let partial = false as boolean
      let done!: () => void
      const finished = new Promise<void>((resolve) => (done = resolve))
      let failure = undefined as string | undefined
      let id: string | undefined
      // The owner announces the id after its answer; pages carry it, so pages are matched once it is known.
      const early: SearchPage[] = []
      const take = (page: SearchPage) => {
        for (const row of page.rows) {
          results.push({
            key: `${row.path}:${row.line}`,
            kind: 'text',
            title: row.text.trim(),
            detail: `${row.path}:${row.line}`,
            score: 50,
            target: {
              type: 'resource',
              workspaceId: search.workspaceId,
              resourceId: row.path,
              path: row.path,
              // The host's SearchRow carries no document revision (path/line/text/
              // matches/textOffset), so this target records none. The open guard
              // therefore refuses to select the line until the host reports the
              // revision the row was read at — a line number alone must not select
              // unrelated code (IDE §6.2). Wiring that revision is a named follow-up
              // before the picker ships; until then text hits open the file, no line.
              location: { line: row.line },
            },
          })
        }
        if (page.state === 'ended') failure = page.end?.reason ?? 'ended'
        if (page.state !== 'more' || results.length >= limit) {
          partial = page.state === 'more'
          done()
        }
      }
      const off = search.onPage((page) => {
        if (id === undefined) early.push(page)
        else if (page.id === id) take(page)
      })
      const onAbort = () => done()
      signal.addEventListener('abort', onAbort)
      try {
        const started = await search.query({
          requestId: nextId(),
          query,
          regex: false,
          caseSensitive: false,
          wholeWord: false,
          limit: options.scanLimit ?? 50,
        })
        if (started.outcome !== 'accepted') {
          throw new Error(started.reason)
        }
        id = started.value.id
        for (const page of early) if (page.id === id) take(page)
        if (signal.aborted) done()
        await finished
        if (signal.aborted) {
          await search.cancel({ requestId: nextId(), id })
          return { results: [] }
        }
        await (partial ? search.cancel({ requestId: nextId(), id }) : undefined)
        if (failure !== undefined) throw new Error(failure)
        return { results: results.slice(0, limit), partial }
      } finally {
        off()
        signal.removeEventListener('abort', onAbort)
      }
    },
  }
}

/** One thing Studio holds that a person can search for: an experiment, source, run or artifact. */
export interface StudioEntry {
  kind: 'experiment' | 'source' | 'run' | 'artifact'
  /** The owner's id for it. */
  id: string
  title: string
  detail?: string
}

export interface StudioProviderOptions {
  id?: string
  workspaceId: string
  /** What the Studio owners hold now. Read at query time; nothing is indexed here. */
  entries: () => ReadonlyArray<StudioEntry>
}

/** The resource id a Studio result opens: exact, never a title or a position. */
export const studioResourceId = (entry: Pick<StudioEntry, 'kind' | 'id'>) =>
  `studio:${entry.kind}:${entry.id}`

/** Studio's contribution to Search Everywhere. Opening goes through the picker's `resolve`, which reports a vanished resource as gone. */
export function studioProvider(
  options: StudioProviderOptions,
): EverywhereProvider {
  return {
    id: options.id ?? 'studio',
    category: 'Studio',
    async search({ query, limit }) {
      const results: ProviderResult[] = []
      for (const entry of options.entries()) {
        const score = Math.max(rank(entry.title, query), rank(entry.id, query))
        if (score === 0) continue
        results.push({
          key: studioResourceId(entry),
          kind: entry.kind,
          title: entry.title,
          ...(entry.detail ? { detail: entry.detail } : {}),
          score,
          target: {
            type: 'resource',
            workspaceId: options.workspaceId,
            resourceId: studioResourceId(entry),
          },
        })
      }
      results.sort((a, b) => b.score - a.score)
      return {
        results: results.slice(0, limit),
        partial: results.length > limit,
      }
    },
  }
}
