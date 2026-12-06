// SOURCING: @milkdown/kit commands (the same ones Crepe's slash menu and selection toolbar call), Milkdown's parserCtx (Markdown read as blocks by the note's own grammar), Crepe's slash menu through its menuAPICtx slice, ProseMirror's posAtCoords for a drop, zustand (which editor answers for which pane)
import type { Crepe } from '@milkdown/crepe'
import { imageBlockSchema } from '@milkdown/kit/component/image-block'
import { toggleLinkCommand } from '@milkdown/kit/component/link-tooltip'
import { commandsCtx, editorViewCtx, parserCtx } from '@milkdown/kit/core'
import type { Ctx } from '@milkdown/kit/ctx'
import {
  blockquoteSchema,
  bulletListSchema,
  codeBlockSchema,
  headingSchema,
  listItemSchema,
  orderedListSchema,
  paragraphSchema,
  setBlockTypeCommand,
  toggleEmphasisCommand,
  toggleStrongCommand,
  wrapInBlockTypeCommand,
} from '@milkdown/kit/preset/commonmark'
import { createTable } from '@milkdown/kit/preset/gfm'
import type { Attrs, Fragment, Node, NodeType } from '@milkdown/kit/prose/model'
import {
  NodeSelection,
  Selection,
  TextSelection,
} from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { create } from 'zustand'
import type { BlockRequest } from './kinds/pickers'

export type NoteBlock =
  'text' | 'h1' | 'h2' | 'h3' | 'quote' | 'bullet' | 'ordered' | 'task' | 'code'

export type NoteMark = 'bold' | 'italic' | 'link'

/** What a note's toolbox can ask of its editor. Each acts at the cursor. */
export type NoteTools = {
  /** Turns the block at the cursor into `block`. */
  setBlock: (block: NoteBlock) => void
  /** Bold and italic toggle on the selection; link opens the link field for it. */
  toggleMark: (mark: NoteMark) => void
  /** A 3 by 3 table after the block at the cursor. */
  insertTable: () => void
  /** Uploads `file` and sets it as an image after the block at the cursor. */
  insertImage: (file: File) => void
  /** Opens the block menu, the one `/` opens, on a new line after the cursor. */
  openBlocks: () => void
  /** The element that takes the keyboard, for a menu to hand focus back to. */
  surface: () => HTMLElement | null
  /** Markdown read by the note's own grammar, set as blocks after the cursor. */
  insertMarkdown: (markdown: string) => void
  /** An empty line after the block at the cursor, with the cursor on it. */
  openLine: () => void
  /** An image block with nothing in it yet, which asks for its file itself. */
  insertImageBlock: () => void
  /** Opens the picker for something a block points at; it lands at the cursor. */
  request: (request: BlockRequest) => void
  /** What the cursor is in, and the marks on the selection, as Format shows them. */
  active: () => NoteFormat
  /**
   * Puts the cursor at the gap between blocks nearest `coords`, where a drop
   * lands. False when the point is outside the note or the note is locked.
   */
  placeAt: (coords: { left: number; top: number }) => boolean
}

export type NoteFormat = {
  block?: NoteBlock
  marks: readonly NoteMark[]
  /** True when the selection covers words, so a mark applies to them. */
  range: boolean
}

/**
 * The editors that answer to a toolbox, by the key each registered under:
 * the workspace pane it is in. One note can be open in several places at once
 * (a pane, the dock, a canvas card); only the pane's editor answers its pill.
 */
export const useNoteTools = create<{ tools: Record<string, NoteTools> }>(
  () => ({
    tools: {},
  }),
)

/** Names `tools` as the editor behind `key`; the return takes it back. */
export function registerNoteTools(key: string, tools: NoteTools) {
  useNoteTools.setState((state) => ({
    tools: { ...state.tools, [key]: tools },
  }))
  return () =>
    useNoteTools.setState((state) => {
      if (state.tools[key] !== tools) return state
      const { [key]: _, ...rest } = state.tools
      return { tools: rest }
    })
}

/** Crepe's slash menu; Crepe keeps the slice but does not export its key. */
type BlockMenu = { show: (pos: number) => void }

// A command's key exists once its editor is built, so it is read when called.
const MARKS = {
  bold: () => toggleStrongCommand.key,
  italic: () => toggleEmphasisCommand.key,
  link: () => toggleLinkCommand.key,
} as const

/** Where the block holding the cursor ends, at the top level of the note. */
const afterBlock = (view: EditorView) => {
  const { $from, to } = view.state.selection
  return $from.depth ? $from.after(1) : to
}

/** Whether `selection` is alone on an empty line at the top level. */
const onEmptyLineAt = (selection: Selection) => {
  const { $from, empty } = selection
  return (
    empty &&
    $from.depth === 1 &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0
  )
}

/** Whether the cursor is alone on an empty line at the top level. */
const onEmptyLine = (view: EditorView) => onEmptyLineAt(view.state.selection)

