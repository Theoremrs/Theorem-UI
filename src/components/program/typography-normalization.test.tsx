import { afterEach, describe, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReactFlowProvider } from '@xyflow/react'
import { render } from '../../../test/blocks/render'
import { formatDisplayLabel } from '@/lib/program/parameters'
import { useProgramDoc } from '@/lib/program/store'
import type { ProgramDefinition, ProgramNode } from '@/lib/program/contracts'
import { NodeInspector } from './node-inspector'
import { ProgramNodeView } from './program-node'

const htmlAppNode: ProgramNode = {
  id: 'publish_html_app_1',
  block_id: 'theorem.artifact.publish_html_app',
  kind: 'sink',
  sink_id: 'theorem.artifact.publish_html_app',
  asserts: false,
  effect: 'advisory',
  bypassed: false,
  muted: false,
  parameters: {},
  inputs: [
    { id: 'data', shape_id: 'theorem.table.v1', column_contract: null },
    { id: 'media', shape_id: 'theorem.media_asset.v1', column_contract: null },
  ],
  outputs: [
    { id: 'artifact', shape_id: 'theorem.artifact.v1', column_contract: null },
  ],
  contract: {
    id: 'contract:theorem.artifact.publish_html_app',
    name: 'Publish HTML App',
    version: '1.0.0',
    description: 'Publish an HTML app artifact.',
    capabilities: [
      {
        name: 'publish_html_app',
        description: 'Publish a canonical HTML app.',
        has_side_effects: false,
        input_schema: {
          type: 'object',
          properties: {
            artifact_id: { type: 'string' },
            title: { type: 'string' },
            html_template: { type: 'string' },
          },
        },
      },
    ],
  },
}

const program: ProgramDefinition = {
  tenant_id: 'tenant-test',
  name: 'Test artifact graph',
  intent: 'Verify normalized typography',
  authority: 'advisory',
  environment: { bindings: [] },
  trigger: { kind: 'graph_change', labels: [], properties: [] },
  budget: { max_invocations: 10, window_seconds: 60, max_cost_microunits: 100 },
  approval: { mode: 'require_each_run', grant_ids: [] },
  nodes: [htmlAppNode],
  edges: [],
  metadata: {},
}

afterEach(() => {
  useProgramDoc.getState().close()
})

describe('canvas typography and capitalization normalization', () => {
  test('formatDisplayLabel capitalizes snake_case, camelCase, and preserves human titles', () => {
    expect(formatDisplayLabel('artifact_id')).toBe('Artifact ID')
    expect(formatDisplayLabel('title')).toBe('Title')
    expect(formatDisplayLabel('html_template')).toBe('HTML template')
    expect(formatDisplayLabel('sink_id')).toBe('Sink ID')
    expect(formatDisplayLabel('asserts')).toBe('Asserts')
    expect(formatDisplayLabel('effect')).toBe('Effect')
    expect(formatDisplayLabel('data')).toBe('Data')
    expect(formatDisplayLabel('media')).toBe('Media')
    expect(formatDisplayLabel('artifact')).toBe('Artifact')
    expect(formatDisplayLabel('photoAssetIds')).toBe('Photo asset IDs')
    expect(formatDisplayLabel('trueCfgScale')).toBe('True CFG scale')
    expect(formatDisplayLabel('pose_landmarks')).toBe('Pose landmarks')
    expect(formatDisplayLabel('Subject photos (3D)')).toBe('Subject photos (3D)')
  })

  test('NodeInspector capitalizes Configuration labels and uses uniform IBM Plex Sans controls', async () => {
    useProgramDoc.getState().open(
      {
        node_id: 'draft:1',
        content_id: 'program:test',
        program,
        layout: {},
      },
      { publish_html_app_1: { x: 0, y: 0 } },
    )
    useProgramDoc.getState().select('publish_html_app_1')

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container, unmount } = await render(
      <QueryClientProvider client={client}>
        <NodeInspector />
      </QueryClientProvider>,
    )

    const text = container.textContent ?? ''
    expect(text).toContain('Artifact ID')
    expect(text).toContain('Title')
    expect(text).toContain('HTML template')
    expect(text).toContain('Sink ID')
    expect(text).toContain('Asserts')
    expect(text).toContain('Effect')
    expect(text).toContain('Advisory')
    // Single-line sink_id and effect inside Configuration should use clean Input / Choice controls, not resizable textareas.
    const configHeading = Array.from(container.querySelectorAll('h3')).find(
      (el) => el.textContent === 'Configuration',
    )
    const configSection =
      configHeading?.closest('[data-sidebar="group"]') ??
      configHeading?.closest('header')?.parentElement ??
      null
    expect(configSection).not.toBeNull()
    expect(configSection?.querySelectorAll('textarea').length).toBe(0)
    expect(configSection?.querySelector('input[aria-label="Sink ID"]')).not.toBeNull()
    expect(configSection?.querySelector('input[aria-label="Artifact ID"]')).not.toBeNull()
    expect(configSection?.querySelector('[aria-label="Effect"]')).not.toBeNull()

    await unmount()
  })

  test('ProgramNodeView renders capitalized ports and parameters without font-mono', async () => {
    useProgramDoc.getState().open(
      {
        node_id: 'draft:1',
        content_id: 'program:test',
        program,
        layout: {},
      },
      { publish_html_app_1: { x: 0, y: 0 } },
    )

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const { container, unmount } = await render(
      <QueryClientProvider client={client}>
        <ReactFlowProvider>
          <ProgramNodeView
            id="publish_html_app_1"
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
              node: htmlAppNode,
              liveness: 'dormant',
            }}
          />
        </ReactFlowProvider>
      </QueryClientProvider>,
    )

    const text = container.textContent ?? ''
    expect(text).toContain('Data')
    expect(text).toContain('Media')
    expect(text).toContain('Artifact')
    // Internal auto-allocated artifact_id is kept out of the viewer-first node card.
    expect(text).not.toContain('Artifact ID')
    expect(text).toContain('Title')
    expect(text).toContain('HTML template')
    // Zero font-mono classes on the canvas node card.
    expect(container.querySelectorAll('.font-mono').length).toBe(0)

    await unmount()
  })
})
