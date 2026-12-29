// Kind conversion, attribute writes, restore and redo by origin on the one page writer, against the real
// block registration the native route serves (captured by @theorem/document-engine).
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { PageEditError, pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import * as A from '@automerge/automerge'
import { blockView, createBlock, createPage, loadPage, marksOf, outline, setMark } from '../src/page.ts'
import { DeferredPage, projectPage, type DeferredPageState } from '../src/projection.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)
const open = (actor = 'person') => new PageSession(loadPage(bytes, actor))
const text = (session: PageSession, id: string) => blockView(session.doc, id).text
const marks = (session: PageSession, id: string) =>
  marksOf(session.doc, id).map((m) => [m.name, text(session, id).slice(m.start, m.end)])

const code = (fn: () => unknown): string => {
  try {
    fn()
  } catch (error) {
    if (error instanceof PageEditError) return error.code
    throw error
  }
  throw new Error('expected a refusal')
}

describe('capabilities from the registration', () => {
  test('editable kinds, conversions, marks and fields come from the registration and this binding', () => {
    const paragraph = caps.kinds.get('paragraph')!
    expect(paragraph.editable).toBe(true)
    expect(caps.kinds.get('embed')?.editable).toBe(false)
    expect(paragraph.conversions.find((c) => c.to === 'heading')).toEqual({
      to: 'heading',
      keepsMarks: true,
      toEditable: true,
    })
    expect(paragraph.conversions.find((c) => c.to === 'code')?.keepsMarks).toBe(false)
    expect(caps.kinds.get('divider')?.conversions).toEqual([])
    expect(paragraph.marks.map((m) => m.key)).toContain('bold')
    expect(caps.kinds.get('heading')?.fields).toEqual([
      { name: 'level', class: 'editable', value: 'integer', required: true },
    ])
  })
})

describe('changeKind and setAttrs', () => {
  test('paragraph -> heading needs a level; it converts, undoes and redoes as one step each', () => {
    const session = open()
    expect(code(() => session.changeKind('a', 'heading', caps))).toBe('field_required')
    session.insertText('a', 0, 'X')
    session.changeKind('a', 'heading', caps, { level: 3 })
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'heading', attrs: { level: 3 } })
    expect(session.undo()).toBe(true)
    // Only the conversion is undone: the typing before it is its own step.
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'paragraph', attrs: {} })
    expect(text(session, 'a').startsWith('X')).toBe(true)
    expect(session.redo()).toBe(true)
    expect(blockView(session.doc, 'a')).toMatchObject({ kind: 'heading', attrs: { level: 3 } })
    session.undo()
    expect(blockView(session.doc, 'a').kind).toBe('paragraph')
  })

  test('refusals are named: unregistered kind, undeclared conversion, undeclared field, wrong type', () => {
    const session = open()
    expect(code(() => session.changeKind('a', 'poem', caps))).toBe('kind_unregistered')
    expect(code(() => session.changeKind('a', 'divider', caps))).toBe('conversion_not_allowed')
    expect(code(() => session.changeKind('a', 'heading', caps, { level: 2, colour: 'red' }))).toBe(
      'field_not_editable',
    )
    expect(code(() => session.changeKind('a', 'heading', caps, { level: 'two' }))).toBe('field_type')
    expect(blockView(session.doc, 'a').kind).toBe('paragraph')
    expect(session.canUndo).toBe(false)
  })

  test('a literal target clears the marks; undo puts them back, redo clears them again', () => {
    const session = open()
    expect(marks(session, 'b')).toEqual([['bold', 'world']])
    session.changeKind('b', 'code', caps)
    expect(blockView(session.doc, 'b').kind).toBe('code')
    expect(marks(session, 'b')).toEqual([])
    session.undo()
    expect(blockView(session.doc, 'b').kind).toBe('paragraph')
    expect(marks(session, 'b')).toEqual([['bold', 'world']])
    session.redo()
    expect(marks(session, 'b')).toEqual([])
  })

  test('a heading level is an attribute write, one undo step; undo leaves a level another origin set', () => {
    const session = open()
    session.changeKind('a', 'heading', caps, { level: 2 })
    session.setAttrs('a', { level: 4 }, caps)
    expect(blockView(session.doc, 'a').attrs.level).toBe(4)
    expect(code(() => session.setAttrs('a', { style: 'ordered' }, caps))).toBe('field_not_editable')
    // An agent sets the level after the person did: the person's undo does not override it.
    const agent = new PageSession(loadPage(session.save(), 'agent'))
    const before = agent.heads()
    agent.setAttrs('a', { level: 5 }, caps)
    session.importRemote(agent.exportSince(before))
    session.undo()
    expect(blockView(session.doc, 'a').attrs.level).toBe(5)
  })
})

