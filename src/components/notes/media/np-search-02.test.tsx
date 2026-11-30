// SOURCING: none — bun:test over the query grammar, the Notes search the palette shows, and the hits Theorem's files search returns (installFakeTheorem); the palette is rendered in a memory router as command-palette.test.tsx does
import { afterEach, beforeAll, expect, mock, test } from 'bun:test'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { useAnchors } from '@/components/notes/commands/anchors'
import * as realSearch from '@/lib/theorem/notes-index/search'
import { parseQuery } from '@/lib/theorem/notes-index/search-query'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { filesRoutes } from './media-test-kit'

const QUERY = '[status:reading] tag:#book "chapter 3"'

// The notes the fixture holds; the fake search answers the query the way Theorem would.
const fixture = [
  {
    path: 'Books/Dune.md',
    title: 'Dune',
    status: 'reading',
    tags: ['#book'],
    body: 'chapter 3 opens',
    block: 'k3x9ab',
  },
  {
    path: 'Books/Emma.md',
    title: 'Emma',
    status: 'reading',
    tags: ['#book'],
    body: 'chapter 3 ends',
  },
  {
    path: 'Books/Ulysses.md',
    title: 'Ulysses',
    status: 'done',
    tags: ['#book'],
    body: 'chapter 3',
  },
  {
    path: 'Daily/Today.md',
    title: 'Today',
    status: 'reading',
    tags: ['#journal'],
    body: 'chapter 3',
  },
]
const expected = ['Dune', 'Emma']

const hits = fixture
  .filter(
    (note) =>
      note.status === 'reading' &&
      note.tags.includes('#book') &&
      note.body.includes('chapter 3'),
  )
  .map((note) => ({
    path: note.path,
    title: note.title,
    entryId: `doc:${note.title.toLowerCase()}`,
    matched: 'body',
    blocks: [
      {
        ...(note.block ? { block_id: note.block } : {}),
        line: 7,
        heading: 'Part 1',
        text: note.body,
      },
    ],
  }))

mock.module('@/lib/theorem/notes-index/search', () => ({
  ...realSearch,
  useNoteHits: (query: string) => ({
    data: query.trim() ? [...hitsAsNotes] : undefined,
  }),
}))
const hitsAsNotes = hits.map((hit) => ({
  documentId: hit.entryId.slice(4),
  title: hit.title,
  path: hit.path,
  matched: hit.matched,
  blocks: hit.blocks.map((block) => ({
    blockId: 'block_id' in block ? block.block_id : undefined,
    line: block.line,
    heading: block.heading,
    text: block.text,
  })),
}))
const { CommandPalette, useCommandPalette } =
  await import('@/components/shell/command-palette')

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
let restore = () => {}
afterEach(() => {
  restore()
  cleanup()
  useCommandPalette.setState({ open: false })
  useAnchors.setState({ pending: {} })
})

test('NP-SEARCH-02: a property, a tag and a phrase are three parts', () => {
  expect(parseQuery(QUERY)).toEqual([
    { kind: 'property', key: 'status', value: 'reading', negated: false },
    { kind: 'operator', op: 'tag', value: '#book', negated: false },
    { kind: 'phrase', text: 'chapter 3', negated: false },
  ])
})

test('NP-SEARCH-02: every operator of the contract reads into its part', () => {
  expect(
    parseQuery('path:Work line:(a b) -task-todo:x /re.x/ OR -draft [due]'),
  ).toEqual([
    { kind: 'operator', op: 'path', value: 'Work', negated: false },
    { kind: 'operator', op: 'line', value: 'a b', negated: false },
    { kind: 'operator', op: 'task-todo', value: 'x', negated: true },
    { kind: 'regex', pattern: 're.x', negated: false },
    { kind: 'or' },
    { kind: 'term', text: 'draft', negated: true },
    { kind: 'property', key: 'due', negated: false },
  ])
})

test('NP-SEARCH-02: the query returns the fixture set, each hit carrying its block', async () => {
  restore = installFakeTheorem({
    ...filesRoutes({
      properties: {},
      entries: hits.map((hit) => ({
        path: hit.path,
        documentId: hit.entryId.slice(4),
      })),
    }),
    'GET /api/files/v1/search': (_, request) => ({
      schema: 'theorem-files/1',
      hits:
        new URL(request.url).searchParams.get('query') === QUERY ? hits : [],
    }),
  })
  const found = await realSearch.searchNotes(QUERY)
  expect(found.map((hit) => hit.title)).toEqual(expected)
  expect(found[0]?.blocks).toEqual([
    { blockId: 'k3x9ab', line: 7, heading: 'Part 1', text: 'chapter 3 opens' },
  ])
})

test('NP-SEARCH-02: the palette shows the three parts above the hits, and a hit opens at its block', async () => {
  const root = createRootRoute({
    component: () => (
      <>
        <CommandPalette />
        <Outlet />
      </>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/' }),
      createRoute({ getParentRoute: () => root, path: '/notes/$documentId' }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await render(<RouterProvider router={router} />)
  act(() => useCommandPalette.getState().setOpen(true))
  const input = await waitFor(() =>
    document.querySelector<HTMLInputElement>('input[role="combobox"]'),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, QUERY)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const parts = await waitFor(() => {
    const list = document.querySelectorAll('[aria-label="Query parts"] li')
    return list.length ? list : undefined
  })
  expect([...parts].map((part) => part.textContent)).toEqual([
    '[status: reading]',
    'tag: #book',
    '"chapter 3"',
  ])
  await waitFor(() =>
    [...document.querySelectorAll('[role="option"]')].some((option) =>
      option.textContent.includes('Dune'),
    )
      ? true
      : undefined,
  )
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
  await waitFor(() =>
    router.state.location.pathname === '/notes/dune' ? true : undefined,
  )
  expect(useAnchors.getState().pending.dune?.fragment).toBe('^k3x9ab')
})
