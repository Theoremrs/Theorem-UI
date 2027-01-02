import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { problem, stubTheorem } from '../crm/memory-test-kit'
import { MEMORY_SETTINGS_KEY } from '@/lib/theorem/memory-settings'
import { bootstrap } from '@/lib/theorem/client'
import {
  clearIncognitoSession,
  createIncognitoAwareStorage,
  memoryTurnOptions,
  noteIncognitoConflict,
  useActiveMemoryFork,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { createSendRecovery } from '@/lib/theorem/send-recovery'
import {
  ActiveForkPill,
  ComposerIncognitoButton,
  ComposerMemoryControls,
  INCOGNITO_BOUNDARY_DISCLOSURE,
  IncognitoConflictNotice,
  IncognitoToggle,
  ModelsDisabledPill,
  ThreadHeaderMemoryControls,
} from './memory-controls'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const realFetch = window.fetch

afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  useIncognitoMode.setState({ byThread: {}, live: {}, conflicts: {} })
  useIncognitoMode.setState({ byThread: {} })
  useActiveMemoryFork.setState({ byThread: {}, nextNewThreadFork: null })
})

/** A person clicks the switch's words. */
const flip = (container: ParentNode) =>
  click(container.querySelector('[role="switch"]')!.closest('label')!)

test('IncognitoToggle toggles mode, discloses external action boundaries, and clears transient state on exit', async () => {
  window.sessionStorage.setItem('theorem.pending-send:t-incog', 'transient')
  const { container } = await render(<IncognitoToggle threadKey="t-incog" />)

  const toggleBtn = container.querySelector<HTMLElement>('[role="switch"]')!
  expect(toggleBtn.closest('label')!.textContent).toContain('Incognito')
  expect(toggleBtn.getAttribute('aria-checked')).toBe('false')

  await flip(container)
  await waitFor(() => useIncognitoMode.getState().byThread['t-incog'] === true)
  expect(toggleBtn.getAttribute('aria-checked')).toBe('true')
  expect(container.textContent).toContain(INCOGNITO_BOUNDARY_DISCLOSURE)

  // Exiting Incognito clears transient session state.
  await flip(container)
  await waitFor(
    () => useIncognitoMode.getState().byThread['t-incog'] === undefined,
  )
  expect(
    window.sessionStorage.getItem('theorem.pending-send:t-incog'),
  ).toBeNull()
})

test('ActiveForkPill displays active fork and clears on dismiss, and ModelsDisabledPill surfaces pending analyses', async () => {
  useActiveMemoryFork.getState().set('t-fork', {
    forkId: 'fork:noor',
    label: 'Without Noor',
    isolationMode: 'strict',
    excludedSummary: '1 person excluded',
    expiresAt: FUTURE,
  })
  stubTheorem(({ url }) =>
    url.pathname.endsWith('/settings')
      ? { generativeModelsDisabled: true, pendingAnalyses: [] }
      : undefined,
  )

  const { container } = await render(
    <QueryClientProvider client={new QueryClient()}>
      <ActiveForkPill threadKey="t-fork" />
      <ModelsDisabledPill />
    </QueryClientProvider>,
  )
  await waitFor(() => container.textContent.includes('Models off'))
  expect(container.textContent).toContain('Without Noor')
  expect(container.textContent).toContain('Fully left out')
  expect(container.textContent).toContain('Models off')

  const exitForkBtn = [...container.querySelectorAll('button')].find((b) =>
    b.getAttribute('aria-label')?.includes('Leave comparison'),
  )!
  expect(
    container.querySelector('a[href="/settings/import"]')!.textContent,
  ).toContain('Models off')
  await click(exitForkBtn)
  expect(useActiveMemoryFork.getState().byThread['t-fork']).toBeUndefined()
})

test('Incognito cannot be switched on beside a comparison, and says which to leave', async () => {
  useActiveMemoryFork.getState().set('t-both', {
    forkId: 'fork:noor',
    label: 'Without Noor',
    isolationMode: 'strict',
    excludedSummary: '1 person excluded',
    expiresAt: FUTURE,
  })
  const { container } = await render(<IncognitoToggle threadKey="t-both" />)
  await flip(container)
  expect(useIncognitoMode.getState().byThread['t-both']).toBeUndefined()
  expect(container.textContent).toContain(
    'Leave “Without Noor” to use Incognito.',
  )
})

test('a new chat in Incognito does not take the comparison waiting for one', () => {
  const waiting = {
    forkId: 'fork:noor',
    label: 'Without Noor',
    isolationMode: 'strict' as const,
    excludedSummary: '1 person excluded',
    expiresAt: FUTURE,
  }
  useActiveMemoryFork.getState().setNextNewThreadFork(waiting)
  useIncognitoMode.getState().set('__LOCALID_x', true)
  expect(memoryTurnOptions('__LOCALID_x', 't-new')).toEqual({ incognito: true })
  expect(useActiveMemoryFork.getState().nextNewThreadFork).toEqual(waiting)
})