describe('restore and redo by origin', () => {
  test('restoreBlock brings back a block another origin trashed; undo parks it again', () => {
    const session = open()
    const agent = open('agent')
    const before = agent.heads()
    agent.trashBlock('a')
    session.importRemote(agent.exportSince(before))
    expect(outline(session.doc).ordered.map(([id]) => id)).not.toContain('a')
    session.restoreBlock('a')
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('a')
    session.undo()
    expect(outline(session.doc).ordered.map(([id]) => id)).not.toContain('a')
    session.redo()
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('a')
  })

  test("redo re-does the person's text and never touches an agent's", () => {
    const session = open()
    const agent = open('agent')
    session.insertText('a', 0, 'mine ')
    session.closeGroup()
    const before = agent.heads()
    agent.insertText('a', agent.doc.blocks.a!.richText.length, ' theirs')
    session.importRemote(agent.exportSince(before))
    session.undo()
    expect(text(session, 'a')).toBe('alpha! theirs')
    session.redo()
    expect(text(session, 'a')).toBe('mine alpha! theirs')
    session.undo()
    expect(text(session, 'a')).toBe('alpha! theirs')
  })

  test('deletes, marks, creates, trashes and moves redo; a new edit empties the redo stack', () => {
    const session = open()
    session.deleteText('a', 0, 5)
    session.closeGroup()
    session.setMark('c', 0, 3, 'italic', true, 'after')
    session.closeGroup()
    session.createBlock('n', { kind: 'paragraph', text: 'new' }, null, { at: 'first' })
    session.closeGroup()
    session.moveBlock('c', null, { at: 'first' })
    session.closeGroup()
    session.trashBlock('h')
    const done = JSON.stringify(outline(session.doc)) + text(session, 'a') + JSON.stringify(marks(session, 'c'))
    for (let i = 0; i < 5; i += 1) session.undo()
    expect(text(session, 'a')).toBe('alpha!')
    expect(session.canRedo).toBe(true)
    for (let i = 0; i < 5; i += 1) expect(session.redo()).toBe(true)
    expect(JSON.stringify(outline(session.doc)) + text(session, 'a') + JSON.stringify(marks(session, 'c'))).toBe(done)
    expect(session.redo()).toBe(false)
    session.undo()
    session.insertText('a', 0, 'Z')
    expect(session.canRedo).toBe(false)
  })

  test('redo is announced with its own origin, so a view draws it', () => {
    const session = open()
    const origins: string[] = []
    session.onChange((change) => origins.push(change.origin))
    session.insertText('a', 0, 'Q')
    session.undo()
    session.redo()
    expect(origins).toEqual(['local', 'undo', 'redo'])
  })
})

