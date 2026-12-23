// SOURCING: the @theoremharness/sdk documents client (revisions, purge, emptyTrash, through lib/theorem/client), notes.ts saveNote (the one Files write a note body is saved through), @tanstack/react-query. Contract: "Documents v2 additions" in docs/plans/notes-port/contracts.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mutate, theorem } from '../client'
import type { Theorem } from '../client'
import { refreshLibrary } from '../note-library'
import { noteKey, saveNote } from '../notes'

const SCHEMA = 'theorem-document/2'

/** `at` is milliseconds since the epoch, or null when the revision has no time. */
export type RevisionEntry = Theorem.DocumentRevisionList.Revisions.Item
export type RevisionContent = { revision: number; markdown: string }

/** Under its own root, so a change to the note's cache entry does not also refetch its revisions. */
export const historyKey = (documentId: string) =>
  ['theorem', 'note-history', documentId] as const

export const listRevisions = async (documentId: string) =>
  (await theorem().documents.listRevisions({ documentId, schema: SCHEMA }))
    .revisions

export async function readRevision(documentId: string, revision: number) {
  const wire = (await theorem().documents.readRevision({
    documentId,
    revision: String(revision),
    schema: SCHEMA,
  })) as {
    revision: number
    markdown?: string
    markdown_projection?: string
  }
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
    theorem().documents.purge({
      ...headers,
      documentId,
      permanent: true,
      schema: SCHEMA,
    }),
  )

export const emptyTrash = () =>
  mutate((headers) => theorem().documents.emptyTrash(headers))

export function useDeleteForever() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteForever,
    onSuccess: (_r, documentId) =>
      queryClient.removeQueries({ queryKey: noteKey(documentId) }),
    // A request that reports a refusal can still have removed the note.
    onSettled: () => void refreshLibrary(queryClient),
  })
}

export function useEmptyTrash() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: emptyTrash,
    // A refusal can come partway: the notes already removed have to leave the list.
    onSettled: () => void refreshLibrary(queryClient),
  })
}
