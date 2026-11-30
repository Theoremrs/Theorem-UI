// SOURCING: loro-crdt (LoroTree, LoroText.update, the container layout theorem-doc-session reads: a tree whose nodes name `attrs:<id>` and `text:<id>`), lib/blocks/format's parseMarkdown (mdast offsets for each top-level block, the parse the workspace index and splice-markdown use). Hand-rolled: the alignment that keeps a block's id through an edit, a move and a paste, since no Markdown or CRDT library models identity across a text round trip.
//
// A note as blocks (NP-MODEL-01, contract "Block identity in the Loro
// document"). The tree `blocks` has one structural root; each child is one
// top-level Markdown block, in order. A child's `attrs:<id>` map holds its
// `id` (six base-36 characters, stable for the block's life), its `kind` and,
// once something references it, `ref`; its `text:<id>` holds its Markdown
// without a trailing `^id`. The Markdown projection joins blocks with one
// blank line and writes ` ^id` after a block only when it is referenced.
//
// The editor still reads and writes one Markdown string. `reviseBlocks` turns
// that string back into this tree: a block keeps its id when its text is
// unchanged (a move), when it carries its `^id` (a referenced block), or when
// it is the edited block at the same place between unchanged neighbours.
import { LoroDoc } from 'loro-crdt/base64'
import type { LoroTreeNode, TreeID } from 'loro-crdt/base64'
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

/** One block as the document holds it. */
export type Block = {
  node: TreeID
  id: string
  kind: BlockKind
  /** The block's Markdown, without a trailing `^id`. */
  md: string
  /** Something references it, so its projection carries `^id`. */
  ref: boolean
}

/** One top-level block of a Markdown string. */
export type Piece = { id?: string; kind: BlockKind; md: string }

const TREE = 'blocks'
const attrsKey = (node: TreeID) => `attrs:${node}`
const textKey = (node: TreeID) => `text:${node}`
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** A new block id that no block in `taken` has. */
export function mintBlockId(taken: ReadonlySet<string> = new Set()): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(6))
    const id = Array.from(bytes, (byte) => ALPHABET[byte % 36]).join('')
    if (!taken.has(id)) return id
  }
}

// ---- Reading ------------------------------------------------------------------

const idOf = (doc: LoroDoc, node: TreeID) => {
  const id = doc.getMap(attrsKey(node)).get('id')
  return typeof id === 'string' ? id : undefined
}

/** The one structural root, when the tree has exactly one. */
function rootOf(doc: LoroDoc): LoroTreeNode | undefined {
  const roots = doc.getTree(TREE).roots()
  return roots.length === 1 ? roots[0] : undefined
}

/** Whether the document is a note laid out as blocks, each with an id. */
export function isBlockDoc(doc: LoroDoc): boolean {
  const root = rootOf(doc)
  const children = root?.children() ?? []
  return (
    children.length > 0 &&
    children.every((child) => idOf(doc, child.id) !== undefined)
  )
}

export function readBlocks(doc: LoroDoc): Block[] {
  const children = rootOf(doc)?.children() ?? []
  return children.map((child) => {
    const attrs = doc.getMap(attrsKey(child.id))
    return {
      node: child.id,
      id: String(attrs.get('id')),
      kind: (attrs.get('kind') as BlockKind | undefined) ?? 'paragraph',
      md: doc.getText(textKey(child.id)).toString(),
      ref: attrs.get('ref') === true,
    }
  })
}

const withId = (block: Pick<Block, 'id' | 'md' | 'ref'>) =>
  block.ref ? `${block.md} ^${block.id}` : block.md

/** The Markdown a set of blocks projects to: one blank line between them. */
export const joinBlocks = (blocks: readonly Block[]) =>
  blocks.length ? `${blocks.map(withId).join('\n\n')}\n` : ''

export const projectBlocks = (doc: LoroDoc) => joinBlocks(readBlocks(doc))

/** The Markdown of pieces taken out of a note: a block that carried an `^id` keeps it. */
export const joinPieces = (pieces: readonly Piece[]) =>
  pieces.length
    ? `${pieces.map((p) => (p.id ? `${p.md} ^${p.id}` : p.md)).join('\n\n')}\n`
    : ''

// ---- Splitting a Markdown string ------------------------------------------------

/** Obsidian's block id: a space, `^`, the id, at the end of the block. */
const SUFFIX = /\s+\^([A-Za-z0-9-]+)[ \t]*$/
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

