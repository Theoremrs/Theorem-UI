#!/usr/bin/env node
// SOURCING: identity.mjs (lock check), release.mjs (R2 reads, package
// verification); the staging discipline of scripts/semantic-q8/stage.mjs.
//
// Verifies the prebuilt CAD releases and stages them where the app takes them.
// It never compiles: no cargo, no wasm-bindgen.
//
//   node scripts/cad/stage.mjs --deploy
//       The Cloudflare build's preflight (scripts/build-cloudflare.sh). The lock
//       must select a release per unit for exactly these sources; both releases
//       are read whole from the private bucket with the read-only build
//       credential and checked byte for byte against the lock. Missing
//       configuration, credential, object or pin stops the build before
//       Wrangler runs, and the running version stays.
//   node scripts/cad/stage.mjs --from spatial=DIR --from studio=DIR [--candidate | --local]
//       Stage packages built by scripts/cad/package.mjs. --candidate (the
//       qualification lane) requires each package to be built from these exact
//       sources. --local (an explicit local source build) checks only that each
//       package is internally consistent. --selected verifies a retained Actions
//       package against the exact lock entry for credential-free requalification.
//
// Spatial lands at src/spatial-wasm, the app's existing import boundary.
// Studio lands at .studio/v1/<release-id>/, which src/server/cad-studio.ts
// serves on Bun; on Cloudflare the Worker streams it from R2 instead. Both are
// written to a temporary directory and renamed into place, so a failed stage
// never leaves a half-written unit. The receipt of what was staged goes to
// .cad-release.json; vite.config.ts builds the loader against the Studio
// release it names, and refuses a Cloudflare build whose receipt is not the
// deploy preflight's.
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  canonical,
  LOCK_FILE,
  UNIT_NAMES,
  computeIdentity,
  defaultRoot,
  lockProblems,
} from './identity.mjs'
import {
  ReleaseError,
  lockEntry,
  r2Settings,
  r2Store,
  readVerifiedRelease,
  sha256Hex,
  verifyPackage,
} from './release.mjs'

async function readPackage(dir, unitName, declaredUnit) {
  let manifestBytes
  try {
    manifestBytes = await readFile(join(dir, 'manifest.json'))
  } catch (error) {
    throw new ReleaseError('release_missing', `${dir}/manifest.json`, {
      cause: error,
    })
  }
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes))
  const bytes = new Map()
  await verifyPackage(manifest, declaredUnit, unitName, async (name) => {
    const data = await readFile(join(dir, name)).catch(() => null)
    if (data) bytes.set(name, data)
    return data
  })
  return { manifest, manifestBytes, bytes }
}

/** Writes a unit's files into `target` all at once (temporary directory, then rename). */
async function placeUnit(root, target, release) {
  const destination = join(root, target)
  await mkdir(dirname(destination), { recursive: true })
  const scratch = await mkdtemp(`${destination}.staging-`)
  try {
    for (const [name, data] of release.bytes)
      await writeFile(join(scratch, name), data)
    await writeFile(join(scratch, 'manifest.json'), release.manifestBytes)
    await rm(destination, { recursive: true, force: true })
    await rename(scratch, destination)
  } catch (error) {
    await rm(scratch, { recursive: true, force: true })
    throw error
  }
}

