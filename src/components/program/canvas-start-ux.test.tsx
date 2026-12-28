import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { act } from 'react'
import { installMediaFake } from '../../../test/media-theorem'
import { ProposalReview } from './proposal-review'
import { StartPanel } from './start-panel'
import { useProgramDoc } from '@/lib/program/store'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const originalWindowFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

afterEach(async () => {
  useProgramDoc.getState().close()
  await cleanup()
  window.fetch = originalWindowFetch
})

describe('Canvas start UX & ProposalReview resilience', () => {
  test('ProposalReview does not overlay unsupported or empty-canvas errors', async () => {
    const calls: string[] = []
    window.fetch = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      calls.push(url)
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            message: 'programmable_graph action proposals is not supported',
          },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:empty',
        content_id: 'sha256:empty',
        layout: null,
        program: {
          tenant_id: 'test',
          name: 'Untitled graph',
          intent: '',
          authority: 'advisory',
          environment: { bindings: [] },
          trigger: { kind: 'graph_change', labels: [], properties: [] },
          budget: {
            max_invocations: 1,
            window_seconds: 60,
            max_cost_microunits: 1,
          },
          approval: { mode: 'require_each_run', grant_ids: [] },
          nodes: [],
          edges: [],
          metadata: {},
        },
      },
      {},
    )

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProposalReview />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )

    // Empty graph should not even query proposals or render any error alert.
    expect(calls.length).toBe(0)
    expect(container.textContent).not.toContain('is not supported')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  test('StartPanel renders scannable template cards and primary Add node action', async () => {
    window.fetch = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url
      if (url.includes('/api/chat/v1/bootstrap')) {
        return new Response(JSON.stringify({ csrfToken: 'csrf-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      // Only the program tools answer with programs; anything else (the
      // organization, for one) is not in this test.
      if (!url.includes('/api/environment/v1/tools/'))
        return new Response(JSON.stringify({ error: 'not_in_this_test' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            ok: true,
            result: {
              programs: [
                {
                  tenant_id: 'test',
                  name: 'Spatial Human Conditioning',
                  intent:
                    'Fuse reference photos into a 3D rig and render conditioned passes.',
                  authority: 'advisory',
                  environment: { bindings: [] },
                  trigger: { kind: 'graph_change', labels: [], properties: [] },
                  budget: {
                    max_invocations: 1,
                    window_seconds: 60,
                    max_cost_microunits: 1,
                  },
                  approval: { mode: 'require_each_run', grant_ids: [] },
                  nodes: [
                    {
                      id: 'refs',
                      kind: 'source',
                      block_id: 'theorem.spatial.photo_references',
                      label: 'Photos',
                      inputs: [],
                      outputs: [],
                      parameters: {},
                    },
                    {
                      id: 'gen',
                      kind: 'rule',
                      block_id: 'theorem.spatial.qwen_controlnet_generate',
                      label: 'Generate',
                      inputs: [],
                      outputs: [],
                      parameters: {},
                    },
                  ],
                  edges: [],
                  metadata: {},
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as unknown as typeof fetch

    let addClicked = false
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <StartPanel
            message="Start a graph"
            action="Add node"
            onAction={() => {
              addClicked = true
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )

    await waitFor(
      () =>
        container.textContent?.includes('Spatial Human Conditioning') &&
        container.textContent?.includes('2 nodes'),
    )
    expect(container.textContent).toContain('Start a graph')
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add node'),
    )
    expect(addBtn).toBeTruthy()
    addBtn?.click()
    expect(addClicked).toBe(true)
  })

  test('ProposalReview shows full compiler name, spells out hidden characters, holds Accept until settled, and lets Reject work at once', async () => {
    const actions: string[] = []
    const baseProgram = {
      tenant_id: 'test',
      name: 'Courtyard',
      intent: 'Render courtyard',
      authority: 'advisory' as const,
      environment: { bindings: [] },
      trigger: { kind: 'manual' as const },
      budget: {
        max_invocations: 1,
        window_seconds: 60,
        max_cost_microunits: 1,
      },
      approval: { mode: 'require_each_run' as const, grant_ids: [] },
      nodes: [
        {
          id: 'n1',
          block_id: 'theorem.media.image_generate',
          kind: 'rule' as const,
          expression_root: 'main',
          inputs: [],
          outputs: [],
          bypassed: false,
          muted: false,
          contract: {
            id: 'theorem.media.image_generate',
            name: 'Generate image',
            version: '1.0.0',
            description: 'Generate an image',
            capabilities: [],
          },
          parameters: {},
        },
      ],
      edges: [],
      metadata: {},
    }
    const longCompiler = `compiler\u202E${'name-'.repeat(15)}end`
    const makePending = (over: Record<string, unknown> = {}) => ({
      proposal_id: 'prop-1',
      acceptable: true,
      refusal: null,
      proposal: {
        compiler_id: longCompiler,
        source_intent: 'Update\u00A0graph\u200Bintent\nline 2',
        proposed_program: baseProgram,
      },
      diff: {
        node_ids_only_in_right: ['added\u202Enode, fake_second'],
        node_ids_only_in_left: [],
        changed_node_ids: [],
        edge_ids_only_in_right: [],
        edge_ids_only_in_left: [],
        metadata_changed: false,
        authority_changed: false,
      },
      ...over,
    })
    let pendingList = [makePending()]
    const fake = installMediaFake({
      tools: {
        proposals: () => {
          actions.push('proposals')
          return { proposals: pendingList }
        },
        accept_proposal: () => {
          actions.push('accept_proposal')
          pendingList = []
          return {
            compiler_id: 'plain-compiler',
            program_id: 'prog-2',
            receipt_id: 'rcpt-2',
          }
        },
        reject_proposal: () => {
          actions.push('reject_proposal')
          pendingList = []
          return { proposal_id: 'prop-1', status: 'rejected' }
        },
      },
    })
    try {
      useProgramDoc.getState().open(
        {
          node_id: 'graph-1',
          content_id: 'sha256:1',
          layout: null,
          program: baseProgram,
        },
        {},
      )
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const { container } = await render(
        <QueryClientProvider client={client}>
          <ReactFlowProvider>
            <ProposalReview />
          </ReactFlowProvider>
        </QueryClientProvider>,
      )

      await waitFor(() => buttonNamed(container, 'Accept'))
      const heading = container.querySelector('h3')!
      expect(heading.className).not.toContain('truncate')
      expect(heading.textContent).toContain('compiler⟨U+202E⟩')
      expect(heading.textContent).toContain('end')
      expect(container.textContent).toContain(
        'Update⟨U+00A0⟩graph⟨U+200B⟩intent\nline 2',
      )
      // Items are rendered separately so an ID containing ", " stays one item.
      const addedItems = [
        ...container.querySelectorAll('ul[aria-label="Adds nodes"] li'),
      ].map((li) => li.textContent)
      expect(addedItems).toEqual(['added⟨U+202E⟩node, fake_second'])

      // Accept is held during the 500 ms settle window.
      const acceptBtn = buttonNamed(container, 'Accept')!
      expect(acceptBtn.getAttribute('aria-disabled')).toBe('true')
      await click(acceptBtn)
      expect(actions).not.toContain('accept_proposal')

      // Reject works immediately once a reason is provided.
      const textarea = container.querySelector('textarea')!
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          'value',
        )!.set!.call(textarea, 'Not now')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const rejectBtn = await waitFor(() => {
        const btn = buttonNamed(container, 'Reject')
        return btn && !btn.disabled ? btn : undefined
      })
      await click(rejectBtn)
      await waitFor(() => actions.includes('reject_proposal'))
      await cleanup()

      // Ordinary proposal renders unchanged and accepts once settled.
      pendingList = [
        makePending({
          proposal_id: 'prop-2',
          proposal: {
            compiler_id: 'plain-compiler',
            source_intent: 'Adjust lighting',
            proposed_program: baseProgram,
          },
          diff: {
            node_ids_only_in_right: ['n2'],
            node_ids_only_in_left: [],
            changed_node_ids: [],
            edge_ids_only_in_right: [],
            edge_ids_only_in_left: [],
            metadata_changed: false,
            authority_changed: false,
          },
        }),
      ]
      const client2 = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      const ordinary = await render(
        <QueryClientProvider client={client2}>
          <ReactFlowProvider>
            <ProposalReview />
          </ReactFlowProvider>
        </QueryClientProvider>,
      )
      await waitFor(() => buttonNamed(ordinary.container, 'Accept'))
      expect(ordinary.container.textContent).toContain(
        'Proposal from plain-compiler',
      )
      expect(ordinary.container.textContent).toContain('Adjust lighting')
      expect(ordinary.container.textContent).not.toContain('⟨U+')
      const acceptOrdinary = await waitFor(() => {
        const btn = buttonNamed(ordinary.container, 'Accept')
        return btn && btn.getAttribute('aria-disabled') !== 'true'
          ? btn
          : undefined
      })
      await click(acceptOrdinary)
      await waitFor(() => actions.includes('accept_proposal'))
    } finally {
      fake.restore()
    }
  })
})
