import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ProceduralWorld } from './world'
import type {
  GraphEvaluationResult,
  ProceduralEdgeSpec,
  ProceduralNodeSpec,
} from './types'

function node(id: string, opType: string, params = {}): ProceduralNodeSpec {
  return { id, label: id, family: 'SIGNAL', opType, params }
}
function wire(
  fromNode: string,
  fromPort: string,
  toNode: string,
  toPort: string,
): ProceduralEdgeSpec {
  return {
    id: [fromNode, fromPort, toNode, toPort].join('/'),
    fromNode,
    fromPort,
    toNode,
    toPort,
  }
}
function world(nodes: ProceduralNodeSpec[], edges: ProceduralEdgeSpec[]) {
  return new ProceduralWorld({
    id: 'feedback',
    title: 'Feedback',
    nodes,
    edges,
    outputNodeId: nodes[0]!.id,
    timeline: { fps: 8, duration: 32, continuous: true, seed: 17 },
  })
}
function recurrence() {
  return world(
    [
      node('d', 'state.delay'),
      node('x', 'signal.affine', { gain: 0.5, offset: 1 }),
      node('view', 'geom.box'),
    ],
    [wire('d', 'value', 'x', 'value'), wire('x', 'value', 'd', 'next')],
  )
}
function read(result: GraphEvaluationResult, id = 'd', port = 'value') {
  return result.nodeOutputs.get(id)![port]
}

