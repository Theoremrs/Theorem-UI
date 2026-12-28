import { afterEach, describe, expect, test } from 'bun:test'
import { TheoremError, TheoremTimeoutError } from '@theoremharness/sdk'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'
import type { PatchStore } from './store'
import type { Patch, PatchRequest, PatchResponse } from './types'

const SEED: Patch = {
  id: 'p1',
  title: 'Seed',
  nodes: [
    { id: 'a', op: 'input', params: { items: ['a cat'] } },
    { id: 't', op: 'text.template', params: { template: 'Draw {{in}}' } },
    { id: 'g', op: 'demo.generate' },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'a', port: 'out' },
      to: { node: 't', port: 'in' },
    },
    {
      id: 'w2',
      from: { node: 't', port: 'out' },
      to: { node: 'g', port: 'prompt' },
    },
  ],
}

const stores: Array<PatchStore> = []
afterEach(() => {
  for (const store of stores.splice(0)) store.getState().dispose()
})

async function open(patch: Patch = SEED) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(patch)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load(patch.id)
  return { host, store }
}

describe('patch store', () => {
  test('a change made elsewhere is taken in and can be undone like one of the person\'s own', async () => {
    const { host, store } = await open()
    const edits = () => host.requests.filter((request) => request.action === 'edit').length
    // The assistant changes the canvas through the same host, not through this store.
    const elsewhere = await host.send({
      action: 'edit',
      patch_id: 'p1',
      edits: [
        { edit: 'add_node', node: { id: 'all', op: 'merge', ui: { x: 760, y: 40 } } },
        { edit: 'connect', wire: { id: 'w3', from: { node: 't' }, to: { node: 'all' } } },
        { edit: 'set_param', node_id: 't', name: 'template', value: 'Paint {{in}}' },
      ],
    })
    expect(elsewhere.result).toBe('patch')
    const sent = edits()
    expect(store.getState().view?.patch.nodes.map((node) => node.id)).toEqual(['a', 't', 'g'])

    await store.getState().adoptRemote()
    const taken = store.getState()
    expect(taken.view?.patch.nodes.map((node) => node.id)).toEqual(['a', 't', 'g', 'all'])
    expect(taken.view?.patch.wires.map((wire) => wire.id)).toEqual(['w1', 'w2', 'w3'])
    expect(taken.confirmed?.revision).toBe(2)
    expect(taken.undoStack).toHaveLength(1)
    // Taking it in sends nothing: the host already holds it.
    expect(edits()).toBe(sent)

    // Undo is one step, and it reaches the host.
    store.getState().undo()
    await store.getState().settled()
    expect(edits()).toBe(sent + 1)
    const held = async () => {
      const answer = await host.send({ action: 'get', patch_id: 'p1' })
      if (answer.result !== 'patch') throw new Error('expected a canvas')
      return answer.view.patch
    }
    expect((await held()).nodes.map((node) => node.id)).toEqual(['a', 't', 'g'])
    expect((await held()).nodes.find((node) => node.id === 't')?.params).toEqual({
      template: 'Draw {{in}}',
    })
    expect((await held()).wires.map((wire) => wire.id)).toEqual(['w1', 'w2'])

    store.getState().redo()
    await store.getState().settled()
    expect((await held()).nodes.map((node) => node.id)).toEqual(['a', 't', 'g', 'all'])

    // Nothing changed since: nothing more to undo.
    const steps = store.getState().undoStack.length
    await store.getState().adoptRemote()
    expect(store.getState().undoStack).toHaveLength(steps)
  })

  test('an edit shows at once, before the host answers, then adopts the new revision', async () => {
    const { host, store } = await open()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const slow = async (request: PatchRequest): Promise<PatchResponse> => {
      if (request.action === 'edit') await gate
      return host.send(request)
    }
    const gated = createPatchStore({ send: slow, pollMs: 0 })
    stores.push(gated)
    await gated.getState().load('p1')

    gated.getState().edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Paint {{in}}',
      },
    ])
    // Drawn immediately, still waiting on the host.
    expect(gated.getState().view!.patch.nodes[1]!.params!.template).toBe(
      'Paint {{in}}',
    )
    expect(gated.getState().confirmed!.revision).toBe(1)
    expect(gated.getState().pending).toHaveLength(1)

    release()
    await gated.getState().settled()
    expect(gated.getState().pending).toHaveLength(0)
    expect(gated.getState().confirmed!.revision).toBe(2)
    expect(gated.getState().view!.patch.nodes[1]!.params!.template).toBe(
      'Paint {{in}}',
    )
    void store
  })

  test('a store let go and opened again still saves and runs', async () => {
    // What a surface does when its effect is cleaned up and replayed with the same
    // store: React does this on every mount in development, and when a view is hidden
    // and shown again.
    const { host, store } = await open()
    store.getState().dispose()
    await store.getState().load('p1')

    store.getState().edit([
      { edit: 'set_param', node_id: 't', name: 'template', value: 'Paint {{in}}' },
    ])
    const landed = await Promise.race([
      store.getState().settled().then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 300)),
    ])
    expect(landed).toBe(true)
    const kept = await host.send({ action: 'get', patch_id: 'p1' })
    if (kept.result !== 'patch') throw new Error('expected a canvas')
    expect(
      kept.view.patch.nodes.find((node) => node.id === 't')!.params,
    ).toEqual({ template: 'Paint {{in}}' })

    const runId = await store.getState().run('t')
    expect(runId).toBeTruthy()
    await store.getState().runDone(runId!)
    expect(store.getState().lastRun.t?.state).toBeTruthy()
  })

  test('edits reach the host in order, each against the last confirmed revision', async () => {
    const { host, store } = await open()
    store.getState().edit([{ edit: 'set_title', title: 'One' }])
    store.getState().edit([{ edit: 'set_title', title: 'Two' }])
    await store.getState().settled()
    const edits = host.requests.filter(
      (request): request is Extract<PatchRequest, { action: 'edit' }> =>
        request.action === 'edit',
    )
    expect(edits.map((request) => request.base_revision)).toEqual([1, 2])
    expect(store.getState().view!.patch.title).toBe('Two')
  })

  test('a stale revision reloads the canvas and reapplies the edit', async () => {
    const { host, store } = await open()
    host.bumpRevision('p1') // someone else edited: host is at 2, we hold 1
    store.getState().edit([{ edit: 'set_label', node_id: 'g', label: 'Hero' }])
    await store.getState().settled()
    const kinds = host.requests.map((request) => request.action)
    expect(kinds.slice(-3)).toEqual(['edit', 'get', 'edit'])
    expect(store.getState().confirmed!.revision).toBe(3)
    expect(store.getState().view!.patch.nodes[2]!.label).toBe('Hero')
    expect(store.getState().error).toBeUndefined()
  })

  test('an edit the host cannot apply is dropped and the drawing returns to the host state', async () => {
    const { store } = await open()
    // Valid locally (the node exists here), but the host never saw node `x`.
    store.setState((state) => ({
      view: {
        ...state.view!,
        patch: {
          ...state.view!.patch,
          nodes: [...state.view!.patch.nodes, { id: 'x', op: 'merge' }],
        },
      },
    }))
    store.getState().edit([{ edit: 'set_label', node_id: 'x', label: 'ghost' }])
    await store.getState().settled()
    expect(store.getState().error).toContain('could not be made')
    expect(store.getState().view!.patch.nodes.map((node) => node.id)).toEqual([
      'a',
      't',
      'g',
    ])
  })

  test('running one node polls the run and merges each settled result into node status', async () => {
    const { host, store } = await open()
    const runId = await store.getState().run('g')
    expect(runId).toBeTruthy()
    await store.getState().runDone(runId!)
    const state = store.getState()
    expect(state.lastRun.t!.state).toBe('done')
    expect(state.lastRun.g!.state).toBe('done')
    expect(state.view!.status.g!.freshness).toBe('current')
    expect(state.view!.status.g!.outputs!.out![0]!.kind).toBe('image/svg+xml')
    expect(state.running).toEqual({})
    const polls = host.requests.filter(
      (request): request is Extract<PatchRequest, { action: 'run_status' }> =>
        request.action === 'run_status',
    )
    expect(polls.length).toBeGreaterThan(0)
    // Each poll asks only for what it has not seen.
    const seqs = polls.map((request) => request.after_seq)
    expect([...seqs].sort((a, b) => Number(a) - Number(b))).toEqual(seqs)

    // Running again reuses what is current; "another" forces only the target.
    const again = await store.getState().run('g')
    await store.getState().runDone(again!)
    expect(store.getState().lastRun.g!.state).toBe('cached')
    const another = await store.getState().run('g', 'target')
    await store.getState().runDone(another!)
    expect(store.getState().lastRun.g!.state).toBe('done')
    expect(store.getState().lastRun.t!.state).toBe('cached')
  })

  test('results land on their nodes while the run is still going', async () => {
    const host = createLocalHost({ delayMs: 80 })
    host.seed(SEED)
    const store = createPatchStore({ send: host.send, pollMs: 2 })
    stores.push(store)
    await store.getState().load('p1')
    const runId = await store.getState().run('g')
    const deadline = Date.now() + 2000
    while (!store.getState().lastRun.t && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 2))
    const midway = store.getState()
    expect(midway.runs[runId!]!.done).toBe(false)
    expect(midway.running.g).toBe(runId)
    expect(midway.view!.status.t!.freshness).toBe('current')
    expect(midway.view!.status.t!.outputs!.out![0]!.body).toEqual({
      at: 'inline',
      value: 'Draw a cat',
    })
    await store.getState().runDone(runId!)
    expect(store.getState().running).toEqual({})
  })

  test('a node that cannot run yet settles waiting with the plain need', async () => {
    const { store } = await open({
      id: 'p2',
      nodes: [{ id: 'g', op: 'demo.generate' }],
      wires: [],
    })
    expect(store.getState().view!.status.g!.needs![0]!.message).toBe(
      'Needs a text',
    )
    const runId = await store.getState().run('g')
    await store.getState().runDone(runId!)
    expect(store.getState().lastRun.g!.state).toBe('waiting')
    expect(store.getState().lastRun.g!.message).toBe('Needs a text')
  })

  test('changing an input upstream makes a result stale while keeping it on screen', async () => {
    const { store } = await open()
    const runId = await store.getState().run('g')
    await store.getState().runDone(runId!)
    store
      .getState()
      .edit([
        { edit: 'set_param', node_id: 'a', name: 'items', value: ['a dog'] },
      ])
    await store.getState().settled()
    const status = store.getState().view!.status
    expect(status.g!.freshness).toBe('stale')
    expect(status.g!.outputs!.out).toHaveLength(1)
  })

  test('undo and redo walk edits back and forward, including a removed node and its wires', async () => {
    const { store } = await open()
    store.getState().edit([{ edit: 'remove_node', node_id: 't' }])
    await store.getState().settled()
    expect(store.getState().view!.patch.wires).toHaveLength(0)

    store.getState().undo()
    await store.getState().settled()
    const restored = store.getState().view!.patch
    expect(restored.nodes.map((node) => node.id).sort()).toEqual([
      'a',
      'g',
      't',
    ])
    expect(restored.wires.map((wire) => wire.id).sort()).toEqual(['w1', 'w2'])
    expect(store.getState().confirmed!.patch.wires).toHaveLength(2)

    store.getState().redo()
    await store.getState().settled()
    expect(store.getState().view!.patch.nodes.map((node) => node.id)).toEqual([
      'a',
      'g',
    ])
    expect(store.getState().redoStack).toHaveLength(0)
    expect(store.getState().undoStack).toHaveLength(1)
  })

  test('a new edit clears redo', async () => {
    const { store } = await open()
    store.getState().edit([{ edit: 'set_title', title: 'A' }])
    store.getState().undo()
    expect(store.getState().redoStack).toHaveLength(1)
    store.getState().edit([{ edit: 'set_title', title: 'B' }])
    expect(store.getState().redoStack).toHaveLength(0)
    await store.getState().settled()
    expect(store.getState().confirmed!.patch.title).toBe('B')
  })

  test('two runs can be in flight at once', async () => {
    const host = createLocalHost({ delayMs: 30 })
    host.seed({
      id: 'p3',
      nodes: [
        { id: 'a', op: 'input', params: { items: ['one'] } },
        { id: 'b', op: 'input', params: { items: ['two'] } },
        { id: 'g1', op: 'demo.generate' },
        { id: 'g2', op: 'demo.generate' },
      ],
      wires: [
        { id: 'w1', from: { node: 'a' }, to: { node: 'g1' } },
        { id: 'w2', from: { node: 'b' }, to: { node: 'g2' } },
      ],
    })
    const store = createPatchStore({ send: host.send, pollMs: 5 })
    stores.push(store)
    await store.getState().load('p3')
    const [first, second] = await Promise.all([
      store.getState().run('g1'),
      store.getState().run('g2'),
    ])
    expect(Object.keys(store.getState().running)).toEqual(
      expect.arrayContaining(['g1', 'g2']),
    )
    await Promise.all([
      store.getState().runDone(first!),
      store.getState().runDone(second!),
    ])
    expect(store.getState().lastRun.g1!.state).toBe('done')
    expect(store.getState().lastRun.g2!.state).toBe('done')
  })

  test('sharing a canvas puts it in the node list, and unsharing takes it out', async () => {
    const { store } = await open({
      id: 'p1',
      title: 'Frame it',
      nodes: [
        { id: 'in', op: 'patch.input', params: { name: 'words' } },
        { id: 't', op: 'text.template', params: { template: '[{{in}}]' } },
        { id: 'out', op: 'patch.output', params: { name: 'framed' } },
      ],
      wires: [
        {
          id: 'w1',
          from: { node: 'in', port: 'out' },
          to: { node: 't', port: 'in' },
        },
        {
          id: 'w2',
          from: { node: 't', port: 'out' },
          to: { node: 'out', port: 'in' },
        },
      ],
    })
    await store.getState().loadCatalog()
    const listed = () =>
      store.getState().catalog.find((spec) => spec.id === 'patch:p1')
    expect(listed()).toBeUndefined()

    await store.getState().share(true)
    expect(store.getState().error).toBeUndefined()
    expect(store.getState().view?.published).toBe(true)
    expect(listed()?.title).toBe('Frame it')
    expect(listed()?.inputs.map((port) => port.name)).toEqual(['words'])
    expect(listed()?.outputs.map((port) => port.name)).toEqual(['framed'])

    await store.getState().share(false)
    expect(store.getState().view?.published).not.toBe(true)
    expect(listed()).toBeUndefined()
  })
})

