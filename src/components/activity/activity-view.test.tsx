// SOURCING: bun:test over the activity view, rendered with React into happy-dom inside a memory router, with the organization read seeded into a QueryClient. fetch is stubbed, as no Theorem is running, and every call is recorded so a test can show that opening work starts nothing.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act, useState } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { useShell } from '@/components/shell/shell-state'
import { organizationKey } from '@/lib/theorem/organization'
import type { OrganizationRead, ThreadEntry } from '@/lib/theorem/organization'
import { useActivityView } from '@/lib/workbench/activity/arrangement'
import { registerActivitySource } from '@/lib/workbench/activity/sources'
import { ActivityView } from './activity-view'

const thread = (id: string, running = true): ThreadEntry => ({
  threadId: id,
  title: `Thread ${id}`,
  homeProjectId: 'p',
  revision: 1,
  createdAtMs: 1,
  memberships: [],
  attention: { reasons: [], running, runId: `run-${id}` },
})

const organization = (threads: ThreadEntry[]) =>
  ({
    threads,
    projects: [{ projectId: 'p', title: 'Project P' }],
    librarian: { state: 'idle' },
    complete: true,
    served: true,
  }) as unknown as OrganizationRead

type WorkspaceHost = (element: HTMLDivElement | null, shown: boolean) => void

function Harness({
  workbenchHost,
  preview,
}: {
  workbenchHost?: WorkspaceHost
  preview?: ReactNode
}) {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  return (
    <div ref={setFrame}>
      <button type="button" data-testid="origin">
        Origin
      </button>
      <ActivityView
        projectId="p"
        frame={frame}
        workbenchHost={workbenchHost}
        workbenchPreview={() => preview}
      />
      <Outlet />
    </div>
  )
}

let calls: Array<{ url: string; method: string }> = []
let restoreFetch: (() => void) | undefined
let originalUrl: string
let client: QueryClient

async function mount(
  threads: ThreadEntry[],
  workbenchHost?: WorkspaceHost,
  preview?: ReactNode,
) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(organizationKey, organization(threads))
  const root = createRootRoute({
    component: () => <Harness workbenchHost={workbenchHost} preview={preview} />,
  })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/' }),
    createRoute({ getParentRoute: () => root, path: '/c/$threadId' }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const { container } = await render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { container, router }
}

const region = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[aria-label="Agent activity"]')
const row = (container: HTMLElement, key: string) =>
  container.querySelector<HTMLButtonElement>(`[data-activity-row="${key}"]`)
const control = (container: HTMLElement, label: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)
/** The drawer opened straight onto this work: no list stands between them (CP-02, DR-02). */
function opensOnto(container: HTMLElement, key: string) {
  expect(useActivityView.getState().selected).toBe(key)
  expect(region(container)?.querySelector('[data-activity-row]')).toBeNull()
  expect(control(container, 'Find work')?.getAttribute('aria-pressed')).toBe('false')
}

beforeEach(() => {
  originalUrl = window.location.href
  window.location.href = 'https://theorem.test/'
  calls = []
  useActivityView.setState({
    open: false,
    expanded: false,
    placement: 'bottom',
    scope: 'project',
    selected: null,
    arranged: undefined,
    saved: {},
    origin: null,
  })
  useShell.setState({ workbench: undefined, askedProject: undefined })
  const spy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' })
    return new Response(null, { status: 404 })
  }) as unknown as typeof fetch)
  restoreFetch = () => spy.mockRestore()
})
afterEach(() => {
  restoreFetch?.()
  cleanup()
  window.location.href = originalUrl
})

