// SOURCING: none: writing a package (SPEC 10.2, TR-17). Everything durable it
// writes is a record that already exists: the construction's own snapshot
// (`snapshotOf`), its three relationship graphs, the artifact's operation
// descriptors (`Operations.list`), each definition's header and codec, and the
// `RunRef`/`ObservationRef` records a run already carries. What this file adds
// is the layout, the integrity list and the derived declarations — and every
// derived one is DERIVED, so a package cannot claim a capability or a recovery
// mode its own contents do not support.
import { digestBytes } from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  Digest,
  EngineCapability,
} from '@theorem/runtime'
import type { Construction } from '../construction'
import { snapshotOf } from '../durable'
import type { SemanticOperationDescriptor } from '../operations'
import { refuse } from '../refusal'
import type { AnyDefinition } from '../types'
import {
  decodeText,
  encodeText,
  fileRecord,
  guardFiles,
  jsonBytes,
  limitsWith,
} from './files'
import {
  CREDENTIAL_KEYS,
  PACKAGE_DEFINITIONS_SCHEMA,
  PACKAGE_PATHS,
  PACKAGE_RUNS_SCHEMA,
  PACKAGE_SCHEMA,
  PACKAGE_STATE_SCHEMA,
  credentialKeyIn,
} from './schema'
import type {
  ImportedPackage,
  PackageAsset,
  PackageDefinition,
  PackageDependencies,
  PackageFileRecord,
  PackageFiles,
  PackageFixture,
  PackageLicense,
  PackageManifest,
  PackageProvenance,
  PackageRun,
  RecoveryMode,
} from './schema'

/** An authored module the package carries, and the definitions it declares. */
export interface PackageModule {
  /** Its path in the package, under `source/`. */
  path: string
  text: string
  /** The definitions this module declares, by id, so a definition names its own code. */
  provides?: ReadonlyArray<string>
}

/** A fixture's content, as the export writes it. */
export interface ExportedFixture extends PackageFixture {
  text: string
}

/** An asset, with its bytes when they travel. */
export interface ExportedAsset {
  asset: PackageAsset
  bytes?: Uint8Array
}

/** Everything an export needs. Nothing here is a conversation, a session or a credential. */
export interface PackageExport {
  artifact: { id: string; title: string }
  /** The immutable source revision the export is of. */
  source: ArtifactSourceRef
  /** Whether the source's own bytes travel; derived from `modules` when left out. */
  sourceIncluded?: 'bytes' | 'reference-only'
  modules?: ReadonlyArray<PackageModule>
  /** The scene as it stands: its objects, their states and its relationship graphs. */
  construction: Construction
  /** The definitions in use, as their author declares them now. */
  definitions: ReadonlyArray<AnyDefinition>
  /** Where to begin: the module that builds the scene. */
  entry?: { module?: string }
  /** The runs selected for the package, with the observations a reader may rely on. */
  runs?: ReadonlyArray<PackageRun>
  assets?: ReadonlyArray<ExportedAsset>
  dependencies: PackageDependencies
  /** How to run, edit, test, extend, migrate and re-export it. */
  continuation: string
  fixtures?: ReadonlyArray<ExportedFixture>
  licenses?: ReadonlyArray<PackageLicense>
  provenance?: Partial<PackageProvenance>
  /**
   * Extension data: `x-` keys for the manifest and files under `x/`. Both are
   * carried unread, which is what makes a round trip possible for a writer this
   * layer has never heard of.
   */
  extensions?: {
    manifest?: Record<string, unknown>
    files?: ReadonlyMap<string, Uint8Array>
  }
}

const nonEmpty = (value: string, what: string): string => {
  if (typeof value !== 'string' || value.length === 0)
    throw refuse('record-invalid', `${what} is empty.`)
  return value
}

