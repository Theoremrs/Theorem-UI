// SOURCING: bun:test over playback.ts, reading runs back through the real RunWriter and
// reopenRun against the backend fake (SIM-011).
import { describe, expect, test } from 'bun:test'
import { canonicalJson, digestBytes } from '../../blocks/artifact-runtime'
import { RunWriter, reopenRun } from '../../theorem/artifact-store'
import type { RecordedObservation } from '../../theorem/artifact-store'
import { backend } from '../../../../test/blocks/artifact-backend'
import { fixtureRunRef } from './fixture-provider'
import { playRecording, scrubTo } from './playback'
import { actionProvider, providerIdentity } from './provider'

async function observation(
  index: number,
  state: unknown | undefined,
): Promise<RecordedObservation> {
  if (state === undefined)
    return {
      index: String(index),
      time: String(index),
      stateDigest: `sha256:${index.toString(16).padStart(64, '0')}`,
    }
  const text = canonicalJson(state)
  return {
    index: String(index),
    time: String(index),
    stateDigest: await digestBytes(new TextEncoder().encode(text)),
    state: text,
  }
}

describe('recorded playback never runs an external effect', () => {
  test('a recording with external actions replays what was recorded, and the live sink is called zero times', async () => {
    const live = { calls: 0 }
    const provider = actionProvider({
      identity: providerIdentity('mock', 'orders'),
      respond: () => ({ accepted: true }),
      sink: {
        send: async () => {
          live.calls += 1
          return 'real'
        },
      },
    })
    // Record: the action happens once, through the provider, and its record is the observation.
    const action = await provider.perform({
      name: 'place-order',
      request: { sku: 'a1', qty: '2' },
    })
    const fake = backend()
    const run = {
      ...(await fixtureRunRef('fixture:rec', 1n)),
      reproducibility: 'recorded' as const,
    }
    const writer = new RunWriter(fake.store, run)
    await writer.append('event', [
      await observation(0, { tick: '0' }),
      await observation(1, { tick: '1', externalAction: action }),
      await observation(2, { tick: '2' }),
    ])
    await writer.settled()

    const reopened = await reopenRun(fake.store, run.id)
    const before = live.calls
    const playback = playRecording(reopened)
    scrubTo(playback, '1')
    scrubTo(playback, '1')
    expect(live.calls).toBe(before)
    expect(playback).toMatchObject({
      mode: 'recorded-playback',
      liveEffects: 0,
      exact: true,
    })
    expect(playback.frames.map((frame) => frame.index)).toEqual(['0', '1', '2'])
    const replayed = playback.frames[1]!.externalAction
    expect(replayed).toMatchObject({
      name: 'place-order',
      simulated: true,
      provider: { kind: 'mock' },
      response: { accepted: true },
      executedByPlayback: false,
    })
    // The replay is the recorded observations, byte for byte.
    expect(playback.frames.map((frame) => frame.state)).toEqual(
      reopened.observations.map((held) => held.state),
    )
  })

  test('a moment whose state was not retained is reported, not replaced, and exact replay is not claimed', async () => {
    const fake = backend()
    const run = {
      ...(await fixtureRunRef('fixture:thin', 1n)),
      reproducibility: 'recorded' as const,
    }
    const writer = new RunWriter(fake.store, run)
    await writer.append('event', [
      await observation(0, { tick: '0' }),
      await observation(1, undefined),
    ])
    await writer.settled()
    const playback = playRecording(await reopenRun(fake.store, run.id))
    expect(playback).toMatchObject({ exact: false, notHeld: ['1'] })
    expect(scrubTo(playback, '1')).toEqual({
      status: 'not-held',
      reason: 'state-not-retained',
    })
    expect(scrubTo(playback, '7')).toEqual({
      status: 'not-held',
      reason: 'no-such-moment',
    })
    expect(scrubTo(playback, '0').status).toBe('held')
  })

  test('playback has no effect port: its signature takes only the stored run', () => {
    expect(playRecording.length).toBe(1)
  })
})
