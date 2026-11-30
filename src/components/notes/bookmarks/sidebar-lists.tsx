// SOURCING: the sidebar's own row grammar (object-nav navRow, navHeading), the workspace document (notes-workspace-state useWorkspaceDoc), useNote for a recent note's title, ui/button. NP-NAV-06
import { useMemo } from 'react'
import { Icon } from '@/components/icons'
import { navHeading, navRow } from '@/components/objects/object-nav'
import { Button } from '@/components/ui/button'
import { useNote } from '@/lib/theorem/notes'
import { bookmarksOf } from '@/lib/theorem/notes-index/layout'
import type { Bookmark } from '@/lib/theorem/notes-index/layout'
import { useNotesWorkspace, useWorkspaceDoc } from '../notes-workspace-state'
import { openBookmark, recentOf, removeBookmark } from './bookmarks'

function RecentRow({ entryId }: { entryId: string }) {
  const documentId = entryId.startsWith('doc:') ? entryId.slice(4) : undefined
  const note = useNote(documentId ?? '', Boolean(documentId))
  const open = useNotesWorkspace((s) => s.open)
  if (!documentId || note.isError) return null
  return (
    <li>
      <button
        type="button"
        className={navRow}
        data-recent={documentId}
        onClick={() => open({ kind: 'note', key: documentId })}
      >
        <Icon.Note aria-hidden className="size-4 shrink-0 text-ink-faint" />
        <span className="min-w-0 flex-1 truncate">
          {note.data?.title ?? 'Note'}
        </span>
      </button>
    </li>
  )
}

/** The last ten items opened, on any device. */
export function RecentList() {
  const doc = useWorkspaceDoc((s) => s.doc)
  const history = useMemo(() => recentOf(doc), [doc])
  if (!history.length) return null
  return (
    <nav aria-label="Recent">
      <h3 className={navHeading}>Recent</h3>
      <ul>
        {history.map((entry) => (
          <RecentRow key={entry.entry_id} entryId={entry.entry_id} />
        ))}
      </ul>
    </nav>
  )
}

const ICON: Record<Bookmark['kind'], keyof typeof Icon> = {
  note: 'Note',
  heading: 'Outline',
  block: 'Link',
  search: 'Search',
}

/** Bookmarked notes, headings, blocks and searches. */
export function BookmarksList() {
  const doc = useWorkspaceDoc((s) => s.doc)
  const bookmarks = useMemo(() => (doc ? bookmarksOf(doc) : []), [doc])
  if (!bookmarks.length) return null
  return (
    <nav aria-label="Bookmarks">
      <h3 className={navHeading}>Bookmarks</h3>
      <ul>
        {bookmarks.map((bookmark) => {
          const Mark = Icon[ICON[bookmark.kind]]
          return (
            <li key={bookmark.id} className="group flex items-center">
              <button
                type="button"
                className={navRow}
                data-bookmark={bookmark.kind}
                onClick={() => openBookmark(bookmark)}
              >
                <Mark aria-hidden className="size-4 shrink-0 text-ink-faint" />
                <span className="min-w-0 flex-1 truncate">
                  {bookmark.title}
                </span>
              </button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove bookmark ${bookmark.title}`}
                className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                onClick={() => void removeBookmark(bookmark.id)}
              >
                <Icon.Close aria-hidden />
              </Button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
