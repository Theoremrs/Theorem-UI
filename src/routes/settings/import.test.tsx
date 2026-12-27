// The import list's real response shape, served in-process; no hosted backend is running.
import {
  QueryClient,
  QueryClientProvider,
  focusManager,
} from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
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
import { importsQuery, isImportRefusal } from '@/lib/theorem/imports'
import type {
  ImportList,
  ImportListResult,
  ImportStatus,
} from '@/lib/theorem/imports'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
let fetchSpy: ReturnType<typeof spyOn>
let listed: unknown
let importReply:
  ((projectId: string) => Response | Promise<Response>) | undefined
let projectsReply: (() => Response | Promise<Response>) | undefined
let importFetches = 0
let projectFetches = 0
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
    if (path.endsWith('/projects')) {
      projectFetches += 1
      return projectsReply
        ? await projectsReply()
        : Response.json({
            items: [{ projectId: 'proj_1', title: 'Chats' }],
          })
    }
    const importMatch = /\/projects\/([^/]+)\/imports$/.exec(path)
    if (importMatch) {
      importFetches += 1
      return importReply
        ? await importReply(decodeURIComponent(importMatch[1]!))
        : Response.json(listed)
    }
    return Response.json({ detail: 'not served here' }, { status: 404 })
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(async () => {
  importReply = undefined
  projectsReply = undefined
  importFetches = 0
  projectFetches = 0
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

test('nothing saved yet means there is nothing to warn about, and recall is not promised', async () => {
  const { container } = await open({
    items: [record('failed'), record('indexing')],
    recallUnavailable: 'failed',
  })
  expect(notice(container)).toBeNull()
  expect(container.textContent).not.toContain('What your chats can draw on.')
  expect(container.textContent).not.toContain(RECALLS)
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

test('a prototype key reason still shows the notice without rendering a function', async () => {
  const errorSpy = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { container } = await open({
      items: [record('ready')],
      recallUnavailable: 'toString',
    })
    expect(notice(container)?.textContent).toContain('search is unavailable')
    expect(notice(container)?.textContent).not.toContain('toString')
    const paragraphs = [...notice(container)!.querySelectorAll('p')]
    expect(paragraphs.filter((p) => !p.textContent).length).toBe(0)
    expect(errorSpy).not.toHaveBeenCalled()
  } finally {
    errorSpy.mockRestore()
  }
})

test('only one poll timer runs while the search notice shows', async () => {
  const intervals: number[] = []
  const origSet = globalThis.setInterval
  const origClear = globalThis.clearInterval
  const active = new Map<unknown, number>()
  globalThis.setInterval = ((
    fn: TimerHandler,
    ms?: number,
    ...rest: unknown[]
  ) => {
    const id = origSet(fn, ms, ...rest)
    if (ms === 10_000) {
      intervals.push(ms)
      active.set(id, ms)
    }
    return id
  }) as typeof setInterval
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
    active.delete(id)
    return origClear(id)
  }) as typeof clearInterval

  try {
    const { client, container } = await open({
      items: [record('ready')],
      recallUnavailable: 'starting',
    })
    expect(active.size).toBe(1)
    expect(intervals).toEqual([10_000])
    listed = { items: [record('ready')] }
    await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
    await waitFor(() => !notice(container))
    expect(active.size).toBe(0)
  } finally {
    globalThis.setInterval = origSet
    globalThis.clearInterval = origClear
  }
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

test('a transient reload failure keeps the loaded list, focus, error colour, and Try again recovers', async () => {
  const { client, container } = await open({
    items: [record('ready')],
    recallUnavailable: 'starting',
  })
  const remove = container.querySelector<HTMLButtonElement>(
    '[aria-label="Remove A ready note"]',
  )!
  remove.focus()
  importReply = () => Response.json({ detail: 'unavailable' }, { status: 500 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  const alert = await waitFor(() => container.querySelector('[role="alert"]'))
  expect(alert.textContent).toContain(
    'did not list the imports, so this list may be out of date',
  )
  expect(alert.className).toContain('text-error-ink')
  expect(container.textContent).toContain('A ready note')
  expect(document.activeElement).toBe(remove)

  const retryButton = buttonNamed(container, 'Try again')!
  expect(retryButton).toBeDefined()
  // Clicking Try again while still failing keeps focus on the button.
  retryButton.focus()
  await click(retryButton)
  await waitFor(() => document.activeElement === retryButton)
  expect(document.activeElement).toBe(retryButton)

  // Once the server recovers, Try again restores the list and notice.
  importReply = undefined
  await click(retryButton)
  await waitFor(() => !container.querySelector('[role="alert"]'))
  expect(notice(container)?.textContent).toContain('search is unavailable')
})

test.each([
  [401, undefined, 'Sign in to continue.'],
  [403, undefined, 'You do not have permission'],
  [
    404,
    { code: 'chat_resource_not_found' },
    'Theorem no longer has this project',
  ],
  [404, { code: 'project_not_found' }, 'Theorem no longer has this project'],
])(
  'a %i reload stops retrying and clears the earlier list from screen',
  async (status, body, expected) => {
    const { client, container } = await open({ items: [record('ready')] })
    expect(container.textContent).toContain('A ready note')
    importFetches = 0
    importReply = () =>
      body ? Response.json(body, { status }) : new Response(null, { status })
    await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
    await waitFor(() => !container.textContent.includes('A ready note'))
    expect(importFetches).toBe(1)
    expect(container.textContent).toContain(expected)
    expect(container.textContent).not.toContain(
      'This Theorem does not import yet',
    )
    expect(buttonNamed(container, 'Try again')).toBeUndefined()
  },
)

test('a bare 404 reload clears the earlier list and says this Theorem does not import yet', async () => {
  const { client, container } = await open({ items: [record('ready')] })
  importFetches = 0
  importReply = () =>
    Response.json({ detail: 'not served here' }, { status: 404 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() =>
    container.textContent.includes('This Theorem does not import yet'),
  )
  expect(importFetches).toBe(1)
  expect(container.textContent).not.toContain('A ready note')
  expect(buttonNamed(container, 'Try again')).toBeUndefined()
})

test('a list that never loaded shows the error in its place', async () => {
  importReply = () => Response.json({ detail: 'unavailable' }, { status: 500 })
  const { container } = await open(
    { items: [] },
    'Theorem did not list the imports',
  )
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(container.textContent).not.toContain('Nothing imported')
  expect(buttonNamed(container, 'Try again')).toBeDefined()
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

test('a list that failed to reload does not go on reporting search or promising recall', async () => {
  const { client, container } = await open({
    items: [record('ready')],
    recallUnavailable: 'failed',
  })
  expect(notice(container)).not.toBeNull()
  importReply = () => Response.json({ detail: 'unavailable' }, { status: 500 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.textContent.includes('did not list'))
  expect(notice(container)).toBeNull()
  expect(container.textContent).not.toContain('What your chats can draw on.')
  expect(container.textContent).not.toContain(RECALLS)
})

test('a 401 replaces the cached list so a later 503 cannot resurrect it', async () => {
  const { client, container } = await open({ items: [record('ready')] })
  expect(container.textContent).toContain('A ready note')

  importReply = () => new Response(null, { status: 401 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.textContent.includes('Sign in to continue.'))
  expect(container.textContent).not.toContain('A ready note')
  const cached = client.getQueryData<ImportListResult>(
    importsQuery('proj_1').queryKey,
  )
  expect(isImportRefusal(cached)).toBe(true)

  importReply = () => Response.json({ detail: 'restarting' }, { status: 503 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.textContent.includes('restarting'))
  expect(container.textContent).not.toContain('A ready note')
  expect(container.textContent).not.toContain(RECALLS)
  expect(container.textContent).not.toContain('What your chats can draw on.')
})

test('a 401 followed by leaving and reopening the page during a 503 never brings back the old list', async () => {
  const { client, container } = await open({ items: [record('ready')] })
  importReply = () => new Response(null, { status: 401 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => !container.textContent.includes('A ready note'))

  await cleanup()
  importReply = () => Response.json({ detail: 'offline' }, { status: 503 })
  const Component = Route.options.component!
  const reopened = await render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  )
  expect(reopened.container.textContent).not.toContain('A ready note')
  await waitFor(() => reopened.container.textContent.includes('offline'))
  expect(reopened.container.textContent).not.toContain('A ready note')
})

test('sign out marks projects stale without fetching; returning as another account loads its imports without reload', async () => {
  let account: 'A' | 'signed-out' | 'B' = 'A'
  projectsReply = () => {
    if (account === 'A')
      return Response.json({
        items: [{ projectId: 'proj_A', title: 'Account A' }],
      })
    if (account === 'B')
      return Response.json({
        items: [{ projectId: 'proj_B', title: 'Account B' }],
      })
    return new Response(null, { status: 401 })
  }
  importReply = (projectId) => {
    if (account === 'signed-out') return new Response(null, { status: 401 })
    if (account === 'A' && projectId === 'proj_A')
      return Response.json({
        items: [{ ...record('ready'), projectId: 'proj_A', title: 'Secret A' }],
      })
    if (account === 'B' && projectId === 'proj_B')
      return Response.json({
        items: [{ ...record('ready'), projectId: 'proj_B', title: 'Notes B' }],
      })
    return Response.json(
      { code: 'chat_resource_not_found', detail: 'Project not found' },
      { status: 404 },
    )
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  clients.push(client)
  const Component = Route.options.component!
  const { container } = await render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  )
  await waitFor(() => container.textContent.includes('Secret A'))
  expect(projectFetches).toBe(1)

  // Account A signs out: 401 marks projects stale without fetching while signed out.
  account = 'signed-out'
  await client.refetchQueries({ queryKey: importsQuery('proj_A').queryKey })
  await waitFor(() => container.textContent.includes('Sign in to continue.'))
  expect(container.textContent).not.toContain('Secret A')
  expect(projectFetches).toBe(1)
  expect(client.getQueryState(['theorem', 'projects'])?.isInvalidated).toBe(
    true,
  )

  // Account B signs in elsewhere and returns to the tab within 60 s.
  account = 'B'
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await waitFor(() => container.textContent.includes('Notes B'))
  expect(container.textContent).not.toContain('Secret A')
  expect(projectFetches).toBe(2)
})

test('a missing project 404 refetches projects once without looping', async () => {
  projectsReply = () =>
    Response.json({ items: [{ projectId: 'proj_1', title: 'Chats' }] })
  const { client, container } = await open({ items: [record('ready')] })
  expect(projectFetches).toBe(0)

  importFetches = 0
  importReply = () =>
    Response.json(
      { code: 'chat_resource_not_found', detail: 'Project not found' },
      { status: 404 },
    )
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() =>
    container.textContent.includes('Theorem no longer has this project'),
  )
  await waitFor(() => projectFetches === 1)
  await new Promise((r) => setTimeout(r, 20))
  expect(projectFetches).toBe(1)
  expect(importFetches).toBe(1)
  expect(container.textContent).not.toContain(RECALLS)
  expect(container.textContent).not.toContain('What your chats can draw on.')
})

test('header and subtitle drop recall promises on refusals, errors, and when no project is loaded', async () => {
  // No project yet: header does not promise recall.
  const noProjectClient = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  clients.push(noProjectClient)
  projectsReply = () => new Response(null, { status: 503 })
  const Component = Route.options.component!
  const emptyView = await render(
    <QueryClientProvider client={noProjectClient}>
      <Component />
    </QueryClientProvider>,
  )
  await waitFor(() =>
    emptyView.container.textContent.includes('Theorem is unreachable'),
  )
  expect(emptyView.container.textContent).not.toContain('recall')
  await cleanup()

  // Bare 404 ("does not import yet"): neither header nor subtitle promises recall.
  projectsReply = undefined
  importReply = () =>
    Response.json({ detail: 'not served here' }, { status: 404 })
  const { container } = await open(
    { items: [] },
    'This Theorem does not import yet',
  )
  expect(container.textContent).not.toContain(RECALLS)
  expect(container.textContent).not.toContain('What your chats can draw on.')
})

test('double-clicking Try again sends one fetch and shows a visible busy state', async () => {
  const { client, container } = await open({ items: [record('ready')] })
  importReply = () => Response.json({ detail: 'temporary' }, { status: 503 })
  await client.refetchQueries({ queryKey: importsQuery('proj_1').queryKey })
  await waitFor(() => container.querySelector('[role="alert"]'))

  let release!: (res: Response) => void
  importFetches = 0
  importReply = () =>
    new Promise<Response>((resolve) => {
      release = resolve
    })
  const retryButton = buttonNamed(container, 'Try again')!
  expect(retryButton.className).toContain('aria-busy:opacity-50')

  // Two synchronous clicks before React commits isFetching must issue only 1 request.
  retryButton.click()
  retryButton.click()
  await waitFor(() => retryButton.getAttribute('aria-busy') === 'true')
  expect(importFetches).toBe(1)

  release(Response.json({ items: [record('ready')] }))
  await waitFor(() => !container.querySelector('[role="alert"]'))
  expect(importFetches).toBe(1)
})

test('polling slows and stops on transient errors, and stops immediately on terminal refusals', () => {
  const query = importsQuery('proj_1')
  const interval = query.refetchInterval as (q: {
    state: {
      data?: ImportListResult
      error: Error | null
      dataUpdateCount?: number
      errorUpdateCount?: number
    }
  }) => number | false
  const retry = query.retry as (count: number, error: Error) => boolean
  const after = (
    data?: ImportListResult,
    error: Error | null = null,
    counts?: { dataUpdateCount?: number; errorUpdateCount?: number },
  ) => interval({ state: { data, error, ...counts } })
  const ready = record('ready') as ImportList['items'][number]
  const failed = record('failed') as ImportList['items'][number]
  const indexing = record('indexing') as ImportList['items'][number]
  const http = (statusCode: number, body?: unknown) =>
    new TheoremError({ message: `HTTP ${statusCode}`, statusCode, body })

  expect(after({ items: [ready], recallUnavailable: 'failed' })).toBe(10_000)
  // No notice shows for these, so nothing is asked again.
  expect(after({ items: [], recallUnavailable: 'not_set_up' })).toBe(false)
  expect(after({ items: [failed], recallUnavailable: 'not_set_up' })).toBe(
    false,
  )
  expect(after({ items: [indexing], recallUnavailable: 'failed' })).toBe(2000)
  expect(after({ items: [indexing] })).toBe(2000)
  expect(after({ items: [ready] })).toBe(false)
  expect(after(undefined)).toBe(false)
  expect(after({ refusal: 'signed-out', error: http(401) })).toBe(false)
  expect(after({ refusal: 'no-project', error: http(404) })).toBe(false)

  // Terminal refusals stop retries and stop polling, even while work was running.
  for (const refusal of [
    http(401),
    http(403),
    http(404),
    http(404, { code: 'chat_resource_not_found' }),
    http(405),
  ]) {
    expect(retry(0, refusal)).toBe(false)
    expect(
      after({ items: [indexing], recallUnavailable: 'failed' }, refusal),
    ).toBe(false)
  }

  // Transient errors retry twice and poll slowly up to 5 rounds, then stop.
  const transient = http(503)
  expect(retry(0, transient)).toBe(true)
  expect(retry(1, transient)).toBe(true)
  expect(retry(2, transient)).toBe(false)

  const liveQuery = {
    state: {
      data: { items: [ready], recallUnavailable: 'failed' } as ImportList,
      error: null as Error | null,
      dataUpdateCount: 1,
      errorUpdateCount: 0,
    },
  }
  expect(interval(liveQuery)).toBe(10_000)
  for (let round = 1; round <= 5; round++) {
    liveQuery.state = {
      ...liveQuery.state,
      error: transient,
      errorUpdateCount: round,
    }
    expect(interval(liveQuery)).toBe(30_000)
  }
  liveQuery.state = {
    ...liveQuery.state,
    error: transient,
    errorUpdateCount: 6,
  }
  expect(interval(liveQuery)).toBe(false)

  // After recovery, a later transient failure gets a fresh bounded budget.
  liveQuery.state = {
    ...liveQuery.state,
    error: null,
    dataUpdateCount: 2,
    errorUpdateCount: 6,
  }
  expect(interval(liveQuery)).toBe(10_000)
  liveQuery.state = {
    ...liveQuery.state,
    error: transient,
    errorUpdateCount: 7,
  }
  expect(interval(liveQuery)).toBe(30_000)
})
