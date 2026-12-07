// SOURCING: `isEditableNote` (lib/theorem/note-canonical: the one-paragraph
// layout a note's Markdown is written into) over the note the document read
// returned.
//
// Which editor a note opens in is one rule, not a per-note choice: a document
// the Markdown editor can carry is edited as Markdown, and a document that is a
// block tree it would flatten is edited by the block engine
// (note-engine-editor.tsx). The rule is read off the document's own canonical
// bytes, so a note written by any writer lands in the editor that can represent
// it.
import { isEditableNote } from '@/lib/theorem/note-canonical'
import type { Note } from '@/lib/theorem/notes'

/**
 * Whether this note is the block engine's to edit.
 *
 * True for a writable note whose canonical document is not the one-paragraph
 * Markdown layout: a block tree, which the Markdown editor would flatten and
 * whose Markdown write would be refused.
 */
export function isEngineNote(note: Note): boolean {
  if (!note.editable) return false
  // No inline canonical (an artifact reference): nothing to read the layout
  // from, so the Markdown editor keeps it.
  if (note.canonical === undefined) return false
  return !isEditableNote(note.canonical)
}
