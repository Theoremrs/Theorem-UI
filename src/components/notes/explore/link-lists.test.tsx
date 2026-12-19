// SOURCING: bun:test with the workspace render harness (test/workspace) under a memory router (useOpenObject navigates), window.fetch stubbed with the Files routes' contract answers (/links, /backlinks, /mentions; the other routes answer 404 as an older Theorem would), and the harness's in-memory vault provided through NotesVaultContext, so the lists run their real queries and writes. NP-LINK-03, NP-LINK-04, NP-LINK-06, NP-NAV-07, NP-AI-05.
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from 'bun:test'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act } from 'react'
import type { ReactNode } from 'react'
import {
  cleanup,
  fakeWorkspace,
  render,
  settle,
  waitFor,
} from '../../../../test/workspace'
import * as notesEvents from '@/lib/theorem/notes-events'
import { NotesVaultContext } from '@/lib/theorem/notes-index/paths'
import type { WorkspaceClient } from '@/lib/workspace/types'
import {
  BacklinksList,
  MentionsList,
  OutgoingList,
  RelatedList,
} from './link-lists'
import { BacklinksPane, MentionsPane, OutgoingPane } from './link-panes'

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

const FILES = {
  'People/Ada.md': 'Ada writes about [[Engine]]',
  'Notes/Engine.md': 'The engine',
  'Notes/Log.md': 'x\nMet Engine today',
  'Notes/Plan.md': 'See [[Engine]]',
}
const ids: Record<string, string> = {
  'People/Ada.md': 'ada',
  'Notes/Engine.md': 'engine',
  'Notes/Log.md': 'log',
  'Notes/Plan.md': 'plan',
}
const ENGINE = { kind: 'note', key: 'engine', paneId: 'note:engine' } as const

/** The Files routes' answers by path name. */
function serve(routes: Record<string, unknown>) {
  const calls: string[] = []
  fetched.mockImplementation((async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    calls.push(url.pathname + url.search)
    const name = url.pathname.replace('/api/files/v1/', '')
    return name in routes
      ? new Response(JSON.stringify(routes[name]), {
          headers: { 'content-type': 'application/json' },
        })
      : new Response('{}', { status: 404 })
  }) as unknown as typeof fetch)
  return calls
}

/** The harness's vault, each file also known by its Notes document id. */
function vault(theorem?: WorkspaceClient['theorem']) {
  const ws = fakeWorkspace(FILES)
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
  if (theorem) (ws.client as { theorem?: unknown }).theorem = theorem
  return ws
}

async function mount(ui: ReactNode, client: WorkspaceClient) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <NotesVaultContext.Provider value={client}>
          {ui}
        </NotesVaultContext.Provider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = await render(<RouterProvider router={router} />)
  return { ...view, router }
}

/** A link row as Theorem reports one: each end by its path and its entry id. */
const link = (over: {
  from?: string
  resolved?: string | null
  [key: string]: unknown
}) => {
  const { from = 'People/Ada.md', resolved = 'Notes/Engine.md' } = over
  return {
    target: 'Engine',
    kind: 'wikilink',
    line: 1,
    ...over,
    from,
    from_entry_id: `doc:${ids[from]}`,
    resolved,
    ...(resolved && { resolved_entry_id: `doc:${ids[resolved]}` }),
  }
}

