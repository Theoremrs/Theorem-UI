// SOURCING: @theoremharness/sdk documents client (Theorem Documents v2, to read and create a note) and files client (the Files write and read a note's body is saved through), @tanstack/react-query (note server state), zustand (save status), and note-canonical's Automerge page helpers (the same three-way text merge Theorem's Files write runs).
//
// Notes are Theorem documents whose Markdown projection is the note. Theorem
// owns the canonical page: a note is created from Markdown through the native
// Files transaction (the server parses it into page blocks), and a body save
// goes through the Files write at the note's vault path, under the hash of the
// Markdown the editor started from. The mounted block editor saves the page
// itself through its sync binding; this module keeps the note's cache entry,
// title, revision and canonical bytes coherent with those writes. Every editor
// of a document (a canvas card, the focused panel) writes through the one
// query-cache entry and the one save queue here, so two views of a note never
// race each other.
import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { hasStatus, mutate, theorem } from './client'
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
import { contentDigest, encodeNote, mergeText } from './note-canonical'
import { noteLabel } from './note-kinds'
import { refreshEntries, vaultPathOf } from './notes-index/resolve'

const SCHEMA = 'theorem-document/2'
const FILES_SCHEMA = 'theorem-files/1'
const KIND = 'authored'
/** A saved artifact (theorem/apps.ts): opened as its form, never edited as Markdown. */
export const APP_KIND = 'theorem.app'
/** A saved parametric CAD solid & computational graph node (theorem/cad-documents.ts). */
export const CAD_KIND = 'theorem.cad'
const SAVE_DELAY_MS = 800
/** Saves that merge with a newer revision before the note reports a conflict. */
const MERGE_ATTEMPTS = 3

