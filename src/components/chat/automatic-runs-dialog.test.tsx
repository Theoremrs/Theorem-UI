// SOURCING: bun:test and the block render helpers, stories/fake-theorem answering the automatic-run routes in process, so the real hooks, SDK client and CSRF path run
import { act } from 'react'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import {
  DEFAULT_LIMITS,
  isFinal,
  startAutomaticRun,
  stateLabel,
} from '@/lib/theorem/automatic-runs'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { AutomaticRunsDialog } from './automatic-runs-dialog'
import { useAutomaticRunsDialog } from './automatic-runs-store'
import { ComposerPlus } from './composer-plus'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const session = {
  tenantId: 'tenant',
  principalId: 'person',
  csrfToken: 'csrf',
}

type Run = Record<string, unknown> & { id: string; state: string }

const run = (patch: Partial<Run> = {}): Run => ({
  id: 'automatic-run:1',
  title: 'Count the files',
  goal: 'Count the files',
  state: 'running',
  threadId: 'thread-1',
  stopRequested: false,
  reason: null,
  message: null,
  createdAtMs: Date.now() - 5_000,
  finishedAtMs: null,
  model: null,
  limits: { maxSteps: 20, maxOutputTokens: 50_000, maxSeconds: 600 },
  deadlineAtMs: Date.now() + 595_000,
  possiblyPartial: true,
  answer: null,
  ...patch,
})

/** A stand-in engine: what it holds, and what it was sent. */
function engine(initial: Run[] = []) {
  const state = {
    runs: initial,
    starts: [] as Array<{
      key: string | null
      body: unknown
      csrf: string | null
    }>,
    stops: 0,
    /** What the next start answers instead of accepting. */
    refuse: undefined as Response | 'lost' | undefined,
    /** What a stop answers instead of taking it. */
    refuseStop: undefined as Response | undefined,
  }
  const one = (found: Run) => ({ automaticRun: found, replayed: false })
  const routes: FakeRoutes = {
    'GET /api/chat/v1/bootstrap': () => session,
    'GET /api/chat/v1/models': () => ({ models: [] }),
    'GET /api/chat/v1/automatic-runs': () => ({ automaticRuns: state.runs }),
    'GET /api/chat/v1/automatic-runs/:id': ({ id }) => {
      const found = state.runs.find((r) => r.id === decodeURIComponent(id!))
      return found ? one(found) : new Response('{}', { status: 404 })
    },
    'POST /api/chat/v1/automatic-runs': async (_, request) => {
      state.starts.push({
        key: request.headers.get('idempotency-key'),
        csrf: request.headers.get('x-csrf-token'),
        body: await request.json(),
      })
      if (state.refuse === 'lost') {
        state.refuse = undefined
        throw new TypeError('connection lost')
      }
      // A refusal stands: the client asks again after a fresh sign-in check.
      if (state.refuse) return state.refuse.clone()
      const started = run({ state: 'accepted' })
      state.runs = [started, ...state.runs]
      return one(started)
    },
    'POST /api/chat/v1/automatic-runs/:id/stop': ({ id }) => {
      state.stops++
      if (state.refuseStop) return state.refuseStop.clone()
      const found = state.runs.find((r) => r.id === decodeURIComponent(id!))!
      found.stopRequested = true
      return one(found)
    },
  }
  return { state, routes }
}

let restore: () => void = () => {}
let client: QueryClient | undefined

function Composer() {
  const messages: ThreadMessageLike[] = []
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ComposerPlus />
    </AssistantRuntimeProvider>
  )
}

async function mount(routes: FakeRoutes, children: ReactNode = null) {
  restore = installFakeTheorem({
    'GET /api/chat/v1/projects': () => ({ items: [] }),
    ...routes,
  })
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client = queries
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={queries}>
        {children}
        <AutomaticRunsDialog />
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

const openDialog = () =>
  act(async () => useAutomaticRunsDialog.getState().setOpen(true))

beforeEach(() => {
  window.sessionStorage.clear()
  useAutomaticRunsDialog.setState({
    open: false,
    runId: undefined,
    goal: '',
    limits: { ...DEFAULT_LIMITS },
    owner: undefined,
  })
})
afterEach(async () => {
  await act(async () => useAutomaticRunsDialog.getState().setOpen(false))
  await cleanup()
  client?.clear()
  restore()
})

const text = () => document.body.textContent
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (item) => item.textContent.trim() === name,
  )
const runState = () =>
  document.querySelector('[data-slot="automatic-run-state"]')?.textContent

