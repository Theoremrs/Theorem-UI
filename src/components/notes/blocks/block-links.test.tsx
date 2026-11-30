// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render), Crepe with Notes' syntax and the suggest plugins as note-editor.tsx loads them (the harness note-suggest.test.tsx uses), and the Documents v2 fake (fake-vault) behind the real SDK client, so the links, ids and counts are the ones the app writes.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { Crepe } from '@milkdown/crepe'
import { editorViewCtx } from '@milkdown/kit/core'
import { Selection } from '@milkdown/kit/prose/state'
import { Milkdown, MilkdownProvider, useEditor } from '@milkdown/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { LoroDoc } from 'loro-crdt/base64'
import { act } from 'react'
import { obsidianMarkdownStyle } from '@/components/handlers/markdown/syntax'
import {
  chooseSuggestion,
  createWikiSuggestStore,
  wikiSuggest,
} from '@/components/handlers/markdown/wiki-suggest'
import { readBlocks } from '@/lib/theorem/note-blocks'
import { fetchNote } from '@/lib/theorem/notes'
import {
  convertOnOpen,
  fetchOutline,
  searchBlocks,
} from '@/lib/theorem/notes-index/blocks'
import type { NoteLink as Backlink } from '@/lib/theorem/notes-index/links'
import { cleanup, click, render, waitFor } from '../../../../test/blocks/render'
import { useAnchors } from '../commands/anchors'
import { followLink } from '../editor/follow-link'
import { NoteLinksContext, theoremLinkApi } from '../editor/link-api'
import type { LinkApi } from '../editor/link-api'
import {
  LinkSuggest,
  NOTE_TRIGGERS,
  fragmentItems,
} from '../editor/note-suggest'
import { noteSyntax } from '../editor/note-syntax'
import { NoteLink } from '../editor/note-views'
import {
  BlockRefsList,
  blockRefs,
  createBlockRefsStore,
  groupByBlock,
} from './block-refs'
import { fakeVault } from './fake-vault'
import { linkQuery } from './link-query'

afterEach(cleanup)
beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

const B =
  '# B\n\n## Setup\n\nSetup steps are short.\n\n## Use\n\nRun the thing.\n'

/** The vault's files search, as the contract answers `block:(q)` and `section:(q)`. */
const filesSearch = (
  found: Array<{ heading: string; text: string; line: number }>,
) => ({
  'GET /api/files/v1/search': (
    _p: Record<string, string>,
    request: Request,
  ) => {
    const query = new URL(request.url).searchParams.get('query') ?? ''
    const words = query
      .replace(/^\w+:\(|\)$/g, '')
      .toLowerCase()
      .split(/\s+/)
    return {
      hits: [
        {
          path: 'B.md',
          title: 'B',
          entry_id: 'doc:b',
          blocks: found
            .filter((block) =>
              words.every((word) =>
                `${block.heading} ${block.text}`.toLowerCase().includes(word),
              ),
            )
            .map((block) => ({
              heading: block.heading,
              text: block.text,
              line: block.line,
            })),
        },
      ],
    }
  },
})

const vaultApi = (): LinkApi => ({
  ...theoremLinkApi,
  resolve: async (target: string) =>
    target === 'B'
      ? { path: 'B.md', entryId: 'doc:b', candidates: [] }
      : { candidates: [] },
  vaultPathOf: async (id: string) => (id === 'b' ? 'B.md' : undefined),
  documentIdOf: async (r: { entryId?: string }) =>
    r.entryId?.replace(/^doc:/, ''),
  search: async () => [],
  tags: async () => [],
  settings: async () => ({ dayFormat: 'YYYY-MM-DD' }),
  createObject: async () => undefined,
  open: () => undefined,
})

// ---- NP-LINK-07 and NP-LINK-04: following and suggesting -----------------

test('NP-LINK-07: [[Note#Heading]] opens the note and asks for that heading', async () => {
  const opened: string[] = []
  const api = { ...vaultApi(), open: (id: string) => opened.push(id) }
  useAnchors.setState({ pending: undefined } as never)
  const followed = await followLink(api, 'a', 'B#Setup')
  expect(followed).toEqual({ kind: 'opened', documentId: 'b' })
  expect(opened).toEqual(['b'])
  expect(JSON.stringify(useAnchors.getState())).toContain('Setup')
  await followLink(api, 'a', 'B#^k3x9')
  expect(JSON.stringify(useAnchors.getState())).toContain('^k3x9')
})

