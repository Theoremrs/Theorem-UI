// SOURCING: @theoremharness/sdk's documents client (get with its snapshot blocks, transact for Loro updates under If-Match), theoremJson for the routes the vendored SDK has no client for (block and section reads, the several-document transaction, Files search with block hits), loro-crdt through lib/theorem/note-blocks and note-canonical for the block edits, @tanstack/react-query for the note cache the editors share (lib/theorem/notes). Hand-rolled: nothing upstream models writing one slice of a document through its own transaction.
//
// What the block features ask of Theorem, one typed function per route (the
// contract's "Block reads and block-scoped writes"), and the writes that
// change a note's blocks without a whole-note save: marking a block as
// referenced, editing a slice from an embed, and moving blocks between notes.
import type { QueryClient } from '@tanstack/react-query'
import { LoroDoc } from 'loro-crdt/base64'
import { hasStatus, mutate, theorem } from '../client'
import type { Theorem } from '../client'
import {
  convertNote,
  contentDigest,
  encodeNote,
  isBlockNote,
} from '../note-canonical'
import {
  joinPieces,
  markReferenced,
  projectBlocks,
  readBlocks,
  reviseBlocks,
  splitBlocks,
} from '../note-blocks'
import type { Block, Piece } from '../note-blocks'
import {
  fetchNote,
  noteKey,
  noteLibraryKey,
  revise,
  settleNote,
  titleOf,
} from '../notes'
import type { Note } from '../notes'
import { theoremJson } from '../passthrough'

const SCHEMA = 'theorem-document/2'
const FILES_SCHEMA = 'theorem-files/1'
const DOCS = '/api/documents/v2'

const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
const asRaw = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {}
const text = (value: unknown) => (typeof value === 'string' ? value : '')

// ---- Reads ---------------------------------------------------------------------

/** One block as Theorem reads it out of a document. */
export type BlockRead = {
  blockId: string
  kind: string
  markdown: string
  /** The headings it sits under, joined with ` / `. */
  headingPath: string
}

export type SectionRead = { blocks: BlockRead[]; revision?: number }

function decodeBlock(raw: unknown): BlockRead {
  const value = asRaw(raw)
  return {
    blockId: text(value.block_id ?? value.blockId),
    kind: text(value.kind),
    markdown: text(value.markdown),
    headingPath: text(value.heading_path ?? value.headingPath),
  }
}

const revisionNumber = (value: unknown) => {
  const raw = asRaw(value)
  const position = typeof value === 'number' ? value : raw.position
  return typeof position === 'number' ? position : undefined
}

/** `GET /documents/{id}/blocks/{block_id}`. */
export async function fetchBlock(documentId: string, blockId: string) {
  return decodeBlock(
    await theoremJson(
      `${DOCS}/documents/${encodeURIComponent(documentId)}/blocks/${encodeURIComponent(blockId)}?schema=${SCHEMA}`,
    ),
  )
}

/** `GET /documents/{id}/sections?heading=`: the heading's block and what follows it to the next heading of its level or higher. */
export async function fetchSection(
  documentId: string,
  heading: string,
): Promise<SectionRead> {
  const body = asRaw(
    await theoremJson(
      `${DOCS}/documents/${encodeURIComponent(documentId)}/sections?${new URLSearchParams({ schema: SCHEMA, heading })}`,
    ),
  )
  return {
    blocks: (Array.isArray(body.blocks) ? body.blocks : []).map(decodeBlock),
    revision: revisionNumber(body.revision),
  }
}

/** What an embed shows of a note: one block, a heading's section, or everything. */
export type Slice = { heading?: string; block?: string }

/** The blocks a slice of a note holds, read through the block routes. */
export async function readSlice(
  documentId: string,
  slice: Slice,
): Promise<BlockRead[]> {
  if (slice.block) return [await fetchBlock(documentId, slice.block)]
  if (slice.heading)
    return (await fetchSection(documentId, slice.heading)).blocks
  const snapshot = await theorem().documents.get({ documentId, schema: SCHEMA })
  return (snapshot.blocks ?? []).map((block) => ({
    blockId: block.blockId,
    kind: block.blockKind,
    markdown: block.text,
    headingPath: block.attributes?.heading_path ?? '',
  }))
}

/** The Markdown an embed's editor shows for blocks. */
export const sliceMarkdown = (blocks: readonly BlockRead[]) =>
  blocks.length ? `${blocks.map((b) => b.markdown).join('\n\n')}\n` : ''

/** One heading or block of a note, as `[[Note#` and `[[Note#^` list them. */
export type OutlineEntry = {
  blockId: string
  kind: string
  text: string
  level?: number
}

