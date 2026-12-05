// SOURCING: Editor.js through the binding's mount (`mountEditorJs`, the native
// tool base and its caret helpers from `@theorem/loro-editorjs`), the composer's
// draft document (./composer-draft), the interaction grammar the Notes editor
// already types with (`@/components/notes/engine/grammar`: the three-backtick
// fence, the three-hyphen divider, `#`/list/checklist/quote markers and mark
// pairs, as pure rules), the directive syntax a chip is drawn from
// (./composer-directive-text), and assistant-ui's headless composer seams
// (`unstable_useComposerInput` for the text and its disabled state, the trigger
// popover context for the `/` and `@` menus).
//
// This is the composer's production input (`composer-editor.tsx` renders it in
// place of `ComposerPrimitive.Input`, as the Markdown editor did). The sheet's
// block rules draw it: the wrapper carries the Notes editor's own classes, so a
// heading, a list, a quote, a code block and a checklist read as they do in a
// note, at the composer's measure.
//
// The composer's input as a block editor over its own Loro draft. What the
// person types is a native text operation in the draft; what the composer and
// the message carry is the draft's projection, re-rendered only for the block an
// edit touched. A caret is a typed position (block + offset), and the `/` and
// `@` menus are told where it is from the projection's own map -- never by
// writing the draft out again with a stand-in character, which is what the
// Markdown editor had to do.
import EditorJS from '@editorjs/editorjs'
import type { BlockToolConstructorOptions } from '@editorjs/editorjs'
import {
  unstable_useComposerInput,
  unstable_useTriggerPopoverAriaProps,
  unstable_useTriggerPopoverRootContextOptional,
  useAui,
  useThreadViewportStore,
} from '@assistant-ui/react'
import type { TriggerItem } from '@assistant-ui/react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type {
  ClipboardEvent as ReactClipboardEvent,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  NativeTool,
  caretOffsets,
  mountEditorJs,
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
  capturedRegistration,
  descriptorFor,
  markDefinitions,
} from '@theorem/document-engine'
import type {
  BlockDescriptor,
  BlockRegistration,
} from '@theorem/document-engine'
import { grammarFor } from '@/components/notes/engine/grammar'
import type {
  GrammarKinds,
  GrammarPlan,
} from '@/components/notes/engine/grammar'
import { cn } from '@/lib/utils'
import { createCodeSurface, codeSurfaceOf } from './composer-code-block'
import type { CodeSurface } from './composer-code-block'
import { fenceLine, pastedCode } from './composer-code-mirror'
import type { PastedCode } from './composer-code-mirror'
import { COMPOSER_INSERT, COMPOSER_PASTE } from './composer-events'
import { findDirectives } from './composer-directive-text'
import { COMPOSER_KINDS, ComposerDraft, exitCodeOps } from './composer-draft'
import { installComposerSelection } from './composer-selection'
import { isLongPaste, pastedTextFile, takesPastedText } from './pasted-text'

const PROFILE = new Set<string>(COMPOSER_KINDS)

/** The kinds the profile offers, from the roster's own registration. */
const profileRegistration = (
  registration: BlockRegistration,
): BlockRegistration => ({
  ...registration,
  blocks: registration.blocks.filter((block) => PROFILE.has(block.kind)),
})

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

/** The plan as the session's own operations, in one transaction. */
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
  if (plan.kind !== undefined)
    ops.push({ type: 'block-kind', block, kind: plan.kind })
  if (plan.attrs !== undefined)
    ops.push({ type: 'block-attrs', block, attrs: plan.attrs })
  if (plan.mark !== undefined)
    ops.push({
      type: 'mark',
      block,
      range: {
        start: { index: plan.mark.start, space: 'utf16' },
        end: { index: plan.mark.start + plan.mark.length, space: 'utf16' },
      },
      mark: plan.mark.key,
      value: true,
    })
  return ops
}

/** The input types the bridge applies as its own text edit. */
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

/** Where a list's items are, and what each carries: the newline is the model's. */
function itemFlags(attrs: Readonly<Record<string, unknown>>): boolean[] {
  const raw = attrs.checked
  if (typeof raw !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((flag) => flag === true) : []
  } catch {
    return []
  }
}

/**
 * One composer block: the text, its marks, and the chip a directive reads as.
 *
 * A tool's own presentation only: it draws the model of the block it is bound
 * to and never reads or writes another.
 */
