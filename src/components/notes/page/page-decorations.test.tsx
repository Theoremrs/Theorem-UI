import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, createPage } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'page-decorations'
const PANE = 'pane-page-decorations'
function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({ directory: account, account, open: async () => database }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}
function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT, title: 'Note', markdown: '', savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc), documentKind: 'authored', editable: true,
    origin: { kind: 'user_authored' } as Note['origin'], retired: false,
  }
}
afterEach(async () => {
  cleanup()
  await closePageDocuments()
})
const page = () =>
  A.change(createPage('seed'), (doc) => {
    createBlock(doc, 'h1', { kind: 'heading', text: 'Top', attrs: { level: 2 } }, null, { at: 'last' })
    createBlock(doc, 'p1', { kind: 'paragraph', text: 'Second' }, null, { at: 'last' })
    createBlock(doc, 'p2', { kind: 'paragraph', text: 'Third' }, null, { at: 'last' })
  })

describe('decorations beside blocks', () => {
  test('a block turned into a heading gets a fold chevron without any other re-render', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: page() })
    const deps = depsFor(server)
    const note = noteOf(server)
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor note={note} deps={deps} />
      </div>,
    )
    await waitFor(() => container.querySelector('button.note-fold-chevron[data-note-fold="h1"]'))
    const editor = pageEditorIn(PANE)!
    await act(async () => {
      const res = await editor.controller.execute({
        action: 'block:heading-2',
        target: {
          kind: 'caret', documentId: DOCUMENT,
          revision: editor.controller.getState().revision, unit: 'utf16',
          at: { blockId: 'p1', offset: 0 },
        },
      })
      expect(res.status).toBe('accepted')
    })
    await waitFor(() => blockView(editor.page(), 'p1').kind === 'heading')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500))
    })
    expect(container.querySelector('button.note-fold-chevron[data-note-fold="p1"]')).not.toBeNull()
  })

  test('an agent badge survives its block being redrawn (kind change)', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: page() })
    const deps = depsFor(server)
    const note = noteOf(server)
    const edits = [{ blockId: 'p2', actorId: 'agent:x', before: 'old', after: 'Third' }]
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor note={note} deps={deps} agentEditsOverride={edits} />
      </div>,
    )
    await waitFor(() => container.querySelector('button.note-agent-badge[data-agent-block="p2"]'))
    const editor = pageEditorIn(PANE)!
    await act(async () => {
      await editor.controller.execute({
        action: 'block:heading-2',
        target: {
          kind: 'caret', documentId: DOCUMENT,
          revision: editor.controller.getState().revision, unit: 'utf16',
          at: { blockId: 'p2', offset: 0 },
        },
      })
    })
    await waitFor(() => blockView(editor.page(), 'p2').kind === 'heading')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500))
    })
    expect(container.querySelector('button.note-agent-badge[data-agent-block="p2"]')).not.toBeNull()
  })
})
