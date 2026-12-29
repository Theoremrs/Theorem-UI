// The composer's Editor.js tools over the Automerge page binding.
//
// `mountPage` owns the page and the Editor.js lifecycle. Each composer kind is
// a tool that draws its own DOM and attaches a `PageTextSurface`: the binding
// reads the person's edits through `read` and draws remote/undo changes through
// `write`, never parsing the tool's DOM. Prose keeps the composer's directive
// chips and mark spans; code keeps its CodeMirror surface.
import type { BlockToolConstructorOptions } from '@editorjs/editorjs'
import {
  PageEditError,
  attachPageSurface,
  blockView,
  checkedFlags,
  fromElement,
  itemsHtml,
  marksOf,
  textOfData,
  toHtml,
  toolFor,
} from '@theorem/automerge-editorjs'
import type {
  MarkSpan,
  PageCapabilities,
  PageSession,
  PageTextSurface,
  SurfaceText,
  ToolSettings,
} from '@theorem/automerge-editorjs'
import { grammarFor, pairTakenBack } from '@/components/notes/engine/grammar'
import type {
  GrammarKinds,
  GrammarPlan,
} from '@/components/notes/engine/grammar'
import { codeSurfaceOf, createCodeSurface } from './composer-code-block'
import type { CodeSurface } from './composer-code-block'
import { caretOffsets, setCaretOffset } from './composer-dom'
import { blockDirectives } from './composer-directive-text'
import {
  applyDraftOperations,
  blockAttrs,
  blockText,
  childIds,
  COMPOSER_KINDS,
  exitCodeOps,
  newBlockId,
  parentOf,
} from './composer-draft'
import type { BlockId, DraftOperation } from './composer-draft'
import { descriptorFor } from '@/lib/pages/registry/registry'
import type { BlockRegistration } from '@/lib/pages/registry/registry'

/** What the composer's tools need from the mounted page. */
export interface ComposerToolContext {
  readonly session: PageSession
  readonly capabilities: PageCapabilities
  readonly registration: BlockRegistration
  /** Write the person's pending DOM edits into the page now. */
  readonly flush: () => void
  /** Undo/redo of the draft, after any pending DOM edit is written. */
  readonly history: (direction: 'undo' | 'redo') => boolean
}

const PROFILE = new Set<string>(COMPOSER_KINDS)

/** The kinds the profile offers, from the roster's own registration. */
function profileRegistration(
  registration: BlockRegistration,
): BlockRegistration {
  return {
    ...registration,
    blocks: registration.blocks.filter((block) => PROFILE.has(block.kind)),
  }
}

/** The grammar's view of the registration: what kinds and fields it declares. */
function grammarKinds(registration: BlockRegistration): GrammarKinds {
  const byKind = new Map(
    registration.blocks.map((block) => [block.kind, block]),
  )
  return {
    has: (kind) => byKind.has(kind),
    fields: (kind) =>
      (byKind.get(kind)?.dataSchema.fields ?? []).map((field) => field.name),
  }
}

/** The plan as page operations, in one transaction. */
function operationsFor(block: BlockId, plan: GrammarPlan): DraftOperation[] {
  const ops: DraftOperation[] = []
  for (const edit of plan.edits) {
    ops.push({
      type: 'text',
      block,
      index: edit.at,
      remove: edit.remove,
      insert: edit.insert,
    })
  }
  if (plan.kind !== undefined) {
    ops.push({
      type: 'kind',
      block,
      kind: plan.kind,
      ...(plan.attrs === undefined ? {} : { attrs: plan.attrs }),
    })
  } else if (plan.attrs !== undefined) {
    ops.push({ type: 'attrs', block, attrs: plan.attrs })
  }
  if (plan.mark !== undefined) {
    ops.push({
      type: 'mark',
      block,
      start: plan.mark.start,
      end: plan.mark.start + plan.mark.length,
      mark: plan.mark.key,
      value: true,
      // A pair that was typed is closed: the words that follow it are plain.
      expand: 'none',
    })
  }
  return ops
}

/** A block element that is still in the document. */
function blockElement(block: BlockId): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(
    `[data-block-id="${block}"]`,
  )) {
    if (element.isConnected) return element
  }
  return null
}

