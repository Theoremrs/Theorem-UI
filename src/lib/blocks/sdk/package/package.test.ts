// SOURCING: none: bun:test over TR-17 (the package round-trips) — what a
// package is FOR. Exporting the reference scene and importing it again gives
// the same objects at the same revision with the same history; data this
// reader does not understand survives; a dependency it does not have is named
// rather than dropped; and an older package opens by migrating its states
// while its history is left exactly as it was recorded.
import { describe, expect, test } from 'bun:test'
import { backend } from '../../../../../test/blocks/artifact-backend'
import { appDocumentFixture } from '../../../../../test/blocks/app-documents'
import { AppDocument } from '@/lib/theorem/apps'
import { appArtifacts } from '@/lib/theorem/app-artifacts'
import { digestBytes } from '@/lib/blocks/artifact-runtime'
import { MASS_DEFINITION, MASS_MOVE, massMove } from '@/lib/blocks/sdk/mass'
import { DurableConstruction, constructionRun } from '@/lib/blocks/sdk/durable'
import { readState, writeState } from '@/lib/blocks/sdk/codec'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import { reasonOf } from '@/lib/blocks/sdk/refusal'
import { exportPackage, reintegrity, writePackage } from './write'
import { importPackage } from './read'
import { openPackage } from './open'
import { decodeText, encodeText, jsonBytes } from './files'
import type { PackageAsset, PackageFiles } from './schema'
import {
  REFERENCE_ARTIFACT,
  REFERENCE_SOURCE,
  referenceExport,
  referenceScene,
} from '../../../../../test/blocks/package-fixture'

/** Every path and every byte, so two packages can be said to be the same one. */
function sameFiles(a: PackageFiles, b: PackageFiles): boolean {
  if (a.size !== b.size) return false
  for (const [path, bytes] of a) {
    const other = b.get(path)
    if (!other || decodeText(other) !== decodeText(bytes)) return false
  }
  return true
}

/** The code a promise was refused under, or `accepted` when it was not refused. */
async function refusalOf(work: Promise<unknown>): Promise<string> {
  try {
    await work
    return 'accepted'
  } catch (error) {
    return reasonOf(error).code
  }
}

/** The reference package, as a reader holds it. */
async function reference() {
  const files = await exportPackage(await referenceExport())
  const read = await importPackage(files)
  if (read.status !== 'imported')
    throw new Error(`The reference package was refused: ${read.reason.message}`)
  return { files, pkg: read.package }
}

