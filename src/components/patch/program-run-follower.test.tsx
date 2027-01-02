import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  ASSET,
  installMediaFake,
  problem,
  settledStream,
} from '../../../test/media-theorem'
import { buttonNamed, cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { writeRunMemory } from '@/lib/patch/run-memory'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type {
  Patch,
  PatchRequest,
  PatchResponse,
  PendingProgramRun,
} from '@/lib/patch/types'
import { NodeProgramApproval } from './node-program-approval'
import { PROGRAM_POLL, ProgramRunFollowers } from './program-run-follower'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
const stores: Array<PatchStore> = []

afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
  for (const store of stores.splice(0)) store.getState().dispose()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

const PATCH: Patch = {
  id: 'p-follow',
  title: 'Follow',
  nodes: [
    { id: 'src', op: 'input', params: { items: ['A sunset over hills'] } },
    { id: 'gen', op: 'demo.generate' },
    { id: 'down', op: 'merge' },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'src', port: 'out' },
      to: { node: 'gen', port: 'prompt' },
    },
    {
      id: 'w2',
      from: { node: 'gen', port: 'out' },
      to: { node: 'down', port: 'in' },
    },
  ],
}

const PROGRAM = {
  name: 'Generate image',
  authority: 'authorization_commit',
  nodes: [
    {
      id: 'generate',
      block_id: 'theorem.media.image_generate',
      contract: { capabilities: [] },
      parameters: { prompt: 'A sunset over hills' },
    },
  ],
  edges: [],
}

const RUNNING: PendingProgramRun = {
  kind: 'program_run',
  partId: null,
  nodeId: 'graph-node-1',
  programId: 'prog-content-1',
  name: 'Generate image',
  state: 'running',
  proposalId: null,
  runId: 'run-101',
  outputs: [],
  effects: [],
  continuationTargetId: 'down',
}

const FINISHED = {
  run_id: 'run-101',
  program_id: 'prog-content-1',
  status: 'finished',
  outputs: [
    {
      name: 'out',
      nodeId: 'generate',
      port: 'image',
      kind: 'media_asset',
      value: { assetId: ASSET, mediaType: 'image/png', width: 512, height: 512 },
    },
  ],
  effects: [],
}

function fakeFinishedRun() {
  fake = installMediaFake({
    routes: {
      'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
        settledStream([], { status: 'finished' }),
    },
    tools: {
      load: () => ({
        node_id: 'graph-node-1',
        program: PROGRAM,
        content_id: 'prog-content-1',
        layout: null,
      }),
      run_result: () => FINISHED,
    },
  })
}

async function mount(children: (store: PatchStore) => React.ReactNode) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(PATCH)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load('p-follow')
  store.getState().setPendingProgram('gen', RUNNING)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = await render(
    <QueryClientProvider client={client}>
      <PatchStoreContext.Provider value={store}>
        {children(store)}
      </PatchStoreContext.Provider>
    </QueryClientProvider>,
  )
  return { host, store, ...view }
}

const adoptions = (host: ReturnType<typeof createLocalHost>) =>
  host.requests.filter((r) => r.action === 'adopt_program_run')

