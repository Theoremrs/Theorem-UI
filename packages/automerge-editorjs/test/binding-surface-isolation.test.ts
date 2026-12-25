// Upstream Editor.js binds document-level capture keydown, copy, cut, and mousedown listeners.
// When an editor retains `.ce-block--selected` or `currentBlock`, events targeting outside inputs
// (Find bar, modals), sibling editors, or nested transclusion editors must never mutate this editor
// or steal focus back to it.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { blockView, createPage, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import type { RegistrationLike } from '../src/capabilities.ts'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'

const root = new URL('../../../', import.meta.url)
const registration = JSON.parse(
  readFileSync(new URL('src/lib/pages/registry/blocks-registration.json', root), 'utf8'),
) as RegistrationLike
const capabilities = pageCapabilities(registration)

const mounted: PageBinding[] = []
afterEach(() => {
  for (const b of mounted.splice(0).reverse()) b.destroy()
  document.body.innerHTML = ''
})

const texts = (session: PageSession) =>
  outline(session.doc).ordered
    .filter(([id]) => !blockView(session.doc, id).trashed)
    .map(([id]) => blockView(session.doc, id).text)

async function mountBlocks(blocks: ReadonlyArray<[string, string]>, container: HTMLElement) {
  const session = new PageSession(createPage('person'))
  for (const [id, text] of blocks) {
    session.createBlock(id, { kind: 'paragraph', text }, null, { at: 'last' })
  }
  session.closeGroup()
  const binding = await mountPage({
    session,
    holder: container,
    EditorJS: EditorJS as unknown as EditorFactory,
    capabilities,
  })
  mounted.push(binding)
  return { session, binding }
}

function markSelected(holder: HTMLElement, ids: readonly string[]) {
  for (const id of ids) {
    holder.querySelector<HTMLElement>(`.ce-block[data-id="${id}"]`)?.classList.add('ce-block--selected')
  }
}

function keyEvent(key: string, keyCode: number) {
  return new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true })
}