test('createSendRecovery suppresses local sessionStorage persistence for Incognito turns', async () => {
  const writes: Array<{ key: string; value: string }> = []
  const fakeStorage = {
    getItem: () => null,
    setItem: (key: string, value: string) => {
      writes.push({ key, value })
    },
    removeItem: () => {},
  }
  const fakeFetch = (async () =>
    Response.json(
      { run: { runId: 'run-incog' } },
      { status: 200 },
    )) as unknown as typeof fetch

  const recovery = createSendRecovery(fakeStorage, fakeFetch)
  await recovery.fetch(
    'http://localhost:3000/api/chat/v1/threads/t-1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'key-incog-1',
      },
      body: JSON.stringify({
        text: 'Private incognito message',
        incognito: true,
      }),
    },
  )
  expect(writes).toHaveLength(0)

  // Also suppresses holdRefused when thread is in Incognito mode.
  useIncognitoMode.getState().set('t-1', true)
  recovery.holdRefused('t-1', 'Secret refused text')
  expect(writes).toHaveLength(0)
})

test('M09: incognitoAwareStorage blocks run-input writes, and clearIncognitoSession sweeps prefixed keys', () => {
  const store = new Map<string, string>()
  const backing = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
  }
  const guarded = createIncognitoAwareStorage(
    't-incog',
    () => 't-incog',
    backing,
  )
  useIncognitoMode.getState().set('t-incog', true)
  guarded.setItem('theorem.run-input.t-incog', 'secret follow-up')
  expect(store.size).toBe(0)
  expect(guarded.getItem('theorem.run-input.t-incog')).toBeNull()

  // Seed all prefixed sessionStorage keys and verify clearIncognitoSession sweeps every one.
  window.sessionStorage.setItem('theorem.pending-send:t-incog', 'x')
  window.sessionStorage.setItem('theorem.refused-send:t-incog:agent-1', 'x')
  window.sessionStorage.setItem(
    'theorem.refused-send:recipient:["t-incog","agent-1"]',
    'x',
  )
  window.sessionStorage.setItem('theorem.run-input.t-incog', 'x')
  window.sessionStorage.setItem('theorem.run-input.pending:', 'x')
  clearIncognitoSession('t-incog')
  expect(
    window.sessionStorage.getItem('theorem.pending-send:t-incog'),
  ).toBeNull()
  expect(
    window.sessionStorage.getItem('theorem.refused-send:t-incog:agent-1'),
  ).toBeNull()
  expect(
    window.sessionStorage.getItem(
      'theorem.refused-send:recipient:["t-incog","agent-1"]',
    ),
  ).toBeNull()
  expect(window.sessionStorage.getItem('theorem.run-input.t-incog')).toBeNull()
  expect(window.sessionStorage.getItem('theorem.run-input.pending:')).toBeNull()
})

const FUTURE = '2999-01-01T00:00:00Z'
const PAST = '2020-01-01T00:00:00Z'

const closes = (seen: Array<{ method: string; url: URL }>) =>
  seen.filter(
    (r) => r.method === 'DELETE' && r.url.pathname.includes('/incognito/'),
  )

/** A person turns Incognito on and sends a turn, so the server holds a session. */
async function startIncognitoTurn(threadKey: string) {
  useIncognitoMode.getState().set(threadKey, true)
  expect(memoryTurnOptions(threadKey, threadKey).incognito).toBe(true)
}

test('E-02: turning Incognito off destroys the server session, and stays on when that fails', async () => {
  let refuse = true
  const seen = stubTheorem(({ method }) =>
    method === 'DELETE' && refuse
      ? problem(500, 'Could not end the session')
      : { purged: true, postExitCatchupQueued: 0 },
  )
  // Who is signed in is settled first: learned later, under a session another
  // file's test began to watch, it reads as a change of account and ends it.
  await bootstrap(true)
  await startIncognitoTurn('thread-1')
  const { container } = await render(<IncognitoToggle threadKey="thread-1" />)

  await flip(container)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Could not end the session')
  expect(useIncognitoMode.getState().byThread['thread-1']).toBe(true)

  refuse = false
  await flip(container)
  await waitFor(
    () => useIncognitoMode.getState().byThread['thread-1'] === undefined,
  )
  const deletes = closes(seen)
  expect(deletes.at(-1)!.url.pathname).toBe('/api/memory/v1/incognito/thread-1')
  // No session is left to destroy, so turning it on and off again sends nothing more.
  const before = closes(seen).length
  await flip(container)
  await waitFor(() => useIncognitoMode.getState().byThread['thread-1'] === true)
  await flip(container)
  await waitFor(
    () => useIncognitoMode.getState().byThread['thread-1'] === undefined,
  )
  expect(closes(seen)).toHaveLength(before)
})

