// SOURCING: @theoremharness/sdk's files client (search, tags, entries), theoremJson for the routes whose contract fields the vendored SDK does not carry yet (resolve with candidates and entry ids, settings with new_note_folder and the day format), lib/theorem/notes (createNote) and note-folders (a note into its folder), pathe for vault paths. Hand-rolled: nothing upstream models the vault-path to document-id lookup; the Files lane's paths.ts replaces the private entries cache here.
//
// What the editor asks the Files index: where a link leads, which notes and
// tags match what was typed, and where a new note for an unresolved link goes.
import { basename, dirname } from 'pathe'
import { theorem } from '../client'
import {
  listCollections,
  moveNote,
  noteFolders,
  subfolders,
} from '../note-folders'
import { createNote } from '../notes'
import { theoremJson } from '../passthrough'

const SCHEMA = 'theorem-files/1'
const FILES = '/api/files/v1'

export type LinkCandidate = { path: string; entryId: string; title: string }

/** `GET /resolve` as the Notes port contract answers it. */
export type LinkResolution = {
  /** Absent when the target is unresolved or ambiguous. */
  path?: string
  entryId?: string
  matched?: 'path' | 'name' | 'alias'
  fragment?: { kind: 'heading' | 'block'; value: string; exists: boolean }
  /** Every tied match when the target is ambiguous; a tie is never guessed. */
  candidates: LinkCandidate[]
}

type WireResolution = {
  path?: string
  entry_id?: string
  matched?: LinkResolution['matched']
  fragment?: LinkResolution['fragment']
  candidates?: Array<{ path: string; entry_id: string; title: string }>
}

/** Where `target`, written in the note at vault path `from`, leads. */
export async function resolveLink(
  target: string,
  from: string | undefined,
): Promise<LinkResolution> {
  const query = new URLSearchParams({ schema: SCHEMA, target })
  if (from) query.set('from', from)
  const wire = await theoremJson<WireResolution>(`${FILES}/resolve?${query}`)
  return {
    path: wire.path,
    entryId: wire.entry_id,
    matched: wire.matched,
    fragment: wire.fragment,
    candidates: (wire.candidates ?? []).map((candidate) => ({
      path: candidate.path,
      entryId: candidate.entry_id,
      title: candidate.title,
    })),
  }
}

/** The `data-resolved` of a link's anchor. */
export type LinkState = 'true' | 'false' | 'ambiguous'

export const linkState = (resolution: LinkResolution): LinkState =>
  resolution.path
    ? 'true'
    : resolution.candidates.length > 1
      ? 'ambiguous'
      : 'false'

export type LinkTarget = {
  /** The note's title. */
  title: string
  path: string
  entryId?: string
  /** The folder the note is in. */
  folder?: string
  /** What the typed text matched: the title, an alias or the body. */
  matched?: 'title' | 'alias' | 'body'
  /** The alias that matched, when one did. */
  alias?: string
}

/** Notes matching what was typed after `[[` or `@`, from the Files search. */
export async function searchLinkTargets(
  query: string,
  limit = 12,
): Promise<LinkTarget[]> {
  const { hits } = await theorem().files.search({
    schema: SCHEMA,
    query,
    limit,
  })
  return hits.map((hit) => {
    const folder = dirname(hit.path)
    return {
      title: hit.title || basename(hit.path, '.md'),
      path: hit.path,
      entryId: (hit as { entryId?: string }).entryId,
      folder: folder === '.' ? undefined : folder,
      matched: (hit as { matched?: LinkTarget['matched'] }).matched,
      alias: (hit as { alias?: string }).alias,
    }
  })
}

/** Every tag in the vault, most used first. */
export async function listTags(): Promise<
  Array<{ tag: string; count: number }>
