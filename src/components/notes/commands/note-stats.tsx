// SOURCING: useNote (the note's latest local Markdown, which moves as it is typed), countText, and useNoteDates (the summary's created_at and updated_at); Info's own Prop rows draw them
import { useNote } from '@/lib/theorem/notes'
import { useNoteDates } from '@/lib/theorem/notes-index/note-dates'
import { countText } from './text-stats'

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/** The note's words, characters, and created and edited dates, for a row each. */
export function useNoteFacts(documentId: string) {
  const note = useNote(documentId).data
  const dates = useNoteDates(documentId, note?.revision.position).data
  return {
    ...(note ? countText(note.markdown) : {}),
    created: dates?.createdAt && dateFormat.format(dates.createdAt),
    edited: dates?.updatedAt && dateFormat.format(dates.updatedAt),
  }
}
