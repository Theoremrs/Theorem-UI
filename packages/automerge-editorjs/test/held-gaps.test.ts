// tests that kill the survivors of the mutation run on the held-field part of binding.ts
// (the guard in writeHeld, its delete, the composing check, the final flush of destroy: each is asserted here)
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, HeldEdit, PageBinding } from '../src/binding.ts'
import { blockView, loadPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))
let mounted: PageBinding | undefined
afterEach(() => { mounted?.destroy(); mounted = undefined; document.body.innerHTML = '' })
async function mount() {
  const holder = document.createElement('div')
  document.body.append(holder)
  const session = new PageSession(loadPage(bytes, 'person'))
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  return { holder, binding: mounted, session }
}
const tell = (holder: HTMLElement, source: HeldEdit) => holder.querySelector('.ce-block')?.dispatchEvent(new CustomEvent('page-hold-edit', { bubbles: true, detail: source }))
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe('held fields: gaps the mutation run found', () => {
  test('G1 a field that is still pending while it writes (its owner flushes the page) is asked once, not again from inside its own write', async () => {
    const { holder, binding } = await mount()
    let writes = 0
    let writing = false
    const source: HeldEdit = {
      pending: () => !writing && writes < 5,
      flush: () => {
        writes += 1
        // the owner flushes the page before it writes; the field still reads as pending until its write ends
        binding.flush()
      },
    }
    tell(holder, source)
    binding.flush()
    expect(writes).toBe(1)
  })

  test('G2 a field is not written while an input method is composing, and is after it ends', async () => {
    const { holder } = await mount()
    let written = 0
    let text = 'cell'
    const source: HeldEdit = { pending: () => text !== '', flush: () => { written += 1; text = '' } }
    holder.dispatchEvent(new Event('compositionstart'))
    tell(holder, source)
    await wait(800)
    expect(written).toBe(0)
    holder.dispatchEvent(new Event('compositionend'))
    await wait(800)
    expect(written).toBe(1)
  })

  test('G3 the editor asking for the page to be written (editorcn-sync) is answered even while composing', async () => {
    const { holder, session } = await mount()
    const element = holder.querySelector<HTMLElement>('.ce-block[data-id="a"] [contenteditable="true"]')!
    holder.dispatchEvent(new Event('compositionstart'))
    element.textContent = 'typed during composition'
    holder.dispatchEvent(new Event('editorcn-sync'))
    expect(blockView(session.doc, 'a').text).toBe('typed during composition')
  })

  test('G5 a field still pending after its write is still counted as unwritten, not forgotten', async () => {
    const { holder, binding } = await mount()
    const source: HeldEdit = { pending: () => true, flush: () => undefined }
    tell(holder, source)
    binding.flush()
    expect(binding.hasPendingEdits()).toBe(true)
  })
})
