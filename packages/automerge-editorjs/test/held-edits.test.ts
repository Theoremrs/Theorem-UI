// A field that holds its own text (a table cell, a caption) is written by its view, not through the DOM the
// binding watches. It tells the page it has text not yet written (`page-hold-edit`): that text is counted as
// an edit, written after the usual pause, and written when the page is flushed.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, HeldEdit, PageBinding } from '../src/binding.ts'
import { loadPage } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

const bytes = new Uint8Array(readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)))

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mount() {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session: new PageSession(loadPage(bytes, 'person')), holder, EditorJS: EditorJS as unknown as EditorFactory })
  return { holder, binding: mounted }
}

/** A field with text in it: what it holds is written by `flush`, once. */
function field() {
  const state = { text: '', written: [] as string[] }
  const source: HeldEdit = {
    pending: () => state.text !== '',
    flush: () => {
      state.written.push(state.text)
      state.text = ''
    },
  }
  return { state, source }
}
const tell = (holder: HTMLElement, source: HeldEdit) => holder.querySelector('.ce-block')?.dispatchEvent(new CustomEvent('page-hold-edit', { bubbles: true, detail: source }))

describe('a field that holds its own text', () => {
  test('is an edit not yet written, until it is', async () => {
    const { holder, binding } = await mount()
    const { state, source } = field()
    expect(binding.hasPendingEdits()).toBe(false)
    state.text = 'cell'
    tell(holder, source)
    expect(binding.hasPendingEdits()).toBe(true)
    binding.flush()
    expect(state.written).toEqual(['cell'])
    expect(binding.hasPendingEdits()).toBe(false)
  })

  test('is written after the usual pause, with no flush asked for', async () => {
    const { holder } = await mount()
    const { state, source } = field()
    state.text = 'caption'
    tell(holder, source)
    await new Promise((done) => setTimeout(done, 700))
    expect(state.written).toEqual(['caption'])
  })

  test('is written when the page is flushed as it goes, and not again', async () => {
    const { holder, binding } = await mount()
    const { state, source } = field()
    state.text = 'x'
    tell(holder, source)
    binding.flush()
    binding.flush()
    expect(state.written).toEqual(['x'])
  })

  test('one that is written only when left is counted as unsaved, not written by the pause, and written by a flush', async () => {
    // An address the server reads the page behind: half of it must never be sent.
    const { holder, binding } = await mount()
    const { state, source } = field()
    state.text = 'https://exam'
    tell(holder, { ...source, whenLeft: true })
    await new Promise((done) => setTimeout(done, 700))
    expect(state.written).toEqual([])
    expect(binding.hasPendingEdits()).toBe(true)
    // A flush for a key, a click or a save of the typed text leaves it; the page going does not.
    binding.flush()
    expect(state.written).toEqual([])
    binding.flush({ final: true })
    expect(state.written).toEqual(['https://exam'])
    expect(binding.hasPendingEdits()).toBe(false)
  })

  test('one that throws does not stop the others, and is not asked again', async () => {
    const { holder, binding } = await mount()
    const good = field()
    good.state.text = 'kept'
    tell(holder, { pending: () => true, flush: () => { throw new Error('refused') } })
    tell(holder, good.source)
    binding.flush()
    expect(good.state.written).toEqual(['kept'])
  })
})

describe('a field whose write flushes the page first', () => {
  test('is not asked again for the write it is making', async () => {
    const { holder, binding } = await mount()
    let writes = 0
    const source: HeldEdit = {
      pending: () => writes === 0 || writes < 1,
      flush: () => {
        writes += 1
        // The owner flushes the page before it writes (editorcn-owner).
        binding.flush()
      },
    }
    tell(holder, source)
    binding.flush()
    expect(writes).toBe(1)
  })
})
