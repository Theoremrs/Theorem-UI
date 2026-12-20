// SOURCING: `@automerge/automerge` 3.5.0-nteract.1 (`getHeads`, `hasHeads`); the page reads of `page.ts`
// (`outline`, `blockView`, `marksOf`) and the head cursor of `session.ts` (`encodeHeads`). No new CRDT,
// store or writer: a projection is a read of a page at one revision, and the session stays the only writer.
//
// Projection-first opening (TR-NC-015, prototype). Opening a 1,000-block page with `A.load` costs ~200 ms
// of main-thread WASM before anything can paint. A projection is the page's reading view at one revision:
// the blocks in outline order with their text, marks and attributes, plus the head cursor it was computed
// at. It paints with no Automerge call. The editable session is hydrated afterwards, and the rules below
// keep the projection from ever becoming a write:
//
// - Nothing is editable while the page is projected. `DeferredPage.session` refuses (`page_hydrating`).
// - Remote bytes that arrive before hydration are held and applied on hydration, in order, through
//   `PageSession.importRemote`: the session's revision includes them.
// - Hydration compares the session's heads with the projection's cursor. Equal: what is painted is the
//   page. Different: the painted view is stale, and `hydrate` returns the session's own projection to
//   re-render from.
// - `attach(renderedCursor)` hands out the session only when the cursor the caller painted is the
//   session's current revision (`projection_stale` otherwise). The binding writes the difference between
//   the DOM and the page, so a DOM painted from another revision would write that revision's text back as
//   an edit; this check is what prevents that.
//
// Where a projection comes from is the caller's choice: a cache this device wrote at its last save, a
// worker, or a server read. None of those is built here; this module defines the shape and the rules.

import * as A from '@automerge/automerge'
import type { BlockView, MarkSpan, PageDocument } from './page.ts'
import { blockView, checkedFlags, loadPage, marksOf, outline } from './page.ts'
import { PageSession, decodeHeads, encodeHeads } from './session.ts'
import { itemsHtml, toHtml } from './html.ts'
import { calloutTone, itemsTool, kindTool, literalTool, toolFor } from './tools.ts'
import type { EditorTool } from './tools.ts'

export const PROJECTION_FORMAT = 'theorem.page.projection/1'

export interface ProjectedBlock {
  depth: number
  view: BlockView
  marks: MarkSpan[]
}

export interface PageProjection {
  format: typeof PROJECTION_FORMAT
  /** The page's heads when this was read, encoded as the server's cursor (hex of `encodeHeads`). */
  cursor: string
  /** Visible blocks in reading order (`outline(...).ordered`). */
  blocks: ProjectedBlock[]
}

export interface EditorBlock {
  id: string
  /** An `EditorTool`, or a host's kind tool (`KIND_TOOL_PREFIX`). */
  type: EditorTool | string
  data: Record<string, unknown>
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const unhex = (text: string) => {
  if (text.length % 2 !== 0 || !/^[0-9a-f]*$/.test(text)) throw new Error('a cursor is lowercase hex')
  const out = new Uint8Array(text.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16)
  return out
}

/** The cursor of a set of heads, as a projection records it. */
export const cursorOf = (heads: A.Heads): string => hex(encodeHeads(heads))

/** The page's reading view at its current heads. */
export function projectPage(doc: PageDocument): PageProjection {
  return {
    format: PROJECTION_FORMAT,
    cursor: cursorOf(A.getHeads(doc)),
    blocks: outline(doc).ordered.map(([id, depth]) => ({
      depth,
      view: blockView(doc, id),
      marks: marksOf(doc, id),
    })),
  }
}

/**
 * The tool a block is drawn with. A list or checklist that carries a stored `items` attribute (an earlier
 * conversion wrote one; the page codec reads it before the text's lines) is shown read-only: editing its
 * lines would not change what readers see.
 */
export function toolOf(view: BlockView, hosted?: ReadonlySet<string>): string {
  const tool = toolFor(view.kind, hosted)
  return itemsTool(tool) && view.attrs.items !== undefined ? 'pageUnknown' : tool
}

/**
 * One block as Editor.js renders it. The binding uses the same mapping, so both paint the same DOM. A kind
 * the host has a tool for (`hosted`) gets its kind, attributes and text: the tool draws from those.
 */
export function editorBlock(view: BlockView, marks: MarkSpan[], hosted?: ReadonlySet<string>): EditorBlock {
  const type = toolOf(view, hosted)
  if (kindTool(type)) return { id: view.id, type, data: { kind: view.kind, attrs: view.attrs, text: view.text } }
  if (type === 'pageDivider') return { id: view.id, type, data: {} }
  if (type === 'pageList') {
    const style = view.attrs.style === 'ordered' ? 'ordered' : 'unordered'
    return { id: view.id, type, data: { html: itemsHtml(view.text, marks, null), style } }
  }
  if (type === 'pageChecklist') {
    return { id: view.id, type, data: { html: itemsHtml(view.text, marks, checkedFlags(view)) } }
  }
  // Code is literal: drawn without marks (the registry declares none, and a conversion to code clears them).
  if (type === 'pageCode') {
    const language = typeof view.attrs.language === 'string' ? view.attrs.language : null
    return { id: view.id, type, data: { text: toHtml(view.text, []), language } }
  }
  // A formula and a diagram are literal too; what they are is their kind, not a language.
  if (literalTool(type)) return { id: view.id, type, data: { text: toHtml(view.text, []) } }
  const html = toHtml(view.text, marks)
  if (type === 'pageCallout') return { id: view.id, type, data: { text: html, tone: calloutTone(view.attrs.tone) } }
  if (type === 'paragraph' || type === 'pageQuote' || type === 'pageToggle') return { id: view.id, type, data: { text: html } }
  if (type === 'header') {
    const level = typeof view.attrs.level === 'number' ? view.attrs.level : Number(view.attrs.level ?? 2)
    return { id: view.id, type, data: { text: html, level } }
  }
  return { id: view.id, type, data: { kind: view.kind, text: view.text, payload: view.unknownPayload } }
}

/** Editor.js data for a projection: what a read-only editor paints before the page is hydrated. */
export function editorBlocks(projection: PageProjection, hosted?: ReadonlySet<string>): EditorBlock[] {
  return projection.blocks.map((block) => editorBlock(block.view, block.marks, hosted))
}

/** Refusals of a deferred page, with stable codes for the caller to branch on. */
export class DeferredPageError extends Error {
  constructor(
    readonly code: 'page_hydrating' | 'projection_stale' | 'page_hydrated' | 'projection_invalid',
    message: string,
  ) {
    super(message)
    this.name = 'DeferredPageError'
  }
}

export type HydrationRelation =
  /** The painted projection is the session's revision. */
  | 'same'
  /** The session holds everything the projection showed, and more. */
  | 'ahead'
  /**
   * The projection showed changes these bytes do not hold (the session may also hold changes it did not
   * show: without the projection's history the two cannot be told apart). Re-rendering takes the person
   * back to what the bytes hold; fetching newer bytes first is the caller's choice.
   */
  | 'behind'

export interface Hydration {
  relation: HydrationRelation
  /** The session's own projection when `relation` is not `same`: re-render from it, then attach. */
  projection: PageProjection | null
}

/**
 * What a controller shows before it acts: whether the page can be edited yet (and why not), and the
 * revision it is at. Whether local edits still wait to be pushed is the sync adapter's, not the page's.
 */
export interface DeferredPageState {
  phase: 'projected' | 'hydrated'
  /** The cursor of the revision the session holds, or the projection's while projected. */
  revision: string
  /** Why edits are refused now, as the code they would be refused with; null once hydrated. */
  refusal: 'page_hydrating' | null
}

export class DeferredPage {
  private hydrated: PageSession | null = null
  private readonly held: Uint8Array[] = []
  private readonly watchers = new Set<(state: DeferredPageState) => void>()

