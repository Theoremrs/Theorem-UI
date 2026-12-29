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
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageAsksKey } from './page-asks'
import { askTextOf } from './page-ask-marks'
import type { PageAsk } from './page-ask-marks'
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

async function mount(ask: PageAsk | null, source = page(), legacy = false) {
  const server = pagesServer({ documentId: DOCUMENT, page: source })
  if (ask) {
    const recorded: PageAsk = legacy
      ? ask
      : {
          pageSource: {
            heads: A.getHeads(source),
            passage: { from: 0, to: askTextOf(source).fullText.length },
          },
          ...ask,
        }
    useDocumentAsks.getState().add(KEY, recorded)
  }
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

  test('a stale Apply cannot replace an identical quote in another block', async () => {
    const source = A.change(page(), (doc) => {
      createBlock(
        doc,
        'duplicate',
        { kind: 'paragraph', text: 'The quick brown fox' },
        null,
        { at: 'last' },
      )
    })
    const { editor, container } = await mount(
      {
        ...askWith([
          {
            markId: 'e1',
            kind: 'edit',
            quote: { exact: 'brown fox' },
            replacement: 'red fox',
          },
        ]),
        pageSource: {
          heads: A.getHeads(source),
          passage: { from: 10, to: 19 },
        },
      },
      source,
    )
    const apply = await waitFor(() => button(container, 'Apply'))
    await act(async () => {
      editor.edit('person edits', (session) => {
        session.deleteText('p1', 10, 9)
        session.insertText('p1', 10, 'grey wolf')
      })
      apply.click()
    })
    expect(blockView(editor.page(), 'p1').text).toBe('The quick grey wolf')
    expect(blockView(editor.page(), 'duplicate').text).toBe(
      'The quick brown fox',
    )
    expect(useDocumentAsks.getState().asks[KEY]![0]!.edits).toEqual({
      e1: 'missing',
    })
  })

  test('a stale Apply refuses when an identically retyped middle block replaced its original characters', async () => {
    const texts = ['First block', 'Middle block', 'Last block']
    const source = A.change(createPage('seed'), (doc) => {
      for (const [index, text] of texts.entries())
        createBlock(doc, `b${index}`, { kind: 'paragraph', text }, null, {
          at: 'last',
        })
    })
    const quote = { exact: texts.join('\n\n') }
    const { editor, container } = await mount(
      askWith(
        [
          {
            markId: 'e1',
            kind: 'edit',
            quote,
            replacement: 'The proposal would remove all three.',
          },
        ],
        { passage: quote },
      ),
      source,
    )
    const apply = await waitFor(() => button(container, 'Apply'))
    await act(async () => {
      editor.edit('person retypes the middle block', (session) => {
        session.deleteText('b1', 0, texts[1]!.length)
        session.insertText('b1', 0, texts[1]!)
      })
      apply.click()
    })
    expect(
      outline(editor.page()).ordered.map(
        ([id]) => blockView(editor.page(), id).text,
      ),
    ).toEqual(texts)
    expect(useDocumentAsks.getState().asks[KEY]?.[0]?.edits).toEqual({
      e1: 'missing',
    })
  })

  test('an approved edit repaints overlapping notes from other asks and undo restores their exact original blocks', async () => {
    const source = A.change(page(), (doc) => {
      createBlock(
        doc,
        'duplicate',
        { kind: 'paragraph', text: 'The quick brown fox' },
        null,
        { at: 'last' },
      )
    })
    const quote = { exact: 'brown fox', prefix: 'The quick ' }
    const pageSource = {
      heads: A.getHeads(source),
      passage: { from: 10, to: 19 },
    }
    const other: PageAsk = {
      ...askWith(
        [
          {
            markId: 'c1',
            kind: 'comment',
            quote,
            body: 'Comment from another ask',
          },
          {
            markId: 'e2',
            kind: 'edit',
            quote,
            replacement: 'a different rewrite',
          },
        ],
        { id: 'other', passage: quote },
      ),
      pageSource,
    }
    const note: PageAsk = {
      ...askWith([], { id: 'margin', author: 'person', passage: quote }),
      pageSource,
    }
    useDocumentAsks.getState().add(KEY, other)
    useDocumentAsks.getState().add(KEY, note)
    const { editor, container } = await mount(
      {
        ...askWith(
          [
            {
              markId: 'c1',
              kind: 'comment',
              quote,
              body: 'Comment from the active ask',
            },
            { markId: 'e1', kind: 'edit', quote, replacement: 'red fox' },
          ],
          { passage: quote },
        ),
        pageSource,
      },
      source,
    )
    const initiatingCard = await waitFor(() =>
      container.querySelector<HTMLElement>('[data-margin-card="ask-1"]'),
    )
    const otherCard = container.querySelector<HTMLElement>(
      '[data-margin-card="other"]',
    )!
    const apply = await waitFor(() => button(initiatingCard, 'Apply'))
    expect(button(otherCard, 'Apply')).toBeDefined()
    await act(async () => apply.click())
    await waitFor(
      () =>
        painted('note-ask-comment').length === 2 &&
        painted('note-ask-passage-person')[0] === 'red fox',
    )
    expect(painted('note-ask-comment')).toEqual(['red fox', 'red fox'])
    expect(button(otherCard, 'Apply')).toBeUndefined()
    const saved: readonly PageAsk[] = useDocumentAsks.getState().asks[KEY] ?? []
    expect(
      saved.find((ask) => ask.id === 'other')?.displayTargets?.c1?.pieces[0]
        ?.blockId,
    ).toBe('p1')
    expect(saved.find((ask) => ask.id === 'margin')?.pageSource).toEqual(
      pageSource,
    )
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    await waitFor(
      () =>
        painted('note-ask-comment')[0] === 'brown fox' &&
        painted('note-ask-passage-person')[0] === 'brown fox',
    )
    expect(painted('note-ask-passage')).toEqual(['brown fox', 'brown fox'])
    expect(painted('note-ask-comment')).toEqual(['brown fox', 'brown fox'])
    expect(painted('note-ask-passage-person')).toEqual(['brown fox'])
    for (const name of [
      'note-ask-passage',
      'note-ask-comment',
      'note-ask-passage-person',
    ]) {
      for (const range of registry.get(name) ?? [])
        expect(
          range.startContainer.parentElement
            ?.closest('.ce-block')
            ?.getAttribute('data-id'),
        ).toBe('p1')
    }
    expect(button(container, 'Apply')).toBeUndefined()
    await act(async () => {
      await editor.controller.execute({ action: 'history:redo', target: null })
    })
    await waitFor(() => painted('note-ask-passage-person')[0] === 'red fox')
    expect(painted('note-ask-comment')).toEqual(['red fox', 'red fox'])
    expect(button(container, 'Apply')).toBeUndefined()
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
      editor.edit('insert before restored comment', (session) => {
        session.insertText('p1', 0, 'Yesterday: ')
      })
    })
    await waitFor(() => painted('note-ask-passage-person')[0] === 'brown fox')
    expect(painted('note-ask-comment')).toEqual(['brown fox', 'brown fox'])
    expect(button(container, 'Apply')).toBeUndefined()
  })

  test('an approved rewrite moves the passage and comment to the written blocks without changing their source', async () => {
    const source = A.change(page(), (doc) => {
      createBlock(
        doc,
        'untouched',
        { kind: 'paragraph', text: 'red fox' },
        null,
        { at: 'last' },
      )
    })
    const { editor, container } = await mount(
      askWith([
        {
          markId: 'c1',
          kind: 'comment',
          quote: { exact: 'brown fox' },
          body: 'Keep this comment with the rewrite.',
        },
        {
          markId: 'e1',
          kind: 'edit',
          quote: { exact: 'brown fox' },
          replacement: 'red fox\n\nAnd a second thought',
        },
      ]),
      source,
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
      'red fox',
    ])
    const saved: PageAsk = useDocumentAsks.getState().asks[KEY]![0]!
    expect(saved.pageSource?.heads).toEqual(A.getHeads(source))
    expect(saved.passage.exact).toBe('brown fox')
    expect(saved.marks[0]?.quote.exact).toBe('brown fox')
    expect(saved.quotes?.['ask-1']?.exact).toBe(
      'red fox\n\nAnd a second thought',
    )
    expect(
      saved.displayTargets?.c1?.pieces.map((piece) => piece.blockId),
    ).toEqual(['p1', outline(editor.page()).ordered[1]![0]])
    await waitFor(() => painted('note-ask-comment').length === 2)
    expect(painted('note-ask-passage')).toEqual([
      'red fox',
      'And a second thought',
    ])
    expect(painted('note-ask-comment')).toEqual([
      'red fox',
      'And a second thought',
    ])
    expect(container.textContent).toContain(
      'Keep this comment with the rewrite.',
    )
    await act(async () =>
      editor.edit('person edits', (session) => {
        session.deleteText('p1', 10, 7)
        session.insertText('p1', 10, 'a wolf')
      }),
    )
    await waitFor(() => painted('note-ask-comment').length === 1)
    expect(painted('note-ask-comment')).toEqual(['And a second thought'])
  })
})

