// SOURCING: the workspace document's preferences and history (notes-workspace-state editWorkspace, lib/theorem/notes-index/layout), the anchors store (a heading or block asked for by its note's pane), the commands registry (registerNotesCommand) and the page editors registry for the cursor's heading and block, zustand for the sidebar's search text a bookmarked search sets. NP-NAV-06
import type { QueryClient } from '@tanstack/react-query'
import { blockView } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { create } from 'zustand'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { bookmarksOf, withBookmarks } from '@/lib/theorem/notes-index/layout'
import type { Bookmark, WorkspaceDoc } from '@/lib/theorem/notes-index/layout'
import { useAnchors } from '../commands/anchors'
import { registerNotesCommand } from '../commands/registry'
import { blockAt, headingAt } from '../commands/references'
import { pageEditorIn } from '../page/page-editors'
import { headingFragment } from '../page/page-headings'
import {
  documentOfPane,
  editWorkspace,
  useNotesWorkspace,
} from '../notes-workspace-state'

/** The text in the sidebar's search box; a bookmarked search sets it. */
export const useSidebarSearch = create<{
  query: string
  setQuery: (query: string) => void
}>()((set) => ({ query: '', setQuery: (query) => set({ query }) }))

const same = (a: Bookmark, b: Bookmark) =>
  a.kind === b.kind &&
  a.documentId === b.documentId &&
  a.heading === b.heading &&
  a.blockId === b.blockId &&
  a.query === b.query

/** Adds a bookmark, once; one already there stays. */
export function addBookmark(bookmark: Omit<Bookmark, 'id'>) {
  const made = { ...bookmark, id: crypto.randomUUID() }
  return editWorkspace(
    (doc) =>
      bookmarksOf(doc).some((b) => same(b, made))
        ? doc
        : withBookmarks(doc, [...bookmarksOf(doc), made]),
    true,
  )
}

export const removeBookmark = (id: string) =>
  editWorkspace(
    (doc) =>
      withBookmarks(
        doc,
        bookmarksOf(doc).filter((b) => b.id !== id),
      ),
    true,
  )

/** The last `limit` items opened on any device, newest first. */
export const recentOf = (doc: WorkspaceDoc | undefined, limit = 10) =>
  doc?.history.slice(0, limit) ?? []

/** Opens a bookmark: its note (at its heading or block) in the focused pane, or its search in the sidebar. */
export function openBookmark(bookmark: Bookmark) {
  if (bookmark.kind === 'search') {
    useSidebarSearch.getState().setQuery(bookmark.query ?? '')
    return
  }
  const { documentId } = bookmark
  if (!documentId) return
  useNotesWorkspace.getState().open({ kind: 'note', key: documentId })
  const fragment =
    bookmark.kind === 'heading'
      ? bookmark.heading
      : bookmark.kind === 'block'
        ? bookmark.blockId && `^${bookmark.blockId}`
        : undefined
  if (fragment) useAnchors.getState().request(documentId, `#${fragment}`)
}

/** The active pane's note and editor. */
export const here = () => {
  const pane = useNotesWorkspace.getState().active
  return {
    documentId: pane ? documentOfPane(pane) : undefined,
    editor: pageEditorIn(pane),
  }
}

/** What a bookmarked block is called: how it starts. */
const blockTitle = (page: PageDocument, blockId: string) =>
  blockView(page, blockId).text.trim().slice(0, 60) || 'Block'

const titleOfNote = (queryClient: QueryClient, documentId: string) =>
  queryClient.getQueryData<Note>(noteKey(documentId))?.title ?? 'Note'

let installed = false
/** Bookmark commands for the focused note, its heading and its block, and one in a note's menu; once. */
export function installBookmarks() {
  if (installed) return
  installed = true
  registerNotesCommand({
    id: 'notes.bookmark-note',
    label: 'Bookmark this note',
    run: ({ queryClient }) => {
      const { documentId } = here()
      if (!documentId) return false
      void addBookmark({
        kind: 'note',
        documentId,
        title: titleOfNote(queryClient, documentId),
      })
    },
  })
  registerNotesCommand({
    id: 'notes.bookmark-heading',
    label: 'Bookmark this heading',
    run: () => {
      const { documentId, editor } = here()
      const heading = editor && headingAt(editor)
      if (!documentId || !heading) return false
      void addBookmark({
        kind: 'heading',
        documentId,
        heading: headingFragment(heading),
        title: heading.text,
      })
    },
  })
  registerNotesCommand({
    id: 'notes.bookmark-block',
    label: 'Bookmark this block',
    run: () => {
      const { documentId, editor } = here()
      const blockId = editor && blockAt(editor)
      if (!documentId || !blockId) return false
      void addBookmark({
        kind: 'block',
        documentId,
        blockId,
        title: blockTitle(editor.page(), blockId),
      })
    },
  })
  registerContextAction({
    id: 'notes.bookmark',
    group: 'edit',
    label: 'Bookmark',
    order: 70,
    applies: (target) => target.sources.length === 1,
    run: ({ target }) => {
      const [source] = target.sources
      if (source)
        void addBookmark({
          kind: 'note',
          documentId: source.documentId,
          title: source.title,
        })
    },
  })
}
