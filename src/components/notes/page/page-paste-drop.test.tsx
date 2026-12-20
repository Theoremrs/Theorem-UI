import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { EMBED_INSERT_SPECS } from './page-embed-actions'
import { usePageEditor } from './page-editors'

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
    registration: async () => registrationJson as unknown as RegistrationLike,
    csrfToken: async () => server.csrf,
  }
}

function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' } as Note['revision'],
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
})
