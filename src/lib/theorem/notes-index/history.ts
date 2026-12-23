// SOURCING: the @theoremharness/sdk documents client (revisions, purge, emptyTrash, through lib/theorem/client), components/notes/page/page-edit and lib/pages/page-restore (a page restored as page operations, its blocks keeping their ids), @automerge/automerge to read a revision's page, @tanstack/react-query. Contract: "Documents v2 additions" in docs/plans/notes-port/contracts.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { hasStatus, isStorageLimit, mutate, theorem } from '../client'
import type { Theorem } from '../client'
import { nextPageParams, refreshLibrary, shelfRequest } from '../note-library'
import * as A from '@automerge/automerge'
import type { PageRoot } from '@theorem/automerge-editorjs'
import { editPageNote } from '@/components/notes/page/page-edit'
import { restorePage } from '@/lib/pages/page-restore'
import { fetchNote, isPageNote, noteKey } from '../notes'
import type { Note } from '../notes'

const SCHEMA = 'theorem-document/2'

const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

/** `at` is milliseconds since the epoch, or null when the revision has no time. */
export type RevisionEntry = Theorem.DocumentRevisionList.Revisions.Item
export type RevisionContent = {
  revision: number
  markdown: string
  /** The revision's canonical bytes when the server sent them inline: a page restores from these. */
  canonical?: Uint8Array
}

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
    snapshot?: { canonical?: { placement?: string; bytesBase64?: string } }
  }
  const inline = wire.snapshot?.canonical
  return {
    revision: wire.revision,
    markdown: wire.markdown ?? wire.markdown_projection ?? '',
    ...(inline?.placement === 'inline' && inline.bytesBase64
      ? { canonical: fromBase64(inline.bytesBase64) }
      : {}),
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

/**
 * How a page is edited from outside its editor: the page note's own `editPageNote`, which a test replaces with
 * one that opens the note over a fake authority.
 */
export type EditPage = typeof editPageNote

export function useRestoreRevision(
  documentId: string,
  edit: EditPage = editPageNote,
) {
  const queryClient = useQueryClient()
  return useMutation({
    // A page is restored as page operations on its live blocks, which keep their ids, so history only
    // grows. A note that is not a page, or a revision that holds no page, is not restored from its Markdown.
    mutationFn: async (content: RevisionContent) => {
      const note =
        queryClient.getQueryData<Note>(noteKey(documentId)) ??
        (await fetchNote(documentId))
      if (!isPageNote(note) || !content.canonical)
        throw new Error('This revision cannot be restored here.')
      const old = A.load<PageRoot>(content.canonical)
      await edit(documentId, 'restore', (session, capabilities) =>
        restorePage(session, old, capabilities),
      )
    },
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

async function inTrash(documentId: string) {
  const { includeAgentEncoded, queryParams } = shelfRequest('trash')
  let next: ReturnType<typeof nextPageParams>
  do {
    const listed = await theorem().documents.list(
      { schema: SCHEMA, limit: 100, includeAgentEncoded, ...next },
      { queryParams },
    )
    if (listed.documents.some((entry) => entry.documentId === documentId))
      return true
    next = nextPageParams(listed)
  } while (next)
  return false
}

/**
 * Whether a refused Delete forever removed the note all the same. A full server
 * can also refuse to read a note it no longer has, so a read refused for want of
 * room is settled by whether the Trash still lists it. Any other failed read
 * says nothing about the note.
 */
async function removedAllTheSame(documentId: string) {
  try {
    await fetchNote(documentId)
    return false
  } catch (error) {
    return (
      hasStatus(error, 404) ||
      (isStorageLimit(error) && !(await inTrash(documentId)))
    )
  }
}

export function useDeleteForever() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (documentId: string) => {
      try {
        await deleteForever(documentId)
      } catch (refusal) {
        // When that cannot be told either, the refusal stands.
        if (!(await removedAllTheSame(documentId).catch(() => false)))
          throw refusal
      }
    },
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