test('NP-LINK-07: [[Note#, [[Note#^, [[## and [[^^ ask for what they name', () => {
  expect(linkQuery('B#set')).toEqual({
    kind: 'heading',
    note: 'B',
    search: 'set',
  })
  expect(linkQuery('B#^ins')).toEqual({
    kind: 'block',
    note: 'B',
    search: 'ins',
  })
  expect(linkQuery('##setup')).toEqual({
    kind: 'all-headings',
    search: 'setup',
  })
  expect(linkQuery('^^setup')).toEqual({ kind: 'all-blocks', search: 'setup' })
  expect(linkQuery('plain')).toEqual({ kind: 'note', search: 'plain' })
})

test('NP-LINK-07: [[Note# lists the headings of that note and [[Note#^ its blocks', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = new QueryClient()
  await convertOnOpen(queryClient, await fetchNote('b'))
  const entries = await fetchOutline('b')
  const api = vaultApi()
  const headings = fragmentItems({
    fragments: {
      query: linkQuery('B#set'),
      outline: { documentId: 'b', entries },
    },
    queryClient,
    api,
  })
  expect(headings.map((item) => item.value)).toEqual(['B#Setup'])
  const blocks = fragmentItems({
    fragments: {
      query: linkQuery('B#^run'),
      outline: { documentId: 'b', entries },
    },
    queryClient,
    api,
  })
  expect(blocks.map((item) => item.label)).toEqual(['Run the thing.'])
})

test('NP-LINK-07: [[## and [[^^ search headings and blocks of the whole vault', async () => {
  const vault = fakeVault({ b: B })
  vault.install(
    filesSearch([
      { heading: 'Setup', text: 'Setup steps are short.', line: 5 },
    ]),
  )
  const queryClient = new QueryClient()
  const api = vaultApi()
  const found = await searchBlocks('setup', 'heading')
  const items = fragmentItems({
    fragments: { query: linkQuery('##setup'), found },
    queryClient,
    api,
  })
  expect(items.map((item) => item.value)).toEqual(['B#Setup'])
  const blocks = fragmentItems({
    fragments: {
      query: linkQuery('^^setup'),
      found: await searchBlocks('setup', 'block'),
    },
    queryClient,
    api,
  })
  expect(blocks).toHaveLength(1)
  expect(blocks[0]!.detail).toBe('B')
})

test('NP-LINK-04: an unresolved link is made when it is followed', async () => {
  const made: Array<[string, string | undefined]> = []
  const opened: string[] = []
  const api = {
    ...vaultApi(),
    createNote: async (target: string, from?: string) => {
      made.push([target, from])
      return 'new'
    },
    open: (id: string) => opened.push(id),
  } as unknown as LinkApi
  const followed = await followLink(api, 'b', 'Ideas')
  expect(followed).toEqual({
    kind: 'created',
    documentId: 'new',
    target: 'Ideas',
  })
  expect(made).toEqual([['Ideas', 'B.md']])
  expect(opened).toEqual(['new'])
})

// ---- typed into a real editor ---------------------------------------------

let crepe: Crepe | undefined
const store = createWikiSuggestStore()
const refs = createBlockRefsStore()
let api: LinkApi = vaultApi()

function Editor() {
  return <Milkdown />
}

function Host({ markdown }: { markdown: string }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: 0 } } })}
    >
      <NoteLinksContext value={{ api, documentId: 'a' }}>
        <MilkdownProvider>
          <WithPlugins markdown={markdown} />
          <LinkSuggest store={store} />
          <BlockRefsList store={refs} />
        </MilkdownProvider>
      </NoteLinksContext>
    </QueryClientProvider>
  )
}

function WithPlugins({ markdown }: { markdown: string }) {
  useEditor((root) => {
    const made = new Crepe({ root, defaultValue: markdown })
    const suggest = wikiSuggest(store, NOTE_TRIGGERS)
    made.editor
      .config(obsidianMarkdownStyle)
      .use(noteSyntax)
      .use(blockRefs(refs))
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

async function typeAtEnd(container: HTMLElement, text: string) {
  await waitFor(() => container.querySelector('.ProseMirror'))
  const view = crepe!.editor.action((ctx) => ctx.get(editorViewCtx))
  await act(async () => {
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)))
    typeText(text)
  })
}

