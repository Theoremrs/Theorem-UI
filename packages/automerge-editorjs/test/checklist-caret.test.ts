// A checklist item's check box is not text, and belongs at the start of its item. Chromium puts the caret of
// an empty item before the box, so typed, pasted or dictated text lands before it: that text is the item's,
// and the box goes back to the front. Enter makes one item, and Backspace or Delete joins two.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { fromItems } from '../src/html.ts'
import { blockView, createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mountChecklist(text: string) {
  const session = new PageSession(createPage('person'))
  session.createBlock('list', { kind: 'checklist', text }, null, { at: 'last' })
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  const items = () => [...holder.querySelectorAll<HTMLElement>('.page-checklist li')]
  return { session, holder, binding: mounted, items }
}

function caretAt(node: Node, offset: number): void {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
}

const textOf = (item: HTMLElement) => item.textContent ?? ''

describe('the reader', () => {
  const html = (markup: string) => {
    const root = document.createElement('ul')
    root.innerHTML = markup
    return fromItems(root, true)
  }
  const box = (checked: boolean) => `<span class="page-check" contenteditable="false" role="checkbox" aria-checked="${checked}"></span>`

  test('text before the box is the item\'s, and its flag is the box\'s wherever the box is', () => {
    const read = html(`<li data-checked="true">abc${box(true)}<br></li><li>${box(false)}de</li>`)
    expect(read.text).toBe('abc\nde')
    expect(read.flags).toEqual([true, false])
  })

  test('text on both sides of the box is one item', () => {
    expect(html(`<li>ab${box(false)}cd</li>`).text).toBe('abcd')
  })
})

describe('the box goes back to the front of its item', () => {
  test('after text was typed before it, with the caret where it was in the text', async () => {
    const { items } = await mountChecklist('')
    const item = items()[0] as HTMLElement
    const box = item.querySelector('.page-check') as HTMLElement
    item.insertBefore(document.createTextNode('abc'), box)
    caretAt(item.firstChild as Node, 2)
    item.dispatchEvent(new InputEvent('input', { inputType: 'insertText', bubbles: true }))
    expect(item.firstChild).toBe(box)
    const range = document.getSelection()?.getRangeAt(0)
    expect(range?.startContainer.textContent).toBe('abc')
    expect(range?.startOffset).toBe(2)
  })

  test('before Enter at the start of an item, which then splits there', async () => {
    const { items } = await mountChecklist('abc')
    const item = items()[0] as HTMLElement
    caretAt(item, 0)
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
    const range = document.getSelection()?.getRangeAt(0)
    expect(range?.startContainer.nodeType).toBe(3)
  })
})

describe('Backspace and Delete join two items', () => {
  const press = (target: HTMLElement, key: string) => {
    const event = new KeyboardEvent('keydown', { key, keyCode: key === 'Backspace' ? 8 : 46, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  test('Backspace at the start of the second item: one item, the first one\'s box, the caret at the join', async () => {
    const { items, binding, session } = await mountChecklist('a\nb\nc')
    const second = items()[1] as HTMLElement
    caretAt(second.lastChild as Node, 0)
    const event = press(second, 'Backspace')
    expect(event.defaultPrevented).toBe(true)
    expect(items().map(textOf)).toEqual(['ab', 'c'])
    expect(items()[0]?.querySelectorAll('.page-check').length).toBe(1)
    const range = document.getSelection()?.getRangeAt(0)
    // The caret stands after the first item's own text, where the second's joined on.
    expect(range?.startContainer.textContent).toBe('a')
    expect(range?.startOffset).toBe(1)
    binding.flush()
    expect(blockView(session.doc, 'list').text).toBe('ab\nc')
  })

  test('Backspace at the start of the first item does nothing, and does not put the caret into the box', async () => {
    const { items } = await mountChecklist('a\nb')
    caretAt((items()[0] as HTMLElement).lastChild as Node, 0)
    const event = press(items()[0] as HTMLElement, 'Backspace')
    expect(items().map(textOf)).toEqual(['a', 'b'])
    expect(event.defaultPrevented).toBe(true)
    const range = document.getSelection()?.getRangeAt(0)
    expect(range?.startContainer.nodeType).toBe(3)
  })

  test('Delete at the end of an item joins the next one', async () => {
    const { items, binding, session } = await mountChecklist('a\nb\nc')
    const first = items()[0] as HTMLElement
    caretAt(first.querySelector('.page-check')?.nextSibling as Node, 1)
    press(first, 'Delete')
    expect(items().map(textOf)).toEqual(['ab', 'c'])
    binding.flush()
    expect(blockView(session.doc, 'list').text).toBe('ab\nc')
  })

  test('joining with an empty item keeps no stray break', async () => {
    const { items, binding, session } = await mountChecklist('a\n\nc')
    const empty = items()[1] as HTMLElement
    caretAt(empty, 0)
    press(empty, 'Backspace')
    binding.flush()
    expect(blockView(session.doc, 'list').text).toBe('a\nc')
  })
})

describe('the keyboard ticks a box', () => {
  test('Ctrl+Enter in an item flips its box and writes the flag; Enter alone does not', async () => {
    const { items, session, holder } = await mountChecklist('a\nb')
    const second = items()[1] as HTMLElement
    caretAt(second.lastChild as Node, 1)
    const event = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, ctrlKey: true, bubbles: true, cancelable: true })
    second.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(second.querySelector('.page-check')?.getAttribute('aria-checked')).toBe('true')
    expect(blockView(session.doc, 'list').attrs.checked).toEqual([false, true])
    expect(holder.querySelectorAll('.page-check[aria-checked="true"]').length).toBe(1)
  })
})

describe('the caret never rests before or inside a check box', () => {
  const where = () => {
    const range = document.getSelection()?.getRangeAt(0)
    return { node: range?.startContainer, offset: range?.startOffset, collapsed: range?.collapsed }
  }

  test('a caret before the box (Home, a click left of the text) is at the start of the text', async () => {
    const { items } = await mountChecklist('abc\ndef')
    const item = items()[1] as HTMLElement
    caretAt(item, 0)
    document.dispatchEvent(new Event('selectionchange'))
    const now = where()
    expect(now.node?.nodeType).toBe(3)
    expect(now.node?.textContent).toBe('def')
    expect(now.offset).toBe(0)
  })

  test('a caret after the box is at the start of the text too, so one press of the right arrow moves one character', async () => {
    const { items } = await mountChecklist('abc')
    const item = items()[0] as HTMLElement
    caretAt(item, 1)
    document.dispatchEvent(new Event('selectionchange'))
    expect(where().node?.textContent).toBe('abc')
    expect(where().offset).toBe(0)
  })

  test('a key asked before the selection event has moved the caret moves from the start of the text', async () => {
    const { items } = await mountChecklist('abc')
    const item = items()[0] as HTMLElement
    caretAt(item, 0)
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }))
    expect(where().node?.textContent).toBe('abc')
    expect(where().offset).toBe(0)
  })

  test('a caret inside the box goes to the start of the text; a caret in the text is left alone', async () => {
    const { items } = await mountChecklist('abc')
    const item = items()[0] as HTMLElement
    const box = item.querySelector('.page-check') as HTMLElement
    caretAt(box, 0)
    document.dispatchEvent(new Event('selectionchange'))
    expect(where().node?.textContent).toBe('abc')
    caretAt(item.lastChild as Node, 2)
    document.dispatchEvent(new Event('selectionchange'))
    expect(where().offset).toBe(2)
  })

  test('an empty item keeps its caret after the box', async () => {
    const { items } = await mountChecklist('')
    const item = items()[0] as HTMLElement
    caretAt(item, 0)
    document.dispatchEvent(new Event('selectionchange'))
    const now = where()
    expect(now.node).toBe(item)
    expect(now.offset).toBe(1)
  })

  test('the left arrow at the start of an item goes to the end of the item before it, and Shift extends the selection there', async () => {
    const { items } = await mountChecklist('abc\ndef')
    const second = items()[1] as HTMLElement
    caretAt(second.lastChild as Node, 0)
    const left = (shiftKey: boolean) =>
      second.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey, bubbles: true, cancelable: true }))
    expect(left(false)).toBe(false)
    expect(where().node?.textContent).toBe('abc')
    expect(where().offset).toBe(3)
    caretAt(second.lastChild as Node, 0)
    left(true)
    const selection = document.getSelection()
    expect(selection?.anchorNode?.textContent).toBe('def')
    expect(selection?.anchorOffset).toBe(0)
    expect(selection?.focusNode?.textContent).toBe('abc')
    expect(selection?.focusOffset).toBe(3)
  })

  test('the left arrow inside the text is the browser\'s', async () => {
    const { items } = await mountChecklist('abc\ndef')
    const second = items()[1] as HTMLElement
    caretAt(second.lastChild as Node, 2)
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    second.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
})
