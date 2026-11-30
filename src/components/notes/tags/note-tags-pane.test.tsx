// SOURCING: bun:test with the workspace render harness (test/workspace) provided through NotesVaultContext, as explore/link-lists.test.tsx does, and window.fetch stubbed with the Files graph and tags answers. NP-NAV-07 (Tags pane), NP-TAG-02
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fakeWorkspace,
  render,
  waitFor,
} from '../../../../test/workspace'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import type { WorkspaceClient } from '@/lib/workspace/types'
import { NoteTagsPane } from './note-tags-pane'

const { happyDOM } = globalThis as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
const fetched = spyOn(window, 'fetch')
afterAll(() => {
  fetched.mockRestore()
  happyDOM.setURL('about:blank')
})
afterEach(() => {
  fetched.mockReset()
  cleanup()
})

const ids: Record<string, string> = { 'A.md': 'a', 'B.md': 'b' }

function vault() {
  const ws = fakeWorkspace({ 'A.md': 'a', 'B.md': 'b' })
  const tree = ws.client.tree
  ws.client.tree = async (...args) =>
    (await tree(...args)).map((entry) =>
      ids[entry.path]
        ? {
            ...entry,
            id: `doc:${ids[entry.path]}`,
            theorem: { documentId: ids[entry.path] },
          }
        : entry,
    ) as Awaited<ReturnType<typeof tree>>
  return ws
}

const answers: Record<string, unknown> = {
  graph: {
    notes: [
      { path: 'A.md', tags: ['research/ml', 'kiln'] },
      { path: 'B.md', tags: ['garden'] },
    ],
  },
  tags: { tags: [] },
}

test('NP-NAV-07: the Tags pane lists the focused note’s tags, nested, and follows focus to another note', async () => {
  fetched.mockImplementation((async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const name = url.pathname.replace('/api/files/v1/', '')
    return name in answers
      ? new Response(JSON.stringify(answers[name]), {
          headers: { 'content-type': 'application/json' },
        })
      : new Response('{}', { status: 404 })
  }) as unknown as typeof fetch)
  const ws = vault()
  const subject = (key: string) =>
    ({ kind: 'note', key, paneId: `note:${key}` }) as const
  const client = new QueryClient()
  const mount = async (key: string) => {
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <QueryClientProvider client={client}>
            <NotesVaultContext.Provider value={ws.client}>
              <NoteTagsPane subject={subject(key)} />
            </NotesVaultContext.Provider>
          </QueryClientProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()
    return render(<RouterProvider router={router} />)
  }
  await mount('a')
  const own = () => document.querySelector('[aria-label="On this note"]')
  await waitFor(() => own()?.querySelector('[data-tag="research/ml"]'))
  expect(own()!.querySelector('[data-tag="kiln"]')).toBeTruthy()
  cleanup()
  await mount('b')
  await waitFor(() => own()?.querySelector('[data-tag="garden"]'))
  expect(own()!.querySelector('[data-tag="kiln"]')).toBeNull()
})
