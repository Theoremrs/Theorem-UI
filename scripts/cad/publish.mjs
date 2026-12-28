#!/usr/bin/env node
// SOURCING: release.mjs (R2 conditional writes, package verification) and
// identity.mjs (input IDs of the trusted checkout). Hand-rolled: the order of
// writes, which is the publication protocol.
//
// The trusted publisher. It runs from a reviewed checkout of the default branch
// (.github/workflows/cad-publish.yml) and treats a candidate package as data: it
// reads and hashes files, and never executes the candidate's scripts or
// binaries while holding the publication credential.
//
//   node scripts/cad/publish.mjs <spatial|studio> <package-dir> --commit SHA
//        [--repository OWNER/NAME] [--write-lock]
//
// Order, so no reader ever resolves a partial release:
//   1. The package verifies against the trusted unit declaration, was built from
//      exactly these sources (input and qualification IDs) and names the
//      reviewed commit and repository as its provenance.
//   2. If the input is already mapped to a release, that release is kept: the
//      same release is an idempotent success, a different one is a conflict
//      (a later rebuild never replaces a published release).
//   3. Each file is created only if its key is free (If-None-Match: *). A key
//      that exists is accepted only when its bytes are identical.
//   4. Each file is read back whole and checked against the manifest.
//   5. The manifest is created last; the release now exists.
//   6. The whole release is read back through the deploy path's own check.
//   7. The input -> release mapping is created conditionally; losing that race
//      to an identical release is success, to a different one a conflict.
// A failure at any step leaves at most unreferenced release-scoped objects that
// no manifest names and no lock can select.
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  INPUT_SCHEMA,
  LOCK_FILE,
  LOCK_SCHEMA,
  UNIT_NAMES,
  canonical,
  computeIdentity,
  defaultRoot,
  sdkVersion,
  verifyBuildTools,
} from './identity.mjs'
import {
  ReleaseError,
  checkObjectMetadata,
  inputKey,
  lockEntry,
  md5Hex,
  r2Settings,
  r2Store,
  readVerifiedRelease,
  releaseKey,
  sha256Hex,
  verifyPackage,
} from './release.mjs'

const MAPPING_SCHEMA = 'theorem-ui.cad-input-release/1'
const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes))

export async function createOrMatch(store, key, bytes, meta) {
  const outcome = await store.putIfAbsent(key, bytes, meta)
  if (outcome === 'created') return 'created'
  const existing = await store.get(key)
  if (!existing || sha256Hex(existing.bytes) !== meta.sha256)
    throw new ReleaseError(
      'release_conflict',
      `${key} already holds other bytes`,
    )
  return 'exists'
}

export function releaseMapping(unit, entry) {
  return new TextEncoder().encode(
    `${JSON.stringify(
      {
        schema: MAPPING_SCHEMA,
        inputSchema: INPUT_SCHEMA,
        unit,
        inputId: entry.inputId,
        releaseId: entry.releaseId,
        manifestSha256: entry.manifestSha256,
      },
      null,
      2,
    )}\n`,
  )
}

export async function verifyQualificationApproval(root, unit, approvedId) {
  if (!UNIT_NAMES.includes(unit) || !/^[0-9a-f]{64}$/.test(approvedId ?? ''))
    throw new ReleaseError('qualification_approval', 'a reviewed unit and qualification ID are required')
  const recipePath = join(defaultRoot, 'scripts/cad/approved-recipe.json')
  const recipe = JSON.parse(await readFile(recipePath, 'utf8'))
  for (const [file, digest] of Object.entries(recipe)) {
    const bytes = await readFile(join(root, file)).catch(() => null)
    if (!bytes || sha256Hex(bytes) !== digest)
      throw new ReleaseError('recipe_unapproved', `${file} differs from the trusted recipe`)
  }
  const result = await computeIdentity(root)
  if (result.identity[unit].qualificationId !== approvedId)
    throw new ReleaseError('qualification_approval', `${unit} sources differ from the reviewed qualification ID`)
  return result
}