test('admitted edits drain in order after disposal', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit') await gate.promise
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load(SEED.id)
  store
    .getState()
    .edit([
      { edit: 'set_param', node_id: 'a', name: 'items', value: ['first'] },
    ])
  store
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Second {{in}}',
      },
    ])
  const settled = store.getState().settled()
  store.getState().dispose()
  gate.resolve()
  expect(
    await Promise.race([
      settled.then(() => true),
      Bun.sleep(100).then(() => false),
    ]),
  ).toBe(true)
  const result = await host.send({ action: 'get', patch_id: SEED.id })
  expect(result.result === 'patch' && result.view.revision).toBe(3)
})

test('loading a new view waits for admitted edits and ignores the superseded load', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  host.seed({ ...SEED, id: 'p2' })
  const editGate = Promise.withResolvers<void>()
  const oldLoadStarted = Promise.withResolvers<void>()
  const oldLoadGate = Promise.withResolvers<void>()
  let holdOldLoad = false
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit') await editGate.promise
      if (
        request.action === 'get' &&
        request.patch_id === 'p1' &&
        holdOldLoad
      ) {
        oldLoadStarted.resolve()
        await oldLoadGate.promise
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store
    .getState()
    .edit([
      { edit: 'set_param', node_id: 'a', name: 'items', value: ['first'] },
    ])
  store
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Second {{in}}',
      },
    ])
  const run = store.getState().run('a')
  const share = store.getState().share(true)
  holdOldLoad = true
  const reopen = store.getState().load('p1')
  editGate.resolve()
  await oldLoadStarted.promise
  await store.getState().load('p2')
  oldLoadGate.resolve()
  await Promise.all([reopen, run, share])
  expect(store.getState().view?.patch.id).toBe('p2')
  expect(
    host.requests.filter(
      ({ action }) => action === 'run' || action === 'publish',
    ),
  ).toEqual([])
  const old = await host.send({ action: 'get', patch_id: 'p1' })
  expect(old.result === 'patch' && old.view.revision).toBe(3)
})

