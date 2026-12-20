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
  createPage,
  marksOf,
  outline,
  pageCapabilities,
  PageSession,
} from '@theorem/automerge-editorjs'
import type { MarkExpand, PageCapabilities } from '@theorem/automerge-editorjs'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { List, PhrasingContent, Root, RootContent } from 'mdast'
import { CHECKED_ATTR } from './composer-registration'
import {
  BLOCK_SEPARATOR,
  linkHref,
  modelOffset,
  projectComposerBlock,
  projectionOffset,
} from './composer-projection'
import type { ProjectedBlock, ProjectionMark } from './composer-projection'
import type { BlockRegistration } from './composer-registration'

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

/** A block to create, in the page schema's own terms. */
export interface DraftBlockSpec {
  readonly kind: string
  readonly text: string
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly marks?: readonly ProjectionMark[]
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

/** A page block id unique to this client. */
export function newBlockId(): BlockId {
  return `b-${crypto.randomUUID()}`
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
    for (const id of order) {
      if (starts.length > 0) text += BLOCK_SEPARATOR
      starts.push(text.length)
      text += kept.get(id)?.text ?? ''
    }
    this.starts = starts
    this.assembled = text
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
    const parsed = text === undefined ? [] : importComposerBlocks(text)
    const specs: readonly DraftBlockSpec[] =
      parsed.length === 0 ? [{ kind: DEFAULT_KIND, text: '' }] : parsed
    const session = new PageSession(createPage(this.actor))
    const ids = specs.map(() => newBlockId())
    session.batch('draft:import', (tx) => {
      specs.forEach((spec, index) => {
        tx.createBlock(
          ids[index]!,
          {
            kind: spec.kind,
            text: spec.text,
            ...(spec.attrs === undefined ? {} : { attrs: spec.attrs }),
          },
          null,
          { at: 'last' },
        )
      })
      specs.forEach((spec, index) => {
        const id = ids[index]!
        const allowed = new Set(
          this.capabilities.kinds
            .get(spec.kind)
            ?.marks.map((mark) => mark.key) ?? [],
        )
        for (const mark of spec.marks ?? []) {
          if (!allowed.has(mark.mark)) continue
          const value =
            typeof mark.value === 'string' || mark.value === true
              ? mark.value
              : mark.mark === 'link'
                ? (linkHref(mark.value) ?? true)
                : true
          tx.setMark(
            id,
            mark.start,
            mark.end,
            mark.mark,
            value,
            expandForMark(mark.mark),
          )
        }
      })
    })
    return session.doc
  }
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

/**
 * The blocks a Markdown text describes.
 *
 * This is the composer's import boundary -- a reopened draft, an edited
 * message, a committed transcript -- so it is allowed to parse the whole text:
 * what it must not be is the path a keystroke takes. Inline marks become the
 * canonical marks the roster declares; a mark the roster does not declare is
 * dropped rather than written as something else.
 */
export function importComposerBlocks(text: string): DraftBlockSpec[] {
  if (text.trim() === '') return []
  const root: Root = fromMarkdown(text)
  const specs: DraftBlockSpec[] = []
  for (const node of root.children) {
    const spec = blockOf(node)
    if (spec !== undefined) specs.push(spec)
  }
  return specs
}

function blockOf(node: RootContent): DraftBlockSpec | undefined {
  switch (node.type) {
    case 'paragraph': {
      const inline = inlineOf(node.children)
      return inline.text === '' ? undefined : { kind: DEFAULT_KIND, ...inline }
    }
    case 'heading':
      return {
        kind: 'heading',
        attrs: { level: node.depth },
        ...inlineOf(node.children),
      }
    case 'code': {
      const code = node
      return {
        kind: 'code',
        text: code.value,
        ...(code.lang ? { attrs: { language: code.lang } } : {}),
      }
    }
    case 'blockquote': {
      const parts: string[] = []
      const marks: ProjectionMark[] = []
      let at = 0
      for (const child of node.children) {
        if (child.type !== 'paragraph') continue
        if (parts.length > 0) {
          parts.push('\n')
          at += 1
        }
        const inline = inlineOf(child.children)
        parts.push(inline.text)
        marks.push(
          ...inline.marks.map((mark) => ({
            ...mark,
            start: mark.start + at,
            end: mark.end + at,
          })),
        )
        at += inline.text.length
      }
      return { kind: 'quote', text: parts.join(''), marks }
    }
    case 'list':
      return listOf(node)
    case 'thematicBreak':
      return { kind: 'divider', text: '' }
    default:
      return undefined
  }
}

function listOf(list: List): DraftBlockSpec | undefined {
  const ordered = list.ordered === true
  const isChecklist =
    !ordered && list.children.some((item) => typeof item.checked === 'boolean')
  const lines: string[] = []
  const marks: ProjectionMark[] = []
  const flags: boolean[] = []
  let at = 0
  for (const item of list.children) {
    const text: string[] = []
    const itemMarks: ProjectionMark[] = []
    for (const child of item.children) {
      if (child.type !== 'paragraph') continue
      const inline = inlineOf(child.children)
      text.push(inline.text)
      itemMarks.push(...inline.marks)
    }
    if (text.length === 0 && !isChecklist) continue
    const body = text.join('\n')
    if (lines.length > 0) at += 1
    lines.push(body)
    flags.push(item.checked === true)
    for (const mark of itemMarks)
      marks.push({
        ...mark,
        start: mark.start + at,
        end: mark.end + at,
      })
    at += body.length
  }
  if (lines.length === 0) return undefined
  if (isChecklist) {
    return {
      kind: 'checklist',
      text: lines.join('\n'),
      attrs: { [CHECKED_ATTR]: flags },
      marks,
    }
  }
  return {
    kind: 'list',
    text: lines.join('\n'),
    ...(ordered ? { attrs: { style: 'ordered' } } : {}),
    marks,
  }
}

/** The text of inline nodes, and the marks over it, by offset into that text. */
function inlineOf(nodes: readonly PhrasingContent[]): {
  text: string
  marks: ProjectionMark[]
} {
  let text = ''
  const marks: ProjectionMark[] = []
  for (const node of nodes) {
    const start = text.length
    switch (node.type) {
      case 'text':
        text += node.value
        break
      case 'inlineCode':
        text += node.value
        marks.push({ start, end: text.length, mark: 'code', value: true })
        break
      case 'strong':
      case 'emphasis':
      case 'delete': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        marks.push({
          start,
          end: text.length,
          mark:
            node.type === 'strong'
              ? 'bold'
              : node.type === 'emphasis'
                ? 'italic'
                : 'strike',
          value: true,
        })
        break
      }
      case 'link': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        // A page link's value is its href string. The page format does not
        // carry a Markdown link title.
        marks.push({
          start,
          end: text.length,
          mark: 'link',
          value: node.url,
        })
        break
      }
      case 'break':
        text += '\n'
        break
      default:
        break
    }
  }
  return { text, marks }
}

const shift = (
  marks: readonly ProjectionMark[],
  by: number,
): ProjectionMark[] =>
  marks.map((mark) => ({
    ...mark,
    start: mark.start + by,
    end: mark.end + by,
  }))
