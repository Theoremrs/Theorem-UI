// SOURCING: lib/blocks/format's parseMarkdown (mdast offsets for each top-level block, the parse the workspace index and splice-markdown use). Hand-rolled: nothing upstream splits a Markdown string into its top-level blocks with the Obsidian `^id` each was written with.
//
// A note's top-level blocks as Markdown (NP-MODEL-01, contract "Block
// identity in the Loro document"). Theorem owns the canonical block tree and
// its node ids; the UI reads and writes Markdown. A block that is linked to
// carries Obsidian's ` ^id` at the end of its last line, which Theorem keeps
// as the block's text, or, for a structured block (a list, quote, callout,
// table, code fence or embed), on its own line after it, as Obsidian writes.
import type { RootContent } from 'mdast'
import { parseMarkdown } from '@/lib/blocks/format'

export type BlockKind =
  | 'paragraph'
  | 'heading'
  | 'list'
  | 'task'
  | 'quote'
  | 'code'
  | 'table'
  | 'callout'
  | 'embed'
  | 'rule'
  | 'html'

/**
 * One top-level block of a Markdown string. `start` and `end` are its offsets
 * in the string it was split from, `end` after any ` ^id`; a block built
 * rather than split has none.
 */
export type Piece = {
  id?: string
  kind: BlockKind
  md: string
  start?: number
  end?: number
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** A new block id that no block in `taken` has. */
export function mintBlockId(taken: ReadonlySet<string> = new Set()): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6))
    const id = Array.from(bytes, (byte) => ALPHABET[byte % 36]).join('')
    if (!taken.has(id)) return id
  }
}

/**
 * Blocks whose id goes on its own line after them, with a blank line before
 * and after, as Obsidian requires for structured blocks: a ` ^id` at the end
 * of their last line would belong to their last item, line or cell.
 */
const OWN_LINE = new Set<BlockKind>([
  'list',
  'task',
  'quote',
  'callout',
  'table',
  'code',
  'embed',
])

/** Blocks that cannot be linked to: front matter, raw HTML, definitions. */
export const canTakeId = (kind: BlockKind) => kind !== 'html'

/** `id` written the way a block of `kind` carries it, to follow the block's text. */
export const idSuffix = (kind: BlockKind, id: string) =>
  OWN_LINE.has(kind) ? `\n\n^${id}` : ` ^${id}`

/** The Markdown of pieces taken out of a note: a block that carried an `^id` keeps it. */
export const joinPieces = (pieces: readonly Piece[]) =>
  pieces.length
    ? `${pieces.map((p) => (p.id ? p.md + idSuffix(p.kind, p.id) : p.md)).join('\n\n')}\n`
    : ''

// ---- Splitting a Markdown string ------------------------------------------------

/** Obsidian's block id: a space, `^`, the id, at the end of the block. */
const SUFFIX = /\s+\^([A-Za-z0-9-]+)[ \t]*$/
/** A structured block's id, on a line of its own after the block. */
const OWN_LINE_ID = /^\^([A-Za-z0-9-]+)[ \t]*$/
/** Blocks whose text a trailing `^x` is not an id of. */
const NO_ID = new Set(['yaml', 'code', 'math', 'definition'])

function kindOf(node: RootContent): BlockKind {
  switch (node.type as string) {
    case 'heading':
      return 'heading'
    case 'list': {
      const items = (node as { children: Array<{ checked?: boolean | null }> })
        .children
      return items.length &&
        items.every(
          (item) => item.checked !== null && item.checked !== undefined,
        )
        ? 'task'
        : 'list'
    }
    case 'blockquote':
      return 'quote'
    case 'code':
      return (node as { lang?: string | null }).lang === 'theorem-embed'
        ? 'embed'
        : 'code'
    case 'math':
      return 'code'
    case 'table':
      return 'table'
    case 'thematicBreak':
      return 'rule'
    case 'yaml':
    case 'html':
    case 'definition':
      return 'html'
    default:
      return 'paragraph'
  }
}

/**
 * A Markdown string's top-level blocks, each with the `^id` it was written
 * with. A lone `^id` line names the block above it and is not a block itself.
 */
export function splitBlocks(markdown: string): Piece[] {
  const pieces: Piece[] = []
  for (const node of parseMarkdown(markdown).children) {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) continue
    let md = markdown.slice(start, end)
    const above = pieces.at(-1)
    const own = node.type === 'paragraph' ? OWN_LINE_ID.exec(md) : null
    if (own && above && !above.id && canTakeId(above.kind)) {
      above.id = own[1]
      above.end = end
      continue
    }
    const match = NO_ID.has(node.type) ? null : SUFFIX.exec(md)
    if (match) md = md.slice(0, match.index)
    let kind = kindOf(node)
    if (kind === 'quote' && /^>\s*\[!/.test(md)) kind = 'callout'
    pieces.push({ id: match?.[1], kind, md, start, end })
  }
  return pieces
}