test('disposing resolves run waiters and ignores a pending poll response', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const polling = Promise.withResolvers<void>()
  const pollGate = Promise.withResolvers<void>()
  const pollReturned = Promise.withResolvers<void>()
  const store = createPatchStore({
    pollMs: 0,
    send: async (request) => {
      const result = await host.send(request)
      if (request.action === 'run_status') {
        polling.resolve()
        await pollGate.promise
        pollReturned.resolve()
      }
      return result
    },
  })
  stores.push(store)
  await store.getState().load(SEED.id)
  const runId = await store.getState().run('t')
  if (!runId) throw new Error('expected a run id')
  const done = store.getState().runDone(runId)
  await polling.promise
  store.getState().dispose()
  expect(await Promise.race([done.then(() => true), Bun.sleep(250).then(() => false)])).toBe(true)
  pollGate.resolve()
  await pollReturned.promise
  await store.getState().load(SEED.id)
  expect(store.getState().runs).toEqual({})
  expect(store.getState().lastRun).toEqual({})
})

test('a new store waits for the closed canvas, scoped to its patch and transport', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  host.seed({ ...SEED, id: 'p2' })
  const gate = Promise.withResolvers<void>()
  const send = async (request: PatchRequest) => {
    if (request.action === 'edit') await gate.promise
    return host.send(request)
  }
  const outgoing = createPatchStore({ send })
  const reopened = createPatchStore({ send })
  const otherPatch = createPatchStore({ send })
  const otherAuthority = createPatchStore({
    send: (request) => host.send(request),
  })
  stores.push(outgoing, reopened, otherPatch, otherAuthority)
  await outgoing.getState().load('p1')
  outgoing
    .getState()
    .edit([
      { edit: 'set_param', node_id: 'a', name: 'items', value: ['first'] },
    ])
  outgoing
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Second {{in}}',
      },
    ])
  outgoing.getState().dispose()
  const opening = reopened.getState().load('p1')
  try {
    await Promise.all([
      otherPatch.getState().load('p2'),
      otherAuthority.getState().load('p1'),
    ])
    expect(otherPatch.getState().view?.patch.id).toBe('p2')
    expect(otherAuthority.getState().view?.revision).toBe(1)
    expect(reopened.getState().loading).toBe(true)
    expect(reopened.getState().view).toBeUndefined()
  } finally {
    gate.resolve()
    await opening
  }
  expect(reopened.getState().view?.revision).toBe(3)
  expect(reopened.getState().error).toBeUndefined()
})

