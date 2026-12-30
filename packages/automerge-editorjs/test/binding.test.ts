// The binding mounted on a real Editor.js 2.31.7 in happy-dom: the page renders, a person's DOM edit lands
// in the page as text and marks, a remote edit patches the view in place, and Ctrl+Z is the page's undo by
// origin. The browser two-peer proof against a real server is scripts/e2e/automerge-editorjs.mjs.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, loadPage, marksOf, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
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

const contentOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`)

describe('mounted binding', () => {
  test('renders the page in reading order, nested blocks indented, unknown kinds kept read-only', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder } = await mount(session)
    const ids = [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)
    expect(ids).toEqual(outline(session.doc).ordered.map(([id]) => id))
    expect(holder.querySelector<HTMLElement>('.ce-block[data-id="c"]')?.dataset.depth).toBe('1')
    expect(contentOf(holder, 'b')?.innerHTML).toContain('<b>world</b>')
    expect(holder.querySelector('.ce-block[data-id="u"] .page-unknown-block')).not.toBeNull()
    expect(holder.querySelector('.ce-block[data-id="h"] h2')).not.toBeNull()
  })

  test("a person's DOM edit becomes page text and marks", async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'a') as HTMLElement
    element.innerHTML = '<a href="https://example.test/a">alpha</a>! <i>more</i>'
    binding.flush()
    expect(blockView(session.doc, 'a').text).toBe('alpha! more')
    expect(marksOf(session.doc, 'a').map((m) => [m.name, m.start, m.end])).toEqual([
      ['italic', 7, 11],
      ['link', 0, 5],
    ])
  })

  test('a remote edit patches the block in place and keeps the caret on the same text', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const agent = new PageSession(loadPage(bytes, 'agent'))
    const { holder } = await mount(session)
    const element = contentOf(holder, 'c') as HTMLElement
    // Caret after "chi".
    const range = document.createRange()
    range.setStart(element.firstChild as Node, 3)
    range.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    const since = agent.heads()
    agent.insertText('c', 0, 'agent: ')
    session.importRemote(agent.exportSince(since))
    expect(contentOf(holder, 'c')).toBe(element)
    expect(element.textContent).toBe('agent: child')
    const caret = document.getSelection()?.getRangeAt(0)
    expect(caret?.startContainer.nodeValue?.slice(0, caret.startOffset)).toBe('agent: chi')
  })

  test('remote structure: a block the agent creates appears, one it trashes leaves the view only', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const agent = new PageSession(loadPage(bytes, 'agent'))
    const { holder } = await mount(session)
    const since = agent.heads()
    agent.createBlock('agent-1', { kind: 'paragraph', text: 'from the agent' }, null, { at: 'first' })
    agent.trashBlock('a')
    session.importRemote(agent.exportSince(since))
    const ids = [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)
    expect(ids[0]).toBe('agent-1')
    expect(ids).not.toContain('a')
    expect(session.doc.blocks.a).toBeDefined()
  })

  test("Ctrl+Z undoes the person's edit and not the agent's", async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const agent = new PageSession(loadPage(bytes, 'agent'))
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'c') as HTMLElement
    element.textContent = 'child typed'
    binding.flush()
    const since = agent.heads()
    agent.insertText('c', 0, '» ')
    session.importRemote(agent.exportSince(since))
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    expect(blockView(session.doc, 'c').text).toBe('» child')
    expect(element.textContent).toBe('» child')
  })

  test('an explicit flush reads only the blocks the DOM showed changing, and undo keeps the last keystrokes', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder, binding } = await mount(session)
    const original = blockView(session.doc, 'a').text
    const element = contentOf(holder, 'a') as HTMLElement
    // Typed, and not yet reported by Editor.js (its batch is 400 ms): the undo's flush must still see it.
    element.textContent = `${original} typed`
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
    expect(blockView(session.doc, 'a').text).toBe(original)
    expect(element.textContent).toBe(original)
    expect(binding.flushStats()).toEqual({ incremental: 1, full: 0 })
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true }))
    expect(blockView(session.doc, 'a').text).toBe(`${original} typed`)
    expect(binding.flushStats()).toEqual({ incremental: 2, full: 0 })
  })

  test('the editor asking the page to be written now (editorcn-sync) is answered before it returns', async () => {
    // The controller deletes a typed `/heading` and asks its owner to take the empty line's place: the owner
    // reads the page, so what the line holds now must be in it.
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder } = await mount(session)
    const element = contentOf(holder, 'a') as HTMLElement
    element.textContent = ''
    expect(blockView(session.doc, 'a').text).not.toBe('')
    holder.dispatchEvent(new Event('editorcn-sync'))
    expect(blockView(session.doc, 'a').text).toBe('')
  })

  test('a block removed before Editor.js reports it is trashed by an explicit flush without a full read', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder, binding } = await mount(session)
    const ids = [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)
    binding.editor.blocks.delete(ids.indexOf('b'))
    binding.flush()
    expect(outline(session.doc).ordered.map(([id]) => id)).not.toContain('b')
    expect(session.doc.blocks.b).toBeDefined()
    expect(binding.flushStats()).toEqual({ incremental: 1, full: 0 })
  })

  test('a change the observer cannot place in a block makes the next explicit flush read every block, counted', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const { holder, binding } = await mount(session)
    const redactor = holder.querySelector('.codex-editor__redactor') as HTMLElement
    const stray = document.createElement('div')
    redactor.append(stray)
    binding.flush()
    expect(binding.flushStats()).toEqual({ incremental: 1, full: 0 })
    stray.textContent = 'not a block'
    const element = contentOf(holder, 'c') as HTMLElement
    element.textContent = 'child edited'
    binding.flush()
    expect(binding.flushStats()).toEqual({ incremental: 1, full: 1 })
    expect(blockView(session.doc, 'c').text).toBe('child edited')
    stray.remove()
  })

  test("a remote edit to a block the person is typing in, before Editor.js reports it, keeps both", async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const agent = new PageSession(loadPage(bytes, 'agent'))
    const { holder, binding } = await mount(session)
    const element = contentOf(holder, 'c') as HTMLElement
    element.textContent = 'child typed'
    expect(binding.hasPendingEdits()).toBe(true)
    const since = agent.heads()
    agent.insertText('c', 0, '» ')
    session.importRemote(agent.exportSince(since))
    expect(blockView(session.doc, 'c').text).toBe('» child typed')
    expect(contentOf(holder, 'c')?.textContent).toBe('» child typed')
    expect(binding.hasPendingEdits()).toBe(false)
    // Editor.js's own report arrives later and finds nothing to write.
    await new Promise((resolve) => setTimeout(resolve, 600))
    binding.flush()
    expect(blockView(session.doc, 'c').text).toBe('» child typed')
    // The typing is the person's and undoes alone; the agent's insert stays.
    expect(session.canUndo).toBe(true)
    session.undo()
    expect(blockView(session.doc, 'c').text).toBe('» child')
  })

  test('typing seen only by a hasPendingEdits() read is still saved when Editor.js never reports it', async () => {
    // Editor.js installs its own typing watcher on an untimed idle callback; on a busy page that callback
    // can be late, so the binding's observer is the only thing that sees the typing. Reading
    // hasPendingEdits() empties that observer, so the read must leave the save armed.
    let id = 1
    const idle = spyOn(window, 'requestIdleCallback').mockImplementation(
      (callback: IdleRequestCallback, options?: IdleRequestOptions) => {
        if (options?.timeout !== undefined) setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 5)
        return id++
      },
    )
    try {
      const session = new PageSession(loadPage(bytes, 'person'))
      const { holder, binding } = await mount(session)
      contentOf(holder, 'c')!.textContent = 'child typed'
      expect(binding.hasPendingEdits()).toBe(true)
      await new Promise((resolve) => setTimeout(resolve, 700))
      expect(blockView(session.doc, 'c').text).toBe('child typed')
      expect(binding.hasPendingEdits()).toBe(false)
    } finally {
      idle.mockRestore()
    }
  })
})
