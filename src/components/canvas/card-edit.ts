// SOURCING: none; the decision a double-click on a note card makes (canvas.tsx `activate`).
import type { Note } from '@/lib/theorem/notes'
import { EDIT_ZOOM } from './zoom'

/**
 * Whether a double-click on a card edits the note in the card: any note the person may edit, an image, an
 * embed or a diagram too, once the card is large enough on screen to type in. Otherwise the note opens in
 * the Notes panel.
 */
export const editsInCard = (note: Pick<Note, 'editable'> | undefined, zoom: number): boolean =>
  note?.editable === true && zoom >= EDIT_ZOOM