export async function fetchOutline(
  documentId: string,
): Promise<OutlineEntry[]> {
  const snapshot = await theorem().documents.get({ documentId, schema: SCHEMA })
  return (snapshot.blocks ?? []).map((block) => {
    const marks = /^(#{1,6})\s+/.exec(block.text)
    const level = Number(block.attributes?.level) || marks?.[1]?.length
    return {
      blockId: block.blockId,
      kind: block.blockKind,
      text:
        block.blockKind === 'heading'
          ? block.text.replace(/^#{1,6}\s+/, '')
          : block.text,
      level: block.blockKind === 'heading' ? level : undefined,
    }
  })
}

/** A block or heading found anywhere in the vault (NP-SEARCH-01's block hits). */
export type BlockHit = {
  path: string
  title: string
  entryId?: string
  blockId?: string
  line: number
  heading: string
  text: string
}

/** `block:(...)` and `section:(...)` over Files search, flattened to one row per block. */
export async function searchBlocks(
  query: string,
  mode: 'block' | 'heading',
  limit = 20,
): Promise<BlockHit[]> {
  const operator = mode === 'block' ? 'block' : 'section'
  const params = new URLSearchParams({
    schema: FILES_SCHEMA,
    query: `${operator}:(${query})`,
    limit: String(limit),
  })
  const body = asRaw(await theoremJson(`/api/files/v1/search?${params}`))
  const hits = Array.isArray(body.hits) ? body.hits : []
  return hits.flatMap((raw) => {
    const hit = asRaw(raw)
    const blocks = Array.isArray(hit.blocks) ? hit.blocks : []
    return blocks.map((found) => {
      const block = asRaw(found)
      const path = text(hit.path)
      return {
        path,
        title:
          text(hit.title) || path.replace(/^.*\//, '').replace(/\.md$/, ''),
        entryId: text(hit.entry_id ?? hit.entryId) || undefined,
        blockId: text(block.block_id ?? block.blockId) || undefined,
        line: Number(block.line) || 0,
        heading: text(block.heading),
        text: text(block.text),
      }
    })
  })
}

// ---- The note cache ----------------------------------------------------------------

/** Puts a revision this client just wrote into the shared note, unless text is waiting to be saved. */
function adopt(
  queryClient: QueryClient | undefined,
  documentId: string,
  next: {
    canonical: Uint8Array
    revision: Theorem.DocumentRevision
    markdown: string
    title?: string
  },
) {
  queryClient?.setQueryData<Note>(noteKey(documentId), (current) => {
    if (!current) return current
    const dirty = current.markdown !== current.savedMarkdown
    return {
      ...current,
      canonical: next.canonical,
      revision: next.revision,
      title: next.title ?? current.title,
      savedMarkdown: dirty ? current.savedMarkdown : next.markdown,
      markdown: dirty ? current.markdown : next.markdown,
    }
  })
  void queryClient?.invalidateQueries({ queryKey: noteLibraryKey })
}

// ---- NP-MODEL-01: the first open ---------------------------------------------------

/**
 * A legacy note, opened for the first time, becomes blocks: an ordinary
 * revise, refused by If-Match when another tab got there first, in which
 * case that tab's blocks are read. The note's text is not touched.
 */
export async function convertOnOpen(queryClient: QueryClient, note: Note) {
  if (!note.editable || !note.canonical || isBlockNote(note.canonical)) return
  if (note.markdown !== note.savedMarkdown) return
  const blocks = convertNote(note.canonical)
  if (!blocks) return
  try {
    const summary = await revise(
      note.documentId,
      note.revision,
      blocks,
      note.markdown,
    )
    adopt(queryClient, note.documentId, {
      canonical: blocks,
      revision: summary.revision,
      markdown: note.markdown,
    })
  } catch (error) {
    if (!hasStatus(error, 409, 412)) throw error
    const remote = await fetchNote(note.documentId)
    queryClient.setQueryData(noteKey(note.documentId), remote)
  }
}

/** The note as blocks: a legacy note is converted first, so a Loro update made against its blocks applies to what the server holds. */
async function asBlockNote(queryClient: QueryClient, note: Note) {
  if (!note.canonical || isBlockNote(note.canonical)) return note
  await convertOnOpen(queryClient, note)
  return fetchNote(note.documentId)
}

// ---- NP-BLOCK-01: a block that is linked to --------------------------------------

/** How to find a block in the note it is in: its id when known, else its text. */
export type BlockMatch = { id?: string; text: string }

function findBlock(blocks: readonly Block[], match: BlockMatch) {
  const wanted = match.text.trim()
  return (
    (match.id ? blocks.find((block) => block.id === match.id) : undefined) ??
    blocks.find((block) => block.md.trim() === wanted) ??
    blocks.find((block) => wanted && block.md.includes(wanted))
  )
}

/**
 * Gives a block the `^id` a link to it names: the note is converted if it is
 * not blocks yet, and only that block gains `ref`, through a revision of the
 * note. Returns the id.
 */
export async function referenceBlock(
  queryClient: QueryClient | undefined,
  documentId: string,
  match: BlockMatch,
): Promise<string> {
  if (queryClient) await settleNote(queryClient, documentId)
  for (let attempt = 0; ; attempt++) {
    const note = await fetchNote(documentId)
    if (!note.editable || !note.canonical)
      throw new Error('That note cannot take a block link.')
    const canonical = isBlockNote(note.canonical)
      ? note.canonical
      : convertNote(note.canonical)!
    const doc = LoroDoc.fromSnapshot(canonical)
    const block = findBlock(readBlocks(doc), match)
    if (!block) throw new Error('That block is no longer in the note.')
    if (block.ref && canonical === note.canonical) return block.id
    markReferenced(doc, block.id)
    doc.commit()
    const next = doc.export({ mode: 'snapshot' })
    try {
      const summary = await revise(
        documentId,
        note.revision,
        next,
        projectBlocks(doc),
      )
      adopt(queryClient, documentId, {
        canonical: next,
        revision: summary.revision,
        markdown: projectBlocks(doc),
      })
      return block.id
    } catch (error) {
      if (!hasStatus(error, 409, 412) || attempt > 1) throw error
    }
  }
}

// ---- NP-BLOCK-02: editing a slice in place -----------------------------------------

const edits = new Map<
  string,
  { timer?: ReturnType<typeof setTimeout>; chain: Promise<void> }
>()
const SLICE_DELAY_MS = 600

/**
 * Writes the text an embed's editor holds for `blocks` into their note, as
 * Loro updates through `transact` under the note's own revision. A stale
 * revision is read again and the same blocks are edited on the newer one.
 */
export type Scope = ReadonlyArray<{ id: string; text: string }>

/** The ids of this document's own blocks that the embed's blocks are: by id, else by their text. */
function scopeIds(doc: LoroDoc, scope: Scope) {
  const own = readBlocks(doc)
  return scope.flatMap(({ id, text: wanted }) => {
    const found =
      own.find((block) => block.id === id) ??
      own.find((block) => block.md.trim() === wanted.trim())
    return found ? [found.id] : []
  })
}

async function writeSlice(
  queryClient: QueryClient,
  documentId: string,
  scope: Scope,
  markdown: string,
) {
  await settleNote(queryClient, documentId)
  for (let attempt = 0; ; attempt++) {
    const note =
      attempt === 0
        ? (queryClient.getQueryData<Note>(noteKey(documentId)) ??
          (await fetchNote(documentId)))
        : await fetchNote(documentId)
    if (!note.canonical || !note.editable) return
    const base = isBlockNote(note.canonical)
      ? note.canonical
      : (convertNote(note.canonical) ?? note.canonical)
    const doc = LoroDoc.fromSnapshot(base)
    const before = doc.version()
    reviseBlocks(doc, markdown, scopeIds(doc, scope))
    doc.commit()
    const updates = doc.export({ mode: 'update', from: before })
    try {
      const receipt = await mutate((headers) =>
        theorem().documents.transact({
          ...headers,
          'If-Match': String(note.revision.position),
          documentIdPath: documentId,
          documentId,
          schema: SCHEMA,
          idempotencyKey: headers['Idempotency-Key'],
          expectedRevision: note.revision,
          updatesBase64: [toBase64(updates)],
        }),
      )
      adopt(queryClient, documentId, {
        canonical: doc.export({ mode: 'snapshot' }),
        revision: receipt.document.revision,
        markdown: projectBlocks(doc),
        title: receipt.document.title,
      })
      return
    } catch (error) {
      if (!hasStatus(error, 409, 412) || attempt > 1) throw error
    }
  }
}

/**
 * Hands an embed's text to its note after a pause, one write at a time per
 * note. Resolves when this edit, or a later one that replaced it, is written.
 */
export function editSlice(
  queryClient: QueryClient,
  documentId: string,
  scope: Scope,
  markdown: string,
  delay = SLICE_DELAY_MS,
): Promise<void> {
  const key = `${documentId}:${scope.map((b) => b.id).join(',')}`
  const queue = edits.get(key) ?? { chain: Promise.resolve() }
  edits.set(key, queue)
  clearTimeout(queue.timer)
  return new Promise((resolve) => {
    queue.timer = setTimeout(() => {
      queue.chain = queue.chain
        .then(() => writeSlice(queryClient, documentId, scope, markdown))
        .catch(() => undefined)
        .then(resolve)
    }, delay)
  })
}

// ---- NP-BLOCK-05: Turn into Page, and move blocks -----------------------------------

type TransactionWrite =
  | { create: Theorem.DocumentWriteBody }
  | {
      documentId: string
      expectedRevision: Theorem.DocumentRevision
      updatesBase64: string[]
    }

/**
 * `POST /api/documents/v2/transactions`: several documents written in one
 * commit, created or revised by Loro updates, or none of them.
 */
async function transactMany(writes: TransactionWrite[]) {
  const key = crypto.randomUUID()
  return theoremJson<{ documents: Theorem.DocumentSummary[] }>(
    `${DOCS}/transactions`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { schema: SCHEMA, idempotencyKey: key, documents: writes },
    },
  )
}

async function createBody(markdown: string, canonical: Uint8Array) {
  return {
    title: titleOf(markdown),
    documentKind: 'authored',
    canonical: {
      placement: 'inline' as const,
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest: await contentDigest(canonical),
    },
    markdownProjection: markdown,
  }
}

/** Changes `note` to `markdown` as Loro updates against its current blocks. */
function updatesFor(note: Note, markdown: string) {
  const base = isBlockNote(note.canonical!)
    ? note.canonical!
    : (convertNote(note.canonical!) ?? note.canonical!)
  const doc = LoroDoc.fromSnapshot(base)
  const before = doc.version()
  reviseBlocks(doc, markdown)
  doc.commit()
  return {
    updates: doc.export({ mode: 'update', from: before }),
    canonical: doc.export({ mode: 'snapshot' }),
    markdown: projectBlocks(doc),
  }
}

/**
 * A page made of blocks: the first line is its title. A heading is the page's
 * own heading; a paragraph's first line becomes the heading and leaves the
 * paragraph; any other block stays under a heading that names it.
 */
export function pageFromBlocks(markdown: string) {
  const [first, ...rest] = splitBlocks(markdown)
  if (!first) return { title: 'Untitled page', markdown: '# Untitled page\n' }
  const title = titleOf(first.md)
  const more = first.md.split('\n').slice(1)
  const heading: Piece = {
    kind: 'heading',
    md: `# ${title}`,
    // A one-line block that was linked to keeps its id as the page's heading.
    ...(!more.length && first.id && { id: first.id }),
  }
  const body =
    first.kind === 'heading'
      ? [first, ...rest]
      : first.kind === 'paragraph'
        ? [
            heading,
            ...(more.length ? [{ ...first, md: more.join('\n') }] : []),
            ...rest,
          ]
        : [heading, first, ...rest]
  return { title, markdown: joinPieces(body) }
}

/**
 * Blocks leave `source` for a note and a link takes their place, with every
 * document written in one transaction. `rest` is the source's text with the
 * link where the blocks were, given the title the link must name; `moved` is
 * the blocks' own text.
 */
export async function moveBlocks(
  queryClient: QueryClient,
  {
    source,
    rest,
    moved,
    into,
  }: {
    source: string
    rest: (title: string) => string
    moved: string
    /** An existing note the blocks join; without it, a new page is made. */
    into?: string
  },
): Promise<{ documentId?: string; title: string }> {
  await settleNote(queryClient, source)
  const from = await asBlockNote(
    queryClient,
    queryClient.getQueryData<Note>(noteKey(source)) ??
      (await fetchNote(source)),
  )
  if (!from.canonical || !from.editable)
    throw new Error('This note cannot give up its blocks.')
  const writes: TransactionWrite[] = []
  let title: string
  if (into) {
    const target = await asBlockNote(queryClient, await fetchNote(into))
    if (!target.canonical || !target.editable)
      throw new Error('That note cannot take blocks.')
    title = target.title
    const change = updatesFor(
      target,
      `${target.markdown.trimEnd()}\n\n${moved.trim()}\n`,
    )
    writes.push({
      documentId: into,
      expectedRevision: target.revision,
      updatesBase64: [toBase64(change.updates)],
    })
  } else {
    const page = pageFromBlocks(moved)
    title = page.title
    writes.push({
      create: await createBody(page.markdown, encodeNote(page.markdown)),
    })
  }
  const sourceChange = updatesFor(from, rest(title))
  writes.push({
    documentId: source,
    expectedRevision: from.revision,
    updatesBase64: [toBase64(sourceChange.updates)],
  })
  const { documents } = await transactMany(writes)
  const written = documents.find((doc) => doc.documentId === source)
  if (written)
    adopt(queryClient, source, {
      canonical: sourceChange.canonical,
      revision: written.revision,
      markdown: sourceChange.markdown,
    })
  void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
  if (into) void queryClient.invalidateQueries({ queryKey: noteKey(into) })
  return {
    documentId:
      into ?? documents.find((doc) => doc.documentId !== source)?.documentId,
    title,
  }
}

// ---- Links to fragments --------------------------------------------------------------

/** `[[Note#^id]]` for a block of a note whose link text is `target`. */
export const blockLink = (target: string, blockId: string) =>
  `[[${target}#^${blockId}]]`