export async function publish({
  root = defaultRoot,
  unit,
  packageDir,
  commit,
  repository,
  runId,
  runAttempt,
  approvedQualificationId,
  env = process.env,
  fetchImpl,
  stagingStore,
  log = () => {},
}) {
  if (!UNIT_NAMES.includes(unit))
    throw new ReleaseError('unknown_unit', `${unit}`)
  if (!/^[0-9a-f]{40}$/.test(commit ?? ''))
    throw new ReleaseError(
      'provenance',
      '--commit must be the reviewed 40-hex commit',
    )
  const { units, identity } = runId || approvedQualificationId !== undefined
    ? await verifyQualificationApproval(root, unit, approvedQualificationId)
    : await computeIdentity(root)
  const declaredUnit = units.units[unit]

  // 1. The candidate, as data.
  const manifestBytes = await readFile(join(packageDir, 'manifest.json')).catch(
    (error) => {
      throw new ReleaseError('release_missing', `${packageDir}/manifest.json`, {
        cause: error,
      })
    },
  )
  const manifest = decode(manifestBytes)
  const bytes = new Map()
  await verifyPackage(manifest, declaredUnit, unit, async (name) => {
    const data = await readFile(join(packageDir, name)).catch(() => null)
    if (data) bytes.set(name, data)
    return data
  })
  if (manifest.inputId !== identity[unit].inputId)
    throw new ReleaseError(
      'candidate_stale',
      `${unit} was built from input ${manifest.inputId}; the reviewed sources are ${identity[unit].inputId}`,
    )
  if (canonical(manifest.upstream) !== canonical(identity[unit].input.upstream ?? null))
    throw new ReleaseError('upstream_mismatch', `${unit} candidate pins a different upstream`)
  if (manifest.qualificationId !== identity[unit].qualificationId)
    throw new ReleaseError(
      'qualification_mismatch',
      `${unit} was qualified against other tests`,
    )
  if (manifest.provenance?.commit !== commit)
    throw new ReleaseError(
      'provenance',
      `${unit} was built at ${manifest.provenance?.commit}, not the reviewed ${commit}`,
    )
  if (repository && manifest.provenance?.repository !== repository)
    throw new ReleaseError(
      'provenance',
      `${unit} was built in ${manifest.provenance?.repository}`,
    )

  if (runId && (
    manifest.provenance?.run?.id !== runId ||
    manifest.provenance.run.attempt !== runAttempt ||
    manifest.provenance.run.workflow !== 'CAD WebAssembly'
  ))
    throw new ReleaseError('provenance', `${unit} package names another workflow run or attempt`)

  if (runId) verifyBuildTools(units, unit, manifest.provenance?.builder, identity[unit].input)

  const store = stagingStore ?? r2Store(r2Settings(env, 'publish'), fetchImpl)
  const expected = lockEntry(manifest, manifestBytes)

  // 2. One release per input.
  const mappingKey = inputKey(unit, manifest.inputId)
  const mapped = await store.get(mappingKey)
  if (mapped) {
    const mapping = decode(mapped.bytes)
    if (mapping.releaseId !== manifest.releaseId)
      throw new ReleaseError(
        'input_published',
        `${unit} input ${manifest.inputId} is already released as ${mapping.releaseId}; select that release`,
      )
    await readVerifiedRelease(store, unit, declaredUnit, expected)
    log(`${unit} ${manifest.releaseId} is already published`)
    return { entry: expected, outcome: 'exists' }
  }

  // 3-4. Release-scoped files, each created once and read back whole.
  for (const file of manifest.files) {
    const key = releaseKey(unit, manifest.releaseId, file.name)
    const outcome = await createOrMatch(store, key, bytes.get(file.name), file)
    const object = await store.get(key)
    if (
      !object ||
      sha256Hex(object.bytes) !== file.sha256 ||
      object.bytes.length !== file.bytes
    )
      throw new ReleaseError(
        'readback_mismatch',
        `${key} did not read back as written`,
      )
    checkObjectMetadata(object.headers, file, key)
    log(`${outcome} ${key}`)
  }

  // 5. The manifest last.
  const manifestKey = releaseKey(unit, manifest.releaseId, 'manifest.json')
  await createOrMatch(store, manifestKey, manifestBytes, {
    type: 'application/json',
    sha256: expected.manifestSha256,
    md5: md5Hex(manifestBytes),
  })

  // 6. Exactly what a deployment will read.
  await readVerifiedRelease(store, unit, declaredUnit, expected)

  // 7. The input now resolves to this release.
  const mapping = releaseMapping(unit, expected)
  const outcome = await store.putIfAbsent(mappingKey, mapping, {
    type: 'application/json',
    sha256: sha256Hex(mapping),
    md5: md5Hex(mapping),
  })
  if (outcome === 'exists') {
    const winner = await store.get(mappingKey)
    if (!winner || decode(winner.bytes).releaseId !== manifest.releaseId)
      throw new ReleaseError(
        'input_published',
        `${unit} input ${manifest.inputId} was released concurrently as another release`,
      )
  }
  log(`published ${unit} ${manifest.releaseId}`)
  return { entry: expected, outcome: 'created' }
}

/** Writes `entry` into the committed lock for `unit`, keeping the other unit. */
export async function writeLockEntry(root, unit, entry) {
  const path = join(root, LOCK_FILE)
  const lock = JSON.parse(await readFile(path, 'utf8'))
  if (lock.schema !== LOCK_SCHEMA)
    throw new ReleaseError('lock_schema', `${lock.schema}`)
  lock.units[unit] = entry
  lock.native = { operation: 'patch', sdk: await sdkVersion(root) }
  await writeFile(path, `${JSON.stringify(lock, null, 2)}\n`)
}

function parse(argv) {
  const [unit, packageDir, ...rest] = argv
  const option = (name) => {
    const at = rest.indexOf(name)
    return at === -1 ? undefined : rest[at + 1]
  }
  return {
    unit,
    packageDir: packageDir && resolve(packageDir),
    commit: option('--commit'),
    repository: option('--repository'),
    runId: option('--run-id'),
    runAttempt: option('--run-attempt'),
    approvedQualificationId: option('--approved-qualification-id'),
    root: resolve(option('--root') ?? defaultRoot),
    writeLock: rest.includes('--write-lock'),
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = parse(process.argv.slice(2))
  publish({ ...args, log: console.log }).then(
    async ({ entry }) => {
      if (args.writeLock) await writeLockEntry(args.root, args.unit, entry)
      console.log(JSON.stringify({ [args.unit]: entry }, null, 2))
    },
    (error) => {
      console.error(`CAD publication refused: ${error.message}`)
      process.exit(1)
    },
  )
}
