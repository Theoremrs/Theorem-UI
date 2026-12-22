// SOURCING: @theoremharness/sdk's documents client (get with its snapshot blocks) and files client (search, whose block hits are decoded by asRaw), and the same documents client for block and section reads and the several-document transaction, lib/theorem/note-blocks (splitBlocks, the Markdown a note's blocks are written in) and lib/theorem/notes (saveNote, the Files write every note body is saved through), @tanstack/react-query for the note cache the editors share. Hand-rolled: nothing upstream models writing one slice of a Markdown document.
//
// What the block features ask of Theorem, one typed function per route (the
// contract's "Block reads and block-scoped writes"). Theorem owns the block
// tree; a change to a note's blocks is a page edit
// (components/notes/page/page-edit), never a Markdown write from here.
import { theorem } from '../client'

const SCHEMA = 'theorem-document/2'
const FILES_SCHEMA = 'theorem-files/1'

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
    await theorem().documents.readBlock({
      documentIdPath: documentId,
      blockIdPath: blockId,
      schema: SCHEMA,
    }),
  )
}

/** `GET /documents/{id}/sections?heading=`: the heading's block and what follows it to the next heading of its level or higher. */
export async function fetchSection(
  documentId: string,
  heading: string,
): Promise<SectionRead> {
  const body = asRaw(
    await theorem().documents.readSection({
      documentIdPath: documentId,
      schema: SCHEMA,
      heading,
    }),
  )
  return {
    blocks: (Array.isArray(body.blocks) ? body.blocks : []).map(decodeBlock),
    revision: revisionNumber(body.revision),
  }
}

/** What an embed shows of a note: one block, a heading's section, or everything. */
export type Slice = {
  heading?: string
  headingBlockId?: string
  block?: string
}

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
  const body = asRaw(
    await theorem().files.search({
      schema: FILES_SCHEMA,
      query: `${operator}:(${query})`,
      limit,
    }),
  )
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

// ---- A block that is linked to ----------------------------------------------------

/** How to find a block in the note it is in: its id when known, else its text. */
export type BlockMatch = { id?: string; text: string }

// ---- Links to fragments --------------------------------------------------------------

/** `[[Note#^id]]` for a block of a note whose link text is `target`. */
export const blockLink = (target: string, blockId: string) =>
  `[[${target}#^${blockId}]]`
