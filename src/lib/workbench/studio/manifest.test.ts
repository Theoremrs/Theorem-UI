// SOURCING: bun:test over manifest.ts and provider.ts (SIM-026, SIM-028, SIM-034).
import { describe, expect, test } from 'bun:test'
import { digestOf } from '../../blocks/artifact-runtime'
import type { Digest, RunRef } from '../../blocks/artifact-runtime'
import {
  FIXTURE_EXECUTABLE,
  FIXTURE_PROVIDER,
  fixtureRunRef,
} from './fixture-provider'
import {
  buildManifest,
  manifestDigest,
  preflightManifest,
  switchStorageProfile,
  validateManifest,
} from './manifest'
import type { ExperimentManifest, StorageSelection } from './manifest'
import { actionProvider, providerIdentity, providerProblems } from './provider'
import type { ExternalSink } from './provider'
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

const digest = (n: number): Digest =>
  `sha256:${n.toString(16).padStart(64, '0')}`

const storage = (name: string, snapshot = digest(9)): StorageSelection => ({
  profile: { name, provider: 'rustyred', schemaVersion: '3' },
  datasetSnapshot: snapshot,
})

async function manifest(
  extra: Partial<Parameters<typeof buildManifest>[0]> = {},
) {
  const run: RunRef = {
    ...(await fixtureRunRef('fixture:1', 1n)),
    inputs: { seed: digest(1) },
  }
  return {
    run,
    manifest: buildManifest({
      run,
      claim: 'deterministic-recompute',
      profile,
      provider: FIXTURE_PROVIDER,
      storage: storage('primary'),
      ...extra,
    }),
  }
}

describe('the manifest extension', () => {
  test('rides beside an existing RunRef and agrees with its reproducibility value', async () => {
    const { run, manifest: built } = await manifest()
    expect(validateManifest(JSON.parse(JSON.stringify(built)), run)).toEqual({
      ok: true,
      manifest: built,
    })
    expect(built.inputs).toEqual(run.inputs ?? {})
    // A run that says recorded cannot carry a deterministic-recompute claim.
    const wrong = validateManifest(built, {
      ...run,
      reproducibility: 'recorded',
    })
    expect(wrong.ok).toBe(false)
  })

  test('an unqualified deterministic claim is recorded as a limitation and refused against a deterministic run', async () => {
    const { run, manifest: built } = await manifest({
      profile: { ...profile, parallelism: '' },
    })
    expect(built.limitations).toContain('profile does not pin parallelism')
    const reading = validateManifest(built, run)
    expect(reading.ok).toBe(false)
  })

  test('refuses a foreign version, credential material and an unresolved input', async () => {
    const { manifest: built } = await manifest()
    expect(validateManifest({ ...built, version: '2' }).ok).toBe(false)
    const withToken = {
      ...built,
      externalRefs: [{ id: 'a', kind: 'service', accessToken: 'x' }],
    }
    const reading = validateManifest(withToken)
    expect(reading.ok).toBe(false)
    expect(!reading.ok && reading.problems.join()).toContain('credential')
    expect(validateManifest({ ...built, inputs: { seed: 'latest' } }).ok).toBe(
      false,
    )
  })

  test('a statistical claim needs its repetition policy', async () => {
    const { run } = await manifest()
    const base = {
      run: { ...run, reproducibility: 'nondeterministic' as const },
      claim: 'statistical-repetition' as const,
      provider: FIXTURE_PROVIDER,
      storage: storage('primary'),
    }
    expect(validateManifest(buildManifest(base)).ok).toBe(false)
    const good = buildManifest({
      ...base,
      repetition: { repetitions: '30', report: 'distribution' },
    })
    expect(validateManifest(good, base.run).ok).toBe(true)
  })

  test('has a stable digest', async () => {
    const { manifest: a } = await manifest()
    const { manifest: b } = await manifest()
    expect(await manifestDigest(a)).toBe(await manifestDigest(b))
    expect(await manifestDigest(a)).toBe(await digestOf(a))
  })
})

