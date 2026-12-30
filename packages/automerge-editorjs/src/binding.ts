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
// child of the one before it, otherwise it becomes the next sibling of the block before it. A block put
// right after an open toggle becomes its first child.
//
// A toggle's children are its body. Whether a toggle is open is the viewer's, never the page's: a closed
// toggle's descendants are left out of the view (as trashed blocks are), so the caret, arrow keys and the
// binding's removal check never reach them, and opening it draws them from the page.
//
// A sliced view (`PageSliceSpec`) narrows the editor to one heading's section, one referenced block (and its
// nested subtree), or a page-derived block list (such as a presentation slide). Slice membership is derived
// purely from `PageDocument` with zero mount-local Sets, so remounting, reloading from saved bytes, and
// concurrent Automerge replicas always see the exact same slice blocks.
//
// A host may replace a kind's tool (`tools`). A replacement that draws its own DOM (CodeMirror, chips)
// attaches a `PageTextSurface` (`surface.ts`); the binding then reads and draws that block's text through
// the surface, never through its DOM. In read-only mode (`readOnly`, `setReadOnly`) the binding draws the
// page and writes nothing.

import type { PageCapabilities } from './capabilities.ts'
import type { PageChange, PageSession } from './session.ts'
import { idleCatch } from './idle.ts'
import { DEFAULT_HEADING_LEVEL, blockView, checkedFlags, marksOf, outline, scalar } from './page.ts'
import type { PageDocument, Placement } from './page.ts'
import { fromElement, fromItems, itemsHtml, markEdits, normalize, settleSpaces, textEdit, toHtml } from './html.ts'
import type { ParsedText } from './html.ts'
import { editorBlock, toolOf } from './projection.ts'
import { scopePlace, sectionBlocks, sliceRoot, sliceWriter, stepRefusal, subtreeBlocks } from './slice.ts'
import type { PageSliceSpec } from './slice.ts'
import { surfaceIn } from './surface.ts'
import type { PageTextSurface } from './surface.ts'
import {
  CalloutTool,
  ChecklistTool,
  CodeTool,
  DividerTool,
  HeadingTool,
  ListTool,
  MathTool,
  MermaidTool,
  QuoteTool,
  ToggleTool,
  UnknownBlockTool,
  KIND_TOOL_PREFIX,
  itemsTool,
  kindForTool,
  kindTool,
  literalTool,
  showToggleOpen,
  toolFor,
} from './tools.ts'

interface BlockApiLike {
  readonly id: string
  readonly name: string
  readonly holder: HTMLElement
  /** Calls a method of the block's tool instance (Editor.js `BlockAPI.call`). */
  call?(method: string, param?: unknown): void
  /** Editor.js `BlockAPI.dispatchChange`: the block is read again (its inputs, its current input) as after a mutation. */
  dispatchChange?(): void
}

interface BlocksApiLike {
  getBlocksCount(): number
  getBlockByIndex(index: number): BlockApiLike | undefined
  getCurrentBlockIndex(): number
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
  readonly caret?: { setToBlock(index: number): boolean; setToPreviousBlock?(position?: 'end' | 'start' | 'default', offset?: number): boolean }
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
  'pageToggle',
  'pageCallout',
  'pageMath',
  'pageMermaid',
]

/**
 * The kinds every page registration has had. A tool for any other kind is offered only when the host's
 * registration declares it: a server that does not would refuse the block.
 */
const FIRST_KINDS = new Set(['paragraph', 'heading', 'quote', 'code', 'divider', 'list', 'checklist'])

/** The events in whose dispatch Editor.js may make blocks (keys, input, paste, drop, a click on the page's end). */
const STRETCH_EVENTS = ['keydown', 'beforeinput', 'paste', 'drop', 'click', 'cut'] as const

/** The keys Editor.js answers for its current block (and so the ones that need it right). */
const STRUCTURAL_KEYS: ReadonlySet<string> = new Set(['Enter', 'Backspace', 'Delete', 'Tab'])
const ARROW_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
/** Editor.js settings the binding owns: `editorConfig` may not name them. */
const OWNED_SETTINGS = ['holder', 'data', 'tools', 'onChange', 'readOnly']

/** What a field that holds its own text tells the page (`page-hold-edit`): whether it has text not yet written, and to write it. */
export interface HeldEdit {
  pending(): boolean
  flush(): void
  /**
   * True: not written after the pause, nor by any flush but the one made as the page goes (`flush({ final: true })`),
   * or when the field itself writes (on leaving it). For text that must not be sent half-typed (an address the server reads the page behind).
   */
  whenLeft?: boolean
}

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
   * Told why an undo or redo was not done: a view of part of the page undoes only what it wrote itself
   * (`stepRefusal`), so the person can be told where to undo the rest.
   */
  onRefuse?: (reason: string) => void
  /**
   * Replace a page kind's tool (named as in `PAGE_KIND_TOOLS`; the setting is merged over the binding's),
   * or add an inline tool or block tune. A replacement gets the same data the built-in tool gets and must
   * support read-only mode. One that draws its own DOM attaches a `PageTextSurface`. A block tool under any
   * other name is refused: it would be no page kind.
   */
  tools?: Record<string, Partial<ToolSettings>>
  /**
   * Tools for registered kinds the binding has no text tool for, by page kind (`image`, `table`, a
   * server-derived view). Each is registered as `pageKind_<kind>` and gets `{ kind, attrs, text }`. It draws
   * the block and writes its attributes through the block's owner (`PageSession.setAttrs`), never through
   * Editor.js data: the binding does not read its DOM, and redraws it (`blocks.update`) when the page's
   * attributes change. A tool that writes as the person types writes through `PageBinding.writeAttrs`, which
   * keeps it (its focus, its caret) rather than redrawing it. It must support read-only mode.
   *
   * The binding does not know the registration: name only kinds it declares, and build the owner's
   * capabilities with the same set (`pageCapabilities(registration, hosted)`). A tool for an unregistered
   * kind would draw its blocks, and every attribute write from it would be refused (`kind_unregistered`).
   */
  kindTools?: Record<string, ToolSettings>
  /** Further Editor.js settings (`placeholder`, `minHeight`, `inlineToolbar`, `autofocus`, ...). */
  editorConfig?: Record<string, unknown>
  /** Start read-only: the page is drawn and nothing is written. */
  readOnly?: boolean
  /**
   * Toggles this view starts open (a host keeping the viewer's choice). Every other toggle starts closed,
   * except one the person makes or turns a block into here, which opens so they can write its body.
   */
  openToggles?: Iterable<string>
  /** Called when a toggle opens or closes in this view, for a host keeping the viewer's choice. */
  onToggle?: (id: string, open: boolean) => void
  /**
   * The registration as the host read it (`pageCapabilities`). The binding's tools for kinds it does not
   * declare are left out of Editor.js's toolbox: the page would refuse a block of such a kind
   * (`kind_unregistered`). Without it only the kinds every registration has had are offered
   * (`FIRST_KINDS`), and a callout's tone is shown but cannot be changed.
   */
  capabilities?: PageCapabilities
  /**
   * Scope this view to a durable subset of the page's blocks (`PageSliceSpec`, or a pure `(doc) => ids`
   * function treated as `{ kind: 'blocks', resolve }`). Blocks outside the slice stay untouched in the page
   * and are never drawn or trashed by this view.
   */
  slice?: PageSliceSpec | ((doc: PageDocument) => readonly string[])
}

export interface PageBinding {
  readonly editor: EditorLike
  /**
   * Write whatever the DOM holds that the page does not, now (before an undo, a save, a test read). `final`: the
   * page is going, so a field that writes only when left (`HeldEdit.whenLeft`) is written too.
   */
  flush(options?: { final?: boolean }): void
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
  batch<T>(label: string, fn: (session: PageSession) => T, options?: { joinPrevious?: boolean; keepOpen?: boolean }): T
  /**
   * A kind tool's own attribute write (`PageSession.setAttrs`): the tool already shows it, so the binding
   * does not redraw the block for it (a redraw replaces the tool, its focus and its caret). Any later change
   * that leaves the page other than the tool last showed (an undo, another writer) redraws it as usual.
   */
  writeAttrs(id: string, attrs: Record<string, unknown>, capabilities: PageCapabilities): void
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
  /** Whether this view shows toggle `id` open. */
  isOpen(id: string): boolean
  /** Open or close toggle `id` in this view (the page is not written). Pending edits are written first. */
  setOpen(id: string, open: boolean): void
  destroy(): void
}

