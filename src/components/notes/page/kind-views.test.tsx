// Notes' own kinds in the page editor, end to end: a page holding an image, a table and a transclusion,
// opened by `NotePageEditor` over the test pages server, drawn by `PageKindTool` through `KindPortals`,
// and edited through the page owner until the server holds the change.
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
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NOTE_KINDS } from './kind-tools'
import { referenceOf, tableRows } from './kind-views'
import { NotePageEditor } from './note-page-editor'
import {
  closeEngineDocuments as closePageDocuments,
  openEngineDocument as openPageDocument,
} from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'note-kinds-ui'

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

function page() {
  return A.change(createPage('seed'), (doc) => {
    createBlock(doc, 'p1', { kind: 'paragraph', text: 'Body' }, null, { at: 'last' })
    createBlock(doc, 'img', { kind: 'image', attrs: { upload_id: 'u1', caption: 'A cat' } }, null, { at: 'last' })
    createBlock(
      doc,
      'tbl',
      { kind: 'table', attrs: { rows: [['Name', 'Age'], ['Ada', '36']], with_headings: true } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'tx',
      {
        kind: 'transclusion',
        attrs: { source: JSON.stringify({ type: 'document', id: 'doc-2' }), body: 'Quoted text' },
      },
      null,
      { at: 'last' },
    )
  })
}

function filesPage() {
  return A.change(createPage('seed'), (doc) => {
    createBlock(
      doc,
      'file',
      { kind: 'attachment', attrs: { upload_id: 'u9', name: 'paper.pdf', size: 2048, mime: 'application/pdf' } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'web',
      {
        kind: 'bookmark',
        attrs: { url: 'https://a.example/x', title: 'An article', description: 'What it says' },
      },
      null,
      { at: 'last' },
    )
    createBlock(doc, 'bad', { kind: 'bookmark', attrs: { url: 'javascript:alert(1)' } }, null, { at: 'last' })
  })
}

/** Embeds another writer could have put any address in. */
function embedsPage() {
  return A.change(createPage('seed'), (doc) => {
    createBlock(doc, 'ok', { kind: 'embed', attrs: { url: 'https://a.example/watch' } }, null, { at: 'last' })
    createBlock(doc, 'js', { kind: 'embed', attrs: { url: 'javascript:alert(1)' } }, null, { at: 'last' })
    createBlock(doc, 'data', { kind: 'embed', attrs: { url: 'data:text/html,<script>alert(1)</script>' } }, null, {
      at: 'last',
    })
    createBlock(doc, 'tab', { kind: 'embed', attrs: { url: 'java\nscript:alert(1)' } }, null, { at: 'last' })
  })
}

function noteOf(server: PagesServer, editable = true): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: 'Body',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

const view = (container: HTMLElement, id: string) =>
  container.querySelector<HTMLElement>(`.ce-block[data-id="${id}"] .page-kind__view`)

async function commit(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus()
    input.value = value
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    input.blur()
  })
}

async function open(editable = true, held = page(), ready = 'tx', status?: (id: string, state: string) => void) {
  const server = pagesServer({ documentId: DOCUMENT, page: held })
  const deps = { ...depsFor(server), ...(status === undefined ? {} : { status }) }
  const { container } = await render(<NotePageEditor note={noteOf(server, editable)} deps={deps} />)
  await waitFor(() => view(container, ready))
  return { server, container, deps }
}

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

