// SOURCING: @theoremharness/sdk documents client (Theorem Documents v2: list, retire, restore, promote), @tanstack/react-query (the library's pages and its mutations)
//
// Notes mode's library: every Theorem document the person can open, the ones
// an agent encoded among them, and the Trash. One note's text and its saves
// live in notes.ts; this file only lists, removes, restores and promotes.
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { settleClosedEngineNote } from '@/components/notes/engine/document'
import { mutate, theorem } from './client'
import type { MutationHeaders, Theorem } from './client'
import {
  createNote,
  isRetired,
  noteKey,
  noteLibraryKey,
  primeNote,
  settleNote,
} from './notes'
import type { SaveStatus } from './notes'
import { needsEveryPage, sortNotes } from './note-order'
import type { ListedNote, NoteOrder } from './note-order'

const SCHEMA = 'theorem-document/2'
const PAGE_SIZE = 50

export type NoteEntry = {
  documentId: string
  title: string
  /** Written by a person, or encoded by an agent from its memory. */
  source: 'authored' | 'encoded'
  retired: boolean
  /** The document the row opens: an encoded note already made editable opens its copy. */
  opens: string
  /** Present while an encoded note can still be made editable. */
  promotion?: { memoryDocId: string; contentAddress: string }
}

/** What a row needs, from a listed summary or an open note. */
export type NoteFacts = Pick<
  Theorem.DocumentSummary,
  'documentId' | 'title' | 'origin'
> & { retired: boolean }

export const summaryFacts = (summary: Theorem.DocumentSummary): NoteFacts => ({
  ...summary,
  retired: isRetired(summary),
})

export function noteEntry(facts: NoteFacts): NoteEntry {
  const { origin } = facts
  const base = {
    documentId: facts.documentId,
    title: facts.title.trim() || 'Untitled note',
    retired: facts.retired,
  }
  if (origin.kind !== 'agent_encoded')
    return { ...base, source: 'authored', opens: facts.documentId }
  return origin.promotedDocumentId
    ? { ...base, source: 'encoded', opens: origin.promotedDocumentId }
    : {
        ...base,
        source: 'encoded',
        opens: facts.documentId,
        promotion: {
          memoryDocId: origin.sourceMemoryDocId,
          contentAddress: origin.contentAddress,
        },
      }
}

/**
 * What a row's icon says about its note: written and saved, being written,
 * refused by Theorem, an agent's own, or an agent's made editable as a copy.
 */
export type NoteMark = 'written' | 'editing' | 'unsaved' | 'agent' | 'copied'

export function noteMark(entry: NoteEntry, status?: SaveStatus): NoteMark {
  if (entry.source === 'encoded') return entry.promotion ? 'agent' : 'copied'
  if (status === 'pending' || status === 'saving') return 'editing'
  if (status === 'conflict' || status === 'error') return 'unsaved'
  return 'written'
}

export const nextPageParams = (page: Theorem.DocumentPage) =>
  page.nextCursor && {
    afterUpdatedPosition: page.nextCursor.afterUpdatedPosition,
    afterDocumentId: page.nextCursor.afterDocumentId,
  }

export type Lifecycle = 'retire' | 'restore'

/** The request that moves a document to the Trash or back, at the revision the person saw. */
export function lifecycleRequest(
  summary: Pick<Theorem.DocumentSummary, 'documentId' | 'revision'>,
  headers: MutationHeaders,
): Theorem.RetireDocumentRequest & Theorem.RestoreDocumentRequest {
  return {
    ...headers,
    'If-Match': String(summary.revision.position),
    documentIdPath: summary.documentId,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    documentId: summary.documentId,
    expectedRevision: summary.revision,
  }
}

/** Refetch every list of notes: a save can rename one, a removal moves it. */
export const refreshLibrary = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: noteLibraryKey })

/**
 * Where a note is kept: the person's own notes, the Agent notes folder of what
 * agents wrote to their memory, or the Trash.
 */
export type NoteShelf = 'notes' | 'agent' | 'trash'

