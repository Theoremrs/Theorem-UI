import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createBlock, marksOf, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { noteHrefForTag, noteHrefForTarget } from '@/lib/pages/inline-syntax'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { EMBED_INSERT_SPECS } from './page-embed-actions'
import { pageEditorIn, usePageEditor } from './page-editors'

const DOCUMENT = 'note-page-paste'

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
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

function placeCaretAtStart(element: HTMLElement) {
  element.focus()
  const selection = document.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

describe('file paste & drop, Markdown paste, URL Weblink choice, and embed insert actions', () => {
  test('pasting an image uploads it as an image block, and dropping a PDF inserts an attachment block', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const uploaded: string[] = []
    const { container } = await render(
      <NotePageEditor
        note={noteOf(server)}
        deps={depsFor(server)}
        pasteDeps={{
          projectId: 'proj-1',
          upload: async (_pid, file) => {
            uploaded.push(file.name)
            return `upl_${file.name}`
          },
        }}
      />,
    )

    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    placeCaretAtStart(content)

    await act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: {
          files: [new File(['png'], 'diagram.png', { type: 'image/png' })],
          getData: () => '',
        },
      })
      content.dispatchEvent(paste)
    })

    await waitFor(
      () =>
        outline(server.doc).ordered.some(
          ([id]) => blockView(server.doc, id).kind === 'image',
        ),
      { timeout: 5000 },
    )

    await act(async () => {
      const drop = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(drop, 'dataTransfer', {
        value: {
          files: [
            new File(['%PDF'], 'Report.pdf', { type: 'application/pdf' }),
          ],
          types: ['Files'],
        },
      })
      container.querySelector('[data-note-page]')!.dispatchEvent(drop)
    })

    await waitFor(
      () =>
        outline(server.doc).ordered.some(
          ([id]) => blockView(server.doc, id).kind === 'attachment',
        ),
      { timeout: 5000 },
    )

    expect(uploaded).toEqual(['diagram.png', 'Report.pdf'])
    const blocks = outline(server.doc).ordered.map(([id]) =>
      blockView(server.doc, id),
    )
    expect(blocks.find((b) => b.kind === 'image')?.attrs).toMatchObject({
      upload_id: 'upl_diagram.png',
    })
    expect(blocks.find((b) => b.kind === 'attachment')?.attrs).toMatchObject({
      upload_id: 'upl_Report.pdf',
      name: 'Report.pdf',
    })
  })

  test('pasting structured Markdown creates heading, list and marked paragraph blocks', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const { container } = await render(
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    placeCaretAtStart(content)

    await act(async () => {
      const text = '# Plan\n\n- one\n- two\n\n**bold** and `code`'
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: {
          files: [],
          getData: (type: string) => (type === 'text/plain' ? text : ''),
        },
      })
      content.dispatchEvent(paste)
    })

    await waitFor(
      () => {
        const kinds = outline(server.doc).ordered.map(
          ([id]) => blockView(server.doc, id).kind,
        )
        return kinds.includes('heading') && kinds.includes('list')
      },
      { timeout: 5000 },
    )
    const blocks = outline(server.doc).ordered.map(([id]) =>
      blockView(server.doc, id),
    )
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'list', 'paragraph'])
    expect(blocks[0]?.text).toBe('Plan')
    expect(blocks[1]?.text).toBe('one\ntwo')
    expect(blocks[2]?.text).toBe('bold and code')
    expect(marksOf(server.doc, blocks[2]!.id)).toEqual(
      expect.arrayContaining([
        { name: 'bold', value: true, start: 0, end: 4 },
        { name: 'code', value: true, start: 9, end: 13 },
      ]),
    )
  })

  test('pasting a bare URL creates a link and offers Link, Bookmark and Weblink choices', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const weblinks: string[] = []
    const { container } = await render(
      <NotePageEditor
        note={noteOf(server)}
        deps={depsFor(server)}
        pasteDeps={{
          createWeblink: async (url) => {
            weblinks.push(url)
            return {
              objectId: 'obj_web',
              class: 'Weblink',
              embed: '![[Weblink/Field notes.md]]',
            }
          },
        }}
      />,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    placeCaretAtStart(content)

    await act(async () => {
      const url = 'https://example.com/field-notes'
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: {
          files: [],
          getData: (type: string) => (type === 'text/plain' ? url : ''),
        },
      })
      content.dispatchEvent(paste)
    })

    const bar = await waitFor(() =>
      container.querySelector<HTMLElement>('[data-url-choice]'),
    )
    expect(bar.textContent).toContain('Link')
    expect(bar.textContent).toContain('Bookmark')
    expect(bar.textContent).toContain('Weblink')

    const weblinkBtn = Array.from(bar.querySelectorAll('button')).find(
      (b) => b.textContent === 'Weblink',
    )!
    await act(async () => {
      weblinkBtn.click()
    })

    await waitFor(() => weblinks.length === 1)
    expect(weblinks).toEqual(['https://example.com/field-notes'])
    await waitFor(() => server.textOf('p1') === 'Field notes', {
      timeout: 5000,
    })
    expect(marksOf(server.doc, 'p1')).toContainEqual({
      name: 'link',
      value: '/notes?target=Weblink%2FField%20notes',
      start: 0,
      end: 11,
    })
  })

  test('Editorcn exposes Collection, Saved query, Page embed, Conversation and App insert actions', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Hello') })
    function Probe() {
      const editor = usePageEditor('pane-test')
      const ids =
        editor?.controller
          .describeActions(null)
          .filter((a) => a.group === 'insert')
          .map((a) => a.id) ?? []
      return <div data-insert-ids={ids.join(',')} />
    }
    const { container } = await render(
      <div data-note-pane="pane-test">
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
        <Probe />
      </div>,
    )
    await waitFor(() => {
      const attr =
        container.querySelector<HTMLElement>('[data-insert-ids]')?.dataset
          .insertIds ?? ''
      return attr.includes('insert:saved-query')
    })
    const ids = (
      container.querySelector<HTMLElement>('[data-insert-ids]')?.dataset
        .insertIds ?? ''
    ).split(',')
    for (const spec of EMBED_INSERT_SPECS) {
      expect(ids).toContain(spec.id)
    }
  })

  /** Pastes `data` into the first editable line of the open pane. */
  const pasteInto = async (content: HTMLElement, data: Record<string, string>, files: File[] = []) =>
    act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { files, types: Object.keys(data), getData: (type: string) => data[type] ?? '' },
      })
      content.dispatchEvent(paste)
    })

  test('an upload that finishes after its line was deleted goes in at the nearest line, not nowhere', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const server = pagesServer({
      documentId: DOCUMENT,
      page: A.change(seedPage('p1', ''), (doc) => {
        createBlock(doc, 'p2', { kind: 'paragraph', text: 'keep' }, null, { at: 'last' })
      }),
    })
    const { container } = await render(
      <div data-note-pane="pane-paste">
        <NotePageEditor
          note={noteOf(server)}
          deps={depsFor(server)}
          pasteDeps={{ projectId: 'proj-1', upload: async () => (await gate, 'upl_1') }}
        />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block[data-id="p1"] [contenteditable="true"]'),
    )
    const editor = pageEditorIn('pane-paste')!
    placeCaretAtStart(content)
    await pasteInto(content, {}, [new File(['png'], 'a.png', { type: 'image/png' })])
    await act(async () => {
      editor.edit('delete the line', (session) => session.trashBlock('p1'))
    })
    await act(async () => {
      release()
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    const kinds = outline(editor.page()).ordered.map(([id]) => blockView(editor.page(), id).kind)
    expect(kinds).toContain('image')
    expect(kinds).toContain('paragraph')
  })

  test('a paste into a field of the page belongs to the field, and a copy with a picture beside its text pastes the text', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Intro') })
    const uploaded: string[] = []
    const { container } = await render(
      <NotePageEditor
        note={noteOf(server)}
        deps={depsFor(server)}
        pasteDeps={{ projectId: 'proj-1', upload: async (_pid, file) => (uploaded.push(file.name), `upl_${file.name}`) }}
      />,
    )
    const content = await waitFor(() => container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
    placeCaretAtStart(content)
    // An address pasted into an input of the page (a table cell, an Address box): the field's, not the page's.
    const field = document.createElement('input')
    content.closest('.ce-block')!.appendChild(field)
    const seen = await act(async () => {
      const paste = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(paste, 'clipboardData', {
        value: { files: [new File(['png'], 'x.png', { type: 'image/png' })], getData: (type: string) => (type === 'text/plain' ? 'https://example.com/a' : '') },
      })
      field.dispatchEvent(paste)
      return paste.defaultPrevented
    })
    expect(seen).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(uploaded).toEqual([])
    expect(blockView(server.doc, 'p1').text).toBe('Intro')
    // Excel's copy: a picture of the cells beside their text and markup. The cells are what was copied.
    await pasteInto(
      content,
      { 'text/plain': 'a\tb\nc\td', 'text/html': '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>' },
      [new File(['png'], 'cells.png', { type: 'image/png' })],
    )
    await waitFor(
      () => outline(server.doc).ordered.some(([id]) => blockView(server.doc, id).kind === 'table'),
      { timeout: 5000 },
    )
    expect(uploaded).toEqual([])
  }, 30000)

  test('a file whose note was closed while it uploaded is still added to that note', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Intro') })
    const deps = depsFor(server)
    const { container } = await render(
      <div data-note-pane="pane-paste-closed">
        <NotePageEditor
          note={noteOf(server)}
          deps={deps}
          pasteDeps={{ projectId: 'proj-1', upload: async () => (await gate, 'upl_late') }}
        />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block[data-id="p1"] [contenteditable="true"]'),
    )
    placeCaretAtStart(content)
    await pasteInto(content, {}, [new File(['png'], 'late.png', { type: 'image/png' })])
    // The person closes the note while the file is still on its way.
    cleanup()
    await closePageDocuments()
    await act(async () => {
      release()
      await new Promise((resolve) => setTimeout(resolve, 600))
    })
    const found = outline(server.doc).ordered.map(([id]) => blockView(server.doc, id))
    expect(found.map((view) => view.kind)).toEqual(['paragraph', 'image'])
    expect(found[1]!.attrs.upload_id).toBe('upl_late')
  })

  test('a second paste while one uploads keeps the status of both until each finishes', async () => {
    const gates: Array<() => void> = []
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const { container } = await render(
      <div data-note-pane="pane-paste">
        <NotePageEditor
          note={noteOf(server)}
          deps={depsFor(server)}
          pasteDeps={{
            projectId: 'proj-1',
            upload: (_project, file) =>
              new Promise<string>((resolve) => gates.push(() => resolve(`upl_${file.name}`))),
          }}
        />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    placeCaretAtStart(content)
    await pasteInto(content, {}, [new File(['x'], 'one.png', { type: 'image/png' })])
    await pasteInto(content, {}, [new File(['x'], 'two.png', { type: 'image/png' })])
    const status = () =>
      Array.from(container.querySelectorAll('[role="status"]')).map((node) => node.textContent).join('|')
    expect(status()).toContain('one.png')
    expect(status()).toContain('two.png')
    await act(async () => {
      gates[0]!()
      await new Promise((resolve) => setTimeout(resolve, 200))
    })
    expect(status()).toContain('two.png')
    expect(status()).not.toContain('one.png')
  })

  test('Markdown is pasted as blocks even when the clipboard also carries rich text', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const { container } = await render(
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    placeCaretAtStart(content)
    await pasteInto(content, {
      'text/plain': '# Plan\n\n- one\n- two',
      'text/html': '<h1>Plan</h1><ul><li>one</li><li>two</li></ul>',
    })
    await waitFor(() =>
      outline(server.doc).ordered.some(([id]) => blockView(server.doc, id).kind === 'heading'),
    )
    expect(outline(server.doc).ordered.map(([id]) => blockView(server.doc, id).kind)).toEqual([
      'heading',
      'list',
    ])
  })

  test('our clipboard type is pasted as the blocks it holds, checked: a link it may not follow is dropped, what is not ours is the ordinary paste', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} />)
    const content = await waitFor(() => container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
    placeCaretAtStart(content)
    const ours = JSON.stringify({
      v: 1,
      blocks: [
        { id: 'taken', kind: 'checklist', text: 'a\nb', attrs: { checked: [false, true] } },
        { kind: 'paragraph', text: 'see this', marks: [{ start: 4, end: 8, mark: 'link', value: 'javascript:alert(1)' }, { start: 0, end: 3, mark: 'bold', value: true }] },
      ],
    })
    await pasteInto(content, { 'text/plain': 'a\nb\nsee this', 'application/x-theorem-blocks': ours })
    await waitFor(() => outline(server.doc).ordered.some(([id]) => blockView(server.doc, id).kind === 'checklist'))
    const rows = outline(server.doc).ordered.map(([id]) => blockView(server.doc, id))
    expect(rows.map((view) => view.kind)).toEqual(['checklist', 'paragraph'])
    expect(rows.map((view) => view.id)).not.toContain('taken')
    expect(marksOf(server.doc, rows[1]!.id).map((mark) => mark.name)).toEqual(['bold'])
  })
  test('a hostile copy in our type (an unknown kind) is not used: the clipboard\'s own words are pasted', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', '') })
    const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} />)
    const content = await waitFor(() => container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
    placeCaretAtStart(content)
    await pasteInto(content, {
      'text/plain': 'one\ntwo',
      'application/x-theorem-blocks': JSON.stringify({ v: 1, blocks: [{ kind: 'no-such-kind', text: 'evil' }] }),
    })
    await waitFor(() => outline(server.doc).ordered.some(([id]) => blockView(server.doc, id).text === 'two'))
    expect(outline(server.doc).ordered.map(([id]) => blockView(server.doc, id).text)).toEqual(['one', 'two'])
  })
  test('a pasted [[Note]] and #tag become the links typing them makes, between the words around the caret', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Intro DELETE ME tail') })
    const { container } = await render(
      <div data-note-pane="pane-paste-links">
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    const text = content.firstChild!
    content.focus()
    const range = document.createRange()
    range.setStart(text, 6)
    range.setEnd(text, 15)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    await pasteInto(content, { 'text/plain': '[[Road]] #trip' })
    await waitFor(() => blockView(server.doc, 'p1').text === 'Intro Road #trip tail')
    expect(marksOf(server.doc, 'p1').map((mark) => [mark.name, mark.value, mark.start, mark.end])).toEqual([
      ['link', noteHrefForTarget('Road'), 6, 10],
      ['link', noteHrefForTag('trip'), 11, 16],
    ])
  })

  test('pasted blocks take the place of the selected text', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Intro DELETE ME tail') })
    const { container } = await render(
      <div data-note-pane="pane-paste">
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    const text = content.firstChild!
    content.focus()
    const range = document.createRange()
    range.setStart(text, 6)
    range.setEnd(text, 15)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    await pasteInto(content, { 'text/plain': '# Plan\n\n- one' })
    await waitFor(() =>
      outline(server.doc).ordered.some(([id]) => blockView(server.doc, id).kind === 'heading'),
    )
    expect(blockView(server.doc, 'p1').text).toBe('Intro  tail')
  })

  test('the caret is after the last pasted block, so typing goes on from there', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: seedPage('p1', 'Intro ') })
    const { container } = await render(
      <div data-note-pane="pane-paste">
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </div>,
    )
    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    content.focus()
    const range = document.createRange()
    range.setStart(content.firstChild!, 6)
    range.collapse(true)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    await pasteInto(content, { 'text/plain': '# Plan\n\nLast words' })
    await waitFor(() => outline(server.doc).ordered.length === 3)
    const last = outline(server.doc).ordered.at(-1)![0]
    await waitFor(() => {
      const anchor = document.getSelection()?.anchorNode
      const holder = anchor && (anchor instanceof Element ? anchor : anchor.parentElement)
      return holder?.closest('.ce-block')?.getAttribute('data-id') === last
    })
    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorOffset).toBe('Last words'.length)
  })
})
