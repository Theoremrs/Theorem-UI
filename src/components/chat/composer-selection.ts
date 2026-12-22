// SOURCING: the draft's own `PageSession` (`@theorem/automerge-editorjs`):
// `setMark` writes a mark over a range, and `captureCursor`/`resolveCursor`
// keep the range a control acts on in the page rather than in a DOM selection
// that a re-render takes away. The selection helpers are the composer's own
// (`./composer-dom`, the same read the grammar and menus use). What the toolbar
// offers is the roster's declared inline tools (`@/lib/pages/registry`
// `markDefinitions`) filtered to the marks the composer offers over a
// selection, because a mark the message cannot state is a mark that would be
// lost on the way out (./composer-projection writes every one of them, and
// `linkHref` is the one reader of a link's address). A typed address is held to
// the app's Markdown address policy
// (`safeHref` of `@theorem/automerge-editorjs`, the one rule every page surface uses).
//
// The composer's selection controls: the toolbar a selected range raises, and
// the address a link is given. They are a floating layer of their own rather
// than a second editor: nothing here reads or writes the block's DOM text, and
// a mark is one operation on the draft, applied
// over the anchored range, and the block is drawn again from the model.
//
// The layer lives in the document body, position: fixed, because the composer's
// shell clips (rounded, translucent, scrollable) and a control that acts on what
// is selected must sit outside the box it is selecting in.
import { marksOf, safeHref } from '@theorem/automerge-editorjs'
import type { CursorAnchor, PageSession } from '@theorem/automerge-editorjs'
import { caretOffsets } from './composer-dom'
import type { BlockId } from './composer-draft'
import { linkHref } from '@/lib/pages/markdown-blocks'

/** One mark the toolbar offers: the roster's tool, named as it is declared. */
export interface SelectionMark {
  readonly key: string
  readonly title: string
}

/** What the selection controls need from the composer around them. */
export interface ComposerSelectionOptions {
  /** The draft's session: it owns the anchors and writes the mark. */
  readonly session: PageSession
  /** The inline tools the roster declares, in its order. */
  readonly marks: readonly SelectionMark[]
  /** Whether the composer takes input at all (a disabled one takes none). */
  readonly open?: () => boolean
}

/**
 * The marks the toolbar offers over a selection, in the roster's order.
 *
 * The set is bold, italic, strikethrough, inline code and link, so
 * nothing else in the composer grows a control. A mark the roster does not
 * declare is not offered.
 */
const OFFERED: ReadonlySet<string> = new Set([
  'bold',
  'italic',
  'strike',
  'code',
  'link',
])

/** The letter each style mark is drawn as; a link is drawn as its icon. */
const GLYPHS: Readonly<Record<string, string>> = {
  bold: 'B',
  italic: 'I',
  strike: 'S',
  code: '<>',
  highlight: '==',
}

/** Lucide's chain, at the stroke the app's icons use. */
const LINK_GLYPH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>'

/** How far the layer stands from the selection, and from the viewport's edge. */
const GAP = 8
const MARGIN = 8

/** A space or control character, which an address has none of. */
const isSpaceOrControl = (char: string) =>
  char.charCodeAt(0) <= 0x20 || char.charCodeAt(0) === 0x7f

/**
 * The address a typed link states, when following it runs no script.
 *
 * A message's link is followed from outside the app, so it is an absolute
 * address with a protocol a browser may follow: what `safeHref` allows, minus the
 * page-relative forms (in a message, `/docs` points at whatever reads it). An
 * address typed without a protocol is read as `https`, which is what a person
 * typing a host means.
 */