test('a click selects without navigating; Open work reveals the thread and starts nothing', async () => {
  const { container, router } = await mount([thread('a'), thread('b')])
  act(() => useActivityView.getState().openView({ origin: null }))
  const b = await waitFor(() => row(container, 'thread:b'))
  await act(async () => b.click())
  expect(b.getAttribute('aria-pressed')).toBe('true')
  expect(router.state.location.pathname).toBe('/')
  const open = container.querySelector<HTMLButtonElement>(
    '[aria-label="Open work: Thread b"]',
  )!
  await act(async () => open.click())
  await waitFor(() => router.state.location.pathname === '/c/b')
  // Opening twice reveals the same thread; no request was a write.
  await act(async () => open.click())
  expect(router.state.location.pathname).toBe('/c/b')
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  // The drawer stays open: navigating is not closing.
  expect(region(container)).not.toBeNull()
})

test('a thread filed in the project shown now opens there, even when pinned elsewhere', async () => {
  const filed: ThreadEntry = {
    ...thread('m'),
    homeProjectId: 'q',
    memberships: [
      { projectId: 'q', pinned: true, atMs: 1 },
      { projectId: 'p', pinned: false, atMs: 2 },
    ] as ThreadEntry['memberships'],
  }
  useShell.setState({ projectId: 'p' })
  const { container, router } = await mount([filed])
  act(() => useActivityView.getState().openView({ origin: null }))
  const open = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Open work: Thread m"]',
    ),
  )
  await act(async () => open.click())
  await waitFor(() => router.state.location.pathname === '/c/m')
  expect(useShell.getState().projectId).toBe('p')
  // The chat route opens a thread in the project asked for, so the choice is recorded.
  expect(useShell.getState().askedProject).toEqual({
    threadId: 'm',
    projectId: 'p',
  })
})

test('Open work asks the owner to reveal the exact terminal, even with duplicate labels', async () => {
  const selected: string[] = []
  const unregister = registerActivitySource('p', {
    terminals: async () =>
      ['first', 'second'].map((session) => ({
        workspace: 'workspace',
        session,
        label: 'Shell',
        state: 'running',
      })),
    revealTerminal: async (resource: string) => {
      selected.push(resource)
      return true
    },
  })
  try {
    const { container, router } = await mount([])
    act(() => useActivityView.getState().openView({ origin: null }))
    const second = await waitFor(() =>
      row(container, 'terminal:workspace/second'),
    )
    const open = second.parentElement!.querySelector<HTMLButtonElement>(
      '[aria-label="Open work: Shell"]',
    )!
    await act(async () => open.click())
    expect(selected).toEqual(['workspace/second'])
    expect(router.state.location.pathname).toBe('/')
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  } finally {
    act(unregister)
  }
})

test('the drawer shows the workspace only after its owner reveals the selected session', async () => {
  const requested: string[] = []
  const shown: boolean[] = []
  let complete!: (value: boolean) => void
  const reveal = new Promise<boolean>((resolve) => (complete = resolve))
  const unregister = registerActivitySource('p', {
    terminals: async () => ['a', 'b'].map((session) => ({
      workspace: 'w',
      session,
      label: 'Shell',
      state: 'running',
    })),
    revealTerminal: async (resource) => {
      requested.push(resource)
      return reveal
    },
  })
  try {
    const { container } = await mount([], (_, visible) => shown.push(visible))
    act(() => useActivityView.getState().openView({ select: 'terminal:w/b' }))
    await waitFor(() => requested.length > 0)
    opensOnto(container, 'terminal:w/b')
    expect(requested).toEqual(['w/b'])
    expect(shown).not.toContain(true)
    await act(async () => complete(true))
    expect(shown.at(-1)).toBe(true)
    act(() => useActivityView.getState().close())
    expect(shown.at(-1)).toBe(false)
  } finally {
    act(unregister)
  }
})

test('a selected terminal keeps its revealed pane when the owner stops listing it', async () => {
  const visible: boolean[] = []
  const owner = {
    terminals: async () => [
      { workspace: 'p', session: 'shell-a', label: 'Shell', state: 'running' },
    ],
    revealTerminal: async () => true,
  }
  const reveal = spyOn(owner, 'revealTerminal')
  const unregister = registerActivitySource('p', owner)
  try {
    const { container } = await mount([], (_, shown) => visible.push(shown))
    act(() => useActivityView.getState().openView({ select: 'terminal:p/shell-a' }))
    await waitFor(() => visible.at(-1))
    await act(async () => useActivityView.getState().sync([], 'p', new Set(['terminal'])))

    opensOnto(container, 'terminal:p/shell-a')
    expect(region(container)?.textContent).toContain('Shell')
    expect(visible.at(-1)).toBe(true)
    expect(reveal).toHaveBeenCalledTimes(1)
  } finally {
    act(unregister)
  }
})

