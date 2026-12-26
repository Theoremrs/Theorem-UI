import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { ENGINE, UI, releaseStatusQuery } from '@/lib/theorem/releases'
import { ReleasesPage, ReleasesSummary } from './releases-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const sha = (letter: string) => letter.repeat(40)
const source = { [ENGINE]: sha('a'), [UI]: sha('b') }
const merged = {
  basis: 'Merged since the recorded live revision',
  count: 41,
  items: [
    { number: 7, title: 'Seventh', url: 'https://github.com/x/y/pull/7' },
  ],
}
const gate = (id: string, state: string, at: string | null = null) => ({
  id,
  state,
  summary: `About ${id}`,
  at,
})
/** Made up, in the shape `theorem-release --json status` writes. */
const status = {
  schema: 'theorem.release-status/1',
  generated_at: '2026-12-23T18:00:00Z',
  main: {
    [ENGINE]: {
      revision: sha('c'),
      subject: 'Newest engine',
      fetched_at: '2026-12-23T17:59:00Z',
    },
    [UI]: { revision: null, message: 'main was never fetched' },
  },
  policy: { basis: 'main', revision: sha('f') },
  environments: {
    development: {
      name: 'development',
      url: 'http://localhost:18400/',
      state: 'running',
      message: null,
      observed_at: '20261223T180000Z',
      deployed: {
        source,
        release: 'r-one',
        identity: { release: 'r-one', server_sha256: '9'.repeat(64) },
      },
    },
    integration: {
      name: 'integration',
      url: null,
      state: 'not_deployed',
      message: 'Nothing has been deployed here',
      deployed: null,
    },
    production: {
      name: 'production',
      url: 'https://theorem.rs',
      state: 'recorded',
      message: 'From a record. Not observed since.',
      deployed: {
        source: { [ENGINE]: sha('d'), [UI]: sha('e') },
        identity: { worker_version: 'worker-seven', promotion: null },
        by: 'an operator',
        at: '2026-12-19',
      },
    },
  },
  holds: [
    {
      id: 'sign-off',
      reason: 'Waiting for the owning team',
      environments: ['production'],
      at: '2026-12-23T17:00:00Z',
    },
  ],
  builds: {
    waiting: { source, stalled: true },
    items: [
      {
        id: 'b-one',
        state: 'running',
        by: 'someone',
        at: '2026-12-23T17:30:00Z',
        release: null,
        message: null,
        source,
        reused: { engine: 'engine/x' },
        steps: {
          'build.worker': { state: 'passed', seconds: 135, at: null },
          'check.pair': { state: 'running', at: null },
        },
      },
    ],
  },
  releases: [
    {
      id: 'r-one',
      state: 'waiting',
      created_at: '2026-12-23T17:40:00Z',
      origin: { type: 'host-build' },
      source: {
        [ENGINE]: {
          revision: sha('a'),
          subject: 'An engine change',
          main: { state: 'behind', behind: 3 },
        },
        [UI]: {
          revision: sha('b'),
          subject: 'A UI change',
          main: { state: 'reverted', behind: 1 },
        },
      },
      gates: {
        production: {
          passed: 1,
          total: 6,
          items: [
            gate('build.integrity', 'passed', '2026-12-23T17:41:00Z'),
            gate('review.independent', 'not_run'),
            gate('source.range', 'failed'),
            gate('holds', 'blocked'),
            gate('live.identity', 'stale'),
            gate('live.recovery', 'a_new_state'),
          ],
        },
      },
      links: {
        [ENGINE]: {
          sessions: ['thread-one', 'http://elsewhere.test/t'],
          pulls: ['https://github.com/x/y/pull/8'],
          previews: [],
          merged,
        },
      },
      previews: [
        {
          name: 'preview-one',
          url: 'http://localhost:18400/',
          sign_in: 'someone, any password',
          expires_at: '2026-12-24T05:00:00Z',
          tunnel: 'ssh -N -L 18400:127.0.0.1:18400 host',
        },
      ],
      updated_at: '2026-12-23T17:45:00Z',
      steps: { 'check.pair': { state: 'running' } },
      progress: { running: true, active: ['check.pair'] },
    },
    {
      id: 'r-three',
      state: 'ready for approval',
      created_at: 'some day long ago',
      updated_at: null,
      origin: { run: { id: 5, conclusion: 'failure' } },
      source: {},
      gates: {},
      links: {},
      // No `previews`: the first release services do not send it.
      steps: {
        'check.types': { state: 'failed', message: 'Not enough space' },
        'check.pair': { state: 'interrupted' },
        'check.cad': { state: 'blocked' },
      },
      progress: { running: false, active: [] },
    },
    { id: 'r-two', state: 'unreadable', message: 'its digest changed' },
  ],
}