function composerTool(
  descriptor: BlockDescriptor,
  registration: BlockRegistration,
): NativeToolRegistration['tool'] {
  const kinds = grammarKinds(profileRegistration(registration))

  return class ComposerBlock extends NativeTool<{ text: string }> {
    static readonly kind = descriptor.kind
    static get toolbox() {
      return undefined
    }

    private composing = false
    private keystrokeCaret: number | null = null
    private unsubscribe: (() => void) | null = null
    /** The code block's own editor, while this block is a code block. */
    private code: CodeSurface | null = null
    /**
     * A typed fence just opened this block, so its first word is the fence's.
     *
     * The grammar's fence rule fires on the third backtick (as it does in a
     * note), and what Markdown writes after those backticks -- the fence word --
     * is then typed into the block that was made. The surface reads it as the
     * block's own word rather than as its first line of code (see
     * ./composer-code-block).
     */
    private fence = false

    constructor(options: BlockToolConstructorOptions) {
      super(options)
      this.bindGrammar()
      this.renderModel()
    }

    private bound(): { bridge: EditorBridge; blockId: BlockId } {
      return this as unknown as { bridge: EditorBridge; blockId: BlockId }
    }

    // ----------------------------------------------------------- presentation

    protected override createContent(): HTMLElement {
      const element = document.createElement('div')
      element.dataset.kind = descriptor.kind
      element.contentEditable = descriptor.textBearing ? 'true' : 'false'
      if (descriptor.textBearing) element.spellcheck = true
      return element
    }

    /**
     * A code block's text is edited in its CodeMirror view, not in the block's
     * own contenteditable: the base leaves the browser's typing path to the
     * view, and the surface (see `codeEditor`) is what writes the model.
     */
    protected override get textEditable(): HTMLElement | null {
      return this.code === null ? this.element : null
    }

    protected override setText(text: string): void {
      // A code block's page is its CodeMirror view, which the code surface
      // keeps equal to the model itself.
      if (this.code !== null) {
        this.code.setText(text)
        return
      }
      // What the person typed is already on the page: a keystroke reaches the
      // model from the DOM, so a matching text means the DOM is the projection
      // and rebuilding it would take the caret out of the block they are typing
      // in (and with it the caret the `/` and `@` menus are placed by).
      if (this.element.textContent === text) return
      this.renderModel(false)
    }

    protected override onMarks(): void {
      this.renderModel(true)
    }

    protected override onKind(): void {
      this.renderModel(true)
    }

    protected override onAttrs(): void {
      this.renderModel(true)
    }

    private renderModel(holdCaret = true): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const element = this.element
      const kind = session.blockKind(blockId)
      const text = session.blockText(blockId)
      const marks = session.blockMarks(blockId)
      const attrs = session.blockAttrs(blockId)
      // A code block is written in its own editor; the block's page is that
      // view and the surface is told what the model holds. Leaving the kind
      // takes the view -- and only the view -- with it.
      if (kind === 'code') {
        element.classList.add('composer-code-block')
        element.contentEditable = 'false'
        delete element.dataset.level
        delete element.dataset.style
        const code = this.codeEditor()
        code.setText(text)
        code.setLanguage(
          typeof attrs.language === 'string' ? attrs.language : '',
        )
        return
      }
      this.retireCodeEditor()
      // The block is not code, so no word of it is a fence's.
      this.fence = false
      element.classList.remove('composer-code-block')
      const held = holdCaret ? caretOffsets(element) : null
      element.dataset.kind = kind
      const current = descriptorFor(registration, kind)
      if (current === undefined) {
        element.contentEditable = 'false'
        element.textContent = text
        return
      }
      element.contentEditable = current.textBearing ? 'true' : 'false'
      if (typeof attrs.level === 'number')
        element.dataset.level = String(attrs.level)
      else delete element.dataset.level
      if (typeof attrs.style === 'string') element.dataset.style = attrs.style
      else delete element.dataset.style
      if (kind === 'divider') {
        element.replaceChildren(document.createElement('hr'))
        return
      }
      if (kind === 'list' || kind === 'checklist') {
        element.replaceChildren(this.items(text, marks, attrs))
      } else {
        element.replaceChildren(this.fragment(text, marks))
      }
      if (held !== null) setCaretOffset(element, held.start)
    }

    /**
     * This block's CodeMirror view, built the first time the block is code.
     *
     * What it is given is the model and nothing else: the text it reads, the
     * one edit it may make, the fence word it states, the draft's history. A
     * refused edit leaves the view to be corrected by the projection.
     */
    private codeEditor(): CodeSurface {
      if (this.code !== null) return this.code
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const element = this.element
      element.dataset.kind = 'code'
      const surface = createCodeSurface(
        element,
        {
          readOnly: this.readOnly,
          text: () => session.blockText(blockId),
          edit: (change) => {
            const ops: Operation[] = []
            if (change.deleted > 0)
              ops.push({
                type: 'text-delete',
                block: blockId,
                at: { index: change.index, space: 'utf16' },
                length: { index: change.deleted, space: 'utf16' },
              })
            if (change.inserted !== '')
              ops.push({
                type: 'text-insert',
                block: blockId,
                at: { index: change.index, space: 'utf16' },
                text: change.inserted,
              })
            if (ops.length === 0) return
            try {
              session.transact(ops, { group: `code:${blockId}` })
            } catch {
              // A refused edit is the projection's to correct: the view is read
              // again from the model the next time it is projected.
            }
          },
          language: () => {
            const value = session.blockAttrs(blockId).language
            return typeof value === 'string' ? value : ''
          },
          setLanguage: (language) => {
            try {
              session.transact(
                [{ type: 'block-attrs', block: blockId, attrs: { language } }],
                { group: `code-language:${blockId}` },
              )
            } catch {
              // A roster that does not declare the field keeps the block as it is.
            }
          },
          history: (direction) => bridge.handleHistory(direction),
          // Leaving the block is the model's, not the view's (./composer-draft).
          exit: () => {
            try {
              session.transact(exitCodeOps(blockId), {
                group: `code-exit:${blockId}`,
              })
            } catch {
              return
            }
            // The projection has already taken the view with the kind (see
            // `renderModel`); the caret is where the code block was, in the
            // paragraph that is that same block.
            element.focus()
            setCaretOffset(element, 0)
          },
        },
        { fence: this.fence },
      )
      this.fence = false
      this.code = surface
      return surface
    }

    private retireCodeEditor(): void {
      this.code?.destroy()
      this.code = null
    }

    /** A block's text, with each mark a span and each directive a chip. */
    private fragment(
      text: string,
      marks: readonly MarkRange[],
      offset = 0,
    ): DocumentFragment {
      const fragment = document.createDocumentFragment()
      const directives = findDirectives(text)
      let run: HTMLElement | null = null
      let runKey = ''
      let runChip = false
      for (let index = 0; index < text.length; index += 1) {
        const at = offset + index
        const key = marks
          .filter((mark) => mark.start <= at && at < mark.end)
          .map((mark) => mark.mark)
          .sort()
          .join(' ')
        const directive = directives.find(
          (found) => index >= found.from && index < found.to,
        )
        const chip = directive !== undefined
        if (run === null || runKey !== key || runChip !== chip) {
          const span = document.createElement('span')
          if (key !== '') span.dataset.mark = key
          if (chip) {
            // The directive's own text stays in the model and in the message;
            // what a pick reads as is its label, as in the sent message.
            span.dataset.chip = 'true'
            span.dataset.label = directive.label
            span.className = 'theorem-composer-directive'
            span.setAttribute(
              'aria-label',
              `${directive.type}: ${directive.label}`,
            )
          }
          fragment.append(span)
          run = span
          runKey = key
          runChip = chip
        }
        run.append(text[index]!)
      }
      return fragment
    }

    /** A list's items: one line each, with the marker drawn rather than stored. */
    private items(
      text: string,
      marks: readonly MarkRange[],
      attrs: Readonly<Record<string, unknown>>,
    ): DocumentFragment {
      const fragment = document.createDocumentFragment()
      const flags = itemFlags(attrs)
      const lines = text === '' ? [''] : text.split('\n')
      let offset = 0
      lines.forEach((line, index) => {
        if (index > 0) fragment.append('\n')
        const element = document.createElement('span')
        element.className = 'note-item'
        element.dataset.item = String(index)
        if (descriptor.kind === 'checklist') {
          element.dataset.checked = flags[index] === true ? 'true' : 'false'
          const box = document.createElement('input')
          box.type = 'checkbox'
          box.checked = flags[index] === true
          box.contentEditable = 'false'
          box.setAttribute('aria-label', 'Done')
          box.addEventListener('mousedown', (event) => event.preventDefault())
          box.addEventListener('click', () => this.toggle(index))
          element.append(box)
        }
        const content = document.createElement('span')
        content.className = 'note-item__text'
        content.append(this.fragment(line, marks, offset))
        element.append(content)
        fragment.append(element)
        offset += line.length + 1
      })
      return fragment
    }

    /** A checklist flag: one attribute write, from the line it belongs to. */
    private toggle(index: number): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const flags = itemFlags(session.blockAttrs(blockId)).slice()
      while (flags.length <= index) flags.push(false)
      flags[index] = !(flags[index] === true)
      session.transact(
        [
          {
            type: 'block-attrs',
            block: blockId,
            attrs: { checked: JSON.stringify(flags) },
          },
        ],
        { group: `check:${blockId}` },
      )
    }

    // --------------------------------------------------------------- grammar

    private bindGrammar(): void {
      if (!this.isBound || this.readOnly) return
      const element = this.element
      element.addEventListener('compositionstart', () => {
        this.composing = true
      })
      element.addEventListener('compositionend', () => {
        this.composing = false
      })
      element.addEventListener('keydown', (event) => this.onKeyDown(event))
      element.addEventListener('beforeinput', (event) => {
        if (this.code !== null) return
        this.afterInput(event)
      })
      // An edit that arrived without a beforeinput of ours (a paste, a
      // composition commit) may have been applied with the caret read back from
      // before it; text that was written where nothing is selected leaves the
      // caret after what it wrote rather than at the start of the line.
      element.addEventListener('input', () => {
        if (this.code !== null) return
        const offsets = caretOffsets(this.element)
        if (offsets === null || offsets.start > 0) return
        setCaretOffset(this.element, this.element.textContent.length)
      })
      const session = this.bound().bridge.session
      this.unsubscribe = session.subscribe(() => undefined)
    }

    private onKeyDown(event: globalThis.KeyboardEvent): void {
      if (this.composing || !this.isBound) return
      // Inside a code block the grammar is prose's, and the keys are the
      // view's own: it is the surface that answers them.
      if (this.code !== null) return
      // A slash typed into prose is the message's own text and the composer's
      // own menu. The block editor claims the key -- in an empty block it writes
      // the character into the page itself (the model never sees it) and opens
      // its block toolbox, and on `Ctrl`/`Cmd`+`/` it opens block settings -- so
      // the key stops with this handler, after the caret the keystroke leaves is
      // read, and the browser is left to type the character.
      if (event.key === '/' || event.code === 'Slash')
        event.stopImmediatePropagation()
      const offsets = caretOffsets(this.element)
      if (offsets === null || offsets.start !== offsets.end) return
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
      const text = session.blockText(blockId)
      // A code block takes its input literally: the grammar is prose's.
      if (kind !== 'code') {
        const plan = grammarFor({
          text,
          caret: offsets.start,
          typed: event.key,
          kind,
          marks:
            current === undefined
              ? []
              : current.inlineTools.map((tool) => tool.markKey),
          kinds,
          composing: this.composing,
          modified:
            event.metaKey || event.ctrlKey || event.altKey || event.isComposing,
        })
        if (plan !== null) {
          event.preventDefault()
          this.keystrokeCaret = null
          this.apply(plan)
          return
        }
      }
      // Backspace at the start of a block joins it to the one before it.
      if (event.key === 'Backspace' && offsets.start === 0) {
        const parent = session.parentOf(blockId)
        const siblings = session.childIds(parent)
        const index = siblings.indexOf(blockId)
        const previous = index > 0 ? siblings[index - 1] : undefined
        if (previous === undefined) return
        event.preventDefault()
        const at = session.blockText(previous).length
        session.transact(
          [{ type: 'block-join', block: blockId, into: previous }],
          { group: `join:${previous}` },
        )
        const element = this.sibling(previous)
        if (element !== null) {
          element.focus()
          setCaretOffset(element, at)
        }
      }
    }

    private sibling(block: BlockId): HTMLElement | null {
      const root =
        this.element.closest('.codex-editor') ??
        this.element.closest('[data-note-engine]') ??
        this.element.ownerDocument
      return root.querySelector<HTMLElement>(`[data-block-id="${block}"]`)
    }

    private afterInput(event: Event): void {
      const target = this.keystrokeCaret
      this.keystrokeCaret = null
      if (target === null || this.composing || !this.isBound) return
      if (!TEXT_INPUTS.has((event as InputEvent).inputType)) return
      // The caret a keystroke leaves is stated once this dispatch is done, not
      // before it: a `beforeinput` the binding consumes (a rule of its own) is
      // written to the model and rendered as the block again before the
      // dispatch ends, which would take a caret set here back to the start of
      // what was written. One microtask later the write and the render are
      // both done, and the caret is the person's own again -- which is also
      // where the composer's `/` and `@` menus are placed from.
      queueMicrotask(() => {
        if (!this.isBound || this.code !== null || this.composing) return
        setCaretOffset(
          this.element,
          Math.min(target, this.element.textContent.length),
        )
      })
    }

    /** One transaction for the whole transform: one undo step. */
    private apply(plan: GrammarPlan): void {
      if (!this.isBound) return
      const { bridge, blockId } = this.bound()
      const session = bridge.session
      const ops = operationsFor(blockId, plan)
      if (plan.after !== undefined) {
        const parent = session.parentOf(blockId)
        const index = session.childIds(parent).indexOf(blockId)
        this.sessionAddAfter(index, plan)
      }
      // A fence makes the block code, and the surface it makes reads the word
      // typed next as the fence's own (see `fence` above).
      this.fence = plan.kind === 'code'
      try {
        session.transact(ops, { group: `grammar:${blockId}` })
      } catch {
        this.fence = false
        return
      }
      // A code block's text is its own view, not the block's contenteditable:
      // the caret the fence was typed with goes into that view.
      if (this.code !== null) {
        this.code.focus('start')
        return
      }
      this.element.focus()
      setCaretOffset(
        this.element,
        Math.min(
          plan.caret === 'after' ? 0 : plan.caret,
          session.blockText(blockId).length,
        ),
      )
    }

    /** A rule that opens a following block (a divider). */
    private sessionAddAfter(index: number, plan: GrammarPlan): void {
      if (plan.after === undefined) return
      const { bridge } = this.bound()
      bridge.session.addBlock({
        parent: null,
        index: index + 1,
        kind: plan.after.kind,
        text: plan.after.text,
      })
    }

    override destroy(): void {
      this.unsubscribe?.()
      this.unsubscribe = null
      this.retireCodeEditor()
      super.destroy()
    }
  }
}