> {
  const { tags } = await theorem().files.tags({ schema: SCHEMA })
  return tags
    .map((tag) => ({
      tag: tag.tag.replace(/^#/, ''),
      count: Number(tag.count),
    }))
    .sort((a, b) => b.count - a.count)
}

export type NoteSettings = {
  /** Where a new note for an unresolved link goes; unset means beside the source. */
  newNoteFolder?: string
  /** The day note's title format, in moment tokens. */
  dayFormat: string
}

type WireSettings = {
  new_note_folder?: string
  periodic?: { day?: { format?: string } }
}

export async function noteSettings(): Promise<NoteSettings> {
  const wire = await theoremJson<WireSettings>(
    `${FILES}/settings?schema=${SCHEMA}`,
  )
  return {
    newNoteFolder: wire.new_note_folder || undefined,
    dayFormat: wire.periodic?.day?.format || 'YYYY-MM-DD',
  }
}

// ---- Vault entries: vault path and document id --------------------------------

type EntryIndex = {
  byDocument: Map<string, string>
  byPath: Map<string, string>
  byEntry: Map<string, string>
}

const ENTRIES_TTL_MS = 15_000
let entries: Promise<EntryIndex> | undefined
let loadedAt = 0

/** Forget the cached entries, as after a note is made. */
export const refreshEntries = () => {
  entries = undefined
}

function entryIndex(): Promise<EntryIndex> {
  if (!entries || Date.now() - loadedAt > ENTRIES_TTL_MS) {
    loadedAt = Date.now()
    const loading = theorem()
      .files.entries({ schema: SCHEMA })
      .then(({ entries: list }) => {
        const index: EntryIndex = {
          byDocument: new Map(),
          byPath: new Map(),
          byEntry: new Map(),
        }
        for (const entry of list) {
          const id = entry.document?.documentId
          if (!id) continue
          index.byDocument.set(id, entry.path)
          index.byPath.set(entry.path, id)
          index.byEntry.set(entry.entryId, id)
        }
        return index
      })
    loading.catch(() => {
      if (entries === loading) entries = undefined
    })
    entries = loading
  }
  return entries
}

/** The vault path of a Documents v2 note, the `from` of its links. */
export async function vaultPathOf(documentId: string) {
  return (await entryIndex()).byDocument.get(documentId)
}

/** The document a resolved link or candidate opens. */
export async function documentIdOf(target: {
  path?: string
  entryId?: string
}) {
  const index = await entryIndex()
  return (
    (target.entryId && index.byEntry.get(target.entryId)) ||
    (target.path && index.byPath.get(target.path)) ||
    (target.entryId?.startsWith('doc:') ? target.entryId.slice(4) : undefined)
  )
}

// ---- Creating the note an unresolved link names ----------------------------------

/** The collection a vault folder path names, walking the collections by name. */
async function folderIdFor(folderPath: string) {
  const { folders } = noteFolders((await listCollections()).collections)
  let parent: string | null = null
  for (const name of folderPath.split('/').filter(Boolean)) {
    const found: { collectionId: string } | undefined = subfolders(
      folders,
      parent,
    ).find((f) => f.name === name)
    if (!found) return undefined
    parent = found.collectionId
  }
  return parent ?? undefined
}

/**
 * Makes the note an unresolved link names, as a Documents v2 note. It goes in
 * the folder the link spells (`[[Work/Plan]]`), else the vault's new note
 * folder, else beside the note that links to it. Returns its document id.
 */
export async function createNoteForLink(
  target: string,
  from: string | undefined,
): Promise<string> {
  const written = target.replace(/\.md$/, '')
  const title = basename(written)
  const { newNoteFolder } = await noteSettings()
  const folder = [
    dirname(written),
    newNoteFolder,
    from ? dirname(from) : undefined,
  ].find((candidate): candidate is string => !!candidate && candidate !== '.')
  const note = await createNote(`# ${title}\n`)
  const collection = folder && (await folderIdFor(folder))
  if (collection) await moveNote(note.documentId, collection)
  refreshEntries()
  return note.documentId
}
