// SOURCING: prosemirror-model nodes (@milkdown/kit/prose): the fold keys, outline, anchors and section moves are what the pane needs of the document, and no library models them. github-slugger is only a transitive dependency, so the slug (GitHub's heading slug: lower case, punctuation dropped, spaces to hyphens) is the small function below
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import type { EditorState, Transaction } from '@milkdown/kit/prose/state'

/** GitHub's heading slug. */
export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')

/** Slugs that stay unique within one document: a repeat gets `-1`, `-2`. */
function uniqueSlugs() {
  const seen = new Map<string, number>()
  return (text: string) => {
    const slug = slugify(text)
    const count = seen.get(slug) ?? 0
    seen.set(slug, count + 1)
    return count ? `${slug}-${count}` : slug
  }
}

export type Heading = {
  /** Position before the heading node. */
  pos: number
  /** End of the heading node. */
  end: number
  level: number
  text: string
  /** Stable across edits elsewhere: level, slug and which of equal ones it is. */
  key: string
}

/** The headings of a document, in order. */
export function headingsOf(doc: ProseNode): Heading[] {
  const slug = uniqueSlugs()
  const headings: Heading[] = []
  doc.forEach((node, offset) => {
    if (node.type.name !== 'heading') return
    const level = Number(node.attrs.level) || 1
    headings.push({
      pos: offset,
      end: offset + node.nodeSize,
      level,
      text: node.textContent,
      key: `h${level}:${slug(node.textContent)}`,
    })
  })
  return headings
}

/** The end of the section a heading opens: the next heading of its level or higher, or the end. */
export function sectionEnd(doc: ProseNode, headings: Heading[], index: number) {
  const next = headings
    .slice(index + 1)
    .find((heading) => heading.level <= headings[index]!.level)
  return next ? next.pos : doc.content.size
}

const BLOCK_ID = /\s\^([\w-]+)\s*$/

/** The id a block ends in (`text ^id`), if it has one. */
export const blockIdOf = (node: ProseNode) =>
  BLOCK_ID.exec(node.textContent)?.[1]

/**
 * Where a link's `#heading` or `#^block` points in the document: the heading
 * whose text or slug it names, or the block ending in that id.
 */
export function findAnchor(
  doc: ProseNode,
  fragment: string,
): number | undefined {
  const wanted = decodeURIComponent(fragment.replace(/^#/, ''))
  if (!wanted) return undefined
  if (wanted.startsWith('^')) {
    let found: number | undefined
    doc.descendants((node, pos) => {
      if (found !== undefined) return false
      if (node.isTextblock && blockIdOf(node) === wanted.slice(1)) found = pos
      return node.isTextblock ? false : undefined
    })
    return found
  }
  const slug = slugify(wanted)
  const lowered = wanted.toLowerCase()
  const heading = headingsOf(doc).find(
    (h) =>
      h.text.toLowerCase() === lowered ||
      h.key.slice(h.key.indexOf(':') + 1) === slug,
  )
  return heading?.pos
}

/** The fragment that names the heading at `index` (Copy reference). */
export const headingFragment = (heading: Heading) =>
  encodeURIComponent(heading.text)

/**
 * Moves the section the heading at `from` opens to just before the heading at
 * `to`, or to the end when `to` is past the last. One transaction. Undefined
 * when the move lands inside the section itself.
 */
export function moveSection(
  state: EditorState,
  from: number,
  to: number,
): Transaction | undefined {
  const { doc } = state
  const headings = headingsOf(doc)
  const source = headings[from]
  if (!source || from === to) return undefined
  const start = source.pos
  const end = sectionEnd(doc, headings, from)
  const target = to < headings.length ? headings[to]!.pos : doc.content.size
  if (target >= start && target <= end) return undefined
  const slice = doc.slice(start, end)
  const tr = state.tr.delete(start, end)
  return tr.insert(
    tr.mapping.map(target, target > start ? -1 : 1),
    slice.content,
  )
}

/** One hidden range and one chevron for a fold: what the fold decoration draws. */
export type Fold = {
  key: string
  kind: 'heading' | 'item'
  /** Position of the foldable node. */
  pos: number
  folded: boolean
  /** Ranges hidden while it is folded. */
  hidden: Array<[number, number]>
}

const LIST_ITEM = 'list_item'
const isList = (node: ProseNode) =>
  node.type.name === 'bullet_list' || node.type.name === 'ordered_list'

/** The foldable headings and list items of a document, and what each hides when folded. */
export function foldsOf(doc: ProseNode, folded: ReadonlySet<string>): Fold[] {
  const folds: Fold[] = []
  const headings = headingsOf(doc)
  headings.forEach((heading, index) => {
    const end = sectionEnd(doc, headings, index)
    if (end === heading.end) return
    folds.push({
      key: heading.key,
      kind: 'heading',
      pos: heading.pos,
      folded: folded.has(heading.key),
      hidden: [[heading.end, end]],
    })
  })
  const seen = new Map<string, number>()
  doc.descendants((node, pos) => {
    if (node.type.name !== LIST_ITEM || node.childCount < 2) return
    if (!isList(node.child(1))) return
    const first = node.child(0)
    const slug = `li:${slugify(first.textContent)}`
    const nth = seen.get(slug) ?? 0
    seen.set(slug, nth + 1)
    const key = `${slug}#${nth}`
    folds.push({
      key,
      kind: 'item',
      pos,
      folded: folded.has(key),
      hidden: [[pos + 1 + first.nodeSize, pos + node.nodeSize - 1]],
    })
  })
  return folds
}

/**
 * Where a heading dragged from row `from` onto row `over` lands, as the index
 * `moveSection` takes: before the row dragged onto when moving up, after that
 * row's whole section when moving down.
 */
export function dropIndex(headings: Heading[], from: number, over: number) {
  if (over < from) return over
  const level = headings[over]!.level
  const next = headings.findIndex((h, i) => i > over && h.level <= level)
  return next === -1 ? headings.length : next
}
