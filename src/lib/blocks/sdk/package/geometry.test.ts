// SOURCING: the reference network's own scene (`trust-scene.ts`: four knots,
// three springs, one act) and the package this layer writes and reads (the
// route `package.test.ts` takes: the real `exportPackage`, then the real
// `importPackage`). What this file adds is AC-13's export half: a geometry
// document that is glTF 2.0 and carries identity and a transform and nothing
// else, and the inventory that says, as data, which of the construction's own
// things a package keeps that the geometry cannot — derived from the package
// that was written, never claimed.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestBytes,
} from '@/lib/blocks/artifact-runtime'
import type { ObservationRef } from '@/lib/blocks/artifact-runtime'
import { modelView } from '@/lib/blocks/sdk/adapters/contract'
import type { Shape } from '@/lib/blocks/sdk/adapters/contract'
import type { Construction } from '@/lib/blocks/sdk/construction'
import { constructionRun, snapshotOf } from '@/lib/blocks/sdk/durable'
import type { ConstructionSnapshot } from '@/lib/blocks/sdk/durable'
import { reasonOf } from '@/lib/blocks/sdk/refusal'
import {
  KNOT,
  KNOT_DEFINITION,
  KNOT_MOVE,
  TOY_LAYOUT,
  TOY_WIRES,
  startTrustToy,
} from '@/stories/fixtures/reference/trust-scene'
import type { KnotState } from '@/stories/fixtures/reference/trust-scene'
import { decodeText, encodeText } from './files'
import { importPackage } from './read'
import type {
  ImportedPackage,
  PackageFiles,
  PackageObservation,
  PackageRun,
} from './schema'
import { exportPackage } from './write'
import {
  EXPORT_CONCERNS,
  GEOMETRY_RETAINS,
  absentFromGeometry,
  exportInventory,
  geometryExport,
} from './geometry'
import type { ExportConcern, GeometryDocument } from './geometry'

/** The artifact the reference network is exported as. */
const TRUST_ARTIFACT = {
  id: 'reference-trust-toy',
  title: 'A spring network you can move',
}

/** The revision the reference network's calls are kept under. */
const TRUST_SOURCE = {
  kind: 'document' as const,
  documentId: TRUST_ARTIFACT.id,
  position: '1',
  contentDigest: 'sha256:reference-trust-toy',
}

/** The knot's module, as it is written in this repository. */
const TRUST_MODULE = readFileSync(
  new URL(
    '../../../../stories/fixtures/reference/trust-scene.ts',
    import.meta.url,
  ),
  'utf8',
)

/** The knots' ink, as the reference pictures declare it. */
const KNOT_INK = '#dd7a5c'

/** What the knot definition looks like: `Shape`'s data half, as the runner reads it. */
const KNOT_SHAPE: Shape<string> = {
  at: (state) => (state as KnotState).position,
  radius: 0.42,
  make: () => KNOT_INK,
}

const SHAPES: Record<string, Shape<string>> = { [KNOT]: KNOT_SHAPE }

/** One observation, written exactly as the construction log writes one. */
async function observationOf(
  snapshot: ConstructionSnapshot,
  index: string,
): Promise<PackageObservation> {
  const state = canonicalJson(snapshot)
  const ref: ObservationRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: `construction:${snapshot.artifact}`,
    index,
    domain: 'x-construction',
    time: snapshot.revision,
    stateDigest: await digestBytes(encodeText(state)),
  }
  return { ref, state }
}

/** The construction log of the reference network: the scene as it opened. */
async function trustRun(construction: Construction): Promise<PackageRun> {
  const run = constructionRun({ artifact: TRUST_ARTIFACT.id })
  const opened: ConstructionSnapshot = {
    schema: 'theorem.construction/1',
    artifact: TRUST_ARTIFACT.id,
    revision: '0',
    objects: construction
      .durableObjects()
      .map((object) => ({ ...object, revision: '0' })),
  }
  return {
    run,
    observations: [
      await observationOf(opened, '0'),
      await observationOf(snapshotOf(construction, TRUST_ARTIFACT.id), '1'),
    ],
  }
}

