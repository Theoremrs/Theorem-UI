// SOURCING: the page schema and `PageSession` of
// `@theorem/automerge-editorjs`, the effective block registration
// (./composer-registration), and the provider projection of
// ./composer-projection.
//
// The composer's draft is an Automerge `theorem.page` and nothing else: no note
// in the graph, no document revision, no Markdown string as its authority. A
// draft is scoped to the composer that owns it and lives in memory. The only
// boundary that produces the provider's payload is `capture()` -- one reading,
// at submission, of the draft as it stood.
import {
  blockView,
  marksOf,
  outline,
  pageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import type { MarkExpand, PageCapabilities } from '@theorem/automerge-editorjs'
import { buildPage, newBlockId } from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { importMarkdownBlocks } from '@/lib/pages/markdown-import'
import {
  BLOCK_SEPARATOR,
  modelOffset,
  projectComposerBlock,
  projectionOffset,
} from './composer-projection'
import type { ProjectedBlock, ProjectionMark } from './composer-projection'
import type { BlockRegistration } from './composer-registration'

export { newBlockId }

/** The kind a fresh draft starts with. */
export const DEFAULT_KIND = 'paragraph'

/**
 * The kinds the composer offers.
 *
 * A compact profile of the roster (SPEC §9.2): prose, the shapes a message
 * uses, and the two blocks its grammar can open. Everything else the roster
 * declares is a Notes block, not a chat message.
 */
export const COMPOSER_KINDS = [
  'paragraph',
  'heading',
  'list',
  'checklist',
  'quote',
  'code',
  'divider',
] as const

export type BlockId = string

/** One block the draft holds, as its author sees it. */
export interface DraftBlock {
  readonly id: BlockId
  readonly kind: string
  readonly text: string
}

/** The draft at one moment: what a submission sends, and which revision it is. */
export interface ComposerCapture {
  /** Counts authored changes: later edits are a later revision. */
  readonly revision: number
  /** The provider payload: the projection of the draft as it stood. */
  readonly text: string
  /** The blocks behind it, in order, for diagnostics and for tests. */
  readonly blocks: readonly DraftBlock[]
}

/** What a draft needs to exist. */
export interface ComposerDraftOptions {
  /** The effective block registration: kinds, marks and declared fields. */
  readonly registration: BlockRegistration
  /** A draft to start from (a reopened draft, an edited message). */
  readonly text?: string
  /** The actor this draft's changes are authored under, for tests. */
  readonly peer?: string
}

/**
 * One semantic edit against the page. The composer's grammar and controls
 * produce these; `applyDraftOperations` writes them as one undo step.
 */
export type DraftOperation =
  | {
      readonly type: 'text'
      readonly block: BlockId
      readonly index: number
      readonly remove: number
      readonly insert: string
    }
  | {
      readonly type: 'kind'
      readonly block: BlockId
      readonly kind: string
      readonly attrs?: Readonly<Record<string, unknown>>
    }
  | {
      readonly type: 'attrs'
      readonly block: BlockId
      readonly attrs: Readonly<Record<string, unknown>>
    }
  | {
      readonly type: 'mark'
      readonly block: BlockId
      readonly start: number
      readonly end: number
      readonly mark: string
      readonly value: string | true
    }
  | { readonly type: 'trash'; readonly block: BlockId }
  | { readonly type: 'join'; readonly block: BlockId; readonly into: BlockId }
  | {
      readonly type: 'add'
      readonly id: BlockId
      readonly parent: BlockId | null
      readonly after?: BlockId
      readonly kind: string
      readonly text: string
      readonly attrs?: Readonly<Record<string, unknown>>
    }

/** How a mark grows when text is typed at its edge. */
const expandForMark = (mark: string): MarkExpand =>
  ['link', 'mention', 'citation', 'reference'].includes(mark) ? 'none' : 'after'

/**
 * Apply semantic edits as one `PageSession.batch`: one undo step and one
 * change event. A refused edit rolls the whole batch back.
 */
export function applyDraftOperations(
  session: PageSession,
  capabilities: PageCapabilities,
  operations: readonly DraftOperation[],
  label: string,
  options?: { joinPrevious?: boolean; keepOpen?: boolean },
): void {
  session.batch(
    label,
    (tx) => {
      for (const operation of operations) {
        switch (operation.type) {
          case 'text':
            if (operation.remove > 0)
              tx.deleteText(operation.block, operation.index, operation.remove)
            if (operation.insert !== '')
              tx.insertText(operation.block, operation.index, operation.insert)
            break
          case 'kind':
            tx.changeKind(
              operation.block,
              operation.kind,
              capabilities,
              operation.attrs ?? {},
            )
            break
          case 'attrs':
            tx.setAttrs(operation.block, operation.attrs, capabilities)
            break
          case 'mark':
            tx.setMark(
              operation.block,
              operation.start,
              operation.end,
              operation.mark,
              operation.value,
              expandForMark(operation.mark),
            )
            break
          case 'trash':
            tx.trashBlock(operation.block)
            break
          case 'join':
            tx.joinBlocks(operation.block, operation.into, capabilities)
            break
          case 'add':
            tx.createBlock(
              operation.id,
              {
                kind: operation.kind,
                text: operation.text,
                ...(operation.attrs === undefined
                  ? {}
                  : { attrs: operation.attrs }),
              },
              operation.parent,
              operation.after === undefined
                ? { at: 'last' }
                : { at: 'after', block: operation.after },
            )
            break
        }
      }
    },
    options,
  )
}

/** The paragraphs of a pasted text: a blank line ends one, a line break stays in it. */
export function pastedParagraphs(text: string): string[] {
  const body = text.replace(/\r\n?/gu, '\n').replace(/\n+$/u, '')
  return body === '' ? [] : body.split(/\n[ \t]*(?:\n[ \t]*)+/u)
}

/** A place in the draft: a block and an offset in its text. */
export interface DraftPlace {
  readonly block: BlockId
  readonly index: number
}

/**
 * Write pasted paragraphs at a place, replacing `remove` characters there, as
 * one undo step. The first goes in at the place; each later one starts a
 * block of its own, and what followed the place ends up after the last.
 * Returns where the caret belongs: after the last character written.
 */
export function writeParagraphs(
  session: PageSession,
  capabilities: PageCapabilities,
  at: DraftPlace,
  remove: number,
  paragraphs: readonly string[],
): DraftPlace {
  return session.batch(`composer:write:${at.block}`, () => {
    if (remove > 0) session.deleteText(at.block, at.index, remove)
    let place = at
    paragraphs.forEach((text, n) => {
      if (n > 0) {
        const block = newBlockId()
        session.splitBlock(place.block, place.index, block, capabilities)
        place = { block, index: 0 }
      }
      if (text !== '') session.insertText(place.block, place.index, text)
      place = { block: place.block, index: place.index + text.length }
    })
    return place
  })
}

/**
 * Shift+Enter: a line break inside the block, plain `\n` in what is sent. On a
 * line that is already empty it ends the block instead (a blank line is a new
 * paragraph, and the way out of a list or a quote); a heading is one line, so
 * it always does.
 */
export function breakLine(
  session: PageSession,
  capabilities: PageCapabilities,
  at: DraftPlace,
): DraftPlace {
  const view = blockView(session.doc, at.block)
  const onEmptyLine =
    at.index > 0 &&
    view.text[at.index - 1] === '\n' &&
    (at.index === view.text.length || view.text[at.index] === '\n')
  if (view.kind !== 'heading' && !onEmptyLine)
    return writeParagraphs(session, capabilities, at, 0, ['\n'])
  const block = newBlockId()
  session.batch(`composer:break:${at.block}`, () => {
    const index = onEmptyLine ? at.index - 1 : at.index
    if (onEmptyLine) session.deleteText(at.block, index, 1)
    session.splitBlock(at.block, index, block, capabilities)
  })
  return { block, index: 0 }
}

/** A block's visible children in sibling order. */
export function childIds(
  session: PageSession,
  parent: BlockId | null,
): BlockId[] {
  return Object.keys(session.doc.blocks)
    .map((id) => blockView(session.doc, id))
    .filter((block) => !block.trashed && block.parent === parent)
    .sort(
      (a, b) =>
        (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((block) => block.id)
}

/** A block's parent, or null at the root. */
export function parentOf(session: PageSession, block: BlockId): BlockId | null {
  return blockView(session.doc, block).parent
}

/** A block's text. */
export function blockText(session: PageSession, block: BlockId): string {
  return blockView(session.doc, block).text
}

/** A block's marks, as the composer's projection names them. */
export function blockMarks(
  session: PageSession,
  block: BlockId,
): ProjectionMark[] {
  return marksOf(session.doc, block).map((mark) => ({
    start: mark.start,
    end: mark.end,
    mark: mark.name,
    value: mark.value,
  }))
}

/** A block's attributes. */
export function blockAttrs(
  session: PageSession,
  block: BlockId,
): Readonly<Record<string, unknown>> {
  return blockView(session.doc, block).attrs
}

/**
 * A composer's draft document.
 *
 * Reads (`text`, `offsetOf`) are cheap: each block's projection is cached and
 * only the blocks an edit touched are rendered again.
 */
export class ComposerDraft {
  readonly session: PageSession
  readonly capabilities: PageCapabilities

  private readonly actor: string
  private readonly parts = new Map<BlockId, ProjectedBlock>()
  private order: BlockId[] = []
  /** Where each block starts in `text`, by index into {@link order}. */
  private starts: number[] = []
  private assembled = ''
  private dirty = true
  private revision = 0
  /** Blocks this draft has rendered: one per model block changed. */
  private rendered = 0
  private readonly listeners = new Set<(revision: number) => void>()
  private readonly stop: () => void

  constructor(options: ComposerDraftOptions) {
    this.actor = options.peer ?? `composer-${newBlockId()}`
    this.capabilities = pageCapabilities(options.registration)
    this.session = new PageSession(this.build(options.text))
    this.stop = this.session.onChange((change) => {
      for (const block of change.blocks) this.parts.delete(block)
      this.dirty = true
      this.revision += 1
      for (const listener of this.listeners) listener(this.revision)
    })
  }

  /** Counts authored changes; a capture states the one it read. */
  get currentRevision(): number {
    return this.revision
  }

  /** Blocks rendered into the provider text so far (one per changed block). */
  get projections(): number {
    return this.rendered
  }

  /** Whether the draft holds nothing a person would send. */
  get isEmpty(): boolean {
    return this.blocks().every(
      (block) => block.kind === 'divider' || block.text.trim() === '',
    )
  }

  /** The draft as the provider text: each block's projection, in order. */
  get text(): string {
    this.settle()
    return this.assembled
  }

  /** The blocks, in order. */
  blocks(): DraftBlock[] {
    this.settle()
    return this.order.map((id) => {
      const block = blockView(this.session.doc, id)
      return { id, kind: block.kind, text: block.text }
    })
  }

  /** Where a caret at `offset` in a block's own text sits in {@link text}. */
  offsetOf(block: BlockId, offset: number): number {
    this.settle()
    const index = this.order.indexOf(block)
    if (index < 0) return this.assembled.length
    const part = this.parts.get(block)
    if (part === undefined) return this.assembled.length
    return (this.starts[index] ?? 0) + projectionOffset(part, offset)
  }

  /** The block a provider offset falls in, and the model offset inside it. */
  positionOf(offset: number): { block: BlockId; at: number } | null {
    this.settle()
    if (this.order.length === 0) return null
    let index = 0
    for (let at = 0; at < this.starts.length; at += 1)
      if ((this.starts[at] ?? 0) <= offset) index = at
    const block = this.order[index]!
    const part = this.parts.get(block)
    if (part === undefined) return null
    const local = Math.max(0, offset - (this.starts[index] ?? 0))
    return { block, at: modelOffset(part, local) }
  }

  /** The draft as one moment: what submission sends, and at which revision. */
  capture(): ComposerCapture {
    return {
      revision: this.revision,
      text: this.text,
      blocks: this.blocks(),
    }
  }

  /** Hear about every authored change, with the revision it made. */
  subscribe(listener: (revision: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Replace the whole draft (a draft reopened, an edited message, a transcript
   * committed by dictation). This is a boundary import, not a typing path.
   */
  reset(text?: string): void {
    this.parts.clear()
    this.dirty = true
    this.session.replaceDocument(this.build(text))
  }

  /**
   * Append text to the end of the draft, as a control that writes into it does
   * (a skill, a slash pick from the + menu, a transcript).
   */
  insert(text: string): void {
    if (text === '') return
    const last = outline(this.session.doc).ordered.at(-1)?.[0]
    if (last === undefined) {
      this.reset(text)
      return
    }
    const lastKind = blockView(this.session.doc, last).kind
    if (!(this.capabilities.kinds.get(lastKind)?.textBearing ?? true)) {
      this.session.batch('draft:insert', (tx) => {
        tx.createBlock(
          newBlockId(),
          { kind: DEFAULT_KIND, text },
          null,
          { at: 'last' },
        )
      })
      return
    }
    const model = blockText(this.session, last)
    const written = model !== '' && !/\s$/u.test(model) ? ` ${text}` : text
    this.session.batch('draft:insert', (tx) => {
      tx.insertText(last, model.length, written)
    })
  }

  /** Open an empty code block after the draft's last block. */
  openCodeBlock(): BlockId {
    const id = newBlockId()
    const roots = childIds(this.session, null)
    const last = roots.at(-1)
    const emptying =
      last !== undefined &&
      (this.capabilities.kinds.get(blockView(this.session.doc, last).kind)
        ?.textBearing ??
        true) &&
      blockText(this.session, last).trim() === ''
    this.session.batch('draft:code', (tx) => {
      tx.createBlock(id, { kind: 'code', text: '' }, null, { at: 'last' })
      if (emptying) tx.trashBlock(last)
    })
    return id
  }

  /**
   * Put a code block where the caret is, as one undo step.
   *
   * A paste of code belongs where the person was writing: the block they are
   * in becomes the code block when it holds nothing, and the code goes in after
   * that block otherwise.
   */
  insertCodeBlock(input: {
    at: BlockId | null
    language: string
    text: string
  }): BlockId {
    const session = this.session
    const at = input.at
    const view = at === null ? null : blockView(session.doc, at)
    const replace =
      at !== null &&
      view !== null &&
      view.kind === DEFAULT_KIND &&
      view.text.trim() === ''
    if (at !== null && view !== null && replace) {
      const held = view.text.length
      session.batch('draft:code', (tx) => {
        if (held > 0) tx.deleteText(at, 0, held)
        tx.changeKind(
          at,
          'code',
          this.capabilities,
          input.language === '' ? {} : { language: input.language },
        )
        if (input.text !== '') tx.insertText(at, 0, input.text)
      })
      return at
    }
    const id = newBlockId()
    const parent = view?.parent ?? null
    const siblings = childIds(session, parent)
    const index = at === null ? -1 : siblings.indexOf(at)
    session.batch('draft:code', (tx) => {
      tx.createBlock(
        id,
        {
          kind: 'code',
          text: input.text,
          ...(input.language === ''
            ? {}
            : { attrs: { language: input.language } }),
        },
        parent,
        at !== null && index >= 0 ? { at: 'after', block: at } : { at: 'last' },
      )
    })
    return id
  }

  dispose(): void {
    this.stop()
    this.listeners.clear()
  }

  // ------------------------------------------------------------------ internals

  /** Render what an edit touched, and join the blocks into the draft's text. */
  private settle(): void {
    if (!this.dirty) return
    const order = outline(this.session.doc).ordered.map(([id]) => id)
    const kept = new Map<BlockId, ProjectedBlock>()
    for (const id of order) {
      const cached = this.parts.get(id)
      if (cached !== undefined) {
        kept.set(id, cached)
        continue
      }
      kept.set(id, this.project(id))
    }
    this.parts.clear()
    for (const [id, part] of kept) this.parts.set(id, part)
    this.order = order
    const starts: number[] = []
    let text = ''
    // Blank blocks at the end are where the person is about to write, not
    // something they wrote: the message does not carry them.
    const sent = order.length - trailingBlanks(order, this.session)
    for (const id of order.slice(0, sent)) {
      if (starts.length > 0) text += BLOCK_SEPARATOR
      starts.push(text.length)
      text += kept.get(id)?.text ?? ''
    }
    while (starts.length < order.length) starts.push(text.length)
    this.starts = starts
    // A line break the person left at the very end is not part of the message.
    this.assembled = text.replace(/\n+$/u, '')
    this.dirty = false
  }

  private project(id: BlockId): ProjectedBlock {
    this.rendered += 1
    const block = blockView(this.session.doc, id)
    return projectComposerBlock({
      kind: block.kind,
      text: block.text,
      marks: blockMarks(this.session, id),
      attrs: block.attrs,
    })
  }

  /** Build a fresh page for the import boundary. */
  private build(text?: string): PageSession['doc'] {
    const specs = text === undefined ? [] : importMarkdownBlocks(text)
    return buildPage(
      this.actor,
      specs.map((spec) => offered(spec, this.capabilities)),
      this.capabilities,
      'draft:import',
    )
  }
}

/** A block with only the marks its kind declares: a mark it does not is dropped, not written as another. */
function offered(spec: BlockSpec, capabilities: PageCapabilities): BlockSpec {
  const allowed = new Set(
    capabilities.kinds.get(spec.kind)?.marks.map((mark) => mark.key) ?? [],
  )
  return {
    ...spec,
    marks: (spec.marks ?? []).filter((mark) => allowed.has(mark.mark)),
  }
}

/** Whether a block holds nothing a person would send (a divider and a code block, even empty, are something). */
function blank(session: PageSession, id: BlockId): boolean {
  const block = blockView(session.doc, id)
  return (
    block.kind !== 'divider' && block.kind !== 'code' && block.text.trim() === ''
  )
}

/** How many of the blocks, counted from the last, are blank. */
function trailingBlanks(order: readonly BlockId[], session: PageSession): number {
  let count = 0
  while (count < order.length && blank(session, order[order.length - 1 - count]!))
    count += 1
  return count
}

/**
 * The operations that take a code block back to prose where it stands.
 *
 * The block keeps its id, its text and its place; only its kind changes. The
 * fence word is the code block's own, so it goes with the kind.
 */
export function exitCodeOps(block: BlockId): DraftOperation[] {
  return [
    {
      type: 'kind',
      block,
      kind: DEFAULT_KIND,
      attrs: { language: '' },
    },
  ]
}