describe("Notes' own kinds in the page editor", () => {
  test('each is drawn from what the page holds, by its own view', async () => {
    const { container, deps } = await open()
    // The owner names their tools as the binding does, so the controls act on them.
    const opened = await openPageDocument(DOCUMENT, deps)
    expect(opened.owner.capabilities({ id: 'tbl', tool: 'pageKind_table' })).toMatchObject({
      kind: 'table',
      editable: true,
    })
    const caption = view(container, 'img')!.querySelector<HTMLInputElement>('input[aria-label="Caption"]')
    expect(caption?.value).toBe('A cat')
    const table = view(container, 'tbl')!
    expect([...table.querySelectorAll('th input')].map((cell) => (cell as HTMLInputElement).value)).toEqual([
      'Name',
      'Age',
    ])
    expect([...table.querySelectorAll('td input')].map((cell) => (cell as HTMLInputElement).value)).toEqual([
      'Ada',
      '36',
    ])
    const projection = view(container, 'tx')!
    expect(projection.textContent).toContain('From a note')
    expect(projection.textContent).toContain('document doc-2')
    expect(projection.textContent).toContain('Quoted text')
    expect(projection.querySelector('input')).toBeNull()
  })

  test("a table cell and an image caption are written through the owner and reach the server", async () => {
    const { server, container } = await open()
    const table = view(container, 'tbl')!
    const cell = table.querySelector<HTMLInputElement>('td input')!
    await commit(cell, 'Grace')
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]?.[0] === 'Grace', { timeout: 5000 })
    expect(tableRows(blockView(server.doc, 'tbl').attrs.rows)).toEqual([
      ['Name', 'Age'],
      ['Grace', '36'],
    ])
    // The view's own write keeps the view (Editor.js does not redraw it); React draws the page's grid in it.
    await waitFor(() => table.querySelectorAll('tr').length === 2 && cell.value === 'Grace')
    expect(view(container, 'tbl')).toBe(table)
    const addRow = [...table.querySelectorAll('button')].find((button) => button.textContent === 'Add row')!
    act(() => addRow.click())
    await waitFor(() => table.querySelectorAll('tr').length === 3)
    expect(view(container, 'tbl')).toBe(table)
    const caption = view(container, 'img')!.querySelector<HTMLInputElement>('input[aria-label="Caption"]')!
    await commit(caption, 'A dog')
    await waitFor(() => blockView(server.doc, 'img').attrs.caption === 'A dog', { timeout: 5000 })
  })

  test('a cell typed in and never left is written after the pause, and counted as unsaved until then', async () => {
    const { server, container } = await open()
    const cell = view(container, 'tbl')!.querySelector<HTMLInputElement>('td input')!
    await act(async () => {
      cell.focus()
      cell.value = 'Grace'
      // What typing makes (React reads `input`); the cell is not left.
      cell.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(document.activeElement).toBe(cell)
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]?.[0] === 'Grace', { timeout: 5000 })
  })

  test('a cell follows the page once what was typed in it is written, keeps the caret, and the text of a neighbour survives another writer', async () => {
    const { server, container, deps } = await open()
    const opened = await openPageDocument(DOCUMENT, deps)
    const cells = () => [...view(container, 'tbl')!.querySelectorAll<HTMLInputElement>('td input')]
    const type = async (cell: HTMLInputElement, text: string) =>
      act(async () => {
        cell.focus()
        cell.value = text
        cell.dispatchEvent(new Event('input', { bubbles: true }))
      })
    await type(cells()[0]!, 'a')
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]?.[0] === 'a', { timeout: 5000 })
    // Another writer (another tab, an undo) makes it "b": the field shows that, and its blur writes nothing back.
    const other = (cell: number, text: string) =>
      opened.owner.edit('another writer', (session) => {
        const grid = tableRows(blockView(session.doc, 'tbl').attrs.rows).map((line) => [...line])
        grid[1]![cell] = text
        session.setAttrs('tbl', { rows: grid }, opened.capabilities)
      })
    act(() => void other(0, 'b'))
    await waitFor(() => cells()[0]!.value === 'b', { timeout: 5000 })
    // The field was being typed in: the page's change (an undo) redraws it, and the caret is still in it.
    await waitFor(() => document.activeElement === cells()[0], { timeout: 5000 })
    act(() => cells()[0]!.blur())
    await new Promise((done) => setTimeout(done, 100))
    expect(tableRows(blockView(opened.session.doc, 'tbl').attrs.rows)[1]).toEqual(['b', '36'])
    // A neighbour's text, once written, is in the grid another writer changes: it is never put back as it was.
    await type(cells()[1]!, 'x')
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]?.[1] === 'x', { timeout: 5000 })
    act(() => void other(0, 'c'))
    await waitFor(() => cells()[0]!.value === 'c', { timeout: 5000 })
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]?.[0] === 'c', { timeout: 5000 })
    expect(tableRows(blockView(server.doc, 'tbl').attrs.rows)[1]).toEqual(['c', 'x'])
    expect(cells()[1]!.value).toBe('x')
  }, 20000)

  test('the caret goes back into a redrawn cell only when the redraw took it, never after a click elsewhere or another window', async () => {
    const { container, deps } = await open()
    const opened = await openPageDocument(DOCUMENT, deps)
    const cells = () => [...view(container, 'tbl')!.querySelectorAll<HTMLInputElement>('td input')]
    const other = (text: string) =>
      opened.owner.edit('another writer', (session) => {
        const grid = tableRows(blockView(session.doc, 'tbl').attrs.rows).map((line) => [...line])
        grid[1]![0] = text
        session.setAttrs('tbl', { rows: grid }, opened.capabilities)
      })
    const settle = () => new Promise((done) => setTimeout(done, 600))
    // A click on the blank page: the cell is left with nothing taking the focus.
    await act(async () => cells()[0]!.focus())
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      cells()[0]!.blur()
    })
    act(() => void other('b'))
    await waitFor(() => cells()[0]!.value === 'b', { timeout: 5000 })
    await settle()
    expect(document.activeElement === document.body || document.activeElement === null).toBe(true)
    // Another window: the browser blurs the field and the window.
    await act(async () => cells()[0]!.focus())
    await act(async () => {
      cells()[0]!.blur()
      window.dispatchEvent(new Event('blur'))
    })
    act(() => void other('c'))
    await waitFor(() => cells()[0]!.value === 'c', { timeout: 5000 })
    await settle()
    expect(document.activeElement === document.body || document.activeElement === null).toBe(true)
  }, 30000)

  test('the caret returns where it was, not to the end', async () => {
    const { container, deps } = await open()
    const opened = await openPageDocument(DOCUMENT, deps)
    const cells = () => [...view(container, 'tbl')!.querySelectorAll<HTMLInputElement>('td input')]
    await act(async () => {
      cells()[0]!.focus()
      cells()[0]!.setSelectionRange(1, 1)
    })
    await act(async () => cells()[0]!.blur())
    act(() => {
      opened.owner.edit('another writer', (session) => {
        session.setAttrs('tbl', { rows: [['Name', 'Age'], ['Adam', '36']] }, opened.capabilities)
      })
    })
    await waitFor(() => document.activeElement === cells()[0] && cells()[0]!.value === 'Adam', { timeout: 5000 })
    expect(cells()[0]!.selectionStart).toBe(1)
  }, 20000)

  test('the chip says saving while an address is only in its field, and saved once it is left', async () => {
    const states: string[] = []
    const { server, container } = await open(true, filesPage(), 'bad', (_id, state) => states.push(state))
    const field = view(container, 'web')!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!
    await act(async () => {
      field.focus()
      field.value = 'https://example.o'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await new Promise((done) => setTimeout(done, 2000))
    expect(states.at(-1)).toBe('saving')
    await act(async () => {
      field.blur()
    })
    await waitFor(() => String(blockView(server.doc, 'web').attrs.url) === 'https://example.o/', { timeout: 5000 })
    await waitFor(() => states.at(-1) === 'saved', { timeout: 8000 })
  }, 30000)

  describe('an address half-typed while another writer redraws its block', () => {
    const remoteTitle = (opened: Awaited<ReturnType<typeof openPageDocument>>, title: string) => {
      const peer = A.clone(opened.session.doc)
      const next = A.change(peer, (d: any) => {
        d.blocks.web.attrs.title = title
      })
      act(() => opened.session.importRemote(A.saveSince(next, A.getHeads(peer))))
    }
    const typeAddress = async (field: HTMLInputElement, text: string) =>
      act(async () => {
        field.focus()
        field.value = text
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })

    test('keeps what was typed, unwritten, in the redrawn field', async () => {
      const { server, container, deps } = await open(true, filesPage(), 'bad')
      const opened = await openPageDocument(DOCUMENT, deps)
      const field = () => view(container, 'web')!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!
      await typeAddress(field(), 'https://example.o')
      remoteTitle(opened, 'A new title')
      await waitFor(() => String(blockView(opened.session.doc, 'web').attrs.title) === 'A new title', { timeout: 5000 })
      await new Promise((done) => setTimeout(done, 1500))
      expect(field().value).toBe('https://example.o')
      // Not sent half-typed, and still counted as unsaved.
      expect(String(blockView(server.doc, 'web').attrs.url)).toBe('https://a.example/x')
    }, 30000)

    test('the note says saving until the field is left, then saved', async () => {
      const states: string[] = []
      const { server, container, deps } = await open(true, filesPage(), 'bad', (_id, state) => states.push(state))
      const opened = await openPageDocument(DOCUMENT, deps)
      const field = () => view(container, 'web')!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!
      await typeAddress(field(), 'https://example.o')
      // Another writer in this tab, whose write is sent (the page keeps its own text for the field).
      act(() => {
        opened.owner.edit('another writer', (session) => session.setAttrs('web', { url: 'https://b.example/y' }, opened.capabilities))
      })
      await waitFor(() => String(blockView(opened.session.doc, 'web').attrs.url) === 'https://b.example/y', { timeout: 5000 })
      await new Promise((done) => setTimeout(done, 3000))
      expect(states.at(-1)).toBe('saving')
      // The caret is back in the field (the redraw took it): leaving it writes what was typed.
      expect(document.activeElement).toBe(field())
      await act(async () => field().blur())
      await waitFor(() => String(blockView(server.doc, 'web').attrs.url) === 'https://example.o/', { timeout: 5000 })
      await waitFor(() => states.at(-1) === 'saved', { timeout: 8000 })
    }, 40000)

    test('a block that is gone leaves nothing to keep', async () => {
      const { container, deps } = await open(true, filesPage(), 'bad')
      const opened = await openPageDocument(DOCUMENT, deps)
      const field = () => view(container, 'web')?.querySelector<HTMLInputElement>('input[aria-label="Address"]')
      await typeAddress(field()!, 'https://example.o')
      act(() => {
        opened.owner.edit('another writer', (session) => session.trashBlock('web'))
      })
      await waitFor(() => view(container, 'web') === null, { timeout: 5000 })
      await new Promise((done) => setTimeout(done, 1500))
      // No field of that block, no unsaved text for it: the note settles.
      expect(container.querySelector('input[value="https://example.o"]')).toBeNull()
    }, 30000)
  })

  test('adding a row builds on the grid the page holds, not the one first drawn', async () => {
    const { server, container, deps } = await open()
    // The editor's own open page: what another writer in this tab (a highlight, a restore) changes.
    const opened = await openPageDocument(DOCUMENT, deps)
    const addRow = [...view(container, 'tbl')!.querySelectorAll('button')].find(
      (button) => button.textContent === 'Add row',
    )!
    act(() => {
      // The page changes, and the drawing still on screen (Editor.js redraws it later) is pressed.
      opened.owner.setAttrs('tbl', { rows: [['Name', 'Age'], ['Grace', '36']] })
      addRow.click()
    })
    await waitFor(() => tableRows(blockView(server.doc, 'tbl').attrs.rows).length === 3, { timeout: 5000 })
    expect(tableRows(blockView(server.doc, 'tbl').attrs.rows)).toEqual([
      ['Name', 'Age'],
      ['Grace', '36'],
      ['', ''],
    ])
  })

  test('a file and a bookmark show what the server read, and only their own fields are written', async () => {
    const { server, container } = await open(true, filesPage(), 'bad')
    const file = view(container, 'file')!
    expect(file.querySelector<HTMLInputElement>('input[aria-label="File name"]')?.value).toBe('paper.pdf')
    const web = view(container, 'web')!
    expect(web.textContent).toContain('An article')
    expect(web.textContent).toContain('What it says')
    // An address the web does not open is shown as words, never as a link.
    expect(view(container, 'bad')!.querySelector('a[href^="javascript"]')).toBeNull()
    expect(view(container, 'bad')!.textContent).toContain('javascript:alert(1)')
    await commit(file.querySelector<HTMLInputElement>('input[aria-label="File name"]')!, 'thesis.pdf')
    await waitFor(() => blockView(server.doc, 'file').attrs.name === 'thesis.pdf', { timeout: 5000 })
    await commit(web.querySelector<HTMLInputElement>('input[aria-label="Address"]')!, 'javascript:alert(2)')
    await commit(web.querySelector<HTMLInputElement>('input[aria-label="Address"]')!, 'b.example')
    await waitFor(() => String(blockView(server.doc, 'web').attrs.url).startsWith('https://b.example'), {
      timeout: 5000,
    })
    expect(blockView(server.doc, 'file').attrs).toMatchObject({ upload_id: 'u9', size: 2048, mime: 'application/pdf' })
    expect(blockView(server.doc, 'web').attrs).toMatchObject({ title: 'An article', description: 'What it says' })
  })

  test('a bookmark address is not sent half-typed: written when the field is left, not after the pause', async () => {
    // The server reads the page behind an address it is given (its title, description and image).
    const { server, container } = await open(true, filesPage(), 'bad')
    const field = view(container, 'web')!.querySelector<HTMLInputElement>('input[aria-label="Address"]')!
    const before = String(blockView(server.doc, 'web').attrs.url)
    await act(async () => {
      field.focus()
      field.value = 'https://example.o'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await new Promise((done) => setTimeout(done, 1500))
    expect(String(blockView(server.doc, 'web').attrs.url)).toBe(before)
    await act(async () => {
      field.value = 'https://example.org/a'
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.blur()
    })
    await waitFor(() => String(blockView(server.doc, 'web').attrs.url) === 'https://example.org/a', { timeout: 5000 })
  }, 20000)

  test('an embed opens only an address the web opens; any other stays text with its address shown', async () => {
    const { container } = await open(false, embedsPage(), 'tab')
    expect(view(container, 'ok')!.querySelector('a')?.getAttribute('href')).toBe('https://a.example/watch')
    for (const id of ['js', 'data', 'tab']) {
      const drawn = view(container, id)!
      expect(drawn.querySelector('a[href]')).toBeNull()
      expect(drawn.querySelector('[data-blocked-href]')).not.toBeNull()
    }
  })

  test('a note the person may not edit draws them without a single input', async () => {
    const { container } = await open(false)
    await waitFor(() => view(container, 'tbl')?.querySelector('td')?.textContent === 'Ada')
    for (const id of ['img', 'tbl', 'tx']) expect(view(container, id)?.querySelector('input')).toBeNull()
    expect(view(container, 'img')?.querySelector('figcaption')?.textContent).toBe('A cat')
  })

  test('the owner and the binding agree on every Notes kind, and references are read as stored', () => {
    for (const kind of NOTE_KINDS) {
      expect((registrationJson as { blocks: Array<{ kind: string }> }).blocks.some((b) => b.kind === kind)).toBe(true)
    }
    expect(referenceOf('{"type":"artifact","id":"a1"}')).toEqual({ type: 'artifact', id: 'a1' })
    expect(referenceOf('not json')).toBeUndefined()
    expect(tableRows([['a'], ['b', 'c']])).toEqual([
      ['a', ''],
      ['b', 'c'],
    ])
    expect(tableRows(undefined)).toEqual([['']])
  })

  test('a transclusion with pinnedRevision stays strictly read-only even when the target note is cached and editable', async () => {
    const pinnedDoc = A.change(createPage('seed'), (doc) => {
      createBlock(
        doc,
        'tx-pinned',
        {
          kind: 'transclusion',
          attrs: {
            source: JSON.stringify({
              type: 'document',
              id: 'doc-target',
              heading: 'Setup',
              pinnedRevision: '42',
            }),
            body: 'Frozen setup snapshot',
          },
        },
        null,
        { at: 'last' },
      )
    })
    const { container } = await open(true, pinnedDoc, 'tx-pinned')
    const projection = view(container, 'tx-pinned')!
    expect(
      projection.querySelector('[data-pinned-revision="42"]'),
    ).not.toBeNull()
    expect(projection.textContent).toContain('Pinned at revision 42')
    expect(projection.textContent).toContain('Frozen setup snapshot')
    expect(projection.querySelector('[data-transclusion-live]')).toBeNull()
    expect(projection.querySelector('[contenteditable="true"]')).toBeNull()
  })
})
