// SOURCING: bun:test over happy-dom, the workspace render harness and the Files and Documents v2 fake
// (notes/blocks/fake-vault) behind the real clients: the host note and the transcluded note are both in it.
//
// A transclusion of a section the note names twice, or no longer names, can be mended in place: the person
// picks the section it shows, without leaving the page that holds it, and the choice lasts.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { useNote } from '@/lib/theorem/notes'
import { closeEngineDocuments, openEngineDocument } from '../engine/document'
import { NoteEditor } from '../note-editor'

const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

function Open({ id }: { id: string }) {
  const note = useNote(id)
  return note.data ? <NoteEditor note={note.data} /> : <p>loading</p>
}

/** A note holding one transclusion of `heading` in note `g`, as the Markdown fence a note is made from. */
const host = (heading: string) =>
  `\`\`\`theorem-transclusion\n${JSON.stringify({
    source: JSON.stringify({ type: 'document', id: 'g', heading }),
    body: '',
  })}\n\`\`\`\n`

const GUIDE = '# Guide\n\n## Setup\n\nFirst setup section.\n\n## Setup\n\nSecond setup section.\n\n## Use\n\nRun it.\n'

const sources = async () => {
  const doc = await openEngineDocument('host')
  return outline(doc.session.doc)
    .ordered.map(([id]) => blockView(doc.session.doc, id))
    .filter((view) => view.kind === 'transclusion')
    .map((view) => JSON.parse(String(view.attrs.source)) as { type: string; id: string; heading: string; headingBlockId?: string })
}

const button = (container: HTMLElement, text: string) =>
  [...container.querySelectorAll<HTMLElement>('[data-bind-heading-id]')].find((candidate) =>
    candidate.textContent.includes(text),
  )!

test('a transclusion of a heading named twice offers the sections in place, and shows the one picked', async () => {
  const restore = fakeVault({ host: host('Setup'), g: GUIDE }, { pages: true }).install()
  try {
    const { container } = await render(<Open id="host" />)
    await waitFor(() => container.querySelector('[data-slice-ambiguous]'))
    await act(async () => {
      button(container, 'Section 2').click()
    })
    await waitFor(() => container.textContent.includes('Second setup section.'))
    expect(container.textContent).not.toContain('First setup section.')
    expect(container.querySelector('[data-slice-ambiguous]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)

test('a transclusion of a heading that is not in the note offers its headings in place', async () => {
  const restore = fakeVault({ host: host('Gone'), g: GUIDE }, { pages: true }).install()
  try {
    const { container } = await render(<Open id="host" />)
    await waitFor(() => container.querySelector('[data-slice-missing]'))
    await act(async () => {
      button(container, 'Use').click()
    })
    await waitFor(() => container.textContent.includes('Run it.'))
    expect(container.querySelector('[data-slice-missing]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)

test('one undo brings the old reference back, and a section chosen for a transclusion lasts when the note is closed and opened again', async () => {
  const restore = fakeVault({ host: host('Setup'), g: GUIDE }, { pages: true }).install()
  try {
    const first = await render(<Open id="host" />)
    await waitFor(() => first.container.querySelector('[data-slice-ambiguous]'))
    await act(async () => {
      button(first.container, 'Section 2').click()
    })
    await waitFor(() => first.container.textContent.includes('Second setup section.'))
    // The reference now names the section: a new block, the old one gone.
    expect(await sources()).toEqual([expect.objectContaining({ heading: 'Setup', headingBlockId: expect.any(String) })])

    // One undo is the old reference again.
    const doc = await openEngineDocument('host')
    await act(async () => {
      doc.owner.history.undo()
    })
    await waitFor(() => first.container.querySelector('[data-slice-ambiguous]'), { timeout: 8000 })
    expect(await sources()).toEqual([{ type: 'document', id: 'g', heading: 'Setup' }])

    // Chosen again, then closed once the note is durable and opened again from what the server holds.
    await act(async () => {
      button(first.container, 'Section 2').click()
    })
    await waitFor(() => first.container.textContent.includes('Second setup section.'))
    await doc.flush()
    cleanup()
    await closeEngineDocuments()
    const again = await render(<Open id="host" />)
    await waitFor(() => again.container.textContent.includes('Second setup section.'), { timeout: 8000 })
    expect(again.container.textContent).not.toContain('First setup section.')
    expect(again.container.querySelector('[data-slice-ambiguous]')).toBeNull()
  } finally {
    restore()
  }
}, 40000)
