// SOURCING: none — bun:test over the run rail and the node's widgets, with
// test/media-theorem's typed fixtures (contracts.md C1 descriptors) answering the SDK.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import { ASSET, installMediaFake, png } from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { SidebarProvider } from '@/components/coss/sidebar'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { ParameterWidgets } from './parameter-widgets'
import { RunRail } from './run-rail'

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
