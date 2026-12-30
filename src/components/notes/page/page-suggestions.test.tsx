import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { blockView, marksOf, outline } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import type { ObjectClass } from '@/lib/objects/classes'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { NoteLinksContext, linkQuery } from './page-link-api'
import type { LinkApi } from './page-link-api'
import {
  findTypedSpan,
  modeOf,
  narrowTo,
  suggestionItems,
} from './page-suggestions'

const DOCUMENT = 'note-page-suggest'

const NOW = new Date('2026-11-29T15:00:00Z')
const person = {
  id: 'person',
  label: 'Person',
  plural: 'People',
  type: { name_singular: 'person' },
} as unknown as ObjectClass
const pageClass = {
  id: 'page',
  label: 'Page',
  plural: 'Pages',
  type: { name_singular: 'page' },
  native: 'documents',
} as unknown as ObjectClass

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

const click = async (element: HTMLElement) => {
  await act(async () => {
    element.click()
  })
}

function placeCaretAtEnd(element: HTMLElement) {
  element.focus()
  const selection = document.getSelection()
  if (!selection) return
  const range = document.createRange()
  const last = element.lastChild
  if (last?.nodeType === 3) {
    range.setStart(last, (last as Text).data.length)
  } else {
    range.selectNodeContents(element)
    range.collapse(false)
  }
  selection.removeAllRanges()
  selection.addRange(range)
}

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

describe('suggestionItems pure matching', () => {
  test('@next friday offers the day the vault names its day notes by', () => {
    const [first] = suggestionItems({
      mode: 'mention',
      text: 'next friday',
      settings: { dayFormat: 'YYYY-MM-DD' },
      now: NOW,
      timeZone: 'America/New_York',
      api: { createObject: async () => undefined },
    })
    expect(first).toMatchObject({ label: 'Fri, Dec 4', value: '2026-12-04' })
    const [custom] = suggestionItems({
      mode: 'mention',
      text: 'next friday',
      settings: { dayFormat: 'DD.MM.YYYY' },
      now: NOW,
      timeZone: 'America/New_York',
      api: { createObject: async () => undefined },
    })
    expect(custom?.value).toBe('04.12.2026')
  })

  test('notes with one title are told apart by their path, and aliases keep their display text', () => {
    const items = suggestionItems({
      mode: 'link',
      text: 'Plan',
      hits: [
        { title: 'Plan', path: 'Work/Plan.md', folder: 'Work' },
        { title: 'Plan', path: 'Home/Plan.md', folder: 'Home' },
        {
          title: 'Robert Smith',
          path: 'Bob.md',
          matched: 'alias',
          alias: 'Bob',
        },
      ],
      api: { createObject: async () => undefined },
    })
    expect(items.map((i) => i.value)).toEqual([
      'Work/Plan',
      'Home/Plan',
      'Robert Smith',
    ])
    expect(items[2]).toMatchObject({
      label: 'Bob \u2192 Robert Smith',
      alias: 'Bob',
    })
  })

  test('@Person/ narrows to a class and offers to create the person', async () => {
    const classes = [pageClass, person]
    expect(narrowTo(classes, 'person/Ada')).toEqual({
      cls: person,
      rest: 'Ada',
    })
    expect(narrowTo(classes, 'Ada')).toBeUndefined()
    const created: Array<[unknown, string]> = []
    const items = suggestionItems({
      mode: 'mention',
      text: 'Person/Ada',
      narrowed: narrowTo(classes, 'Person/Ada'),
      objects: [
        { ref: 'record:person:1', cls: person, title: 'Ada Lovelace' },
        { ref: 'doc-1', cls: pageClass, title: 'Not a person' },
      ] as never,
      api: {
        createObject: async (type, title) => void created.push([type, title]),
      },
    })
    expect(items.map((i) => i.label)).toEqual([
      'Ada Lovelace',
      'Create "Ada" as Person',
    ])
    await items[1]!.run?.()
    expect(created).toEqual([[person.type, 'Ada']])
  })

  test('# lists vault tags, offers a new one, and ignores empty or non-tag queries', () => {
    const tags = [
      { tag: 'research/ml', count: 4 },
      { tag: 'ideas', count: 2 },
    ]
    const api = { createObject: async () => undefined }
    expect(
      suggestionItems({ mode: 'tag', text: 're', tags, api }).map(
        (i) => i.value,
      ),
    ).toEqual(['research/ml', 're'])
    expect(suggestionItems({ mode: 'tag', text: '', tags, api })).toEqual([])
    expect(modeOf('#r')).toBe('tag')
    expect(modeOf('@')).toBe('mention')
    expect(modeOf('((')).toBe('block')
    expect(modeOf('[[')).toBe('link')
  })

  test('[[Note#Heading and [[Note#^block list heading and block fragments', () => {
    expect(linkQuery('Roadmap#Next')).toEqual({
      kind: 'heading',
      note: 'Roadmap',
      search: 'Next',
    })
    expect(linkQuery('Roadmap#^b1')).toEqual({
      kind: 'block',
      note: 'Roadmap',
      search: 'b1',
    })
    expect(linkQuery('##Intro')).toEqual({
      kind: 'all-headings',
      search: 'Intro',
    })
    expect(linkQuery('^^todo')).toEqual({
      kind: 'all-blocks',
      search: 'todo',
    })

    const headings = suggestionItems({
      mode: 'link',
      text: 'Roadmap#Next',
      fragments: {
        query: linkQuery('Roadmap#Next'),
        outline: {
          documentId: 'doc-roadmap',
          entries: [
            { blockId: 'h1', kind: 'heading', text: 'Next steps', level: 2 },
            { blockId: 'p1', kind: 'paragraph', text: 'Next body' },
          ],
        },
      },
      api: {
        createObject: async () => undefined,
        referenceBlock: async () => 'p1',
        documentIdOf: async () => 'doc-roadmap',
      },
    })
    expect(headings).toMatchObject([
      {
        label: 'Next steps',
        detail: 'H2',
        value: 'Roadmap#Next steps',
        documentId: 'doc-roadmap',
      },
    ])
  })

  test('findTypedSpan accounts for list item newlines, ![[ embeds, and closing brackets', () => {
    const span = findTypedSpan(
      'First item\nSee ![[Plan]]',
      {
        start: 15,
        end: 21,
        before: 'First itemSee ![[Plan',
        triggerStart: 15,
      },
      '[[',
      22,
      ']]',
    )
    expect(span).toEqual({ from: 15, to: 24 })
  })
})

