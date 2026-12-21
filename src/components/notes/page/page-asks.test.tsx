// SOURCING: bun:test over the real mounted NotePageEditor, the ask store (lib/documents/ask-store) holding an
// ask the way a finished run leaves it, and a stand-in for the CSS Custom Highlight API, which the test DOM
// lacks, so what is coloured can be read back as text.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  setMark,
} from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { useDocumentAsks } from '@/lib/documents/ask-store'
import type { Ask } from '@/lib/documents/ask-store'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageAsksKey } from './page-asks'
import { pageEditorIn } from './page-editors'

const DOCUMENT = 'page-asks'
const PANE = 'pane-page-asks'
const KEY = pageAsksKey(DOCUMENT)

class FakeHighlight extends Set<Range> {
  constructor(...ranges: Range[]) {
    super(ranges)
  }
}
const registry = new Map<string, FakeHighlight>()
const painted = (name: string) =>
  [...(registry.get(name) ?? [])].map((range) => range.toString())

const realCss = globalThis.CSS
beforeEach(() => {
  registry.clear()
  ;(globalThis as unknown as { Highlight: unknown }).Highlight = FakeHighlight
  // The test DOM's CSS object takes no new members, so it is stood in for, keeping `escape`.
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    writable: true,
    value: { escape: realCss.escape.bind(realCss), highlights: registry },
  })
})
afterEach(async () => {
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    writable: true,
    value: realCss,
  })
  cleanup()
  await closePageDocuments()
  useDocumentAsks.setState({ asks: {}, threads: {} })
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
function noteOf(server: PagesServer): Note {
  return {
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
}

const page = () =>
  A.change(createPage('seed'), (doc) => {
    createBlock(
      doc,
      'p1',
      { kind: 'paragraph', text: 'The quick brown fox' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p2',
      { kind: 'paragraph', text: 'jumps over the lazy dog' },
      null,
      { at: 'last' },
    )
  })

const askWith = (marks: Ask['marks'], extra: Partial<Ask> = {}): Ask => ({
  id: 'ask-1',
  question: 'Tighten this',
  passage: { exact: 'brown fox', prefix: 'The quick ', suffix: '' },
  part: 'selected passage',
  reply: 'Here is what I would change.',
  marks,
  edits: {},
  status: 'done',
  ...extra,
})

async function mount(ask: Ask, source = page()) {
  const server = pagesServer({ documentId: DOCUMENT, page: source })
  useDocumentAsks.getState().add(KEY, ask)
  const view = await render(
    <div data-note-pane={PANE}>
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
    </div>,
  )
  await waitFor(() => pageEditorIn(PANE))
  return { server, editor: pageEditorIn(PANE)!, ...view }
}
const button = (container: HTMLElement, label: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent.trim() === label,
  )

describe('an ask on a note page', () => {
  test('its passage, comments, highlights and edits to review are coloured where their text is', async () => {
    const { container } = await mount(
      askWith([
        {
          markId: 'c1',
          kind: 'comment',
          quote: { exact: 'lazy dog' },
          body: 'Which dog?',
        },
        { markId: 'h1', kind: 'highlight', quote: { exact: 'quick' } },
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'jumps over' },
          replacement: 'leaps over',
        },
      ]),
    )
    await waitFor(() => painted('note-ask-passage').length > 0)
    expect(painted('note-ask-passage')).toEqual(['brown fox'])
    expect(painted('note-ask-comment')).toEqual(['lazy dog'])
    expect(painted('note-ask-highlight')).toEqual(['quick'])
    expect(painted('note-ask-edit')).toEqual(['jumps over'])
    const card = container.querySelector('[data-ask-marks="ask-1"]')!
    expect(card.textContent).toContain('1 comment')
    expect(card.textContent).toContain('1 highlight')
    expect(card.textContent).toContain('1 edit to review')
    expect(
      card.querySelector('[data-ask-comment="c1"]')?.textContent,
    ).toContain('Which dog?')
  })

  test('an edit waits for a decision: Apply writes it as one undo step, keeping the link it covers', async () => {
    const source = A.change(page(), (doc) => {
      setMark(doc, 'p1', 10, 19, 'link', 'https://example.com/fox', 'none')
    })
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'brown fox' },
          replacement: 'red fox',
        },
      ]),
      source,
    )
    const apply = await waitFor(() => button(container, 'Apply'))
    expect(blockView(editor.page(), 'p1').text).toBe('The quick brown fox')
    await act(async () => {
      apply.click()
    })
    expect(blockView(editor.page(), 'p1').text).toBe('The quick red fox')
    expect(
      marksOf(editor.page(), 'p1').find((mark) => mark.name === 'link'),
    ).toMatchObject({
      start: 10,
      end: 17,
    })
    expect(useDocumentAsks.getState().asks[KEY]![0]!.edits).toEqual({
      e1: 'applied',
    })
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(blockView(editor.page(), 'p1').text).toBe('The quick brown fox')
  })

  test('Dismiss leaves the text alone and takes the edit off the list', async () => {
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'brown fox' },
          replacement: 'red fox',
        },
      ]),
    )
    const dismiss = await waitFor(() => button(container, 'Dismiss'))
    await act(async () => {
      dismiss.click()
    })
    expect(blockView(editor.page(), 'p1').text).toBe('The quick brown fox')
    expect(useDocumentAsks.getState().asks[KEY]![0]!.edits).toEqual({
      e1: 'dismissed',
    })
    expect(container.querySelector('[data-ask-edit="e1"]')).toBeNull()
  })

  test('several edits apply together as one undo step, across paragraphs, and the ones not found are named', async () => {
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'quick' },
          replacement: 'slow',
        },
        {
          markId: 'e2',
          kind: 'edit',
          quote: { exact: 'lazy dog' },
          replacement: 'sleepy cat',
        },
        {
          markId: 'e3',
          kind: 'edit',
          quote: { exact: 'not in the note' },
          replacement: 'x',
        },
      ]),
    )
    const all = await waitFor(() => button(container, 'Apply all 2 edits'))
    expect(container.querySelector('[data-ask-marks]')?.textContent).toContain(
      '1 not found',
    )
    await act(async () => {
      all.click()
    })
    expect(
      outline(editor.page()).ordered.map(
        ([id]) => blockView(editor.page(), id).text,
      ),
    ).toEqual(['The slow brown fox', 'jumps over the sleepy cat'])
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    expect(
      outline(editor.page()).ordered.map(
        ([id]) => blockView(editor.page(), id).text,
      ),
    ).toEqual(['The quick brown fox', 'jumps over the lazy dog'])
  })

  test('an edit whose text the person has since changed is not applied to the wrong place', async () => {
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'brown fox' },
          replacement: 'red fox',
        },
      ]),
    )
    const apply = await waitFor(() => button(container, 'Apply'))
    await act(async () => {
      editor.edit('person edits', (session) => {
        session.deleteText('p1', 10, 9)
        session.insertText('p1', 10, 'grey wolf')
      })
    })
    await act(async () => {
      apply.click()
    })
    expect(blockView(editor.page(), 'p1').text).toBe('The quick grey wolf')
    expect(useDocumentAsks.getState().asks[KEY]![0]!.edits).toEqual({
      e1: 'missing',
    })
  })

  test('a replacement of several paragraphs becomes several blocks, and the ask finds its passage again', async () => {
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'brown fox' },
          replacement: 'red fox\n\nAnd a second thought',
        },
      ]),
    )
    const apply = await waitFor(() => button(container, 'Apply'))
    await act(async () => {
      apply.click()
    })
    expect(
      outline(editor.page()).ordered.map(
        ([id]) => blockView(editor.page(), id).text,
      ),
    ).toEqual([
      'The quick red fox',
      'And a second thought',
      'jumps over the lazy dog',
    ])
    expect(
      useDocumentAsks.getState().asks[KEY]![0]!.quotes?.['ask-1']?.exact,
    ).toBe('red fox\n\nAnd a second thought')
  })
})
