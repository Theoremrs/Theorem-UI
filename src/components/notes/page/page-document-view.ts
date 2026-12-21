// SOURCING: none; a JavaScript Proxy over `NoteEngineDocument` (../engine/document).
//
// A note's page is one document shared by every editor open on it (a pane, canvas cards, a slide), but each
// editor shows its own part of it. The features that write to the page (paste and drop, tasks, moving
// blocks, asks, agent edits) reach it through the editor's `documentRef`; this is the document as one
// editor sees it: the same session, sync and capabilities, with `owner` the editor's own, which knows what
// part of the page that editor shows. A block any of those features writes then lands where the editor
// shows it, with no feature holding a copy of the rule.
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import type { NoteEngineDocument } from '../engine/document'

export function documentAsEditorSees(document: NoteEngineDocument, owner: PageOwner): NoteEngineDocument {
  return new Proxy(document, {
    get(target, name) {
      if (name === 'owner') return owner
      const member = Reflect.get(target, name, target) as unknown
      // Methods act on the shared document, never on the view: its holders and timers are the document's.
      return typeof member === 'function' ? member.bind(target) : member
    },
  })
}
