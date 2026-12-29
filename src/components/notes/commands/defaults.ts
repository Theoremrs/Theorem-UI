// SOURCING: the Notes command registry (./registry) filled with what Notes already does: the workspace store (open, Back, Forward, pin), the page editors (page/page-editors), the note library's create (lib/theorem/notes), references and the peek. Each default is a command like any other
import { noteLibraryKey, createNote, primeNote } from '@/lib/theorem/notes'
import { useInspector } from '@/components/objects/object-inspector'
import { useClosedTools } from '../notes-tools'
import {
  documentOfPane,
  goHistory,
  isPinned,
  openAt,
  setPinned,
  useNotesWorkspace,
} from '../notes-workspace-state'
import { pageEditorIn } from '../page/page-editors'
import { useFindBar } from '../page/page-find-bar'
import { peekFocusedLink } from '../peek/note-links'
import { blockReferenceAt, copyText, referenceAt } from './references'
import { registerNotesCommand } from './registry'
import type { NotesCommand } from './registry'
import { useShortcutsDialog } from './shortcuts-state'

const active = () => useNotesWorkspace.getState().active
const api = () => useNotesWorkspace.getState().api
const editorHere = () => pageEditorIn(active())
const documentHere = () => {
  const pane = active()
  return pane ? documentOfPane(pane) : undefined
}

export const DEFAULT_NOTES_COMMANDS: readonly NotesCommand[] = [
  {
    id: 'notes.new',
    label: 'New note',
    defaultKey: 'Mod+Alt+Shift+N',
    keywords: 'create page',
    run: ({ queryClient }) => {
      void createNote().then((note) => {
        primeNote(queryClient, note)
        void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
        useNotesWorkspace
          .getState()
          .open({ kind: 'note', key: note.documentId })
      })
    },
  },
  {
    id: 'notes.back',
    label: 'Go back',
    defaultKey: 'Mod+Alt+ArrowLeft',
    run: () => {
      const dock = api()
      return !!dock && goHistory(dock, 'back')
    },
  },
  {
    id: 'notes.forward',
    label: 'Go forward',
    defaultKey: 'Mod+Alt+ArrowRight',
    run: () => {
      const dock = api()
      return !!dock && goHistory(dock, 'forward')
    },
  },
  {
    id: 'notes.find',
    label: 'Find in note',
    defaultKey: 'Mod+F',
    run: () => {
      const pane = active()
      if (!pane || !editorHere()) return false
      useFindBar.getState().show(pane, false)
    },
  },
  {
    id: 'notes.replace',
    label: 'Find and replace in note',
    defaultKey: 'Mod+H',
    run: () => {
      const pane = active()
      if (!pane || !editorHere()) return false
      useFindBar.getState().show(pane, true)
    },
  },
  {
    id: 'notes.pin',
    label: 'Pin or unpin tab',
    defaultKey: 'Mod+Alt+P',
    run: () => {
      const panel = api()?.activePanel
      if (!panel || !documentOfPane(panel.id)) return false
      setPinned(panel, !isPinned(panel))
    },
  },
  {
    id: 'notes.split-right',
    label: 'Open note in a split to the right',
    run: () => {
      const dock = api()
      const document = documentHere()
      if (!dock || !document) return false
      openAt(dock, document, 'split')
    },
  },
  {
    id: 'notes.fold',
    label: 'Fold or unfold at cursor',
    defaultKey: 'Mod+Alt+[',
    run: () => {
      const editor = editorHere()
      return Boolean(editor?.toggleFoldAtCursor?.())
    },
  },
  {
    id: 'notes.peek',
    label: 'Peek at link',
    defaultKey: 'Mod+Shift+Enter',
    run: () => peekFocusedLink(),
  },
  {
    id: 'notes.copy-reference',
    label: 'Copy link to note or heading',
    run: () => {
      const document = documentHere()
      if (!document) return false
      void copyText(referenceAt(document, editorHere()))
    },
  },
  {
    id: 'notes.copy-block-link',
    label: 'Copy link to block',
    run: () => {
      const document = documentHere()
      const editor = editorHere()
      if (!document || !editor) return false
      void copyText(blockReferenceAt(document, editor))
    },
  },
  {
    id: 'notes.outline',
    label: 'Show outline',
    run: () => {
      useInspector.setState({ open: true })
      useClosedTools.getState().show('outline')
    },
  },
  {
    id: 'notes.shortcuts',
    label: 'Change keyboard shortcuts',
    run: () => useShortcutsDialog.setState({ open: true }),
  },
]

let installed = false

/** Installs the defaults once; a later registration of the same id replaces one. */
export function installDefaultNotesCommands() {
  if (installed) return
  installed = true
  for (const command of DEFAULT_NOTES_COMMANDS) registerNotesCommand(command)
}
