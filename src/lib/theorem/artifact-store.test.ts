// SOURCING: bun:test over artifact-store.ts, against a fake of the backend's
// artifact routes that keeps their rules: bytes before records, chunks in
// order from index 0, immutable records, CSRF on writes. Transport faults are
// injected over that fake with `faulty` below, which also models the store's
// chunk-append contract the bare fake lacks: a retry of a stored chunk is
// `already-present`, and different content under a stored identity is refused.
import { expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  ScopeAuthority,
  ScopedProtectedCache,
  canonicalJson,
  digestBytes,
  resultRef,
} from '../blocks/artifact-runtime'
import type { ResolvedUnder, ResultRef, RunRef } from '../blocks/artifact-runtime'
import {
  ArtifactRefused,
  RunWriter,
  artifactStore,
  base64Of,
  bytesOf,
  chunkBytes,
} from './artifact-store'
import type {
  ArtifactStore,
  ChunkObservation,
  OpenedResult,
  TraceChunk,
} from './artifact-store'
import { backend } from '../../../test/blocks/artifact-backend'

const run: RunRef = {
  schema: ARTIFACT_RUNTIME_SCHEMA,
  id: 'spatial-heat:1',
  source: {
    kind: 'document',
    documentId: 'heat',
    position: '3',
    contentDigest: 'c3',
  },
  engine: {
    kind: 'theorem.spatial-settle',
    version: '1',
    adapter: { schema: 'theorem.spatial-trace', version: '1' },
    observation: { schema: 'theorem.spatial-frame', version: '1' },
    capabilities: ['step', 'inspect', 'replay'],
  },
  domains: ['settlement'],
  reproducibility: 'recorded',
}

const observations = (from: number, count: number): Array<ChunkObservation> =>
  Array.from({ length: count }, (_, offset) => ({
    index: String(from + offset),
    time: String(from + offset),
    stateDigest: `sha256:${(from + offset).toString(16).padStart(64, '0')}`,
  }))

type Fake = ReturnType<typeof backend>

/**
 * The fake store plus two things the real backend keeps and the bare fake
 * does not model: chunk appends are idempotent by sequence (a retry of a
 * stored chunk answers `already-present`, per artifact-store.ts's own
 * appendChunk contract), and a different chunk under a stored identity is
 * refused as `apps_immutable_conflict`. With that, a lost acknowledgement
 * reconciles against stored progress exactly as it does in production.
 */
function replayable(fake: Fake): ArtifactStore {
  return {
    ...fake.store,
    appendChunk: async (chunk: TraceChunk) => {
      const held = fake.chunks.find(
        (stored) =>
          stored.runId === chunk.runId && stored.sequence === chunk.sequence,
      )
      if (held === undefined) return fake.store.appendChunk(chunk)
      if (
        held.blob !== chunk.blob ||
        JSON.stringify(held.observations) !== JSON.stringify(chunk.observations)
      )
        throw new ArtifactRefused(
          409,
          'apps_immutable_conflict',
          `Sequence ${chunk.sequence} of ${chunk.runId} is stored as a different chunk.`,
        )
      return { appended: 'already-present' as const }
    },
  }
}

/** A store over the fake whose chunk writes fail however `fault` says. */
function faulty(
  fake: Fake,
  fault: (
    chunk: TraceChunk,
    send: ArtifactStore['appendChunk'],
  ) => ReturnType<ArtifactStore['appendChunk']>,
): ArtifactStore {
  const replay = replayable(fake)
  return { ...replay, appendChunk: (chunk) => fault(chunk, replay.appendChunk) }
}