/**
 * Sets `node` as a block of its own: in place of an empty line, otherwise
 * after the block holding `selection`. Returns where it starts.
 */
const placeBlockAt = (
  view: EditorView,
  node: Node | Fragment,
  selection: Selection,
) => {
  if (onEmptyLineAt(selection)) {
    const { $from } = selection
    const from = $from.before(1)
    view.dispatch(view.state.tr.replaceWith(from, $from.after(1), node))
    return from
  }
  const { $from, to } = selection
  const from = $from.depth ? $from.after(1) : to
  view.dispatch(view.state.tr.insert(from, node))
  return from
}

/**
 * The gap between top-level blocks nearest `coords`: above the block under
 * the point when the point is in its upper half, else below it. A block put
 * at the cursor after Selection.near(gap, -1) lands in this gap.
 */
export function gapAt(
  view: EditorView,
  coords: { left: number; top: number },
): number | undefined {
  const hit = view.posAtCoords(coords)
  const { doc } = view.state
  if (!hit || !doc.childCount) return undefined
  const $hit = doc.resolve(hit.inside >= 0 ? hit.inside : hit.pos)
  const index = Math.min($hit.index(0), doc.childCount - 1)
  let start = 0
  for (let i = 0; i < index; i++) start += doc.child(i).nodeSize
  const dom = view.nodeDOM(start)
  const rect = dom instanceof Element ? dom.getBoundingClientRect() : undefined
  const above = !!rect && index > 0 && coords.top < rect.top + rect.height / 2
  return above ? start : start + doc.child(index).nodeSize
}

/** placeBlockAt at the cursor as it stands now. */
const placeBlock = (view: EditorView, node: Node | Fragment) =>
  placeBlockAt(view, node, view.state.selection)

/**
 * The toolbox's handle on one Crepe editor. `root` is the editor's element:
 * until a person has put the cursor somewhere in it, a tool acts at the end
 * of the note, not at its first character.
 */
/** The block the cursor is in, by the toolbox's names. */
function blockAt(selection: Selection): NoteBlock | undefined {
  const { $from } = selection
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    switch (node.type.name) {
      case 'heading': {
        const level = Number(node.attrs.level)
        return level === 1
          ? 'h1'
          : level === 2
            ? 'h2'
            : level === 3
              ? 'h3'
              : undefined
      }
      case 'code_block':
        return 'code'
      case 'list_item':
        if (node.attrs.checked != null) return 'task'
        break
      case 'bullet_list':
        return 'bullet'
      case 'ordered_list':
        return 'ordered'
      case 'blockquote':
        return 'quote'
    }
  }
  return $from.parent.type.name === 'paragraph' ? 'text' : undefined
}

const MARK_NAMES: Record<NoteMark, string> = {
  bold: 'strong',
  italic: 'emphasis',
  link: 'link',
}

