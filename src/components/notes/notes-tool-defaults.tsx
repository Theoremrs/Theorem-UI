// SOURCING: the tools registry (./notes-tools) filled with what Notes already has: the block registry's Insert, Format and Style (./notes-shelf), ObjectInspector for Info, ObjectGraph's local scope for Graph (following the focused document), Explore (./notes-explore), and the Backlinks, Outgoing and Unlinked mentions lists (./explore/link-panes) read from the Files index. Other lanes add a pane by registering one more entry here; nothing else changes. Each is a contribution like any other; nothing reads them by name. Paper reference 2026-11-28 artboards 02 to 04 fix the tab order: Insert, Format, Style, Info, then Graph before Explore (artboard 02).
import { ObjectGraph } from '@/components/objects/object-graph'
import { ObjectInspector } from '@/components/objects/object-inspector'
import { APP_KIND } from '@/lib/theorem/notes'
import { CalendarTool } from './daily/calendar-pane'
import { BacklinksPane, MentionsPane, OutgoingPane } from './explore/link-panes'
import { NotesExplore } from './notes-explore'
import { NoteTagsPane } from './tags/note-tags-pane'
import { NoteAnnotationsPane } from './xanadu-note-annotations'
import { registerNotesTool } from './notes-tools'
import type { NotesTool, ToolSubject } from './notes-tools'
import { FormatTab, InsertTab, StyleTab } from './notes-shelf'

/** A page being written: a note that is not a saved artifact filling its pane. */
const isPage = (s: ToolSubject) =>
  s.kind === 'note' &&
  s.documentKind !== undefined &&
  s.documentKind !== APP_KIND

/** A note, which has a path in the Files index to read links from. */
const isNote = (s: ToolSubject) => s.kind === 'note'

/** Anything with a page to write in: a note's page, or an object's (object-page.tsx). */
const isWritable = (s: ToolSubject) => isPage(s) || s.kind === 'record'

export const DEFAULT_NOTES_TOOLS: readonly NotesTool[] = [
  {
    id: 'insert',
    label: 'Insert',
    order: 10,
    applies: isWritable,
    component: ({ subject }) => <InsertTab paneId={subject.paneId} />,
  },
  {
    id: 'format',
    label: 'Format',
    order: 20,
    applies: isWritable,
    component: ({ subject }) => <FormatTab paneId={subject.paneId} />,
  },
  {
    id: 'style',
    label: 'Style',
    order: 30,
    applies: isWritable,
    component: ({ subject }) => <StyleTab documentId={subject.key} />,
  },
  {
    id: 'info',
    label: 'Info',
    order: 40,
    applies: () => true,
    component: ({ subject }) => (
      <ObjectInspector key={subject.key} objectRef={subject.key} bare />
    ),
  },
  {
    id: 'explore',
    label: 'Explore',
    order: 50,
    applies: () => true,
    component: ({ subject }) => (
      <NotesExplore key={subject.key} subject={subject} />
    ),
  },
  {
    id: 'backlinks',
    label: 'Backlinks',
    order: 46,
    applies: isNote,
    component: ({ subject }) => <BacklinksPane subject={subject} />,
  },
  {
    id: 'outgoing',
    label: 'Outgoing',
    order: 47,
    applies: isNote,
    component: ({ subject }) => <OutgoingPane subject={subject} />,
  },
  {
    id: 'mentions',
    label: 'Mentions',
    order: 47.5,
    applies: isNote,
    component: ({ subject }) => <MentionsPane subject={subject} />,
  },
  {
    id: 'tags',
    label: 'Tags',
    order: 49,
    applies: isNote,
    component: ({ subject }) => <NoteTagsPane subject={subject} />,
  },
  {
    id: 'annotations',
    label: 'Annotations',
    order: 49.5,
    applies: isNote,
    component: ({ subject }) => (
      <NoteAnnotationsPane key={subject.key} subject={subject} />
    ),
  },
  {
    id: 'calendar',
    label: 'Calendar',
    order: 48,
    applies: () => true,
    component: () => <CalendarTool />,
  },
  {
    id: 'graph',
    label: 'Graph',
    order: 45,
    applies: () => true,
    component: ({ subject }) => (
      <ObjectGraph scope={`local:${subject.key}`} variant="follow" />
    ),
  },
]

let installed = false

/** Installs the defaults once; a later install of the same id replaces one. */
export function installDefaultNotesTools() {
  if (installed) return
  installed = true
  for (const tool of DEFAULT_NOTES_TOOLS) registerNotesTool(tool)
}
