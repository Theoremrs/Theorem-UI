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
import { buildPage } from '@/lib/pages/markdown-blocks'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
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
import { replaceBlocks } from './page-replace'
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

  describe('a note rewritten from Markdown keeps the blocks it still says', () => {
    /** Open the page, give it `markdown`, and return what a test reads and writes with. */
    async function opened(markdown: string) {
      const server = pagesServer({ documentId: DOCUMENT })
      const wiring = deps(server)
      const editor = await openPageDocument(DOCUMENT, wiring)
      const holding = editor.retain()
      await replacePageMarkdown(DOCUMENT, markdown, wiring)
      const ids = () => read(editor.session.doc).map((block) => block.id)
      return { server, wiring, editor, holding, ids }
    }

    test('a block the new Markdown says the same of keeps its id, so a reference into it still resolves', async () => {
      const { wiring, editor, holding, ids } = await opened(
        'First\n\nSecond\n\nThird',
      )
      const [first, second, third] = ids() as [string, string, string]
      // What a reference, a task or a card slice from outside the note holds: the id of a block in it.
      await replacePageMarkdown(
        DOCUMENT,
        'First\n\nSecond\n\nThird\n\nFourth',
        wiring,
      )
      const after = ids()
      expect(after.slice(0, 3)).toEqual([first, second, third])
      expect(after).toHaveLength(4)
      expect(
        await readPageNote(
          DOCUMENT,
          (page) => blockView(page, third).trashed,
          wiring,
        ),
      ).toBe(false)
      expect(editor.session.doc.blocks[first]).toBeDefined()
      holding()
    })

    test('one block changed between two that stayed is rewritten where it stands', async () => {
      const { wiring, editor, holding, ids } = await opened(
        'First\n\nSecond block\n\nThird',
      )
      const before = ids()
      await replacePageMarkdown(
        DOCUMENT,
        'First\n\nSecond **block** now\n\nThird',
        wiring,
      )
      expect(ids()).toEqual(before)
      const [, second] = read(editor.session.doc)
      expect(second?.text).toBe('Second block now')
      expect(second?.marks).toEqual([
        { name: 'bold', value: true, start: 7, end: 12 },
      ])
      // One undo step puts the old text and marks back, in the same block.
      editor.session.undo()
      const [, undone] = read(editor.session.doc)
      expect(undone).toMatchObject({ id: before[1], text: 'Second block' })
      expect(undone?.marks).toEqual([])
      holding()
    })

    test('a block that becomes another kind is converted where it stands when the registry allows it', async () => {
      const { wiring, editor, holding, ids } = await opened(
        'First\n\nSecond\n\nThird',
      )
      const before = ids()
      await replacePageMarkdown(DOCUMENT, 'First\n\n## Second\n\nThird', wiring)
      expect(ids()).toEqual(before)
      expect(read(editor.session.doc)[1]).toMatchObject({
        kind: 'heading',
        text: 'Second',
      })
      holding()
    })

    test('blocks with no counterpart are trashed and new ones written; the blocks that stayed keep their ids', async () => {
      const { wiring, editor, holding, ids } = await opened(
        'Keep one\n\nGone one\n\nGone two\n\nKeep two',
      )
      const [keepOne, goneOne, goneTwo, keepTwo] = ids() as [
        string,
        string,
        string,
        string,
      ]
      await replacePageMarkdown(
        DOCUMENT,
        'Keep one\n\nNew a\n\nNew b\n\nNew c\n\nKeep two',
        wiring,
      )
      const after = ids()
      expect(after[0]).toBe(keepOne)
      expect(after.at(-1)).toBe(keepTwo)
      expect(after).toHaveLength(5)
      expect(after).not.toContain(goneOne)
      expect(after).not.toContain(goneTwo)
      // Trashed, not erased: they can come back.
      expect(blockView(editor.session.doc, goneOne).trashed).toBe(true)
      expect(read(editor.session.doc).map((block) => block.text)).toEqual([
        'Keep one',
        'New a',
        'New b',
        'New c',
        'Keep two',
      ])
      holding()
    })

    test('writing the same Markdown again writes nothing', async () => {
      const { server, wiring, editor, holding } = await opened(
        'First\n\n## Second\n\n- one\n- two\n\n```ts\nconst a = 1\n```\n\nA **bold** and [link](https://example.com).',
      )
      await editor.flush()
      const heads = A.getHeads(editor.session.doc)
      const sent = server.doc
      await replacePageMarkdown(
        DOCUMENT,
        'First\n\n## Second\n\n- one\n- two\n\n```ts\nconst a = 1\n```\n\nA **bold** and [link](https://example.com).',
        wiring,
      )
      expect(A.getHeads(editor.session.doc)).toEqual(heads)
      expect(A.getHeads(server.doc)).toEqual(A.getHeads(sent))
      holding()
    })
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
    const session = new PageSession(A.clone<PageRoot>(old, { actor: '0101' }))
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
    const later = A.change(A.clone<PageRoot>(old, { actor: '0202' }), (doc) => {
      setKind(doc, 'd', 'paragraph')
    })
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
    const session = new PageSession(A.clone<PageRoot>(old, { actor: '0303' }))
    const heads = session.heads()
    session.batch('restore', (s) => restorePage(s, old, CAPABILITIES))
    expect(session.heads()).toEqual(heads)
  })
})

// The page's shape is the page's: a reload of what a restore wrote reads the same.
test('a restored page survives a save and load', () => {
  const old = original()
  const session = new PageSession(A.clone<PageRoot>(old, { actor: '0404' }))
  session.batch('edit', (s) => s.trashBlock('h'))
  session.batch('restore', (s) => restorePage(s, old, CAPABILITIES))
  expect(read(A.load<PageRoot>(session.save()))).toEqual(read(old))
})

// Text that differs only in the second half of an emoji is written whole: no half a character is left.
describe('emoji at the edge of a change', () => {
  const one = (text: string) =>
    new PageSession(
      buildPage('t', [{ id: 'p', kind: 'paragraph', text }], CAPABILITIES),
    )
  const texts = (session: PageSession) =>
    outline(session.doc).ordered.map(([id]) => blockView(session.doc, id).text)

  test('a restored revision whose emoji differs from the live one', () => {
    const live = one('a😁b')
    const old = one('a😀b').doc
    live.batch('restore', (s) => restorePage(s, old, CAPABILITIES))
    expect(texts(live)).toEqual(['a😀b'])
  })

  test('a page rewritten from Markdown whose emoji differs from the one it had', () => {
    const live = one('Ship it 🚀 now')
    replaceBlocks(
      live,
      CAPABILITIES,
      importNoteBlocks('Ship it 👍 now', CAPABILITIES),
    )
    expect(texts(live)).toEqual(['Ship it 👍 now'])
  })
})
