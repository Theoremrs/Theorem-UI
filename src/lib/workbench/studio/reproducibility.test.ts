// SOURCING: bun:test over reproducibility.ts and the fixture engine (SIM-010).
import { describe, expect, test } from 'bun:test'
import { digestBytes, digestOf } from '../../blocks/artifact-runtime'
import {
  FIXTURE_EXECUTABLE,
  FixtureEngine,
  fixtureRender,
} from './fixture-provider'
import { classifyClaim, recomputeCheck, unpinned } from './reproducibility'
import type { NumericalProfile } from './reproducibility'

const profile: NumericalProfile = {
  engine: {
    kind: 'theorem.studio.fixture',
    version: '1',
    executable: FIXTURE_EXECUTABLE,
  },
  inputOrdering: 'declared',
  precision: 'integer',
  parallelism: 'single-thread',
  comparisonBoundary: 'state-digest',
}

const window = {
  width: 8,
  height: 6,
  maxIter: 20,
  originX: -131072,
  originY: -65536,
  step: 16384,
}

describe('the three claims stay distinct', () => {
  test('each maps to its own run value, and only a qualified recomputation is deterministic', () => {
    const recorded = classifyClaim({ claim: 'recorded-playback' })
    const recompute = classifyClaim({
      claim: 'deterministic-recompute',
      profile,
    })
    const statistical = classifyClaim({
      claim: 'statistical-repetition',
      repetition: { repetitions: '30', report: 'distribution' },
    })
    expect(recorded.runReproducibility).toBe('recorded')
    expect(recompute).toMatchObject({
      runReproducibility: 'deterministic',
      equivalence: 'claimed',
    })
    expect(statistical).toMatchObject({
      runReproducibility: 'nondeterministic',
      reasons: [],
    })
    // Statistical repetition is a policy, not a new RunRef value.
    expect(statistical.runReproducibility).not.toBe(
      recompute.runReproducibility,
    )
  })

  test('statistical repetition without a policy is not accepted as one', () => {
    expect(
      classifyClaim({ claim: 'statistical-repetition' }).reasons,
    ).not.toEqual([])
    expect(
      classifyClaim({
        claim: 'statistical-repetition',
        repetition: { repetitions: '1', report: 'x' },
      }).reasons,
    ).not.toEqual([])
  })

  test('a seed alone does not qualify a stochastic recomputation', () => {
    const seedOnly: NumericalProfile = {
      ...profile,
      random: { algorithm: '', seed: '7', stream: '' },
    }
    expect(unpinned(seedOnly, true)).toEqual([
      'random.algorithm',
      'random.stream',
    ])
    expect(
      classifyClaim({
        claim: 'deterministic-recompute',
        profile: seedOnly,
        stochastic: true,
      }),
    ).toMatchObject({
      runReproducibility: 'nondeterministic',
      equivalence: 'withdrawn',
    })
  })
})

describe('deterministic recomputation of the fixture', () => {
  const recorded = () => digestOf(fixtureRender(window))

  test('passes when the declared profile is the one in force', async () => {
    const verdict = await recomputeCheck({
      declared: profile,
      current: structuredClone(profile),
      recorded: await recorded(),
      recompute: () => fixtureRender(window),
    })
    expect(verdict.verdict).toBe('equivalent')
  })

  test('compares artifact bytes when that is the declared boundary', async () => {
    const bytesProfile: NumericalProfile = {
      ...profile,
      comparisonBoundary: 'artifact-bytes',
    }
    const bytes = new TextEncoder().encode('fixture bytes')
    const verdict = await recomputeCheck({
      declared: bytesProfile,
      current: bytesProfile,
      recorded: await digestBytes(bytes),
      recompute: () => bytes,
    })
    expect(verdict.verdict).toBe('equivalent')
  })

  test('reports a real difference rather than claiming equivalence', async () => {
    const verdict = await recomputeCheck({
      declared: profile,
      current: profile,
      recorded: await recorded(),
      recompute: () => fixtureRender({ ...window, maxIter: 21 }),
    })
    expect(verdict.verdict).toBe('different')
  })

  test('changing an unqualified profile withdraws the claim and recomputes nothing', async () => {
    let recomputed = 0
    const unqualified: NumericalProfile = { ...profile, precision: '' }
    const verdict = await recomputeCheck({
      declared: profile,
      current: unqualified,
      recorded: await recorded(),
      recompute: () => {
        recomputed += 1
        return fixtureRender(window)
      },
    })
    expect(verdict).toMatchObject({ verdict: 'withdrawn' })
    expect(recomputed).toBe(0)
  })

  test('a qualified but different profile is not the declared one, so the claim is withdrawn', async () => {
    const verdict = await recomputeCheck({
      declared: profile,
      current: { ...profile, parallelism: 'threads:4' },
      recorded: await recorded(),
      recompute: () => fixtureRender(window),
    })
    expect(verdict).toMatchObject({
      verdict: 'withdrawn',
      reasons: ['the profile in force is not the one the run declared'],
    })
  })

  test('the fixture engine replays identically past 2^53', async () => {
    const run = (): Array<string> => {
      const engine = new FixtureEngine(1n)
      return Array.from({ length: 5 }, () => engine.stateText())
    }
    // Different engines, same seed and inputs: the same states, byte for byte.
    const a = new FixtureEngine(1n)
    const b = new FixtureEngine(1n)
    for (let i = 0; i < 40; i++) {
      a.step(i % 7 === 0 ? 3n : 0n)
      b.step(i % 7 === 0 ? 3n : 0n)
    }
    expect(a.stateText()).toBe(b.stateText())
    expect(BigInt(a.state().value)).toBeGreaterThan(2n ** 53n)
    expect(run()).toEqual(run())
  })
})