describe('U2: one follower per pending run, no card needed', () => {
  test('a finished run is filed on its block with no card on screen', async () => {
    fakeFinishedRun()
    const { host, store } = await mount(() => <ProgramRunFollowers />)
    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )
    expect(store.getState().pendingPrograms.gen).toBeUndefined()
    expect(adoptions(host)).toHaveLength(1)
  })

  test('with two cards open (block and inspector) the run is adopted once and the next block runs once', async () => {
    fakeFinishedRun()
    const { host, store } = await mount(() => (
      <>
        <ProgramRunFollowers />
        <NodeProgramApproval patchNodeId="gen" pending={RUNNING} />
        <NodeProgramApproval patchNodeId="gen" pending={RUNNING} />
      </>
    ))
    await waitFor(
      () => store.getState().view?.status.down?.freshness === 'current',
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(adoptions(host)).toHaveLength(1)
    expect(
      host.requests.filter(
        (r) =>
          r.action === 'run' &&
          r.target?.target === 'node' &&
          r.target.node_id === 'down',
      ),
    ).toHaveLength(1)
  })

  test('a card alone does not collect the result', async () => {
    fakeFinishedRun()
    const { host } = await mount(() => (
      <NodeProgramApproval patchNodeId="gen" pending={RUNNING} />
    ))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(adoptions(host)).toHaveLength(0)
  })

  test('a run that finished without any output is forgotten with a notice, not adopted', async () => {
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'finished' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => ({ ...FINISHED, outputs: [] }),
      },
    })
    const { host, store } = await mount(() => <ProgramRunFollowers />)
    await waitFor(() => store.getState().pendingPrograms.gen === undefined)
    expect(adoptions(host)).toHaveLength(0)
    expect(store.getState().error).toMatch(/without a picture/i)
  })

  test('a first read of the run that fails does not end the following: it is tried again until a result is read', async () => {
    const slow = PROGRAM_POLL.unread
    PROGRAM_POLL.unread = 40
    let reads = 0
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'finished' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => {
          reads += 1
          return reads === 1
            ? problem(503, 'not_ready', 'The run record is not visible yet.')
            : FINISHED
        },
      },
    })
    try {
      const { host, store } = await mount(() => <ProgramRunFollowers />)
      await waitFor(
        () => store.getState().view?.status.gen?.freshness === 'current',
      )
      expect(reads).toBeGreaterThanOrEqual(2)
      expect(adoptions(host)).toHaveLength(1)
    } finally {
      PROGRAM_POLL.unread = slow
    }
  })

  describe('V1: a granted request starts by itself, once, from a run pressed in this session', () => {
    const GRANTED: PendingProgramRun = {
      ...RUNNING,
      state: 'awaiting_approval',
      runId: null,
      proposalId: 'prop-9',
      granted: true,
      continuationTargetId: undefined,
    }
    const fakeStart = () => {
      fake = installMediaFake({
        routes: {
          'POST /api/environment/v1/program-approvals': () => ({
            approval_receipt_id: 'receipt-1',
            proposal_id: 'prop-9',
          }),
          'POST /api/environment/v1/program-runs': () => ({ run_id: 'run-101' }),
          'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
            settledStream([], { status: 'finished' }),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          authorization: () => ({ authorization: null }),
          run_result: () => FINISHED,
        },
      })
    }
    const starts = () => fake!.at('POST', '/api/environment/v1/program-runs')

    async function mountGranted(
      pending: PendingProgramRun,
      children: (store: PatchStore) => React.ReactNode,
    ) {
      const host = createLocalHost({ delayMs: 0 })
      host.seed(PATCH)
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-follow')
      store.getState().setPendingProgram('gen', pending)
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      await render(
        <QueryClientProvider client={client}>
          <PatchStoreContext.Provider value={store}>
            {children(store)}
          </PatchStoreContext.Provider>
        </QueryClientProvider>,
      )
      return { host, store }
    }

    test('with nothing but the follower (zoomed out) it starts the run once and the picture lands', async () => {
      fakeStart()
      const { store, host } = await mountGranted(GRANTED, () => <ProgramRunFollowers />)
      await waitFor(() => store.getState().view?.status.gen?.freshness === 'current')
      expect(starts()).toHaveLength(1)
      expect(adoptions(host)).toHaveLength(1)
    })

    test('with the block card and the inspector card open it is still one start', async () => {
      fakeStart()
      const { store } = await mountGranted(GRANTED, () => (
        <>
          <ProgramRunFollowers />
          <NodeProgramApproval patchNodeId="gen" pending={GRANTED} />
          <NodeProgramApproval patchNodeId="gen" pending={GRANTED} />
        </>
      ))
      await waitFor(() => store.getState().view?.status.gen?.freshness === 'current')
      expect(starts()).toHaveLength(1)
    })

    test('while a granted request starts it does not ask: the card says it is starting and offers no Approve and run', async () => {
      fake = installMediaFake({
        routes: {
          // The approval never answers, so the start stays under way.
          'POST /api/environment/v1/program-approvals': () => new Promise<never>(() => {}),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          authorization: () => ({ authorization: null }),
        },
      })
      const { store } = await mountGranted(GRANTED, () => (
        <>
          <ProgramRunFollowers />
          <NodeProgramApproval patchNodeId="gen" pending={GRANTED} />
        </>
      ))
      const card = await waitFor(() =>
        document.querySelector('[data-slot="node-program-approval"]'),
      )
      expect(card.textContent).toContain('Starting')
      expect(buttonNamed(card, 'Approve and run')).toBeUndefined()
      expect(store.getState().pendingPrograms.gen?.runId).toBeNull()
    })

    test('a request that is not granted never starts', async () => {
      fakeStart()
      await mountGranted({ ...GRANTED, granted: false }, () => <ProgramRunFollowers />)
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(starts()).toHaveLength(0)
    })

    test('a granted entry restored from run memory never starts by itself and offers Approve and run', async () => {
      fakeStart()
      useScopedCanvasViews.setState({ owner: { tenantId: 't', principalId: 'p' } })
      try {
        const first = await mountGranted(GRANTED, () => null)
        // Written as a granted request, as a session would have left it.
        writeRunMemory(
          { tenantId: 't', principalId: 'p' },
          'p-follow',
          { pending: { gen: GRANTED }, history: {} },
          new Set(['gen']),
        )
        first.store.getState().dispose()
        await cleanup()
        const host = createLocalHost({ delayMs: 0 })
        host.seed(PATCH)
        const store = createPatchStore({ send: host.send, pollMs: 0 })
        stores.push(store)
        await store.getState().load('p-follow')
        expect(store.getState().pendingPrograms.gen?.state).toBe('awaiting_approval')
        expect(store.getState().pendingPrograms.gen?.granted).toBeUndefined()
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const { container } = await render(
          <QueryClientProvider client={client}>
            <PatchStoreContext.Provider value={store}>
              <ProgramRunFollowers />
              <NodeProgramApproval
                patchNodeId="gen"
                pending={store.getState().pendingPrograms.gen!}
              />
            </PatchStoreContext.Provider>
          </QueryClientProvider>,
        )
        await new Promise((resolve) => setTimeout(resolve, 200))
        expect(starts()).toHaveLength(0)
        expect(container.textContent).toContain('Approve and run')
      } finally {
        useScopedCanvasViews.getState().reset()
        window.localStorage.clear()
      }
    })

    test('when the start fails the card shows why and keeps Approve and run', async () => {
      fake = installMediaFake({
        routes: {
          'POST /api/environment/v1/program-approvals': () => problem(500, 'boom', 'The start failed.'),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          authorization: () => ({ authorization: null }),
        },
      })
      const { store } = await mountGranted(GRANTED, () => (
        <>
          <ProgramRunFollowers />
          <NodeProgramApproval patchNodeId="gen" pending={GRANTED} />
        </>
      ))
      const card = await waitFor(() =>
        document.querySelector('[data-slot="node-program-approval"]'),
      )
      await waitFor(() => card.textContent.includes('The start failed.'))
      expect(buttonNamed(card, 'Approve and run')).toBeDefined()
      expect(store.getState().pendingPrograms.gen?.runId).toBeNull()
      expect(store.getState().pendingPrograms.gen?.granted).toBe(false)
    })
  })
})

