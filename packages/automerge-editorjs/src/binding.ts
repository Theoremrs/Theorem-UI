// SOURCING: Editor.js 2.31.7 (`new EditorJS({ holder, tools, data, onChange })`, the Blocks API
// `insert(type, data, config, index, focus, replace, id)` / `delete` / `move` / `update` / `getById` /
// `getBlockByIndex` / `getBlocksCount`, and the `block-added|changed|moved|removed` mutation events) over a
// `PageSession`.
//
// The page is the truth; Editor.js is a view of it. Two directions, never mixed:
// - Person -> page. Editor.js reports which blocks changed. The binding reads those blocks' DOM *now* and
//   writes only the difference from the page (text as one splice, marks as range writes, structure as
//   create/move/trash). Reading current DOM rather than the event payload makes every handler idempotent:
//   an event for something the page already holds writes nothing, so a programmatic patch never echoes.
// - Page -> person. Remote and undo changes patch only the blocks they touched, in place, keeping the
//   caret where the person's text still is.
//
// A block is never removed from the page: deleting it in Editor.js trashes it. Nesting is shown as indent
// (Editor.js is flat); a new or moved block joins the level of the block after it when that block is a
// child of the one before it, otherwise it becomes the next sibling of the block before it.

import type { PageChange, PageSession } from './session.ts'
import { blockView, marksOf, outline } from './page.ts'
import type { Placement } from './page.ts'
import { fromElement, markEdits, textEdit } from './html.ts'
import { editorBlock } from './projection.ts'
import { HeadingTool, UnknownBlockTool, toolFor } from './tools.ts'

interface BlockApiLike {
  readonly id: string
  readonly name: string
  readonly holder: HTMLElement
}

interface BlocksApiLike {
  getBlocksCount(): number
  getBlockByIndex(index: number): BlockApiLike | undefined
  getById(id: string): BlockApiLike | null
  insert(
    type?: string,
    data?: Record<string, unknown>,
    config?: unknown,
    index?: number,
    needToFocus?: boolean,
    replace?: boolean,
    id?: string,
  ): BlockApiLike
  delete(index?: number): void
  move(toIndex: number, fromIndex?: number): void
  update(id: string, data?: Record<string, unknown>): Promise<BlockApiLike>
}

export interface EditorLike {
  readonly isReady: Promise<unknown>
  readonly blocks: BlocksApiLike
  destroy(): void
}

interface MutationEventLike {
  type: string
  detail: { target: { id: string } }
}

export type EditorFactory = new (config: Record<string, unknown>) => EditorLike

export interface MountPageOptions {
  session: PageSession
  holder: HTMLElement
  EditorJS: EditorFactory
  /** A pause in typing longer than this ends one undo step. */
  undoPauseMs?: number
  /** Indent per nesting level, in pixels. */
  indent?: number
  onError?: (error: unknown) => void
}

export interface PageBinding {
  readonly editor: EditorLike
  /** Write whatever the DOM holds that the page does not, now (before an undo, a save, a test read). */
  flush(): void
  destroy(): void
}

/** The block's editable element, if its tool has one. */
const editable = (holder: HTMLElement) => holder.querySelector<HTMLElement>('[contenteditable="true"]')

function blockData(session: PageSession, id: string): { tool: string; data: Record<string, unknown> } {
  const { type, data } = editorBlock(blockView(session.doc, id), marksOf(session.doc, id))
  return { tool: type, data }
}