describe('PageSuggestions over a mounted NotePageEditor with Editorcn', () => {
  test('typing [[ opens the Editorcn menu, Enter writes a page link mark, and clicking an unresolved link creates & opens its note', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: seedPage('p1', ''),
    })
    const opened: string[] = []
    const created: Array<[string, string | undefined]> = []
    const api: LinkApi = {
      useVault: () => undefined,
      resolve: async (target) =>
        target === 'Roadmap'
          ? { path: 'Roadmap.md', entryId: 'doc:roadmap', candidates: [] }
          : { candidates: [] },
      vaultPathOf: async (id) =>
        id === DOCUMENT ? 'Notes/Current.md' : undefined,
      documentIdOf: async (ref) =>
        ref.path === 'Roadmap.md' ? 'doc-roadmap' : undefined,
      createNote: async (target, from) => {
        created.push([target, from])
        return 'doc-created'
      },
      open: (id) => void opened.push(id),
      search: async (q) =>
        !q || 'roadmap'.includes(q.toLowerCase())
          ? [{ title: 'Roadmap', path: 'Roadmap.md', entryId: 'doc:roadmap' }]
          : [],
      tags: async () => [{ tag: 'research/ml', count: 4 }],
      settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
      outline: async () => [],
      searchBlocks: async () => [],
      referenceBlock: async (_doc, match) => match.id ?? 'b1',
      backlinks: async () => [],
      createObject: async () => undefined,
    }

    const { container } = await render(
      <NoteLinksContext value={{ documentId: DOCUMENT, api }}>
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </NoteLinksContext>,
    )

    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )

    await act(async () => {
      content.textContent = 'See [[Road'
      placeCaretAtEnd(content)
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })

    const option = await waitFor(() => {
      const options = Array.from(
        container.querySelectorAll<HTMLElement>('[role="option"]'),
      )
      return options.find((el) => el.textContent.includes('Roadmap'))
    })
    expect(option).toBeDefined()

    await act(async () => {
      content.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
    })

    await waitFor(() => server.textOf('p1') === 'See Roadmap', {
      timeout: 5000,
    })
    expect(marksOf(server.doc, 'p1')).toContainEqual({
      name: 'link',
      value: '/notes/doc-roadmap',
      start: 4,
      end: 11,
    })
    expect(marksOf(server.doc, 'p1')).toContainEqual({
      name: 'reference',
      value: JSON.stringify({ type: 'document', id: 'doc-roadmap' }),
      start: 4,
      end: 11,
    })

    // Clicking the resolved link opens doc-roadmap.
    const resolvedAnchor = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>('a[href="/notes/doc-roadmap"]'),
    )
    await click(resolvedAnchor)
    expect(opened).toEqual(['doc-roadmap'])

    // Typing an unresolved [[Ideas and pressing Enter creates a /notes?target=Ideas link; clicking creates & opens it.
    const liveContent = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    await act(async () => {
      liveContent.textContent = '[[Ideas'
      placeCaretAtEnd(liveContent)
      liveContent.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(() =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[role="option"]'),
      ).find((el) => el.textContent.includes('Ideas')),
    )
    await act(async () => {
      liveContent.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    const unresolvedAnchor = await waitFor(() =>
      container.querySelector<HTMLAnchorElement>(
        'a[href="/notes?target=Ideas"]',
      ),
    )
    await click(unresolvedAnchor)
    await waitFor(() => created.length === 1)
    expect(created).toEqual([['Ideas', 'Notes/Current.md']])
    expect(opened).toEqual(['doc-roadmap', 'doc-created'])
  })

  test.each([
    { typed: '![[Road', label: 'Roadmap', index: 0, section: {} },
    { typed: '![[Roadmap#Set', label: 'Setup', index: 1, section: { heading: 'Setup', headingBlockId: 'h-later' } },
  ])('$typed on an empty line writes one transclusion with the selected target', async ({ typed, label, index, section }) => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: seedPage('p1', ''),
    })
    const api: LinkApi = {
      useVault: () => undefined,
      resolve: async () => ({
        path: 'Roadmap.md',
        entryId: 'doc:roadmap',
        candidates: [],
      }),
      vaultPathOf: async () => undefined,
      documentIdOf: async () => 'doc-roadmap',
      createNote: async () => 'doc-new',
      open: () => undefined,
      search: async (q) =>
        !q || 'roadmap'.includes(q.toLowerCase())
          ? [{ title: 'Roadmap', path: 'Roadmap.md', entryId: 'doc:roadmap' }]
          : [],
      tags: async () => [],
      settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
      outline: async () => [
        { blockId: 'h-setup', kind: 'heading', text: 'Setup', level: 2 },
        { blockId: 'h-later', kind: 'heading', text: 'Setup', level: 2 },
      ],
      searchBlocks: async () => [],
      referenceBlock: async () => 'b1',
      backlinks: async () => [],
      createObject: async () => undefined,
    }

    const { container } = await render(
      <NoteLinksContext value={{ documentId: DOCUMENT, api }}>
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </NoteLinksContext>,
    )

    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    await act(async () => {
      content.textContent = typed
      placeCaretAtEnd(content)
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const option = await waitFor(() =>
      Array.from(
        container.querySelectorAll<HTMLElement>('[role="option"]'),
      ).filter((el) => el.textContent.includes(label))[index],
    )
    await act(async () => {
      option.click()
    })

    await waitFor(
      () => {
        const blocks = outline(server.doc).ordered.map(([id]) =>
          blockView(server.doc, id),
        )
        return blocks.some(
          (b) => b.kind === 'code' && b.attrs.language === 'theorem-embed',
        )
      },
      { timeout: 5000 },
    )
    const [only] = outline(server.doc).ordered.map(([id]) =>
      blockView(server.doc, id),
    )
    expect(only?.kind).toBe('code')
    expect(JSON.parse(only?.text ?? '{}')).toEqual({
      kind: 'document',
      id: 'doc-roadmap',
      title: 'Roadmap',
      settings: { view: 'embed', ...section },
    })
  })

  test('inline heading and block picks write stable fragment references alongside links', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: seedPage('p1', ''),
    })
    const api: LinkApi = {
      useVault: () => undefined,
      resolve: async () => ({
        path: 'Roadmap.md',
        entryId: 'doc:roadmap',
        candidates: [],
      }),
      vaultPathOf: async () => undefined,
      documentIdOf: async () => 'doc-roadmap',
      createNote: async () => 'doc-new',
      open: () => undefined,
      search: async () => [
        { title: 'Roadmap', path: 'Roadmap.md', entryId: 'doc:roadmap' },
      ],
      tags: async () => [],
      settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
      outline: async () => [
        { blockId: 'h-setup', kind: 'heading', text: 'Setup', level: 2 },
        { blockId: 'b-step1', kind: 'paragraph', text: 'First step' },
        { blockId: 'h-later', kind: 'heading', text: 'Setup', level: 2 },
      ],
      searchBlocks: async () => [
        {
          path: 'Roadmap.md',
          entryId: 'doc:roadmap',
          documentId: 'doc-roadmap',
          title: 'Roadmap',
          blockId: 'b-step1',
          text: 'First step',
          line: 1,
          heading: 'Setup',
        },
      ],
      referenceBlock: async (_doc, match) => match.id ?? 'b-step1',
      backlinks: async () => [],
      createObject: async () => undefined,
    }

    const { container } = await render(
      <NoteLinksContext value={{ documentId: DOCUMENT, api }}>
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </NoteLinksContext>,
    )

    const content = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    // 1. Heading fragment [[Roadmap#Setup
    await act(async () => {
      content.textContent = '[[Roadmap#Set'
      placeCaretAtEnd(content)
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const secondHeading = await waitFor(() =>
      Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'))
        .filter((el) => el.textContent.includes('Setup'))[1],
    )
    await act(async () => {
      secondHeading.click()
    })
    await waitFor(() =>
      marksOf(server.doc, 'p1').some((m) => m.name === 'reference'),
    )
    const headingRef = marksOf(server.doc, 'p1').find(
      (m) => m.name === 'reference',
    )
    expect(JSON.parse(String(headingRef?.value))).toEqual({
      type: 'document',
      id: 'doc-roadmap',
      block: 'h-later',
    })
    expect(container.querySelector('a[href="/notes/doc-roadmap#%5Eh-later"]')?.textContent)
      .toBe('Roadmap#Setup')

    // 2. Block fragment ((First
    const live = await waitFor(() =>
      container.querySelector<HTMLElement>('.ce-block [contenteditable="true"]'),
    )
    await act(async () => {
      live.textContent = '((First'
      placeCaretAtEnd(live)
      live.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(() =>
      Array.from(container.querySelectorAll<HTMLElement>('[role="option"]')).find(
        (el) => el.textContent.includes('First step'),
      ),
    )
    await act(async () => {
      live.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await waitFor(() =>
      marksOf(server.doc, 'p1').some(
        (m) =>
          m.name === 'reference' &&
          String(m.value).includes('"block":"b-step1"'),
      ),
    )
    const blockRef = marksOf(server.doc, 'p1').find(
      (m) =>
        m.name === 'reference' && String(m.value).includes('"block":"b-step1"'),
    )
    expect(JSON.parse(String(blockRef?.value))).toEqual({
      type: 'document',
      id: 'doc-roadmap',
      block: 'b-step1',
    })
  })
})
