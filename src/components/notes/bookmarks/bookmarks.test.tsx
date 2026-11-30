// SOURCING: bun:test mounting the sidebar's Recent and Bookmarks lists with React into happy-dom, over the workspace state and the anchors store, with installFakeTheorem answering the layouts/workspace route. NP-NAV-06
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { EMPTY_WORKSPACE, withOpened } from '@/lib/theorem/notes-index/layout'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { useAnchors } from '../commands/anchors'
import { useNotesWorkspace, useWorkspaceDoc } from '../notes-workspace-state'
import { addBookmark, useSidebarSearch } from './bookmarks'
import { BookmarksList, RecentList } from './sidebar-lists'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let restore = () => {}
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/layouts/workspace': () => ({ revision: 0 }),
    'PUT /api/documents/v2/layouts/workspace': async (_p, request) => ({
      revision: 1,
      ...((await request.json()) as object),
    }),
  })
})
const realOpen = useNotesWorkspace.getState().open
afterAll(() => {
  restore()
  page.setURL('about:blank')
  useNotesWorkspace.setState({ open: realOpen })
})
afterEach(cleanup)

const note = (documentId: string, title: string): Note => ({
  documentId,
  title,
  markdown: `# ${title}\n`,
  savedMarkdown: `# ${title}\n`,
  revision: { position: 1 } as Note['revision'],
  canonical: encodeNote(`# ${title}\n`),
  documentKind: 'note',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
})

test('NP-NAV-06: Recent lists the last ten opened; a heading bookmark opens its note at the heading; a search bookmark fills the search', async () => {
  const client = new QueryClient()
  let doc = EMPTY_WORKSPACE
  for (let i = 0; i < 12; i++) {
    client.setQueryData(noteKey(`d${i}`), note(`d${i}`, `Note ${i}`))
    doc = withOpened(doc, `doc:d${i}`)
  }
  useWorkspaceDoc.setState({ doc })
  const opened: unknown[] = []
  useNotesWorkspace.setState({
    open: (spec: unknown) => opened.push(spec),
  })
  await render(
    <QueryClientProvider client={client}>
      <RecentList />
      <BookmarksList />
    </QueryClientProvider>,
  )
  expect(document.querySelectorAll('[data-recent]')).toHaveLength(10)
  expect(document.querySelector('[data-recent]')!.textContent).toBe('Note 11')

  await act(async () => {
    await addBookmark({
      kind: 'heading',
      documentId: 'd3',
      heading: 'setup',
      title: 'setup',
    })
    await addBookmark({
      kind: 'search',
      title: 'tag:#kiln',
      query: 'tag:#kiln',
    })
  })
  const heading = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-bookmark="heading"]'),
  )
  await act(async () => heading.click())
  expect(opened).toContainEqual({ kind: 'note', key: 'd3' })
  expect(useAnchors.getState().pending.d3?.fragment).toBe('#setup')

  await act(async () =>
    document.querySelector<HTMLElement>('[data-bookmark="search"]')!.click(),
  )
  expect(useSidebarSearch.getState().query).toBe('tag:#kiln')
})
