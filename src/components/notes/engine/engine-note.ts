// SOURCING: the note the document read returned (`Note.canonical`: the
// `automerge/1` page bytes) and the block engine (note-engine-editor.tsx).
//
// Which editor a note opens in is one rule, not a per-note choice: an ordinary
// writable note is a page and always opens in the block editor. A saved
// artifact, a legacy read-only document and an agent-encoded note are not
// ordinary notes -- `Note.editable` is false for each -- and keep their own
// paths. There is no Loro one-paragraph layout to detect any more.
import type { Note } from '@/lib/theorem/notes'

/**
 * Whether this note is the block engine's to edit.
 *
 * True for every writable note with inline page bytes. The Markdown editor
 * would flatten a page's block tree, so an ordinary note never opens there.
 */
export function isEngineNote(note: Note): boolean {
  if (!note.editable) return false
  // No inline canonical (an artifact reference): nothing to open as a page, so
  // the artifact keeps the path it already had.
  if (note.canonical === undefined) return false
  return true
}
