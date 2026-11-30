// SOURCING: none — bun:test over ./graph, ./graph-session (through the real documents owner with the fake host from ../environment/test-host), ./graph-keyboard, ./graph-overlay, ./build-pin and ./goal-graph (SIM-014..018, SIM-023..025, SIM-042). The provider catalog and run events are fixtures; no Rataflow, graph owner or build owner is exercised.
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createDocuments } from '../documents/documents'
import type { DocumentHandle } from '../documents/documents'
import type { Revision } from '../wire/Revision'
import type { Catalog, GraphDefinition, GraphOp } from './graph'
import {
  admitForRun,
  applyOps,
  digest,
  emptyDefinition,
  emptyLayout,
  moveNodes,
  pan,
  serialize,
  validate,
} from './graph'
import { createGraphSession } from './graph-session'
import {
  compatibleTargets,
  initialState,
  POINTER_EQUIVALENTS,
  step,
} from './graph-keyboard'
import type { Command, Context } from './graph-keyboard'
import { deriveOverlay } from './graph-overlay'
import { createBuildPins } from './build-pin'
import { projectGoalGraph } from './goal-graph'

const catalog: Catalog = {
  kinds: [
    {
      kind: 'source',
      version: 1,
      inputs: [],
      outputs: [{ id: 'out', type: 'number' }],
    },
    {
      kind: 'scale',
      version: 1,
      inputs: [{ id: 'in', type: 'number' }],
      outputs: [{ id: 'out', type: 'number' }],
    },
    {
      kind: 'sink',
      version: 1,
      inputs: [{ id: 'in', type: 'number' }],
      outputs: [],
    },
    {
      kind: 'table',
      version: 1,
      inputs: [{ id: 'in', type: 'table' }],
      outputs: [],
    },
  ],
}

const node = (id: string, kind: string) => ({
  id,
  kind,
  version: 1,
  params: {},
})
const edge = (id: string, a: string, b: string, ap = 'out', bp = 'in') => ({
  id,
  from: { node: a, port: ap },
  to: { node: b, port: bp },
})

const base: GraphDefinition = {
  ...emptyDefinition(),
  nodes: [node('a', 'source'), node('b', 'scale'), node('c', 'sink')],
  edges: [edge('e1', 'a', 'b')],
}

describe('SIM-015 validation', () => {
  test('a valid graph has no diagnostics and is admitted', () => {
    expect(validate(base, catalog)).toEqual([])
    expect(admitForRun(base, catalog)).toEqual({ ok: true })
  })

  test('incompatible ports name the edge and both ports, and the run is refused', () => {
    const bad = {
      ...base,
      nodes: [...base.nodes, node('t', 'table')],
      edges: [...base.edges, edge('e2', 'b', 't')],
    }
    const d = validate(bad, catalog)
    expect(d).toHaveLength(1)
    expect(d[0]?.code).toBe('incompatible_ports')
    expect(d[0]?.elements).toEqual(['e2', 'b.out', 't.in'])
    const admitted = admitForRun(bad, catalog)
    expect(admitted.ok).toBe(false)
  })

  test('a cycle is named by its nodes (data edges and explicit dependencies both count)', () => {
    const loop = {
      ...base,
      nodes: [...base.nodes, node('d', 'scale')],
      edges: [...base.edges, edge('e2', 'b', 'd'), edge('e3', 'd', 'b')],
    }
    const d = validate(loop, catalog).find((x) => x.code === 'cycle')
    expect(d?.cycle).toEqual(['b', 'd', 'b'])
    expect(d?.message).toContain('b -> d -> b')
    expect(d?.elements).toEqual(['b', 'd'])
    const viaDependency = {
      ...base,
      dependencies: [{ id: 'dep1', before: 'b', after: 'a' }],
    }
    expect(
      validate(viaDependency, catalog).find((x) => x.code === 'cycle')?.cycle,
    ).toEqual(['a', 'b', 'a'])
    expect(admitForRun(loop, catalog).ok).toBe(false)
  })

  test('an input takes one edge unless declared multi; unknown kinds and ports are named', () => {
    const two = {
      ...base,
      nodes: [...base.nodes, node('s2', 'source')],
      edges: [...base.edges, edge('e2', 's2', 'b')],
    }
    expect(validate(two, catalog)[0]?.code).toBe('input_already_connected')
    const unk = { ...base, nodes: [...base.nodes, node('z', 'mystery')] }
    expect(validate(unk, catalog)[0]).toMatchObject({
      code: 'unknown_node_kind',
      elements: ['z'],
    })
    const port = { ...base, edges: [edge('e9', 'a', 'b', 'nope')] }
    expect(validate(port, catalog)[0]?.code).toBe('unknown_port')
  })

  test('deleting a node reports what it takes with it', () => {
    const r = applyOps(base, [{ op: 'remove_node', id: 'b' }])
    expect(r.ok && r.cascades[0]).toEqual({
      node: 'b',
      edges: ['e1'],
      dependencies: [],
    })
  })
})