describe('provider kind is explicit (SIM-026)', () => {
  test('a mock or fixture provider cannot be labelled live', () => {
    expect(providerProblems(providerIdentity('mock', 'payments'))).toEqual([])
    expect(
      providerProblems({ kind: 'mock', id: 'payments', label: 'Live payments' })
        .length,
    ).toBeGreaterThan(0)
    expect(
      providerProblems({ kind: 'fixture', id: 'x', label: 'Payments' }).length,
    ).toBeGreaterThan(0)
    expect(
      providerProblems({ kind: 'bogus', id: 'x', label: 'x' }).length,
    ).toBeGreaterThan(0)
  })

  test('a manifest with a mislabelled provider is refused', async () => {
    const { manifest: built } = await manifest()
    const bad = {
      ...built,
      provider: { kind: 'recorded', id: 'x', label: 'Live service' },
    }
    expect(validateManifest(bad).ok).toBe(false)
  })

  test('a simulated external action reaches no live sink and says what provided it', async () => {
    const sink = { calls: 0 }
    const send: ExternalSink = {
      send: async () => {
        sink.calls += 1
        return 'real'
      },
    }
    for (const kind of ['mock', 'recorded', 'fixture'] as const) {
      const provider = actionProvider({
        identity: providerIdentity(kind, 'mail'),
        respond: () => ({ queued: true }),
        sink: send,
      })
      const record = await provider.perform({
        name: 'send-mail',
        request: { to: 'a@example.test' },
      })
      expect(record).toMatchObject({
        simulated: true,
        provider: { kind },
        response: { queued: true },
      })
      expect(record.provider.label.startsWith(kind.toUpperCase())).toBe(true)
    }
    expect(sink.calls).toBe(0)
  })

  test('only a live provider calls its sink, and it cannot be built without one', async () => {
    let calls = 0
    const live = actionProvider({
      identity: providerIdentity('live', 'mail'),
      respond: () => 'unused',
      sink: {
        send: async () => {
          calls += 1
          return 'sent'
        },
      },
    })
    expect(
      await live.perform({ name: 'send-mail', request: {} }),
    ).toMatchObject({ simulated: false, response: 'sent' })
    expect(calls).toBe(1)
    expect(() =>
      actionProvider({
        identity: providerIdentity('live', 'mail'),
        respond: () => 0,
      }),
    ).toThrow()
    expect(() =>
      actionProvider({
        identity: { kind: 'mock', id: 'm', label: 'Live mail' },
        respond: () => 0,
      }),
    ).toThrow()
  })
})

describe('storage profile (SIM-028)', () => {
  test('a new storage profile is a new run with its profile and snapshot recorded; the old manifest is untouched', async () => {
    const { manifest: first } = await manifest()
    const before = await manifestDigest(first)
    const next = switchStorageProfile(
      first,
      storage('secondary', digest(10)),
      'fixture:2',
    )
    expect(next.status).toBe('new-run')
    if (next.status !== 'new-run') return
    expect(next.manifest).toMatchObject({
      runId: 'fixture:2',
      storage: { profile: { name: 'secondary' }, datasetSnapshot: digest(10) },
    })
    expect(await manifestDigest(first)).toBe(before)
    expect(first.storage.profile.name).toBe('primary')
  })

  test('the same run is never migrated, and an unchanged profile is not a switch', async () => {
    const { manifest: first } = await manifest()
    expect(
      switchStorageProfile(first, storage('secondary'), first.runId),
    ).toEqual({
      status: 'refused',
      reason: 'migrates-the-run',
    })
    expect(
      switchStorageProfile(first, storage('primary'), 'fixture:2'),
    ).toEqual({
      status: 'refused',
      reason: 'same-storage',
    })
  })

  test('a manifest without a storage profile or snapshot is refused', async () => {
    const { manifest: built } = await manifest()
    const { storage: _gone, ...rest } = built
    expect(validateManifest(rest).ok).toBe(false)
    expect(
      validateManifest({
        ...built,
        storage: { ...built.storage, datasetSnapshot: 'latest' },
      }).ok,
    ).toBe(false)
  })
})

describe('reopening with missing external references (SIM-034)', () => {
  const refs = [
    { id: 'dataset:weather', kind: 'dataset', digest: digest(20) },
    { id: 'model:rank', kind: 'model', digest: digest(21) },
    { id: 'service:prices', kind: 'service' },
  ]

  test('lists what is missing, changed and unpinned, and is not runnable', async () => {
    const { manifest: built } = await manifest({ externalRefs: refs })
    expect(built.limitations).toContain('unpinned dependency: service:prices')
    const asked: Array<string> = []
    const report = await preflightManifest(built, (ref) => {
      asked.push(ref.id)
      if (ref.id === 'dataset:weather') return { status: 'missing' }
      if (ref.id === 'model:rank')
        return { status: 'found', digest: digest(99) }
      return { status: 'found' }
    })
    expect(report).toMatchObject({
      runnable: false,
      missing: ['dataset:weather'],
      changed: ['model:rank'],
    })
    expect(report.limitations).toContain('unpinned dependency: service:prices')
    expect(asked).toEqual(['dataset:weather', 'model:rank', 'service:prices'])
  })

  test('is runnable only when every reference resolves to what was pinned, and never edits the manifest', async () => {
    const { manifest: built } = await manifest({ externalRefs: refs })
    const frozen: ExperimentManifest = structuredClone(built)
    const ready = await preflightManifest(built, (ref) => ({
      status: 'found',
      digest: ref.digest,
    }))
    expect(ready.runnable).toBe(true)
    expect(built).toEqual(frozen)
  })
})
