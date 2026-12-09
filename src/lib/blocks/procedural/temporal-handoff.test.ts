// SOURCING: bun:test over the world's own handoff contract (world.ts
// exportHandoff/adoptHandoff), the path a live source swap takes
// (workspace-ui.tsx registerAdopter).
import { expect, test } from 'bun:test'
import type { AuthoredOperatorSpec, ProceduralEdgeSpec, ProceduralNodeSpec } from './types'
import { ProceduralWorld } from './world'

const node = (id: string, opType: string, params: Record<string, unknown> = {}): ProceduralNodeSpec =>
  ({ id, label: id, family: 'FIELD', opType, params })
const wire = (a: string, ap: string, b: string, bp: string): ProceduralEdgeSpec =>
  ({ id: `${a}.${ap}-${b}.${bp}`, fromNode: a, fromPort: ap, toNode: b, toPort: bp })

const relief = (scale: number): AuthoredOperatorSpec =>
  ({
    id: 'relief-op', opType: 'gs.relief', family: 'GEOMETRY', label: 'relief', description: 'relief',
    inputs: [{ name: 'field', kind: 'field' }], outputs: [{ name: 'height', kind: 'number' }],
    defaultParams: { scale },
    source: 'return { height: inputs.field.values.reduce((a, b) => a + b, 0) * params.scale };',
  })

/** The instrument a model wrote: a Gray-Scott loop and an authored reader of it. */
function instrument(revision: { steps: number; scale: number; extraDelay?: boolean }) {
  const nodes = [
    node('u', 'state.fieldDelay', { initial: { width: 8, height: 8, fill: 1 } }),
    node('v', 'state.fieldDelay', { initial: { width: 8, height: 8, fill: 0, patch: { x: 3, y: 3, w: 2, h: 2, value: 0.5 } } }),
    node('rd', 'field.grayScott', { steps: revision.steps }),
    { ...node('relief', 'gs.relief', { scale: revision.scale }), family: 'GEOMETRY', authoredSourceId: 'relief-op' } as ProceduralNodeSpec,
  ]
  const edges = [
    wire('u', 'value', 'rd', 'u'), wire('v', 'value', 'rd', 'v'),
    wire('rd', 'u', 'u', 'next'), wire('rd', 'v', 'v', 'next'),
    wire('v', 'value', 'relief', 'field'),
  ]
  if (revision.extraDelay) {
    nodes.push(node('m', 'state.delay', { initial: 0 }))
    edges.push(wire('rd', 'mean', 'm', 'next'))
  }
  return new ProceduralWorld({
    id: 'instrument', title: 'instrument', outputNodeId: 'relief',
    timeline: { fps: 10, duration: 60, seed: 3, continuous: true },
    nodes, edges, authoredOperators: [relief(revision.scale)],
  })
}

const running = (ticks: number) => {
  const world = instrument({ steps: 4, scale: 1 })
  for (let i = 0; i < ticks; i++) world.advanceTick()
  return world
}

test('the same source swapped in keeps the running state exactly', () => {
  const before = running(6)
  const after = instrument({ steps: 4, scale: 1 })
  const outcome = after.adoptHandoff(before.exportHandoff())
  expect(outcome.ok).toBe(true)
  expect(after.currentTick).toBe(6)
  expect(after.exportTemporalCheckpoint().queues).toEqual(before.exportTemporalCheckpoint().queues)
})

