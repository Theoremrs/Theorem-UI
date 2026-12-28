// SOURCING: bun:test over the palette rendered with React into happy-dom inside a memory router, as rail.test.tsx does; Theorem's files search is replaced at its module (the hook the palette reads) and fetch is stubbed, as no Theorem is running
import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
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
import {
  registerNotesCommand,
  useNotesCommands,
} from '@/components/notes/commands/registry'
import * as notes from '@/lib/theorem/notes'
import * as realSearch from '@/lib/theorem/notes-index/search'
import { useNotesWorkspace } from '@/components/notes/notes-workspace-state'
import { REVIEW_ROLE_ID } from '@/lib/customize/contracts'
import { useCustomizeStore } from '@/lib/customize/store'

const hits = [
  { documentId: 'doc-1', title: 'Garden plan', path: 'Garden plan.md' },
  {
    documentId: 'doc-2',
    title: 'Garden tools',
    path: 'Garden tools.md',
    matched: 'alias',
  },
]
// The module keeps its other exports: a module mock lasts the whole run,
// and later files call the real search.
mock.module('@/lib/theorem/notes-index/search', () => ({
  ...realSearch,
  // As the real hook does: the last answer stays as placeholder data, even
  // once the search is empty and the query is off.
  useNoteHits: () => ({ data: hits }),
}))

const { CommandPalette, useCommandPalette } = await import('./command-palette')

async function openPalette() {
  const root = createRootRoute({
    component: () => (
      <>
        <CommandPalette />
        <Outlet />
      </>
    ),
  })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: '/' }),
    createRoute({ getParentRoute: () => root, path: '/notes/$documentId' }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await render(<RouterProvider router={router} />)
  act(() => useCommandPalette.getState().setOpen(true))
  const input = await waitFor(() =>
    document.querySelector<HTMLInputElement>('input[role="combobox"]'),
  )
  return { router, input }
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent)
const realOpenBeside = useNotesWorkspace.getState().openBeside
const requests: string[] = []
let restoreFetch: (() => void) | undefined
beforeEach(() => {
  requests.length = 0
  const spy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    requests.push(
      `${init?.method ?? 'GET'} ${String(input instanceof Request ? input.url : input)}`,
    )
    return new Response(null, { status: 404 })
  }) as unknown as typeof fetch)
  restoreFetch = () => spy.mockRestore()
})
// The registry is the whole run's: what other files installed (the defaults,
// Convert to task) is put back, or a later file's once-only install finds it gone.
const registered = useNotesCommands.getState().commands
afterAll(() => useNotesCommands.setState({ commands: registered }))
afterEach(() => {
  restoreFetch?.()
  cleanup()
  useCommandPalette.setState({ open: false })
  useNotesWorkspace.setState({ api: undefined, openBeside: realOpenBeside })
  useNotesCommands.setState({ commands: new Map() })
})

test('typing a name lists matching notes, with an alias marked, and a Create row for the typed name', async () => {
  const { input } = await openPalette()
  await type(input, 'Garden')
  const rows = await waitFor(() =>
    options().some((o) => o.includes('Garden plan')) ? options() : undefined,
  )
  expect(
    rows.some((o) => o.includes('Garden tools') && o.includes('alias')),
  ).toBe(true)
  expect(rows.some((o) => o.includes('Create Garden'))).toBe(true)
})

test('clearing the search drops the notes the last one found', async () => {
  const { input } = await openPalette()
  await type(input, 'Garden')
  await waitFor(() => options().some((o) => o.includes('Garden plan')))
  await type(input, '')
  await waitFor(() => !options().some((o) => o.includes('Garden')))
  expect(options().some((o) => o.includes('Create'))).toBe(false)
})

test('no Create row when a note already has that title', async () => {
  const { input } = await openPalette()
  await type(input, 'Garden plan')
  const rows = await waitFor(() =>
    options().some((o) => o.includes('Garden plan')) ? options() : undefined,
  )
  expect(rows.some((o) => o.startsWith('Create'))).toBe(false)
})

test('Enter on a note opens it; Mod+Enter opens it beside when the workspace is open', async () => {
  const beside: string[] = []
  useNotesWorkspace.setState({
    api: { panels: [] } as never,
    openBeside: (id: string) => (beside.push(id), true),
  })
  const { input, router } = await openPalette()
  await type(input, 'Garden')
  await waitFor(() =>
    options().some((o) => o.includes('Garden plan')) ? true : undefined,
  )
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
      }),
    )
  })
  await waitFor(() => (beside.length ? true : undefined))
  expect(beside).toEqual(['doc-1'])
  expect(router.state.location.pathname).toBe('/')
})

test('Enter without Mod opens the note here, in the route', async () => {
  const { input, router } = await openPalette()
  await type(input, 'Garden')
  await waitFor(() =>
    options().some((o) => o.includes('Garden plan')) ? true : undefined,
  )
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
  await waitFor(() =>
    router.state.location.pathname === '/notes/doc-1' ? true : undefined,
  )
})

test('a Notes commands group shows the commands with their shortcut, only while the workspace is open', async () => {
  registerNotesCommand({
    id: 't.go',
    label: 'Go somewhere',
    defaultKey: 'Mod+Alt+G',
    run: () => undefined,
  })
  const closed = await openPalette()
  await type(closed.input, 'Go somewhere')
  expect(options().some((o) => o.startsWith('Go somewhere'))).toBe(false)
  cleanup()
  useCommandPalette.setState({ open: false })
  useNotesWorkspace.setState({ api: { panels: [] } as never })
  const open = await openPalette()
  await type(open.input, 'Go somewhere')
  const row = await waitFor(() =>
    options().find((o) => o.startsWith('Go somewhere')),
  )
  expect(row).toMatch(/G/)
})

test('the Create row makes the note the name asks for, and opens it', async () => {
  const create = spyOn(notes, 'createNote').mockResolvedValue({
    documentId: 'doc-new',
    title: 'Brand new idea',
    markdown: '# Brand new idea\n',
    savedMarkdown: '# Brand new idea\n',
    revision: { position: 1, contentDigest: 'd' },
    documentKind: 'authored',
    editable: true,
  } as never)
  const { input, router } = await openPalette()
  await type(input, 'Brand new idea')
  const row = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      o.textContent.startsWith('Create Brand new idea'),
    ),
  )
  await act(async () => row.click())
  await waitFor(() =>
    router.state.location.pathname === '/notes/doc-new' ? true : undefined,
  )
  expect(create).toHaveBeenCalledWith('# Brand new idea\n')
  create.mockRestore()
})

test('Customize this view is offered only while a Review is there to customize', async () => {
  const { input } = await openPalette()
  await type(input, 'Customize')
  expect(options().some((o) => o.startsWith('Customize this view'))).toBe(false)

  let unmount: () => void = () => {}
  act(() => {
    unmount = useCustomizeStore.getState().registerMountedReview({
      instanceId: 'review.0123456789abcdef',
      roleId: REVIEW_ROLE_ID,
      workspaceId: 'w1',
      refresh: async () => null,
      getActiveModuleId: () => REVIEW_ROLE_ID,
    })
  })
  await waitFor(() =>
    options().some((o) => o.startsWith('Customize this view')),
  )
  act(() => unmount())
})