test('a late response from the previous Open work request cannot reveal the workbench', async () => {
  let resolveFirst: (opened: boolean) => void = () => {}
  const first = new Promise<boolean>((resolve) => {
    resolveFirst = resolve
  })
  const signals: AbortSignal[] = []
  const unregister = registerActivitySource('p', {
    terminals: async () =>
      ['first', 'second'].map((session) => ({
        workspace: 'workspace',
        session,
        label: session,
        state: 'running',
      })),
    revealTerminal: async (resource, signal) => {
      signals.push(signal)
      return resource === 'workspace/first' ? first : false
    },
  })
  try {
    const { container } = await mount([])
    act(() => useActivityView.getState().openView({ origin: null }))
    for (const session of ['first', 'second']) {
      const button = await waitFor(() =>
        container.querySelector<HTMLButtonElement>(
          `[aria-label="Open work: ${session}"]`,
        ),
      )
      await act(async () => button.click())
    }
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
    await act(async () => resolveFirst(true))
    expect(useShell.getState().workbench).toBeUndefined()
  } finally {
    act(unregister)
  }
})

test('Open work restores a detached side chat by its stored thread', async () => {
  const revealed: string[] = []
  const unregister = registerActivitySource('p', {
    sideChats: () => [
      {
        conversationId: 'side-view-id',
        threadId: 'stored-side-thread',
        detached: true,
      },
    ],
    revealSideChat: async (resource: string) => {
      revealed.push(resource)
      return true
    },
  })
  try {
    const { container, router } = await mount([])
    act(() => useActivityView.getState().openView({ origin: null }))
    const side = await waitFor(() =>
      row(container, 'sideChat:stored-side-thread'),
    )
    const open = side.parentElement!.querySelector<HTMLButtonElement>(
      '[aria-label="Open work: Side chat"]',
    )!
    await act(async () => open.click())
    expect(revealed).toEqual(['stored-side-thread'])
    expect(router.state.location.pathname).toBe('/')
  } finally {
    act(unregister)
  }
})

test('compact status reports waiting without adding an approval counter', async () => {
  const waiting = thread('waiting')
  waiting.attention.reasons = [
    {
      kind: 'approval',
      runId: 'run-waiting',
      approvalId: 'approval',
      toolName: 'tool',
      atMs: 1,
    },
  ]
  const { container } = await mount([thread('working'), waiting])
  const preview = await waitFor(() =>
    container.querySelector('[aria-label="Agent activity preview"]'),
  )
  expect(preview.textContent).toContain('1 working, 1 waiting')
  expect(preview.textContent).not.toContain('waiting for you')
})

test('the compact preview steps aside while a composer fills the page, and returns after', async () => {
  const sheet = document.createElement('div')
  sheet.dataset.appearancePart = 'sheet-frame'
  sheet.innerHTML =
    '<form data-writing-view="full"><div data-appearance-part="composer"></div></form>'
  document.body.append(sheet)
  const visibility = spyOn(
    Element.prototype,
    'checkVisibility',
  ).mockReturnValue(true)
  try {
    const { container } = await mount([thread('working')])
    const preview = () =>
      container.querySelector('[aria-label="Agent activity preview"]')
    await waitFor(() => container.querySelector('[data-testid="origin"]'))
    expect(preview()).toBeNull()
    sheet.firstElementChild!.setAttribute('data-writing-view', 'compact')
    await act(async () => {
      window.visualViewport?.dispatchEvent(new Event('resize'))
      // The frame the view watches changes, as a route change does.
      container
        .querySelector('[data-testid="origin"]')!
        .parentElement!.append(sheet)
    })
    expect(await waitFor(preview)).toBeTruthy()
  } finally {
    visibility.mockRestore()
    sheet.remove()
  }
})