describe('pasted runs: undo and redo carry the run through the block text diff', () => {
  const sync = (from: PageSession, to: PageSession, edit: () => void) => {
    const before = from.heads()
    edit()
    to.importRemote(from.exportSince(before))
  }

  test('a paste undoes and redoes as one run, with emoji counted in UTF-16 code units', () => {
    const session = open()
    const was = text(session, 'a')
    const paste = '🙂 pasted '.repeat(50)
    session.insertText('a', 1, paste)
    session.closeGroup()
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe(was)
    expect(session.redo()).toBe(true)
    expect(text(session, 'a')).toBe(was.slice(0, 1) + paste + was.slice(1))
  })

  test('an agent edit inside the pasted run: undo removes only the paste and keeps the agent text', () => {
    const session = open()
    const agent = open('agent')
    const was = text(session, 'a')
    const paste = 'x'.repeat(40)
    session.insertText('a', 0, paste)
    session.closeGroup()
    agent.importRemote(session.exportSince(agent.heads()))
    // The agent replaces one pasted x with its own x, and types inside the run.
    sync(agent, session, () => {
      agent.deleteText('a', 10, 1)
      agent.insertText('a', 10, 'x')
      agent.insertText('a', 20, 'AGENT')
    })
    expect(text(session, 'a')).toBe('x'.repeat(20) + 'AGENT' + 'x'.repeat(20) + was)
    expect(session.undo()).toBe(true)
    // Exactly the agent's characters remain: its own x and its word, nothing of the paste.
    expect(text(session, 'a')).toBe('x' + 'AGENT' + was)
  })

  test('an agent edit inside a pasted run of emoji: undo removes each emoji whole and nothing of the agent', () => {
    const was = text(open(), 'a')
    for (const paste of ['🙂x🙂x🙂', '🙂x'.repeat(20)]) {
      // Short (resolved unit by unit) and long (checked once, then resolved because the agent typed inside).
      const session = open()
      const agent = open('agent')
      session.insertText('a', 0, paste)
      session.closeGroup()
      agent.importRemote(session.exportSince(agent.heads()))
      sync(agent, session, () => agent.insertText('a', 3, 'AG'))
      expect(text(session, 'a')).toBe('🙂xAG' + paste.slice(3) + was)
      expect(session.undo()).toBe(true)
      expect(text(session, 'a')).toBe('AG' + was)
    }
  })

  // Automerge 3.5 snaps a mark end inside a surrogate pair to the whole character; this guards that reading.
  test('a mark ending on an emoji undoes and redoes over the whole emoji', () => {
    const session = open()
    const bold = () => marks(session, 'a').filter(([name]) => name === 'bold')
    const agent = open('agent')
    session.insertText('a', 0, 'b🙂 ')
    session.closeGroup()
    agent.importRemote(session.exportSince(agent.heads()))
    session.setMark('a', 0, 3, 'bold', true, 'after')
    session.closeGroup()
    // Touched since: an agent types at the end, so the step is resolved by its cursors.
    sync(agent, session, () => agent.insertText('a', agent.doc.blocks.a!.richText.length, '!'))
    expect(bold()).toEqual([['bold', 'b🙂']])
    expect(session.undo()).toBe(true)
    expect(bold()).toEqual([])
    expect(session.redo()).toBe(true)
    expect(bold()).toEqual([['bold', 'b🙂']])
  })

  test('an agent deletion across the paste boundary and an insertion inside it: undo removes what is left of the paste', () => {
    const session = open()
    const agent = open('agent')
    const was = text(session, 'a')
    const paste = 'p'.repeat(25) + '🙂'.repeat(10) + 'q'.repeat(25)
    session.insertText('a', was.length, paste)
    session.closeGroup()
    agent.importRemote(session.exportSince(agent.heads()))
    sync(agent, session, () => {
      agent.deleteText('a', was.length - 2, 5) // two of the block's units and three of the paste's
      agent.insertText('a', was.length + 20, 'Q') // inside the emoji run's neighbourhood, between pasted units
      agent.deleteText('a', was.length + 30, 4) // two pasted emoji
    })
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe(was.slice(0, -2) + 'Q')
  })

  test('a deleted run with an emoji redoes exactly, also after an agent edit elsewhere in the block', () => {
    const session = open()
    const agent = open('agent')
    const run = 'b🙂c'.repeat(10) // 40 code units: a long run
    session.insertText('a', 0, 'a' + run + 'd')
    session.closeGroup()
    agent.importRemote(session.exportSince(agent.heads()))
    const was = text(session, 'a')
    session.deleteText('a', 1, run.length)
    session.closeGroup()
    expect(session.undo()).toBe(true)
    expect(text(session, 'a')).toBe(was)
    // Untouched since the undo: the redo deletes the run by index.
    expect(session.redo()).toBe(true)
    expect(text(session, 'a')).toBe('ad' + was.slice(run.length + 2))
    expect(session.undo()).toBe(true)
    // Touched since the undo: the redo resolves each restored code unit.
    sync(agent, session, () => agent.insertText('a', agent.doc.blocks.a!.richText.length, '!'))
    expect(session.redo()).toBe(true)
    expect(text(session, 'a')).toBe('ad' + was.slice(run.length + 2) + '!')
  })
})

describe('in the mounted binding', () => {
  let mounted: PageBinding | undefined
  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
    document.body.innerHTML = ''
  })

  test("a controller's kind change is drawn, and Ctrl+Shift+Z redoes after Ctrl+Z", async () => {
    const session = open()
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
    session.changeKind('a', 'heading', caps, { level: 3 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(holder.querySelector('.ce-block[data-id="a"] h3')).not.toBeNull()
    const key = (shiftKey: boolean) =>
      holder.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey, bubbles: true }))
    key(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(blockView(session.doc, 'a').kind).toBe('paragraph')
    expect(holder.querySelector('.ce-block[data-id="a"] h3')).toBeNull()
    key(true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(blockView(session.doc, 'a').kind).toBe('heading')
    expect(holder.querySelector('.ce-block[data-id="a"] h3')).not.toBeNull()
  })
})