test('backlinks list each linking note with the line around the link, and open it', async () => {
  const ws = vault()
  const calls = serve({
    backlinks: {
      links: [
        link({
          context: { text: 'Ada writes about [[Engine]]', start: 17, end: 27 },
        }),
        link({
          from: 'Notes/Plan.md',
          context: { text: 'See [[Engine]]', start: 4, end: 14 },
        }),
      ],
    },
  })
  const { container, router } = await mount(
    <BacklinksList subject={ENGINE} />,
    ws.client,
  )
  const row = await waitFor(() =>
    container.querySelector('[data-link-from="People/Ada.md"]'),
  )
  expect(row.textContent).toContain('Ada')
  expect(row.querySelector('mark')?.textContent).toBe('[[Engine]]')
  expect(container.querySelectorAll('[data-link-from]').length).toBe(2)
  // The list and the graph beside it share one read, and neither lists the vault.
  expect(calls.filter((c) => c.includes('/backlinks'))).toEqual([
    '/api/files/v1/backlinks?schema=theorem-files%2F1&documentId=engine',
  ])
  expect(ws.treeReads()).toBe(0)
  await act(async () => (row as HTMLButtonElement).click())
  await settle()
  expect(router.state.location.pathname).toBe('/notes/ada')
})

test('outgoing links mark one that resolves to nothing and a heading the target lacks', async () => {
  const ws = vault()
  const calls = serve({
    links: {
      links: [
        link({
          from: 'Notes/Engine.md',
          target: 'Ghost',
          resolved: null,
          line: 1,
        }),
        link({
          from: 'Notes/Engine.md',
          target: 'Ada',
          resolved: 'People/Ada.md',
          heading: 'Gone',
          fragment_exists: false,
          line: 2,
        }),
        link({
          from: 'Notes/Engine.md',
          target: 'Plan',
          resolved: 'Notes/Plan.md',
          heading: 'Here',
          fragment_exists: true,
          line: 3,
        }),
      ],
    },
  })
  const { container } = await mount(
    <OutgoingList subject={ENGINE} />,
    ws.client,
  )
  const ghost = await waitFor(() =>
    container.querySelector('[data-link-target="Ghost"]'),
  )
  expect(ghost.getAttribute('data-unresolved')).toBe('true')
  expect((ghost as HTMLButtonElement).disabled).toBe(true)
  const broken = container.querySelector('[data-link-target="Ada"]')!
  expect(broken.getAttribute('data-fragment-missing')).toBe('true')
  expect(broken.getAttribute('data-unresolved')).toBeNull()
  const fine = container.querySelector('[data-link-target="Plan"]')!
  expect(fine.getAttribute('data-fragment-missing')).toBeNull()
  expect((fine as HTMLButtonElement).disabled).toBe(false)
  expect(calls.filter((c) => c.includes('/links'))).toEqual([
    '/api/files/v1/links?schema=theorem-files%2F1&documentId=engine',
  ])
  expect(ws.treeReads()).toBe(0)
})

test('a note Files does not hold yet has no links, rather than an error', async () => {
  const ws = vault()
  serve({})
  const back = await mount(<BacklinksList subject={ENGINE} />, ws.client)
  await waitFor(() => back.container.querySelector('[role="status"]'))
  await waitFor(() =>
    back.container.textContent.includes('Nothing links here yet.'),
  )
  const out = await mount(<OutgoingList subject={ENGINE} />, ws.client)
  await waitFor(() =>
    out.container.textContent.includes('Nothing linked from here yet.'),
  )
})

test('a links read that fails says so', async () => {
  const ws = vault()
  fetched.mockImplementation(
    (async () =>
      new Response('{}', { status: 400 })) as unknown as typeof fetch,
  )
  const view = await mount(<BacklinksList subject={ENGINE} />, ws.client)
  await waitFor(() => view.container.querySelector('[role="alert"]'))
})

