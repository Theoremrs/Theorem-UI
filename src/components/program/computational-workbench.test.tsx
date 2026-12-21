// Focused behavioral tests for Computational Workbench 1.0 & Spaces absorbing Canvas:
// - ComputeMachinePopover live GPU machine connectivity via `/api/chat/v1/machines`
// - SpacesSidebar grouping canvases under Spaces mirroring Chat Projects -> Threads
// - the program canvas's node, card, start panel and selection bar views
// The workbench dock, contextual inspector and output stage were retired with the
// program canvases Spaces used to open, and their tests with them.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { ReactFlowProvider } from '@xyflow/react'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { SpacesSidebar } from '@/components/canvas/spaces-sidebar'
import { SidebarProvider } from '@/components/coss/sidebar'
import { setPatchTransport } from '@/lib/patch/api'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { useProgramDoc } from '@/lib/program/store'
import { ComputeMachinePopover } from './compute-machine-popover'
import { NoteNodeView } from './program-annotations'
import { ProgramNodeView } from './program-node'
import { SelectionBar } from './selection-bar'
import { StartPanel } from './start-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const originalGlobalFetch = globalThis.fetch
const originalWindowFetch = window.fetch

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.toString()
  return input.url
}

function mockFetch(fn: (input: RequestInfo | URL) => Promise<Response>) {
  const f = fn as unknown as typeof fetch
  globalThis.fetch = f
  window.fetch = f
}

beforeAll(() => page.setURL('http://localhost:3000/spaces'))
afterAll(() => page.setURL('about:blank'))

const afterEachRestore: Array<() => void> = []

afterEach(async () => {
  for (const restore of afterEachRestore.splice(0)) restore()
  useProgramDoc.getState().close()
  await cleanup()
  globalThis.fetch = originalGlobalFetch
  window.fetch = originalWindowFetch
})

function makeRouter(element: React.ReactNode, initialPath = '/spaces') {
  const root = createRootRoute({ component: Outlet })
  const spaces = createRoute({
    getParentRoute: () => root,
    path: '/spaces',
    component: () => <>{element}</>,
  })
  const keys = createRoute({
    getParentRoute: () => root,
    path: '/settings/keys',
    component: () => <div>Keys</div>,
  })
  const routeTree = root.addChildren([spaces, keys])
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
}

const transformNode: ProgramNode = {
  id: 'transform_1',
  block_id: 'theorem.media.image_transform',
  kind: 'rule',
  expression_root: 'image_transform',
  bypassed: false,
  muted: false,
  parameters: { width: 320, height: 180, grayscale: true },
  inputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null }],
  outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null }],
  contract: {
    id: 'contract:theorem.media.image_transform',
    name: 'Transform Image',
    version: '1.0.0',
    description: 'Resize, crop, and adjust a workspace image deterministically.',
    capabilities: [
      {
        name: 'image_transform',
        description: 'Deterministic local image transform',
        has_side_effects: false,
        input_schema: {
          type: 'object',
          properties: {
            width: { type: 'integer', minimum: 16, maximum: 4096 },
            height: { type: 'integer', minimum: 16, maximum: 4096 },
            brightness: { type: 'number', minimum: -1, maximum: 1 },
            grayscale: { type: 'boolean' },
          },
        },
      },
    ],
  },
}

const htmlAppNode: ProgramNode = {
  id: 'publish_html_1',
  block_id: 'theorem.artifact.publish_html_app',
  kind: 'sink',
  sink_id: 'theorem.artifact.publish_html_app',
  asserts: false,
  effect: 'advisory',
  bypassed: false,
  muted: false,
  parameters: { title: 'Preview Board' },
  inputs: [{ id: 'media', shape_id: 'theorem.media.asset.v1', column_contract: null }],
  outputs: [{ id: 'artifact', shape_id: 'theorem.artifact.v1', column_contract: null }],
  contract: {
    id: 'contract:theorem.artifact.publish_html_app',
    name: 'Publish HTML App',
    version: '1.0.0',
    description: 'Publish an interactive HTML app artifact.',
    capabilities: [
      {
        name: 'publish_html_app',
        description: 'Publish HTML App',
        has_side_effects: false,
        input_schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            html_template: { type: 'string', 'x-control': 'code', 'x-language': 'html' },
          },
        },
      },
    ],
  },
}

