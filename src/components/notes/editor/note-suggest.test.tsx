// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render), Crepe with Notes' syntax and Vault's suggest plugins as note-editor.tsx loads them, a QueryClientProvider as the app has, and a fake LinkApi supplied through NoteLinksContext.
import { afterEach, expect, test } from 'bun:test'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx } from '@milkdown/kit/core'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, useEffect } from 'react'
import {
  createWikiSuggestStore,
  wikiSuggest,
} from '@/components/handlers/markdown/wiki-suggest'
import { obsidianMarkdownStyle } from '@/components/handlers/markdown/syntax'
import type { ObjectClass } from '@/lib/objects/classes'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { NoteLinksContext } from './link-api'
import type { LinkApi } from './link-api'
import {
  LinkSuggest,
  NOTE_TRIGGERS,
  modeOf,
  narrowTo,
  suggestionItems,
  typedText,
} from './note-suggest'
import { noteSyntax } from './note-syntax'

afterEach(cleanup)

const NOW = new Date('2026-11-29T15:00:00Z')
const person = {
  id: 'person',
  label: 'Person',
  plural: 'People',
  type: { name_singular: 'person' },
} as unknown as ObjectClass
const page = {
  id: 'page',
  label: 'Page',
  plural: 'Pages',
  type: { name_singular: 'page' },
  native: 'documents',
} as unknown as ObjectClass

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

test('notes with one title are told apart by their path', () => {
  const items = suggestionItems({
    mode: 'link',
    text: 'Plan',
    hits: [
      { title: 'Plan', path: 'Work/Plan.md', folder: 'Work' },
      { title: 'Plan', path: 'Home/Plan.md', folder: 'Home' },
      { title: 'Alpha', path: 'Alpha.md' },
    ],
    api: { createObject: async () => undefined },
  })
  expect(items.map((i) => i.value)).toEqual(['Work/Plan', 'Home/Plan', 'Alpha'])
})

test('@Person/ narrows to a class and offers to create the person', async () => {
  const classes = [page, person]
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
      { ref: 'a', cls: person, title: 'Ada Lovelace' },
      { ref: 'b', cls: page, title: 'Not a person' },
    ] as never,
    api: {
      createObject: async (type, title) => void created.push([type, title]),
    },
  })
  expect(items.map((i) => i.label)).toEqual([
    'Ada Lovelace',
    'Create "Ada" as Person',
  ])
  items[1]!.run!({ view: { state: { schema: { nodes: {} } } } } as never)
  expect(created).toEqual([[person.type, 'Ada']])
})

test('# lists the vault tags, and offers a new one', () => {
  const tags = [
    { tag: 'research/ml', count: 4 },
    { tag: 'ideas', count: 2 },
  ]
  const api = { createObject: async () => undefined }
  expect(
    suggestionItems({ mode: 'tag', text: 're', tags, api }).map((i) => i.value),
  ).toEqual(['research/ml', 're'])
  expect(typedText({ trigger: '#r', text: 'esearch' })).toBe('research')
  expect(modeOf('#r')).toBe('tag')
  expect(modeOf('@')).toBe('mention')
  expect(modeOf('[[')).toBe('link')
})

// ---- typed into a real editor ------------------------------------------------

let crepe: Crepe | undefined
const store = createWikiSuggestStore()
const api = {
  createObject: async () => undefined,
  search: async () => [],
  tags: async () => [{ tag: 'research/ml', count: 4 }],
  settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
  resolve: async () => ({ candidates: [] }),
  vaultPathOf: async () => undefined,
} as unknown as LinkApi

function Editor() {
  useEffect(() => () => void (crepe = undefined), [])
  return <Milkdown />
}

function Host() {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: 0 } } })}
    >
      <NoteLinksContext value={{ api }}>
        <MilkdownProvider>
          <EditorWithPlugins />
          <LinkSuggest store={store} />
        </MilkdownProvider>
      </NoteLinksContext>
    </QueryClientProvider>
  )
}

function EditorWithPlugins() {
  useEditor((root) => {
    const made = new Crepe({ root, defaultValue: 'Meet ' })
    const suggest = wikiSuggest(store, NOTE_TRIGGERS)
    made.editor
      .config(obsidianMarkdownStyle)
      .use(noteSyntax)
      .config(suggest.config)
      .use(suggest.plugins)
    crepe = made
    return made
  })
  return <Editor />
}

function typeText(text: string) {
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  for (const char of text) {
    const { from, to } = view.state.selection
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    )
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to))
  }
}

test('typing @next friday and choosing it writes [[2026-12-04]]', async () => {
  const { container } = await render(<Host />)
  await waitFor(() => container.querySelector('.ProseMirror'))
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  await act(async () => {
    view.dispatch(
      view.state.tr.setSelection(
        (await import('@milkdown/kit/prose/state')).Selection.atEnd(
          view.state.doc,
        ),
      ),
    )
    typeText(' @next friday')
  })
  await waitFor(() =>
    store.getState().items.some((i) => i.value.startsWith('20')),
  )
  const date = store
    .getState()
    .items.find((i) => /^\d{4}-\d\d-\d\d$/.test(i.value))
  expect(date).toBeDefined()
  const { chooseSuggestion } =
    await import('@/components/handlers/markdown/wiki-suggest')
  await act(async () => {
    chooseSuggestion(store, store.getState().items.indexOf(date!))
  })
  expect(crepe!.getMarkdown()).toBe(`Meet [[${date!.value}]]\n`)
})

test('typing #res lists the tags and choosing one writes #research/ml', async () => {
  const { container } = await render(<Host />)
  await waitFor(() => container.querySelector('.ProseMirror'))
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  await act(async () => {
    view.dispatch(
      view.state.tr.setSelection(
        (await import('@milkdown/kit/prose/state')).Selection.atEnd(
          view.state.doc,
        ),
      ),
    )
    typeText(' #res')
  })
  await waitFor(() =>
    store.getState().items.some((i) => i.value === 'research/ml'),
  )
  const { chooseSuggestion } =
    await import('@/components/handlers/markdown/wiki-suggest')
  await act(async () => {
    chooseSuggestion(
      store,
      store.getState().items.findIndex((i) => i.value === 'research/ml'),
    )
  })
  expect(crepe!.getMarkdown()).toBe('Meet #research/ml\n')
})

test('NP-LINK-05: a note found by its alias shows alias to title and links under the alias', () => {
  const [item] = suggestionItems({
    mode: 'link',
    text: 'Bob',
    hits: [
      {
        title: 'Robert Smith',
        path: 'Robert Smith.md',
        matched: 'alias',
        alias: 'Bob',
      },
    ],
    api: { createObject: async () => undefined },
  })
  expect(item?.label).toBe('Bob \u2192 Robert Smith')
  expect(item?.value).toBe('Robert Smith')
  expect(item?.run).toBeDefined()
})