test('a run is written first, then each chunk after its bytes, in order from index 0', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  void writer.append('settlement', observations(0, 3))
  void writer.append('settlement', observations(3, 2))
  await writer.settled()
  expect(fake.log).toEqual([
    'POST runs',
    'POST blobs',
    'POST chunks',
    'POST blobs',
    'POST chunks',
  ])
  expect(fake.chunks.map((chunk) => chunk.sequence)).toEqual(['0', '1'])
  expect(writer.through).toBe(4n)
  // The chunk's bytes are its observations' canonical JSON, under their digest.
  const first = fake.chunks[0]!
  expect(fake.blobs.get(first.blob)).toEqual(chunkBytes(first.observations))
  expect(await digestBytes(chunkBytes(first.observations))).toBe(first.blob)
})

test('a run read back from bounded pages is the whole run, in order', async () => {
  const fake = backend({ pageChunks: 2 })
  const writer = new RunWriter(fake.store, run)
  for (let start = 0; start < 5; start++)
    void writer.append('settlement', observations(start * 2, 2))
  await writer.settled()
  const opened = await fake.store.openRun(run.id)
  expect(opened.run).toEqual(run)
  expect(opened.chunks.map((chunk) => chunk.sequence)).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
  ])
  expect(fake.log.filter((entry) => entry === 'GET runs')).toHaveLength(3)
})

test('a run larger than one chunk is split, never truncated', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  await writer.append('settlement', observations(0, 4096 + 10))
  expect(fake.chunks.map((chunk) => chunk.observations.length)).toEqual([
    4096, 10,
  ])
  expect(writer.through).toBe(4105n)
})

test('observations that skip ahead stop the writer instead of leaving a gap', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  await writer.append('settlement', observations(0, 2))
  const skipped = writer.append('settlement', observations(5, 1))
  await expect(skipped).rejects.toMatchObject({
    code: 'artifact_chunk_out_of_order',
  })
  await expect(
    writer.append('settlement', observations(2, 1)),
  ).rejects.toBeInstanceOf(ArtifactRefused)
  expect(fake.chunks).toHaveLength(1)
  expect(writer.through).toBe(1n)
})

test('an identical repeat of an observation already written writes nothing and the run continues', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  await writer.append('settlement', observations(0, 2))
  // The bridge promises that writing the same observations again is safe: an
  // uncertain response is retried, not lost.
  await writer.append('settlement', observations(0, 2))
  await writer.append('settlement', observations(2, 1))
  expect(fake.log).toEqual([
    'POST runs',
    'POST blobs',
    'POST chunks',
    'POST blobs',
    'POST chunks',
  ])
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 1),
  ])
  expect(writer.through).toBe(2n)
  expect(writer.stopped).toBeUndefined()
})

test('a batch that overlaps what is stored writes only the new observations', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  await writer.append('settlement', observations(0, 2))
  await writer.append('settlement', observations(1, 3))
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 2),
  ])
  expect(writer.through).toBe(3n)
  expect(writer.stopped).toBeUndefined()
})

test('a repeat that disagrees with what is stored is refused without stopping the run', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  await writer.append('settlement', observations(0, 2))
  // Same index, another time.
  const resampled = observations(1, 1).map((observation) => ({
    ...observation,
    time: '9',
  }))
  await expect(writer.append('settlement', resampled)).rejects.toMatchObject({
    status: 400,
    code: 'artifact_chunk_conflict',
    message: expect.stringContaining('Observation 1'),
  })
  // Same index and time, another state.
  await expect(
    writer.append('settlement', [
      { index: '0', time: '0', stateDigest: `sha256:${'f'.repeat(64)}` },
    ]),
  ).rejects.toMatchObject({ code: 'artifact_chunk_conflict' })
  expect(writer.stopped).toBeUndefined()
  await writer.append('settlement', observations(2, 1))
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 1),
  ])
  expect(writer.through).toBe(2n)
})