export function linkAddress(typed: string): string | undefined {
  const trimmed = typed.trim()
  // A space or control inside is no address: a browser drops the tab in `java<Tab>script:`, and the rest
  // would be read as a host.
  if (trimmed === '' || [...trimmed].some(isSpaceOrControl)) return undefined
  const absolute = /^[a-z][a-z0-9+.-]*:/iu.test(trimmed)
  // A form that is relative on purpose stays relative, and is refused below.
  const stated =
    absolute || /^[/#?.]/u.test(trimmed) ? trimmed : `https://${trimmed}`
  const href = safeHref(stated)
  return href === null || !/^[a-z][a-z0-9+.-]*:/iu.test(href) ? undefined : href
}

/** A range of one block's own text, as the draft holds it. */
interface Reach {
  readonly block: BlockId
  readonly element: HTMLElement
  readonly start: CursorAnchor
  readonly end: CursorAnchor
}

/** The same range as offsets, once the draft has been asked where they are. */
interface Offsets {
  readonly block: BlockId
  readonly element: HTMLElement
  readonly start: number
  readonly end: number
}

/**
 * Install the selection toolbar and the link address on a composer's holder.
 *
 * Returns the teardown: the layer, its listeners, and the nodes it added to the
 * document go with it.
 */
export function installComposerSelection(
  holder: HTMLElement,
  options: ComposerSelectionOptions,
): () => void {
  const offered = options.marks.filter((mark) => OFFERED.has(mark.key))
  if (offered.length === 0) return () => {}
  const owner = holder.ownerDocument
  const view = owner.defaultView
  const toolbar = buildToolbar(owner, offered)
  const address = buildAddress(owner)
  owner.body.append(toolbar.root, address.root)
  /** The range the controls act on, or null when there is none to act on. */
  let reach: Reach | null = null
  /** The range a link is being given an address for, while the field is open. */
  let editing: Reach | null = null

  const elementOf = (block: BlockId) =>
    holder.querySelector<HTMLElement>(`[data-block-id="${block}"]`)

  const hide = () => {
    toolbar.root.hidden = true
    reach = null
  }

  /** The box a range is drawn in: its selection's, or its block's. */
  const boxOf = (held: Reach): DOMRect => {
    const selection = owner.getSelection()
    if (selection !== null && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0)
      if (holder.contains(range.startContainer)) {
        const box = range.getBoundingClientRect()
        if (box.width > 0 || box.height > 0) return box
      }
    }
    const element = elementOf(held.block) ?? held.element
    return element.getBoundingClientRect()
  }

  /** Stand a layer over the box, above it when there is room. */
  const place = (layer: HTMLElement, box: DOMRect) => {
    const width = layer.offsetWidth
    const height = layer.offsetHeight
    const wide = view?.innerWidth ?? 0
    const left = Math.min(
      Math.max(MARGIN, box.left + box.width / 2 - width / 2),
      Math.max(MARGIN, wide - width - MARGIN),
    )
    const above = box.top - height - GAP
    layer.style.left = `${Math.round(left)}px`
    layer.style.top = `${Math.round(above >= MARGIN ? above : box.bottom + GAP)}px`
  }

  const resolve = (held: Reach): Offsets | null => {
    const start = options.session.resolveCursor(held.start)
    const end = options.session.resolveCursor(held.end)
    if (start === null || end === null || start.block !== end.block) return null
    return {
      block: start.block,
      element: elementOf(start.block) ?? held.element,
      start: Math.min(start.index, end.index),
      end: Math.max(start.index, end.index),
    }
  }

  /**
   * Apply a mark over the range, and keep the range selected.
   *
   * One transaction, so one undo step: a toolbar press is the person's edit, as a
   * typed mark pair is. The block is drawn again from the model, which puts a
   * collapsed caret where the mark began; what was selected is put back, so the
   * next control acts on the same words.
   */
  const apply = (held: Reach, mark: string, value: string | true) => {
    const range = resolve(held)
    if (range === null || range.end <= range.start) return false
    try {
      options.session.batch(`composer:mark:${range.block}`, (tx) => {
        tx.setMark(
          range.block,
          range.start,
          range.end,
          mark,
          value,
          mark === 'link' ? 'none' : 'after',
        )
      })
    } catch {
      return false
    }
    selectText(range.element, range.start, range.end)
    return true
  }

  const refresh = () => {
    // While the address field is open it owns the page: the text's own selection
    // is gone, and the range being edited is the one held in the draft.
    if (editing !== null) return
    if (options.open?.() === false) {
      hide()
      return
    }
    const element = blockAt(holder)
    const block = element?.dataset.blockId
    const offsets = element === null ? null : caretOffsets(element)
    if (
      element === null ||
      block === undefined ||
      offsets === null ||
      offsets.start >= offsets.end
    ) {
      hide()
      return
    }
    const start = options.session.captureCursor(block, offsets.start)
    const end = options.session.captureCursor(block, offsets.end)
    const held: Reach = { block, element, start, end }
    reach = held
    toolbar.root.hidden = false
    place(toolbar.root, boxOf(held))
  }

  /** The address a link already over the range states, as the field starts. */
  const addressOf = (range: Offsets): string => {
    for (const mark of marksOf(options.session.doc, range.block)) {
      if (mark.name !== 'link') continue
      if (mark.start >= range.end || mark.end <= range.start) continue
      const href = linkHref(mark.value)
      if (href !== undefined) return href
    }
    return ''
  }

  const openAddress = (held: Reach) => {
    const range = resolve(held)
    address.field.value = range === null ? '' : addressOf(range)
    address.error.hidden = true
    address.error.removeAttribute('role')
    delete address.root.dataset.invalid
    address.root.setAttribute('role', 'dialog')
    address.root.hidden = false
    place(address.root, boxOf(held))
    editing = held
    toolbar.root.hidden = true
    // The button the press landed on keeps the selection; the field takes the
    // keyboard next, so the address can be typed straight away.
    address.field.focus()
    address.field.select()
  }

  const closeAddress = (keepSelection: boolean) => {
    const held = editing
    editing = null
    address.root.hidden = true
    address.root.removeAttribute('role')
    address.error.hidden = true
    address.error.removeAttribute('role')
    delete address.root.dataset.invalid
    if (held === null) return
    if (keepSelection) {
      const range = resolve(held)
      if (range !== null) selectText(range.element, range.start, range.end)
    }
    refresh()
  }

  const press = (item: string) => {
    if (reach === null) return
    if (item === 'link') {
      openAddress(reach)
      return
    }
    apply(reach, item, true)
    // The words are still selected: the toolbar stays over them, with the mark
    // that was just applied now part of the text.
    refresh()
  }

  const onToolbarDown = (event: Event) => {
    // A press on a control must not take the selection the control acts on.
    event.preventDefault()
  }

  const onToolbarClick = (event: Event) => {
    const target = event.target as Element | null
    const item = target?.closest<HTMLElement>('[data-toolbar-item]')
    const key = item?.dataset.toolbarItem
    if (key === undefined) return
    event.preventDefault()
    press(key)
  }

  const onFieldKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeAddress(true)
      return
    }
    if (event.key !== 'Enter') return
    // The composer's form sends on Enter. An address is not the message: the key
    // states the link and nothing else.
    event.preventDefault()
    event.stopPropagation()
    const href = linkAddress(address.field.value)
    if (href === undefined) {
      address.root.dataset.invalid = 'true'
      address.error.setAttribute('role', 'alert')
      address.error.hidden = false
      address.field.focus()
      return
    }
    const held = editing
    editing = null
    address.root.hidden = true
    address.root.removeAttribute('role')
    address.error.hidden = true
    address.error.removeAttribute('role')
    delete address.root.dataset.invalid
    if (held !== null) apply(held, 'link', href)
    refresh()
  }

  const onDocumentDown = (event: Event) => {
    const target = event.target as Node | null
    if (target === null) return
    if (toolbar.root.contains(target) || address.root.contains(target)) return
    if (editing !== null) closeAddress(false)
    if (!holder.contains(target)) hide()
  }

  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null
    if (
      next !== null &&
      (holder.contains(next) ||
        toolbar.root.contains(next) ||
        address.root.contains(next))
    )
      return
    if (editing !== null) closeAddress(false)
    hide()
  }

  /** Stand the layer where the range is now: its text, or the page under it. */
  const reposition = () => {
    const held = editing ?? reach
    if (held === null) return
    const layer = editing === null ? toolbar.root : address.root
    if (layer.hidden) return
    place(layer, boxOf(held))
  }

  // A selection is stated by the browser, by a pointer gesture and by the keys;
  // a scroll moves the box the layer stands on without moving the range.
  owner.addEventListener('selectionchange', refresh)
  owner.addEventListener('mousedown', onDocumentDown, true)
  owner.addEventListener('scroll', reposition, true)
  holder.addEventListener('mouseup', refresh)
  holder.addEventListener('keyup', refresh)
  holder.addEventListener('focusout', onFocusOut)
  toolbar.root.addEventListener('mousedown', onToolbarDown)
  toolbar.root.addEventListener('click', onToolbarClick)
  address.field.addEventListener('keydown', onFieldKeyDown)

  return () => {
    owner.removeEventListener('selectionchange', refresh)
    owner.removeEventListener('mousedown', onDocumentDown, true)
    owner.removeEventListener('scroll', reposition, true)
    holder.removeEventListener('mouseup', refresh)
    holder.removeEventListener('keyup', refresh)
    holder.removeEventListener('focusout', onFocusOut)
    toolbar.root.remove()
    address.root.remove()
  }
}