export async function mountPage(options: MountPageOptions): Promise<PageBinding> {
  const { session, holder, EditorJS } = options
  const undoPause = options.undoPauseMs ?? 1000
  const indent = options.indent ?? 24
  const report = options.onError ?? ((error: unknown) => console.error('[automerge-editorjs]', error))

  const initial = outline(session.doc).ordered.map(([id]) => {
    const { tool, data } = blockData(session, id)
    return { id, type: tool, data }
  })

  let pending: MutationEventLike[] = []
  let ready = false
  let flushing = false
  let lastLocal = 0

  const editor: EditorLike = new EditorJS({
    holder,
    data: { blocks: initial },
    tools: {
      header: { class: HeadingTool, inlineToolbar: true },
      pageUnknown: { class: UnknownBlockTool },
    },
    onChange: (_api: unknown, event: MutationEventLike | MutationEventLike[]) => {
      pending.push(...(Array.isArray(event) ? event : [event]))
      if (ready) flush(false)
    },
  })
  await editor.isReady
  ready = true
  const blocks = editor.blocks

  const editorOrder = (): string[] => {
    const ids: string[] = []
    for (let i = 0; i < blocks.getBlocksCount(); i += 1) {
      const block = blocks.getBlockByIndex(i)
      if (block !== undefined) ids.push(block.id)
    }
    return ids
  }

  const depths = () => new Map(outline(session.doc).ordered)

  const paintDepths = () => {
    const depth = depths()
    for (const id of editorOrder()) {
      const block = blocks.getById(id)
      if (block === null) continue
      const level = depth.get(id) ?? 0
      block.holder.dataset.depth = String(level)
      block.holder.style.paddingLeft = level === 0 ? '' : `${level * indent}px`
    }
  }

  /** Where a block the person put after `previous` (and before `next`) belongs in the tree. */
  const placementAfter = (
    previous: string | undefined,
    next: string | undefined,
  ): { parent: string | null; placement: Placement } => {
    if (previous === undefined) return { parent: null, placement: { at: 'first' } }
    const prev = blockView(session.doc, previous)
    if (next !== undefined && session.doc.blocks[next] !== undefined) {
      const after = blockView(session.doc, next)
      if (after.parent === previous) return { parent: previous, placement: { at: 'first' } }
    }
    return { parent: prev.parent, placement: { at: 'after', block: previous } }
  }

  const known = (id: string) => session.doc.blocks[id] !== undefined

  const localStep = () => {
    const now = Date.now()
    if (now - lastLocal > undoPause) session.closeGroup()
    lastLocal = now
  }

  /** Text and marks of one block: DOM -> page. */
  const syncContent = (id: string) => {
    const block = blocks.getById(id)
    if (block === null || !known(id)) return
    if (toolFor(blockView(session.doc, id).kind) === 'pageUnknown') return
    const element = editable(block.holder)
    if (element === null) return
    const parsed = fromElement(element)
    const current = blockView(session.doc, id).text
    const edit = textEdit(current, parsed.text)
    if (edit !== null) {
      localStep()
      if (edit.remove > 0) session.deleteText(id, edit.index, edit.remove)
      if (edit.insert.length > 0) session.insertText(id, edit.index, edit.insert)
    }
    const marks = markEdits(parsed.text.length, marksOf(session.doc, id), parsed.marks)
    for (const mark of marks) {
      localStep()
      const linkLike = mark.name === 'link' || mark.name === 'mention' || mark.name === 'citation' || mark.name === 'reference'
      session.setMark(id, mark.start, mark.end, mark.name, mark.value, linkLike ? 'none' : 'after')
    }
  }

  /**
   * Everything the person did since the last flush: DOM -> page. Editor.js reports edits after a debounce,
   * so `all` also reads every block's content, for callers that must not miss the last keystrokes (undo).
   */
  function flush(all: boolean): void {
    const events = pending
    pending = []
    flushing = true
    try {
      const order = editorOrder()
      const inEditor = new Set(order)
      const changed = new Set<string>()
      let structure = false
      for (const event of events) {
        const id = event.detail.target.id
        if (event.type === 'block-added' || event.type === 'block-moved') structure = true
        if (event.type === 'block-removed') structure = true
        changed.add(id)
      }
      // Removed by the person: trashed, never deleted. A block the page already hides needs nothing.
      // Editor.js reports a removal only after its 400 ms batch window, so an explicit flush (`all`: before
      // an undo, a redo, a save) trashes every visible block the editor no longer holds without waiting
      // for the event: the binding draws every visible block synchronously, so a missing one was removed.
      const visible = outline(session.doc).ordered.map(([id]) => id)
      for (const id of visible) {
        if (!inEditor.has(id) && known(id) && (all || changed.has(id))) {
          localStep()
          session.trashBlock(id)
        }
      }
      // Added or moved by the person, in editor order so each one's neighbour is already placed.
      for (let index = 0; index < order.length; index += 1) {
        const id = order[index] as string
        const previous = order[index - 1]
        const next = order[index + 1]
        if (!known(id)) {
          const block = blocks.getById(id)
          const kind = block?.name === 'header' ? 'heading' : 'paragraph'
          const { parent, placement } = placementAfter(previous, next)
          localStep()
          session.createBlock(id, { kind, ...(kind === 'heading' ? { attrs: { level: 2 } } : {}) }, parent, placement)
          changed.add(id)
          structure = true
        } else if (changed.has(id) && structure) {
          const now = outline(session.doc).ordered.map(([visibleId]) => visibleId)
          const at = now.indexOf(id)
          const pageBefore = now[at - 1]
          if (pageBefore !== previous) {
            const { parent, placement } = placementAfter(previous, next)
            localStep()
            session.moveBlock(id, parent, placement)
          }
        }
      }
      for (const id of all ? editorOrder() : changed) syncContent(id)
      if (structure) reconcile(new Set(), true)
    } catch (error) {
      report(error)
    } finally {
      flushing = false
    }
  }

  /** Remote and undo changes: page -> DOM, touching only what changed. */
  function reconcile(changed: Set<string>, structure: boolean): void {
    if (structure) {
      const wanted = outline(session.doc).ordered.map(([id]) => id)
      const keep = new Set(wanted)
      // Hidden now (trashed, or under a trashed parent): out of the view, still in the page.
      const order = editorOrder()
      for (let index = order.length - 1; index >= 0; index -= 1) {
        if (!keep.has(order[index] as string)) blocks.delete(index)
      }
      for (let index = 0; index < wanted.length; index += 1) {
        const id = wanted[index] as string
        // Looked up in the view's own order: asking Editor.js for an absent id logs a warning.
        const at = editorOrder().indexOf(id)
        if (at < 0) {
          const { tool, data } = blockData(session, id)
          blocks.insert(tool, data, undefined, index, false, false, id)
        } else if (at !== index) {
          blocks.move(index, at)
        }
      }
      // Editor.js keeps one empty block in an empty editor; it is not the page's.
      while (blocks.getBlocksCount() > wanted.length) {
        const last = blocks.getBlockByIndex(blocks.getBlocksCount() - 1)
        if (last === undefined || keep.has(last.id)) break
        blocks.delete(blocks.getBlocksCount() - 1)
      }
      paintDepths()
    }
    const shown = new Set(editorOrder())
    for (const id of changed) {
      if (!shown.has(id) || !known(id)) continue
      const block = blocks.getById(id)
      if (block === null) continue
      const { tool, data } = blockData(session, id)
      const element = editable(block.holder)
      const level = element?.dataset.level
      const sameShape =
        block.name === tool && (tool !== 'header' || level === String(data.level))
      if (block.name !== tool) {
        // A kind change: `update` keeps a block's tool, so the block is replaced in place under its own id.
        blocks.insert(tool, data, undefined, editorOrder().indexOf(id), false, true, id)
        continue
      }
      if (!sameShape || element === null) {
        void blocks.update(id, data).catch(report)
        continue
      }
      patchInPlace(element, data.text as string, id)
    }
  }

  /** Replace a contenteditable's markup and put the caret back where the person's text is. */
  function patchInPlace(element: HTMLElement, html: string, id: string): void {
    if (element.innerHTML === html) return
    const before = fromElement(element).text
    const caret = caretOffset(element)
    element.innerHTML = html
    if (caret === null) return
    const after = blockView(session.doc, id).text
    const edit = textEdit(before, after)
    let at = caret
    if (edit !== null && caret >= edit.index + edit.remove) at = caret + edit.insert.length - edit.remove
    else if (edit !== null && caret > edit.index) at = edit.index + edit.insert.length
    placeCaret(element, Math.max(0, Math.min(at, after.length)))
  }

  // The DOM already shows what a flush wrote. Every other change (remote, undo, redo, and a local
  // operation a controller made directly, such as a kind change) is drawn from the page.
  const unsubscribe = session.onChange((change: PageChange) => {
    if (change.origin === 'local' && flushing) return
    try {
      reconcile(change.blocks, change.structure)
    } catch (error) {
      report(error)
    }
  })

  // Undo and redo are the page's: a person's undo reverts that person's edits, never an agent's.
  const onKey = (event: KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    const redo = mod && ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey))
    const undo = mod && key === 'z' && !event.shiftKey
    if (!undo && !redo) return
    event.preventDefault()
    event.stopPropagation()
    flush(true)
    if (redo) session.redo()
    else session.undo()
  }
  holder.addEventListener('keydown', onKey, true)
  paintDepths()

  return {
    editor,
    flush: () => flush(true),
    destroy() {
      holder.removeEventListener('keydown', onKey, true)
      unsubscribe()
      editor.destroy()
    },
  }
}

/** The caret's offset in `element`'s text, in the units `fromElement` counts, or null when it is elsewhere. */
function caretOffset(element: HTMLElement): number | null {
  const selection = element.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer)) return null
  const probe = element.ownerDocument.createRange()
  probe.selectNodeContents(element)
  probe.setEnd(range.startContainer, range.startOffset)
  const fragment = probe.cloneContents()
  const holder = element.ownerDocument.createElement('div')
  holder.append(fragment)
  return fromElement(holder).text.length
}

function placeCaret(element: HTMLElement, offset: number): void {
  const doc = element.ownerDocument
  let remaining = offset
  const walker = doc.createTreeWalker(element, 4 /* SHOW_TEXT */)
  let node = walker.nextNode()
  while (node !== null) {
    const length = node.nodeValue?.length ?? 0
    if (remaining <= length) {
      const range = doc.createRange()
      range.setStart(node, remaining)
      range.collapse(true)
      const selection = doc.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      return
    }
    remaining -= length
    node = walker.nextNode()
  }
  const range = doc.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  const selection = doc.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
