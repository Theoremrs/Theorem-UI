import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  test,
} from 'bun:test'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import {
  clearIncognitoSession,
  createIncognitoAwareStorage,
  memoryTurnOptions,
  useActiveMemoryFork,
  useGenerativeModelsMode,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { createSendRecovery } from '@/lib/theorem/send-recovery'
import {
  ActiveForkPill,
  INCOGNITO_BOUNDARY_DISCLOSURE,
  IncognitoToggle,
  ModelsDisabledPill,
} from './memory-controls'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

afterEach(async () => {
  await cleanup()
  useIncognitoMode.setState({ byThread: {} })
  useActiveMemoryFork.setState({ byThread: {}, defaultFork: null })
  useGenerativeModelsMode.setState({ disabled: false })
})

test('IncognitoToggle toggles mode, discloses external action boundaries, and clears transient state on exit', async () => {
  window.sessionStorage.setItem('theorem.pending-send:t-incog', 'transient')
  const { container } = await render(<IncognitoToggle threadKey="t-incog" />)

  const toggleBtn = container.querySelector('button')!
  expect(toggleBtn.textContent).toContain('Incognito')
  expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')

  await click(toggleBtn)
  await waitFor(() => useIncognitoMode.getState().byThread['t-incog'] === true)
  expect(container.textContent).toContain('Incognito on')
  expect(container.textContent).toContain(INCOGNITO_BOUNDARY_DISCLOSURE)

  // Exiting Incognito clears transient session state.
  await click(container.querySelector('button')!)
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
  })
  useGenerativeModelsMode.getState().setDisabled(true)

  const { container } = await render(
    <>
      <ActiveForkPill threadKey="t-fork" />
      <ModelsDisabledPill />
    </>,
  )
  expect(container.textContent).toContain('Without Noor')
  expect(container.textContent).toContain('strict')
  expect(container.textContent).toContain('Models disabled')

  const exitForkBtn = [...container.querySelectorAll('button')].find((b) =>
    b.getAttribute('aria-label')?.includes('Exit fork'),
  )!
  await click(exitForkBtn)
  expect(useActiveMemoryFork.getState().byThread['t-fork']).toBeUndefined()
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
    Response.json({ run: { runId: 'run-incog' } }, { status: 200 })) as unknown as typeof fetch

  const recovery = createSendRecovery(fakeStorage, fakeFetch)
  await recovery.fetch('http://localhost:3000/api/chat/v1/threads/t-1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'key-incog-1',
    },
    body: JSON.stringify({
      text: 'Private incognito message',
      incognito: true,
    }),
  })
  expect(writes).toHaveLength(0)

  // Also suppresses holdRefused when thread is in Incognito mode.
  useIncognitoMode.getState().set('t-1', true)
  recovery.holdRefused('t-1', 'Secret refused text')
  expect(writes).toHaveLength(0)
})

test('M09: incognitoAwareStorage blocks run-input writes, clearIncognitoSession sweeps prefixed keys, and defaultFork activates turns', () => {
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
  const guarded = createIncognitoAwareStorage('t-incog', () => 't-incog', backing)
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
  expect(window.sessionStorage.getItem('theorem.pending-send:t-incog')).toBeNull()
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

  // Default fork activated from CRM applies to chat turn options.
  useActiveMemoryFork.getState().setDefaultFork({
    forkId: 'fork:crm',
    label: 'Without Noor',
    isolationMode: 'strict',
    excludedSummary: 'person:noor',
  })
  expect(memoryTurnOptions('local-new', undefined).memoryForkId).toBe('fork:crm')
})
