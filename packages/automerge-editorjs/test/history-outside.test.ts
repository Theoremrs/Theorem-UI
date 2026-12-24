// Undo and redo are the page's own steps, wherever the focus is. After an action in a menu the focus is on a
// button or nowhere; the browser then undoes what it typed in the contenteditable (its own stack, which the page
// knows nothing of), and the page took the browser's edit for the person's. Here the key and the browser's own
// history input are answered by the page, whatever has the focus, and the browser does nothing of its own.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bindings: PageBinding[] = []
afterEach(() => {
  while (bindings.length > 0) bindings.pop()?.destroy()
  document.body.innerHTML = ''
})

function seed(): PageSession {
  const s = new PageSession(createPage('seed'))
  for (const [id, text] of [['a', 'one'], ['b', 'two'], ['c', 'three']] as const) {
    s.createBlock(id, { kind: 'paragraph', text }, null, { at: 'last' })
  }
  s.closeGroup()
  return s
}

async function mount(session: PageSession) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const binding = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory, undoPauseMs: 0 })
  bindings.push(binding)
  return { holder, binding }
}

const editable = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)!
const key = (target: EventTarget, shift = false) => {
  const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}
const history = (target: EventTarget, inputType: 'historyUndo' | 'historyRedo') => {
  const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}
function typed(view: { holder: HTMLElement; binding: PageBinding }, id: string, text: string) {
  const element = editable(view.holder, id)
  element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  element.innerHTML = text
  view.binding.flush()
}

describe('undo and redo when the focus is not in the editor', () => {
  test('Ctrl+Z on a button (the focus a menu leaves behind) undoes the page step, and Ctrl+Shift+Z redoes it', async () => {
    const session = seed()
    const view = await mount(session)
    typed(view, 'c', 'three, typed')
    const button = document.createElement('button')
    document.body.append(button)
    expect(key(button).defaultPrevented).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('three')
    expect(key(button, true).defaultPrevented).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('three, typed')
  })

  test('Ctrl+Z with nothing focused (the body) is the page\'s too', async () => {
    const session = seed()
    const view = await mount(session)
    typed(view, 'c', 'three, typed')
    expect(key(document.body).defaultPrevented).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('three')
  })

  test('a text field outside the editor keeps its own undo', async () => {
    const session = seed()
    const view = await mount(session)
    typed(view, 'c', 'three, typed')
    const field = document.createElement('input')
    document.body.append(field)
    expect(key(field).defaultPrevented).toBe(false)
    expect(blockView(session.doc, 'c').text).toBe('three, typed')
  })

  test("the browser's own undo of what it typed is refused, and is the page's step instead", async () => {
    const session = seed()
    const view = await mount(session)
    typed(view, 'c', 'three, typed')
    const refused = history(editable(view.holder, 'c'), 'historyUndo')
    expect(refused.defaultPrevented).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('three')
    expect(history(editable(view.holder, 'c'), 'historyRedo').defaultPrevented).toBe(true)
    expect(blockView(session.doc, 'c').text).toBe('three, typed')
  })

  test('a page that was never touched is not undone from a button', async () => {
    const session = seed()
    await mount(session)
    const button = document.createElement('button')
    document.body.append(button)
    expect(key(button).defaultPrevented).toBe(false)
  })

  test('a closed editor answers nothing', async () => {
    const session = seed()
    const view = await mount(session)
    typed(view, 'c', 'three, typed')
    view.binding.destroy()
    bindings.splice(bindings.indexOf(view.binding), 1)
    const button = document.createElement('button')
    document.body.append(button)
    expect(key(button).defaultPrevented).toBe(false)
    expect(blockView(session.doc, 'c').text).toBe('three, typed')
  })
})
