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
//
// A host may replace a kind's tool (`tools`). A replacement that draws its own DOM (CodeMirror, chips)
// attaches a `PageTextSurface` (`surface.ts`); the binding then reads and draws that block's text through
// the surface, never through its DOM. In read-only mode (`readOnly`, `setReadOnly`) the binding draws the
// page and writes nothing.

import type { PageChange, PageSession } from './session.ts'
import { blockView, checkedFlags, marksOf, outline } from './page.ts'
import type { Placement } from './page.ts'
import { fromElement, fromItems, itemsHtml, markEdits, normalize, textEdit, toHtml } from './html.ts'
import type { ParsedText } from './html.ts'
import { editorBlock, toolOf } from './projection.ts'
import { surfaceIn } from './surface.ts'
import type { PageTextSurface } from './surface.ts'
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
  /** Calls a method of the block's tool instance (Editor.js `BlockAPI.call`). */
  call?(method: string, param?: unknown): void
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
  /** Editor.js's read-only API; `setReadOnly` needs it. */
  readonly readOnly?: { toggle(state?: boolean): Promise<boolean>; readonly isEnabled: boolean }
  destroy(): void
}

interface MutationEventLike {
  type: string
  detail: { target: { id: string } }
}

export type EditorFactory = new (config: Record<string, unknown>) => EditorLike

/** An Editor.js tool setting (`{ class, config, inlineToolbar, ... }`), as the `tools` config takes it. */
export interface ToolSettings {
  class: unknown
  [setting: string]: unknown
}

/** The tools that draw page kinds, which `tools` may replace. `pageUnknown` is not one: it stays verbatim. */
export const PAGE_KIND_TOOLS: readonly string[] = [
  'paragraph',
  'header',
  'pageQuote',
  'pageCode',
  'pageDivider',
  'pageList',
  'pageChecklist',
]

/** Editor.js settings the binding owns: `editorConfig` may not name them. */
const OWNED_SETTINGS = ['holder', 'data', 'tools', 'onChange', 'readOnly']

export interface MountPageOptions {
  session: PageSession
  holder: HTMLElement
  EditorJS: EditorFactory
  /** A pause in typing longer than this ends one undo step. */
  undoPauseMs?: number
  /** Indent per nesting level, in pixels. */
  indent?: number
  onError?: (error: unknown) => void
  /**
   * Replace a page kind's tool (named as in `PAGE_KIND_TOOLS`; the setting is merged over the binding's),
   * or add an inline tool or block tune. A replacement gets the same data the built-in tool gets and must
   * support read-only mode. One that draws its own DOM attaches a `PageTextSurface`. A block tool under any
   * other name is refused: it would be no page kind.
   */
  tools?: Record<string, ToolSettings>
  /** Further Editor.js settings (`placeholder`, `minHeight`, `inlineToolbar`, `autofocus`, ...). */
  editorConfig?: Record<string, unknown>
  /** Start read-only: the page is drawn and nothing is written. */
  readOnly?: boolean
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
  /**
   * Write the person's pending edits, then run `fn`'s session operations as one undo step
   * (`PageSession.batch`): a controller's Markdown shortcut, split or join, reading the page as the person
   * sees it. `joinPrevious` joins the person's typing still in the open undo step (`PageSession.batch`);
   * the step closes after a pause of `undoPauseMs`.
   */
  batch<T>(label: string, fn: (session: PageSession) => T, options?: { joinPrevious?: boolean }): T
  /** Whether the binding is read-only now. */
  isReadOnly(): boolean
  /**
   * Turn read-only mode on or off. Turning it on writes pending edits first. Editor.js redraws every block
   * on a toggle; the binding then draws each from the page, so the view is the page's either way.
   */
  setReadOnly(readOnly: boolean): Promise<void>
  /** The caret's block and UTF-16 offset in its text, or null when it is not in an editable block. */
  caret(): { block: string; index: number } | null
  /** Focus a block and put the caret at a UTF-16 offset of its text. False when the block is not shown. */
  setCaret(block: string, index: number): boolean
  destroy(): void
}


/** A block's text and marks as the DOM shows them, read the way its tool draws them. */
const readText = (tool: string, root: Node): ParsedText =>
  itemsTool(tool) ? fromItems(root, tool === 'pageChecklist') : fromElement(root)

function blockData(session: PageSession, id: string): { tool: string; data: Record<string, unknown> } {
  const { type, data } = editorBlock(blockView(session.doc, id), marksOf(session.doc, id))
  return { tool: type, data }
}