test('E-02: leaving the page sends the delete with keepalive and the held CSRF token', async () => {
  const seen = stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))
  await bootstrap()
  await startIncognitoTurn('thread-2')
  window.dispatchEvent(new Event('pagehide'))
  await waitFor(() => closes(seen).length === 1)
  const [leave] = closes(seen) as typeof seen
  expect(leave!.keepalive).toBe(true)
  expect(leave!.headers.get('X-CSRF-Token')).toBe('csrf-1')
  expect(useIncognitoMode.getState().byThread['thread-2']).toBeUndefined()
})

test('E-02: changing thread ends the Incognito session of the thread left', async () => {
  const seen = stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))
  await startIncognitoTurn('thread-a')
  const view = await render(<ThreadHeaderMemoryControls threadKey="thread-a" />)
  await view.rerender(<ThreadHeaderMemoryControls threadKey="thread-b" />)
  await waitFor(() => closes(seen).length === 1)
  expect(closes(seen)[0]!.url.pathname).toBe(
    '/api/memory/v1/incognito/thread-a',
  )
})

test('E-02: a different account signing in ends the sessions held for the earlier one', async () => {
  let principal = 'p1'
  const seen = stubTheorem(({ method }) =>
    method === 'DELETE'
      ? { purged: true, postExitCatchupQueued: 0 }
      : undefined,
  )
  const original = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      'http://localhost:3000',
    )
    if (url.pathname === '/api/chat/v1/bootstrap')
      return Promise.resolve(
        Response.json({
          schema: 'theorem.chat.bootstrap.v1',
          csrfToken: 'csrf-1',
          tenantId: 't1',
          principalId: principal,
        }),
      )
    return original(input, init)
  }) as typeof fetch
  await bootstrap(true)
  await startIncognitoTurn('thread-3')
  useIncognitoMode.getState().set('unsent', true)
  useIncognitoMode.setState({ conflicts: { forgotten: true } })
  principal = 'p2'
  await expect(bootstrap(true)).rejects.toThrow('Another account is signed in')
  await waitFor(() => closes(seen).length === 1)
  expect(useIncognitoMode.getState().byThread).toEqual({})
  expect(useIncognitoMode.getState().conflicts).toEqual({})
})

test('E-02: a refused turn on a thread that is still Incognito lets the person continue or end it', async () => {
  const seen = stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))
  const refusal = new TheoremError({
    message: 'Theorem answered 409',
    statusCode: 409,
    body: {
      code: 'incognito_session_active',
      title: 'incognito_session_active',
    },
  })
  expect(noteIncognitoConflict(refusal, 'thread-4')).toBe(true)
  expect(noteIncognitoConflict(new Error('other'), 'thread-5')).toBe(false)

  const { container } = await render(
    <IncognitoConflictNotice threadKey="thread-4" />,
  )
  expect(container.textContent).toContain('still in Incognito')
  await click(
    [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Continue Incognito',
    )!,
  )
  expect(useIncognitoMode.getState().byThread['thread-4']).toBe(true)
  expect(useIncognitoMode.getState().conflicts['thread-4']).toBeUndefined()

  noteIncognitoConflict(refusal, 'thread-4')
  await render(<IncognitoConflictNotice threadKey="thread-4" />)
  await click(
    [...document.querySelectorAll('button')].find(
      (b) => b.textContent === 'End Incognito',
    )!,
  )
  await waitFor(() => closes(seen).length === 1)
  expect(closes(seen)[0]!.url.pathname).toBe(
    '/api/memory/v1/incognito/thread-4',
  )
  expect(useIncognitoMode.getState().conflicts['thread-4']).toBeUndefined()
  expect(useIncognitoMode.getState().byThread['thread-4']).toBeUndefined()
})

const fork = (forkId: string, expiresAt = FUTURE) => ({
  forkId,
  label: 'Without Noor',
  isolationMode: 'strict' as const,
  excludedSummary: 'Noor',
  expiresAt,
})

