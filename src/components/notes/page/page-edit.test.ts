// SOURCING: bun:test over the in-memory Automerge Documents v2 fake (lib/sync/automerge/test-pages), the
// device store page-document.test uses, and the native registration fixture. Edits from outside a page's
// editor: a highlight, a transcript, a restored revision, a block link. Each is page operations on the
// shared open page, one undo step, sent through the same outbox.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import type { Node } from '@rustyreddb/browser'
import {
  PageSession,
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  pageCapabilities,
  setKind,
  setMark,
} from '@theorem/automerge-editorjs'
import type {
  PageDocument,
  PageRoot,
  RegistrationLike,
} from '@theorem/automerge-editorjs'
import {
  appendHighlightBlock,
  appendSection,
  pageHighlights,
  pageHolds,
} from '@/components/notes/media/page-highlights'
import { restorePage } from '@/lib/pages/page-restore'
import type { SyncScope } from '@/lib/sync'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  closeEngineDocuments as closePageDocuments,
  openEngineDocument as openPageDocument,
} from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { editPageNote, readPageNote, replacePageMarkdown } from './page-edit'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'

const REGISTRATION = registrationJson as unknown as RegistrationLike
const CAPABILITIES = pageCapabilities(REGISTRATION)
const DOCUMENT = 'note-page-edit'
const SCOPE: SyncScope = { account: 't1:p1', tenant: 't1' }

function deps(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map<string, Node>())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
      scope: async () => SCOPE,
    },
    registration: async () => REGISTRATION,
    csrfToken: async () => server.csrf,
  }
}

afterEach(async () => {
  await closePageDocuments()
})

/** The live blocks in reading order with depth, kind, text, attributes and marks. */
function read(page: PageDocument) {
  return outline(page).ordered.map(([id, depth]) => {
    const view = blockView(page, id)
    return {
      id,
      depth,
      kind: view.kind,
      text: view.text,
      attrs: view.attrs,
      marks: marksOf(page, id),
    }
  })
}

describe('an edit from outside the editor', () => {
  test('lands on the open page as one undo step and reaches the server', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const wiring = deps(server)
    const editor = await openPageDocument(DOCUMENT, wiring)
    const holding = editor.retain()
    await editPageNote(
      DOCUMENT,
      'highlight',
      (session, capabilities) =>
        appendHighlightBlock(session, capabilities, {
          id: 'hl0001',
          text: 'the  chosen\nsentence',
          page: 3,
        }),
      wiring,
    )
    // The editor's page shows it at once.
    expect(pageHighlights(editor.session.doc)).toEqual([
      { id: 'hl0001', text: 'the chosen sentence', page: 3 },
    ])
    expect(editor.session.canUndo).toBe(true)
    editor.session.undo()
    expect(pageHighlights(editor.session.doc)).toEqual([])
    editor.session.redo()
    await editor.flush()
    expect(server.textOf('hl0001')).toBe('the chosen sentence')
    holding()
  })

  test('with no editor open, the last release sends it', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    await editPageNote(
      DOCUMENT,
      'Transcript',
      (session) =>
        appendSection(
          session,
          'Transcript',
          'first\n\nsecond',
          () => `b${Math.random().toString(36).slice(2, 10)}`,
        ),
      deps(server),
    )
    // Sent before the edit returns.
    const held = server.doc
    expect(read(held).map((block) => [block.kind, block.text])).toEqual([
      ['paragraph', 'Body'],
      ['heading', 'Transcript'],
      ['paragraph', 'first'],
      ['paragraph', 'second'],
    ])
    expect(pageHolds(held, 'second')).toBe(true)
    expect(pageHolds(held, 'third')).toBe(false)
  })

  test('a note rewritten from Markdown is written as page blocks, the old ones trashed, and reaches the server', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const wiring = deps(server)
    const editor = await openPageDocument(DOCUMENT, wiring)
    const holding = editor.retain()
    await replacePageMarkdown(
      DOCUMENT,
      '# Settled chat output\n\nwidth: 18\n',
      wiring,
    )
    const shown = read(editor.session.doc).map((block) => [
      block.kind,
      block.text,
    ])
    expect(shown).toEqual([
      ['heading', 'Settled chat output'],
      ['paragraph', 'width: 18'],
    ])
    // One undo step: the old page comes back.
    editor.session.undo()
    expect(read(editor.session.doc).map((block) => block.text)).toEqual([
      'Body',
    ])
    editor.session.redo()
    await editor.flush()
    expect(read(server.doc).map((block) => block.text)).toEqual([
      'Settled chat output',
      'width: 18',
    ])
    holding()
  })

  test('a refused page refuses the edit with its reason, and writes nothing', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const wiring = deps(server)
    const note = await openPageDocument(DOCUMENT, wiring)
    const holding = note.retain()
    server.refuse = {
      code: 'projection_mismatch',
      status: 422,
      title: 'Page change refused',
    }
    note.session.insertText('p1', 0, 'x')
    await note.flush()
    await expect(
      editPageNote(
        DOCUMENT,
        'highlight',
        (session, capabilities) =>
          appendHighlightBlock(session, capabilities, {
            id: 'hl0002',
            text: 'no',
          }),
        wiring,
      ),
    ).rejects.toThrow()
    expect(note.session.doc.blocks.hl0002).toBeUndefined()
    holding()
  })

  test('a block link names the page block, by id or by its text', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const wiring = deps(server)
    const ids = await readPageNote(
      DOCUMENT,
      (page) => outline(page).ordered.map(([id]) => id),
      wiring,
    )
    expect(ids).toEqual(['p1'])
  })
})