async function show(
  node: React.ReactNode,
  answer: () => Response | Promise<Response>,
) {
  window.fetch = (async () => answer()) as unknown as typeof fetch
  const root = createRootRoute({ component: () => node })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/' }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const { container } = await render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  queries = client
  return container
}
let queries: QueryClient
/** The colours of each state's marks: what `Tone` gives them, or an outline. */
const marks = (container: HTMLElement) => {
  const found: Record<string, Array<string>> = {}
  for (const mark of container.querySelectorAll(
    '[aria-hidden="true"].size-2',
  )) {
    const colours = (found[mark.nextElementSibling?.textContent ?? ''] ??= [])
    const colour =
      mark.className.match(/bg-(\w[\w-]*)|border-ink-faint/)?.[1] ?? 'outline'
    if (!colours.includes(colour)) colours.push(colour)
  }
  return Object.fromEntries(
    Object.entries(found).map(([word, colours]) => [word, colours.join()]),
  )
}
const links = (container: HTMLElement) =>
  [...container.querySelectorAll('a')].map((item) => item.getAttribute('href'))
const refusal = (code: number) =>
  Response.json({ title: 'Refused', status: code }, { status: code })

test('the page shows what runs, what is being built and what is still open', async () => {
  const container = await show(<ReleasesPage />, () => Response.json(status))
  await waitFor(() => container.textContent.includes('Release r-one'))
  for (const words of [
    'Waiting for the owning team',
    'Stalled', // The queued request whose process is gone.
    '2 min 15 s',
    'main is 3 ahead',
    '1 of 6 gates passed',
    'someone, any password',
    'ssh -N -L 18400:127.0.0.1:18400 host',
    'Session: thread-one',
    'again every 10 s',
    'its digest changed',
    'main was never fetched',
    '41 pull requests. Merged since',
    'Showing the first 1.',
    'server sha256999999999999…',
    'Asked 20261223T180000Z', // No date it can read, so as written.
    'worker versionworker-seven',
    'Recorded by an operator, 2026-12-19',
    'Checks run on this release: running check.pair · last update',
    'Checks run on this release: 2 run, 1 failed, 1 interrupted, 1 blocked',
    'Not enough space',
    'Added some day long ago',
  ])
    expect(container.textContent).toContain(words)
  expect(links(container)).toEqual(
    expect.arrayContaining([
      'http://localhost:18400/',
      'https://theorem.rs',
      'https://github.com/x/y/pull/7',
      'https://github.com/x/y/pull/8',
      `https://github.com/${ENGINE}/commit/${sha('d')}`,
    ]),
  )
  expect(links(container)).not.toContain('thread-one')
  expect(links(container)).not.toContain('http://elsewhere.test/t')
  const newest = [...container.querySelectorAll('details')].find((item) =>
    item.textContent.startsWith('b-one'),
  )
  expect(newest?.open).toBe(true)
  const gates = container.textContent
  expect(gates.indexOf('review.independent')).toBeLessThan(
    gates.indexOf('build.integrity'),
  )
  expect(marks(container)).toEqual({
    Running: 'teal,ochre', // An environment that serves, then a build at work.
    Waiting: 'ochre',
    Stalled: 'ochre',
    Blocked: 'ochre',
    Stale: 'ochre',
    Recorded: 'ochre',
    Interrupted: 'ochre',
    Passed: 'teal',
    'Ready for approval': 'teal',
    Failed: 'destructive',
    Reverted: 'destructive',
    'Not run': 'outline',
    'Not deployed': 'outline',
    'A new state': 'outline',
  })
  // Nothing runs in one environment; what another runs is not known.
  const row = (name: string) =>
    [...container.querySelectorAll('tr')].find((item) =>
      item.textContent.startsWith(name),
    )?.textContent
  expect(row('Integration')).toContain('NoneNone')
  expect(container.textContent).not.toContain('unreviewed policy')
})

test('a stopped environment has no known commit, and an unreviewed policy says so', async () => {
  const container = await show(<ReleasesPage />, () =>
    Response.json({
      ...status,
      policy: { basis: 'not on main yet', revision: null },
      environments: {
        integration: {
          ...status.environments.integration,
          state: 'stopped',
        },
      },
    }),
  )
  await waitFor(() => container.textContent.includes('unreviewed policy'))
  expect(container.textContent).toContain('The policy is not on main yet.')
  expect(container.textContent).toContain('StoppedUnknownUnknown')
})

test('a refused read says so and shows no state', async () => {
  const container = await show(<ReleasesPage />, () => refusal(404))
  await waitFor(() => container.textContent.includes('No release status here'))
  expect(container.textContent).not.toContain('Environments')
})

