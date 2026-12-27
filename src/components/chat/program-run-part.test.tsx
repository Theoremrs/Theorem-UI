// SOURCING: none — bun:test over the program_run card, the media image and the mixed print,
// with test/media-theorem's typed fixtures answering the SDK's own requests.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { act } from 'react'
import {
  ASSET,
  installMediaFake,
  png,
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
import {
  MixedArtifactEditor,
  MixedArtifactReply,
} from '@/components/artifacts/mixed-artifact'
import {
  MIXED_PART,
  readMixedArtifact,
  threadArtifacts,
} from '@/components/artifacts/artifact-model'
import { toastManager } from '@/components/coss/toast'
import { MediaImage } from '@/components/program/media-image'
import { SlotRunCard } from '@/components/artifacts/slot-run-card'
import { setPatchTransport } from '@/lib/patch/api'
import { createLocalHost } from '@/lib/patch/local-host'
import { ProgramRunPart, RUN_RESULT_POLL } from './program-run-part'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
})

async function view(node: ReactNode) {
  const route = createRootRoute({ component: () => node })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const RUNS = '/api/environment/v1/program-runs'
const APPROVALS = '/api/environment/v1/program-approvals'
const ASSET_ROUTE = 'GET /api/media/v1/assets/:asset'
const EVENTS = 'GET /api/environment/v1/runs/:runId/program-events/stream'

const program = {
  name: 'Courtyard',
  authority: 'authorization_commit',
  nodes: [
    {
      id: 'generate',
      block_id: 'theorem.media.image_generate',
      contract: { capabilities: [] },
      parameters: { prompt: 'A courtyard at golden hour' },
    },
    {
      id: 'artifact',
      block_id: 'theorem.artifact.compose_mixed',
      contract: { capabilities: [] },
    },
  ],
  edges: [],
}

// A `program_run` part in contracts.md C2's shape.
const part = {
  type: 'program_run',
  partId: 'part-1',
  nodeId: 'graph-1',
  programId: 'content-1',
  name: 'Courtyard study',
  state: 'awaiting_approval',
  proposalId: 'proposal-1',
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

// A `run_result` answer in contracts.md C5's shape.
const finished = {
  run_id: 'run-1',
  program_id: 'content-1',
  status: 'finished',
  effects: [],
  outputs: [
    {
      name: 'image',
      nodeId: 'generate',
      port: 'asset',
      kind: 'media',
      value: { assetId: ASSET, mediaType: 'image/png', prompt: 'A courtyard' },
    },
  ],
}

const load =
  (latest: unknown = null, layout: Record<string, unknown> = {}) =>
  () => ({
    node_id: 'graph-1',
    content_id: 'content-1',
    program,
    layout,
    latest_run: latest,
  })

// What the server records on the saved program as it creates a run (contracts.md C8.3).
const LATEST = { run_id: 'run-1', program_id: 'content-1', started_at_ms: 1 }

// The part reads only its data; the rest of assistant-ui's part props are not its concern.
const Part = ProgramRunPart as unknown as (props: {
  data: unknown
}) => ReactNode
const card = (data: unknown) => <Part data={data} />

test('approving sends the quoted graph once, names its record, and shows the image', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      authorization: () => ({ authorization: null }),
      run_result: () => finished,
    },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-1' }),
      [`POST ${RUNS}`]: () => ({ run_id: 'run-1' }),
      [ASSET_ROUTE]: png,
    },
  })
  const { container } = await view(card(part))
  const approve = await waitFor(() => {
    const button = buttonNamed(container, 'Approve and run')
    return button && !button.disabled ? button : undefined
  })
  // What it will send is shown before anything is sent.
  expect(container.textContent).toContain('openrouter.ai')
  expect(container.textContent).toContain('Up to $0.04')
  expect(fake.at('POST', RUNS)).toEqual([])

  await click(approve)
  const image = await waitFor(() => container.querySelector('img'))
  expect(image.getAttribute('src')).toStartWith('blob:')
  expect(image.getAttribute('alt')).toBe('A courtyard')
  const [started] = fake.at('POST', RUNS)
  expect(fake.at('POST', RUNS)).toHaveLength(1)
  expect(started!.body.approval_receipt_id).toBe('receipt-1')
  expect(started!.body.agency_proposal_id).toBe('proposal-1')
  expect(started!.body.node_id).toBe('graph-1')
  expect(started!.body.options.invocation_id).toBe('chat:part-1')
  expect(fake.actions()).not.toContain('save')
  expect(buttonNamed(container, 'Open graph')).toBeDefined()
  expect(buttonNamed(container, 'Use as input')).toBeDefined()
  expect(container.textContent).toContain('Provenance')
  // A run that finished is a success: nothing on the card reads as an error.
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('reopening the chat follows the run Theorem recorded and starts no other', async () => {
  fake = installMediaFake({
    tools: { load: load(LATEST), run_result: () => finished },
    routes: { [ASSET_ROUTE]: png },
  })
  const { container } = await view(card(part))
  await waitFor(() => container.querySelector('img'))
  expect(buttonNamed(container, 'Approve and run')).toBeUndefined()
  expect(fake.at('POST', RUNS)).toEqual([])
  expect(fake.at('POST', APPROVALS)).toEqual([])
  await cleanup()

  // A graph saved before latest_run kept the pointer in its layout.
  fake.restore()
  fake = installMediaFake({
    tools: {
      load: load(null, { last_run_id: 'run-1' }),
      run_result: () => finished,
    },
    routes: { [ASSET_ROUTE]: png },
  })
  const older = await view(card(part))
  await waitFor(() => older.container.querySelector('img'))
})

