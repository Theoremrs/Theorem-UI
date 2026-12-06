// SOURCING: bun:test over the trust-rule toy's own model (TR-12): the chain of
// participants as a construction, the two acts that edit it, and one round of
// the trust rule — the arithmetic a Phaser run executes. The engine that steps
// it is `adapters/phaser-execution.test.ts`'s subject; this file is the rules.
import { describe, expect, test } from 'bun:test'
import type { ModelView } from '@/lib/blocks/sdk/adapters/contract'
import { CONSTRUCTION_ACTS } from '@/lib/blocks/sdk/construction-ops'
import {
  GUARDED_FLOOR,
  MIRROR_START,
  OPEN_GIVE,
  PARTICIPANT,
  PARTICIPANT_RECORD,
  PARTICIPANT_STRATEGY,
  POOL_BAND,
  RETURN_BAND,
  TRUST_PERIOD_MS,
  chainOf,
  giveFor,
  participantRules,
  startTrustChain,
} from './trust-rule'
import type { ParticipantState } from './trust-rule'

/** The entries one tick is given: what the model holds, by identity, in seat order. */
const entriesOf = (chain: ReturnType<typeof startTrustChain>) =>
  chain.construction
    .objects()
    .map((instance) => ({
      id: instance.id,
      definition: instance.definition,
      model: instance.state,
      reading: {
        entrusted: (instance.state as ParticipantState).entrusted,
        received: (instance.state as ParticipantState).received,
        gain: (instance.state as ParticipantState).gain,
      },
    }))
    .sort(
      (a, b) =>
        (a.model as ParticipantState).seat - (b.model as ParticipantState).seat,
    )

/** A random source with an explicit state, as the run holds one. */
const seeded = (state: number) => () => {
  state ^= state << 13
  state >>>= 0
  state ^= state >>> 17
  state ^= state << 5
  state >>>= 0
  return (state >>> 0) / 2 ** 32
}

const emptyView = { revision: '0' } as unknown as ModelView

const tickOf = (
  chain: ReturnType<typeof startTrustChain>,
  given: { random: () => number; input?: Map<string, unknown>; round?: string },
) =>
  participantRules(chain.construction).tick({
    view: emptyView,
    entries: entriesOf(chain),
    input: given.input ?? new Map(),
    random: given.random,
    round: given.round ?? '1',
  })