describe('SIM-016 layout is presentation', () => {
  test('moving nodes and panning leave the definition, its digest and the run binding unchanged', () => {
    const pins = createBuildPins()
    const rev: Revision = { scheme: 'seq', value: 4 }
    pins.sourceAcknowledged('g', rev)
    pins.buildFinished({
      status: 'succeeded',
      build: {
        source: 'g',
        sourceRevision: rev,
        buildId: 'b1',
        enginePin: 'e1',
      },
    })
    const run = pins.startRun('run-1')
    const before = digest(base)
    let layout = emptyLayout()
    layout = moveNodes(layout, { a: { x: 10, y: 20 } })
    layout = pan(layout, 5, -5)
    expect(layout.positions.a).toEqual({ x: 10, y: 20 })
    expect(digest(base)).toBe(before)
    expect(serialize(base)).not.toContain('"x"')
    expect(pins.binding('run-1')).toBe(run.ok ? run.binding : undefined)
  })

  test('equal definitions have equal digests regardless of element order; a change alters it', () => {
    const shuffled = { ...base, nodes: [...base.nodes].reverse() }
    expect(digest(shuffled)).toBe(digest(base))
    const changed = applyOps(base, [
      { op: 'set_param', id: 'a', name: 'k', value: 1 },
    ])
    expect(changed.ok && digest(changed.definition)).not.toBe(digest(base))
  })
})

// ---- the real documents owner, over the fake host

const ALL = [
  op('documents.open'),
  op('documents.edit'),
  op('documents.save'),
  op('documents.close'),
  op('documents.reconcile'),
]

async function sessionFor(actor: string) {
  const host = stubHost(ALL)
  const state = { revision: 1, text: serialize(base) }
  const head = () => ({
    document_id: 'd1',
    revision: state.revision,
    content_hash: 'c',
    disk_hash: 'c',
    text: state.text,
  })
  host.client = {
    ...host.client,
    documentSessions: {
      open: async () => head(),
      head: async () => head(),
      edit: async (request: Record<string, unknown>) => {
        state.revision = (request.base_revision as number) + 1
        return head()
      },
      save: async () => ({}),
      close: async () => ({}),
      reconcile: async () => ({}),
    },
  } as never
  const live = new FakeLive()
  const { environment } = testEnvironment(host, live)
  await environment.settled()
  const documents = createDocuments(environment)
  const opened = await documents.open({ requestId: 'o', path: 'graph.json' })
  if (opened.outcome !== 'accepted') throw new Error('open')
  const doc: DocumentHandle = opened.value
  let n = 0
  const session = createGraphSession({
    doc,
    catalog,
    actor,
    newOperationId: () => `op-${actor}-${++n}`,
    newRequestId: () => `rq-${actor}-${n}`,
  })
  /** Another writer commits a whole-text replacement as the next revision. */
  const otherWrites = (next: GraphDefinition, who: string) => {
    const revision = (doc.state.revision as { value: number }).value + 1
    const removed = doc.state.text
    live.emit('document.changed', {
      document_id: 'd1',
      resource_id: 'graph.json',
      revision,
      operation_id: `remote-${revision}`,
      actor: who,
      edits: [
        { start: 0, end: removed.length, insert: serialize(next), removed },
      ],
    })
  }
  return { session, doc, otherWrites }
}