test('a chat closed before the start answers finds the original run', async () => {
  let release = () => {}
  const answered = new Promise<void>((resolve) => (release = resolve))
  let latest: unknown = null
  let reached = false
  fake = installMediaFake({
    tools: {
      load: () => load(latest)(),
      authorization: () => ({ authorization: { approval_receipt_id: 'r' } }),
      run_result: () => finished,
    },
    routes: {
      [`POST ${RUNS}`]: async () => {
        // The server records the run on the program before it answers 202.
        latest = LATEST
        reached = true
        await answered
        return { run_id: 'run-1' }
      },
      [ASSET_ROUTE]: png,
    },
  })
  const first = await view(card(part))
  await click(
    await waitFor(() => {
      const button = buttonNamed(first.container, 'Approve and run')
      return button && !button.disabled ? button : undefined
    }),
  )
  await waitFor(() => reached)
  // The page is gone before the 202 arrives.
  await cleanup()

  const again = await view(card(part))
  await waitFor(() => again.container.querySelector('img'))
  expect(buttonNamed(again.container, 'Approve and run')).toBeUndefined()
  expect(fake.at('POST', RUNS)).toHaveLength(1)
  release()
})

test('an image a running run has already made is shown while it runs', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({ ...finished, status: 'running' }),
    },
    routes: { [ASSET_ROUTE]: png, [EVENTS]: () => settledStream([]) },
  })
  const { container } = await view(
    card({ ...part, state: 'started', runId: 'run-1' }),
  )
  await waitFor(() => container.querySelector('img'))
  expect(buttonNamed(container, 'Cancel run')).toBeDefined()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('stopping following leaves the run alone; cancel is its own request', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({ ...finished, status: 'running', outputs: [] }),
      cancel_run: () => ({}),
    },
    routes: { [EVENTS]: () => settledStream([]) },
  })
  const { container } = await view(
    card({ ...part, state: 'started', runId: 'run-1' }),
  )
  await click(await waitFor(() => buttonNamed(container, 'Stop following')))
  await waitFor(() => container.textContent.includes('Stopped following'))
  expect(fake.actions()).not.toContain('cancel_run')

  await click(buttonNamed(container, 'Cancel run')!)
  await waitFor(() => fake!.actions().includes('cancel_run'))
  expect(fake.at('POST', RUNS)).toEqual([])
})

test('a refused cancel says the run may still be going, and what Theorem answered', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({ ...finished, status: 'running', outputs: [] }),
      // The lane server today: it has no cancel_run.
      cancel_run: () => problem(400, 'jsonrpc_-32602', 'missing program'),
    },
    routes: { [EVENTS]: () => settledStream([]) },
  })
  const { container } = await view(
    card({ ...part, state: 'started', runId: 'run-1' }),
  )
  await click(await waitFor(() => buttonNamed(container, 'Cancel run')))
  await waitFor(() =>
    container
      .querySelector('[role="alert"]')
      ?.textContent.includes(
        'Could not cancel the run, so it may still be running. Theorem answered: missing program',
      ),
  )
})