/** Where a block's text is drawn: a tool's own surface, or the contenteditable the binding's HTML is in. */
interface TextSite {
  element: HTMLElement
  surface: PageTextSurface | null
}

/**
 * Where `tool` draws a block's text in `holder`. The editable element in either mode: read-only tools draw
 * it `contenteditable="false"`, and a remote change is still patched in place. An unknown kind and a
 * divider have none (the unknown block's box is never written).
 */
function siteOf(holder: HTMLElement, tool: string): TextSite | null {
  if (tool === 'pageUnknown' || tool === 'pageDivider') return null
  const found = surfaceIn(holder)
  if (found !== null) return found
  const element = holder.querySelector<HTMLElement>('[contenteditable]')
  return element === null ? null : { element, surface: null }
}

/** The Editor.js tools config: the binding's page tools, with the host's replacements and additions. */
function toolsConfig(
  overrides: Record<string, ToolSettings>,
  inlineToolbar: unknown,
): Record<string, Record<string, unknown>> {
  const marked = { inlineToolbar: inlineToolbar ?? true }
  const tools: Record<string, Record<string, unknown>> = {
    header: { class: HeadingTool, ...marked },
    pageQuote: { class: QuoteTool, ...marked },
    pageCode: { class: CodeTool },
    pageDivider: { class: DividerTool },
    pageList: { class: ListTool, ...marked },
    pageChecklist: { class: ChecklistTool, ...marked },
    pageUnknown: { class: UnknownBlockTool },
  }
  for (const [name, setting] of Object.entries(overrides)) {
    const kind = setting.class as { isInline?: boolean; isTune?: boolean } | null
    if (PAGE_KIND_TOOLS.includes(name)) tools[name] = { ...(tools[name] ?? {}), ...setting }
    else if (kind?.isInline === true || kind?.isTune === true) tools[name] = { ...setting }
    else throw new Error(`tool ${name} is neither a page kind's tool (${PAGE_KIND_TOOLS.join(', ')}) nor inline`)
  }
  return tools
}

const sameMarks = (a: readonly { name: string; value: unknown; start: number; end: number }[], b: typeof a) =>
  JSON.stringify(normalize(a as never)) === JSON.stringify(normalize(b as never))