test('a remount waiting on a failed save displays the refusal and reads the actual revision', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  const send = async (request: PatchRequest): Promise<PatchResponse> => {
    if (request.action !== 'edit') return host.send(request)
    await gate.promise
    return { result: 'refused', code: 'not_allowed', message: 'Save refused' }
  }
  const outgoing = createPatchStore({ send })
  const reopened = createPatchStore({ send })
  stores.push(outgoing, reopened)
  await outgoing.getState().load('p1')
  outgoing
    .getState()
    .edit([
      { edit: 'set_param', node_id: 'a', name: 'items', value: ['unsaved'] },
    ])
  outgoing.getState().dispose()
  const opening = reopened.getState().load('p1')
  await Promise.resolve()
  gate.resolve()
  await opening
  expect(reopened.getState().view?.revision).toBe(1)
  expect(reopened.getState().error).toBe('Save refused')
})

test('late reopen reports a refused save once and isolates other canvases and transports', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  host.seed({ ...SEED, id: 'p2' })
  const send = async (request: PatchRequest): Promise<PatchResponse> =>
    request.action === 'edit'
      ? { result: 'refused', code: 'not_allowed', message: 'private diagnostic' }
      : host.send(request)
  const outgoing = createPatchStore({ send })
  const reopened = createPatchStore({ send })
  const other = createPatchStore({ send })
  const unrelated = createPatchStore({ send: host.send })
  stores.push(outgoing, reopened, other, unrelated)
  await outgoing.getState().load('p1')
  outgoing.getState().edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: [] }])
  outgoing.getState().dispose()
  await outgoing.getState().settled()
  await Promise.all([other.getState().load('p2'), unrelated.getState().load('p1')])
  expect(other.getState().error).toBeUndefined()
  expect(unrelated.getState().error).toBeUndefined()
  await reopened.getState().load('p1')
  expect(reopened.getState().error).toBe('Some canvas edits were not saved. The saved canvas is shown.')
  expect(reopened.getState().view?.revision).toBe(1)
  reopened.getState().clearError()
  await reopened.getState().load('p1')
  expect(reopened.getState().error).toBeUndefined()
})

test('a refused batch blocks queued run and share even when a later edit saves', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  let count = 0
  const store = createPatchStore({
    send: async (request): Promise<PatchResponse> => {
      if (request.action === 'edit' && ++count === 2) {
        await gate.promise
        return { result: 'refused', code: 'not_allowed', message: 'Save refused' }
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store.getState().edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: ['saved'] }])
  await store.getState().settled()
  store.getState().edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: ['refused'] }])
  store.getState().edit([{ edit: 'set_param', node_id: 't', name: 'template', value: 'Saved {{in}}' }])
  const run = store.getState().run('t')
  const share = store.getState().share(true)
  gate.resolve()
  await Promise.all([run, share])
  expect(host.requests.some(({ action }) => action === 'run' || action === 'publish')).toBe(false)
  expect(store.getState().view?.revision).toBe(3)
  expect(store.getState().undoStack).toHaveLength(1)
  expect(store.getState().redoStack).toEqual([])
  store.getState().clearError()
  await store.getState().share(true)
  expect(host.requests.some(({ action }) => action === 'publish')).toBe(true)
})