const sampleProgram: ProgramDefinition = {
  tenant_id: 'tenant-test',
  name: 'Image pipeline',
  intent: 'Resize an image and publish an interactive preview',
  authority: 'advisory',
  environment: { bindings: [] },
  trigger: { kind: 'graph_change', labels: [], properties: [] },
  budget: { max_invocations: 24, window_seconds: 3600, max_cost_microunits: 1000000 },
  approval: { mode: 'require_each_run', grant_ids: [] },
  nodes: [transformNode, htmlAppNode],
  edges: [
    {
      id: 'e1',
      from_node: 'transform_1',
      from_port: 'asset',
      to_node: 'publish_html_1',
      to_port: 'media',
    },
  ],
  metadata: {},
}

function openSampleDoc() {
  useProgramDoc.getState().open(
    {
      node_id: 'program-draft:test:img',
      content_id: 'sha256:img',
      layout: {},
      program: sampleProgram,
    },
    { transform_1: { x: 0, y: 0 }, publish_html_1: { x: 320, y: 0 } },
  )
}

describe('Computational Workbench 1.0 & Spaces absorption', () => {
  test('ComputeMachinePopover surfaces GPU machines directly from /api/chat/v1/machines', async () => {
    mockFetch(async (input: RequestInfo | URL) => {
      const url = urlOf(input)
      if (url.includes('/api/chat/v1/machines')) {
        return new Response(
          JSON.stringify({
            machines: [
              {
                id: 'gpu-1',
                name: 'RunPod RTX 4090',
                url: 'https://gpu.example.com',
                capabilities: ['spatial_3d', 'qwen_controlnet'],
                status: 'ready',
                hasToken: true,
              },
            ],
            storable: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({}), { status: 200 })
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = makeRouter(
      <QueryClientProvider client={client}>
        <ComputeMachinePopover variant="pill" highlightWhenEmpty />
      </QueryClientProvider>,
    )
    const { container } = await render(<RouterProvider router={router} />)
    await waitFor(() => container.textContent.includes('RunPod RTX 4090'))
    expect(container.textContent).toContain('RunPod RTX 4090')
  })

  test('SpacesSidebar shows free canvases alongside Space-grouped canvases and GPU footer', async () => {
    mockFetch(async (input: RequestInfo | URL) => {
      const url = urlOf(input)
      if (url.includes('/api/chat/v1/bootstrap')) {
        return new Response(JSON.stringify({ csrfToken: 'csrf-1' }), { status: 200 })
      }
      if (url.includes('/api/chat/v1/projects')) {
        return new Response(
          JSON.stringify({
            items: [
              { projectId: 'proj-design', title: 'Design Studio', isInbox: false },
              { projectId: 'proj-inbox', title: 'Chats', isInbox: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (
        url.includes('/api/chat/v1/sidebar') ||
        url.includes('/api/chat/v1/organization')
      ) {
        return new Response(
          JSON.stringify({
            librarian: { state: 'idle' },
            projects: [
              { projectId: 'proj-design', title: 'Design Studio', isInbox: false, createdBy: 'user', threadCount: 0, outputCount: 0, brief: false },
              { projectId: 'proj-inbox', title: 'Chats', isInbox: true, createdBy: 'system', threadCount: 0, outputCount: 0, brief: false },
            ],
            threads: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes('/api/spaces/v1/canvases')) {
        return new Response(JSON.stringify({ canvases: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/api/chat/v1/machines')) {
        return new Response(JSON.stringify({ machines: [], storable: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ views: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })

    // The canvases Spaces lists come from the canvas host: one free, one in a Space.
    const restoreTransport = setPatchTransport(async (request) =>
      request.action === 'list'
        ? {
            result: 'patches',
            patches: [
              {
                id: 'patch-free',
                title: 'Quick Scratchpad',
                revision: 1,
                updated_at: '2026-12-01T00:00:00Z',
                node_count: 0,
              },
              {
                id: 'patch-1',
                title: 'Portrait Lighting Pipeline',
                space_id: 'space:project:proj-design',
                revision: 3,
                updated_at: '2026-12-01T00:00:00Z',
                node_count: 4,
              },
            ],
          }
        : { result: 'refused', code: 'not_found', message: 'not in this test' },
    )
    afterEachRestore.push(restoreTransport)

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = makeRouter(
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <SpacesSidebar />
        </SidebarProvider>
      </QueryClientProvider>,
    )
    const { container } = await render(<RouterProvider router={router} />)
    await waitFor(
      () =>
        container.textContent.includes('Design Studio') &&
        container.textContent.includes('Portrait Lighting Pipeline') &&
        container.textContent.includes('Quick Scratchpad'),
    )
    expect(container.textContent).toContain('New canvas')
    expect(container.textContent).toContain('Spaces')
    expect(container.textContent).toContain('Design Studio')
    expect(container.textContent).toContain('Portrait Lighting Pipeline')
    expect(container.textContent).toContain('Canvases')
    expect(container.textContent).toContain('Quick Scratchpad')
    // The GPU control is at the sidebar's foot now (shell/sidebar-foot.test.tsx),
    // not in the Spaces list.
    expect(container.textContent).not.toContain('Connect GPU')
    // Inbox project ('Chats') must not appear under Spaces, and Spaces must sit above Canvases.
    expect(container.textContent).not.toContain('Chats')
    const list = container.querySelector(
      '[aria-label="Spaces and canvases"]',
    )!
    expect(list.textContent.indexOf('Design Studio')).toBeLessThan(
      list.textContent.indexOf('Quick Scratchpad'),
    )
    // The top is the chat sidebar's: a search row with two icon actions beside it,
    // then the header for what is open, above the list.
    const search = container.querySelector('[data-sidebar-search] [role="search"]')!
    expect(search.querySelector('input[role="combobox"]')).toBeTruthy()
    expect(search.querySelector('button[aria-label="New space"]')).toBeTruthy()
    expect(search.querySelector('button[aria-label="New canvas"]')).toBeTruthy()
    expect(container.querySelector('[role="listbox"]')!.getAttribute('aria-label')).toBe(
      'Canvases',
    )
    const header = container.querySelector('[data-slot="context-header"]')!
    expect(
      search.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      header.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    // With no canvas open it is the Space: its figures and the one thing to do.
    expect(header.getAttribute('data-kind')).toBe('Space')
    expect(header.querySelector('h2')!.textContent).toBe('Design Studio')
    expect(
      [...header.querySelectorAll('dl > div')].map(
        (fact) =>
          `${fact.querySelector('dt')!.textContent}=${fact.querySelector('dd')!.textContent}`,
      ),
    ).toEqual(['Canvases=1', 'Boards=0', 'Spaces=1'])
    expect(
      [...header.querySelectorAll('footer button')].map((b) => b.textContent),
    ).toEqual(['New canvas'])
    // Canvas rows carry @dnd-kit draggable role description.
    expect(
      container.querySelectorAll('[aria-roledescription="draggable"]').length,
    ).toBeGreaterThanOrEqual(2)
  })

  test('Image node renders viewer-first upload control and Generate Image exposes editable Prompt textarea when prompt port is unwired', async () => {
    openSampleDoc()
    const imageNode: ProgramNode = {
      id: 'source-image',
      block_id: 'theorem.media.image_input',
      kind: 'source',
      selector: { plane: 'tenant_graph', label: 'TheoremMediaAsset', predicates: {} },
      bypassed: false,
      muted: false,
      parameters: { assetId: '' },
      inputs: [],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null }],
      contract: {
        id: 'contract:theorem.media.image_input',
        name: 'Image',
        version: '1.0.0',
        description: 'Upload a durable image asset.',
        capabilities: [
          {
            name: 'image_input',
            description: 'Upload image',
            has_side_effects: false,
            input_schema: {
              type: 'object',
              properties: {
                assetId: { type: 'string', title: 'Image', 'x-control': 'image_upload' },
              },
            },
          },
        ],
      },
    }
    const genNode: ProgramNode = {
      id: 'gen-1',
      block_id: 'theorem.media.image_generate',
      kind: 'sink',
      sink_id: 'theorem.media.image_generate',
      asserts: false,
      effect: 'advisory',
      bypassed: false,
      muted: false,
      parameters: { prompt: 'Warm concrete courtyard' },
      inputs: [{ id: 'prompt', shape_id: 'theorem.text.v1', column_contract: null }],
      outputs: [{ id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null }],
      contract: {
        id: 'contract:theorem.media.image_generate',
        name: 'Generate Image',
        version: '1.0.0',
        description: 'Generate an image from a prompt.',
        capabilities: [
          {
            name: 'image_generate',
            description: 'Generate image',
            has_side_effects: false,
            input_schema: {
              type: 'object',
              properties: {
                prompt: { type: 'string', title: 'Prompt', 'x-control': 'textarea' },
              },
            },
          },
        ],
      },
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const imgView = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProgramNodeView
            id="source-image"
            type="program"
            selected={false}
            zIndex={0}
            isConnectable
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            dragging={false}
            selectable
            deletable
            draggable
            data={{ node: imageNode, liveness: 'dormant', connected: [] }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(imgView.container.querySelector('[data-slot="image-upload-control"]')).toBeTruthy()
    expect(imgView.container.textContent).toContain('Upload image')
    expect(imgView.container.querySelector('[data-slot-direction="out"]')).toBeTruthy()
    await imgView.unmount()

    const genView = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProgramNodeView
            id="gen-1"
            type="program"
            selected={false}
            zIndex={0}
            isConnectable
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            dragging={false}
            selectable
            deletable
            draggable
            data={{ node: genNode, liveness: 'dormant', connected: [] }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    const promptTextarea = genView.container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Prompt"]',
    )
    expect(promptTextarea).toBeTruthy()
    expect(promptTextarea?.value).toBe('Warm concrete courtyard')
    await genView.unmount()
  })

  test('Unified canvas supports free <-> Space membership, 4-pillar StartPanel placement, and typed Object/Artifact/Document cards', async () => {
    openSampleDoc()

    // Assign free canvas into a Space, then detach back to free
    useProgramDoc.getState().setSpaceMembership({
      projectId: 'proj-design',
      spaceId: 'space:proj-design',
    })
    expect(useProgramDoc.getState().program?.metadata.project_id).toBe('proj-design')
    expect(useProgramDoc.getState().program?.metadata.space_id).toBe('space:proj-design')

    useProgramDoc.getState().setSpaceMembership({
      projectId: undefined,
      spaceId: undefined,
    })
    expect(useProgramDoc.getState().program?.metadata.project_id).toBeUndefined()
    expect(useProgramDoc.getState().program?.metadata.space_id).toBeUndefined()

    // StartPanel surfaces all 4 pillars (Objects, Documents, Programs, Artifacts) on an open canvas
    mockFetch(async () =>
      new Response(JSON.stringify({ ok: true, result: { ok: true, result: { starters: [] } } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const startRouter = makeRouter(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <StartPanel
            message="Start your canvas"
            action="Add to canvas"
            onAction={() => {}}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    const startView = await render(<RouterProvider router={startRouter} />)
    await waitFor(() => startView.container.textContent.includes('Objects'))
    expect(startView.container.textContent).toContain('Objects')
    expect(startView.container.textContent).toContain('Documents')
    expect(startView.container.textContent).toContain('Programs')
    expect(startView.container.textContent).toContain('Artifacts')

    const docsButton = Array.from(
      startView.container.querySelectorAll('button'),
    ).find((b) => b.textContent.includes('Documents'))
    expect(docsButton).toBeTruthy()
    // A new document is a page note, which Theorem makes: the note routes answer from an in-memory vault.
    const vault = fakeVault({}, { pages: true }).install()
    try {
      await act(async () => {
        docsButton?.click()
      })
      // Written first, then pointed at by the layout, which keeps no text of its own for it.
      await waitFor(() => useProgramDoc.getState().layout.notes?.length === 1)
    } finally {
      vault()
    }
    const placed = useProgramDoc.getState().layout.notes![0]!
    expect(placed.documentId).toBeTruthy()
    expect(placed.text).toBeUndefined()
    await startView.unmount()

    // NoteNodeView classifies Object, Artifact, and Document cards cleanly on the shared canvas
    const objectCard = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <NoteNodeView
            id="card-obj"
            type="note"
            selected={false}
            zIndex={0}
            isConnectable={false}
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            dragging={false}
            selectable
            deletable
            draggable
            data={{
              note: {
                id: 'card-obj',
                x: 0,
                y: 0,
                width: 400,
                height: 280,
                text: '```theorem-embed\n{"kind":"collection","id":"col-1","layout":"table"}\n```',
              },
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(
      objectCard.container
        .querySelector('[data-slot="canvas-block-card"]')
        ?.getAttribute('data-block-pillar'),
    ).toBe('OBJECT')
    expect(objectCard.container.querySelectorAll('.font-mono').length).toBe(0)
    await objectCard.unmount()

    const artifactCard = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <NoteNodeView
            id="card-art"
            type="note"
            selected={false}
            zIndex={0}
            isConnectable={false}
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            dragging={false}
            selectable
            deletable
            draggable
            data={{
              note: {
                id: 'card-art',
                x: 0,
                y: 0,
                width: 400,
                height: 280,
                text: '```theorem-embed\n{"kind":"artifact","id":"art-1"}\n```',
              },
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(
      artifactCard.container
        .querySelector('[data-slot="canvas-block-card"]')
        ?.getAttribute('data-block-pillar'),
    ).toBe('ARTIFACT')
    await artifactCard.unmount()
  })

  test('ProgramNodeView renders ComfyUI two-column slots, live execution progress strip, bypass/mute header badges, and image preview hover actions', async () => {
    openSampleDoc()
    useProgramDoc.setState({
      receipt: {
        run_id: 'run:preview',
        program_id: 'sha256:img',
        receipt_id: 'rcpt:preview',
        validation: { program_id: 'sha256:img', checks: [] },
        events: [],
        final_liveness: { transform_1: 'running' },
        tweak_overlay: {},
        runtime_receipts: {},
        inspections: {
          transform_1: {
            node_id: 'transform_1',
            pinned: false,
            stale: false,
            outputs: {
              storage: 'inline',
              value: {
                assetId: 'asset:transformed-2',
                contentUrl: '/api/media/v1/assets/asset:transformed-2',
                width: 512,
                height: 256,
              },
            },
          },
        },
      },
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProgramNodeView
            id="transform_1"
            type="program"
            selected={false}
            zIndex={0}
            isConnectable
            positionAbsoluteX={0}
            positionAbsoluteY={0}
            dragging={false}
            selectable
            deletable
            draggable
            data={{
              node: { ...transformNode, bypassed: true },
              liveness: 'running',
              connected: ['out:asset'],
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )

    // Two-column ComfyUI NodeSlots strip: input on left, output on right
    const slots = container.querySelector('[data-part="node-slots"]')
    expect(slots).toBeTruthy()
    expect(slots?.querySelectorAll('[data-slot-direction="in"]').length).toBe(1)
    expect(slots?.querySelectorAll('[data-slot-direction="out"]').length).toBe(1)
    // Live executing progress bar directly under header
    expect(container.querySelector('[data-slot="node-progress-bar"]')).toBeTruthy()
    // Bypassed header pill + resolution badge + download & Split output hover actions
    expect(container.textContent).toContain('Bypassed')
    expect(container.textContent).toContain('512 × 256')
    expect(container.querySelector('a[download="transform_1.png"]')).toBeTruthy()
    expect(container.querySelector('button[aria-label="View transform_1 in Split output"]')).toBeTruthy()
    expect(container.querySelectorAll('.font-mono').length).toBe(0)
  })

  test('SelectionBar provides ComfyUI SelectionToolbox actions (Bypass, Mute, Duplicate, Align) for 1+ selected nodes', async () => {
    openSampleDoc()
    useProgramDoc.getState().setSelection(['transform_1'])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    const single = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <SelectionBar />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(single.container.querySelector('[data-slot="selection-toolbox"]')).toBeTruthy()
    const bypassBtn = single.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Bypass selected"]',
    )
    expect(bypassBtn).toBeTruthy()
    await act(async () => {
      bypassBtn?.click()
    })
    expect(
      useProgramDoc.getState().program?.nodes.find((n) => n.id === 'transform_1')
        ?.bypassed,
    ).toBe(true)

    // Duplicate clones selected nodes + offsets position
    const dupBtn = single.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Duplicate selected"]',
    )
    expect(dupBtn).toBeTruthy()
    await act(async () => {
      dupBtn?.click()
    })
    expect(useProgramDoc.getState().program?.nodes.length).toBe(3)
    await single.unmount()

    // Multi-selection surfaces Align, Group, and Publish actions
    useProgramDoc.getState().setSelection(['transform_1', 'publish_html_1'])
    const multi = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <SelectionBar />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(multi.container.textContent).toContain('2 selected')
    expect(multi.container.querySelector('button[aria-label="Align and distribute"]')).toBeTruthy()
    expect(multi.container.querySelector('button[aria-label="Frame selected nodes in a group"]')).toBeTruthy()
    expect(multi.container.querySelector('button[aria-label="Publish selected nodes as a reusable block"]')).toBeTruthy()
  })
})
