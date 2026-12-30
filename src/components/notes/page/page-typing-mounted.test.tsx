// SOURCING: ./page-typing's hook over the real mounted editor (NotePageEditor over the test pages server): a
// keydown at the start of a line is read against the page, and the block it makes is what the server holds.
import { afterEach, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'note-typing'

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) => createLocalStore({ directory: account, account, open: async () => database }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}

function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

/** A page whose one line holds `text`, the caret at its end, and a key pressed there. */
async function typeAtEnd(text: string, key: string) {
  const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', text) })
  const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} />)
  const content = await waitFor(() =>
    container.querySelector<HTMLElement>('.ce-block[data-id="p1"] [contenteditable="true"]'),
  )
  content.focus()
  const range = document.createRange()
  range.selectNodeContents(content)
  range.collapse(false)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  await act(async () => {
    content.dispatchEvent(event)
    await Bun.sleep(300)
  })
  const kinds = () => outline(server.doc).ordered.map(([id]) => blockView(server.doc, id))
  return { event, kinds, server }
}

test('# and a space make the line a heading, the marker gone and the key not typed', async () => {
  const { event, kinds } = await typeAtEnd('##', ' ')
  expect(event.defaultPrevented).toBe(true)
  await waitFor(() => kinds()[0]?.kind === 'heading')
  expect(kinds().map((view) => [view.kind, view.text, view.attrs.level])).toEqual([['heading', '', 2]])
})

test('- and a space make a list, and ``` with a language and Enter a code block of it', async () => {
  const list = await typeAtEnd('-', ' ')
  await waitFor(() => list.kinds()[0]?.kind === 'list')
  expect(list.kinds()[0]).toMatchObject({ text: '', attrs: { style: 'unordered' } })
  cleanup()
  await closePageDocuments()
  const fence = await typeAtEnd('```ts', 'Enter')
  expect(fence.event.defaultPrevented).toBe(true)
  await waitFor(() => fence.kinds()[0]?.kind === 'code')
  expect(fence.kinds()[0]).toMatchObject({ text: '', attrs: { language: 'ts' } })
})

test('--- makes a divider and a line after it; plain words and other keys are left to the editor', async () => {
  const rule = await typeAtEnd('--', '-')
  await waitFor(() => rule.kinds().some((view) => view.kind === 'divider'))
  expect(rule.kinds().map((view) => view.kind)).toEqual(['divider', 'paragraph'])
  cleanup()
  await closePageDocuments()
  const words = await typeAtEnd('hello', ' ')
  expect(words.event.defaultPrevented).toBe(false)
  expect(words.kinds().map((view) => [view.kind, view.text])).toEqual([['paragraph', 'hello']])
})
