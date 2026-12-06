// SOURCING: the canonical schema and edit session of the Document Engine
// (`@theorem/document-engine`: `TheoremSchemaAdapter`, the effective block
// registration) over the generic binding (`@theorem/loro-editorjs`:
// `LoroEditorSession`, semantic operations, per-block projection patches), and
// the provider projection of ./composer-projection.
//
// The composer's draft is a Loro document in the canonical block schema and
// nothing else: no note in the graph, no document revision, no Markdown string
// as its authority (SPEC §9.2). Typing is a native text operation; the text the
// composer and the message carry is this document's projection, held per block
// so an edit re-renders the block it touched and no other.
//
// The draft is scoped to the composer that owns it and lives in memory: a
// message being written is not yet a document, and nothing here commits it. The
// only boundary that produces the provider's payload is `capture()` -- one
// reading, at submission, of the draft as it stood.
import { LoroDoc } from 'loro-crdt/base64'
import { LoroEditorSession } from '@theorem/loro-editorjs'

/**
 * The origin a draft is imported under: the boundary the composer holds, which
 * is not one of the person's edits and is kept out of undo.
 */
const ORIGIN_IMPORT = 'draft-import'
import type { BlockId, Operation } from '@theorem/loro-editorjs'
import {
  DEFAULT_KIND,
  createTheoremSchemaAdapter,
} from '@theorem/document-engine'
import type {
  BlockRegistration,
  TheoremSchemaAdapter,
} from '@theorem/document-engine'
import { fromMarkdown } from 'mdast-util-from-markdown'
import type { List, PhrasingContent, Root, RootContent } from 'mdast'
import {
  BLOCK_SEPARATOR,
  modelOffset,
  projectComposerBlock,
  projectionOffset,
} from './composer-projection'
import type { ProjectedBlock, ProjectionMark } from './composer-projection'

/**
 * The kinds the composer offers.
 *
 * A compact profile of the roster (SPEC §9.2): prose, the shapes a message
 * uses, and the two blocks its grammar can open. Everything else the roster
 * declares (an image, an embed, a table, a canvas) is a Notes block, not a
 * chat message.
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

/** One block the draft holds, as its author sees it. */
export interface DraftBlock {
  readonly id: BlockId
  readonly kind: string
  readonly text: string
}

/** The draft at one moment: what a submission sends, and which revision it is. */
export interface ComposerCapture {
  /** Counts authored transactions: later edits are a later revision. */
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
  /** The peer this draft's operations are authored under, for tests. */
  readonly peer?: string
}

/** A block to create, in the canonical schema's own terms. */
export interface DraftBlockSpec {
  readonly kind: string
  readonly text: string
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly marks?: readonly ProjectionMark[]
}

/**
 * A composer's draft document.
 *
 * One per composer. Reads (`text`, `offsetOf`) are cheap: each block's
 * projection is cached and only the blocks an edit touched are rendered again.
 */
export class ComposerDraft {
  readonly session: LoroEditorSession
  readonly adapter: TheoremSchemaAdapter

  private readonly parts = new Map<BlockId, ProjectedBlock>()
  private order: BlockId[] = []
  /** Where each block starts in `text`, by index into {@link order}. */
  private starts: number[] = []
  private assembled = ''
  private dirty = true
  private revision = 0
  /** Blocks this draft has rendered: one per model block changed, never a
   * whole-draft pass. Tested, and the invariant TR-U02 asks a composer for. */
  private rendered = 0
  private readonly listeners = new Set<(revision: number) => void>()
  private readonly stop: () => void

  constructor(options: ComposerDraftOptions) {
    this.adapter = createTheoremSchemaAdapter(options.registration)
    const doc = new LoroDoc()
    if (options.peer !== undefined) doc.setPeerId(options.peer as never)
    this.session = new LoroEditorSession({
      doc,
      adapter: this.adapter,
      // Importing a draft is the boundary, not an edit: a reopened message, a
      // transcript, a reset on a thread switch. Undo is the person's own
      // writing, so it must not step back through what the composer was
      // holding before -- that would take a new insert back out of a draft
      // that is no longer open, and leave the block editor with a block the
      // draft never had.
      undo: { excludeOriginPrefixes: [ORIGIN_IMPORT] },
    })
    this.stop = this.session.subscribe((batch) => {
      for (const block of batch.affected) this.parts.delete(block)
      this.dirty = true
      this.revision += 1
      for (const listener of this.listeners) listener(this.revision)
    })
    this.fill(options.text)
  }