/** A Markdown string's top-level blocks, each with the `^id` it was written with. */
export function splitBlocks(markdown: string): Piece[] {
  return parseMarkdown(markdown).children.flatMap((node) => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return []
    let md = markdown.slice(start, end)
    const match = NO_ID.has(node.type) ? null : SUFFIX.exec(md)
    if (match) md = md.slice(0, match.index)
    let kind = kindOf(node)
    if (kind === 'quote' && /^>\s*\[!/.test(md)) kind = 'callout'
    return [{ id: match?.[1], kind, md }]
  })
}

// ---- Aligning a new text with the blocks it came from ---------------------------

/** How alike two block texts are, 0 to 1: shared words, or a shared start and end. */
function similarity(a: string, b: string) {
  if (a === b) return 1
  const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean))
  const left = words(a)
  const right = words(b)
  let shared = 0
  for (const word of left) if (right.has(word)) shared++
  const union = left.size + right.size - shared
  let prefix = 0
  while (prefix < a.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++
  return Math.max(
    union ? shared / union : 1,
    (prefix + suffix) / Math.max(a.length, b.length, 1),
  )
}

/** Indexes of the longest increasing run of `values`, ignoring undefined. */
function increasingRun(values: ReadonlyArray<number | undefined>) {
  const tails: number[] = []
  const previous: number[] = []
  const at: number[] = []
  values.forEach((value, i) => {
    if (value === undefined) return
    let lo = 0
    let hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (values[tails[mid]!]! < value) lo = mid + 1
      else hi = mid
    }
    previous[i] = lo ? tails[lo - 1]! : -1
    tails[lo] = i
    at[lo] = i
  })
  const keep = new Set<number>()
  let i = tails.at(-1)
  while (i !== undefined && i >= 0) {
    keep.add(i)
    i = previous[i]
  }
  return keep
}

/**
 * For each piece, the old block it continues, or undefined for a new one.
 * Order of trust: the `^id` a piece carries; identical text (a move); then
 * the blocks between unchanged neighbours, paired in order when as many came
 * as went, else by likeness.
 */
export function alignBlocks(
  old: readonly Block[],
  pieces: readonly Piece[],
): Array<number | undefined> {
  const claimed: Array<number | undefined> = pieces.map(() => undefined)
  const used = new Set<number>()
  const claim = (i: number, j: number) => {
    claimed[i] = j
    used.add(j)
  }
  const byId = new Map(old.map((block, j) => [block.id, j]))
  pieces.forEach((piece, i) => {
    const j = piece.id === undefined ? undefined : byId.get(piece.id)
    if (j !== undefined && !used.has(j)) claim(i, j)
  })
  let last = -1
  pieces.forEach((piece, i) => {
    if (claimed[i] !== undefined) return
    const same = (j: number) =>
      !used.has(j) && old[j]!.md === piece.md && old[j]!.kind === piece.kind
    let found = old.findIndex((_, j) => j > last && same(j))
    if (found < 0) found = old.findIndex((_, j) => same(j))
    if (found >= 0) {
      claim(i, found)
      last = found
    }
  })

  // What neither id nor text settled is paired inside the stretch between two
  // blocks that kept their order.
  const anchors = increasingRun(claimed)
  const anchored = [...anchors].sort((a, b) => a - b)
  const edges: Array<{ i: number; j: number }> = [
    { i: -1, j: -1 },
    ...anchored.map((i) => ({ i, j: claimed[i]! })),
    { i: pieces.length, j: old.length },
  ]
  for (let k = 0; k + 1 < edges.length; k++) {
    const from = edges[k]!
    const to = edges[k + 1]!
    const fresh: number[] = []
    for (let i = from.i + 1; i < to.i; i++)
      if (claimed[i] === undefined) fresh.push(i)
    const free: number[] = []
    for (let j = from.j + 1; j < to.j; j++) if (!used.has(j)) free.push(j)
    if (fresh.length === free.length) {
      fresh.forEach((i, n) => claim(i, free[n]!))
      continue
    }
    let cursor = 0
    for (const i of fresh) {
      for (let n = cursor; n < free.length; n++) {
        if (similarity(old[free[n]!]!.md, pieces[i]!.md) >= 0.5) {
          claim(i, free[n]!)
          cursor = n + 1
          break
        }
      }
    }
  }
  return claimed
}

// ---- Writing --------------------------------------------------------------------

