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
//   caret where the person's text still is. Before remote bytes are applied, the person's unwritten edits
//   are flushed (`PageSession.onBeforeRemote`), so the redraw merges with their typing, never over it.
//
// A block is never removed from the page: deleting it in Editor.js trashes it. Nesting is shown as indent
// (Editor.js is flat); a new or moved block joins the level of the block after it when that block is a
// child of the one before it, otherwise it becomes the next sibling of the block before it.

import type { PageChange, PageSession } from './session.ts'
import { blockView, checkedFlags, marksOf, outline } from './page.ts'
import type { Placement } from './page.ts'
import { fromElement, fromItems, itemsHtml, markEdits, textEdit, toHtml } from './html.ts'
import type { ParsedText } from './html.ts'
import { editorBlock, toolOf } from './projection.ts'
import {
  ChecklistTool,
  CodeTool,
  DividerTool,
  HeadingTool,
  ListTool,
  QuoteTool,
  UnknownBlockTool,
  itemsTool,
  kindForTool,
  literalTool,
} from './tools.ts'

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
  /**
   * How explicit flushes found their work: `incremental` read only the blocks the DOM showed changing;
   * `full` read every block because a change could not be placed in one (counted, so a regression to
   * whole-page reads is visible).
   */
  flushStats(): { incremental: number; full: number }
  /**
   * Whether the person has changed the DOM since the last flush (Editor.js reports typing up to 400 ms
   * later): an undo control can read `session.canUndo || binding.hasPendingEdits()`. Reads the observer's
   * marks, never the DOM's content. Conservative: it can say true when the next explicit flush then finds
   * nothing to write, never false while something is unwritten.
   */
  hasPendingEdits(): boolean
  destroy(): void
}

/** The block's editable element, if its tool has one. */
const editable = (holder: HTMLElement) => holder.querySelector<HTMLElement>('[contenteditable="true"]')

