import { describe, expect, test } from 'bun:test'
import { characterSource, presenceRoster } from './presence-roster'
import type { RosterAgent, RosterPane } from './presence-roster'

const THEO: RosterAgent = {
  agentId: 'a-theo',
  name: 'Theo',
  primary: true,
  representation: { kind: 'theo' },
}
const ADA: RosterAgent = {
  agentId: 'a-ada',
  name: 'Ada',
  primary: false,
  representation: { kind: 'mark' },
}
const CAST: RosterAgent = {
  agentId: 'a-cast',
  name: 'Cast',
  primary: false,
  representation: { kind: 'character', reference: 'https://example.com/c.png' },
}

const pane = (
  id: string,
  kind: string,
  thread?: string,
  focused = false,
): RosterPane => ({
  focused,
  panel: {
    id,
    kind,
    ...(thread ? { resource: { type: 'conversation', thread } } : {}),
  },
})

describe('who is present', () => {
  test('with no organization record, Theo alone, carried by the face', () => {
    const [theo, ...rest] = presenceRoster({ recipientOf: () => null, panes: [pane('p1', 'theo')] })
    expect(rest).toEqual([])
    expect(theo).toMatchObject({ name: 'Theo', face: true, preference: 'theo', anchor: 'p1' })
  })

  test('an agent is present where a pane shows a conversation the person addressed to it', () => {
    const roster = presenceRoster({
      agents: [THEO, ADA, CAST],
      recipientOf: (thread) => (thread === 't2' ? 'a-ada' : null),
      panes: [pane('p1', 'theo', 't1'), pane('p2', 'side-chat', 't2', true), pane('p3', 'shell')],
    })
    expect(roster.map((r) => r.name)).toEqual(['Theo', 'Ada'])
    const ada = roster[1]!
    expect(ada).toMatchObject({ kind: 'mark', face: false, preference: 'a-ada', anchor: 'p2' })
  })

  test('a terminal is nobody’s: no agent is placed on it from its output', () => {
    const roster = presenceRoster({
      agents: [THEO, ADA],
      recipientOf: () => 'a-ada',
      panes: [pane('p3', 'shell'), pane('p4', 'terminal')],
    })
    expect(roster.map((r) => r.name)).toEqual(['Theo'])
    expect(roster[0]!.surfaces).toEqual([])
  })

  test('a choice of an agent the roster no longer has places nobody', () => {
    const roster = presenceRoster({
      agents: [THEO],
      recipientOf: () => 'a-gone',
      panes: [pane('p2', 'side-chat', 't2')],
    })
    expect(roster.map((r) => r.name)).toEqual(['Theo'])
  })

  test('one agent in two panes is one representation, kept near the focused one', () => {
    const roster = presenceRoster({
      agents: [THEO, ADA],
      recipientOf: () => 'a-ada',
      panes: [pane('p2', 'side-chat', 't2'), pane('p5', 'side-chat', 't5', true)],
    })
    expect(roster[1]).toMatchObject({ surfaces: ['p2', 'p5'], anchor: 'p5' })
  })

  test('Theo restyled as a mark gives up the face; nobody else takes it', () => {
    const roster = presenceRoster({
      agents: [{ ...THEO, representation: { kind: 'mark' } }, { ...ADA, representation: { kind: 'theo' } }],
      recipientOf: () => 'a-ada',
      panes: [pane('p2', 'side-chat', 't2')],
    })
    expect(roster.every((r) => !r.face)).toBe(true)
  })
})

describe('what it shows', () => {
  test('only a state the owner reports, the most pressing one', () => {
    const roster = presenceRoster({
      agents: [THEO, ADA],
      recipientOf: (t) => (t === 't1' ? null : 'a-ada'),
      executionOf: (t) => ({ t2: 'running', t5: 'waiting' } as const)[t as 't2' | 't5'],
      panes: [pane('p1', 'theo', 't1'), pane('p2', 'side-chat', 't2'), pane('p5', 'side-chat', 't5')],
    })
    expect(roster[0]!.execution).toBeUndefined()
    expect(roster[1]!.execution).toBe('waiting')
  })

  test('a character is drawn only from an https address', () => {
    expect(characterSource('https://example.com/c.png')).toBe('https://example.com/c.png')
    expect(characterSource('javascript:alert(1)')).toBeUndefined()
    expect(characterSource('http://example.com/c.png')).toBeUndefined()
    expect(characterSource('a fox')).toBeUndefined()
  })
})