/** What the included runs claim, and what a package may therefore say it claims. */
function capabilitiesOf(
  runs: ReadonlyArray<PackageRun>,
): Array<EngineCapability> {
  const claimed = new Set<EngineCapability>()
  for (const run of runs)
    for (const capability of run.run.engine.capabilities)
      claimed.add(capability)
  return [...claimed].sort()
}

/**
 * How the state in this package can be recovered, from what the package holds:
 * the snapshot always, the log when one travels, and a moment when every
 * observation keeps its state.
 */
function recoveryOf(runs: ReadonlyArray<PackageRun>): Array<RecoveryMode> {
  const recovery: Array<RecoveryMode> = ['snapshot']
  if (runs.some((run) => run.run.engine.kind === 'theorem.construction-log'))
    recovery.push('construction-log')
  if (
    runs.some(
      (run) =>
        run.observations.length > 0 &&
        run.observations.every(
          (observation) => observation.state !== undefined,
        ),
    )
  )
    recovery.push('observation-replay')
  return recovery
}

/** One run as the package writes it, after checking each moment against its own digest. */
async function checkedRun(run: PackageRun): Promise<PackageRun> {
  for (const observation of run.observations) {
    if (observation.state === undefined) continue
    const digest = await digestBytes(encodeText(observation.state))
    if (digest !== observation.ref.stateDigest)
      throw refuse(
        'observation-mismatch',
        `Observation ${observation.ref.index} of ${run.run.id} holds a state that is not the one its digest names.`,
        { runId: run.run.id, index: observation.ref.index },
      )
  }
  return structuredClone(run)
}

/**
 * The reference scene as a package: a directory of files, in the layout
 * `PACKAGE_PATHS` names, whose manifest lists the digest of every other file.
 * A package a reader would refuse is not written: the same path, size and
 * consistency rules apply here as on the way in.
 */
