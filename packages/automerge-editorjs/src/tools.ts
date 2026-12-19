// SOURCING: the Editor.js 2.31.7 block tool contract (`render`, `save`, `static toolbox`,
// `static isReadOnlySupported`, `static contentless`, `static enableLineBreaks`). The paragraph tool is
// Editor.js's built-in one; these are the ones the page needs that Editor.js does not bundle. Each draws one
// `contenteditable` element holding the block's text (or none, for a divider), so the binding reads and
// patches every editable kind the same way.

/** The Editor.js tool names this binding registers, one per page kind it edits. */
export type EditorTool =
  | 'paragraph'
  | 'header'
  | 'pageQuote'
  | 'pageCode'
  | 'pageDivider'
  | 'pageList'
  | 'pageChecklist'
  | 'pageUnknown'

const TOOL_FOR_KIND: Readonly<Record<string, EditorTool>> = {
  paragraph: 'paragraph',
  heading: 'header',
  quote: 'pageQuote',
  code: 'pageCode',
  divider: 'pageDivider',
  list: 'pageList',
  checklist: 'pageChecklist',
}

/** Editor.js tool name for a page kind. Everything a browser cannot edit is shown, kept and left alone. */
export function toolFor(kind: string): EditorTool {
  return TOOL_FOR_KIND[kind] ?? 'pageUnknown'
}

/** The page kind a block the person made with this tool is created as (`pageUnknown` is never offered). */
export function kindForTool(tool: string): string {
  for (const [kind, name] of Object.entries(TOOL_FOR_KIND)) if (name === tool) return kind
  return 'paragraph'
}

/** Whether a kind's text is literal: no marks are drawn, read or written (the registry declares none). */
export const literalTool = (tool: string): boolean => tool === 'pageCode'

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

  constructor({ data, readOnly }: { data: CodeData; readOnly?: boolean }) {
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
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): CodeData {
    return { text: element.innerHTML, language: element.dataset.language ?? null }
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
 * sees nothing to press. These defaults give it a box and a mark; `:where()` keeps their specificity at
 * zero, so any rule the host writes for `.page-check` wins.
 */
const CHECKLIST_CSS = [
  ':where(.page-checklist){list-style:none;padding-left:0}',
  ':where(.page-checklist .page-check){display:inline-block;box-sizing:border-box;width:1em;height:1em;' +
    'margin-right:.5em;vertical-align:-.15em;border:1px solid currentColor;border-radius:.2em;' +
    'cursor:pointer;user-select:none;text-align:center;line-height:.9em;font-size:inherit}',
  ':where(.page-checklist .page-check[aria-checked="true"])::after{content:"\\2713"}',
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
    this.element.addEventListener('click', (event) => {
      const box = (event.target as Element | null)?.closest?.<HTMLElement>('.page-check')
      if (box === null || box === undefined || !this.element.contains(box)) return
      event.preventDefault()
      const checked = box.getAttribute('aria-checked') !== 'true'
      box.setAttribute('aria-checked', String(checked))
      const item = box.closest<HTMLElement>('li')
      if (item !== null) item.dataset.checked = String(checked)
      this.element.dispatchEvent(new CustomEvent('page-check', { bubbles: true }))
    })
  }

  render(): HTMLElement {
    return this.element
  }

  save(element: HTMLElement): ChecklistData {
    return { html: element.innerHTML }
  }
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
    if (this.data.text !== undefined && this.data.text !== '') {
      const text = document.createElement('div')
      text.textContent = this.data.text
      box.append(text)
    }
    return box
  }

  save(): UnknownData {
    return this.data
  }
}