export async function mountPage(options: MountPageOptions): Promise<PageBinding> {
  const { session, holder, EditorJS } = options
  const undoPause = options.undoPauseMs ?? 1000
  const indent = options.indent ?? 24
  const report = options.onError ?? ((error: unknown) => console.error('[automerge-editorjs]', error))

  const config = options.editorConfig ?? {}
  for (const owned of OWNED_SETTINGS) {
    if (owned in config) throw new Error(`editorConfig.${owned} is the binding's; use its own option`)
  }
  const tools = toolsConfig(options.tools ?? {}, config.inlineToolbar)
  let readOnly = options.readOnly ?? false
  // While Editor.js redraws for a read-only toggle: nothing the DOM does is the person's, and page changes
  // are drawn once the redraw is over.
  let toggling = false

  const initialDoc = session.doc
  const initial = outline(initialDoc).ordered.map(([id]) => {
    const { tool, data } = blockData(session, id)
    return { id, type: tool, data }
  })

  let pending: MutationEventLike[] = []
  let ready = false
  let destroyed = false
  let composing = false
  let observedFlush: ReturnType<typeof setTimeout> | undefined
  let flushing = false
  let lastLocal = 0
  // What the person changed in the DOM since the last flush, from a MutationObserver (immediate, unlike
  // Editor.js's 400 ms batched events): blocks whose content changed, whether the block list itself
  // changed, and whether some change could not be placed in a block (then an explicit flush reads all).
  const dirty = new Set<string>()
  let structureDirty = false
  const placed = new Set<string>()
  const removed = new Set<string>()
  let unplaced = false
  const stats = { incremental: 0, full: 0 }

  const editor: EditorLike = new EditorJS({
    ...config,
    holder,
    data: { blocks: initial },
    tools,
    readOnly,
    onChange: (_api: unknown, event: MutationEventLike | MutationEventLike[]) => {
      if (destroyed) return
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
  function trackRows(nodes: NodeList, ids: Set<string>): void {
    for (const node of nodes) {
      if (node instanceof HTMLElement && node.matches('.ce-block[data-id]') && node.dataset.id !== undefined) {
        ids.add(node.dataset.id)
      }
    }
  }

  /** Mark what these DOM records changed. */
  const absorb = (records: MutationRecord[]) => {
    for (const record of records) {
      // The block list changed, or the change was in a block that has since left the view.
      if (record.target === redactor || !redactor.contains(record.target)) {
        structureDirty = true
        if (record.target === redactor) {
          trackRows(record.addedNodes, placed)
          trackRows(record.removedNodes, removed)
        }
        continue
      }
      const id = blockOf(record.target)
      if (id === null) unplaced = true
      else dirty.add(id)
    }
  }
  function scheduleObservedFlush(): void {
    if (destroyed || readOnly || toggling || composing) return
    if (dirty.size === 0 && pending.length === 0) return
    clearTimeout(observedFlush)
    // Cover typing missed by idle-installed watchers and Editor.js events
    // queued during composition, including structure with no text mutation.
    observedFlush = setTimeout(() => flush(false), 400)
  }

  const observer = new MutationObserver((records) => {
    absorb(records)
    scheduleObservedFlush()
  })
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
    // Taking the records empties the observer, so its own callback never sees them: arm the save here.
    const records = observer.takeRecords()
    absorb(records)
    if (records.length > 0) scheduleObservedFlush()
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
    const site = siteOf(block.holder, tool)
    if (site === null) return
    const { element, surface } = site
    const parsed = surface !== null ? surface.read() : readText(tool, element)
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
      if (parsed.marks.length > 0) {
        if (surface !== null) surface.write(blockView(session.doc, id).text, [], null)
        else element.innerHTML = toHtml(parsed.text, [])
      }
      return
    }
    const marks = markEdits(parsed.text.length, marksOf(session.doc, id), parsed.marks)
    for (const mark of marks) {
      localStep()
      const linkLike = mark.name === 'link' || mark.name === 'mention' || mark.name === 'citation' || mark.name === 'reference'
      session.setMark(id, mark.start, mark.end, mark.name, mark.value, linkLike ? 'none' : 'after')
    }
    if (!itemsTool(tool)) return
    // A surface that shows no flags leaves them as the page holds them.
    const items = parsed as Partial<ReturnType<typeof fromItems>>
    if (tool === 'pageChecklist' && items.flags !== undefined) {
      const read = items.flags
      const flags = checkedFlags(blockView(session.doc, id))
      if (read.some((flag, index) => flag !== (flags[index] ?? false))) {
        localStep()
        session.setChecked(id, read)
      }
    }
    // Markup a browser made that the page does not draw (content outside an item, an item split off
    // without its box) is drawn the page's way, keeping the caret on the same text. A surface's DOM is
    // its own.
    if (surface === null && items.canonical === false) {
      const view = blockView(session.doc, id)
      const flags = tool === 'pageChecklist' ? checkedFlags(view) : null
      patchInPlace(element, itemsHtml(view.text, marksOf(session.doc, id), flags), id, tool)
    }
  }

  /** Forget what the DOM did: in read-only mode, and while Editor.js redraws, it was not the person. */
  function discard(): void {
    clearTimeout(observedFlush)
    observer.takeRecords()
    pending = []
    dirty.clear()
    placed.clear()
    removed.clear()
    structureDirty = false
    unplaced = false
  }

  /**
   * Drain Editor.js events and observer marks. A structural flush reads the
   * actual editor order and moves only rows identified by a mutation or move
   * event. An explicit flush reads all text only for an unplaced mutation.
   */
  function flush(all: boolean): void {
    if (!all && composing) return
    clearTimeout(observedFlush)
    if (readOnly || toggling) {
      discard()
      return
    }
    absorb(observer.takeRecords())
    const events = pending
    pending = []
    flushing = true
    try {
      const changed = new Set<string>()
      let structure = structureDirty
      for (const event of events) {
        const id = event.detail.target.id
        if (event.type === 'block-added' || event.type === 'block-moved') structure = true
        if (event.type === 'block-removed') structure = true
        if (event.type === 'block-moved') placed.add(id)
        changed.add(id)
      }
      // Editor.js installs per-block mutation subscriptions at idle. Its batch can
      // include an inserted row and miss typing in a row whose watcher was not ready.
      // The binding's observer already saw those edits, so include them in this flush.
      for (const id of dirty) changed.add(id)
      // An explicit flush also handles mutations that could not be placed in a block.
      const full = all && unplaced
      if (all) {
        if (full) stats.full += 1
        else stats.incremental += 1
        if (full) structure = true
        dirty.clear()
        unplaced = false
      }
      // Typing into Editor.js's placeholder does not insert a new DOM row.
      if (!structure) structure = [...changed].some((id) => !known(id))
      if (structure) flushStructure(changed)
      for (const id of full ? editorOrder() : changed) syncContent(id)
      if (structure) {
        reconcile(new Set(), true)
        structureDirty = false
        placed.clear()
        removed.clear()
      }
    } catch (error) {
      report(error)
    } finally {
      flushing = false
    }
  }

  /** Blocks the person added, removed or moved: DOM -> page. */
  function flushStructure(changed: Set<string>): void {
    const order = editorOrder()
    const inEditor = new Set(order)
    // Only local DOM removals can trash a row. A peer row may be missing
    // because its paint failed. Programmatic redraw records are discarded.
    for (const [id] of outline(session.doc).ordered) {
      if (removed.has(id) && !inEditor.has(id)) {
        localStep()
        session.trashBlock(id)
      }
    }
    // Editor.js keeps an empty default paragraph after deleting the last row.
    // Its delayed block-added event does not make it a page block.
    const only = order.length === 1 ? blocks.getBlockByIndex(0) : undefined
    if (only?.name === 'paragraph' && !known(only.id) && outline(session.doc).ordered.length === 0) {
      const site = siteOf(only.holder, only.name)
      if (site !== null && (site.surface?.read() ?? fromElement(site.element)).text === '') return
    }
    // Added or moved by the person, in editor order so each one's neighbour is already placed. The page's
    // order is read again only after a write changed it.
    const nextKnown = new Map<string, string>()
    let following: string | undefined
    // An unmaterialized row between siblings cannot tell us their parent.
    for (const id of [...order].reverse()) {
      if (following !== undefined) nextKnown.set(id, following)
      if (known(id)) following = id
    }
    let pageOrder: string[] | null = null
    for (let index = 0; index < order.length; index += 1) {
      const id = order[index] as string
      const previous = order[index - 1]
      const next = nextKnown.get(id)
      if (!known(id)) {
        const block = blocks.getById(id)
        const kind = kindForTool(block?.name ?? 'paragraph')
        const { parent, placement } = placementAfter(previous, next)
        localStep()
        session.createBlock(id, { kind, ...(kind === 'heading' ? { attrs: { level: 2 } } : {}) }, parent, placement)
        changed.add(id)
        pageOrder = null
      } else if (placed.has(id)) {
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
        const id = order[index] as string
        // Removing Editor.js's last row synchronously creates a replacement.
        if (wanted.length === 0 && order.length === 1 && !known(id)) break
        if (!keep.has(id)) {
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
      while (blocks.getBlocksCount() > Math.max(1, wanted.length)) {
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
      const site = siteOf(block.holder, block.name)
      const element = site?.element ?? null
      // What an attribute shows on the element itself: a redraw that changes it redraws the block.
      const sameShape =
        block.name === tool &&
        (tool !== 'header' || element?.dataset.level === String(data.level)) &&
        (tool !== 'pageCode' || (element?.dataset.language ?? null) === (data.language ?? null)) &&
        (tool !== 'pageList' || element?.dataset.style === data.style)
      if (block.name !== tool) {
        // A kind change: `update` keeps a block's tool, so the block is replaced in place under its own id.
        blocks.insert(tool, data, undefined, editorOrder().indexOf(id), false, true, id)
        retire(block)
        continue
      }
      if (tool === 'pageDivider') continue
      if (!sameShape || element === null) {
        blocks.update(id, data).then(() => retire(block), report)
        continue
      }
      if (site?.surface) paintSurface(site.surface, id, tool)
      else patchInPlace(element, (itemsTool(tool) ? data.html : data.text) as string, id, tool)
    }
  }

  /**
   * Editor.js destroys a tool instance when its block is deleted, not when `insert(..., replace)` or
   * `update` puts a new instance in its place (2.31.7 `Blocks.replace` swaps the holder only). The binding
   * replaces blocks itself, so it calls the replaced instance's `destroy` (a tool releasing its editor or
   * listeners). Editor.js's own bookkeeping for that block is not reachable through its API.
   */
  function retire(old: BlockApiLike): void {
    try {
      old.call?.('destroy')
    } catch (error) {
      report(error)
    }
  }

  /** Draw the page's text, marks and flags through a tool's surface, when they differ from what it shows. */
  function paintSurface(surface: PageTextSurface, id: string, tool: string): void {
    const view = blockView(session.doc, id)
    const marks = literalTool(tool) ? [] : marksOf(session.doc, id)
    const flags = tool === 'pageChecklist' ? checkedFlags(view) : null
    const shown = surface.read()
    const sameFlags =
      flags === null || shown.flags === undefined || JSON.stringify(shown.flags) === JSON.stringify(flags)
    if (shown.text === view.text && sameMarks(shown.marks, marks) && sameFlags) return
    surface.write(view.text, marks, flags)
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
    // Drawn whole once the read-only redraw is over.
    if (toggling) return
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
    if (readOnly) return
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
  const startComposition = () => {
    composing = true
    clearTimeout(observedFlush)
  }
  const endComposition = () => {
    composing = false
    scheduleObservedFlush()
  }
  holder.addEventListener('compositionstart', startComposition)
  holder.addEventListener('compositionend', endComposition)
  function destroy(): void {
    if (destroyed) return
    destroyed = true
    clearTimeout(observedFlush)
    observer.disconnect()
    pending = []
    holder.removeEventListener('keydown', onKey, true)
    holder.removeEventListener('page-check', onCheck)
    holder.removeEventListener('compositionstart', startComposition)
    holder.removeEventListener('compositionend', endComposition)
    unsubscribe()
    unsubscribeBeforeRemote()
    editor.destroy()
  }

  try {
    // The session can receive changes while Editor.js draws the initial snapshot.
    // Catch up before enabling editing so a flush never interprets missing rows
    // from that snapshot as blocks the person deleted.
    if (session.doc !== initialDoc) {
      const visible = outline(session.doc).ordered
      if (initial.length > 0 || visible.length > 0) {
        reconcile(new Set(visible.map(([id]) => id)), true)
      }
    }
    paintDepths()
  } catch (error) {
    try {
      destroy()
    } catch (cleanupError) {
      try {
        report(cleanupError)
      } catch {
        // A secondary reporting failure must not mask the startup error.
      }
    }
    throw error
  }

  return {
    editor,
    flush: () => flush(true),
    flushStats: () => ({ ...stats }),
    hasPendingEdits: pendingEdits,
    batch<T>(label: string, fn: (session: PageSession) => T, options?: { joinPrevious?: boolean }): T {
      flush(true)
      return session.batch(label, fn, options)
    },
    isReadOnly: () => readOnly,
    async setReadOnly(on: boolean) {
      if (on === readOnly) return
      const api = editor.readOnly
      if (api === undefined) throw new Error('this editor has no read-only mode')
      if (on) flush(true)
      toggling = true
      try {
        await api.toggle(on)
        readOnly = on
      } finally {
        toggling = false
        discard()
      }
      // Editor.js redrew every block from its own saved data: draw each from the page.
      reconcile(new Set(outline(session.doc).ordered.map(([id]) => id)), true)
    },
    caret() {
      const selection = holder.ownerDocument.getSelection()
      if (selection === null || selection.rangeCount === 0) return null
      const block = blockOf(selection.getRangeAt(0).startContainer)
      if (block === null || !known(block)) return null
      const holderOf = blocks.getById(block)?.holder
      const tool = toolOf(blockView(session.doc, block))
      const site = holderOf === undefined ? null : siteOf(holderOf, tool)
      if (site === null) return null
      const index = site.surface !== null ? (site.surface.caret?.() ?? null) : caretOffset(site.element, tool)
      return index === null ? null : { block, index }
    },
    setCaret(block: string, index: number) {
      // Asked for an id it does not hold, Editor.js logs a warning: the view's own order is read first.
      if (!known(block) || !editorOrder().includes(block)) return false
      const holderOf = blocks.getById(block)?.holder
      const tool = toolOf(blockView(session.doc, block))
      const site = holderOf === undefined ? null : siteOf(holderOf, tool)
      if (site === null) return false
      const length = blockView(session.doc, block).text.length
      const at = Math.max(0, Math.min(Math.trunc(index), length))
      if (site.surface !== null) {
        if (site.surface.setCaret === undefined) return false
        site.surface.setCaret(at)
        return true
      }
      site.element.focus({ preventScroll: true })
      placeCaret(site.element, at, tool)
      return true
    },
    destroy,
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