export async function exportPackage(
  given: PackageExport,
): Promise<PackageFiles> {
  const artifact = {
    id: nonEmpty(given.artifact.id, 'The artifact id'),
    title: nonEmpty(given.artifact.title, 'The artifact title'),
  }
  const modules = given.modules ?? []
  const included =
    given.sourceIncluded ?? (modules.length > 0 ? 'bytes' : 'reference-only')
  if (included === 'reference-only' && modules.length > 0)
    throw refuse(
      'record-invalid',
      'A package whose source does not travel cannot hold authored modules.',
    )

  // A definition names the module that declares it, so a reader can reconstruct
  // it. The closure is not copied into JSON: the module is the code.
  const providers = new Map<string, string>()
  for (const module of modules)
    for (const id of module.provides ?? []) providers.set(id, module.path)
  const definitions: Array<PackageDefinition> = given.definitions.map(
    (definition) => {
      const module = providers.get(definition.id)
      if (included === 'bytes' && module === undefined)
        throw refuse(
          'record-invalid',
          `${definition.id} names no module in this package, so a reader could not reconstruct it.`,
        )
      return {
        id: definition.id,
        version: definition.version,
        state: {
          schema: definition.state.schema,
          codec: {
            name: definition.state.codec.name,
            version: definition.state.codec.version,
          },
        },
        operations: [...definition.operations],
        ports: structuredClone([...definition.ports]),
        dependencies: structuredClone(definition.dependencies),
        ...(module !== undefined && { module }),
      }
    },
  )
  const entryModule = nonEmpty(
    given.entry?.module ?? modules[0]?.path ?? '',
    'The entry module',
  )
  const operations = given.construction.operations
    .list()
    .filter((operation) =>
      definitions.some((definition) =>
        definition.operations.includes(operation.name),
      ),
    ) as Array<SemanticOperationDescriptor>

  const runs: Array<PackageRun> = []
  for (const run of given.runs ?? []) runs.push(await checkedRun(run))
  for (const run of runs) {
    const pinned = given.dependencies.engines.some(
      (engine) =>
        engine.kind === run.run.engine.kind &&
        engine.version === run.run.engine.version,
    )
    if (!pinned)
      throw refuse(
        'record-invalid',
        `${run.run.id} executes on ${run.run.engine.kind}@${run.run.engine.version}, which dependencies.engines does not pin.`,
      )
  }

  const files = new Map<string, Uint8Array>()
  for (const module of modules) files.set(module.path, encodeText(module.text))

  const assets: Array<PackageAsset> = []
  for (const { asset, bytes } of given.assets ?? []) {
    if (asset.included) {
      if (!bytes)
        throw refuse(
          'digest-without-bytes',
          `${asset.id} is declared included, but no bytes travel with it: a digest alone is not an offline dependency.`,
          { asset: asset.id },
        )
      const digest = await digestBytes(bytes)
      if (digest !== asset.digest)
        throw refuse(
          'digest-mismatch',
          `${asset.id}'s bytes are ${digest}, not the ${asset.digest} it declares.`,
          { asset: asset.id },
        )
      if (String(bytes.byteLength) !== asset.bytes)
        throw refuse(
          'record-invalid',
          `${asset.id} is ${bytes.byteLength} bytes, not the ${asset.bytes} it declares.`,
          { asset: asset.id },
        )
      if (!asset.path.startsWith(PACKAGE_PATHS.assets))
        throw refuse(
          'record-invalid',
          `${asset.id} is at ${asset.path}; an included asset lives under ${PACKAGE_PATHS.assets}.`,
        )
      files.set(asset.path, bytes)
    } else if (bytes) {
      throw refuse(
        'record-invalid',
        `${asset.id} is declared external and carries bytes: a package either holds an asset or names where it is.`,
      )
    }
    assets.push(structuredClone(asset))
  }

  const fixtures: Array<PackageFixture> = []
  for (const fixture of given.fixtures ?? []) {
    if (!fixture.path.startsWith(PACKAGE_PATHS.fixtures))
      throw refuse(
        'record-invalid',
        `The fixture ${fixture.path} is not under ${PACKAGE_PATHS.fixtures}.`,
      )
    files.set(fixture.path, encodeText(fixture.text))
    fixtures.push({
      path: fixture.path,
      what: fixture.what,
      ...(fixture.operation !== undefined && { operation: fixture.operation }),
    })
  }

  for (const [path, bytes] of given.extensions?.files ?? []) {
    if (!path.startsWith(PACKAGE_PATHS.extensions))
      throw refuse(
        'record-invalid',
        `The extension file ${path} is not under ${PACKAGE_PATHS.extensions}.`,
      )
    files.set(path, bytes)
  }

  files.set(
    PACKAGE_PATHS.definitions,
    jsonBytes({
      schema: PACKAGE_DEFINITIONS_SCHEMA,
      definitions,
      operations,
    }),
  )
  // The package's state is the scene as it is written (`snapshotOf`), and the
  // three graphs where the package's own schema names them. One read, so the two
  // placements cannot disagree.
  const scene = snapshotOf(given.construction, artifact.id)
  files.set(
    PACKAGE_PATHS.state,
    jsonBytes({
      schema: PACKAGE_STATE_SCHEMA,
      construction: scene,
      relationships: {
        containment: scene.relationships?.containment ?? [],
        constraints: scene.relationships?.constraints ?? [],
        connections: scene.relationships?.connections ?? [],
      },
      recovery: recoveryOf(runs),
    }),
  )
  files.set(
    PACKAGE_PATHS.runs,
    jsonBytes({ schema: PACKAGE_RUNS_SCHEMA, runs }),
  )
  files.set(PACKAGE_PATHS.continuation, encodeText(given.continuation))

  const manifest: PackageManifest = {
    schema: PACKAGE_SCHEMA,
    artifact,
    source: {
      ref: structuredClone(given.source),
      included,
      modules: modules.map((module) => module.path),
    },
    entry: {
      module: entryModule,
      operations: [
        ...new Set(definitions.flatMap((definition) => definition.operations)),
      ].sort(),
    },
    capabilities: capabilitiesOf(runs),
    dependencies: structuredClone(given.dependencies),
    provenance: {
      exporter: given.provenance?.exporter ?? 'theorem-ui',
      exporterVersion: given.provenance?.exporterVersion ?? '0',
      exported: given.provenance?.exported ?? new Date().toISOString(),
      ...(given.provenance?.continuedFrom && {
        continuedFrom: given.provenance.continuedFrom,
      }),
    },
    licenses: structuredClone([...(given.licenses ?? [])]),
    assets,
    fixtures,
    continuation: PACKAGE_PATHS.continuation,
    integrity: { algorithm: 'sha256', files: {} },
    ...given.extensions?.manifest,
  }
  files.set(PACKAGE_PATHS.manifest, jsonBytes(manifest))
  return reintegrity(files)
}

