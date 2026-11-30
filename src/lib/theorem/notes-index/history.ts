// SOURCING: theoremJson (the SDK passthrough, for the revisions routes the vendored SDK has no client for yet), notes.ts saveNote (the one Files write a note body is saved through), @tanstack/react-query. Contract: "Documents v2 additions" in docs/plans/notes-port/contracts.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mutate } from '../client'
import { refreshLibrary } from '../note-library'
import { noteKey, saveNote } from '../notes'
import { theoremJson } from '../passthrough'

const BASE = '/api/documents/v2'
const SCHEMA = 'theorem-document/2'

export type RevisionAuthor = { kind: 'person' | 'agent'; id: string }
export type RevisionEntry = {
  revision: number
  at: string
  author: RevisionAuthor
  summary?: string
}
export type RevisionContent = { revision: number; markdown: string }

const enc = encodeURIComponent
/** Under its own root, so a change to the note's cache entry does not also refetch its revisions. */
export const historyKey = (documentId: string) =>
  ['theorem', 'note-history', documentId] as const

export const listRevisions = async (documentId: string) =>
  (
    await theoremJson<{ revisions: RevisionEntry[] }>(
      `${BASE}/documents/${enc(documentId)}/revisions?schema=${enc(SCHEMA)}`,
    )
  ).revisions

export async function readRevision(documentId: string, revision: number) {
  const wire = await theoremJson<{
    revision: number
    markdown?: string
    markdown_projection?: string
  }>(
    `${BASE}/documents/${enc(documentId)}/revisions/${revision}?schema=${enc(SCHEMA)}`,
  )
  return {
    revision: wire.revision,
    markdown: wire.markdown ?? wire.markdown_projection ?? '',
  } satisfies RevisionContent
}

/** Newest first, as the History view lists them. */
export const useRevisions = (documentId: string) =>
  useQuery({
    queryKey: historyKey(documentId),
    queryFn: async () =>
      (await listRevisions(documentId)).sort((a, b) => b.revision - a.revision),
  })

export const useRevisionContent = (documentId: string, revision?: number) =>
  useQuery({
    queryKey: [...historyKey(documentId), revision],
    queryFn: () => readRevision(documentId, revision!),
    enabled: revision !== undefined,
  })

export function useRestoreRevision(documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    // An old revision's text becomes the note's body through its own save, so
    // Theorem merges it onto the head and history only grows.
    mutationFn: (markdown: string) =>
      saveNote(queryClient, documentId, markdown),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: noteKey(documentId) })
      void queryClient.invalidateQueries({ queryKey: historyKey(documentId) })
      void refreshLibrary(queryClient)
    },
  })
}

/** Remove a retired note for good (D15: only ever asked for by a person). */
export const deleteForever = (documentId: string) =>
  mutate((headers) =>
    theoremJson<unknown>(
      `${BASE}/documents/${enc(documentId)}?permanent=true&schema=${enc(SCHEMA)}`,
      { method: 'DELETE', headers },
    ),
  )

export const emptyTrash = () =>
  mutate((headers) =>
    theoremJson<unknown>(`${BASE}/trash/emptying`, {
      method: 'POST',
      headers,
      body: { schema: SCHEMA },
    }),
  )

export function useDeleteForever() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteForever,
    onSuccess: (_r, documentId) => {
      queryClient.removeQueries({ queryKey: noteKey(documentId) })
      void refreshLibrary(queryClient)
    },
  })
}

export function useEmptyTrash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: emptyTrash,
    onSuccess: () => void refreshLibrary(queryClient),
  })
}
