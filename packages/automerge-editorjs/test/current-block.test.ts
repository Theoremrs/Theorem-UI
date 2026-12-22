// Editor.js answers Enter and Backspace for its "current block". A block redrawn under its own id (a kind
// change: the "# " shortcut, Turn into, an agent's change) moves Editor.js's idea of the current block, and
// its own (debounced) selection listener does not repair that while a person types fast. The binding names
// the block the caret is in before such a key is handled (test/structural-keys.test.ts); this is the same
// rule after a redraw.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { pageCapabilities } from '../src/capabilities.ts'
import type { RegistrationLike } from '../src/capabilities.ts'
import { loadPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
const registration = JSON.parse(
  readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
) as RegistrationLike
const caps = pageCapabilities(registration)
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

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
  return { session, binding: mounted }
}

const indexOf = (binding: PageBinding, id: string) => {
  const { blocks } = binding.editor
  for (let index = 0; index < blocks.getBlocksCount(); index += 1) {
    if (blocks.getBlockByIndex(index)?.id === id) return index
  }
  return -1
}

describe('the current block of Editor.js after a redraw', () => {
  for (const [name, caretId, changed] of [
    ['the block being typed in changes kind', 'c', 'c'],
    ["a block above the caret's changes kind", 'c', 'a'],
  ] as const) {
    test(`Enter finds the caret's block when ${name}`, async () => {
      const { session, binding } = await mount()
      const at = indexOf(binding, caretId)
      expect(at).toBeGreaterThanOrEqual(0)
      binding.editor.caret?.setToBlock(at)
      session.changeKind(changed, 'checklist', caps)
      await settle()
      const editable = document.querySelector<HTMLElement>(`.ce-block[data-id="${caretId}"] [contenteditable="true"]`)
      if (editable === null) throw new Error('no editable')
      const range = document.createRange()
      range.selectNodeContents(editable)
      range.collapse(false)
      document.getSelection()?.removeAllRanges()
      document.getSelection()?.addRange(range)
      let seen = -2
      editable.addEventListener('keydown', () => {
        seen = binding.editor.blocks.getCurrentBlockIndex()
      })
      editable.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }))
      expect(seen).toBe(indexOf(binding, caretId))
    })
  }
})