describe('a package', () => {
  test('round-trips: the same object, at the same revision, with the same history', async () => {
    const { pkg } = await reference()
    expect(pkg.manifest.artifact).toEqual(REFERENCE_ARTIFACT)
    expect(pkg.state.construction.revision).toBe('1')
    expect(pkg.state.construction.objects.map((object) => object.id)).toEqual([
      'mass/a',
    ])

    const opened = await openPackage(pkg, {
      definitions: [MASS_DEFINITION],
      source: REFERENCE_SOURCE,
      // The operations are the artifact's own: a package names them, and the
      // caller's module registers them on the scene it opened.
      register: (construction) => void construction.define(massMove),
    })
    expect(opened.status).toBe('opened')
    if (opened.status !== 'opened') return
    expect(opened.construction.objects()).toMatchObject([
      {
        id: 'mass/a',
        revision: '1',
        definition: { id: MASS_DEFINITION.id, version: '1' },
        state: { position: { x: 1, y: 2 } },
      },
    ])
    // The opened scene is a construction, not a picture: the next act is a new
    // revision of the same object, not a copy of it.
    const receipt = await opened.construction.dispatch(MASS_MOVE, {
      target: {
        id: 'mass/a',
        definition: { id: MASS_DEFINITION.id, version: '1' },
      },
      args: { x: 3, y: 4 },
      entry: 'agent',
    })
    expect(receipt).toMatchObject({ outcome: 'accepted', revision: '2' })

    // The history is the log's own: two observations, each the digest of its state.
    expect(pkg.runs).toHaveLength(1)
    const observations = pkg.runs[0]!.observations
    expect(observations.map((held) => held.ref.index)).toEqual(['0', '1'])
    expect(observations.map((held) => held.ref.time)).toEqual(['0', '1'])
    for (const held of observations)
      expect(await digestBytes(encodeText(held.state ?? ''))).toBe(
        held.ref.stateDigest,
      )
  })

  test('carries data it does not understand, and writes it back unchanged', async () => {
    const files = await exportPackage({
      ...(await referenceExport()),
      extensions: {
        manifest: { 'x-theorem-lab': { note: 'kept', at: 3 } },
        files: new Map([['x/notes/readme.md', encodeText('hello')]]),
      },
    })
    const read = await importPackage(files)
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    expect(read.package.manifest['x-theorem-lab']).toEqual({
      note: 'kept',
      at: 3,
    })
    expect(decodeText(read.package.extensions.get('x/notes/readme.md')!)).toBe(
      'hello',
    )

    // Written back, it is the same package: nothing re-derived, nothing dropped.
    const again = await writePackage(read.package)
    expect(sameFiles(files, again)).toBe(true)
    const third = await importPackage(again)
    expect(third.status).toBe('imported')
    if (third.status !== 'imported') return
    expect(third.package.manifest['x-theorem-lab']).toEqual({
      note: 'kept',
      at: 3,
    })
  })

  test('names a dependency the reader does not have instead of dropping it', async () => {
    const input = await referenceExport()
    const files = await exportPackage({
      ...input,
      dependencies: {
        ...input.dependencies,
        environment: [
          { id: 'bun', why: 'Runs the scene.', effect: 'inspection-only' },
          {
            id: 'rapier3d@0.21.0',
            why: 'Steps the bodies this scene will grow.',
            effect: 'inspection-only',
          },
        ],
      },
    })
    const read = await importPackage(files, { available: ['bun'] })
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    expect(read.package.missing.map((needed) => needed.id)).toEqual([
      'rapier3d@0.21.0',
    ])
    expect(read.package.portability).toEqual({
      offline: false,
      reasons: [
        {
          code: 'requirement-missing',
          what: 'rapier3d@0.21.0',
          effect: 'inspection-only',
        },
      ],
    })
    // Still readable: a package that needs a service is inspected, not refused.
    expect(read.package.state.construction.objects).toHaveLength(1)
  })

  test('a digest with no bytes is external, and says what that costs', async () => {
    const external: PackageAsset = {
      id: 'texture/albedo',
      kind: 'image',
      digest: `sha256:${'a'.repeat(64)}` as const,
      included: false,
      locator: 'https://example.test/albedo.png',
      portability: 'requires-network',
    }
    const files = await exportPackage({
      ...(await referenceExport()),
      assets: [{ asset: external }],
    })
    const read = await importPackage(files)
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    expect(read.package.assets).toEqual([{ asset: external }])
    expect(read.package.portability.offline).toBe(false)
    expect(read.package.portability.reasons[0]).toMatchObject({
      code: 'external-asset',
      what: 'texture/albedo',
    })
  })

  test('an included asset travels, and its bytes are the ones its digest names', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const digest = await digestBytes(bytes)
    const included: PackageAsset = {
      id: 'texture/albedo',
      kind: 'image',
      digest,
      bytes: '4',
      included: true,
      path: 'assets/albedo.png',
    }
    const files = await exportPackage({
      ...(await referenceExport()),
      assets: [{ asset: included, bytes }],
    })
    const read = await importPackage(files)
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    expect(read.package.assets[0]!.bytes).toEqual(bytes)
    expect(read.package.portability.offline).toBe(true)
  })

  test('will not write an asset whose bytes are not the ones it declares', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    const digest = await digestBytes(bytes)
    const declared: PackageAsset = {
      id: 'texture/albedo',
      kind: 'image',
      digest,
      bytes: '3',
      included: true,
      path: 'assets/albedo.png',
    }
    const input = await referenceExport()
    // A digest with no bytes is not an included asset.
    expect(
      await refusalOf(
        exportPackage({ ...input, assets: [{ asset: declared }] }),
      ),
    ).toBe('digest-without-bytes')
    // Nor are bytes that are not the ones it names.
    expect(
      await refusalOf(
        exportPackage({
          ...input,
          assets: [
            {
              asset: { ...declared, digest: `sha256:${'c'.repeat(64)}` },
              bytes,
            },
          ],
        }),
      ),
    ).toBe('digest-mismatch')
    // And an asset cannot be both external and carried.
    expect(
      await refusalOf(
        exportPackage({
          ...input,
          assets: [
            {
              asset: {
                id: 'texture/albedo',
                kind: 'image',
                digest,
                included: false,
                locator: 'https://example.test/albedo.png',
                portability: 'requires-network',
              },
              bytes,
            },
          ],
        }),
      ),
    ).toBe('record-invalid')
  })

  test('opens an older package by migrating its states, and never touches its runs', async () => {
    // A definition whose codec gained a field at version 2, declared as one step.
    const later: StateCodec<{
      position: { x: number; y: number }
      mass?: number
    }> = {
      name: MASS_DEFINITION.state.codec.name,
      version: '2',
      encode: (state) => ({ position: state.position, mass: 1 }),
      decode: (encoded) => {
        const value = encoded as { position: { x: number; y: number } }
        return { position: value.position, mass: 1 }
      },
      migrations: [
        {
          from: '1',
          to: '2',
          migrate: (encoded) => ({
            ...(encoded as Record<string, unknown>),
            mass: 1,
          }),
        },
      ],
    }
    const upgraded = {
      ...MASS_DEFINITION,
      version: '2',
      state: { ...MASS_DEFINITION.state, codec: later },
    }
    const files = await exportPackage(await referenceExport())
    const read = await importPackage(files)
    if (read.status !== 'imported') throw new Error('the package was refused')
    const history = structuredClone(read.package.runs)

    const opened = await openPackage(read.package, {
      definitions: [upgraded],
      source: REFERENCE_SOURCE,
    })
    expect(opened.status).toBe('opened')
    if (opened.status !== 'opened') return
    expect(opened.migrations).toEqual([
      { object: 'mass/a', from: '1', to: '2' },
    ])
    expect(opened.construction.state('mass/a')).toEqual({
      position: { x: 1, y: 2 },
      mass: 1,
    })
    // The definition the object is now is the caller's, and its history is not.
    expect(opened.construction.objects()[0]!.definition.version).toBe('2')
    expect(read.package.runs).toEqual(history)
    expect(read.package.state.construction.objects[0]!.definition.version).toBe(
      '1',
    )
  })

  test('refuses to open a package whose definition the reader does not have', async () => {
    const { pkg } = await reference()
    const opened = await openPackage(pkg, {
      definitions: [],
      source: REFERENCE_SOURCE,
    })
    expect(opened).toMatchObject({
      status: 'refused',
      reason: { code: 'unknown-definition' },
    })
  })

  test('refuses to open a state its codec cannot read, and changes nothing', async () => {
    const { pkg } = await reference()
    const files = structuredClone([...pkg.files.keys()])
    const unreadable = {
      ...MASS_DEFINITION,
      state: {
        ...MASS_DEFINITION.state,
        codec: {
          ...MASS_DEFINITION.state.codec,
          decode: () => {
            throw new Error('this codec reads nothing')
          },
        },
      },
    }
    const opened = await openPackage(pkg, {
      definitions: [unreadable],
      source: REFERENCE_SOURCE,
    })
    expect(opened).toMatchObject({ status: 'refused' })
    expect([...pkg.files.keys()]).toEqual(files)
  })

  test('writes a package a reader can act on from the state alone', async () => {
    // A scene exported after two edits opens at the revision the last one made.
    const construction = await referenceScene()
    const receipt = await construction.dispatch(MASS_MOVE, {
      target: {
        id: 'mass/a',
        definition: { id: MASS_DEFINITION.id, version: '1' },
      },
      args: { x: 5, y: 0 },
      entry: 'keyboard',
    })
    expect(receipt.outcome).toBe('accepted')
    const files = await exportPackage({
      ...(await referenceExport({ construction })),
    })
    const read = await importPackage(files)
    if (read.status !== 'imported') throw new Error('refused')
    expect(read.package.state.construction.revision).toBe('2')
    const opened = await openPackage(read.package, {
      definitions: [MASS_DEFINITION],
      source: REFERENCE_SOURCE,
    })
    if (opened.status !== 'opened') throw new Error('refused')
    expect(opened.construction.state('mass/a')).toEqual({
      position: { x: 5, y: 0 },
    })
  })

  test('carries the three relationship graphs, kept distinct, and refuses one that names nothing', async () => {
    const construction = await referenceScene()
    const mass = {
      id: 'mass/a',
      definition: { id: MASS_DEFINITION.id, version: '1' },
    }
    construction.instantiate({
      id: 'mass/b',
      definition: { id: MASS_DEFINITION.id, version: '1' },
    })
    construction.relate({
      kind: 'visual-containment',
      parent: mass,
      child: {
        id: 'mass/b',
        definition: { id: MASS_DEFINITION.id, version: '1' },
      },
      order: '1',
    })
    construction.relate({
      kind: 'physical-constraint',
      id: 'joint/1',
      between: [mass],
      parameters: { length: 2 },
    })
    construction.relate({
      kind: 'signal-connection',
      id: 'wire/1',
      from: { object: mass, port: 'position' },
      to: {
        object: {
          id: 'mass/b',
          definition: { id: MASS_DEFINITION.id, version: '1' },
        },
        port: 'target',
      },
    })

    const read = await importPackage(
      await exportPackage(await referenceExport({ construction })),
    )
    if (read.status !== 'imported') throw new Error('refused')
    const opened = await openPackage(read.package, {
      definitions: [MASS_DEFINITION],
      source: REFERENCE_SOURCE,
    })
    if (opened.status !== 'opened') throw new Error('refused')
    // Three graphs, three kinds: each came back as itself.
    expect(opened.construction.containment()).toEqual([
      expect.objectContaining({ kind: 'visual-containment', order: '1' }),
    ])
    expect(opened.construction.constraints()).toEqual([
      expect.objectContaining({ kind: 'physical-constraint', id: 'joint/1' }),
    ])
    expect(opened.construction.connections()).toEqual([
      expect.objectContaining({ kind: 'signal-connection', id: 'wire/1' }),
    ])

    // A relationship to an object the snapshot does not hold is not a package.
    const files = await read.package.files
    const state = JSON.parse(
      decodeText(files.get('state/construction.json')!),
    ) as { relationships: { containment: Array<{ child: { id: string } }> } }
    state.relationships.containment[0]!.child.id = 'mass/absent'
    const tampered = await reintegrity(
      new Map([...files, ['state/construction.json', jsonBytes(state)]]),
    )
    expect(await importPackage(tampered)).toMatchObject({
      status: 'refused',
      reason: { code: 'record-invalid' },
    })
  })

  test('carries the construction log the artifact store actually kept', async () => {
    // The export path a host takes: the runs come from the store's own read of a
    // run, not from anything the package layer invented.
    const fixture = await appDocumentFixture()
    const snapshot = await new AppDocument(
      'app-document',
      fixture.api,
      fixture.change,
    ).load()
    const store = appArtifacts(snapshot, backend().store)
    const construction = await referenceScene()
    const durable = new DurableConstruction({
      construction,
      store,
      artifact: REFERENCE_ARTIFACT.id,
    })
    await durable.saved()
    durable.dispose()
    const held = await store.run(`construction:${REFERENCE_ARTIFACT.id}`)
    const run = constructionRun({ artifact: REFERENCE_ARTIFACT.id })
    const runs = [
      {
        run,
        observations: held.observations.map((observation) => ({
          ref: {
            schema: 'theorem.artifact-runtime/1' as const,
            runId: run.id,
            index: observation.index,
            domain: 'x-construction' as const,
            time: observation.time,
            stateDigest: observation.stateDigest as `sha256:${string}`,
          },
          ...(observation.state !== undefined && { state: observation.state }),
        })),
      },
    ]
    expect(runs[0]!.observations.length).toBeGreaterThan(0)

    const read = await importPackage(
      await exportPackage({
        ...(await referenceExport({ construction })),
        runs,
      }),
    )
    expect(read.status).toBe('imported')
    if (read.status !== 'imported') return
    expect(read.package.runs[0]!.observations).toEqual(runs[0]!.observations)
    expect(read.package.state.recovery).toEqual([
      'snapshot',
      'construction-log',
      'observation-replay',
    ])
  })

  test('keeps an identity the scene took out taken out, across the package', async () => {
    const construction = await referenceScene()
    construction.instantiate({
      id: 'mass/b',
      definition: { id: MASS_DEFINITION.id, version: '1' },
    })
    construction.retire('mass/b')

    const read = await importPackage(
      await exportPackage(await referenceExport({ construction })),
    )
    if (read.status !== 'imported') throw new Error('refused')
    expect(
      read.package.state.construction.tombstones?.map((gone) => gone.id),
    ).toEqual(['mass/b'])
    const opened = await openPackage(read.package, {
      definitions: [MASS_DEFINITION],
      source: REFERENCE_SOURCE,
    })
    if (opened.status !== 'opened') throw new Error('refused')
    // The opened scene knows the identity was taken out, and will not reuse it.
    expect(opened.construction.tombstone('mass/b')).toMatchObject({
      id: 'mass/b',
    })
    expect(() =>
      opened.construction.instantiate({
        id: 'mass/b',
        definition: { id: MASS_DEFINITION.id, version: '1' },
      }),
    ).toThrow()
  })

  test('is written in a form every reader of the SDK can read', async () => {
    const { files } = await reference()
    // Every JSON record is canonical JSON: two writers holding one value write
    // one package, and the integrity list is that digest.
    const manifest = JSON.parse(decodeText(files.get('theorem-package.json')!))
    expect(manifest.schema).toBe('theorem.artifact-package/1')
    expect(Object.keys(manifest.integrity.files).sort()).toEqual(
      [...files.keys()]
        .filter((path) => path !== 'theorem-package.json')
        .sort(),
    )
    // The state file holds the construction's own snapshot, not a copy of it.
    const state = JSON.parse(decodeText(files.get('state/construction.json')!))
    expect(state.construction.schema).toBe('theorem.construction/1')
    // A definition names its codec, and the code is the module beside it.
    const definitions = JSON.parse(decodeText(files.get('definitions.json')!))
    expect(definitions.definitions[0]).toMatchObject({
      id: MASS_DEFINITION.id,
      version: '1',
      module: 'source/mass.ts',
      state: {
        schema: 'theorem.example/mass-state',
        codec: { name: 'theorem.example/mass', version: '1' },
      },
    })
    expect(files.has('source/mass.ts')).toBe(true)
    expect(
      readState(
        MASS_DEFINITION.state.codec,
        state.construction.objects[0].state,
      ),
    ).toMatchObject({ status: 'current', state: { position: { x: 1, y: 2 } } })
    expect(
      writeState(MASS_DEFINITION.state.codec, { position: { x: 1, y: 2 } })
        .codec.version,
    ).toBe('1')
    expect(massMove.name).toBe(MASS_MOVE)
  })
})
