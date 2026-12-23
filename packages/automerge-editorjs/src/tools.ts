// SOURCING: the Editor.js 2.31.7 block tool contract (`render`, `save`, `static toolbox`,
// `static isReadOnlySupported`, `static contentless`, `static enableLineBreaks`). The paragraph tool is
// Editor.js's built-in one; these are the ones the page needs that Editor.js does not bundle. Each draws one
// `contenteditable` element holding the block's text (or none, for a divider), so the binding reads and
// patches every editable kind the same way.

import { fromElement } from './html.ts'

/** The Editor.js tool names this binding registers, one per page kind it edits. */
export type EditorTool =
  | 'paragraph'
  | 'header'
  | 'pageQuote'
  | 'pageCode'
  | 'pageDivider'
  | 'pageList'
  | 'pageChecklist'
  | 'pageToggle'
  | 'pageCallout'
  | 'pageMath'
  | 'pageMermaid'
  | 'pageUnknown'

const TOOL_FOR_KIND: Readonly<Record<string, EditorTool>> = {
  paragraph: 'paragraph',
  heading: 'header',
  quote: 'pageQuote',
  code: 'pageCode',
  divider: 'pageDivider',
  list: 'pageList',
  checklist: 'pageChecklist',
  toggle: 'pageToggle',
  callout: 'pageCallout',
  math: 'pageMath',
  mermaid: 'pageMermaid',
}

/**
 * The prefix of a host's tool for a kind the binding has no text tool for (`kindTools` in `mountPage`): an
 * image, a table, a server-derived view. Such a tool draws the block from its attributes and writes them
 * through its owner; the binding never reads its DOM.
 */
export const KIND_TOOL_PREFIX = 'pageKind_'

/** Whether `tool` is a host's tool for a kind (`KIND_TOOL_PREFIX`). */
export const kindTool = (tool: string): boolean => tool.startsWith(KIND_TOOL_PREFIX)

/**
 * Editor.js tool name for a page kind. A kind the host has a tool for (`hosted`) is drawn by it; everything
 * else a browser cannot edit is shown, kept and left alone.
 */
export function toolFor(kind: string, hosted?: ReadonlySet<string>): string {
  return TOOL_FOR_KIND[kind] ?? (hosted?.has(kind) === true ? `${KIND_TOOL_PREFIX}${kind}` : 'pageUnknown')
}

/** The page kind a block the person made with this tool is created as (`pageUnknown` is never offered). */
export function kindForTool(tool: string): string {
  if (kindTool(tool)) return tool.slice(KIND_TOOL_PREFIX.length)
  for (const [kind, name] of Object.entries(TOOL_FOR_KIND)) if (name === tool) return kind
  return 'paragraph'
}

/** Whether a kind's text is literal: no marks are drawn, read or written (the registry declares none). */
export const literalTool = (tool: string): boolean =>
  tool === 'pageCode' || tool === 'pageMath' || tool === 'pageMermaid'

/** Whether a tool draws the block's text as one `<li>` per line (`html.ts` `itemsHtml`/`fromItems`). */
export const itemsTool = (tool: string): boolean => tool === 'pageList' || tool === 'pageChecklist'

interface HeadingData {
  text?: string
  level?: number
}

