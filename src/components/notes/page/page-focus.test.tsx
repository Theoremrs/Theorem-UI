// SOURCING: bun:test mounting the real NotePageEditor over the sync test server, as note-page-editor.test does.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { focusPage } from './page-focus'
import { NotePageEditor } from './note-page-editor'
import { places } from './pane-place'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'page-focus'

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

const noteOf = (server: PagesServer): Note => ({
  documentId: DOCUMENT,
  title: 'Note',
  markdown: 'Body',
  revision: { position: 1n, contentDigest: 'sha256:x' },
  canonical: A.save(server.doc),
  documentKind: 'authored',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
})

afterEach(async () => {
  cleanup()
  // A closed pane keeps its caret for the next time; each test opens a note nobody has left.
  places.clear()
  await closePageDocuments()
})

describe('where the caret goes when a page opens to be written in', () => {
  test('into the first line once the page is open, never while it is still inert', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    // A browser does not focus what is inert: record what the page was when each line was asked to focus.
    const asked: boolean[] = []
    const real = HTMLElement.prototype.focus
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      if (this.isContentEditable) asked.push(this.closest('[inert]') !== null)
      return real.call(this, options)
    }
    try {
      const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} autoFocus />)
      const line = await waitFor(() => container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
      await waitFor(() => asked.length > 0 || null)
      expect(asked.at(-1)).toBe(false)
      expect(document.activeElement).toBe(line)
    } finally {
      HTMLElement.prototype.focus = real
    }
  })

  test('into the text under the point a card was double-clicked at', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const original = document.caretPositionFromPoint
    document.caretPositionFromPoint = () => {
      const line = document.querySelector('.ce-block [contenteditable="true"]')!
      return { offsetNode: line.firstChild!, offset: 2 } as unknown as CaretPosition
    }
    try {
      const mounted = await render(
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} autoFocus={{ x: 40, y: 20 }} />,
      )
      const line = await waitFor(() => mounted.container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
      await waitFor(() => document.activeElement === line || null)
      expect(document.getSelection()?.anchorNode).toBe(line.firstChild)
      expect(document.getSelection()?.anchorOffset).toBe(2)
    } finally {
      document.caretPositionFromPoint = original
    }
  })

  test('a page is not focused when it was not asked to be', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const { container } = await render(<NotePageEditor note={noteOf(server)} deps={depsFor(server)} />)
    const line = await waitFor(() => container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(document.activeElement).not.toBe(line)
  })
})

describe('a point on something that cannot take a caret', () => {
  // A picture under the point: the caret goes to the nearest line that can take one, not nowhere.
  const bindingOf = (rects: [number, number][], takes: boolean[]) => {
    const calls: [string, number][] = []
    const binding = {
      editor: {
        blocks: {
          getBlocksCount: () => rects.length,
          getBlockByIndex: (index: number) => ({
            id: `b${index}`,
            holder: {
              getBoundingClientRect: () => ({ top: rects[index]![0], bottom: rects[index]![1] }),
              querySelector: () => (takes[index] ? {} : null),
            },
          }),
        },
      },
      setCaret: (id: string, offset: number) => {
        calls.push([id, offset])
        return true
      },
    } as unknown as PageBinding
    return { binding, calls }
  }

  test('the line above a picture takes it, at its end', () => {
    const { binding, calls } = bindingOf([[0, 30], [30, 200]], [true, false])
    focusPage(binding, document.createElement('div'), { x: 10, y: 100 })
    // The picture is nearest (the point is inside it) and has no text; the line above takes the caret.
    expect(calls).toEqual([['b0', Number.MAX_SAFE_INTEGER]])
  })

  test('the line level with the point takes it at its start', () => {
    const { binding, calls } = bindingOf([[0, 30], [30, 200]], [true, true])
    focusPage(binding, document.createElement('div'), { x: 10, y: 10 })
    expect(calls).toEqual([['b0', 0]])
  })
})