  /** Counts authored transactions; a capture states the one it read. */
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
    return this.order.map((id) => ({
      id,
      kind: this.session.blockKind(id),
      text: this.session.blockText(id),
    }))
  }

  /**
   * Where a caret at `offset` in a block's own text sits in {@link text}.
   *
   * A typed position, read through the projection's own map: no serialization
   * of the draft, and no stand-in character typed into it to find the caret.
   */
  offsetOf(block: BlockId, offset: number): number {
    this.settle()
    const index = this.order.indexOf(block)
    if (index < 0) return this.assembled.length
    const part = this.parts.get(block)
    if (part === undefined) return this.assembled.length
    return (this.starts[index] ?? 0) + projectionOffset(part, offset)
  }

  /**
   * The block a provider offset falls in, and the model offset inside it.
   *
   * Used by a pick, whose match arrives in the provider's own offsets: it
   * becomes a typed position before anything is applied.
   */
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

  /** Hear about every authored transaction, with the revision it made. */
  subscribe(listener: (revision: number) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Replace the whole draft (a draft reopened, an edited message, a transcript
   * committed by dictation).
   *
   * This is a boundary import, not a typing path: the text is parsed once, into
   * the blocks it describes, and replaces what was there.
   */
  reset(text?: string): void {
    this.parts.clear()
    this.dirty = true
    this.fill(text, this.session.rootIds())
  }

  /**
   * Append text to the end of the draft, as a control that writes into it does
   * (a skill, a slash pick from the + menu, a transcript).
   */
  insert(text: string): void {
    if (text === '') return
    const last = this.session.rootIds().at(-1)
    if (last === undefined) {
      this.create([{ kind: DEFAULT_KIND, text }])
      return
    }
    const model = this.session.blockText(last)
    const written = model !== '' && !/\s$/u.test(model) ? ` ${text}` : text
    this.session.insertText({
      block: last,
      at: { index: model.length, space: 'utf16' },
      text: written,
    })
  }

  /**
   * Open an empty code block after the draft's last block.
   *
   * The + menu's Tools writes a `/` into the draft today; the profile opens the
   * block the same gesture made, without the fence being typed by hand.
   */
  openCodeBlock(): BlockId {
    const parent = null
    const index = this.session.childIds(parent).length
    const last = this.session.rootIds().at(-1)
    // The block goes in before the empty one comes out, in one transaction: a
    // projection that passed through an empty draft would let the block editor
    // put a block of its own into the message (Editor.js's empty-editor
    // placeholder), and that block belongs to nobody.
    const emptying =
      last !== undefined && this.session.blockText(last).trim() === ''
        ? [{ type: 'block-trash' as const, block: last }]
        : []
    const ops: Operation[] = [
      { type: 'block-add', parent, index, kind: 'code', text: '' },
      ...emptying,
    ]
    const before = new Set(this.session.rootIds())
    this.session.transact(ops, { group: 'draft:code' })
    const created = this.session.rootIds().find((id) => !before.has(id))
    return created ?? ''
  }

  /**
   * Put a code block where the caret is, as one undo step.
   *
   * A paste of code belongs where the person was writing: the block they are
   * in becomes the code block when it holds nothing (a fence replaces the line
   * it was pasted onto, as it does when the fence is typed), and the code goes
   * in after that block otherwise. The block's text and its fence word arrive
   * together, so nothing is ever a code block without them.
   */
  insertCodeBlock(input: {
    at: BlockId | null
    language: string
    text: string
  }): BlockId {
    const session = this.session
    const at = input.at
    const parent = at === null ? null : session.parentOf(at)
    const siblings = at === null ? [] : session.childIds(parent)
    const index = at === null ? -1 : siblings.indexOf(at)
    const replace =
      at !== null &&
      index >= 0 &&
      session.blockKind(at) === DEFAULT_KIND &&
      session.blockText(at).trim() === ''
    if (at !== null && replace) {
      const held = session.blockText(at).length
      const ops: Operation[] = []
      if (held > 0)
        ops.push({
          type: 'text-delete',
          block: at,
          at: { index: 0, space: 'utf16' },
          length: { index: held, space: 'utf16' },
        })
      if (input.text !== '')
        ops.push({
          type: 'text-insert',
          block: at,
          at: { index: 0, space: 'utf16' },
          text: input.text,
        })
      ops.push({ type: 'block-kind', block: at, kind: 'code' })
      if (input.language !== '')
        ops.push({
          type: 'block-attrs',
          block: at,
          attrs: { language: input.language },
        })
      session.transact(ops, { group: 'draft:code' })
      return at
    }
    const result = session.addBlock(
      {
        parent,
        ...(index >= 0 ? { index: index + 1 } : {}),
        kind: 'code',
        text: input.text,
        ...(input.language !== ''
          ? { attrs: { language: input.language } }
          : {}),
      },
      { group: 'draft:code' },
    )
    return result.affected.at(-1) ?? ''
  }

  dispose(): void {
    this.stop()
    this.listeners.clear()
    this.session.dispose()
  }

  // ------------------------------------------------------------------ internals

  /** Render what an edit touched, and join the blocks into the draft's text. */
  private settle(): void {
    if (!this.dirty) return
    const order = this.session.rootIds()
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
    return projectComposerBlock({
      kind: this.session.blockKind(id),
      text: this.session.blockText(id),
      marks: this.session.blockMarks(id),
      attrs: this.session.blockAttrs(id),
    })
  }

  /**
   * Seed or import the draft's blocks, as one transaction.
   *
   * `replacing` names blocks to take out of the draft in the same transaction,
   * after the new ones are in: a projection never passes through an empty
   * document, so the block editor never inserts a block of its own between the
   * two states (see `openCodeBlock`).
   */
  private fill(text?: string, replacing: readonly BlockId[] = []): void {
    const specs = text === undefined ? [] : importComposerBlocks(text)
    this.create(
      specs.length === 0 ? [{ kind: DEFAULT_KIND, text: '' }] : specs,
      replacing,
    )
  }

  private create(
    specs: readonly DraftBlockSpec[],
    replacing: readonly BlockId[] = [],
  ): void {
    const ops: Operation[] = []
    specs.forEach((spec, index) => {
      ops.push({
        type: 'block-add',
        parent: null,
        index,
        kind: spec.kind,
        text: spec.text,
        ...(spec.attrs === undefined ? {} : { attrs: spec.attrs }),
      })
    })
    for (const block of replacing) ops.push({ type: 'block-trash', block })
    // The identity a block was created with is the tree's, not the caller's:
    // this schema has no id to choose. The draft names them by what the
    // document now holds.
    const before = new Set(this.session.rootIds())
    this.session.transact(ops, { group: 'draft:create', origin: ORIGIN_IMPORT })
    const created = this.session.rootIds().filter((id) => !before.has(id))
    // Marks are placed once their blocks exist: a mark addresses a block's
    // text, and that text is a block this same call just created. A boundary
    // import may take two transactions; a keystroke never takes one.
    const marks: Operation[] = []
    specs.forEach((spec, index) => {
      const id = created[index]!
      for (const mark of spec.marks ?? [])
        marks.push({
          type: 'mark',
          block: id,
          range: {
            start: { index: mark.start, space: 'utf16' },
            end: { index: mark.end, space: 'utf16' },
          },
          mark: mark.mark,
          value: mark.value,
        })
    })
    if (marks.length > 0) this.session.transact(marks, { group: 'draft:marks' })
  }
}