test('a refusal takes away what was read before it', async () => {
  for (const [code, words] of [
    [401, 'Sign in to see releases'],
    [403, 'could not be read'],
    [404, 'No release status here'],
  ] as const) {
    let answer = () => Response.json(status)
    const container = await show(<ReleasesPage />, () => answer())
    await waitFor(() => container.textContent.includes('Release r-one'))
    answer = () => refusal(code)
    await act(() => queries.refetchQueries())
    await waitFor(() => container.textContent.includes(words))
    const gone = () => {
      for (const text of ['Environments', 'ssh -N', 'said at'])
        expect(container.textContent).not.toContain(text)
    }
    gone()
    expect(container.textContent).not.toContain('again every')
    // A failure that says nothing about who may read does not bring it back.
    for (const [next, title] of [
      [() => refusal(503), 'Theorem did not answer'],
      [() => refusal(502), 'The release service did not answer'],
      [() => Response.error(), 'The release status could not be read'],
    ] as const) {
      answer = next
      await act(() => queries.refetchQueries())
      await waitFor(() => container.textContent.includes(title))
      gone()
    }
    await cleanup()
  }
})

test('an answer that breaks off is not taken for another version', async () => {
  const container = await show(
    <ReleasesPage />,
    () => new Response(JSON.stringify(status).slice(0, 500)),
  )
  await waitFor(() => container.textContent.includes('did not arrive whole'))
  expect(container.textContent).not.toContain('different versions')
})

test('only a refusal that will not change ends the reads', () => {
  const { refetchInterval } = releaseStatusQuery()
  const after = (code?: number) =>
    (refetchInterval as (query: unknown) => number | false)({
      state: {
        error: code
          ? new TheoremError({ statusCode: code, body: undefined })
          : null,
      },
    })
  expect([401, 403, 404].map(after)).toEqual([false, false, false])
  expect([undefined, 502, 503].map(after)).toEqual([10_000, 10_000, 10_000])
})

test('another version of the status, no time of writing, or an address it may not link to is not shown', async () => {
  const at = (url: string) => ({
    ...status,
    environments: { production: { ...status.environments.production, url } },
  })
  for (const changed of [
    { ...status, schema: 'theorem.release-status/2' },
    { ...status, generated_at: 'some day' },
    at('javascript:alert(1)'),
    at('http://elsewhere.test/'),
    at('http://localhost.elsewhere.test/'),
    at('http://localhost:1@elsewhere.test/'),
  ]) {
    const container = await show(<ReleasesPage />, () => Response.json(changed))
    await waitFor(() => container.textContent.includes('different versions'))
    await cleanup()
  }
})

test('Observe links to the page only for someone who may read it', async () => {
  const container = await show(<ReleasesSummary />, () => Response.json(status))
  await waitFor(() => links(container).includes('/settings/observe/releases'))
  expect(container.textContent).toContain('Not deployed')
  await cleanup()
  let asked = 0
  const refused = await show(<ReleasesSummary />, () => {
    asked += 1
    return refusal(404)
  })
  await waitFor(() => asked === 1)
  expect(refused.textContent).toBe('')
  await cleanup()
  let answer = () => Response.json(status)
  const later = await show(<ReleasesSummary />, () => answer())
  await waitFor(() => later.textContent.includes('Not deployed'))
  answer = () => refusal(404)
  await act(() => queries.refetchQueries())
  await waitFor(() => later.textContent === '')
  answer = () => refusal(502)
  await act(() => queries.refetchQueries())
  await waitFor(() => later.textContent.includes('did not answer'))
  expect(later.textContent).not.toContain('Not deployed')
})

test('a failure stays in view while the next read is under way', async () => {
  for (const node of [<ReleasesPage />, <ReleasesSummary />]) {
    let answer: () => Response | Promise<Response> = () => refusal(502)
    const container = await show(node, () => answer())
    await waitFor(() => container.textContent.includes('did not answer'))
    let finish = (_: Response) => {}
    answer = () => new Promise((done) => (finish = done))
    await act(async () => {
      void queries.refetchQueries()
      await new Promise((done) => setTimeout(done, 20))
    })
    expect(queries.isFetching()).toBe(1)
    expect(container.textContent).toContain('did not answer')
    expect(container.textContent).not.toContain('Reading the release service')
    await act(async () => finish(Response.json(status)))
    await waitFor(() => container.textContent.includes('Not deployed'))
    expect(container.textContent).not.toContain('did not answer')
    await cleanup()
  }
})

test('Observe keeps its way in when the service stops answering', async () => {
  let answer = () => Response.json(status)
  const container = await show(<ReleasesSummary />, () => answer())
  await waitFor(() => container.textContent.includes('Not deployed'))
  answer = () => refusal(502)
  await act(() => queries.refetchQueries())
  await waitFor(() => container.textContent.includes('did not answer; this is'))
  expect(container.textContent).toContain('Not deployed')
  await cleanup()
  const never = await show(<ReleasesSummary />, () => refusal(502))
  await waitFor(() => never.textContent.includes('did not answer'))
  expect(links(never)).toEqual(['/settings/observe/releases'])
  await cleanup()
  // Theorem's own failure: whether this person may read it is not known.
  let asked = 0
  const unsure = await show(<ReleasesSummary />, () => {
    asked += 1
    return refusal(503)
  })
  await waitFor(() => asked === 1)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(unsure.textContent).toBe('')
})
