import { afterEach, describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'
import type { PatchStore } from './store'
import { readPendingProgramRun } from './types'
import type {
  JsonValue,
  Patch,
  PatchRequest,
  PatchResponse,
  PendingProgramRun,
} from './types'

const stores: Array<PatchStore> = []
afterEach(() => {
  for (const store of stores.splice(0)) store.getState().dispose()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

const PATCH: Patch = {
  id: 'p-pending',
  title: 'Pending runs',
  nodes: [
    { id: 'photo', op: 'input', params: { items: ['a red sunset'] } },
    { id: 'edit', op: 'demo.generate', params: { style: 'warm' } },
    { id: 'downstream', op: 'merge' },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'photo', port: 'out' },
      to: { node: 'edit', port: 'prompt' },
    },
    {
      id: 'w2',
      from: { node: 'edit', port: 'out' },
      to: { node: 'downstream', port: 'in' },
    },
  ],
}

const pendingRun = (
  state: PendingProgramRun['state'],
  runId: string | null,
  extra: Partial<PendingProgramRun> = {},
): PendingProgramRun => ({
  kind: 'program_run',
  partId: null,
  nodeId: 'saved-1',
  programId: 'content-1',
  name: 'Edit image',
  state,
  proposalId: 'prop-1',
  runId,
  outputs: [],
  effects: [],
  ...extra,
})

async function open(send?: (request: PatchRequest) => Promise<PatchResponse>) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(PATCH)
  const store = createPatchStore({ send: send?.bind(null) ?? host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load('p-pending')
  return { host, store }
}

const setPrompt = (store: PatchStore, value: string) => {
  store.getState().edit([
    { edit: 'set_param', node_id: 'photo', name: 'items', value: [value] },
  ])
}

describe('U1: editing a block keeps a paid run', () => {
  test('a request still awaiting approval is dropped when its prompt changes', async () => {
    const { store } = await open()
    store.getState().setPendingProgram('edit', pendingRun('awaiting_approval', null))
    setPrompt(store, 'a blue sunset')
    await store.getState().settled()
    expect(store.getState().pendingPrograms.edit).toBeUndefined()
  })

  test.each(['started', 'running', 'parked'] as const)(
    'a %s run survives a prompt edit',
    async (state) => {
      const { store } = await open()
      store.getState().setPendingProgram('edit', pendingRun(state, 'run-9'))
      setPrompt(store, 'a blue sunset')
      expect(store.getState().pendingPrograms.edit?.runId).toBe('run-9')
      await store.getState().settled()
      expect(store.getState().pendingPrograms.edit?.runId).toBe('run-9')
    },
  )

  test('a running run survives undo and redo of an edit', async () => {
    const { store } = await open()
    setPrompt(store, 'a blue sunset')
    await store.getState().settled()
    store.getState().setPendingProgram('edit', pendingRun('running', 'run-9'))
    store.getState().undo()
    await store.getState().settled()
    expect(store.getState().pendingPrograms.edit?.runId).toBe('run-9')
    store.getState().redo()
    await store.getState().settled()
    expect(store.getState().pendingPrograms.edit?.runId).toBe('run-9')
  })

  test('removing the block still drops its run', async () => {
    const { store } = await open()
    store.getState().setPendingProgram('edit', pendingRun('running', 'run-9'))
    store.getState().edit([{ edit: 'remove_node', node_id: 'edit' }])
    await store.getState().settled()
    expect(store.getState().pendingPrograms.edit).toBeUndefined()
  })

  test('adopting a run on an edited block shows the picture as out of date and does not continue', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const send = async (request: PatchRequest): Promise<PatchResponse> => {
      const answer = await host.send(request)
      if (request.action === 'adopt_program_run' && answer.result === 'patch') {
        const status = answer.view.status[request.node_id]!
        answer.view.status[request.node_id] = { ...status, freshness: 'stale' }
      }
      return answer
    }
    const store = createPatchStore({ send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-pending')
    store.getState().setPendingProgram(
      'edit',
      pendingRun('running', 'run-9', { continuationTargetId: 'downstream' }),
    )
    const view = await store.getState().adoptProgramRun('edit', 'run-9')
    expect(view?.status.edit?.freshness).toBe('stale')
    const state = store.getState()
    expect(state.view?.status.edit?.outputs?.out?.[0]?.kind).toMatch(/^image\//)
    expect(state.pendingPrograms.edit).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(host.requests.some((r) => r.action === 'run')).toBe(false)
  })
})

describe('U2: adopting the same run twice at once is one adoption', () => {
  test('concurrent adoptProgramRun for one node and run share one request and one downstream run', async () => {
    const { host, store } = await open()
    store.getState().setPendingProgram(
      'edit',
      pendingRun('running', 'run-9', { continuationTargetId: 'downstream' }),
    )
    const first = store.getState().adoptProgramRun('edit', 'run-9')
    const second = store.getState().adoptProgramRun('edit', 'run-9')
    expect(second).toBe(first)
    const [a, b] = await Promise.all([first, second])
    expect(a).toBe(b)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(
      host.requests.filter((r) => r.action === 'adopt_program_run'),
    ).toHaveLength(1)
    expect(
      host.requests.filter(
        (r) =>
          r.action === 'run' &&
          r.target?.target === 'node' &&
          r.target.node_id === 'downstream',
      ),
    ).toHaveLength(1)
  })

  test('a different run on the same node is a separate adoption', async () => {
    const { host, store } = await open()
    const first = store.getState().adoptProgramRun('edit', 'run-1')
    const second = store.getState().adoptProgramRun('edit', 'run-2')
    expect(second).not.toBe(first)
    await Promise.all([first, second])
    expect(
      host.requests.filter((r) => r.action === 'adopt_program_run'),
    ).toHaveLength(2)
  })
})

const AWAITING_DETAIL = {
  kind: 'program_run',
  type: 'program_run',
  partId: null,
  nodeId: 'saved-new',
  programId: 'content-new',
  name: 'Edit image',
  state: 'awaiting_approval',
  proposalId: 'prop-new',
  runId: null,
  outputs: [],
  effects: [],
}

/** A host whose run of `node` files the request above, as the engine does. */
function askingHost(node = 'edit') {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(PATCH)
  const runs: Array<PatchRequest> = []
  const send = async (request: PatchRequest): Promise<PatchResponse> => {
    if (request.action === 'run') {
      runs.push(request)
      return {
        result: 'run',
        run: {
          run_id: `patch-run-${runs.length}`,
          patch_id: 'p-pending',
          done: true,
          last_seq: 1,
          events: [
            {
              seq: 1,
              node_id: node,
              phase: 'failed',
              settled: {
                node_id: node,
                state: 'failed',
                message: 'Approve this image run to continue.',
                elapsed_ms: 1,
                detail: AWAITING_DETAIL,
              },
            },
          ],
        },
      }
    }
    return host.send(request)
  }
  return { host, send, runs }
}

describe('U4: run, rerun, retry', () => {
  test('a block with a started run is not run again; an unapproved request is', async () => {
    const { runs, send } = askingHost()
    const { store } = await open(send)
    store.getState().setPendingProgram('edit', pendingRun('running', 'run-9'))
    expect(await store.getState().run('edit', 'target')).toBeUndefined()
    expect(runs).toHaveLength(0)

    store.getState().setPendingProgram('edit', pendingRun('awaiting_approval', null))
    expect(await store.getState().run('edit')).toBeDefined()
    expect(runs).toHaveLength(1)
  })

  test('running a block downstream does not replace a started run with a new request', async () => {
    const { send } = askingHost()
    const { store } = await open(send)
    store.getState().setPendingProgram('edit', pendingRun('running', 'run-9'))
    await store.getState().run('downstream')
    expect(store.getState().pendingPrograms.edit?.runId).toBe('run-9')
  })

  test('a failed run is replaced by the new request a retry files', async () => {
    const { send } = askingHost()
    const { store } = await open(send)
    store.getState().setPendingProgram('edit', pendingRun('failed', 'run-9'))
    await store.getState().run('edit')
    expect(store.getState().pendingPrograms.edit?.state).toBe('awaiting_approval')
    expect(store.getState().pendingPrograms.edit?.proposalId).toBe('prop-new')
  })

  test('after Dismiss the block no longer reads Awaiting approval', async () => {
    const { send } = askingHost()
    const { store } = await open(send)
    await store.getState().run('edit')
    expect(store.getState().pendingPrograms.edit?.state).toBe('awaiting_approval')
    expect(store.getState().lastRun.edit).toBeDefined()
    store.getState().setPendingProgram('edit', undefined)
    expect(store.getState().pendingPrograms.edit).toBeUndefined()
    expect(store.getState().lastRun.edit).toBeUndefined()
  })
})

describe('R1: a forced run that fails on a current block is not forgotten', () => {
  test('the failure stays through a readback while the block is current', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    let refuse = false
    const send = async (request: PatchRequest): Promise<PatchResponse> =>
      refuse && request.action === 'run'
        ? { result: 'refused', code: 'invalid_input', message: 'Too many pictures.' }
        : host.send(request)
    const store = createPatchStore({ send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-pending')
    const first = await store.getState().run('edit')
    await store.getState().runDone(first!)
    expect(store.getState().view?.status.edit?.freshness).toBe('current')
    refuse = true
    await store.getState().run('edit', 'target')
    expect(store.getState().lastRun.edit?.message).toBe('Too many pictures.')
    // Any later readback (an edit elsewhere, a refresh) keeps it, since the block is still current.
    await store.getState().adoptRemote()
    store.getState().edit([{ edit: 'set_title', title: 'Renamed' }])
    await store.getState().settled()
    expect(store.getState().lastRun.edit?.message).toBe('Too many pictures.')
    // Changing the block clears it.
    refuse = false
    setPrompt(store, 'a blue sunset')
    await store.getState().settled()
    expect(store.getState().lastRun.edit).toBeUndefined()
  })
})

describe('W2: a start error goes when a start works', () => {
  test('a run recorded on the block clears the reason the last start failed', async () => {
    const { store } = await open()
    store.getState().setPendingProgram('edit', pendingRun('awaiting_approval', null))
    store.getState().setStartError('edit', 'The start failed.')
    // Still asking: the reason stays beside the button.
    store.getState().setPendingProgram('edit', pendingRun('awaiting_approval', null, { granted: false }))
    expect(store.getState().startErrors.edit).toBe('The start failed.')
    // Approve and run worked: the run is on the block, and the old reason is not.
    store.getState().setPendingProgram('edit', pendingRun('started', 'run-1'))
    expect(store.getState().startErrors.edit).toBeUndefined()
  })
})

describe('W1: an interrupted run is a state a block can keep', () => {
  test('is a pending state that is kept and read back', () => {
    const detail = { ...pendingRun('interrupted', 'run-1') } as unknown as JsonValue
    expect(readPendingProgramRun(detail)?.state).toBe('interrupted')
  })
})

describe('X6: a late answer of a Run does not replace the entry being started', () => {
  test('while a start is under way the request that answers is dropped, and the run is not asked twice', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const request = {
      kind: 'program_run',
      type: 'program_run',
      partId: null,
      nodeId: 'saved-2',
      programId: 'content-2',
      name: 'Edit image',
      state: 'awaiting_approval',
      proposalId: 'prop-late',
      runId: null,
      granted: true,
      outputs: [],
      effects: [],
    }
    const send = async (req: PatchRequest): Promise<PatchResponse> => {
      if (req.action === 'run') {
        await held
        return {
          result: 'run',
          run: {
            run_id: 'patch-run-late',
            patch_id: 'p-pending',
            done: true,
            last_seq: 1,
            events: [
              {
                seq: 1,
                node_id: 'edit',
                phase: 'failed',
                settled: {
                  node_id: 'edit',
                  state: 'failed',
                  elapsed_ms: 1,
                  detail: request as unknown as JsonValue,
                },
              },
            ],
          },
        }
      }
      return host.send(req)
    }
    const { store } = await open(send)
    store.getState().setPendingProgram('edit', pendingRun('awaiting_approval', null, { proposalId: 'prop-1' }))
    const pressed = store.getState().run('edit')
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Approve is pressed while that Run is still in flight.
    const token = store.getState().beginStart('edit')
    expect(store.getState().isStarting('edit')).toBe(true)
    release()
    await pressed
    expect(store.getState().pendingPrograms.edit?.proposalId).toBe('prop-1')
    expect(store.getState().pendingPrograms.edit?.granted).toBeUndefined()
    // And a Run pressed during the start is not sent at all.
    const runs = () => host.requests.filter((r) => r.action === 'run').length
    expect(await store.getState().run('edit')).toBeUndefined()
    store.getState().endStart(token)
    expect(store.getState().isStarting('edit')).toBe(false)
    expect(runs()).toBe(0)
  })
})

describe('W4: only a start\'s own end releases it', () => {
  test('a late end from a canvas that was left does not release a newer start of the same node id', async () => {
    const { store } = await open()
    const old = store.getState().beginStart('edit')
    // The person opens another canvas (here: the same one again) that has a block of that id.
    await store.getState().load('p-pending')
    expect(store.getState().isStarting('edit')).toBe(false)
    const fresh = store.getState().beginStart('edit')
    expect(store.getState().isStarting('edit')).toBe(true)
    // The first start answers late.
    store.getState().endStart(old)
    expect(store.getState().isStarting('edit')).toBe(true)
    store.getState().endStart(fresh)
    expect(store.getState().isStarting('edit')).toBe(false)
  })

  test('an end counts once: pressing twice does not release a second start', async () => {
    const { store } = await open()
    const first = store.getState().beginStart('edit')
    store.getState().beginStart('edit')
    store.getState().endStart(first)
    store.getState().endStart(first)
    expect(store.getState().isStarting('edit')).toBe(true)
  })
})
