// SOURCING: none: bun:test over experiment-bundle.ts. Local model-level evidence for SIM-027 and
// SIM-029; no host artifact owner and no browser export is involved.
import { describe, expect, test } from 'bun:test'
import { digestBytes } from '../../blocks/artifact-runtime'
import type { Digest, RunRef } from '../../blocks/artifact-runtime'
import {
  BUNDLE_SCHEMA,
  compareRuns,
  comparisonCsv,
  credentialFindings,
  validateBundle,
} from './experiment-bundle'
import type { ExperimentBundle, RunSummary } from './experiment-bundle'
import {
  FIXTURE_EXECUTABLE,
  FIXTURE_PROVIDER,
  fixtureRunRef,
} from './fixture-provider'
import { buildManifest } from './manifest'
import type { NumericalProfile } from './reproducibility'

const digest = (n: number): Digest =>
  `sha256:${n.toString(16).padStart(64, '0')}`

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

async function bundle(): Promise<ExperimentBundle> {
  const run: RunRef = {
    ...(await fixtureRunRef('fixture:1', 1n)),
    inputs: { seed: digest(1) },
  }
  const bytes = new TextEncoder().encode('{"scene":1}')
  return {
    schema: BUNDLE_SCHEMA,
    selfContained: true,
    definitions: [{ id: 'def:1', revision: '3', content: digest(4) }],
    sources: [{ id: 'src:1', ref: 'doc:fixture@1', digest: digest(5) }],
    artifacts: [
      {
        id: 'art:1',
        content: await digestBytes(bytes),
        bytes: String(bytes.length),
        mediaType: 'application/json',
        data: btoa(String.fromCharCode(...bytes)),
      },
    ],
    manifests: [
      buildManifest({
        run,
        claim: 'deterministic-recompute',
        profile,
        provider: FIXTURE_PROVIDER,
        storage: {
          profile: {
            name: 'primary',
            provider: 'rustyred',
            schemaVersion: '3',
          },
          datasetSnapshot: digest(9),
        },
      }),
    ],
    runs: [run],
    provenance: [{ artifact: 'art:1', run: 'fixture:1' }],
    requirements: [{ capability: 'model-api', kind: 'credential' }],
  }
}

describe('SIM-027 experiment bundle', () => {
  test('a self-contained bundle validates: definitions, sources, bytes, runs and provenance', async () => {
    const b = await bundle()
    const reading = await validateBundle(JSON.parse(JSON.stringify(b)))
    expect(reading).toMatchObject({ ok: true, missing: [] })
  })

  test('credential-shaped keys and values are refused, wherever they sit', async () => {
    const b = await bundle()
    const keyed = await validateBundle({
      ...b,
      sources: [{ id: 's', ref: 'x', apiKey: 'abc' }],
    })
    expect(keyed.ok).toBe(false)
    for (const secret of [
      'Bearer abcdefghijklmnop',
      'sk-abcdefghijklmnopqrstuvwx',
      'ghp_abcdefghijklmnopqrstuvwxyz',
      'eyJhbGciOiJI.eyJzdWIiOiIx.c2ln',
      '-----BEGIN RSA PRIVATE KEY-----',
      'https://user:hunter2@example.com/db',
      '/home/travis/project/data.csv',
      'C:\\Users\\travis\\data.csv',
    ]) {
      const reading = await validateBundle({
        ...b,
        sources: [{ id: 's', ref: secret }],
      })
      expect(reading.ok).toBe(false)
    }
    // A nested manifest field is found too.
    const nested = structuredClone(b) as unknown as {
      manifests: Array<{ storage: Record<string, unknown> }>
    }
    nested.manifests[0]!.storage.password = 'x'
    expect((await validateBundle(nested)).ok).toBe(false)
    expect(credentialFindings({ a: { b: 'plain text' } })).toEqual([])
  })

  test('requirements name a capability, never a value, and are accepted', async () => {
    expect((await validateBundle(await bundle())).ok).toBe(true)
  })

  test('self-contained bytes must be the content they name; a wrong digest is refused', async () => {
    const b = await bundle()
    b.artifacts[0] = { ...b.artifacts[0]!, content: digest(99) }
    const reading = await validateBundle(b)
    expect(reading.ok).toBe(false)
    expect(reading.ok === false && reading.problems.join()).toContain(
      'bytes are not the content',
    )
  })

  test('a missing artifact is shown as missing, and refused when the bundle claims to be self-contained', async () => {
    const b = await bundle()
    const art = {
      id: 'art:1',
      content: digest(7),
      bytes: '0',
      mediaType: 'x',
      missing: true,
    }
    const loose = await validateBundle({
      ...b,
      selfContained: false,
      artifacts: [art],
    })
    expect(loose).toMatchObject({ ok: true, missing: ['art:1'] })
    expect((await validateBundle({ ...b, artifacts: [art] })).ok).toBe(false)
  })

  test('dangling provenance and a manifest without its run are refused', async () => {
    const b = await bundle()
    expect(
      (
        await validateBundle({
          ...b,
          provenance: [{ artifact: 'nope', run: 'fixture:1' }],
        })
      ).ok,
    ).toBe(false)
    expect((await validateBundle({ ...b, runs: [] })).ok).toBe(false)
    expect((await validateBundle({ ...b, schema: 'other' })).ok).toBe(false)
    expect((await validateBundle('text')).ok).toBe(false)
  })
})