/**
 * The reference network as a real package: the real writer, then the real
 * reader. The files are answered too, so a test can derive what the package
 * holds from its bytes rather than from the reader's answer.
 */
async function trustPackage(): Promise<{
  toy: ReturnType<typeof startTrustToy>
  pkg: ImportedPackage
  files: PackageFiles
}> {
  const toy = startTrustToy({
    source: {
      documentId: TRUST_SOURCE.documentId,
      position: TRUST_SOURCE.position,
      contentDigest: TRUST_SOURCE.contentDigest,
    },
  })
  const construction = toy.construction
  const files = await exportPackage({
    artifact: TRUST_ARTIFACT,
    source: TRUST_SOURCE,
    sourceIncluded: 'bytes',
    modules: [
      {
        path: 'source/trust-scene.ts',
        text: TRUST_MODULE,
        provides: [KNOT],
      },
    ],
    construction,
    definitions: [KNOT_DEFINITION],
    entry: { module: 'source/trust-scene.ts' },
    runs: [await trustRun(construction)],
    assets: [],
    dependencies: {
      runtimes: { '@theorem/sdk': '1', '@theorem/runtime': '1' },
      engines: [{ kind: 'theorem.construction-log', version: '1' }],
      build: {
        recipe: 'theorem.app-bundle',
        toolchain: { bun: '1.4.3' },
        target: 'browser-esm',
      },
      environment: [
        {
          id: 'bun',
          why: 'Runs the reference network and its checks.',
          effect: 'inspection-only',
        },
      ],
    },
    continuation:
      '# Continuing this artifact\n\n' +
      '1. Open the package with `openPackage` and the knot definition in `source/trust-scene.ts`.\n' +
      '2. The four knots and the three springs are the model; `knot.move` is the only way one moves.\n',
    fixtures: [],
    licenses: [{ id: 'MIT', spdx: 'MIT' }],
    provenance: {
      exporter: 'theorem-ui',
      exporterVersion: '0',
      exported: '2026-12-01T00:00:00.000Z',
    },
  })
  const read = await importPackage(files)
  if (read.status !== 'imported')
    throw new Error(`The trust package was refused: ${read.reason.message}`)
  return { toy, pkg: read.package, files }
}

/**
 * Every key the document uses, against the vocabulary glTF 2.0 gives that
 * object. A key that is not on the list is a place a behaviour could hide, so
 * the list is the whole of what a geometry export may say.
 */
const ALLOWED: Record<string, ReadonlyArray<string>> = {
  root: [
    'asset',
    'scene',
    'scenes',
    'nodes',
    'meshes',
    'materials',
    'accessors',
    'bufferViews',
    'buffers',
  ],
  asset: ['version', 'generator', 'extras'],
  extras: ['theorem'],
  theorem: ['schema', 'artifact', 'revision'],
  artifact: ['id', 'title'],
  scene: ['nodes'],
  node: ['name', 'mesh', 'translation'],
  mesh: ['primitives'],
  primitive: ['attributes', 'indices', 'material', 'mode'],
  attributes: ['POSITION'],
  material: ['pbrMetallicRoughness', 'doubleSided'],
  pbrMetallicRoughness: [
    'baseColorFactor',
    'metallicFactor',
    'roughnessFactor',
  ],
  accessor: ['bufferView', 'componentType', 'count', 'type', 'min', 'max'],
  bufferView: ['buffer', 'byteOffset', 'byteLength', 'target'],
  buffer: ['byteLength', 'uri'],
}

/** One object of the document, by the name glTF gives that kind of object. */
type Member = readonly [kind: string, value: object]

