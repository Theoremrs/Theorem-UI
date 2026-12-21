#!/usr/bin/env node
// SOURCING: node:crypto and git's own file listing; the pinned-table pattern of
// scripts/semantic-q8/stage.mjs. Hand-rolled: only the canonical form below.
//
// The build identity of each prebuilt CAD unit (vendor/cad/units.json) and the
// check of the committed selection (vendor/cad/releases.lock.json) against it.
//
//   node scripts/cad/identity.mjs [--root DIR] [--json] [--check-lock]
//                                 [--allow-pending] [--unit spatial|studio]
//
// A unit's input ID is SHA-256 over the canonical JSON of everything that can
// change its compiled bytes: its declared section (toolchain, wasm-bindgen,
// target, profile, outputs, ABI), the shared builder section, the CADrs
// revision it builds against, and the path, size and SHA-256 of every input
// file. Test-only inputs are digested separately (qualificationId): they decide
// whether a release is qualified, not what it contains. Nothing outside a
// unit's own declaration reaches its ID, so a UI-only edit changes neither ID
// and a spatial-only edit leaves Studio's alone.
//
// --root lets the trusted publisher read a candidate checkout as data without
// running anything from it. Nothing here touches the network or a credential.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const UNITS_FILE = 'vendor/cad/units.json'
export const LOCK_FILE = 'vendor/cad/releases.lock.json'
export const LOCK_SCHEMA = 'theorem-ui.cad-releases-lock/1'
export const INPUT_SCHEMA = 'theorem-ui.cad-input/1'
export const RELEASE_SCHEMA = 'theorem-ui.cad-release/1'
export const UNIT_NAMES = ['spatial', 'studio']
/** A release ID: 32 lowercase hex characters, nothing else. */
export const RELEASE_ID = /^[0-9a-f]{32}$/
export const SHA256 = /^[0-9a-f]{64}$/

const here = dirname(fileURLToPath(import.meta.url))
export const defaultRoot = resolve(here, '../..')

/** JSON with object keys sorted at every depth and no insignificant whitespace. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  if (typeof value === 'number' && !Number.isFinite(value))
    throw new Error(`canonical: non-finite number ${value}`)
  return JSON.stringify(value)
}

export const sha256Hex = (bytes) =>
  createHash('sha256').update(bytes).digest('hex')

export class IdentityError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`)
    this.code = code
  }
}

export async function readUnits(root = defaultRoot) {
  const units = JSON.parse(await readFile(join(root, UNITS_FILE), 'utf8'))
  if (units.schema !== 'theorem-ui.cad-units/1')
    throw new IdentityError('units_schema', `unexpected ${units.schema}`)
  for (const name of UNIT_NAMES)
    if (!units.units?.[name])
      throw new IdentityError('units_missing', `${UNITS_FILE} has no ${name}`)
  return units
}

/** Preserve Git and toolchain settings while keeping R2 credentials in Node. */
export function cadSubprocessEnv() {
  const env = { ...process.env }
  for (const role of ['READ', 'PUBLISH']) {
    delete env[`THEOREM_CAD_R2_${role}_ACCESS_KEY_ID`]
    delete env[`THEOREM_CAD_R2_${role}_SECRET_ACCESS_KEY`]
  }
  return env
}

/** Tracked and untracked-but-not-ignored files under the given globs. */
function listFiles(root, patterns) {
  if (patterns.length === 0) return []
  const out = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...patterns.map((pattern) => `:(glob)${pattern}`),
    ],
    {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: cadSubprocessEnv(),
    },
  )
  return [...new Set(out.split('\0').filter(Boolean))].sort()
}

async function fileEntries(root, patterns) {
  const entries = []
  for (const path of listFiles(root, patterns)) {
    const full = join(root, path)
    const info = await stat(full).catch(() => null)
    // A tracked file deleted in the working tree is not an input any more.
    if (!info?.isFile()) continue
    const bytes = await readFile(full)
    entries.push({ path, bytes: bytes.length, sha256: sha256Hex(bytes) })
  }
  for (const pattern of patterns)
    if (
      !pattern.includes('*') &&
      !entries.some((entry) => entry.path === pattern)
    )
      throw new IdentityError('input_missing', `${pattern} does not exist`)
  return entries
}

