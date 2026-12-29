import { organizationFromThreads, organizationKey } from '../src/lib/theorem/organization'
import { pageForCredential } from './session-page'
import { bootstrap } from '../src/lib/theorem/client'
import { test, expect } from 'bun:test'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRootRoute, createRoute, createMemoryHistory, createRouter, Outlet, RouterProvider } from '@tanstack/react-router'
import { act } from 'react'
import { render, waitFor, cleanup } from './blocks/render'
import { SpacesSidebar } from '../src/components/canvas/spaces-sidebar'
import { SharedCanvasProvider } from '../src/components/canvas-host/shared-canvas-host'
import { SidebarProvider } from '../src/components/coss/sidebar'

for (const [mode, transition] of [
  ['Duplicate', 'replacement'], ['Archive', 'replacement'],
  ['Duplicate', 'unchanged'], ['Archive', 'refresh'],
  ['Duplicate', 'roundtrip'], ['Archive', 'departure'],
  ['Archive', 'unverified'],
] as const) {
test(`queued ${mode} across ${transition}`, async () => {
  const reply = Promise.withResolvers<Response>()
  let bootstraps = 0
  const visit = pageForCredential()
  let principalId = transition === 'unverified' ? '' : 'alice'
  const original = window.fetch
  const originalGlobal = globalThis.fetch
  const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
  happyDOM.setURL('https://sidebar.test/')
  window.dispatchEvent(new Event('pagehide'))
  const posts: Request[] = []
  const q = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  q.setQueryData(['theorem', 'projects'], [])
  q.setQueryData(organizationKey, organizationFromThreads([], []))
  const fetcher = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(typeof input === 'string' ? new URL(input, window.location.href) : input, init)
    const path = new URL(req.url).pathname
    if (path.includes('bootstrap')) {
      bootstraps++
      if (principalId) visit(principalId)
      return Response.json({ tenantId: 't', principalId, csrfToken: 'fixture-csrf-' + bootstraps })
    }
    if (path === '/api/spaces/v1') return Response.json({ spaces: [{ revision: 7, space: { id: 'saved', title: 'Saved board' } }] })
    if (/\/api\/spaces\/v1\/saved\/(duplicate|archive)$/.test(path)) {
      posts.push(req)
      return reply.promise
    }
    return Response.json({ items: [], projects: [], patches: [], graphs: [] })
  }, { preconnect: original.preconnect })
  window.fetch = globalThis.fetch = fetcher
  try {
    const root = createRootRoute({ component: Outlet })
    const warm = transition !== 'replacement' && transition !== 'unverified'
    const route = createRoute({
      getParentRoute: () => root,
      path: '/spaces',
      component: () => (
        <SidebarProvider>
          {warm && <SharedCanvasProvider><span data-test-warm-canvas /></SharedCanvasProvider>}
          <SpacesSidebar />
        </SidebarProvider>
      ),
    })
    const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/spaces'] }) })
    await router.load()
    const { container } = await render(<QueryClientProvider client={q}><RouterProvider router={router} /></QueryClientProvider>)
    await act(async () => { await bootstrap(true) })
    if (warm) await waitFor(() => container.querySelector('[data-test-warm-canvas]'))
    const readsBeforeClick = bootstraps
    onlineManager.setOnline(false)
    for (const label of [mode]) {
      await waitFor(() => !![...container.querySelectorAll('a')].find(el => el.textContent.includes('Saved board')))
      const row = [...container.querySelectorAll('a')].find(el => el.textContent.includes('Saved board'))!
      await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, button: 2 })) })
      await waitFor(() => !![...document.querySelectorAll('[role=menuitem]')].find(el => el.textContent.trim() === label))
      const item = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent.trim() === label)!
      await act(async () => { item.click() })
      await waitFor(() => q.getMutationCache().getAll().some(m => m.state.isPaused))
    }
    if (transition !== 'unverified') expect(bootstraps).toBe(readsBeforeClick)
    const queued = q.getMutationCache().getAll().find(m => m.state.isPaused)!
    const variables = queued.state.variables as { authority: Promise<object | undefined> }
    const scope = await variables.authority
    if (transition === 'unverified') expect(scope).toBeUndefined()
    else expect(Object.keys(scope ?? {})).toEqual(['isCurrent'])
    await act(async () => {
      if (transition === 'departure') window.dispatchEvent(new Event('pagehide'))
      if (transition === 'replacement' || transition === 'roundtrip') {
        principalId = 'bob'
        await bootstrap(true)
        if (transition === 'roundtrip') {
          principalId = 'alice'
          await bootstrap(true)
        }
      }
      if (transition === 'unverified') principalId = 'alice'
      if (transition === 'refresh' || transition === 'unverified') await bootstrap(true)
    })
    await act(async () => {
      onlineManager.setOnline(true)
      reply.resolve(Response.json({ revision: 8, space: { id: 'copy', title: 'Copy' } }))
      await q.resumePausedMutations()
    })
    await waitFor(() => q.getMutationCache().getAll().some(m => m.state.status !== 'pending'))
    const allowed = transition === 'unchanged' || transition === 'refresh'
    expect(posts).toHaveLength(allowed ? 1 : 0)
    if (allowed) {
      expect(posts[0]?.headers.get('x-csrf-token')).toBe('fixture-csrf-' + bootstraps)
      expect(queued.state.status).toBe('success')
    }
  } finally {
    await cleanup()
    onlineManager.setOnline(true)
    q.clear()
    window.fetch = original
    globalThis.fetch = originalGlobal
    window.dispatchEvent(new Event('pagehide'))
  }
})
}
