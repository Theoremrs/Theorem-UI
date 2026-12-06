// SOURCING: the WAI-ARIA tabs pattern on plain buttons (role tablist, aria-selected), as the notes panes' own tab strips do; the views are the Data API's saved views (lib/objects/views), pinned to a class through LibraryQuery.pinnedTo. NP-TYPE-04
import type { SavedView } from '@/lib/objects/views'
import { cn } from '@/lib/utils'

/** A class's page: All, then each saved view pinned to the class. */
export function ClassTabs({
  classId,
  views,
  active,
  onAll,
  onView,
}: {
  classId: string
  views: readonly SavedView[]
  /** The id of the view the page is showing, none for All. */
  active: string | undefined
  onAll: () => void
  onView: (view: SavedView) => void
}) {
  const pinned = views.filter((v) => v.query.pinnedTo?.includes(classId))
  if (!pinned.length) return null
  const tab = (
    label: string,
    on: boolean,
    onClick: () => void,
    key: string,
  ) => (
    <button
      key={key}
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cn(
        'h-8 shrink-0 border-b-2 px-3 text-sm outline-hidden focus-visible:outline-2 focus-visible:outline-focus',
        on
          ? 'border-ink font-medium text-ink'
          : 'border-transparent text-ink-muted hover:text-ink',
      )}
    >
      {label}
    </button>
  )
  return (
    <div
      role="tablist"
      aria-label="Views"
      className="flex gap-1 overflow-x-auto border-b border-separator"
    >
      {tab('All', active === undefined, onAll, 'all')}
      {pinned.map((v) => tab(v.title, active === v.id, () => onView(v), v.id))}
    </div>
  )
}