test('compact Activity lists a running host terminal before opening the drawer', async () => {
  spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = input instanceof Request ? input.url : String(input)
    calls.push({ url, method: init?.method ?? 'GET' })
    if (!url.endsWith('/workspaces/p/terminals'))
      return new Response(null, { status: 404 })
    return Response.json({
      adoption: { state: 'settled' },
      sessions: [
        { session: 'shell-a', name: 'Host shell', backend: 'herdr', state: 'running' },
      ],
    })
  }) as typeof fetch)
  const { container } = await mount([])
  const preview = '[aria-label="Agent activity preview"]'
  const disclosure = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      `${preview} [aria-label="1 working"]`,
    ),
  )
  await act(async () => disclosure.click())
  await waitFor(() =>
    container.querySelector(`${preview} [data-activity-row="terminal:p/shell-a"]`),
  )
  expect(region(container)).toBeNull()
  expect(calls.filter((call) => call.url.includes('/api/environment/'))).toEqual([
    { method: 'GET', url: expect.stringMatching(/\/workspaces\/p\/terminals$/) },
  ])
})

test('compact Open work and double-click reveal the same running thread in the drawer', async () => {
  const { container, router } = await mount([thread('a')])
  const disclosure = () => waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Agent activity preview"] [aria-label="1 working"]',
    ),
  )
  const summary = await disclosure()
  await act(async () => summary.click())
  const open = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Agent activity preview"] [aria-label="Open work: Thread a"]',
    ),
  )
  await act(async () => open.click())
  expect(router.state.location.pathname).toBe('/')
  expect(region(container)).not.toBeNull()
  opensOnto(container, 'thread:a')

  await act(async () => useActivityView.getState().close())
  const again = await disclosure()
  await act(async () => again.click())
  const entry = await waitFor(() => row(container, 'thread:a'))
  await act(async () =>
    entry.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })),
  )
  expect(router.state.location.pathname).toBe('/')
  opensOnto(container, 'thread:a')
  expect(calls.filter((call) => call.method !== 'GET')).toEqual([])
})

test('the work finder shows when asked for and closes with Done, keeping the selection', async () => {
  const { container } = await mount([thread('a'), thread('b')])
  act(() => useActivityView.getState().openView({ origin: null }))
  // With nothing selected the finder is the drawer, and cannot be hidden.
  const b = await waitFor(() => row(container, 'thread:b'))
  expect(control(container, 'Hide work finder')?.disabled).toBe(true)
  expect(control(container, 'This project')?.getAttribute('aria-pressed')).toBe('true')
  await act(async () => b.click())
  // Choosing keeps the finder open until Done.
  expect(row(container, 'thread:b')?.getAttribute('aria-pressed')).toBe('true')
  await act(async () => control(container, 'Close work finder')!.click())
  opensOnto(container, 'thread:b')
  expect(control(container, 'This project')).toBeNull()
  expect(control(container, 'What this view cannot see')).toBeNull()
  await act(async () => control(container, 'Find work')!.click())
  expect(row(container, 'thread:b')?.getAttribute('aria-pressed')).toBe('true')
  expect(control(container, 'Hide work finder')?.getAttribute('aria-pressed')).toBe('true')
})

test('the full workspace reserves no room for the composer; the drawer does', async () => {
  const { container } = await mount([thread('a')])
  act(() => useActivityView.getState().openView({ select: 'thread:a' }))
  await waitFor(() => region(container))
  expect(region(container)?.style.bottom).toMatch(/px$/)
  await act(async () => control(container, 'Expand to full workspace')!.click())
  expect(region(container)?.dataset.activityPlacement).toBe('full')
  expect(region(container)?.style.bottom).toBe('var(--sheet-inset)')
})

