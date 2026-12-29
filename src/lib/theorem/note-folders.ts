// SOURCING: the @theoremharness/sdk client (documents.collections, documents.filings and the document's own membership writes, through lib/theorem/client), @tanstack/react-query (the folders, the memberships and the moves between them), the Documents v2 client for a note's current revision
//
// Notes mode's folders are Theorem's document collections. A note may sit in
// several of them (S4-4, decision G: a membership is a set), and each of those is
// one receipted membership write: `assertMembership` adds one beside the others,
// `retireMembership` retires exactly the one named.
//
// Filing is a different act, and stays one: it places a note on one shelf, and a
// correction to the latest filing moves that one shelf (the explicit `Move to`).
// A correction takes the shelf it moved from with it and touches no other
// membership, so filing and membership never overwrite each other. The one shelf
// that cannot be retired by a membership write is the filed one: an arriving item
// is always sorted somewhere, so Theorem refuses that retire and the shelf is
// moved instead.
//
// The collection Theorem makes when it files into nothing, named
// HOME_COLLECTION, is the top level, so a note in it, or in no folder, sits loose
// beside the folders.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mutate, theorem } from './client'
import type { MutationHeaders, Theorem } from './client'
import type { NoteEntry } from './note-library'

const SCHEMA = 'theorem-document/2'

/** The name Theorem gives the collection it files into when there is none. */
export const HOME_COLLECTION = 'Notes'

export type Collection = {
  collectionId: string
  name: string
  kind: 'manual' | 'auto'
  documentIds: string[]
  /** The folder this one sits in; a Theorem that does not nest leaves it out. */
  parentId?: string | null
}

type CollectionPage = { collections: Collection[] }

type FilingReceipt = { receiptId: string; destinationCollectionId: string }

export type NoteFolder = Pick<Collection, 'collectionId' | 'name'> & {
  /** The folder this one sits in, or null at the top level. */
  parentId: string | null
}

export type NoteFolders = {
  folders: NoteFolder[]
  /** The top level's collection, once Theorem has made it. */
  homeId?: string
  /**
   * The folders each note is in, in Theorem's order; a loose note has none. A
   * note is listed in each folder it holds, never twice in one.
   */
  foldersOf: ReadonlyMap<string, readonly string[]>
}

const isHome = (collection: Collection) =>
  collection.kind === 'auto' && collection.name === HOME_COLLECTION

/** Theorem's collections as folders, in the order Theorem lists them (by name). */
export function noteFolders(collections: Collection[]): NoteFolders {
  const home = collections.find(isHome)
  const kept = collections.filter((collection) => collection !== home)
  const listed = new Set(kept.map((collection) => collection.collectionId))
  const foldersOf = new Map<string, string[]>()
  for (const collection of kept)
    for (const documentId of collection.documentIds) {
      const held = foldersOf.get(documentId)
      if (held === undefined)
        foldersOf.set(documentId, [collection.collectionId])
      // One membership per note and folder, whatever the wire repeats.
      else if (!held.includes(collection.collectionId))
        held.push(collection.collectionId)
    }
  return {
    folders: kept.map(({ collectionId, name, parentId }) => ({
      collectionId,
      name,
      // A parent that is not listed (gone, or the top level's) leaves it on top.
      parentId: parentId && listed.has(parentId) ? parentId : null,
    })),
    homeId: home?.collectionId,
    foldersOf,
  }
}

/** The folders inside one, or at the top level with null, in Theorem's order. */
export const subfolders = (folders: NoteFolder[], parentId: string | null) =>
  folders.filter((folder) => folder.parentId === parentId)

/**
 * Whether a folder can move into `into` (null: the top level). Not where it
 * already is, and never into itself or a folder inside it.
 */
export function canNest(
  folders: NoteFolder[],
  folderId: string,
  into: string | null,
): boolean {
  const parentOf = new Map(folders.map((f) => [f.collectionId, f.parentId]))
  if (parentOf.get(folderId) === into) return false
  for (let at = into; at !== null; at = parentOf.get(at) ?? null)
    if (at === folderId) return false
  return true
}

/**
 * The names of the folders a note is filed in, outermost first.
 *
 * The filing receipt names the one shelf that is the note's primary, so that is
 * the path shown; a receipt for the top level names no folder, so a note filed
 * there shows the one folder it is in instead. With no receipt at all only a
 * single membership is unambiguous, and a note in several folders shows no path
 * rather than one picked for it.
 */
