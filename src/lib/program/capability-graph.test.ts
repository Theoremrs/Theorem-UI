import { describe, expect, test } from 'bun:test'
import {
  capabilityNodeToCatalogEntry,
} from './capability-graph'
import type { CapabilityGraphNode } from './capability-graph'
import { PORT_COLOR, portClass } from './flow'

describe('capability-graph UI adapter & ComfyUI port colors', () => {
  test('converts executable operators and published compositions to CatalogEntry', () => {
    const executableOp: CapabilityGraphNode = {
      id: 'theorem.artifact.publish_observable',
      title: 'Publish Observable Artifact',
      role: 'executable_operation',
      family: 'artifact',
      summary: 'Publishes a reactive Observable notebook artifact.',
      owner: 'api::programmable_graph_artifacts',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:write'],
      effectClass: 'artifact_write',
      nodeKind: 'rule',
      inputs: [{ id: 'in', shapeId: 'theorem.metrics.v1', required: true }],
      outputs: [{ id: 'out', shapeId: 'theorem.artifact.observable.v1', required: true }],
      parameterSchema: { type: 'object', properties: { title: { type: 'string' } } },
    }
    const publishedComp: CapabilityGraphNode = {
      id: 'composition:program:sha256:abc123',
      title: 'Artifact Studio Pipeline',
      role: 'published_composition',
      family: 'composition',
      summary: 'Multi-pathway artifact composition.',
      owner: 'tool_register',
      executable: true,
      availability: 'executable',
      authorized: true,
      requiredScopes: ['graph:read'],
      effectClass: 'mixed',
      nodeKind: 'compound',
      inputs: [{ id: 'brief', shapeId: 'theorem.text.v1' }],
      outputs: [{ id: 'artifact', shapeId: 'theorem.artifact.mixed.v1' }],
      programId: 'program:sha256:abc123',
      toolName: 'artifact_studio_pipeline',
    }

    const opEntry = capabilityNodeToCatalogEntry(executableOp)
    expect(opEntry).toBeDefined()
    expect(opEntry?.id).toBe('theorem.artifact.publish_observable')
    expect(opEntry?.node_kind).toBe('rule')
    expect(opEntry?.input_ports[0]?.shape_id).toBe('theorem.metrics.v1')
    expect(opEntry?.output_ports[0]?.shape_id).toBe('theorem.artifact.observable.v1')

    const compEntry = capabilityNodeToCatalogEntry(publishedComp)
    expect(compEntry).toBeDefined()
    expect(compEntry?.node_kind).toBe('compound')
    expect(compEntry?.contract?.capabilities[0]?.name).toBe('artifact_studio_pipeline')
  })

  test('media effects follow the engine descriptor even without a legacy effectClass', () => {
    const source: CapabilityGraphNode = {
      id: 'theorem.media.image_input',
      title: 'Image',
      role: 'source',
      family: 'media',
      summary: 'Read an uploaded image',
      owner: 'api::media_generation',
      executable: true,
      availability: { state: 'executable' },
      authorized: true,
      requiredScopes: ['graph:read'],
      inputs: [],
      outputs: [{ id: 'asset', shapeId: 'theorem.media.asset.v1' }],
    }
    for (const effect of ['none', 'local', 'external'] as const) {
      const entry = capabilityNodeToCatalogEntry({ ...source, effect })
      expect(entry?.contract?.capabilities[0]?.has_side_effects).toBe(
        effect === 'external',
      )
      expect(entry?.effect).toBe(effect)
      expect(entry?.availability).toEqual({ state: 'executable' })
    }
    expect(
      capabilityNodeToCatalogEntry(source)?.contract?.capabilities[0]
        ?.has_side_effects,
    ).toBe(true)
  })

  test('strictly refuses non-executing authoring aids and runtime renderers', () => {
    const authoringAid: CapabilityGraphNode = {
      id: 'aid:openui-grammar',
      title: 'OpenUI Authoring Grammar',
      role: 'authoring_aid',
      family: 'authoring',
      summary: 'Non-executing syntax reference.',
      owner: 'artifact_capabilities',
      executable: false,
      availability: 'non_executing',
      authorized: true,
      requiredScopes: [],
      effectClass: 'none',
      inputs: [],
      outputs: [],
    }
    const runtimeRenderer: CapabilityGraphNode = {
      id: 'renderer:theorem-openui',
      title: 'OpenUI Runtime Renderer',
      role: 'runtime_renderer',
      family: 'renderer',
      summary: 'Renders OpenUI publications inside the browser.',
      owner: 'theorem-ui',
      executable: false,
      availability: 'non_executing',
      authorized: true,
      requiredScopes: [],
      effectClass: 'none',
      inputs: [],
      outputs: [],
    }

    expect(capabilityNodeToCatalogEntry(authoringAid)).toBeUndefined()
    expect(capabilityNodeToCatalogEntry(runtimeRenderer)).toBeUndefined()
    // Even if a buggy payload misreports executable: true, role guard still refuses it.
    expect(
      capabilityNodeToCatalogEntry({ ...authoringAid, executable: true }),
    ).toBeUndefined()
    expect(
      capabilityNodeToCatalogEntry({ ...runtimeRenderer, executable: true }),
    ).toBeUndefined()
  })

  test('classifies heterogeneous artifact/media/compute/text/graph ports distinctly', () => {
    expect(portClass('theorem.media.image.v1')).toBe('media')
    expect(portClass('theorem.artifact.mixed.v1')).toBe('artifact')
    expect(portClass('theorem.artifact.observable.v1')).toBe('artifact')
    expect(portClass('theorem.text.v1')).toBe('text')
    expect(portClass('theorem.metrics.v1')).toBe('table')
    expect(portClass('theorem.graph.nodes.v1')).toBe('graph')
    expect(portClass('theorem.feedback.v1')).toBe('record')
    expect(PORT_COLOR.media).not.toBe(PORT_COLOR.artifact)
    expect(PORT_COLOR.artifact).not.toBe(PORT_COLOR.table)
    expect(PORT_COLOR.text).not.toBe(PORT_COLOR.media)
  })
})
