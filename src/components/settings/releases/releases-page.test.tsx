import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { ENGINE, UI } from '@/lib/theorem/releases'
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
  count: 1,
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
/** Made up, in the shape `theorem-release status --json` writes. */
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
  environments: {
    development: {
      name: 'development',
      url: 'http://localhost:18400/',
      state: 'running',
      message: null,
      deployed: { source, release: 'r-one' },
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
      deployed: { source: { [ENGINE]: sha('d'), [UI]: sha('e') } },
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
          main: { state: 'current', behind: 0 },
        },
      },
      gates: {
        production: {
          passed: 1,
          total: 2,
          items: [
            gate('build.integrity', 'passed', '2026-12-23T17:41:00Z'),
            gate('review.independent', 'not_run'),
          ],
        },
      },
      links: {
        [ENGINE]: {
          sessions: ['thread-one'],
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
    },
    { id: 'r-two', state: 'unreadable', message: 'its digest changed' },
  ],
}

async function show(node: React.ReactNode, answer: () => Response) {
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
  return container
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
    'Interrupted', // The queued request whose process is gone.
    '2 min 15 s',
    'main is 3 ahead',
    '1 of 2 gates passed',
    'someone, any password',
    'ssh -N -L 18400:127.0.0.1:18400 host',
    'Session: thread-one',
    'its digest changed',
    'main was never fetched',
    '1 pull request. Merged since',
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
  const gates = container.textContent
  expect(gates.indexOf('review.independent')).toBeLessThan(
    gates.indexOf('build.integrity'),
  )
})

test('a refused read says so and shows no state', async () => {
  const container = await show(<ReleasesPage />, () => refusal(404))
  await waitFor(() => container.textContent.includes('No release status here'))
  expect(container.textContent).not.toContain('Environments')
})

test('another version of the status, or an address that is no web link, is not shown', async () => {
  for (const changed of [
    { ...status, schema: 'theorem.release-status/2' },
    {
      ...status,
      environments: {
        production: {
          ...status.environments.production,
          url: 'javascript:alert(1)',
        },
      },
    },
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
})