test('catalog resets on canvas switch and ignores the prior opening reply', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  host.seed({ ...SEED, id: 'p2' })
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  let hold = false
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'catalog' && hold) {
        started.resolve()
        await gate.promise
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  await store.getState().loadCatalog()
  expect(store.getState().catalog.length).toBeGreaterThan(0)
  hold = true
  const oldCatalog = store.getState().loadCatalog()
  await started.promise
  await store.getState().load('p2')
  expect(store.getState().catalog).toEqual([])
  gate.resolve()
  await oldCatalog
  expect(store.getState().view?.patch.id).toBe('p2')
  expect(store.getState().catalog).toEqual([])
  hold = false
  await store.getState().loadCatalog()
  expect(store.getState().catalog.length).toBeGreaterThan(0)
})

test('a refused forward edit never sends an Undo over a competing writer', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  let first = true
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit' && first) {
        first = false
        await gate.promise
        return {
          result: 'refused',
          code: 'not_allowed',
          message: 'Save refused',
        }
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store.getState().edit([{ edit: 'set_title', title: 'Refused' }])
  store.getState().undo()
  await host.send({
    action: 'edit',
    patch_id: 'p1',
    edits: [{ edit: 'set_title', title: 'Independently saved' }],
  })
  gate.resolve()
  await store.getState().settled()
  const latest = await host.send({ action: 'get', patch_id: 'p1' })
  expect(latest.result === 'patch' && latest.view.patch.title).toBe(
    'Independently saved',
  )
  expect(
    host.requests.filter((request) => request.action === 'edit'),
  ).toHaveLength(1)
})

test('a declined Undo drops queued Redo but drains an unrelated edit after disposal', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  let count = 0
  const send = async (request: PatchRequest): Promise<PatchResponse> => {
    if (request.action === 'edit' && ++count === 2) {
      await gate.promise
      return { result: 'refused', code: 'not_allowed', message: 'Undo refused' }
    }
    return host.send(request)
  }
  const store = createPatchStore({ send })
  const reopened = createPatchStore({ send })
  stores.push(store, reopened)
  await store.getState().load('p1')
  store.getState().edit([{ edit: 'set_title', title: 'Saved' }])
  await store.getState().settled()
  store.getState().undo()
  store.getState().redo()
  store
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Independent {{in}}',
      },
    ])
  store.getState().dispose()
  const opening = reopened.getState().load('p1')
  expect(reopened.getState().loading).toBe(true)
  gate.resolve()
  await opening
  expect(reopened.getState().view?.revision).toBe(3)
  expect(reopened.getState().error).toBe('Undo refused')
  expect(count).toBe(3)
  expect(store.getState().confirmed?.patch.title).toBe('Saved')
  expect(
    store.getState().confirmed?.patch.nodes.find(({ id }) => id === 't')?.params
      ?.template,
  ).toBe('Independent {{in}}')
  expect(store.getState().redoStack).toEqual([])
})

test('Undo refreshes a competing head without replaying its inverse', async () => {
  const { host, store } = await open()
  store.getState().edit([{ edit: 'set_title', title: 'Saved' }])
  await store.getState().settled()
  await host.send({
    action: 'edit',
    patch_id: 'p1',
    edits: [{ edit: 'set_title', title: 'Competing head' }],
  })
  store.getState().undo()
  await store.getState().settled()
  expect(store.getState().confirmed?.patch.title).toBe('Competing head')
  expect(store.getState().confirmed?.revision).toBe(3)
  expect(store.getState().error).toContain('history step was not applied')
  expect(
    host.requests.filter((request) => request.action === 'edit'),
  ).toHaveLength(3)
})

test('queued successful edit, Undo and Redo settle in order', async () => {
  const { host, store } = await open()
  store.getState().edit([{ edit: 'set_title', title: 'Saved' }])
  store.getState().undo()
  store.getState().redo()
  await store.getState().settled()
  expect(store.getState().confirmed?.patch.title).toBe('Saved')
  expect(store.getState().confirmed?.revision).toBe(4)
  expect(
    host.requests.flatMap((request) =>
      request.action === 'edit' ? [request.base_revision] : [],
    ),
  ).toEqual([1, 2, 3])
})

test('a stale forward edit with queued Undo cannot overwrite another writer or report success', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  let first = true
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit' && first) {
        first = false
        await gate.promise
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store.getState().edit([{ edit: 'set_title', title: 'Undone draft' }])
  store.getState().undo()
  store
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 't',
        name: 'template',
        value: 'Independent {{in}}',
      },
    ])
  const run = store.getState().run('t')
  const share = store.getState().share(true)
  const save = store
    .getState()
    .waitForSave()
    .then(
      () => 'success',
      (error: unknown) => String(error),
    )
  await host.send({
    action: 'edit',
    patch_id: 'p1',
    edits: [{ edit: 'set_title', title: 'Competing title' }],
  })
  gate.resolve()
  await Promise.all([run, share])
  expect(await save).toContain('history step was not applied')
  expect(store.getState().error).toContain('history step was not applied')
  expect(
    host.requests.some(
      ({ action }) => action === 'run' || action === 'publish',
    ),
  ).toBe(false)
  const latest = await host.send({ action: 'get', patch_id: 'p1' })
  expect(latest.result === 'patch' && latest.view.patch.title).toBe(
    'Competing title',
  )
  expect(
    latest.result === 'patch' &&
      latest.view.patch.nodes.find(({ id }) => id === 't')?.params?.template,
  ).toBe('Independent {{in}}')
})