const connectOps: GraphOp[] = [{ op: 'connect', edge: edge('e2', 'b', 'c') }]

describe('SIM-014 stale revision', () => {
  test('a stale edge edit is a conflict; the acknowledged graph is untouched and the draft is kept', async () => {
    const { session, doc, otherWrites } = await sessionFor('person')
    const seen = session.acknowledged()
    if ('error' in seen) throw new Error(seen.error)
    const other = applyOps(base, [
      { op: 'set_param', id: 'a', name: 'seed', value: 7 },
    ])
    if (!other.ok) throw new Error('setup')
    otherWrites(other.definition, 'agent')
    const done = await session.submit(connectOps, seen)
    expect(done.status).toBe('conflict')
    if (done.status !== 'conflict') return
    expect(done.draft.state).toBe('conflicted')
    expect(done.conflict.current.definition).toEqual(other.definition)
    expect(done.conflict.actions).toContain('revalidate')
    // The owner still holds the other writer's graph; our edge is not in it.
    const now = session.acknowledged()
    expect('error' in now ? [] : now.definition.edges.map((e) => e.id)).toEqual(
      ['e1'],
    )
    expect(doc.state.pending[0]).toMatchObject({ state: 'conflicted' })
    expect(session.drafts()).toHaveLength(1)
  })

  test('a current-revision edit is accepted and the new graph is the owner text', async () => {
    const { session, doc } = await sessionFor('person')
    const done = await session.submit(connectOps)
    expect(done.status).toBe('accepted')
    expect(doc.state.pending).toEqual([])
    const now = session.acknowledged()
    expect('error' in now ? [] : now.definition.edges.map((e) => e.id)).toEqual(
      ['e1', 'e2'],
    )
  })
})

describe('SIM-015 through the transaction path', () => {
  test('a cycle-making edge is never sent; the draft carries the diagnostic naming the cycle', async () => {
    const { session, doc } = await sessionFor('person')
    const before = doc.state.revision
    const done = await session.submit([
      { op: 'add_node', node: node('d', 'scale') },
      { op: 'connect', edge: edge('e2', 'b', 'd') },
      { op: 'connect', edge: edge('e3', 'd', 'b') },
    ])
    expect(done.status).toBe('invalid')
    if (done.status !== 'invalid') return
    expect(done.draft.diagnostics.some((d) => d.code === 'cycle')).toBe(true)
    expect(doc.state.revision).toEqual(before)
    expect(doc.state.pending).toEqual([])
  })
})