/** A heading: one contenteditable `h1`..`h6`. Its level is an attribute the page holds. */
export class HeadingTool {
  static get toolbox() {
    return { title: 'Heading', icon: '<b>H</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get conversionConfig() {
    return { export: 'text', import: 'text' }
  }

  private readonly element: HTMLElement

  constructor({ data, readOnly }: { data: HeadingData; readOnly?: boolean }) {
    const level = Math.min(6, Math.max(1, Math.trunc(data.level ?? 2)))
    this.element = document.createElement(`h${level}`)
    this.element.className = 'ce-header'
    this.element.contentEditable = readOnly === true ? 'false' : 'true'
    this.element.dataset.level = String(level)
    this.element.innerHTML = data.text ?? ''
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): HeadingData {
    return { text: element.innerHTML, level: Number(element.dataset.level) }
  }
}

interface QuoteData {
  text?: string
}

/** A quote: one contenteditable `blockquote` holding the block's text and marks. */
export class QuoteTool {
  static get toolbox() {
    return { title: 'Quote', icon: '<b>&ldquo;</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get conversionConfig() {
    return { export: 'text', import: 'text' }
  }

  private readonly element: HTMLElement

  constructor({ data, readOnly }: { data: QuoteData; readOnly?: boolean }) {
    this.element = document.createElement('blockquote')
    this.element.className = 'page-quote'
    this.element.contentEditable = readOnly === true ? 'false' : 'true'
    this.element.innerHTML = data.text ?? ''
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): QuoteData {
    return { text: element.innerHTML }
  }
}

interface CodeData {
  text?: string
  language?: string | null
}

/**
 * Code: one contenteditable `pre` of literal text. Enter writes a line break inside the block (Editor.js
 * would otherwise start a new block), and the text carries no marks. `language` is the page's attribute,
 * shown on the element and written by a controller (`setAttrs`), not typed into the text.
 */
/**
 * Draws what a literal block's text shows (a Mermaid diagram for `language: "mermaid"`, a formula for
 * `"math"`) into `into`, beside the source. Called when the block is drawn and after its text changes; the
 * host clears `into` for a language it does not preview.
 */
export type CodePreview = (language: string, text: string, into: HTMLElement) => void

/** The config of `CodeTool`, `MathTool` and `MermaidTool`, given through `mountPage`'s `tools: { pageCode: { config } }`. */
export interface CodeToolConfig {
  preview?: CodePreview
}

/** How long typing rests before a preview is drawn again. */
const PREVIEW_PAUSE_MS = 300

export class CodeTool {
  static get toolbox() {
    return { title: 'Code', icon: '<b>{}</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get enableLineBreaks() {
    return true
  }

  static get conversionConfig() {
    return { export: 'text', import: 'text' }
  }

  private readonly element: HTMLElement
  private readonly root: HTMLElement
  private stopPreview: (() => void) | null = null

  constructor({ data, readOnly, config }: { data: CodeData; readOnly?: boolean; config?: CodeToolConfig }) {
    this.element = document.createElement('pre')
    this.element.className = 'page-code'
    this.element.contentEditable = readOnly === true ? 'false' : 'true'
    this.element.spellcheck = false
    this.element.style.whiteSpace = 'pre-wrap'
    if (typeof data.language === 'string' && data.language !== '') this.element.dataset.language = data.language
    this.element.innerHTML = data.text ?? ''
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      insertLineBreak(this.element)
    })
    const preview = config?.preview
    if (preview === undefined) {
      this.root = this.element
      return
    }
    // The code stays the block's one editable element; the preview beside it is the host's to draw.
    this.root = document.createElement('div')
    this.root.className = 'page-code-block'
    const box = document.createElement('div')
    box.className = 'page-code-preview'
    box.contentEditable = 'false'
    // Not the block's text: the binding looks past it for the editable element (`siteOf`).
    box.dataset.pageAside = ''
    this.root.append(this.element, box)
    let timer: ReturnType<typeof setTimeout> | undefined
    let drawn: string | null = null
    const draw = () => {
      const language = this.element.dataset.language ?? ''
      // The page's own reading of the element: a line break is a `<br>`, which `textContent` runs together.
      const text = fromElement(this.element).text
      if (drawn === `${language}\u0000${text}`) return
      drawn = `${language}\u0000${text}`
      preview(language, text, box)
    }
    // Typing and the binding's own patches (a remote edit, an undo) both change the code's DOM.
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(draw, PREVIEW_PAUSE_MS)
    })
    // A language written in place (`data-language`) as well as the text.
    observer.observe(this.element, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-language'],
    })
    this.stopPreview = () => {
      clearTimeout(timer)
      observer.disconnect()
    }
    draw()
  }

  render(): HTMLElement {
    return this.root
  }

  save(element: HTMLElement): CodeData {
    const code = element.matches('pre') ? element : (element.querySelector<HTMLElement>('pre.page-code') ?? element)
    return { text: code.innerHTML, language: code.dataset.language ?? null }
  }

  destroy(): void {
    this.stopPreview?.()
    this.stopPreview = null
  }
}

interface LiteralData {
  text?: string
}

/** What the source of a formula or a diagram is called, for a screen reader: its box has no visible label. */
const named = (root: HTMLElement, label: string): HTMLElement => {
  const source = root.matches('pre') ? root : root.querySelector<HTMLElement>('pre')
  source?.setAttribute('role', 'textbox')
  source?.setAttribute('aria-multiline', 'true')
  source?.setAttribute('aria-label', label)
  return root
}

/** A formula: its LaTeX source, edited as code is, with the host's drawing of it beside (`preview`). */
export class MathTool extends CodeTool {
  static get toolbox() {
    return { title: 'Math', icon: '<b>&sum;</b>' }
  }