describe('Editor.js multi-surface document listener isolation', () => {
  test('typing, Backspace, Delete, Enter, Escape, copy, and cut in an outside Find input never mutate a selected editor or steal focus', async () => {
    const holderA = document.createElement('div')
    document.body.append(holderA)
    const { session, binding } = await mountBlocks(
      [
        ['n1', 'alpha one'],
        ['n2', 'beta two'],
        ['n3', 'gamma three'],
      ],
      holderA,
    )
    // Set currentBlock to n2 and mark n2, n3 as Editor.js selected blocks.
    binding.editor.caret?.setToBlock(1)
    markSelected(holderA, ['n2', 'n3'])

    // Open a Find bar input outside `.codex-editor` and focus it without clicking.
    const findBar = document.createElement('div')
    findBar.setAttribute('data-note-find-bar', '')
    const findInput = document.createElement('input')
    findInput.setAttribute('aria-label', 'Find')
    findBar.append(findInput)
    document.body.append(findBar)
    findInput.focus()

    for (const ev of [
      keyEvent('b', 66),
      keyEvent('Backspace', 8),
      keyEvent('Delete', 46),
      keyEvent('Enter', 13),
      keyEvent('Escape', 27),
    ]) {
      findInput.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(findInput)
    }

    for (const type of ['copy', 'cut']) {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'clipboardData', {
        value: { setData: () => {}, getData: () => '' },
      })
      findInput.dispatchEvent(ev)
      expect(ev.defaultPrevented).toBe(false)
    }

    await new Promise((r) => setTimeout(r, 50))
    binding.flush()
    expect(texts(session)).toEqual(['alpha one', 'beta two', 'gamma three'])
    expect(document.activeElement).toBe(findInput)
  })

  test('events inside a sibling or nested transclusion Editor.js instance never mutate an outer editor with selected blocks', async () => {
    const holderA = document.createElement('div')
    document.body.append(holderA)
    const a = await mountBlocks(
      [
        ['n1', 'alpha one'],
        ['n2', 'beta two'],
        ['n3', 'gamma three'],
      ],
      holderA,
    )

    // Mount Editor B *inside* Editor A's DOM (mirroring an inline live transclusion).
    const nestedHost = document.createElement('div')
    nestedHost.setAttribute('data-transclusion-live', 'note-b')
    holderA.querySelector('.ce-block[data-id="n3"]')!.append(nestedHost)
    const b = await mountBlocks(
      [
        ['b1', 'nested one'],
        ['b2', 'nested two'],
      ],
      nestedHost,
    )

    // Set Editor A's currentBlock and mark n1, n2 selected.
    a.binding.editor.caret?.setToBlock(1)
    markSelected(holderA, ['n1', 'n2'])

    // Programmatically focus nested Editor B's b1 without clearing Editor A's selection.
    const b1Edit = nestedHost.querySelector<HTMLElement>('.ce-block[data-id="b1"] [contenteditable="true"]')!
    b1Edit.focus()

    for (const ev of [
      keyEvent('q', 81),
      keyEvent('Backspace', 8),
      keyEvent('Delete', 46),
      keyEvent('Enter', 13),
      keyEvent('Escape', 27),
    ]) {
      b1Edit.dispatchEvent(ev)
      expect(document.activeElement).toBe(b1Edit)
    }

    for (const type of ['copy', 'cut']) {
      const ev = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'clipboardData', {
        value: { setData: () => {}, getData: () => '' },
      })
      b1Edit.dispatchEvent(ev)
    }

    await new Promise((r) => setTimeout(r, 50))
    a.binding.flush()
    b.binding.flush()
    expect(texts(a.session)).toEqual(['alpha one', 'beta two', 'gamma three'])
    expect(texts(b.session)).toEqual(['nested one', 'nested two'])
  })

  test('Cmd+Z and Cmd+Shift+Z inside a nested transclusion undo/redo the nested editor without being swallowed by the outer host holder', async () => {
    const holderA = document.createElement('div')
    document.body.append(holderA)
    const a = await mountBlocks(
      [
        ['n1', 'host one'],
        ['n2', 'host two'],
      ],
      holderA,
    )
    // Give outer Editor A an undoable edit of its own so hijacking Cmd+Z would visibly mutate A.
    a.session.batch('host edit', (s) => s.insertText('n1', 'host one'.length, ' edited'))
    a.session.closeGroup()
    expect(texts(a.session)).toEqual(['host one edited', 'host two'])

    // Mount nested Editor B inside Editor A's DOM.
    const nestedHost = document.createElement('div')
    nestedHost.setAttribute('data-transclusion-live', 'note-b')
    holderA.querySelector('.ce-block[data-id="n2"]')!.append(nestedHost)
    const b = await mountBlocks(
      [
        ['b1', 'slice one'],
        ['b2', 'slice two'],
      ],
      nestedHost,
    )
    b.session.batch('slice edit', (s) => s.trashBlock('b1'))
    b.session.closeGroup()
    expect(texts(b.session)).toEqual(['slice two'])

    // Focus inside nested Editor B and press Cmd+Z: must undo B, never A.
    const b2Edit = nestedHost.querySelector<HTMLElement>('.ce-block[data-id="b2"] [contenteditable="true"]')!
    b2Edit.focus()
    b2Edit.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }))
    expect(texts(b.session)).toEqual(['slice one', 'slice two'])
    expect(texts(a.session)).toEqual(['host one edited', 'host two'])

    // Press Cmd+Shift+Z inside nested Editor B: must redo B, never A.
    const b2After = nestedHost.querySelector<HTMLElement>('.ce-block[data-id="b2"] [contenteditable="true"]')!
    b2After.focus()
    b2After.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    )
    expect(texts(b.session)).toEqual(['slice two'])
    expect(texts(a.session)).toEqual(['host one edited', 'host two'])

    // Also when focus falls back to document.body after clicking inside nested Editor B,
    // Cmd+Z on document.body must target active nested Editor B, not outer Editor A.
    nestedHost.getClientRects = () =>
      [{ top: 0, left: 0, width: 100, height: 40, right: 100, bottom: 40 }] as unknown as DOMRectList
    b2After.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    b2After.blur()
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true }),
    )
    expect(texts(b.session)).toEqual(['slice one', 'slice two'])
    expect(texts(a.session)).toEqual(['host one edited', 'host two'])
  })
})