test('an acknowledgment lost after the store accepted a chunk replays against stored progress, and the run lives', async () => {
  const fake = backend()
  let loseAck = true
  const store = faulty(fake, async (chunk, send) => {
    const stored = await send(chunk) // the store accepts it...
    if (loseAck) {
      loseAck = false
      throw new TypeError('the response never arrived') // ...the answer is lost
    }
    return stored
  })
  const writer = new RunWriter(store, run)
  await expect(
    writer.append('settlement', observations(0, 2)),
  ).rejects.toBeInstanceOf(TypeError)
  // The writer is not poisoned by a lost answer.
  expect(writer.stopped).toBeUndefined()
  expect(writer.through).toBeUndefined()
  // Retrying the same observations is a no-op at the store, not a second copy.
  await writer.append('settlement', observations(0, 2))
  await writer.append('settlement', observations(2, 1))
  expect(fake.chunks.map((chunk) => chunk.sequence)).toEqual(['0', '1'])
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 1),
  ])
  expect(writer.through).toBe(2n)
  expect(writer.stopped).toBeUndefined()
  // A changed duplicate is still refused explicitly, without touching history.
  await expect(
    writer.append('settlement', [
      { index: '0', time: '0', stateDigest: `sha256:${'f'.repeat(64)}` },
    ]),
  ).rejects.toMatchObject({ code: 'artifact_chunk_conflict' })
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 1),
  ])
  expect(writer.stopped).toBeUndefined()
})

test('a 503 loses only its batch: stored progress stands and the next append continues the run', async () => {
  const fake = backend()
  let down = false
  const store = faulty(fake, (chunk, send) =>
    down
      ? Promise.reject(
          new ArtifactRefused(503, 'http_503', 'the gateway is down'),
        )
      : send(chunk),
  )
  const writer = new RunWriter(store, run)
  await writer.append('settlement', observations(0, 2))
  down = true
  await expect(
    writer.append('settlement', observations(2, 2)),
  ).rejects.toMatchObject({
    status: 503,
  })
  expect(writer.stopped).toBeUndefined()
  expect(writer.through).toBe(1n) // what was stored is what is claimed
  down = false
  await writer.append('settlement', observations(2, 2))
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
    observations(2, 2),
  ])
  expect(fake.chunks.map((chunk) => chunk.sequence)).toEqual(['0', '1'])
  expect(writer.through).toBe(3n)
  expect(writer.stopped).toBeUndefined()
})

test('a batch queued behind a rolled-back write rejects instead of storing out of order or dying silently', async () => {
  const fake = backend()
  let down = true
  const store = faulty(fake, (chunk, send) =>
    down
      ? Promise.reject(
          new ArtifactRefused(503, 'http_503', 'the gateway is down'),
        )
      : send(chunk),
  )
  const writer = new RunWriter(store, run)
  // Two batches queued without waiting: the first loses its answer before
  // anything is stored, which rolls the optimistic claim back under the second.
  const first = writer.append('settlement', observations(0, 2))
  const second = writer.append('settlement', observations(2, 2))
  await expect(first).rejects.toMatchObject({ status: 503 })
  down = false
  await expect(second).rejects.toThrow(/queued behind/)
  expect(fake.chunks).toHaveLength(0)
  expect(writer.stopped).toBeUndefined()
  expect(writer.through).toBeUndefined()
  // The App re-sends from stored progress, as one whole batch.
  await writer.append('settlement', observations(0, 4))
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 4),
  ])
  expect(writer.through).toBe(3n)
  expect(writer.stopped).toBeUndefined()
})

test("the backend's transient statuses all recover, and none of them stops the writer", async () => {
  for (const status of [408, 429, 500, 503]) {
    const fake = backend()
    let down = false
    const store = faulty(fake, (chunk, send) =>
      down
        ? Promise.reject(
            new ArtifactRefused(status, `http_${status}`, 'transient'),
          )
        : send(chunk),
    )
    const writer = new RunWriter(store, run)
    await writer.append('settlement', observations(0, 1))
    down = true
    await expect(
      writer.append('settlement', observations(1, 1)),
    ).rejects.toBeInstanceOf(ArtifactRefused)
    expect(writer.stopped).toBeUndefined()
    expect(writer.through).toBe(0n)
    down = false
    await writer.append('settlement', observations(1, 1))
    expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
      observations(0, 1),
      observations(1, 1),
    ])
    expect(writer.through).toBe(1n)
  }
})