/** The toolbar: one button per mark a message carries, in the roster's order. */
function buildToolbar(
  owner: Document,
  marks: readonly SelectionMark[],
): { root: HTMLDivElement } {
  const root = owner.createElement('div')
  root.className = 'composer-selection'
  // Where the layer stands is behaviour, not skin: it is placed at the
  // selection's own box, in the viewport, by `place`.
  root.style.position = 'fixed'
  root.setAttribute('role', 'toolbar')
  root.setAttribute('aria-label', 'Format selection')
  root.hidden = true
  for (const mark of marks) {
    const button = owner.createElement('button')
    button.type = 'button'
    button.className = 'composer-selection__item'
    button.dataset.toolbarItem = mark.key
    button.setAttribute('aria-label', mark.title)
    button.title = mark.title
    const glyph = GLYPHS[mark.key]
    if (glyph !== undefined) button.textContent = glyph
    else button.innerHTML = LINK_GLYPH
    root.append(button)
  }
  return { root }
}

/** The link address: one field, and the reason an address was refused. */
function buildAddress(owner: Document): {
  root: HTMLDivElement
  field: HTMLInputElement
  error: HTMLParagraphElement
} {
  const root = owner.createElement('div')
  root.className = 'composer-link'
  root.style.position = 'fixed'
  root.setAttribute('aria-label', 'Link address')
  root.hidden = true
  const field = owner.createElement('input')
  field.type = 'text'
  field.className = 'composer-link__address'
  field.setAttribute('aria-label', 'Link address')
  field.placeholder = 'Paste or type a link'
  field.autocomplete = 'off'
  field.spellcheck = false
  const error = owner.createElement('p')
  error.className = 'composer-link__error'
  error.textContent = 'A link is an http, https or mailto address.'
  error.hidden = true
  root.append(field, error)
  return { root, field, error }
}