/** A block's text and marks as the DOM shows them, read the way its tool draws them. */
const readText = (tool: string, root: Node): ParsedText =>
  itemsTool(tool) ? fromItems(root, tool === 'pageChecklist') : fromElement(root)

function blockData(
  session: PageSession,
  id: string,
  hosted: ReadonlySet<string>,
): { tool: string; data: Record<string, unknown> } {
  const { type, data } = editorBlock(blockView(session.doc, id), marksOf(session.doc, id), hosted)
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
  if (tool === 'pageUnknown' || tool === 'pageDivider' || kindTool(tool)) return null
  const found = surfaceIn(holder)
  if (found !== null) return found
  // A tool may draw beside its text (a code block's preview, `data-page-aside`): never the text's element.
  const element = holder.querySelector<HTMLElement>('[contenteditable]:not([data-page-aside], [data-page-aside] *)')
  return element === null ? null : { element, surface: null }
}

/** The Editor.js tools config: the binding's page tools, with the host's replacements and additions. */
function toolsConfig(
  overrides: Record<string, Partial<ToolSettings>>,
  kindTools: Record<string, ToolSettings>,
  inlineToolbar: unknown,
  isOpen: (id: string) => boolean,
  capabilities: PageCapabilities | undefined,
): Record<string, Record<string, unknown>> {
  const marked = { inlineToolbar: inlineToolbar ?? true }
  const tools: Record<string, Record<string, unknown>> = {
    header: { class: HeadingTool, ...marked },
    pageQuote: { class: QuoteTool, ...marked },
    pageCode: { class: CodeTool },
    pageDivider: { class: DividerTool },
    pageList: { class: ListTool, ...marked },
    pageChecklist: { class: ChecklistTool, ...marked },
    // Editor.js deep-merges a tool's config: a function, not an object holding state.
    pageToggle: { class: ToggleTool, ...marked, config: { isOpen } },
    pageCallout: { class: CalloutTool, ...marked, config: { canSetTone: () => capabilities?.kinds.has('callout') === true } },
    pageMath: { class: MathTool },
    pageMermaid: { class: MermaidTool },
    pageUnknown: { class: UnknownBlockTool },
  }
  // Offered only for kinds the page admits (`toolbox: false` keeps a tool out of Editor.js's toolbox and
  // its conversion menu; a host's replacement may offer it again).
  for (const name of PAGE_KIND_TOOLS) {
    const kind = kindForTool(name)
    const declared = capabilities === undefined ? FIRST_KINDS.has(kind) : capabilities.kinds.has(kind)
    const tool = tools[name]
    if (!declared && tool !== undefined) tool.toolbox = false
  }
  for (const [name, setting] of Object.entries(overrides)) {
    const kind = setting.class as { isInline?: boolean; isTune?: boolean } | null
    if (PAGE_KIND_TOOLS.includes(name)) tools[name] = { ...(tools[name] ?? {}), ...setting }
    else if (kind?.isInline === true || kind?.isTune === true) tools[name] = { ...setting }
    else throw new Error(`tool ${name} is neither a page kind's tool (${PAGE_KIND_TOOLS.join(', ')}) nor inline`)
  }
  for (const [kind, setting] of Object.entries(kindTools)) {
    if (toolFor(kind) !== 'pageUnknown') throw new Error(`${kind} has the binding's own tool; replace it in tools`)
    tools[`${KIND_TOOL_PREFIX}${kind}`] = { ...setting }
  }
  return tools
}

const sameMarks = (a: readonly { name: string; value: unknown; start: number; end: number }[], b: typeof a) =>
  JSON.stringify(normalize(a as never)) === JSON.stringify(normalize(b as never))

function normalizeSlice(slice: MountPageOptions['slice']): PageSliceSpec | undefined {
  if (slice === undefined) return undefined
  if (typeof slice === 'function') return { kind: 'blocks', resolve: slice }
  return slice
}

/** The view the person last worked in: when the focus is on a button or nowhere, it answers undo and redo. */
let active: { readonly holder: HTMLElement; readonly step: (step: 'undo' | 'redo') => void } | null = null

/** Undo or redo, as a key says it (Mod+Z, Mod+Shift+Z, Mod+Y); null for any other key. */
function historyKey(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(event.metaKey || event.ctrlKey)) return null
  const key = event.key.toLowerCase()
  if ((key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)) return 'redo'
  return key === 'z' && !event.shiftKey ? 'undo' : null
}

/** A text field or another editor of its own, which undoes its own typing and not the page's. */
function ownsHistory(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null
  return element?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') != null
}

