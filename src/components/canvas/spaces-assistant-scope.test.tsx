// Regression tests for MM-06: visible & transmitted canvas/selection target contract
// and origin-canvas attribution across Canvas A -> Canvas B navigation.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { IMAGE_INPUT_ENTRY, nodeFromEntry, useProgramDoc } from '@/lib/program/store'
import {
  buildSpacesCanvasContextReference,
  resolveMessageTarget,
  useSpacesAssistantScope,
} from '@/lib/canvas/assistant-scope'

function makeCanvas(name: string, nodeId: string): ProgramDefinition {
  const base: ProgramDefinition = {
    tenant_id: 'Travis-Gilbert',
    name,
    intent: '',
    authority: 'advisory',
    environment: { bindings: [] },
    trigger: { kind: 'graph_change', labels: ['CanvasDraft'], properties: [] },
    budget: { max_invocations: 100, window_seconds: 3600, max_cost_microunits: 0 },
    approval: { mode: 'require_side_effects', grant_ids: [] },
    nodes: [],
    edges: [],
    metadata: {},
  }
  const img = nodeFromEntry(base, IMAGE_INPUT_ENTRY)
  img.id = nodeId
  return { ...base, nodes: [img] }
}

describe('MM-06: Spaces assistant canvas target contract and cross-canvas attribution', () => {
  beforeEach(() => {
    useSpacesAssistantScope.setState({
      mode: 'canvas',
      turnTargets: {},
      latestByThread: {},
      pendingTarget: undefined,
    })
    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:canvas-a',
        content_id: 'sha256:rev-a',
        program: makeCanvas('Canvas Alpha', 'img-alpha'),
        layout: {},
      },
      { 'img-alpha': { x: 100, y: 100 } },
    )
  })

  it('builds a canonical kind=canvas context reference with revision and selected node in canvas mode', () => {
    useProgramDoc.getState().select('img-alpha')
    const { reference, target } = buildSpacesCanvasContextReference('canvas')
    expect(target.mode).toBe('canvas')
    expect(target.canvasNodeId).toBe('program-draft:test:canvas-a')
    expect(target.canvasName).toBe('Canvas Alpha')
    expect(target.selectedNodeIds).toEqual(['img-alpha'])
    expect(target.selectedNodeLabel).toBe('Image')

    expect(reference).toBeDefined()
    const refObj = reference as unknown as {
      location: {
        resource: { kind: string; objectId: string; objectType: string }
        revision?: string
      }
      label: string
      excerpt: string
    }
    expect(refObj.location.resource.kind).toBe('canvas')
    expect(refObj.location.resource.objectId).toBe('program-draft:test:canvas-a')
    expect(refObj.location.revision).toBe('sha256:rev-a')
    expect(refObj.label).toContain('Canvas Alpha')
    expect(JSON.parse(refObj.excerpt)).toMatchObject({
      canvasNodeId: 'program-draft:test:canvas-a',
      selectedNodeIds: ['img-alpha'],
    })
  })

  it('detaches canvas reference cleanly in General chat mode', () => {
    const { reference, target } = buildSpacesCanvasContextReference('general')
    expect(target.mode).toBe('general')
    expect(reference).toBeUndefined()
  })

  it('keeps a request started on Canvas A attributed to Canvas A after navigating to Canvas B', () => {
    const { target: targetA } = buildSpacesCanvasContextReference('canvas')
    useSpacesAssistantScope
      .getState()
      .recordSendTarget('thread-1', 'msg-user-1', 0, targetA)

    // User navigates to Canvas B while the turn for Canvas A is in flight or completing.
    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:canvas-b',
        content_id: 'sha256:rev-b',
        program: makeCanvas('Canvas Beta', 'img-beta'),
        layout: {},
      },
      { 'img-beta': { x: 120, y: 120 } },
    )

    const currentOpenId = useProgramDoc.getState().nodeId
    const attributed = resolveMessageTarget(
      useSpacesAssistantScope.getState(),
      'thread-1',
      'msg-user-1',
      0,
    )
    expect(currentOpenId).toBe('program-draft:test:canvas-b')
    expect(attributed?.canvasNodeId).toBe('program-draft:test:canvas-a')
    expect(attributed?.canvasName).toBe('Canvas Alpha')
    expect(attributed?.canvasNodeId !== currentOpenId).toBe(true)
  })
})
