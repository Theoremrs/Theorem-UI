import { describe, expect, test } from 'bun:test'
import { operateTemporal, inspectTemporal } from './live-construction-temporal'
import { ProceduralWorld } from './world'
import type { ProceduralEdgeSpec, ProceduralNodeSpec } from './types'
import type { LiveConstructionRequest } from '../sandbox/protocol'
// The host's request type must stay assignable to what the library reads.
import type { TemporalControlRequest } from './live-construction-temporal'

const _hostFitsLibrary = (r: LiveConstructionRequest): TemporalControlRequest => r
void _hostFitsLibrary

const node = (id: string, opType: string, params = {}): ProceduralNodeSpec => ({
  id,
  label: id,
  family: 'SIGNAL',
  opType,
  params,
})
const wire = (
  fromNode: string,
  fromPort: string,
  toNode: string,
  toPort: string,
): ProceduralEdgeSpec => ({
  id: [fromNode, fromPort, toNode, toPort].join('/'),
  fromNode,
  fromPort,
  toNode,
  toPort,
})

/** x[n+1] = 0.5 x[n] + 1, x0 = 0, beside an event delay fed by an input node. */
function instrument() {
  return new ProceduralWorld({
    id: 'control-instrument',
    title: 'Control instrument',
    outputNodeId: 'x',
    timeline: { fps: 8, duration: 32, continuous: true, seed: 17 },
    nodes: [
      node('d', 'state.delay'),
      node('x', 'signal.affine', { gain: 0.5, offset: 1 }),
      node('q', 'state.eventDelay', { ticks: 1 }),
      node('press', 'event.input'),
    ],
    edges: [
      wire('d', 'value', 'x', 'value'),
      wire('x', 'value', 'd', 'next'),
      wire('press', 'events', 'q', 'next'),
    ],
  })
}

const op = (w: ProceduralWorld, request: LiveConstructionRequest) => {
  let painted = 0
  const result = operateTemporal(w, request, () => ++painted)
  return { result, painted }
}
const valueOf = (w: ProceduralWorld) =>
  w.getLatestEvaluation().nodeOutputs.get('d')!.value