describe('SIM-025 human and agent edit the same definition', () => {
  test('no silent overwrite: the second writer gets an actionable conflict naming the first; resubmit is explicit', async () => {
    const { session, otherWrites } = await sessionFor('agent')
    const seen = session.acknowledged()
    if ('error' in seen) throw new Error(seen.error)
    const human = applyOps(base, [{ op: 'add_node', node: node('h', 'sink') }])
    if (!human.ok) throw new Error('setup')
    otherWrites(human.definition, 'person')
    const done = await session.submit(connectOps, seen)
    if (done.status !== 'conflict') throw new Error(done.status)
    expect(done.conflict.currentWriter).toBe('person')
    expect(done.draft.actor).toBe('agent')
    expect(done.conflict.message).toContain('person')
    // Nothing was resent automatically.
    expect(session.drafts()).toHaveLength(1)
    const re = session.revalidate(done.draft.operationId)
    expect(re.ok).toBe(true)
    const again = await session.resubmit(done.draft.operationId)
    expect(again.status).toBe('accepted')
    expect(session.drafts()).toHaveLength(0)
    const now = session.acknowledged()
    if ('error' in now) throw new Error(now.error)
    expect(now.definition.nodes.map((n) => n.id)).toContain('h')
    expect(now.definition.edges.map((e) => e.id)).toContain('e2')
    expect(session.lastWriters().size).toBeGreaterThan(1)
  })

  test('a draft that no longer applies fails revalidation and is not resubmitted', async () => {
    const { session, otherWrites } = await sessionFor('agent')
    const seen = session.acknowledged()
    if ('error' in seen) throw new Error(seen.error)
    const human = applyOps(base, [{ op: 'remove_node', id: 'c' }])
    if (!human.ok) throw new Error('setup')
    otherWrites(human.definition, 'person')
    const done = await session.submit(connectOps, seen)
    if (done.status !== 'conflict') throw new Error(done.status)
    expect(session.revalidate(done.draft.operationId).ok).toBe(false)
    const again = await session.resubmit(done.draft.operationId)
    expect(again.status).toBe('invalid')
  })
})

describe('SIM-017 keyboard and semantic controls', () => {
  const ctx = (
    def = base,
    diagnostics: Context['diagnostics'] = [],
  ): Context => ({
    definition: def,
    catalog,
    layout: emptyLayout(),
    diagnostics,
  })
  const run = (commands: Command[], c: Context) => {
    let state = initialState()
    const outs = commands.map((cmd) => {
      const o = step(state, cmd, c)
      state = o.state
      return o
    })
    return { state, outs }
  }

  test('select, inspect ports, connect a valid edge, with announcements', () => {
    const { state, outs } = run(
      [
        { do: 'select_next' },
        { do: 'select_next' },
        { do: 'inspect_ports' },
        { do: 'begin_connect', port: 'out' },
        { do: 'confirm_connect', edgeId: 'e2' },
      ],
      ctx(),
    )
    expect(outs[1]?.announce).toContain('selected node b')
    expect(outs[2]?.announce).toContain('input in, type number, 1 connected')
    expect(outs[3]?.announce).toContain('compatible targets')
    expect(outs[4]?.ops).toEqual([
      { op: 'connect', edge: edge('e2', 'b', 'c') },
    ])
    expect(state.connecting).toBeUndefined()
  })

  test('only compatible, free inputs are offered; none: announced', () => {
    const t = compatibleTargets(
      { ...base, nodes: [...base.nodes, node('t', 'table')] },
      catalog,
      { node: 'b', port: 'out' },
    )
    expect(t).toEqual([{ node: 'c', port: 'in' }])
    const o = step(
      { selection: ['c'] },
      { do: 'begin_connect', port: 'out' },
      ctx(),
    )
    expect(o.announce).toContain('no compatible target')
  })

  test('navigate graph diagnostics: focus moves to the named elements', () => {
    const loop = {
      ...base,
      dependencies: [{ id: 'dep1', before: 'b', after: 'a' }],
    }
    const diagnostics = validate(loop, catalog)
    const o = step(
      initialState(),
      { do: 'open_diagnostics' },
      ctx(loop, diagnostics),
    )
    expect(o.announce).toContain('cycle')
    expect(o.state.selection).toEqual(['a', 'b'])
    const nothing = step(initialState(), { do: 'next_diagnostic' }, ctx())
    expect(nothing.announce).toBe('no diagnostics')
  })

  test('delete previews cascades; nudge/pan/arrange are layout only and keep the selection', () => {
    const del = step({ selection: ['b'] }, { do: 'delete_selected' }, ctx())
    expect(del.preview).toEqual(['edge e1'])
    expect(del.ops).toEqual([{ op: 'remove_node', id: 'b' }])
    const nudge = step(
      { selection: ['a'] },
      { do: 'nudge', dx: 3, dy: 4 },
      ctx(),
    )
    expect(nudge.ops).toBeUndefined()
    expect(nudge.layout?.positions.a).toEqual({ x: 3, y: 4 })
    const arr = step(
      { selection: ['a'] },
      { do: 'auto_arrange', positions: { a: { x: 0, y: 0 } } },
      ctx(),
    )
    expect(arr.state.selection).toEqual(['a'])
    expect(arr.ops).toBeUndefined()
  })

  test('every pointer action has a command', () => {
    const commands = new Set<string>(Object.values(POINTER_EQUIVALENTS))
    for (const needed of [
      'select',
      'begin_connect',
      'confirm_connect',
      'disconnect',
      'nudge',
      'pan',
      'open_diagnostics',
      'auto_arrange',
    ])
      expect(commands.has(needed)).toBe(true)
  })
})

