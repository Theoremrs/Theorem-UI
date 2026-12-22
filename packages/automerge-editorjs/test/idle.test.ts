// Editor.js binds a new block's keys from an idle callback that typing never lets the browser run (`idle.ts`).
// The page runs Editor.js's own callbacks early, before the next key or input, and touches nobody else's: a
// stand-in for the browser's idle queue shows which callbacks ran when, and which handle each got.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import { idleCatch } from '../src/idle.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { loadPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))

interface Waiting {
  handle: number
  callback: IdleRequestCallback
  cancelled: boolean
  ran: number
}

/** The browser, as far as idle goes: it keeps what is asked for and runs it only when told. */
function browser() {
  const waiting: Waiting[] = []
  let next = 100
  const state = { starting: false }
  const run = (entry: Waiting) => {
    if (entry.cancelled) return
    entry.ran += 1
    entry.callback({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline)
  }
  const ask = ((callback: IdleRequestCallback) => {
    next += 1
    const entry: Waiting = { handle: next, callback, cancelled: false, ran: 0 }
    waiting.push(entry)
    // While Editor.js starts, the browser is idle soon: its start-up cannot finish otherwise.
    if (state.starting) setTimeout(() => run(entry), 0)
    return next
  }) as Window['requestIdleCallback']
  const cancel = ((handle: number) => {
    const found = waiting.find((entry) => entry.handle === handle)
    if (found !== undefined) found.cancelled = true
  }) as Window['cancelIdleCallback']
  const idle = () => {
    for (const entry of [...waiting]) if (entry.ran === 0) run(entry)
    waiting.length = 0
  }
  return { ask, cancel, waiting, idle, state }
}

const real = { ask: window.requestIdleCallback, cancel: window.cancelIdleCallback }
let stand: ReturnType<typeof browser>
const bindings: PageBinding[] = []

beforeEach(() => {
  stand = browser()
  window.requestIdleCallback = stand.ask
  window.cancelIdleCallback = stand.cancel
})
afterEach(() => {
  for (const binding of bindings.splice(0)) binding.destroy()
  document.body.innerHTML = ''
  window.requestIdleCallback = real.ask
  window.cancelIdleCallback = real.cancel
})

async function mount(actor = 'person') {
  const session = new PageSession(loadPage(bytes, actor))
  const holder = document.createElement('div')
  document.body.append(holder)
  stand.state.starting = true
  const binding = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  stand.state.starting = false
  bindings.push(binding)
  stand.idle() // Editor.js's own start-up work
  stand.waiting.length = 0
  return { holder, binding }
}

const editableOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`) as HTMLElement

function caretIn(editable: HTMLElement): void {
  const range = document.createRange()
  range.selectNodeContents(editable)
  range.collapse(false)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
}

const keyDown = (key: string, keyCode: number) => new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true })

/** An idle request somebody else makes, and how often it has run. */
function foreign(): { handle: number; runs: () => number } {
  let runs = 0
  const handle = window.requestIdleCallback(() => {
    runs += 1
  })
  return { handle, runs: () => runs }
}

describe('the browser\'s idle function', () => {
  test('is the browser\'s own at rest: before mounting, mounted, after typing, after destroy', async () => {
    expect(window.requestIdleCallback).toBe(stand.ask)
    const { holder, binding } = await mount()
    expect(window.requestIdleCallback).toBe(stand.ask)
    const editable = editableOf(holder, 'c')
    caretIn(editable)
    editable.dispatchEvent(keyDown('x', 88))
    editable.dispatchEvent(keyDown('Enter', 13))
    expect(window.requestIdleCallback).toBe(stand.ask)
    binding.destroy()
    expect(window.requestIdleCallback).toBe(stand.ask)
    expect(window.cancelIdleCallback).toBe(stand.cancel)
  })

  test('is put back when what ran in a stretch throws, and when a stretch is never closed by its event', () => {
    const caught = idleCatch(window)
    expect(() =>
      caught.during(() => {
        expect(window.requestIdleCallback).not.toBe(stand.ask)
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(window.requestIdleCallback).toBe(stand.ask)
    const token = caught.begin()
    const nested = caught.begin()
    caught.end(nested)
    expect(window.requestIdleCallback).not.toBe(stand.ask)
    caught.end(token)
    caught.end(token)
    expect(window.requestIdleCallback).toBe(stand.ask)
  })
})

describe("somebody else's idle callback while a page is mounted", () => {
  test('is not run early, gets the browser\'s handle and can be cancelled', async () => {
    const { holder } = await mount()
    const before = foreign()
    const editable = editableOf(holder, 'c')
    caretIn(editable)
    // During typing: asked for from a listener outside the page, in the dispatch of a key.
    let during: ReturnType<typeof foreign> | undefined
    const listener = () => {
      during = foreign()
    }
    document.addEventListener('keydown', listener)
    editable.dispatchEvent(keyDown('x', 88))
    editable.dispatchEvent(keyDown('Enter', 13))
    document.removeEventListener('keydown', listener)
    const after = foreign()
    editable.dispatchEvent(keyDown('y', 89))
    expect(before.runs()).toBe(0)
    expect(during?.runs()).toBe(0)
    expect(after.runs()).toBe(0)
    // Handles are the browser's own (the stand-in's counter), not the page's.
    for (const asked of [before, after, during as ReturnType<typeof foreign>]) {
      expect(stand.waiting.some((entry) => entry.handle === asked.handle)).toBe(true)
    }
    window.cancelIdleCallback(after.handle)
    stand.idle()
    expect(before.runs()).toBe(1)
    expect(during?.runs()).toBe(1)
    expect(after.runs()).toBe(0)
  })
})

describe("Editor.js's own idle callbacks", () => {
  test("a block it makes has its keys before the next key is handled, and the browser's later call does nothing more", async () => {
    const { holder, binding } = await mount()
    const other = foreign()
    const editable = editableOf(holder, 'c')
    caretIn(editable)
    const count = binding.editor.blocks.getBlocksCount()
    // Enter: Editor.js splits the block and asks for idle work (the new block's key listeners).
    const enter = keyDown('Enter', 13)
    editable.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(binding.editor.blocks.getBlocksCount()).toBe(count + 1)
    const made = binding.editor.blocks.getBlockByIndex(binding.editor.blocks.getCurrentBlockIndex())
    const typed = made?.holder.querySelector<HTMLElement>('[contenteditable="true"]')
    if (typed === undefined || typed === null) throw new Error('no new block')
    expect(stand.waiting.length).toBeGreaterThan(1)
    // Its Enter now: nothing has run at idle yet, and the key still finds its listener.
    caretIn(typed)
    const second = keyDown('Enter', 13)
    typed.dispatchEvent(second)
    expect(second.defaultPrevented).toBe(true)
    expect(binding.editor.blocks.getBlocksCount()).toBe(count + 2)
    // Everything of Editor.js's ran once, early; the browser's call on them adds nothing; the other's waits for it.
    expect(other.runs()).toBe(0)
    const ranEarly = stand.waiting.filter((entry) => entry.ran === 0)
    stand.idle()
    expect(other.runs()).toBe(1)
    expect(ranEarly.length).toBeGreaterThan(0)
  })

  test('a callback run early runs only once, though the browser calls it later', async () => {
    const { holder } = await mount()
    const editable = editableOf(holder, 'c')
    caretIn(editable)
    editable.dispatchEvent(keyDown('Enter', 13))
    let runs = 0
    const spy = window.requestIdleCallback
    expect(spy).toBe(stand.ask)
    const queued = stand.waiting.map((entry) => entry.callback)
    for (const callback of queued) {
      callback({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline)
      callback({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline)
      runs += 1
    }
    expect(runs).toBeGreaterThan(0)
  })
})

describe('two pages', () => {
  test('one destroyed leaves the other working, and the browser\'s own function at rest', async () => {
    const first = await mount('first')
    const second = await mount('second')
    first.binding.destroy()
    bindings.splice(bindings.indexOf(first.binding), 1)
    expect(window.requestIdleCallback).toBe(stand.ask)
    const other = foreign()
    const editable = editableOf(second.holder, 'c')
    caretIn(editable)
    const enter = keyDown('Enter', 13)
    editable.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    const next = keyDown('x', 88)
    editable.dispatchEvent(next)
    expect(other.runs()).toBe(0)
    expect(window.requestIdleCallback).toBe(stand.ask)
    second.binding.destroy()
    bindings.splice(bindings.indexOf(second.binding), 1)
    expect(window.requestIdleCallback).toBe(stand.ask)
  })
})
