// SOURCING: bun:test with the workspace render harness (test/workspace). NoteEditor opens every note as the
// page it is; a body that is not a page (no server sends one: bodies are inline pages) is shown read-only.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import { useNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { NoteEditor } from './note-editor'

const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

test('a note without page bytes is shown read-only from its Markdown, never in an editor', async () => {
  const note: Note = {
    documentId: 'note-without-page',
    title: 'Visit notes',
    markdown: '# Visit notes\n\nBring the glaze samples.\n',
    savedMarkdown: '# Visit notes\n\nBring the glaze samples.\n',
    revision: { position: 1, contentDigest: 'sha256:1' },
    canonical: undefined,
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
  const view = await render(<NoteEditor note={note} />)
  await waitFor(() =>
    view.container.textContent.includes('Bring the glaze samples'),
  )
  expect(
    view.container.querySelector('[role="status"]')?.textContent,
  ).toContain('can’t be edited here')
  expect(view.container.querySelector('[contenteditable="true"]')).toBeNull()
  expect(view.container.querySelector('[data-note-page]')).toBeNull()
})

// A note the person may not edit says so wherever it is opened, not only in the Notes panel: a card, a
// record page, a program note and an embed all open it through NoteEditor.
function Open({ id, notice }: { id: string; notice?: boolean }) {
  const note = useNote(id)
  if (!note.data) return <p>loading</p>
  return <NoteEditor note={note.data} {...(notice === undefined ? {} : { notice })} />
}

test('a note that cannot be edited says so above its page, and an editable one says nothing', async () => {
  const vault = fakeVault({ locked: '# Locked\n\nAn agent wrote this.\n', mine: '# Mine\n\nMy words.\n' }, { pages: true })
  vault.notes.get('locked')!.origin = { kind: 'agent_encoded' }
  const restore = vault.install()
  try {
    const locked = await render(<Open id="locked" />)
    await waitFor(() => locked.container.textContent.includes('An agent wrote this.'))
    expect(locked.container.querySelector('[data-read-only-notice]')?.textContent).toContain('Make editable')
    cleanup()
    await closeEngineDocuments()
    const mine = await render(<Open id="mine" />)
    await waitFor(() => mine.container.textContent.includes('My words.'))
    expect(mine.container.querySelector('[data-read-only-notice]')).toBeNull()
  } finally {
    restore()
    await closeEngineDocuments()
  }
}, 20000)

test('a host that says so itself can turn the notice off', async () => {
  const vault = fakeVault({ locked: '# Locked\n\nAn agent wrote this.\n' }, { pages: true })
  vault.notes.get('locked')!.origin = { kind: 'agent_encoded' }
  const restore = vault.install()
  try {
    const view = await render(<Open id="locked" notice={false} />)
    await waitFor(() => view.container.textContent.includes('An agent wrote this.'))
    expect(view.container.querySelector('[data-read-only-notice]')).toBeNull()
  } finally {
    restore()
    await closeEngineDocuments()
  }
}, 20000)