export async function stage({
  root = defaultRoot,
  mode,
  from = {},
  env = process.env,
  fetchImpl,
} = {}) {
  const { units, identity } = await computeIdentity(root)
  let lock = null
  if (mode === 'deploy') {
    const problems = await lockProblems(root)
    if (problems.length)
      throw new ReleaseError(
        problems[0].code,
        problems
          .map((p) => `${p.code}${p.unit ? ` [${p.unit}]` : ''}: ${p.message}`)
          .join('; '),
      )
    lock = JSON.parse(await readFile(join(root, LOCK_FILE), 'utf8'))
  }
  if (mode === 'selected') {
    lock = JSON.parse(await readFile(join(root, LOCK_FILE), 'utf8'))
    const problems = (await lockProblems(root)).filter((problem) =>
      !problem.unit || Object.hasOwn(from, problem.unit),
    )
    if (problems.length)
      throw new ReleaseError(problems[0].code, problems[0].message)
  }
  // A failed stage must not leave an earlier receipt for vite.config.ts to trust.
  const receiptPath = join(root, '.cad-release.json')
  const previous =
    mode === 'deploy'
      ? null
      : await readFile(receiptPath, 'utf8').then(JSON.parse, () => null)
  await rm(receiptPath, { force: true })
  const store =
    mode === 'deploy' ? r2Store(r2Settings(env, 'read'), fetchImpl) : null
  // The deploy stages both units; a package stage, the units it is given.
  const names =
    mode === 'deploy' ? UNIT_NAMES : UNIT_NAMES.filter((name) => from[name])
  if (!names.length)
    throw new ReleaseError('release_missing', 'no package given')
  // Every unit verifies before any is placed.
  const releases = []
  for (const name of names) {
    const declaredUnit = units.units[name]
    let release
    if (mode === 'deploy') {
      release = await readVerifiedRelease(
        store,
        name,
        declaredUnit,
        lock.units[name],
      )
    } else {
      release = await readPackage(resolve(from[name]), name, declaredUnit)
      if (mode === 'selected') {
        const entry = lockEntry(release.manifest, release.manifestBytes)
        if (Object.keys(entry).some((field) =>
          canonical(entry[field]) !== canonical(lock.units[name][field]),
        ))
          throw new ReleaseError('manifest_mismatch', `${name} artifact differs from its selected release`)
      }
      if (
        mode === 'candidate' &&
        release.manifest.inputId !== identity[name].inputId
      )
        throw new ReleaseError(
          'candidate_stale',
          `${name} package was built from input ${release.manifest.inputId}; these sources are ${identity[name].inputId}`,
        )
    }
    if (mode === 'candidate' && release.manifest.qualificationId !== identity[name].qualificationId)
      throw new ReleaseError('qualification_mismatch', `${name} package names other qualification inputs`)
    releases.push([name, declaredUnit, release])
  }
  const staged = previous?.mode === mode ? { ...previous.units } : {}
  for (const [name, declaredUnit, release] of releases) {
    const target =
      name === 'studio'
        ? `${declaredUnit.stage}/${release.manifest.releaseId}`
        : declaredUnit.stage
    await placeUnit(root, target, release)
    staged[name] = {
      releaseId: release.manifest.releaseId,
      inputId: release.manifest.inputId,
      manifestSha256: sha256Hex(release.manifestBytes),
      bytes: release.manifest.files.reduce((sum, file) => sum + file.bytes, 0),
      target,
    }
  }
  const receipt = { mode, units: staged, native: lock?.native ?? null }
  await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`)
  return receipt
}

function parse(argv) {
  const from = {}
  let mode
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at]
    if (arg === '--deploy') mode = 'deploy'
    else if (arg === '--candidate') mode = 'candidate'
    else if (arg === '--selected') mode = 'selected'
    else if (arg === '--local') mode = 'local'
    else if (arg === '--from') {
      const [unit, dir] = (argv[++at] ?? '').split('=')
      if (!UNIT_NAMES.includes(unit) || !dir)
        throw new Error(`--from takes <spatial|studio>=<dir>`)
      from[unit] = dir
    } else throw new Error(`unknown argument ${arg}`)
  }
  if (!mode) mode = Object.keys(from).length ? 'candidate' : 'deploy'
  if (mode === 'deploy' && Object.keys(from).length)
    throw new Error(
      '--deploy reads the selected releases from the bucket, not --from',
    )
  return { mode, from }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  stage(parse(process.argv.slice(2))).then(
    (receipt) => {
      for (const [name, unit] of Object.entries(receipt.units))
        console.log(
          `staged ${name} ${unit.releaseId} (${unit.bytes} bytes) -> ${unit.target}`,
        )
    },
    (error) => {
      console.error(`CAD release preflight refused: ${error.message}`)
      process.exit(1)
    },
  )
}