export function folderPath(
  folders: NoteFolders | undefined,
  documentId: string,
  filedId?: string,
) {
  if (!folders) return []
  const held = folders.foldersOf.get(documentId) ?? []
  const byId = new Map(folders.folders.map((f) => [f.collectionId, f]))
  const path: string[] = []
  const seen = new Set<string>()
  const filed = filedId !== undefined && byId.has(filedId) ? filedId : undefined
  let id = filed ?? (held.length === 1 ? held[0] : undefined)
  while (id && !seen.has(id)) {
    seen.add(id)
    const folder = byId.get(id)
    if (!folder) break
    path.unshift(folder.name)
    id = folder.parentId ?? undefined
  }
  return path
}

/**
 * The loose notes, and the notes of each folder, by the document each row opens.
 *
 * A note is in every folder it holds, so a note in two folders is listed in
 * both; within one folder it is listed once, however many times the wire named
 * it.
 */
export function placeNotes<T extends NoteEntry>(
  entries: T[],
  foldersOf: ReadonlyMap<string, readonly string[]>,
) {
  return {
    loose: entries.filter((entry) => !foldersOf.has(entry.opens)),
    inFolder: (collectionId: string) =>
      entries.filter((entry) =>
        foldersOf.get(entry.opens)?.includes(collectionId),
      ),
  }
}

/**
 * The name a new folder gets. Theorem reuses a collection that already has the
 * name asked for, so a taken name, or the top level's, gets the next number.
 */
export function folderName(wanted: string, taken: string[]): string {
  const base = wanted.trim() || 'Untitled folder'
  const used = new Set(
    [...taken, HOME_COLLECTION].map((name) => name.toLowerCase()),
  )
  if (!used.has(base.toLowerCase())) return base
  let n = 2
  while (used.has(`${base} ${n}`.toLowerCase())) n += 1
  return `${base} ${n}`
}

/**
 * The name a folder is renamed to, or undefined when the rename changes
 * nothing. A name another folder beside it has gets the next number.
 */
export function renamed(
  folders: NoteFolder[],
  folder: NoteFolder,
  wanted: string,
): string | undefined {
  const name = wanted.trim()
  if (!name || name === folder.name) return
  const siblings = subfolders(folders, folder.parentId)
    .filter((f) => f.collectionId !== folder.collectionId)
    .map((f) => f.name)
  return folderName(name, siblings)
}

export function folderRequest(
  name: string,
  kind: Collection['kind'],
  headers: MutationHeaders,
  parentId: string | null = null,
) {
  return {
    ...headers,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    name,
    kind,
    ...(parentId === null ? {} : { parentId }),
  }
}

/** A rename, a move (parentId null: to the top level), or both. */
export type FolderChange = { name?: string; parentId?: string | null }

export function updateRequest(
  collectionId: string,
  change: FolderChange,
  headers: MutationHeaders,
) {
  return {
    ...headers,
    collectionId,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    ...change,
  }
}

/** Deleting a folder moves what was in it up to the folder it sat in. */
export function deleteRequest(collectionId: string, headers: MutationHeaders) {
  return { ...headers, collectionId }
}

/** File a note, at the revision the person saw; a filed note answers with its latest filing. */
export function fileRequest(
  summary: Pick<Theorem.DocumentSummary, 'documentId' | 'revision'>,
  headers: MutationHeaders,
) {
  return {
    ...headers,
    'If-Match': String(summary.revision.position),
    documentIdPathParam: summary.documentId,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    documentId: summary.documentId,
    expectedRevision: summary.revision,
  }
}

/** Move a filed note: correct its latest filing to another collection. */
export function correctionRequest(
  receiptId: string,
  destinationCollectionId: string,
  headers: MutationHeaders,
) {
  return {
    ...headers,
    receiptIdPathParam: receiptId,
    schema: SCHEMA,
    idempotencyKey: headers['Idempotency-Key'],
    receiptId,
    destinationCollectionId,
  }
}

/** Assert or retire one membership: the collection named is the only one it writes. */
export function membershipRequest(
  documentId: string,
  collectionId: string,
  headers: MutationHeaders,
) {
  return {
    ...headers,
    documentId,
    body: {
      schema: SCHEMA,
      idempotencyKey: headers['Idempotency-Key'],
      collectionId,
    },
  }
}

