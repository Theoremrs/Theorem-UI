// SOURCING: @milkdown/kit's $prose and prosemirror-state/view (a plugin that decorates the callout nodes the Markdown handler already parses, rather than a second node view over `callout`, which the editor's own callout view holds), zustand (the jump the PDF and the reader listen for, as editor-views keeps the open editors)
import { $prose } from '@milkdown/kit/utils'
import { Plugin } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { create } from 'zustand'

/** Where a pressed highlight block points: its annotation id and, for a PDF, the page. */
export type HighlightJump = { id: string; page?: number }

/** The latest highlight block pressed in any body. A new object each press, so pressing the same block again jumps again. */
export const useHighlightJump = create<{ jump?: HighlightJump }>()(() => ({}))

const ID = /\^([a-z0-9]{6})\s*$/

/** Marks each `[!highlight]` callout with its block id and page, and reports presses on it. */
export const highlightBlocks = () =>
  new Plugin({
    props: {
      decorations: ({ doc }) => {
        const marks: Decoration[] = []
        doc.descendants((node, pos) => {
          if (node.type.name !== 'callout' || node.attrs.kind !== 'highlight')
            return
          const id = ID.exec(node.textContent)?.[1]
          if (!id) return
          const page = /^Page (\d+)$/.exec(String(node.attrs.title ?? ''))?.[1]
          marks.push(
            Decoration.node(pos, pos + node.nodeSize, {
              class: 'note-highlight-block',
              'data-highlight-id': id,
              ...(page ? { 'data-highlight-page': page } : {}),
            }),
          )
          return false
        })
        return DecorationSet.create(doc, marks)
      },
      handleDOMEvents: {
        click: (_view, event) => {
          const block = (event.target as Element | null)?.closest<HTMLElement>(
            '[data-highlight-id]',
          )
          if (!block) return false
          const page = block.dataset.highlightPage
          useHighlightJump.setState({
            jump: {
              id: block.dataset.highlightId!,
              ...(page ? { page: Number(page) } : {}),
            },
          })
          // The click still places the cursor, so the block can be edited.
          return false
        },
      },
    },
  })

/** The Milkdown plugin the editor loads for highlight blocks. */
export const highlightBlockPlugin = $prose(() => highlightBlocks())

/** The block with this annotation id under `root`, scrolled to and flashed. */
export function focusHighlightBlock(root: ParentNode, id: string) {
  const block = root.querySelector<HTMLElement>(`[data-highlight-id="${id}"]`)
  if (!block) return false
  block.scrollIntoView({ block: 'center', behavior: 'smooth' })
  block.animate(
    [
      { backgroundColor: 'rgb(253 224 71 / 0.5)' },
      { backgroundColor: 'transparent' },
    ],
    { duration: 1200 },
  )
  return true
}