test('E-08: a fork opened from the CRM goes to the next new conversation only, not to every thread', () => {
  useActiveMemoryFork.getState().setNextNewThreadFork(fork('fork:crm'))

  // An existing conversation carries nothing.
  expect(
    memoryTurnOptions('thread-old', 'thread-old').memoryForkId,
  ).toBeUndefined()
  // The next new conversation takes it, and keeps it for its own turns.
  expect(memoryTurnOptions('__LOCALID_a', 'thread-new').memoryForkId).toBe(
    'fork:crm',
  )
  expect(memoryTurnOptions('thread-new', 'thread-new').memoryForkId).toBe(
    'fork:crm',
  )
  // The one after that does not.
  expect(
    memoryTurnOptions('__LOCALID_b', 'thread-newer').memoryForkId,
  ).toBeUndefined()
  expect(useActiveMemoryFork.getState().nextNewThreadFork).toBeNull()
})

test('E-08: a fork past its expiry is dropped and never sent', () => {
  useActiveMemoryFork.getState().set('thread-x', fork('fork:old', PAST))
  expect(memoryTurnOptions('thread-x', 'thread-x').memoryForkId).toBeUndefined()
  expect(useActiveMemoryFork.getState().byThread['thread-x']).toBeUndefined()
  useActiveMemoryFork.getState().setNextNewThreadFork(fork('fork:older', PAST))
  expect(
    memoryTurnOptions('__LOCALID_c', 'thread-y').memoryForkId,
  ).toBeUndefined()
})

test('E-08: a fork discarded elsewhere leaves every thread that held it', () => {
  useActiveMemoryFork.getState().set('thread-1', fork('fork:gone'))
  useActiveMemoryFork.getState().setNextNewThreadFork(fork('fork:gone'))
  useActiveMemoryFork.getState().forget('fork:gone')
  expect(useActiveMemoryFork.getState().byThread['thread-1']).toBeUndefined()
  expect(useActiveMemoryFork.getState().nextNewThreadFork).toBeNull()
})

function Composer() {
  const runtime = useExternalStoreRuntime({
    messages: [] as ThreadMessageLike[],
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ComposerMemoryControls />
      <ComposerIncognitoButton />
    </AssistantRuntimeProvider>
  )
}

test('E-15: the composer has one Incognito switch, and the disclosure stays in view', async () => {
  stubTheorem(() => ({ generativeModelsDisabled: false, pendingAnalyses: [] }))
  const { container } = await render(
    <QueryClientProvider client={new QueryClient()}>
      <Composer />
    </QueryClientProvider>,
  )
  const toggles = () =>
    [...container.querySelectorAll<HTMLElement>('[role="switch"]')].filter(
      (node) => node.closest('label')?.textContent.includes('Incognito'),
    )
  await waitFor(() => toggles().length === 1)
  await click(toggles()[0]!.closest('label')!)
  await waitFor(() =>
    container.textContent.includes(INCOGNITO_BOUNDARY_DISCLOSURE),
  )
  expect(toggles()).toHaveLength(1)
})

test('the composer offers Incognito only after the server supports memory, and never hides an active session', async () => {
  let supported = false
  stubTheorem(({ url }) =>
    url.pathname === '/api/memory/v1/settings' && supported
      ? { generativeModelsDisabled: false, pendingAnalyses: [] }
      : problem(404, 'Memory is unavailable'),
  )
  const client = new QueryClient()
  const { container } = await render(
    <QueryClientProvider client={client}>
      <Composer />
    </QueryClientProvider>,
  )
  const toggle = () => container.querySelector('[data-incognito]')
  await waitFor(() => client.getQueryState(MEMORY_SETTINGS_KEY)?.status === 'error')
  expect(Boolean(toggle())).toBe(false)
  supported = true
  await client.invalidateQueries()
  await waitFor(() => toggle()?.getAttribute('data-incognito') === 'off')
  await flip(container)
  supported = false
  await client.invalidateQueries()
  expect(toggle()?.getAttribute('data-incognito')).toBe('on')
  await flip(container)
  await waitFor(() => toggle() === null)
})

test('a live comparison must end before resuming a private session', async () => {
  useIncognitoMode.setState({ conflicts: { current: true } })
  useActiveMemoryFork.getState().set('current', fork('fork:current'))
  const { container } = await render(<IncognitoConflictNotice threadKey="current" />)
  const resume = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'Continue Incognito',
  )
  expect(resume?.disabled).toBe(true)
  expect(container.textContent).toContain('Leave')
})

test('assigning a server ID keeps the private session on the same thread', async () => {
  const seen = stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))
  await startIncognitoTurn('local-adopt')
  const view = await render(<ThreadHeaderMemoryControls threadKey="local-adopt" />)
  memoryTurnOptions('local-adopt', 'server-adopt')
  await view.rerender(<ThreadHeaderMemoryControls threadKey="server-adopt" />)
  expect(closes(seen)).toHaveLength(0)
  expect(useIncognitoMode.getState().live).toEqual({ 'server-adopt': true })
  expect(useIncognitoMode.getState().byThread['server-adopt']).toBe(true)
})
