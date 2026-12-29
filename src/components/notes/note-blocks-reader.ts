// SOURCING: unist-util-visit over mdast, mdast-util-to-hast's `data.hName`/`hProperties` (what react-markdown
// turns into elements), and the quote rules the importer reads a note by (lib/theorem/note-holders).
//
// What the server's Markdown says of a callout, a toggle and a titled link, drawn as what each is rather
// than as a quote and a link. Read-only: the page editor draws the blocks themselves.
import type { Blockquote, Paragraph, Root } from 'mdast'
import { visit } from 'unist-util-visit'
import { quoteHolder } from '@/lib/theorem/note-holders'

/** A link that stands for a file or a web page: its title names the block it came from. */
export const isTitledBlock = (
  title: unknown,
): title is 'attachment' | 'bookmark' =>
  title === 'attachment' || title === 'bookmark'

export function remarkNoteBlocks() {
  return (tree: Root) => {
    visit(tree, (node) => {
      if (node.type === 'blockquote') readHolder(node)
      if (node.type === 'paragraph') readTitledBlock(node)
    })
  }
}

function readHolder(node: Blockquote): void {
  const holder = quoteHolder(node)
  if (holder === undefined) return
  const body = node.children.slice(1)
  if (holder.kind === 'toggle') {
    node.data = {
      hName: 'details',
      hProperties: { className: ['page-toggle-view'] },
    }
    node.children = [
      { type: 'paragraph', data: { hName: 'summary' }, children: holder.text },
      ...body,
    ]
    return
  }
  node.data = {
    hName: 'div',
    hProperties: { className: ['page-callout'], dataTone: holder.tone },
  }
  const name = holder.tone.charAt(0).toUpperCase() + holder.tone.slice(1)
  node.children = [
    {
      type: 'paragraph',
      data: { hProperties: { className: ['page-callout__tone'] } },
      children: [{ type: 'text', value: name }],
    },
    ...(holder.text.length === 0
      ? []
      : [{ type: 'paragraph' as const, children: holder.text }]),
    ...body,
  ]
}

/** The card a titled link is drawn as is a block: a paragraph element cannot hold one. */
function readTitledBlock(node: Paragraph): void {
  const [only, ...rest] = node.children
  if (only?.type === 'link' && rest.length === 0 && isTitledBlock(only.title))
    node.data = { hName: 'div' }
}