test('a legacy proposal with no original range can be dismissed but cannot write', async () => {
  const { editor, container } = await mount(
    askWith([
      {
        markId: 'old',
        kind: 'edit',
        quote: { exact: 'brown fox' },
        replacement: 'red fox',
      },
    ]),
    page(),
    true,
  )
  const dismiss = await waitFor(() => button(container, 'Dismiss'))
  expect(button(container, 'Apply')).toBeUndefined()
  await act(async () => dismiss.click())
  expect(useDocumentAsks.getState().asks[KEY]![0]!.edits).toEqual({
    old: 'dismissed',
  })
  expect(blockView(editor.page(), 'p1').text).toBe('The quick brown fox')
})

test('adding a margin note records the selected occurrence, including its original revision', async () => {
  const source = A.change(page(), (doc) => {
    createBlock(
      doc,
      'duplicate',
      { kind: 'paragraph', text: 'The quick brown fox' },
      null,
      { at: 'last' },
    )
  })
  const { editor } = await mount(null, source)
  const span = askTextOf(editor.page()).spans.find(
    ({ blockId }) => blockId === 'duplicate',
  )!
  const heads = A.getHeads(editor.page())
  await act(async () => {
    const outcome = await editor.controller.execute({
      action: 'reference:margin-note',
      target: {
        kind: 'range',
        documentId: DOCUMENT,
        revision: editor.controller.getState().revision,
        unit: 'utf16',
        start: { blockId: 'duplicate', offset: 10 },
        end: { blockId: 'duplicate', offset: 19 },
      },
    })
    expect(outcome.status).toBe('accepted')
  })
  const field = await waitFor(() =>
    document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note on this passage"]',
    ),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(field, 'A note about the second fox')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const add = await waitFor(() => button(document.body, 'Add note'))
  await act(async () => add.click())
  expect(useDocumentAsks.getState().asks[KEY]?.[0]).toMatchObject({
    passage: { exact: 'brown fox' },
    pageSource: {
      heads,
      passage: { from: span.start + 10, to: span.start + 19 },
    },
  })
})

