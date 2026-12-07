// SOURCING: bun:test over the two acts that change the shape of a scene's own
// relationship graph (TR-04/TR-12): joining two objects with one relationship
// and taking one away by the identity it is known by. They are acts like any
// other — one revision, one undo, the scene's own verdicts — which is what makes
// "disconnect this and wire it there instead" a change a person (or an agent)
// can make to a running arrangement.
import { describe, expect, test } from 'bun:test'
import {
  CONSTRUCTION_ACTS,
  CONSTRUCTION_CONNECT,
  CONSTRUCTION_DISCONNECT,
} from './construction-ops'
import {
  startTrustChain,
  participantRef,
  PARTICIPANT,
} from '@/stories/fixtures/reference/trust-rule'
import type { SignalConnection } from './types'

const definition = { id: PARTICIPANT, version: '1' }

const wire = (id: string, from: string, to: string): SignalConnection => ({
  kind: 'signal-connection',
  id,
  from: { object: { id: from, definition }, port: 'hand' },
  to: { object: { id: to, definition }, port: 'trust' },
})

const chain = () => startTrustChain({ participants: 4 }).construction

describe('joining and taking away a relationship (TR-04/TR-12)', () => {
  test('a join is one act: one revision, one undo, and the scene reads it', async () => {
    const construction = chain()
    const revision = construction.revision
    // participant/a's trust input has no writer: the pool pays it, so a hand
    // can take that over.
    const receipt = await construction.dispatch(CONSTRUCTION_CONNECT, {
      target: participantRef('participant/d'),
      args: {
        relationship: wire('link/d-a', 'participant/d', 'participant/a'),
      },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('accepted')
    expect(construction.revision).not.toBe(revision)
    expect(
      construction
        .connections()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['link/1', 'link/2', 'link/3', 'link/d-a'])
    construction.undo()
    expect(
      construction
        .connections()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['link/1', 'link/2', 'link/3'])
  })

  test('the scene refuses a second writer before the join lands', async () => {
    const construction = chain()
    const revision = construction.revision
    // participant/c's trust input is already paid by participant/b.
    const refused = await construction.dispatch(CONSTRUCTION_CONNECT, {
      target: participantRef('participant/a'),
      args: {
        relationship: wire('link/a-c', 'participant/a', 'participant/c'),
      },
      entry: 'pointer',
    })
    expect(refused.outcome).toBe('rejected')
    expect(refused.refusal?.code).toBe('writer-conflict')
    expect(construction.revision).toBe(revision)
    expect(construction.connections()).toHaveLength(3)
  })

  test('a take-away frees the input, and an undo joins it exactly as it was', async () => {
    const construction = chain()
    const before = construction
      .connections()
      .find((one) => one.id === 'link/2')!
    const receipt = await construction.dispatch(CONSTRUCTION_DISCONNECT, {
      target: participantRef('participant/b'),
      args: { relationship: before },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('accepted')
    expect(
      construction
        .connections()
        .map((one) => one.id)
        .sort(),
    ).toEqual(['link/1', 'link/3'])
    // The input it wrote is free again: another hand can pay it.
    const again = await construction.dispatch(CONSTRUCTION_CONNECT, {
      target: participantRef('participant/a'),
      args: {
        relationship: wire('link/a-c', 'participant/a', 'participant/c'),
      },
      entry: 'pointer',
    })
    expect(again.outcome).toBe('accepted')
    // Undo takes the join away, then puts the original wire back.
    construction.undo()
    construction.undo()
    expect(construction.connections()).toEqual(expect.arrayContaining([before]))
    expect(construction.connections()).toHaveLength(3)
  })

  test('a relationship that is not there is refused by name', async () => {
    const construction = chain()
    const refused = await construction.dispatch(CONSTRUCTION_DISCONNECT, {
      target: participantRef('participant/a'),
      args: {
        relationship: wire('link/a-d', 'participant/a', 'participant/d'),
      },
      entry: 'pointer',
    })
    expect(refused.outcome).toBe('rejected')
    expect(refused.refusal?.code).toBe('unknown-relationship')
  })

  test('the acts are declared where discovery reads them', () => {
    const construction = chain()
    for (const name of [
      CONSTRUCTION_ACTS.connect,
      CONSTRUCTION_ACTS.disconnect,
    ]) {
      const described = construction.describe(name)
      expect(described?.name).toBe(name)
      expect(described?.summary.length).toBeGreaterThan(0)
    }
    expect(CONSTRUCTION_CONNECT).toBe('construction.connect')
    expect(CONSTRUCTION_DISCONNECT).toBe('construction.disconnect')
  })
})
