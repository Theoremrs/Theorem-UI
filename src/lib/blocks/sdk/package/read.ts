// SOURCING: none: reading a package (SPEC 10.3, TR-18). Nothing here runs
// authored code: it reads JSON, hashes bytes and compares what a package
// DECLARES with what it holds, in that order — limits, paths, integrity, schema,
// cross-references, dependency closure — and answers records. `openPackage`
// (`open.ts`) is the only place a codec runs, and only on a package that got
// this far.
//
// Every record is answered AS IT PARSED, not rebuilt field by field, so a field
// this reader has never heard of is still there when the package is written
// back. A malformed one is refused by the field it is missing.
import { digestBytes } from '@theorem/runtime'
import { CONSTRUCTION_SCHEMA } from '../durable'
import { reasonOf, refuse } from '../refusal'
import type { Reason } from '../refusal'
import { fileBytes, fileJson, fileText, guardFiles, limitsWith } from './files'
import { migratePackage, identifyPackage, versionOf } from './migrate'
import type { PackageMigration } from './migrate'
import {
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
  PackageDefinitionsFile,
  PackageFiles,
  PackageFixture,
  PackageLimits,
  PackageManifest,
  PackagePortability,
  PackageRun,
  PackageStateFile,
  PortabilityReason,
  RecoveryMode,
} from './schema'

/** What a reader brings to a package: what it knows, and what it can supply. */
export interface ImportOptions {
  /**
   * What this reader has: `bun`, `rapier3d@0.21.0`, `theorem.compute/python`. Left
   * out, the package's requirements are UNCHECKED rather than assumed missing.
   */
  available?: ReadonlyArray<string>
  /** The version chain it can walk; the built-in one when left out. */
  migrations?: ReadonlyArray<PackageMigration>
  /** Tighter limits than the package's own, when a host wants them. */
  limits?: Partial<PackageLimits>
}

/** What importing a package found. */
export type ImportResult =
  | { status: 'imported'; package: ImportedPackage }
  | { status: 'refused'; reason: Reason }