/** Every key the document uses that glTF 2.0 does not give that object. */
function unknownKeys(doc: GeometryDocument): Array<string> {
  const members: Array<Member> = [
    ['root', doc],
    ['asset', doc.asset],
    ['extras', doc.asset.extras],
    ['theorem', doc.asset.extras.theorem],
    ['artifact', doc.asset.extras.theorem.artifact],
    ...doc.scenes.map((one): Member => ['scene', one]),
    ...doc.nodes.map((one): Member => ['node', one]),
    ...doc.meshes.map((one): Member => ['mesh', one]),
    ...doc.meshes.flatMap((mesh) =>
      mesh.primitives.map((one): Member => ['primitive', one]),
    ),
    ...doc.meshes.flatMap((mesh) =>
      mesh.primitives.map((one): Member => ['attributes', one.attributes]),
    ),
    ...doc.materials.map((one): Member => ['material', one]),
    ...doc.materials.map((one): Member => [
      'pbrMetallicRoughness',
      one.pbrMetallicRoughness,
    ]),
    ...doc.accessors.map((one): Member => ['accessor', one]),
    ...doc.bufferViews.map((one): Member => ['bufferView', one]),
    ...doc.buffers.map((one): Member => ['buffer', one]),
  ]
  const found: Array<string> = []
  for (const [kind, value] of members)
    for (const key of Object.keys(value))
      if (!(ALLOWED[kind] ?? []).includes(key)) found.push(`${kind}.${key}`)
  return found
}

/** The document as text, with the binary buffer set aside: what a reader can read. */
const structuralText = (doc: GeometryDocument): string =>
  JSON.stringify({
    ...doc,
    buffers: doc.buffers.map((buffer) => ({ ...buffer, uri: 'data:' })),
  })

/** The bytes the document embeds, decoded from its data URI. */
function bufferOf(doc: GeometryDocument): Uint8Array {
  const uri = doc.buffers[0]!.uri
  const prefix = 'data:application/octet-stream;base64,'
  if (!uri.startsWith(prefix)) throw new Error(`The buffer's URI is ${uri}`)
  return Uint8Array.from(atob(uri.slice(prefix.length)), (char) =>
    char.charCodeAt(0),
  )
}

const rowOf = (
  inventory: ReturnType<typeof exportInventory>,
  concern: ExportConcern,
) => inventory.rows.find((row) => row.concern === concern)!

