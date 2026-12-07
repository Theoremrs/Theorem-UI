// SOURCING: none: the reference package of the framework's first artifact — one
// mass, the module that declares it, the construction log's two observations,
// and nothing else. Plain data plus the real files, so the package tests, the
// migration tests and the independent runner all open the same thing. For
// bun:test and the runner only.
import { readFileSync } from 'node:fs'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestBytes,
} from '../../src/lib/blocks/artifact-runtime'
import type {
  ObservationRef,
  RunRef,
} from '../../src/lib/blocks/artifact-runtime'
import { Construction } from '../../src/lib/blocks/sdk/construction'
import { constructionRun, snapshotOf } from '../../src/lib/blocks/sdk/durable'
import {
  MASS_DEFINITION,
  MASS_MOVE,
  massMove,
} from '../../src/lib/blocks/sdk/mass'
import type { AnyDefinition } from '../../src/lib/blocks/sdk/types'
import type {
  PackageObservation,
  PackageRun,
} from '../../src/lib/blocks/sdk/package/schema'
import type { PackageExport } from '../../src/lib/blocks/sdk/package/write'

/** The artifact the reference package continues. */
export const REFERENCE_ARTIFACT = {
  id: 'immersive-mass',
  title: 'A mass you can move',
}

/** The artifact revision the reference scene is written at. */
export const REFERENCE_SOURCE = {
  kind: 'document' as const,
  documentId: 'immersive-mass',
  position: '1',
  contentDigest: 'sha256:immersive-mass',
}

/** The mass's own module, as it is written in this repository. */
export const MASS_MODULE = readFileSync(
  new URL('../../src/lib/blocks/sdk/mass.ts', import.meta.url),
  'utf8',
)

/** One observation, written exactly as the construction log writes one. */
async function observationOf(
  snapshot: ReturnType<typeof snapshotOf>,
  index: string,
): Promise<PackageObservation> {
  const state = canonicalJson(snapshot)
  const ref: ObservationRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: `construction:${snapshot.artifact}`,
    index,
    domain: 'x-construction',
    time: snapshot.revision,
    stateDigest: await digestBytes(new TextEncoder().encode(state)),
  }
  return { ref, state }
}

/** The reference scene: one mass, moved to (1, 2) in metres by one accepted call. */
export async function referenceScene(
  given: {
    definitions?: ReadonlyArray<AnyDefinition>
    /** The id the one object is given. */
    id?: string
  } = {},
): Promise<Construction> {
  const definitions = given.definitions ?? [MASS_DEFINITION]
  const definition = definitions[0]!
  const construction = new Construction({
    definitions,
    source: REFERENCE_SOURCE,
  })
  construction.define(massMove)
  construction.instantiate({
    id: given.id ?? 'mass/a',
    definition: { id: definition.id, version: definition.version },
  })
  const receipt = await construction.dispatch(MASS_MOVE, {
    target: {
      id: given.id ?? 'mass/a',
      definition: { id: definition.id, version: definition.version },
    },
    args: { x: 1, y: 2 },
    entry: 'agent',
  })
  if (receipt.outcome !== 'accepted')
    throw new Error(`The reference scene's move was ${receipt.outcome}`)
  return construction
}

/** The construction log of the reference scene: the scene as it opened, then the edit. */
export async function referenceRun(
  construction: Construction,
): Promise<PackageRun> {
  const run: RunRef = constructionRun({ artifact: REFERENCE_ARTIFACT.id })
  return {
    run,
    observations: [
      await observationOf(
        {
          schema: 'theorem.construction/1',
          artifact: REFERENCE_ARTIFACT.id,
          revision: '0',
          objects: construction.durableObjects().map((object) => ({
            ...object,
            revision: '0',
          })),
        },
        '0',
      ),
      await observationOf(snapshotOf(construction, REFERENCE_ARTIFACT.id), '1'),
    ],
  }
}

/** Everything an export of the reference scene needs, with nothing else. */
export async function referenceExport(
  given: {
    construction?: Construction
    definitions?: ReadonlyArray<AnyDefinition>
  } = {},
): Promise<PackageExport> {
  const definitions = given.definitions ?? [MASS_DEFINITION]
  const construction =
    given.construction ?? (await referenceScene({ definitions }))
  return {
    artifact: REFERENCE_ARTIFACT,
    source: REFERENCE_SOURCE,
    sourceIncluded: 'bytes',
    modules: [
      {
        path: 'source/mass.ts',
        text: MASS_MODULE,
        provides: definitions.map((definition) => definition.id),
      },
    ],
    construction,
    definitions,
    entry: { module: 'source/mass.ts' },
    runs: [await referenceRun(construction)],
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
          why: 'Runs the reference scene and its checks.',
          effect: 'inspection-only',
        },
      ],
    },
    continuation:
      '# Continuing this artifact\n\n' +
      '1. Open the package with `openPackage` and the mass definition in `source/mass.ts`.\n' +
      '2. The mass is at (1, 2) metres; `mass.move` is the only way it changes.\n' +
      '3. `runs.json` is history: never recompute it under another definition.\n',
    fixtures: [
      {
        path: 'fixtures/mass-move.json',
        what: 'The reference output of mass.move for the input in its example.',
        operation: MASS_MOVE,
        text: canonicalJson({ position: { x: 1, y: 2 } }),
      },
    ],
    licenses: [{ id: 'MIT', spdx: 'MIT' }],
    provenance: {
      exporter: 'theorem-ui',
      exporterVersion: '0',
      exported: '2026-12-01T00:00:00.000Z',
    },
  }
}