/** The profile's tools, one class per kind the compact roster offers. */
function composerTools(
  registration: BlockRegistration,
): NativeToolRegistration[] {
  return profileRegistration(registration).blocks.map((descriptor) => ({
    kind: descriptor.kind,
    tool: composerTool(descriptor, registration),
  }))
}

/** The draft's registration: the roster as this build captured it. */
const registration = (): BlockRegistration => capturedRegistration()

export { COMPOSER_INSERT, COMPOSER_PASTE } from './composer-events'

/** What the composer's editor needs from the composer around it. */
export interface ComposerEngineProps {
  /** The input's accessible name. */
  label: string
  placeholder?: string
  /** Takes the cursor on mount, on a thread switch and when a run starts. */
  autoFocus?: boolean
  /** The cursor entered or left the editor as a whole. */
  onFocus?: () => void
  onBlur?: () => void
  className?: string
}

type BlockElement = HTMLElement & { dataset: DOMStringMap }

/** The editable the caret is in, when it is in this editor. */
function activeBlock(holder: HTMLElement | null): BlockElement | null {
  if (holder === null) return null
  const selection = holder.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const anchor = selection.getRangeAt(0).startContainer
  const start = anchor.nodeType === 1 ? anchor : anchor.parentElement
  const element = (start as Element | null)?.closest<BlockElement>(
    '[data-block-id]',
  )
  if (element === null || element === undefined) return null
  return holder.contains(element) ? element : null
}