function setAttrs(
  doc: LoroDoc,
  node: TreeID,
  attrs: { id: string; kind: BlockKind; ref?: boolean },
) {
  const map = doc.getMap(attrsKey(node))
  if (map.get('id') !== attrs.id) map.set('id', attrs.id)
  if (map.get('kind') !== attrs.kind) map.set('kind', attrs.kind)
  if (attrs.ref && map.get('ref') !== true) map.set('ref', true)
}

/** Makes `root` hold `markdown` as blocks, as a document's first body. */
export function writeBlocks(
  doc: LoroDoc,
  root: LoroTreeNode,
  markdown: string,
) {
  const taken = new Set<string>()
  for (const piece of splitBlocks(markdown)) {
    const id = piece.id && !taken.has(piece.id) ? piece.id : mintBlockId(taken)
    taken.add(id)
    const child = root.createNode()
    setAttrs(doc, child.id, { id, kind: piece.kind, ref: piece.id === id })
    doc.getText(textKey(child.id)).insert(0, piece.md)
  }
}

/** A new note's canonical state as blocks. */
export function encodeBlocks(markdown: string): Uint8Array {
  const doc = new LoroDoc()
  writeBlocks(doc, doc.getTree(TREE).createNode(), markdown || ' ')
  doc.commit()
  return doc.export({ mode: 'snapshot' })
}

/**
 * Changes the blocks to hold `markdown`, keeping the id of every block that
 * continues one (see alignBlocks). With `scope`, only those blocks are
 * revised, in place: an embed edits its own slice of a note.
 */
export function reviseBlocks(
  doc: LoroDoc,
  markdown: string,
  scope?: readonly string[],
) {
  const root = rootOf(doc)
  if (!root) throw new Error('This document is not laid out as blocks')
  const all = readBlocks(doc)
  const inScope = scope ? new Set(scope) : undefined
  const old = inScope ? all.filter((block) => inScope.has(block.id)) : all
  const pieces = splitBlocks(markdown)
  const claimed = alignBlocks(old, pieces)

  const used = new Set(claimed.filter((j): j is number => j !== undefined))
  const tree = doc.getTree(TREE)
  old.forEach((block, j) => {
    if (!used.has(j)) tree.delete(block.node)
  })

  const taken = new Set(all.map((block) => block.id))
  const ids: string[] = []
  const fresh = new Map<number, TreeID>()
  pieces.forEach((piece, i) => {
    const j = claimed[i]
    if (j !== undefined) {
      const block = old[j]!
      const text = doc.getText(textKey(block.node))
      if (text.toString() !== piece.md) text.update(piece.md)
      setAttrs(doc, block.node, {
        id: block.id,
        kind: piece.kind,
        // A carried `^id` is a reference the writer made.
        ref: piece.id === block.id,
      })
      ids.push(block.id)
      return
    }
    // A duplicate id is a paste; the copy is a block of its own.
    const id = piece.id && !taken.has(piece.id) ? piece.id : mintBlockId(taken)
    taken.add(id)
    const child = root.createNode()
    setAttrs(doc, child.id, { id, kind: piece.kind, ref: piece.id === id })
    doc.getText(textKey(child.id)).insert(0, piece.md)
    fresh.set(i, child.id)
    ids.push(id)
  })

  // The order of the whole tree: what came before the scope, the pieces,
  // what came after.
  const current = root.children() ?? []
  const idOfNode = (node: LoroTreeNode) => idOf(doc, node.id)!
  const scoped = (node: LoroTreeNode) => inScope?.has(idOfNode(node)) ?? true
  const firstScoped = current.findIndex((node) => scoped(node))
  const outside = current.filter((node) => !scoped(node))
  const before = inScope
    ? outside.filter((node) => current.indexOf(node) < firstScoped)
    : []
  const after = inScope ? outside.filter((node) => !before.includes(node)) : []
  const wanted = [...before.map(idOfNode), ...ids, ...after.map(idOfNode)]
  wanted.forEach((id, k) => {
    const children = root.children() ?? []
    if (idOfNode(children[k]!) === id) return
    const node = children.find((child) => idOfNode(child) === id)
    node?.move(root, k)
  })
}

/** Sets `ref` on the block `id`, so its projection carries `^id`. */
export function markReferenced(doc: LoroDoc, id: string): boolean {
  const block = readBlocks(doc).find((candidate) => candidate.id === id)
  if (!block) return false
  doc.getMap(attrsKey(block.node)).set('ref', true)
  return true
}
