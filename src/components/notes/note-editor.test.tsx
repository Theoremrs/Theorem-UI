// SOURCING: bun:test with the workspace render harness (test/workspace). NoteEditor opens every note as the
// page it is; a body that is not a page (no server sends one: bodies are inline pages) is shown read-only.
import { afterEach, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/workspace'
import type { Note } from '@/lib/theorem/notes'
import { NoteEditor } from './note-editor'

afterEach(cleanup)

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
