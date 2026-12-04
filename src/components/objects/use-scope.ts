// SOURCING: lib/objects/scoped (each scope's owner, a page at a time) and lib/objects/collections, as the library reads them; shared so a library pane and a collection embedded in a page read one scope the same way, with one record identity.
import type { Scoped, Sort } from '@/lib/objects/scoped'
import { useCollections } from '@/lib/objects/collections'
import { useClassRegistry } from '@/lib/objects/register'
import {
  useClassObjects,
  useCollectionObjects,
  useEveryObject,
} from '@/lib/objects/scoped'

export type ScopeKind = 'all' | 'class' | 'collection'

/** A scope's kind and id: `all`, `class:<id>` or `collection:<id>`. */
export const splitScope = (scope: string): [ScopeKind, string] => {
  const at = scope.indexOf(':')
  if (at < 0) return ['all', '']
  const kind = scope.slice(0, at)
  return [
    kind === 'class' || kind === 'collection' ? kind : 'all',
    scope.slice(at + 1),
  ]
}

/**
 * The objects in `scope`, from the owner that holds them: a class's records
 * from its register, a collection's members by their references, every
 * object only when the scope is everything. `everything` false keeps the
 * whole-workspace read off, for a caller that never shows it.
 */
export function useScope(
  scope: string,
  {
    search = '',
    sort = 'updated',
    everything = true,
  }: {
    search?: string
    sort?: Sort
    everything?: boolean
  } = {},
) {
  const { registry, model } = useClassRegistry()
  const collections = useCollections(registry)
  const [kind, id] = splitScope(scope)
  const cls = kind === 'class' ? registry.byId.get(id) : undefined
  const collection =
    kind === 'collection'
      ? collections.collections.find((c) => c.id === id)
      : undefined
  const byClass = useClassObjects(registry, cls, search, sort)
  const every = useEveryObject(
    registry,
    search,
    sort,
    everything && kind === 'all',
  )
  const inCollection = useCollectionObjects(registry, collection)
  const source: Scoped =
    kind === 'class' ? byClass : kind === 'collection' ? inCollection : every
  /** The scope names nothing that exists, once what would say has been read. */
  const missing =
    (kind === 'class' && !model.isPending && !cls) ||
    (kind === 'collection' && !collections.isPending && !collection)
  return {
    registry,
    model,
    collections,
    kind,
    id,
    cls,
    collection,
    source,
    missing,
    title: cls?.plural ?? collection?.name ?? 'All objects',
    mark: cls ?? (collection && registry.collection) ?? undefined,
  }
}