/** Fence openings whose code tool is about to be mounted by the binding. */
const fenceOpenings = new Set<BlockId>()

interface ToolData {
  text?: unknown
  html?: unknown
  level?: unknown
  language?: unknown
  style?: unknown
}

/** Attributes the tool draws on its root element. */
function attrsFromData(kind: string, data: ToolData): Record<string, unknown> {
  switch (kind) {
    case 'heading':
      return { level: typeof data.level === 'number' ? data.level : 2 }
    case 'code':
      return {
        language: typeof data.language === 'string' ? data.language : '',
      }
    case 'list':
      return {
        style: typeof data.style === 'string' ? data.style : 'unordered',
      }
    default:
      return {}
  }
}

/** One composer block's Editor.js tool. */
function composerTool(
  kind: string,
  context: ComposerToolContext,
): ToolSettings['class'] {
  return class ComposerPageTool {
    static get isReadOnlySupported() {
      return true
    }

    /** The composer owns Enter, Tab and the block's own keys. */
    static get enableLineBreaks() {
      return true
    }

    private readonly session: PageSession
    private readonly capabilities: PageCapabilities
    private readonly registration: BlockRegistration
    private readonly context: ComposerToolContext
    private readonly blockId: BlockId
    /** Editor.js probes a tool's config before a block exists: unbound. */
    private readonly bound: boolean
    private readonly readOnly: boolean
    private readonly element: HTMLElement
    private readonly kinds: GrammarKinds
    private readonly listeners: Array<() => void> = []
    private readonly attrs: Record<string, unknown>
    private text: string
    private marks: MarkSpan[]
    private flags: boolean[]
    private code: CodeSurface | null = null
    private composing = false
    private keystrokeCaret: number | null = null
    private fence: boolean
    private destroyed = false

    constructor(
      options: Omit<BlockToolConstructorOptions, 'block'> & {
        block?: BlockToolConstructorOptions['block']
      },
    ) {
      this.context = context
      this.session = context.session
      this.capabilities = context.capabilities
      this.registration = context.registration
      const probed = options.block?.id
      this.blockId = probed ?? ''
      this.bound =
        probed !== undefined && context.session.doc.blocks[probed] !== undefined
      this.readOnly = options.readOnly === true
      this.kinds = grammarKinds(profileRegistration(context.registration))
      this.attrs = attrsFromData(kind, options.data as ToolData)
      const parsed = textOfData(
        options.data as { text?: unknown; html?: unknown },
        kind === 'checklist',
      )
      this.text = parsed.text
      this.marks = parsed.marks
      this.flags = parsed.flags ?? []
      this.fence =
        this.bound && kind === 'code' && fenceOpenings.delete(this.blockId)
      this.element = document.createElement('div')
      this.element.dataset.blockId = this.blockId
      this.element.dataset.kind = kind
      this.paint()
      attachPageSurface(this.element, this.surface())
      this.bindInput()
    }

    render(): HTMLElement {
      return this.element
    }

    save(): Record<string, unknown> {
      const { text, marks, flags } = this.read()
      switch (kind) {
        case 'heading':
          return {
            text: toHtml(text, marks),
            level: this.attrs.level ?? 2,
          }
        case 'code':
          return {
            text: toHtml(text, []),
            language:
              typeof this.attrs.language === 'string'
                ? this.attrs.language
                : null,
          }
        case 'list':
          return { html: itemsHtml(text, marks, null) }
        case 'checklist':
          return { html: itemsHtml(text, marks, flags ?? this.flags) }
        case 'divider':
          return {}
        default:
          return { text: toHtml(text, marks) }
      }
    }

    destroy(): void {
      this.destroyed = true
      for (const stop of this.listeners.splice(0)) stop()
      this.code?.destroy()
      this.code = null
      // Editor.js owns the tool root. Removing it separately during a
      // block replacement makes its observer look for a nonexistent new
      // root in that mutation and breaks subsequent input notifications.
    }

    // ------------------------------------------------------------- the surface

    private surface(): PageTextSurface {
      return {
        read: () => this.read(),
        write: (text, marks, flags) => this.write(text, marks, flags),
        caret: () => this.caret(),
        setCaret: (index) => this.setCaret(index),
      }
    }

    private read(): SurfaceText {
      if (!this.bound) return { text: this.text, marks: [] }
      if (kind === 'code') {
        return { text: this.code?.text() ?? this.text, marks: [] }
      }
      if (kind === 'divider') return { text: '', marks: [] }
      if (kind !== 'list' && kind !== 'checklist') {
        return fromElement(this.element)
      }
      let text = ''
      const marks: MarkSpan[] = []
      const flags: boolean[] = []
      const items = [...this.element.children].filter((child) =>
        child.classList.contains('note-item'),
      )
      items.forEach((item, index) => {
        if (index > 0) text += '\n'
        const content =
          item.querySelector<HTMLElement>('.note-item__text') ?? item
        const parsed = fromElement(content)
        for (const mark of parsed.marks) {
          marks.push({
            ...mark,
            start: mark.start + text.length,
            end: mark.end + text.length,
          })
        }
        text += parsed.text
        if (kind === 'checklist') {
          const box = item.querySelector<HTMLInputElement>(
            'input[type="checkbox"]',
          )
          flags.push(
            box?.checked ?? item.getAttribute('data-checked') === 'true',
          )
        }
      })
      return kind === 'checklist' ? { text, marks, flags } : { text, marks }
    }

    private write(
      text: string,
      marks: readonly MarkSpan[],
      flags: readonly boolean[] | null,
    ): void {
      if (this.destroyed) return
      this.text = text
      this.marks = [...marks]
      if (!this.bound) return
      if (flags !== null) this.flags = [...flags]
      const held = this.caret()
      this.paint()
      if (held !== null) this.setCaret(held)
    }

    private caret(): number | null {
      if (!this.bound) return null
      if (kind === 'code') return this.code?.caret() ?? null
      if (kind === 'divider') return null
      const offsets = caretOffsets(this.element)
      if (offsets === null || offsets.start !== offsets.end) return null
      return offsets.start
    }

    private setCaret(index: number): void {
      if (!this.bound) return
      if (kind === 'code') {
        this.code?.setCaret(index)
        return
      }
      if (kind === 'divider') return
      this.element.focus({ preventScroll: true })
      setCaretOffset(this.element, index)
    }

    // ------------------------------------------------------------- presentation

    private paint(): void {
      const descriptor = descriptorFor(this.registration, kind)
      this.element.dataset.kind = kind
      if (!this.bound) {
        this.element.contentEditable = 'false'
        if (kind === 'code') this.element.textContent = this.text
        return
      }
      if (kind === 'code') {
        this.element.classList.add('composer-code-block')
        this.element.contentEditable = 'false'
        delete this.element.dataset.level
        delete this.element.dataset.style
        if (this.attrs.language)
          this.element.dataset.language = String(this.attrs.language)
        else delete this.element.dataset.language
        this.ensureCode()
        this.code?.setText(this.text)
        this.code?.setLanguage(
          typeof this.attrs.language === 'string' ? this.attrs.language : '',
        )
        return
      }
      this.element.classList.remove('composer-code-block')
      this.element.contentEditable =
        !this.readOnly && descriptor?.textBearing === true ? 'true' : 'false'
      if (descriptor?.textBearing === true) this.element.spellcheck = true
      // A line break the person typed is a `\n` in the text: shown as a break, and kept by the browser when
      // they type after it (a collapsible newline at the end of a text node is dropped on the next edit).
      // A list draws its own lines.
      this.element.style.whiteSpace =
        kind === 'list' || kind === 'checklist' ? '' : 'pre-wrap'
      if (kind === 'heading') {
        this.element.dataset.level = String(this.attrs.level ?? 2)
      } else {
        delete this.element.dataset.level
      }
      if (kind === 'list') {
        this.element.dataset.style =
          typeof this.attrs.style === 'string' ? this.attrs.style : 'unordered'
      } else {
        delete this.element.dataset.style
      }
      if (kind === 'divider') {
        this.element.replaceChildren(document.createElement('hr'))
        return
      }
      if (descriptor === undefined) {
        this.element.textContent = this.text
        return
      }
      if (kind === 'list' || kind === 'checklist') {
        this.element.replaceChildren(this.items())
        return
      }
      this.element.replaceChildren()
      if (this.text === '') {
        this.element.append(document.createElement('br'))
        return
      }
      this.appendMarked(this.element, this.text, this.marks, 0)
      // A last line break shows only with a line after it: the placeholder `<br>` is not text.
      if (this.text.endsWith('\n'))
        this.element.append(document.createElement('br'))
    }

    /** A block's text, with each mark a nested span and each directive a chip. */
    private appendMarked(
      parent: HTMLElement,
      text: string,
      marks: readonly MarkSpan[],
      offset: number,
    ): void {
      const directives = blockDirectives(text, marks, offset)
      const points = new Set<number>([0, text.length])
      for (const mark of marks) {
        points.add(Math.max(0, Math.min(text.length, mark.start - offset)))
        points.add(Math.max(0, Math.min(text.length, mark.end - offset)))
      }
      for (const directive of directives) {
        points.add(directive.from)
        points.add(directive.to)
      }
      const edges = [...points].sort((a, b) => a - b)
      let chip: HTMLElement | null = null
      let chipKey = ''
      for (let index = 0; index + 1 < edges.length; index += 1) {
        const from = edges[index]!
        const to = edges[index + 1]!
        if (to <= from) continue
        const at = offset + from
        const active = marks
          .filter((mark) => mark.start <= at && mark.end >= at + (to - from))
          .sort((a, b) => a.name.localeCompare(b.name))
        const directive = directives.find(
          (found) => from >= found.from && to <= found.to,
        )
        const nextChip = directive ? `${directive.from}:${directive.to}` : ''
        if (nextChip !== chipKey) {
          chip = null
          chipKey = nextChip
        }
        let host = parent
        if (directive !== undefined) {
          if (chip === null) {
            chip = document.createElement('span')
            chip.dataset.chip = 'true'
            chip.dataset.slot = 'composer-directive-chip'
            chip.dataset.directiveType = directive.type
            chip.dataset.label = directive.label
            chip.className = 'theorem-composer-directive'
            chip.setAttribute(
              'aria-label',
              `${directive.type}: ${directive.label}`,
            )
            parent.append(chip)
          }
          host = chip
        }
        let container = host
        for (const mark of active) {
          const span = document.createElement('span')
          span.dataset.mark = mark.name
          span.dataset.value = JSON.stringify(mark.value)
          container.append(span)
          container = span
        }
        container.append(document.createTextNode(text.slice(from, to)))
      }
    }

    /** A list's items: one line each, with the marker drawn rather than stored. */
    private items(): DocumentFragment {
      const fragment = document.createDocumentFragment()
      const lines = this.text === '' ? [''] : this.text.split('\n')
      let offset = 0
      lines.forEach((line, index) => {
        if (index > 0) fragment.append('\n')
        const element = document.createElement('span')
        element.className = 'note-item'
        element.dataset.item = String(index)
        if (kind === 'checklist') {
          const checked = this.flags[index] === true
          element.dataset.checked = checked ? 'true' : 'false'
          const box = document.createElement('input')
          box.type = 'checkbox'
          box.checked = checked
          box.contentEditable = 'false'
          box.setAttribute('aria-label', 'Done')
          box.addEventListener('mousedown', (event) => event.preventDefault())
          box.addEventListener('click', () => this.toggle(index))
          element.append(box)
        }
        const content = document.createElement('span')
        content.className = 'note-item__text'
        if (line === '') content.append(document.createElement('br'))
        else this.appendMarked(content, line, this.marks, offset)
        element.append(content)
        fragment.append(element)
        offset += line.length + 1
      })
      return fragment
    }

    /** A checklist flag: one `setChecked` write, from the line it belongs to. */
    private toggle(index: number): void {
      const flags = this.flags.slice()
      while (flags.length <= index) flags.push(false)
      flags[index] = !(flags[index] === true)
      try {
        this.session.setChecked(this.blockId, flags)
      } catch {
        // A roster that does not declare the checklist keeps the block as it is.
      }
    }

    // ------------------------------------------------------------------- code

    private ensureCode(): void {
      if (this.code !== null) return
      const session = this.session
      const blockId = this.blockId
      const capabilities = this.capabilities
      this.code = createCodeSurface(
        this.element,
        {
          readOnly: this.readOnly,
          text: () => blockText(session, blockId),
          edit: (change) => {
            const ops: DraftOperation[] = []
            if (change.deleted > 0) {
              ops.push({
                type: 'text',
                block: blockId,
                index: change.index,
                remove: change.deleted,
                insert: '',
              })
            }
            if (change.inserted !== '') {
              ops.push({
                type: 'text',
                block: blockId,
                index: change.index,
                remove: 0,
                insert: change.inserted,
              })
            }
            if (ops.length === 0) return
            try {
              applyDraftOperations(
                session,
                capabilities,
                ops,
                `code:${blockId}`,
              )
            } catch {
              // The projection corrects the view on the next write.
            }
          },
          language: () => {
            const value = blockAttrs(session, blockId).language
            return typeof value === 'string' ? value : ''
          },
          setLanguage: (language, origin) => {
            // The binding compares data-language to decide whether a tool
            // must be replaced. This surface already applied the new word.
            const before = this.attrs.language
            this.attrs.language = language
            if (language) this.element.dataset.language = language
            else delete this.element.dataset.language
            try {
              session.batch(
                'code language',
                (tx) => {
                  tx.setAttrs(blockId, { language }, capabilities)
                },
                { joinPrevious: origin === 'fence' },
              )
            } catch {
              this.attrs.language = before
              this.paint()
            }
          },
          history: (direction) => this.context.history(direction),
          exit: () => {
            try {
              applyDraftOperations(
                session,
                capabilities,
                exitCodeOps(blockId),
                `code-exit:${blockId}`,
              )
            } catch {
              return
            }
            const next = blockElement(blockId)
            if (next !== null) {
              next.focus()
              setCaretOffset(next, 0)
            }
          },
        },
        { fence: this.fence },
      )
      this.fence = false
    }

    // ---------------------------------------------------------------- grammar

    private syncChips(): void {
      if (
        !this.bound ||
        this.destroyed ||
        kind === 'code' ||
        kind === 'divider' ||
        this.session.doc.blocks[this.blockId] === undefined
      ) {
        return
      }
      const view = blockView(this.session.doc, this.blockId)
      const marks = marksOf(this.session.doc, this.blockId)
      const expectedChips = blockDirectives(view.text, marks).length
      const drawnChips = this.element.querySelectorAll(
        '[data-slot="composer-directive-chip"]',
      ).length
      if (expectedChips !== drawnChips) {
        const held = this.caret()
        this.text = view.text
        this.marks = [...marks]
        if (kind === 'checklist') this.flags = checkedFlags(view)
        this.paint()
        if (held !== null) this.setCaret(held)
      }
    }

    private snapCaretOutsideDirective(): void {
      if (
        !this.bound ||
        this.destroyed ||
        this.composing ||
        kind === 'code' ||
        kind === 'divider' ||
        this.session.doc.blocks[this.blockId] === undefined
      ) {
        return
      }
      const offsets = caretOffsets(this.element)
      if (offsets === null || offsets.start !== offsets.end) return
      const view = blockView(this.session.doc, this.blockId)
      const marks = marksOf(this.session.doc, this.blockId)
      const inside = blockDirectives(view.text, marks).find(
        (d) => d.from < offsets.start && offsets.start < d.to,
      )
      if (inside !== undefined) {
        const next =
          offsets.start - inside.from < inside.to - offsets.start
            ? inside.from
            : inside.to
        setCaretOffset(this.element, next)
      }
    }

    private bindInput(): void {
      if (!this.bound || this.readOnly || kind === 'code') return
      this.listen(this.element, 'compositionstart', () => {
        this.composing = true
      })
      this.listen(this.element, 'compositionend', () => {
        this.composing = false
        this.context.flush()
        this.syncChips()
      })
      this.listen(this.element, 'keydown', (event) => {
        this.onKeyDown(event as KeyboardEvent)
      })
      this.listen(this.element, 'beforeinput', (event) => {
        this.afterInput(event)
      })
      this.listen(this.element, 'input', () => {
        if (this.composing) return
        // The binding batches Editor.js's change reports; the grammar and the
        // menus need the text the person just typed now.
        this.context.flush()
        this.syncChips()
        const target = this.keystrokeCaret
        this.keystrokeCaret = null
        if (target !== null && kind !== 'code' && !this.destroyed) {
          setCaretOffset(
            this.element,
            Math.min(target, this.element.textContent.length),
          )
        }
        const offsets = caretOffsets(this.element)
        if (offsets === null || offsets.start > 0) return
        setCaretOffset(this.element, this.element.textContent.length)
      })
      this.listen(this.element, 'mouseup', () => {
        this.snapCaretOutsideDirective()
      })
      this.listen(this.element, 'keyup', () => {
        this.snapCaretOutsideDirective()
      })
    }

    private listen(
      target: EventTarget,
      type: string,
      handler: EventListener,
    ): void {
      target.addEventListener(type, handler)
      this.listeners.push(() => target.removeEventListener(type, handler))
    }

    /**
     * Where a typed pair just ended, until the next keystroke: the browser would type the next character inside
     * the mark's element (the caret stands at its end), and the page would read that as the mark growing.
     */
    private afterPair: { caret: number; plan: GrammarPlan } | null = null

    private onKeyDown(event: globalThis.KeyboardEvent): void {
      if (!this.bound || this.composing || this.readOnly) return
      // The keystroke's rule reads the text the previous keystrokes wrote.
      this.context.flush()
      // A slash is the composer's own menu, not the block editor's toolbox.
      if (event.key === '/' || event.code === 'Slash') {
        event.stopImmediatePropagation()
      }
      const offsets = caretOffsets(this.element)
      if (offsets === null || offsets.start !== offsets.end) return
      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key.length === 1) this.keystrokeCaret = offsets.start + 1
        else if (event.key === 'Backspace') {
          this.keystrokeCaret = Math.max(0, offsets.start - 1)
        } else if (event.key === 'Delete') {
          this.keystrokeCaret = offsets.start
        }
      }
      const pair = this.afterPair
      this.afterPair = null
      const currentKind = blockText(this.session, this.blockId)
      const blockMarks = marksOf(this.session.doc, this.blockId)
      const descriptor = descriptorFor(this.registration, kind)
      const plan = grammarFor({
        text: currentKind,
        caret: offsets.start,
        typed: event.key,
        kind,
        marks:
          descriptor === undefined
            ? []
            : descriptor.inlineTools.map((tool) => tool.markKey),
        kinds: this.kinds,
        composing: this.composing,
        literal: blockMarks
          .filter((mark) => mark.name === 'code')
          .map((mark) => [mark.start, mark.end] as const),
        marked: blockMarks.map((mark) => [mark.start, mark.end] as const),
        modified:
          event.metaKey || event.ctrlKey || event.altKey || event.isComposing,
      })
      if (plan !== null) {
        event.preventDefault()
        this.keystrokeCaret = null
        this.apply(plan, event.key, offsets.start)
        return
      }
      if (
        pair !== null &&
        pair.caret === offsets.start &&
        event.key.length === 1 &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        kind !== 'code'
      ) {
        // The character after a pair is plain text: it goes in through the page, so it takes no mark. After a
        // pair closed with `_` a word character means it was no pair, and the typed characters come back.
        event.preventDefault()
        this.keystrokeCaret = null
        const takenBack = pairTakenBack(pair.plan, event.key)
        if (takenBack) this.context.history('undo')
        const at = takenBack
          ? blockText(this.session, this.blockId).length
          : offsets.start
        try {
          this.session.insertText(this.blockId, at, event.key)
        } catch {
          return
        }
        setCaretOffset(this.element, at + 1)
        return
      }
      // One Backspace or Delete adjacent to or inside a directive chip deletes
      // the whole directive as one undo step.
      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        kind !== 'code'
      ) {
        const directives = blockDirectives(
          currentKind,
          marksOf(this.session.doc, this.blockId),
        )
        const directive = directives.find((found) =>
          event.key === 'Backspace'
            ? offsets.start > found.from && offsets.start <= found.to
            : offsets.start >= found.from && offsets.start < found.to,
        )
        if (directive !== undefined) {
          event.preventDefault()
          event.stopPropagation()
          this.keystrokeCaret = null
          try {
            this.session.batch('delete-directive', (tx) => {
              tx.deleteText(
                this.blockId,
                directive.from,
                directive.to - directive.from,
              )
            })
          } catch {
            return
          }
          this.element.focus()
          setCaretOffset(this.element, directive.from)
          return
        }
      }
      // Backspace at the start of a block joins it to the one before it.
      if (event.key === 'Backspace' && offsets.start === 0) {
        const parent = parentOf(this.session, this.blockId)
        const siblings = childIds(this.session, parent)
        const index = siblings.indexOf(this.blockId)
        const previous = index > 0 ? siblings[index - 1] : undefined
        if (previous === undefined) return
        event.preventDefault()
        event.stopPropagation()
        this.keystrokeCaret = null
        const at = blockText(this.session, previous).length
        try {
          this.session.joinBlocks(this.blockId, previous, this.capabilities)
        } catch (error) {
          const prevKind = blockView(this.session.doc, previous).kind
          if (
            error instanceof PageEditError &&
            error.code === 'block_not_text' &&
            !(this.capabilities.kinds.get(prevKind)?.textBearing ?? true)
          ) {
            try {
              this.session.batch('join:trash-divider', (tx) => {
                tx.trashBlock(previous)
              })
            } catch {
              return
            }
            this.element.focus()
            setCaretOffset(this.element, 0)
          }
          return
        }
        const element = blockElement(previous)
        if (element !== null) {
          const code = codeSurfaceOf(element)
          if (code !== null) {
            code.setCaret(at)
            return
          }
          element.focus()
          setCaretOffset(element, at)
        }
      }
    }

    /**
     * Notes where the caret belongs once this keystroke's text is in: the keydown said where it ends. It is
     * put there when `input` arrives (see `bindInput`), after the browser has typed: a microtask here would
     * run between `beforeinput` and the browser's own insertion, and the text would go in a character late.
     */
    private afterInput(event: Event): void {
      if (!TEXT_INPUTS.has((event as InputEvent).inputType)) {
        this.keystrokeCaret = null
      }
    }

    /** One transaction for the whole transform: one undo step. */
    private apply(plan: GrammarPlan, typed: string, caret: number): void {
      if (!this.bound) return
      if (plan.insertTyped === true) {
        // The character goes in as typing, and the transform is a step after it: one undo gives back what was
        // typed.
        try {
          this.session.insertText(this.blockId, caret, typed)
        } catch {
          return
        }
        this.session.closeGroup()
      }
      const ops = operationsFor(this.blockId, plan)
      let afterId: BlockId | undefined
      if (plan.after !== undefined) {
        afterId = newBlockId()
        ops.push({
          type: 'add',
          id: afterId,
          parent: parentOf(this.session, this.blockId),
          after: this.blockId,
          kind: plan.after.kind,
          text: plan.after.text,
        })
      }
      if (plan.kind === 'code') fenceOpenings.add(this.blockId)
      if (plan.after?.kind === 'code' && afterId !== undefined)
        fenceOpenings.add(afterId)
      try {
        applyDraftOperations(
          this.session,
          this.capabilities,
          ops,
          `grammar:${this.blockId}`,
          {
            joinPrevious: plan.insertTyped !== true,
            keepOpen: plan.kind === 'code',
          },
        )
      } catch {
        fenceOpenings.delete(this.blockId)
        if (afterId !== undefined) fenceOpenings.delete(afterId)
        return
      }
      if (plan.mark !== undefined && typeof plan.caret === 'number')
        this.afterPair = { caret: plan.caret, plan }
      const targetId =
        plan.caret === 'after' && afterId !== undefined ? afterId : this.blockId
      const element = blockElement(targetId)
      if (element === null) return
      const code = codeSurfaceOf(element)
      if (code !== null) {
        code.focus('start')
        return
      }
      element.focus()
      setCaretOffset(
        element,
        Math.min(
          plan.caret === 'after' ? 0 : plan.caret,
          blockText(this.session, targetId).length,
        ),
      )
    }
  }
}

/** The input types the browser applies as its own text edit. */
const TEXT_INPUTS = new Set([
  'insertText',
  'insertReplacementText',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteWordBackward',
  'deleteWordForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
])

/** The profile's tools, one class per kind the compact roster offers. */
export function composerPageTools(
  context: ComposerToolContext,
): Record<string, ToolSettings> {
  const tools: Record<string, ToolSettings> = {}
  for (const descriptor of profileRegistration(context.registration).blocks) {
    tools[toolFor(descriptor.kind)] = {
      class: composerTool(descriptor.kind, context),
      config: context,
    }
  }
  return tools
}