test.each(['list', 'checklist'])(
  'a margin note on the second %s item records its canonical text and refuses a detached range',
  async (kind) => {
    const source = A.change(createPage('seed'), (doc) => {
      createBlock(doc, 'items', { kind, text: 'first\nsecond' }, null, {
        at: 'last',
      })
    })
    const { editor, container } = await mount(null, source)
    const item = await waitFor(() =>
      container.querySelector('.ce-block[data-id="items"] li:nth-child(2)'),
    )
    const walker = document.createTreeWalker(item, 4)
    let words = walker.nextNode()
    while (words && words.nodeValue !== 'second') words = walker.nextNode()
    expect(words?.nodeValue).toBe('second')
    const range = document.createRange()
    range.setStart(words!, 0)
    range.setEnd(words!, 6)
    const selection = document.getSelection()!
    let target = editor.controller.captureSelection()
    await act(async () => {
      selection.removeAllRanges()
      selection.addRange(range)
      target = editor.controller.captureSelection()
    })
    expect(target).toMatchObject({
      kind: 'range',
      start: { offset: 5 },
      end: { offset: 11 },
    })
    await act(async () => {
      selection.removeAllRanges()
      const outcome = await editor.controller.execute({
        action: 'reference:margin-note',
        target,
      })
      expect(outcome.status).toBe('conflict')
    })
    await act(async () => {
      selection.addRange(range)
      const outcome = await editor.controller.execute({
        action: 'reference:margin-note',
        target,
      })
      expect(outcome.status).toBe('accepted')
    })
    const field = await waitFor(() =>
      document.querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Note on this passage"]',
      ),
    )
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(field, 'Check the second item')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const add = await waitFor(() => button(document.body, 'Add note'))
    await act(async () => add.click())
    expect(useDocumentAsks.getState().asks[KEY]?.[0]).toMatchObject({
      passage: { exact: 'second' },
      pageSource: { passage: { from: 6, to: 12 } },
    })
  },
)

test('a range across a folded row is refused even though the controller can still enumerate that row', async () => {
  const source = A.change(createPage('seed'), (doc) => {
    createBlock(
      doc,
      'heading',
      { kind: 'heading', text: 'A heading', attrs: { level: 1 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'body',
      { kind: 'paragraph', text: 'Folded content' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'next',
      { kind: 'heading', text: 'Next section', attrs: { level: 1 } },
      null,
      { at: 'last' },
    )
  })
  const { editor, container } = await mount(null, source)
  const fold = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('[data-note-fold="heading"]'),
  )
  await act(async () => fold.click())
  await waitFor(() =>
    container.querySelector('.ce-block[data-id="body"][hidden]'),
  )
  const target = {
    kind: 'range' as const,
    documentId: DOCUMENT,
    revision: editor.controller.getState().revision,
    unit: 'utf16' as const,
    start: { blockId: 'heading', offset: 2 },
    end: { blockId: 'next', offset: 4 },
    blockIds: ['heading', 'body', 'next'],
  }
  await act(async () => {
    const outcome = await editor.controller.execute({
      action: 'reference:margin-note',
      target,
    })
    expect(outcome.status).toBe('conflict')
  })
  await act(async () => fold.click())
  await waitFor(
    () => !container.querySelector('.ce-block[data-id="body"][hidden]'),
  )
  await act(async () => {
    const outcome = await editor.controller.execute({
      action: 'reference:margin-note',
      target,
    })
    expect(outcome.status).toBe('accepted')
  })
})