test('a failed run says why, and an edited graph cannot be approved as proposed', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({
        ...finished,
        status: 'failed',
        outputs: [],
        settlement: { message: 'The provider refused the prompt.' },
      }),
    },
  })
  const failed = await view(card({ ...part, state: 'started', runId: 'run-1' }))
  await waitFor(() =>
    failed.container.textContent.includes('The provider refused the prompt.'),
  )
  await cleanup()

  const edited = await view(card({ ...part, programId: 'content-0' }))
  await waitFor(() => edited.container.textContent.includes('graph changed'))
  expect(buttonNamed(edited.container, 'Approve and run')!.disabled).toBe(true)
})

test('an image that cannot be read says so; a readable one is drawn', async () => {
  let answer: () => Response = () =>
    problem(404, 'media_asset_not_found', 'gone')
  fake = installMediaFake({ routes: { [ASSET_ROUTE]: () => answer() } })
  const missing = await view(<MediaImage assetId={ASSET} alt="Study" />)
  await waitFor(() => missing.container.querySelector('[role="alert"]'))
  expect(missing.container.querySelector('img')).toBeNull()

  // A page answered in place of bytes is not an image either.
  answer = () =>
    new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
  await click(buttonNamed(missing.container, 'Try again')!)
  await waitFor(() =>
    missing.container.textContent.includes('did not answer an image'),
  )

  answer = png
  await click(buttonNamed(missing.container, 'Try again')!)
  await waitFor(() => missing.container.querySelector('img'))
})

const mixed = {
  artifactId: 'mixed:1',
  title: 'Courtyard print',
  revision: 1,
  parameters: {},
  mediaSlots: {
    hero: { slotId: 'hero', assetId: ASSET, generationId: 'g', prompt: '' },
  },
}
const SLOT = '/api/artifacts/v1/mixed/mixed%3A1/slots/second'

test('a mixed_artifact part is an artifact of the thread, not a hidden part', () => {
  const data = { partId: 'p', artifactId: 'mixed:1', revision: 1, title: 'T' }
  expect(readMixedArtifact(data)?.kind).toBe('mixed')
  const found = threadArtifacts([
    {
      id: 'm',
      role: 'assistant',
      content: [{ type: 'data', name: MIXED_PART, data }],
    },
  ] as never)
  expect([...found.keys()]).toEqual(['mixed:1'])
  expect(readMixedArtifact({ title: 'no id' })).toBeUndefined()
})

test('the print shows its image, and placing it twice generates nothing', async () => {
  fake = installMediaFake({
    routes: {
      'GET /api/artifacts/v1/mixed/:id': () => ({ artifact: mixed }),
      'POST /api/artifacts/v1/mixed/:id/slots/:slot': () => ({
        artifact: {
          ...mixed,
          revision: 2,
          mediaSlots: {
            ...mixed.mediaSlots,
            second: { ...mixed.mediaSlots.hero, slotId: 'second' },
          },
        },
      }),
      [ASSET_ROUTE]: png,
    },
  })
  const artifact = readMixedArtifact({ artifactId: 'mixed:1', revision: 1 })!
  const reply = await view(<MixedArtifactReply artifact={artifact} latest />)
  await waitFor(() => reply.container.querySelector('img'))
  expect(buttonNamed(reply.container, 'Edit')).toBeDefined()
  await cleanup()

  const { container } = await view(<MixedArtifactEditor artifactId="mixed:1" />)
  const input = await waitFor(() =>
    container.querySelector<HTMLInputElement>('input[placeholder]'),
  )
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, 'second')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(buttonNamed(container, 'Place there too')!)
  await waitFor(() => container.textContent.includes('Revision 2'))
  const [bound] = fake.at('POST', SLOT)
  expect(bound!.body).toEqual({ assetId: ASSET, expectedRevision: 1 })
  expect(fake.at('POST', RUNS)).toEqual([])
  expect(fake.at('POST', '/api/media/v1/generate')).toEqual([])
})

