// SOURCING: the mounted Notes editor (`NoteEngineEditor`) over a fake Documents
// v2 authority, with real Editor.js and the real Automerge page binding -- the
// same harness as `note-engine-editor.test.tsx`, with a page that NESTS.
//
// What these cases hold: a block's children are drawn in the note in reading
// order, indented under their parent (the binding's `data-depth`), from the
// SAME page -- typing in a child is one edit of the one canonical document, and
// undo is the page's own, so a child's identity and place survive both.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, createPage, PageSession } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import { closeEngineDocuments, openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'
import { NotePageEditor as NoteEngineEditor } from '../page/note-page-editor'
import { pagesServer } from './test-pages'

const DOCUMENT = 'note-nested-1'

interface Seed {
  readonly server: ReturnType<typeof pagesServer>
  readonly deps: EngineDocumentDeps
  readonly bytes: Uint8Array
  readonly revision: { position: bigint; contentDigest: string }
  /** `intro`, `section`, and `section`'s two children. */
  readonly blocks: readonly string[]
}

async function digestOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** A page whose second root holds two children. */
async function seed(): Promise<Seed> {
  const session = new PageSession(createPage('seed'))
  const add = (id: string, text: string, parent: string | null): void => {
    session.createBlock(id, { kind: 'paragraph', text }, parent, { at: 'last' })
  }
  add('intro', 'Intro', null)
  add('section', 'Section', null)
  add('first', 'First child', 'section')
  add('second', 'Second child', 'section')
  const server = pagesServer({
    documentId: DOCUMENT,
    contentDigest: true,
    page: session.doc,
  })
  server.position = 3n
  const bytes = A.save(session.doc)
  const database = memoryDatabase()
  return {
    server,
    bytes,
    revision: { position: 3n, contentDigest: await digestOf(bytes) },
    blocks: ['intro', 'section', 'first', 'second'],
    deps: {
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
      csrfToken: async () => server.csrf,
      status: () => undefined,
    },
  }
}

function noteFor(source: Seed): Note {
  return {
    documentId: DOCUMENT,
    title: 'Section',
    markdown: 'Intro',
    savedMarkdown: 'Intro',
    revision: source.revision,
    canonical: source.bytes,
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
  }
}

/** The Editor.js holder for a page block id. */
function blockHolder(container: HTMLElement, block: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `.ce-block[data-id="${block}"]`,
  )
  if (element === null) throw new Error(`no block ${block}`)
  return element
}

/** The editable element presenting `block`. */
function blockElement(container: HTMLElement, block: string): HTMLElement {
  const holder = blockHolder(container, block)
  return holder.querySelector<HTMLElement>('[contenteditable="true"]') ?? holder
}

/** Append text the way a browser's insertion does: a text node and an input. */
function type(element: HTMLElement, text: string): void {
  const doc = element.ownerDocument
  element.append(doc.createTextNode(text))
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

const drawn = (container: HTMLElement, block: string): string =>
  blockHolder(container, block).textContent

afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

describe('a nested page in the Notes editor', () => {
  test('draws children in reading order, indented under their parent', async () => {
    const source = await seed()
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={source.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 4,
    )

    const order = [
      ...container.querySelectorAll<HTMLElement>('.ce-block[data-id]'),
    ].map((element) => element.dataset.id)
    expect(order).toEqual(['intro', 'section', 'first', 'second'])
    expect(drawn(container, 'intro')).toBe('Intro')
    expect(drawn(container, 'first')).toBe('First child')
    expect(drawn(container, 'second')).toBe('Second child')
    // The binding draws the tree as indent: the two children sit one level in.
    expect(blockHolder(container, 'intro').dataset.depth).toBe('0')
    expect(blockHolder(container, 'section').dataset.depth).toBe('0')
    expect(blockHolder(container, 'first').dataset.depth).toBe('1')
    expect(blockHolder(container, 'second').dataset.depth).toBe('1')
  })

  test('typing in a child is one edit of the one page, and keeps its place', async () => {
    const source = await seed()
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={source.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 4,
    )

    await act(async () => {
      type(blockElement(container, 'first'), '!')
    })
    await act(async () => {
      root.unmount()
    })

    await waitFor(() => source.server.applied.length === 1)
    const document = await openEngineDocument(DOCUMENT, source.deps)
    const view = blockView(document.session.doc, 'first')
    expect(view.text).toBe('First child!')
    // Its identity and its parent are the page's, not the editor's.
    expect(view.parent).toBe('section')
    expect(blockView(document.session.doc, 'second').parent).toBe('section')
    expect(blockView(document.session.doc, 'section').parent).toBeNull()
  })

  test('undo reverts the child’s edit, not the tree', async () => {
    const source = await seed()
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={source.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 4,
    )

    const child = blockElement(container, 'first')
    await act(async () => {
      type(child, '!')
    })
    // The binding owns undo: it flushes what the DOM holds, then undoes the
    // page's own last step.
    await act(async () => {
      child.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await act(async () => {
      root.unmount()
    })

    await waitFor(() => source.server.applied.length === 1)
    const document = await openEngineDocument(DOCUMENT, source.deps)
    expect(blockView(document.session.doc, 'first').text).toBe('First child')
    expect(blockView(document.session.doc, 'first').parent).toBe('section')
    expect(blockView(document.session.doc, 'second').text).toBe('Second child')
  })
})
