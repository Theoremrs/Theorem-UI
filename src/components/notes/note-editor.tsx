// SOURCING: the note's page in Editor.js (page/note-page-editor), NoteExcerpt for a body that is not a page,
// and the query block's HostObjectContext.
import { createContext, useContext, useMemo } from 'react'
import { isPageNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { hasOwnNotice, ReadOnlyNotice } from './note-actions'
import { NoteExcerpt } from './note-excerpt'
import { noteItem } from './note-sections'
import { NotePageEditor } from './page/note-page-editor'
import type { AutoFocus } from './page/page-focus'
import type { PageSlice } from './page/page-headings'
import { HostObjectContext } from './queries/query-block'

/** Tracks ancestor document IDs so inline transclusions never recurse into a cycle. */
export const EmbeddedNoteAncestorsContext = createContext<ReadonlySet<string>>(
  new Set(),
)

/**
 * A note (or a `#heading` / `#^block` / slide slice of it), edited as the page it is: Editor.js over its
 * blocks (page/note-page-editor). Every note the server sends is a page with its bytes inline; a body that is
 * not (a placement no server sends today) is shown read-only from the server's Markdown projection rather
 * than breaking the editor.
 */
export function NoteEditor({
  note,
  slice,
  onBindSlice,
  autoFocus,
  className,
  toolsKey,
  notice = true,
}: {
  note: Note
  slice?: PageSlice
  onBindSlice?: (next: PageSlice) => void
  autoFocus?: AutoFocus
  className?: string
  /** The workspace pane this editor is in, for its caret/scroll place. */
  toolsKey?: string
  /**
   * Say, above the page, when it cannot be edited, and offer to make it editable when that can be done. A
   * host that already says so (the Notes panel's banner) turns it off.
   */
  notice?: boolean
}) {
  // A query block in the note runs for the object it sits in: the object
  // whose page holds the note, else the note itself.
  const host = useContext(HostObjectContext) ?? noteItem(note.documentId)
  const ancestors = useContext(EmbeddedNoteAncestorsContext)
  const nextAncestors = useMemo(
    () => new Set([...ancestors, note.documentId]),
    [ancestors, note.documentId],
  )
  if (!isPageNote(note))
    return (
      <div className={className}>
        <p className="mb-3 text-sm text-muted-foreground" role="status">
          This note can’t be edited here. It’s shown as it was last saved.
        </p>
        <NoteExcerpt markdown={note.markdown} live />
      </div>
    )
  return (
    <EmbeddedNoteAncestorsContext value={nextAncestors}>
      {notice && !note.editable && (
        <div
          role="status"
          data-read-only-notice=""
          className="flex items-center gap-2 px-3 py-1.5 text-xs text-ink-muted"
        >
          {hasOwnNotice(note) ? (
            <ReadOnlyNotice note={note} />
          ) : (
            <span>
              Read only. Theorem marks this document read-only, or an agent wrote it.
            </span>
          )}
        </div>
      )}
      <HostObjectContext value={host}>
        <NotePageEditor
          note={note}
          slice={slice}
          onBindSlice={onBindSlice}
          autoFocus={autoFocus}
          className={className}
          paneKey={toolsKey}
          fallback={
            note.markdown.trim() ? (
              <NoteExcerpt markdown={note.markdown} live />
            ) : null
          }
        />
      </HostObjectContext>
    </EmbeddedNoteAncestorsContext>
  )
}