test('two clients approving one part at once make one run', async () => {
  // The server's side of contracts.md C8.5: one invocation id, one run; one approval each.
  const runs = new Map<string, string>()
  let approved = false
  fake = installMediaFake({
    tools: {
      load: () => load(runs.size ? LATEST : null)(),
      authorization: () => ({
        authorization: approved ? { approval_receipt_id: 'receipt-1' } : null,
      }),
      run_result: () => finished,
    },
    routes: {
      [`POST ${APPROVALS}`]: () => {
        if (approved)
          return problem(409, 'approval_state_refused', 'not awaiting approval')
        approved = true
        return { approval_receipt_id: 'receipt-1' }
      },
      [`POST ${RUNS}`]: async (_, request) => {
        const id = (await request.json()).options.invocation_id as string
        const started = !runs.has(id)
        if (started) runs.set(id, `run-${runs.size + 1}`)
        return { run_id: runs.get(id), started }
      },
      [ASSET_ROUTE]: png,
    },
  })
  const first = await view(card(part))
  const second = await view(card(part))
  const button = (root: ParentNode) =>
    waitFor(() => {
      const found = buttonNamed(root, 'Approve and run')
      return found && !found.disabled ? found : undefined
    })
  const buttons = [
    await button(first.container),
    await button(second.container),
  ]
  await act(async () => {
    for (const one of buttons)
      one.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await waitFor(() => first.container.querySelector('img'))
  await waitFor(() => second.container.querySelector('img'))
  expect(runs.size).toBe(1)
  expect(
    fake.at('POST', RUNS).map((call) => call.body.options.invocation_id),
  ).toEqual(['chat:part-1', 'chat:part-1'])
  for (const { container } of [first, second]) {
    expect(container.querySelector('[data-run="run-1"]')).toBeTruthy()
    expect(container.querySelector('[role="alert"]')).toBeNull()
  }
})

test('the card shows the prompt beside the model and the price ceiling', async () => {
  fake = installMediaFake({ tools: { load: load() } })
  const priced = { ...part.effects[0]!, maxCostMicroUsd: 69_424 }
  const { container } = await view(card({ ...part, effects: [priced] }))
  await waitFor(() =>
    container.textContent.includes('Prompt: A courtyard at golden hour'),
  )
  expect(container.textContent).toContain('google/gemini-2.5-flash-image')
  expect(container.textContent).toContain('Up to $0.069424')
})

test('a prompt a wire supplies is named by its node, not quoted', async () => {
  fake = installMediaFake({ tools: { load: load() } })
  const wired = {
    ...part.effects[0]!,
    inputs: [{ role: 'prompt', fromNode: 'words' }],
  }
  const { container } = await view(card({ ...part, effects: [wired] }))
  await waitFor(() => container.textContent.includes('Prompt from node words'))
  expect(container.textContent).not.toContain('golden hour')
  expect(container.textContent).not.toContain('Sends prompt')
})

// A part read back from a saved thread reaches the card as its payload alone; the part's
// id arrives beside it (assistant-ui's DataMessagePart).
test('a card read back from a saved thread is the same card, under the same start', async () => {
  fake = installMediaFake({
    tools: { load: load(), authorization: () => ({ authorization: null }) },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-1' }),
      [`POST ${RUNS}`]: () => problem(400, 'stop_here', 'far enough'),
    },
  })
  const { partId, type: _type, ...payload } = part
  const Stored = ProgramRunPart as unknown as (props: {
    data: unknown
    id: string
  }) => ReactNode
  const { container } = await view(<Stored data={payload} id={partId} />)
  await waitFor(() => !buttonNamed(container, 'Approve and run')!.disabled)
  expect(container.textContent).not.toContain('could not be read')
  await click(buttonNamed(container, 'Approve and run')!)
  await waitFor(() => fake!.at('POST', RUNS).length === 1)
  expect(fake.at('POST', RUNS)[0]!.body.options.invocation_id).toBe(
    `chat:${partId}`,
  )
  // Nothing of this card may still be working when the next test takes the page.
  await waitFor(() => container.textContent.includes('far enough'))
})

test('a run that failed on a person’s settlement is not shown as a failure', async () => {
  fake = installMediaFake({
    tools: {
      load: load(LATEST),
      run_result: () => ({
        ...finished,
        status: 'failed',
        outputs: [],
        settlement: {
          status: 'failed',
          code: 'effect_resolved',
          message: 'a person settled it',
        },
        effects: [
          {
            nodeId: 'generate',
            effectId: 'effect:1',
            state: 'reconciled',
            outcome: 'not_sent',
            reservedMicroUsd: 0,
            actualCostMicroUsd: 0,
            resolution: { resolution: 'not_carried_out' },
          },
        ],
      }),
    },
  })
  const { container } = await view(
    card({ ...part, runId: 'run-1', state: 'started' }),
  )
  await waitFor(() =>
    container.textContent.includes('ended with your decision'),
  )
  expect(container.textContent).not.toContain('a person settled it')
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('a generated image needs explicit placement at the original artifact revision', async () => {
  fake = installMediaFake({
    tools: { load: load(), run_result: () => finished },
    routes: {
      'POST /api/artifacts/v1/mixed/:id/slots/:slot': () => ({
        artifact: { ...mixed, revision: 8 },
      }),
      [ASSET_ROUTE]: png,
    },
  })
  const { container } = await view(
    <SlotRunCard
      run={{
        action: 'generate',
        artifactId: 'mixed:1',
        slotId: 'second',
        expectedRevision: 7,
        part: { ...part, state: 'started', runId: 'run-1' },
      }}
      onDismiss={() => {}}
    />,
  )
  const useImage = await waitFor(() =>
    buttonNamed(container, 'Use image in second'),
  )
  expect(fake.at('POST', SLOT)).toEqual([])
  await click(useImage)
  await waitFor(() => container.textContent.includes('Image placed in second'))
  expect(fake.at('POST', SLOT).map((call) => call.body)).toEqual([
    { assetId: ASSET, expectedRevision: 7 },
  ])
  expect(fake.at('POST', RUNS)).toEqual([])
})

test('a later saved graph run cannot replace the requested slot', async () => {
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({ ...finished, program_id: 'other' }),
    },
    routes: { [ASSET_ROUTE]: png },
  })
  const { container } = await view(
    <SlotRunCard
      run={{
        action: 'generate',
        artifactId: 'mixed:1',
        slotId: 'second',
        expectedRevision: 7,
        part: { ...part, state: 'started', runId: 'run-1' },
      }}
      onDismiss={() => {}}
    />,
  )
  await waitFor(() => container.textContent.includes('later version'))
  expect(buttonNamed(container, 'Use image in second')).toBeUndefined()
  expect(fake.at('POST', SLOT)).toEqual([])
})