test('a delayed kickoff settlement does not promote output across an optimistic input edit', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const kickoff = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const editGate = Promise.withResolvers<void>()
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit') await editGate.promise
      const reply = await host.send(request)
      if (request.action === 'run' && reply.result === 'run') {
        let result = reply
        while (!result.run.done) {
          await Bun.sleep(1)
          const poll = await host.send({ action: 'run_status', run_id: result.run.run_id })
          if (poll.result !== 'run') throw new Error('expected run')
          result = poll
        }
        kickoff.resolve()
        await release.promise
        return result
      }
      return reply
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  const run = store.getState().run('t')
  await kickoff.promise
  store.getState().edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: ['new'] }])
  release.resolve()
  await run
  try {
    expect(store.getState().view?.status.t?.freshness).not.toBe('current')
    expect(store.getState().confirmed?.status.t?.freshness).not.toBe('current')
    expect(store.getState().lastRun.t).toBeUndefined()
  } finally {
    editGate.resolve()
    await store.getState().settled()
  }
})

for (const delivery of ['run_status', 'cancel'] as const) {
  test(`a delayed ${delivery} settlement cannot replace an acknowledged edit when refresh fails`, async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SEED)
    const received = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    let failRefresh = false
    const store = createPatchStore({
      pollMs: delivery === 'cancel' ? 60_000 : 0,
      send: async (request) => {
        if (request.action === 'get' && failRefresh) throw new Error('Refresh failed')
        if (request.action === delivery) {
          for (;;) {
            const response = await host.send({ action: 'run_status', run_id: request.run_id })
            if (response.result === 'run' && response.run.done) {
              received.resolve()
              await release.promise
              return response
            }
            await Bun.sleep(1)
          }
        }
        return host.send(request)
      },
    })
    stores.push(store)
    await store.getState().load('p1')
    const runId = await store.getState().run('t')
    if (!runId) throw new Error('Expected a run')
    const done = store.getState().runDone(runId)
    const cancel = delivery === 'cancel' ? store.getState().cancel('t') : undefined
    await received.promise
    store.getState().edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: ['new'] }])
    await store.getState().settled()
    failRefresh = true
    release.resolve()
    await Promise.all([done, cancel])
    expect(store.getState().confirmed?.revision).toBe(2)
    expect(store.getState().view?.status.t?.freshness).not.toBe('current')
    expect(store.getState().lastRun.t).toBeUndefined()
    expect(store.getState().running).toEqual({})
    expect(store.getState().error).toBe('Refresh failed')
  })
}

for (const remote of [
  'same field',
  'removed owner',
  'unrelated title',
] as const) {
  test(`an items replacement only rebases over an unchanged owner field: ${remote}`, async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SEED)
    const gate = Promise.withResolvers<void>()
    const store = createPatchStore({
      send: async (request) => {
        if (request.action === 'edit') await gate.promise
        return host.send(request)
      },
    })
    stores.push(store)
    await store.getState().load('p1')
    store
      .getState()
      .edit([
        {
          edit: 'set_param',
          node_id: 'a',
          name: 'items',
          value: ['replacement'],
        },
      ])
    const competing: PatchRequest = {
      action: 'edit',
      patch_id: 'p1',
      edits:
        remote === 'same field'
          ? [
              {
                edit: 'set_param',
                node_id: 'a',
                name: 'items',
                value: ['remote'],
              },
            ]
          : remote === 'removed owner'
            ? [{ edit: 'remove_node', node_id: 'a' }]
            : [{ edit: 'set_title', title: 'Remote title' }],
    }
    await host.send(competing)
    const outcome = store
      .getState()
      .waitForSave()
      .then(
        () => 'saved',
        (error: unknown) => String(error),
      )
    gate.resolve()
    const result = await outcome
    const view = store.getState().confirmed
    const items = view?.patch.nodes.find(({ id }) => id === 'a')?.params?.items
    if (remote === 'unrelated title') {
      expect(result).toBe('saved')
      expect(view?.patch.title).toBe('Remote title')
      expect(items).toEqual(['replacement'])
    } else {
      expect(result).toContain('Items changed')
      expect(items).toEqual(remote === 'same field' ? ['remote'] : undefined)
      expect(view?.revision).toBe(2)
      expect(
        host.requests.filter(({ action }) => action === 'edit'),
      ).toHaveLength(2)
    }
  })
}

test('an items replacement depending on a refused queue entry is never dispatched', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  let sent = 0
  const store = createPatchStore({
    send: async (request): Promise<PatchResponse> => {
      if (request.action === 'edit' && ++sent === 1) {
        await gate.promise
        return {
          result: 'refused',
          code: 'not_allowed',
          message: 'Save refused',
        }
      }
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store
    .getState()
    .edit([{ edit: 'set_param', node_id: 'a', name: 'items', value: ['held'] }])
  store
    .getState()
    .edit([
      { edit: 'set_param', node_id: 'a', name: 'items', value: ['dependent'] },
    ])
  store.getState().edit([{ edit: 'set_title', title: 'Independent' }])
  gate.resolve()
  await store.getState().settled()
  expect(sent).toBe(2)
  expect(store.getState().confirmed?.patch.title).toBe('Independent')
  expect(
    store.getState().confirmed?.patch.nodes.find(({ id }) => id === 'a')?.params
      ?.items,
  ).toEqual(['a cat'])
})

test('an items replacement checks its preimage after an earlier unrelated edit rebases', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const gate = Promise.withResolvers<void>()
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'edit') await gate.promise
      return host.send(request)
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  store.getState().edit([{ edit: 'set_title', title: 'Local title' }])
  store
    .getState()
    .edit([
      {
        edit: 'set_param',
        node_id: 'a',
        name: 'items',
        value: ['local replacement'],
      },
    ])
  await host.send({
    action: 'edit',
    patch_id: 'p1',
    edits: [
      {
        edit: 'set_param',
        node_id: 'a',
        name: 'items',
        value: ['competing items'],
      },
    ],
  })
  const outcome = store
    .getState()
    .waitForSave()
    .then(
      () => 'saved',
      (error: unknown) => String(error),
    )
  gate.resolve()
  expect(await outcome).toContain('Items changed')
  expect(store.getState().confirmed?.patch.title).toBe('Local title')
  expect(
    store.getState().confirmed?.patch.nodes.find(({ id }) => id === 'a')?.params
      ?.items,
  ).toEqual(['competing items'])
  expect(store.getState().confirmed?.revision).toBe(3)
})

