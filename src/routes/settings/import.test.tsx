// The import list's real response shape, served in-process; no hosted backend is running.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import { Route } from './import'
import { bootstrap } from '@/lib/theorem/client'
import { importsQuery } from '@/lib/theorem/imports'
import type { ImportList, ImportStatus } from '@/lib/theorem/imports'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let fetchSpy: ReturnType<typeof spyOn>
let listed: unknown
let refusing = false
const clients: QueryClient[] = []

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const path = new URL(new Request(input, init).url).pathname
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    if (path.endsWith('/projects/proj_1/imports'))
      return refusing
        ? Response.json({ detail: 'unavailable' }, { status: 500 })
        : Response.json(listed)
    return Response.json({ detail: 'not served here' }, { status: 404 })
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(async () => {
  refusing = false
  await bootstrap(true)
})
afterEach(async () => {
  await cleanup()
  clients.splice(0).forEach((client) => client.clear())
})

const record = (status: ImportStatus) => ({
  importId: `imp_${status}`,
  projectId: 'proj_1',
  kind: 'text',
  title: `A ${status} note`,
  status,
  createdAtMs: 1,
  updatedAtMs: 1,
})

const RECALLS = 'your chats recall the parts that matter'

async function open(
  body: { items: { title: string }[]; recallUnavailable?: string },
  // The page's own description mentions notes, so wait for a row's title.
  shows = body.items[0]!.title,
) {
  listed = body
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  clients.push(client)
  client.setQueryData(
    ['theorem', 'projects'],
    [{ projectId: 'proj_1', title: 'Chats' }],
  )
  const Component = Route.options.component!
  const { container } = await render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  )
  await waitFor(() => container.textContent.includes(shows))
  return { client, container }
}

const notice = (container: HTMLElement) =>
  container.querySelector('[role="status"]')

test.each([
  ['not_set_up', 'Search for imports is not set up on this Theorem.'],
  ['starting', 'Search is still starting.'],
  ['failed', 'Search is not working at the moment.'],
])(
  'saved imports that cannot be searched say so (%s)',
  async (reason, says) => {
    const { container } = await open({
      items: [record('ready')],
      recallUnavailable: reason,
    })
    expect(notice(container)?.textContent).toContain(
      'Your imports are saved, but search is unavailable',
    )
    expect(notice(container)?.textContent).toContain(says)
    expect(notice(container)?.textContent).toContain('Lexical search')
    expect(container.textContent).not.toContain('What your chats can draw on.')
    expect(container.textContent).toContain('Ready')
  },
)

test('a Theorem that does not report search leaves the page as it was', async () => {
  const { container } = await open({ items: [record('ready')] })
  expect(notice(container)).toBeNull()
  expect(container.textContent).toContain('What your chats can draw on.')
})

test('nothing saved yet means there is nothing to warn about', async () => {
  const { container } = await open({
    items: [record('failed'), record('indexing')],
    recallUnavailable: 'failed',
  })
  expect(notice(container)).toBeNull()
  expect(container.textContent).toContain('What your chats can draw on.')
})

test('a reason this page does not know still shows the notice', async () => {
  const { container } = await open({
    items: [record('ready')],
    recallUnavailable: 'something_new',
  })
  expect(notice(container)?.textContent).toContain('search is unavailable')
  expect(notice(container)?.textContent).not.toContain('something_new')
  expect(notice(container)?.textContent).not.toContain('undefined')
  const paragraphs = [...notice(container)!.querySelectorAll('p')]
  // A count, not the elements: a failure must not print the whole page.
  expect(paragraphs.filter((p) => !p.textContent).length).toBe(0)
})

test('the page header stops promising recall while the notice shows', async () => {
  const { client, container } = await open({
    items: [record('ready')],
    recallUnavailable: 'starting',
  })
  expect(container.textContent).not.toContain(RECALLS)
  expect(container.textContent).toContain(
    'indexes them as your context, and your own statements',
  )
  listed = { items: [record('ready')] }
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.textContent.includes(RECALLS))
})

test('a failed reload keeps the loaded list and focus, with the error beside it', async () => {
  const { client, container } = await open({ items: [record('ready')] })
  const remove = container.querySelector<HTMLButtonElement>(
    '[aria-label="Remove A ready note"]',
  )!
  remove.focus()
  refusing = true
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'did not list the imports, so this list may be out of date',
  )
  expect(container.textContent).toContain('A ready note')
  expect(document.activeElement).toBe(remove)
})

test('a list that never loaded shows the error in its place', async () => {
  refusing = true
  const { container } = await open(
    { items: [] },
    'Theorem did not list the imports',
  )
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(container.textContent).not.toContain('Nothing imported')
})

test('the notice leaves once the list stops reporting it', async () => {
  const { client, container } = await open({
    items: [record('ready')],
    recallUnavailable: 'starting',
  })
  expect(notice(container)).not.toBeNull()
  listed = { items: [record('ready')] }
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => !notice(container))
  expect(container.textContent).toContain('What your chats can draw on.')
})

test('a list that failed to reload does not go on reporting search', async () => {
  const { client, container } = await open({
    items: [record('ready')],
    recallUnavailable: 'failed',
  })
  expect(notice(container)).not.toBeNull()
  refusing = true
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.textContent.includes('did not list'))
  expect(notice(container)).toBeNull()
  expect(container.textContent).toContain('What your chats can draw on.')
})

test('the list is asked again only while the notice shows or work runs', () => {
  const interval = importsQuery('proj_1').refetchInterval as (query: {
    state: { data?: ImportList; error: Error | null }
  }) => number | false
  const after = (data?: ImportList, error: Error | null = null) =>
    interval({ state: { data, error } })
  const ready = record('ready') as ImportList['items'][number]
  const failed = record('failed') as ImportList['items'][number]
  const indexing = record('indexing') as ImportList['items'][number]

  expect(after({ items: [ready], recallUnavailable: 'failed' })).toBe(10_000)
  // No notice shows for these, so nothing is asked again.
  expect(after({ items: [], recallUnavailable: 'not_set_up' })).toBe(false)
  expect(after({ items: [failed], recallUnavailable: 'not_set_up' })).toBe(
    false,
  )
  expect(
    after({ items: [ready], recallUnavailable: 'failed' }, new Error('down')),
  ).toBe(false)
  expect(after({ items: [indexing], recallUnavailable: 'failed' })).toBe(2000)
  expect(after({ items: [indexing] })).toBe(2000)
  expect(after({ items: [ready] })).toBe(false)
  expect(after(undefined)).toBe(false)
})
