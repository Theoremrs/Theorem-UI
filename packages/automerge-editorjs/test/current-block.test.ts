// Editor.js answers Enter, Backspace and the tool shortcuts for its "current block". A block redrawn under
// its own id (a kind change) must stay the current one, or Enter is ignored until its (debounced) selection
// listener catches up, which fast typing keeps from happening.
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

describe('the current block of Editor.js', () => {
  test('the block being typed in stays the current one when its kind changes', async () => {
    const { session, binding } = await mount()
    const at = indexOf(binding, 'c')
    expect(at).toBeGreaterThanOrEqual(0)
    binding.editor.caret.setToBlock(at)
    expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(at)
    session.changeKind('c', 'checklist', caps)
    await settle()
    expect(indexOf(binding, 'c')).toBe(at)
    expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(at)
  })

  test('another block\'s kind change leaves the current block where it was', async () => {
    const { session, binding } = await mount()
    const at = indexOf(binding, 'a')
    binding.editor.caret.setToBlock(at)
    session.changeKind('c', 'checklist', caps)
    await settle()
    expect(binding.editor.blocks.getCurrentBlockIndex()).toBe(at)
  })
})