test('NP-BLOCK-01: ((setup st lists the block, and choosing it writes [[B#^id]] and marks only that block', async () => {
  const vault = fakeVault({ b: B })
  vault.install(
    filesSearch([
      { heading: 'Setup', text: 'Setup steps are short.', line: 5 },
      { heading: 'Use', text: 'Run the thing.', line: 9 },
    ]),
  )
  api = vaultApi()
  const { container } = await render(<Host markdown="See " />)
  await typeAtEnd(container, ' ((setup st')
  const item = await waitFor(() =>
    store.getState().items.find((entry) => entry.label.includes('Setup steps')),
  )
  expect(store.getState().items).toHaveLength(1)
  await act(async () => {
    chooseSuggestion(store, store.getState().items.indexOf(item))
  })
  await waitFor(() => /\[\[B#\^[a-z0-9]+\]\]/.test(crepe!.getMarkdown()))
  const id = /\[\[B#\^([a-z0-9]+)\]\]/.exec(crepe!.getMarkdown())![1]!
  const marked = readBlocks(
    LoroDoc.fromSnapshot(vault.notes.get('b')!.bytes),
  ).filter((block) => block.ref)
  expect(marked.map((block) => block.id)).toEqual([id])
  expect(marked[0]!.md).toBe('Setup steps are short.')
  expect(vault.markdown('b')).toContain(`Setup steps are short. ^${id}`)
  expect(vault.markdown('b')).toContain('Run the thing.\n')
})

test('NP-BLOCK-03: a referenced block shows how many notes link to it, and pressing it lists them', async () => {
  const links = (from: string, line: number): Backlink =>
    ({
      from,
      fromEntryId: `doc:${from}`,
      line,
      block: 'k3x9',
      context: { text: `see ${from}` },
    }) as unknown as Backlink
  const grouped = groupByBlock([
    links('Notes/A.md', 1),
    links('Notes/C.md', 4),
    { ...links('Notes/D.md', 2), block: undefined },
  ])
  expect(Object.keys(grouped)).toEqual(['k3x9'])
  const opened: string[] = []
  api = {
    ...vaultApi(),
    documentIdOf: async (r: { entryId?: string }) =>
      r.entryId?.replace(/^doc:/, ''),
    open: (id: string) => opened.push(id),
  }
  refs.setState({ byBlock: grouped, opened: undefined })
  const { container } = await render(
    <Host markdown={'Setup steps are short. ^k3x9\n\nPlain.\n'} />,
  )
  const count = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      'button[data-block-refs="k3x9"]',
    ),
  )
  expect(count.textContent).toBe('2')
  expect(count.getAttribute('aria-label')).toBe('2 notes link here')
  expect(container.querySelectorAll('button[data-block-refs]')).toHaveLength(1)
  await click(count)
  const rows = await waitFor(() => {
    const found = document.querySelectorAll(
      '[data-slot="note-block-refs"] [role="option"]',
    )
    return found.length ? [...found] : undefined
  })
  expect(rows.map((row) => row.textContent)).toEqual([
    'Asee Notes/A.md',
    'Csee Notes/C.md',
  ])
  await click(rows[1]!)
  await waitFor(() => opened.length)
  expect(opened).toEqual(['Notes/C.md'])
})

test('NP-LINK-07: a link to a heading or block the note no longer has is unresolved', async () => {
  const gone = (kind: 'heading' | 'block', value: string) => ({
    ...vaultApi(),
    resolve: async () => ({
      path: 'B.md',
      entryId: 'doc:b',
      candidates: [],
      fragment: { kind, value, exists: false },
    }),
  })
  for (const [value, kind] of [
    ['B#Renamed', 'heading'],
    ['B#^gone', 'block'],
  ] as const) {
    const mounted = await render(
      <QueryClientProvider client={new QueryClient()}>
        <NoteLinksContext value={{ documentId: 'a', api: gone(kind, value) }}>
          <NoteLink value={value} alias={null} />
        </NoteLinksContext>
      </QueryClientProvider>,
    )
    const anchor = await waitFor(() =>
      mounted.container.querySelector<HTMLAnchorElement>(
        'a.note-link[data-resolved]',
      ),
    )
    expect(anchor.dataset.resolved).toBe('false')
    expect(anchor.hasAttribute('data-unresolved')).toBe(true)
  }
})
