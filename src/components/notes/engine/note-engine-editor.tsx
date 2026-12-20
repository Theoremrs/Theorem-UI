// SOURCING: Re-exports the unified Notes Automerge + EditorCN editor (../page/note-page-editor) so
// callers and suites using `NoteEngineEditor` or `NotePageEditor` share the exact same single authority.
export {
  NotePageEditor as NoteEngineEditor,
  paneOnScreen,
} from '../page/note-page-editor'
export type { NotePageEditorProps as NoteEngineEditorProps } from '../page/note-page-editor'