describe('EPG-A18 canonical control over explicit temporal state', () => {
  test('advance commits ticks through the world clock and reports the recurrence', () => {
    const w = instrument()
    w.seekTick(0)
    const { result, painted } = op(w, { action: 'advance', ticks: 3 })
    expect(result).toMatchObject({ ok: true, status: 'applied' })
    expect(painted).toBe(1)
    expect(w.currentTick).toBe(3)
    expect(valueOf(w)).toBe(1.75)
    const temporal = (result!.data as { temporal: { tick: number; checkpointDigest: string } }).temporal
    expect(temporal.tick).toBe(3)
    expect(temporal.checkpointDigest).toBe(w.exportTemporalCheckpoint().digest)
    expect(inspectTemporal(w)).toEqual(temporal as never)
  })

  test('seek replays to the same state digest as a sequential run', () => {
    const sequential = instrument()
    for (let i = 0; i < 9; i++) sequential.advanceTick()
    const w = instrument()
    op(w, { action: 'advance', ticks: 20 })
    const { result } = op(w, { action: 'seek', tick: 9 })
    expect(result?.ok).toBe(true)
    expect(result?.stateDigest).toBe(sequential.getLatestEvaluation().stateDigest)
  })

  test('the committed state digest ignores the session history that reached it', () => {
    const fresh = instrument()
    fresh.seekTick(9)
    const worked = instrument()
    op(worked, { action: 'advance', ticks: 20 })
    // An edit and its undo move the revision without changing the graph.
    worked.setNodeParams('x', { gain: 0.25 })
    worked.setNodeParams('x', { gain: 0.5 })
    op(worked, { action: 'seek', tick: 9 })
    const a = inspectTemporal(fresh)!
    const b = inspectTemporal(worked)!
    expect(b.tick).toBe(9)
    expect(worked.revision).not.toBe(fresh.revision)
    expect(b.checkpointDigest).not.toBe(a.checkpointDigest)
    expect(b.committedStateDigest).toBe(a.committedStateDigest)
    // Positive control: a different committed state is a different digest.
    fresh.advanceTick()
    expect(inspectTemporal(fresh)!.committedStateDigest).not.toBe(a.committedStateDigest)
  })

  test('accepted input is idempotent, fenced by revision and delivered at its tick', () => {
    const w = instrument()
    w.seekTick(0)
    const event = { id: 'tap-1', tick: 4, value: 3 }
    const first = op(w, { action: 'input', nodeId: 'press', event, expectedRevision: w.revision })
    expect(first.result).toMatchObject({ ok: true, status: 'accepted' })
    const again = op(w, { action: 'input', nodeId: 'press', event, expectedRevision: w.revision })
    expect(again.result).toMatchObject({ ok: true, status: 'already-accepted' })
    const stale = op(w, {
      action: 'input',
      nodeId: 'press',
      event: { id: 'tap-2', tick: 6, value: 1 },
      expectedRevision: w.revision + 1,
    })
    expect(stale.result).toMatchObject({ ok: false, status: 'refused' })
    expect(stale.result?.reason).toMatch(/Stale/)
    op(w, { action: 'advance', ticks: 5 })
    expect(w.getLatestEvaluation().nodeOutputs.get('q')!.value).toEqual({
      kind: 'events',
      events: [{ id: 'tap-1', tick: 4, value: 3 }],
    })
  })

  test('refusals leave the committed state unchanged', () => {
    const w = instrument()
    op(w, { action: 'advance', ticks: 2 })
    const before = w.exportTemporalCheckpoint().digest
    for (const request of [
      { action: 'advance', ticks: 0 },
      { action: 'advance', ticks: 513 },
      { action: 'advance', ticks: 1, expectedRevision: w.revision + 1 },
      { action: 'seek', tick: -1 },
      { action: 'seek' },
      { action: 'input', nodeId: 'press', event: { id: 'x', tick: 9, value: 1 } },
      { action: 'input', nodeId: 'x', event: { id: 'x', tick: 9, value: 1 }, expectedRevision: w.revision },
    ] as LiveConstructionRequest[]) {
      const { result, painted } = op(w, request)
      expect(result?.ok).toBe(false)
      expect(painted).toBe(0)
    }
    expect(w.exportTemporalCheckpoint().digest).toBe(before)
    expect(w.currentTick).toBe(2)
  })

  test('a pure graph has no temporal state to advance, and other actions pass through', () => {
    const pure = new ProceduralWorld({
      id: 'pure',
      title: 'Pure',
      outputNodeId: 'b',
      nodes: [node('b', 'geom.box')],
      edges: [],
    })
    expect(inspectTemporal(pure)).toBeNull()
    expect(op(pure, { action: 'advance' }).result).toMatchObject({ ok: false, status: 'invalid' })
    expect(op(pure, { action: 'inspect' }).result).toBeUndefined()
    expect(op(pure, { action: 'extract_component', opType: 'authored.op', name: 'x' }).result).toBeUndefined()
  })

  test('graph extract_component cuts a verified multi-node component; a bad exposure is refused', () => {
    const w = new ProceduralWorld({
      id: 'lines',
      title: 'Lines',
      outputNodeId: 'contour',
      nodes: [
        node('field', 'field.affine', { width: 8, height: 8 }),
        node('norm', 'field.normalize', { domain: [0, 1], transfer: 'linear' }),
        node('contour', 'field.contour', { threshold: 0.5 }),
      ],
      edges: [wire('field', 'field', 'norm', 'field'), wire('norm', 'field', 'contour', 'field')],
    })
    w.evaluateAt(0)
    const { result } = op(w, {
      action: 'extract_component',
      opType: 'density-lines',
      name: 'Density lines',
      nodeIds: ['norm', 'contour'],
      inputs: { density: { node: 'norm', port: 'field' } },
      outputs: { lines: { node: 'contour', port: 'contour' } },
      parameters: { level: { node: 'contour', port: 'threshold' } },
    })
    expect(result).toMatchObject({ ok: true, status: 'extracted' })
    const component = (result!.data as { component: { id: string; digest: string } }).component
    expect(component.digest).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(w.listReusableComponents().map((c) => c.id)).toContain(component.id)

    const bad = op(w, {
      action: 'extract_component',
      opType: 'density-lines-bad',
      name: 'Bad',
      nodeIds: ['norm', 'contour'],
      inputs: { density: { node: 'norm', port: 'nope' } },
      outputs: { lines: { node: 'contour', port: 'contour' } },
    })
    expect(bad.result?.ok).toBe(false)
    expect(op(w, { action: 'extract_component', nodeIds: ['norm'], name: 'x' }).result).toMatchObject({
      ok: false,
      status: 'invalid',
    })
  })
})
