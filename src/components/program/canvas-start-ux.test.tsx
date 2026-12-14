import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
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
})
