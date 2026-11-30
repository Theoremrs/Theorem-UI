// SOURCING: @theoremharness/sdk's documents client (get with its snapshot blocks), theoremJson for the routes the vendored SDK has no client for yet (block and section reads, the several-document transaction, Files search with block hits), lib/theorem/note-blocks (splitBlocks, the Markdown a note's blocks are written in) and lib/theorem/notes (saveNote, the Files write every note body is saved through), @tanstack/react-query for the note cache the editors share. Hand-rolled: nothing upstream models writing one slice of a Markdown document.
//
// What the block features ask of Theorem, one typed function per route (the
// contract's "Block reads and block-scoped writes"), and the writes that
// change a note's blocks without a whole-note editor: marking a block as
// referenced, editing a slice from an embed, and moving blocks between notes.
// Theorem owns the block tree; each of these writes Markdown.
import { QueryClient } from '@tanstack/react-query'
import { theorem } from '../client'
import type { Theorem } from '../client'
import { joinPieces, mintBlockId, splitBlocks } from '../note-blocks'
import type { Piece } from '../note-blocks'
import {
  fetchNote,
  hashOf,
  noteKey,
  noteLibraryKey,
  saveNote,
  settleNote,
  titleOf,
} from '../notes'
import type { Note } from '../notes'
import { theoremJson } from '../passthrough'

const SCHEMA = 'theorem-document/2'
const FILES_SCHEMA = 'theorem-files/1'
const DOCS = '/api/documents/v2'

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

// ---- NP-BLOCK-01: a block that is linked to --------------------------------------

/** How to find a block in the note it is in: its id when known, else its text. */
export type BlockMatch = { id?: string; text: string }

function findBlock(blocks: readonly Piece[], match: BlockMatch) {
  const wanted = match.text.trim()
  return (
    (match.id ? blocks.find((block) => block.id === match.id) : undefined) ??
    blocks.find((block) => block.md.trim() === wanted) ??
    blocks.find((block) => wanted && block.md.includes(wanted))
  )
}

/** Blocks whose last line cannot take a trailing `^id`: code, an embed, front matter. */
const NO_ID = new Set(['code', 'embed', 'html'])

/**
 * Gives a block the `^id` a link to it names, as Obsidian does: ` ^id` goes
 * at the end of the block's last line through an ordinary save of the note.
 * A block that already ends with one gives it back, so the note is written
 * once. Returns the id.
 */
export async function referenceBlock(
  queryClient: QueryClient | undefined,
  documentId: string,
  match: BlockMatch,
): Promise<string> {
  let id: string | undefined
  await saveNote(queryClient ?? new QueryClient(), documentId, (markdown) => {
    const blocks = splitBlocks(markdown)
    const block = findBlock(blocks, match)
    if (!block) throw new Error('That block is no longer in the note.')
    if (block.id) {
      id = block.id
      return markdown
    }
    if (NO_ID.has(block.kind))
      throw new Error('That block cannot take a block link.')
    id = mintBlockId(new Set(blocks.flatMap((b) => (b.id ? [b.id] : []))))
    const at = block.start! + block.md.length
    return `${markdown.slice(0, at)} ^${id}${markdown.slice(at)}`
  })
  return id!
}

// ---- NP-BLOCK-02: editing a slice in place -----------------------------------------

const edits = new Map<
  string,
  { timer?: ReturnType<typeof setTimeout>; chain: Promise<void> }
>()
const SLICE_DELAY_MS = 600

/** The blocks an embed shows: each with the id Theorem gave it and the text it read. */
export type Scope = ReadonlyArray<{ id: string; text: string }>

/**
 * The note's Markdown with the embed's blocks replaced by `slice`. A block of
 * this note is the embed's block by its `^id`, else by its text. Undefined
 * when none is found.
 */
function replaceSlice(markdown: string, scope: Scope, slice: string) {
  const found = splitBlocks(markdown).filter((block) =>
    scope.some(
      (own) =>
        block.id === own.id ||
        block.md.trim() === own.text.trim() ||
        (block.id && `${block.md} ^${block.id}` === own.text.trim()),
    ),
  )
  const first = found[0]
  const last = found.at(-1)
  return first && last
    ? `${markdown.slice(0, first.start)}${slice.trim()}${markdown.slice(last.end)}`
    : undefined
}

/**
 * Writes the text an embed's editor holds for `scope` into its note: the
 * note's whole Markdown with only that slice changed, saved through Files
 * under the note's own base hash, so Theorem's merge keeps edits made
 * elsewhere in the note.
 */
async function writeSlice(
  queryClient: QueryClient,
  documentId: string,
  scope: Scope,
  markdown: string,
) {
  await saveNote(queryClient, documentId, (current) => {
    const next = replaceSlice(current, scope, markdown)
    if (next === undefined) throw new Error('Those blocks are no longer here.')
    return next
  })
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

/** One document of a several-document write, in Documents v2's casing. */
type TransactionWrite =
  | { create: { markdown: string; folder?: string } }
  | { documentId: string; baseHash: string; markdown: string }

/**
 * `POST /api/documents/v2/transactions`: several documents written in one
 * commit, each as a Files write would be, or none of them.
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
  const from =
    queryClient.getQueryData<Note>(noteKey(source)) ?? (await fetchNote(source))
  if (!from.editable) throw new Error('This note cannot give up its blocks.')
  const writes: TransactionWrite[] = []
  let title: string
  if (into) {
    const target = await fetchNote(into)
    if (!target.editable) throw new Error('That note cannot take blocks.')
    title = target.title
    writes.push({
      documentId: into,
      baseHash: await hashOf(target.savedMarkdown),
      markdown: `${target.markdown.trimEnd()}\n\n${moved.trim()}\n`,
    })
  } else {
    const page = pageFromBlocks(moved)
    title = page.title
    writes.push({ create: { markdown: page.markdown } })
  }
  const remaining = rest(title)
  writes.push({
    documentId: source,
    baseHash: await hashOf(from.savedMarkdown),
    markdown: remaining,
  })
  const { documents } = await transactMany(writes)
  const written = documents.find((doc) => doc.documentId === source)
  if (written)
    queryClient.setQueryData<Note>(noteKey(source), (current) => {
      if (!current) return current
      const dirty = current.markdown !== current.savedMarkdown
      return {
        ...current,
        revision: written.revision,
        title: written.title,
        savedMarkdown: remaining,
        markdown: dirty ? current.markdown : remaining,
      }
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
