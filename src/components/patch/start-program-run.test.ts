import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { installMediaFake } from '../../../test/media-theorem'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch, PendingProgramRun } from '@/lib/patch/types'
import { hasRunGoing } from './run-control'
import {
  START_DEADLINE,
  StartNotConfirmed,
  startApprovedRun,
} from './start-program-run'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
const stores: Array<PatchStore> = []
const kept = { ...START_DEADLINE }
afterEach(() => {
  fake?.restore()
  fake = undefined
  for (const store of stores.splice(0)) store.getState().dispose()
  Object.assign(START_DEADLINE, kept)
  window.localStorage.clear()
})

const PATCH: Patch = {
  id: 'p-start',
  nodes: [
    { id: 'src', op: 'input', params: { items: ['A sunset'] } },
    { id: 'gen', op: 'demo.generate' },
  ],
  wires: [
    { id: 'w1', from: { node: 'src', port: 'out' }, to: { node: 'gen', port: 'prompt' } },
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
      parameters: { prompt: 'A sunset' },
    },
  ],
  edges: [],
}
const PENDING: PendingProgramRun = {
  kind: 'program_run',
  partId: null,
  nodeId: 'graph-node-1',
  programId: 'prog-content-1',
  name: 'Generate image',
  state: 'awaiting_approval',
  proposalId: 'prop-1',
  runId: null,
  outputs: [],
  effects: [],
}

/** An approval route that answers when told to, so a start can be left hanging. */
function hangingApproval() {
  const waiting: Array<() => void> = []
  fake = installMediaFake({
    routes: {
      'POST /api/environment/v1/program-approvals': () =>
        new Promise((resolve) => {
          waiting.push(() =>
            resolve({ approval_receipt_id: 'receipt-1', proposal_id: 'prop-1' }),
          )
        }),
      'POST /api/environment/v1/program-runs': () => ({ run_id: 'run-101' }),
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
  return { answer: () => waiting.splice(0).forEach((resolve) => resolve()) }
}

async function open() {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(PATCH)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load('p-start')
  store.getState().setPendingProgram('gen', PENDING)
  return store
}

describe('W3: a start that never answers does not hold the block for good', () => {
  test('after the deadline the start is reported as not confirmed and Run is allowed again', async () => {
    START_DEADLINE.ms = 30
    hangingApproval()
    const store = await open()
    const started = startApprovedRun({ store, nodeId: 'gen', pending: PENDING })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(hasRunGoing(store.getState(), 'gen')).toBe(true)
    await expect(started).rejects.toBeInstanceOf(StartNotConfirmed)
    await expect(started).rejects.toThrow(/not confirmed/i)
    expect(hasRunGoing(store.getState(), 'gen')).toBe(false)
    expect(store.getState().pendingPrograms.gen?.runId).toBeNull()
  })

  test('asking again is the same run: the same invocation id, so it is never a second charge', async () => {
    START_DEADLINE.ms = 30
    const hanging = hangingApproval()
    const store = await open()
    await startApprovedRun({ store, nodeId: 'gen', pending: PENDING }).catch(() => undefined)
    const retry = startApprovedRun({ store, nodeId: 'gen', pending: PENDING })
    await new Promise((resolve) => setTimeout(resolve, 10))
    hanging.answer()
    expect(await retry).toBe('run-101')
    const bodies = fake!
      .at('POST', '/api/environment/v1/program-runs')
      .map((call) => (call.body as { options: { invocation_id: string } }).options.invocation_id)
    expect(bodies.length).toBeGreaterThanOrEqual(1)
    expect(new Set(bodies)).toEqual(new Set(['patch:gen:prog-content-1']))
  })

  test('a late answer still attaches the run to its block', async () => {
    START_DEADLINE.ms = 30
    const hanging = hangingApproval()
    const store = await open()
    await startApprovedRun({ store, nodeId: 'gen', pending: PENDING }).catch(() => undefined)
    hanging.answer()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(store.getState().pendingPrograms.gen).toMatchObject({
      state: 'started',
      runId: 'run-101',
    })
  })

  test('a late answer does not overwrite a newer request on the block', async () => {
    START_DEADLINE.ms = 30
    const hanging = hangingApproval()
    const store = await open()
    await startApprovedRun({ store, nodeId: 'gen', pending: PENDING }).catch(() => undefined)
    store.getState().setPendingProgram('gen', { ...PENDING, proposalId: 'prop-newer' })
    hanging.answer()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(store.getState().pendingPrograms.gen).toMatchObject({
      state: 'awaiting_approval',
      proposalId: 'prop-newer',
      runId: null,
    })
  })

  test('a late answer from another canvas does not attach to a block of the same id here', async () => {
    START_DEADLINE.ms = 30
    const hanging = hangingApproval()
    const store = await open()
    await startApprovedRun({ store, nodeId: 'gen', pending: PENDING }).catch(() => undefined)
    // The person switched canvases; this one has a block of the same id awaiting the same request.
    const host = createLocalHost({ delayMs: 0 })
    host.seed({ ...PATCH, id: 'p-other' })
    await store.getState().load('p-start')
    store.getState().setPendingProgram('gen', PENDING)
    hanging.answer()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(store.getState().pendingPrograms.gen?.runId).toBeNull()
  })
})
