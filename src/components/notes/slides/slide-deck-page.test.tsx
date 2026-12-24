// SOURCING: bun:test over happy-dom with the workspace render harness and the Files and Documents v2 fake
// (notes/blocks/fake-vault) behind the real clients; the deck is the real SlideDeck over a page note.
//
// Presenting a page note: slides at rest are the note's own Markdown (marks, tables, links as the server
// projects them); only the slide being edited is the page, held by its block.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments, openEngineDocument } from '@/components/notes/engine/document'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { SlideDeck } from './slide-deck'
import { useSlidesPrefs } from './slides-state'

const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
beforeEach(() => useSlidesPrefs.setState({ editable: false, last: {} }))
afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

const MD =
  '# Talk\n\n## One\n\nSome **bold** words and a [link](https://example.com/x).\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## Two\n\nSecond slide.\n'

const CODES: Record<string, number> = { ArrowRight: 39 }
const key = (target: Element, name: string) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, keyCode: CODES[name], bubbles: true, cancelable: true }),
    )
  })

async function present() {
  const view = await render(<SlideDeck documentId="talk" onExit={() => undefined} />)
  const deck = await waitFor(() => view.container.querySelector<HTMLElement>('.reveal'))
  await waitFor(() => deck.querySelector('section.present'))
  return { view, deck }
}

test('slides of a page note at rest keep bold, links and tables', async () => {
  const restore = fakeVault({ talk: MD }, { pages: true }).install()
  try {
    const { deck } = await present()
    await key(deck, 'ArrowRight')
    await waitFor(() => deck.querySelector('section.present')?.textContent.includes('bold'))
    const html = deck.querySelector('section.present')!.innerHTML
    expect(/<strong/.test(html)).toBe(true)
    expect(/<a [^>]*href="https:\/\/example.com/.test(html)).toBe(true)
    expect(/<table/.test(html)).toBe(true)
  } finally {
    restore()
  }
}, 30000)

test('Edit on a slide opens the page on that slide, typing reaches the page, and an H2 added before it keeps the slide', async () => {
  const vault = fakeVault({ talk: MD }, { pages: true })
  const restore = vault.install()
  try {
    const { view, deck } = await present()
    await key(deck, 'ArrowRight')
    await key(deck, 'ArrowRight')
    await waitFor(() => deck.querySelector('section.present')?.textContent.includes('Second slide.'))
    await act(async () => useSlidesPrefs.getState().setEditable(true))
    const editor = await waitFor(() => deck.querySelector<HTMLElement>('[aria-label="Slide editor"]'))
    await waitFor(() =>
      editor.querySelector('.note-engine__holder:not([inert]) [contenteditable="true"]'),
    )
    expect(editor.textContent).toContain('Second slide.')
    expect(editor.textContent).not.toContain('bold')
    // The block handle never goes left of the editor: it has a gutter to stand in, not the first letters.
    expect(editor.querySelector('[data-note-page]')?.classList.contains('pl-16')).toBe(true)

    const doc = await openEngineDocument('talk')
    const line = [...editor.querySelectorAll<HTMLElement>('[contenteditable="true"]')].find((el) =>
      el.textContent.includes('Second slide.'),
    )!
    await act(async () => {
      line.textContent = 'Second slide, edited.'
      line.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(() =>
      outline(doc.session.doc).ordered.some(([id]) => blockView(doc.session.doc, id).text === 'Second slide, edited.'),
    )

    // A slide is added before it, and the note is read again: the editor stays on its own slide.
    await act(async () => {
      doc.session.batch('add a slide', (session) => {
        session.createBlock('new-h', { kind: 'heading', text: 'New', attrs: { level: 2 } }, null, { at: 'before', block: firstH2(doc) })
        session.createBlock('new-p', { kind: 'paragraph', text: 'Fresh.' }, null, { at: 'after', block: 'new-h' })
      })
      const note = view.queryClient.getQueryData<Note>(noteKey('talk'))!
      const projected = `${MD.replace('## One', '## New\n\nFresh.\n\n## One')}`.replace('Second slide.', 'Second slide, edited.')
      // The authority recomputes its projection from the pushes it accepts; the stand-in is told what it became.
      vault.project('talk', projected)
      view.queryClient.setQueryData<Note>(noteKey('talk'), {
        ...note,
        markdown: projected,
        canonical: A.save(doc.session.doc),
      })
    })
    await waitFor(() => deck.querySelectorAll(':scope > .slides > section').length === 4)
    await waitFor(() => deck.querySelector('section.present')?.textContent.includes('Second slide, edited.'))
    expect(deck.querySelector('[aria-label="Slide editor"]')).not.toBeNull()
    expect(deck.querySelector('section.present')?.textContent).not.toContain('Fresh.')
  } finally {
    restore()
  }
}, 30000)

test('reopening a presentation starts read-only by default and keeps back-navigation arrows visible', async () => {
  const restore = fakeVault({ talk: MD }, { pages: true }).install()
  try {
    const first = await present()
    const controls = first.deck.querySelector<HTMLElement>('.controls')
    expect(controls?.getAttribute('data-controls-back-arrows')).toBe('visible')

    const editBtn = await waitFor(() =>
      first.deck.querySelector<HTMLButtonElement>('button[aria-pressed]'),
    )
    expect(editBtn.getAttribute('aria-pressed')).toBe('false')
    await act(async () => editBtn.click())
    await waitFor(() => first.deck.querySelector('[aria-label="Slide editor"]'))
    expect(editBtn.getAttribute('aria-pressed')).toBe('true')

    // Close presentation and open a new one: must start read-only again so clicking Edit slides turns editing ON.
    cleanup()
    await closeEngineDocuments()
    const second = await present()
    const editBtn2 = await waitFor(() =>
      second.deck.querySelector<HTMLButtonElement>('button[aria-pressed]'),
    )
    expect(editBtn2.getAttribute('aria-pressed')).toBe('false')
    expect(second.deck.querySelector('[aria-label="Slide editor"]')).toBeNull()
    await act(async () => editBtn2.click())
    await waitFor(() => second.deck.querySelector('[aria-label="Slide editor"]'))
  } finally {
    restore()
  }
}, 30000)

const firstH2 = (doc: Awaited<ReturnType<typeof openEngineDocument>>) =>
  outline(doc.session.doc).ordered.map(([id]) => id).find((id) => blockView(doc.session.doc, id).text === 'One')!