async function typeGoal(value: string) {
  const goal = await waitFor(() => document.querySelector('textarea'))
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(goal, value)
    goal.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const submit = () =>
  act(async () => {
    document.querySelector('form')!.requestSubmit()
  })

test('only a done state with an answer reads as finished', () => {
  const at = (state: string, patch = {}) =>
    stateLabel({ state, stopRequested: false, ...patch })
  expect(at('done', { answer: 'Four.' })).toBe('Finished')
  expect(at('done', { answer: null })).toBe('Finished without an answer')
  expect(at('accepted')).toBe('Waiting to start')
  expect(at('running')).toBe('Working')
  expect(at('out_of_budget')).toBe('Reached its limit')
  expect(at('something_new')).toBe('Unknown state')
  expect(at('unverified')).toBe('Could not be verified')
  // Theorem will not move it again, so the page stops asking.
  expect(isFinal({ state: 'unverified' })).toBe(true)
  expect(at('running', { stopRequested: true })).toBe('Stopping')
  expect(at('stopped', { stopRequested: true })).toBe('Stopped')
})

test('the + menu offers automatic runs only where Theorem serves them', async () => {
  const menu = async (routes: FakeRoutes) => {
    const view = await mount(routes, <Composer />)
    await click(view.container.querySelector('[aria-label="More options"]')!)
    await waitFor(() => text().includes('Manage tools'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    return [...document.querySelectorAll('[role="menuitem"]')].some(
      (item) => item.textContent.trim() === 'Automatic run',
    )
  }
  expect(await menu({})).toBe(false)
  await cleanup()
  restore()
  expect(await menu(engine().routes)).toBe(true)
})

test('two presses start one run with the limits shown, then its status', async () => {
  const theorem = engine()
  await mount(theorem.routes)
  await openDialog()
  await typeGoal('Count the files')
  expect(text()).toContain('cannot change your files')
  await act(async () => {
    const form = document.querySelector('form')!
    form.requestSubmit()
    form.requestSubmit()
  })
  await waitFor(() => runState() === 'Waiting to start')
  expect(theorem.state.starts).toHaveLength(1)
  expect(theorem.state.starts[0]!.csrf).toBe('csrf')
  expect(theorem.state.starts[0]!.key).toBeTruthy()
  expect(theorem.state.starts[0]!.body).toEqual({
    goal: 'Count the files',
    limits: { maxSteps: 20, maxOutputTokens: 50_000, maxSeconds: 600 },
  })
  // Accepted is not done: nothing says finished, and there is no answer.
  expect(text()).not.toContain('Finished')
  expect(document.querySelector('#automatic-run-answer')).toBeNull()
})

test('a start whose answer was lost is sent again with the same key', async () => {
  const theorem = engine()
  theorem.state.refuse = 'lost'
  await mount(theorem.routes)
  await openDialog()
  await typeGoal('Count the files')
  await submit()
  await waitFor(() => text().includes('did not confirm that the run started'))
  // A reload keeps the goal and the key: both are in this tab's storage.
  await submit()
  await waitFor(() => runState() === 'Waiting to start')
  const keys = theorem.state.starts.map((start) => start.key)
  expect(new Set(keys).size).toBe(1)
})

test('a refusal says why, and the next press is a new request', async () => {
  const theorem = engine()
  const why =
    'Your Theorem credential cannot start an Automatic run without graph:write.'
  theorem.state.refuse = new Response(
    JSON.stringify({ code: 'automatic_run_refused', detail: why }),
    { status: 403 },
  )
  await mount(theorem.routes)
  await openDialog()
  await typeGoal('Count the files')
  await submit()
  await waitFor(() => text().includes(why))
  theorem.state.refuse = undefined
  const refused = theorem.state.starts.at(-1)!.key
  const request = {
    goal: 'Count the files',
    limits: { maxSteps: 20, maxOutputTokens: 50_000, maxSeconds: 600 },
  }
  await act(() => startAutomaticRun(request))
  expect(theorem.state.starts.at(-1)!.key).not.toBe(refused)
})

test('a start Theorem holds but cannot verify says what pressing again does', async () => {
  const theorem = engine()
  theorem.state.refuse = new Response(
    JSON.stringify({ code: 'automatic_run_unverified' }),
    { status: 409, headers: { 'content-type': 'application/problem+json' } },
  )
  await mount(theorem.routes)
  await openDialog()
  await typeGoal('Count the files')
  await submit()
  await waitFor(() =>
    text().includes('Press Start run again to start a new one'),
  )
})

test('an older Theorem has no form, and says so', async () => {
  await mount({ 'GET /api/chat/v1/bootstrap': () => session })
  await openDialog()
  await waitFor(() => text().includes('does not offer automatic runs'))
  expect(document.querySelector('form')).toBeNull()
})

test('stopping shows Stopping until Theorem says it stopped', async () => {
  const theorem = engine([run()])
  await mount(theorem.routes)
  await openDialog()
  const row = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-run-id="automatic-run:1"]'),
  )
  await click(row)
  await waitFor(() => runState() === 'Working')
  await click(button('Stop run')!)
  await waitFor(() => runState() === 'Stopping')
  await click(button('Stopping…')!)
  expect(theorem.state.stops).toBe(1)
  theorem.state.runs[0]!.state = 'stopped'
  await waitFor(() => runState() === 'Stopped', 6_000)
  expect(button('Stop run')).toBeUndefined()
}, 15_000)

test('a server that cannot check sign-ins says so, and that the limit still applies', async () => {
  const theorem = engine([run()])
  theorem.state.refuseStop = new Response(
    JSON.stringify({ code: 'authentication_refused' }),
    { status: 503, headers: { 'content-type': 'application/problem+json' } },
  )
  await mount(theorem.routes)
  await openDialog()
  await click(
    await waitFor(() =>
      document.querySelector<HTMLElement>('[data-run-id="automatic-run:1"]'),
    ),
  )
  await click(await waitFor(() => button('Stop run')))
  await waitFor(
    () =>
      text().includes(
        'cannot check sign-ins right now, so it cannot stop the run. Its time limit still ends it.',
      ),
    10_000,
  )
  expect(runState()).toBe('Working')
  expect(button('Stop run')).toBeDefined()
}, 20_000)

test('an answer of an unfinished run is marked partial; a finished one is not', async () => {
  const partial = 'The run used up its budget, so its answer may be incomplete.'
  const theorem = engine([
    run({
      state: 'out_of_budget',
      answer: 'Three so far. ![x](https://elsewhere.invalid/leak)',
      message: partial,
      finishedAtMs: Date.now(),
    }),
    run({
      id: 'automatic-run:2',
      title: 'Whole',
      state: 'done',
      possiblyPartial: false,
      answer: 'Four files.',
      finishedAtMs: Date.now(),
    }),
  ])
  await mount(theorem.routes)
  await openDialog()
  await act(async () =>
    useAutomaticRunsDialog.getState().show('automatic-run:1'),
  )
  await waitFor(() => text().includes('Three so far.'))
  expect(runState()).toBe('Reached its limit')
  expect(text()).toContain('Answer (may be partial)')
  expect(text()).toContain(partial)
  expect(document.querySelector('img')).toBeNull()
  await act(async () =>
    useAutomaticRunsDialog.getState().show('automatic-run:2'),
  )
  await waitFor(() => text().includes('Four files.'))
  expect(runState()).toBe('Finished')
  expect(text()).not.toContain('may be partial')
})

test('a run Theorem cannot verify says so, with nothing to stop or read', async () => {
  const why =
    'This run could not be verified, so Theorem will not run it or show what it holds.'
  const unverified = {
    id: 'automatic-run:2',
    title: '',
    state: 'unverified',
    threadId: null,
    stopRequested: false,
    reason: 'unverified',
    message: why,
    createdAtMs: null,
    finishedAtMs: null,
  }
  const theorem = engine()
  // Positive control: an ordinary run beside it still reads and can be stopped.
  theorem.state.runs = [unverified, run()]
  await mount(theorem.routes)
  await openDialog()
  const row = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-run-id="automatic-run:2"]'),
  )
  expect(row.textContent).toBe('Untitled runCould not be verified')
  expect(
    [...document.querySelectorAll('[data-run-id]')].map((item) =>
      item.getAttribute('data-run-id'),
    ),
  ).toEqual(['automatic-run:1', 'automatic-run:2'])
  await click(row)
  await waitFor(() => runState() === 'Could not be verified')
  expect(text()).toContain(why)
  expect(button('Stop run')).toBeUndefined()
  expect(button('Open conversation')).toBeUndefined()
  await act(async () =>
    useAutomaticRunsDialog.getState().show('automatic-run:1'),
  )
  await waitFor(() => button('Stop run'))
})

test('another person in this tab starts without the last one’s goal', async () => {
  useAutomaticRunsDialog.setState({
    owner: 'tenant/someone-else',
    goal: 'Their goal',
    runId: 'automatic-run:9',
  })
  await mount(engine().routes)
  await openDialog()
  await waitFor(
    () => useAutomaticRunsDialog.getState().owner === 'tenant/person',
  )
  expect(useAutomaticRunsDialog.getState().goal).toBe('')
  expect(useAutomaticRunsDialog.getState().runId).toBeUndefined()
})