describe('split and join through the binding', () => {
  let mounted: PageBinding | undefined
  afterEach(() => {
    mounted?.destroy()
    mounted = undefined
    document.body.innerHTML = ''
  })

  // What Editor.js does on Enter mid-paragraph (truncate, insert the tail as a new block) and on Backspace
  // at a block's start (append to the block before, remove this one), driven through its Blocks API.
  test('a split and a join are session writes, each one undo step, and nothing bypasses the writer', async () => {
    const session = open()
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
    const editor = mounted.editor
    const writes: string[] = []
    session.onChange((change) => writes.push(change.origin))
    const content = (id: string) =>
      holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] [contenteditable="true"]`) as HTMLElement
    const index = (id: string) => outline(session.doc).ordered.findIndex(([visible]) => visible === id)
    const before = session.save()

    content('a').innerHTML = '<a href="https://example.test/a">alp</a>'
    editor.blocks.insert('paragraph', { text: 'ha!' }, undefined, index('a') + 1, false, false, 'tail')
    await new Promise((resolve) => setTimeout(resolve, 50))
    mounted.flush()
    expect(text(session, 'a')).toBe('alp')
    expect(text(session, 'tail')).toBe('ha!')
    expect(outline(session.doc).ordered.map(([id]) => id).indexOf('tail')).toBe(index('a') + 1)
    expect(writes.length).toBeGreaterThan(0)
    expect(writes.every((origin) => origin === 'local')).toBe(true)
    session.undo()
    expect(text(session, 'a')).toBe('alpha!')
    expect(outline(session.doc).ordered.map(([id]) => id)).not.toContain('tail')
    session.redo()
    expect(text(session, 'tail')).toBe('ha!')
    expect(text(session, 'a')).toBe('alp')

    session.closeGroup()
    await new Promise((resolve) => setTimeout(resolve, 50))
    content('a').innerHTML = '<a href="https://example.test/a">alp</a>ha!'
    editor.blocks.delete(editorIndex(editor, 'tail'))
    // Flushed at once, inside Editor.js's 400 ms batch window, as an undo right after a join is.
    mounted.flush()
    expect(text(session, 'a')).toBe('alpha!')
    expect(outline(session.doc).ordered.map(([id]) => id)).not.toContain('tail')
    // The joined block is trashed, never removed: its record stays in the page.
    expect(session.doc.blocks.tail).toBeDefined()
    session.undo()
    expect(text(session, 'a')).toBe('alp')
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('tail')
    // The removal event Editor.js batched arrives after the undo and must not trash the block again.
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(outline(session.doc).ordered.map(([id]) => id)).toContain('tail')
    expect(text(session, 'a')).toBe('alp')
    expect(before.length).toBeGreaterThan(0)
  })
})

function editorIndex(editor: PageBinding['editor'], id: string): number {
  for (let i = 0; i < editor.blocks.getBlocksCount(); i += 1) {
    if (editor.blocks.getBlockByIndex(i)?.id === id) return i
  }
  throw new Error(`${id} is not in the editor`)
}

describe('deferred page state', () => {
  test('a controller sees page_hydrating, then the hydrated revision, then each new revision', () => {
    const page = new DeferredPage(projectPage(loadPage(bytes, 'reader')))
    const seen: DeferredPageState[] = []
    page.subscribe((state) => seen.push(state))
    expect(seen[0]).toEqual({ phase: 'projected', revision: page.projection.cursor, refusal: 'page_hydrating' })
    page.hydrate(bytes, 'person')
    expect(seen[1]).toMatchObject({ phase: 'hydrated', revision: page.projection.cursor, refusal: null })
    page.session.insertText('a', 0, '!')
    expect(seen.at(-1)?.revision).not.toBe(page.projection.cursor)
  })
})

describe('setText', () => {
  const page = (body: string) => {
    const doc = A.change(createPage('seed'), (draft) => {
      createBlock(draft, 'b', { kind: 'paragraph', text: body }, null, { at: 'last' })
      setMark(draft, 'b', 0, 2, 'bold', true, 'after')
    })
    return new PageSession(doc)
  }

  test('writes only the stretch that differs, so a mark on the rest stays and a no-change writes nothing', () => {
    const session = page('aa table zz')
    expect(session.setText('b', 'aa board zz')).toBe(true)
    expect(text(session, 'b')).toBe('aa board zz')
    expect(marksOf(session.doc, 'b')).toContainEqual({ name: 'bold', value: true, start: 0, end: 2 })
    const heads = session.heads()
    expect(session.setText('b', 'aa board zz')).toBe(false)
    expect(session.heads()).toEqual(heads)
  })

  test('an emoji that differs only in its second half is replaced whole, never left half written', () => {
    const session = page('Ship it 🚀 now')
    session.setText('b', 'Ship it 👍 now')
    expect(text(session, 'b')).toBe('Ship it 👍 now')
    session.setText('b', 'a😁b')
    session.setText('b', 'a😀b')
    expect(text(session, 'b')).toBe('a😀b')
  })
})
