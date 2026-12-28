// SOURCING: none — bun:test over the run rail and the node's widgets, with
// test/media-theorem's typed fixtures (contracts.md C1 descriptors) answering the SDK.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import { act } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import {
  ASSET,
  installMediaFake,
  problem,
  png,
  settledStream,
} from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { SidebarProvider } from '@/components/coss/sidebar'
import { programKeys } from '@/lib/program/api'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { outputsOfReceipt } from '@/lib/program/outputs'
import { reattachProgramRun } from '@/lib/program/run'
import { useProgramDoc } from '@/lib/program/store'
import { Palette, usePalette } from './palette'
import { ParameterWidgets } from './parameter-widgets'
import { SchemaNodeView } from './program-node'
import { RunOutputs } from './run-outputs'
import { RunRail } from './run-rail'
import {
  ApprovalSection,
  PermissionSection,
  buildRunExtras,
  fingerprintRunOptions,
} from './standing-sections'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  useProgramDoc.getState().close()
  fake?.restore()
  fake = undefined
})

const view = (node: ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SidebarProvider>{node}</SidebarProvider>
    </QueryClientProvider>,
  )

const contract = (properties: Record<string, unknown> = {}) => ({
  id: 'c',
  name: 'c',
  version: '1',
  description: '',
  capabilities: [
    {
      name: 'c',
      description: '',
      input_schema: { type: 'object', properties },
      has_side_effects: false,
    },
  ],
})

const BLOCK = 'theorem.media.image_generate'

const program = (authority: string, effect: string) =>
  ({
    name: 'Courtyard',
    authority,
    approval: { mode: 'require_each_run', grant_ids: [] },
    trigger: { kind: 'manual' },
    environment: { bindings: [] },
    metadata: {},
    nodes: [
      {
        id: 'generate',
        block_id: BLOCK,
        kind: 'sink',
        effect,
        muted: false,
        contract: contract(),
        inputs: [],
        outputs: [],
        parameters: { prompt: 'A concrete courtyard', model_id: 'gemini' },
      },
    ],
    edges: [],
  }) as unknown as ProgramDefinition

const open = (definition: ProgramDefinition) =>
  useProgramDoc.getState().open(
    {
      node_id: 'graph-1',
      content_id: 'content-1',
      program: definition,
      layout: null,
    },
    {},
  )

const catalog = (availability: Record<string, unknown>) => ({
  catalog: () => ({
    catalog: {
      entries: [
        {
          id: BLOCK,
          contract: contract(),
          effect: 'external',
          availability,
        },
      ],
    },
    published_blocks: [],
  }),
  authorization: () => ({ authorization: null }),
  list: () => ({ programs: [] }),
  triggers: () => ({ triggers: [] }),
  run_receipt: () => ({}),
})

const runButton = (root: ParentNode) => buttonNamed(root, 'Run program')!

test('a paid operation in an advisory graph cannot run until it asks its person', async () => {
  fake = installMediaFake({ tools: catalog({ state: 'executable' }) })
  open(program('advisory', 'advisory'))
  const { container } = await view(<RunRail />)
  await waitFor(() => container.textContent.includes('cannot run as advice'))
  expect(runButton(container).disabled).toBe(true)
  // What it sends is on screen before anything runs.
  expect(container.textContent).toContain('A concrete courtyard')
  expect(container.textContent).toContain('Started by you')
  expect(buttonNamed(container, 'Pause')).toBeUndefined()

  await click(buttonNamed(container, 'Require my approval')!)
  await waitFor(() => !runButton(container).disabled)
  expect(useProgramDoc.getState().program?.authority).toBe(
    'authorization_commit',
  )
})