describe('W1: an interrupted run is not a final failure', () => {
  const slow = { ...PROGRAM_POLL }
  afterEach(() => {
    Object.assign(PROGRAM_POLL, slow)
  })
  const INTERRUPTED = {
    run_id: 'run-101',
    program_id: 'prog-content-1',
    status: 'interrupted',
    outputs: [],
    effects: [],
    settlement: null,
  }
  const fakeRun = (phase: () => 'interrupted' | 'running' | 'finished', onResume?: () => void) => {
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'finished' }),
        'POST /api/environment/v1/program-runs/:runId/resume': () => {
          onResume?.()
          return { run_id: 'run-101', started: true }
        },
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => {
          const now = phase()
          return now === 'finished'
            ? FINISHED
            : { ...INTERRUPTED, status: now }
        },
      },
    })
  }

  test('interrupted, then finished: it is marked as needing attention, kept under read, and adopted once', async () => {
    PROGRAM_POLL.unread = 40
    let phase: 'interrupted' | 'finished' = 'interrupted'
    fakeRun(() => phase)
    const { host, store } = await mount(() => <ProgramRunFollowers />)
    await waitFor(
      () => store.getState().pendingPrograms.gen?.state === 'interrupted',
    )
    // Still under read: nothing is adopted, nothing is let go.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(adoptions(host)).toHaveLength(0)
    expect(store.getState().pendingPrograms.gen?.state).toBe('interrupted')
    phase = 'finished'
    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )
    expect(adoptions(host)).toHaveLength(1)
    expect(store.getState().pendingPrograms.gen).toBeUndefined()
  })

  test('on the card an interrupted run offers Resume and Dismiss, never Try again; after Resume the block runs again and is collected', async () => {
    PROGRAM_POLL.unread = 40
    PROGRAM_POLL.live = 40
    let phase: 'interrupted' | 'running' | 'finished' = 'interrupted'
    fakeRun(
      () => phase,
      () => {
        phase = 'running'
      },
    )
    const { container, host, store } = await mount(() => (
      <>
        <ProgramRunFollowers />
        <NodeProgramApproval patchNodeId="gen" pending={RUNNING} />
      </>
    ))
    const resume = await waitFor(() => buttonNamed(container, 'Resume'))
    expect(buttonNamed(container, 'Try again')).toBeUndefined()
    expect(buttonNamed(container, 'Dismiss')).toBeDefined()
    expect(container.textContent).not.toContain('Run did not finish')
    // One Resume, not a second one beside it.
    expect(
      Array.from(container.querySelectorAll('button')).filter(
        (button) => button.textContent.trim() === 'Resume',
      ),
    ).toHaveLength(1)
    await click(resume)
    await waitFor(
      () => store.getState().pendingPrograms.gen?.state === 'running',
    )
    expect(
      fake!.at('POST', '/api/environment/v1/program-runs/run-101/resume'),
    ).toHaveLength(1)
    expect(buttonNamed(container, 'Resume')).toBeUndefined()
    phase = 'finished'
    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )
    expect(adoptions(host)).toHaveLength(1)
  })
})

