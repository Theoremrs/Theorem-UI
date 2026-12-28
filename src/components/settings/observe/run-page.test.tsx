// SOURCING: bun:test over the mounted RunPage, answered by stories/fake-theorem at the fetch boundary (`/api/observe/v1/runs/:runId`), inside a memory router because the page links back to its conversation. Pins that a lane's run the node does not have (404) and a run this identity may not read (403) read differently.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { RunPage } from './run-page'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(async () => {
  await cleanup()
  restore?.()
  restore = undefined
})

async function mountRun(runId: string, routes: FakeRoutes) {
  const restoreFake = installFakeTheorem(routes)
  // The page reads `/api/observe/v1` by a relative URL, which a Request built
  // outside a browser cannot take: resolve it against the page, as a browser would.
  const fake = window.fetch
  window.fetch = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      fake(
        typeof input === 'string' && input.startsWith('/')
          ? new URL(input, window.location.origin).href
          : input,
        init,
      ),
    fake,
  )
  restore = () => {
    window.fetch = fake
    restoreFake()
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <RunPage runId={runId} />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  return render(<RouterProvider router={router} />)
}

const refuse = (status: number, title: string) => () =>
  new Response(JSON.stringify({ title }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  })

describe('RunPage refusals a lane link can land on', () => {
  test('a run the node has no record of says "No such turn", not that access is denied', async () => {
    const { container } = await mountRun('run_missing', {
      'GET /api/observe/v1/runs/:runId': refuse(404, 'Not found'),
    })
    await waitFor(() => container.textContent.includes('No such turn'))
    expect(container.textContent).not.toContain(
      'This identity cannot read observations',
    )
  })

  test('a run this identity may not read says so, not that it is missing', async () => {
    const { container } = await mountRun('run_private', {
      'GET /api/observe/v1/runs/:runId': refuse(403, 'Forbidden'),
    })
    await waitFor(() =>
      container.textContent.includes('This identity cannot read observations'),
    )
    expect(container.textContent).not.toContain('No such turn')
  })

  test('the id is requested as one encoded path segment', async () => {
    const paths: string[] = []
    const { container } = await mountRun('run/odd id', {
      'GET /api/observe/v1/runs/:runId': (_p, request) => {
        paths.push(new URL(request.url).pathname)
        return refuse(404, 'Not found')()
      },
    })
    await waitFor(() => container.textContent.includes('No such turn'))
    expect(paths).toEqual(['/api/observe/v1/runs/run%2Fodd%20id'])
  })
})
