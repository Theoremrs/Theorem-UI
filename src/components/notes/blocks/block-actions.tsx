// SOURCING: the context-action registry (the right-click menu's one owner) and the editors registry (editor-plugins/editor-views, which pane an editor is in), Milkdown's serializerCtx for text the blocks' own bytes cannot give, @tanstack/react-query for the note's cache and the search a move offers, the coss Menu for the submenu's rows, lib/theorem/notes-index/blocks (the one transaction both documents are written in).
//
// Turn into Page, and move blocks to another object: the blocks selected in
// a note leave it for a note of their own or another note, and a link takes
// their place. Both notes change in one `documents` transaction.
import { serializerCtx } from '@milkdown/kit/core'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Plugin } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { FilePlus2, FolderInput } from 'lucide-react'
import { useState } from 'react'
import { registerContextAction } from '@/components/context-actions/context-actions'
import type {
  ContextActionEnv,
  ContextTarget,
} from '@/components/context-actions/context-actions'
import { MenuItem } from '@/components/coss/menu'
import { splitFrontmatter } from '@/components/handlers/markdown/frontmatter'
import { moveBlocks } from '@/lib/theorem/notes-index/blocks'
import {
  documentIdOf,
  searchLinkTargets,
} from '@/lib/theorem/notes-index/resolve'
import { joinPieces, splitBlocks } from '@/lib/theorem/note-blocks'
import type { Piece } from '@/lib/theorem/note-blocks'
import { noteKey, settleNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { useEditorViews, viewOfPane } from '../editor-plugins/editor-views'

/** What an open editor lends its actions: its Markdown writer, for blocks whose own text cannot be read back, and the note cache it saves through. */
const editors = new WeakMap<
  EditorView,
  { serialize: (doc: ProseNode) => string; queryClient: QueryClient }
>()

/** Makes an editor's blocks movable: the plugin the note editor uses. */
export const blockActions = (queryClient: QueryClient) =>
  $prose(
    (ctx) =>
      new Plugin({
        view: (view) => {
          editors.set(view, {
            serialize: (doc) => ctx.get(serializerCtx)(doc),
            queryClient,
          })
          return {}
        },
      }),
  )

/** The top-level blocks a selection touches, as indices into the note's blocks. */
export function selectedRange(view: EditorView) {
  const { $from, $to } = view.state.selection
  const from = $from.index(0)
  // A selection that ends at the start of a block does not include it.
  const to =
    $to.parentOffset === 0 && $to.depth > 0 && $to.pos > $from.pos
      ? Math.max(from, $to.index(0) - 1)
      : $to.index(0)
  return { from, to, count: view.state.doc.childCount }
}

type Taken = {
  head: string
  moved: string
  /** The note's text with `link` where the blocks were. */
  rest: (link: string) => string
}

/**
 * The note's own text split around the blocks, so every block that was not
 * moved keeps its bytes. When the editor's blocks do not line up one to one
 * with the text's (a block the editor reads as two), the editor's own Markdown
 * is used for the moved blocks and the rest.
 */
export function takeBlocks(
  markdown: string,
  range: { from: number; to: number; count: number },
  view?: EditorView,
): Taken | undefined {
  const { head, body } = splitFrontmatter(markdown)
  const pieces = splitBlocks(body)
  if (pieces.length === range.count) {
    const link = (md: string): Piece => ({ kind: 'paragraph', md })
    return {
      head,
      moved: joinPieces(pieces.slice(range.from, range.to + 1)),
      rest: (text) =>
        head +
        joinPieces([
          ...pieces.slice(0, range.from),
          link(text),
          ...pieces.slice(range.to + 1),
        ]),
    }
  }
  const serialize = view && editors.get(view)?.serialize
  if (!view || !serialize) return undefined
  const { doc } = view.state
  const nodes = Array.from({ length: range.to - range.from + 1 }, (_, i) =>
    doc.child(range.from + i),
  )
  const of = (list: ProseNode[]) =>
    serialize(doc.type.create(null, list)).trimEnd()
  return {
    head,
    moved: `${of(nodes)}\n`,
    rest: (text) =>
      `${head}${[
        of(Array.from({ length: range.from }, (_, i) => doc.child(i))),
        text,
        of(
          Array.from({ length: doc.childCount - range.to - 1 }, (_, i) =>
            doc.child(range.to + 1 + i),
          ),
        ),
      ]
        .filter(Boolean)
        .join('\n\n')}\n`,
  }
}

/**
 * Moves the selected blocks of `documentId` into a new page (no `into`) or
 * into another note, and leaves a link to it in their place.
 */
export async function moveSelection(
  queryClient: QueryClient,
  {
    documentId,
    range,
    view,
    into,
  }: {
    documentId: string
    range: { from: number; to: number; count: number }
    view?: EditorView
    into?: string
  },
) {
  // What was typed is saved first, so the move starts from the text on screen.
  await settleNote(queryClient, documentId)
  const note = queryClient.getQueryData<Note>(noteKey(documentId))
  if (!note) throw new Error('This note is not open.')
  const taken = takeBlocks(note.markdown, range, view)
  if (!taken) throw new Error('These blocks cannot be moved.')
  return moveBlocks(queryClient, {
    source: documentId,
    moved: taken.moved,
    into,
    rest: (title) => taken.rest(`[[${title}]]`),
  })
}

const editorOf = (target: ContextTarget) => {
  const view = viewOfPane(useEditorViews.getState().views, target.toolsKey)
  const documentId = target.sources[0]?.documentId
  const own = view && editors.get(view)
  return view?.editable && documentId && own
    ? { view, documentId, queryClient: own.queryClient }
    : undefined
}

/** Where the blocks go: a note found by name. */
function MoveTargets({
  env,
  close,
}: {
  env: ContextActionEnv
  close: () => void
}) {
  const [typed, setTyped] = useState('')
  const found = useQuery({
    queryKey: ['theorem', 'move-targets', typed],
    queryFn: () => searchLinkTargets(typed),
    staleTime: 10_000,
  })
  const here = editorOf(env.target)
  return (
    <div>
      <input
        autoFocus
        aria-label="Find a note"
        className="w-full bg-transparent px-2 py-1.5 text-sm outline-none"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => event.stopPropagation()}
      />
      {(found.data ?? []).map((target) => (
        <MenuItem
          key={target.path}
          onClick={() => {
            close()
            if (!here) return
            void documentIdOf(target).then((into) => {
              if (into && into !== here.documentId)
                return moveSelection(here.queryClient, {
                  documentId: here.documentId,
                  range: selectedRange(here.view),
                  view: here.view,
                  into,
                })
            })
          }}
        >
          {target.title}
        </MenuItem>
      ))}
    </div>
  )
}

registerContextAction({
  id: 'edit.turnIntoPage',
  group: 'edit',
  label: 'Turn into Page',
  icon: FilePlus2,
  order: 45,
  applies: (target) => target.origin === 'page' && !!editorOf(target),
  run: ({ target }) => {
    const here = editorOf(target)
    if (!here) return
    void moveSelection(here.queryClient, {
      documentId: here.documentId,
      range: selectedRange(here.view),
      view: here.view,
    })
  },
})

registerContextAction({
  id: 'edit.moveBlocks',
  group: 'edit',
  label: 'Move to…',
  icon: FolderInput,
  order: 46,
  applies: (target) => target.origin === 'page' && !!editorOf(target),
  submenu: MoveTargets,
})