describe('X4: a picture that could not be filed is tried again, a refusal is not', () => {
  const slow = { ...PROGRAM_POLL }
  afterEach(() => {
    Object.assign(PROGRAM_POLL, slow)
  })

  async function mountFlaky(fail: (count: number) => PatchResponse | Error | undefined) {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    let adopts = 0
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      if (request.action === 'adopt_program_run') {
        adopts += 1
        const failure = fail(adopts)
        if (failure instanceof Error) throw failure
        if (failure) return failure
      }
      return host.send(request)
    }
    const store = createPatchStore({ send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-follow')
    store.getState().setPendingProgram('gen', RUNNING)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await render(
      <QueryClientProvider client={client}>
        <PatchStoreContext.Provider value={store}>
          <ProgramRunFollowers />
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )
    return { store, adopts: () => adopts }
  }

  test('a failure of the host is tried again, spaced, until the picture is filed once', async () => {
    PROGRAM_POLL.unread = 30
    fakeFinishedRun()
    const { store, adopts } = await mountFlaky((count) =>
      count <= 2 ? new Error('503 Service Unavailable') : undefined,
    )
    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )
    expect(adopts()).toBe(3)
    expect(store.getState().pendingPrograms.gen).toBeUndefined()
    expect(store.getState().adoptErrors.gen).toBeUndefined()
  })

  test('after a few tries it stops and leaves the error for the card', async () => {
    PROGRAM_POLL.unread = 20
    fakeFinishedRun()
    const { store, adopts } = await mountFlaky(() => new Error('503 Service Unavailable'))
    await waitFor(() => adopts() >= 4)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const total = adopts()
    expect(total).toBeLessThanOrEqual(5)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(adopts()).toBe(total)
    expect(store.getState().adoptErrors.gen).toMatch(/503/)
    expect(store.getState().pendingPrograms.gen).toBeDefined()
  })

  test('a definite refusal of the host is not repeated', async () => {
    PROGRAM_POLL.unread = 20
    fakeFinishedRun()
    const { store, adopts } = await mountFlaky(() => ({
      result: 'refused',
      code: 'stale_run',
      message: 'That run is not this block\'s.',
    }))
    await waitFor(() => store.getState().adoptErrors.gen !== undefined)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(adopts()).toBe(1)
  })
})

describe('X2: an adoption the engine says was superseded is done', () => {
  async function mountAdopting(adoption: object | undefined) {
    fakeFinishedRun()
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      const answer = await host.send(request)
      return request.action === 'adopt_program_run' && adoption
        ? ({ ...answer, adoption } as PatchResponse)
        : answer
    }
    const store = createPatchStore({ send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-follow')
    store.getState().setPendingProgram('gen', RUNNING)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await render(
      <QueryClientProvider client={client}>
        <PatchStoreContext.Provider value={store}>
          <ProgramRunFollowers />
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )
    return { host, store }
  }

  test('superseded: the pending run is cleared, no error, no retry, and nothing continues downstream', async () => {
    const { host, store } = await mountAdopting({
      programRunId: 'run-101',
      outcome: 'superseded',
      currentRunId: 'run-newer',
    })
    await waitFor(() => store.getState().pendingPrograms.gen === undefined)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(adoptions(host)).toHaveLength(1)
    expect(store.getState().adoptErrors.gen).toBeUndefined()
    expect(store.getState().error).toBeUndefined()
    // RUNNING asked to continue with `down`: a superseded run does not.
    expect(
      host.requests.filter(
        (r) => r.action === 'run' && r.target?.target === 'node' && r.target.node_id === 'down',
      ),
    ).toHaveLength(0)
    // The picture on the block is not this run's, so it is not added to its history either.
    expect(store.getState().outputHistory.gen ?? []).toHaveLength(0)
  })

  test('adopted, and an engine that says nothing, continue as before', async () => {
    for (const adoption of [{ programRunId: 'run-101', outcome: 'adopted' }, undefined]) {
      const { host, store } = await mountAdopting(adoption)
      await waitFor(() => store.getState().view?.status.down?.freshness === 'current')
      expect(adoptions(host)).toHaveLength(1)
      expect(store.getState().outputHistory.gen).toHaveLength(1)
      await cleanup()
      fake?.restore()
    }
  })
})