for (const scenario of [
  'lost',
  'retained',
  'read failed',
  'cancel',
  'reload',
  'pending edit',
] as const) {
  test(`unknown_run reconciles streamed output: ${scenario}`, async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SEED)
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const save = Promise.withResolvers<void>()
    const prior = {
      freshness: 'stale' as const,
      outputs: {
        out: [
          {
            kind: 'text/plain',
            body: { at: 'inline' as const, value: 'prior' },
          },
        ],
      },
    }
    const streamed = {
      freshness: 'current' as const,
      key: 'same',
      outputs: {
        out: [
          {
            kind: 'text/plain',
            body: { at: 'inline' as const, value: 'streamed' },
          },
        ],
      },
    }
    const retained = { ...streamed, outputs: prior.outputs }
    const lost = {
      result: 'refused',
      code: 'unknown_run',
      message: 'Run unavailable',
    } as const
    let reads = 0
    const store = createPatchStore({
      pollMs: 0,
      send: async (request): Promise<PatchResponse> => {
        if (request.action === 'get') {
          reads++
          if (reads > 1 && scenario === 'read failed')
            throw new Error('Read failed')
          const found = await host.send(request)
          if (found.result !== 'patch') return found
          return {
            ...found,
            view: {
              ...found.view,
              status: {
                ...found.view.status,
                t: reads > 1 && scenario === 'retained' ? retained : prior,
              },
            },
          }
        }
        if (request.action === 'run')
          return {
            result: 'run',
            run: {
              run_id: 'test-run',
              patch_id: 'p1',
              done: false,
              last_seq: 2,
              events: [
                {
                  seq: 1,
                  node_id: 't',
                  phase: 'done',
                  settled: {
                    node_id: 't',
                    state: 'done',
                    key: streamed.key,
                    outputs: streamed.outputs,
                    elapsed_ms: 0,
                  },
                },
                { seq: 2, node_id: 'g', phase: 'started' },
              ],
            },
          }
        if (request.action === 'edit') await save.promise
        if (request.action === 'cancel') return lost
        if (request.action === 'run_status') {
          entered.resolve()
          await release.promise
          return lost
        }
        return host.send(request)
      },
    })
    stores.push(store)
    await store.getState().load('p1')
    const runId = await store.getState().run('g')
    const done = store.getState().runDone(runId!)
    await entered.promise
    expect(store.getState().view?.status.t).toEqual(streamed)
    if (scenario === 'pending edit')
      store.getState().edit([{ edit: 'set_title', title: 'Pending' }])
    if (scenario === 'cancel') await store.getState().cancel('g')
    if (scenario === 'reload') await store.getState().load('p1')
    release.resolve()
    await done
    await Bun.sleep(0)
    expect(reads).toBe(scenario === 'pending edit' ? 1 : 2)
    expect(store.getState().view?.status.t).toEqual(
      scenario === 'retained' ? retained : prior,
    )
    expect(store.getState().lastRun.t).toBeUndefined()
    expect(store.getState().running).toEqual({})
    expect(store.getState().runs).toEqual({})
    expect(store.getState().error).toBe(
      scenario === 'reload' ? undefined : lost.message,
    )
    save.resolve()
    await store.getState().settled()
  })
}

for (const failure of [
  'transient',
  'timeout',
  'permission',
  'invalid',
  'cancelled poll',
] as const) {
  test(`poll retry is scoped to a live cursor: ${failure}`, async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SEED)
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const cursors: Array<number | undefined> = []
    let kickoffs = 0
    const store = createPatchStore({
      pollMs: 0,
      send: async (request): Promise<PatchResponse> => {
        const run = {
          result: 'run',
          run: {
            run_id: 'r',
            patch_id: 'p1',
            last_seq: 7,
            events: [],
            done: request.action === 'cancel',
          },
        } as const
        if (request.action === 'run') {
          kickoffs++
          return { ...run, run: { ...run.run, events: [] } }
        }
        if (request.action === 'cancel')
          return { ...run, run: { ...run.run, events: [] } }
        if (request.action === 'run_status') {
          cursors.push(request.after_seq)
          entered.resolve()
          if (failure === 'cancelled poll') await release.promise
          if (failure === 'invalid')
            return { result: 'deleted', patch_id: 'p1' }
          if (failure === 'timeout')
            throw new TheoremTimeoutError('Request timed out')
          throw new TheoremError({
            statusCode: failure === 'permission' ? 403 : 503,
          })
        }
        return host.send(request)
      },
    })
    stores.push(store)
    await store.getState().load('p1')
    const runId = await store.getState().run('t')
    const done = store.getState().runDone(runId!)
    await entered.promise
    if (failure === 'cancelled poll') await store.getState().cancel('t')
    release.resolve()
    await done
    await Bun.sleep(0)
    expect(kickoffs).toBe(1)
    expect(cursors).toEqual(
      failure === 'transient' || failure === 'timeout' ? [7, 7] : [7],
    )
    expect(store.getState().error === undefined).toBe(
      failure === 'cancelled poll',
    )
  })
}

