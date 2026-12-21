// SOURCING: @theorem/automerge-editorjs (`loadPage`, `sectionBlocks` via resolvePageSlice), lib/blocks/format's
// `parseMarkdown` (mdast offsets for each top-level block) and lib/theorem/note-blocks' `splitBlocks` (a
// block's Markdown with the `^id` it carries).
//
// What a card at rest shows of part of a note. The note already holds its Markdown for the revision it was
// read at (the server's projection of the page: marks, kinds, tables, embeds) and the page's bytes. The
// card needs neither a live document nor a second serializer: the page says which heading is the section's
// (by its block id, so a duplicate or renamed heading is never mistaken), and the section is that heading's
// span of the Markdown the note already holds.
import { loadPage } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type { Heading as MdHeading } from 'mdast'
import { parseMarkdown } from '@/lib/blocks/format'
import { splitBlocks } from '@/lib/theorem/note-blocks'
import type { Note } from '@/lib/theorem/notes'
import { headingsOf, resolvePageSlice } from '@/components/notes/page/page-headings'
import type { PageSlice } from '@/components/notes/page/page-headings'

/** The page of a note's bytes, loaded once for the bytes (a revision) however many cards ask. */
const pages = new WeakMap<Uint8Array, PageDocument | null>()

export function heldPage(note: Pick<Note, 'canonical'>): PageDocument | null {
  const bytes = note.canonical
  if (bytes === undefined) return null
  if (!pages.has(bytes)) {
    try {
      pages.set(bytes, loadPage(bytes, 'card-excerpt'))
    } catch {
      pages.set(bytes, null)
    }
  }
  return pages.get(bytes) ?? null
}

export type Excerpt =
  | { readonly kind: 'ok'; readonly markdown: string }
  | { readonly kind: 'issue'; readonly message: string }
  /** The Markdown the note holds does not line up with its page: the card asks the server for the slice. */
  | { readonly kind: 'unplaced' }

/** The Markdown of the section whose heading is the page's `headingBlockId`, or null when it is not placed. */
export function sectionMarkdown(markdown: string, page: PageDocument, headingBlockId: string): string | null {
  const headings = headingsOf(page)
  const at = headings.findIndex((heading) => heading.id === headingBlockId)
  if (at < 0) return null
  const written = parseMarkdown(markdown).children.filter((node): node is MdHeading => node.type === 'heading')
  const own = written[at]
  // The page's top-level headings, in order, are the Markdown's: any other count says they do not line up.
  if (written.length !== headings.length || own === undefined || own.depth !== headings[at]!.level) return null
  const start = own.position?.start.offset
  if (start === undefined) return null
  const end = written.slice(at + 1).find((node) => node.depth <= own.depth)?.position?.start.offset
  return `${markdown.slice(start, end).trimEnd()}\n`
}

/** The Markdown of the block the page holds as `blockId`, with its place found by the `^id` it carries. */
export function blockMarkdown(markdown: string, blockId: string): string | null {
  const piece = splitBlocks(markdown).find((candidate) => candidate.id === blockId)
  return piece === undefined ? null : `${piece.md}\n`
}

/** What a card at rest shows of `slice` of `note`, from what the note already holds. */
export function excerptOf(note: Note, slice: PageSlice): Excerpt {
  const page = heldPage(note)
  if (page === null) return { kind: 'unplaced' }
  const resolved = resolvePageSlice(page, slice)
  if (resolved.status === 'ambiguous') {
    return {
      kind: 'issue',
      message: `Multiple headings named "${resolved.heading}" exist in this note. Double-click to choose which section to bind.`,
    }
  }
  if (resolved.status === 'missing') return { kind: 'issue', message: resolved.reason }
  const { spec } = resolved
  const found =
    spec.kind === 'section'
      ? sectionMarkdown(note.markdown, page, spec.headingBlockId)
      : spec.kind === 'block'
        ? blockMarkdown(note.markdown, spec.blockId)
        : null
  return found === null ? { kind: 'unplaced' } : { kind: 'ok', markdown: found }
}
