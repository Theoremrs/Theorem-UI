// Focused behavioral tests for Computational Workbench 1.0 & Spaces absorbing Canvas:
// - WorkbenchDock toolbar semantics, toggle aria-pressed, and 1-click Fix trigger
// - ContextualInspector closed-at-rest, Parameters+Output primary tabs, `<details>`
//   secondary disclosures, zero scalar `<input type="range">` sliders
// - WorkbenchOutputStage live image/HTML/metrics/empty projections from receipt
// - ComputeMachinePopover live GPU machine connectivity via `/api/chat/v1/machines`
// - SpacesSidebar grouping canvases under Spaces mirroring Chat Projects -> Threads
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
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { ComputeMachinePopover } from './compute-machine-popover'
import { ContextualInspector } from './contextual-inspector'
import { NoteNodeView } from './program-annotations'
import { ProgramNodeView } from './program-node'
import { SelectionBar } from './selection-bar'
import { StartPanel } from './start-panel'
import { WorkbenchDock } from './workbench-dock'
import { WorkbenchOutputStage } from './workbench-output-stage'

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

afterEach(async () => {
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
  test('WorkbenchDock exposes toolbar semantics, toggle-only aria-pressed, and 1-click Fix trigger', async () => {
    openSampleDoc()
    useProgramDoc.getState().setVerdict({
      status: 'refused',
      code: 'graph_change_trigger_unbounded',
      message: 'graph_change triggers require at least one label or property',
      nodeIds: [],
    })

    let mode: 'graph' | 'split' | 'output' = 'graph'
    let inspectorOpen = false
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = makeRouter(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <WorkbenchDock
            representation={mode}
            onChangeRepresentation={(next) => {
              mode = next
            }}
            inspectorOpen={inspectorOpen}
            onToggleInspector={() => {
              inspectorOpen = !inspectorOpen
            }}
            canvasViewId="program-view:test"
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )

    const { container } = await render(<RouterProvider router={router} />)
    const toolbar = await waitFor(() =>
      container.querySelector<HTMLElement>('[role="toolbar"]'),
    )
    expect(toolbar).toBeTruthy()
    // Live status region must stay outside role="toolbar" (Modern Web Guidance).
    const statusRegion = container.querySelector('[role="status"]')
    expect(statusRegion).toBeTruthy()
    expect(toolbar.contains(statusRegion)).toBe(false)

    // Action buttons (Add, Run) must NOT carry aria-pressed; toggle buttons (Graph, Split, Output, Inspect) MUST.
    const buttons = Array.from(toolbar.querySelectorAll('button'))
    const addBtn = buttons.find((b) => b.textContent?.includes('Add'))
    const runBtn = buttons.find((b) => b.textContent?.includes('Run'))
    const graphBtn = buttons.find((b) => b.textContent?.trim() === 'Graph')
    const inspectBtn = buttons.find((b) => b.textContent?.includes('Inspect'))
    expect(addBtn?.hasAttribute('aria-pressed')).toBe(false)
    expect(runBtn?.hasAttribute('aria-pressed')).toBe(false)
    expect(graphBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(inspectBtn?.getAttribute('aria-pressed')).toBe('false')

    // Actionable diagnostic pill offers 1-click Fix trigger for unbounded graph_change.
    const fixBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Fix trigger'),
    )
    expect(fixBtn).toBeTruthy()
    await act(async () => {
      fixBtn?.click()
    })
    const fixedTrigger = useProgramDoc.getState().program?.trigger
    expect(fixedTrigger?.kind).toBe('graph_change')
    if (fixedTrigger?.kind === 'graph_change') {
      expect(fixedTrigger.labels.length).toBeGreaterThan(0)
    }

    // Regression guard: toggling run.active false -> true must never violate Rules of Hooks.
    await act(async () => {
      useProgramDoc.getState().beginRun('run:live-1')
    })
    await waitFor(() => container.textContent?.includes('Running…'))
    expect(container.textContent).toContain('Running…')
  })

  test('ContextualInspector stays closed at rest, prioritizes Parameters+Output, tucks engineering tools in <details>, and uses zero scalar sliders', async () => {
    openSampleDoc()
    useProgramDoc.getState().select('transform_1')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    // Closed at rest
    const closed = await render(
      <QueryClientProvider client={client}>
        <ContextualInspector
          open={false}
          pinned={false}
          onClose={() => {}}
          onTogglePin={() => {}}
          onOpenSplit={() => {}}
          onRun={() => {}}
          running={false}
        />
      </QueryClientProvider>,
    )
    expect(closed.container.querySelector('[data-slot="contextual-inspector"]')).toBeNull()
    await closed.unmount()

    // Open on demand
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ContextualInspector
          open={true}
          pinned={false}
          onClose={() => {}}
          onTogglePin={() => {}}
          onOpenSplit={() => {}}
          onRun={() => {}}
          running={false}
        />
      </QueryClientProvider>,
    )
    const aside = container.querySelector('[data-slot="contextual-inspector"]')
    expect(aside).toBeTruthy()
    expect(aside?.textContent).toContain('Transform Image')
    expect(aside?.textContent).toContain('Parameters')
    expect(aside?.textContent).toContain('Output')

    // Zero ordinary scalar <input type="range"> sliders (CW-06)
    expect(aside?.querySelectorAll('input[type="range"]').length).toBe(0)

    // Secondary diagnostics are tucked inside collapsed <details> disclosures; zero Permission/Only advise jargon.
    expect(aside?.textContent).not.toContain('Only advise')
    const details = Array.from(aside?.querySelectorAll('details') ?? [])
    expect(details.length).toBeGreaterThanOrEqual(3)
    for (const disclosure of details) {
      expect(disclosure.hasAttribute('open')).toBe(false)
    }
    const summaries = details.map((d) => d.querySelector('summary')?.textContent ?? '')
    expect(summaries.some((s) => s.includes('Graph Lisp'))).toBe(true)
    expect(summaries.some((s) => s.includes('Run log'))).toBe(true)
  })

  test('WorkbenchOutputStage shows honest empty state before run and renders live transformed image & HTML App iframe from receipt', async () => {
    openSampleDoc()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    let ran = false
    const empty = await render(
      <QueryClientProvider client={client}>
        <WorkbenchOutputStage
          onRun={() => {
            ran = true
          }}
          running={false}
        />
      </QueryClientProvider>,
    )
    expect(empty.container.textContent).toContain('has not run yet')
    const runBtn = Array.from(empty.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Run canvas'),
    )
    expect(runBtn).toBeTruthy()
    await act(async () => {
      runBtn?.click()
    })
    expect(ran).toBe(true)
    await empty.unmount()

    // Inject evaluated receipt outputs for Transform Image + Publish HTML App
    useProgramDoc.setState({
      receipt: {
        run_id: 'run:1',
        program_id: 'sha256:img',
        receipt_id: 'rcpt:1',
        validation: { program_id: 'sha256:img', checks: [] },
        events: [],
        final_liveness: { transform_1: 'dormant', publish_html_1: 'dormant' },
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
                assetId: 'asset:transformed-1',
                contentUrl: '/api/media/v1/assets/asset:transformed-1',
                width: 320,
                height: 180,
                originalWidth: 640,
                originalHeight: 360,
                originAssetId: 'asset:orig-1',
              },
            },
          },
          publish_html_1: {
            node_id: 'publish_html_1',
            pinned: false,
            stale: false,
            outputs: {
              storage: 'inline',
              value: {
                form: 'html-app',
                artifactId: 'html:publish_html_1',
                title: 'Preview Board',
                revision: 2,
                publication: {
                  html: '<!doctype html><html><body><h1>Live Preview</h1></body></html>',
                },
              },
            },
          },
        },
      },
    })
    useProgramDoc.getState().select('publish_html_1')

    const live = await render(
      <QueryClientProvider client={client}>
        <WorkbenchOutputStage onRun={() => {}} running={false} />
      </QueryClientProvider>,
    )
    const iframe = live.container.querySelector('iframe')
    expect(iframe).toBeTruthy()
    expect(iframe?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(iframe?.getAttribute('srcdoc')).toContain('Live Preview')

    // Switch focus to Transform Image node and verify real dimensions render
    await act(async () => {
      useProgramDoc.getState().select('transform_1')
    })
    await waitFor(() => live.container.textContent?.includes('320 × 180'))
    expect(live.container.textContent).toContain('320 × 180')
    expect(live.container.textContent).toContain('Derived')
  })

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
    await waitFor(() => container.textContent?.includes('RunPod RTX 4090'))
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
      if (url.includes('/api/environment/v1/tools/programmable_graph/call')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              ok: true,
              result: {
                programs: [
                  {
                    node_id: 'prog-free',
                    name: 'Quick Scratchpad',
                    node_count: 0,
                  },
                  {
                    node_id: 'prog-1',
                    name: 'Portrait Lighting Pipeline',
                    node_count: 4,
                    project_id: 'proj-design',
                  },
                ],
              },
            },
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
        container.textContent?.includes('Design Studio') &&
        container.textContent?.includes('Portrait Lighting Pipeline') &&
        container.textContent?.includes('Quick Scratchpad'),
    )
    expect(container.textContent).toContain('New canvas')
    expect(container.textContent).toContain('Spaces')
    expect(container.textContent).toContain('Design Studio')
    expect(container.textContent).toContain('Portrait Lighting Pipeline')
    expect(container.textContent).toContain('Canvases')
    expect(container.textContent).toContain('Quick Scratchpad')
    expect(container.textContent).toContain('Connect GPU')
    // Inbox project ('Chats') must not appear under Spaces, and Spaces must sit above Canvases.
    expect(container.textContent).not.toContain('Chats')
    expect(container.textContent!.indexOf('Design Studio')).toBeLessThan(
      container.textContent!.indexOf('Quick Scratchpad'),
    )
    // Search icon triggers Command Palette instead of an encapsulated white text input.
    expect(container.querySelector('input[aria-label="Search canvases"]')).toBeNull()
    expect(container.querySelector('button[aria-label="Search (⌘K)"]')).toBeTruthy()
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
    await waitFor(() => startView.container.textContent?.includes('Objects'))
    expect(startView.container.textContent).toContain('Objects')
    expect(startView.container.textContent).toContain('Documents')
    expect(startView.container.textContent).toContain('Programs')
    expect(startView.container.textContent).toContain('Artifacts')

    const docsButton = Array.from(
      startView.container.querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Documents'))
    expect(docsButton).toBeTruthy()
    await act(async () => {
      docsButton?.click()
    })
    expect(useProgramDoc.getState().layout.notes?.length).toBe(1)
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