describe('the trust-rule toy as a construction (TR-12)', () => {
  test('starts a chain of participants, each paid by the one before it', () => {
    const chain = startTrustChain()
    expect(chain.construction.objects()).toHaveLength(3)
    expect(
      chainOf(chain.construction).map((one) => [one.id, one.from]),
    ).toEqual([
      ['participant/a', null],
      ['participant/b', 'participant/a'],
      ['participant/c', 'participant/b'],
    ])
    for (const instance of chain.construction.objects()) {
      expect(instance.definition.id).toBe(PARTICIPANT)
      expect((instance.state as ParticipantState).entrusted).toBe(0)
      expect((instance.state as ParticipantState).received).toBe(MIRROR_START)
      expect((instance.state as ParticipantState).gain).toBe(0)
    }
    expect(TRUST_PERIOD_MS).toBeGreaterThan(0)
  })

  test('a strategy is what it hands out: open a lot, guarded half, mirror the same', () => {
    expect(giveFor('open', 0.1)).toBe(OPEN_GIVE)
    expect(giveFor('guarded', 0.6)).toBe(0.3)
    expect(giveFor('guarded', 0)).toBe(GUARDED_FLOOR)
    expect(giveFor('mirror', 0.55)).toBe(0.55)
  })

  test('one round pays each participant from the one before it, at the seeded rate', () => {
    const chain = startTrustChain()
    // The chain hands out by strategy; b is paid by a, c is paid by b.
    const after = tickOf(chain, { random: seeded(7) })
    const a = after['participant/a'] as {
      entrusted: number
      received: number
      gain: number
    }
    const b = after['participant/b'] as {
      entrusted: number
      received: number
      gain: number
    }
    const c = after['participant/c'] as {
      entrusted: number
      received: number
      gain: number
    }
    // a hands its own strategy's amount and is paid by the pool: within
    // [half, all] of what it handed out, never more.
    expect(a.entrusted).toBe(OPEN_GIVE)
    expect(a.received).toBeLessThanOrEqual(a.entrusted)
    expect(a.received).toBeGreaterThanOrEqual(a.entrusted * 0.5)
    // b and c hand out half of what came back, so a round moves the chain.
    expect(b.entrusted).toBe(0.2)
    expect(c.entrusted).toBe(0.2)
    // ...and what they hand out is paid back at the seeded rate, in [0.3, 1].
    expect(b.received / a.entrusted).toBeGreaterThanOrEqual(0.3)
    expect(b.received / a.entrusted).toBeLessThanOrEqual(1)
    expect(c.received / b.entrusted).toBeGreaterThanOrEqual(0.3)
    expect(c.received / b.entrusted).toBeLessThanOrEqual(1)
    // Gain is the difference, exactly.
    expect(a.gain).toBeCloseTo(a.received - a.entrusted, 9)
    expect(b.gain).toBeCloseTo(b.received - b.entrusted, 9)
  })

  test('the same seed replays a round bit for bit, and another seed does not', () => {
    const chain = startTrustChain()
    const once = tickOf(chain, { random: seeded(11) })
    const again = tickOf(chain, { random: seeded(11) })
    expect(JSON.stringify(again)).toBe(JSON.stringify(once))
    const other = tickOf(chain, { random: seeded(12) })
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(once))
  })

  test('an input overrides a participant’s own hand for exactly one round', () => {
    const chain = startTrustChain()
    const mine = new Map<string, unknown>([['participant/b', { entrust: 0.9 }]])
    const first = tickOf(chain, { random: seeded(3), input: mine })
    expect((first['participant/b'] as { entrusted: number }).entrusted).toBe(
      0.9,
    )
    const next = tickOf(chain, { random: seeded(3) })
    expect((next['participant/b'] as { entrusted: number }).entrusted).toBe(0.2)
  })

  test('gain accumulates over rounds, in the reading it is handed', () => {
    const chain = startTrustChain()
    const first = tickOf(chain, { random: seeded(5) })
    const once = first['participant/b'] as { gain: number }
    const rules = participantRules(chain.construction)
    const second = rules.tick({
      view: emptyView,
      entries: entriesOf(chain).map((entry) => ({
        ...entry,
        reading: first[entry.id],
      })),
      input: new Map(),
      random: seeded(5),
      round: '2',
    })
    const twice = second['participant/b'] as { gain: number }
    expect(twice.gain).toBeGreaterThan(once.gain)
  })

  test('a strategy is one construction edit; a round’s outcome is another and keeps it', async () => {
    const chain = startTrustChain()
    const revision = chain.construction.revision
    const changed = await chain.construction.dispatch(PARTICIPANT_STRATEGY, {
      target: {
        id: 'participant/b',
        definition: { id: PARTICIPANT, version: '1' },
      },
      args: { strategy: 'open' },
      entry: 'keyboard',
    })
    expect(changed.outcome).toBe('accepted')
    expect(chain.construction.revision).not.toBe(revision)
    expect(
      (chain.construction.state('participant/b') as ParticipantState).strategy,
    ).toBe('open')
    const recorded = await chain.construction.dispatch(PARTICIPANT_RECORD, {
      target: {
        id: 'participant/b',
        definition: { id: PARTICIPANT, version: '1' },
      },
      args: { entrusted: 0.8, received: 0.5, gain: -0.3 },
      entry: 'agent',
    })
    expect(recorded.outcome).toBe('accepted')
    const state = chain.construction.state('participant/b') as ParticipantState
    // The outcome is written; the strategy the person chose is not overwritten.
    expect(state.entrusted).toBe(0.8)
    expect(state.gain).toBe(-0.3)
    expect(state.strategy).toBe('open')
    // Undo takes the round's record back out, one edit at a time.
    chain.construction.undo()
    expect(
      (chain.construction.state('participant/b') as ParticipantState).entrusted,
    ).toBe(0)
    expect(
      (chain.construction.state('participant/b') as ParticipantState).strategy,
    ).toBe('open')
  })

  test('an amount outside the toy’s own range is refused, not clamped', async () => {
    const chain = startTrustChain()
    const refused = await chain.construction.dispatch(PARTICIPANT_RECORD, {
      target: {
        id: 'participant/a',
        definition: { id: PARTICIPANT, version: '1' },
      },
      args: { entrusted: 2, received: 0.5, gain: 0 },
      entry: 'agent',
    })
    expect(refused.outcome).toBe('rejected')
    expect(
      (chain.construction.state('participant/a') as ParticipantState).entrusted,
    ).toBe(0)
  })

  test('a new participant extends the chain, and a removed one is paid by nobody', async () => {
    const chain = startTrustChain()
    const definition = { id: PARTICIPANT, version: '1' }
    const made = await chain.construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: 'participant/d', definition },
      args: { seat: 3, strategy: 'guarded' },
      entry: 'keyboard',
    })
    expect(made.outcome).toBe('accepted')
    chain.construction.relate({
      kind: 'signal-connection',
      id: 'link/c-d',
      from: { object: { id: 'participant/c', definition }, port: 'hand' },
      to: { object: { id: 'participant/d', definition }, port: 'trust' },
    })
    expect(
      chainOf(chain.construction).map((one) => [one.id, one.from]),
    ).toEqual([
      ['participant/a', null],
      ['participant/b', 'participant/a'],
      ['participant/c', 'participant/b'],
      ['participant/d', 'participant/c'],
    ])
    // Removing the middle of the chain leaves the last one with no one to pay
    // it: it is matched by the pool instead of silently keeping the old link.
    await chain.construction.dispatch(CONSTRUCTION_ACTS.delete, {
      target: { id: 'participant/b', definition },
      args: {},
      entry: 'keyboard',
    })
    expect(
      chainOf(chain.construction).map((one) => [one.id, one.from]),
    ).toEqual([
      ['participant/a', null],
      ['participant/c', null],
      ['participant/d', 'participant/c'],
    ])
  })

  test('replacing a link changes who pays a participant, and the next round says so', async () => {
    const chain = startTrustChain({ participants: 4 })
    const rules = participantRules(chain.construction)
    const first = rules.tick({
      view: emptyView,
      entries: entriesOf(chain),
      input: new Map(),
      random: seeded(21),
      round: '1',
    }) as Record<string, { entrusted: number; received: number }>
    const paidByB = first['participant/c']!.received
    // Take c's payer away, and let a pay it instead: two acts, and the one
    // writer rule holds at every step in between.
    const definition = { id: PARTICIPANT, version: '1' }
    await chain.construction.dispatch(CONSTRUCTION_ACTS.disconnect, {
      target: { id: 'participant/b', definition },
      args: {
        relationship: chain.construction
          .connections()
          .find((one) => one.id === 'link/2')!,
      },
      entry: 'pointer',
    })
    expect(
      chainOf(chain.construction).map((one) => [one.id, one.from]),
    ).toEqual([
      ['participant/a', null],
      ['participant/b', 'participant/a'],
      ['participant/c', null],
      ['participant/d', 'participant/c'],
    ])
    const afterTakeAway = rules.tick({
      view: emptyView,
      entries: entriesOf(chain).map((entry) => ({
        ...entry,
        reading: first[entry.id],
      })),
      input: new Map(),
      random: seeded(21),
      round: '2',
    }) as Record<string, { entrusted: number; received: number }>
    // Paid by the pool now: its return is its OWN hand at the pool's rate,
    // not the hand that used to pay it.
    const own = afterTakeAway['participant/c']!.entrusted
    const ratio = afterTakeAway['participant/c']!.received / own
    expect(ratio).toBeGreaterThanOrEqual(POOL_BAND.least)
    expect(ratio).toBeLessThanOrEqual(POOL_BAND.most)
    expect(afterTakeAway['participant/c']!.received).not.toBe(paidByB)
    const joined = await chain.construction.dispatch(
      CONSTRUCTION_ACTS.connect,
      {
        target: { id: 'participant/a', definition },
        args: {
          relationship: {
            kind: 'signal-connection',
            id: 'link/a-c',
            from: { object: { id: 'participant/a', definition }, port: 'hand' },
            to: { object: { id: 'participant/c', definition }, port: 'trust' },
          },
        },
        entry: 'agent',
      },
    )
    expect(joined.outcome).toBe('accepted')
    const third = rules.tick({
      view: emptyView,
      entries: entriesOf(chain).map((entry) => ({
        ...entry,
        reading: afterTakeAway[entry.id],
      })),
      input: new Map(),
      random: seeded(21),
      round: '3',
    }) as Record<string, { entrusted: number; received: number }>
    // Paid by a now: the return tracks a's hand, and cannot track b's.
    const trackA =
      third['participant/c']!.received /
      afterTakeAway['participant/a']!.entrusted
    const trackB =
      third['participant/c']!.received /
      afterTakeAway['participant/b']!.entrusted
    expect(trackA).toBeGreaterThanOrEqual(RETURN_BAND.least)
    expect(trackA).toBeLessThanOrEqual(RETURN_BAND.most)
    expect(trackB).toBeGreaterThan(RETURN_BAND.most)
  })
})