/** A package read and validated: its records, its bytes, and what it can do alone. */
export async function importPackage(
  files: PackageFiles,
  given: ImportOptions = {},
): Promise<ImportResult> {
  try {
    return { status: 'imported', package: await read(files, given, 0) }
  } catch (error) {
    return { status: 'refused', reason: reasonOf(error) }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

const bad = (where: string, what: string): never => {
  throw refuse('record-invalid', `${where} ${what}.`, { path: where })
}

const expectRecord = (
  value: unknown,
  where: string,
): Record<string, unknown> =>
  isRecord(value) ? value : bad(where, 'is not an object')

const expectText = (value: unknown, where: string): string =>
  isText(value) ? value : bad(where, 'is not a non-empty string')

const expectList = (value: unknown, where: string): Array<unknown> =>
  Array.isArray(value) ? value : bad(where, 'is not a list')

const expectTexts = (value: unknown, where: string): Array<string> =>
  expectList(value, where).map((item, index) =>
    expectText(item, `${where}[${index}]`),
  )

const expectDigest = (value: unknown, where: string): string => {
  const held = expectText(value, where)
  if (!/^sha256:[0-9a-f]{64}$/.test(held)) bad(where, 'is not a sha256 digest')
  return held
}

const expectVersion = (value: unknown, where: string): string => {
  const held = expectText(value, where)
  if (!/^\d+$/.test(held)) bad(where, 'is not a decimal integer version')
  return held
}

/** A manifest's shape, field by field, before anything trusts a field of it. */
function manifestOf(value: unknown): PackageManifest {
  const at = PACKAGE_PATHS.manifest
  const held = expectRecord(value, at)
  const schema = expectText(held.schema, `${at}.schema`)
  if (schema !== PACKAGE_SCHEMA)
    bad(`${at}.schema`, `is ${schema}, not ${PACKAGE_SCHEMA}`)

  const artifact = expectRecord(held.artifact, `${at}.artifact`)
  expectText(artifact.id, `${at}.artifact.id`)
  expectText(artifact.title, `${at}.artifact.title`)

  const source = expectRecord(held.source, `${at}.source`)
  expectRecord(source.ref, `${at}.source.ref`)
  if (source.included !== 'bytes' && source.included !== 'reference-only')
    bad(`${at}.source.included`, 'is neither bytes nor reference-only')
  expectTexts(source.modules, `${at}.source.modules`)

  const entry = expectRecord(held.entry, `${at}.entry`)
  expectText(entry.module, `${at}.entry.module`)
  expectTexts(entry.operations, `${at}.entry.operations`)

  expectTexts(held.capabilities, `${at}.capabilities`)

  const dependencies = expectRecord(held.dependencies, `${at}.dependencies`)
  expectRecord(dependencies.runtimes, `${at}.dependencies.runtimes`)
  for (const [index, engine] of expectList(
    dependencies.engines,
    `${at}.dependencies.engines`,
  ).entries()) {
    const pinned = expectRecord(engine, `${at}.dependencies.engines[${index}]`)
    expectText(pinned.kind, `${at}.dependencies.engines[${index}].kind`)
    expectText(pinned.version, `${at}.dependencies.engines[${index}].version`)
  }
  for (const [index, need] of expectList(
    dependencies.environment,
    `${at}.dependencies.environment`,
  ).entries()) {
    const at2 = `${at}.dependencies.environment[${index}]`
    const required = expectRecord(need, at2)
    expectText(required.id, `${at2}.id`)
    expectText(required.why, `${at2}.why`)
    if (
      required.effect !== 'inspection-only' &&
      required.effect !== 'cannot-run'
    )
      bad(`${at2}.effect`, 'is neither inspection-only nor cannot-run')
  }

  const provenance = expectRecord(held.provenance, `${at}.provenance`)
  expectText(provenance.exporter, `${at}.provenance.exporter`)
  expectText(provenance.exporterVersion, `${at}.provenance.exporterVersion`)
  expectText(provenance.exported, `${at}.provenance.exported`)

  for (const [index, license] of expectList(
    held.licenses,
    `${at}.licenses`,
  ).entries())
    expectText(
      expectRecord(license, `${at}.licenses[${index}]`).id,
      `${at}.licenses[${index}].id`,
    )

  for (const [index, asset] of expectList(
    held.assets,
    `${at}.assets`,
  ).entries())
    assetOf(asset, `${at}.assets[${index}]`)

  for (const [index, fixture] of expectList(
    held.fixtures,
    `${at}.fixtures`,
  ).entries()) {
    const at2 = `${at}.fixtures[${index}]`
    const heldFixture = expectRecord(fixture, at2)
    expectText(heldFixture.path, `${at2}.path`)
    expectText(heldFixture.what, `${at2}.what`)
  }

  expectText(held.continuation, `${at}.continuation`)

  const integrity = expectRecord(held.integrity, `${at}.integrity`)
  if (integrity.algorithm !== 'sha256')
    bad(`${at}.integrity.algorithm`, 'is not sha256')
  const listed = expectRecord(integrity.files, `${at}.integrity.files`)
  for (const [path, record] of Object.entries(listed)) {
    const heldRecord = expectRecord(record, `${at}.integrity.files.${path}`)
    expectDigest(heldRecord.digest, `${at}.integrity.files.${path}.digest`)
    expectVersion(heldRecord.bytes, `${at}.integrity.files.${path}.bytes`)
  }
  return value as PackageManifest
}

function assetOf(value: unknown, where: string): PackageAsset {
  const held = expectRecord(value, where)
  expectText(held.id, `${where}.id`)
  expectText(held.kind, `${where}.kind`)
  expectDigest(held.digest, `${where}.digest`)
  if (held.included === true) {
    expectVersion(held.bytes, `${where}.bytes`)
    expectText(held.path, `${where}.path`)
  } else if (held.included === false) {
    expectText(held.locator, `${where}.locator`)
    expectText(held.portability, `${where}.portability`)
  } else bad(`${where}.included`, 'is neither true nor false')
  return value as PackageAsset
}

function definitionsOf(value: unknown): PackageDefinitionsFile {
  const at = PACKAGE_PATHS.definitions
  const held = expectRecord(value, at)
  if (held.schema !== PACKAGE_DEFINITIONS_SCHEMA)
    bad(`${at}.schema`, `is not ${PACKAGE_DEFINITIONS_SCHEMA}`)
  for (const [index, definition] of expectList(
    held.definitions,
    `${at}.definitions`,
  ).entries()) {
    const where = `${at}.definitions[${index}]`
    const one = expectRecord(definition, where)
    expectText(one.id, `${where}.id`)
    expectText(one.version, `${where}.version`)
    const state = expectRecord(one.state, `${where}.state`)
    expectText(state.schema, `${where}.state.schema`)
    const codec = expectRecord(state.codec, `${where}.state.codec`)
    expectText(codec.name, `${where}.state.codec.name`)
    expectText(codec.version, `${where}.state.codec.version`)
    expectTexts(one.operations, `${where}.operations`)
    expectList(one.ports, `${where}.ports`)
    expectRecord(one.dependencies, `${where}.dependencies`)
    if (one.module !== undefined) expectText(one.module, `${where}.module`)
  }
  for (const [index, operation] of expectList(
    held.operations,
    `${at}.operations`,
  ).entries()) {
    const where = `${at}.operations[${index}]`
    const one = expectRecord(operation, where)
    expectText(one.name, `${where}.name`)
    expectText(one.version, `${where}.version`)
  }
  return value as PackageDefinitionsFile
}

function stateOf(value: unknown): PackageStateFile {
  const at = PACKAGE_PATHS.state
  const held = expectRecord(value, at)
  if (held.schema !== PACKAGE_STATE_SCHEMA)
    bad(`${at}.schema`, `is not ${PACKAGE_STATE_SCHEMA}`)
  const construction = expectRecord(held.construction, `${at}.construction`)
  if (construction.schema !== CONSTRUCTION_SCHEMA)
    bad(`${at}.construction.schema`, `is not ${CONSTRUCTION_SCHEMA}`)
  expectText(construction.artifact, `${at}.construction.artifact`)
  expectVersion(construction.revision, `${at}.construction.revision`)
  for (const [index, object] of expectList(
    construction.objects,
    `${at}.construction.objects`,
  ).entries()) {
    const where = `${at}.construction.objects[${index}]`
    const one = expectRecord(object, where)
    expectText(one.id, `${where}.id`)
    expectText(one.slot, `${where}.slot`)
    expectVersion(one.revision, `${where}.revision`)
    const definition = expectRecord(one.definition, `${where}.definition`)
    expectText(definition.id, `${where}.definition.id`)
    expectText(definition.version, `${where}.definition.version`)
    const state = expectRecord(one.state, `${where}.state`)
    const codec = expectRecord(state.codec, `${where}.state.codec`)
    expectText(codec.name, `${where}.state.codec.name`)
    expectText(codec.version, `${where}.state.codec.version`)
  }
  const relationships = expectRecord(held.relationships, `${at}.relationships`)
  expectList(relationships.containment, `${at}.relationships.containment`)
  expectList(relationships.constraints, `${at}.relationships.constraints`)
  expectList(relationships.connections, `${at}.relationships.connections`)
  // A scene that took identities out carries them, so an import cannot hand one
  // to a new object; each is a whole object at the state it left at.
  if (construction.tombstones !== undefined)
    for (const [index, gone] of expectList(
      construction.tombstones,
      `${at}.construction.tombstones`,
    ).entries()) {
      const where = `${at}.construction.tombstones[${index}]`
      const one = expectRecord(gone, where)
      expectText(one.id, `${where}.id`)
      expectVersion(one.revision, `${where}.revision`)
      expectRecord(one.definition, `${where}.definition`)
      expectRecord(one.state, `${where}.state`)
    }
  const recovery = expectTexts(held.recovery, `${at}.recovery`)
  for (const mode of recovery)
    if (
      mode !== 'snapshot' &&
      mode !== 'construction-log' &&
      mode !== 'observation-replay'
    )
      bad(
        `${at}.recovery`,
        `names ${mode}, which is not a recovery mode this reader knows`,
      )
  return value as PackageStateFile
}

function runsOf(value: unknown): Array<PackageRun> {
  const at = PACKAGE_PATHS.runs
  const held = expectRecord(value, at)
  if (held.schema !== PACKAGE_RUNS_SCHEMA)
    bad(`${at}.schema`, `is not ${PACKAGE_RUNS_SCHEMA}`)
  const runs: Array<PackageRun> = []
  for (const [index, run] of expectList(held.runs, `${at}.runs`).entries()) {
    const where = `${at}.runs[${index}]`
    const one = expectRecord(run, where)
    const ref = expectRecord(one.run, `${where}.run`)
    expectText(ref.id, `${where}.run.id`)
    expectRecord(ref.engine, `${where}.run.engine`)
    expectTexts(ref.domains, `${where}.run.domains`)
    expectList(
      (ref.engine as Record<string, unknown>).capabilities,
      `${where}.run.engine.capabilities`,
    )
    for (const [position, observation] of expectList(
      one.observations,
      `${where}.observations`,
    ).entries()) {
      const at2 = `${where}.observations[${position}]`
      const heldObservation = expectRecord(observation, at2)
      const moment = expectRecord(heldObservation.ref, `${at2}.ref`)
      expectVersion(moment.index, `${at2}.ref.index`)
      expectText(moment.runId, `${at2}.ref.runId`)
      expectDigest(moment.stateDigest, `${at2}.ref.stateDigest`)
      if (heldObservation.state !== undefined)
        expectText(heldObservation.state, `${at2}.state`)
    }
    runs.push(run as PackageRun)
  }
  return runs
}

/** The section a file belongs to, or a refusal: a package is exactly what it declares. */
function sectionOf(path: string): 'source' | 'asset' | 'fixture' | 'extension' {
  if (path.startsWith(PACKAGE_PATHS.source)) return 'source'
  if (path.startsWith(PACKAGE_PATHS.assets)) return 'asset'
  if (path.startsWith(PACKAGE_PATHS.fixtures)) return 'fixture'
  if (path.startsWith(PACKAGE_PATHS.extensions)) return 'extension'
  throw refuse(
    'unknown-file',
    `${path} is not a part of a package this reader knows: its files are the manifest, the records beside it, and files under ${PACKAGE_PATHS.source}, ${PACKAGE_PATHS.assets}, ${PACKAGE_PATHS.fixtures} or ${PACKAGE_PATHS.extensions}.`,
    { path },
  )
}

const KNOWN_FILES: ReadonlyArray<string> = [
  PACKAGE_PATHS.manifest,
  PACKAGE_PATHS.definitions,
  PACKAGE_PATHS.state,
  PACKAGE_PATHS.runs,
  PACKAGE_PATHS.continuation,
]

async function read(
  files: PackageFiles,
  given: ImportOptions,
  depth: number,
): Promise<ImportedPackage> {
  const limits = limitsWith(given.limits)
  guardFiles(files, limits)

  const manifestBytes = files.get(PACKAGE_PATHS.manifest)
  if (!manifestBytes)
    throw refuse(
      'manifest-absent',
      `A package is a directory with ${PACKAGE_PATHS.manifest} in it.`,
      { path: PACKAGE_PATHS.manifest },
    )

  // A version this reader does not know is migrated first, through declared
  // steps, and then read from the beginning again.
  const declared = identifyPackage(files)
  if (!declared)
    throw refuse(
      'record-invalid',
      `${PACKAGE_PATHS.manifest} is not JSON an object, or names no schema.`,
      { path: PACKAGE_PATHS.manifest },
    )
  if (declared.schema !== PACKAGE_SCHEMA) {
    if (depth > 0)
      throw refuse(
        'migration-failed',
        `The package was migrated to ${PACKAGE_SCHEMA} and still is not one.`,
        { schema: declared.schema },
      )
    const migrated = await migratePackage(files, {
      from: versionOf(declared.schema),
      migrations: given.migrations,
    })
    return read(migrated, given, depth + 1)
  }

  const manifest = manifestOf(fileJson(files, PACKAGE_PATHS.manifest))

  // No credential, cookie, token or inherited authority travels in a package.
  const credential = credentialKeyIn(manifest)
  if (credential)
    throw refuse(
      'credential-shaped-key',
      `${credential} in the manifest looks like a credential; a package carries none.`,
      { key: credential },
    )

  // A package is exactly the files it declares: every one listed, every one
  // present, every one the digest it names.
  const listed = manifest.integrity.files
  for (const [path, record] of Object.entries(listed)) {
    const bytes = fileBytes(files, path)
    const digest = await digestBytes(bytes)
    if (digest !== record.digest)
      throw refuse(
        'digest-mismatch',
        `${path} is ${digest}, not the ${record.digest} the package declares.`,
        { path, declared: record.digest, actual: digest },
      )
    if (String(bytes.byteLength) !== record.bytes)
      throw refuse(
        'digest-mismatch',
        `${path} is ${bytes.byteLength} bytes, not the ${record.bytes} the package declares.`,
        { path, declared: record.bytes, actual: bytes.byteLength },
      )
  }
  for (const path of files.keys())
    if (path !== PACKAGE_PATHS.manifest && !(path in listed))
      throw refuse(
        'file-unlisted',
        `${path} is in the package but not in its integrity list; a package is exactly the files it declares.`,
        { path },
      )
  const sections = new Map<
    string,
    'source' | 'asset' | 'fixture' | 'extension'
  >()
  for (const path of Object.keys(listed)) {
    if (KNOWN_FILES.includes(path)) continue
    sections.set(path, sectionOf(path))
  }

  const definitions = definitionsOf(fileJson(files, PACKAGE_PATHS.definitions))
  const state = stateOf(fileJson(files, PACKAGE_PATHS.state))
  const runs = runsOf(fileJson(files, PACKAGE_PATHS.runs))
  const continuation = fileText(files, PACKAGE_PATHS.continuation)

  const extensions = new Map<string, Uint8Array>()
  for (const [path, section] of sections)
    if (section === 'extension') extensions.set(path, fileBytes(files, path))

  // Every object's definition is in the package, and its state was written by
  // that definition's codec. A version may be older (the codec migrates it); a
  // different codec is a state this package cannot be read with at all.
  const byId = new Map<string, PackageDefinition>(
    definitions.definitions.map((definition) => [definition.id, definition]),
  )
  const objectIds = new Set<string>()
  for (const object of state.construction.objects) {
    const definition = byId.get(object.definition.id)
    if (!definition)
      throw refuse(
        'unknown-definition',
        `${object.id} is ${object.definition.id}@${object.definition.version}, which this package does not hold.`,
        { object: object.id, definition: object.definition.id },
      )
    if (object.state.codec.name !== definition.state.codec.name)
      throw refuse(
        'record-invalid',
        `${object.id}'s state was written by ${object.state.codec.name}, not by ${definition.state.codec.name}.`,
        { object: object.id },
      )
    objectIds.add(object.id)
  }

  // Every definition's OWN closure travels with it: a record that declares a
  // definition this package does not hold is refused by name, never resolved to
  // whatever else carries that id — a dependency the import silently invented is
  // a construction the person did not export.
  for (const definition of definitions.definitions)
    for (const need of definition.dependencies.definitions) {
      const held = byId.get(need.id)
      if (!held)
        throw refuse(
          'dependency-missing',
          `${definition.id}@${definition.version} declares ${need.id}@${need.version}, which this package does not hold.`,
          { definition: definition.id, missing: need },
        )
      if (held.version !== need.version)
        throw refuse(
          'dependency-missing',
          `${definition.id}@${definition.version} declares ${need.id}@${need.version}; this package holds it at ${held.version}.`,
          { definition: definition.id, missing: need, held: held.version },
        )
    }

  // A definition names the module that declares it, so a reader can
  // reconstruct it — or the source did not travel, and the package says so.
  for (const definition of definitions.definitions) {
    if (definition.module === undefined) {
      if (manifest.source.included === 'bytes')
        throw refuse(
          'record-invalid',
          `${definition.id} names no module, and this package's source travels.`,
          { definition: definition.id },
        )
      continue
    }
    if (!definition.module.startsWith(PACKAGE_PATHS.source))
      throw refuse(
        'record-invalid',
        `${definition.id}'s module is ${definition.module}; a module lives under ${PACKAGE_PATHS.source}.`,
        { definition: definition.id },
      )
    fileBytes(files, definition.module)
  }
  for (const module of manifest.source.modules)
    if (!module.startsWith(PACKAGE_PATHS.source))
      throw refuse(
        'record-invalid',
        `${module} is not a module: a module lives under ${PACKAGE_PATHS.source}.`,
        { path: module },
      )
  if (manifest.source.included === 'bytes')
    fileBytes(files, manifest.entry.module)

  // The three graphs stay distinct, and each names objects this package holds.
  const namesHeldObject = (id: string, where: string) => {
    if (!objectIds.has(id))
      throw refuse(
        'record-invalid',
        `${where} names ${id}, which this package's snapshot does not hold.`,
        { object: id },
      )
  }
  for (const relationship of state.relationships.containment) {
    namesHeldObject(relationship.parent.id, 'A visual containment')
    namesHeldObject(relationship.child.id, 'A visual containment')
  }
  for (const constraint of state.relationships.constraints)
    for (const object of constraint.between)
      namesHeldObject(object.id, `The constraint ${constraint.id}`)
  for (const connection of state.relationships.connections) {
    namesHeldObject(
      connection.from.object.id,
      `The connection ${connection.id}`,
    )
    namesHeldObject(connection.to.object.id, `The connection ${connection.id}`)
  }

  // The snapshot is of THIS artifact, and its revision is the one it says.
  if (state.construction.artifact !== manifest.artifact.id)
    throw refuse(
      'record-invalid',
      `The state is of ${state.construction.artifact}, not of ${manifest.artifact.id}.`,
      { artifact: manifest.artifact.id },
    )

  // What the manifest claims is what the runs claim: capabilities, engines and
  // operations are projections of the records, never a second authority.
  const claimed = new Set<string>()
  for (const run of runs) {
    for (const capability of run.run.engine.capabilities)
      claimed.add(capability)
    const pinned = manifest.dependencies.engines.some(
      (engine) =>
        engine.kind === run.run.engine.kind &&
        engine.version === run.run.engine.version,
    )
    if (!pinned)
      throw refuse(
        'record-invalid',
        `${run.run.id} executes on ${run.run.engine.kind}@${run.run.engine.version}, which the manifest does not pin.`,
        { run: run.run.id },
      )
  }
  const declaredCapabilities = new Set(manifest.capabilities)
  for (const capability of claimed)
    if (!declaredCapabilities.has(capability as never))
      throw refuse(
        'record-invalid',
        `The runs claim ${capability}, which the manifest does not.`,
        { capability },
      )
  for (const capability of declaredCapabilities)
    if (!claimed.has(capability))
      throw refuse(
        'record-invalid',
        `The manifest claims ${capability}, which no included run claims.`,
        { capability },
      )

  const offered = new Set(
    definitions.definitions.flatMap((definition) => definition.operations),
  )
  for (const operation of manifest.entry.operations)
    if (!offered.has(operation))
      throw refuse(
        'record-invalid',
        `The entry names ${operation}, which no definition in this package offers.`,
        { operation },
      )

  // A declared recovery mode must have its material: a mode is a claim.
  const recovery = new Set<RecoveryMode>(state.recovery)
  if (
    recovery.has('construction-log') &&
    !runs.some((run) => run.run.engine.kind === 'theorem.construction-log')
  )
    throw refuse(
      'record-invalid',
      'The package declares a construction log it does not carry.',
      { recovery: 'construction-log' },
    )
  if (
    recovery.has('observation-replay') &&
    !runs.some(
      (run) =>
        run.observations.length > 0 &&
        run.observations.every(
          (observation) => observation.state !== undefined,
        ),
    )
  )
    throw refuse(
      'record-invalid',
      'The package declares an observation replay, but no run keeps the state of every observation.',
      { recovery: 'observation-replay' },
    )

  // Each moment is the one its own digest names, and the run's.
  for (const run of runs)
    for (const observation of run.observations) {
      if (observation.ref.runId !== run.run.id)
        throw refuse(
          'record-invalid',
          `Observation ${observation.ref.index} says it is of ${observation.ref.runId}, not of ${run.run.id}.`,
          { run: run.run.id },
        )
      if (observation.state === undefined) continue
      const digest = await digestBytes(
        new TextEncoder().encode(observation.state),
      )
      if (digest !== observation.ref.stateDigest)
        throw refuse(
          'observation-mismatch',
          `Observation ${observation.ref.index} of ${run.run.id} holds a state that is not the one its digest names.`,
          { run: run.run.id, index: observation.ref.index },
        )
    }

  // Assets: the bytes travel and hash to what they claim, or the package names
  // where they are and what that costs. A digest with no bytes is never included.
  const assets: Array<{ asset: PackageAsset; bytes?: Uint8Array }> = []
  const referencedAssets = new Set<string>()
  for (const asset of manifest.assets) {
    if (asset.included) {
      if (!asset.path.startsWith(PACKAGE_PATHS.assets))
        throw refuse(
          'record-invalid',
          `${asset.id} is at ${asset.path}; an included asset lives under ${PACKAGE_PATHS.assets}.`,
          { asset: asset.id },
        )
      const bytes = fileBytes(files, asset.path)
      const digest = await digestBytes(bytes)
      if (digest !== asset.digest)
        throw refuse(
          'digest-mismatch',
          `${asset.id} is ${digest}, not the ${asset.digest} the package declares.`,
          { asset: asset.id },
        )
      referencedAssets.add(asset.path)
      assets.push({ asset, bytes })
    } else assets.push({ asset })
  }
  for (const [path, section] of sections)
    if (section === 'asset' && !referencedAssets.has(path))
      throw refuse(
        'file-unlisted',
        `${path} is an asset no record names; a package is exactly what it declares.`,
        { path },
      )

  const fixtures: Array<{ fixture: PackageFixture; bytes: Uint8Array }> = []
  for (const fixture of manifest.fixtures) {
    if (!fixture.path.startsWith(PACKAGE_PATHS.fixtures))
      throw refuse(
        'record-invalid',
        `The fixture ${fixture.path} is not under ${PACKAGE_PATHS.fixtures}.`,
        { path: fixture.path },
      )
    fixtures.push({ fixture, bytes: fileBytes(files, fixture.path) })
  }
  const fixturePaths = new Set(manifest.fixtures.map((fixture) => fixture.path))
  for (const [path, section] of sections)
    if (section === 'fixture' && !fixturePaths.has(path))
      throw refuse(
        'file-unlisted',
        `${path} is a fixture no record names; a package is exactly what it declares.`,
        { path },
      )

  const portability = portabilityOf(manifest, assets, runs, given.available)
  const missing = given.available
    ? manifest.dependencies.environment.filter(
        (need) => !given.available!.includes(need.id),
      )
    : []

  return {
    manifest,
    definitions,
    state,
    runs,
    continuation,
    fixtures,
    assets,
    extensions,
    portability,
    missing,
    files,
  }
}

/**
 * Whether a package is enough on its own, and every reason it is not. An
 * external asset is inspection-only; source that did not travel cannot run;
 * a missing requirement is whatever its own declaration says it costs.
 */
function portabilityOf(
  manifest: PackageManifest,
  assets: ReadonlyArray<{ asset: PackageAsset; bytes?: Uint8Array }>,
  runs: ReadonlyArray<PackageRun>,
  available: ReadonlyArray<string> | undefined,
): PackagePortability {
  const reasons: Array<PortabilityReason> = []
  if (manifest.source.included === 'reference-only')
    reasons.push({
      code: 'source-reference-only',
      what: manifest.artifact.id,
      effect: 'cannot-run',
    })
  for (const { asset } of assets)
    if (!asset.included)
      reasons.push({
        code: 'external-asset',
        what: asset.id,
        effect: 'inspection-only',
      })
  if (available)
    for (const need of manifest.dependencies.environment)
      if (!available.includes(need.id))
        reasons.push({
          code: 'requirement-missing',
          what: need.id,
          effect: need.effect,
        })
  for (const run of runs)
    if (run.observations.some((observation) => observation.state === undefined))
      reasons.push({
        code: 'observation-without-state',
        what: run.run.id,
        effect: 'inspection-only',
      })
  return { offline: reasons.length === 0, reasons }
}
