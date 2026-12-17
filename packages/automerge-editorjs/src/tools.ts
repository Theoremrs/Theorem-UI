// SOURCING: the Editor.js 2.31.7 block tool contract (`render`, `save`, `static toolbox`,
// `static isReadOnlySupported`, `static contentless`). The paragraph tool is Editor.js's built-in one; these
// are the two the page needs that Editor.js does not bundle.

/** Editor.js tool name for a page kind. Everything a browser cannot edit is shown, kept and left alone. */
export function toolFor(kind: string): 'paragraph' | 'header' | 'pageUnknown' {
  if (kind === 'paragraph') return 'paragraph'
  if (kind === 'heading') return 'header'
  return 'pageUnknown'
}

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
