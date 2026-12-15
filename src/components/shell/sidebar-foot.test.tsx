// SOURCING: bun:test over the tools along the sidebar's foot, rendered with React into
// happy-dom inside a memory router and a query client seeded with the organization.
// fetch is stubbed, as no Theorem is running.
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
import { act } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { WORKBENCH_LABEL } from '@/components/workbench/label'
import { organizationKey } from '@/lib/theorem/organization'
import type {
  LibrarianStatus,
  OrganizationRead,
  OrganizeEvent,
} from '@/lib/theorem/organization'
import { SidebarFoot } from './sidebar-foot'
import { useShell } from './shell-state'

const librarian = (change: Partial<LibrarianStatus> = {}): LibrarianStatus => ({
  state: 'idle',
  paused: false,
  jobs: { membership: { enabled: true }, summary: { enabled: true } },
  queued: 0,
  recent: [],
  ...change,
})

const organization = (
  change: Partial<OrganizationRead> = {},
): OrganizationRead => ({
  schema: 'theorem-organization/1',
  served: true,
  complete: true,
  projects: [],
  threads: [],
  librarian: librarian(),
  ...change,
})

async function mount(
  read: OrganizationRead | undefined,
  { path = '/spaces', end }: { path?: string; end?: ReactNode } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  if (read) client.setQueryData(organizationKey, read)
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <SidebarFoot end={end} />
        <Outlet />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren(
      ['/', 'spaces', 'settings'].map((at) =>
        createRoute({ getParentRoute: () => root, path: at }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const view = await render(<RouterProvider router={router} />)
  const bar = await waitFor(() =>
    view.container.querySelector('[role="toolbar"]'),
  )
  const tool = (name: string) =>
    [...bar.querySelectorAll<HTMLElement>('a, button')].find((found) =>
      (found.getAttribute('aria-label') ?? '').startsWith(name),
    )!
  return { router, bar, tool, ...view }
}

const press = (element: HTMLElement) => act(async () => element.click())

let restoreFetch: (() => void) | undefined
beforeEach(() => {
  useShell.setState({ filesShown: false, workbench: undefined })
  const spy = spyOn(globalThis, 'fetch').mockImplementation(
    (async () =>
      new Response(null, { status: 404 })) as unknown as typeof fetch,
  )
  restoreFetch = () => spy.mockRestore()
})
afterEach(async () => {
  restoreFetch?.()
  await cleanup()
})

test('the foot is one toolbar: Settings, the Librarian, the files and the workspace, each named', async () => {
  const { bar, tool } = await mount(organization())
  expect(bar.getAttribute('aria-label')).toBe('Sidebar tools')
  expect(
    [...bar.querySelectorAll('a, button')].map((found) =>
      found.getAttribute('aria-label'),
    ),
  ).toEqual(['Settings', 'Librarian', 'Files', WORKBENCH_LABEL])
  // Named for assistive technology, with no hover tooltip.
  for (const found of bar.querySelectorAll('a, button'))
    expect(found.hasAttribute('title')).toBe(false)
  // Settings is somewhere to go; the rest are things to do.
  expect(tool('Settings').tagName).toBe('A')
  expect(tool('Settings').getAttribute('href')).toBe('/settings')
  expect(tool('Settings').hasAttribute('aria-pressed')).toBe(false)
  // One stop for the Tab key; the arrows move between the tools.
  expect(
    [...bar.querySelectorAll('a, button')].filter(
      (found) => found.getAttribute('tabindex') === '0',
    ),
  ).toHaveLength(1)
})

test('Settings says when it is where you are', async () => {
  const { tool } = await mount(organization(), { path: '/settings' })
  expect(tool('Settings').getAttribute('aria-current')).toBe('page')
  const elsewhere = await mount(organization())
  expect(elsewhere.tool('Settings').hasAttribute('aria-current')).toBe(false)
})

test('Files shows the files in the sidebar and hides them again, staying in the mode', async () => {
  const { router, tool } = await mount(organization())
  const files = tool('Files')
  expect(files.getAttribute('aria-pressed')).toBe('false')

  await press(files)
  expect(useShell.getState().filesShown).toBe(true)
  expect(tool('Files').getAttribute('aria-pressed')).toBe('true')
  expect(router.state.location.pathname).toBe('/spaces')

  await press(tool('Files'))
  expect(useShell.getState().filesShown).toBe(false)
  expect(tool('Files').getAttribute('aria-pressed')).toBe('false')
})

test('the workbench tool opens the workbench beside the view and closes it', async () => {
  const { tool } = await mount(organization())
  expect(tool(WORKBENCH_LABEL).getAttribute('aria-pressed')).toBe('false')
  await press(tool(WORKBENCH_LABEL))
  expect(useShell.getState().workbench).not.toBe('closed')
  expect(useShell.getState().workbench).toBeDefined()
  expect(tool(WORKBENCH_LABEL).getAttribute('aria-pressed')).toBe('true')
  await press(tool(WORKBENCH_LABEL))
  expect(useShell.getState().workbench).toBe('closed')
  expect(tool(WORKBENCH_LABEL).getAttribute('aria-pressed')).toBe('false')
})

test('the Librarian is behind its button: quiet with no news, marked with it, and opened to read', async () => {
  const quiet = await mount(organization())
  expect(quiet.tool('Librarian').hasAttribute('data-news')).toBe(false)
  expect(quiet.tool('Librarian').getAttribute('aria-label')).toBe('Librarian')
  // Nothing of it is in the sidebar until it is opened.
  expect(document.body.textContent).not.toContain('Organize threads')

  const filed = {
    eventId: 'e1',
    atMs: Date.now() - 60_000,
    actor: 'librarian',
    kind: 'joined',
    threadId: 't1',
    text: 'Filed “Kelp pass” under Optics',
    why: 'It is about the same lens work.',
    reversible: true,
  } as unknown as OrganizeEvent
  const busy = await mount(
    organization({ librarian: librarian({ recent: [filed] }) }),
  )
  const button = busy.tool('Librarian')
  expect(button.hasAttribute('data-news')).toBe(true)
  expect(button.getAttribute('aria-label')).toStartWith(
    'Librarian: 1 thread organized',
  )
  expect(button.getAttribute('aria-expanded')).toBe('false')

  await press(button)
  const panel = await waitFor(() =>
    document.querySelector('section[aria-label="Librarian"]'),
  )
  expect(busy.tool('Librarian').getAttribute('aria-expanded')).toBe('true')
  expect(panel.textContent).toContain('Filed “Kelp pass” under Optics')
  expect(panel.textContent).toContain('Why?')
  expect(panel.textContent).toContain('Undo')
  // What it may do is in the same place as what it did.
  expect(panel.textContent).toContain('Organize threads')
  expect(panel.querySelectorAll('[role="switch"]')).toHaveLength(3)
})

test('where the Librarian is not run, its button says so instead of showing switches', async () => {
  const { tool } = await mount(organization({ served: false }))
  await press(tool('Librarian'))
  const panel = await waitFor(() =>
    document.querySelector('section[aria-label="Librarian"]'),
  )
  expect(panel.textContent).toContain('does not run the Librarian')
  expect(panel.querySelector('[role="switch"]')).toBeNull()
})

test("a mode's own tool sits at the far end, outside the shared toolbar", async () => {
  const { bar, container } = await mount(organization(), {
    end: <button type="button">GPU</button>,
  })
  const foot = container.querySelector('[data-slot="sidebar-foot"]')!
  const own = [...foot.querySelectorAll('button')].find(
    (found) => found.textContent === 'GPU',
  )!
  expect(bar.contains(own)).toBe(false)
  expect(
    bar.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
  const without = await mount(organization())
  expect(
    without.container.querySelector('[data-slot="sidebar-foot"]')!.children,
  ).toHaveLength(1)
})
