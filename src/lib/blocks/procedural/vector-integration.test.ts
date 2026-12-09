import { expect, test } from 'bun:test'
import { ProceduralWorld } from './world'
import { resolveVectorPick } from './vector-drawing'
import type { ProjectedPathSet } from './vector-drawing'
import { buildViewProjection, projectPoint } from './webgl-renderer'

test('EPG-A08 source scene and compositor share camera, subject and frame-bound vector output', () => {
  const world = new ProceduralWorld({
    id: 'vector-integration',
    title: 'Projection contract',
    nodes: [
      {
        id: 'box',
        family: 'GEOMETRY',
        opType: 'geom.box',
        label: 'Box',
        params: {},
      },
      {
        id: 'camera',
        family: 'CAMERA',
        opType: 'camera.rig',
        label: 'Camera',
        params: {},
      },
      {
        id: 'scene',
        family: 'RENDER',
        opType: 'render.lineScene',
        label: 'Scene',
        params: {},
      },
      {
        id: 'comp',
        family: 'COMP',
        opType: 'comp.imageBlend',
        label: 'Composite',
        params: {},
      },
      {
        id: 'vector',
        family: 'RENDER',
        opType: 'draw.visiblePaths',
        label: 'Paths',
        params: { width: 320, height: 240 },
      },
    ],
    edges: [
      {
        id: 'geometry',
        fromNode: 'box',
        fromPort: 'geometry',
        toNode: 'scene',
        toPort: 'geometry',
      },
      {
        id: 'camera',
        fromNode: 'camera',
        fromPort: 'camera',
        toNode: 'scene',
        toPort: 'camera',
      },
      {
        id: 'composite',
        fromNode: 'scene',
        fromPort: 'render',
        toNode: 'comp',
        toPort: 'scene',
      },
      {
        id: 'paths',
        fromNode: 'scene',
        fromPort: 'render',
        toNode: 'vector',
        toPort: 'scene',
      },
    ],
    outputNodeId: 'comp',
  })
  try {
    const frame = world.evaluateAt(0)
    expect(frame.traces.map((t) => t.error).filter(Boolean)).toEqual([])
    const paths = frame.nodeOutputs.get('vector')!.paths as ProjectedPathSet
    const scene = frame.composite!.scene!
    expect(scene.camera).toBe(frame.nodeOutputs.get('camera')!.camera as typeof scene.camera)
    expect(scene.geometry).toBe(frame.nodeOutputs.get('box')!.geometry as typeof scene.geometry)
    const path = paths.paths[0]!
    const matrix = buildViewProjection(scene.camera, 320 / 240)
    const first = projectPoint(matrix, path.worldPoints[0]!, 320, 240)
    expect(path.points[0]![0]).toBeCloseTo(first.x, 8)
    expect(path.points[0]![1]).toBeCloseTo(first.y, 8)
    const fence = {
      nodeId: 'vector',
      worldId: frame.worldId,
      runId: frame.runId,
      revision: frame.revision,
      activeBindingRevision: frame.activeBindingRevision,
      time: frame.time,
      resourceId: frame.traces.find((t) => t.nodeId === 'vector')!.resourceId!,
    }
    expect(resolveVectorPick(frame, fence, path.points[0]!, 1)?.subjectId).toBe(
      scene.geometry.meshes[0]!.id,
    )
    for (const stale of [
      { worldId: 'other' },
      { runId: 'other' },
      { revision: 1 + frame.revision },
      { time: 1 },
      { resourceId: 'other' },
    ]) {
      expect(
        resolveVectorPick(frame, { ...fence, ...stale }, path.points[0]!, 1),
      ).toBeNull()
    }
    expect(world.evaluateAt(0).nodeOutputs.get('vector')!.paths).toBe(paths)
  } finally {
    world.dispose()
  }
})
