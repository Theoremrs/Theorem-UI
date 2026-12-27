// SOURCING: none — bun:test over ProgramNodeView for video output previews,
// matching download extensions, unknown media refusal, and live node progress.
import { afterEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import { act } from 'react'
import { cleanup, render } from '../../../test/blocks/render'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import { ProgramNodeView } from './program-node'

afterEach(async () => {
  await cleanup()
  useProgramDoc.getState().close()
})

const VIDEO_ID =
  'asset:sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
const POSTER_ID =
  'asset:sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'

const renderNode: ProgramNode = {
  id: 'render',
  block_id: 'theorem.video.blender_render',
  kind: 'rule',
  contract: {
    id: 'contract:theorem.video.blender_render',
    name: 'Render video',
    version: '1.0.0',
    description: 'Render scene to video',
    capabilities: [],
  },
  inputs: [],
  outputs: [{ id: 'video', shape_id: 'media:video' }],
  parameters: {},
  bypassed: false,
  muted: false,
} as unknown as ProgramNode

function openDocWithOutput(outputValue: unknown) {
  const program: ProgramDefinition = {
    tenant_id: 't',
    name: 'Video graph',
    intent: 'Render video',
    authority: 'advisory',
    environment: { bindings: [] },
    trigger: { kind: 'manual' },
    budget: { max_invocations: 10, window_seconds: 3600, max_cost_microunits: 1000 },
    approval: { mode: 'require_side_effects', grant_ids: [] },
    metadata: {},
    nodes: [renderNode],
    edges: [],
  }
  useProgramDoc.getState().open(
    { node_id: 'graph-video', content_id: 'c-1', program, layout: null },
    { render: { x: 0, y: 0 } },
  )
  if (outputValue !== undefined) {
    useProgramDoc.getState().report({
      run_id: 'run-vid-1',
      program_id: 'c-1',
      events: [],
      final_liveness: { render: 'dormant' },
      inspections: {
        render: {
          node_id: 'render',
          outputs: { storage: 'inline', value: outputValue as never },
        },
      },
    } as never)
  }
}

function renderNodeView(liveness: 'dormant' | 'running' = 'dormant') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ReactFlowProvider>
        <ProgramNodeView
          id="render"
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
            node: renderNode,
            liveness,
            connected: ['out:video'],
          }}
        />
      </ReactFlowProvider>
    </QueryClientProvider>,
  )
}

describe('ProgramNodeView video output and progress', () => {
  test('shows video with poster, play controls, matching download extension, and no <img>', async () => {
    openDocWithOutput({
      assetId: VIDEO_ID,
      mediaType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationS: 28.5,
      fps: 24,
      posterAssetId: POSTER_ID,
    })

    const { container } = await renderNodeView('dormant')
    const video = container.querySelector('video')
    expect(video).toBeTruthy()
    expect(video?.getAttribute('src')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(VIDEO_ID)}`,
    )
    expect(video?.getAttribute('poster')).toBe(
      `/api/media/v1/assets/${encodeURIComponent(POSTER_ID)}`,
    )
    expect(video?.hasAttribute('controls')).toBe(true)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a[download="render.mp4"]')).toBeTruthy()
  })

  test('matches download extension for video/webm', async () => {
    openDocWithOutput({
      assetId: VIDEO_ID,
      mediaType: 'video/webm',
    })
    const { container } = await renderNodeView('dormant')
    expect(container.querySelector('a[download="render.webm"]')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
  })

  test('refuses an unknown media type by name without rendering <img>', async () => {
    openDocWithOutput({
      assetId: VIDEO_ID,
      contentUrl: `/api/media/v1/assets/${encodeURIComponent(VIDEO_ID)}`,
      mediaType: 'application/x-unknown-binary',
    })
    const { container } = await renderNodeView('dormant')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'application/x-unknown-binary',
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('video')).toBeNull()
  })

  test('shows accessible progress bar and note while executing and hides it once settled', async () => {
    openDocWithOutput(undefined)
    useProgramDoc.getState().setRunProgress({
      nodeId: 'render',
      done: 120,
      total: 684,
      note: 'frame 120 of 684',
      atMs: 1767000000000,
    })

    const running = await renderNodeView('running')
    const bar = running.container.querySelector('progress')
    expect(bar).toBeTruthy()
    expect(bar?.getAttribute('aria-label')).toBe('Render video progress')
    expect(bar?.getAttribute('value')).toBe('120')
    expect(bar?.getAttribute('max')).toBe('684')
    expect(running.container.textContent).toContain('frame 120 of 684')
    expect(running.container.querySelectorAll('.font-mono').length).toBe(0)
    await running.unmount()

    await act(async () => {
      useProgramDoc.getState().runSettled()
    })
    const settled = await renderNodeView('dormant')
    expect(settled.container.querySelector('progress')).toBeNull()
    expect(settled.container.textContent).not.toContain('frame 120 of 684')
  })

  test('falls back to node id when a draft node has no contract name at runtime', async () => {
    const draftNode = {
      ...renderNode,
      contract: { capabilities: [] },
    } as unknown as ProgramNode
    openDocWithOutput(undefined)
    useProgramDoc.getState().setRunProgress({
      nodeId: 'render',
      done: 10,
      total: 100,
      note: 'frame 10 of 100',
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProgramNodeView
            id="render"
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
              node: draftNode,
              liveness: 'running',
              connected: ['out:video'],
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )
    expect(container.textContent).toContain('render')
    expect(container.querySelector('button[aria-label="Inspect render"]')).toBeTruthy()
    expect(container.querySelector('progress')?.getAttribute('aria-label')).toBe(
      'render progress',
    )
  })
})
