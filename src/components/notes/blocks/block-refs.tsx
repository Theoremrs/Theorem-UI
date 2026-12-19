// SOURCING: @milkdown/kit/prose decorations (the same inline and widget decorations Crepe's own placeholder uses), zustand/vanilla (the counts the editor's plugin reads and the list it opens), @tanstack/react-query (the backlinks), the chrome menu (the list's glass and rows).
//
// A block that other notes link to (`... ^id`) shows how many do: a count at
// its end, and the id itself muted. Pressing the count lists the notes that
// link to it, each opening where it is.
import { $prose } from '@milkdown/kit/utils'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { createStore, useStore } from 'zustand'
import { menuItem, useChromeMenuGlass } from '@/components/shell/chrome-menu'
import { notesIndexKey } from '@/lib/theorem/notes-index/links'
import type { NoteLink } from '@/lib/theorem/notes-index/links'
import { useNoteLinks } from '../editor/link-api'
import type { LinkApi } from '../editor/link-api'

/** The id a block ends in: `Some text ^abc123`. */
const TRAILING_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/

type RefsState = {
  /** The notes that link to each block of this note, by block id. */
  byBlock: Readonly<Record<string, NoteLink[]>>
  /** The count that was pressed, and where. */
  opened?: { id: string; anchor: DOMRect }
}

export type BlockRefsStore = ReturnType<typeof createBlockRefsStore>
export const createBlockRefsStore = () =>
  createStore<RefsState>(() => ({ byBlock: {} }))

/** Links to this note's blocks, grouped by the block they name. */
export function groupByBlock(links: readonly NoteLink[]) {
  const byBlock: Record<string, NoteLink[]> = {}
  for (const link of links)
    if (link.block) (byBlock[link.block] ??= []).push(link)
  return byBlock
}

const refsKey = new PluginKey('theorem-block-refs')

/** Muted ids and reference counts over a note's blocks. */
export const blockRefs = (store: BlockRefsStore) =>
  $prose(
    () =>
      new Plugin({
        key: refsKey,
        state: {
          init: (_, state) => decorate(store, state.doc),
          apply: (tr, set, _old, state) =>
            tr.docChanged || tr.getMeta(refsKey)
              ? decorate(store, state.doc)
              : set,
        },
        props: {
          decorations: (state) => refsKey.getState(state),
        },
        view: (view) => {
          // Counts arrive after the note is open, and change as notes are edited.
          let previous = store.getState().byBlock
          const stop = store.subscribe((state) => {
            if (state.byBlock === previous) return
            previous = state.byBlock
            view.dispatch(view.state.tr.setMeta(refsKey, true))
          })
          return { destroy: stop }
        },
      }),
  )

function decorate(store: BlockRefsStore, doc: ProseNode) {
  const { byBlock } = store.getState()
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    // The id is plain text at the block's end.
    const last = node.lastChild
    const match = last?.isText ? TRAILING_ID.exec(last.text ?? '') : null
    if (!match) return false
    const id = match[1]!
    const end = pos + 1 + node.content.size
    decorations.push(
      Decoration.inline(end - id.length - 1, end, { class: 'note-block-id' }),
    )
    const count = byBlock[id]?.length ?? 0
    if (count)
      decorations.push(
        Decoration.widget(end, () => countButton(store, id, count), {
          side: 1,
          key: `refs:${id}:${count}`,
        }),
      )
    return false
  })
  return DecorationSet.create(doc, decorations)
}

function countButton(store: BlockRefsStore, id: string, count: number) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'note-block-count'
  button.dataset.blockRefs = id
  button.contentEditable = 'false'
  button.setAttribute(
    'aria-label',
    count === 1 ? '1 note links here' : `${count} notes link here`,
  )
  button.textContent = String(count)
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () =>
    store.setState({ opened: { id, anchor: button.getBoundingClientRect() } }),
  )
  return button
}

/** Reads this note's backlinks into the store the plugin draws from. */
export function useBlockRefs(
  store: BlockRefsStore,
  documentId: string | undefined,
  api: Pick<LinkApi, 'backlinks'>,
) {
  const links = useQuery({
    // The note's backlinks, as the lists and the graph beside it read them.
    queryKey: notesIndexKey('backlinks', { documentId }),
    queryFn: () => api.backlinks(documentId!),
    enabled: !!documentId,
    staleTime: 15_000,
  })
  useEffect(() => {
    store.setState({ byBlock: groupByBlock(links.data ?? []) })
  }, [store, links.data])
}

const titleOf = (path: string) => path.replace(/^.*\//, '').replace(/\.md$/, '')

/** The notes that link to the pressed block. */
export function BlockRefsList({ store }: { store: BlockRefsStore }) {
  const { api } = useNoteLinks()
  const opened = useStore(store, (s) => s.opened)
  const links = useStore(store, (s) =>
    opened ? s.byBlock[opened.id] : undefined,
  )
  const { attach, className } = useChromeMenuGlass()
  if (!opened || !links?.length) return null
  const close = () => store.setState({ opened: undefined })
  return createPortal(
    <div
      ref={attach}
      role="listbox"
      aria-label="Notes that link to this block"
      data-slot="note-block-refs"
      className={`fixed z-50 max-h-72 w-80 overflow-y-auto ${className}`}
      style={{ left: opened.anchor.left, top: opened.anchor.bottom + 4 }}
      onKeyDown={(event) => event.key === 'Escape' && close()}
    >
      {links.map((link, index) => (
        <div
          key={`${link.from}:${link.line}:${index}`}
          role="option"
          aria-selected={false}
          tabIndex={0}
          className={menuItem}
          onClick={() => {
            close()
            void api
              .documentIdOf({ path: link.from, entryId: link.fromEntryId })
              .then((documentId) => {
                if (!documentId) return
                api.open(documentId)
              })
          }}
        >
          <span className="min-w-0 flex-1 truncate">{titleOf(link.from)}</span>
          {link.context && (
            <span className="max-w-[55%] shrink-0 truncate text-xs text-ink-faint">
              {link.context.text}
            </span>
          )}
        </div>
      ))}
    </div>,
    document.body,
  )
}