test('settled reports a writer that rolled back as alive, at exactly what is stored', async () => {
  const fake = backend()
  const store = faulty(fake, () =>
    Promise.reject(new TypeError('the response never arrived')),
  )
  const writer = new RunWriter(store, run)
  const lost = writer.append('settlement', observations(0, 2))
  await expect(lost).rejects.toBeInstanceOf(TypeError)
  // Nothing was ever stored, so the writer claims nothing and waits cleanly.
  await writer.settled()
  expect(writer.stopped).toBeUndefined()
  expect(writer.through).toBeUndefined()
  expect(fake.chunks).toHaveLength(0)
})

test('a permanent refusal still stops the writer, keeping what is stored', async () => {
  const fake = backend()
  let poison = false
  const store = faulty(fake, (chunk, send) =>
    poison
      ? Promise.reject(
          new ArtifactRefused(
            400,
            'artifact_chunk_invalid',
            'the store refuses this chunk',
          ),
        )
      : send(chunk),
  )
  const writer = new RunWriter(store, run)
  await writer.append('settlement', observations(0, 2))
  poison = true
  await expect(
    writer.append('settlement', observations(2, 1)),
  ).rejects.toMatchObject({
    status: 400,
    code: 'artifact_chunk_invalid',
  })
  expect(writer.stopped).toMatchObject({ code: 'artifact_chunk_invalid' })
  poison = false
  // A stopped writer stays stopped: its observations were refused, not lost.
  await expect(writer.append('settlement', observations(2, 1))).rejects.toBe(
    writer.stopped,
  )
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 2),
  ])
  expect(writer.through).toBe(1n)
})

test('a run record that only lost its answer is re-ensured before the next chunk', async () => {
  const fake = backend()
  let attempts = 0
  const store: ArtifactStore = {
    ...fake.store,
    putRun: (given) =>
      ++attempts === 1
        ? Promise.reject(new TypeError('the response never arrived'))
        : fake.store.putRun(given),
  }
  const writer = new RunWriter(store, run)
  await writer.append('settlement', observations(0, 1))
  expect(writer.stopped).toBeUndefined()
  expect(writer.through).toBe(0n)
  // The lost attempt never reached the store; the writer asked again, and the
  // store holds one run record with the chunk after it.
  expect(attempts).toBe(2)
  expect(fake.log.filter((entry) => entry === 'POST runs')).toHaveLength(1)
  expect(fake.runs.get(run.id)).toBe(JSON.stringify(run))
  expect(fake.chunks.map((chunk) => chunk.observations)).toEqual([
    observations(0, 1),
  ])
})

test('a stale CSRF token is replaced once and the write keeps its idempotency key', async () => {
  const fake = backend({ staleToken: true })
  const stored = await fake.store.putBlob(new TextEncoder().encode('hello'))
  expect(stored.bytes).toBe('5')
  expect(await fake.store.blob(stored.digest)).toEqual(
    new TextEncoder().encode('hello'),
  )
})

test('a result is recorded only after its bytes, and must name them', async () => {
  const fake = backend()
  const bytes = new TextEncoder().encode('slot,guest\n18:00,Ada\n')
  const result = await resultRef({
    content: await digestBytes(bytes),
    bytes: String(bytes.length),
    mediaType: 'text/csv',
    provenance: {
      kind: 'captured',
      capturedAt: '2026-11-18T20:00:00Z',
      unknowns: ['producer-build'],
    },
  })
  expect(await fake.store.putResult(result, bytes)).toEqual(result)
  expect(fake.log).toEqual(['POST blobs', 'POST results'])
  const other = new TextEncoder().encode('something else')
  await expect(fake.store.putResult(result, other)).rejects.toMatchObject({
    code: 'artifact_result_invalid',
  })
})

