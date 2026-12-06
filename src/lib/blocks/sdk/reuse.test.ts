// SOURCING: bun:test over TR-04/AC-04, the reuse half: what it means to use a
// working arrangement somewhere else. A definition instantiated twice is two
// instances with two states; an assembly extracted from a scene can be
// instantiated twice, and what it composes is copied into each; a definition
// every user adopts names every user when it changes; and a package whose
// definition dependency did not travel is refused by NAME at import, not read
// into whatever has that id.
import { describe, expect, test } from 'bun:test'
import {
  PARTICIPANT,
  PARTICIPANT_DEFINITION,
  PARTICIPANT_STRATEGY,
  participantRef,
  startTrustChain,
} from '@/stories/fixtures/reference/trust-rule'
import type { ParticipantState } from '@/stories/fixtures/reference/trust-rule'
import { CONSTRUCTION_ACTS } from './construction-ops'
import { exportPackage, reintegrity } from './package/write'
import { importPackage } from './package/read'
import { PACKAGE_PATHS } from './package/schema'
import type { PackageFiles } from './package/schema'
import type { AnyDefinition } from './types'

const ASSEMBLY = { id: 'assembly/pair', version: '1' }

/** A chain with one assembly cut from two of its participants. */
async function assembled() {
  const chain = startTrustChain({ participants: 4 })
  const { construction } = chain
  const cut = await construction.dispatch(CONSTRUCTION_ACTS.extract, {
    target: participantRef('participant/a'),
    args: {
      definition: ASSEMBLY,
      members: [
        participantRef('participant/a'),
        participantRef('participant/b'),
      ],
    },
    entry: 'keyboard',
  })
  expect(cut.outcome).toBe('accepted')
  return chain
}

/**
 * A package with one of its records changed, and its integrity list written
 * again: what an import of a well-formed package that is missing something is,
 * rather than a package whose bytes do not match its own digest.
 */
const edited = async (
  files: PackageFiles,
  path: string,
  change: (held: Record<string, unknown>) => void,
): Promise<PackageFiles> => {
  const copy = new Map(files)
  const bytes = files.get(path)
  if (!bytes) throw new Error(`${path} is not in this package`)
  const held = JSON.parse(new TextDecoder().decode(bytes)) as Record<
    string,
    unknown
  >
  change(held)
  copy.set(path, new TextEncoder().encode(JSON.stringify(held)))
  return reintegrity(copy)
}

