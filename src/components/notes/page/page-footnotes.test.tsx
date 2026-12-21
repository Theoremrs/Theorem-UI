// SOURCING: ./page-footnotes read against a page and over the real mounted NotePageEditor.
import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, createPage } from '@theorem/automerge-editorjs'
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
import { footnoteAt, footnotePlaces, jumpTarget } from './page-footnotes'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'page-footnotes'
const PANE = 'pane-footnotes'

const page = () =>
  A.change(createPage('seed'), (doc) => {
    createBlock(
      doc,
      'a',
      { kind: 'paragraph', text: 'First claim[^1] and a second[^2].' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'b',
      { kind: 'paragraph', text: 'Another use of it[^1].' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'd1',
      { kind: 'paragraph', text: '[^1]: The source of the claim.' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'd2',
      { kind: 'paragraph', text: '[^2]: A second source.' },
      null,
      { at: 'last' },
    )
  })

describe('footnote jumps', () => {
  test('a mark is told from its note by where the caret is', () => {
    expect(footnoteAt('First claim[^1] and', 13)).toEqual({
      id: '1',
      role: 'reference',
    })
    expect(footnoteAt('First claim[^1] and', 3)).toBeUndefined()
    expect(footnoteAt('[^1]: The source', 2)).toEqual({
      id: '1',
      role: 'definition',
    })
    expect(footnoteAt('[^1]: The source', 10)).toBeUndefined()
  })

  test('a mark goes to its note, and a note goes back to where it was jumped from, else the first mark', () => {
    const doc = page()
    expect(footnotePlaces(doc, '1')).toMatchObject({
      definition: { blockId: 'd1' },
    })
    expect(
      footnotePlaces(doc, '1').references.map((place) => place.blockId),
    ).toEqual(['a', 'b'])
    expect(jumpTarget(doc, { blockId: 'b', offset: 20 }, undefined)).toEqual({
      blockId: 'd1',
      offset: 5,
    })
    expect(jumpTarget(doc, { blockId: 'd1', offset: 2 }, undefined)).toEqual({
      blockId: 'a',
      offset: 15,
    })
    expect(
      jumpTarget(
        doc,
        { blockId: 'd1', offset: 2 },
        { blockId: 'b', offset: 20 },
      ),
    ).toEqual({ blockId: 'b', offset: 21 })
    expect(
      jumpTarget(doc, { blockId: 'a', offset: 0 }, undefined),
    ).toBeUndefined()
  })
})

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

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

describe('footnote jumps in the editor', () => {
  test('Cmd-click on a mark moves the caret to its note, and on the note back to the mark', async () => {
    const server = pagesServer({ documentId: DOCUMENT, page: page() })
    const note: Note = {
      documentId: DOCUMENT,
      title: 'Note',
      markdown: '',
      savedMarkdown: '',
      revision: { position: 1n, contentDigest: 'sha256:x' },
      canonical: A.save(server.doc),
      documentKind: 'authored',
      editable: true,
      origin: { kind: 'user_authored' } as Note['origin'],
      retired: false,
    }
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor note={note} deps={depsFor(server)} />
      </div>,
    )
    const text = await waitFor(
      () =>
        container.querySelector<HTMLElement>(
          '.ce-block[data-id="b"] [contenteditable="true"]',
        )?.firstChild,
    )
    const editor = pageEditorIn(PANE)!
    const caretIn = async (node: Node, offset: number, withCmd = true) =>
      act(async () => {
        const range = document.createRange()
        range.setStart(node, offset)
        range.collapse(true)
        document.getSelection()!.removeAllRanges()
        document.getSelection()!.addRange(range)
        node.parentElement!.dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            metaKey: withCmd,
          }),
        )
      })
    const at = () => {
      const selection = editor.controller.captureSelection()
      return selection?.kind === 'caret' ? selection.at : undefined
    }
    await caretIn(text, 20)
    await waitFor(() => at()?.blockId === 'd1')
    expect(at()).toEqual({ blockId: 'd1', offset: 5 })
    const definition = container.querySelector<HTMLElement>(
      '.ce-block[data-id="d1"] [contenteditable="true"]',
    )!.firstChild!
    await caretIn(definition, 2)
    await waitFor(() => at()?.blockId === 'b')
    // Without Cmd or Ctrl a click is only a click.
    await caretIn(text, 20, false)
    expect(at()?.blockId).toBe('b')
  })
})
