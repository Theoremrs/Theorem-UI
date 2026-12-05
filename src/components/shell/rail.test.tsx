// SOURCING: bun:test over the rail's Files control and destination order, rendered with React into
// happy-dom inside a memory router with the app's mode routes. fetch is stubbed,
// as no Theorem is running.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { Rail, orderModes } from './rail'
import { useShell } from './shell-state'

function renderRail(
  props: { collapsible?: boolean; workspaceFull?: boolean },
  initialEntry = '/vault',
) {
  const root = createRootRoute({ component: Outlet })
  const shell = createRoute({
    getParentRoute: () => root,
    id: '_chat',
    component: () => (
      <>
        <Rail {...props} />
        <Outlet />
      </>
    ),
  })
  const routeTree = root.addChildren([
    shell.addChildren(
      ['/', 'vault', 'code', 'notes'].map((path) =>
        createRoute({ getParentRoute: () => shell, path }),
      ),
    ),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  return { router, rendered: render(<RouterProvider router={router} />) }
}

const click = (button: HTMLButtonElement) => act(async () => button.click())

let restoreFetch: (() => void) | undefined
beforeEach(() => {
  useShell.setState({
    filesShown: false,
    railOrder: [],
    panelCollapsed: {},
    chatThreadId: undefined,
    workbench: undefined,
  })
  const spy = spyOn(globalThis, 'fetch').mockImplementation(
    (async () =>
      new Response(null, { status: 404 })) as unknown as typeof fetch,
  )
  restoreFetch = () => spy.mockRestore()
})
afterEach(() => {
  restoreFetch?.()
  cleanup()
})

test("on a phone, Files shows the drawer's files and stays in the mode", async () => {
  const { router, rendered } = renderRail({})
  const { container } = await rendered
  const files = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Files"]'),
  )

  await click(files)
  await waitFor(() => files.getAttribute('aria-pressed') === 'true')
  expect(useShell.getState().filesShown).toBe(true)
  expect(router.state.location.pathname).toBe('/vault')

  await click(files)
  await waitFor(() => files.getAttribute('aria-pressed') === 'false')
  expect(useShell.getState().filesShown).toBe(false)
})

test('on the desktop, Files leaves a mode that covers the panel', async () => {
  const { router, rendered } = renderRail({ collapsible: true })
  const { container } = await rendered
  const files = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Files"]'),
  )

  await click(files)

  await waitFor(() => router.state.location.pathname === '/')
  expect(useShell.getState().filesShown).toBe(true)
})

test('Home restores its normal panel from Files before toggling it closed', async () => {
  const { router, rendered } = renderRail({ collapsible: true })
  const { container } = await rendered
  const files = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Files"]'),
  )
  const home = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Home"]'),
  )

  await click(files)
  await waitFor(() => router.state.location.pathname === '/')
  expect(useShell.getState().filesShown).toBe(true)

  await click(home)
  expect(useShell.getState().filesShown).toBe(false)
  expect(useShell.getState().panelCollapsed.chat).toBe(false)
  expect(home.getAttribute('aria-expanded')).toBe('true')
  expect(files.getAttribute('aria-pressed')).toBe('false')
  expect(router.state.location.pathname).toBe('/')

  await click(home)
  expect(useShell.getState().panelCollapsed.chat).toBe(true)
  expect(home.getAttribute('aria-expanded')).toBe('false')
})

test('a destination leaves Files and reopens its previously collapsed panel', async () => {
  useShell.setState({ panelCollapsed: { notes: true } })
  const { router, rendered } = renderRail({ collapsible: true }, '/')
  const { container } = await rendered
  const files = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Files"]'),
  )
  const notes = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Notes"]'),
  )

  await click(files)
  expect(useShell.getState().filesShown).toBe(true)
  await click(notes)
  await waitFor(() => router.state.location.pathname === '/notes')

  expect(useShell.getState().filesShown).toBe(false)
  expect(useShell.getState().panelCollapsed.notes).toBe(false)
  expect(notes.getAttribute('aria-expanded')).toBe('true')
})

test('on a phone, the active destination returns from Files to its normal list', async () => {
  const { router, rendered } = renderRail({}, '/')
  const { container } = await rendered
  const files = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Files"]'),
  )
  const home = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Home"]'),
  )

  await click(files)
  expect(useShell.getState().filesShown).toBe(true)
  await click(home)

  expect(useShell.getState().filesShown).toBe(false)
  expect(router.state.location.pathname).toBe('/')
})

test('Home exits the full workspace and reveals its normal panel', async () => {
  useShell.setState({ workbench: 'full', panelCollapsed: { chat: true } })
  const { router, rendered } = renderRail(
    { collapsible: true, workspaceFull: true },
    '/',
  )
  const { container } = await rendered
  const home = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Home"]'),
  )

  await click(home)

  expect(useShell.getState().workbench).toBe('closed')
  expect(useShell.getState().panelCollapsed.chat).toBe(false)
  expect(router.state.location.pathname).toBe('/')
})

test('the rail keeps the order destinations were dragged into', () => {
  const modes = (order: Parameters<typeof orderModes>[0]) =>
    orderModes(order).map((entry) => entry.mode)
  expect(modes([])).toEqual([
    'chat',
    'index',
    'notes',
    'pages',
    'vault',
    'spaces',
    'canvas',
    'code',
  ])
  // A mode the saved order does not name follows in its default place.
  // Legacy 'ide' entries normalize to canonical 'code' without duplication.
  expect(modes(['ide', 'chat', 'canvas'])).toEqual([
    'code',
    'chat',
    'canvas',
    'index',
    'notes',
    'pages',
    'vault',
    'spaces',
  ])
  // Records moved into the Index; an order saved while the CRM had its own
  // place on the rail still lists only the destinations there are.
  expect(
    modes(['crm' as Parameters<typeof orderModes>[0][number], 'code']),
  ).toEqual([
    'code',
    'chat',
    'index',
    'notes',
    'pages',
    'vault',
    'spaces',
    'canvas',
  ])
})

test('Alt and an arrow move a destination without opening it', async () => {
  const { router, rendered } = renderRail({ collapsible: true })
  const { container } = await rendered
  const code = await waitFor(() =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Code"]'),
  )
  const press = (key: string) =>
    act(async () => {
      code.dispatchEvent(
        new KeyboardEvent('keydown', { key, altKey: true, bubbles: true }),
      )
    })

  await press('ArrowUp')
  await press('ArrowUp')
  const order = useShell.getState().railOrder
  expect(order.slice(-3)).toEqual(['code', 'spaces', 'canvas'])
  expect(router.state.location.pathname).toBe('/vault')

  const labels = () =>
    [...container.querySelectorAll('nav[aria-label="Modes"] button')].map(
      (button) => button.getAttribute('aria-label'),
    )
  await waitFor(() => labels().indexOf('Code') === labels().length - 3)
  // A screen reader hears where it went.
  expect(container.querySelector('#rail-modes-moved')?.textContent).toBe(
    `Code moved to position ${labels().length - 2} of ${labels().length}.`,
  )
})

test("on the desktop the tab joins the Vault's sheet, which covers the open panel", async () => {
  useShell.setState({ panelCollapsed: {} })
  const { router, rendered } = renderRail({ collapsible: true })
  await rendered
  const junction = await waitFor(() =>
    document.querySelector<HTMLElement>('.rail-junction'),
  )
  expect(junction.dataset.joins).toBe('sheet')
  await act(async () => router.navigate({ to: '/' }))
  await waitFor(() =>
    document.querySelector<HTMLElement>('.rail-junction')?.dataset.joins ===
    'navigation'
      ? true
      : undefined,
  )
})
