// SOURCING: none — bun:test over ./presence-session with ./presence-roster and ./presence-target (SDK-020, IDE-036)
import { describe, expect, test } from 'bun:test'
import {
  attachSession,
  emptySessions,
  moveSession,
  presencesOf,
  resumeFollow,
  revealFor,
  startFollow,
  stopFollow,
  viewInput,
} from './presence-session'
import type { PresenceSessions, SessionJob } from './presence-session'
import { presenceRoster } from './presence-roster'
import type { Resolution } from './presence-target'

const jobs: SessionJob[] = [
  { id: 'build-1', status: 'running' },
  { id: 'tests-1', status: 'waiting' },
]
const context = {
  refs: { goal: 'g1', task: 't7', criteria: ['c1'] },
  resource: { type: 'document', id: 'src/a.ts' },
}

const started = (): PresenceSessions =>
  attachSession(emptySessions(), {
    id: 'sess-1',
    agentId: 'theo',
    surface: 'ide',
    view: 'ide.editor',
    context,
    jobs,
  })

describe('SDK-020: one agent session moves between IDE, Studio and compact presence', () => {
  test('the same session keeps its id, context, jobs and its one presence across every move', () => {
    let state = started()
    const first = presencesOf(state)
    expect(first).toHaveLength(1)
    for (const [surface, view] of [
      ['studio', 'studio.graph'],
      ['compact', undefined],
      ['ide', 'ide.editor'],
      ['compact', undefined],
      ['studio', 'studio.timeline'],
    ] as const) {
      state = moveSession(state, 'sess-1', surface, view)
      const shown = presencesOf(state)
      // One presence, under the same id, for the same session.
      expect(shown).toHaveLength(1)
      expect(shown[0]).toMatchObject({
        id: first[0]!.id,
        session: 'sess-1',
        surface,
        ...(view ? { view } : {}),
      })
      expect(Object.keys(state.sessions)).toEqual(['sess-1'])
      const session = state.sessions['sess-1']!
      // The very same values: nothing was rebuilt, so no job restarted and no plan forgotten.
      expect(session.jobs).toBe(jobs)
      expect(session.context).toBe(context)
      expect(session.jobs.map((j) => j.status)).toEqual(['running', 'waiting'])
    }
  })

  test('asking for the agent on another surface moves its session; it does not add a second agent or job', () => {
    const state = attachSession(started(), {
      id: 'sess-2',
      agentId: 'theo',
      surface: 'studio',
      view: 'studio.graph',
      jobs: [{ id: 'build-2', status: 'running' }],
    })
    expect(Object.keys(state.sessions)).toEqual(['sess-1'])
    expect(presencesOf(state)).toHaveLength(1)
    expect(presencesOf(state)[0]).toMatchObject({
      session: 'sess-1',
      surface: 'studio',
    })
    expect(state.sessions['sess-1']!.jobs).toBe(jobs)
  })

  test('another agent is another presence, and the id is the roster representation id', () => {
    const state = attachSession(started(), {
      id: 'sess-k',
      agentId: 'kit',
      surface: 'compact',
    })
    const ids = presencesOf(state).map((p) => p.id)
    expect(ids).toEqual(['representation:theo', 'representation:kit'])
    // The roster that places the representation in the workspace names the same one.
    const roster = presenceRoster({
      agents: [
        {
          agentId: 'theo',
          name: 'Theo',
          primary: true,
          representation: { kind: 'theo' },
        },
      ],
      recipientOf: () => null,
      panes: [],
    })
    expect(roster[0]!.id).toBe(ids[0]!)
  })

  test('a move for a session that does not exist changes nothing', () => {
    const state = started()
    expect(moveSession(state, 'nope', 'studio', 'studio.graph')).toBe(state)
  })
})

describe('IDE-036: local input suspends following in that view only', () => {
  const placed: Resolution = {
    status: 'placed',
    box: { left: 0, top: 0, right: 10, bottom: 10 },
    contentBox: { left: 0, top: 80, right: 10, bottom: 96 },
    revision: 4,
  }

  test('following is explicit; typing or navigating suspends it in that view, keeps the other view following, and leaves the agent working', () => {
    let state = started()
    state = attachSession(state, { id: 'x', agentId: 'theo', surface: 'ide' })
    state = startFollow(state, 'ide.editor', 'sess-1').state
    state = startFollow(state, 'ide.diff', 'sess-1').state
    const sessionsBefore = state.sessions
    const typed = viewInput(state, 'ide.editor')
    expect(typed.follows['ide.editor']!.status).toBe('suspended')
    expect(typed.follows['ide.diff']!.status).toBe('following')
    // Unrelated agent work continues: the sessions, their jobs and presences are the same values.
    expect(typed.sessions).toBe(sessionsBefore)
    expect(typed.sessions['sess-1']!.jobs).toBe(jobs)
    expect(presencesOf(typed)).toEqual(presencesOf(state))
  })

  test('once suspended the agent movement reveals nothing in that view: no scroll, no focus', () => {
    let state = startFollow(started(), 'ide.editor', 'sess-1').state
    expect(revealFor(state, 'ide.editor', 'sess-1', placed)).toMatchObject({
      action: 'scroll-into-view',
      focus: false,
    })
    state = viewInput(state, 'ide.editor')
    expect(revealFor(state, 'ide.editor', 'sess-1', placed)).toBeUndefined()
  })

  test('the view own reveal is not input, so following does not suspend itself', () => {
    const state = startFollow(started(), 'ide.editor', 'sess-1').state
    expect(viewInput(state, 'ide.editor', 'follow')).toBe(state)
    expect(
      viewInput(state, 'ide.editor', 'follow').follows['ide.editor'],
    ).toEqual({ session: 'sess-1', status: 'following' })
  })

  test('input in a view nobody follows changes nothing, and following can be resumed or stopped', () => {
    const state = started()
    expect(viewInput(state, 'ide.editor')).toBe(state)
    const suspended = viewInput(
      startFollow(state, 'ide.editor', 'sess-1').state,
      'ide.editor',
    )
    const back = resumeFollow(suspended, 'ide.editor', placed)
    expect(back.state.follows['ide.editor']!.status).toBe('following')
    expect(back.reveal).toMatchObject({ view: 'ide.editor', focus: false })
    expect(stopFollow(back.state, 'ide.editor').follows).toEqual({})
  })

  test('following only reveals for the session being followed, and not a target that is withdrawn', () => {
    const state = startFollow(started(), 'ide.editor', 'sess-1').state
    expect(revealFor(state, 'ide.editor', 'other', placed)).toBeUndefined()
    expect(
      revealFor(state, 'ide.editor', 'sess-1', {
        status: 'withdrawn',
        reason: 'stale_revision',
      }),
    ).toBeUndefined()
  })

  test('moving the session off a view ends its following there', () => {
    const state = startFollow(started(), 'ide.editor', 'sess-1').state
    expect(
      moveSession(state, 'sess-1', 'studio', 'studio.graph').follows,
    ).toEqual({})
  })
})