describe('SIM-018 overlays', () => {
  const run = { runId: 'r1', observation: 'current' as const }
  const events = [
    { runId: 'r1', seq: 1, element: 'a', kind: 'started' as const },
    { runId: 'r1', seq: 2, element: 'e1', kind: 'data' as const },
    { runId: 'r2', seq: 3, element: 'b', kind: 'finished' as const },
    { runId: 'r1', seq: 4, element: 'ghost', kind: 'data' as const },
  ]

  test('a pulse exists only for an observed event; foreign or unknown events are ignored; definition unchanged', () => {
    const before = serialize(base)
    const v = deriveOverlay({
      definition: base,
      run,
      events,
      clock: { animation: 'on', reducedMotion: false },
    })
    const get = (id: string) => v.elements.find((e) => e.element === id)
    expect(get('e1')).toMatchObject({
      pulse: true,
      last: { runId: 'r1', seq: 2 },
    })
    expect(get('a')).toMatchObject({ state: 'running', pulse: false })
    expect(get('b')).toMatchObject({ state: 'idle', pulse: false })
    expect(v.ignored.map((i) => i.seq)).toEqual([3, 4])
    expect(serialize(base)).toBe(before)
  })

  test('reduced motion carries the same state with no pulse', () => {
    const on = deriveOverlay({
      definition: base,
      run,
      events,
      clock: { animation: 'on', reducedMotion: false },
    })
    const off = deriveOverlay({
      definition: base,
      run,
      events,
      clock: { animation: 'on', reducedMotion: true },
    })
    expect(off.elements.every((e) => !e.pulse)).toBe(true)
    expect(off.elements.map(({ pulse: _p, ...rest }) => rest)).toEqual(
      on.elements.map(({ pulse: _p, ...rest }) => rest),
    )
  })
})

describe('SIM-023 build pinning', () => {
  const rev = (value: number): Revision => ({ scheme: 'seq', value })
  const build = (value: number, id: string) => ({
    source: 'src/main.nu',
    sourceRevision: rev(value),
    buildId: id,
    enginePin: 'engine-1',
  })

  test('a run pins the acknowledged build; a newer edit or failed build does not alter it', () => {
    const pins = createBuildPins()
    expect(pins.startRun('r0').ok).toBe(false)
    pins.sourceAcknowledged('src/main.nu', rev(1))
    pins.buildFinished({ status: 'succeeded', build: build(1, 'b1') })
    const first = pins.startRun('r1')
    expect(first.ok && first.binding.build.sourceRevision).toEqual(rev(1))
    // The IDE edits: revision 2 is acknowledged, then its build fails.
    pins.sourceAcknowledged('src/main.nu', rev(2))
    expect(pins.state().stale).toBe(true)
    pins.buildFinished({
      status: 'failed',
      source: 'src/main.nu',
      sourceRevision: rev(2),
      reason: 'type error',
    })
    expect(pins.binding('r1')?.build.buildId).toBe('b1')
    expect(pins.state().latest?.buildId).toBe('b1')
    expect(pins.state().lastFailure?.reason).toBe('type error')
    const refused = pins.startRun('r2')
    expect(refused.ok).toBe(false)
    expect(!refused.ok && refused.reason).toContain('type error')
    // A rebuild succeeds: a new run pins it; r1 keeps its own.
    pins.buildFinished({ status: 'succeeded', build: build(2, 'b2') })
    const second = pins.startRun('r2')
    expect(second.ok && second.binding.build.buildId).toBe('b2')
    expect(pins.binding('r1')?.build.buildId).toBe('b1')
    expect(() => {
      ;(pins.binding('r1')!.build as { buildId: string }).buildId = 'x'
    }).toThrow()
  })
})