  constructor(options: { data: LiteralData; readOnly?: boolean; config?: CodeToolConfig }) {
    super({ ...options, data: { text: options.data.text, language: 'math' } })
  }

  override render(): HTMLElement {
    return named(super.render(), 'Formula, in LaTeX')
  }
}

/** A diagram: its Mermaid source, edited as code is, with the host's drawing of it beside (`preview`). */
export class MermaidTool extends CodeTool {
  static get toolbox() {
    return { title: 'Diagram', icon: '<b>&#9671;</b>' }
  }

  constructor(options: { data: LiteralData; readOnly?: boolean; config?: CodeToolConfig }) {
    super({ ...options, data: { text: options.data.text, language: 'mermaid' } })
  }

  override render(): HTMLElement {
    return named(super.render(), 'Diagram, in Mermaid')
  }
}

/**
 * Write a line break at the caret in `element`. `execCommand('insertText')` keeps the browser's own undo
 * and input events; where it is absent or refuses, the break is inserted into the selection directly. The
 * binding's DOM observer sees either as a change to this block.
 */
function insertLineBreak(element: HTMLElement): void {
  const doc = element.ownerDocument
  const command = (doc as Document & { execCommand?: Document['execCommand'] }).execCommand
  if (typeof command === 'function' && command.call(doc, 'insertText', false, '\n')) return
  const selection = doc.getSelection()
  if (selection === null || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer)) return
  range.deleteContents()
  const node = doc.createTextNode('\n')
  range.insertNode(node)
  range.setStartAfter(node)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

interface ListData {
  html?: string
  style?: string | null
}

/**
 * A list: one contenteditable `<ul>` or `<ol>` whose `<li>`s are the lines of the block's text. Enter is
 * the browser's own (a new item), not a new block. `style` (`ordered`/`unordered`) is the page's
 * attribute, written by a controller (`setAttrs`); a change of style redraws the block.
 */
export class ListTool {
  static get toolbox() {
    return { title: 'List', icon: '<b>&bull;</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get enableLineBreaks() {
    return true
  }

  private readonly element: HTMLElement

  constructor({ data, readOnly }: { data: ListData; readOnly?: boolean }) {
    const style = data.style === 'ordered' ? 'ordered' : 'unordered'
    this.element = document.createElement(style === 'ordered' ? 'ol' : 'ul')
    this.element.className = 'page-list'
    this.element.dataset.style = style
    this.element.contentEditable = readOnly === true ? 'false' : 'true'
    this.element.innerHTML = data.html ?? '<li><br></li>'
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): ListData {
    return { html: element.innerHTML, style: element.dataset.style ?? null }
  }
}

interface ChecklistData {
  html?: string
}

/** The id of the one `<style>` the checklist adds to a document. */
export const CHECKLIST_STYLE_ID = 'automerge-editorjs-checklist'

/**
 * The box is an empty span (its text would be item text), so without a rule it has no size and a person
 * sees nothing to press. These defaults give it a box; `:where()` keeps their specificity at zero, so any
 * rule the host writes for `.page-check` wins. The mark is the one rule that is not at zero (see below).
 */
const CHECKLIST_CSS = [
  ':where(.page-checklist){list-style:none;padding-left:0}',
  ':where(.page-checklist .page-check){display:inline-block;box-sizing:border-box;width:1em;height:1em;' +
    'margin-right:.5em;vertical-align:-.15em;border:1px solid currentColor;border-radius:.2em;' +
    'cursor:pointer;user-select:none;text-align:center;line-height:.9em;font-size:inherit}',
  // The mark must show inside Editor.js, whose `.codex-editor__redactor [contenteditable]:empty::after` puts
  // a blank in every empty editable (the box is one): a zero-specificity rule lost to it, and a ticked box
  // looked unticked. The attribute is named twice to outrank it wherever the page is drawn. A host changes the
  // mark (`--page-check-mark`) or its colour (`--page-check-color`) without fighting the cascade.
  '.page-checklist .page-check[aria-checked="true"][aria-checked]::after{content:var(--page-check-mark,"\\2713");color:var(--page-check-color,currentColor)}',
].join('\n')

/** Add the checklist's default rules to `doc` once. */
export function ensureChecklistStyle(doc: Document): void {
  if (doc.getElementById(CHECKLIST_STYLE_ID) !== null) return
  const style = doc.createElement('style')
  style.id = CHECKLIST_STYLE_ID
  style.textContent = CHECKLIST_CSS
  ;(doc.head ?? doc.documentElement).appendChild(style)
}

/**
 * A checklist: a list whose `<li>`s each start with a check box (`.page-check`, not editable). Clicking
 * one flips it and announces `page-check` (bubbling) so the binding writes the flag at once; the flag
 * read back is the box's `aria-checked`, so an item a browser split off without a box reads unchecked
 * and is drawn with one.
 */
export class ChecklistTool {
  static get toolbox() {
    return { title: 'Checklist', icon: '<b>&#9745;</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get enableLineBreaks() {
    return true
  }

  private readonly element: HTMLElement

  constructor({ data, readOnly }: { data: ChecklistData; readOnly?: boolean }) {
    ensureChecklistStyle(document)
    this.element = document.createElement('ul')
    this.element.className = 'page-checklist'
    this.element.contentEditable = readOnly === true ? 'false' : 'true'
    this.element.innerHTML =
      data.html ??
      '<li data-checked="false"><span class="page-check" contenteditable="false" role="checkbox" aria-checked="false"></span><br></li>'
    if (readOnly === true) return
    // The caret stays where it was: pressing a box is not a click into the text.
    this.element.addEventListener('mousedown', (event) => {
      if ((event.target as Element | null)?.closest?.('.page-check')) event.preventDefault()
    })
    const flip = (box: HTMLElement) => {
      const checked = box.getAttribute('aria-checked') !== 'true'
      box.setAttribute('aria-checked', String(checked))
      const item = box.closest<HTMLElement>('li')
      if (item !== null) item.dataset.checked = String(checked)
      this.element.dispatchEvent(new CustomEvent('page-check', { bubbles: true }))
    }
    this.element.addEventListener('click', (event) => {
      const box = (event.target as Element | null)?.closest?.<HTMLElement>('.page-check')
      if (box === null || box === undefined || !this.element.contains(box)) return
      event.preventDefault()
      flip(box)
    })
    // The keyboard's way to the box, which cannot take focus: Ctrl or Cmd with Enter in the item.
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.isComposing) return
      const at = this.element.ownerDocument.getSelection()?.anchorNode ?? null
      const item = (at instanceof Element ? at : at?.parentElement)?.closest<HTMLElement>('li')
      const box = item?.querySelector<HTMLElement>(':scope > .page-check')
      if (box === null || box === undefined || !this.element.contains(box)) return
      event.preventDefault()
      event.stopPropagation()
      flip(box)
    })
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): ChecklistData {
    return { html: element.innerHTML }
  }
}

