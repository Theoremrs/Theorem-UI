// The panels, commands and links beside a note, over a real page editor in a pane.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, outline } from '@theorem/automerge-editorjs'
import type { PageDocument, RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { DEFAULT_CONTEXT_ACTIONS } from '@/components/context-actions/defaults'
import type { ContextTarget } from '@/components/context-actions/context-actions'
import { useAnchorScroll, useAnchors } from '../commands/anchors'
import { blockReferenceAt, referenceAt } from '../commands/references'
import { FormatTab, InsertTab } from '../notes-shelf'
import { OUTLINE_TOOL, OutlineTool, dragSection } from '../outline/outline-tool'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'
import { headingsOf } from './page-headings'

const DOCUMENT = 'panels'
const PANE = 'note:panels'
const { happyDOM } = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

const BLOCKS: [id: string, level: number | null, text: string][] = [
  ['plan', 1, 'Plan'],
  ['risks', 2, 'Risks'],
  ['one', null, 'one'],
  ['next', 2, 'Next steps'],
  ['go', null, 'go'],
]
const planPage = () =>
  A.change(seedPage('intro', 'intro'), (doc: PageDocument) => {
    for (const [id, level, text] of BLOCKS)
      createBlock(
        doc,
        id,
        level === null
          ? { kind: 'paragraph', text }
          : { kind: 'heading', text, attrs: { level } },
        null,
        { at: 'last' },
      )
  })

function Anchored() {
  useAnchorScroll(DOCUMENT, PANE)
  return null
}

async function mount(editable = true) {
  const server = pagesServer({ documentId: DOCUMENT, page: planPage() })
  const database = memoryDatabase(new Map())
  const deps: PageDocumentDeps = {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson as unknown as RegistrationLike,
    csrfToken: async () => server.csrf,
  }
  const note: Note = {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
  const view = await render(
    <>
      <div data-note-pane={PANE}>
        <NotePageEditor note={note} deps={deps} />
      </div>
      <Anchored />
      <section id="outline">
        <OutlineTool subject={{ kind: 'note', key: DOCUMENT, paneId: PANE }} />
      </section>
      <section id="insert">
        <InsertTab paneId={PANE} />
      </section>
      <section id="format">
        <FormatTab paneId={PANE} />
      </section>
    </>,
  )
  const editor = await waitFor(() => {
    const open = pageEditorIn(PANE)
    return open?.controller.getState().ready ? open : undefined
  })
  const { container } = view
  const inputOf = (id: string) =>
    container.querySelector<HTMLElement>(
      `.ce-block[data-id="${id}"] [contenteditable]`,
    )!
  /** Selects `from` to `to` of a block's text. */
  const select = (id: string, from: number, to = from) =>
    act(async () => {
      const input = inputOf(id)
      input.focus()
      const range = document.createRange()
      range.setStart(input.firstChild!, from)
      range.setEnd(input.firstChild!, to)
      const selection = document.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
  const button = (panel: string, name: string) =>
    [...container.querySelectorAll<HTMLElement>(`#${panel} button`)].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
    )!
  const press = (panel: string, name: string) =>
    act(async () => button(panel, name).click())
  return { ...view, server, editor, inputOf, select, button, press }
}

test('a pane names its editor while it is open, and no longer', async () => {
  const { editor } = await mount()
  expect(editor.documentId).toBe(DOCUMENT)
  cleanup()
  expect(pageEditorIn(PANE)).toBeUndefined()
  expect(pageEditorIn(undefined)).toBeUndefined()
})

test('the outline lists the headings, indented, and marks the one the cursor is under', async () => {
  const { container, select } = await mount()
  const rows = [...container.querySelectorAll<HTMLElement>('#outline li')]
  expect(rows.map((r) => r.textContent)).toEqual([
    'Plan',
    'Risks',
    'Next steps',
  ])
  expect(rows[1]!.style.paddingInlineStart).toBe('12px')
  await select('one', 1)
  expect(
    container.querySelector('#outline [aria-current="location"]')?.textContent,
  ).toBe('Risks')
})

test('pressing a heading in the outline puts the cursor in it', async () => {
  const { press, editor } = await mount()
  await press('outline', 'Next steps')
  await waitFor(() => editor.controller.getState().focusedBlockId === 'next')
})

test('dragging a heading moves its section, as one undo step', async () => {
  const { editor } = await mount()
  const order = () => outline(editor.page()).ordered.map(([id]) => id)
  const before = order()
  await act(async () => void dragSection(editor, 'risks', 'next'))
  expect(order()).toEqual(['intro', 'plan', 'next', 'go', 'risks', 'one'])
  await act(async () => void dragSection(editor, 'risks', 'next'))
  expect(order()).toEqual(before)
  // Into its own section is nowhere to go.
  await act(async () => void dragSection(editor, 'plan', 'risks'))
  expect(order()).toEqual(before)
  await act(async () => void dragSection(editor, 'risks', 'next'))
  await act(
    async () =>
      void (await editor.controller.execute({
        action: 'history:undo',
        target: null,
      })),
  )
  expect(order()).toEqual(before)
  expect(headingsOf(editor.page()).map((h) => h.id)).toEqual([
    'plan',
    'risks',
    'next',
  ])
})

test('the Outline tab is for a note that has a page', () => {
  const subject = { key: 'x', paneId: 'p' }
  expect(
    OUTLINE_TOOL.applies({
      ...subject,
      kind: 'note',
      documentKind: 'authored',
    }),
  ).toBe(true)
  expect(OUTLINE_TOOL.applies({ ...subject, kind: 'record' })).toBe(false)
})

test('Insert puts a block after the one the cursor is in', async () => {
  const { press, select, editor } = await mount()
  await select('one', 1)
  await press('insert', 'Quote')
  const ids = await waitFor(() => {
    const order = outline(editor.page()).ordered.map(([id]) => id)
    return order.length === 7 ? order : undefined
  })
  const made = ids[ids.indexOf('one') + 1]!
  expect(blockView(editor.page(), made).kind).toBe('quote')
})

test('Format shows what the selection is, marks it, and changes its block', async () => {
  const { press, select, button, editor, inputOf } = await mount()
  await select('one', 1)
  expect(button('format', 'Text').getAttribute('aria-pressed')).toBe('true')
  expect(button('format', 'Bold').getAttribute('aria-disabled')).toBe('true')
  await select('one', 0, 3)
  expect(button('format', 'Bold').getAttribute('aria-disabled')).toBeNull()
  await press('format', 'Bold')
  await waitFor(() => inputOf('one').querySelector('b, strong'))
  await waitFor(
    () => button('format', 'Bold').getAttribute('aria-pressed') === 'true',
  )
  await press('format', 'Heading 2')
  await waitFor(() => blockView(editor.page(), 'one').kind === 'heading')
})

test('a read-only note offers nothing that can be pressed', async () => {
  const { button } = await mount(false)
  const quote = button('insert', 'Quote')
  expect(quote.getAttribute('aria-disabled')).toBe('true')
  expect(quote.title).not.toBe('')
})

test('a link names the heading above the cursor or its block, and an anchor goes back there', async () => {
  const { editor, select } = await mount()
  await select('go', 1)
  expect(referenceAt(DOCUMENT, editor)).toEndWith(
    `/notes/${DOCUMENT}#Next%20steps`,
  )
  expect(referenceAt(DOCUMENT)).toEndWith(`/notes/${DOCUMENT}`)
  expect(blockReferenceAt(DOCUMENT, editor)).toEndWith(`/notes/${DOCUMENT}#^go`)
  await act(async () => useAnchors.getState().request(DOCUMENT, '#Risks'))
  await waitFor(() => editor.controller.getState().focusedBlockId === 'risks')
  expect(useAnchors.getState().pending[DOCUMENT]).toBeUndefined()
})

test('Bold in the page menu marks the text it was opened on', async () => {
  const { editor, select, inputOf } = await mount()
  await select('one', 0, 3)
  const target: ContextTarget = {
    origin: 'page',
    sources: [],
    records: [],
    quote: 'one',
    toolsKey: PANE,
    selection: editor.controller.captureSelection() ?? undefined,
  }
  // The menu takes the focus.
  await act(async () => document.getSelection()!.removeAllRanges())
  const bold = DEFAULT_CONTEXT_ACTIONS.find((a) => a.id === 'edit.bold')!
  expect(bold.applies(target)).toBe(true)
  await act(
    async () =>
      void bold.run!({ target } as Parameters<NonNullable<typeof bold.run>>[0]),
  )
  await waitFor(() => inputOf('one').querySelector('b, strong'))
})

test('a reference held as a theorem-embed block is drawn beside its source', async () => {
  const { container, editor } = await mount()
  await act(async () => {
    editor.edit('seed', (session) =>
      session.createBlock(
        'held',
        {
          kind: 'code',
          text: '{"kind":"widget","id":"w1","title":"Sales board"}',
          attrs: { language: 'theorem-embed' },
        },
        null,
        { at: 'last' },
      ),
    )
  })
  await waitFor(() =>
    container
      .querySelector('.page-code-preview--embed')
      ?.textContent.includes('Sales board'),
  )
})