test('MG-P3-01: Open on canvas materializes an editable patch canvas from ProgramRunCard', async () => {
  const localHost = createLocalHost({ delayMs: 0 })
  const restorePatch = setPatchTransport(localHost.send)
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => finished,
    },
    routes: { [ASSET_ROUTE]: png },
  })
  try {
    const { container } = await view(
      <ProgramRunPart
        type="data"
        name="program_run"
        status={{ type: 'complete' }}
        data={{ ...part, state: 'started', runId: 'run-1' }}
      />,
    )
    const openCanvasBtn = await waitFor(() =>
      buttonNamed(container, 'Open on canvas'),
    )
    await click(openCanvasBtn)
    await waitFor(() =>
      localHost.requests.some((r) => r.action === 'create') ? true : undefined,
    )
    expect(localHost.requests.some((r) => r.action === 'create')).toBe(true)
  } finally {
    restorePatch()
  }
})

test('Open on canvas resolves source-image node + references from saved program and adopts per program_node_id', async () => {
  const localHost = createLocalHost({ delayMs: 0 })
  const restorePatch = setPatchTransport(localHost.send)
  const editProgram = {
    name: 'Continue edit',
    intent: 'Continue',
    authority: 'authorization_commit',
    nodes: [
      {
        id: 'source-image',
        block_id: 'theorem.media.asset',
        kind: 'source',
        selector: { plane: 'tenant_graph', label: 'media', predicates: {} },
        contract: { capabilities: [] },
        parameters: { assetId: 'asset:sha256:outdoor' },
      },
      {
        id: 'edit',
        block_id: 'theorem.media.image_edit',
        kind: 'stochastic',
        affordance_id: 'theorem.media.image_edit',
        contract: { capabilities: [] },
        parameters: {
          prompt: 'Continue',
          model_id: 'google/gemini-2.5-flash-image',
          aspect_ratio: '4:3',
          referenceAssetIds: ['asset:sha256:guide1', 'asset:sha256:guide2'],
        },
      },
    ],
    edges: [
      {
        id: 'e-src-edit',
        from_node: 'source-image',
        from_port: 'asset',
        to_node: 'edit',
        to_port: 'asset',
      },
    ],
  }
  const editPart = {
    ...part,
    state: 'started',
    runId: 'run-edit-1',
    name: 'Continue edit',
    effects: [
      {
        nodeId: 'edit',
        operation: 'theorem.media.image_edit',
        modelId: 'google/gemini-2.5-flash-image',
        endpointHost: 'openrouter.ai',
        outputCount: 1,
        inputs: [
          { role: 'source', fromNode: 'source-image' },
          { role: 'reference', assetId: 'asset:sha256:guide1' },
          { role: 'reference', assetId: 'asset:sha256:guide2' },
        ],
        maxCostMicroUsd: 40_000,
        billable: true,
      },
    ],
  }
  fake = installMediaFake({
    tools: {
      load: () => ({
        node_id: 'graph-1',
        content_id: 'content-1',
        program: editProgram,
        layout: {},
        latest_run: { run_id: 'run-edit-1', program_id: 'content-1', started_at_ms: 1 },
      }),
      run_result: () => ({
        ...finished,
        run_id: 'run-edit-1',
        outputs: [
          {
            name: 'image',
            nodeId: 'edit',
            port: 'asset',
            kind: 'media',
            value: { assetId: ASSET, mediaType: 'image/png' },
          },
        ],
      }),
    },
    routes: { [ASSET_ROUTE]: png },
  })
  try {
    const { container } = await view(
      <ProgramRunPart
        type="data"
        name="program_run"
        status={{ type: 'complete' }}
        data={editPart}
      />,
    )
    const openCanvasBtn = await waitFor(() =>
      buttonNamed(container, 'Open on canvas'),
    )
    await click(openCanvasBtn)
    await waitFor(() =>
      localHost.requests.some((r) => r.action === 'create') ? true : undefined,
    )
    const createReq = localHost.requests.find((r) => r.action === 'create')
    expect(createReq?.action).toBe('create')
    if (createReq?.action === 'create') {
      const inputs = createReq.patch?.nodes.filter((n) => n.op === 'input') ?? []
      expect(inputs).toHaveLength(3)
      const genNode = createReq.patch?.nodes.find((n) => n.op === 'edit.image')
      expect(genNode?.params?.mode).toBe('combined')
      expect(genNode?.params?.aspect_ratio).toBe('4:3')
    }
  } finally {
    restorePatch()
  }
})

