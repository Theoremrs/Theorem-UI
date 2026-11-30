// SOURCING: bun:test over fork.ts with the fixture engine's real checkpoints (SIM-012, SIM-013).
import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestOf,
} from '../../blocks/artifact-runtime'
import type {
  CheckpointRef,
  ObservationRef,
  RunRef,
} from '../../blocks/artifact-runtime'
import {
  FIXTURE_CODEC,
  FIXTURE_ENGINE,
  FixtureEngine,
  fixtureRunRef,
  FIXTURE_PROVIDER,
} from './fixture-provider'
import { checkCompatibility, forkRun } from './fork'
import type { CompatibilityDiagnostic, RestoreTarget } from './fork'
import { buildManifest, validateManifest } from './manifest'

async function setup() {
  const parent = await fixtureRunRef('fixture:parent', 5n)
  const engine = new FixtureEngine(5n)
  for (let i = 0; i < 4; i++) engine.step()
  const { ref, bytes } = await engine.checkpoint(parent.id)
  const at: ObservationRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: parent.id,
    index: ref.index,
    domain: 'event',
    time: ref.index,
    stateDigest: await digestOf(engine.state()),
    checkpoint: ref,
  }
  const target: RestoreTarget = {
    engine: FIXTURE_ENGINE,
    codec: FIXTURE_CODEC,
    inputHistory: await engine.inputHistory(),
  }
  return { parent, engine, ref, bytes, at, target }
}

const diagnostics = (
  ref: CheckpointRef,
  target: RestoreTarget,
): Array<CompatibilityDiagnostic> =>
  checkCompatibility(ref, target).map((found) => found.diagnostic)

describe('fork from a supported checkpoint (SIM-012)', () => {
  test('the child names its parent, moment, checkpoint and change; the parent is unchanged', async () => {
    const { parent, ref, at, target } = await setup()
    const frozenCopy = structuredClone(parent)
    Object.freeze(parent)
    const outcome = forkRun({
      parent,
      checkpoint: ref,
      at,
      target,
      childId: 'fixture:child',
      change: 'add 3 at tick 4',
    })
    expect(outcome.status).toBe('forked')
    if (outcome.status !== 'forked') return
    expect(outcome.child.id).toBe('fixture:child')
    expect(outcome.child.parent).toEqual({
      runId: parent.id,
      at,
      change: 'add 3 at tick 4',
      checkpoint: ref,
    })
    expect(parent).toEqual(frozenCopy)
    expect(parent.parent).toBeUndefined()
    // The child keeps the parent's pins; it is its own run record.
    expect(outcome.child.engine).toEqual(parent.engine)
    expect(outcome.child).not.toBe(parent)
  })

  test('the restored child continues exactly where the checkpoint was, then diverges by the change only', async () => {
    const { engine, bytes } = await setup()
    const restored = FixtureEngine.restore(bytes)
    expect(restored.stateText()).toBe(engine.stateText())
    const same = FixtureEngine.restore(bytes)
    restored.step()
    same.step()
    expect(restored.stateText()).toBe(same.stateText())
    same.step(3n)
    restored.step(0n)
    expect(restored.stateText()).not.toBe(same.stateText())
  })

  test('its manifest records the fork and must match the run record', async () => {
    const { parent, ref, at, target } = await setup()
    const outcome = forkRun({
      parent,
      checkpoint: ref,
      at,
      target,
      childId: 'fixture:child',
      change: 'c',
    })
    if (outcome.status !== 'forked') throw new Error('expected a fork')
    const manifest = buildManifest({
      run: outcome.child,
      claim: 'recorded-playback',
      provider: FIXTURE_PROVIDER,
      storage: {
        profile: { name: 'p', provider: 'x', schemaVersion: '1' },
        datasetSnapshot: await digestOf('d'),
      },
      fork: outcome.record,
    })
    const child: RunRef = { ...outcome.child, reproducibility: 'recorded' }
    expect(validateManifest(manifest, child).ok).toBe(true)
    expect(validateManifest({ ...manifest, fork: undefined }, child).ok).toBe(
      false,
    )
  })

  test("a fork must be a new run that says what changed and names this run's checkpoint", async () => {
    const { parent, ref, at, target } = await setup()
    const refused = (change: string, childId: string, checkpoint = ref) =>
      forkRun({ parent, checkpoint, at, target, childId, change }).status
    expect(refused('', 'fixture:c')).toBe('refused')
    expect(refused('c', parent.id)).toBe('refused')
    expect(refused('c', 'fixture:c', { ...ref, runId: 'someone-else' })).toBe(
      'refused',
    )
  })
})

describe('an incompatible checkpoint is refused with a specific diagnostic (SIM-013)', () => {
  test('a compatible, restored checkpoint has none', async () => {
    const { ref, target } = await setup()
    expect(diagnostics(ref, target)).toEqual([])
  })

  test.each([
    [
      'engine-kind',
      (ref: CheckpointRef) => ({
        ...ref,
        engine: { ...ref.engine, kind: 'other' },
      }),
    ],
    [
      'engine-version',
      (ref: CheckpointRef) => ({
        ...ref,
        engine: { ...ref.engine, version: '2' },
      }),
    ],
    [
      'executable-digest',
      (ref: CheckpointRef) => ({
        ...ref,
        engine: {
          ...ref.engine,
          executable: `sha256:${'a'.repeat(64)}` as const,
        },
      }),
    ],
    [
      'codec',
      (ref: CheckpointRef) => ({
        ...ref,
        codec: { name: ref.codec.name, version: '9' },
      }),
    ],
    [
      'input-history',
      (ref: CheckpointRef) => ({
        ...ref,
        inputHistory: `sha256:${'b'.repeat(64)}` as const,
      }),
    ],
    [
      'unverified',
      (ref: CheckpointRef) => ({ ...ref, verified: 'hashed' as const }),
    ],
  ] satisfies Array<
    [CompatibilityDiagnostic, (ref: CheckpointRef) => CheckpointRef]
  >)('names %s', async (expected, change) => {
    const { parent, ref, at, target } = await setup()
    const changed = change(ref)
    expect(diagnostics(changed, target)).toEqual([expected])
    const outcome = forkRun({
      parent,
      checkpoint: changed,
      at,
      target,
      childId: 'fixture:c',
      change: 'c',
    })
    // Refused, with the reason: no child run exists to resume.
    expect(outcome).toMatchObject({
      status: 'refused',
      reasons: [{ diagnostic: expected }],
    })
    expect('child' in outcome).toBe(false)
  })

  test('a blob that is not the one named and an engine that does not claim restore are each named', async () => {
    const { ref, target } = await setup()
    expect(
      diagnostics(ref, { ...target, blobDigest: `sha256:${'c'.repeat(64)}` }),
    ).toEqual(['blob-digest'])
    expect(
      diagnostics(ref, {
        ...target,
        engine: { ...target.engine, capabilities: ['step'] },
      }),
    ).toEqual(['restore-unsupported'])
  })

  test('several mismatches are all reported, not just the first', async () => {
    const { ref, target } = await setup()
    const changed = {
      ...ref,
      codec: { name: 'x', version: '1' },
      verified: 'hashed' as const,
    }
    expect(diagnostics(changed, target)).toEqual(['codec', 'unverified'])
  })
})