test("a missing dependency shows the server's reason and blocks the run", async () => {
  fake = installMediaFake({
    tools: catalog({
      state: 'dependency_unavailable',
      dependency: 'image_provider',
      reason: 'Add an OpenRouter key in Settings to generate images.',
    }),
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<RunRail />)
  await waitFor(() =>
    container.textContent.includes('Add an OpenRouter key in Settings'),
  )
  expect(runButton(container).disabled).toBe(true)
  await click(runButton(container))
  expect(fake.at('POST', '/api/environment/v1/program-runs')).toEqual([])
})

test('the prompt has a text field and an uploaded image stays on the node', async () => {
  fake = installMediaFake({
    routes: {
      'POST /api/media/v1/assets/upload': () => ({
        asset: { assetId: ASSET, mediaType: 'image/png' },
      }),
      'GET /api/media/v1/assets/:asset': png,
    },
  })
  const node = {
    id: 'image',
    block_id: 'theorem.media.image_input',
    contract: contract({
      prompt: { type: 'string', 'x-control': 'textarea', title: 'Prompt' },
      assetId: { type: 'string', 'x-control': 'image_upload', title: 'Image' },
    }),
    inputs: [],
    outputs: [],
  } as unknown as ProgramNode
  open({ ...program('advisory', 'advisory'), nodes: [node] })
  const Widgets = () => {
    const current = useProgramDoc((doc) => doc.program!.nodes[0]!)
    return <ParameterWidgets node={current} />
  }
  const { container } = await view(<Widgets />)
  expect(container.querySelector('textarea[aria-label="Prompt"]')).toBeTruthy()

  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  Object.defineProperty(input, 'files', {
    value: [new File([new Uint8Array([1])], 'yard.png', { type: 'image/png' })],
  })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await waitFor(() => container.querySelector('img'))
  expect(useProgramDoc.getState().program?.nodes[0]!.parameters).toEqual({
    assetId: ASSET,
  })
  const [upload] = fake.at('POST', '/api/media/v1/assets/upload')
  expect(upload!.headers.get('x-csrf-token')).toBe('csrf-fixture')
  expect(upload!.headers.get('content-type')).toBe('image/png')
})

const proposal = {
  id: 'proposal-1',
  program_id: 'content-1',
  what_changed: 'Run Courtyard',
  action_class: 'program',
  target_identity: 'program:Courtyard:content-1',
  disclosures: [],
  risk_tier: 'low',
  reversibility: 'irreversible',
  expires_at_ms: 99,
  authoritative_state: 'awaiting_approval',
  // What request_approval files for a person's own run.
  trigger_refs: ['manual:1790000000000'],
  effects: [
    {
      nodeId: 'generate',
      operation: BLOCK,
      modelId: 'gemini',
      endpointHost: 'openrouter.ai',
      outputCount: 1,
      inputs: [],
      maxCostMicroUsd: null,
      billable: true,
    },
  ],
}

const APPROVALS = '/api/environment/v1/program-approvals'
const RUNS = '/api/environment/v1/program-runs'

test('the canvas approves and runs with the same two calls as chat', async () => {
  fake = installMediaFake({
    tools: {
      agency_proposals: () => ({ proposals: [proposal] }),
      run_receipt: () => ({
        run_id: 'run-2',
        program_id: 'content-1',
        inspections: {},
        events: [],
        final_liveness: {},
      }),
    },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-2' }),
      [`POST ${RUNS}`]: () => ({ run_id: 'run-2' }),
      'GET /api/environment/v1/runs/:runId/program-events/stream': () =>
        settledStream([]),
    },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  const approveBtn = await waitFor(() => {
    const found = buttonNamed(container, 'Approve and run')
    return found && found.getAttribute('aria-disabled') !== 'true'
      ? found
      : undefined
  })
  expect(container.textContent).toContain('No price limit is known')
  expect(fake.at('POST', RUNS)).toEqual([])

  await click(approveBtn)
  await waitFor(() => fake!.at('POST', RUNS).length === 1)
  expect(fake.at('POST', APPROVALS)[0]!.body.proposal_id).toBe('proposal-1')
  expect(fake.at('POST', RUNS)[0]!.body).toMatchObject({
    approval_receipt_id: 'receipt-2',
    agency_proposal_id: 'proposal-1',
  })
  // The run it started settles before the fixtures are taken away.
  await waitFor(() => useProgramDoc.getState().receipt?.run_id === 'run-2')
})

test('an approval shows the prompt that will be sent, a tweak ahead of the node', async () => {
  fake = installMediaFake({
    tools: { agency_proposals: () => ({ proposals: [proposal] }) },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  await waitFor(() =>
    container.textContent.includes('Prompt: A concrete courtyard'),
  )
  await act(async () => {
    useProgramDoc.getState().setTweak('generate', { prompt: 'At dusk' })
  })
  await waitFor(() => container.textContent.includes('Prompt: At dusk'))
})

test('only this program’s requests are offered, whatever Theorem lists', async () => {
  const other = {
    ...proposal,
    id: 'proposal-0',
    program_id: 'content-0',
    what_changed: 'Run the version before',
  }
  fake = installMediaFake({
    // As the engine answers: every program's rows, the filter ignored.
    tools: { agency_proposals: () => ({ proposals: [other, proposal] }) },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  await waitFor(() => container.textContent.includes('Run Courtyard'))
  expect(container.textContent).not.toContain('Run the version before')
  const asked = fake.calls.find((call) => call.path.endsWith('/call'))!
  expect(asked.body.limit).toBe(100)
})

test('a result of an earlier revision is labelled and leaves the edited draft alone', async () => {
  fake = installMediaFake({
    tools: catalog({ state: 'executable' }),
    routes: { 'GET /api/media/v1/assets/:asset': png },
  })
  open(program('authorization_commit', 'external'))
  const receipt = (programId: string) =>
    ({
      run_id: 'run-3',
      program_id: programId,
      events: [],
      final_liveness: {},
      inspections: {
        generate: {
          node_id: 'generate',
          outputs: { storage: 'inline', value: { assetId: ASSET } },
        },
      },
    }) as never
  const { container } = await view(<RunRail />)

  // Control: the current revision's result carries no such label.
  await act(async () => useProgramDoc.getState().report(receipt('content-1')))
  await waitFor(() => container.querySelector('img'))
  expect(container.textContent).not.toContain('earlier version')

  await act(async () => {
    useProgramDoc.getState().setParameter('generate', 'prompt', 'At dusk')
    useProgramDoc.getState().report(receipt('content-1'))
  })
  await waitFor(() => container.textContent.includes('earlier version'))
  expect(useProgramDoc.getState().program?.nodes[0]!.parameters?.prompt).toBe(
    'At dusk',
  )
})

test('cancel and results follow the rerun even while the canvas keeps its earlier receipt', async () => {
  const cancelled: unknown[] = []
  const read: unknown[] = []
  fake = installMediaFake({
    tools: {
      ...catalog({ state: 'executable' }),
      run_result: ({ run_id }) => {
        read.push(run_id)
        return { run_id, status: 'running', effects: [], outputs: [] }
      },
      cancel_run: ({ run_id }) => {
        cancelled.push(run_id)
        return { cancel_requested: true, status: 'running' }
      },
    },
  })
  open(program('authorization_commit', 'external'))
  const doc = useProgramDoc.getState()
  doc.report({
    run_id: 'old-run',
    program_id: 'content-1',
    events: [],
    inspections: {},
    final_liveness: {},
  } as never)
  doc.beginRun()
  const { container } = await view(<RunRail />)
  const beforeStart = Boolean(buttonNamed(container, 'Cancel run'))
  await act(async () => doc.runStarted('new-run'))
  await click(buttonNamed(container, 'Cancel run')!)
  await waitFor(() => cancelled.length > 0 && read.length > 0)
  expect(cancelled).toEqual(['new-run'])
  expect(new Set(read)).toEqual(new Set(['new-run']))
  expect(beforeStart).toBe(false)
  expect(useProgramDoc.getState().receipt?.run_id).toBe('old-run')
})

test('the canvas shows what a run has made while it is still running', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  fake = installMediaFake({
    tools: {
      ...catalog({ state: 'executable' }),
      run_receipt: () => ({
        run_id: 'run-4',
        program_id: 'content-1',
        inspections: {},
        events: [],
        final_liveness: {},
      }),
      run_result: () => ({
        run_id: 'run-4',
        program_id: 'content-1',
        status: 'running',
        effects: [],
        outputs: [
          {
            name: 'image',
            nodeId: 'generate',
            port: 'asset',
            kind: 'media',
            value: { assetId: ASSET },
          },
        ],
      }),
    },
    routes: {
      'GET /api/media/v1/assets/:asset': png,
      'GET /api/environment/v1/runs/:runId/program-events/stream': async () => {
        await held
        return settledStream([])
      },
    },
  })
  open(program('authorization_commit', 'external'))
  const following = reattachProgramRun('run-4')
  const { container } = await view(<RunRail />)
  await waitFor(() => container.querySelector('img'))
  expect(buttonNamed(container, 'Cancel run')).toBeDefined()
  release()
  await act(() => following)
})

test('a run whose receipt cannot be read shows its final record, not the mid-run one', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let over = false
  fake = installMediaFake({
    tools: {
      ...catalog({ state: 'executable' }),
      run_receipt: () => problem(500, 'store_failed', 'receipt unreadable'),
      run_result: () => ({
        run_id: 'run-5',
        program_id: 'content-1',
        status: over ? 'finished' : 'running',
        effects: [],
        outputs: over
          ? [
              {
                name: 'image',
                nodeId: 'generate',
                port: 'asset',
                kind: 'media',
                value: { assetId: ASSET },
              },
            ]
          : [],
      }),
    },
    routes: {
      'GET /api/media/v1/assets/:asset': png,
      'GET /api/environment/v1/runs/:runId/program-events/stream': async () => {
        await held
        return settledStream([])
      },
    },
  })
  open(program('authorization_commit', 'external'))
  const following = reattachProgramRun('run-5')
  const { container } = await view(<RunRail />)
  await waitFor(() => fake!.actions().includes('run_result'))
  expect(container.querySelector('img')).toBeNull()
  over = true
  release()
  await act(() => following)
  await waitFor(() => container.querySelector('img'))
})

test('a canvas closed while approval is answered still starts that graph, and only it', async () => {
  let release = () => {}
  const approving = new Promise<void>((resolve) => (release = resolve))
  let asked = false
  fake = installMediaFake({
    tools: { agency_proposals: () => ({ proposals: [proposal] }) },
    routes: {
      [`POST ${APPROVALS}`]: async () => {
        asked = true
        await approving
        return { approval_receipt_id: 'receipt-3' }
      },
      [`POST ${RUNS}`]: () => ({ run_id: 'run-5' }),
    },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  await click(
    await waitFor(() => {
      const found = buttonNamed(container, 'Approve and run')
      return found && found.getAttribute('aria-disabled') !== 'true'
        ? found
        : undefined
    }),
  )
  await waitFor(() => asked)
  await cleanup()
  // Another graph is opened before the approval comes back.
  useProgramDoc.getState().open(
    {
      node_id: 'graph-2',
      content_id: 'content-2',
      program: { ...program('advisory', 'advisory'), name: 'Other' },
      layout: null,
    },
    {},
  )
  release()
  await waitFor(() => fake!.at('POST', RUNS).length === 1)
  const [started] = fake.at('POST', RUNS)
  expect(started!.body.node_id).toBe('graph-1')
  expect(started!.body.program.name).toBe('Courtyard')
  expect(useProgramDoc.getState().run).toBeUndefined()
})

test('a grant shows what it has spent and reserved against its limit', async () => {
  fake = installMediaFake({
    routes: {
      'GET /api/environment/v1/program-grants': () => ({
        grants: [
          {
            id: 'grant-1',
            target_scope: 'program:Courtyard:',
            maximum_frequency: 10,
            program_executions: 2,
            maximum_cost_micro_usd: 400_000,
            spent_micro_usd: 80_000,
            reserved_micro_usd: 40_000,
            expires_at_ms: 1,
            suspended: false,
          },
        ],
      }),
    },
  })
  const definition = program('authorization_commit', 'external')
  open({
    ...definition,
    approval: { mode: 'preapproved_within_grants', grant_ids: ['grant-1'] },
  })
  const { container } = await view(<PermissionSection />)
  await waitFor(() => container.textContent.includes('2 of 10 runs'))
  expect(container.textContent).toContain(
    '$0.08 spent and $0.04 reserved of $0.40',
  )
})

test('a grant is offered only to a program that runs within grants, and is named on it', async () => {
  const quoted = {
    ...proposal,
    effects: [{ ...proposal.effects[0]!, maxCostMicroUsd: 40_000 }],
  }
  fake = installMediaFake({
    tools: { agency_proposals: () => ({ proposals: [quoted] }) },
    routes: {
      'POST /api/environment/v1/program-grants': () => ({
        grant_id: 'grant-9',
      }),
    },
  })
  const offered = 'Allow repeats without asking'
  const definition = program('authorization_commit', 'external')
  open(definition)
  const asking = await view(<ApprovalSection />)
  await waitFor(() => buttonNamed(asking.container, 'Approve and run'))
  expect(buttonNamed(asking.container, offered)).toBeUndefined()
  await cleanup()

  open({
    ...definition,
    approval: { mode: 'preapproved_within_grants', grant_ids: [] },
  })
  const { container } = await view(<ApprovalSection />)
  const allow = await waitFor(() => {
    const found = buttonNamed(container, offered)
    return found && found.getAttribute('aria-disabled') !== 'true'
      ? found
      : undefined
  })
  await act(async () => {
    allow.closest('form')!.requestSubmit()
  })
  await waitFor(
    () => useProgramDoc.getState().program?.approval.grant_ids.length,
  )
  expect(useProgramDoc.getState().program?.approval.grant_ids).toEqual([
    'grant-9',
  ])
  const [grant] = fake.at('POST', '/api/environment/v1/program-grants')
  expect(grant!.body).toMatchObject({
    proposal_id: 'proposal-1',
    maximum_frequency: 10,
    maximum_cost_micro_usd: 400_000,
  })
})

test('an upload block offers its image and no table of rows', async () => {
  fake = installMediaFake({ tools: catalog({ state: 'executable' }) })
  const source = (properties: Record<string, unknown>) =>
    ({
      id: 'image',
      block_id: 'theorem.media.image_input',
      kind: 'source',
      selector: { plane: 'tenant_graph', label: '', predicates: {} },
      contract: contract(properties),
      inputs: [],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1' }],
      muted: false,
      bypassed: false,
    }) as unknown as ProgramNode
  const draw = (node: ProgramNode) => {
    open({ ...program('advisory', 'advisory'), nodes: [node] })
    return view(
      <ReactFlowProvider>
        <SchemaNodeView
          {...({
            id: node.id,
            data: { node },
            selected: false,
          } as unknown as ComponentProps<typeof SchemaNodeView>)}
        />
      </ReactFlowProvider>,
    )
  }
  const upload = await draw(
    source({ assetId: { type: 'string', 'x-control': 'image_upload' } }),
  )
  expect(buttonNamed(upload.container, 'Upload image')).toBeTruthy()
  expect(upload.container.querySelector('[aria-label="Table"]')).toBeNull()
  await cleanup()
  // The same source with no upload control still reads a table.
  const rows = await draw(source({}))
  expect(rows.container.querySelector('[aria-label="Table"]')).toBeTruthy()
})

test('a cleared control goes back to the default it then shows', async () => {
  fake = installMediaFake({})
  const node = {
    id: 'compose',
    block_id: 'theorem.artifact.compose_mixed',
    contract: contract({
      slot_id: { type: 'string', title: 'Media slot', default: 'hero' },
    }),
    inputs: [],
    outputs: [],
    parameters: { slot_id: 'side' },
  } as unknown as ProgramNode
  open({ ...program('advisory', 'advisory'), nodes: [node] })
  const Widgets = () => {
    const current = useProgramDoc((doc) => doc.program!.nodes[0]!)
    return <ParameterWidgets node={current} />
  }
  const { container } = await view(<Widgets />)
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Media slot"]',
  )!
  const set = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    'value',
  )!.set!
  await act(async () => {
    input.focus()
    set.call(input, '')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => input.blur())
  expect(useProgramDoc.getState().program?.nodes[0]!.parameters).toEqual({
    slot_id: 'hero',
  })
  expect(input.value).toBe('hero')
})

test('a published page is not opened as a print', async () => {
  fake = installMediaFake({})
  // What the Process an image starter's viewer block returns (engine 2485ab93).
  const receipt = {
    run_id: 'run-1',
    program_id: 'content-1',
    inspections: {
      viewer: {
        outputs: {
          storage: 'inline',
          value: {
            artifactId: 'html:viewer',
            form: 'html-app',
            revision: 2,
            title: 'Processed image',
          },
        },
      },
    },
  } as never
  const outputs = outputsOfReceipt(receipt, {
    nodes: [{ id: 'viewer', kind: 'sink' }],
    metadata: {},
  } as unknown as ProgramDefinition)
  const { container } = await view(<RunOutputs outputs={outputs} origin={{}} />)
  expect(container.textContent).toContain(
    'Processed image, published as a page',
  )
  expect(buttonNamed(container, 'Edit')).toBeUndefined()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(fake.calls.filter((call) => call.path.includes('/mixed/'))).toEqual([])
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('grants that did not load are an error, not an empty list', async () => {
  // The lane server today: no grant routes at all.
  fake = installMediaFake({})
  const definition = program('authorization_commit', 'external')
  open({
    ...definition,
    approval: { mode: 'preapproved_within_grants', grant_ids: [] },
  })
  const { container } = await view(<PermissionSection />)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).not.toContain('Approve a run to allow repeats')
})

test('a prompt stays on the node until a wire supplies it', async () => {
  fake = installMediaFake({})
  // The catalog gives image_generate `prompt` twice: an input port and a parameter.
  const node = (parameters: Record<string, unknown>) =>
    ({
      id: 'generate',
      block_id: BLOCK,
      contract: contract({
        prompt: {
          type: 'string',
          title: 'Prompt',
          default: '',
          'x-control': 'textarea',
          'x-port-shape': 'theorem.text.v1',
        },
      }),
      inputs: [{ id: 'prompt', shape_id: 'theorem.text.v1' }],
      outputs: [],
      parameters,
    }) as unknown as ProgramNode
  const Widgets = () => {
    const current = useProgramDoc((doc) => doc.program!.nodes[0]!)
    return <ParameterWidgets node={current} />
  }
  const draw = async (
    parameters: Record<string, unknown>,
    edges: Array<unknown>,
  ) => {
    await cleanup()
    open({
      ...program('advisory', 'advisory'),
      nodes: [node(parameters)],
      edges,
    } as ProgramDefinition)
    const { container } = await view(<Widgets />)
    return container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Prompt"]',
    )
  }
  const wire = {
    id: 'w',
    from_node: 'text',
    from_port: 'out',
    to_node: 'generate',
    to_port: 'prompt',
  }
  const box = (await draw({ prompt: 'A courtyard' }, []))!
  expect(box.value).toBe('A courtyard')

  // Cleared, it is left unset: an empty value would be read ahead of a later wire.
  const set = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(box),
    'value',
  )!.set!
  await act(async () => {
    box.focus()
    set.call(box, '')
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => box.blur())
  expect(useProgramDoc.getState().program?.nodes[0]!.parameters).toEqual({})

  expect(await draw({}, [wire])).toBeNull()
  // Its own value is what Theorem runs, so it stays in view beside the wire.
  expect((await draw({ prompt: 'A courtyard' }, [wire]))?.value).toBe(
    'A courtyard',
  )
})

test('the palette lists what can run before what cannot, browsing and searching', async () => {
  // In the server's order, which puts the blocks that never run first.
  const block = (class_name: string, group: string, state: string) => ({
    id: class_name,
    class_name,
    group,
    availability: { state },
    input_ports: [],
    output_ports: [],
  })
  fake = installMediaFake({
    tools: {
      catalog: () => ({
        catalog: {
          entries: [
            block('LogTransformer', 'transformation', 'authorable_only'),
            block('Edit Image', 'media', 'dependency_unavailable'),
            block('Grade with a log curve', 'media', 'executable'),
          ],
        },
        published_blocks: [],
      }),
    },
  })
  open(program('advisory', 'advisory'))
  usePalette.getState().openAt({ x: 0, y: 0 }, { x: 10, y: 10 })
  await view(
    <ReactFlowProvider>
      <Palette />
    </ReactFlowProvider>,
  )
  // The palette also offers what a canvas places freely (records, documents, artifacts).
  const operators = ['Grade with a log curve', 'Edit Image', 'LogTransformer']
  const names = () =>
    [...document.querySelectorAll('[cmdk-item]')]
      .map((item) => item.querySelector('span')!.textContent)
      .filter((name) => operators.includes(name))
  await waitFor(() => names().length === 3)
  expect(names()).toEqual([
    'Grade with a log curve',
    'Edit Image',
    'LogTransformer',
  ])

  const input = document.querySelector<HTMLInputElement>('[cmdk-input]')!
  const set = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    'value',
  )!.set!
  await act(async () => {
    set.call(input, 'log')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  // "LogTransformer" starts with the word, so it scores higher, and still comes after.
  await waitFor(() => names().length === 2)
  expect(names()).toEqual(['Grade with a log curve', 'LogTransformer'])
  usePalette.getState().close()
})

test('a result is called what the person titled it, else what its block is called', async () => {
  const block = (id: string, class_name: string) => ({ id, class_name })
  fake = installMediaFake({
    tools: {
      catalog: () => ({
        catalog: {
          entries: [
            block('theorem.media.image_transform', 'Transform Image'),
            block('theorem.artifact.compose_mixed', 'Compose Mixed Artifact'),
          ],
        },
        published_blocks: [],
      }),
    },
  })
  const node = (
    id: string,
    block_id: string,
    parameters: Record<string, unknown> = {},
  ) =>
    ({
      id,
      block_id,
      parameters,
      contract: contract({
        title: { type: 'string', default: 'Composed Mixed Artifact' },
      }),
    }) as unknown as ProgramNode
  const nodes = [
    node('transform-image', 'theorem.media.image_transform'),
    // The default title is written on a new node; no person chose it.
    node('print', 'theorem.artifact.compose_mixed', {
      title: 'Composed Mixed Artifact',
    }),
    node('poster', 'theorem.artifact.compose_mixed', {
      title: 'Courtyard poster',
    }),
  ]
  const image = (nodeId: string) => ({
    name: nodeId,
    nodeId,
    port: '',
    kind: 'media',
    value: { assetId: ASSET, mediaType: 'image/png' },
  })
  const { container } = await view(
    <RunOutputs
      outputs={nodes.map((made) => image(made.id))}
      origin={{ nodeOf: (id) => nodes.find((made) => made.id === id) }}
    />,
  )
  const titles = () =>
    [...container.querySelectorAll('figcaption span')].map(
      (span) => span.textContent,
    )
  await waitFor(() => titles().includes('Transform Image'))
  expect(titles()).toEqual([
    'Transform Image',
    'Compose Mixed Artifact',
    'Courtyard poster',
  ])
})

test('ApprovalSection spells out hidden characters in what changed and disclosures, holds Approve until settled, and lets Decline work at once', async () => {
  let dismissed = false
  const trickyProposal = {
    ...proposal,
    what_changed: 'Run\u202ECourtyard\nwith extra step',
    disclosures: [{ id: 'd1', text: 'Sends\u00A0data\u200Boutside' }],
  }
  fake = installMediaFake({
    tools: {
      agency_proposals: () => ({ proposals: [trickyProposal] }),
      agency_dismiss: () => {
        dismissed = true
        return {}
      },
    },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-x' }),
      [`POST ${RUNS}`]: () => ({ run_id: 'run-x' }),
    },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  await waitFor(() => buttonNamed(container, 'Approve and run'))
  expect(container.textContent).toContain(
    'Run⟨U+202E⟩Courtyard\nwith extra step',
  )
  expect(container.textContent).toContain('Sends⟨U+00A0⟩data⟨U+200B⟩outside')

  // Approve and run is held during the 500 ms settle window.
  const approveBtn = buttonNamed(container, 'Approve and run')!
  expect(approveBtn.getAttribute('aria-disabled')).toBe('true')
  expect(container.querySelector('dt')?.className).toContain('shrink-0')
  await click(approveBtn)
  expect(fake.at('POST', APPROVALS)).toEqual([])

  // Decline works immediately without waiting for settle.
  await click(buttonNamed(container, 'Decline')!)
  await waitFor(() => dismissed)
})

test('GrantForm holds repeats until settled, blocks Space-before-settle and Enter in inputs during wait, and re-arms when expires_at_ms changes', async () => {
  let currentProposal = {
    ...proposal,
    expires_at_ms: Date.now() + 60_000,
    effects: [{ ...proposal.effects[0]!, maxCostMicroUsd: 40_000 }],
  }
  fake = installMediaFake({
    tools: {
      agency_proposals: () => ({ proposals: [currentProposal] }),
    },
    routes: {
      'POST /api/environment/v1/program-grants': () => ({ grant_id: 'g-new' }),
      'GET /api/environment/v1/program-grants': () => ({ grants: [] }),
    },
  })
  open({
    ...program('authorization_commit', 'external'),
    approval: { mode: 'preapproved_within_grants', grant_ids: [] },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const { container } = await render(
    <QueryClientProvider client={client}>
      <SidebarProvider>
        <ApprovalSection />
      </SidebarProvider>
    </QueryClientProvider>,
  )
  const grantBtn = await waitFor(() =>
    buttonNamed(container, 'Allow repeats without asking'),
  )
  const form = grantBtn.closest('form')!
  const numberInput = form.querySelector('input')!

  // Blocked initially: clicking or pressing Enter in a number input does nothing.
  expect(grantBtn.getAttribute('aria-disabled')).toBe('true')
  await click(grantBtn)
  let enterPrevented = false
  await act(async () => {
    const ev = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    numberInput.dispatchEvent(ev)
    enterPrevented = ev.defaultPrevented
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(enterPrevented).toBe(true)
  expect(fake.at('POST', '/api/environment/v1/program-grants')).toHaveLength(0)

  // Space pressed down before settle and released after settle stays blocked.
  await act(async () => {
    grantBtn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => grantBtn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    // Browsers click on Space keyup only when the page didn't cancel it.
    const clicks = grantBtn.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(clicks).toBe(false)
  })
  expect(fake.at('POST', '/api/environment/v1/program-grants')).toHaveLength(0)

  // Changing expires_at_ms re-arms the settle wait.
  currentProposal = { ...currentProposal, expires_at_ms: Date.now() + 120_000 }
  await act(async () => {
    await client.invalidateQueries({
      queryKey: programKeys.approvals('content-1'),
    })
  })
  await waitFor(() => grantBtn.getAttribute('aria-disabled') === 'true')
  await waitFor(() => grantBtn.getAttribute('aria-disabled') !== 'true')

  // Submitting after settle issues the grant once.
  await act(async () => {
    form.requestSubmit()
  })
  await waitFor(
    () => fake!.at('POST', '/api/environment/v1/program-grants').length === 1,
  )
})

test('ApprovalRow holds manual Approve and run when the open graph has unsaved edits, keeps Decline usable, and lets triggered Approve keep working', async () => {
  let dismissed = false
  const triggeredProposal = {
    ...proposal,
    id: 'prop-triggered',
    trigger_refs: ['schedule:2026-12-28T06:00:00Z'],
  }
  const proposals = [proposal, triggeredProposal]
  fake = installMediaFake({
    tools: {
      agency_proposals: () => ({ proposals }),
      agency_dismiss: () => {
        dismissed = true
        return {}
      },
    },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-1' }),
      [`POST ${RUNS}`]: () => ({ run_id: 'run-1' }),
    },
  })
  open(program('authorization_commit', 'external'))
  const { container } = await view(<ApprovalSection />)
  await waitFor(() => buttonNamed(container, 'Approve and run'))
  await waitFor(() => buttonNamed(container, 'Approve'))

  // Make an unsaved edit to the open graph.
  await act(async () => {
    useProgramDoc.getState().setIdentity({ name: 'Edited unsaved name' })
  })

  // Manual "Approve and run" is held with a plain explanation, while Decline works.
  const manualApprove = buttonNamed(container, 'Approve and run')!
  expect(manualApprove.disabled).toBe(true)
  expect(container.textContent).toContain(
    'This graph has unsaved edits, so it no longer matches this request.',
  )
  await click(manualApprove)
  expect(fake.at('POST', APPROVALS)).toHaveLength(0)
  expect(fake.at('POST', RUNS)).toHaveLength(0)

  // Decline on the manual row works immediately.
  const manualRow = manualApprove.closest('li')!
  await click(buttonNamed(manualRow, 'Decline')!)
  await waitFor(() => dismissed)

  // A triggered request that resumes on its own still approves after settle.
  const triggeredApprove = buttonNamed(container, 'Approve')!
  expect(triggeredApprove.disabled).toBe(false)
  await waitFor(() => triggeredApprove.getAttribute('aria-disabled') !== 'true')
  await click(triggeredApprove)
  await waitFor(() => fake!.at('POST', APPROVALS).length === 1)
  // Triggered approval resumes on the server and does not start a manual run.
  expect(fake.at('POST', RUNS)).toHaveLength(0)

  // Keep lint happy with proposals binding.
  expect(proposals.length).toBe(2)
})

test('ApprovalRow lists unshown tweaks and pinned steps for manual runs without repeating EffectQuotes, re-arms settle on pin change, and treats empty trigger_refs as non-manual', async () => {
  const emptyTriggersProposal = {
    ...proposal,
    id: 'prop-empty-triggers',
    trigger_refs: [] as Array<string>,
  }
  const proposals = [proposal, emptyTriggersProposal]
  fake = installMediaFake({
    tools: {
      agency_proposals: () => ({ proposals }),
    },
    routes: {
      [`POST ${APPROVALS}`]: () => ({ approval_receipt_id: 'receipt-1' }),
      [`POST ${RUNS}`]: () => ({ run_id: 'run-1' }),
    },
  })
  const baseProg = program('authorization_commit', 'external')
  const multiNodeProg = {
    ...baseProg,
    nodes: [
      ...baseProg.nodes,
      {
        id: 'upstream',
        block_id: 'theorem.text.note',
        kind: 'rule',
        expression_root: 'x',
        muted: false,
        bypassed: false,
        contract: { ...contract(), name: 'Prepare\u202Ebrief' },
        inputs: [],
        outputs: [],
      } as unknown as ProgramNode,
    ],
  }
  open(multiNodeProg)
  const longText = `Start\u200B\r\n${'A'.repeat(130)}\u202ETAIL_MARKER`
  await act(async () => {
    // prompt on `generate` is already shown by EffectQuotes; `count` on
    // `generate` and `upstream` tweaks are NOT shown by EffectQuotes.
    useProgramDoc.getState().setTweak('generate', {
      prompt: 'At dusk',
      count: 4,
    })
    useProgramDoc.getState().setTweak('upstream', {
      note: longText,
    })
    useProgramDoc.getState().setPins({
      upstream: {
        value: {
          storage: 'inline',
          value: 'HUGE_PIN_PAYLOAD_DO_NOT_STRINGIFY',
        },
        value_hash: 'hash-1',
        pinned_at_ms: 1000,
      },
    })
  })

  const { container } = await view(<ApprovalSection />)
  await waitFor(() => buttonNamed(container, 'Approve and run'))

  const manualBtn = buttonNamed(container, 'Approve and run')!
  const manualRow = manualBtn.closest('li')!
  const extrasList = manualRow.querySelector(
    'ul[aria-label="Also used by this run"]',
  )!
  expect(extrasList).not.toBeNull()
  const extrasText = extrasList.textContent
  // Already-shown prompt is not repeated in the extra list.
  expect(manualRow.textContent).toContain('Prompt: At dusk')
  expect(extrasText).not.toContain('At dusk')
  // Non-prompt tweak field and pinned step are shown with hidden chars spelled out.
  expect(extrasText).toContain('c (generate) · count: 4')
  expect(extrasText).toContain(
    'Prepare⟨U+202E⟩brief (upstream) uses its pinned result',
  )

  // Long value is folded behind a keyboard-reachable toggle button with aria-expanded,
  // and its folded preview renders through VisibleText (styled code marks).
  expect(extrasText).toContain('Start⟨U+200B⟩')
  expect(extrasText).not.toContain('AAAA')
  expect(extrasText).not.toContain('TAIL_MARKER')
  expect(
    [...extrasList.querySelectorAll('span')].some(
      (span) => span.textContent === '⟨U+200B⟩',
    ),
  ).toBe(true)
  const toggle = extrasList.querySelector<HTMLButtonElement>(
    'button[aria-expanded]',
  )!
  expect(toggle).not.toBeNull()
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  await click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(extrasList.textContent).toContain('⟨U+202E⟩TAIL_MARKER')

  // Empty trigger_refs row is NOT treated as manual: shows Approve, no run extras.
  const nonManualBtn = buttonNamed(container, 'Approve')!
  const nonManualRow = nonManualBtn.closest('li')!
  expect(
    nonManualRow.querySelector('ul[aria-label="Also used by this run"]'),
  ).toBeNull()

  // Changing a pin re-arms the settle wait on Approve and run.
  await waitFor(() => manualBtn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    useProgramDoc.getState().setPins({
      upstream: {
        value: { storage: 'inline', value: 'UPDATED_PIN' },
        value_hash: 'hash-2',
        pinned_at_ms: 2000,
      },
    })
  })
  expect(manualBtn.getAttribute('aria-disabled')).toBe('true')
  await waitFor(() => manualBtn.getAttribute('aria-disabled') !== 'true')

  // Approve and run is NOT blocked and sends the exact tweaks & pinned_nodes.
  await click(manualBtn)
  await waitFor(() => fake!.at('POST', RUNS).length === 1)
  const sentOptions = fake.at('POST', RUNS)[0]!.body.options as Record<
    string,
    unknown
  >
  expect(sentOptions.tweaks).toEqual({
    generate: { prompt: 'At dusk', count: 4 },
    upstream: { note: longText },
  })
  expect(sentOptions.pinned_nodes).toEqual({
    upstream: {
      value: { storage: 'inline', value: 'UPDATED_PIN' },
      value_hash: 'hash-2',
      pinned_at_ms: 2000,
    },
  })

  // Approving the empty trigger_refs row does not start a manual run.
  await waitFor(() => nonManualBtn.getAttribute('aria-disabled') !== 'true')
  await click(nonManualBtn)
  await waitFor(() => fake!.at('POST', APPROVALS).length === 2)
  expect(fake.at('POST', RUNS)).toHaveLength(1)

  // Fingerprint never serializes pin.value, and buildRunExtras surfaces future option keys.
  const fp = JSON.stringify(
    fingerprintRunOptions({
      pinned_nodes: {
        upstream: {
          value: { storage: 'inline', value: 'MEGABYTE_SECRET_MARKER' },
          value_hash: 'hash-2',
          pinned_at_ms: 2000,
        },
      },
      tweaks: {},
    }),
  )
  expect(fp).toContain('hash-2')
  expect(fp).not.toContain('MEGABYTE_SECRET_MARKER')
  const futureExtras = buildRunExtras(
    { pinned_nodes: {}, tweaks: {}, future_flag: { target: 'external\u200B' } },
    undefined,
    new Set(),
  )
  expect(futureExtras).toEqual([
    {
      kind: 'value',
      key: 'option\0future_flag\0target',
      step: 'future_flag',
      field: 'target',
      value: 'external\u200B',
    },
  ])

  // Empty tweak object gets a row, missing node.contract does not throw, and
  // colon-containing ids/fields produce distinct keys using NUL separators.
  const edgeProg = {
    ...multiNodeProg,
    nodes: [
      { id: 'a:b', block_id: 'b', kind: 'rule' } as unknown as ProgramNode,
    ],
  }
  const edgeExtras = buildRunExtras(
    {
      pinned_nodes: {},
      tweaks: {
        'a:b': { c: 1 },
        a: { 'b:c': 2 },
        emptyStep: {},
      },
    },
    edgeProg,
    new Set(),
  )
  expect(edgeExtras.map((item) => item.key)).toEqual([
    'tweak\0a:b\0c',
    'tweak\0a\0b:c',
    'tweak\0emptyStep',
  ])
  expect(edgeExtras[2]).toEqual({
    kind: 'empty',
    key: 'tweak\0emptyStep',
    step: 'emptyStep',
  })
})
