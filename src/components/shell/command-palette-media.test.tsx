// SOURCING: none — bun:test over the real palette in a memory router with the CRM register fixture behind window.fetch (a Person type declared as the PDF class, holding its file's path) and the Files search answered by installFakeTheorem; a hit inside a PDF is chosen and opens the object's record page at the hit's page. NP-SEARCH-05
import { afterEach, beforeEach, expect, test } from 'bun:test'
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
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { useMediaPageRequest } from '@/components/notes/media/media-page-request'
import { useNotesWorkspace } from '@/components/notes/notes-workspace-state'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { CommandPalette, useCommandPalette } from './command-palette'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
const realOpen = useNotesWorkspace.getState().open
let restore = () => {}
let server: ReturnType<typeof createFixtureServer>
beforeEach(() => {
  page.setURL('http://localhost:3000/')
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(() => {
  restore()
  cleanup()
  window.fetch = realFetch
  useCommandPalette.setState({ open: false })
  useMediaPageRequest.setState({ request: undefined })
  useNotesWorkspace.setState({ open: realOpen })
})

test('NP-SEARCH-05: a word found only inside a PDF is a Media row in the palette, and choosing it opens the PDF object at that page', async () => {
  const type = server.state.types.find(
    (t) => t.object_type_id === FIXTURE_TYPE.person,
  )!
  type.label_singular = 'PDF'
  type.fields.push({
    key: 'path',
    label: 'path',
    field_type: { kind: 'text' } as never,
    required: false,
    system: false,
  })
  server.handle({
    query: 'mutation { invokeRecordVerb }',
    variables: {
      objectTypeId: FIXTURE_TYPE.person,
      verb: 'create_one',
      input: { name: 'field-notes', path: 'Files/field-notes.pdf' },
    },
  })
  const row = server.state.nodes.find(
    (n) => n.properties.name === 'field-notes',
  )!
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/files/v1/search': () => ({
      schema: 'theorem-files/1',
      hits: [
        {
          path: 'Files/field-notes.pdf',
          title: 'field-notes',
          score: 3,
          snippet: 'an <mark>inventory</mark> of tools',
          page: 4,
          class: 'PDF',
        },
      ],
    }),
  })
  const opened: unknown[] = []
  useNotesWorkspace.setState({
    open: (spec) => void opened.push(spec),
  })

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
    )!.set!.call(input, 'inventory')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const option = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) =>
      o.textContent.includes('field-notes'),
    ),
  )
  expect(option.textContent).toContain('p. 4')
  expect(document.body.textContent).toContain('Media')
  await act(async () => {
    option.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await waitFor(() => opened.length > 0)
  expect(opened[0]).toEqual({ kind: 'record', key: `record:Person/${row.id}` })
  expect(useMediaPageRequest.getState().request).toEqual({
    path: 'Files/field-notes.pdf',
    page: 4,
  })
}, 40_000)
