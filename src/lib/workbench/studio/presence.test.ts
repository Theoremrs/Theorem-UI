// SOURCING: none — bun:test over ./presence with ../presence-target and ../presence-session (SIM-038, SIM-039)
import { describe, expect, test } from 'bun:test'
import {
  attachSession,
  emptySessions,
  revealFor,
  startFollow,
  viewInput,
} from '../presence-session'
import { resolveTarget } from '../presence-target'
import type { PresenceView, Resolution } from '../presence-target'
import { DAG_PROFILE } from './graph'
import type { GraphDefinition, GraphLayout } from './graph'
import {
  GRAPH_VIEW,
  TIMELINE_VIEW,
  graphView,
  momentTarget,
  nodeTarget,
  parameterTarget,
  recordedTicks,
  timelineView,
} from './presence'
import type { RunViewState } from './run-view'

const refs = { goal: 'g1', task: 't-tune', criteria: ['c-loss-below-0.1'] }
const who = { agentId: 'theo', session: 's1', refs }
const graph = { id: 'exp-1', revision: 7 }

const definition: GraphDefinition = {
  profile: DAG_PROFILE,
  nodes: [
    {
      id: 'a',
      kind: 'source',
      version: 1,
      params: { rate: 0.1, seed: 4 },
    },
    {
      id: 'b',
      kind: 'sink',
      version: 1,
      params: { window: 8 },
    },
  ],
  edges: [],
  dependencies: [],
}
const canvas = { left: 200, top: 50, right: 800, bottom: 450 }
const layout = (over: Partial<GraphLayout['viewport']> = {}): GraphLayout => ({
  positions: { a: { x: 10, y: 20 }, b: { x: 400, y: 300 } },
  viewport: { x: 0, y: 0, zoom: 1, ...over },
})
const view = (
  l: GraphLayout,
  extra: { shown?: boolean; revision?: number } = {},
) =>
  graphView({
    graphId: graph.id,
    revision: extra.revision ?? graph.revision,
    definition,
    layout: l,
    canvas,
    ...(extra.shown === undefined ? {} : { shown: extra.shown }),
  })
const only = (v: PresenceView) => (id: string) => (v.id === id ? v : undefined)

const run: Pick<RunViewState, 'runId' | 'accepted' | 'tick' | 'frame'> = {
  runId: 'run-9',
  tick: '1200',
  frame: { id: '5', tick: '1100', revision: '2', derived: false },
  accepted: [
    {
      sequence: '2',
      requestId: 'r',
      path: 'a.rate',
      value: 0.2,
      effectiveTick: '600',
      at: 0,
    },
  ],
}

describe('SIM-038: a Studio target resolves through the view transforms and carries its task references', () => {
  test('a node resolves through pan and zoom to the screen box the canvas shows now', () => {
    const t = nodeTarget(who, graph, 'a')
    const flat = resolveTarget(t, only(view(layout())))
    // Content (10,20) is at the canvas origin plus 10,20; two params make the node 24 + 2 * 20 tall.
    expect(flat).toMatchObject({
      status: 'placed',
      box: { left: 210, top: 70, right: 370, bottom: 134 },
      refs,
    })
    const zoomed = resolveTarget(
      t,
      only(view(layout({ zoom: 2, x: 30, y: -10 }))),
    )
    expect(zoomed).toMatchObject({
      status: 'placed',
      box: { left: 250, top: 80, right: 570, bottom: 208 },
      refs,
    })
  })

  test('a parameter is its row of its node, in sorted order, and follows the zoom', () => {
    const rate = resolveTarget(
      parameterTarget(who, graph, 'a', 'rate'),
      only(view(layout())),
    )
    const seed = resolveTarget(
      parameterTarget(who, graph, 'a', 'seed'),
      only(view(layout({ zoom: 2 }))),
    )
    expect(rate).toMatchObject({
      status: 'placed',
      box: { top: 94, bottom: 114 },
      refs,
    })
    // Row 1 at zoom 2: content top 20 + 24 + 20 = 64, drawn at 2 * 64 + 50.
    expect(seed).toMatchObject({
      status: 'placed',
      box: { top: 178, bottom: 218 },
      refs,
    })
  })

  test('a parameter or node the definition does not have, or a revision that moved, is withdrawn, not guessed', () => {
    const v = only(view(layout()))
    expect(
      resolveTarget(parameterTarget(who, graph, 'a', 'missing'), v),
    ).toMatchObject({ status: 'withdrawn', reason: 'unplaceable', refs })
    expect(resolveTarget(nodeTarget(who, graph, 'zzz'), v).status).toBe(
      'withdrawn',
    )
    expect(
      resolveTarget(
        nodeTarget(who, graph, 'a'),
        only(view(layout(), { revision: 8 })),
      ),
    ).toMatchObject({ status: 'withdrawn', reason: 'stale_revision', refs })
  })

  test('a recorded moment lies on the timeline in proportion to its tick, and an unrecorded tick has no target', () => {
    const track = { left: 0, top: 500, right: 1000, bottom: 520 }
    const timeline = timelineView({
      run: 'run-9',
      revision: 2,
      from: '0',
      to: '1200',
      track,
    })
    expect(recordedTicks(run)).toEqual(new Set(['1200', '1100', '600']))
    const t = momentTarget(who, run, 2, '600')!
    expect(t.view).toBe(TIMELINE_VIEW)
    const at = resolveTarget(t, only(timeline))
    expect(at).toMatchObject({
      status: 'placed',
      box: { left: 499, right: 501, top: 500, bottom: 520 },
      refs,
    })
    // Nothing was recorded at tick 601: no moment is made up for it.
    expect(momentTarget(who, run, 2, '601')).toBeUndefined()
    // A moment past the end of the track is not drawn at the end.
    const short = timelineView({
      run: 'run-9',
      revision: 2,
      from: '0',
      to: '1000',
      track,
    })
    expect(resolveTarget(t, only(short)).status).toBe('placed')
    expect(
      resolveTarget(momentTarget(who, run, 2, '1100')!, only(short)),
    ).toMatchObject({ status: 'withdrawn', reason: 'unplaceable' })
  })

  test('resolving does not move the camera: the layout is the same value afterwards', () => {
    const l = layout({ zoom: 2, x: 5 })
    const frozen = JSON.stringify(l)
    resolveTarget(nodeTarget(who, graph, 'b'), only(view(l)))
    expect(JSON.stringify(l)).toBe(frozen)
  })
})