interface ToggleData {
  text?: string
}

/** What a toggle's tool is told by the binding: whether this view shows the toggle open. */
export interface ToggleToolConfig {
  isOpen?: (id: string) => boolean
}

/** The id of the one `<style>` the toggle adds to a document. */
export const TOGGLE_STYLE_ID = 'automerge-editorjs-toggle'

/** Defaults at zero specificity (`:where()`), so any rule the host writes for the toggle wins. */
const TOGGLE_CSS = [
  ':where(.page-toggle){display:flex;align-items:baseline;gap:.25em}',
  ':where(.page-toggle .page-toggle__button){flex:none;width:1.25em;height:1.25em;padding:0;border:0;' +
    'background:none;color:inherit;font:inherit;line-height:1;cursor:pointer;border-radius:.25em}',
  ':where(.page-toggle .page-toggle__button)::before{content:"\\25B8";display:inline-block;transition:transform .12s}',
  ':where(.page-toggle .page-toggle__button[aria-expanded="true"])::before{transform:rotate(90deg)}',
  '@media (prefers-reduced-motion:reduce){:where(.page-toggle .page-toggle__button)::before{transition:none}}',
  ':where(.page-toggle .page-toggle__summary){flex:1;min-width:0}',
].join('\n')

/** Add the toggle's default rules to `doc` once. */
export function ensureToggleStyle(doc: Document): void {
  if (doc.getElementById(TOGGLE_STYLE_ID) !== null) return
  const style = doc.createElement('style')
  style.id = TOGGLE_STYLE_ID
  style.textContent = TOGGLE_CSS
  ;(doc.head ?? doc.documentElement).appendChild(style)
}

