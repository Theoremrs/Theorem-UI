import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  ASSET,
  installMediaFake,
  problem,
  settledStream,
} from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext, usePatch } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Item, Patch, PendingProgramRun } from '@/lib/patch/types'
import { CanvasActionsContext } from './canvas-actions'
import { NodeProgramApproval } from './node-program-approval'
import { ProgramRunFollowers } from './program-run-follower'
import { START_DEADLINE } from './start-program-run'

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
  window.sessionStorage.clear()
})

/** An approval button that is on offer and past its visible settle wait. */
const ready = (button: HTMLButtonElement | undefined) =>
  button && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
    ? button
    : undefined

const PATCH: Patch = {
  id: 'p-inline',
  title: 'Inline Media',
  nodes: [
    { id: 'src', op: 'input', params: { items: ['A sunset over hills'] } },
    { id: 'gen', op: 'demo.generate' },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'src', port: 'out' },
      to: { node: 'gen', port: 'prompt' },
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

const AWAITING_PENDING: PendingProgramRun = {
  kind: 'program_run',
  partId: null,
  nodeId: 'graph-node-1',
  programId: 'prog-content-1',
  name: 'Generate image',
  state: 'awaiting_approval',
  proposalId: 'prop-1',
  runId: null,
  outputs: [],
  effects: [
    {
      nodeId: 'generate',
      operation: 'theorem.media.image_generate',
      modelId: 'google/gemini-2.5-flash-image',
      endpointHost: 'openrouter.ai',
      outputCount: 1,
      inputs: [],
      maxCostMicroUsd: 40_000,
      billable: true,
    },
  ],
}

const FINISHED_RESULT = {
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

async function mountApproval(pending: PendingProgramRun) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(PATCH)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load('p-inline')
  store.getState().setPendingProgram('gen', pending)

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = await render(
    <QueryClientProvider client={client}>
      <PatchStoreContext.Provider value={store}>
        <ProgramRunFollowers />
        <NodeProgramApproval patchNodeId="gen" pending={pending} />
      </PatchStoreContext.Provider>
    </QueryClientProvider>,
  )
  return { host, store, ...view }
}

describe('MG-P0-03: NodeProgramApproval inline canvas execution', () => {
  test('shows EffectQuotes, approves inline, follows events, and adopts output onto patch node', async () => {
    fake = installMediaFake({
      routes: {
        'POST /api/environment/v1/program-approvals': () => ({
          approval_receipt_id: 'receipt-1',
          proposal_id: 'prop-1',
        }),
        'POST /api/environment/v1/program-runs': () => ({
          run_id: 'run-101',
        }),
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
        run_result: () => FINISHED_RESULT,
      },
    })

    const { container, host, store } = await mountApproval(AWAITING_PENDING)

    // EffectQuotes rendered inline with model, host, and cost
    expect(container.textContent).toContain('google/gemini-2.5-flash-image')
    expect(container.textContent).toContain('openrouter.ai')
    expect(container.textContent).toContain('$0.04')

    const approveBtn = await waitFor(() =>
      ready(buttonNamed(container, 'Approve and run')),
    )
    await click(approveBtn)

    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )

    expect(
      fake.at('POST', '/api/environment/v1/program-approvals'),
    ).toHaveLength(1)
    expect(fake.at('POST', '/api/environment/v1/program-runs')).toHaveLength(1)
    expect(
      host.requests.some(
        (req) =>
          req.action === 'adopt_program_run' &&
          req.node_id === 'gen' &&
          req.program_run_id === 'run-101',
      ),
    ).toBe(true)
    expect(store.getState().pendingPrograms.gen).toBeUndefined()
  })

  test('auto-follows started program_run with runId and adopts without asking for approval', async () => {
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
        run_result: () => FINISHED_RESULT,
      },
    })

    const startedPending: PendingProgramRun = {
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-101',
      granted: true,
    }

    const { store } = await mountApproval(startedPending)

    await waitFor(
      () => store.getState().view?.status.gen?.freshness === 'current',
    )
    expect(
      fake.at('POST', '/api/environment/v1/program-approvals'),
    ).toHaveLength(0)
    expect(fake.at('POST', '/api/environment/v1/program-runs')).toHaveLength(0)
  })

  test.each(['failed', 'cancelled'])(
    'a %s run offers Try again beside Dismiss, and Try again lets go of it and asks again',
    async (status) => {
      fake = installMediaFake({
        routes: {
          'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
            settledStream([], { status }),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          run_result: () => ({
            run_id: 'run-bad',
            program_id: 'prog-content-1',
            status,
            outputs: [],
            effects: [],
            settlement: { message: 'The provider refused.' },
          }),
        },
      })
      const { container, host, store } = await mountApproval({
        ...AWAITING_PENDING,
        state: 'started',
        proposalId: null,
        runId: 'run-bad',
      })
      const retry = await waitFor(() => buttonNamed(container, 'Try again'))
      expect(buttonNamed(container, 'Dismiss')).toBeDefined()
      await click(retry)
      await waitFor(() => host.requests.some((r) => r.action === 'run'))
      expect(store.getState().pendingPrograms.gen?.runId).not.toBe('run-bad')
      // The block was not current: a plain run is enough.
      expect(host.requests.find((r) => r.action === 'run')).toMatchObject({ force: 'none' })
    },
  )

  test('Try again on a block whose old picture is still current forces the run, or the engine answers from its cache', async () => {
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'failed' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => ({
          run_id: 'run-bad',
          program_id: 'prog-content-1',
          status: 'failed',
          outputs: [],
          effects: [],
        }),
      },
    })
    const pending: PendingProgramRun = {
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-bad',
    }
    const { container, host, store } = await mountApproval(pending)
    await store.getState().adoptProgramRun('gen', 'run-old')
    expect(store.getState().view?.status.gen?.freshness).toBe('current')
    store.getState().setPendingProgram('gen', pending)
    await click(await waitFor(() => buttonNamed(container, 'Try again')))
    await waitFor(() => host.requests.some((r) => r.action === 'run'))
    expect(host.requests.find((r) => r.action === 'run')).toMatchObject({ force: 'target' })
  })

  test('a refused batch that made some pictures says so and offers to keep them, beside Try again and Dismiss', async () => {
    const asset = (n: number) => `asset:sha256:${String(n).repeat(64)}`
    const output = (n: number) => ({
      name: `out-${n}`,
      nodeId: `edit-${n}`,
      port: 'image',
      kind: 'media_asset',
      value: { assetId: asset(n), mediaType: 'image/png', width: 64, height: 48 },
    })
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'refused' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => ({
          run_id: 'run-partial',
          program_id: 'prog-content-1',
          status: 'refused',
          outputs: [output(1), output(2)],
          effects: [],
          settlement: { message: 'The third edit was refused.' },
        }),
      },
    })
    const kept: Array<{ node: string; items: ReadonlyArray<Item> }> = []
    const effect = (n: number) => ({ ...AWAITING_PENDING.effects[0]!, nodeId: `edit-${n}` })
    const pending: PendingProgramRun = {
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-partial',
      effects: [effect(1), effect(2), effect(3)],
    }
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-inline')
    store.getState().setPendingProgram('gen', pending)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <PatchStoreContext.Provider value={store}>
          <CanvasActionsContext.Provider
            value={{
              addAfter: () => {},
              keep: (node, items) => kept.push({ node, items }),
              putResultAway: () => {},
              showResult: () => {},
              select: () => {},
              runAfter: () => {},
            }}
          >
            <NodeProgramApproval patchNodeId="gen" pending={pending} />
          </CanvasActionsContext.Provider>
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )
    await waitFor(() => container.textContent.includes('2 of 3 pictures were made'))
    // X8a: Try again does not top up the missing one: it makes all three again.
    expect(container.textContent).toContain('Try again makes all 3 pictures again.')
    expect(buttonNamed(container, 'Try again')).toBeDefined()
    expect(buttonNamed(container, 'Dismiss')).toBeDefined()
    await click(buttonNamed(container, 'Keep the 2 pictures')!)
    expect(kept).toHaveLength(1)
    expect(kept[0]!.node).toBe('gen')
    expect(kept[0]!.items.map((item) => item.body)).toEqual([
      { at: 'ref', uri: asset(1) },
      { at: 'ref', uri: asset(2) },
    ])
    // Keeping them does not make the block done.
    expect(store.getState().view?.status.gen?.freshness).not.toBe('current')
  })

  test('Keep the pictures adds them once: a second press does nothing', async () => {
    const asset = (n: number) => `asset:sha256:${String(n).repeat(64)}`
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'refused' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => ({
          run_id: 'run-partial',
          program_id: 'prog-content-1',
          status: 'refused',
          outputs: [1, 2].map((n) => ({
            name: `out-${n}`,
            nodeId: `edit-${n}`,
            port: 'image',
            kind: 'media_asset',
            value: { assetId: asset(n), mediaType: 'image/png', width: 64, height: 48 },
          })),
          effects: [],
        }),
      },
    })
    const kept: Array<ReadonlyArray<Item>> = []
    const pending: PendingProgramRun = {
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-partial',
    }
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-inline')
    store.getState().setPendingProgram('gen', pending)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <PatchStoreContext.Provider value={store}>
          <CanvasActionsContext.Provider
            value={{
              addAfter: () => {},
              keep: (_node, items) => kept.push(items),
              putResultAway: () => {},
              showResult: () => {},
              select: () => {},
              runAfter: () => {},
            }}
          >
            <NodeProgramApproval patchNodeId="gen" pending={pending} />
          </CanvasActionsContext.Provider>
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )
    const keep = await waitFor(() => buttonNamed(container, 'Keep the 2 pictures'))
    await click(keep)
    await click(keep)
    await click(buttonNamed(container, 'Keep the 2 pictures') ?? keep)
    expect(kept).toHaveLength(1)
    // It says they are kept, rather than offering to keep them again.
    expect(container.textContent).toContain('Kept on the canvas')
    expect(buttonNamed(container, 'Keep the 2 pictures')?.disabled ?? true).toBe(true)
  })

  describe('W5: a refusal is said in words, the provider text stays one click away', () => {
    const refused = (settlement: Record<string, string | null>) => {
      fake = installMediaFake({
        routes: {
          'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
            settledStream([], { status: 'refused' }),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          run_result: () => ({
            run_id: 'run-no',
            program_id: 'prog-content-1',
            status: 'refused',
            outputs: [],
            effects: [],
            settlement,
          }),
        },
      })
      return mountApproval({
        ...AWAITING_PENDING,
        state: 'started',
        proposalId: null,
        runId: 'run-no',
      })
    }
    const RAW =
      'refused_by_policy: invalid provider image response: OpenRouter response contained no decodable image payload (finish_reason=content_filter)'

    test('a code with wording shows the sentence first and the raw text only after opening the detail', async () => {
      const { container } = await refused({ code: 'refused_by_policy', message: RAW })
      await waitFor(() => container.textContent.includes('content policy'))
      expect(container.textContent).toContain(
        'The provider would not make this under its content policy.',
      )
      expect(container.textContent).not.toContain('finish_reason=content_filter')
      await click(await waitFor(() => buttonNamed(container, 'Provider detail')))
      await waitFor(() => container.textContent.includes('finish_reason=content_filter'))
    })

    test('the code at the head of the message is enough when the settlement names no code', async () => {
      const { container } = await refused({ code: null, message: RAW })
      await waitFor(() => container.textContent.includes('content policy'))
      expect(container.textContent).not.toContain('finish_reason=content_filter')
    })

    test('a code with no wording keeps showing its message, with no detail to open', async () => {
      const { container } = await refused({ code: 'provider_busy', message: 'The provider is busy.' })
      await waitFor(() => container.textContent.includes('The provider is busy.'))
      expect(buttonNamed(container, 'Provider detail')).toBeUndefined()
    })
  })

  test('X5: a run that cannot be read offers Dismiss beside trying the read again, and Dismiss lets the block go', async () => {
    fake = installMediaFake({
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => problem(404, 'program_run_not_found', 'no such run'),
      },
    })
    const { container, store } = await mountApproval({
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-gone',
    })
    await waitFor(() => container.textContent.includes('Could not check run status'))
    expect(buttonNamed(container, 'Try again')).toBeDefined()
    await click(buttonNamed(container, 'Dismiss')!)
    expect(store.getState().pendingPrograms.gen).toBeUndefined()
  })

  describe('X6: from the press of Approve, Grant or an auto-start until it settles, the block has a run going', () => {
    const slowStart = (answer: () => Response | Record<string, unknown>) => {
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      fake = installMediaFake({
        routes: {
          'POST /api/environment/v1/program-approvals': async () => {
            await held
            return { approval_receipt_id: 'receipt-1', proposal_id: 'prop-1' }
          },
          'POST /api/environment/v1/program-grants': async () => {
            await held
            return { id: 'grant-1' }
          },
          'POST /api/environment/v1/program-runs': () => {
            const out = answer()
            return out
          },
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
          run_result: () => FINISHED_RESULT,
        },
      })
      return release
    }

    test('Approve and run: Run is refused while it starts, and offered again if the start fails', async () => {
      const release = slowStart(
        () => problem(500, 'start_failed', 'The start failed.'),
      )
      const { container, host, store } = await mountApproval(AWAITING_PENDING)
      const { hasRunGoing } = await import('./run-control')
      expect(hasRunGoing(store.getState(), 'gen')).toBe(false)
      await click(await waitFor(() => ready(buttonNamed(container, 'Approve and run'))))
      await waitFor(() => hasRunGoing(store.getState(), 'gen'))
      const before = host.requests.filter((r) => r.action === 'run').length
      expect(await store.getState().run('gen')).toBeUndefined()
      expect(host.requests.filter((r) => r.action === 'run')).toHaveLength(before)
      release()
      await waitFor(() => container.textContent.includes('The start failed.'))
      expect(hasRunGoing(store.getState(), 'gen')).toBe(false)
    })

    test('Grant & start: the grant being issued already counts as a run going', async () => {
      const release = slowStart(() => ({ run_id: 'run-101' }))
      const { container, store } = await mountApproval(AWAITING_PENDING)
      const { hasRunGoing } = await import('./run-control')
      await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
      await click(await waitFor(() => ready(buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start'))))
      await waitFor(() => hasRunGoing(store.getState(), 'gen'))
      release()
      await waitFor(() => store.getState().pendingPrograms.gen?.runId === 'run-101' || store.getState().pendingPrograms.gen === undefined)
    })
  })

  describe('W2: approving and granting wait for what is drawn to settle, as everywhere else', () => {
    const approvals = () =>
      fake!.at('POST', '/api/environment/v1/program-approvals')
    const grants = () => fake!.at('POST', '/api/environment/v1/program-grants')
    const quoted = () => {
      fake = installMediaFake({
        routes: {
          'POST /api/environment/v1/program-approvals': () => ({
            approval_receipt_id: 'receipt-1',
            proposal_id: 'prop-1',
          }),
          'POST /api/environment/v1/program-grants': () => ({ id: 'grant-1' }),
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
          run_result: () => FINISHED_RESULT,
        },
      })
    }
    /** The card as the canvas draws it: always from what the store holds now. */
    function Live() {
      const pending = usePatch((state) => state.pendingPrograms.gen)
      return (
        <>
          <ProgramRunFollowers />
          {pending && <NodeProgramApproval patchNodeId="gen" pending={pending} />}
        </>
      )
    }
    const mountLive = async (pending: PendingProgramRun) => {
      const host = createLocalHost({ delayMs: 0 })
      host.seed(PATCH)
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-inline')
      store.getState().setPendingProgram('gen', pending)
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const view = await render(
        <QueryClientProvider client={client}>
          <PatchStoreContext.Provider value={store}>
            <Live />
          </PatchStoreContext.Provider>
        </QueryClientProvider>,
      )
      return { store, ...view }
    }
    const drawn = (container: Element) =>
      waitFor(() => container.textContent.includes('A sunset over hills'))

    test('Approve and run is held until the quote has stayed drawn, a press before that does nothing', async () => {
      quoted()
      const { container } = await mountLive(AWAITING_PENDING)
      await drawn(container)
      const approve = buttonNamed(container, 'Approve and run')!
      expect(approve.getAttribute('aria-disabled')).toBe('true')
      await click(approve)
      expect(approvals()).toHaveLength(0)
      await waitFor(() => ready(buttonNamed(container, 'Approve and run')))
      await click(buttonNamed(container, 'Approve and run')!)
      await waitFor(() => approvals().length === 1)
    })

    test('a new quote re-arms the wait, and Dismiss works at once throughout', async () => {
      quoted()
      const { container, store } = await mountLive(AWAITING_PENDING)
      await drawn(container)
      await waitFor(() => ready(buttonNamed(container, 'Approve and run')))
      store.getState().setPendingProgram('gen', {
        ...AWAITING_PENDING,
        effects: [{ ...AWAITING_PENDING.effects[0]!, maxCostMicroUsd: 90_000 }],
      })
      await waitFor(() => container.textContent.includes('$0.09'))
      const again = buttonNamed(container, 'Approve and run')!
      expect(again.getAttribute('aria-disabled')).toBe('true')
      await click(again)
      expect(approvals()).toHaveLength(0)
      await click(buttonNamed(container, 'Dismiss')!)
      expect(store.getState().pendingPrograms.gen).toBeUndefined()
    })

    test('Grant & start is held the same way, and its cost and runs are what it settles on', async () => {
      quoted()
      const { container } = await mountLive(AWAITING_PENDING)
      await drawn(container)
      await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
      const grant = await waitFor(() =>
        buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start'),
      )
      expect(grant.getAttribute('aria-disabled')).toBe('true')
      await click(grant)
      expect(grants()).toHaveLength(0)
      await waitFor(() =>
        ready(buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start')),
      )
      await click(buttonNamed(document.body, 'Grant 5 runs & start')!)
      await waitFor(() => grants().length === 1)
    })

    test('W3: a grant that never answers is said plainly after the deadline, and Run and Approve are on offer again', async () => {
      const kept = START_DEADLINE.ms
      START_DEADLINE.ms = 40
      try {
        fake = installMediaFake({
          routes: {
            'POST /api/environment/v1/program-grants': () => new Promise(() => {}),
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
        const { container, store } = await mountLive(AWAITING_PENDING)
        const { hasRunGoing } = await import('./run-control')
        await drawn(container)
        await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
        await click(
          await waitFor(() =>
            ready(buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start')),
          ),
        )
        await waitFor(() => hasRunGoing(store.getState(), 'gen'))
        await waitFor(() => container.textContent.includes('grant was not confirmed'))
        expect(hasRunGoing(store.getState(), 'gen')).toBe(false)
        expect(buttonNamed(container, 'Approve and run')).toBeDefined()
      } finally {
        START_DEADLINE.ms = kept
      }
    })

    test('X4: if the canvas is switched while the grant is being issued, the start is not sent and attaches to nothing', async () => {
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      fake = installMediaFake({
        routes: {
          'POST /api/environment/v1/program-approvals': () => ({
            approval_receipt_id: 'receipt-1',
            proposal_id: 'prop-1',
          }),
          'POST /api/environment/v1/program-grants': async () => {
            await held
            return { grant_id: 'grant-1' }
          },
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
      const { container, store } = await mountLive(AWAITING_PENDING)
      await drawn(container)
      await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
      await click(
        await waitFor(() =>
          ready(buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start')),
        ),
      )
      await waitFor(() => fake!.at('POST', '/api/environment/v1/program-grants').length === 1)
      // A duplicate of this canvas is opened: the same block id, asking the same proposal.
      await store.getState().load('p-inline')
      store.getState().setPendingProgram('gen', AWAITING_PENDING)
      release()
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(fake!.at('POST', '/api/environment/v1/program-runs')).toHaveLength(0)
      expect(store.getState().pendingPrograms.gen?.runId).toBeNull()
      expect(store.getState().isStarting('gen')).toBe(false)
    })

    test('X5: a grant asked again after an unconfirmed one is the same request (same key, same expiry), so it cannot be issued twice', async () => {
      const kept = START_DEADLINE.ms
      START_DEADLINE.ms = 40
      try {
        let asked = 0
        fake = installMediaFake({
          routes: {
            'POST /api/environment/v1/program-approvals': () => ({
              approval_receipt_id: 'receipt-1',
              proposal_id: 'prop-1',
            }),
            'POST /api/environment/v1/program-grants': () => {
              asked += 1
              // The first answer is lost; the second is given.
              return asked === 1 ? new Promise(() => {}) : { grant_id: 'grant-1' }
            },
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
        const { container } = await mountLive(AWAITING_PENDING)
        await drawn(container)
        const grantButton = () =>
          ready(buttonNamed(document.body as unknown as Element, 'Grant 5 runs & start'))
        await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
        await click(await waitFor(grantButton))
        await waitFor(() => container.textContent.includes('grant was not confirmed'))
        await new Promise((resolve) => setTimeout(resolve, 30))
        // Asked again: the popover is still open, or opened again.
        if (!grantButton())
          await click(await waitFor(() => buttonNamed(container, 'Auto-approve…')))
        await click(await waitFor(grantButton))
        await waitFor(() => fake!.at('POST', '/api/environment/v1/program-grants').length === 2)
        const [first, second] = fake!.at('POST', '/api/environment/v1/program-grants')
        expect((second!.body as { expires_at_ms: number }).expires_at_ms).toBe(
          (first!.body as { expires_at_ms: number }).expires_at_ms,
        )
        expect(second!.headers.get('idempotency-key')).toBe(first!.headers.get('idempotency-key'))
        expect(first!.headers.get('idempotency-key')).toBeTruthy()
      } finally {
        START_DEADLINE.ms = kept
      }
    })

    test('a granted request starts without anyone pressing, whatever the guard', async () => {
      quoted()
      const { store } = await mountLive({ ...AWAITING_PENDING, granted: true })
      await waitFor(
        () => store.getState().pendingPrograms.gen?.runId === 'run-101' || store.getState().pendingPrograms.gen === undefined,
      )
      expect(fake!.at('POST', '/api/environment/v1/program-runs')).toHaveLength(1)
    })

    test('text from a model or another person is shown with its hidden characters spelled out', async () => {
      fake = installMediaFake({
        routes: {
          'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
            settledStream([], { status: 'refused' }),
        },
        tools: {
          load: () => ({
            node_id: 'graph-node-1',
            program: PROGRAM,
            content_id: 'prog-content-1',
            layout: null,
          }),
          run_result: () => ({
            run_id: 'run-odd',
            program_id: 'prog-content-1',
            status: 'refused',
            outputs: [],
            effects: [],
            settlement: { code: 'x', message: 'Refused\u202Eby\u200Bpolicy' },
          }),
        },
      })
      const { container } = await mountLive({
        ...AWAITING_PENDING,
        name: 'Courtyard\u202Estudy',
        state: 'started',
        proposalId: null,
        runId: 'run-odd',
      })
      await waitFor(() => container.textContent.includes('Refused⟨U+202E⟩by⟨U+200B⟩policy'))
    })

    test('a display name that replaces an asset id in the quote is shown visibly too', async () => {
      quoted()
      const host = createLocalHost({ delayMs: 0 })
      host.seed({
        ...PATCH,
        nodes: [
          {
            id: 'src',
            op: 'input',
            label: 'Photo\u202Eone',
            params: {
              items: [{ kind: 'image/png', body: { at: 'ref', uri: ASSET } }],
            },
          },
          PATCH.nodes[1]!,
        ],
      })
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-inline')
      const pending: PendingProgramRun = {
        ...AWAITING_PENDING,
        effects: [
          {
            ...AWAITING_PENDING.effects[0]!,
            inputs: [{ role: 'source', assetId: ASSET }],
          },
        ],
      }
      store.getState().setPendingProgram('gen', pending)
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const { container } = await render(
        <QueryClientProvider client={client}>
          <PatchStoreContext.Provider value={store}>
            <Live />
          </PatchStoreContext.Provider>
        </QueryClientProvider>,
      )
      await waitFor(() => container.textContent.includes('Photo⟨U+202E⟩one'))
    })
  })

  test('renders inline RunSettlement when a run parks in effect_unknown', async () => {
    fake = installMediaFake({
      routes: {
        'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
          settledStream([], { status: 'parked' }),
      },
      tools: {
        load: () => ({
          node_id: 'graph-node-1',
          program: PROGRAM,
          content_id: 'prog-content-1',
          layout: null,
        }),
        run_result: () => ({
          run_id: 'run-parked',
          program_id: 'prog-content-1',
          status: 'parked',
          outputs: [],
          effects: [
            {
              nodeId: 'generate',
              effectId: 'eff-1',
              state: 'effect_unknown',
              outcome: null,
              reservedMicroUsd: 40_000,
              actualCostMicroUsd: null,
              resolution: null,
            },
          ],
        }),
      },
    })

    const { container } = await mountApproval({
      ...AWAITING_PENDING,
      state: 'started',
      proposalId: null,
      runId: 'run-parked',
    })

    await waitFor(() => container.querySelector('[data-slot="run-settlement"]'))
    expect(container.textContent).toContain('Check the invoice')
    expect(container.textContent).toContain('It was not carried out')
  })

  test('humanizes per-asset labels from stacked [B, C] inputs after promoting C to Original', async () => {
    const editSpec = {
      id: 'edit.image',
      title: 'Change an image',
      version: '1',
      effect: 'generates' as const,
      inputs: [
        {
          name: 'image',
          title: 'Original',
          kinds: ['image/*'],
          required: true,
          many: false,
          role: 'source',
        },
        {
          name: 'references',
          title: 'References',
          kinds: ['image/*'],
          required: false,
          many: true,
          role: 'reference',
        },
      ],
      outputs: [{ name: 'out', kinds: ['image/*'], required: false, many: true }],
      params: { type: 'object', properties: {} },
    }
    const stackedPatch: Patch = {
      id: 'p-quote-stack',
      title: 'Stacked Quote',
      nodes: [
        {
          id: 'in1',
          op: 'input',
          label: 'Main outdoor photo',
          params: {
            items: [
              {
                kind: 'image/png',
                body: { at: 'ref', uri: 'asset:sha256:aaaa11112222333344445555' },
                meta: { name: 'main-outdoor.png' },
              },
            ],
          },
        },
        {
          id: 'in2',
          op: 'input',
          label: 'Monochrome guides',
          params: {
            items: [
              {
                kind: 'image/png',
                body: { at: 'ref', uri: 'asset:sha256:bbbb11112222333344445555' },
                meta: { name: 'guide-1.png' },
              },
              {
                kind: 'image/png',
                body: { at: 'ref', uri: 'asset:sha256:cccc11112222333344445555' },
                meta: { name: 'guide-2.png' },
              },
            ],
          },
        },
        {
          id: 'ed',
          op: 'edit.image',
          params: {
            image_order: [
              'asset:sha256:cccc11112222333344445555',
              'asset:sha256:aaaa11112222333344445555',
              'asset:sha256:bbbb11112222333344445555',
            ],
          },
        },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'in2' }, to: { node: 'ed' }, order: 1 },
      ],
    }

    fake = installMediaFake({
      tools: {
        load: () => ({
          node_id: 'graph-node-stack',
          program: {
            ...PROGRAM,
            nodes: [
              {
                id: 'source-image',
                block_id: 'theorem.media.asset',
                contract: { capabilities: [] },
                parameters: {
                  assetId: 'asset:sha256:cccc11112222333344445555',
                },
              },
              {
                id: 'edit',
                block_id: 'theorem.media.image_edit',
                contract: { capabilities: [] },
                parameters: { prompt: 'Continue' },
              },
            ],
          },
          content_id: 'prog-content-stack',
          layout: null,
        }),
      },
    })

    const host = createLocalHost({
      delayMs: 0,
      operators: [{ spec: editSpec, run: () => ({ out: [] }) }],
    })
    host.seed(stackedPatch)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load(stackedPatch.id)
    const pending: PendingProgramRun = {
      ...AWAITING_PENDING,
      nodeId: 'graph-node-stack',
      programId: 'prog-content-stack',
      effects: [
        {
          nodeId: 'edit',
          operation: 'theorem.media.image_edit',
          modelId: 'google/gemini-2.5-flash-image',
          endpointHost: 'openrouter.ai',
          outputCount: 1,
          inputs: [
            { role: 'source', fromNode: 'source-image' },
            { role: 'reference', assetId: 'asset:sha256:aaaa11112222333344445555' },
            { role: 'reference', assetId: 'asset:sha256:bbbb11112222333344445555' },
          ],
          maxCostMicroUsd: 40_000,
          billable: true,
        },
      ],
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <PatchStoreContext.Provider value={store}>
          <NodeProgramApproval patchNodeId="ed" pending={pending} />
        </PatchStoreContext.Provider>
      </QueryClientProvider>,
    )

    expect(container.textContent).toContain('guide-2.png')
    expect(container.textContent).toContain('Main outdoor photo')
    expect(container.textContent).toContain('guide-1.png')
    expect(container.textContent).not.toContain('asset:sha256:')
  })
})
