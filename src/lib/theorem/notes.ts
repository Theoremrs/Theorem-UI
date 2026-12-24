// SOURCING: @theoremharness/sdk documents client (Theorem Documents v2, to read and create a note) and files client (the Files write and read a note's body is saved through), @tanstack/react-query (note server state), zustand (save status), and note-canonical's Automerge page helpers (the same three-way text merge Theorem's Files write runs).
//
// Notes are Theorem documents, and every writable note is a page. A note is
// created as blocks (or from Markdown through the native Files transaction, which
// parses it into page blocks), and the mounted block editor saves the page itself
// through its sync binding. A write from outside the editor is a page edit
// (components/notes/page/page-edit); nothing here writes a note's body as
// Markdown. This module keeps the note's cache entry (title, revision, canonical
// bytes, the server's Markdown projection) and its save status coherent with
// those writes. Every editor of a document writes through the one open page, so
// two views of a note never race each other.
import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { mutate, theorem } from './client'
import type { Theorem } from './client'
import * as A from '@automerge/automerge'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
  PageRoot,
  RegistrationLike,
} from '@theorem/automerge-editorjs'
import { buildPage } from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { pageFromMarkdown } from '@/lib/pages/note-markdown'
import { copyPage, pageTitle } from '@/lib/pages/page-copy'
import { contentDigest, encodeNote } from './note-canonical'
import { noteLabel } from './note-kinds'

const SCHEMA = 'theorem-document/2'
const KIND = 'authored'
/** A saved artifact (theorem/apps.ts): opened as its form, never edited as Markdown. */
export const APP_KIND = 'theorem.app'
/** A saved parametric CAD solid & computational graph node (theorem/cad-documents.ts). */
export const CAD_KIND = 'theorem.cad'

export type Note = {
  documentId: string
  title: string
  /** The server's Markdown projection of the page at `revision`. */
  markdown: string
  revision: Theorem.DocumentRevision
  /** Canonical snapshot at `revision`; undefined when the server holds it as an artifact. */
  canonical: Uint8Array | undefined
  /** The document's kind, as Theorem stores it. */
  documentKind: string
  /**
   * False for read-only, retired and legacy read-only documents, for saved
   * artifacts and for agent-encoded notes: the rule Files applies to a write.
   */
  editable: boolean
  /** Written by a person, or encoded by an agent (and perhaps already made editable). */
  origin: Theorem.DocumentOrigin
  /** In the Trash. */
  retired: boolean
}

/** Theorem adds `retired` to the summary; a server without it has no Trash. */
export const isRetired = (summary: Theorem.DocumentSummary) =>
  (summary as { retired?: boolean }).retired === true

/**
 * Whether a note is a page (`automerge/1`): its canonical bytes carry Automerge's
 * file signature, the test the server applies.
 */
export function isPageNote(note: Pick<Note, 'canonical'>): boolean {
  const bytes = note.canonical
  return (
    bytes !== undefined &&
    bytes.length >= 4 &&
    bytes[0] === 0x85 &&
    bytes[1] === 0x6f &&
    bytes[2] === 0x4a &&
    bytes[3] === 0x83
  )
}

export const noteKey = (documentId: string) =>
  ['theorem', 'note', documentId] as const

/** Every list of notes (note-library.ts) sits under this key. */
export const noteLibraryKey = ['theorem', 'notes', 'library'] as const

const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))

/** A note's title: its first line without heading marks. */
export function titleOf(markdown: string): string {
  return noteLabel(markdown)?.slice(0, 120) ?? 'Untitled note'
}

function toNote(snapshot: Theorem.DocumentSnapshot): Note {
  const canonical =
    snapshot.canonical.placement === 'inline'
      ? fromBase64(snapshot.canonical.bytesBase64)
      : undefined
  return {
    documentId: snapshot.summary.documentId,
    title: snapshot.summary.title,
    markdown: snapshot.markdownProjection,
    revision: snapshot.summary.revision,
    canonical,
    documentKind: snapshot.summary.documentKind,
    origin: snapshot.summary.origin,
    retired: isRetired(snapshot.summary),
    // Theorem refuses writes to a retired document until it is restored. A
    // saved artifact's code block is its source, which a note save would file
    // as an authored note.
    editable:
      !isRetired(snapshot.summary) &&
      !snapshot.summary.readOnly &&
      snapshot.summary.documentKind !== APP_KIND &&
      snapshot.summary.documentKind !== CAD_KIND &&
      snapshot.summary.origin.kind !== 'agent_encoded',
  }
}

