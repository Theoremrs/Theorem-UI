#!/usr/bin/env node
// SOURCING: identity.mjs for the input ID; node:crypto for the file digests.
//
// Turns one unit's build output into a release candidate: checks the directory
// holds exactly the declared outputs, then writes manifest.json beside them.
//
//   node scripts/cad/package.mjs <spatial|studio> <dir> [--root DIR]
//
// The manifest is the release: its file table (name, type, bytes, SHA-256,
// MD5), the input ID and qualification digest it was built from, and the
// provenance of the run that built it (commit, run, toolchain fingerprint). The
// release ID follows from the unit, input ID and file table (identity.mjs
// releaseIdOf), so the same input with different bytes is a different release
// and never replaces one already published.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  RELEASE_SCHEMA,
  UNIT_NAMES,
  cadSubprocessEnv,
  computeIdentity,
  defaultRoot,
  releaseIdOf,
} from './identity.mjs'

const digest = (algorithm, bytes) =>
  createHash(algorithm).update(bytes).digest('hex')

function fingerprint(unit) {
  const run = (command, args) => {
    try {
      return execFileSync(command, args, {
        encoding: 'utf8',
        env: cadSubprocessEnv(),
      })
        .trim()
        .split('\n')[0]
    } catch {
      return null
    }
  }
  const bindgen =
    (unit === 'studio'
      ? process.env.CADRS_WASM_BINDGEN
      : process.env.SPATIAL_WASM_BINDGEN) || 'wasm-bindgen'
  return {
    os: process.env.ImageOS ?? process.platform,
    image: process.env.ImageVersion ?? null,
    rustc: process.env.THEOREM_CAD_RUSTC ?? null,
    wasmBindgen: run(bindgen, ['--version']),
    clang: run(process.env.CC_wasm32_unknown_unknown || 'clang', ['--version']),
  }
}

export async function packageUnit(unit, dir, root = defaultRoot) {
  if (!UNIT_NAMES.includes(unit)) throw new Error(`unknown unit ${unit}`)
  const { units, identity } = await computeIdentity(root)
  const declared = units.units[unit]
  const present = (await readdir(dir))
    .filter((name) => name !== 'manifest.json')
    .sort()
  const expected = declared.outputs.map((output) => output.name).sort()
  if (present.join('\n') !== expected.join('\n'))
    throw new Error(
      `output_set: ${dir} holds [${present}] but ${unit} declares [${expected}]`,
    )
  const files = []
  for (const output of declared.outputs) {
    const bytes = await readFile(join(dir, output.name))
    if (bytes.length === 0) throw new Error(`output_empty: ${output.name}`)
    files.push({
      name: output.name,
      type: output.type,
      bytes: bytes.length,
      sha256: digest('sha256', bytes),
      md5: digest('md5', bytes),
    })
  }
  const { inputId, qualificationId, input } = identity[unit]
  const manifest = {
    schema: RELEASE_SCHEMA,
    unit,
    releaseId: releaseIdOf(unit, inputId, files),
    inputId,
    qualificationId,
    abi: declared.abi,
    declaration: {
      toolchain: declared.toolchain,
      wasmBindgen: declared.wasmBindgen,
      target: declared.target,
      profile: declared.profile,
    },
    upstream: input.upstream ?? null,
    files,
    provenance: {
      repository: process.env.GITHUB_REPOSITORY ?? null,
      // The commit that was checked out and built. On a pull request
      // GITHUB_SHA is GitHub's synthetic merge commit, not the reviewed head
      // the publisher checks, so CI passes the checkout's HEAD here.
      commit: process.env.THEOREM_CAD_COMMIT ?? process.env.GITHUB_SHA ?? null,
      run: process.env.GITHUB_RUN_ID
        ? {
            id: process.env.GITHUB_RUN_ID,
            attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
            workflow: process.env.GITHUB_WORKFLOW ?? null,
          }
        : null,
      builder: fingerprint(unit),
    },
  }
  await writeFile(
    join(dir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  return manifest
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [unit, dir, ...rest] = process.argv.slice(2)
  const at = rest.indexOf('--root')
  const root = at === -1 ? defaultRoot : resolve(rest[at + 1])
  packageUnit(unit, resolve(dir), root).then(
    (manifest) =>
      console.log(`${unit} ${manifest.releaseId} (input ${manifest.inputId})`),
    (error) => {
      console.error(error.message)
      process.exit(1)
    },
  )
}
