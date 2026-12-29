// Quote, code, divider, list and checklist in the mounted binding, against the real block registration the native route
// serves: each renders from the page, a person's DOM edit lands as page text (and marks where the kind has
// them), a remote change is drawn, a block the person makes with the tool is created as that kind, and a
// controller's conversion is one undo step. Modelled on the heading coverage in binding/session-ops tests.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { fromElement, toHtml } from '../src/html.ts'
import { blockView, loadPage, marksOf, outline } from '../src/page.ts'
import { editorBlock } from '../src/projection.ts'
import { PageSession } from '../src/session.ts'
import { kindForTool, toolFor } from '../src/tools.ts'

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

const blockEl = (holder: HTMLElement, id: string) => holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"]`)
const contentOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)
const order = (holder: HTMLElement) => [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)

/** A session whose page holds one block of each new kind after `a`, written by another origin. */
function seeded() {
  const author = open('author')
  author.createBlock('q', { kind: 'quote', text: 'quoted words' }, null, { at: 'after', block: 'a' })
  author.setMark('q', 0, 6, 'bold', true, 'after')
  author.createBlock('k', { kind: 'code', text: 'let x = 1\nx + 1', attrs: { language: 'rust' } }, null, {
    at: 'after',
    block: 'q',
  })
  author.createBlock('d', { kind: 'divider' }, null, { at: 'after', block: 'k' })
  const session = open()
  session.importRemote(author.save())
  return session
}

describe('capabilities', () => {
  test('quote, code and divider are editable kinds; conversions to them say so', () => {
    for (const kind of ['quote', 'code', 'divider']) expect(caps.kinds.get(kind)?.editable).toBe(true)
    const paragraph = caps.kinds.get('paragraph')!
    expect(paragraph.conversions.find((c) => c.to === 'quote')).toEqual({ to: 'quote', keepsMarks: true, toEditable: true })
    expect(paragraph.conversions.find((c) => c.to === 'code')).toEqual({ to: 'code', keepsMarks: false, toEditable: true })
    expect(caps.kinds.get('code')?.marks).toEqual([])
    expect(caps.kinds.get('code')?.fields.find((f) => f.name === 'language')).toEqual({
      name: 'language',
      class: 'editable',
      value: 'text',
      required: false,
    })
    for (const kind of ['list', 'checklist']) expect(caps.kinds.get(kind)?.editable).toBe(true)
    // A registered kind with no tool here is shown, kept and not edited.
    expect(caps.kinds.get('embed')?.editable).toBe(false)
  })

  test('every tool maps back to its kind', () => {
    for (const kind of ['paragraph', 'heading', 'quote', 'code', 'divider', 'list', 'checklist']) {
      expect(kindForTool(toolFor(kind))).toBe(kind)
    }
  })
})

describe('projection', () => {
  test('code is drawn without marks and with its language; a divider has no data', () => {
    const view = { id: 'k', kind: 'code', text: 'a < b', attrs: { language: 'ts' } } as never
    expect(editorBlock(view, [{ name: 'bold', start: 0, end: 1, value: true }])).toEqual({
      id: 'k',
      type: 'pageCode',
      data: { text: 'a &lt; b', language: 'ts' },
    })
    expect(editorBlock({ id: 'd', kind: 'divider', text: '', attrs: {} } as never, [])).toEqual({
      id: 'd',
      type: 'pageDivider',
      data: {},
    })
  })

  test('text ending in a line break reads back with it', () => {
    for (const text of ['a\n', 'a\nb\n', '\n']) {
      const holder = document.createElement('pre')
      holder.innerHTML = toHtml(text, [])
      expect(fromElement(holder).text).toBe(text)
    }
    const marked = document.createElement('div')
    marked.innerHTML = toHtml('ab\n', [{ name: 'bold', start: 0, end: 3, value: true }])
    expect(fromElement(marked).text).toBe('ab\n')
  })
})