export async function fetchNote(documentId: string): Promise<Note> {
  return toNote(await theorem().documents.get({ documentId, schema: SCHEMA }))
}

async function writeBody(
  canonical: Uint8Array,
  markdown: string,
): Promise<Theorem.DocumentWriteBody> {
  return {
    title: titleOf(markdown),
    documentKind: KIND,
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest: await contentDigest(canonical),
    },
    markdownProjection: markdown,
  }
}

let noteRegistration: Promise<RegistrationLike> | undefined

function registration(): Promise<RegistrationLike> {
  noteRegistration ??= theorem()
    .documents.blocks({ schema: SCHEMA })
    .then((answer) => answer as unknown as RegistrationLike)
    .catch((error: unknown) => {
      noteRegistration = undefined
      throw error
    })
  return noteRegistration
}

const newNoteActor = () => `note-${crypto.randomUUID()}`

async function noteCapabilities(): Promise<PageCapabilities> {
  return pageCapabilities(await registration())
}

/** A new note's opening blocks: `title` as a level-1 heading, then `text` as a paragraph when there is any. */
export function titledBlocks(title: string, text = ''): BlockSpec[] {
  const heading: BlockSpec = {
    kind: 'heading',
    text: title,
    attrs: { level: 1 },
  }
  return text.trim() === '' ? [heading] : [heading, { kind: 'paragraph', text }]
}

async function writePage(page: PageDocument): Promise<Note> {
  const canonical = A.save(page)
  const title = pageTitle(page)
  const body: Theorem.DocumentWriteBody = {
    title,
    documentKind: KIND,
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest: await contentDigest(canonical),
    },
    markdownProjection: '',
  }
  const { document } = await mutate((headers) =>
    theorem().documents.create({
      ...headers,
      schema: SCHEMA,
      idempotencyKey: headers['Idempotency-Key'],
      body,
    }),
  )
  return {
    documentId: document.documentId,
    title: document.title,
    markdown: '',
    revision: document.revision,
    canonical,
    documentKind: KIND,
    editable: true,
    origin: document.origin,
    retired: false,
  }
}

/** A new note from Markdown written elsewhere: a `.md` file, a paste, an agent's answer. */
export async function importNote(markdown: string): Promise<Note> {
  const capabilities = await noteCapabilities()
  return writePage(pageFromMarkdown(newNoteActor(), markdown, capabilities))
}

/** A new note holding a copy of a page note's blocks, its title block ending in `titleSuffix`. */
export async function copyNote(source: Note, titleSuffix = ''): Promise<Note> {
  if (!source.canonical || !isPageNote(source))
    throw new Error('Only a page note is copied block for block.')
  const capabilities = await noteCapabilities()
  const page = A.load<PageRoot>(source.canonical)
  return writePage(
    copyPage(newNoteActor(), page, capabilities, { titleSuffix }),
  )
}

/**
 * Creates a note from either structured `BlockSpec[]` or Markdown text.
 * - `createNote()` / `createNote('')` / `createNote([])`: creates a page with one empty paragraph.
 * - `createNote(blocks)`: builds a page directly from structured `BlockSpec[]`.
 * - `createNote(markdown)`: parses Markdown into page blocks through Theorem's native Files transaction.
 */
export async function createNote(
  input: string | readonly BlockSpec[] = '',
): Promise<Note> {
  if (Array.isArray(input)) {
    if (input.length > 0) {
      const capabilities = await noteCapabilities()
      return writePage(buildPage(newNoteActor(), input, capabilities, 'create'))
    }
  } else if (typeof input === 'string' && input.trim() !== '') {
    const { documents } = await mutate((headers) =>
      theorem().documents.transactMany({
        ...headers,
        schema: SCHEMA,
        idempotencyKey: headers['Idempotency-Key'],
        documents: [{ create: { markdown: input } }],
      }),
    )
    const created = documents[0]
    if (!created) throw new Error('The note could not be created.')
    return fetchNote(created.documentId)
  }
  const canonical = encodeNote('')
  const body = await writeBody(canonical, '')
  const { document } = await mutate((headers) =>
    theorem().documents.create({
      ...headers,
      schema: SCHEMA,
      idempotencyKey: headers['Idempotency-Key'],
      body,
    }),
  )
  return {
    documentId: document.documentId,
    title: document.title,
    markdown: '',
    revision: document.revision,
    canonical,
    documentKind: KIND,
    editable: true,
    origin: document.origin,
    retired: false,
  }
}

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'conflict' | 'error'