/** Show a drawn toggle (`holder` is its block, or the toggle's own root) open or closed. */
export function showToggleOpen(holder: HTMLElement, open: boolean): void {
  const root = holder.matches('.page-toggle') ? holder : holder.querySelector<HTMLElement>('.page-toggle')
  if (root === null) return
  root.dataset.open = String(open)
  const button = root.querySelector<HTMLElement>('.page-toggle__button')
  if (button === null) return
  button.setAttribute('aria-expanded', String(open))
  button.setAttribute('aria-label', open ? 'Close toggle' : 'Open toggle')
}

/**
 * A toggle: a disclosure button and one contenteditable summary holding the block's text and marks. The
 * block's children are its body. Whether it is open belongs to the person viewing it, not to the page: the
 * button announces `page-toggle` (bubbling) and the binding, which keeps that state, folds or unfolds the
 * children. The button is beside the text (`data-page-aside`), never read as it.
 */
export class ToggleTool {
  static get toolbox() {
    return { title: 'Toggle', icon: '<b>&#9656;</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get conversionConfig() {
    return { export: 'text', import: 'text' }
  }

  private readonly element: HTMLElement

  constructor({
    data,
    readOnly,
    config,
    block,
  }: {
    data: ToggleData
    readOnly?: boolean
    config?: ToggleToolConfig
    block?: { id: string }
  }) {
    ensureToggleStyle(document)
    this.element = document.createElement('div')
    this.element.className = 'page-toggle'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'page-toggle__button'
    button.dataset.pageAside = ''
    const summary = document.createElement('div')
    summary.className = 'page-toggle__summary'
    summary.contentEditable = readOnly === true ? 'false' : 'true'
    summary.innerHTML = data.text ?? ''
    this.element.append(button, summary)
    showToggleOpen(this.element, block !== undefined && config?.isOpen?.(block.id) === true)
    const announce = () => this.element.dispatchEvent(new CustomEvent('page-toggle', { bubbles: true }))
    // Pressing the button is not a click into the text: the caret stays where it was.
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', (event) => {
      event.preventDefault()
      announce()
    })
    // Editor.js reads Enter in a block as a split: the button's own keys are the button's.
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      announce()
    })
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): ToggleData {
    const summary = element.querySelector<HTMLElement>('.page-toggle__summary') ?? element
    return { text: summary.innerHTML }
  }
}

/** A callout's tones, as the registry declares them (`theorem-block-registry` `CALLOUT_TONES`); the first is the default. */
export const CALLOUT_TONES = ['note', 'tip', 'important', 'warning', 'caution'] as const

/** The tone a callout is drawn with: its own, or the registry's default when it states none. */
export const calloutTone = (tone: unknown): string =>
  typeof tone === 'string' && tone !== '' ? tone : CALLOUT_TONES[0]

const toneLabel = (tone: string): string => tone.charAt(0).toUpperCase() + tone.slice(1)

interface CalloutData {
  text?: string
  tone?: string | null
}

/** The id of the one `<style>` the callout adds to a document. */
export const CALLOUT_STYLE_ID = 'automerge-editorjs-callout'

/** Defaults at zero specificity (`:where()`), so any rule the host writes for the callout wins. */
const CALLOUT_CSS = [
  ':where(.page-callout){border-inline-start:3px solid currentColor;padding:.25em .75em}',
  ':where(.page-callout .page-callout__tone){font:inherit;font-size:.85em;font-weight:600;color:inherit;' +
    'background:none;border:0;padding:0;cursor:pointer}',
  ':where(.page-callout span.page-callout__tone){cursor:default}',
].join('\n')

/** Add the callout's default rules to `doc` once. */
export function ensureCalloutStyle(doc: Document): void {
  if (doc.getElementById(CALLOUT_STYLE_ID) !== null) return
  const style = doc.createElement('style')
  style.id = CALLOUT_STYLE_ID
  style.textContent = CALLOUT_CSS
  ;(doc.head ?? doc.documentElement).appendChild(style)
}

/** What a callout's tool is told by the binding: whether a person can change its tone here. */
export interface CalloutToolConfig {
  canSetTone?: () => boolean
}

/**
 * A callout: its tone, named in words, above one contenteditable holding the block's text and marks. The
 * tone is the page's attribute: choosing another announces `page-tone` (bubbling, the tone in `detail`) and
 * the binding writes it. Its picker is beside the text (`data-page-aside`), never read as it.
 */
