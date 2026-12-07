import type { BlockTool, BlockToolConstructorOptions } from '@editorjs/editorjs'
import type { EditorBridge, NativeBlockView } from '../bridge.ts'
import { resolveToolBinding } from '../bridge.ts'
import type {
  BlockId,
  BlockSnapshot,
  MarkRange,
  ProjectionPatch,
} from '../types.ts'
import { caretOffsets, setCaretOffset } from './selection.ts'

export interface NativeToolConfig {
  /** Registry key of the binding slot (Editor.js copies tool configuration). */
  readonly bridgeSlotId?: string
  readonly [key: string]: unknown
}

/**
 * Base for native transactional tools (spec §6.2).
 *
 * A native tool emits semantic operations for its own edits, subscribes to the
 * model through its view registration, and updates only its own presentation.
 * It never reads or writes the whole document.
 *
 * Editor.js also instantiates block tools to probe their config (paste rules,
 * composed data) before any block exists. Those probes are unbound: no model
 * access, no view registration, no DOM binding.
 */
export abstract class NativeTool<
  TData extends object = { text: string },
> implements BlockTool {
  static readonly kind: string = 'paragraph'

  static get isReadOnlySupported(): boolean {
    return true
  }

  /**
   * The tool owns Enter.
   *
   * Editor.js reads this to keep its own paragraph-break gesture out of the
   * block: otherwise it splits `BlockManager.currentBlock` on every Enter and
   * moves the caret there itself. A native tool applies its own edits through the
   * session, so that split is a block nobody authored (the document gains a
   * second, empty one beside the tool's own) and a caret placed by a module that
   * never saw the model. The key is the tool's, as every other typed gesture is.
   */
  static get enableLineBreaks(): boolean {
    return true
  }

  protected readonly bridge: EditorBridge | null
  protected readonly blockId: BlockId | null
  protected readonly element: HTMLElement
  protected readonly readOnly: boolean
  /** `save()` never invents data: it reports the model, bounded to this block. */
  protected readonly textField: string = 'text'

  private readonly unbinders: Array<() => void> = []
  private readonly initialData: Record<string, unknown>
  private registered = false
  private destroyed = false

  constructor(options: BlockToolConstructorOptions) {
    const config = (options.config ?? {}) as NativeToolConfig
    const bridge = resolveToolBinding(config.bridgeSlotId)
    const blockId = bridge === null ? null : bridge.blockIdFor(options.block.id)
    this.bridge = bridge
    this.blockId = blockId
    this.readOnly = options.readOnly
    this.initialData = { ...((options.data ?? {}) as Record<string, unknown>) }
    this.element = this.createContent()

    if (this.isBound) {
      const bound = this as unknown as {
        bridge: EditorBridge
        blockId: BlockId
      }
      this.element.setAttribute('data-block-id', bound.blockId)
      this.element.textContent = bound.bridge.session.blockText(bound.blockId)
      this.bindDom()
      const view: NativeBlockView = {
        blockId: bound.blockId,
        applyPatch: (patch) => this.applyPatch(patch),
        caret: () => this.caret(),
        setCaret: (offset) => this.setCaret(offset),
      }
      bound.bridge.registerView(view)
      this.registered = true
    } else {
      const initial = this.initialData[this.textField]
      this.element.textContent = typeof initial === 'string' ? initial : ''
    }
  }

  /** True when this instance is attached to a live model block. */
  protected get isBound(): boolean {
    return this.bridge !== null && this.blockId !== null
  }

  /** The model block this tool presents (only valid when bound). */
  get boundBlockId(): BlockId | null {
    return this.blockId
  }

  // --------------------------------------------------------------- Editor.js

  render(): HTMLElement {
    this.ensureCaretLine()
    return this.element
  }

  /**
   * Model-derived tool data. Editor.js may call this during its own bookkeeping,
   * so it must never be a mutation primitive and must never touch other blocks.
   */
  save(): TData {
    if (!this.isBound) return this.initialData as TData
    const bound = this as unknown as { bridge: EditorBridge; blockId: BlockId }
    if (!bound.bridge.session.hasBlock(bound.blockId))
      return this.initialData as TData
    return this.toData(bound.bridge.presenting(bound.blockId))
  }

  destroy(): void {
    this.destroyed = true
    for (const unbind of this.unbinders) unbind()
    this.unbinders.length = 0
    if (this.registered && this.bridge !== null && this.blockId !== null) {
      this.bridge.unregisterView(this.blockId)
    }
    this.registered = false
  }

  // ------------------------------------------------------------- projections

  private applyPatch(patch: ProjectionPatch): void {
    if (this.destroyed) return
    switch (patch.type) {
      case 'text':
        this.setText(patch.text)
        break
      case 'marks':
        this.onMarks(patch.marks)
        break
      case 'kind':
        this.onKind(patch.kind)
        break
      case 'attrs':
        this.onAttrs(patch.attrs)
        break
      default:
        return
    }
    this.ensureCaretLine()
  }

  /**
   * Give an empty editable a line for the caret to sit on.
   *
   * A contenteditable with no child node has no line: the browser draws no caret
   * in it and a click on it lands on whatever is beside it. A `<br>` is the line
   * -- it adds no text (`textContent` stays empty, so the block is still empty to
   * the model), and `setCaretOffset` puts the caret before it.
   */
  private ensureCaretLine(): void {
    if (this.readOnly) return
    const editable = this.textEditable
    if (editable === null || editable.isContentEditable !== true) return
    if (editable.childNodes.length > 0) return
    editable.appendChild(editable.ownerDocument.createElement('br'))
  }

  /**
   * The element this tool's text is read from and written by the browser.
   *
   * `this.element` for a tool whose editable is the block's own contenteditable.
   * A tool that presents a control of its own — the composer's code block, whose
   * editor is a CodeMirror view — answers `null`: the base then binds no typing
   * path, no selection caret and no caret line to it, and the tool emits its
   * operations and applies its projection itself. What every tool still shares
   * is the model block: the DOM is never the second authority.
   */
  protected get textEditable(): HTMLElement | null {
    return this.element
  }

  private caret(): number | null {
    const editable = this.textEditable
    if (editable === null) return null
    const offsets = caretOffsets(editable)
    if (offsets === null || offsets.start !== offsets.end) return null
    return offsets.start
  }

  private setCaret(offset: number): void {
    const editable = this.textEditable
    if (editable !== null) setCaretOffset(editable, offset)
  }

  // -------------------------------------------------------------- subclass hooks

  /** Create the editable element. Override for non-text tools. */
  protected createContent(): HTMLElement {
    const element = document.createElement('div')
    element.contentEditable = 'true'
    element.spellcheck = true
    return element
  }

  /** Tool data derived from the model, not the DOM. */
  protected toData(snapshot: BlockSnapshot): TData {
    return { [this.textField]: snapshot.text } as TData
  }

  protected onMarks(_marks: readonly MarkRange[]): void {
    // Plain text tools ignore marks; rich tools override this.
  }

  protected onKind(_kind: string): void {}

  protected onAttrs(_attrs: Readonly<Record<string, unknown>>): void {}

  // ------------------------------------------------------------------ internals

  protected setText(text: string): void {
    if (this.element.textContent === text) return
    this.element.textContent = text
  }

  private bindDom(): void {
    if (this.readOnly) return
    if (this.blockId === null || this.bridge === null) return
    const element = this.element
    const blockId = this.blockId
    const bridge = this.bridge
    // The listeners stay on the block for its whole life, because the block's
    // kind can change under them (a paragraph becomes a code block). Whether
    // the browser's typing path is this tool's is asked per event.
    const mine = () => this.textEditable !== null
    const listen = (
      target: EventTarget,
      type: string,
      handler: (event: Event) => void,
    ) => {
      target.addEventListener(type, handler)
      this.unbinders.push(() => target.removeEventListener(type, handler))
    }

    listen(element, 'beforeinput', (event) => {
      if (!mine()) return
      const input = event as InputEvent
      const consumed = bridge.handleBeforeInput({
        blockId,
        inputType: input.inputType ?? '',
        data: input.data,
        text: element.textContent ?? '',
        selection: caretOffsets(element),
      })
      if (consumed) input.preventDefault()
    })

    listen(element, 'input', () => {
      if (!mine()) return
      bridge.handleInput({ blockId, text: element.textContent ?? '' })
    })

    listen(element, 'compositionstart', () => {
      if (!mine()) return
      bridge.handleCompositionStart({
        blockId,
        text: element.textContent ?? '',
      })
    })

    listen(element, 'compositionend', () => {
      if (!mine()) return
      bridge.handleCompositionEnd({ blockId, text: element.textContent ?? '' })
    })

    listen(element, 'paste', (event) => {
      if (!mine()) return
      const clipboard = event as ClipboardEvent
      const text = clipboard.clipboardData?.getData('text/plain') ?? ''
      clipboard.preventDefault()
      bridge.handlePaste({
        blockId,
        text,
        html: clipboard.clipboardData?.getData('text/html') ?? null,
        selection: caretOffsets(element),
      })
    })

    listen(element, 'keydown', (event) => {
      if (!mine()) return
      const key = event as KeyboardEvent
      const consumed = bridge.handleKeyDown({
        key: key.key,
        metaKey: key.metaKey,
        ctrlKey: key.ctrlKey,
        shiftKey: key.shiftKey,
        altKey: key.altKey,
      })
      if (consumed) key.preventDefault()
    })

    const ownerDocument = element.ownerDocument
    const onSelectionChange = () => {
      if (!mine()) return
      const offsets = caretOffsets(element)
      bridge.handleSelectionChange({
        blockId,
        caret: offsets === null ? null : offsets.start,
        collapsed: offsets === null ? false : offsets.start === offsets.end,
      })
    }
    ownerDocument.addEventListener('selectionchange', onSelectionChange)
    this.unbinders.push(() =>
      ownerDocument.removeEventListener('selectionchange', onSelectionChange),
    )
  }
}
