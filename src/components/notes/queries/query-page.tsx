// SOURCING: lib/objects/collections (Favorites is where a pinned object lives, as the inspector's star), the saved views (lib/objects/views), ObjectLibrary for a query opened as a page, and the query view and describe form beside it. A query is an object of the standard Query class whose record holds `data_view_id` (contract "Queries over dataViews"). NP-QUERY-03, NP-QUERY-11
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { ObjectLibrary } from '@/components/objects/object-library'
import { Button } from '@/components/ui/button'
import { useCollections } from '@/lib/objects/collections'
import type { ObjectEntry } from '@/lib/objects/library'
import { useClassRegistry } from '@/lib/objects/register'
import { useSavedViews } from '@/lib/objects/views'
import { cn } from '@/lib/utils'
import { DescribeQuery } from './describe-query'
import { QueryView } from './query-view'

/** The saved query a Query object holds. */
export const dataViewIdOf = (entry: Pick<ObjectEntry, 'record'>) => {
  const id = entry.record?.values.data_view_id
  return typeof id === 'string' && id ? id : undefined
}

/**
 * What a Query object's page shows under its properties: the results, Pin to
 * the nav, the filters to edit as a library page, and the words to change it.
 */
export function QueryPanel({ entry }: { entry: ObjectEntry }) {
  const id = dataViewIdOf(entry)
  const { registry } = useClassRegistry()
  const collections = useCollections(registry)
  const views = useSavedViews()
  const [editing, setEditing] = useState(false)
  const pinned = !!collections.favorites?.members.includes(entry.ref)
  const title = views.data?.find((v) => v.id === id)?.title ?? entry.title
  const [busy, setBusy] = useState(false)

  return (
    <section className="flex flex-col gap-3" data-query-page={id ?? ''}>
      <div className="flex items-center gap-2">
        {collections.available && (
          <Button
            size="sm"
            variant="outline"
            aria-pressed={pinned}
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void collections
                .toggleFavorite(entry.ref)
                .finally(() => setBusy(false))
            }}
          >
            <Icon.Star
              aria-hidden
              className={cn('size-4', pinned && '[&_path]:fill-current')}
            />
            {pinned ? 'Pinned' : 'Pin'}
          </Button>
        )}
        {id && (
          <Button
            size="sm"
            variant="outline"
            aria-pressed={editing}
            onClick={() => setEditing((v) => !v)}
          >
            Filters
          </Button>
        )}
      </div>
      {id &&
        (editing ? (
          <div className="h-[28rem] overflow-hidden rounded-lg border border-separator">
            <ObjectLibrary scope="all" viewId={id} hostRef={entry.ref} />
          </div>
        ) : (
          <QueryView id={id} host={entry.ref} title={title} />
        ))}
      <DescribeQuery query={id ? { id, title } : undefined} />
    </section>
  )
}
