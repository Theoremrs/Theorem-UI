// The EPG D6 constructions the mounted run writes, exercised headless: the
// same App sources, the same owners, no browser. They pin what the mounted
// checks rely on (both draw, the reuse is extractable and installable, and a
// durable extension reaches the same state as the live one).
import { describe, expect, test } from 'bun:test'
import type { ProceduralWorld } from '@theorem/procedural'
import { buildAtlasWorld } from './atlas'
import { buildInstrumentWorld } from './instrument'
import { operateTemporal } from '../../../src/lib/blocks/procedural/live-construction-temporal'

const geometryOf = (w: ProceduralWorld, nodeId: string) =>
  w.getLatestEvaluation().nodeOutputs.get(nodeId)?.geometry as
    | { meshes: unknown[]; curves: unknown[]; points: Array<{ points: unknown[] }> }
    | undefined

function reuse(atlas: ProceduralWorld) {
  atlas.evaluateAt(0)
  // Through the same control entry the agent's `world.extract_component` uses.
  const cut = operateTemporal(
    atlas,
    {
      action: 'extract_component',
      opType: 'density-lines',
      name: 'Density lines',
      version: '1.0.0',
      nodeIds: ['norm', 'lines'],
      inputs: { density: { node: 'norm', port: 'field' } },
      outputs: { field: { node: 'norm', port: 'field' }, lines: { node: 'lines', port: 'contour' } },
      parameters: { level: { node: 'lines', port: 'threshold' }, ceiling: { node: 'norm', port: 'domain' } },
    },
    () => {},
  )
  if (!cut?.ok) throw new Error(`graph extraction refused: ${cut?.reason}`)
  const graph = (cut.data as { component: ReturnType<ProceduralWorld['extractGraphComponent']> }).component
  const relief = atlas.extractReusableComponent({
    opType: 'atlas.relief',
    name: 'Field relief',
    description: 'Raises a unit field into a lattice relief with its isoline and glyphs.',
    version: '1.0.0',
  })
  return { graph, relief }
}

const plan = (graphOp: string, reliefOp: string) => ({
  targetSlot: 'reuse',
  touchedNodeIds: ['density', 'relief', 'scene'],
  addNodes: [
    { id: 'density', opType: graphOp, family: 'FIELD' as const, label: 'Density lines', params: { ceiling: [0, 0.35], level: 0.5 } },
    { id: 'relief', opType: reliefOp, family: 'GEOMETRY' as const, label: 'Field relief', params: { height: 1.6, glyphFloor: 0.2 } },
  ],
  addEdges: [
    ['rd', 'v', 'density', 'density'],
    ['density', 'field', 'relief', 'field'],
    ['density', 'lines', 'relief', 'contour'],
    ['relief', 'geometry', 'scene', 'g1'],
  ].map(([fromNode, fromPort, toNode, toPort]) => ({
    id: `${fromNode}.${fromPort}->${toNode}.${toPort}`,
    fromNode,
    fromPort,
    toNode,
    toPort,
  })),
})

function extend(w: ProceduralWorld, packages: ReturnType<typeof reuse>) {
  const g = w.installReusableComponent(packages.graph)
  const r = w.installReusableComponent(packages.relief)
  const prepared = w.prepareExtension(plan(g.opType, r.opType) as never)
  return w.activateExtension(prepared.preparedId, 'epg-reuse-activate')
}

describe('EPG D6 constructions (headless)', () => {
  test('the Atlas draws a relief with an isoline and glyphs from simulated data', () => {
    const w = buildAtlasWorld()
    w.evaluateAt(0)
    const g = geometryOf(w, 'relief')!
    expect(g.meshes.length).toBe(1)
    expect(g.curves.length).toBe(1)
    expect(g.points[0]!.points.length).toBeGreaterThan(10)
  })

  test('the Instrument evolves explicit state on one clock and replays by seek', () => {
    const w = buildInstrumentWorld()
    w.seekTick(0)
    const start = w.getLatestEvaluation().stateDigest
    for (let i = 0; i < 6; i++) w.advanceTick()
    const six = w.getLatestEvaluation().stateDigest
    expect(six).not.toBe(start)
    w.seekTick(0)
    w.seekTick(6)
    expect(w.getLatestEvaluation().stateDigest).toBe(six)
  })

  test('a live reuse at tick 30 and a durable one before tick 0 reach the same state at tick 40', () => {
    const packages = reuse(buildAtlasWorld())
    expect(String(packages.graph.digest)).toMatch(/^sha256:[a-f0-9]{64}$/)

    const live = buildInstrumentWorld()
    live.seekTick(0)
    for (let i = 0; i < 30; i++) live.advanceTick()
    expect(['applied', 'activated']).toContain(extend(live, packages).status)
    const liveSeek = operateTemporal(live, { action: 'seek', tick: 40 }, () => {})!

    const durable = buildInstrumentWorld()
    expect(['applied', 'activated']).toContain(extend(durable, packages).status)
    durable.seekTick(0)
    const durableSeek = operateTemporal(durable, { action: 'seek', tick: 40 }, () => {})!

    expect(liveSeek.ok && durableSeek.ok).toBe(true)
    expect(liveSeek.stateDigest).toBe(durableSeek.stateDigest)
    expect(live.exportTemporalCheckpoint().digest).toBe(durable.exportTemporalCheckpoint().digest)
    expect(geometryOf(durable, 'relief')?.meshes.length).toBe(1)
  })

  test('a fenced edit applies once, a stale overlapping edit is refused, a replay is not applied twice', () => {
    const w = buildAtlasWorld()
    w.evaluateAt(0)
    const base = w.revision
    const first = w.setNodeParamsFenced('lines', { threshold: 0.5 }, { expectedRevision: base, writeSet: ['lines'], operationKey: 'k1' })
    expect(first.status).toBe('applied')
    const stale = w.setNodeParamsFenced('lines', { threshold: 0.62 }, { expectedRevision: base, writeSet: ['lines'], operationKey: 'k2' })
    expect(stale.status).toBe('conflict')
    const replay = w.setNodeParamsFenced('lines', { threshold: 0.5 }, { expectedRevision: base, writeSet: ['lines'], operationKey: 'k1' })
    expect(replay.status).toBe('already-applied')
    expect(w.getNode('lines')?.params.threshold).toBe(0.5)
  })
})