describe('reuse outside the original construction (TR-04/AC-04)', () => {
  test('a working definition instantiated twice is two instances, not two readers of one state', async () => {
    const { construction } = startTrustChain({ participants: 2 })
    const before = construction.state('participant/b') as ParticipantState
    await construction.dispatch(PARTICIPANT_STRATEGY, {
      target: participantRef('participant/b'),
      args: { strategy: 'mirror' },
      entry: 'pointer',
    })
    const changed = construction.state('participant/b') as ParticipantState
    const other = construction.state('participant/a') as ParticipantState
    expect(changed.strategy).toBe('mirror')
    // The instance beside it is untouched: same definition, its own state.
    expect(other.strategy).toBe('open')
    expect(other).toEqual(
      construction.object('participant/a')!.state as ParticipantState,
    )
    expect(construction.object('participant/a')!.slot).not.toBe(
      construction.object('participant/b')!.slot,
    )
    expect(construction.object('participant/a')!.revision).not.toBe(
      construction.object('participant/b')!.revision,
    )
    expect(before.strategy).toBe('guarded')
  })

  test('an assembly instantiated twice composes its own copy of what it was cut from', async () => {
    const { construction } = await assembled()
    const first = construction.instantiate({
      id: 'group/1',
      definition: ASSEMBLY,
    })
    const second = construction.instantiate({
      id: 'group/2',
      definition: ASSEMBLY,
    })
    expect(first.slot).not.toBe(second.slot)
    // Each holds the members it was cut from, at their definition's start state.
    const membersOf = (id: string) =>
      (construction.state(id) as { members: Record<string, ParticipantState> })
        .members
    expect(Object.keys(membersOf('group/1')).sort()).toEqual([
      'participant/a',
      'participant/b',
    ])
    expect(membersOf('group/1')).toEqual(membersOf('group/2'))
    // Changing the participant one was cut from does not reach into it: what the
    // assembly holds is its own state, written by its own codec.
    await construction.dispatch(PARTICIPANT_STRATEGY, {
      target: participantRef('participant/a'),
      args: { strategy: 'mirror' },
      entry: 'pointer',
    })
    expect(membersOf('group/1')['participant/a']!.strategy).toBe('guarded')
    expect(membersOf('group/2')['participant/a']!.strategy).toBe('guarded')
    // ...and the model's own object did change, so the two are not one state.
    expect(
      (construction.state('participant/a') as ParticipantState).strategy,
    ).toBe('mirror')
  })

  test('a shared definition names every instance and declaration that would adopt a new revision', async () => {
    const { construction } = await assembled()
    const users = construction.dependents(PARTICIPANT)
    expect(users.objects.map((one) => one.id).sort()).toEqual([
      'participant/a',
      'participant/b',
      'participant/c',
      'participant/d',
    ])
    expect(users.declarations.map((one) => one.id)).toEqual([ASSEMBLY.id])
    // What a change to it would reach, and whether the change can be carried.
    const next = {
      ...PARTICIPANT_DEFINITION,
      version: '2',
    } as unknown as AnyDefinition
    const impact = construction.impact(next)
    expect(impact.definition).toEqual({ id: PARTICIPANT, version: '2' })
    expect(impact.from).toEqual({ id: PARTICIPANT, version: '1' })
    expect(impact.dependents.objects.map((one) => one.id).sort()).toEqual([
      'participant/a',
      'participant/b',
      'participant/c',
      'participant/d',
    ])
    expect(impact.compatibility.compatible).toBe(true)
    // A definition nothing uses answers nothing to adopt.
    expect(
      construction.dependents(ASSEMBLY.id).objects.map((one) => one.id),
    ).toEqual([])
  })

  test('a package whose object definition did not travel is refused by name', async () => {
    const { construction } = await assembled()
    const files = await packageOf(construction)
    const without = await edited(files, PACKAGE_PATHS.definitions, (held) => {
      held.definitions = (held.definitions as Array<{ id: string }>).filter(
        (one) => one.id !== PARTICIPANT,
      )
    })
    const read = await importPackage(without)
    expect(read.status).toBe('refused')
    if (read.status !== 'refused') return
    expect(read.reason.code).toBe('unknown-definition')
    expect(read.reason.message).toContain(PARTICIPANT)
    expect(read.reason.detail).toMatchObject({ definition: PARTICIPANT })
  })

  test('a definition whose declared dependency is absent is named at import, not silently kept', async () => {
    const { construction } = await assembled()
    const files = await packageOf(construction)
    const broken = await edited(files, PACKAGE_PATHS.definitions, (held) => {
      const definitions = held.definitions as Array<{
        id: string
        dependencies: { definitions: Array<{ id: string; version: string }> }
      }>
      const assembly = definitions.find((one) => one.id === ASSEMBLY.id)!
      assembly.dependencies = {
        ...assembly.dependencies,
        definitions: [
          ...assembly.dependencies.definitions,
          { id: 'theorem.example/absent', version: '1' },
        ],
      }
    })
    const read = await importPackage(broken)
    expect(read.status).toBe('refused')
    if (read.status !== 'refused') return
    expect(read.reason.code).toBe('dependency-missing')
    expect(read.reason.message).toContain('theorem.example/absent')
    expect(read.reason.message).toContain(ASSEMBLY.id)
    expect(read.reason.detail).toMatchObject({
      definition: ASSEMBLY.id,
      missing: { id: 'theorem.example/absent' },
    })
  })
})

/** The package the assembled scene exports, as a reader would be handed it. */
async function packageOf(
  construction: Awaited<ReturnType<typeof assembled>>['construction'],
): Promise<PackageFiles> {
  return exportPackage({
    artifact: { id: 'reuse', title: 'Reuse' },
    source: {
      kind: 'document',
      documentId: 'reuse',
      position: '1',
      contentDigest: 'sha256:reuse',
    },
    construction,
    definitions: [
      PARTICIPANT_DEFINITION,
      construction.definition(ASSEMBLY.id),
    ].filter((one): one is AnyDefinition => one !== undefined),
    entry: { module: 'source/trust-rule.ts' },
    runs: [],
    assets: [],
    dependencies: {
      runtimes: { '@theorem/sdk': '1' },
      engines: [],
      build: {
        recipe: 'theorem.app-bundle',
        toolchain: { bun: '1.4.3' },
        target: 'browser-esm',
      },
      environment: [],
    },
    continuation:
      '# Continuing this artifact\n\nOpen the package and the chain.\n',
    fixtures: [],
    licenses: [{ id: 'MIT', spdx: 'MIT' }],
    provenance: {
      exporter: 'theorem-ui',
      exporterVersion: '0',
      exported: '2026-12-01T00:00:00.000Z',
    },
  })
}