test('closing after Show all returns focus to the preview’s Show all', async () => {
  const { container } = await mount([thread('a')])
  const show = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('[data-activity-return]'),
  )
  show.focus()
  await act(async () => show.click())
  await waitFor(() => region(container))
  await act(async () => {
    useActivityView.getState().close()
    await Bun.sleep(40)
  })
  expect(document.activeElement?.hasAttribute('data-activity-return')).toBe(
    true,
  )
})

test('double-clicking a drawer row opens its work, like the Open work action', async () => {
  const { container, router } = await mount([thread('a')])
  act(() => useActivityView.getState().openView({ origin: null }))
  const a = await waitFor(() => row(container, 'thread:a'))
  await act(async () => {
    a.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  await waitFor(() => router.state.location.pathname === '/c/a')
})

test('Escape closes only from the view’s own chrome and returns focus to the opener', async () => {
  const { container } = await mount(
    [thread('a')],
    undefined,
    <textarea aria-label="Workspace input" />,
  )
  const origin = container.querySelector<HTMLButtonElement>(
    '[data-testid="origin"]',
  )!
  origin.focus()
  act(() => useActivityView.getState().openView({ origin }))
  const a = await waitFor(() => row(container, 'thread:a'))
  await act(async () => a.click())
  const input = await waitFor(() =>
    container.querySelector('[aria-label="Workspace input"]'),
  )
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(region(container)).not.toBeNull()
  // A control that already handled Escape keeps it.
  const handled = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  handled.preventDefault()
  await act(async () => {
    a.dispatchEvent(handled)
  })
  expect(region(container)).not.toBeNull()
  a.focus()
  await act(async () => {
    a.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(region(container)).toBeNull()
  expect(document.activeElement).toBe(origin)
})

test('expanding and restoring keep the selection and the row', async () => {
  const { container } = await mount([thread('a'), thread('b')])
  act(() => useActivityView.getState().openView({ origin: null }))
  const b = await waitFor(() => row(container, 'thread:b'))
  await act(async () => b.click())
  const expand = container.querySelector<HTMLButtonElement>(
    '[aria-label="Expand to full workspace"]',
  )!
  await act(async () => expand.click())
  expect(region(container)?.dataset.activityPlacement).toBe('full')
  expect(row(container, 'thread:b')?.getAttribute('aria-pressed')).toBe('true')
  const restore = container.querySelector<HTMLButtonElement>(
    '[aria-label="Restore drawer"]',
  )!
  await act(async () => restore.click())
  expect(region(container)?.dataset.activityPlacement).toBe('bottom')
  expect(row(container, 'thread:b')?.getAttribute('aria-pressed')).toBe('true')
})

test('new work joins the end without moving focus, the selection or other rows', async () => {
  const { container } = await mount([thread('a'), thread('b')])
  act(() => useActivityView.getState().openView({ origin: null }))
  const b = await waitFor(() => row(container, 'thread:b'))
  await act(async () => b.click())
  b.focus()
  act(() => {
    client.setQueryData(
      organizationKey,
      organization([thread('c'), thread('b'), thread('a', false)]),
    )
  })
  await waitFor(() => row(container, 'thread:c'))
  const keys = [
    ...container.querySelectorAll<HTMLElement>('[data-activity-row]'),
  ].map((el) => el.dataset.activityRow)
  expect(keys).toEqual(['thread:a', 'thread:b', 'thread:c'])
  expect(document.activeElement).toBe(row(container, 'thread:b'))
  expect(useActivityView.getState().selected).toBe('thread:b')
  // The thread that stopped running stays, saying so.
  expect(row(container, 'thread:a')?.textContent).toContain(
    'Not listed as working now',
  )
})

test('the compact preview counts work; its header opens the drawer on that run', async () => {
  const { container, router } = await mount([thread('a'), thread('b')])
  const preview = await waitFor(() =>
    container.querySelector<HTMLElement>(
      '[aria-label="Agent activity preview"]',
    ),
  )
  expect(preview.textContent).toContain('2 working')
  const disclosure =
    preview.querySelector<HTMLButtonElement>('[aria-expanded]')!
  await act(async () => disclosure.click())
  const b = await waitFor(() => row(container, 'thread:b'))
  // A single click selects in place.
  await act(async () => b.click())
  expect(region(container)).toBeNull()
  expect(router.state.location.pathname).toBe('/')
  await act(async () => {
    b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })
  await waitFor(() => region(container))
  opensOnto(container, 'thread:b')
  expect(router.state.location.pathname).toBe('/')
})

test('an unmounted workspace lists a project run, its specialist and a host terminal', async () => {
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
  ) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.includes('/project-runs?'))
      return Response.json({
        complete: true,
        nextCursor: null,
        runs: [
          {
            runId: 'lead',
            projectId: 'p',
            threadId: 't',
            label: 'Lead run',
            status: 'agent_acting',
          },
          {
            runId: 'child',
            projectId: 'p',
            threadId: 't',
            parentRunId: 'lead',
            label: 'Specialist',
            status: 'closed',
          },
        ],
      })
    if (url.endsWith('/terminals'))
      return Response.json({
        adoption: { state: 'settled' },
        sessions: [
          {
            session: 'exact',
            backend: 'herdr',
            name: 'External terminal',
            state: 'running',
          },
        ],
      })
    return new Response(null, { status: 404 })
  }) as unknown as typeof fetch)
  const { container } = await mount([])
  act(() => useActivityView.getState().openView({ origin: null }))
  await waitFor(
    () =>
      client.getQueryState(['workbench', 'project-runs', 'p'])?.status !==
      'pending',
  )
  expect(
    client.getQueryState(['workbench', 'project-runs', 'p'])?.error,
  ).toBeNull()
  await waitFor(() => row(container, 'run:lead'))
  await waitFor(() => row(container, 'delegation:child'))
  await waitFor(() => row(container, 'terminal:p/exact'))
  expect(
    fetchSpy.mock.calls.every(
      ([, init]) => !init?.method || init.method === 'GET',
    ),
  ).toBe(true)
})