/** The single CADrs revision every cadrs dependency of spatial/Cargo.toml names. */
export async function cadrsRevision(root, from = 'spatial/Cargo.toml') {
  const text = await readFile(join(root, from), 'utf8')
  const revs = new Set(
    [...text.matchAll(/^cadrs_\w+\s*=\s*\{[^}]*rev\s*=\s*"([0-9a-f]+)"/gm)].map(
      (match) => match[1],
    ),
  )
  if (revs.size !== 1)
    throw new IdentityError(
      'upstream_pin',
      `${from} must pin every cadrs crate to one revision (found ${[...revs].join(', ') || 'none'})`,
    )
  const [rev] = revs
  if (!/^[0-9a-f]{40}$/.test(rev))
    throw new IdentityError('upstream_pin', `${rev} is not a full commit`)
  return rev
}

/** The version of `name` a Cargo.lock resolves, which must be exactly one. */
export async function lockedVersion(root, lockPath, name) {
  const text = await readFile(join(root, lockPath), 'utf8')
  const versions = [
    ...text.matchAll(
      new RegExp(
        `\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`,
        'g',
      ),
    ),
  ].map((match) => match[1])
  if (versions.length !== 1)
    throw new IdentityError(
      'lock_resolution',
      `${lockPath} resolves ${name} ${versions.length} times`,
    )
  return versions[0]
}

/**
 * Declarations that the sources can contradict are checked against them, so a
 * declaration can never describe a build other than the one that runs.
 */
async function checkDeclarations(root, units) {
  const spatial = units.units.spatial
  const studio = units.units.studio
  const channel = /^channel\s*=\s*"([^"]+)"/m.exec(
    await readFile(join(root, 'spatial/rust-toolchain.toml'), 'utf8'),
  )?.[1]
  if (channel !== spatial.toolchain)
    throw new IdentityError(
      'declaration_mismatch',
      `spatial toolchain is ${channel}, ${UNITS_FILE} declares ${spatial.toolchain}`,
    )
  for (const [name, unit, lock] of [
    ['spatial', spatial, 'spatial/Cargo.lock'],
    ['studio', studio, 'studio/Cargo.lock'],
  ]) {
    const bindgen = await lockedVersion(root, lock, 'wasm-bindgen')
    if (bindgen !== unit.wasmBindgen)
      throw new IdentityError(
        'declaration_mismatch',
        `${name} resolves wasm-bindgen ${bindgen}, ${UNITS_FILE} declares ${unit.wasmBindgen}`,
      )
  }
}

/** The input manifest of one unit: the exact thing its ID is the digest of. */
export async function unitInput(root, units, name) {
  const unit = units.units[name]
  const { qualification, ...declaration } = unit
  const input = {
    schema: INPUT_SCHEMA,
    unit: name,
    declaration,
    builder: units.builder,
    files: await fileEntries(root, unit.inputs),
  }
  if (unit.upstream)
    input.upstream = {
      repository: unit.upstream.repository,
      rev: await cadrsRevision(root, unit.upstream.revFrom),
    }
  return input
}

/** Every unit's input ID, qualification digest, and the manifest behind it. */
export async function computeIdentity(root = defaultRoot) {
  const units = await readUnits(root)
  await checkDeclarations(root, units)
  const result = {}
  for (const name of UNIT_NAMES) {
    const input = await unitInput(root, units, name)
    const qualificationFiles = await fileEntries(
      root,
      units.units[name].qualification ?? [],
    )
    result[name] = {
      inputId: sha256Hex(canonical(input)),
      qualificationId: sha256Hex(canonical(qualificationFiles)),
      input,
    }
  }
  return { units, identity: result }
}

