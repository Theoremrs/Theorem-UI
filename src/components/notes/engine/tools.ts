// SOURCING: the generic binding's `NativeTool` base (packages/loro-editorjs:
// semantic operations, its own presentation, per-block projection patches) over
// the effective block registration `@theorem/document-engine` projects from the
// native route (`descriptorFor`, `toolboxRows`, the declared fields, and the
// document's own `checked` encoding).
//
// One tool implementation serves every kind the roster declares, parameterised
// by that kind's descriptor: what the block renders, whether it takes text, how
// its items are laid out and which marks it may carry all come from the
// descriptor, read per keystroke and per projection from the block's CURRENT
// kind. A kind registered after this build shipped gets a tool, a `+` row and a
// `/` row with no code change -- there is no per-kind branch here, only
// per-declaration behaviour (a text field, an items field, no text at all).
//
// The grammar (./grammar.ts) runs on the tool's own keydown, ahead of the
// browser's insertion, and applies its plan as ONE session transaction: one
// commit, one undo step, no whole-document read.
//
// A projection-class kind is the same descriptor-driven tool with one more
// read: ./projection derives its source from the declaration and the injected
// host answers the native route, and the resolved Markdown is drawn by the
// note's own read-only renderer (../note-excerpt), never by a second dialect.
// Nothing here writes a projection's target.
import type { BlockToolConstructorOptions } from '@editorjs/editorjs'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import {
  NativeTool,
  caretOffsets,
  setCaretOffset,
} from '@theorem/loro-editorjs'
import type {
  BlockId,
  EditorBridge,
  MarkRange,
  NativeToolRegistration,
  Operation,
} from '@theorem/loro-editorjs'
import {
  CHECKLIST_KIND,
  checkedFlags,
  descriptorFor,
  encodeChecked,
  toolboxRows,
} from '@theorem/document-engine'
import type {
  BlockDescriptor,
  BlockField,
  BlockRegistration,
} from '@theorem/document-engine'
import {
  grammarFor,
  opensSlashMenu,
  slashQuery,
  opensReferenceMenu,
  referencePlan,
  referenceQuery,
} from './grammar'
import type { GrammarKinds, GrammarPlan } from './grammar'
import { FloatingMenu } from './slash-menu'
import type { FloatingMenuRow, SlashMenuRow } from './slash-menu'
import { NoteExcerpt } from '../note-excerpt'
import type { ReferenceCandidate, ReferenceLookup } from './reference-lookup'
import {
  deriveProjection,
  isProjectionKind,
  nestedProjectionRequest,
  projectionDiagnosis,
  readNestedProjection,
  readProjection,
  referenceKey,
} from './projection'
import type {
  NoteProjectionHost,
  ProjectionDerivation,
  ProjectionOutcome,
  ProjectionReference,
} from './projection'
import {
  PROJECTION_RENDERERS,
  projectionRendererFor,
} from './projection-renderers'
import type { ProjectionRenderer } from './projection-renderers'

/** What the grammar may ask the registration, built once per registration. */
export function grammarKinds(registration: BlockRegistration): GrammarKinds {
  const byKind = new Map(
    registration.blocks.map((block) => [block.kind, block]),
  )
  return {
    has: (kind) => byKind.has(kind),
    fields: (kind) =>
      (byKind.get(kind)?.dataSchema.fields ?? []).map((field) => field.name),
  }
}

/** The rows `/` offers: the roster's own insert list, in roster order. */
export function slashRows(registration: BlockRegistration): SlashMenuRow[] {
  return toolboxRows(registration).map((row) => ({
    value: row.kind,
    title: row.title,
    shortcut: row.shortcut,
    match: row.kind,
  }))
}

/** The mark keys a kind's text may carry, as its descriptor declares them. */
function markKeysOf(descriptor: BlockDescriptor): string[] {
  return descriptor.inlineTools.map((tool) => tool.markKey)
}

/** The declared field of `type`, when the kind has one. */
function fieldOfType(
  descriptor: BlockDescriptor,
  value: BlockField['value'],
): BlockField | undefined {
  return descriptor.dataSchema.fields.find((field) => field.value === value)
}

/**
 * The plan, as the session's own operations.
 *
 * One list, so the caller hands the whole gesture to one `transact`.
 */
function operationsFor(block: BlockId, plan: GrammarPlan): Operation[] {
  const ops: Operation[] = []
  for (const edit of plan.edits) {
    if (edit.remove > 0)
      ops.push({
        type: 'text-delete',
        block,
        at: { index: edit.at, space: 'utf16' },
        length: { index: edit.remove, space: 'utf16' },
      })
    if (edit.insert.length > 0)
      ops.push({
        type: 'text-insert',
        block,
        at: { index: edit.at, space: 'utf16' },
        text: edit.insert,
      })
  }
  if (plan.mark !== undefined)
    ops.push({
      type: 'mark',
      block,
      range: {
        start: { index: plan.mark.start, space: 'utf16' },
        end: { index: plan.mark.start + plan.mark.length, space: 'utf16' },
      },
      mark: plan.mark.key,
      // A boolean mark is on; a valued mark's value is placed by its own tool.
      value: true,
    })
  if (plan.reference !== undefined)
    ops.push({
      type: 'reference-place',
      block,
      range: {
        start: { index: plan.reference.start, space: 'utf16' },
        end: {
          index: plan.reference.start + plan.reference.length,
          space: 'utf16',
        },
      },
      reference: plan.reference.target,
    })
  if (plan.kind !== undefined)
    ops.push({ type: 'block-kind', block, kind: plan.kind })
  if (plan.attrs !== undefined)
    ops.push({ type: 'block-attrs', block, attrs: plan.attrs })
  return ops
}