export class CalloutTool {
  static get toolbox() {
    return { title: 'Callout', icon: '<b>!</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get conversionConfig() {
    return { export: 'text', import: 'text' }
  }

  private readonly element: HTMLElement

  constructor({ data, readOnly, config }: { data: CalloutData; readOnly?: boolean; config?: CalloutToolConfig }) {
    ensureCalloutStyle(document)
    const tone = calloutTone(data.tone)
    this.element = document.createElement('div')
    this.element.className = 'page-callout'
    this.element.dataset.tone = tone
    const text = document.createElement('div')
    text.className = 'page-callout__text'
    text.contentEditable = readOnly === true ? 'false' : 'true'
    text.dataset.tone = tone
    text.innerHTML = data.text ?? ''
    const settable = readOnly !== true && config?.canSetTone?.() === true
    this.element.append(settable ? this.picker(tone, text) : label(tone), text)
  }

  private picker(tone: string, text: HTMLElement): HTMLElement {
    const select = document.createElement('select')
    select.className = 'page-callout__tone'
    select.dataset.pageAside = ''
    select.setAttribute('aria-label', 'Callout tone')
    // A tone a newer client wrote stays what it is until the person chooses another.
    const tones: string[] = [...CALLOUT_TONES]
    if (!tones.includes(tone)) tones.push(tone)
    for (const name of tones) {
      const option = document.createElement('option')
      option.value = name
      option.textContent = toneLabel(name)
      select.append(option)
    }
    select.value = tone
    // Editor.js reads keys and input in a block as typing and block gestures: the picker's are its own.
    for (const type of ['keydown', 'keyup', 'input', 'beforeinput'])
      select.addEventListener(type, (event) => event.stopPropagation())
    select.addEventListener('change', (event) => {
      event.stopPropagation()
      this.element.dataset.tone = select.value
      text.dataset.tone = select.value
      this.element.dispatchEvent(new CustomEvent('page-tone', { bubbles: true, detail: select.value }))
    })
    return select
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): CalloutData {
    const text = element.querySelector<HTMLElement>('.page-callout__text') ?? element
    return { text: text.innerHTML, tone: element.dataset.tone ?? null }
  }
}

function label(tone: string): HTMLElement {
  const name = document.createElement('span')
  name.className = 'page-callout__tone'
  name.contentEditable = 'false'
  name.dataset.pageAside = ''
  name.textContent = toneLabel(tone)
  return name
}

/** A divider: a rule with no content. Nothing in it is editable; it moves, trashes and restores as a block. */
export class DividerTool {
  static get toolbox() {
    return { title: 'Divider', icon: '<b>&mdash;</b>' }
  }

  static get isReadOnlySupported() {
    return true
  }

  static get contentless() {
    return true
  }

  render(): HTMLElement {
    const rule = document.createElement('div')
    rule.className = 'page-divider'
    rule.contentEditable = 'false'
    rule.append(document.createElement('hr'))
    return rule
  }

  save(): Record<string, never> {
    return {}
  }
}

/** The `static` body of a projection marker's payload, or undefined for any other payload. */
export function projectionStatic(payload: string | null | undefined): string | undefined {
  if (payload == null || payload === '') return undefined
  try {
    const value: unknown = JSON.parse(payload)
    if (typeof value !== 'object' || value === null) return undefined
    const marker = value as { class?: unknown; static?: unknown }
    return marker.class === 'projection' && typeof marker.static === 'string' ? marker.static : undefined
  } catch {
    return undefined
  }
}

interface UnknownData {
  kind?: string
  text?: string
  payload?: string | null
}

/**
 * A kind this editor has no tool for: an extension a newer client wrote, or a registered kind not yet
 * mounted here. It is drawn read-only and saved back verbatim; the binding never writes it.
 */
export class UnknownBlockTool {
  static get isReadOnlySupported() {
    return true
  }

  static get contentless() {
    return true
  }

  private readonly data: UnknownData

  constructor({ data }: { data: UnknownData }) {
    this.data = data
  }

  render(): HTMLElement {
    const box = document.createElement('div')
    box.className = 'page-unknown-block'
    box.contentEditable = 'false'
    box.dataset.kind = this.data.kind ?? ''
    const label = document.createElement('div')
    label.className = 'page-unknown-block__kind'
    label.textContent = this.data.kind ?? 'unknown'
    box.append(label)
    // An ingested projection marker (`{ "class": "projection", "static": ... }`) shows the body it was
    // ingested with, as the server's Markdown export does (`page_marker_body`); anything else its text.
    const shown = projectionStatic(this.data.payload) ?? this.data.text
    if (shown !== undefined && shown !== '') {
      const text = document.createElement('div')
      text.textContent = shown
      box.append(text)
    }
    return box
  }

  save(): UnknownData {
    return this.data
  }
}
