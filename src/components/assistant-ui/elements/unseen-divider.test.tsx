// Regression tests for useUnseenFrom's unread-hold synchronization and multi-thread protection.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  spyOn,
  test,
} from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, useState } from 'react'
import { organizationKey } from '@/lib/theorem/organization'
import { useSeenThreads } from '@/lib/theorem/seen-threads'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { useUnseenFrom } from './unseen-divider.aui'

let seenCalls: string[] = []
let fetchSpy: ReturnType<typeof spyOn>
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.pathname.endsWith('/bootstrap')) {
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    }
    if (request.method === 'POST' && url.pathname.endsWith('/seen')) {
      seenCalls.push(url.pathname)
      return Response.json({ ok: true })
    }
    return Response.json({})
  }) as typeof fetch)
})

beforeEach(() => {
  seenCalls = []
  useSeenThreads.setState({ at: {}, showing: undefined, kept: {} })
})

afterEach(async () => {
  await cleanup()
})

afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})

function Viewport({
  covered,
  laidOut,
}: {
  covered: boolean
  laidOut: boolean
}) {
  const { ref } = useUnseenFrom(covered)
  return (
    <div
      data-testid="viewport"
      ref={(node) => {
        if (node) {
          node.getClientRects = () =>
            (laidOut
              ? [{ width: 400, height: 600 }]
              : []) as unknown as DOMRectList
        }
        ref(node)
      }}
    />
  )
}

function Harness({
  initialThread,
  initialCovered = false,
  initialLaidOut = true,
  controls,
}: {
  initialThread: string
  initialCovered?: boolean
  initialLaidOut?: boolean
  controls: {
    setThread?: (id: string) => void
    setCovered?: (covered: boolean) => void
  }
}) {
  const [threadId, setThreadId] = useState(initialThread)
  const [covered, setCovered] = useState(initialCovered)
  controls.setThread = setThreadId
  controls.setCovered = setCovered

  const runtime = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    onNew: async () => {},
    convertMessage: (item: ThreadMessageLike) => item,
    adapters: {
      threadList: {
        threadId,
        threads: [
          { status: 'regular' as const, id: 'thread-a', remoteId: 'thread-a' },
          { status: 'regular' as const, id: 'thread-b', remoteId: 'thread-b' },
          { status: 'regular' as const, id: 'thread-c', remoteId: 'thread-c' },
        ],
      },
    },
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Viewport covered={covered} laidOut={initialLaidOut} />
    </AssistantRuntimeProvider>
  )
}

function makeClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(organizationKey, {
    served: true,
    complete: true,
    projects: [],
    threads: [],
    events: [],
    librarian: { paused: false, jobs: {} },
  })
  return client
}

test('clearing the unread hold resynchronizes showing when the thread is visible, and skips when covered or unlaid out', async () => {
  const client = makeClient()
  const controls: {
    setThread?: (id: string) => void
    setCovered?: (covered: boolean) => void
  } = {}
  await render(
    <QueryClientProvider client={client}>
      <Harness initialThread="thread-a" controls={controls} />
    </QueryClientProvider>,
  )
  await waitFor(() => useSeenThreads.getState().showing === 'thread-a')

  // Mark the open visible thread unread: clears `showing` and holds it.
  await act(async () => {
    useSeenThreads.getState().keepUnread('thread-a')
  })
  expect(useSeenThreads.getState().showing).toBeUndefined()
  expect(useSeenThreads.getState().kept['thread-a']).toBe(true)

  // Marking it read while still visible resynchronizes `showing`.
  await act(async () => {
    useSeenThreads.getState().releaseUnread('thread-a')
  })
  expect(useSeenThreads.getState().showing).toBe('thread-a')

  // If the thread is covered when the unread hold clears, `showing` stays cleared.
  await act(async () => {
    useSeenThreads.getState().keepUnread('thread-a')
    controls.setCovered?.(true)
  })
  await act(async () => {
    useSeenThreads.getState().releaseUnread('thread-a')
  })
  expect(useSeenThreads.getState().showing).toBeUndefined()

  // Uncovering it later counts as a fresh visible look.
  await act(async () => {
    controls.setCovered?.(false)
  })
  await waitFor(() => useSeenThreads.getState().showing === 'thread-a')
})

test('marking another thread unread preserves the open thread hold when leaving the open thread', async () => {
  const client = makeClient()
  const controls: {
    setThread?: (id: string) => void
    setCovered?: (covered: boolean) => void
  } = {}
  await render(
    <QueryClientProvider client={client}>
      <Harness initialThread="thread-a" controls={controls} />
    </QueryClientProvider>,
  )
  await waitFor(() => seenCalls.some((p) => p.includes('/thread-a/seen')))
  seenCalls = []

  // Mark open thread A unread, then mark off-screen thread B unread.
  await act(async () => {
    useSeenThreads.getState().keepUnread('thread-a')
    useSeenThreads.getState().keepUnread('thread-b')
  })

  // Leaving A for C must not post /seen for A, and must clear holds so C is seen.
  await act(async () => {
    controls.setThread?.('thread-c')
  })
  await waitFor(() => seenCalls.some((p) => p.includes('/thread-c/seen')))
  expect(seenCalls.some((p) => p.includes('/thread-a/seen'))).toBe(false)
  expect(useSeenThreads.getState().showing).toBe('thread-c')
  expect(useSeenThreads.getState().kept).toEqual({})
})