test('a revision that changes the recurrence opens at the same tick, replayed under the new rule', () => {
  const before = running(6)
  const after = instrument({ steps: 2, scale: 3 })
  const outcome = after.adoptHandoff(before.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  expect(after.currentTick).toBe(6)
  // The new revision's own state at tick 6, not the old rule's.
  const fresh = instrument({ steps: 2, scale: 3 })
  for (let i = 0; i < 6; i++) fresh.advanceTick()
  expect(after.exportTemporalCheckpoint().queues).toEqual(fresh.exportTemporalCheckpoint().queues)
  expect(outcome.ok && outcome.summary).toContain('replayed')
  // It keeps running from there.
  after.advanceTick()
  expect(after.currentTick).toBe(7)
})

test('a revision whose state has a different shape opens from tick zero and says so', () => {
  const before = running(6)
  const after = instrument({ steps: 4, scale: 1, extraDelay: true })
  const outcome = after.adoptHandoff(before.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  expect(after.currentTick).toBe(0)
  expect(outcome.ok && outcome.summary).toContain('restarted at tick 0')
  after.advanceTick()
  expect(after.currentTick).toBe(1)
})

test('a handoff taken before one already adopted is still refused', () => {
  const onScreen = running(2)
  const earlier = onScreen.exportHandoff()
  onScreen.advanceTick()
  const later = onScreen.exportHandoff()
  const replacement = instrument({ steps: 4, scale: 1 })
  expect(replacement.adoptHandoff(later).ok).toBe(true)
  expect(replacement.adoptHandoff(earlier)).toMatchObject({
    ok: false,
    reason: 'Stale temporal handoff: taken before one already adopted',
  })
  expect(replacement.currentTick).toBe(3)
})

test('a newer handoff at an earlier tick is adopted: the clock looped, was reset or was seeked', () => {
  // The App on screen loops its clock, or a person presses Reset: the handoff
  // taken after that carries a smaller tick and is still the newest state.
  const onScreen = running(6)
  const replacement = instrument({ steps: 4, scale: 1 })
  expect(replacement.adoptHandoff(onScreen.exportHandoff()).ok).toBe(true)
  const reset = running(1)
  const resetHandoff = { ...reset.exportHandoff(), capture: { ...onScreen.exportHandoff().capture! } }
  const outcome = replacement.adoptHandoff(resetHandoff)
  expect(outcome).toMatchObject({ ok: true })
  expect(replacement.currentTick).toBe(1)
})

test('a replacement that ran ahead on its own clock still takes the running state', () => {
  // The new revision autoplays while it waits, inert, to be swapped in; the
  // App on screen is paused at tick 2. The person's state wins.
  const onScreen = running(2)
  const waiting = running(9)
  const outcome = waiting.adoptHandoff(onScreen.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  expect(waiting.currentTick).toBe(2)
})

test("a person's live edit survives a swap, and the new source's own values win everywhere else", () => {
  const before = running(3)
  before.setNodeParams('relief', { scale: 5 }, 'person drags the relief scale')
  const after = instrument({ steps: 2, scale: 1 })
  const outcome = after.adoptHandoff(before.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  expect(after.getNode('relief')?.params.scale).toBe(5)
  expect(after.getNode('rd')?.params.steps).toBe(2)
})

test('a replacement that builds its world with construction calls still takes the running state', () => {
  // A patched App source installs a reused component and wires new nodes as it
  // builds its world: each call counts on the replacement's own revision, which
  // says nothing about whether the state on screen is older than it.
  const onScreen = running(4)
  const replacement = instrument({ steps: 4, scale: 1 })
  replacement.addNode(node('m', 'state.delay', { initial: 0 }))
  replacement.connect(wire('rd', 'mean', 'm', 'next'))
  replacement.setNodeParams('relief', { scale: 2 }, 'the source sets its own value')
  expect(replacement.revision).toBeGreaterThan(onScreen.revision)
  const outcome = replacement.adoptHandoff(onScreen.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  expect(replacement.getNode('m')).toBeDefined()
})

test('a world refuses a handoff it exported itself before its own later edits', () => {
  // Negative control: the revision fence still holds within one world.
  const world = running(2)
  const earlier = world.exportHandoff()
  world.setNodeParams('relief', { scale: 4 }, 'a later edit')
  expect(world.adoptHandoff(earlier)).toMatchObject({ ok: false })
})

test('a node the new revision does not have is not carried: the swap shows what a reopen shows', () => {
  // Live run 22: the agent activated an extension live (node "mark" here),
  // then wrote the same idea into the source under other ids. The running
  // session kept the live node beside the new ones, and a fresh process did not.
  const onScreen = running(3)
  onScreen.addNode({ ...node('mark', 'time.clock'), family: 'TIMING' } as ProceduralNodeSpec)
  onScreen.setNodeParams('relief', { scale: 5 }, 'person drags the relief scale')
  const replacement = instrument({ steps: 3, scale: 1 })
  const outcome = replacement.adoptHandoff(onScreen.exportHandoff())
  expect(outcome).toMatchObject({ ok: true })
  const reopened = instrument({ steps: 3, scale: 1 })
  const ids = (w: ProceduralWorld) => w.listNodes().map((n) => n.id).sort()
  expect(ids(replacement)).toEqual(ids(reopened))
  expect(replacement.getNode('mark')).toBeUndefined()
  expect(replacement.exportPackage().edges.map((e) => e.id).sort()).toEqual(reopened.exportPackage().edges.map((e) => e.id).sort())
  // Positive control: the person's edit on a node the revision keeps still carries.
  expect(replacement.getNode('relief')?.params.scale).toBe(5)
})