describe('SIM-029 run comparison', () => {
  const runs: Array<RunSummary> = [
    {
      runId: 'a',
      status: 'completed',
      metrics: { latency: { value: 10, unit: 'ms', samples: 100 } },
      results: [digest(1)],
    },
    {
      runId: 'b',
      status: 'partial',
      metrics: { latency: { value: 30, unit: 'ms', samples: 50 } },
      results: [digest(2)],
    },
    { runId: 'c', status: 'failed', metrics: {}, results: [] },
  ]

  test('completed-only: sample counts, rule, units and missing results are all visible', () => {
    const c = compareRuns(runs, ['latency'], 'completed-only')
    expect(c.rule.text).toContain('completed runs only')
    expect(c.excluded).toEqual(['b', 'c'])
    expect(c.rows[1]).toMatchObject({ included: false })
    expect(c.rows[1]!.excludedBecause).toContain('partial')
    expect(c.rows[2]!.cells.latency).toEqual({
      state: 'missing',
      reason: 'failed run reported no latency',
    })
    expect(c.aggregates.latency).toEqual({
      state: 'value',
      mean: 10,
      unit: 'ms',
      samples: 100,
      runs: ['a'],
    })
  })

  test('include-partial weights by samples and says so in the rule', () => {
    const c = compareRuns(runs, ['latency'], 'include-partial')
    expect(c.aggregates.latency).toMatchObject({
      state: 'value',
      samples: 150,
      unit: 'ms',
      runs: ['a', 'b'],
    })
    expect((c.aggregates.latency as { mean: number }).mean).toBeCloseTo(
      (10 * 100 + 30 * 50) / 150,
    )
    expect(c.excluded).toEqual(['c'])
  })

  test('mixed units are not averaged', () => {
    const mixed = [
      runs[0]!,
      {
        ...runs[1]!,
        status: 'completed' as const,
        metrics: { latency: { value: 1, unit: 's', samples: 5 } },
      },
    ]
    expect(
      compareRuns(mixed, ['latency'], 'completed-only').aggregates.latency,
    ).toEqual({ state: 'none', reason: 'units differ: ms, s' })
  })

  test('export keeps the rule, every row, missing cells, units, samples and raw result refs', () => {
    const c = compareRuns(runs, ['latency'], 'completed-only')
    const csv = comparisonCsv(c)
    expect(csv).toContain(c.rule.text)
    for (const id of ['a', 'b', 'c']) expect(csv).toContain(`\n${id},`)
    expect(csv).toContain('MISSING: failed run reported no latency')
    expect(csv).toContain('ms')
    expect(csv).toContain('100')
    expect(csv).toContain(digest(1))
    expect(csv).toContain(digest(2))
    expect(csv).toContain(
      'no: partial run, excluded by the rule completed-only',
    )
    expect(JSON.parse(JSON.stringify(c))).toEqual(c)
  })
})