export type Note = {
  documentId: string
  title: string
  /** The latest local Markdown, saved or not. */
  markdown: string
  /** The Markdown at `revision`. */
  savedMarkdown: string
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
    savedMarkdown: snapshot.markdownProjection,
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
    savedMarkdown: '',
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
    savedMarkdown: '',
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

const setStatus = (documentId: string, status: SaveStatus) =>
  useNoteStatus.getState().set(documentId, status)

/** The hash Files reports as a text's `contentHash`: sha256 over its UTF-8 bytes, bare hex. */
export const hashOf = async (markdown: string) =>
  (await contentDigest(new TextEncoder().encode(markdown))).replace(
    'sha256:',
    '',
  )

/** The note's vault path; Files addresses a body by path. One refresh covers a note made since the entries were read. */
async function pathOf(documentId: string) {
  let path = await vaultPathOf(documentId)
  if (!path) {
    refreshEntries()
    path = await vaultPathOf(documentId)
  }
  if (!path) throw new Error('That note is not in the vault yet.')
  return path
}

/**
 * `PUT /api/files/v1/content` for a note, under `baseHash` (If-Match). The
 * receipt's entry carries the document's new revision; when Theorem merged
 * the write onto a newer head, the head's Markdown is read back.
 */
async function putBody(path: string, markdown: string, baseHash: string) {
  const receipt = await mutate((headers) =>
    theorem().files.write({
      ...headers,
      'If-Match': baseHash,
      schema: FILES_SCHEMA,
      path,
      data: markdown,
      encoding: 'utf8',
    }),
  )
  if (receipt.entry.path !== path) refreshEntries()
  return {
    revision: receipt.entry.document?.revision,
    markdown: receipt.merged
      ? (await readBody(receipt.entry.path)).markdown
      : markdown,
  }
}

async function readBody(path: string) {
  const content = await theorem().files.read({ schema: FILES_SCHEMA, path })
  return { markdown: content.data, hash: content.contentHash }
}

/**
 * Save the cached note's latest Markdown through Files. A 412 reads the head
 * and merges the unsaved text onto it, up to MERGE_ATTEMPTS times; text typed
 * during a save merges onto what the save returned. The result goes back into
 * the cache, so every open editor shows it.
 */
async function save(queryClient: QueryClient, documentId: string) {
  const key = noteKey(documentId)
  const note = queryClient.getQueryData<Note>(key)
  if (!note?.editable) return
  if (note.markdown === note.savedMarkdown)
    return setStatus(documentId, 'saved')
  setStatus(documentId, 'saving')
  const typed = note.markdown
  // What `typed` was edited from, and the hash of the text the write is
  // made against: the head's, once a 412 has read it.
  const origin = note.savedMarkdown
  let baseHash = await hashOf(origin)
  let markdown = typed
  for (let attempt = 0; ; attempt++) {
    try {
      const sent = markdown
      const written = await putBody(await pathOf(documentId), sent, baseHash)
      const head = written.markdown
      // Files revises the page server-side, so the cached canonical is stale
      // after a save. Read the page back for the mounted editor; a failed
      // read leaves the previous bytes rather than failing the save.
      const fresh = await fetchNote(documentId).catch(() => undefined)
      queryClient.setQueryData<Note>(key, (current) =>
        current
          ? {
              ...current,
              title: titleOf(head),
              revision: written.revision ?? current.revision,
              savedMarkdown: head,
              canonical: fresh?.canonical ?? current.canonical,
              // Text typed during the save merges onto the head; its own save is queued.
              markdown:
                current.markdown === typed || current.markdown === sent
                  ? head
                  : (mergeText(sent, head, current.markdown) ??
                    current.markdown),
            }
          : current,
      )
      // A save can rename the note and moves it up Recently edited, so the
      // lists that show it refetch.
      void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
      const after = queryClient.getQueryData<Note>(key)
      setStatus(
        documentId,
        after && after.markdown !== after.savedMarkdown ? 'pending' : 'saved',
      )
      return
    } catch (error) {
      // A 412 is a stale base: read the head and merge onto it. A 409 is
      // Files refusing the write (the document is an App now, say), which no
      // merge changes.
      if (!hasStatus(error, 412) || attempt + 1 >= MERGE_ATTEMPTS) {
        setStatus(documentId, hasStatus(error, 409, 412) ? 'conflict' : 'error')
        throw error
      }
      const head = await readBody(await pathOf(documentId)).catch(
        (failure: unknown) => {
          setStatus(documentId, 'error')
          throw failure
        },
      )
      const merged = mergeText(origin, head.markdown, typed)
      if (merged === undefined) {
        setStatus(documentId, 'conflict')
        return
      }
      baseHash = head.hash
      markdown = merged
    }
  }
}

type SaveQueue = {
  /** The client whose cache the note's saves read and write. */
  queryClient: QueryClient
  timer?: ReturnType<typeof setTimeout>
  chain: Promise<void>
  /** Starts the note's save now instead of after SAVE_DELAY_MS. */
  start: () => void
}

const queues = new Map<string, SaveQueue>()

function queueOf(queryClient: QueryClient, documentId: string): SaveQueue {
  let queue = queues.get(documentId)
  if (!queue) {
    const created: SaveQueue = {
      queryClient,
      chain: Promise.resolve(),
      start: () => {
        clearTimeout(created.timer)
        created.timer = undefined
        created.chain = created.chain
          .then(() => save(created.queryClient, documentId))
          .catch(() => undefined)
      },
    }
    queue = created
    queues.set(documentId, queue)
  }
  queue.queryClient = queryClient
  return queue
}

/** Record an edit in the shared cache and schedule its save. */
export function editNote(
  queryClient: QueryClient,
  documentId: string,
  markdown: string,
) {
  const key = noteKey(documentId)
  const note = queryClient.getQueryData<Note>(key)
  if (!note || note.markdown === markdown) return
  queryClient.setQueryData<Note>(key, { ...note, markdown })
  setStatus(documentId, 'pending')
  watchLeaving()
  const queue = queueOf(queryClient, documentId)
  clearTimeout(queue.timer)
  if (document.visibilityState === 'hidden') queue.start()
  else queue.timer = setTimeout(queue.start, SAVE_DELAY_MS)
}

/**
 * Writes a new body for the note now, through the same cache and queue as
 * typing. The open editors' text is settled first, and `change` makes the new
 * body from the note's latest text (or it is the new body itself). Throws
 * when the text could not be saved.
 */
export async function saveNote(
  queryClient: QueryClient,
  documentId: string,
  change: string | ((markdown: string) => string),
) {
  if (!queryClient.getQueryData<Note>(noteKey(documentId)))
    primeNote(queryClient, await fetchNote(documentId))
  await settleNote(queryClient, documentId)
  const note = queryClient.getQueryData<Note>(noteKey(documentId))
  if (!note?.editable) throw new Error('That note cannot be edited.')
  editNote(
    queryClient,
    documentId,
    typeof change === 'string' ? change : change(note.markdown),
  )
  const queue = queueOf(queryClient, documentId)
  queue.start()
  await queue.chain
  const status = useNoteStatus.getState().status[documentId]
  if (status === 'conflict' || status === 'error')
    throw new Error('The text could not be saved.')
}

type Handover = (reason: 'leave' | 'settle') => void | Promise<void>
const handovers = new Set<{ run: Handover; documentId?: string }>()

/**
 * A page leaving can only start delivery. An operation on a saved revision
 * must await the editor's delivery, or stop if it cannot be confirmed.
 * Unscoped Markdown editors hand their text to the save queues synchronously.
 */
export function onLeavePage(run: Handover, documentId?: string): () => void {
  watchLeaving()
  const handover = { run, documentId }
  handovers.add(handover)
  return () => void handovers.delete(handover)
}

/**
 * For a page that is going away: open editors hand over their text, and since
 * a hidden page may never come back, the scheduled saves start now. Unloading
 * while a save is unfinished asks first, as browsers do for edited forms.
 */
export function leavePage(event?: Event) {
  for (const handover of handovers) void handover.run('leave')
  for (const queue of queues.values())
    if (queue.timer !== undefined) queue.start()
  const unsaved = Object.values(useNoteStatus.getState().status).some(
    (status) => status === 'pending' || status === 'saving',
  )
  if (unsaved && event?.type === 'beforeunload') event.preventDefault()
}

/**
 * Saves what the open editors hold for this note and resolves once Theorem
 * has it, so a step that acts on the saved revision (the Trash) acts on the
 * latest text. Throws when the text could not be saved.
 */
export async function settleNote(queryClient: QueryClient, documentId: string) {
  await Promise.all(
    [...handovers]
      .filter((h) => h.documentId === undefined || h.documentId === documentId)
      .map((h) => h.run('settle')),
  )
  const unsaved = () => {
    const note = queryClient.getQueryData<Note>(noteKey(documentId))
    return Boolean(note && note.markdown !== note.savedMarkdown)
  }
  // Text typed during a save queues another; let those finish too.
  for (let round = 0; round <= MERGE_ATTEMPTS && unsaved(); round++) {
    const queue = queues.get(documentId)
    if (!queue) break
    if (queue.timer !== undefined) queue.start()
    await queue.chain
    const status = useNoteStatus.getState().status[documentId]
    if (status === 'conflict' || status === 'error') break
  }
  if (unsaved())
    throw new Error('The latest text is not saved yet, so the note stays.')
}

let watching = false

/** Open editors, and edits saved after their editor closed, need leavePage. */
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

export function useNote(documentId: string, enabled = true) {
  return useQuery({
    queryKey: noteKey(documentId),
    queryFn: () => fetchNote(documentId),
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