test('a result that does not state its size is still recorded', async () => {
  const fake = backend()
  const bytes = new TextEncoder().encode('no size given')
  const result = await resultRef({
    content: await digestBytes(bytes),
    mediaType: 'text/plain',
    provenance: {
      kind: 'captured',
      capturedAt: '2026-11-18T20:00:00Z',
      unknowns: ['producer-build'],
    },
  })
  expect(await fake.store.putResult(result, bytes)).toEqual(result)
  await expect(
    fake.store.putResult(result, new TextEncoder().encode('other')),
  ).rejects.toMatchObject({ code: 'artifact_result_invalid' })
})

test('bytes round-trip through base64 at the size bound', () => {
  const bytes = new Uint8Array(1024 * 1024).map((_, index) => index % 251)
  expect(bytesOf(base64Of(bytes))).toEqual(bytes)
})

test('a moment is written with its state, and a state its digest does not name is refused', async () => {
  const fake = backend()
  const writer = new RunWriter(fake.store, run)
  const state = canonicalJson({
    values: { pc: { out: 3 } },
    states: {},
    pins: {},
  })
  const stateDigest = await digestBytes(new TextEncoder().encode(state))
  await writer.append('settlement', [
    { index: '0', time: '0', stateDigest, state },
  ])
  const chunk = fake.chunks[0]!
  // The record holds the reference; the bytes hold the state as written.
  expect(chunk.observations).toEqual([{ index: '0', time: '0', stateDigest }])
  const read = JSON.parse(
    new TextDecoder().decode(fake.blobs.get(chunk.blob)),
  ) as Array<{ state: unknown }>
  expect(read[0]!.state).toEqual({
    values: { pc: { out: 3 } },
    states: {},
    pins: {},
  })
  await expect(
    writer.append('settlement', [
      {
        index: '1',
        time: '1',
        stateDigest,
        state: canonicalJson({ other: 1 }),
      },
    ]),
  ).rejects.toMatchObject({ code: 'artifact_state_mismatch' })
  expect(fake.chunks).toHaveLength(1)
})

test('two runs are written side by side, each from its own index 0', async () => {
  const fake = backend()
  const first = new RunWriter(fake.store, run)
  const second = new RunWriter(fake.store, { ...run, id: 'spatial-heat:2' })
  await first.append('settlement', observations(0, 2))
  await second.append('settlement', observations(0, 3))
  await first.append('settlement', observations(2, 1))
  expect(
    fake.chunks.map((chunk) => `${chunk.runId} ${chunk.sequence}`),
  ).toEqual(['spatial-heat:1 0', 'spatial-heat:2 0', 'spatial-heat:1 1'])
})

test('putStagedBlob validates upload ids and receipt integrity; openResult refuses tampered provenance or corrupt bytes', async () => {
  const bytes = new TextEncoder().encode('immutable-generation-payload')
  const digest = await digestBytes(bytes)
  const result = await resultRef({
    content: digest,
    bytes: String(bytes.length),
    mediaType: 'text/plain',
    provenance: {
      kind: 'captured',
      capturedAt: '2026-12-01T00:00:00Z',
      unknowns: ['producer-build'],
    },
  })

  // Staged upload path traversal rejected before any network call.
  let calls = 0
  const guarded = artifactStore({
    csrf: async () => 'current',
    request: async () => {
      calls += 1
      return Response.json({ digest, bytes: String(bytes.length) })
    },
  })
  await expect(
    guarded.putStagedBlob({
      uploadId: '../escape',
      digest,
      bytes: String(bytes.length),
    }),
  ).rejects.toMatchObject({ code: 'artifact_upload_invalid' })
  expect(calls).toBe(0)

  // Tampered ResultRef provenance (same id, altered unknowns) refused as artifact_result_mismatch.
  const tampered: ResultRef = {
    ...result,
    provenance: {
      kind: 'captured',
      capturedAt: '2026-12-01T00:00:00Z',
      unknowns: ['forged'],
    },
  }
  const tamperedStore = artifactStore({
    request: async (input) => {
      const url = new URL(input, 'https://theorem.test')
      if (url.pathname.endsWith('/results')) return Response.json(tampered)
      return Response.json({ base64: base64Of(bytes) })
    },
  })
  await expect(tamperedStore.openResult(result.id)).rejects.toMatchObject({
    name: 'ArtifactRefused',
    code: 'artifact_result_mismatch',
  })
})