export async function mountPage(options: MountPageOptions): Promise<PageBinding> {
  const { session, holder, EditorJS } = options
  const undoPause = options.undoPauseMs ?? 1000
  const indent = options.indent ?? 24
  const report = options.onError ?? ((error: unknown) => console.error('[automerge-editorjs]', error))

  const config = options.editorConfig ?? {}
  for (const owned of OWNED_SETTINGS) {
    if (owned in config) throw new Error(`editorConfig.${owned} is the binding's; use its own option`)
  }
  const kindTools = options.kindTools ?? {}
  const hosted: ReadonlySet<string> = new Set(Object.keys(kindTools))
  // The toggles this view shows open (the viewer's, not the page's).
  const open = new Set<string>(options.openToggles ?? [])
  const isOpen = (id: string) => open.has(id)
  const tools = toolsConfig(options.tools ?? {}, kindTools, config.inlineToolbar, isOpen, options.capabilities)
  let readOnly = options.readOnly ?? false
  // While Editor.js redraws for a read-only toggle: nothing the DOM does is the person's, and page changes
  // are drawn once the redraw is over.
  let toggling = false

  const initialDoc = session.doc
  // What each kind tool's block was last drawn with (or wrote itself): a change that leaves the page the
  // same as that needs no redraw.
  const kindShown = new Map<string, string>()
  const showing = (id: string, tool: string, data: Record<string, unknown>) => {
    if (kindTool(tool)) kindShown.set(id, JSON.stringify(data))
  }
  // The block whose kind tool is writing its own attributes now (`writeAttrs`).
  let writing: string | null = null

  const isToggle = (id: string) => scalar(session.doc.blocks[id]?.kind) === 'toggle'
  const sliceSpec = normalizeSlice(options.slice)
  const protectedAnchorId = sliceRoot(sliceSpec)
  // What this view writes is its own undo history: a view of part of the page undoes only that.
  const writer = sliceWriter(sliceSpec)

  /** All page block IDs belonging to the slice (before closed-toggle folding), derived purely from `session.doc`. */
  const sliceAllowed = (): { allowed: Set<string>; beforeFirst: string | null } | null => {
    if (sliceSpec === undefined) return null
    const ordered = outline(session.doc).ordered
    let base: Set<string>
    if (sliceSpec.kind === 'section') {
      base = new Set(sectionBlocks(session.doc, sliceSpec.headingBlockId))
    } else if (sliceSpec.kind === 'block') {
      base = new Set(subtreeBlocks(session.doc, sliceSpec.blockId))
    } else {
      base = new Set(sliceSpec.resolve(session.doc))
    }
    const allowed = new Set<string>()
    let includeBelow = Number.POSITIVE_INFINITY
    let sawFirst = false
    let beforeFirst: string | null = null
    for (const [id, depth] of ordered) {
      if (depth > includeBelow) {
        allowed.add(id)
        continue
      }
      includeBelow = Number.POSITIVE_INFINITY
      if (base.has(id)) {
        sawFirst = true
        allowed.add(id)
        includeBelow = depth
      } else if (!sawFirst && depth === 0) {
        beforeFirst = id
      }
    }
    return { allowed, beforeFirst }
  }

  /** The page's visible blocks as this view shows them: in outline order, without closed toggles' bodies, narrowed to `slice` when given. */
  const viewOrder = (): string[] => {
    const ordered = outline(session.doc).ordered
    const scoped = sliceAllowed()
    const allowed = scoped?.allowed ?? null
    const ids: string[] = []
    // The depth of the closed toggle whose body is being passed over.
    let folded = Number.POSITIVE_INFINITY
    for (const [id, depth] of ordered) {
      if (allowed !== null && !allowed.has(id)) continue
      if (depth > folded) continue
      folded = Number.POSITIVE_INFINITY
      ids.push(id)
      if (!open.has(id) && isToggle(id)) folded = depth
    }
    return ids
  }

  const initial = viewOrder().map((id) => {
    const { tool, data } = blockData(session, id, hosted)
    showing(id, tool, data)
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
      if (destroyed || drawing) return
      pending.push(...(Array.isArray(event) ? event : [event]))
      if (ready) flush(false)
    },
  })
  await editor.isReady
  ready = true
  const blocks = editor.blocks

  // Editor.js draws each block as a `.ce-block[data-id]` child of the redactor.
  const redactor = holder.querySelector<HTMLElement>('.codex-editor__redactor') ?? holder
  const ownCodex = holder.querySelector<HTMLElement>(':scope > .codex-editor')
  const pane = holder.closest('[data-note-engine]') ?? holder
  // True when `node` belongs directly to this editor's DOM rather than a nested transclusion editor inside it.
  const isOwnNode = (node: EventTarget | null): boolean => {
    if (!(node instanceof Node) || !holder.contains(node)) return false
    const element = node instanceof Element ? node : node.parentElement
    if (element === null) return true
    const nearestHolder = element.closest('.note-engine__holder')
    if (nearestHolder !== null && nearestHolder !== holder && holder.contains(nearestHolder)) return false
    const nearestEngine = element.closest('[data-note-engine]')
    if (nearestEngine !== null && nearestEngine !== pane && holder.contains(nearestEngine)) return false
    const nearestCodex = element.closest('.codex-editor')
    if (nearestCodex !== null && nearestCodex !== ownCodex && holder.contains(nearestCodex)) return false
    const nearestRedactor = element.closest('.codex-editor__redactor')
    if (nearestRedactor !== null && nearestRedactor !== redactor && holder.contains(nearestRedactor)) return false
    return true
  }
  // Editor.js binds a new block's keys from an idle callback, which typing never lets run (`idle.ts`). The
  // callbacks it asks for while it runs for this page are remembered, and run before the next key or input.
  const idle = idleCatch(holder.ownerDocument.defaultView ?? window)
  const blockOf = (node: Node | null): string | null => {
    if (!isOwnNode(node)) return null
    const element = node instanceof Element ? node : (node?.parentElement ?? null)
    const block = element?.closest<HTMLElement>('.ce-block[data-id]')
    return block !== null && block !== undefined && redactor.contains(block) && isOwnNode(block) ? (block.dataset.id ?? null) : null
  }
  function trackRows(nodes: NodeList, ids: Set<string>): void {
    for (const node of nodes) {
      if (node instanceof HTMLElement && node.matches('.ce-block[data-id]') && node.dataset.id !== undefined) {
        ids.add(node.dataset.id)
      }
    }
  }

  const isAsideNode = (node: Node): boolean => {
    const el = node instanceof Element ? node : node.parentElement
    return el?.closest('[data-page-aside]') !== null && el?.closest('[data-page-aside]') !== undefined
  }
  /** Mark what these DOM records changed. */
  const absorb = (records: MutationRecord[]) => {
    for (const record of records) {
      if (isAsideNode(record.target)) continue
      if (redactor.contains(record.target) && !isOwnNode(record.target)) continue
      if (
        record.type === 'childList' &&
        record.addedNodes.length + record.removedNodes.length > 0 &&
        [...record.addedNodes, ...record.removedNodes].every(isAsideNode)
      ) {
        continue
      }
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
  // A field that holds its own text (a table cell, a caption) writes it through its view, not through the
  // DOM this binding watches. It says so (`page-hold-edit`, bubbling, carrying `{ pending, flush }`), so its
  // text is counted as an edit not yet written, is written after the usual pause, and is written when the page
  // is flushed (the page going, a save asked for).
  const held = new Set<HeldEdit>()
  function heldPending(): boolean {
    for (const source of held) {
      if (source.pending()) return true
      held.delete(source)
    }
    return false
  }
  // A field's write asks the page to flush first (the owner writes what is typed before a write of its own):
  // that flush must not ask the field again for the write it is making.
  let flushingHeld = false
  function flushHeld(final: boolean): void {
    if (flushingHeld) return
    flushingHeld = true
    try {
      writeHeld(final)
    } finally {
      flushingHeld = false
    }
  }
  function writeHeld(final: boolean): void {
    for (const source of [...held]) {
      if (source.whenLeft === true && !final) continue
      try {
        if (source.pending()) source.flush()
      } catch (error) {
        // A field that cannot write is not asked again until it says so (its next change).
        held.delete(source)
        report(error)
      }
      if (!source.pending()) held.delete(source)
    }
  }
  function scheduleObservedFlush(): void {
    if (destroyed || readOnly || toggling || composing) return
    if (dirty.size === 0 && pending.length === 0 && !heldPending()) return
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
    return pending.length > 0 || dirty.size > 0 || structureDirty || unplaced || heldPending()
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
    if (previous === undefined) {
      if (sliceSpec?.kind === 'blocks') {
        if (next !== undefined && session.doc.blocks[next] !== undefined) {
          const after = blockView(session.doc, next)
          return { parent: after.parent, placement: { at: 'before', block: next } }
        }
        const beforeFirst = sliceAllowed()?.beforeFirst ?? null
        if (
          beforeFirst !== null &&
          session.doc.blocks[beforeFirst] !== undefined &&
          !blockView(session.doc, beforeFirst).trashed
        ) {
          const before = blockView(session.doc, beforeFirst)
          return { parent: before.parent, placement: { at: 'after', block: beforeFirst } }
        }
      }
      return { parent: null, placement: { at: 'first' } }
    }
    // Under an open toggle is its body, whether or not it has children yet.
    if (open.has(previous) && isToggle(previous)) return { parent: previous, placement: { at: 'first' } }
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
    const tool = toolOf(blockView(session.doc, id), hosted)
    if (tool === 'pageUnknown' || kindTool(tool)) return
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
  function flush(all: boolean, final = false): void {
    session.as(writer, () => drain(all, final))
  }

  function drain(all: boolean, final: boolean): void {
    // A draw's own block deletes can move focus and trigger a host blur-flush mid-draw while Editor.js
    // holds a temporary replacement block and before wanted blocks are inserted; never commit mid-draw DOM.
    if (drawing) return
    if (!all && composing) return
    clearTimeout(observedFlush)
    if (!readOnly && !toggling) flushHeld(final)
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
      // Read once: a block that left the view (removed, folded) has no content to read, and asking Editor.js
      // for it logs a warning.
      const inView = editorOrder()
      const viewed = new Set(inView)
      for (const id of full ? inView : changed) {
        if (viewed.has(id)) syncContent(id)
        else dirty.delete(id)
      }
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
    // A closed toggle's body is out of the view, not removed.
    const visible = viewOrder()
    // An unresolved/empty slice shows 0 blocks; Editor.js's placeholder block in an empty editor is not the page's.
    if (sliceSpec !== undefined && visible.length === 0) return
    // A parked block takes everything nested in it, so a block the person removed that still holds blocks they
    // left (the selection ended inside it) hands those to its own place first, at its own depth, in their order.
    // Deepest and last first: a block that goes later in reading order is never the parent a block was handed to.
    let held: Map<string | null, string[]> | undefined
    const childrenOf = (): Map<string | null, string[]> => {
      if (held === undefined) {
        held = new Map()
        for (const [child] of outline(session.doc).ordered) {
          const parent = blockView(session.doc, child).parent
          held.set(parent, [...(held.get(parent) ?? []), child])
        }
      }
      return held
    }
    for (const id of [...visible].reverse()) {
      if (id === protectedAnchorId) continue
      if (removed.has(id) && !inEditor.has(id)) {
        localStep()
        const place = blockView(session.doc, id).parent
        const kept = (childrenOf().get(id) ?? []).filter((child) => inEditor.has(child))
        for (const child of kept) {
          session.moveBlock(child, place, { at: 'before', block: id })
          const siblings = (held!.get(place) ?? []).slice()
          siblings.splice(Math.max(0, siblings.indexOf(id)), 0, child)
          held!.set(place, siblings)
          held!.set(id, (held!.get(id) ?? []).filter((other) => other !== child))
        }
        session.trashBlock(id)
      }
    }
    // A slice's root is the slice: deleting it in the editor is refused. What Editor.js puts in its place
    // is not the page's, and the next draw puts the root back.
    if (
      sliceSpec?.kind !== 'blocks' &&
      protectedAnchorId !== null &&
      visible.includes(protectedAnchorId) &&
      !inEditor.has(protectedAnchorId)
    ) {
      return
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
        if (kindTool(block?.name ?? '')) {
          // A host kind's block exists only with its attributes, so only the owner inserts one
          // (`PageSession.insertBlock`); one Editor.js made on its own is not the page's.
          blocks.delete(index)
          order.splice(index, 1)
          index -= 1
          continue
        }
        const kind = kindForTool(block?.name ?? 'paragraph')
        const attrs: Record<string, unknown> | undefined = kind === 'heading' ? { level: DEFAULT_HEADING_LEVEL } : undefined
        const asked = placementAfter(previous, next)
        const { parent, placement, attrs: scoped } = scopePlace(session.doc, sliceSpec, kind, { ...asked, attrs })
        localStep()
        session.createBlock(id, { kind, ...(scoped !== undefined ? { attrs: scoped } : {}) }, parent, placement)
        // A toggle the person makes opens: its body is what they write next.
        if (kind === 'toggle') open.add(id)
        changed.add(id)
        pageOrder = null
      } else if (placed.has(id)) {
        if (sliceSpec?.kind !== 'blocks' && id === protectedAnchorId) continue
        pageOrder ??= viewOrder()
        const pageBefore = pageOrder[pageOrder.indexOf(id) - 1]
        if (pageBefore !== previous) {
          const { parent, placement } = scopePlace(session.doc, sliceSpec, blockView(session.doc, id).kind, placementAfter(previous, next))
          localStep()
          session.moveBlock(id, parent, placement)
          pageOrder = null
        }
      }
    }
  }

  // A draw's own deletes move Editor.js's focus, whose blur the host answers with a flush, which draws the page
  // again from inside the draw: from the order the outer draw read before it inserted, so a block it was about
  // to insert would be inserted twice. A draw asked for while one runs waits for it and runs after.
  let drawing = false
  let drawAgain: { changed: Set<string>; structure: boolean } | null = null

  /** Remote and undo changes: page -> DOM, touching only what changed. */
  function reconcile(changed: Set<string>, structure: boolean): void {
    if (drawing) {
      drawAgain = {
        changed: new Set([...(drawAgain?.changed ?? []), ...changed]),
        structure: structure || drawAgain?.structure === true,
      }
      return
    }
    drawing = true
    // What the person did before this change is theirs to flush; what this draws is not.
    absorb(observer.takeRecords())
    try {
      draw(changed, structure)
    } finally {
      observer.takeRecords()
      drawing = false
    }
    const next = drawAgain
    drawAgain = null
    if (next !== null) reconcile(next.changed, next.structure)
  }

  function draw(changed: Set<string>, structure: boolean): void {
    // Drawn from the page as it is now by the insert below: nothing left to redraw.
    const fresh = new Set<string>()
    if (structure) {
      const wanted = viewOrder()
      const keep = new Set(wanted)
      // Hidden now (trashed, or under a trashed parent): out of the view, still in the page.
      const order = editorOrder()
      for (let index = order.length - 1; index >= 0; index -= 1) {
        const id = order[index] as string
        // Removing Editor.js's last row synchronously creates a throwaway replacement block; keep the last
        // stale row until `wanted` rows are inserted below (the trailing cleanup removes it after), or keep
        // Editor.js's placeholder when `wanted` is empty.
        if (order.length === 1 && (wanted.length > 0 || !known(id))) break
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
          const { tool, data } = blockData(session, id, hosted)
          idle.during(() => blocks.insert(tool, data, undefined, index, false, false, id))
          showing(id, tool, data)
          fresh.add(id)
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
    // A closed toggle that stopped being one: its body comes back into the view.
    let unfolded = false
    for (const id of changed) {
      if (!shown.has(id) || !known(id) || fresh.has(id)) continue
      const block = blocks.getById(id)
      if (block === null) continue
      const { tool, data } = blockData(session, id, hosted)
      const site = siteOf(block.holder, block.name)
      const element = site?.element ?? null
      // What an attribute shows on the element itself: a redraw that changes it redraws the block.
      const sameShape =
        block.name === tool &&
        (tool !== 'header' || element?.dataset.level === String(data.level)) &&
        (tool !== 'pageCode' || (element?.dataset.language ?? null) === (data.language ?? null)) &&
        (tool !== 'pageList' || element?.dataset.style === data.style) &&
        (tool !== 'pageCallout' || element?.dataset.tone === data.tone)
      if (block.name !== tool) {
        // A block that becomes a toggle here opens: its children stay in view.
        if (tool === 'pageToggle') open.add(id)
        else if (block.name === 'pageToggle' && !open.has(id)) unfolded = true
        // A kind change: `update` keeps a block's tool, so the block is replaced in place under its own id.
        const at = editorOrder().indexOf(id)
        // Editor.js moves its current block along as if a block had been inserted, though a replacement shifts
        // nothing. That is put right where it matters: before a structural key (`nameCurrentBlock`).
        idle.during(() => blocks.insert(tool, data, undefined, at, false, true, id))
        showing(id, tool, data)
        retire(block)
        continue
      }
      if (tool === 'pageDivider') continue
      if (kindTool(tool)) {
        // The tool's own write is what it shows; anything else is drawn unless the page still matches. A
        // redraw already running drew an older page: it is asked for one more.
        if (id === writing) showing(id, tool, data)
        if (kindShown.get(id) === JSON.stringify(data) && !redrawing.has(id)) continue
      }
      if (!sameShape || element === null) {
        redraw(id)
        continue
      }
      if (site?.surface) paintSurface(site.surface, id, tool)
      else patchInPlace(element, (itemsTool(tool) ? data.html : data.text) as string, id, tool)
    }
    if (unfolded) draw(new Set(), true)
  }

  /**
   * Redraw a block from the page with Editor.js's `update`, which resolves later and swaps the block's
   * instance. A second `update` of the same block before the first resolves finds no block at the index it
   * read, so one redraw runs at a time per block; a change while one runs asks for one more, drawn from the
   * page as it is then.
   */
  const redrawing = new Map<string, { again: boolean }>()
  // What to do once the redraws that follow an undo or redo are over (put the caret back).
  let afterRedraws: (() => void) | null = null
  function redraw(id: string): void {
    const running = redrawing.get(id)
    if (running !== undefined) {
      running.again = true
      return
    }
    const state = { again: false }
    redrawing.set(id, state)
    const run = (): void => {
      const block = blocks.getById(id)
      if (block === null || !known(id)) {
        redrawing.delete(id)
        return
      }
      const { tool, data } = blockData(session, id, hosted)
      showing(id, tool, data)
      blocks
        .update(id, data)
        .then(() => retire(block), report)
        .finally(() => {
          if (!state.again) {
            redrawing.delete(id)
            if (redrawing.size === 0 && afterRedraws !== null && !destroyed) {
              const regain = afterRedraws
              afterRedraws = null
              regain()
            }
            return
          }
          state.again = false
          run()
        })
    }
    run()
  }

  /**
   * Editor.js destroys a tool instance when its block is deleted, not when `insert(..., replace)` or
   * `update` puts a new instance in its place (2.31.7 `Blocks.replace` swaps the holder only). The binding
   * replaces blocks itself, so it calls the replaced instance's `destroy` (a tool releasing its editor or
   * listeners). Editor.js's own bookkeeping for that block is not reachable through its API.
   */
  /**
   * Where a caret before a checklist item's box, or inside it, really is: the start of the item's text. The box
   * is not text, but the browser gives a caret positions before it, inside it and after it, and the item's text
   * starts at the last of them, so Home, a click left of the text and a move into the item from above or below
   * rest at a place that is neither the start of the text nor a place the keys leave in one press (the first
   * two presses of the right arrow did nothing). Null when the point is not before the text of a checklist item.
   */
  function pastBox(node: Node, offset: number): { node: Node; offset: number } | null {
    const element = node instanceof Element ? node : node.parentElement
    const item = element?.closest<HTMLElement>('li')
    if (item === null || item === undefined || !redactor.contains(item)) return null
    if (item.parentElement?.classList.contains('page-checklist') !== true) return null
    const children = [...item.childNodes]
    const box = children.find((child) => child instanceof Element && child.classList.contains('page-check'))
    if (box === undefined) return null
    const at = children.indexOf(box)
    if (!box.contains(node) && !(node === item && offset <= at + 1)) return null
    const walker = holder.ownerDocument.createTreeWalker(item, 4 /* SHOW_TEXT */)
    walker.currentNode = box
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      if (!box.contains(text) && (text.nodeValue?.length ?? 0) > 0) return { node: text, offset: 0 }
    }
    return { node: item, offset: at + 1 }
  }
  const onSelectionChange = (): void => {
    if (readOnly || composing || destroyed) return
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const focus = selection?.focusNode ?? null
    if (selection === null || anchor === null || focus === null) return
    if (!isOwnNode(anchor) && !isOwnNode(focus)) return
    const from = pastBox(anchor, selection.anchorOffset)
    const to = pastBox(focus, selection.focusOffset)
    const start = { node: from?.node ?? anchor, offset: from?.offset ?? selection.anchorOffset }
    const end = { node: to?.node ?? focus, offset: to?.offset ?? selection.focusOffset }
    // Already where the text starts (an empty item's caret is after its box), or being moved here now.
    if (normalizing || (start.node === anchor && start.offset === selection.anchorOffset && end.node === focus && end.offset === selection.focusOffset)) return
    normalizing = true
    try {
      selection.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
    } finally {
      normalizing = false
    }
  }
  let normalizing = false
  holder.ownerDocument.addEventListener('selectionchange', onSelectionChange)

  /**
   * The left arrow at the start of a checklist item's text: the end of the item before it (or of the block before
   * the list), where the browser would go into the box, which the caret does not rest in. With Shift it takes
   * the selection there. True when it did.
   */
  function leftOutOfItem(extend: boolean): boolean {
    const selection = holder.ownerDocument.getSelection()
    const focus = selection?.focusNode ?? null
    if (selection === null || focus === null || (!extend && !selection.isCollapsed)) return false
    const element = focus instanceof Element ? focus : focus.parentElement
    const item = element?.closest<HTMLElement>('li')
    if (item === null || item === undefined || !redactor.contains(item)) return false
    if (item.parentElement?.classList.contains('page-checklist') !== true) return false
    if (offsetAtPoint(item, 'paragraph', focus, selection.focusOffset) !== 0) return false
    const previous = item.previousElementSibling
    if (previous instanceof HTMLElement && previous.tagName === 'LI') {
      const anchor = { node: selection.anchorNode as Node, offset: selection.anchorOffset }
      placeCaret(previous, fromElement(previous).text.length, 'paragraph')
      if (extend && selection.focusNode !== null) {
        selection.setBaseAndExtent(anchor.node, anchor.offset, selection.focusNode, selection.focusOffset)
      }
      return true
    }
    // The first item: the end of the block before the list, when there is one.
    if (!extend) {
      const id = blockOf(item)
      if (id !== null && editorOrder().indexOf(id) > 0) editor.caret?.setToPreviousBlock?.('end')
    }
    return true
  }

  /**
   * A checklist item's check box is not text and belongs at the start of its item. Chromium puts a caret in an
   * empty item before the box (the same visible place as after it), so what is typed, pasted or dictated
   * there lands before the box, and Enter after it makes two items. The text before the box is the item's:
   * the box goes back to the front, and the caret stays where it was in the text.
   */
  function boxFirst(): void {
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null)
    const item = element?.closest<HTMLElement>('li')
    if (selection === null || item === null || item === undefined || !redactor.contains(item)) return
    if (item.parentElement?.classList.contains('page-checklist') !== true) return
    const box = item.querySelector<HTMLElement>(':scope > .page-check')
    if (box === null) return
    if (box !== item.firstChild) {
      const at = caretOffset(item, 'paragraph')
      item.prepend(box)
      if (at !== null) placeCaret(item, at, 'paragraph')
      return
    }
    // A caret at the very start is before the box; Enter there makes line breaks inside the item instead of
    // an item. At the start of the item's text it is the same place, and the browser splits there.
    if (selection.isCollapsed && selection.anchorNode === item && selection.anchorOffset === 0 && box.nextSibling?.nodeType === 3) {
      placeCaret(item, 0, 'paragraph')
    }
  }

  /**
   * Backspace at the start of a checklist item, or Delete at its end, joins it with its neighbour: the item
   * keeps the first one's box. The browser's own join runs into the box, which it treats as a character to delete.
   * True when it joined, 'edge' at the first start or the last end: the key is then done either way.
   */
  function joinItems(key: string): boolean | 'edge' {
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null)
    const item = element?.closest<HTMLElement>('li')
    if (selection === null || !selection.isCollapsed || item === null || item === undefined || !redactor.contains(item)) return false
    if (item.parentElement?.classList.contains('page-checklist') !== true) return false
    const at = caretOffset(item, 'paragraph')
    if (at === null) return false
    const length = fromElement(item).text.length
    if (key === 'Backspace' ? at !== 0 : at !== length) return false
    const sibling = key === 'Backspace' ? item.previousElementSibling : item.nextElementSibling
    // Nothing to join at the first item's start or the last one's end. The key is neither the browser's (it
    // would delete the box) nor Editor.js's: its input for the item is the `<li>`, its caret goes to the first
    // leaf of that input, and in a checklist that leaf is the box.
    if (!(sibling instanceof HTMLElement) || sibling.tagName !== 'LI') return 'edge'
    const [first, second] = key === 'Backspace' ? [sibling, item] : [item, sibling]
    const joinAt = fromElement(first).text.length
    const placeholder = (node: ChildNode | null) => node?.nodeType === 1 && (node as Element).tagName === 'BR'
    if (placeholder(first.lastChild)) first.lastChild?.remove()
    for (const node of [...second.childNodes]) {
      if (node instanceof Element && node.classList.contains('page-check')) continue
      if (placeholder(node) && node.nextSibling === null && fromElement(second).text === '') continue
      first.append(node)
    }
    second.remove()
    if (fromElement(first).text === '') first.append(first.ownerDocument.createElement('br'))
    placeCaret(first, joinAt, 'paragraph')
    return true
  }


  /**
   * Enter on an empty item leaves the list, and so does Backspace in an empty first item: the item becomes a paragraph
   * (after the list at its end, between two lists in its middle, before it at its start; the block's own kind
   * when it was the only one). One undo step; the text after the item keeps its marks and flags. True when it did.
   */
  function leaveList(key: string): boolean {
    const capabilities = options.capabilities
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null)
    const item = element?.closest<HTMLElement>('li')
    if (capabilities === undefined || selection === null || !selection.isCollapsed || item === null || item === undefined) return false
    if (!redactor.contains(item) || fromElement(item).text !== '') return false
    const id = blockOf(item)
    if (id === null || !known(id)) return false
    const view0 = blockView(session.doc, id)
    if (view0.kind !== 'list' && view0.kind !== 'checklist') return false
    const lines = [...(item.parentElement?.children ?? [])].filter((child) => child.tagName === 'LI')
    const at = lines.indexOf(item)
    if (at < 0 || (key === 'Backspace' && at !== 0)) return false
    flush(true)
    const view = blockView(session.doc, id)
    const items = view.text.split('\n')
    if (items.length !== lines.length || items[at] !== '') return false
    const flags = view.kind === 'checklist' ? checkedFlags(view) : null
    const start = items.slice(0, at).join('\n').length + (at > 0 ? 1 : 0)
    const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
    const paragraph = newId()
    try {
      localStep()
      session.as(writer, () =>
        session.batch('leave list', (s) => {
          if (items.length === 1) {
            s.changeKind(id, 'paragraph', capabilities)
          } else if (at === 0) {
            // The empty first item goes, a paragraph stands before what is left.
            s.deleteText(id, 0, 1)
            if (flags !== null) s.setChecked(id, flags.slice(1))
            const { parent, placement } = scopePlace(s.doc, sliceSpec, 'paragraph', { parent: view.parent, placement: { at: 'before', block: id } })
            s.createBlock(paragraph, { kind: 'paragraph' }, parent, placement)
          } else {
            if (at < items.length - 1) {
              // What follows the item is a list of its own, after the paragraph.
              s.splitBlock(id, start + 1, newId(), capabilities, { kind: view.kind, attrs: view.kind === 'list' ? { style: view.attrs.style } : {} })
            }
            // The empty item and the line break before it go.
            const length = s.doc.blocks[id] === undefined ? 0 : blockView(s.doc, id).text.length
            const from = start - 1
            s.deleteText(id, from, Math.min(length, start + (at < items.length - 1 ? 1 : 0)) - from)
            if (flags !== null) s.setChecked(id, flags.slice(0, at))
            const { parent, placement } = scopePlace(s.doc, sliceSpec, 'paragraph', { parent: view.parent, placement: { at: 'after', block: id } })
            s.createBlock(paragraph, { kind: 'paragraph' }, parent, placement)
          }
        }),
      )
    } catch (error) {
      report(error)
      return false
    }
    const focusId = items.length === 1 ? id : paragraph
    const place = () => {
      const block = blocks.getById(focusId)
      const site = block === null ? null : siteOf(block.holder, 'paragraph')
      if (site === null) return false
      placeCaret(site.element, 0, 'paragraph')
      return true
    }
    if (!place()) setTimeout(place, 0)
    return true
  }

  /**
   * Editor.js treats each `<li>` of a list as an input of its own and keeps one as the block's current input, which it
   * learns from the mutation of the block and a debounced selectionchange: a click into another item changes neither before
   * the next key. Backspace, Delete and the arrows then ask "is the caret at the edge of the current input" of an item
   * the caret is not in: a range that runs backwards reads as empty, so Backspace in the first item was taken for a
   * Backspace at its start and went nowhere. Before such a key the block is told it changed (its own way of
   * learning where the caret is: it drops its inputs and takes the one the selection is in).
   */
  function nameCurrentInput(): void {
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const id = blockOf(anchor)
    if (id === null || !known(id) || !itemsTool(toolOf(blockView(session.doc, id), hosted))) return
    blocks.getById(id)?.dispatchChange?.()
  }

  /**
   * Editor.js answers Enter, Backspace, Delete and Tab for its "current block", and learns which that is from
   * a selectionchange listener it debounces by 180 ms, which fast typing keeps from ever running. A key that
   * finds none, or the wrong one, falls through to the browser, which makes its own paragraph or line break
   * in the block where the page does not look. So before such a key is handled, the current block is made
   * the one the live selection is in, here and nowhere else. A selection outside every block, or a
   * composition in progress (moving the selection would end it), is left as it is.
   */
  function nameCurrentBlock(): void {
    if (editor.caret === undefined) return
    const selection = holder.ownerDocument.getSelection()
    const anchor = selection?.anchorNode ?? null
    const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null)
    const row = element?.closest<HTMLElement>('.ce-block[data-id]')
    if (selection === null || row === null || row === undefined || !redactor.contains(row)) return
    let at = Array.prototype.indexOf.call(redactor.children, row) as number
    if (at < 0) at = editorOrder().indexOf(row.dataset.id ?? '')
    if (at < 0 || blocks.getCurrentBlockIndex() === at) return
    // Editor.js's own way to name a block moves the caret to its start: the person's selection goes back.
    const range = selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null
    editor.caret.setToBlock(at)
    if (range !== null) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }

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

  // Before a key or an input is handled, what Editor.js left for idle (the key listeners of the blocks it has
  // made since) is run; and while an event is dispatched to this page, what Editor.js asks for in turn is
  // remembered. These listeners come before every other, so they see the event first.
  const stretches = new Map<Event, symbol>()
  const endStretch = (event: Event) => {
    const token = stretches.get(event)
    if (token === undefined) return
    stretches.delete(event)
    idle.end(token)
  }
  const beginStretch = (event: Event) => {
    if (readOnly || destroyed || !isOwnNode(event.target)) return
    if (event.type === 'keydown' || event.type === 'beforeinput') idle.runNow()
    // A character typed makes no block: the keys that can (Enter, Tab, a shortcut) open a stretch, and so does
    // every other kind of event on the list.
    if (event instanceof KeyboardEvent && !STRUCTURAL_KEYS.has(event.key) && !event.ctrlKey && !event.metaKey) return
    stretches.set(event, idle.begin())
    // The redactor's own listener ends it; this is for an event that stops before it gets there.
    setTimeout(() => endStretch(event), 0)
  }
  for (const type of STRETCH_EVENTS) {
    holder.addEventListener(type, beginStretch, true)
    redactor.addEventListener(type, endStretch)
  }

  // Undo and redo are the page's: a person's undo reverts that person's edits, never an agent's.
  // In a single-block `#^blockId` slice (for a non-toggle block), Enter writes a newline inside `blockId`
  // rather than letting Editor.js split into an unreferenced sibling block that would vanish on reload.
  const onKey = (event: KeyboardEvent) => {
    if (readOnly || !isOwnNode(event.target)) return
    // The caret was left before a checklist item's box by the key before this one, and `selectionchange` has not
    // moved it yet: the key moves from where the text starts, as it would a moment later.
    if ((event.key === 'Home' || event.key === 'End' || ARROW_KEYS.has(event.key)) && !event.isComposing) onSelectionChange()
    if ((ARROW_KEYS.has(event.key) || STRUCTURAL_KEYS.has(event.key)) && !event.isComposing && event.keyCode !== 229) nameCurrentInput()
    if (STRUCTURAL_KEYS.has(event.key) && !event.isComposing && event.keyCode !== 229) {
      boxFirst()
      nameCurrentBlock()
      const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
      if ((event.key === 'Enter' || event.key === 'Backspace') && plain && leaveList(event.key)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const joined = (event.key === 'Backspace' || event.key === 'Delete') && plain ? joinItems(event.key) : false
      if (joined !== false) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }
    const mod = event.metaKey || event.ctrlKey
    // Shift with Up or Down extends the selection, in the text of one block, as the browser does; Editor.js takes it to
    // select the whole block when it thinks the caret is at the block's edge, which it does for a selection in a list
    // item that holds a mark. It is left to the browser unless the selection's end really is at the edge.
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.shiftKey && !mod && !event.altKey && !event.isComposing) {
      const selection = holder.ownerDocument.getSelection()
      const focus = selection?.focusNode ?? null
      const id = blockOf(focus)
      if (selection !== null && focus !== null && id !== null && known(id)) {
        const tool = toolOf(blockView(session.doc, id), hosted)
        const holderOf = blocks.getById(id)?.holder
        const site = holderOf === undefined || kindTool(tool) ? null : siteOf(holderOf, tool)
        if (site !== null && site.surface === null && site.element.contains(focus)) {
          const at = offsetAtPoint(site.element, tool, focus, selection.focusOffset)
          const edge = event.key === 'ArrowDown' ? readText(tool, site.element).text.length : 0
          if (event.key === 'ArrowDown' ? at < edge : at > edge) event.stopPropagation()
        }
      }
    }
    if (
      sliceSpec?.kind === 'block' &&
      !isToggle(sliceSpec.blockId) &&
      event.key === 'Enter' &&
      !mod &&
      !event.altKey &&
      !event.isComposing
    ) {
      const targetBlock = blockOf(event.target as Node | null)
      if (targetBlock === sliceSpec.blockId && known(targetBlock)) {
        const tool = toolOf(blockView(session.doc, targetBlock), hosted)
        if (
          !literalTool(tool) &&
          !itemsTool(tool) &&
          !kindTool(tool) &&
          tool !== 'pageUnknown' &&
          tool !== 'pageDivider'
        ) {
          const holderOf = blocks.getById(targetBlock)?.holder
          const site = holderOf === undefined ? null : siteOf(holderOf, tool)
          if (site !== null && site.surface === null) {
            event.preventDefault()
            event.stopPropagation()
            flush(true)
            const range = selectionOffsets(site.element, tool)
            const size = blockView(session.doc, targetBlock).text.length
            const start = range?.start ?? size
            const end = range?.end ?? start
            localStep()
            session.as(writer, () =>
              session.batch(
                'insert line break',
                (s) => {
                  if (end > start) s.deleteText(targetBlock, start, end - start)
                  s.insertText(targetBlock, start, '\n')
                },
                { joinPrevious: true, keepOpen: true },
              ),
            )
            placeCaret(site.element, start + 1, tool)
            return
          }
        }
      }
    }
    if (event.key === 'ArrowLeft' && !mod && !event.altKey && !event.isComposing && leftOutOfItem(event.shiftKey)) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const step = historyKey(event)
    if (step === null) return
    event.preventDefault()
    event.stopPropagation()
    stepHistory(step)
  }
  holder.addEventListener('keydown', onKey, true)
  // Undo and redo are the page's when the focus is on nothing or on the page's own controls: a button a menu left
  // the focus on has no undo of its own, so the browser would undo what it typed in an editor (its stack knows
  // nothing of the page's steps, and what it undoes the page then takes for the person's own edit). Anything else
  // that has the focus has the key first (a canvas, a table of records, a code editor, a text field), and the page
  // answers only a key nobody took, in the bubbling phase, and only as the view last worked in.
  const view = { holder, step: stepHistory }
  /** The page's own: nothing focused, its pane, its menus and popovers (they are drawn apart from it), its toolbar. */
  const isOwn = (target: EventTarget | null): boolean => {
    const element = target instanceof Element ? target : (target instanceof Node ? target.parentElement : null)
    if (element === null) return true
    if (element === holder.ownerDocument.body || element === holder.ownerDocument.documentElement) return true
    if (holder.contains(element)) return isOwnNode(element)
    if (pane.contains(element)) {
      const nearestEngine = element.closest('[data-note-engine]')
      if (nearestEngine !== null && nearestEngine !== pane && pane.contains(nearestEngine)) return false
      return true
    }
    return element.closest('[data-editorcn-chrome], [role="toolbar"][aria-label="Notes tools"]') !== null
  }
  const onDocumentKey = (event: KeyboardEvent) => {
    if (readOnly || destroyed || active !== view || event.defaultPrevented || event.isComposing) return
    if (event.target instanceof Node && isOwnNode(event.target)) return
    const step = historyKey(event)
    if (step === null || !isOwn(event.target) || ownsHistory(event.target) || holder.closest('[inert]') !== null || holder.getClientRects().length === 0) return
    event.preventDefault()
    event.stopPropagation()
    stepHistory(step)
  }
  const doc = holder.ownerDocument
  doc.addEventListener('keydown', onDocumentKey)
  // Working elsewhere (a click on a canvas, a record, another surface) ends being the view last worked in.
  const onElsewhere = (event: Event) => {
    if (active === view && !isOwn(event.target)) active = null
  }
  doc.addEventListener('pointerdown', onElsewhere, true)
  doc.addEventListener('focusin', onElsewhere, true)
  // The browser's own history input, from a menu, a context menu or a shake: never its own stack's step; the page's
  // step when the person is in this page, and nothing when they are working elsewhere.
  const onHistoryInput = (event: InputEvent) => {
    if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return
    if (!isOwnNode(event.target)) return
    event.preventDefault()
    event.stopPropagation()
    if (!readOnly && (active === view || isOwnNode(holder.ownerDocument.activeElement))) {
      stepHistory(event.inputType === 'historyRedo' ? 'redo' : 'undo')
    }
  }
  holder.addEventListener('beforeinput', onHistoryInput, true)
  const markActive = (event: Event) => {
    if (isOwnNode(event.target)) active = view
  }
  holder.addEventListener('focusin', markActive, true)
  holder.addEventListener('pointerdown', markActive, true)
  function focusAnyBlock(preferred?: ReadonlySet<string>): void {
    const order = editorOrder()
    if (preferred !== undefined && preferred.size > 0) {
      for (const id of order) {
        if (preferred.has(id) && known(id) && setCaretAt(id, blockView(session.doc, id).text.length)) return
      }
    }
    for (const id of order) {
      if (known(id) && setCaretAt(id, blockView(session.doc, id).text.length)) return
    }
    const editable = redactor.querySelector<HTMLElement>(
      '[contenteditable="true"]:not([data-page-aside], [data-page-aside] *), input, textarea',
    )
    if (editable !== null) {
      editable.focus({ preventScroll: true })
      if (editable.isContentEditable) placeCaret(editable, 0, 'paragraph')
      return
    }
    if (order.length > 0) editor.caret?.setToBlock(0)
  }
  function stepHistory(step: 'undo' | 'redo'): void {
    if (step === 'undo') {
      // Allow an in-flight async page action (such as Convert to task) to treat immediate Cmd+Z as cancelling
      // itself instead of undoing the person's prior typing.
      const beforeUndo = new CustomEvent('page-before-undo', { cancelable: true, bubbles: true })
      if (!holder.dispatchEvent(beforeUndo)) {
        const focused = holder.ownerDocument.activeElement
        if (focused === null || focused === holder.ownerDocument.body) focusAnyBlock()
        return
      }
    }
    flush(true)
    const refusal = stepRefusal(sliceSpec, step === 'redo' ? session.redoWriters() : session.undoWriters())
    if (refusal !== null) {
      options.onRefuse?.(refusal)
      return
    }
    const was = caretIn()
    const activeEl = holder.ownerDocument.activeElement
    const from = blockOf(activeEl) ?? blockOf(holder.ownerDocument.getSelection()?.anchorNode ?? null)
    // The person was typing in a kind view's own field (a table cell, a caption): the view gives that field's focus back.
    const inField = activeEl instanceof HTMLInputElement || activeEl instanceof HTMLTextAreaElement
    let touched: Set<string> = new Set()
    const stopCapture = session.onChange((change: PageChange) => {
      if (change.origin === step) touched = change.blocks
    })
    try {
      if (step === 'redo') session.redo()
      else session.undo()
    } finally {
      stopCapture()
    }
    // The redraw can take the caret with it (a block drawn again for its kind, a table drawn again, or a block
    // removed when reaching the start of history): it goes back to the text it was in, or to a surviving block
    // in the editor so focus never drops to document.body. A redraw that is still running (`update` resolves
    // later) is waited for.
    const regain = (): void => {
      const focused = holder.ownerDocument.activeElement
      const kept =
        focused instanceof HTMLElement &&
        isOwnNode(focused) &&
        (focused.isContentEditable || focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)
      if (kept) return
      if (was !== null && setCaretAt(was.block, was.index)) return
      const at = from === null || !known(from) ? -1 : editorOrder().indexOf(from)
      if (at >= 0) {
        if (inField && kindTool(toolOf(blockView(session.doc, from as string), hosted))) {
          // A kind view's own field (a table cell, a caption) is given the focus back by the view itself, where it was
          // in its text; the block's first field at its start would be taken for that and leave the caret at the wrong
          // end. Only if nothing has taken the focus a moment later does the block's first field.
          setTimeout(() => {
            const now = holder.ownerDocument.activeElement
            if (destroyed || (now !== null && now !== holder.ownerDocument.body)) return
            const index = editorOrder().indexOf(from as string)
            if (index >= 0) editor.caret?.setToBlock(index)
          }, 700)
          return
        }
        if (editor.caret?.setToBlock(at)) return
      }
      focusAnyBlock(touched)
    }
    regain()
    afterRedraws = redrawing.size > 0 ? regain : null
  }
  // A paragraph the browser is about to make by itself (a dictation, an autocorrect, an Android keyboard that
  // sends no Enter key) is Enter after all: Editor.js is given the Enter it would have had, and when it takes
  // it (splits the block) the browser's paragraph is not made. When nothing takes it, the browser's
  // paragraph is left to be read: a `<div>` or `<br>` in a block is a line break on the page (`fromElement`).
  const onBeforeInput = (event: InputEvent) => {
    if (readOnly || event.defaultPrevented || event.inputType !== 'insertParagraph' || event.isComposing) return
    const target = event.target instanceof Node ? event.target : null
    if (blockOf(target) === null) return
    const element = target instanceof Element ? target : (target?.parentElement ?? null)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })
    element?.dispatchEvent(enter)
    if (enter.defaultPrevented) event.preventDefault()
  }
  holder.addEventListener('beforeinput', onBeforeInput, true)
  // After what was typed, pasted or dictated: the check box goes back before the text it was typed past.
  const onInput = (event: Event) => {
    if (readOnly || (event as InputEvent).isComposing || composing || !isOwnNode(event.target)) return
    boxFirst()
    // A space the browser typed as non-breaking is an ordinary one as soon as a letter follows it.
    const host = event.target instanceof Element ? event.target.closest<HTMLElement>('[contenteditable="true"]') : null
    const id = host === null ? null : blockOf(host)
    if (host === null || id === null || !known(id)) return
    const tool = toolOf(blockView(session.doc, id), hosted)
    if (tool !== 'pageUnknown' && !literalTool(tool) && !kindTool(tool)) settleSpaces(host)
  }
  holder.addEventListener('input', onInput)
  // A checklist box is a discrete action: written now, not on the next reported edit.
  const onCheck = (event: Event) => {
    if (isOwnNode(event.target)) flush(true)
  }
  holder.addEventListener('page-check', onCheck)
  const onHold = (event: Event) => {
    if (!isOwnNode(event.target)) return
    held.add((event as CustomEvent<HeldEdit>).detail)
    scheduleObservedFlush()
  }
  holder.addEventListener('page-hold-edit', onHold)
  // The editor (its controller) is about to ask the page's owner for something that reads the page: what the
  // editor holds is written first, so the owner sees the page as the person does.
  const onSync = (event: Event) => {
    if (!readOnly && isOwnNode(event.target)) flush(true)
  }
  holder.addEventListener('editorcn-sync', onSync)
  /** Open or close a toggle in this view: its body joins or leaves the view, drawn from the page. */
  const setOpen = (id: string, shown: boolean) => {
    if (open.has(id) === shown || !known(id) || !isToggle(id)) return
    // The person's unwritten edits go to the page before the view changes under them.
    if (!readOnly && pendingEdits()) flush(true)
    if (shown) open.add(id)
    else open.delete(id)
    const block = editorOrder().includes(id) ? blocks.getById(id) : null
    if (block !== null) showToggleOpen(block.holder, shown)
    reconcile(new Set(), true)
    options.onToggle?.(id, shown)
  }
  // A toggle's button is a viewer's action, in read-only mode too.
  const onToggleEvent = (event: Event) => {
    const id = blockOf(event.target as Node | null)
    if (id !== null) setOpen(id, !open.has(id))
  }
  holder.addEventListener('page-toggle', onToggleEvent)
  // A callout's tone is an attribute, written as one undo step; the tool already shows it.
  const onTone = (event: Event) => {
    const id = blockOf(event.target as Node | null)
    if (id === null || readOnly || options.capabilities === undefined) return
    try {
      flush(true)
      const capabilities = options.capabilities
      session.as(writer, () => session.setAttrs(id, { tone: (event as CustomEvent<string>).detail }, capabilities))
    } catch (error) {
      report(error)
    }
  }
  holder.addEventListener('page-tone', onTone)

  const startComposition = (event: Event) => {
    if (!isOwnNode(event.target)) return
    composing = true
    clearTimeout(observedFlush)
  }
  const endComposition = (event: Event) => {
    if (!isOwnNode(event.target)) return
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
    doc.removeEventListener('keydown', onDocumentKey)
    doc.removeEventListener('pointerdown', onElsewhere, true)
    doc.removeEventListener('focusin', onElsewhere, true)
    doc.removeEventListener('selectionchange', onSelectionChange)
    holder.removeEventListener('beforeinput', onHistoryInput, true)
    holder.removeEventListener('focusin', markActive, true)
    holder.removeEventListener('pointerdown', markActive, true)
    if (active === view) active = null
    holder.removeEventListener('beforeinput', onBeforeInput, true)
    holder.removeEventListener('input', onInput)
    holder.removeEventListener('page-check', onCheck)
    holder.removeEventListener('page-hold-edit', onHold)
    holder.removeEventListener('editorcn-sync', onSync)
    held.clear()
    holder.removeEventListener('page-toggle', onToggleEvent)
    holder.removeEventListener('page-tone', onTone)
    holder.removeEventListener('compositionstart', startComposition)
    holder.removeEventListener('compositionend', endComposition)
    unsubscribe()
    unsubscribeBeforeRemote()
    for (const type of STRETCH_EVENTS) {
      holder.removeEventListener(type, beginStretch, true)
      redactor.removeEventListener(type, endStretch)
    }
    for (const event of [...stretches.keys()]) endStretch(event)
    idle.clear()
    editor.destroy()
  }

  try {
    // The session can receive changes while Editor.js draws the initial snapshot.
    // Catch up before enabling editing so a flush never interprets missing rows
    // from that snapshot as blocks the person deleted.
    if (session.doc !== initialDoc) {
      const visible = viewOrder()
      if (initial.length > 0 || visible.length > 0) {
        reconcile(new Set(visible), true)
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

  function caretIn(): { block: string; index: number } | null {
    const selection = holder.ownerDocument.getSelection()
    if (selection === null || selection.rangeCount === 0) return null
    const block = blockOf(selection.getRangeAt(0).startContainer)
    if (block === null || !known(block)) return null
    const holderOf = blocks.getById(block)?.holder
    const tool = toolOf(blockView(session.doc, block), hosted)
    const site = holderOf === undefined ? null : siteOf(holderOf, tool)
    if (site === null) return null
    const index = site.surface !== null ? (site.surface.caret?.() ?? null) : caretOffset(site.element, tool)
    return index === null ? null : { block, index }
  }
  function setCaretAt(block: string, index: number): boolean {
    // Asked for an id it does not hold, Editor.js logs a warning: the view's own order is read first.
    if (!known(block) || !editorOrder().includes(block)) return false
    const holderOf = blocks.getById(block)?.holder
    const tool = toolOf(blockView(session.doc, block), hosted)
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
  }

  return {
    editor,
    flush: (flushOptions) => flush(true, flushOptions?.final === true),
    flushStats: () => ({ ...stats }),
    hasPendingEdits: pendingEdits,
    batch<T>(label: string, fn: (session: PageSession) => T, options?: { joinPrevious?: boolean; keepOpen?: boolean }): T {
      flush(true)
      return session.as(writer, () => session.batch(label, fn, options))
    },
    writeAttrs(id, attrs, capabilities) {
      // `writing` covers a change drawn during the write; a change delivered later (inside a `batch`, which
      // emits at its end) finds the snapshot taken here from the page the write left.
      writing = id
      try {
        session.as(writer, () => session.setAttrs(id, attrs, capabilities))
      } finally {
        writing = null
      }
      const { tool, data } = blockData(session, id, hosted)
      showing(id, tool, data)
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
    caret: caretIn,
    setCaret: setCaretAt,
    isOpen,
    setOpen,
    destroy,
  }
}

/** Measure UTF-16 offset from the start of `element` to `(container, nodeOffset)`. */
function offsetAtPoint(element: HTMLElement, tool: string, container: Node, nodeOffset: number): number {
  const doc = element.ownerDocument
  const probe = doc.createRange()
  probe.selectNodeContents(element)
  probe.setEnd(container, nodeOffset)
  const fragment = probe.cloneContents()
  const holder = doc.createElement('div')
  holder.append(fragment)
  // A sentinel comment prevents `fromElement` from mistaking a real `<br>` right before the caret for
  // Editor.js's trailing placeholder `<br>`, while adding 0 text characters.
  holder.append(doc.createComment('caret'))
  const total = readText(tool, element).text.length
  return Math.min(total, readText(tool, holder).text.length)
}

/** Selection `[start, end]` in `element`'s text, or null when selection is outside `element`. */
function selectionOffsets(element: HTMLElement, tool: string): { start: number; end: number } | null {
  const selection = element.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null
  const start = offsetAtPoint(element, tool, range.startContainer, range.startOffset)
  const end = range.collapsed ? start : offsetAtPoint(element, tool, range.endContainer, range.endOffset)
  return { start: Math.min(start, end), end: Math.max(start, end) }
}

/** The caret's offset in `element`'s text, in the units its reader counts, or null when it is elsewhere. */
function caretOffset(element: HTMLElement, tool: string): number | null {
  const selection = element.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer)) return null
  return offsetAtPoint(element, tool, range.startContainer, range.startOffset)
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
  // Walk both text nodes and `<br>` line breaks (`SHOW_ELEMENT | SHOW_TEXT` = 5) so offsets past `\n` land accurately.
  const walker = doc.createTreeWalker(element, 5 /* SHOW_ELEMENT | SHOW_TEXT */)
  let node = walker.nextNode()
  while (node !== null) {
    if (node.nodeType === 3) {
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
    } else if (node.nodeType === 1 && (node as Element).tagName === 'BR') {
      const countsAsNewline = node.nextSibling !== null || node.parentNode !== element
      if (countsAsNewline) {
        if (remaining === 0) {
          const range = doc.createRange()
          range.setStartBefore(node)
          range.collapse(true)
          const selection = doc.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          return
        }
        remaining -= 1
        if (remaining === 0) {
          const range = doc.createRange()
          range.setStartAfter(node)
          range.collapse(true)
          const selection = doc.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          return
        }
      }
    }
    node = walker.nextNode()
  }
  const range = doc.createRange()
  range.selectNodeContents(element)
  range.collapse(false)
  const selection = doc.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}
