// SOURCING: the vault client's own event loop (lib/workspace/theorem-client's long poll of /events, one per vault and shared with Vault through workspaceClient; Documents v2 writes appear in it too) subscribed to for Notes, with @tanstack/react-query invalidation. The loop already tags each event `app` when this page's client id caused it, so the skipping is the loop's own origin, not a second bookkeeping.
import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { fetchNote, noteKey, noteLibraryKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import type { WorkspaceEvent } from '@/lib/workspace/types'
import { NOTES_INDEX_KEY } from './notes-index/links'
import { documentIdOfEntryId, useNotesVault } from './notes-index/paths'

/**
 * Takes the server's revision of an open note when the person has nothing
 * unsaved in it; unsaved text is never replaced (the save merges or reports a
 * conflict, notes.ts). A note nobody has open is left to be read when it is.
 */
export async function refreshOpenNote(client: QueryClient, documentId: string) {
  const unsaved = (note: Note | undefined) =>
    !note || note.markdown !== note.savedMarkdown
  const held = client.getQueryData<Note>(noteKey(documentId))
  if (!held || unsaved(held)) return
  const next = await fetchNote(documentId)
  const now = client.getQueryData<Note>(noteKey(documentId))
  if (unsaved(now) || String(next.revision) === String(now!.revision)) return
  client.setQueryData(noteKey(documentId), next)
}

const documentOf = (event: WorkspaceEvent) => {
  switch (event.type) {
    case 'created':
    case 'changed':
      return (
        event.entry.theorem?.documentId ?? documentIdOfEntryId(event.entry.id)
      )
    case 'deleted':
    case 'renamed':
      return documentIdOfEntryId(event.id)
    default:
      return undefined
  }
}

/**
 * The handler for one vault's events. Changes this page's own client made are
 * skipped (its writers refresh what they touched); a change from anywhere
 * else is collected until Theorem has indexed it, then the lists, every
 * note's links, backlinks, mentions and suggestions, and the open notes it
 * names are refreshed. A resync, which means events may have been missed,
 * refreshes everything held.
 */
export function createNotesEventHandler(
  client: QueryClient,
  refresh: typeof refreshOpenNote = refreshOpenNote,
) {
  let pending = new Set<string>()
  let foreign = false
  const everything = () => {
    void client.invalidateQueries({ queryKey: NOTES_INDEX_KEY })
    void client.invalidateQueries({ queryKey: noteLibraryKey })
    for (const [key] of client.getQueriesData<Note>({
      queryKey: ['theorem', 'note'],
    })) {
      const id = key[2]
      if (typeof id === 'string') void refresh(client, id)
    }
  }
  return (event: WorkspaceEvent) => {
    if (event.type === 'resync') {
      pending = new Set()
      foreign = false
      return everything()
    }
    if (event.type === 'indexed') {
      if (!foreign) return
      const ids = pending
      pending = new Set()
      foreign = false
      void client.invalidateQueries({ queryKey: NOTES_INDEX_KEY })
      void client.invalidateQueries({ queryKey: noteLibraryKey })
      for (const id of ids) void refresh(client, id)
      return
    }
    if (event.origin === 'app') return
    foreign = true
    const id = documentOf(event)
    if (id) pending.add(id)
  }
}

/** Mount once under Notes: keeps its lists, links and open notes current with the vault's events. */
export function useNotesEvents(client: QueryClient) {
  const vault = useNotesVault()
  useEffect(() => {
    if (!vault) return
    return vault.subscribe(createNotesEventHandler(client))
  }, [vault, client])
}