/**
 * A package as it was read, written back: every record it holds, every file it
 * carried, and nothing re-derived from a live scene. This is what a migration
 * or an edit of a package's own records saves, and it is why data this layer
 * does not understand survives a round trip.
 */
export async function writePackage(
  pkg: ImportedPackage,
): Promise<PackageFiles> {
  const files = new Map(pkg.files)
  files.set(PACKAGE_PATHS.definitions, jsonBytes(pkg.definitions))
  files.set(PACKAGE_PATHS.state, jsonBytes(pkg.state))
  files.set(
    PACKAGE_PATHS.runs,
    jsonBytes({ schema: PACKAGE_RUNS_SCHEMA, runs: pkg.runs }),
  )
  files.set(PACKAGE_PATHS.continuation, encodeText(pkg.continuation))
  for (const { fixture, bytes } of pkg.fixtures) files.set(fixture.path, bytes)
  for (const { asset, bytes } of pkg.assets)
    if (asset.included && bytes) files.set(asset.path, bytes)
  for (const [path, bytes] of pkg.extensions) files.set(path, bytes)
  files.set(PACKAGE_PATHS.manifest, jsonBytes(pkg.manifest))
  return reintegrity(files)
}

/**
 * The same files with the manifest's integrity list recomputed over them, after
 * the guards a reader would apply. Every writer and every migration ends here,
 * so a package is never written in a form this layer would refuse to read.
 */
export async function reintegrity(files: PackageFiles): Promise<PackageFiles> {
  guardFiles(files, limitsWith())
  const written = new Map(files)
  const listed: Record<string, PackageFileRecord> = {}
  for (const [path, bytes] of written) {
    if (path === PACKAGE_PATHS.manifest) continue
    listed[path] = await fileRecord(bytes)
  }
  const held = written.get(PACKAGE_PATHS.manifest)
  if (!held)
    throw refuse(
      'manifest-absent',
      `A package is a directory with ${PACKAGE_PATHS.manifest} in it.`,
    )
  const parsed = JSON.parse(decodeText(held)) as PackageManifest
  const credential = credentialKeyIn({ ...parsed, integrity: undefined })
  if (credential)
    throw refuse(
      'credential-shaped-key',
      `${credential} in the manifest looks like a credential; no credential, cookie, token or inherited authority travels in a package.`,
      { key: credential, keys: CREDENTIAL_KEYS },
    )
  written.set(
    PACKAGE_PATHS.manifest,
    jsonBytes({ ...parsed, integrity: { algorithm: 'sha256', files: listed } }),
  )
  return written
}

/** The digest that identifies a package: every path and every digest, and nothing else. */
export async function packageDigest(files: PackageFiles): Promise<Digest> {
  const listed: Record<string, string> = {}
  for (const path of [...files.keys()].sort()) {
    const bytes = files.get(path)!
    listed[path] = await digestBytes(bytes)
  }
  return digestBytes(encodeText(JSON.stringify(listed)))
}
