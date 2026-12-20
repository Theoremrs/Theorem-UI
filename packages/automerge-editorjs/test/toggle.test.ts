// The toggle on the page: its summary is the block's text (with marks), its children are its body, and
// whether it is open is the viewer's. A closed toggle's body is out of the view and never trashed; a block
// put under an open toggle joins its body; the page never holds open or closed.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, MountPageOptions, PageBinding } from '../src/binding.ts'
import { blockView, loadPage, marksOf, outline } from '../src/page.ts'
import { editorBlock } from '../src/projection.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import { PageSession } from '../src/session.ts'
import { TOGGLE_STYLE_ID, toolFor } from '../src/tools.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const open = (actor = 'person') => new PageSession(loadPage(bytes, actor))

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mount(session: PageSession, options: Partial<MountPageOptions> = {}) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory, ...options })
  return { holder, binding: mounted }
}

const shown = (holder: HTMLElement) =>
  [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((element) => element.dataset.id)
const blockOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"]`) as HTMLElement
const summaryOf = (holder: HTMLElement, id: string) =>
  blockOf(holder, id).querySelector<HTMLElement>('.page-toggle__summary') as HTMLElement
const buttonOf = (holder: HTMLElement, id: string) =>
  blockOf(holder, id).querySelector<HTMLElement>('.page-toggle__button') as HTMLElement

/** A toggle `t` (a bold mark in its summary) after block `a`, holding `t1` and `t1`'s child `t2`; then `z`. */
function seeded() {
  const author = open('author')
  author.createBlock('t', { kind: 'toggle', text: 'Details here' }, null, { at: 'after', block: 'a' })
  author.setMark('t', 0, 7, 'bold', true, 'after')
  author.createBlock('t1', { kind: 'paragraph', text: 'inside' }, 't', { at: 'first' })
  author.createBlock('t2', { kind: 'paragraph', text: 'deeper' }, 't1', { at: 'first' })
  author.createBlock('z', { kind: 'paragraph', text: 'after' }, null, { at: 'after', block: 't' })
  const session = open()
  session.importRemote(author.save())
  return session
}

/** The page's order without `t`'s body: what a view with `t` closed shows. */
const foldedOrder = (session: PageSession) =>
  outline(session.doc)
    .ordered.map(([id]) => id)
    .filter((id) => id !== 't1' && id !== 't2')

describe('toggle', () => {
  test('is a text kind: its own tool, its summary drawn with marks', () => {
    expect(toolFor('toggle')).toBe('pageToggle')
    const session = seeded()
    const block = editorBlock(blockView(session.doc, 't'), marksOf(session.doc, 't'))
    expect(block).toEqual({ id: 't', type: 'pageToggle', data: { text: '<b>Details</b> here' } })
  })

  test('starts closed: its body is out of the view, its summary is the editable text', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    expect(shown(holder)).toEqual(foldedOrder(session))
    expect(binding.isOpen('t')).toBe(false)
    expect(buttonOf(holder, 't').getAttribute('aria-expanded')).toBe('false')
    expect(summaryOf(holder, 't').innerHTML).toBe('<b>Details</b> here')
    expect(document.getElementById(TOGGLE_STYLE_ID)).not.toBeNull()
    // The button is beside the text: the caret API finds the summary.
    expect(binding.setCaret('t', 3)).toBe(true)
    expect(binding.caret()).toEqual({ block: 't', index: 3 })
  })

  test("the button opens and closes it in this view only, and the page's bytes do not change", async () => {
    const session = seeded()
    const toggles: Array<[string, boolean]> = []
    const { holder, binding } = await mount(session, { onToggle: (id, isOpen) => toggles.push([id, isOpen]) })
    const before = session.save()
    buttonOf(holder, 't').click()
    expect(binding.isOpen('t')).toBe(true)
    expect(shown(holder)).toEqual(outline(session.doc).ordered.map(([id]) => id))
    expect(blockOf(holder, 't2').dataset.depth).toBe('2')
    expect(buttonOf(holder, 't').getAttribute('aria-expanded')).toBe('true')
    buttonOf(holder, 't').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(binding.isOpen('t')).toBe(false)
    expect(shown(holder)).toEqual(foldedOrder(session))
    binding.flush()
    expect(toggles).toEqual([
      ['t', true],
      ['t', false],
    ])
    expect(session.save()).toEqual(before)
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('t2')
  })

  test('a closed body is never trashed, even by a flush that reads every block', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session, { openToggles: ['t'] })
    binding.setOpen('t', false)
    // Editor.js reports the removals the fold made: they are the view's, not the person's.
    await new Promise((resolve) => setTimeout(resolve, 500))
    binding.flush()
    const ordered = outline(session.doc).ordered.map(([id]) => id)
    expect(ordered).toContain('t1')
    expect(ordered).toContain('t2')
    expect(shown(holder)).toEqual(foldedOrder(session))
  })

  test('the summary is typed like any text; a remote edit to a closed body draws when it opens', async () => {
    const session = seeded()
    const agent = open('agent')
    agent.importRemote(session.save())
    const { holder, binding } = await mount(session)
    summaryOf(holder, 't').innerHTML = '<b>Details</b> here, more'
    binding.flush()
    expect(blockView(session.doc, 't').text).toBe('Details here, more')
    expect(marksOf(session.doc, 't').map((m) => [m.name, m.start, m.end])).toEqual([['bold', 0, 7]])
    agent.insertText('t2', 6, '!')
    session.importRemote(agent.save())
    expect(shown(holder)).toEqual(foldedOrder(session))
    binding.setOpen('t', true)
    expect(blockOf(holder, 't2').textContent).toContain('deeper!')
  })

  test('a block put right after an open toggle is its first child; after a closed one, its next sibling', async () => {
    const session = seeded()
    const { binding } = await mount(session, { openToggles: ['t'] })
    const at = outline(session.doc).ordered.findIndex(([id]) => id === 't') + 1
    binding.editor.blocks.insert('paragraph', { text: 'first inside' }, undefined, at, false, false, 'n1')
    binding.flush()
    expect(blockView(session.doc, 'n1').parent).toBe('t')
    expect(outline(session.doc).ordered.map(([id]) => id).slice(at - 1, at + 2)).toEqual(['t', 'n1', 't1'])
    binding.setOpen('t', false)
    binding.editor.blocks.insert('paragraph', { text: 'beside' }, undefined, at, false, false, 'n2')
    binding.flush()
    expect(blockView(session.doc, 'n2').parent).toBeNull()
    const ordered = outline(session.doc).ordered.map(([id]) => id)
    // After the toggle's whole body, before the next sibling.
    expect(ordered.indexOf('n2')).toBe(ordered.indexOf('z') - 1)
  })

  test("a block after a closed toggle is where the view shows it: editing it beside a new block moves nothing", async () => {
    const session = seeded()
    const { holder, binding } = await mount(session)
    const moved: string[] = []
    const move = session.moveBlock.bind(session)
    session.moveBlock = (id, parent, placement) => {
      moved.push(id)
      move(id, parent, placement)
    }
    const key = blockView(session.doc, 'z').orderKey
    const element = blockOf(holder, 'z').querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement
    element.textContent = 'after, edited'
    binding.editor.blocks.insert('paragraph', { text: 'last' }, undefined, shown(holder).length, false, false, 'n3')
    binding.flush()
    expect(blockView(session.doc, 'z').text).toBe('after, edited')
    expect(moved).toEqual([])
    expect(blockView(session.doc, 'z').orderKey).toBe(key)
    expect(blockView(session.doc, 'z').parent).toBeNull()
  })

  test('a toggle the person makes opens, so the next block is its body', async () => {
    const session = seeded()
    const { binding } = await mount(session)
    const at = outline(session.doc).ordered.findIndex(([id]) => id === 'z') + 1
    binding.editor.blocks.insert('pageToggle', { text: 'Mine' }, undefined, at, false, false, 'mt')
    binding.flush()
    expect(blockView(session.doc, 'mt').kind).toBe('toggle')
    expect(binding.isOpen('mt')).toBe(true)
    binding.editor.blocks.insert('paragraph', { text: 'body' }, undefined, at + 1, false, false, 'mb')
    binding.flush()
    expect(blockView(session.doc, 'mb').parent).toBe('mt')
  })

  test('a block turned into a toggle here opens, so its children stay in view', async () => {
    const session = seeded()
    session.createBlock('p', { kind: 'paragraph', text: 'parent' }, null, { at: 'after', block: 'z' })
    session.createBlock('pc', { kind: 'paragraph', text: 'child' }, 'p', { at: 'first' })
    const text = { textBearing: true, inlineTools: [], dataSchema: { fields: [] } }
    // Toggle is not registered yet on the server: a registration that declares it, as it will.
    const caps = pageCapabilities({
      blocks: [
        { kind: 'paragraph', ...text, conversion: [{ to: 'toggle' }] },
        { kind: 'toggle', ...text, conversion: [{ to: 'paragraph' }] },
      ],
    })
    const { holder, binding } = await mount(session)
    session.changeKind('p', 'toggle', caps)
    expect(blockOf(holder, 'p').querySelector('.page-toggle')).not.toBeNull()
    expect(binding.isOpen('p')).toBe(true)
    expect(shown(holder)).toContain('pc')
  })

  test('a closed toggle turned into another kind shows its children again', async () => {
    const session = seeded()
    const text = { textBearing: true, inlineTools: [], dataSchema: { fields: [] } }
    const caps = pageCapabilities({
      blocks: [
        { kind: 'paragraph', ...text, conversion: [{ to: 'toggle' }] },
        { kind: 'toggle', ...text, conversion: [{ to: 'paragraph' }] },
      ],
    })
    const { holder } = await mount(session)
    expect(shown(holder)).not.toContain('t1')
    session.changeKind('t', 'paragraph', caps)
    expect(shown(holder)).toEqual(outline(session.doc).ordered.map(([id]) => id))
  })

  test("is offered in Editor.js's toolbox only when the registration declares it", async () => {
    const text = { textBearing: true, inlineTools: [], dataSchema: { fields: [] }, conversion: [] }
    const offered = async (options: Partial<MountPageOptions>) => {
      const { binding } = await mount(open(), options)
      const tools = (binding.editor as unknown as { configuration: { tools: Record<string, { toolbox?: unknown }> } })
        .configuration.tools
      const result = { toggle: tools.pageToggle?.toolbox !== false, quote: tools.pageQuote?.toolbox !== false }
      mounted?.destroy()
      mounted = undefined
      return result
    }
    expect(await offered({})).toEqual({ toggle: false, quote: true })
    const declared = pageCapabilities({ blocks: [{ kind: 'toggle', ...text }] })
    expect(await offered({ capabilities: declared })).toEqual({ toggle: true, quote: false })
  })

  test('opens and closes in read-only mode too', async () => {
    const session = seeded()
    const { holder, binding } = await mount(session, { readOnly: true })
    const before = session.save()
    buttonOf(holder, 't').click()
    expect(binding.isOpen('t')).toBe(true)
    expect(shown(holder)).toEqual(outline(session.doc).ordered.map(([id]) => id))
    expect(session.save()).toEqual(before)
  })
})