test('U10: Open on canvas tells the person what could not be placed, and where a finished picture failed to arrive', async () => {
  const localHost = createLocalHost({ delayMs: 0 })
  const restorePatch = setPatchTransport(async (request) =>
    request.action === 'adopt_program_run'
      ? { result: 'refused', code: 'not_found', message: 'No such run.' }
      : localHost.send(request),
  )
  const added: Array<{ title?: unknown; description?: unknown }> = []
  const realAdd = toastManager.add.bind(toastManager)
  toastManager.add = ((options: { title?: unknown; description?: unknown }) => {
    added.push(options)
    return realAdd(options as never)
  })
  fake = installMediaFake({
    tools: {
      load: load(),
      run_result: () => ({
        ...finished,
        run_id: 'run-1',
        outputs: [{ ...finished.outputs[0], nodeId: 'edit' }],
      }),
    },
    routes: { [ASSET_ROUTE]: png },
  })
  try {
    const { container } = await view(
      <ProgramRunPart
        type="data"
        name="program_run"
        status={{ type: 'complete' }}
        data={{
          ...part,
          state: 'started',
          runId: 'run-1',
          effects: [
            {
              nodeId: 'generate',
              operation: 'theorem.media.image_edit',
              modelId: 'google/gemini-2.5-flash-image',
              endpointHost: 'openrouter.ai',
              outputCount: 1,
              inputs: [{ role: 'source', fromNode: 'source-image' }],
              maxCostMicroUsd: 40_000,
              billable: true,
            },
          ],
        }}
      />,
    )
    // Open it once the card knows the run finished, as a person would.
    await waitFor(() => container.querySelector('[data-slot="program-run"]')?.textContent.includes('finished'))
    await click(await waitFor(() => buttonNamed(container, 'Open on canvas')))
    await waitFor(() => added.length >= 2 || undefined)
    const said = JSON.stringify(added)
    expect(said).toContain('Could not resolve original image')
    expect(said).toContain('No such run.')
  } finally {
    toastManager.add = realAdd
    restorePatch()
  }
})