/** A block's text and marks as the DOM shows them, read the way its tool draws them. */
const readText = (tool: string, root: Node): ParsedText =>
  itemsTool(tool) ? fromItems(root, tool === 'pageChecklist') : fromElement(root)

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
  // What the person changed in the DOM since the last flush, from a MutationObserver (immediate, unlike
  // Editor.js's 400 ms batched events): blocks whose content changed, whether the block list itself
  // changed, and whether some change could not be placed in a block (then an explicit flush reads all).
  const dirty = new Set<string>()
  let structureDirty = false
  let unplaced = false
  const stats = { incremental: 0, full: 0 }

  const editor: EditorLike = new EditorJS({
    holder,
    data: { blocks: initial },
    tools: {
      header: { class: HeadingTool, inlineToolbar: true },
      pageQuote: { class: QuoteTool, inlineToolbar: true },
      pageCode: { class: CodeTool },
      pageDivider: { class: DividerTool },
      pageList: { class: ListTool, inlineToolbar: true },
      pageChecklist: { class: ChecklistTool, inlineToolbar: true },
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

  // Editor.js draws each block as a `.ce-block[data-id]` child of the redactor.
  const redactor = holder.querySelector<HTMLElement>('.codex-editor__redactor') ?? holder
  const blockOf = (node: Node | null): string | null => {
    const element = node instanceof Element ? node : (node?.parentElement ?? null)
    const block = element?.closest<HTMLElement>('.ce-block[data-id]')
    return block !== null && block !== undefined && redactor.contains(block) ? (block.dataset.id ?? null) : null
  }
  /** Mark what these DOM records changed. */
  const absorb = (records: MutationRecord[]) => {
    for (const record of records) {
      // The block list changed, or the change was in a block that has since left the view.
      if (record.target === redactor || !redactor.contains(record.target)) {
        structureDirty = true
        continue
      }
      const id = blockOf(record.target)
      if (id === null) unplaced = true
      else dirty.add(id)
    }
  }
  const observer = new MutationObserver(absorb)
  // A checklist box flips an attribute, not text: watched too, so its flag is written like typing.
  observer.observe(redactor, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-checked'],
  })

  /** Whether the DOM changed since the last flush, from the observer's marks alone. */
  const pendingEdits = (): boolean => {
    absorb(observer.takeRecords())
    return pending.length > 0 || dirty.size > 0 || structureDirty || unplaced
  }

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
    dirty.delete(id)
    const block = blocks.getById(id)
    if (block === null || !known(id)) return
    const tool = toolOf(blockView(session.doc, id))
    if (tool === 'pageUnknown') return
    // A divider has no editable element: nothing in it to read.
    const element = editable(block.holder)
    if (element === null) return
    const parsed = readText(tool, element)
    const current = blockView(session.doc, id).text
    const edit = textEdit(current, parsed.text)
    if (edit !== null) {
      localStep()
      if (edit.remove > 0) session.deleteText(id, edit.index, edit.remove)
      if (edit.insert.length > 0) session.insertText(id, edit.index, edit.insert)
    }
    if (literalTool(tool)) {
      // Code keeps no marks. Markup that reached the DOM (a paste, a browser shortcut) is drawn away, so
      // what the person sees is what the page holds.
      if (parsed.marks.length > 0) element.innerHTML = toHtml(parsed.text, [])
      return
    }
    const marks = markEdits(parsed.text.length, marksOf(session.doc, id), parsed.marks)
    for (const mark of marks) {
      localStep()
      const linkLike = mark.name === 'link' || mark.name === 'mention' || mark.name === 'citation' || mark.name === 'reference'
      session.setMark(id, mark.start, mark.end, mark.name, mark.value, linkLike ? 'none' : 'after')
    }
    if (!itemsTool(tool)) return
    const items = parsed as ReturnType<typeof fromItems>
    if (tool === 'pageChecklist') {
      const flags = checkedFlags(blockView(session.doc, id))
      if (items.flags.some((flag, index) => flag !== (flags[index] ?? false))) {
        localStep()
        session.setChecked(id, items.flags)
      }
    }
    // Markup a browser made that the page does not draw (content outside an item, an item split off
    // without its box) is drawn the page's way, keeping the caret on the same text.
    if (!items.canonical) {
      const view = blockView(session.doc, id)
      const flags = tool === 'pageChecklist' ? checkedFlags(view) : null
      patchInPlace(element, itemsHtml(view.text, marksOf(session.doc, id), flags), id, tool)
    }
  }

  /**
   * Everything the person did since the last flush: DOM -> page. Editor.js reports edits after a 400 ms
   * batch, so `all` (undo, redo, save: callers that must not miss the last keystrokes) also takes what the
   * DOM observer saw change, and reads only those blocks. It reads every block only when a change could
   * not be placed in one.
   */
  function flush(all: boolean): void {
    absorb(observer.takeRecords())
    const events = pending
    pending = []
    flushing = true
    try {
      const changed = new Set<string>()
      let structure = false
      for (const event of events) {
        const id = event.detail.target.id
        if (event.type === 'block-added' || event.type === 'block-moved') structure = true
        if (event.type === 'block-removed') structure = true
        changed.add(id)
      }
      // An explicit flush (undo, redo, save) must not miss what Editor.js has not reported yet: it takes
      // what the observer saw, and reads every block only when a change could not be placed in one.
      const full = all && unplaced
      if (all) {
        if (full) stats.full += 1
        else stats.incremental += 1
        for (const id of dirty) changed.add(id)
        if (structureDirty || full) structure = true
        dirty.clear()
        structureDirty = false
        unplaced = false
      }
      if (structure) flushStructure(all, changed)
      for (const id of full ? editorOrder() : changed) syncContent(id)
      if (structure) reconcile(new Set(), true)
    } catch (error) {
      report(error)
    } finally {
      flushing = false
    }
  }

  /** Blocks the person added, removed or moved: DOM -> page. Reads the block list, never block content. */
  function flushStructure(all: boolean, changed: Set<string>): void {
    const order = editorOrder()
    const inEditor = new Set(order)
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
    // Added or moved by the person, in editor order so each one's neighbour is already placed. The page's
    // order is read again only after a write changed it.
    let pageOrder: string[] | null = null
    for (let index = 0; index < order.length; index += 1) {
      const id = order[index] as string
      const previous = order[index - 1]
      const next = order[index + 1]
      if (!known(id)) {
        const block = blocks.getById(id)
        const kind = kindForTool(block?.name ?? 'paragraph')
        const { parent, placement } = placementAfter(previous, next)
        localStep()
        session.createBlock(id, { kind, ...(kind === 'heading' ? { attrs: { level: 2 } } : {}) }, parent, placement)
        changed.add(id)
        pageOrder = null
      } else if (changed.has(id)) {
        pageOrder ??= outline(session.doc).ordered.map(([visibleId]) => visibleId)
        const pageBefore = pageOrder[pageOrder.indexOf(id) - 1]
        if (pageBefore !== previous) {
          const { parent, placement } = placementAfter(previous, next)
          localStep()
          session.moveBlock(id, parent, placement)
          pageOrder = null
        }
      }
    }
  }

  /** Remote and undo changes: page -> DOM, touching only what changed. */
  function reconcile(changed: Set<string>, structure: boolean): void {
    // What the person did before this change is theirs to flush; what this draws is not.
    absorb(observer.takeRecords())
    try {
      draw(changed, structure)
    } finally {
      observer.takeRecords()
    }
  }

  function draw(changed: Set<string>, structure: boolean): void {
    if (structure) {
      const wanted = outline(session.doc).ordered.map(([id]) => id)
      const keep = new Set(wanted)
      // Hidden now (trashed, or under a trashed parent): out of the view, still in the page.
      const order = editorOrder()
      for (let index = order.length - 1; index >= 0; index -= 1) {
        if (!keep.has(order[index] as string)) {
          blocks.delete(index)
          order.splice(index, 1)
        }
      }
      // `order` follows every insert and move below, so the view's order is read once, not per block.
      for (let index = 0; index < wanted.length; index += 1) {
        const id = wanted[index] as string
        // Looked up in the view's own order: asking Editor.js for an absent id logs a warning.
        const at = order.indexOf(id)
        if (at < 0) {
          const { tool, data } = blockData(session, id)
          blocks.insert(tool, data, undefined, index, false, false, id)
          order.splice(index, 0, id)
        } else if (at !== index) {
          blocks.move(index, at)
          order.splice(at, 1)
          order.splice(index, 0, id)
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
      // What an attribute shows on the element itself: a redraw that changes it redraws the block.
      const sameShape =
        block.name === tool &&
        (tool !== 'header' || element?.dataset.level === String(data.level)) &&
        (tool !== 'pageCode' || (element?.dataset.language ?? null) === (data.language ?? null)) &&
        (tool !== 'pageList' || element?.dataset.style === data.style)
      if (block.name !== tool) {
        // A kind change: `update` keeps a block's tool, so the block is replaced in place under its own id.
        blocks.insert(tool, data, undefined, editorOrder().indexOf(id), false, true, id)
        continue
      }
      if (tool === 'pageDivider') continue
      if (!sameShape || element === null) {
        void blocks.update(id, data).catch(report)
        continue
      }
      patchInPlace(element, (itemsTool(tool) ? data.html : data.text) as string, id, tool)
    }
  }

  /** Replace a contenteditable's markup and put the caret back where the person's text is. */
  function patchInPlace(element: HTMLElement, html: string, id: string, tool: string): void {
    if (element.innerHTML === html) return
    const caret = caretOffset(element, tool)
    // The text before the patch matters only for moving a caret that is in this block.
    const before = caret === null ? '' : readText(tool, element).text
    element.innerHTML = html
    if (caret === null) return
    const after = blockView(session.doc, id).text
    const edit = textEdit(before, after)
    let at = caret
    if (edit !== null && caret >= edit.index + edit.remove) at = caret + edit.insert.length - edit.remove
    else if (edit !== null && caret > edit.index) at = edit.index + edit.insert.length
    placeCaret(element, Math.max(0, Math.min(at, after.length)), tool)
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

  // Editor.js reports typing up to 400 ms late. Remote bytes arriving in that window would be drawn over
  // the unreported typing and lose it, so it is written first and the remote change merges with it.
  const unsubscribeBeforeRemote = session.onBeforeRemote(() => {
    if (pendingEdits()) flush(true)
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
  // A checklist box is a discrete action: written now, not on the next reported edit.
  const onCheck = () => flush(true)
  holder.addEventListener('page-check', onCheck)
  paintDepths()

  return {
    editor,
    flush: () => flush(true),
    flushStats: () => ({ ...stats }),
    hasPendingEdits: pendingEdits,
    destroy() {
      observer.disconnect()
      holder.removeEventListener('keydown', onKey, true)
      holder.removeEventListener('page-check', onCheck)
      unsubscribe()
      unsubscribeBeforeRemote()
      editor.destroy()
    },
  }
}

/** The caret's offset in `element`'s text, in the units its reader counts, or null when it is elsewhere. */
function caretOffset(element: HTMLElement, tool: string): number | null {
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
  return readText(tool, holder).text.length
}

function placeCaret(element: HTMLElement, offset: number, tool: string): void {
  if (itemsTool(tool)) {
    // Lines are items: find the item the offset falls in, then the offset within its text.
    const items = [...element.children].filter((child): child is HTMLElement => child.tagName === 'LI')
    let remaining = offset
    for (const [index, item] of items.entries()) {
      const length = fromElement(item).text.length
      if (remaining <= length || index === items.length - 1) {
        placeCaret(item, Math.min(remaining, length), 'paragraph')
        return
      }
      remaining -= length + 1
    }
  }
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
