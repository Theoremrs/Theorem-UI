// Editor.js answers Enter, Backspace, Delete and Tab for its "current block", which it learns from a
// selectionchange listener it debounces by 180 ms: typing faster than that keeps the listener from ever
// running, and a key that finds no (or the wrong) current block falls through to the browser, which puts a
// paragraph or a line break into the block behind the page's back. The binding names the block the caret is
// in as the current one, synchronously, before any of those keys reaches Editor.js.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage, promptIdle } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { loadPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mount() {
  const session = new PageSession(loadPage(bytes, 'person'))
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  return { session, holder, binding: mounted }
}

const indexOf = (binding: PageBinding, id: string) => {
  const { blocks } = binding.editor
  for (let index = 0; index < blocks.getBlocksCount(); index += 1) {
    if (blocks.getBlockByIndex(index)?.id === id) return index
  }
  return -1
}

/** The caret in block `id` (the end of its text), set the way a person's typing leaves it: no event follows. */
function caretIn(holder: HTMLElement, id: string): HTMLElement {
  const editable = holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)
  if (editable === null) throw new Error(`no editable in ${id}`)
  const range = document.createRange()
  range.selectNodeContents(editable)
  range.collapse(false)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
  return editable
}

/** Editor.js still names block `id` as the current one, with the caret already elsewhere. */
function staleCurrent(binding: PageBinding, id: string, holder: HTMLElement, caretId: string): HTMLElement {
  binding.editor.caret?.setToBlock(indexOf(binding, id))
  return caretIn(holder, caretId)
}

describe('the current block, before a structural key', () => {
  for (const [name, init] of [
    ['Enter', { key: 'Enter', keyCode: 13 }],
    ['Shift+Enter', { key: 'Enter', keyCode: 13, shiftKey: true }],
    ['Backspace', { key: 'Backspace', keyCode: 8 }],
    ['Delete', { key: 'Delete', keyCode: 46 }],
    ['Tab', { key: 'Tab', keyCode: 9 }],
  ] as const) {
    test(`${name} reaches Editor.js with the block the caret is in as its current block`, async () => {
      const { holder, binding } = await mount()
      const editable = staleCurrent(binding, 'a', holder, 'c')
      expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(indexOf(binding, 'a'))
      // A listener on the editable runs after the binding's capture listener and before Editor.js's own.
      let seen = -2
      editable.addEventListener('keydown', () => {
        seen = binding.editor.blocks.getCurrentBlockIndex()
      })
      editable.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }))
      expect(seen).toBe(indexOf(binding, 'c'))
    })
  }

  test('the caret is where it was after the current block is named', async () => {
    const { holder, binding } = await mount()
    const editable = staleCurrent(binding, 'a', holder, 'c')
    // Shift+Enter is not taken by Editor.js, so the caret is only what the binding left it.
    editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, shiftKey: true, bubbles: true, cancelable: true }))
    const range = document.getSelection()?.getRangeAt(0)
    expect(range !== undefined && editable.contains(range.startContainer)).toBe(true)
  })

  test('a key that is not structural leaves the current block alone', async () => {
    const { holder, binding } = await mount()
    const editable = staleCurrent(binding, 'a', holder, 'c')
    editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', keyCode: 88, bubbles: true, cancelable: true }))
    expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(indexOf(binding, 'a'))
  })

  test('a key during an IME composition leaves the selection and the current block alone', async () => {
    const { holder, binding } = await mount()
    const editable = staleCurrent(binding, 'a', holder, 'c')
    editable.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }),
    )
    expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(indexOf(binding, 'a'))
  })
})