test('a completed readback replaces same-key streamed output and clears its lastRun', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  let reads = 0
  const output = (value: string) => ({
    out: [{ kind: 'text/plain', body: { at: 'inline' as const, value } }],
  })
  const store = createPatchStore({
    send: async (request) => {
      if (request.action === 'run')
        return {
          result: 'run',
          run: {
            run_id: 'r',
            patch_id: 'p1',
            done: true,
            last_seq: 1,
            events: [
              {
                seq: 1,
                node_id: 't',
                phase: 'done',
                settled: {
                  node_id: 't',
                  state: 'done',
                  key: 'same',
                  outputs: output('stream'),
                  elapsed_ms: 0,
                },
              },
            ],
          },
        }
      const result = await host.send(request)
      if (
        request.action !== 'get' ||
        result.result !== 'patch' ||
        ++reads === 1
      )
        return result
      return {
        ...result,
        view: {
          ...result.view,
          status: {
            ...result.view.status,
            t: { freshness: 'current', key: 'same', outputs: output('saved') },
          },
        },
      }
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  await store.getState().run('t')
  expect(store.getState().view?.status.t?.outputs).toEqual(output('saved'))
  expect(store.getState().lastRun.t).toBeUndefined()
})

test('an unknown-run readback cannot roll back a newer settlement', async () => {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  const waiting = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const output = (value: string) => ({
    out: [{ kind: 'text/plain', body: { at: 'inline' as const, value } }],
  })
  let kickoffs = 0
  let reads = 0
  const store = createPatchStore({
    pollMs: 0,
    send: async (request) => {
      if (request.action === 'run') {
        const newer = ++kickoffs === 2
        return {
          result: 'run',
          run: {
            run_id: newer ? 'new' : 'old',
            patch_id: 'p1',
            done: newer,
            last_seq: 1,
            events: [
              {
                seq: 1,
                node_id: 't',
                phase: 'done',
                settled: {
                  node_id: 't',
                  state: 'done',
                  key: newer ? 'new' : 'old',
                  outputs: output(newer ? 'new' : 'old'),
                  elapsed_ms: 0,
                },
              },
            ],
          },
        }
      }
      if (request.action === 'run_status')
        return {
          result: 'refused',
          code: 'unknown_run',
          message: 'Run unavailable',
        }
      const result = await host.send(request)
      if (request.action !== 'get' || result.result !== 'patch') return result
      if (++reads === 2) {
        waiting.resolve()
        await release.promise
        return result
      }
      if (reads === 3)
        return {
          ...result,
          view: {
            ...result.view,
            status: {
              ...result.view.status,
              t: { freshness: 'current', key: 'new', outputs: output('new') },
            },
          },
        }
      return result
    },
  })
  stores.push(store)
  await store.getState().load('p1')
  const old = await store.getState().run('t')
  const done = store.getState().runDone(old!)
  await waiting.promise
  await store.getState().run('t')
  release.resolve()
  await done
  expect(store.getState().view?.status.t?.outputs).toEqual(output('new'))
  expect(store.getState().lastRun.t?.key).toBe('new')
})

for (const source of ['readback', 'write'] as const) {
  test(`only authoritative readback confirms overlapping streamed output: ${source}`, async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SEED)
    const waiting = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const saved = { freshness: 'current' as const, key: 'shared', outputs: {} }
    let reads = 0
    const store = createPatchStore({
      pollMs: 0,
      send: async (request): Promise<PatchResponse> => {
        if (request.action === 'run') {
          const first =
            request.target?.target === 'node' && request.target.node_id === 'a'
          return {
            result: 'run',
            run: {
              run_id: first ? 'a' : 'b',
              patch_id: 'p1',
              done: !first,
              last_seq: first ? 1 : 0,
              events: first
                ? [
                    {
                      seq: 1,
                      node_id: 'a',
                      phase: 'done',
                      settled: {
                        node_id: 'a',
                        state: 'done',
                        key: saved.key,
                        outputs: saved.outputs,
                        elapsed_ms: 0,
                      },
                    },
                  ]
                : [],
            },
          }
        }
        if (request.action === 'run_status') {
          waiting.resolve()
          await release.promise
          return { result: 'refused', code: 'unknown_run', message: 'Gone' }
        }
        if (
          request.action === 'get' &&
          ++reads > (source === 'readback' ? 2 : 1)
        )
          throw new Error('Readback failed')
        const response = await host.send(request)
        if (
          response.result === 'patch' &&
          (request.action === 'edit' || reads === 2)
        )
          return {
            ...response,
            view: {
              ...response.view,
              status: { ...response.view.status, a: saved },
            },
          }
        return response
      },
    })
    stores.push(store)
    await store.getState().load('p1')
    const runId = await store.getState().run('a')
    const done = store.getState().runDone(runId!)
    await waiting.promise
    if (source === 'readback') await store.getState().run('t')
    else {
      store.getState().edit([{ edit: 'set_title', title: 'Unrelated edit' }])
      await store.getState().settled()
    }
    expect(store.getState().confirmed?.status.a).toEqual(saved)
    release.resolve()
    await done
    expect(store.getState().view?.status.a?.freshness).toBe(
      source === 'readback' ? 'current' : 'empty',
    )
    expect(store.getState().error).toBe('Gone')
  })
}
