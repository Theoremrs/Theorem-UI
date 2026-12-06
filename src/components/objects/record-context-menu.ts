// SOURCING: the shared context menu (context-actions contextMenuHandlers) at a record's identity, lifted from the collection block so the library and a page's collection open the same menu; canvas-agent recordSourceOf and composer-state noteSource for what a Theorem action may read, the note as cached by TanStack Query. Design amendment 1.2 §5 (W06): one owner for right-click on every surface.
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { bindDuplicate } from './views/duplicate'
import { contextMenuHandlers } from '@/components/context-actions/context-actions'
import type { ContextTarget } from '@/components/context-actions/context-actions'
import { noteSource } from '@/components/canvas/composer-state'
import { recordSourceOf } from '@/lib/theorem/canvas-agent'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import type { ObjectEntry } from '@/lib/objects/library'

/**
 * Right-click and the menu key on anything marked `data-object-ref`: the menu
 * acts on that object alone, read at the revision shown.
 */
export function useRecordContextMenu(
  entries: readonly ObjectEntry[],
  origin: Extract<ContextTarget['origin'], 'collection' | 'library'>,
  scope?: ContextTarget['scope'],
) {
  const queryClient = useQueryClient()
  useEffect(() => bindDuplicate(queryClient), [queryClient])
  return contextMenuHandlers((element): ContextTarget | undefined => {
    const ref = element
      .closest('[data-object-ref]')
      ?.getAttribute('data-object-ref')
    const entry = ref && entries.find((e) => e.ref === ref)
    if (!entry) return undefined
    const note =
      entry.documentId &&
      queryClient.getQueryData<Note>(noteKey(entry.documentId))
    return {
      origin,
      sources: note ? [noteSource(note, undefined, undefined)] : [],
      records: recordSourceOf(entry),
      entry,
      ...(scope ? { scope } : {}),
    }
  })
}