/** The input types the bridge applies as its own text edit. */
const TEXT_INPUTS: ReadonlySet<string> = new Set([
  'insertText',
  'insertReplacementText',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
])

/** One run of text under one set of marks. */
interface Run {
  text: string
  marks: string[]
}

/** Text split into runs of one mark set, from `offset` in the block's text. */
function markedRuns(
  text: string,
  marks: readonly MarkRange[],
  offset = 0,
): Run[] {
  const runs: Run[] = []
  for (let index = 0; index < text.length; index += 1) {
    const at = offset + index
    const active = marks
      .filter((mark) => mark.start <= at && at < mark.end)
      .map((mark) => mark.mark)
      .sort()
    const previous = runs[runs.length - 1]
    if (previous !== undefined && previous.marks.join() === active.join())
      previous.text += text[index]
    else runs.push({ text: text[index] ?? '', marks: active })
  }
  return runs
}

/**
 * One block kind's Editor.js tool.
 *
 * The descriptor is the kind the block had when Editor.js created the tool; the
 * block's current kind is read from the model, because a grammar transform or a
 * slash pick converts it in place.
 */
export function createBlockTool(
  descriptor: BlockDescriptor,
  registration: BlockRegistration,
  references?: ReferenceLookup,
  projections?: NoteProjectionHost,
  renderers: Readonly<
    Record<string, ProjectionRenderer>
  > = PROJECTION_RENDERERS,
): NativeToolRegistration['tool'] {
  const kinds = grammarKinds(registration)
  const rows = slashRows(registration)

  return class TheoremBlockTool extends NativeTool<{ text: string }> {
    static readonly kind = descriptor.kind

    /** `+` lists what the roster lists; a surface-placed kind is not offered. */
    static get toolbox(): { title: string } | undefined {
      if (!descriptor.inToolbox) return undefined
      return { title: descriptor.toolbox.title }
    }

    private composing = false
    /** Where the composition began: its caret, and the block's DOM length then. */
    private composition: { caret: number; length: number } | null = null
    private menu: FloatingMenu<string> | null = null
    private referenceMenu: FloatingMenu<ReferenceCandidate> | null = null
    /** Which lookup answer is current: a later keystroke discards an older read. */
    private referenceAsk = 0
    /** Which projection read is current: an answer for an older one is dropped. */
    private projectionAsk = 0
    /** The declaration/revision a read is already in flight for, if any. */
    private projectionPending: string | null = null
    /** The projection last drawn, and the declaration/revision it was drawn for. */
    private projection: { key: string; outcome: ProjectionOutcome } | null =
      null
    /**
     * The React roots the projection's Markdown is drawn by.
     *
     * More than one: a resolved target is drawn block by block, so a projection
     * block inside it can be resolved in its place (one level), and the prose
     * around it is still one run per contiguous group.
     */
    private projectionRoots: Root[] = []
    /** The region the current projection is drawn in, so a redraw can keep it. */
    private projectionDrawn: {
      key: string
      outcome: ProjectionOutcome | undefined
      region: HTMLElement
    } | null = null
    /** One nested projection of the current answer, by parent key and block. */
    private projectionNested = new Map<string, ProjectionOutcome>()
    /** Nested reads already in flight, so a redraw does not repeat them. */
    private projectionNestedPending = new Set<string>()
    /** The parent answer the nested entries belong to. */
    private projectionNestedKey = ''
    /** The accepted-revision listener that retries a projection, if any. */
    private stopProjectionChanges: (() => void) | null = null
    private unsubscribeModel: (() => void) | null = null
    /**
     * Where this tool's own keystroke leaves the caret.
     *
     * A rebuild from a projection loses the DOM's caret, and the bridge puts it
     * back from a Loro cursor captured before the change -- right for a change
     * this block did not author, and one character short for the one it did (a
     * cursor before an insertion stays before it). The tool knows its own
     * gesture, so it states where its keystroke ended and re-asserts that after
     * the browser's own edit has been applied and projected.
     */
    private keystrokeCaret: number | null = null

    constructor(options: BlockToolConstructorOptions) {
      super(options)
      this.stopProjectionChanges =
        projections?.subscribe?.(() => this.revisionAccepted()) ?? null
      this.bindGrammar()
      this.renderModel()
    }

    /**
     * The accepted revision moved with no patch of this block: decide what that
     * means for the projection drawn here.
     *
     * A pinned answer is the pin's, so this note's revision cannot change it --
     * it is left exactly as drawn, which is what keeps a keystroke on a pinned
     * embed from re-rendering it. A live document answer follows the source's
     * head, and a read that has not answered at all (a block written locally
     * but not yet accepted) is retried: both are re-drawn from the new revision.
     */
    private revisionAccepted(): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      // A commit can be the one that removed this block, before Editor.js has
      // destroyed its tool: it has nothing to draw then.
      if (!bridge.session.hasBlock(blockId)) return
      const current = descriptorFor(
        registration,
        bridge.session.blockKind(blockId),
      )
      if (current === undefined) return
      const derived = deriveProjection(
        current,
        bridge.session.blockAttrs(blockId),
      )
      if (derived.kind !== 'projection') return
      // A projection drawn by its own owner follows nothing this note's revision
      // says: the owner reads its target, so a commit here -- this device's or a
      // remote peer's -- leaves the mounted view, and whatever it is running,
      // exactly as it is.
      if (
        projectionRendererFor(renderers, current.rendererBinding) !== undefined
      )
        return
      const settledPinned =
        derived.reference.pinnedRevision !== undefined &&
        this.projection?.outcome.state === 'resolved'
      if (settledPinned) return
      this.projection = null
      this.projectionPending = null
      // The region a pending read drew would otherwise be reused as "the same
      // answer", so the retry has to let it go first.
      this.releaseProjection()
      this.renderModel()
    }

    /** The live model behind this tool, once it is bound to a block. */
    private bound(): { bridge: EditorBridge; blockId: BlockId } {
      return this as unknown as { bridge: EditorBridge; blockId: BlockId }
    }

    // ------------------------------------------------------------ presentation

    protected override createContent(): HTMLElement {
      const element = document.createElement('div')
      element.dataset.kind = descriptor.kind
      element.contentEditable = descriptor.textBearing ? 'true' : 'false'
      if (descriptor.textBearing) element.spellcheck = true
      return element
    }

    protected override setText(_text: string): void {
      // A text patch: the bridge puts the caret back itself, from the Loro cursor
      // it captured before the change, so this rebuild must not move it.
      this.renderModel(false)
    }

    protected override onMarks(_marks: readonly MarkRange[]): void {
      this.renderModel(true)
    }

    protected override onKind(_kind: string): void {
      this.renderModel(true)
    }

    protected override onAttrs(
      _attrs: Readonly<Record<string, unknown>>,
    ): void {
      this.renderModel(true)
    }

    /**
     * Draw the block from the model.
     *
     * With `holdCaret`, the offset this block's caret is at is put back after the
     * rebuild -- for a mark, kind or attribute patch, which the bridge applies
     * without restoring anything. A text patch passes false because the bridge
     * restores the caret itself from the cursor it captured; restoring here too
     * would fight it and lose the character just typed.
     *
     * Only this block's own caret is ever moved: a remote edit to another block
     * must not pull the selection here.
     */
    private renderModel(holdCaret = false): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const element = this.element
      const held = holdCaret ? caretOffsets(element) : null
      const kind = session.blockKind(blockId)
      element.dataset.kind = kind
      const text = session.blockText(blockId)
      const blockMarks = session.blockMarks(blockId)
      const attrs = session.blockAttrs(blockId)
      const current = descriptorFor(registration, kind)
      if (current === undefined) {
        // A kind this build does not declare: its text, and no editing.
        this.releaseProjection()
        element.contentEditable = 'false'
        element.textContent = text
        return
      }
      element.contentEditable = current.textBearing ? 'true' : 'false'
      if (typeof attrs.style === 'string') element.dataset.style = attrs.style
      else delete element.dataset.style
      // The heading's level, so the sheet can set its size without reading the
      // model: a block is one element whatever kind it currently is.
      if (typeof attrs.level === 'number')
        element.dataset.level = String(attrs.level)
      else delete element.dataset.level
      if (current.kind === 'divider') {
        this.releaseProjection()
        element.replaceChildren(document.createElement('hr'))
        return
      }
      if (fieldOfType(current, 'items') !== undefined) {
        this.releaseProjection()
        element.replaceChildren(
          this.itemsElement(current, text, blockMarks, attrs),
        )
      } else if (current.textBearing) {
        this.releaseProjection()
        element.replaceChildren(this.textFragment(text, blockMarks))
      } else {
        element.replaceChildren(this.presenceElement(current, attrs))
      }
      if (held !== null) setCaretOffset(element, held.start)
    }

    /** A text run, with each mark a span the sheet can draw. */
    private textFragment(
      text: string,
      marks: readonly MarkRange[],
      offset = 0,
    ): DocumentFragment {
      const fragment = document.createDocumentFragment()
      for (const run of markedRuns(text, marks, offset)) {
        if (run.marks.length === 0) {
          fragment.appendChild(document.createTextNode(run.text))
          continue
        }
        const span = document.createElement('span')
        span.dataset.mark = run.marks.join(' ')
        span.textContent = run.text
        fragment.appendChild(span)
      }
      return fragment
    }

    /**
     * One line per item, each with its own text run.
     *
     * The lines are separated by real newline text nodes and the bullet is drawn
     * by the sheet, so the element's text is exactly the block's text: an edit
     * the browser reports can be compared with the model without translating.
     */
    private itemsElement(
      current: BlockDescriptor,
      text: string,
      marks: readonly MarkRange[],
      attrs: Readonly<Record<string, unknown>>,
    ): DocumentFragment {
      const fragment = document.createDocumentFragment()
      const isChecklist = current.kind === CHECKLIST_KIND
      const flags = checkedFlags(attrs.checked)
      const lines = text === '' ? [''] : text.split('\n')
      let offset = 0
      lines.forEach((line, index) => {
        if (index > 0) fragment.appendChild(document.createTextNode('\n'))
        const row = document.createElement('span')
        row.className = 'note-item'
        row.dataset.item = String(index)
        if (isChecklist) {
          const isChecked = flags[index] === true
          row.dataset.checked = String(isChecked)
          const box = document.createElement('input')
          box.type = 'checkbox'
          box.checked = isChecked
          box.contentEditable = 'false'
          box.setAttribute('aria-label', 'Done')
          box.addEventListener('mousedown', (event) => event.preventDefault())
          box.addEventListener('change', () => this.toggle(index))
          row.appendChild(box)
        }
        const body = document.createElement('span')
        body.className = 'note-item__text'
        body.appendChild(this.textFragment(line, marks, offset))
        row.appendChild(body)
        fragment.appendChild(row)
        offset += line.length + 1
      })
      return fragment
    }

    /**
     * A bodyless block: its projection when it declares one, else its fields.
     *
     * The declaration decides. A projection-class kind reads its source through
     * the injected host and draws what the route answered; a kind this build
     * cannot read as a projection still draws exactly what it holds, so a dead
     * embed or a roster newer than this build is visible rather than blank.
     */
    private presenceElement(
      current: BlockDescriptor,
      attrs: Readonly<Record<string, unknown>>,
    ): DocumentFragment | HTMLElement {
      const derived = deriveProjection(current, attrs)
      const element = this.element
      if (derived.kind !== 'projection') {
        // The declaration no longer names a projection this build reads (an
        // authored conversion, a newer roster, a malformed source): the
        // renderer that drew one is let go with the region.
        this.releaseProjection()
        if (derived.kind === 'authored') {
          delete element.dataset.projectionState
          delete element.dataset.projectionReason
        } else {
          element.dataset.projectionState = derived.kind
          if (derived.kind === 'malformed') {
            element.dataset.projectionReason = derived.reason
          } else {
            delete element.dataset.projectionReason
          }
        }
        return this.fieldsElement(current, attrs)
      }
      // A projection whose target another owner reads is drawn by the renderer
      // installed for the declaration's binding, and the route is never asked
      // for it: an artifact's source is its own owner's to read, so it cannot
      // travel as a document projection.
      const Renderer = projectionRendererFor(renderers, current.rendererBinding)
      if (Renderer !== undefined)
        return this.installedRenderer(current, derived, Renderer)
      if (projections === undefined) {
        // The seam is mounted but no reader is: say so rather than claim the
        // source is missing. The fields still show what the block holds.
        this.releaseProjection()
        element.dataset.projectionState = 'pending'
        element.dataset.projectionReason = 'No projection reader is mounted.'
        return this.fieldsElement(current, attrs)
      }
      const key = [
        current.kind,
        referenceKey(derived.reference),
        // A live document follows the head this note is at; a pinned one (and
        // a collection, which has no source revision yet) does not, so an edit
        // that does not change the source does not re-read or redraw it.
        derived.reference.type === 'document' &&
        derived.reference.pinnedRevision === undefined
          ? (projections.revision() ?? '')
          : '',
      ].join('\u0000')
      const shown =
        this.projection?.key === key ? this.projection.outcome : undefined
      // An unrelated re-render (a mark patch, a neighbour's edit) leaves the
      // same answer in the same region: the root is not torn down and the
      // Markdown is not rendered again.
      if (
        this.projectionDrawn !== null &&
        this.projectionDrawn.key === key &&
        this.projectionDrawn.outcome === shown
      ) {
        return this.projectionDrawn.region
      }
      if (shown === undefined && this.projectionPending !== key)
        void this.askProjection(projections, key, derived.reference)
      return this.projectionFragment(current, derived, shown, key)
    }

    /** Let go of the region and every React root that drew a projection. */
    private releaseProjection(): void {
      for (const root of this.projectionRoots) root.unmount()
      this.projectionRoots = []
      this.projectionDrawn = null
    }

    /**
     * A projection drawn by its target's own owner.
     *
     * The region is keyed by the reference alone, so an unrelated patch -- a
     * mark elsewhere, a neighbour's edit, a remote change to this note, this
     * note's own accepted revision -- leaves the mounted view, and whatever it
     * is running, in place. A different source lets the old region go first.
     *
     * Nothing here asks the projection route: the owner reads the target, so
     * its source never travels as a document projection.
     */
    private installedRenderer(
      current: BlockDescriptor,
      derived: Extract<ProjectionDerivation, { kind: 'projection' }>,
      Renderer: ProjectionRenderer,
    ): HTMLElement {
      const key = [current.kind, referenceKey(derived.reference)].join('\u0000')
      const drawn = this.projectionDrawn
      if (drawn !== null && drawn.key === key) return drawn.region
      this.releaseProjection()
      // The route answered nothing, so the block carries no route state: a
      // stale one from the kind it held before would describe another source.
      delete this.element.dataset.projectionState
      delete this.element.dataset.projectionReason
      const region = document.createElement('span')
      region.className = 'note-projection note-projection--installed'
      region.dataset.renderer = current.rendererBinding
      region.dataset.source = derived.reference.type
      const root = createRoot(region)
      this.projectionRoots.push(root)
      root.render(createElement(Renderer, { reference: derived.reference }))
      this.projectionDrawn = { key, outcome: undefined, region }
      return region
    }

    /** One projection read, drawn only if it is still the one on screen. */
    private async askProjection(
      host: NoteProjectionHost,
      key: string,
      declared: ProjectionReference,
    ): Promise<void> {
      if (!this.isBound) return
      const { blockId } = this.bound()
      this.projectionAsk += 1
      const ask = this.projectionAsk
      this.projectionPending = key
      const outcome = await readProjection(host, {
        documentId: host.documentId,
        blockId,
        revision: host.revision(),
      })
      if (this.projectionPending === key) this.projectionPending = null
      // A later ask, or this tool being destroyed, bumped the token: the answer
      // is about a projection this block no longer shows.
      if (ask !== this.projectionAsk) return
      if (this.projectionNestedKey !== key) {
        this.projectionNestedKey = key
        this.projectionNested.clear()
        this.projectionNestedPending.clear()
      }
      this.projection = {
        key,
        outcome:
          outcome.state === 'resolved' &&
          outcome.reference !== undefined &&
          referenceKey(outcome.reference) !== referenceKey(declared)
            ? // The route read the block at the revision it has committed, and
              // that block names another source than the one on screen: the
              // local edit has not been accepted yet. Drawing the old source
              // under the new reference would be showing the wrong note.
              {
                state: 'pending',
                reference: declared,
                pinned: declared.pinnedRevision !== undefined,
                blocks: [],
                markdown: '',
                reason: 'the source has not been saved yet',
              }
            : outcome,
      }
      this.renderModel()
    }

    /**
     * The projection as the route answered it, or as this surface is waiting on it.
     *
     * A resolved projection draws its blocks; every other state draws its one
     * line and carries nothing of the target. `reason` is a title, not body text:
     * it says why, and never another note's content.
     */
    private projectionFragment(
      current: BlockDescriptor,
      derived: Extract<ProjectionDerivation, { kind: 'projection' }>,
      outcome: ProjectionOutcome | undefined,
      key: string,
    ): HTMLElement {
      this.releaseProjection()
      const region = document.createElement('span')
      region.className = 'note-projection'
      region.dataset.field = derived.field
      region.dataset.kind = current.kind
      region.dataset.source = derived.reference.type
      region.dataset.state = outcome?.state ?? 'pending'
      if (outcome?.pinned === true) region.dataset.pinned = 'true'
      else delete region.dataset.pinned
      if (outcome?.reason !== undefined) region.dataset.reason = outcome.reason
      else delete region.dataset.reason
      this.element.dataset.projectionState = region.dataset.state
      if (outcome?.reason !== undefined) {
        this.element.dataset.projectionReason = outcome.reason
      } else {
        delete this.element.dataset.projectionReason
      }

      const state = document.createElement('span')
      state.className = 'note-projection__state'
      state.textContent =
        outcome === undefined ? 'Reading…' : projectionDiagnosis(outcome).label
      region.appendChild(state)

      if (outcome?.state === 'resolved') {
        region.dataset.blocks = String(outcome.blocks.length)
        if (outcome.blocks.length === 0) {
          if (outcome.markdown !== '')
            this.mountMarkdown(region, outcome.markdown)
        } else {
          this.mountBlocks(region, outcome, key)
        }
      }
      this.projectionDrawn = { key, outcome, region }
      return region
    }

    /**
     * One resolved target, block by block: prose is a run, a projection block is
     * resolved in its place (one nested level).
     *
     * The nested block's own Markdown is the fence a reader would otherwise see;
     * asking the route for it at the PARENT's revision is what makes a pinned
     * source show the block it held then, without a head read.
     */
    private mountBlocks(
      region: HTMLElement,
      parent: ProjectionOutcome,
      key: string,
    ): void {
      let run: string[] = []
      const flush = () => {
        if (run.length === 0) return
        this.mountMarkdown(region, run.join('\n\n'))
        run = []
      }
      for (const block of parent.blocks) {
        const declared = descriptorFor(registration, block.kind)
        const nested =
          isProjectionKind(declared) &&
          parent.documentId !== undefined &&
          parent.revision !== undefined
        if (!nested) {
          run.push(block.markdown)
          continue
        }
        flush()
        region.appendChild(this.nestedRegion(parent, block, key))
      }
      flush()
    }

    /** The note's own read-only renderer, for one run of the target's Markdown. */
    private mountMarkdown(region: HTMLElement, markdown: string): void {
      // A projection is Markdown of a note, so it is drawn by the same component
      // an excerpt is: never raw HTML and never a second Markdown dialect. A
      // link in it is validated by that renderer's own URL rule.
      const body = document.createElement('div')
      body.className = 'note-projection__markdown'
      region.appendChild(body)
      const root = createRoot(body)
      this.projectionRoots.push(root)
      root.render(createElement(NoteExcerpt, { markdown }))
    }

    /** One projection block found inside a resolved target, read at its revision. */
    private nestedRegion(
      parent: ProjectionOutcome,
      block: { readonly blockId: string; readonly kind: string },
      key: string,
    ): HTMLElement {
      const nestedKey = `${key}\u0000${block.blockId}`
      const outcome = this.projectionNested.get(nestedKey)
      const region = document.createElement('span')
      region.className = 'note-projection note-projection--nested'
      region.dataset.nested = block.blockId
      region.dataset.kind = block.kind
      region.dataset.state = outcome?.state ?? 'pending'
      const label = document.createElement('span')
      label.className = 'note-projection__state'
      label.textContent =
        outcome === undefined ? 'Reading…' : projectionDiagnosis(outcome).label
      region.appendChild(label)
      if (outcome?.state === 'resolved' && outcome.markdown !== '') {
        this.mountMarkdown(region, outcome.markdown)
      }
      if (
        outcome === undefined &&
        !this.projectionNestedPending.has(nestedKey)
      ) {
        const host = projections
        const request = nestedProjectionRequest(parent, block.blockId, [])
        if (host !== undefined && request !== undefined) {
          this.projectionNestedPending.add(nestedKey)
          const ask = this.projectionAsk
          void readNestedProjection(host, parent, block.blockId, []).then(
            (answer) => {
              this.projectionNestedPending.delete(nestedKey)
              if (
                answer === undefined ||
                ask !== this.projectionAsk ||
                this.projectionNestedKey !== key
              )
                return
              this.projectionNested.set(nestedKey, answer)
              // The parent answer is the same, so its drawn region would be
              // reused; the nested one has to be drawn again.
              this.releaseProjection()
              this.renderModel()
            },
          )
        }
      }
      return region
    }

    /** A kind that carries no text: its declared fields, as the document has them. */
    private fieldsElement(
      current: BlockDescriptor,
      attrs: Readonly<Record<string, unknown>>,
    ): DocumentFragment {
      const fragment = document.createDocumentFragment()
      const label = document.createElement('span')
      label.className = 'note-field__kind'
      label.textContent = current.toolbox.title
      fragment.appendChild(label)
      for (const field of current.dataSchema.fields) {
        const value = attrs[field.name]
        if (value === undefined) continue
        const row = document.createElement('span')
        row.className = 'note-field'
        row.dataset.field = field.name
        row.textContent = String(value)
        fragment.appendChild(row)
      }
      return fragment
    }

    /**
     * Flip one checklist line's flag, as the document stores it.
     *
     * All-false is stored as no value at all (`set_checked` deletes it), so the
     * write is the document's own encoding, not a client's.
     */
    private toggle(index: number): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const flags = checkedFlags(session.blockAttrs(blockId).checked)
      const lines = session.blockText(blockId).split('\n')
      while (flags.length < lines.length) flags.push(false)
      flags[index] = !(flags[index] === true)
      try {
        session.updateAttrs(
          { block: blockId, attrs: { checked: encodeChecked(flags) } },
          { group: `check:${blockId}` },
        )
      } catch {
        // A refused flag leaves the document as it was.
      }
      this.renderModel()
    }

    // ---------------------------------------------------------------- grammar

    private bindGrammar(): void {
      if (!this.isBound || this.readOnly) return
      const element = this.element
      element.addEventListener('compositionstart', () => {
        this.composing = true
        const offsets = caretOffsets(element)
        this.composition = {
          caret: offsets?.end ?? 0,
          length: element.textContent.length,
        }
      })
      // After the bridge's own listener, which has taken the composed text into
      // the model: the caret goes after what was composed, not back to where the
      // cursor was before it (a cursor captured before an insertion stays there).
      element.addEventListener('compositionend', () => {
        this.composing = false
        const began = this.composition
        this.composition = null
        if (began === null || !this.isBound) return
        const length = this.element.textContent.length
        setCaretOffset(
          this.element,
          Math.max(0, began.caret + (length - began.length)),
        )
      })
      element.addEventListener('keydown', (event) => this.onKeyDown(event))
      // After the bridge's own beforeinput listener, which has already applied
      // the edit and projected it: the caret this keystroke leaves goes back.
      element.addEventListener('beforeinput', (event) => this.afterInput(event))
      element.addEventListener('blur', () => this.closeMenus())
      // The menu follows the block's text, not a DOM event: the bridge applies a
      // typed character itself, so no `input` event is dispatched for it.
      const session = this.bound().bridge.session
      this.unsubscribeModel = session.subscribe(() => this.onTyped())
    }

    private onKeyDown(event: KeyboardEvent): void {
      if (this.menu?.handleKey(event) === true) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (this.referenceMenu?.handleKey(event) === true) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (this.composing || !this.isBound) return
      const offsets = caretOffsets(this.element)
      if (offsets === null || offsets.start !== offsets.end) return
      // Where this keystroke would leave the caret, if the browser inserts it.
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key.length === 1) this.keystrokeCaret = offsets.start + 1
        else if (event.key === 'Backspace')
          this.keystrokeCaret = Math.max(0, offsets.start - 1)
        else if (event.key === 'Delete') this.keystrokeCaret = offsets.start
      }
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const kind = session.blockKind(blockId)
      const current = descriptorFor(registration, kind)
      const context = {
        text: session.blockText(blockId),
        caret: offsets.start,
        typed: event.key,
        kind,
        marks: current === undefined ? [] : markKeysOf(current),
        kinds,
        composing: this.composing,
        modified:
          event.metaKey || event.ctrlKey || event.altKey || event.isComposing,
      }
      if (opensSlashMenu(context)) {
        this.openMenu()
        return
      }
      // `@` opens the object lookup; the character itself is the browser's to
      // insert, so the model says what the person sees (Escape leaves it as the
      // literal at-sign they typed).
      if (opensReferenceMenu(context)) {
        this.openReferenceMenu()
        return
      }
      // Enter ends the line: another item in a list, a new block anywhere else.
      //
      // Editor.js's own block events never see this keystroke -- the tool applies
      // every typed change itself, on the element -- so Editor.js's idea of the
      // current block can be any block the pointer last touched. The split is the
      // tool's to make, through the session, with the caret carried to the line it
      // made.
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault()
        if (
          current !== undefined &&
          fieldOfType(current, 'items') !== undefined
        )
          this.enterItem(offsets.start)
        else this.splitAt(offsets.start)
        return
      }
      const plan = grammarFor(context)
      if (plan === null) return
      event.preventDefault()
      // The trigger is the grammar's punctuation, not the person's text.
      this.keystrokeCaret = null
      this.applyPlan(plan)
    }

    /**
     * Put the caret back where this keystroke left it.
     *
     * Only for the input types the bridge applies as text edits: a composition
     * owns its own caret, and a paste lands wherever its own handler put it.
     */
    private afterInput(event: Event): void {
      const target = this.keystrokeCaret
      this.keystrokeCaret = null
      if (target === null || this.composing || !this.isBound) return
      const inputType = (event as InputEvent).inputType
      if (!TEXT_INPUTS.has(inputType)) return
      setCaretOffset(this.element, target)
    }

    /**
     * The block's text changed under a menu: narrow it, or close it.
     *
     * The caret is the one this keystroke leaves, not the one the DOM still
     * reports: the model change is projected before the caret is put back.
     */
    private onTyped(): void {
      if (!this.isBound) return
      const text = this.bound().bridge.session.blockText(this.bound().blockId)
      const caret =
        this.keystrokeCaret ?? caretOffsets(this.element)?.start ?? text.length
      if (this.referenceMenu?.isOpen === true) {
        const found = referenceQuery(text, caret)
        if (found === null) {
          this.referenceMenu.close()
          return
        }
        void this.askReferences(found.query)
        return
      }
      const menu = this.menu
      if (menu === null) return
      const found = slashQuery(text, caret)
      if (found === null) {
        menu.close()
        return
      }
      menu.filter(found.query)
    }

    /** One transaction for the whole transform. */
    private applyPlan(plan: GrammarPlan): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const parent = session.parentOf(blockId)
      const index = session.childIds(parent).indexOf(blockId)
      const ops = operationsFor(blockId, plan)
      if (plan.after !== undefined)
        ops.push({
          type: 'block-add',
          parent,
          index: index + 1,
          kind: plan.after.kind,
          text: plan.after.text,
        })
      let following: BlockId | null = null
      try {
        session.transact(ops, { group: `grammar:${blockId}` })
      } catch {
        // A refusal leaves the typed text as it was typed.
        return
      }
      if (plan.after !== undefined) {
        const siblings = session.childIds(parent)
        following = siblings[siblings.indexOf(blockId) + 1] ?? null
      }
      if (plan.caret === 'after') {
        this.focusBlock(following)
        return
      }
      setCaretOffset(this.element, plan.caret)
    }

    /**
     * Enter inside a list: one more line, in the same transaction.
     *
     * On an empty last line it is the person leaving the list instead: the empty
     * line goes, and a list left with none of its own becomes the paragraph they
     * are now writing. That is what makes a list stop: without it, every Enter
     * adds another empty bullet with no way out but the menu.
     */
    private enterItem(caret: number): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const text = session.blockText(blockId)
      const before = text.slice(0, Math.max(0, Math.min(caret, text.length)))
      const lastLine =
        text === '' || before.split('\n').length === text.split('\n').length
      const empty = /(^|\n)$/.test(before)
      if (!lastLine || !empty) {
        this.newItem(caret)
        return
      }
      if (text === '') {
        try {
          session.transact(
            [{ type: 'block-kind', block: blockId, kind: 'paragraph' }],
            { group: `item-end:${blockId}` },
          )
        } catch {
          return
        }
        return
      }
      // The empty trailing line goes; the list keeps the lines above it. (The
      // caret is after that line's break, which is why the break is at caret-1.)
      const at = Math.max(0, caret - 1)
      try {
        session.transact(
          [
            {
              type: 'text-delete',
              block: blockId,
              at: { index: at, space: 'utf16' },
              length: { index: 1, space: 'utf16' },
            },
          ],
          { group: `item-end:${blockId}` },
        )
      } catch {
        return
      }
      setCaretOffset(this.element, at)
    }

    /** Enter inside a list: one more line, in the same transaction. */
    private newItem(caret: number): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      try {
        bridge.session.insertText(
          { block: blockId, at: { index: caret, space: 'utf16' }, text: '\n' },
          { group: `item:${blockId}` },
        )
      } catch {
        return
      }
      setCaretOffset(this.element, caret + 1)
    }

    /**
     * Enter: this block becomes two, and the caret goes to the line it made.
     *
     * One session transaction, like every other gesture here, so the split is
     * one undo step. The caret moves to the start of the second block -- a person
     * pressing Enter types on the line they just made, not back where they were.
     */
    private splitAt(caret: number): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const parent = session.parentOf(blockId)
      const index = session.childIds(parent).indexOf(blockId)
      try {
        session.splitBlock(
          { block: blockId, at: { index: caret, space: 'utf16' } },
          { group: `split:${blockId}` },
        )
      } catch {
        return
      }
      this.focusBlock(session.childIds(parent)[index + 1] ?? null)
    }

    /** Put the caret at the start of a sibling block, by its durable id. */
    private focusBlock(block: BlockId | null): void {
      if (block === null) return
      // Searched within this editor: the same note can be open in two panes, and
      // the same block id then names two elements. The one this tool draws is the
      // one the caret belongs in. (`codex-editor` is Editor.js's own wrapper --
      // the element the sheet's note-engine rules are written against.)
      const root =
        this.element.closest('.codex-editor') ??
        this.element.closest('[data-note-engine]') ??
        this.element.ownerDocument
      const element = root.querySelector<HTMLElement>(
        `[data-block-id="${block}"]`,
      )
      if (element === null) return
      element.focus()
      setCaretOffset(element, 0)
    }

    // ------------------------------------------------------------- slash menu

    private openMenu(): void {
      this.menu ??= new FloatingMenu<string>({
        doc: this.element.ownerDocument,
        label: 'Insert a block',
        empty: 'No block by that name',
        onChoose: (kind) => this.convert(kind),
        onClose: () => undefined,
      })
      this.menu.open(rows, this.caretRect())
    }

    // ------------------------------------------------------- object lookup

    /**
     * Open the `@` lookup, and ask for the first page of it.
     *
     * Nothing to ask (a host with no lookup) means nothing opens: the `@` stays
     * the character the person typed rather than becoming a menu that cannot
     * answer.
     */
    private openReferenceMenu(): void {
      if (references === undefined) return
      this.referenceMenu ??= new FloatingMenu<ReferenceCandidate>({
        doc: this.element.ownerDocument,
        label: 'Reference an object',
        empty: 'No object by that name',
        onChoose: (candidate) => this.placeReference(candidate),
        onClose: () => {
          this.referenceAsk += 1
        },
      })
      this.referenceMenu.open([], this.caretRect(), '', 'Looking…')
      void this.askReferences('')
    }

    /**
     * Ask the host for what the typed query names, and show the answer.
     *
     * The `@` is typed by the browser and reaches the model after this keystroke,
     * so the query is read from the model when the answer is drawn; a later
     * keystroke's answer is the one that stays (the token, not the order the
     * reads finish in).
     */
    private async askReferences(query: string): Promise<void> {
      if (references === undefined || this.referenceMenu?.isOpen !== true)
        return
      this.referenceAsk += 1
      const ask = this.referenceAsk
      let found: readonly ReferenceCandidate[] = []
      try {
        found = await references.search(query)
      } catch {
        found = []
      }
      // A closed menu bumped the token, so the token is the only check needed:
      // an answer that arrives after the menu closed (or after a later
      // keystroke) is discarded rather than drawn.
      if (ask !== this.referenceAsk) return
      if (!this.isBound) return
      const menu: FloatingMenuRow<ReferenceCandidate>[] = found.map(
        (candidate) => ({
          value: candidate,
          title: candidate.label,
          ...(candidate.detail === undefined
            ? {}
            : { detail: candidate.detail }),
        }),
      )
      this.referenceMenu.open(menu, this.caretRect(), query)
    }

    /**
     * Replace the typed `@query` with the chosen object, in one transaction.
     *
     * The plan is the grammar's, so the reference is placed by the same
     * `reference-place` operation the binding uses for any typed reference: one
     * commit, one undo step, and a target the canonical read path keeps.
     */
    private placeReference(candidate: ReferenceCandidate): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const text = session.blockText(blockId)
      const caret =
        this.keystrokeCaret ?? caretOffsets(this.element)?.start ?? text.length
      const plan = referencePlan(text, caret, {
        label: candidate.label,
        target: candidate.target,
      })
      if (plan === null) return
      this.applyPlan(plan)
    }

    private closeMenus(): void {
      this.menu?.close()
      this.referenceMenu?.close()
    }

    private caretRect(): { left: number; top: number } {
      const selection = this.element.ownerDocument.getSelection()
      if (selection !== null && selection.rangeCount > 0) {
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        if (rect.width > 0 || rect.height > 0 || rect.top > 0)
          return { left: rect.left, top: rect.bottom }
      }
      const fallback = this.element.getBoundingClientRect()
      return { left: fallback.left, top: fallback.bottom }
    }

    /**
     * The picked kind: the trigger text leaves the block and the kind changes, in
     * one transaction.
     */
    private convert(kind: string): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const offsets = caretOffsets(this.element)
      const caret = offsets?.start ?? session.blockText(blockId).length
      const found = slashQuery(session.blockText(blockId), caret)
      const ops: Operation[] = []
      if (found !== null)
        ops.push({
          type: 'text-delete',
          block: blockId,
          at: { index: found.start, space: 'utf16' },
          length: { index: caret - found.start, space: 'utf16' },
        })
      if (kind !== session.blockKind(blockId))
        ops.push({ type: 'block-kind', block: blockId, kind })
      if (ops.length === 0) return
      try {
        session.transact(ops, { group: `slash:${blockId}` })
      } catch {
        return
      }
      this.element.focus()
      setCaretOffset(this.element, found?.start ?? 0)
    }

    override destroy(): void {
      // An answer that arrives after this tool is gone draws nothing.
      this.projectionAsk += 1
      this.projectionPending = null
      this.projection = null
      this.stopProjectionChanges?.()
      this.stopProjectionChanges = null
      this.projectionNested.clear()
      this.projectionNestedPending.clear()
      this.releaseProjection()
      this.menu?.close()
      this.menu = null
      this.referenceMenu?.close()
      this.referenceMenu = null
      this.unsubscribeModel?.()
      this.unsubscribeModel = null
      super.destroy()
    }
  }
}

/**
 * Every kind the roster declares, as the tools Editor.js mounts.
 *
 * One class per kind, created once per registration, so two editors over the
 * same roster share them (Editor.js copies tool configuration, not classes).
 *
 * `options.references` is what `@` looks objects up in; a host that passes none
 * offers the block menus and no object lookup. `options.projections` is the read
 * a projection block draws its source from; without one, such a block shows its
 * stored source and says it was not read.
 */
export function nativeToolsFor(
  registration: BlockRegistration,
  options: {
    readonly references?: ReferenceLookup
    readonly projections?: NoteProjectionHost
    /**
     * The renderers installed for projections another owner reads, by the
     * declaration's `rendererBinding`. Defaults to this build's own table; a
     * host or a component test mounts its own by passing one.
     */
    readonly renderers?: Readonly<Record<string, ProjectionRenderer>>
  } = {},
): NativeToolRegistration[] {
  const renderers = options.renderers ?? PROJECTION_RENDERERS
  return registration.blocks.map((descriptor) => ({
    kind: descriptor.kind,
    tool: createBlockTool(
      descriptor,
      registration,
      options.references,
      options.projections,
      renderers,
    ),
  }))
}
