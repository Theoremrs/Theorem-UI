// SOURCING: bun:test over publish.ts, fixture-provider.ts and artifact-store.ts against the
// backend fake (SIM-003 headless operation; SIM-036 oversize results, checkpoints and blobs).
import { describe, expect, test } from 'bun:test'
import { canonicalJson, digestBytes } from '../../blocks/artifact-runtime'
import type { CheckpointRef, ResultRef } from '../../blocks/artifact-runtime'
import {
  ArtifactRefused,
  MAX_BLOB_BYTES,
  RunWriter,
} from '../../theorem/artifact-store'
import { backend } from '../../../../test/blocks/artifact-backend'
import type { fixtureRender } from './fixture-provider'
import {
  FIXTURE_SOURCE,
  FixtureEngine,
  fixtureOperations,
  fixtureRunRef,
} from './fixture-provider'
import { publishCheckpoint, publishResult } from './publish'

const input = {
  width: 16,
  height: 12,
  maxIter: 32,
  originX: -131072,
  originY: -98304,
  step: 16384,
}

describe('a typed operation produces a stored result headlessly (SIM-003)', () => {
  test('invoke, store through the artifact store, read back identical bytes, no UI', async () => {
    const operations = fixtureOperations()
    expect(operations.list().map((operation) => operation.name)).toEqual([
      'fractal.render',
    ])
    const invocation = await operations.invoke<
      ReturnType<typeof fixtureRender>
    >('fractal.render', input)
    const bytes = new TextEncoder().encode(canonicalJson(invocation.output))
    expect(invocation.result.content).toBe(await digestBytes(bytes))
    expect(invocation.result.provenance).toMatchObject({
      kind: 'computed',
      source: FIXTURE_SOURCE,
      operation: { name: 'fractal.render', version: '1' },
    })
    expect(invocation.result.reproducibility).toBe('deterministic')

    const fake = backend()
    const published = await publishResult(fake.store, invocation.result, bytes)
    expect(published.status).toBe('stored')
    const read = await fake.store.result(invocation.result.id)
    expect(read).toEqual(invocation.result)
    expect(fake.blobs.get(read.content)).toEqual(bytes)
    // The output says it is a fixture; the fixture mark travels with the bytes.
    expect(invocation.output.fixture).toMatchObject({
      kind: 'fixture',
      evidence: 'none',
    })
    expect(invocation.output.fixture.label.startsWith('FIXTURE')).toBe(true)
  })

  test('the same input reuses the result and a different one is a different result', async () => {
    const operations = fixtureOperations()
    const first = await operations.invoke('fractal.render', input)
    const again = await operations.invoke('fractal.render', input)
    const other = await operations.invoke('fractal.render', {
      ...input,
      maxIter: 33,
    })
    expect(again.reused).toBe(true)
    expect(again.result.id).toBe(first.result.id)
    expect(other.result.id).not.toBe(first.result.id)
  })

  test('an input the operation does not accept is refused before it runs', async () => {
    await expect(
      fixtureOperations().invoke('fractal.render', { ...input, width: 1.5 }),
    ).rejects.toThrow('does not accept')
  })
})

describe('oversize artifacts respect the existing blob boundary (SIM-036)', () => {
  const big = new Uint8Array(MAX_BLOB_BYTES + 1).fill(7)

  test('an oversize result is answered unsupported and nothing is written', async () => {
    const fake = backend()
    const result: ResultRef = await (async () => {
      const operations = fixtureOperations()
      return (await operations.invoke('fractal.render', input)).result
    })()
    const oversized = {
      ...result,
      content: await digestBytes(big),
      bytes: String(big.length),
    }
    const outcome = await publishResult(fake.store, oversized, big)
    expect(outcome).toEqual({
      status: 'unsupported',
      reason: 'large-artifact-path-unavailable',
      content: oversized.content,
      bytes: String(MAX_BLOB_BYTES + 1),
      limit: String(MAX_BLOB_BYTES),
    })
    expect(fake.log).toEqual([])
  })

  test('an oversize checkpoint is answered unsupported; one within the bound is stored once verified', async () => {
    const fake = backend()
    const engine = new FixtureEngine(2n)
    engine.step()
    const { ref, bytes } = await engine.checkpoint('fixture:1')
    const stored = await publishCheckpoint(fake.store, ref, bytes)
    expect(stored).toMatchObject({
      status: 'stored',
      stored: { digest: ref.blob },
    })
    expect(fake.blobs.get(ref.blob)).toEqual(bytes)

    const oversized: CheckpointRef = {
      ...ref,
      blob: await digestBytes(big),
      bytes: String(big.length),
    }
    expect(await publishCheckpoint(fake.store, oversized, big)).toMatchObject({
      status: 'unsupported',
      reason: 'large-artifact-path-unavailable',
    })
    expect(fake.blobs.size).toBe(1)
  })

  test('bytes that are not the content named are a mismatch, never stored', async () => {
    const fake = backend()
    const { result } = await fixtureOperations().invoke('fractal.render', input)
    expect(
      await publishResult(
        fake.store,
        result,
        new TextEncoder().encode('other'),
      ),
    ).toMatchObject({
      status: 'mismatch',
    })
    expect(fake.log).toEqual([])
  })

  test('the store itself refuses an oversize blob and a single observation larger than a blob', async () => {
    const fake = backend()
    await expect(fake.store.putBlob(big)).rejects.toMatchObject({
      code: 'artifact_blob_invalid',
    })
    const run = await fixtureRunRef('fixture:big', 1n)
    const writer = new RunWriter(fake.store, run)
    const state = JSON.stringify('x'.repeat(MAX_BLOB_BYTES))
    const failed = writer.append('event', [
      {
        index: '0',
        time: '0',
        stateDigest: await digestBytes(new TextEncoder().encode(state)),
        state,
      },
    ])
    await expect(failed).rejects.toBeInstanceOf(ArtifactRefused)
    await expect(failed).rejects.toMatchObject({
      code: 'artifact_blob_invalid',
    })
    expect(fake.chunks).toHaveLength(0)
  })

  test('a result exactly at the bound is stored, not refused', async () => {
    const fake = backend()
    const exact = new Uint8Array(MAX_BLOB_BYTES).fill(1)
    const { result } = await fixtureOperations().invoke('fractal.render', input)
    const named = {
      ...result,
      content: await digestBytes(exact),
      bytes: String(exact.length),
    }
    expect((await publishResult(fake.store, named, exact)).status).toBe(
      'stored',
    )
  })
})