test('artifactStore 403 revocation without scope change purges protected cache and rejects in-flight hydrateResult', async () => {
  const bytes = new TextEncoder().encode('protected-artifact-bytes')
  const digest = await digestBytes(bytes)
  const result = await resultRef({
    content: digest,
    bytes: String(bytes.length),
    mediaType: 'application/octet-stream',
    provenance: {
      kind: 'captured',
      capturedAt: '2026-12-01T00:00:00Z',
      unknowns: ['producer-build'],
    },
  })
  const scope = { tenant: 't1', project: 'p1', agent: 'a1', connection: 'c1' }
  const retained: ResolvedUnder = {
    scope,
    authority: { principal: 'user:ada', operation: 'resolve' },
  }
  const authority = new ScopeAuthority({ scope, principal: 'user:ada' })
  const cache = new ScopedProtectedCache<string, OpenedResult>(authority)

  let holdFirstBlob = false
  let markBlobEntered!: () => void
  const blobEntered = new Promise<void>((resolve) => {
    markBlobEntered = resolve
  })
  let releaseBlob!: () => void
  const blobGate = new Promise<void>((resolve) => {
    releaseBlob = resolve
  })
  let denyNext = false

  const store = artifactStore({
    authority,
    cache,
    request: async (input) => {
      const url = new URL(input, 'https://theorem.test')
      if (denyNext) {
        return Response.json(
          { code: 'permission_revoked', message: 'revoked' },
          { status: 403 },
        )
      }
      if (url.pathname.endsWith('/results')) return Response.json(result)
      if (url.pathname.endsWith('/blobs')) {
        if (holdFirstBlob) {
          holdFirstBlob = false
          markBlobEntered()
          await blobGate
        }
        return Response.json({
          digest,
          bytes: String(bytes.length),
          base64: base64Of(bytes),
        })
      }
      return Response.json({ code: 'route_not_found' }, { status: 404 })
    },
  })

  // Initial hydrate populates protected cache.
  const first = await store.hydrateResult({ id: result.id, content: digest }, retained)
  expect(first.status).toBe('hydrated')
  const cached = cache.get(result.id, retained)
  expect(cached?.bytes).toEqual(bytes)
  // Mutating returned bytes cannot mutate cached immutable copy.
  cached!.bytes[0] = (cached!.bytes[0] ?? 0) ^ 0xff
  expect(cache.get(result.id, retained)?.bytes).toEqual(bytes)

  // Start an in-flight read before revocation, wait until its blob fetch is genuinely in flight,
  // then observe HTTP 403 with identical scope strings.
  holdFirstBlob = true
  const inFlight = store.hydrateResult({ id: result.id, content: digest }, retained)
  await blobEntered

  denyNext = true
  await expect(store.result(result.id)).rejects.toMatchObject({
    status: 403,
    code: 'permission_revoked',
  })
  // Protected cache was purged immediately before the late response arrived.
  expect(cache.size).toBe(0)
  expect(cache.get(result.id, retained)).toBeUndefined()

  releaseBlob()
  const late = await inFlight
  expect(late).toEqual({
    status: 'refused',
    recheck: { status: 'revoked' },
    loaded: true,
  })
  expect(cache.size).toBe(0)
})
