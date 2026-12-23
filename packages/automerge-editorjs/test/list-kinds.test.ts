// List and checklist on the page: items are the lines of the block's text (`theorem-doc-session`
// `blocks.rs`), a checklist's flags sit in its `checked` attribute. Rendered as one
// `<li>` per line in the mounted Editor.js, edited, ticked, drawn from remote changes and undone.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { fromItems, itemsHtml } from '../src/html.ts'
import { blockView, checkedFlags, loadPage, marksOf } from '../src/page.ts'
import { editorBlock } from '../src/projection.ts'
import { CHECKLIST_STYLE_ID, ChecklistTool, ensureChecklistStyle } from '../src/tools.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)
const open = (actor = 'person') => new PageSession(loadPage(bytes, actor))
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mount(session: PageSession) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  return { holder, binding: mounted }
}

const listOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`) as HTMLElement
const items = (holder: HTMLElement, id: string) => [...listOf(holder, id).querySelectorAll('li')]
const box = (holder: HTMLElement, id: string, index: number) =>
  items(holder, id)[index]?.querySelector<HTMLElement>('.page-check') as HTMLElement

/** A page with a list (a bold mark on its second item) and a checklist whose second item is ticked. */
function seeded() {
  const author = open('author')
  author.createBlock('l', { kind: 'list', text: 'first\nsecond bold', attrs: { style: 'unordered' } }, null, {
    at: 'after',
    block: 'a',
  })
  author.setMark('l', 13, 17, 'bold', true, 'after')
  author.createBlock('t', { kind: 'checklist', text: 'buy milk\ncall bob' }, null, { at: 'after', block: 'l' })
  author.setChecked('t', [false, true])
  const session = open()
  session.importRemote(author.save())
  return session
}

describe('markup', () => {
  test('lines become items with their marks, and read back as the same text, marks and flags', () => {
    const marks = [
      { name: 'bold', value: true as const, start: 13, end: 17 },
      { name: 'italic', value: true as const, start: 2, end: 8 },
    ]
    const holder = document.createElement('ul')
    holder.innerHTML = itemsHtml('first\nsecond bold', marks, [false, true])
    expect(holder.querySelectorAll('li').length).toBe(2)
    const parsed = fromItems(holder, true)
    expect(parsed.text).toBe('first\nsecond bold')
    expect(parsed.flags).toEqual([false, true])
    expect(parsed.canonical).toBe(true)
    // The italic ran across the line break: it reads back as one span over it.
    expect(parsed.marks.map((m) => [m.name, m.start, m.end])).toEqual([
      ['bold', 13, 17],
      ['italic', 2, 8],
    ])
  })

  test('an empty line is an item; content outside items is a line of its own and not canonical', () => {
    const holder = document.createElement('ul')
    holder.innerHTML = itemsHtml('a\n\nb', [], null)
    expect(fromItems(holder, false).text).toBe('a\n\nb')
    holder.insertAdjacentHTML('beforeend', '<div>stray</div>')
    const parsed = fromItems(holder, false)
    expect(parsed.text).toBe('a\n\nb\nstray')
    expect(parsed.canonical).toBe(false)
  })

  test('a list that carries a stored items attribute is drawn read-only', () => {
    const view = { id: 'l', kind: 'list', text: '', attrs: { items: ['x'], style: 'unordered' } } as never
    expect(editorBlock(view, []).type).toBe('pageUnknown')
    const lines = { id: 'l', kind: 'list', text: 'x', attrs: { style: 'ordered' } } as never
    expect(editorBlock(lines, [])).toMatchObject({ type: 'pageList', data: { style: 'ordered', html: '<li>x</li>' } })
  })
})

describe('setChecked', () => {
  test('writes only the flags that changed, is one undo step, and undo keeps a flag another origin set', () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    session.setChecked('t', [true, true])
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, true])
    // The agent ticks nothing new but unticks the second item, which this step did not touch.
    const since = agent.heads()
    agent.setChecked('t', [false, false])
    session.importRemote(agent.exportSince(since))
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, false])
    expect(session.undo()).toBe(true)
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([false, false])
    expect(session.redo()).toBe(true)
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, false])
  })

  test('a flag written untracked is on the page and sent, but is no step to undo, and keeps the redo stack', () => {
    const session = seeded()
    const since = session.heads()
    session.setChecked('t', [true, true])
    expect(session.undo()).toBe(true)
    expect(session.canRedo).toBe(true)
    session.untracked(() => session.setChecked('t', [true, false]))
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, false])
    expect(session.exportSince(since).length).toBeGreaterThan(0)
    expect(session.canUndo).toBe(false)
    expect(session.canRedo).toBe(true)
  })

  test('two peers ticking different items both keep their tick', () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const mine = session.heads()
    const theirs = agent.heads()
    session.setChecked('t', [true, true])
    agent.setChecked('t', [false, false])
    agent.setChecked('t', [false, true])
    session.importRemote(agent.exportSince(theirs))
    agent.importRemote(session.exportSince(mine))
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, true])
    expect(checkedFlags(blockView(agent.doc, 't'))).toEqual([true, true])
  })

  test('only a checklist carries flags', () => {
    const session = seeded()
    expect(() => session.setChecked('l', [true])).toThrow()
  })
})

describe('mounted binding', () => {
  test('renders a list with its marks and style, and a checklist with its boxes', async () => {
    const session = seeded()
    const { holder } = await mount(session)
    const list = listOf(holder, 'l')
    expect(list.tagName).toBe('UL')
    expect(list.dataset.style).toBe('unordered')
    expect(items(holder, 'l').map((li) => li.innerHTML)).toEqual(['first', 'second <b>bold</b>'])
    expect(items(holder, 't').map((li) => li.textContent)).toEqual(['buy milk', 'call bob'])
    expect([0, 1].map((i) => box(holder, 't', i).getAttribute('aria-checked'))).toEqual(['false', 'true'])
  })

  test('a new item, an edited item and a mark in the DOM land as lines and marks', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const list = listOf(holder, 'l')
    list.innerHTML = '<li>first <i>edited</i></li><li>second <b>bold</b></li><li>third</li>'
    binding.flush()
    expect(blockView(session.doc, 'l').text).toBe('first edited\nsecond bold\nthird')
    expect(marksOf(session.doc, 'l').map((m) => [m.name, m.start, m.end])).toEqual([
      ['bold', 20, 24],
      ['italic', 6, 12],
    ])
  })

  test('clicking a box writes the flag at once; Ctrl+Z unticks it', async () => {
    const session = seeded()
    const { holder } = await mount(session)
    box(holder, 't', 0).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([true, true])
    holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await settle()
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([false, true])
    expect(box(holder, 't', 0).getAttribute('aria-checked')).toBe('false')
  })

  test('an item a browser split off without its box reads unchecked and is drawn with one', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    // What Enter at the end of a ticked item can leave: a copy of its attributes, no box.
    listOf(holder, 't').insertAdjacentHTML('beforeend', '<li data-checked="true">new task</li>')
    binding.flush()
    expect(blockView(session.doc, 't').text).toBe('buy milk\ncall bob\nnew task')
    expect(checkedFlags(blockView(session.doc, 't'))).toEqual([false, true, false])
    expect(box(holder, 't', 2)?.getAttribute('aria-checked')).toBe('false')
  })

  test('a remote item edit, tick and style change are drawn', async () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const { holder } = await mount(session)
    const since = agent.heads()
    agent.insertText('t', 0, 'agent: ')
    agent.setChecked('t', [true, true])
    agent.setAttrs('l', { style: 'ordered' }, caps)
    session.importRemote(agent.exportSince(since))
    await settle()
    expect(items(holder, 't')[0]?.textContent).toBe('agent: buy milk')
    expect(box(holder, 't', 0).getAttribute('aria-checked')).toBe('true')
    expect(listOf(holder, 'l').tagName).toBe('OL')
  })

  test('a remote edit keeps the caret on the same text in a later item', async () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const { holder } = await mount(session)
    const second = items(holder, 'l')[1] as HTMLElement
    const range = document.createRange()
    range.setStart(second.firstChild as Node, 'sec'.length)
    range.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const since = agent.heads()
    agent.insertText('l', 0, 'zero\n')
    session.importRemote(agent.exportSince(since))
    await settle()
    const caret = document.getSelection()?.getRangeAt(0)
    expect(caret?.startContainer.parentElement?.closest('li')?.textContent).toBe('second bold')
    expect(caret?.startContainer.nodeValue?.slice(0, caret.startOffset)).toBe('sec')
  })

  test('a paragraph converts to a checklist and back as one undo step each', async () => {
    const session = open()
    const { holder } = await mount(session)
    session.changeKind('c', 'checklist', caps)
    await settle()
    expect(holder.querySelector('.ce-block[data-id="c"] .page-checklist')).not.toBeNull()
    expect(blockView(session.doc, 'c').kind).toBe('checklist')
    holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await settle()
    expect(blockView(session.doc, 'c').kind).toBe('paragraph')
    expect(holder.querySelector('.ce-block[data-id="c"] .page-checklist')).toBeNull()
  })

  test('a list the person makes with the list tool is created as a list', async () => {
    const session = open()
    const { holder, binding } = await mount(session)
    const at = holder.querySelectorAll('.ce-block').length
    binding.editor.blocks.insert('pageChecklist', {}, undefined, at, false, false, 'nt')
    binding.flush()
    expect(blockView(session.doc, 'nt')).toMatchObject({ kind: 'checklist', text: '' })
  })
})

describe('the checklist box without host styles', () => {
  test('a checklist adds one default stylesheet that sizes the box and marks a ticked one', () => {
    document.getElementById(CHECKLIST_STYLE_ID)?.remove()
    new ChecklistTool({ data: {} })
    new ChecklistTool({ data: {} })
    ensureChecklistStyle(document)
    const styles = document.querySelectorAll(`#${CHECKLIST_STYLE_ID}`)
    expect(styles.length).toBe(1)
    const css = styles[0]?.textContent ?? ''
    // The box is an empty span; without a size it is invisible and cannot be pressed in a browser.
    expect(css).toContain(':where(.page-checklist .page-check){display:inline-block')
    expect(css).toContain('width:1em;height:1em')
    // The mark outranks Editor.js's blank in an empty editable (a zero-specificity rule lost to it), and a
    // host can change it with a property.
    expect(css).toContain('.page-checklist .page-check[aria-checked="true"][aria-checked]::after{content:var(--page-check-mark,"\\2713")')
  })

  test('the mark is drawn by the stylesheet, so a ticked item reads back with its text alone', () => {
    const holder = document.createElement('ul')
    holder.innerHTML = itemsHtml('done', [], [true])
    const parsed = fromItems(holder, true)
    expect(parsed.text).toBe('done')
    expect(parsed.flags).toEqual([true])
  })
})