export const noteFoldersKey = ['theorem', 'notes', 'folders'] as const

/** Every note's filing, by the document it names. */
const filedKey = ['theorem', 'notes', 'filed'] as const

export const listCollections = async () =>
  (await theorem().documents.collections.list({
    schema: SCHEMA,
  })) as CollectionPage

const createCollection = (
  name: string,
  kind: Collection['kind'],
  parentId: string | null = null,
) =>
  mutate(
    async (headers) =>
      (await theorem().documents.collections.create(
        folderRequest(name, kind, headers, parentId),
      )) as Collection,
  )

export function useNoteFolders() {
  return useQuery({
    queryKey: noteFoldersKey,
    queryFn: listCollections,
    select: (page) => noteFolders(page.collections),
    staleTime: 10_000,
  })
}

/** Make a folder, at the top level or inside another; `name` is already free among its siblings (see folderName). */
export function useNewFolder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      name,
      parentId,
    }: {
      name: string
      parentId: string | null
    }) => createCollection(name, 'manual', parentId),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: noteFoldersKey }),
  })
}

/** Rename a folder or move it into another (parentId null: the top level), shown before Theorem answers. */
export function useUpdateFolder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      collectionId,
      change,
    }: {
      collectionId: string
      change: FolderChange
    }) =>
      mutate(
        async (headers) =>
          (await theorem().documents.collections.update(
            updateRequest(collectionId, change, headers),
          )) as Collection,
      ),
    onMutate: async ({ collectionId, change }) => {
      await queryClient.cancelQueries({ queryKey: noteFoldersKey })
      const before = queryClient.getQueryData<CollectionPage>(noteFoldersKey)
      if (before)
        queryClient.setQueryData(noteFoldersKey, {
          ...before,
          collections: before.collections.map((collection) =>
            collection.collectionId === collectionId
              ? { ...collection, ...change }
              : collection,
          ),
        })
      return { before }
    },
    onError: (_error, _edit, context) => {
      if (context?.before)
        queryClient.setQueryData(noteFoldersKey, context.before)
    },
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: noteFoldersKey }),
  })
}

/** Delete a folder; Theorem moves its notes and folders up to the one it sat in. */
export function useDeleteFolder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (collectionId: string) =>
      mutate((headers) =>
        theorem().documents.collections.delete(
          deleteRequest(collectionId, headers),
        ),
      ),
    onSettled: () => {
      // Deletion also relocates existing filing receipts. The parent is
      // then a filed shelf, not a removable extra membership.
      void queryClient.invalidateQueries({ queryKey: filedKey })
      void queryClient.invalidateQueries({ queryKey: noteFoldersKey })
    },
  })
}

/** The top level's collection, made the way Theorem would make it if it is not there yet. */
async function homeCollection(): Promise<string> {
  const { homeId } = noteFolders((await listCollections()).collections)
  return (
    homeId ?? (await createCollection(HOME_COLLECTION, 'auto')).collectionId
  )
}

export async function moveNote(documentId: string, to: string | null) {
  const destination = to ?? (await homeCollection())
  const { summary } = await theorem().documents.get({
    documentId,
    schema: SCHEMA,
  })
  const receipt = (await mutate((headers) =>
    theorem().documents.filings.file(fileRequest(summary, headers)),
  )) as FilingReceipt
  if (receipt.destinationCollectionId === destination) return
  await mutate((headers) =>
    theorem().documents.filings.correct(
      correctionRequest(receipt.receiptId, destination, headers),
    ),
  )
}

/**
 * The page with one note moved, so the row lands before Theorem answers.
 *
 * A correction moves the shelf the filing named, and nothing else: `from` is
 * that shelf when the caller knows it, and a note whose shelf is unknown is
 * added where it went without being taken out of anything. The note's other
 * memberships stay, because filing is not a membership write.
 */
const moved = (
  page: CollectionPage,
  documentId: string,
  to: string | null,
  from: string | null | undefined,
): CollectionPage => ({
  ...page,
  collections: page.collections.map((collection) => {
    if (collection.collectionId === to)
      return {
        ...collection,
        documentIds: collection.documentIds.includes(documentId)
          ? collection.documentIds
          : [...collection.documentIds, documentId],
      }
    if (collection.collectionId === from)
      return {
        ...collection,
        documentIds: collection.documentIds.filter((id) => id !== documentId),
      }
    return collection
  }),
})

