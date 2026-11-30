// SOURCING: @tanstack/react-router (a note is /notes/$documentId, as useOpenObject opens one), @tanstack/react-query (the library of notes refreshes when a period's note is made)
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { refreshLibrary } from '@/lib/theorem/note-library'
import {
  openPeriodic,
  periodicDocumentId,
} from '@/lib/theorem/notes-index/periodic'
import type { Period } from '@/lib/theorem/notes-index/periodic'

/**
 * Opens the note for a period (Today, a calendar day, the week or month) in
 * the notes pane, making it first when this is the first time. Resolves to
 * the note's document id.
 */
export function useOpenPeriodic() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return useCallback(
    async (period: Period, date: Date) => {
      const note = await openPeriodic(period, date)
      if (note.created) void refreshLibrary(queryClient)
      const documentId = periodicDocumentId(note)
      if (!documentId) throw new Error(`${note.path} has no document to open`)
      await navigate({ to: '/notes/$documentId', params: { documentId } })
      return documentId
    },
    [navigate, queryClient],
  )
}