test('live run polls run_result for progress, shows accessible progress bar and note, then clears progress and renders playable video once settled', async () => {
  expect(RUN_RESULT_POLL.live).toBe(3000)
  const prevPoll = RUN_RESULT_POLL.live
  RUN_RESULT_POLL.live = 25
  const VIDEO =
    'asset:sha256:4444444444444444444444444444444444444444444444444444444444444444'
  const POSTER =
    'asset:sha256:3333333333333333333333333333333333333333333333333333333333333333'
  let reads = 0
  let closeStream!: () => void
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      closeStream = () => controller.close()
    },
  })
  fake = installMediaFake({
    tools: {
      load: () => ({
        node_id: 'graph-1',
        content_id: 'content-1',
        program,
        layout: null,
      }),
      run_result: () => {
        reads += 1
        if (reads === 1) {
          return {
            run_id: 'run-video',
            program_id: 'content-1',
            status: 'running',
            outputs: [],
            effects: [],
            progress: {
              nodeId: 'render',
              done: 120,
              total: 684,
              note: 'frame 120 of 684',
              atMs: 1767000000000,
            },
          }
        }
        if (reads === 2) {
          return {
            run_id: 'run-video',
            program_id: 'content-1',
            status: 'running',
            outputs: [],
            effects: [],
            progress: {
              nodeId: 'render',
              done: 360,
              total: 684,
              note: 'frame 360 of 684',
              atMs: 1767000003000,
            },
          }
        }
        return {
          run_id: 'run-video',
          program_id: 'content-1',
          status: 'finished',
          progress: null,
          effects: [],
          outputs: [
            {
              name: 'render',
              nodeId: 'render',
              port: 'video',
              kind: 'media',
              value: {
                assetId: VIDEO,
                mediaType: 'video/mp4',
                width: 1920,
                height: 1080,
                durationS: 28.5,
                fps: 24,
                frameCount: 684,
                codec: 'h264',
                byteLength: 123456,
                posterAssetId: POSTER,
                sources: [
                  {
                    label: 'Blender scene',
                    assetId: 'asset:sha256:blend-chat',
                    mediaType: 'application/x-blender',
                  },
                ],
              },
            },
          ],
        }
      },
    },
    routes: {
      [EVENTS]: () =>
        new Response(stream, {
          headers: { 'content-type': 'text/event-stream' },
        }),
    },
  })
  try {
    const { container } = await view(
      <ProgramRunPart
        type="data"
        name="program_run"
        status={{ type: 'complete' }}
        data={{
          ...part,
          state: 'started',
          runId: 'run-video',
          effects: [],
        }}
      />,
    )

    // First poll renders real progress bar + accessible name + value + note.
    const bar = await waitFor(() => container.querySelector('progress'))
    expect(bar.getAttribute('aria-label')).toBe('render progress')
    expect(bar.getAttribute('max')).toBe('684')
    expect(container.textContent).toContain('of 684')

    // Live polling advances through the run and settles on the playable video.
    const video = await waitFor(() => container.querySelector('video'))
    expect(video.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO)}`,
    )
    expect(video.getAttribute('poster')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(POSTER)}`,
    )
    expect(video.hasAttribute('controls')).toBe(true)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a[download="Blender-scene.blend"]')).toBeTruthy()

    // Progress disappears once settled, and polling stops.
    expect(container.querySelector('progress')).toBeNull()
    expect(container.textContent).not.toContain('frame 360 of 684')
    const settledReads = reads
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(reads).toBe(settledReads)
  } finally {
    closeStream()
    RUN_RESULT_POLL.live = prevPoll
  }
})
