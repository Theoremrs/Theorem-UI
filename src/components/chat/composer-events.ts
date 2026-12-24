// SOURCING: the protocol between the composer's controls (+ menu, skills,
// attachment previews) and its input, which was a Markdown editor and is now
// the Document Engine profile. The events and the two writes live here, apart
// from either editor, so a control can address the input without importing an
// editor that touches the DOM at module load: a server render of the shell (the
// /login route) has no `Element`, and Editor.js's bundle is evaluated on import.
//
// Neither editor is named here. What a control needs from "the input" is the
// wrapper it is mounted in and the element its caret sits in, and both editors
// state those in the same terms: the composer wrapper carries its own class,
// and the caret's surface is the appearance part of an editor viewport (the
// Markdown editor's ProseMirror element, the profile's block holder).

/** The event a control dispatches on the editor to write text at the end of the
 draft. */
export const COMPOSER_INSERT = 'theorem:composer-insert'

/** The event a control dispatches on the editor to paste text at the caret. */
export const COMPOSER_PASTE = 'theorem:composer-paste'

/** The event a control dispatches on the editor to take a pick's words out of
 the draft. An editor that did so cancels it. */
export const COMPOSER_REMOVE_PICK = 'theorem:composer-remove-pick'

/** The composer wrapper an element belongs to, whichever editor is mounted. */
const editorIn = (from: Element | null) =>
  from
    ?.closest('[data-slot="aui_composer-shell"]')
    ?.querySelector('.theorem-composer')

/** The element a caret sits in, once an editor has taken the text. */
const CARET_TARGET = '[data-appearance-part="editor-viewport"], .ProseMirror'

/** Inserts text at the end of the draft, or opens an empty code block there. */
export function insertInComposer(from: Element | null, text?: string) {
  editorIn(from)?.dispatchEvent(
    new CustomEvent(COMPOSER_INSERT, { detail: text }),
  )
}

/**
 * Pastes text into the draft at the caret, as the editor pastes it from the
 * clipboard. Answers with the editor's element when it took the text, for the
 * caller to focus once it can: a closing modal dialog still holds the rest of
 * the page inert.
 */
export function pasteInComposer(from: Element | null, text: string) {
  const editor = editorIn(from)
  const took =
    !!editor &&
    !editor.dispatchEvent(
      new CustomEvent(COMPOSER_PASTE, { detail: text, cancelable: true }),
    )
  return took ? editor.querySelector<HTMLElement>(CARET_TARGET) : null
}

/**
 * Takes every mention of a pick out of the draft, as one step a person can
 * undo. False when the draft has no editor that could.
 */
export function removePickInComposer(from: Element | null, pick: string) {
  const editor = editorIn(from)
  return (
    !!editor &&
    !editor.dispatchEvent(
      new CustomEvent(COMPOSER_REMOVE_PICK, { detail: pick, cancelable: true }),
    )
  )
}