describe('mounted binding', () => {
  test('renders a quote with its marks, code with its language and line breaks, and a divider', async () => {
    const session = seeded()
    const { holder } = await mount(session)
    expect(order(holder)).toEqual(outline(session.doc).ordered.map(([id]) => id))
    expect(blockEl(holder, 'q')?.querySelector('blockquote')?.innerHTML).toBe('<b>quoted</b> words')
    const code = blockEl(holder, 'k')?.querySelector<HTMLElement>('pre')
    expect(code?.dataset.language).toBe('rust')
    expect(code?.innerHTML).toBe('let x = 1<br>x + 1')
    expect(blockEl(holder, 'd')?.querySelector('hr')).not.toBeNull()
    expect(contentOf(holder, 'd')).toBeNull()
  })

  test("a person's quote edit lands as text and marks", async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    ;(contentOf(holder, 'q') as HTMLElement).innerHTML = '<i>quoted</i> words, edited'
    binding.flush()
    expect(blockView(session.doc, 'q').text).toBe('quoted words, edited')
    expect(marksOf(session.doc, 'q').map((m) => [m.name, m.start, m.end])).toEqual([['italic', 0, 6]])
  })

  test("a person's code edit lands as literal text; markup in it is written as text and drawn away", async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'k') as HTMLElement
    element.innerHTML = 'let x = 2<br><b>x</b> * 2\n// done'
    binding.flush()
    expect(blockView(session.doc, 'k').text).toBe('let x = 2\nx * 2\n// done')
    expect(marksOf(session.doc, 'k')).toEqual([])
    expect(element.querySelector('b')).toBeNull()
    expect(fromElement(element).text).toBe('let x = 2\nx * 2\n// done')
  })

  test('Enter in code writes a line break in the block at the caret, not a new block', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'k') as HTMLElement
    // Caret after "let x = 1".
    const range = document.createRange()
    range.setStart(element.firstChild as Node, 'let x = 1'.length)
    range.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const before = order(holder)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    binding.flush()
    expect(order(holder)).toEqual(before)
    expect(blockView(session.doc, 'k').text).toBe('let x = 1\n\nx + 1')
  })

  test('a remote edit to code and a remote language change are drawn', async () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const { holder } = await mount(session)
    const since = agent.heads()
    agent.insertText('k', 0, '// agent\n')
    agent.setAttrs('k', { language: 'typescript' }, caps)
    session.importRemote(agent.exportSince(since))
    await settle()
    const code = contentOf(holder, 'k') as HTMLElement
    expect(code.dataset.language).toBe('typescript')
    expect(fromElement(code).text).toBe('// agent\nlet x = 1\nx + 1')
  })

  test('a block the person makes with the quote, code or divider tool is created as that kind', async () => {
    const session = open()
    const { holder, binding } = await mount(session)
    const at = outline(session.doc).ordered.length
    binding.editor.blocks.insert('pageQuote', { text: 'new quote' }, undefined, at, false, false, 'nq')
    binding.editor.blocks.insert('pageCode', { text: 'fn main() {}' }, undefined, at + 1, false, false, 'nc')
    binding.editor.blocks.insert('pageDivider', {}, undefined, at + 2, false, false, 'nd')
    binding.flush()
    expect(blockView(session.doc, 'nq')).toMatchObject({ kind: 'quote', text: 'new quote' })
    expect(blockView(session.doc, 'nc')).toMatchObject({ kind: 'code', text: 'fn main() {}' })
    expect(blockView(session.doc, 'nd')).toMatchObject({ kind: 'divider', text: '' })
    expect(order(holder).slice(-3)).toEqual(['nq', 'nc', 'nd'])
  })

  test('a divider the person removes is trashed, and undo brings it back', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const index = order(holder).indexOf('d')
    binding.editor.blocks.delete(index)
    binding.flush()
    expect(blockView(session.doc, 'd').trashed).toBe(true)
    expect(session.doc.blocks.d).toBeDefined()
    holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await settle()
    expect(blockView(session.doc, 'd').trashed).toBe(false)
    expect(blockEl(holder, 'd')?.querySelector('hr')).not.toBeNull()
  })

  test("a controller's conversion to code clears marks and draws a pre; undo restores the paragraph and its marks", async () => {
    const session = open()
    const { holder } = await mount(session)
    const marksBefore = marksOf(session.doc, 'b')
    expect(marksBefore.length).toBeGreaterThan(0)
    session.changeKind('b', 'code', caps, { language: 'text' })
    await settle()
    expect(marksOf(session.doc, 'b')).toEqual([])
    expect(blockEl(holder, 'b')?.querySelector('pre')?.dataset.language).toBe('text')
    holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    await settle()
    expect(blockView(session.doc, 'b').kind).toBe('paragraph')
    expect(marksOf(session.doc, 'b')).toEqual(marksBefore)
    expect(contentOf(holder, 'b')?.innerHTML).toContain('<b>world</b>')
  })

  test("a controller's conversion to quote keeps marks and is drawn as a blockquote", async () => {
    const session = open()
    const { holder } = await mount(session)
    session.changeKind('b', 'quote', caps)
    await settle()
    expect(blockEl(holder, 'b')?.querySelector('blockquote')?.innerHTML).toContain('<b>world</b>')
  })

  test('a remote edit to a code block the person is typing in, before Editor.js reports it, keeps both', async () => {
    const session = seeded()
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'k') as HTMLElement
    element.innerHTML = 'let x = 1<br>x + 1 // typed'
    expect(binding.hasPendingEdits()).toBe(true)
    const since = agent.heads()
    agent.insertText('k', 0, '// agent\n')
    session.importRemote(agent.exportSince(since))
    await settle()
    expect(blockView(session.doc, 'k').text).toBe('// agent\nlet x = 1\nx + 1 // typed')
    expect(fromElement(contentOf(holder, 'k') as HTMLElement).text).toBe('// agent\nlet x = 1\nx + 1 // typed')
  })
})
