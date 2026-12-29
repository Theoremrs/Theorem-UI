// SOURCING: bun:test over the real mounted editor (NotePageEditor over the test pages server), a spy on the page
// package's `outline` (the whole-page projection), and the selection events a browser sends.
//
// What a person's small acts cost. Reading the whole page's outline is work in step with the page, so a caret
// move or a keystroke, which change nothing about the page's shape, must not do it.
import { afterEach, expect, spyOn, test } from 'bun:test'
import * as A from '@automerge/automerge'
import * as Page from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'note-cost'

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

const settle = (ms: number) =>
  act(async () => {
    await Bun.sleep(ms)
  })

test('moving the caret, and typing, read no whole-page outline', async () => {
  const page = A.change(Page.createPage('seed'), (doc) => {
    Page.createBlock(doc, 'h1', { kind: 'heading', text: 'Title', attrs: { level: 1 } }, null, { at: 'last' })
    for (let index = 1; index <= 30; index += 1)
      Page.createBlock(doc, `p${index}`, { kind: 'paragraph', text: `Paragraph ${index}` }, null, { at: 'last' })
  })
  const server = pagesServer({ documentId: DOCUMENT, page })
  const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} />)
  const content = await waitFor(() =>
    container.querySelector<HTMLElement>('.ce-block[data-id="p3"] [contenteditable="true"]'),
  )
  await settle(600)

  const reads = spyOn(Page, 'outline')
  try {
    const text = content.firstChild!
    for (let at = 1; at <= 8; at += 1) {
      await act(async () => {
        const range = document.createRange()
        range.setStart(text, at)
        range.collapse(true)
        const selection = document.getSelection()!
        selection.removeAllRanges()
        selection.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
        await Bun.sleep(60)
      })
    }
    expect(reads.mock.calls.length).toBe(0)

    await act(async () => {
      content.textContent = 'Paragraph 3!'
      content.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
      await Bun.sleep(100)
    })
    expect(reads.mock.calls.length).toBe(0)
  } finally {
    reads.mockRestore()
  }
})