describe('a paragraph the browser would make on its own', () => {
  test('an insertParagraph becomes the Enter key, with the caret\'s block current; what Editor.js takes the browser does not make', async () => {
    const { holder, binding } = await mount()
    const editable = staleCurrent(binding, 'a', holder, 'c')
    const keys: Array<{ key: string; current: number }> = []
    editable.addEventListener('keydown', (event) => {
      keys.push({ key: event.key, current: binding.editor.blocks.getCurrentBlockIndex() })
      event.preventDefault() // what Editor.js does when it splits the block
    })
    const beforeInput = new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true })
    editable.dispatchEvent(beforeInput)
    expect(keys).toEqual([{ key: 'Enter', current: indexOf(binding, 'c') }])
    expect(beforeInput.defaultPrevented).toBe(true)
  })

  test('an insertParagraph nobody takes is left to the browser, whose line the page reads', async () => {
    const { binding } = await mount()
    // A block Editor.js has only just made has no key listeners yet (it binds them a moment later).
    const made = binding.editor.blocks.insert('paragraph', { text: 'new' }, undefined, 0, false, false, 'fresh')
    const editable = made.holder.querySelector<HTMLElement>('[contenteditable="true"]')
    if (editable === null) throw new Error('no editable')
    const beforeInput = new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true })
    editable.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(false)
  })

  test('an insertParagraph outside every block is left alone', async () => {
    const { holder } = await mount()
    const outside = document.createElement('div')
    outside.contentEditable = 'true'
    holder.append(outside)
    const beforeInput = new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true })
    outside.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(false)
  })

  test('a line break the person asked for with Shift+Enter is left to the browser, which the page reads', async () => {
    const { holder, binding } = await mount()
    const editable = staleCurrent(binding, 'a', holder, 'c')
    const beforeInput = new InputEvent('beforeinput', { inputType: 'insertLineBreak', bubbles: true, cancelable: true })
    editable.dispatchEvent(beforeInput)
    expect(beforeInput.defaultPrevented).toBe(false)
  })
})

describe("Editor.js's idle work while a page is mounted", () => {
  // Editor.js binds a new block's keys from requestIdleCallback: a block made by Enter has no Enter of its
  // own until the browser is idle, which typing never lets it be.
  test('runs before the next task, and only while a page is mounted', async () => {
    const before = window.requestIdleCallback
    const { binding } = await mount()
    expect(window.requestIdleCallback).not.toBe(before)
    let ran = false
    window.requestIdleCallback(() => {
      ran = true
    })
    expect(ran).toBe(false)
    await Promise.resolve()
    expect(ran).toBe(true)
    binding.destroy()
    mounted = undefined
    expect(window.requestIdleCallback).toBe(before)
  })

  test('is given back only when the last of several pages is gone', () => {
    const before = window.requestIdleCallback
    const first = promptIdle(window)
    const second = promptIdle(window)
    first()
    first()
    expect(window.requestIdleCallback).not.toBe(before)
    second()
    expect(window.requestIdleCallback).toBe(before)
  })

  test('is not hurried for an editor that is still starting: what that one leaves for idle needs it built', async () => {
    await mount()
    let early = false
    const Starting = function (this: unknown, options: ConstructorParameters<EditorFactory>[0]) {
      window.requestIdleCallback(() => {
        early = true
      })
      return new EditorJS(options as never)
    } as unknown as EditorFactory
    const holder = document.createElement('div')
    document.body.append(holder)
    const second = mountPage({ session: new PageSession(loadPage(bytes, 'second')), holder, EditorJS: Starting })
    await Promise.resolve()
    expect(early).toBe(false)
    const binding = await second
    binding.destroy()
  })

  test('a block Editor.js makes has its own keys at once', async () => {
    const { holder, binding } = await mount()
    const made = binding.editor.blocks.insert('paragraph', { text: 'new' }, undefined, 0, false, false, 'fresh')
    await Promise.resolve()
    const editable = made.holder.querySelector<HTMLElement>('[contenteditable="true"]')
    if (editable === null) throw new Error('no editable')
    const range = document.createRange()
    range.selectNodeContents(editable)
    range.collapse(false)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const keyDown = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
    editable.dispatchEvent(keyDown)
    expect(keyDown.defaultPrevented).toBe(true)
    expect(holder.querySelectorAll('.ce-block').length).toBeGreaterThan(1)
  })
})
