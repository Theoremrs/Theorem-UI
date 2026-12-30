// SOURCING: @tanstack/react-query for the read, lib/theorem/notes-index/blocks (the block and section routes) and lib/theorem/notes (the shared note: its revision).
import { useQuery } from '@tanstack/react-query'
import { readSlice } from '@/lib/theorem/notes-index/blocks'
import type { Slice } from '@/lib/theorem/notes-index/blocks'
import { useNote } from '@/lib/theorem/notes'

/** The blocks of the part of a note a slice names, read again whenever the note is written. */
export function useSliceBlocks(documentId: string, slice: Slice) {
  const note = useNote(documentId)
  const position = note.data?.revision.position
  return useQuery({
    queryKey: [
      'theorem',
      'transclusion',
      documentId,
      slice.heading ?? '',
      slice.headingBlockId ?? '',
      slice.block ?? '',
      position,
    ],
    queryFn: () => readSlice(documentId, slice),
    enabled: Boolean(documentId) && !!note.data,
  })
}
