// Regression tests for:
// 1. Mid-draw re-entrant `flush()` (triggered by Editor.js moving focus on block delete) must never commit
//    Editor.js's temporary replacement block into the page or add extra undo steps.
// 2. Holding undo/redo to the start and end of history after block-kind conversions must keep focus inside
//    the editor rather than dropping `document.activeElement` to `document.body`.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import registrationJson from '../../../src/lib/pages/registry/blocks-registration.json'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import { blockView, createPage, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const capabilities = pageCapabilities(registrationJson)

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

const live = (session: PageSession) =>
  outline(session.doc).ordered
    .filter(([id]) => !blockView(session.doc, id).trashed)
    .map(([id]) => ({ id, kind: blockView(session.doc, id).kind, text: blockView(session.doc, id).text }))

describe('draw re-entrancy and history focus preservation', () => {
  test('a blur-triggered flush during draw when replacing the only empty block leaves no phantom block and undoes in 1 step', async () => {
    const session = new PageSession(createPage('person'))
    session.createBlock('p0', { kind: 'paragraph', text: '' }, null, { at: 'last' })
    session.closeGroup()
    // Clear initial setup from undo stack by starting a fresh session over the saved bytes (just like opening a new note).
    const fresh = new PageSession(session.doc)

    const holder = document.createElement('div')
    document.body.append(holder)
    // Simulate NotePageEditor's `onBlurCapture={() => binding.flush()}` firing synchronously while draw() deletes blocks.
    holder.addEventListener('blur', () => mounted?.flush(), true)
    mounted = await mountPage({
      session: fresh,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      capabilities,
    })

    // Simulate Chromium's synchronous blur -> NotePageEditor `onBlurCapture={() => binding.flush()}`
    // firing inside Editor.js's `blocks.delete(0)` when deleting the focused sole block creates a replacement.
    const origDelete = mounted.editor.blocks.delete.bind(mounted.editor.blocks)
    mounted.editor.blocks.delete = (index?: number) => {
      origDelete(index)
      mounted?.flush()
    }

    // Focus the sole empty block (as clicking into a new note does).
    const firstEditable = holder.querySelector<HTMLElement>('[contenteditable="true"]')!
    firstEditable.focus()

    // Replace p0 with 3 pasted blocks in one batch (exact shape of pasteBlocks into a fresh note).
    fresh.batch('paste markdown', (s) => {
      s.createBlock('b1', { kind: 'paragraph', text: 'Alpha' }, null, { at: 'after', block: 'p0' })
      s.createBlock('b2', { kind: 'paragraph', text: 'Beta' }, null, { at: 'after', block: 'b1' })
      s.createBlock('b3', { kind: 'paragraph', text: 'Gamma' }, null, { at: 'after', block: 'b2' })
      s.trashBlock('p0')
    })

    // Even if a blur fired mid-draw, no extra empty block may have been committed.
    expect(live(fresh).map((b) => b.text)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(holder.querySelectorAll('.ce-block').length).toBe(3)

    // One undo restores the single empty block with no extra steps.
    expect(fresh.undo()).toBe(true)
    expect(live(fresh).map((b) => [b.id, b.text])).toEqual([['p0', '']])
    expect(fresh.canUndo).toBe(false)
  })

  for (const [kind, attrs] of [
    ['heading', { level: 1 }],
    ['list', { style: 'unordered' }],
    ['quote', {}],
    ['code', {}],
  ] as const) {
    test(`holding undo to start and redo to end after converting to ${kind} keeps focus inside the editor`, async () => {
      const base = new PageSession(createPage('person'))
      base.createBlock('p1', { kind: 'paragraph', text: '' }, null, { at: 'last' })
      const session = new PageSession(base.doc)

      const holder = document.createElement('div')
      document.body.append(holder)
      mounted = await mountPage({
        session,
        holder,
        EditorJS: EditorJS as unknown as EditorFactory,
        capabilities,
      })

      // Step 1: type three lines (one undo group, matching rapid typing in a fresh note).
      session.batch('type lines', (s) => {
        s.insertText('p1', 0, 'one')
        s.createBlock('p2', { kind: 'paragraph', text: 'two words' }, null, { at: 'after', block: 'p1' })
        s.createBlock('p3', { kind: 'paragraph', text: 'three' }, null, { at: 'after', block: 'p2' })
      })
      // Step 2: convert p2 to the target kind, with caret in p2.
      expect(mounted.setCaret('p2', 3)).toBe(true)
      session.changeKind('p2', kind, capabilities, { ...attrs })

      const dispatchHistory = (redo: boolean) => {
        const target = document.activeElement instanceof Element ? document.activeElement : document.body
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'z',
            metaKey: true,
            shiftKey: redo,
            bubbles: true,
            cancelable: true,
          }),
        )
      }

      const inEditor = () => {
        const active = document.activeElement
        return active instanceof HTMLElement && holder.contains(active) && active.isContentEditable
      }

      // Undo once (reverts kind conversion), then redo once, then hold undo to start, then hold redo to end.
      dispatchHistory(false)
      expect(inEditor()).toBe(true)

      dispatchHistory(true)
      expect(inEditor()).toBe(true)

      for (let i = 0; i < 5; i += 1) dispatchHistory(false)
      expect(live(session).map((b) => b.text)).toEqual([''])
      expect(inEditor()).toBe(true)

      for (let i = 0; i < 5; i += 1) dispatchHistory(true)
      expect(live(session).map((b) => [b.kind, b.text])).toEqual([
        ['paragraph', 'one'],
        [kind, 'two words'],
        ['paragraph', 'three'],
      ])
      expect(inEditor()).toBe(true)
    })
  }

  test('if a tool throws inside draw(), drawing resets in finally and subsequent edits still flush cleanly', async () => {
    const session = new PageSession(createPage('person'))
    session.createBlock('p1', { kind: 'paragraph', text: 'hello' }, null, { at: 'last' })
    session.closeGroup()

    let reported: unknown
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      capabilities,
      onError: (e) => {
        reported = e
      },
    })

    const origInsert = mounted.editor.blocks.insert.bind(mounted.editor.blocks)
    let shouldThrow = true
    mounted.editor.blocks.insert = (...args: Parameters<typeof origInsert>) => {
      if (shouldThrow) {
        shouldThrow = false
        throw new Error('simulated tool throw during draw')
      }
      return origInsert(...args)
    }

    session.createBlock('p2', { kind: 'paragraph', text: 'world' }, null, { at: 'after', block: 'p1' })
    expect(reported).toBeInstanceOf(Error)

    const editable = holder.querySelector<HTMLElement>('.ce-block[data-id="p1"] [contenteditable="true"]')!
    editable.textContent = 'hello edited'
    mounted.flush()
    expect(blockView(session.doc, 'p1').text).toBe('hello edited')
  })

  test('legitimate edit immediately after draw() finishes is not dropped', async () => {
    const session = new PageSession(createPage('person'))
    session.createBlock('p1', { kind: 'paragraph', text: 'start' }, null, { at: 'last' })
    session.closeGroup()
    const holder = document.createElement('div')
    document.body.append(holder)
    mounted = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      capabilities,
    })
    session.batch('add', (s) => {
      s.createBlock('p2', { kind: 'paragraph', text: 'second' }, null, { at: 'after', block: 'p1' })
    })
    const p2El = holder.querySelector<HTMLElement>('.ce-block[data-id="p2"] [contenteditable="true"]')!
    p2El.textContent = 'second typed'
    mounted.flush()
    expect(blockView(session.doc, 'p2').text).toBe('second typed')
  })
})