describe('SIM-039: an offscreen target or another view causes no focus theft or pan; Follow reveals it, and input stops following', () => {
  // Node b is far to the right: panned left it is out of the canvas.
  const away = layout({ x: -900 })
  const t = nodeTarget(who, graph, 'b')
  const sessions = attachSession(emptySessions(), {
    id: 's1',
    agentId: 'theo',
    surface: 'studio',
    view: TIMELINE_VIEW,
  })

  test('offscreen is a reference with no position, and nothing is revealed unless the view is followed', () => {
    const r = resolveTarget(t, only(view(away)))
    expect(r.status).toBe('offscreen')
    expect(r).toMatchObject({ refs })
    expect(revealFor(sessions, GRAPH_VIEW, 's1', r)).toBeUndefined()
  })

  test('a target in a view the person is not looking at is withdrawn from there, and no reveal happens', () => {
    const onlyTimeline = only(
      timelineView({
        run: 'run-9',
        revision: 2,
        from: '0',
        to: '1200',
        track: { left: 0, top: 500, right: 1000, bottom: 520 },
      }),
    )
    const r = resolveTarget(t, onlyTimeline)
    expect(r).toMatchObject({
      status: 'withdrawn',
      reason: 'view_missing',
      refs,
    })
    expect(revealFor(sessions, GRAPH_VIEW, 's1', r)).toBeUndefined()
  })

  test('explicit Follow reveals the offscreen target without taking focus; the view own pan is not input; the person pan stops following', () => {
    const r: Resolution = resolveTarget(t, only(view(away)))
    const followed = startFollow(sessions, GRAPH_VIEW, 's1', r)
    expect(followed.reveal).toMatchObject({
      view: GRAPH_VIEW,
      action: 'scroll-into-view',
      focus: false,
      contentBox: { left: 400, top: 300 },
    })
    // The agent moves on while followed: its next target is revealed too.
    expect(revealFor(followed.state, GRAPH_VIEW, 's1', r)).toBeDefined()
    // Our own pan to the target is origin `follow`: still following.
    const afterReveal = viewInput(followed.state, GRAPH_VIEW, 'follow')
    expect(afterReveal.follows[GRAPH_VIEW]!.status).toBe('following')
    // The person drags the canvas: following stops there, and the agent's next target reveals nothing.
    const dragged = viewInput(followed.state, GRAPH_VIEW, 'person')
    expect(dragged.follows[GRAPH_VIEW]!.status).toBe('suspended')
    expect(revealFor(dragged, GRAPH_VIEW, 's1', r)).toBeUndefined()
    expect(dragged.sessions).toBe(sessions.sessions)
  })
})