/** The block a selection is in, when it is inside one of the composer's own. */
function blockAt(holder: HTMLElement): HTMLElement | null {
  const selection = holder.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const start = blockOf(holder, range.startContainer)
  if (start === null || start !== blockOf(holder, range.endContainer))
    return null
  // A code block edits in its own view, and the mark operation addresses the
  // block's text: a selection inside one is the code's, not the composer's.
  return start.dataset.kind === 'code' ? null : start
}

function blockOf(holder: HTMLElement, node: Node): HTMLElement | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement
  const block = element?.closest<HTMLElement>('[data-block-id]') ?? null
  return block !== null && holder.contains(block) ? block : null
}

/**
 * Select `start`..`end` of an element's text.
 *
 * `setCaretOffset` places a caret; a range that is being acted on by a second
 * control has to stay a range, so that the words the next press belongs to are
 * still the selected ones.
 */
function selectText(element: HTMLElement, start: number, end: number): void {
  const owner = element.ownerDocument
  const selection = owner.getSelection()
  const from = pointAt(element, start)
  const to = pointAt(element, end)
  if (selection === null || from === null || to === null) return
  const range = owner.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  element.focus()
  selection.removeAllRanges()
  selection.addRange(range)
}

/** The text node and offset a UTF-16 position in an element falls on. */
function pointAt(
  element: HTMLElement,
  at: number,
): { node: Text; offset: number } | null {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  let seen = 0
  let node = walker.nextNode() as Text | null
  while (node !== null) {
    const length = node.data.length
    if (at <= seen + length) return { node, offset: at - seen }
    seen += length
    node = walker.nextNode() as Text | null
  }
  return null
}