export const useNoteStatus = create<{
  status: Readonly<Record<string, SaveStatus>>
  set: (documentId: string, status: SaveStatus) => void
}>()((set) => ({
  status: {},
  set: (documentId, status) =>
    set((s) => ({ status: { ...s.status, [documentId]: status } })),
}))

/** Whether a page's edits are still on their way to Theorem, or could not get there. */
export function isUnsaved(documentId: string): boolean {
  const status = useNoteStatus.getState().status[documentId]
  return (
    status === 'pending' ||
    status === 'saving' ||
    status === 'error' ||
    status === 'conflict'
  )
}

const setStatus = (documentId: string, status: SaveStatus) =>
  useNoteStatus.getState().set(documentId, status)

type Handover = (reason: 'leave' | 'settle') => void | Promise<void>
const handovers = new Set<{ run: Handover; documentId?: string }>()

/**
 * A page leaving can only start delivery. An operation on a saved revision
 * must await the editor's delivery, or stop if it cannot be confirmed.
 */
export function onLeavePage(run: Handover, documentId?: string): () => void {
  watchLeaving()
  const handover = { run, documentId }
  handovers.add(handover)
  return () => void handovers.delete(handover)
}

/**
 * For a page that is going away: open editors hand over what they hold, and
 * unloading while a save is unfinished asks first, as browsers do for edited
 * forms.
 */
export function leavePage(event?: Event) {
  for (const handover of handovers) void handover.run('leave')
  const unsaved =
    Object.values(useNoteStatus.getState().status).some(
      (status) => status === 'pending' || status === 'saving',
    ) || [...exposures].some((exposed) => exposed())
  if (unsaved && event?.type === 'beforeunload') event.preventDefault()
}

/**
 * Hands over what the open editors hold for this note and resolves once each
 * has delivered it, so a step that acts on the saved revision (the Trash) acts
 * on the latest text. Rejects when an editor could not deliver. A note no
 * editor has open is delivered by `settleClosedEngineNote`.
 */
export async function settleNote(documentId: string) {
  await Promise.all(
    [...handovers]
      .filter((h) => h.documentId === undefined || h.documentId === documentId)
      .map((h) => h.run('settle')),
  )
}

const exposures = new Set<() => boolean>()

/**
 * An open note says whether the page going away would lose work that exists nowhere else: an edit the
 * device refused to keep and the browser's last write could not keep either. Unloading then asks first,
 * whatever the note's chip says. The return lets go of it.
 */
export function whileExposed(exposed: () => boolean): () => void {
  exposures.add(exposed)
  return () => void exposures.delete(exposed)
}

let watching = false

/** Open editors need leavePage. */
function watchLeaving() {
  if (watching) return
  watching = true
  window.addEventListener('beforeunload', leavePage)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leavePage()
  })
}

/** Drop local edits after a conflict and take the server's revision. */
export async function reloadNote(queryClient: QueryClient, documentId: string) {
  queryClient.setQueryData(noteKey(documentId), await fetchNote(documentId))
  setStatus(documentId, 'saved')
}

/** Seed the cache with a note this client just created. */
export function primeNote(queryClient: QueryClient, note: Note) {
  queryClient.setQueryData(noteKey(note.documentId), note)
}

/** The note the cache holds, unless the read is of an older revision (an answer that overtook a later one). */
export function newerNote(held: Note | undefined, read: Note): Note {
  if (held === undefined) return read
  return BigInt(held.revision.position) > BigInt(read.revision.position) ? held : read
}

export function useNote(documentId: string, enabled = true) {
  return useQuery({
    queryKey: noteKey(documentId),
    // Never an older answer than the one already shown: a read that left before a later push was accepted can arrive
    // after the read that followed it.
    queryFn: async ({ client }) => {
      const read = await fetchNote(documentId)
      return newerNote(client.getQueryData<Note>(noteKey(documentId)), read)
    },
    enabled,
    // Local edits live in this entry; a refetch would drop unsaved text.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
}

export function useNoteSearch(query: string) {
  return useQuery({
    queryKey: ['theorem', 'notes', 'search', query],
    queryFn: async () =>
      (
        await theorem().documents.list({
          schema: SCHEMA,
          query: query.trim() || undefined,
          limit: 20,
        })
      ).documents,
    staleTime: 10_000,
  })
}