/**
 * The operations that take a code block back to prose where it stands.
 *
 * The inverse of the fence's own conversion (a paragraph becomes the code block
 * typed into it): the block keeps its id, its text and its place among its
 * siblings, and only its kind changes. The fence word is the code block's own,
 * so it goes with the kind -- a paragraph states no language, and a block that
 * becomes code again states the word it is given then. One list, so leaving a
 * block is one transaction and one undo step, never a kind change followed by
 * a second write that a person would have to undo on its own.
 */
export function exitCodeOps(block: BlockId): Operation[] {
  return [
    { type: 'block-kind', block, kind: DEFAULT_KIND },
    { type: 'block-attrs', block, attrs: { language: '' } },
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
  const lines: string[] = []
  const marks: ProjectionMark[] = []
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
    if (text.length === 0) continue
    const body = text.join('\n')
    if (lines.length > 0) at += 1
    lines.push(body)
    for (const mark of itemMarks)
      marks.push({
        ...mark,
        start: mark.start + at,
        end: mark.end + at,
      })
    at += body.length
  }
  if (lines.length === 0) return undefined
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
      case 'emphasis': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        marks.push({
          start,
          end: text.length,
          mark: node.type === 'strong' ? 'bold' : 'italic',
          // Loro keeps a mark whose value is present; a null value is not a
          // mark over the run, so a boolean mark is written as `true`.
          value: true,
        })
        break
      }
      case 'link': {
        const inner = inlineOf(node.children)
        text += inner.text
        marks.push(...shift(inner.marks, start))
        marks.push({
          start,
          end: text.length,
          mark: 'link',
          value: {
            href: node.url,
            ...(node.title ? { title: node.title } : {}),
          },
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