  constructor(readonly projection: PageProjection) {
    if (projection.format !== PROJECTION_FORMAT) {
      throw new DeferredPageError('projection_invalid', `unknown projection format ${projection.format}`)
    }
    decodeHeads(unhex(projection.cursor))
  }

  get state(): 'projected' | 'hydrated' {
    return this.hydrated === null ? 'projected' : 'hydrated'
  }

  snapshot(): DeferredPageState {
    return this.hydrated === null
      ? { phase: 'projected', revision: this.projection.cursor, refusal: 'page_hydrating' }
      : { phase: 'hydrated', revision: cursorOf(this.hydrated.heads()), refusal: null }
  }

  /** Called now with the current state, then on hydration and after every change to the page. */
  subscribe(listener: (state: DeferredPageState) => void): () => void {
    this.watchers.add(listener)
    listener(this.snapshot())
    return () => this.watchers.delete(listener)
  }

  private notify(): void {
    if (this.watchers.size === 0) return
    const state = this.snapshot()
    for (const watcher of this.watchers) watcher(state)
  }

  /** Remote bytes for this page. Held until hydration while projected, applied at once afterwards. */
  receiveRemote(bytes: Uint8Array): void {
    if (this.hydrated === null) this.held.push(bytes)
    else this.hydrated.importRemote(bytes)
  }

  /**
   * Opens the editable session from the page's bytes (the full `A.load`, now off the paint path), applies
   * held remote bytes, and says how the painted projection relates to the result.
   */
  hydrate(bytes: Uint8Array, actor: string, options: { now?: () => string } = {}): Hydration {
    if (this.hydrated !== null) throw new DeferredPageError('page_hydrated', 'the page is already hydrated')
    const session = new PageSession(loadPage(bytes, actor), options)
    for (const remote of this.held.splice(0)) session.importRemote(remote)
    this.hydrated = session
    session.onChange(() => this.notify())
    this.notify()
    const heads = session.heads()
    const painted = decodeHeads(unhex(this.projection.cursor))
    if (cursorOf(heads) === this.projection.cursor) return { relation: 'same', projection: null }
    const relation: HydrationRelation = A.hasHeads(session.doc, painted) ? 'ahead' : 'behind'
    return { relation, projection: projectPage(session.doc) }
  }

  /**
   * The editable session, for the binding. `renderedCursor` is the cursor of the projection the editor
   * shows now; the session is refused unless that is its current revision.
   */
  attach(renderedCursor: string): PageSession {
    const session = this.session
    const current = cursorOf(session.heads())
    if (renderedCursor !== current) {
      throw new DeferredPageError(
        'projection_stale',
        'the editor shows another revision of this page; re-render from the session before editing',
      )
    }
    return session
  }

  /** The session once hydrated. Every edit path goes through it, so nothing writes while projected. */
  get session(): PageSession {
    if (this.hydrated === null) {
      throw new DeferredPageError('page_hydrating', 'the page is still loading; it cannot be edited yet')
    }
    return this.hydrated
  }
}