describe('highlights in a page body', () => {
  test('are quote blocks under the highlight mark; a PDF one cites its page', () => {
    const session = new PageSession(createPage('reader'))
    session.batch('highlights', (s) => {
      appendHighlightBlock(s, CAPABILITIES, {
        id: 'aaaaaa',
        text: 'on paper',
        page: 12,
      })
      appendHighlightBlock(s, CAPABILITIES, {
        id: 'bbbbbb',
        text: 'on the web',
      })
      // A quote someone wrote is not a highlight.
      s.createBlock('q', { kind: 'quote', text: 'said' }, null, { at: 'last' })
    })
    expect(pageHighlights(session.doc)).toEqual([
      { id: 'aaaaaa', text: 'on paper', page: 12 },
      { id: 'bbbbbb', text: 'on the web' },
    ])
    session.trashBlock('aaaaaa')
    expect(pageHighlights(session.doc).map((h) => h.id)).toEqual(['bbbbbb'])
  })
})

/** A page with a marked heading, a paragraph, a list with a nested child, and a divider. */
function original(): PageDocument {
  return A.change(createPage('author'), (doc) => {
    createBlock(
      doc,
      'h',
      { kind: 'heading', text: 'Plan', attrs: { level: 1 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p',
      { kind: 'paragraph', text: 'Some bold words' },
      null,
      { at: 'last' },
    )
    setMark(doc, 'p', 5, 9, 'bold', true, 'after')
    createBlock(
      doc,
      'l',
      { kind: 'list', text: 'item', attrs: { style: 'unordered' } },
      null,
      { at: 'last' },
    )
    createBlock(doc, 'c', { kind: 'paragraph', text: 'child' }, 'l', {
      at: 'last',
    })
    createBlock(doc, 'd', { kind: 'divider', text: '' }, null, { at: 'last' })
  })
}

describe('restoring a revision of a page', () => {
  test('brings back what it showed, every block under its own id, as one undo step', () => {
    const old = original()
    const session = new PageSession(
      A.clone(old, { actor: '0101' }) as PageDocument,
    )
    session.batch('later edits', (s) => {
      s.deleteText('h', 0, 4)
      s.insertText('h', 0, 'Changed')
      s.setAttrs('h', { level: 2 }, CAPABILITIES)
      s.setMark('p', 5, 9, 'bold', null, 'after')
      s.setMark('p', 0, 4, 'italic', true, 'after')
      s.trashBlock('p')
      s.moveBlock('c', null, { at: 'first' })
      s.createBlock('n', { kind: 'paragraph', text: 'new' }, 'l', {
        at: 'last',
      })
    })
    const edited = read(session.doc)
    const renamed = session.batch('restore', (s) =>
      restorePage(s, old, CAPABILITIES),
    )
    expect(renamed).toEqual([])
    expect(read(session.doc)).toEqual(read(old))
    // The page holds every block it ever had: `n` is trashed, not gone.
    expect(blockView(session.doc, 'n').trashed).toBe(true)
    session.undo()
    expect(read(session.doc)).toEqual(edited)
  })

  test('a block whose kind the registry cannot convert back returns under a new id', () => {
    const old = original()
    const later = A.change(
      A.clone(old, { actor: '0202' }) as PageDocument,
      (doc) => {
        setKind(doc, 'd', 'paragraph')
      },
    )
    const session = new PageSession(later)
    const renamed = session.batch('restore', (s) =>
      restorePage(s, old, CAPABILITIES),
    )
    expect(renamed).toEqual(['d'])
    const restored = read(session.doc)
    expect(restored.map(({ id: _id, ...rest }) => rest)).toEqual(
      read(old).map(({ id: _id, ...rest }) => rest),
    )
    expect(restored.at(-1)!.id).not.toBe('d')
    expect(blockView(session.doc, 'd').trashed).toBe(true)
  })

  test('an unchanged page is left alone: nothing is written', () => {
    const old = original()
    const session = new PageSession(
      A.clone(old, { actor: '0303' }) as PageDocument,
    )
    const heads = session.heads()
    session.batch('restore', (s) => restorePage(s, old, CAPABILITIES))
    expect(session.heads()).toEqual(heads)
  })
})

// The page's shape is the page's: a reload of what a restore wrote reads the same.
test('a restored page survives a save and load', () => {
  const old = original()
  const session = new PageSession(
    A.clone(old, { actor: '0404' }) as PageDocument,
  )
  session.batch('edit', (s) => s.trashBlock('h'))
  session.batch('restore', (s) => restorePage(s, old, CAPABILITIES))
  expect(read(A.load<PageRoot>(session.save()))).toEqual(read(old))
})
