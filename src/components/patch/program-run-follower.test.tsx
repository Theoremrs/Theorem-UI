import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  ASSET,
  installMediaFake,
  problem,
  settledStream,
} from '../../../test/media-theorem'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch, PendingProgramRun } from '@/lib/patch/types'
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
})