/**
 * Move a note into a folder, or to the top level with `to: null`.
 *
 * This is the filing correction, not a membership write: `from` is the folder
 * the note is filed in now, when the caller has read its receipt, so the view
 * can take it out of exactly that one before Theorem answers.
 */
export function useMoveNote() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      documentId,
      to,
    }: {
      documentId: string
      to: string | null
      /** The folder the filing names now; the one this move takes it out of. */
      from?: string | null
    }) => moveNote(documentId, to),
    onMutate: async ({ documentId, to, from }) => {
      await queryClient.cancelQueries({ queryKey: noteFoldersKey })
      const before = queryClient.getQueryData<CollectionPage>(noteFoldersKey)
      if (before)
        queryClient.setQueryData(
          noteFoldersKey,
          moved(before, documentId, to, from),
        )
      return { before }
    },
    onError: (_error, _move, context) => {
      if (context?.before)
        queryClient.setQueryData(noteFoldersKey, context.before)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: noteFoldersKey })
      // The correction moved the shelf the filing names.
      void queryClient.invalidateQueries({ queryKey: filedKey })
    },
  })
}

/** The page with one membership asserted or retired, and no other touched. */
const membered = (
  page: CollectionPage,
  documentId: string,
  collectionId: string,
  member: boolean,
): CollectionPage => ({
  ...page,
  collections: page.collections.map((collection) => {
    if (collection.collectionId !== collectionId) return collection
    if (!member)
      return {
        ...collection,
        documentIds: collection.documentIds.filter((id) => id !== documentId),
      }
    return collection.documentIds.includes(documentId)
      ? collection
      : { ...collection, documentIds: [...collection.documentIds, documentId] }
  }),
})

/**
 * Assert one membership beside the note's others (`member: true`), or retire
 * that one (`false`). The filed shelf is not retirable: Theorem refuses it and
 * the view goes back to what it read.
 */
export async function writeMembership(
  documentId: string,
  collectionId: string,
  member: boolean,
) {
  return await mutate(async (headers) => {
    const request = membershipRequest(documentId, collectionId, headers)
    return member
      ? await theorem().documents.assertMembership(request)
      : await theorem().documents.retireMembership(request)
  })
}

export function useMembership() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      documentId,
      collectionId,
      member,
    }: {
      documentId: string
      collectionId: string
      member: boolean
    }) => writeMembership(documentId, collectionId, member),
    onMutate: async ({ documentId, collectionId, member }) => {
      await queryClient.cancelQueries({ queryKey: noteFoldersKey })
      const before = queryClient.getQueryData<CollectionPage>(noteFoldersKey)
      if (before)
        queryClient.setQueryData(
          noteFoldersKey,
          membered(before, documentId, collectionId, member),
        )
      return { before }
    },
    onError: (_error, _write, context) => {
      if (context?.before)
        queryClient.setQueryData(noteFoldersKey, context.before)
    },
    onSettled: () =>
      void queryClient.invalidateQueries({ queryKey: noteFoldersKey }),
  })
}

/**
 * The folder the latest of a note's filing receipts names, or null when there is none: a query's data is never
 * undefined, so "no receipt yet" is null here and undefined to whoever asks (`useFiledFolder`).
 */
export function latestFiledFolder(
  receipts: readonly { destinationCollectionId: string }[],
): string | null {
  return receipts.at(-1)?.destinationCollectionId ?? null
}

async function filedFolder(documentId: string | undefined) {
  if (documentId === undefined) return null
  const { receipts } = await theorem().documents.filings.list({
    documentId,
    schema: SCHEMA,
  })
  return latestFiledFolder(receipts)
}

/**
 * The folder the note is filed in, read from its filing receipt: the receipt is
 * what makes one of several memberships the primary, so nothing is guessed
 * without one.
 */
export function useFiledFolder(documentId: string | undefined) {
  return useQuery({
    queryKey: [...filedKey, documentId ?? null],
    queryFn: () => filedFolder(documentId),
    select: (folder) => folder ?? undefined,
    enabled: documentId !== undefined,
    staleTime: 10_000,
  })
}
