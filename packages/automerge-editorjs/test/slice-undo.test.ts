// Undo belongs to where the edit was made. A view of part of the page (a card) undoes what it wrote and
// refuses, saying why, to undo what the pane or another card wrote; the pane, which shows everything,
// undoes any of it. Keyboard gestures over the real binding on Editor.js.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, createPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import type { PageSliceSpec } from '../src/slice.ts'

const bindings: PageBinding[] = []
afterEach(() => {
  while (bindings.length > 0) bindings.pop()?.destroy()
  document.body.innerHTML = ''
})

function seed(): PageSession {
  const s = new PageSession(createPage('seed'))
  const add = (id: string, kind: string, text: string, level?: number) =>
    s.createBlock(id, { kind, text, ...(level ? { attrs: { level } } : {}) }, null, { at: 'last' })
  add('intro', 'paragraph', 'Before')
  add('h1', 'heading', 'Setup', 2)
  add('p1', 'paragraph', 'one')
  add('h2', 'heading', 'Usage', 2)
  add('p3', 'paragraph', 'three')
  s.closeGroup()
  return s
}

async function mount(session: PageSession, slice?: PageSliceSpec) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const refusals: string[] = []
  const binding = await mountPage({
    session,
    holder,
    EditorJS: EditorJS as unknown as EditorFactory,
    undoPauseMs: 0,
    ...(slice !== undefined ? { slice } : {}),
    onRefuse: (reason) => refusals.push(reason),
  })
  bindings.push(binding)
  return { holder, binding, refusals }
}

const editable = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)!
const typeIn = (view: { holder: HTMLElement; binding: PageBinding }, id: string, text: string) => {
  editable(view.holder, id).innerHTML = text
  view.binding.flush()
}
const undoIn = (holder: HTMLElement, id: string, shift = false) =>
  editable(holder, id).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }),
  )
const section = { kind: 'section', headingBlockId: 'h1' } as const

describe('undo from a view of part of the page', () => {
  test('a card undoes what it wrote', async () => {
    const session = seed()
    const card = await mount(session, section)
    typeIn(card, 'p1', 'one, edited in the card')
    undoIn(card.holder, 'p1')
    expect(blockView(session.doc, 'p1').text).toBe('one')
    expect(card.refusals).toEqual([])
  })

  test('a card refuses to undo what the pane wrote, and says why', async () => {
    const session = seed()
    const pane = await mount(session)
    const card = await mount(session, section)
    typeIn(pane, 'intro', 'Before, edited in the pane')
    undoIn(card.holder, 'p1')
    expect(blockView(session.doc, 'intro').text).toBe('Before, edited in the pane')
    expect(card.refusals).toHaveLength(1)
    expect(card.refusals[0]).toContain('outside this view')
  })

  test('the pane undoes what a card wrote, since it shows all of it', async () => {
    const session = seed()
    const pane = await mount(session)
    const card = await mount(session, section)
    typeIn(card, 'p1', 'one, edited in the card')
    undoIn(pane.holder, 'intro')
    expect(blockView(session.doc, 'p1').text).toBe('one')
  })

  test('typing in a card then in the pane is two steps, so each is undone where it was made', async () => {
    const session = seed()
    const pane = await mount(session)
    const card = await mount(session, section)
    typeIn(card, 'p1', 'one, card')
    typeIn(pane, 'intro', 'Before, pane')
    undoIn(card.holder, 'p1')
    // The newest step is the pane's: the card leaves it, and its own older step.
    expect(blockView(session.doc, 'intro').text).toBe('Before, pane')
    expect(blockView(session.doc, 'p1').text).toBe('one, card')
    undoIn(pane.holder, 'intro')
    expect(blockView(session.doc, 'intro').text).toBe('Before')
    undoIn(card.holder, 'p1')
    expect(blockView(session.doc, 'p1').text).toBe('one')
  })

  test('a card closed and opened again undoes what the earlier one wrote', async () => {
    const session = seed()
    const first = await mount(session, section)
    typeIn(first, 'p1', 'one, edited')
    first.binding.destroy()
    bindings.splice(bindings.indexOf(first.binding), 1)
    const second = await mount(session, section)
    undoIn(second.holder, 'p1')
    expect(blockView(session.doc, 'p1').text).toBe('one')
  })
})