test('the view says what it cannot see', async () => {
  const { container } = await mount([thread('a')])
  act(() => useActivityView.getState().openView({ origin: null }))
  await waitFor(() => region(container))
  const text = region(container)!.textContent
  expect(text).toContain('Project runs have not been listed')
  expect(text).toContain(
    'Side-chat views are listed when the workspace is open here',
  )
})

test('work that finishes under focus keeps its row and the preview until focus leaves', async () => {
  const { container } = await mount([thread('a')])
  const preview = await waitFor(() =>
    container.querySelector<HTMLElement>(
      '[aria-label="Agent activity preview"]',
    ),
  )
  const disclosure =
    preview.querySelector<HTMLButtonElement>('[aria-expanded]')!
  await act(async () => disclosure.click())
  const a = await waitFor(() => row(container, 'thread:a'))
  act(() => a.focus())
  // Thread a's run ends: the organization no longer lists it as working.
  await act(async () => {
    client.setQueryData(organizationKey, organization([thread('a', false)]))
  })
  const settled = await waitFor(() => {
    const now = container.querySelector<HTMLElement>(
      '[aria-label="Agent activity preview"]',
    )
    return now?.textContent.includes('Nothing working now') ? now : null
  })
  expect(document.activeElement).toBe(row(container, 'thread:a'))
  expect(
    settled.querySelector('[aria-expanded][aria-label="Nothing working now"]'),
  ).not.toBeNull()
  act(() => container.querySelector<HTMLButtonElement>('[data-testid="origin"]')?.focus())
  await waitFor(() => !container.querySelector('[aria-label="Agent activity preview"]'))
})

test('a mounted view counts as a host, so commands can open it', async () => {
  expect(useActivityView.getState().hosts).toBe(0)
  await mount([])
  expect(useActivityView.getState().hosts).toBe(1)
  cleanup()
  expect(useActivityView.getState().hosts).toBe(0)
})