describe('SIM-024 hot replacement', () => {
  const to = {
    source: 's',
    sourceRevision: { scheme: 'seq', value: 2 } as Revision,
    buildId: 'b2',
    enginePin: 'engine-1',
  }
  const setup = () => {
    const pins = createBuildPins()
    pins.buildFinished({
      status: 'succeeded',
      build: {
        ...to,
        buildId: 'b1',
        sourceRevision: { scheme: 'seq', value: 1 },
      },
    })
    pins.startRun('r1', { allowStale: true })
    return pins
  }

  test('undeclared hot replacement is refused with the supported paths and no migration claim', () => {
    const r = setup().requestReplacement('r1', to, { checkpoints: true })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.reason).toContain('does not declare')
    expect(r.offered.map((o) => o.kind)).toEqual(['new_run', 'checkpoint'])
  })

  test('without checkpoints only a new run is offered; an engine change never offers a checkpoint', () => {
    const none = setup().requestReplacement('r1', to, {})
    expect(!none.ok && none.offered.map((o) => o.kind)).toEqual(['new_run'])
    const other = setup().requestReplacement(
      'r1',
      { ...to, enginePin: 'engine-2' },
      { checkpoints: true },
    )
    expect(!other.ok && other.offered.map((o) => o.kind)).toEqual(['new_run'])
  })

  test('a declared transition is the provider’s, and demands new provenance', () => {
    const r = setup().requestReplacement('r1', to, {
      hotReplacement: { transitions: [{ from: 'engine-1', to: 'engine-1' }] },
    })
    expect(r).toEqual({
      ok: true,
      mode: 'provider_hot_replacement',
      requiresNewProvenance: true,
    })
  })
})

describe('SIM-042 goal graph', () => {
  const g1 = { kind: 'goal' as const, id: 'g1' }
  const c1 = { kind: 'criterion' as const, id: 'c1' }
  const g2 = { kind: 'goal' as const, id: 'g2' }
  const entities = [g1, c1, g2]

  test('every edge carries its source record; unsourced or dangling relationships are dropped with a reason', () => {
    const v = projectGoalGraph({
      entities,
      relationships: [
        {
          id: 'r1',
          kind: 'judged_by',
          from: g1,
          to: c1,
          source: { owner: 'apps', recordId: 'crit-rec-1' },
        },
        {
          id: 'r2',
          kind: 'depends_on',
          from: g1,
          to: g2,
          source: { owner: '', recordId: '' },
        },
        {
          id: 'r3',
          kind: 'depends_on',
          from: g1,
          to: { kind: 'task', id: 'nope' },
          source: { owner: 'apps', recordId: 'x' },
        },
      ],
    })
    expect(v.edges.map((e) => e.id)).toEqual(['r1'])
    expect(v.edges.every((e) => e.source.recordId)).toBe(true)
    expect(v.dropped.map((d) => d.record)).toEqual(['r2', 'r3'])
  })

  test('co-located panes create no relationship', () => {
    const v = projectGoalGraph({
      entities,
      relationships: [],
      colocated: [{ pane: 'p1', entities }],
    })
    expect(v.edges).toEqual([])
    expect(v.colocationsIgnored).toBe(3)
  })
})