describe('Explicit temporal computation', () => {
  test('EPG-A09 rejects every instantaneous cycle, including the undelayed subcycle of one delayed SCC', () => {
    const nodes = [
      node('d', 'state.delay'),
      node('a', 'signal.affine'),
      node('b', 'signal.affine'),
    ]
    const edges = [
      wire('d', 'value', 'a', 'offset'),
      wire('a', 'value', 'b', 'value'),
      wire('b', 'value', 'd', 'next'),
      wire('b', 'value', 'a', 'value'),
    ]
    expect(() => world(nodes, edges)).toThrow(/cycle/)
    for (const ticks of [0, -1, 1.5, 2049])
      expect(() =>
        world(
          [node('d', 'state.delay', { ticks })],
          [wire('d', 'value', 'd', 'next')],
        ),
      ).toThrow()
    expect(() =>
      world([node('s', 'signal.affine')], [wire('s', 'value', 's', 'value')]),
    ).toThrow(/cycle/)
    expect(() =>
      world(
        [node('d', 'state.delay'), node('e', 'event.input')],
        [wire('e', 'events', 'd', 'next')],
      ),
    ).toThrow(/connects events.*to number/i)
    const self = world(
      [node('d', 'state.delay', { initial: 3 })],
      [wire('d', 'value', 'd', 'next')],
    )
    expect(read(self.advanceTick())).toBe(3)
    const retained = recurrence()
    const pkg = retained.exportPackage()
    const cyclic = { ...pkg, nodes, edges }
    expect(() => ProceduralWorld.fromPackage(cyclic)).toThrow(/cycle/)
    expect(
      retained.adoptHandoff({ ...retained.exportHandoff(), package: cyclic })
        .ok,
    ).toBe(false)
    expect(() => retained.connect(wire('x', 'value', 'x', 'value'))).toThrow(
      /cycle/,
    )
    expect(() =>
      retained.prepareExtension({
        addEdges: [wire('x', 'value', 'x', 'value')],
      }),
    ).toThrow(/cycle/)
    expect(retained.exportTemporalCheckpoint()).toEqual(pkg.temporalCheckpoint!)
  })

  test('EPG-A09 generated graphs match an independent cycle oracle, including SCCs with a delayed and an undelayed subcycle', () => {
    let seed = 113
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
    let mixed = 0
    let accepted = 0
    for (let run = 0; run < 256; run++) {
      const count = 6
      const nodes = Array.from({ length: count }, (_, i) =>
        node(String(i), next() % 7 < 2 ? 'state.delay' : 'signal.affine'),
      )
      // An affine reads two inputs, so one strongly connected component can
      // hold more than one cycle; a delay reads one, through its `next`.
      const edges = nodes.flatMap((n) =>
        (n.opType === 'state.delay' ? ['next'] : ['value', 'offset']).map((port) =>
          wire(String(next() % count), 'value', n.id, port),
        ),
      )
      const into = (id: string) => edges.filter((e) => e.toNode === id)
      // Independent oracle: a depth-first search over the instantaneous
      // edges only (an edge into a delay's `next` is read on the next tick).
      const instantaneous = edges.filter((e) => nodes[Number(e.toNode)]!.opType !== 'state.delay')
      const colour = new Map<string, number>()
      const cycleFrom = (id: string): boolean => {
        colour.set(id, 1)
        for (const e of instantaneous.filter((x) => x.fromNode === id)) {
          const c = colour.get(e.toNode) ?? 0
          if (c === 1 || (c === 0 && cycleFrom(e.toNode))) return true
        }
        colour.set(id, 2)
        return false
      }
      const rejected = nodes.some((n) => (colour.get(n.id) ?? 0) === 0 && cycleFrom(n.id))
      // The hard case: an SCC of the whole graph that holds a delay and also
      // an instantaneous cycle, i.e. a delayed and an undelayed subcycle.
      const reach = (from: string, all: typeof edges) => {
        const seen = new Set([from])
        const stack = [from]
        while (stack.length) {
          const at = stack.pop()
          for (const e of all) {
            if (e.fromNode !== at || seen.has(e.toNode)) continue
            seen.add(e.toNode)
            stack.push(e.toNode)
          }
        }
        return seen
      }
      const sccOf = (id: string) => [...reach(id, edges)].filter((other) => reach(other, edges).has(id))
      const onInstantCycle = (id: string) => [...reach(id, instantaneous)].some((o) => o !== id && reach(o, instantaneous).has(id)) || instantaneous.some((e) => e.fromNode === id && e.toNode === id)
      if (nodes.some((n) => onInstantCycle(n.id) && sccOf(n.id).some((m) => nodes[Number(m)]!.opType === 'state.delay' && into(m).length)))
        mixed++
      if (rejected) expect(() => world(nodes, edges)).toThrow(/cycle/)
      else {
        accepted++
        expect(() => world(nodes, edges).getLatestEvaluation()).not.toThrow()
      }
    }
    // Positive controls on the generator itself: it reaches both outcomes and
    // the two-subcycle case the spec names, or the agreement above proves little.
    expect(mixed).toBeGreaterThan(10)
    expect(accepted).toBeGreaterThan(10)
  })

  test('EPG-A10 prior reads, multiple views, pause and promotion share one real clock', () => {
    const w = recurrence()
    expect(read(w.getLatestEvaluation())).toBe(0)
    expect(read(w.advanceTick())).toBe(1)
    expect(read(w.advanceTick())).toBe(1.5)
    expect(read(w.advanceTick())).toBe(1.75)
    expect(() => w.evaluateAt(0)).toThrow(/seekTick/)
    const release = w.mountView('main')
    w.mountView('inspector', false)
    w.mountView('other')
    w.tickCoordinator(1 / 8, 'main')
    expect(w.currentTick).toBe(3)
    w.setPlaying(true)
    w.tickCoordinator(1 / 16, 'main')
    w.tickCoordinator(1 / 8, 'other')
    w.getLatestEvaluation()
    expect(w.currentTick).toBe(3)
    w.tickCoordinator(1 / 16, 'main')
    expect(w.currentTick).toBe(4)
    release()
    w.tickCoordinator(1 / 8, 'other')
    expect(w.currentTick).toBe(5)
    expect(w.currentClockOwnerId).toBe('other')
    const two = world(
      [
        node('a', 'state.delay', { initial: 2 }),
        node('b', 'state.delay', { initial: 5 }),
      ],
      [wire('a', 'value', 'b', 'next'), wire('b', 'value', 'a', 'next')],
    )
    const first = two.advanceTick()
    expect([read(first, 'a'), read(first, 'b')]).toEqual([5, 2])
    const second = two.advanceTick()
    expect([read(second, 'a'), read(second, 'b')]).toEqual([2, 5])
  })

  test('EPG-A11 checkpoint/replay, unique input delivery, and fresh Bun process reopening canonical v2', async () => {
    const w = world(
      [
        node('d', 'state.eventDelay', { ticks: 2 }),
        node('m', 'event.merge'),
        node('i', 'event.input'),
        node('e', 'event.input'),
      ],
      [
        wire('i', 'events', 'm', 'a'),
        wire('e', 'events', 'm', 'b'),
        wire('m', 'events', 'd', 'next'),
      ],
    )
    const e = { id: 'press', tick: 35, value: 4, nodeId: 'i' }
    expect(w.acceptTemporalInput(e, w.revision)).toBe('accepted')
    expect(w.acceptTemporalInput(e, w.revision)).toBe('already-accepted')
    expect(() =>
      w.acceptTemporalInput({ ...e, value: 11 }, w.revision),
    ).toThrow(/Conflicting/)
    expect(() =>
      w.acceptTemporalInput({ ...e, id: 'other' }, w.revision + 1),
    ).toThrow(/Stale/)
    for (let tick = 0; tick < 36; tick++) w.advanceTick()
    const pkg = await w.exportPackageV2()
    const expected = w.advanceTick()
    expect(read(expected)).toEqual({
      kind: 'events',
      events: [{ id: 'press', tick: 35, value: 4 }],
    })
    w.seekTick(12)
    expect(w.seekTick(37).stateDigest).toBe(expected.stateDigest)
    const dir = mkdtempSync(join(tmpdir(), 'epg-temporal-'))
    try {
      const path = join(dir, 'canonical-package.json')
      writeFileSync(path, JSON.stringify(pkg))
      const reopened = Bun.spawnSync(
        [
          process.execPath,
          '-e',
          `
        import { ProceduralWorld } from './src/lib/blocks/procedural/world.ts'
        const world = ProceduralWorld.fromPackage(await Bun.file(process.argv.at(-1)).json())
        console.log(world.advanceTick().stateDigest)
      `,
          path,
        ],
        { cwd: process.cwd() },
      )
      expect(reopened.stderr.toString()).toBe('')
      expect(reopened.exitCode).toBe(0)
      expect(reopened.stdout.toString().trim()).toBe(expected.stateDigest)
    } finally {
      rmSync(dir, { recursive: true })
    }
    const changed = structuredClone(pkg)
    changed.nodes[0]!.params.ticks = 1
    expect(() => ProceduralWorld.fromPackage(changed)).toThrow(
      /capacity|incompatible|digest/i,
    )
    const broken = {
      ...pkg,
      temporalCheckpoint: {
        ...pkg.temporalCheckpoint!,
        digest: '00'.repeat(32),
      },
    }
    expect(() => ProceduralWorld.fromPackage(broken)).toThrow(/digest/)
    const target = ProceduralWorld.fromPackage(pkg)
    expect(target.adoptHandoff(w.exportHandoff()).ok).toBe(true)
    expect(target.exportTemporalCheckpoint().digest).toBe(
      w.exportTemporalCheckpoint().digest,
    )
  })

  test('EPG-A12 failed candidate and cancellation preserve frame identity, receipts, resources and next state', () => {
    const w = recurrence()
    const last = w.advanceTick()
    const checkpoint = w.exportTemporalCheckpoint()
    const resources = w.getResourceMap()
    const evalCounts = w.listNodes().map((n) => w.getNodeEvaluationCount(n.id))
    expect(() => w.advanceTick({ maxNodeVisits: 4 })).toThrow(/budget/)
    expect(() => w.advanceTick({ signal: AbortSignal.abort() })).toThrow()
    expect(() => w.seekTick(2048)).toThrow(/budget/)
    expect(w.getLatestEvaluation()).toBe(last)
    expect(w.getResourceMap()).toEqual(resources)
    expect(w.listNodes().map((n) => w.getNodeEvaluationCount(n.id))).toEqual(
      evalCounts,
    )
    expect(w.exportTemporalCheckpoint()).toEqual(checkpoint)
    expect(read(w.advanceTick())).toBe(1.5)
  })

  test('EPG-A13 schema refusal, fenced compatible edit, undo, checkpoint and unrelated cache retention', () => {
    const w = recurrence()
    w.seekTick(3)
    const before = w.exportTemporalCheckpoint()
    const view = w.getNodeResourceId('view')
    expect(
      w.setNodeParamsFenced('d', { ticks: 2 }, { expectedRevision: w.revision })
        .status,
    ).toBe('failed')
    expect(w.exportTemporalCheckpoint()).toEqual(before)
    expect(
      w.setNodeParamsFenced(
        'x',
        { gain: 0.25 },
        { expectedRevision: w.revision },
      ).status,
    ).toBe('applied')
    expect(read(w.getLatestEvaluation())).toBe(1.3125)
    expect(w.getNodeResourceId('view')).toBe(view)
    expect(w.undo()).toBe(true)
    expect(read(w.getLatestEvaluation())).toBe(1.75)
    w.seekTick(0)
    w.setNodeParams('d', { ticks: 2 })
    expect(read(w.advanceTick())).toBe(0)
    expect(read(w.advanceTick())).toBe(1)
  })

  test('Living instrument state drives the next elementary row and numeric density', () => {
    const w = world(
      [
        node('cells', 'field.elementaryAutomaton', { rule: 30, width: 5 }),
        node('d', 'state.delay', { initial: 4 }),
      ],
      [
        wire('d', 'value', 'cells', 'state'),
        wire('cells', 'next', 'd', 'next'),
      ],
    )
    expect(read(w.advanceTick(), 'cells', 'field')).toMatchObject({
      width: 5,
      values: [0, 1, 1, 1, 0],
    })
    expect(read(w.getLatestEvaluation(), 'cells', 'density')).toBeCloseTo(3 / 5)
    expect(read(w.advanceTick(), 'cells', 'field')).toMatchObject({
      width: 5,
      values: [1, 1, 0, 0, 1],
    })
  })
})