describe('the geometry export', () => {
  test('is glTF 2.0, and carries an identity and a transform and nothing else', async () => {
    const { toy } = await trustPackage()
    const doc = geometryExport(modelView(toy.construction), {
      artifact: TRUST_ARTIFACT,
      shapes: SHAPES,
    })

    expect(doc.asset.version).toBe('2.0')
    expect(doc.asset.extras.theorem.schema).toBe('theorem.geometry/1')
    expect(doc.asset.extras.theorem.artifact).toEqual(TRUST_ARTIFACT)
    expect(doc.asset.extras.theorem.revision).toBe(toy.construction.revision)

    // One node per durable identity: the one thing geometry is allowed to name.
    expect(doc.nodes.map((node) => node.name).sort()).toEqual(
      TOY_LAYOUT.map((knot) => knot.id).sort(),
    )
    // Every key is one glTF gives that object: nothing can ride along unread.
    expect(unknownKeys(doc)).toEqual([])
    // The buffer is real bytes, of the length the document declares.
    expect(bufferOf(doc).byteLength).toBe(doc.buffers[0]!.byteLength)
    for (const accessor of doc.accessors)
      expect(accessor.count).toBeGreaterThan(2)
    // The material's colour is the definition's own ink, converted to the linear
    // space glTF names, not a constant of this file.
    const linear = (channel: number) => {
      const c = channel / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const factor = doc.materials[0]!.pbrMetallicRoughness.baseColorFactor
    expect(factor[0]).toBeCloseTo(linear(0xdd), 5)
    expect(factor[1]).toBeCloseTo(linear(0x7a), 5)
    expect(factor[2]).toBeCloseTo(linear(0x5c), 5)
    expect(factor[3]).toBe(1)
  })

  test('puts each knot where its own state is, and moves the node when the knot moves', async () => {
    const toy = startTrustToy()
    const before = geometryExport(modelView(toy.construction), {
      artifact: TRUST_ARTIFACT,
      shapes: SHAPES,
    })
    for (const knot of TOY_LAYOUT) {
      const state = toy.construction.state(knot.id) as KnotState
      const node = before.nodes.find((one) => one.name === knot.id)!
      expect(node.translation).toEqual([state.position.x, state.position.y, 0])
    }

    const receipt = await toy.construction.dispatch(KNOT_MOVE, {
      target: { id: 'knot/a', definition: { id: KNOT, version: '1' } },
      args: { x: 1.25, y: -0.5 },
      entry: 'keyboard',
    })
    expect(receipt).toMatchObject({ outcome: 'accepted', revision: '1' })

    const after = geometryExport(modelView(toy.construction), {
      artifact: TRUST_ARTIFACT,
      shapes: SHAPES,
    })
    expect(
      after.nodes.find((one) => one.name === 'knot/a')!.translation,
    ).toEqual([1.25, -0.5, 0])
    // The knot that did not move is exactly where it was.
    expect(
      after.nodes.find((one) => one.name === 'knot/b')!.translation,
    ).toEqual(before.nodes.find((one) => one.name === 'knot/b')!.translation)
    // The document names the revision it was read at, not the one it replaced.
    expect(after.asset.extras.theorem.revision).toBe('1')
  })

  test('refuses a definition with no shape, by name, rather than dropping it', async () => {
    const toy = startTrustToy()
    const refusal = (shapes: Record<string, Shape<string>>) => {
      try {
        geometryExport(modelView(toy.construction), {
          artifact: TRUST_ARTIFACT,
          shapes,
        })
        return undefined
      } catch (error) {
        return reasonOf(error)
      }
    }

    const none = refusal({})
    expect(none?.code).toBe('unknown-shape')
    expect(none?.message).toContain('knot/a')
    expect(none?.message).toContain(KNOT)
    expect(none?.detail).toEqual({
      object: 'knot/a',
      definition: { id: KNOT, version: '1' },
    })

    // A shape under any name but the definition's id is not this definition's shape.
    expect(refusal({ knot: KNOT_SHAPE })?.code).toBe('unknown-shape')
  })

  test('the package keeps the operations and the springs, and the document says so', async () => {
    const { toy, pkg } = await trustPackage()

    // What the package really holds: the one act, and the three springs.
    const definition = pkg.definitions.definitions.find(
      (one) => one.id === KNOT,
    )!
    expect(definition.operations).toEqual([KNOT_MOVE])
    expect(pkg.state.relationships.connections.map((wire) => wire.id)).toEqual(
      TOY_WIRES.map((wire) => wire.id),
    )
    for (const wire of pkg.state.relationships.connections) {
      expect(wire.from.port).toBe('tension')
      expect(wire.to.port).toBe('pull')
    }

    // The geometry document had to be the same construction, and has none of it.
    const doc = geometryExport(modelView(toy.construction), {
      artifact: TRUST_ARTIFACT,
      shapes: SHAPES,
    })
    expect(unknownKeys(doc)).toEqual([])
    const readable = structuralText(doc)
    expect(readable).not.toContain(KNOT_MOVE)
    expect(readable).not.toContain('tension')
    expect(readable).not.toContain('signal-connection')
    for (const wire of TOY_WIRES) expect(readable).not.toContain(wire.id)

    // The inventory says it as data: the same file both exports were of.
    const inventory = exportInventory(pkg)
    expect(rowOf(inventory, 'operations')).toEqual({
      concern: 'operations',
      geometry: { amount: 'none', count: 0 },
      package: { amount: 'all', count: 1 },
    })
    expect(rowOf(inventory, 'connections')).toEqual({
      concern: 'connections',
      geometry: { amount: 'none', count: 0 },
      package: { amount: 'all', count: 3 },
    })
    expect(rowOf(inventory, 'identity')).toEqual({
      concern: 'identity',
      geometry: { amount: 'all', count: 4 },
      package: { amount: 'all', count: 4 },
    })

    // What the geometry loses, by name, read off the package it lost it from.
    const lost = absentFromGeometry(pkg)
    expect(lost.find((one) => one.concern === 'identity')).toBeUndefined()
    expect(lost.find((one) => one.concern === 'operations')!.held).toEqual([
      KNOT_MOVE,
    ])
    const wires = lost.find((one) => one.concern === 'connections')!.held
    expect(wires).toHaveLength(3)
    for (const wire of TOY_WIRES) expect(wires.join('\n')).toContain(wire.id)
  })

  test('the inventory package column is what the written package holds', async () => {
    const { pkg, files } = await trustPackage()
    const inventory = exportInventory(pkg)

    // Derived from the package's own bytes, not from the reader's answer.
    const manifest = JSON.parse(
      decodeText(files.get('theorem-package.json')!),
    ) as { continuation: string }
    const definitions = JSON.parse(
      decodeText(files.get('definitions.json')!),
    ) as {
      definitions: Array<{
        operations: Array<string>
        ports: Array<unknown>
        state: { codec: { name: string } }
      }>
    }
    const state = JSON.parse(
      decodeText(files.get('state/construction.json')!),
    ) as {
      construction: { objects: Array<unknown> }
      relationships: { connections: Array<unknown> }
      checkpoints?: Array<unknown>
    }
    const runs = JSON.parse(decodeText(files.get('runs.json')!)) as {
      runs: Array<{ observations: Array<{ ref: { checkpoint?: unknown } }> }>
    }
    const observations = runs.runs.flatMap((run) => run.observations)
    const continuation = decodeText(files.get(manifest.continuation)!)

    const expected: Record<ExportConcern, number> = {
      identity: state.construction.objects.length,
      definition: definitions.definitions.length,
      operations: new Set(
        definitions.definitions.flatMap((one) => one.operations),
      ).size,
      ports: definitions.definitions.flatMap((one) => one.ports).length,
      connections: state.relationships.connections.length,
      state: state.construction.objects.length,
      codec: new Set(definitions.definitions.map((one) => one.state.codec.name))
        .size,
      runs: runs.runs.length,
      observations: observations.length,
      checkpoints:
        (state.checkpoints ?? []).length +
        observations.filter((one) => one.ref.checkpoint !== undefined).length,
      // No record in a package carries a seed; the row says so rather than
      // claiming one this layer does not write.
      seeds: 0,
      continuation: continuation.trim().length > 0 ? 1 : 0,
    }

    expect(inventory.rows.map((row) => row.concern)).toEqual([
      ...EXPORT_CONCERNS,
    ])
    for (const row of inventory.rows) {
      expect([row.concern, row.package.count]).toEqual([
        row.concern,
        expected[row.concern],
      ])
      expect([row.concern, row.package.amount]).toEqual([
        row.concern,
        expected[row.concern] > 0 ? 'all' : 'none',
      ])
    }
    // The package is a real one: it holds the three springs and the one act.
    expect(expected.connections).toBe(3)
    expect(expected.operations).toBe(1)

    // And the geometry column is the format's own ceiling, held to the document.
    const doc = geometryExport(modelView(startTrustToy().construction), {
      artifact: TRUST_ARTIFACT,
      shapes: SHAPES,
    })
    for (const row of inventory.rows) {
      expect([row.concern, row.geometry.amount]).toEqual([
        row.concern,
        GEOMETRY_RETAINS[row.concern],
      ])
      if (row.geometry.amount !== 'none')
        expect([row.concern, row.geometry.count]).toEqual([
          row.concern,
          doc.nodes.length,
        ])
    }
    expect(doc.nodes.length).toBe(expected.identity)
  })
})