/** The release ID a package's files and input ID determine. */
export function releaseIdOf(unit, inputId, files) {
  const table = files
    .map(({ name, sha256, bytes }) => ({ name, sha256, bytes }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  return sha256Hex(canonical({ unit, inputId, files: table })).slice(0, 32)
}

/** The SDK version package.json resolves the native patch contract through. */
export async function sdkVersion(root = defaultRoot) {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const spec = pkg.dependencies?.['@theoremharness/sdk'] ?? ''
  const version = /theoremharness-sdk-(.+)\.tgz$/.exec(spec)?.[1] ?? spec
  if (!version)
    throw new IdentityError(
      'native_contract',
      'package.json names no @theoremharness/sdk',
    )
  return version
}

/**
 * Problems with the committed selection, as `{code, unit?, message}`. Empty
 * means the lock selects one verified release per unit for exactly these
 * inputs. `allowPending` tolerates a unit whose release is not chosen yet (the
 * qualification lane), never a stale input ID.
 */
export async function lockProblems(
  root = defaultRoot,
  { allowPending = false } = {},
) {
  const { units, identity } = await computeIdentity(root)
  let lock
  try {
    lock = JSON.parse(await readFile(join(root, LOCK_FILE), 'utf8'))
  } catch (error) {
    return [{ code: 'lock_missing', message: `${LOCK_FILE}: ${error.message}` }]
  }
  const problems = []
  const add = (code, unit, message) => problems.push({ code, unit, message })
  if (lock.schema !== LOCK_SCHEMA)
    add('lock_schema', undefined, `unexpected ${lock.schema}`)
  const sdk = await sdkVersion(root)
  if (lock.native?.operation !== 'patch' || lock.native?.sdk !== sdk)
    add(
      'native_contract_mismatch',
      undefined,
      `lock pins ${lock.native?.operation} via SDK ${lock.native?.sdk}; package.json resolves ${sdk}`,
    )
  for (const name of UNIT_NAMES) {
    const entry = lock.units?.[name]
    const unit = units.units[name]
    if (!entry) {
      add('lock_missing', name, 'no entry')
      continue
    }
    if (entry.inputId !== identity[name].inputId)
      add(
        'lock_stale',
        name,
        `lock input ${entry.inputId} but sources compute ${identity[name].inputId}`,
      )
    if (entry.abi !== unit.abi)
      add('abi_mismatch', name, `lock ABI ${entry.abi}, declared ${unit.abi}`)
    if (entry.releaseId === null || entry.releaseId === undefined) {
      if (!allowPending)
        add('release_not_selected', name, 'no release is selected')
      continue
    }
    if (!RELEASE_ID.test(entry.releaseId))
      add('release_id_grammar', name, `${entry.releaseId}`)
    if (!SHA256.test(entry.manifestSha256 ?? ''))
      add('manifest_digest', name, 'manifestSha256 is not a SHA-256')
    const names = (entry.files ?? []).map((file) => file.name).sort()
    const declared = unit.outputs.map((output) => output.name).sort()
    if (canonical(names) !== canonical(declared))
      add(
        'file_allowlist',
        name,
        `lock files ${names} differ from declared ${declared}`,
      )
    for (const file of entry.files ?? [])
      if (
        !SHA256.test(file.sha256) ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes <= 0
      )
        add('file_pin', name, `${file.name} has no valid digest or size`)
    if (
      RELEASE_ID.test(entry.releaseId ?? '') &&
      releaseIdOf(name, entry.inputId, entry.files ?? []) !== entry.releaseId
    )
      add(
        'release_id_mismatch',
        name,
        'release ID does not follow from its input and files',
      )
  }
  return problems
}

async function main(argv) {
  const flag = (name) => argv.includes(name)
  const option = (name) => {
    const at = argv.indexOf(name)
    return at === -1 ? undefined : argv[at + 1]
  }
  const root = resolve(option('--root') ?? defaultRoot)
  if (flag('--check-lock')) {
    const problems = await lockProblems(root, {
      allowPending: flag('--allow-pending'),
    })
    for (const problem of problems)
      console.error(
        `${problem.code}${problem.unit ? ` [${problem.unit}]` : ''}: ${problem.message}`,
      )
    if (problems.length) process.exit(1)
    console.log(`${LOCK_FILE} selects the CAD releases these sources build`)
    return
  }
  const { identity } = await computeIdentity(root)
  const only = option('--unit')
  const names = only ? [only] : UNIT_NAMES
  if (flag('--json')) {
    const out = Object.fromEntries(
      names.map((name) => [
        name,
        flag('--manifest')
          ? identity[name]
          : {
              inputId: identity[name].inputId,
              qualificationId: identity[name].qualificationId,
            },
      ]),
    )
    console.log(JSON.stringify(out, null, 2))
    return
  }
  for (const name of names) console.log(`${name} ${identity[name].inputId}`)
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
