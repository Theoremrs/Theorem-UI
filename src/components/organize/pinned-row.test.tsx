// Regression tests for pinned thread rows and tiles showing unread, running, and attention state.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { SidebarProvider } from '@/components/coss/sidebar'
import { organizationKey } from '@/lib/theorem/organization'
import type { OrganizationRead, ThreadEntry } from '@/lib/theorem/organization'
import { useSeenThreads } from '@/lib/theorem/seen-threads'
import { useSidebarPrefs } from '@/lib/theorem/sidebar-prefs'
import { threadTreeKey } from '@/lib/theorem/thread-tree'
import type { ThreadTree } from '@/lib/theorem/thread-tree'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { organize } from './organized-panel'

const thread = (over: Partial<ThreadEntry>): ThreadEntry => ({
  threadId: 'th-1',
  title: 'Pinned chat',
  homeProjectId: 'proj-inbox',
  revision: 1,
  createdAtMs: 1_000,
  lastMessageAtMs: 2_000,
  memberships: [],
  attention: { running: false, reasons: [] },
  ...over,
})

function renderPinned(
  threads: ThreadEntry[],
  presentation: 'rows' | 'tiles' = 'rows',
  trees: Record<string, ThreadTree> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const org: OrganizationRead = {
    schema: 'theorem-organization/1',
    served: true,
    complete: true,
    projects: [
      {
        projectId: 'proj-inbox',
        title: 'Inbox',
        isInbox: true,
        createdBy: 'user',
        threadCount: threads.length,
        outputCount: 0,
        brief: false,
      },
    ],
    threads,
    librarian: {
      state: 'idle',
      paused: false,
      jobs: {
        membership: { enabled: true },
        summary: { enabled: true },
      },
      queued: 0,
      recent: [],
    },
  }
  client.setQueryData(organizationKey, org)
  for (const [threadId, tree] of Object.entries(trees)) {
    client.setQueryData(threadTreeKey(threadId), tree)
  }

  const PinnedHost = () => {
    const runtime = useExternalStoreRuntime({
      messages: [] as ThreadMessageLike[],
      onNew: async () => {},
      convertMessage: (item: ThreadMessageLike) => item,
      adapters: {
        threadList: {
          threadId: 'other-thread',
          threads: threads.map((t) => ({
            status: 'regular' as const,
            id: t.threadId,
            remoteId: t.threadId,
            title: t.title,
          })),
        },
      },
    })
    return (
      <QueryClientProvider client={client}>
        <AssistantRuntimeProvider runtime={runtime}>
          <SidebarProvider>
            <organize.Scope composition="chat">
              <organize.Pinned
                composition="chat"
                placement="body"
                config={{ presentation }}
                instance={{
                  id: 'pinned',
                  module: 'theorem.organize.pinned',
                  label: 'Pinned',
                }}
              />
            </organize.Scope>
          </SidebarProvider>
        </AssistantRuntimeProvider>
      </QueryClientProvider>
    )
  }

  const root = createRootRoute({ component: Outlet })
  const index = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: PinnedHost,
  })
  const chat = createRoute({
    getParentRoute: () => root,
    path: '/c/$threadId',
    component: PinnedHost,
  })
  const router = createRouter({
    routeTree: root.addChildren([index, chat]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  return render(<RouterProvider router={router} />)
}

beforeEach(() => {
  useSeenThreads.setState({ at: {}, showing: undefined, kept: {} })
  useSidebarPrefs.setState({ pins: [] })
})

afterEach(async () => {
  await cleanup()
})

test('pinned thread rows render unread, running, and attention indicators', async () => {
  useSidebarPrefs.setState({
    pins: [
      { kind: 'thread', id: 'th-unread' },
      { kind: 'thread', id: 'th-running' },
      { kind: 'thread', id: 'th-failed' },
    ],
  })
  const { container } = await renderPinned([
    thread({ threadId: 'th-unread', title: 'Unread pin', unread: true }),
    thread({
      threadId: 'th-running',
      title: 'Running pin',
      attention: { running: true, reasons: [] },
    }),
    thread({
      threadId: 'th-failed',
      title: 'Failed pin',
      attention: {
        running: false,
        reasons: [{ kind: 'failed', runId: 'run-1', atMs: 3_000 }],
      },
    }),
  ])

  const rows = await waitFor(() => {
    const found = container.querySelectorAll('[data-pinned-row="thread"]')
    return found.length === 3 ? found : undefined
  })

  expect(rows[0]!.getAttribute('data-unread')).toBe('true')
  expect(rows[0]!.querySelector('[data-unread-mark]')).not.toBeNull()
  expect(rows[0]!.textContent).toContain('unread reply')

  expect(rows[1]!.getAttribute('data-unread')).toBeNull()
  expect(rows[1]!.textContent).toContain('running')

  expect(rows[2]!.textContent).toContain('failed')
})

test('pinned thread tiles also surface unread and running indicators', async () => {
  useSidebarPrefs.setState({
    pins: [
      { kind: 'thread', id: 'th-unread' },
      { kind: 'thread', id: 'th-running' },
    ],
  })
  const { container } = await renderPinned(
    [
      thread({ threadId: 'th-unread', title: 'Unread tile', unread: true }),
      thread({
        threadId: 'th-running',
        title: 'Running tile',
        attention: { running: true, reasons: [] },
      }),
    ],
    'tiles',
  )

  const tiles = await waitFor(() => {
    const found = container.querySelectorAll('[data-pinned-tile="thread"]')
    return found.length === 2 ? found : undefined
  })

  expect(tiles[0]!.getAttribute('data-unread')).toBe('true')
  expect(tiles[0]!.querySelector('[data-unread-mark]')).not.toBeNull()
  expect(tiles[1]!.textContent).toContain('running')
})

test('useUnread falls back to saved browser visits when served organization omits thread.unread', async () => {
  useSeenThreads.setState({
    at: { 'th-legacy': 1_500, 'th-server-read': 1_500 },
    showing: undefined,
    kept: {},
  })
  useSidebarPrefs.setState({
    pins: [
      { kind: 'thread', id: 'th-legacy' },
      { kind: 'thread', id: 'th-server-read' },
    ],
  })
  const tree: ThreadTree = {
    rootBranchId: 'root',
    forks: [],
    selectedBranchId: 'root',
    activeRunId: null,
    lastRunOutcome: undefined,
    lastReplyAtMs: 2_500,
    origin: undefined,
  }
  const { container } = await renderPinned(
    [
      thread({
        threadId: 'th-legacy',
        title: 'Legacy org thread',
        lastMessageAtMs: 2_500,
      }),
      thread({
        threadId: 'th-server-read',
        title: 'Server read thread',
        lastMessageAtMs: 2_500,
        unread: false,
      }),
    ],
    'rows',
    { 'th-legacy': tree, 'th-server-read': tree },
  )

  const rows = await waitFor(() => {
    const found = container.querySelectorAll('[data-pinned-row="thread"]')
    return found.length === 2 ? found : undefined
  })

  // Without thread.unread from the server, falls back to lastVisit < lastReplyAtMs.
  expect(rows[0]!.getAttribute('data-unread')).toBe('true')
  // With explicit unread: false from the server, trusts the server over local lastVisit.
  expect(rows[1]!.getAttribute('data-unread')).toBeNull()
})