export function createNoteTools({
  crepe,
  root,
  upload,
  onImage,
  request = () => undefined,
}: {
  crepe: Crepe
  root: HTMLElement
  /** Opens a picker; what is picked goes in at the cursor. */
  request?: (request: BlockRequest) => void
  /** Stores an image and returns the address the note keeps for it. */
  upload: (file: File) => Promise<string>
  /** The state of an image on its way in, for the editor to say. */
  onImage: (state: { uploading?: string; error?: string }) => void
}): NoteTools {
  // Whether the person has put the cursor anywhere yet; until then a tool
  // writes at the end. A page focused when it opened gets no new focusin
  // when it is clicked into, so a click or a key counts too.
  let placed = false
  const place = () => (placed = true)
  for (const type of ['focusin', 'pointerdown', 'keydown'] as const)
    root.addEventListener(type, place, { once: true })

  const act = (run: (ctx: Ctx, view: EditorView) => void) =>
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx)
      if (!view.editable) return
      if (!placed)
        view.dispatch(
          view.state.tr.setSelection(Selection.atEnd(view.state.doc)),
        )
      view.focus()
      run(ctx, view)
    })

  const select = (view: EditorView, pos: number) =>
    view.dispatch(
      view.state.tr
        .setSelection(
          TextSelection.near(
            view.state.doc.resolve(Math.min(pos, view.state.doc.content.size)),
          ),
        )
        .scrollIntoView(),
    )

  return {
    setBlock: (block) =>
      act((ctx) => {
        const commands = ctx.get(commandsCtx)
        const set = (nodeType: NodeType, attrs?: Attrs) =>
          commands.call(setBlockTypeCommand.key, { nodeType, attrs })
        const wrap = (nodeType: NodeType, attrs?: Attrs) =>
          commands.call(wrapInBlockTypeCommand.key, { nodeType, attrs })
        switch (block) {
          case 'text':
            return set(paragraphSchema.type(ctx))
          case 'h1':
            return set(headingSchema.type(ctx), { level: 1 })
          case 'h2':
            return set(headingSchema.type(ctx), { level: 2 })
          case 'h3':
            return set(headingSchema.type(ctx), { level: 3 })
          case 'code':
            return set(codeBlockSchema.type(ctx))
          case 'quote':
            return wrap(blockquoteSchema.type(ctx))
          case 'bullet':
            return wrap(bulletListSchema.type(ctx))
          case 'ordered':
            return wrap(orderedListSchema.type(ctx))
          case 'task':
            return wrap(listItemSchema.type(ctx), { checked: false })
        }
      }),
    toggleMark: (mark) =>
      act((ctx, view) => {
        const { empty, from } = view.state.selection
        // A link needs words to carry it; with none selected it brings its own.
        if (mark === 'link' && empty) {
          const tr = view.state.tr.insertText('link', from)
          view.dispatch(
            tr.setSelection(TextSelection.create(tr.doc, from, from + 4)),
          )
        }
        ctx.get(commandsCtx).call(MARKS[mark]())
      }),
    insertTable: () =>
      act((ctx, view) => {
        const from = placeBlock(view, createTable(ctx, 3, 3))
        // Into the first cell, ready to type.
        select(view, from + 1)
      }),
    insertImage: (file) => {
      onImage({ uploading: file.name })
      // Where the image goes is decided when the file is picked, not when
      // the upload lands: the bookmark keeps the spot through edits made
      // while it is on its way.
      const bookmark = crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        if (!view.editable) return undefined
        if (!placed)
          view.dispatch(
            view.state.tr.setSelection(Selection.atEnd(view.state.doc)),
          )
        return view.state.selection.getBookmark()
      })
      upload(file).then(
        (src) => {
          onImage({})
          act((ctx, view) => {
            const image = imageBlockSchema.type(ctx).create({ src })
            const kept = bookmark?.resolve(view.state.doc)
            const from = kept
              ? placeBlockAt(view, image, kept)
              : placeBlock(view, image)
            select(view, from + image.nodeSize)
          })
        },
        (error: unknown) =>
          onImage({
            error:
              error instanceof Error
                ? error.message
                : 'That image could not be added.',
          }),
      )
    },
    surface: () => root.querySelector<HTMLElement>('.ProseMirror'),
    insertMarkdown: (markdown) =>
      act((ctx, view) => {
        const doc = ctx.get(parserCtx)(markdown)
        if (!doc || !doc.content.size) return
        const from = placeBlock(view, doc.content)
        select(view, from + doc.content.size)
      }),
    openLine: () =>
      act((ctx, view) => {
        if (onEmptyLine(view)) return
        const pos = afterBlock(view)
        view.dispatch(
          view.state.tr.insert(pos, paragraphSchema.type(ctx).create()),
        )
        select(view, pos + 1)
      }),
    insertImageBlock: () =>
      act((ctx, view) => {
        const image = imageBlockSchema.type(ctx).create()
        const from = placeBlock(view, image)
        view.dispatch(
          view.state.tr.setSelection(
            NodeSelection.create(view.state.doc, from),
          ),
        )
      }),
    request: (picker) => {
      // The picker lands its block at the cursor, so the cursor is placed first.
      act(() => undefined)
      request(picker)
    },
    active: () =>
      crepe.editor.action((ctx) => {
        const { state } = ctx.get(editorViewCtx)
        // A view still being made (or already destroyed) has no state yet.
        if (!state) return { block: undefined, marks: [], range: false }
        const { selection } = state
        const { empty, from, to, $from } = selection
        const present = empty ? (state.storedMarks ?? $from.marks()) : undefined
        const marks = (Object.keys(MARK_NAMES) as NoteMark[]).filter((mark) => {
          const type = state.schema.marks[MARK_NAMES[mark]]
          if (!type) return false
          return present
            ? present.some((m) => m.type === type)
            : state.doc.rangeHasMark(from, to, type)
        })
        return { block: blockAt(selection), marks, range: !empty }
      }),
    placeAt: (coords) =>
      crepe.editor.action((ctx) => {
        const view = ctx.get(editorViewCtx)
        if (!view.editable) return false
        const gap = gapAt(view, coords)
        if (gap === undefined) return false
        placed = true
        view.focus()
        view.dispatch(
          view.state.tr.setSelection(
            Selection.near(view.state.doc.resolve(gap), -1),
          ),
        )
        return true
      }),
    openBlocks: () =>
      act((ctx, view) => {
        if (!onEmptyLine(view)) {
          const pos = afterBlock(view)
          view.dispatch(
            view.state.tr.insert(pos, paragraphSchema.type(ctx).create()),
          )
          select(view, pos + 1)
        }
        ctx
          .get<BlockMenu, 'menuAPICtx'>('menuAPICtx')
          .show(view.state.selection.from)
      }),
  }
}