/** What Theorem is asked for to fill a shelf. */
export function shelfRequest(shelf: NoteShelf): {
  includeAgentEncoded: boolean
  queryParams?: Record<string, string>
} {
  if (shelf === 'agent')
    return {
      includeAgentEncoded: true,
      queryParams: { origin: 'agent_encoded' },
    }
  if (shelf === 'trash')
    return { includeAgentEncoded: false, queryParams: { retired: 'only' } }
  return { includeAgentEncoded: false }
}

/** Whether a row belongs on a shelf, so a server that ignores a filter cannot mix them. */
export const onShelf = (entry: NoteEntry, shelf: NoteShelf) =>
  shelf === 'trash'
    ? entry.retired
    : !entry.retired && (entry.source === 'encoded') === (shelf === 'agent')

/** A listed summary as a row that knows where it stands in Theorem's history. */
export const listedNote = (summary: Theorem.DocumentSummary): ListedNote => ({
  ...noteEntry(summaryFacts(summary)),
  createdPosition: summary.createdPosition,
  updatedPosition: summary.updatedPosition,
})

/**
 * A shelf's notes in `order`; `query` searches titles and text. Theorem pages
 * by last edit, so any other order reads every page before it is shown.
 */
export function useNoteLibrary(
  query: string,
  shelf: NoteShelf,
  order: NoteOrder = 'edited',
) {
  const search = query.trim() || undefined
  const { includeAgentEncoded, queryParams } = shelfRequest(shelf)
  const library = useInfiniteQuery({
    queryKey: [...noteLibraryKey, shelf, search],
    initialPageParam: undefined as ReturnType<typeof nextPageParams>,
    queryFn: ({ pageParam }) =>
      theorem().documents.list(
        {
          schema: SCHEMA,
          limit: PAGE_SIZE,
          includeAgentEncoded,
          query: search,
          ...pageParam,
        },
        queryParams ? { queryParams } : undefined,
      ),
    getNextPageParam: nextPageParams,
    select: (data) =>
      sortNotes(
        data.pages
          .flatMap((page) => page.documents)
          .map(listedNote)
          .filter((entry) => onShelf(entry, shelf)),
        order,
      ),
    staleTime: 10_000,
  })
  const every = needsEveryPage(order)
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = library
  useEffect(() => {
    if (every && hasNextPage && !isFetchingNextPage && !isError)
      void fetchNextPage()
  }, [every, hasNextPage, isFetchingNextPage, isError, fetchNextPage])
  return library
}

export function useNewNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => createNote(''),
    onSuccess: (note) => {
      primeNote(queryClient, note)
      void refreshLibrary(queryClient)
    },
  })
}

/**
 * Move a note to the Trash, or bring it back, at its current revision.
 *
 * `settle` is a test's engine settlement bound to its own dependencies: a
 * sidebar can Trash a note that was never opened after a relaunch, so the
 * default checks the app's durable outbox even when the note is not cached.
 */
export function useNoteLifecycle(
  settle: (documentId: string) => Promise<void> = settleClosedEngineNote,
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      action,
      documentId,
    }: {
      action: Lifecycle
      documentId: string
    }) => {
      // The Trash keeps the revision it retires, so it is the latest text.
      if (action === 'retire') {
        await settleNote(queryClient, documentId)
        await settle(documentId)
      }
      const { summary } = await theorem().documents.get({
        documentId,
        schema: SCHEMA,
      })
      return mutate((headers) => {
        const request = lifecycleRequest(summary, headers)
        return action === 'retire'
          ? theorem().documents.retire(request)
          : theorem().documents.restore(request)
      })
    },
    onSuccess: (_receipt, { documentId }) => {
      void queryClient.invalidateQueries({ queryKey: noteKey(documentId) })
      void refreshLibrary(queryClient)
    },
  })
}

/** Make an agent-encoded note editable: Theorem copies it into an authored document. */
export function usePromoteNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      memoryDocId,
      contentAddress,
      title,
    }: NonNullable<NoteEntry['promotion']> & { title: string }) =>
      mutate((headers) =>
        theorem().documents.promote({
          ...headers,
          memoryDocId,
          schema: SCHEMA,
          idempotencyKey: headers['Idempotency-Key'],
          sourceMemoryDocId: memoryDocId,
          expectedContentAddress: contentAddress,
          title,
        }),
      ),
    onSuccess: () => void refreshLibrary(queryClient),
  })
}
