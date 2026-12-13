// SOURCING: bun:test over the real Thread composer in an external-store runtime, as composer-tools.test; fetch is stubbed for GET /api/chat/v1/acp/agents and records every request, since no Theorem is running.
import { act, useEffect } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { click, cleanup, render, waitFor } from '../../../test/blocks/render'
import { useChosenRuntime } from '@/lib/theorem/agent-runtime'
import { useRuntimeKeys } from './runtime-picker'

const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let agents: unknown[]
let requests: { method: string; pathname: string }[]
let client: QueryClient
const realFetch = window.fetch
beforeEach(() => {
  agents = [
    { agentId: 'claude', label: 'Claude Code', available: false, unavailableReason: 'provider_login_unavailable_on_host' },
    { agentId: 'codex', label: 'Codex', available: true },
  ]
  requests = []
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    requests.push({ method: init?.method ?? 'GET', pathname: url.pathname })
    if (url.pathname === '/api/chat/v1/acp/agents') return Response.json({ agents })
    return Response.json({}, { status: 404 })
  }) as typeof fetch
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useChosenRuntime.setState({ chosen: {} })
})

let conversation = ''
let composerText = () => ''
function Draft({ text, runtime }: { text: string; runtime?: 'claude' | 'codex' }) {
  const aui = useAui()
  const keys = useRuntimeKeys()
  useEffect(() => {
    conversation = keys.conversation
    if (runtime) useChosenRuntime.getState().choose(keys.conversation, runtime)
    composerText = () => aui.composer.getState().text
    aui.composer.setText(text)
  }, [aui, keys.conversation, runtime, text])
  return null
}
function Harness({ text = '', runtime, sent }: { text?: string; runtime?: 'claude' | 'codex'; sent: AppendMessage[] }) {
  const external = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async (message) => {
      sent.push(message)
    },
  })
  return (
    <QueryClientProvider client={client}>
      <AssistantRuntimeProvider runtime={external}>
        <Draft text={text} runtime={runtime} />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

async function mount(harness: React.ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => harness }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = await render(<RouterProvider router={router} />)
  await waitFor(() => view.container.querySelector('.ProseMirror'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  return view
}

const trigger = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[data-runtime-picker-trigger]')!
const items = () => [...document.querySelectorAll('[role="menuitemradio"]')]

test('the composer offers Theorem by default and reads no agent list until asked', async () => {
  const { container } = await mount(<Harness sent={[]} />)
  expect(trigger(container).textContent).toContain('Theorem')
  expect(requests.filter(({ pathname }) => pathname.includes('/acp/'))).toEqual([])
})

test('opening the picker lists readiness and the reason, and creates no session', async () => {
  const { container } = await mount(<Harness sent={[]} />)
  await click(trigger(container))
  await waitFor(() => items().some((item) => item.textContent.includes("Sign-in isn't available on this host")))
  const rows = items().map((item) => item.textContent)
  expect(rows).toEqual([
    'Theorem',
    "Claude CodeSign-in isn't available on this host",
    'CodexReady on this host',
  ])
  expect(items()[1]!.getAttribute('aria-disabled') ?? items()[1]!.hasAttribute('data-disabled')).toBeTruthy()
  // Reading availability is a GET; nothing was started, and nothing went through /mcp.
  expect(requests.filter(({ pathname }) => pathname.includes('/acp/'))).toEqual([
    { method: 'GET', pathname: '/api/chat/v1/acp/agents' },
  ])
  expect(requests.some(({ method }) => method !== 'GET')).toBe(false)
})

test('choosing Codex is kept for the conversation and shown on the trigger', async () => {
  const { container } = await mount(<Harness sent={[]} />)
  await click(trigger(container))
  await waitFor(() => items().length === 3)
  await click(items()[2]!)
  await waitFor(() => trigger(container).textContent.includes('Codex'))
  expect(useChosenRuntime.getState().chosen[conversation]?.runtime).toBe('codex')
  expect(requests.some(({ method }) => method !== 'GET')).toBe(false)
})

test('an unavailable runtime cannot be sent to, and the draft stays', async () => {
  const sent: AppendMessage[] = []
  const { container } = await mount(<Harness text="Keep this draft" runtime="claude" sent={sent} />)
  await waitFor(() => trigger(container).getAttribute('aria-label')?.includes("Sign-in isn't available on this host"))
  const form = container.querySelector('form')!
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(sent).toHaveLength(0)
  expect(composerText()).toBe('Keep this draft')
})

test('a ready runtime does not block the send', async () => {
  const sent: AppendMessage[] = []
  const { container } = await mount(<Harness text="Hello" runtime="codex" sent={sent} />)
  await waitFor(() => !trigger(container).getAttribute('aria-label')?.includes('unavailable'))
  await waitFor(() => requests.some(({ pathname }) => pathname.endsWith('/acp/agents')))
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const input = container.querySelector<HTMLElement>('[aria-label="Message input"]')!
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }))
  })
  await waitFor(() => sent.length)
  expect(sent).toHaveLength(1)
})