/**
 * The composer's input: the draft as Editor.js blocks.
 *
 * The draft is this component's; assistant-ui's composer text is its
 * projection, kept equal to it so everything that reads the draft (the send
 * button's state, the `/` and `@` menus, the message itself) sees what is
 * written.
 */
export function ComposerEngine({
  label,
  placeholder,
  autoFocus,
  onFocus,
  onBlur,
  className,
}: ComposerEngineProps) {
  const aui = useAui()
  const { value, setText, isDisabled } = unstable_useComposerInput()
  const popover = unstable_useTriggerPopoverRootContextOptional()
  const aria = unstable_useTriggerPopoverAriaProps()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const draftRef = useRef<ComposerDraft | null>(null)
  const bridgeRef = useRef<EditorBridge | null>(null)
  const sentFromHere = useRef(false)
  const [failure, setFailure] = useState<string>()
  const live = useRef({ setText, isDisabled, value, placeholder, autoFocus })
  useLayoutEffect(() => {
    live.current = { setText, isDisabled, value, placeholder, autoFocus }
  })

  /**
   * Tell the `/` and `@` menus where the caret is, in the composer's own text.
   *
   * The offset is the draft's typed position, read through the projection's
   * map: no second rendering of the draft, and no stand-in character typed into
   * it to find where the caret would land.
   */
  const place = () => {
    const draft = draftRef.current
    const triggers = popover?.getTriggers()
    if (draft === null || !triggers?.size) return
    const element = activeBlock(holder.current)
    if (element === null || element.dataset.kind === 'code') {
      for (const { resource } of triggers.values())
        resource.setCursorPosition(0)
      return
    }
    const block = element.dataset.blockId
    const offsets = block === undefined ? null : caretOffsets(element)
    if (block === undefined || offsets === null) return
    const at = draft.offsetOf(block, offsets.start)
    for (const { resource } of triggers.values()) resource.setCursorPosition(at)
  }

  /**
   * Put the caret in a block, at one end of what it holds.
   *
   * A prose block takes it on its contenteditable; a code block takes it in its
   * own view, which is where the caret was and where the keys are the code's.
   */
  const focusBlock = (element: HTMLElement | null, at: 'start' | 'end') => {
    if (element === null) return
    const code = codeSurfaceOf(element)
    if (code !== null) {
      code.focus(at)
      return
    }
    element.focus()
    setCaretOffset(element, at === 'start' ? 0 : element.textContent.length)
  }

  const focusEnd = () => {
    const draft = draftRef.current
    const holderElement = holder.current
    if (draft === null || holderElement === null || !live.current.autoFocus)
      return
    if (live.current.isDisabled) return
    const block = draft.blocks().at(-1)
    if (block === undefined) return
    focusBlock(
      holderElement.querySelector<BlockElement>(
        `[data-block-id="${block.id}"]`,
      ),
      'end',
    )
  }

  const callbacks = useRef({ place, focusEnd })
  useLayoutEffect(() => {
    callbacks.current = { place, focusEnd }
  })

  useEffect(() => {
    const element = holder.current
    if (element === null) return
    const state: { cancelled: boolean } = { cancelled: false }
    // Read through a call: the cleanup that sets it runs outside this closure,
    // so a narrowed local would not describe it.
    const abandoned = () => state.cancelled
    let draft: ComposerDraft | null = null
    let bridge: EditorBridge | null = null
    /** The element this mount puts its editor in; the mount's own to remove. */
    let lease: HTMLElement | null = null
    let stopDraft: (() => void) | null = null
    let stopSession: (() => void) | null = null
    let stopSelection: (() => void) | null = null

    // The holder can outlive an effect (including StrictMode cleanup/replay).
    // Editor.js can leave its editable placeholder behind even when destroyed.
    // Remove this mount's private child, never the next mount's editor.
    function retire(): void {
      lease?.remove()
      if (bridge !== null) {
        bridge.dispose()
        ;(bridge.editor as unknown as { destroy?: () => void }).destroy?.()
        bridge = null
      }
    }

    void (async () => {
      try {
        await start(element)
      } catch (error) {
        retire()
        // An input that could not be built says so: a composer that silently
        // takes no text is worse than one that admits it.
        if (!abandoned()) {
          console.error('composer: the message input failed to open', error)
          setFailure(
            error instanceof Error
              ? error.message
              : 'The message input failed to open.',
          )
        }
      }
    })()
    async function start(where: HTMLElement) {
      const roster = registration()
      // The draft starts from what the composer already holds: a reopened
      // draft, or a message being edited. That is an import, once.
      draft = new ComposerDraft({
        registration: roster,
        text: live.current.value,
      })
      const mount = where.ownerDocument.createElement('div')
      // Only the hydrated model may be edited, not Editor.js's initial block.
      mount.inert = true
      lease = mount
      where.append(mount)
      draftRef.current = draft
      bridge = await mountEditorJs({
        session: draft.session,
        holder: mount,
        hydrate: false,
        EditorJS: EditorJS as never,
        nativeTools: composerTools(roster),
        editorConfig: {
          placeholder: live.current.placeholder ?? '',
          minHeight: 0,
          // The composer supplies its own formatting toolbar.
          inlineToolbar: false,
        },
      })
      // Cleanup may already have detached the mount and disposed its draft.
      // Retire the late editor without hydrating against that disposed draft.
      if (abandoned()) {
        retire()
        return
      }
      bridge.hydrate()
      bridgeRef.current = bridge
      // Every authored transaction reaches the composer as its projection. The
      // projection is the draft's own, block by block: an edit renders the
      // block it touched.
      stopDraft = draft.subscribe(() => {
        const text = draft!.text
        live.current.setText(text)
      })
      stopSession = draft.session.subscribe(() => callbacks.current.place())
      // The marks over a selection and the address a link is given are the
      // draft's own operations (./composer-selection). The tools offered are the
      // roster's inline tools narrowed to the ones the composer already had over
      // a selection, so the profile changes where a mark is written, not which
      // marks exist.
      stopSelection = installComposerSelection(where, {
        session: draft.session,
        marks: markDefinitions(roster),
        open: () => !live.current.isDisabled,
      })
      mount.inert = false
      callbacks.current.focusEnd()
      callbacks.current.place()
    }

    return () => {
      state.cancelled = true
      stopDraft?.()
      stopSession?.()
      stopSelection?.()
      retire()
      bridgeRef.current = null
      draft?.dispose()
      draftRef.current = null
    }
  }, [])

  // A disabled composer is not written into: the blocks keep what they hold.
  useEffect(() => {
    const mounted = bridgeRef.current
    if (mounted !== null) {
      // Editor.js owns the readonly state of what it mounts.
      const editor = mounted.editor as unknown as {
        readOnly?: { toggle?: (readOnly: boolean) => void }
      }
      editor.readOnly?.toggle?.(isDisabled)
    }
    if (!isDisabled) return
    holder.current?.blur()
  }, [isDisabled])

  // The composer's text can change without the editor: a draft restored on a
  // thread switch, a dictation transcript, a message opened for editing. That
  // arrives as the draft's new blocks, once.
  useEffect(() => {
    const draft = draftRef.current
    if (draft === null) return
    if (value === draft.text) return
    draft.reset(value)
    callbacks.current.place()
  }, [value])

  // Sending from a code block clears the block the cursor was in, and the
  // cursor with it; it stays in the input, as it did in the text area.
  useEffect(() => {
    if (!sentFromHere.current) return
    sentFromHere.current = false
    focusBlock(activeBlock(holder.current), 'start')
  }, [value])

  // The cursor comes back to the thread's composer when the thread changes,
  // when the person jumps to the latest message, and when a run starts unless
  // they have put it somewhere else.
  const viewport = useThreadViewportStore({ optional: true })
  useEffect(() => {
    if (aui.composer.getState().type !== 'thread') return
    const onRunStart = () => {
      const wrapper = wrapperRef.current
      const active = document.activeElement
      if (!wrapper || active === holder.current) return
      const thread = wrapper.closest('[data-aui-thread-root]')
      const elsewhere =
        active &&
        active !== document.body &&
        !wrapper.closest('[data-aui-composer-type]')?.contains(active) &&
        (!thread?.contains(active) ||
          active.closest('[data-aui-thread-root]') !== thread)
      if (!elsewhere) callbacks.current.focusEnd()
    }
    const offSwitch = aui.on('threads.selectionChanged', () =>
      callbacks.current.focusEnd(),
    )
    const offRun = aui.on('thread.runStart', onRunStart)
    const offScroll = viewport
      ?.getState()
      .onScrollToBottom(() => callbacks.current.focusEnd())
    return () => {
      offSwitch()
      offRun()
      offScroll?.()
    }
  }, [aui, viewport])

  // The open menu is announced on the input, as on the text area.
  const controls = aria['aria-controls']
  const active = aria['aria-activedescendant']
  useEffect(() => {
    const element = holder.current
    if (!element || !controls) return
    const set: Record<string, string> = {
      'aria-controls': controls,
      'aria-expanded': 'true',
      'aria-haspopup': 'listbox',
      ...(active ? { 'aria-activedescendant': active } : {}),
    }
    for (const [name, to] of Object.entries(set)) element.setAttribute(name, to)
    return () => {
      for (const name of Object.keys(set)) element.removeAttribute(name)
    }
  }, [controls, active])

  /** Write text at the caret of the block the caret is in, or at the end. */
  const write = (text: string): HTMLElement | null => {
    const draft = draftRef.current
    if (draft === null || text === '') return null
    const element = activeBlock(holder.current)
    const block = element?.dataset.blockId
    if (element === null || block === undefined) {
      draft.insert(text)
      const last = draft.blocks().at(-1)
      return last === undefined
        ? null
        : (holder.current?.querySelector<HTMLElement>(
            `[data-block-id="${last.id}"]`,
          ) ?? null)
    }
    // In a code block the text goes in where that editor's caret is; the view
    // writes it to the draft itself, as one edit.
    const code = codeSurfaceOf(element)
    if (code !== null) {
      code.insert(text)
      return element
    }
    const offsets = caretOffsets(element)
    const at = offsets?.start ?? draft.session.blockText(block).length
    draft.session.transact(
      [{ type: 'text-insert', block, at: { index: at, space: 'utf16' }, text }],
      { group: `composer:write:${block}` },
    )
    setCaretOffset(element, at + text.length)
    return element
  }

  /**
   * Put a pasted code block where the caret is.
   *
   * The block the caret is in becomes the code block when it holds nothing (a
   * fence replaces the line it was pasted onto), and the code goes in after it
   * otherwise; the caret lands after what was pasted either way.
   */
  const pasteCode = (code: PastedCode) => {
    const draft = draftRef.current
    if (draft === null) return
    const element = activeBlock(holder.current)
    let created: string
    try {
      created = draft.insertCodeBlock({
        at: element?.dataset.blockId ?? null,
        language: code.language,
        text: code.text,
      })
    } catch {
      return
    }
    focusBlock(
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${created}"]`,
      ) ?? null,
      'end',
    )
  }

  // A pick from the `/` menu replaces what was typed after the slash, in the
  // draft itself, at the position the match names.
  const pick = useEffectEvent(
    (char: string, item: TriggerItem, onInserted: () => void) => {
      const draft = draftRef.current
      const trigger = popover?.getTriggers().get(char)
      const element = activeBlock(holder.current)
      if (draft === null || !trigger?.matcher || element === null) return false
      if (trigger.behavior?.kind !== 'directive') return false
      const block = element.dataset.blockId
      const offsets = block === undefined ? null : caretOffsets(element)
      if (block === undefined || offsets === null) return false
      const text = aui.composer.getState().text
      const at = draft.offsetOf(block, offsets.start)
      const match = trigger.matcher(text, char, at)
      if (!match) return false
      const typed = text.slice(match.offset, match.endOffset)
      // The typed run is the run the match names, in the draft's own offsets:
      // the model text it stands for is read from the projection's map.
      const found = draft.positionOf(match.offset)
      if (found === null || found.block !== block) return false
      const model = draft.session.blockText(block)
      const from = found.at
      const to = from + typed.length
      if (model.slice(from, to) !== typed) return false
      const written = trigger.behavior.formatter.serialize(item)
      const spaced = model.length > to && model[to] === ' '
      draft.session.transact(
        [
          {
            type: 'text-delete',
            block,
            at: { index: from, space: 'utf16' },
            length: { index: typed.length, space: 'utf16' },
          },
          {
            type: 'text-insert',
            block,
            at: { index: from, space: 'utf16' },
            text: spaced ? written : `${written} `,
          },
        ],
        { group: `composer:pick:${block}` },
      )
      element.focus()
      setCaretOffset(element, from + written.length + 1)
      onInserted()
      return true
    },
  )
  useEffect(() => {
    if (!popover) return
    const unregister = new Map<string, () => void>()
    const added = (trigger: {
      char: string
      resource: {
        registerSelectItemOverride: (
          override: (item: TriggerItem, onInserted: () => void) => boolean,
        ) => () => void
      }
    }) => {
      unregister.get(trigger.char)?.()
      unregister.set(
        trigger.char,
        trigger.resource.registerSelectItemOverride((item, onInserted) =>
          pick(trigger.char, item, onInserted),
        ),
      )
    }
    const removed = (char: string) => {
      unregister.get(char)?.()
      unregister.delete(char)
    }
    for (const trigger of popover.getTriggers().values()) added(trigger)
    const off = popover.subscribeLifecycle({
      added: added,
      removed,
    })
    return () => {
      off()
      for (const char of [...unregister.keys()]) removed(char)
    }
  }, [popover])

  // Text another control puts in the draft (the + menu's Skills writes a slash
  // directive), and a pasted text taken back out of its attachment.
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const insert = (event: Event) => {
      const draft = draftRef.current
      if (draft === null || live.current.isDisabled) return
      const text = (event as CustomEvent<string | null>).detail
      if (text == null) {
        const created = draft.openCodeBlock()
        const target =
          holder.current?.querySelector<HTMLElement>(
            `[data-block-id="${created}"]`,
          ) ?? null
        if (target !== null) focusBlock(target, 'end')
        else callbacks.current.focusEnd()
        return
      }
      if (!text) return
      const model = draft.text
      const written = model !== '' && !/\s$/u.test(model) ? ` ${text}` : text
      draft.insert(written)
      callbacks.current.focusEnd()
    }
    const paste = (event: Event) => {
      if (draftRef.current === null || live.current.isDisabled) return
      const text = (event as CustomEvent<string>).detail
      if (!text) return
      event.preventDefault()
      // The dialog held the page while it closed, so the caret is where the
      // text went in, not where it was: it goes there.
      focusBlock(write(text), 'end')
    }
    // The caret the `/` and `@` menus are placed by is read once the keystroke's
    // own work is done. A text edit is the binding's model write, and the caret
    // that belongs to it is restored one microtask later (see `afterInput`); this
    // listener is on the holder, so the block's own `beforeinput` is heard first
    // and this microtask is queued after that caret's.
    const placed = () => queueMicrotask(() => callbacks.current.place())
    wrapper.addEventListener(COMPOSER_INSERT, insert)
    wrapper.addEventListener(COMPOSER_PASTE, paste)
    wrapper.addEventListener('beforeinput', placed)
    return () => {
      wrapper.removeEventListener(COMPOSER_INSERT, insert)
      wrapper.removeEventListener(COMPOSER_PASTE, paste)
      wrapper.removeEventListener('beforeinput', placed)
    }
  }, [])

  /**
   * Where a gesture lands when no caret is read: the end of the draft.
   *
   * The browser states the caret through the selection; a gesture that arrives
   * without one (a refocused block, a test) still belongs to the last line the
   * person was writing.
   */
  const here = (
    draft: ComposerDraft,
  ): { block: string; at: number; element: HTMLElement } | null => {
    const focused = activeBlock(holder.current)
    if (focused !== null) {
      const block = focused.dataset.blockId
      const offsets = block === undefined ? null : caretOffsets(focused)
      if (block !== undefined && offsets !== null)
        return { block, at: offsets.start, element: focused }
    }
    const last = draft.blocks().at(-1)
    if (last === undefined) return null
    const element = holder.current?.querySelector<HTMLElement>(
      `[data-block-id="${last.id}"]`,
    )
    if (element === null || element === undefined) return null
    return {
      block: last.id,
      at: draft.session.blockText(last.id).length,
      element,
    }
  }

  /**
   * Open the code block a fence line states, in place of the line.
   *
   * A fence a person types is opened on its third backtick, by the interaction
   * grammar; this is the same fence arriving as text the draft already holds (a
   * paste of literal fences, a transcript), which Enter opens. One transaction:
   * kind, fence word and the consumed line are one undo step.
   */
  const openFence = (block: string, language: string) => {
    const draft = draftRef.current
    if (draft === null) return
    const session = draft.session
    const text = session.blockText(block)
    const ops: Operation[] = [
      {
        type: 'text-delete',
        block,
        at: { index: 0, space: 'utf16' },
        length: { index: text.length, space: 'utf16' },
      },
      { type: 'block-kind', block, kind: 'code' },
    ]
    if (language !== '')
      ops.push({ type: 'block-attrs', block, attrs: { language } })
    try {
      session.transact(ops, { group: `fence:${block}` })
    } catch {
      return
    }
    focusBlock(
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${block}"]`,
      ) ?? null,
      'start',
    )
  }

  /** Break the block at the caret, carrying the rest into the one after it. */
  const split = () => {
    const draft = draftRef.current
    if (draft === null) return
    const caret = here(draft)
    if (caret === null) return
    const block = caret.block
    const parent = draft.session.parentOf(block)
    const index = draft.session.childIds(parent).indexOf(block)
    try {
      draft.session.splitBlock({
        block,
        at: { index: caret.at, space: 'utf16' },
      })
    } catch {
      return
    }
    const next = draft.session.childIds(parent)[index + 1]
    if (next === undefined) return
    focusBlock(
      holder.current?.querySelector<HTMLElement>(`[data-block-id="${next}"]`) ??
        null,
      'start',
    )
  }

  // Ahead of the block's own keys: Enter sends, Shift+Enter breaks the line,
  // and the keys a message composer owns are the composer's.
  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const draft = draftRef.current
    const host = holder.current
    if (draft === null || live.current.isDisabled || host === null) return
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return
    // The composer's keys are the keys of its text. A control a block carries
    // (the code block's language search, its copy button) is not the text: its
    // keys are its own, and Enter in one must not implicitly submit the form.
    const target = event.target as Element | null
    const typing = target?.closest('[contenteditable="true"]') ?? null
    if (typing === null || !host.contains(typing)) {
      if (event.key === 'Enter' && target?.matches('input, textarea') === true)
        event.preventDefault()
      return
    }
    const element = activeBlock(host)
    const inCode = element?.dataset.kind === 'code'
    const explicitSend =
      event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey
    if (inCode && !explicitSend) {
      // A code block takes its own keys -- Enter, Tab's indentation, an undo --
      // and leaves them to its view; the gestures the composer keeps are the
      // ones that leave the block and the one that sends.
      if (event.altKey && event.key === 'ArrowDown') {
        const block = element.dataset.blockId
        if (block !== undefined) {
          const parent = draft.session.parentOf(block)
          const index = draft.session.childIds(parent).indexOf(block)
          const next = draft.session.childIds(parent)[index + 1]
          const after =
            next === undefined
              ? null
              : host.querySelector<HTMLElement>(`[data-block-id="${next}"]`)
          if (after !== null) {
            focusBlock(after, 'start')
            event.preventDefault()
            event.stopPropagation()
            return
          }
        }
      }
      return
    }
    // A fence line states a code block: Enter opens it, where the line is.
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const block = element?.dataset.blockId
      const fence =
        block === undefined ? null : fenceLine(draft.session.blockText(block))
      if (block !== undefined && fence !== null) {
        event.preventDefault()
        event.stopPropagation()
        openFence(block, fence.language)
        return
      }
    }
    if (!explicitSend && !(event.key === 'Enter' && event.shiftKey))
      for (const { resource } of popover?.getTriggers().values() ?? [])
        if (resource.handleKeyDown(event)) {
          event.stopPropagation()
          return
        }
    switch (event.key) {
      case 'Tab':
        // Tab moves on from the input, as it did from the text area.
        event.stopPropagation()
        return
      case 'Escape':
        if (!aui.composer.getState().canCancel) return
        event.preventDefault()
        event.stopPropagation()
        aui.composer.cancel()
        if (aui.composer.getState().type === 'edit')
          event.currentTarget
            .closest('[data-aui-thread-root]')
            ?.querySelector<HTMLElement>(
              '[data-aui-composer-type="thread"] [contenteditable="true"]',
            )
            ?.focus({ preventScroll: true })
        return
      case 'Enter':
        break
      default:
        return
    }
    if (!explicitSend) {
      if (event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        split()
        return
      }
      if (event.altKey) return
    }
    // The same form handles new turns, edits and input to a running turn.
    event.preventDefault()
    event.stopPropagation()
    sentFromHere.current = inCode
    // A fence word still being typed is the block's, not the view's: the send
    // reads the model, so it is written before the message is taken.
    if (inCode) codeSurfaceOf(element)?.settle()
    event.currentTarget.closest('form')?.requestSubmit()
  }

  const onPasteCapture = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const takes = aui.thread.getState().capabilities.attachments
    const files = Array.from(event.clipboardData.files)
    if (files.length) {
      if (!takes) return
      event.preventDefault()
      event.stopPropagation()
      for (const file of files)
        aui.composer.addAttachment(file).catch(() => undefined)
      return
    }
    // A field of its own and a code block, which takes what is pasted into it
    // as code, keep their paste.
    const text = event.clipboardData.getData('text/plain')
    const composer = aui.composer.getState()
    const target = event.target as Element
    if (
      live.current.isDisabled ||
      target.closest('input, textarea, select, [data-kind="code"]') !== null
    )
      return
    // A paste that is a code block becomes one, whether or not the composer
    // takes attachments: the fence it carries is the block's own text and word,
    // not text typed into a paragraph.
    const code = pastedCode(text, event.clipboardData.getData('text/html'))
    if (code !== null) {
      event.preventDefault()
      event.stopPropagation()
      pasteCode(code)
      return
    }
    // A long paste into the message goes in as an attachment.
    if (!takes || !takesPastedText(composer.attachmentAccept)) return
    if (!isLongPaste(text)) {
      // A short paste is the editor's own text edit, at the caret.
      event.preventDefault()
      event.stopPropagation()
      write(text)
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const on = (event.target as Element).closest('[data-block-id]')
    if (on === null) {
      // Not over a block (the shell's padding): the text goes to the draft.
      write(text)
      return
    }
    const taken = composer.attachments.map((attachment) => attachment.name)
    aui.composer
      .addAttachment(pastedTextFile(text, taken))
      .catch(() => write(text))
  }

  const within = (event: ReactFocusEvent<HTMLDivElement>) =>
    event.currentTarget.contains(event.relatedTarget)

  return (
    <div
      ref={wrapperRef}
      className={cn('theorem-note note-engine theorem-composer', className)}
      onKeyDownCapture={onKeyDownCapture}
      onPasteCapture={onPasteCapture}
      // The caret the menus are placed by is read once the editor's own input
      // and caret handling for this keystroke are done, not from inside the
      // patch that delivered it: `input` is that moment for a keystroke the
      // browser itself entered.
      onInput={() => callbacks.current.place()}
      onFocus={(event) => {
        if (!within(event)) onFocus?.()
      }}
      onBlur={(event) => {
        if (!within(event)) onBlur?.()
      }}
    >
      {failure !== undefined && (
        <p role="alert" className="px-1 text-xs text-error-ink">
          {failure}
        </p>
      )}
      <div
        ref={holder}
        className="theorem-composer-engine"
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        {...(placeholder ? { 'aria-placeholder': placeholder } : {})}
        {...(isDisabled ? { 'aria-disabled': 'true' } : {})}
        enterKeyHint="send"
        aria-description="Enter sends. Shift+Enter inserts a new line."
        data-appearance-part="editor-viewport"
        data-appearance-recipe="composer.content"
        data-appearance-pair="primary/composer"
        data-foreground-role="primary"
        data-background-role="composer"
        data-placeholder={placeholder ?? ''}
        data-note-engine=""
      />
    </div>
  )
}