test('Link rewrites the mention through a write with If-Match, and the list asks again', async () => {
  const ws = vault()
  const calls = serve({
    mentions: {
      mentions: [
        {
          path: 'Notes/Log.md',
          entry_id: 'doc:log',
          title: 'Log',
          line: 2,
          text: 'Met Engine today',
          start: 4,
          end: 10,
          matched: 'title',
          value: 'Engine',
        },
      ],
    },
  })
  const { container } = await mount(
    <MentionsList subject={ENGINE} />,
    ws.client,
  )
  const button = await waitFor(() =>
    container.querySelector('button[aria-label^="Link Engine"]'),
  )
  const before = calls.filter((c) => c.includes('/mentions')).length
  const refresh = spyOn(notesEvents, 'refreshOpenNote').mockResolvedValue(
    undefined,
  )
  await act(async () => (button as HTMLButtonElement).click())
  await settle(8)
  // The note that was rewritten is read again if it is open.
  expect(refresh.mock.calls.map(([, id]) => id)).toEqual(['log'])
  refresh.mockRestore()
  expect(ws.text('Notes/Log.md')).toBe('x\nMet [[Engine]] today')
  expect(ws.writes.at(-1)?.expectedHash).toMatch(/^[0-9a-f]{64}$/)
  expect(calls.filter((c) => c.includes('/mentions')).length).toBeGreaterThan(
    before,
  )
})

test('Related lists suggestions; Accept and Reject record the decision', async () => {
  const decided: Array<[string, string]> = []
  const ws = vault({
    suggestions: async () => ({
      status: 'ready',
      page: {
        path: 'Notes/Engine.md',
        receiptId: 'r',
        schema: 'theorem-files/1',
        expiresAtMs: 0,
        suggestions: [
          {
            candidateId: 'c1',
            targetPath: 'People/Ada.md',
            targetTitle: 'Ada',
            reason: 'shared',
            score: 0.9,
            aboveThreshold: true,
            generator: 'g',
            kind: 'inline',
          },
          {
            candidateId: 'c2',
            targetPath: 'Notes/Plan.md',
            targetTitle: 'Plan',
            reason: 'shared',
            score: 0.8,
            aboveThreshold: true,
            generator: 'g',
            kind: 'related',
          },
        ],
      },
    }),
    decide: async (id: string, decision: string) => {
      decided.push([id, decision])
      return {} as never
    },
  } as unknown as WorkspaceClient['theorem'])
  serve({})
  const { container } = await mount(<RelatedList subject={ENGINE} />, ws.client)
  await waitFor(() => container.querySelector('[data-candidate="c1"]'))
  await act(async () =>
    (
      container.querySelector(
        '[data-candidate="c1"] [data-decision="accept"]',
      ) as HTMLButtonElement
    ).click(),
  )
  await act(async () =>
    (
      container.querySelector(
        '[data-candidate="c2"] [data-decision="reject"]',
      ) as HTMLButtonElement
    ).click(),
  )
  await settle()
  expect(decided).toEqual([
    ['c1', 'accept'],
    ['c2', 'reject'],
  ])
})

test('a pane follows the note in focus', async () => {
  const ws = vault()
  const calls = serve({ backlinks: { links: [] } })
  const view = await mount(<BacklinksPane subject={ENGINE} />, ws.client)
  await waitFor(() => calls.some((c) => c.endsWith('documentId=engine')))
  expect(
    view.container.querySelector('section[aria-label="Backlinks"] h2'),
  ).toBeNull()
  calls.length = 0
  const next = await mount(
    <BacklinksPane subject={{ ...ENGINE, key: 'plan', paneId: 'note:plan' }} />,
    ws.client,
  )
  await waitFor(() => calls.some((c) => c.endsWith('documentId=plan')))
  expect(next.container.textContent).toContain('Nothing links here yet.')
})

test('the panes draw the lists Explore draws, with no heading of their own', async () => {
  const ws = vault()
  serve({
    backlinks: { links: [] },
    links: { links: [] },
    mentions: { mentions: [] },
  })
  for (const [Pane, name] of [
    [BacklinksPane, 'Backlinks'],
    [OutgoingPane, 'Outgoing'],
    [MentionsPane, 'Unlinked mentions'],
  ] as const) {
    const view = await mount(<Pane subject={ENGINE} />, ws.client)
    const region = view.container.querySelector(`section[aria-label="${name}"]`)
    expect(region).not.toBeNull()
    expect(region!.querySelector('h2')).toBeNull()
  }
})
